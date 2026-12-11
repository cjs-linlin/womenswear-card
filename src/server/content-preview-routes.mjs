import { sendHttpMedia } from './http-media.mjs';

export async function dispatchContentPreview({ request, response, pathname, store, sendJson }) {
  const route = /^\/api\/content-previews\/([A-Za-z0-9_-]{43})(?:\/media\/([\w-]+)(\/poster)?)?$/.exec(pathname);
  if (!route || !['GET', 'HEAD'].includes(request.method)) return false;
  const [, token, mediaId, poster] = route;
  if (mediaId) return sendHttpMedia(request, response, { store, method: 'readContentPreviewMedia', args: [token, mediaId, { poster: Boolean(poster) }] });
  const result = await store.readContentPreview(token);
  if (request.method === 'HEAD') { response.writeHead(200, { 'Cache-Control': 'no-store' }); response.end(); }
  else sendJson(response, 200, result);
  return true;
}
