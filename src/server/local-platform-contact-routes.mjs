import { readMultipartMedia } from './local-media-upload.mjs';

export async function dispatchPlatformContact({ request, response, pathname, store, readJson, sendJson, authorizeAdmin }) {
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
    sendJson(response, 201, await store.uploadPlatformContactQr(body));
    return true;
  }
  const media = /^\/api\/(public\/platform-contact\/qr|admin\/platform-contact\/media)\/([\w-]+)$/.exec(pathname);
  if (media && request.method === 'GET') {
    const publicOnly = media[1].startsWith('public/');
    if (!publicOnly) await authorizeAdmin(request);
    const image = await store.getPlatformContactQr(media[2], { publicOnly });
    response.writeHead(200, { 'Content-Type': image.contentType, 'Content-Length': image.bytes, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(image.content);
    return true;
  }
  return false;
}
