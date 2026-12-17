import { readMultipartMedia } from './local-media-upload.mjs';
import { sendHttpMedia } from './http-media.mjs';
import { MerchantStoreError } from './storage/errors.mjs';

const SHOWCASE_MAX_BYTES = 16 * 1024;

async function readShowcaseBody(request) {
  const contentType = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    request.resume();
    throw new MerchantStoreError('json_required', 415, '请使用 JSON 请求体。');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > SHOWCASE_MAX_BYTES) {
      request.resume();
      throw new MerchantStoreError('body_too_large', 413, '请求内容超过允许大小。');
    }
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new MerchantStoreError('invalid_json', 400, '请求体需要有效的 JSON。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new MerchantStoreError('invalid_visitor_showcase', 400, '展示栏目设置格式不正确。');
  }
  return value;
}

export async function dispatchPlatformContact({ request, response, pathname, store, readJson, sendJson, authorizeAdmin, mediaControls }) {
  const publicPath = '/api/public/platform-contact';
  const adminPath = '/api/admin/platform-contact';
  const showcaseRoute = /^\/api\/admin\/merchants\/([\w-]+)\/visitor-showcase$/.exec(pathname);
  if (showcaseRoute && (request.method === 'GET' || request.method === 'PUT')) {
    const merchantId = showcaseRoute[1];
    await authorizeAdmin(request);
    if (typeof store?.getVisitorShowcase !== 'function' || typeof store?.saveVisitorShowcase !== 'function') {
      throw new MerchantStoreError('storage_backend_unavailable', 503, '所选存储后端暂不可用。');
    }
    if (request.method === 'GET') {
      sendJson(response, 200, await store.getVisitorShowcase(merchantId));
      return true;
    }
    const body = await readShowcaseBody(request);
    await authorizeAdmin(request);
    sendJson(response, 200, await store.saveVisitorShowcase(merchantId, body));
    return true;
  }
  if (pathname === publicPath && request.method === 'GET') {
    sendJson(response, 200, await store.getPlatformContact({ publicOnly: true }));
    return true;
  }
  if (pathname === adminPath && request.method === 'GET') {
    await authorizeAdmin(request);
    sendJson(response, 200, await store.getPlatformContact());
    return true;
  }
  if (pathname === adminPath && request.method === 'PUT') {
    await authorizeAdmin(request);
    const body = await readJson(request);
    await authorizeAdmin(request);
    sendJson(response, 200, await store.savePlatformContact(body));
    return true;
  }
  if (pathname === adminPath + '/qr' && request.method === 'POST') {
    await authorizeAdmin(request);
    const body = await readMultipartMedia(request);
    await authorizeAdmin(request);
    sendJson(response, 201, await store.uploadPlatformContactQr({ ...body, schemaVersion: 2 }));
    return true;
  }
  const media = /^\/api\/(public\/platform-contact\/qr|admin\/platform-contact\/media)\/([\w-]+)$/.exec(pathname);
  if (media && (request.method === 'GET' || request.method === 'HEAD')) {
    const publicOnly = media[1].startsWith('public/');
    if (!publicOnly) await authorizeAdmin(request);
    return sendHttpMedia(request, response, { store, mediaControls, method: 'getPlatformContactQr', args: [media[2], { publicOnly }] });
  }
  return false;
}
