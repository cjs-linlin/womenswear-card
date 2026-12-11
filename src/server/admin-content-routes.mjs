import { MEDIA_REQUEST_BYTES } from './local-merchant-content.mjs';
import { readMultipartMedia } from './local-media-upload.mjs';

export async function dispatchAdminContent({ request, response, pathname, url, store, authorizeAdmin, readJson, sendJson }) {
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
