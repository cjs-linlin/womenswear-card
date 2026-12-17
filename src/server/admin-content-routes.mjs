import { MEDIA_REQUEST_BYTES } from './local-merchant-content.mjs';
import { readMultipartMedia } from './local-media-upload.mjs';
import { sendHttpMedia } from './http-media.mjs';

export async function dispatchAdminContent({ request, response, pathname, url, store, authorizeAdmin, readJson, sendJson, mediaControls }) {
  if (pathname === '/api/admin/audit' && request.method === 'GET') {
    await authorizeAdmin(request);
    sendJson(response, 200, await store.listAdminAudit(Object.fromEntries(url.searchParams))); return true;
  }
  const route = /^\/api\/admin\/merchants\/([\w-]+)\/(content(?:\/(.*))?|unbind)$/.exec(pathname);
  if (!route) return false;
  const [, merchantId, resource, subpath = ''] = route;
  await authorizeAdmin(request);
  const respond = (status, value) => { sendJson(response, status, value); return true; };
  const body = async limit => { const value = await readJson(request, limit); await authorizeAdmin(request); return value; };
  if (resource === 'unbind' && request.method === 'POST') return respond(200, await store.adminUnbindMerchant(merchantId, await body(2048)));
  if (!subpath && request.method === 'GET') return respond(200, await store.adminGetContent(merchantId));
  if (subpath === 'settings' && request.method === 'GET') return respond(200, await store.adminCatalog(merchantId, { kind: 'settings' }));
  if (subpath === 'catalog/products' && request.method === 'GET') return respond(200, await store.adminCatalog(merchantId, { kind: 'products', ...Object.fromEntries(url.searchParams) }));
  if (subpath === 'catalog/tags' && request.method === 'GET') return respond(200, await store.adminCatalog(merchantId, { kind: 'tags' }));
  if (subpath === 'catalog/tags' && request.method === 'POST') {
    const value = await body(4096);
    if (!value || Object.keys(value).length !== 1 || typeof value.name !== 'string') return respond(400, { error: { code: 'invalid_input', message: '请填写标签名称。' } });
    return respond(201, await store.adminCatalog(merchantId, { kind: 'tag.save', name: value.name }));
  }
  const media = /^media\/([\w-]+)(\/poster)?$/.exec(subpath);
  // The existing streaming adapter accepts owner/public method names only.
  // Administrator previews use the bounded (<=18 MiB) private-blob fallback.
  if (media && ['GET', 'HEAD'].includes(request.method)) return sendHttpMedia(request, response, { store, method: 'adminCatalog', args: [merchantId, { kind: 'media', mediaId: media[1], poster: !!media[2] }] });
  if ((!subpath || subpath === 'save') && request.method === 'PUT') return respond(200, await store.adminSaveContent(merchantId, await body(2 * 1024 * 1024)));
  if (subpath === 'batch' && request.method === 'POST') return respond(200, await store.adminBatchContent(merchantId, await body(8 * 1024 * 1024)));
  if (subpath === 'batch/status' && request.method === 'POST') return respond(200, await store.adminBatchStatus(merchantId, await body(16 * 1024)));
  if (subpath === 'previews' && request.method === 'POST') return respond(201, await store.createContentPreview(merchantId, await body(2 * 1024 * 1024)));
  const preview = /^previews\/([\w-]+)$/.exec(subpath);
  if (preview && request.method === 'DELETE') return respond(200, await store.revokeContentPreview(merchantId, preview[1]));
  if (subpath === 'media' && request.method === 'POST') {
    const value = /^multipart\/form-data(?:;|$)/i.test(request.headers['content-type'] ?? '')
      ? await readMultipartMedia(request) : await readJson(request, MEDIA_REQUEST_BYTES);
    await authorizeAdmin(request);
    return respond(201, await store.uploadMedia(merchantId, { ...value, schemaVersion: 2 }));
  }
  return false;
}
