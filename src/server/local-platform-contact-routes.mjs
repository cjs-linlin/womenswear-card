import { readMultipartMedia } from './local-media-upload.mjs';
import { sendHttpMedia } from './http-media.mjs';

export async function dispatchPlatformContact({ request, response, pathname, store, readJson, sendJson, authorizeAdmin, mediaControls }) {
  const publicPath = '/api/public/platform-contact';
  const adminPath = '/api/admin/platform-contact';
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
