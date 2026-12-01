const MAX_QUESTIONNAIRE_BYTES = 160 * 1024;

function visitorBearer(request) {
  const { authorization } = request.headers;
  if (authorization === undefined) return undefined;
  return /^Bearer ([\w-]+)$/i.exec(authorization)?.[1] ?? '';
}

export async function dispatchLocalLeads(request, response, url, { store, readJson, sendJson, mediaControls }) {
  const route = /^\/api\/cards\/([\w-]{43})\/(visitor|contact(?:\/qr)?)$/.exec(url.pathname);
  if (!route) return false;
  const [, card, operation] = route;
  if (operation === 'visitor' && request.method === 'POST') {
    request.resume();
    sendJson(response, 201, await store.createCardVisitor(card));
    return true;
  }
  if (operation === 'contact' && request.method === 'GET') {
    sendJson(response, 200, await store.getCardContact(card, visitorBearer(request), url.searchParams.get('v')));
    return true;
  }
  if (operation === 'contact' && request.method === 'POST') {
    const body = await readJson(request, MAX_QUESTIONNAIRE_BYTES);
    sendJson(response, 200, await store.submitCardContact(card, visitorBearer(request), body));
    return true;
  }
  if (operation === 'contact/qr' && (request.method === 'GET' || request.method === 'HEAD')) {
    return sendHttpMedia(request, response, { store, mediaControls, method: 'readCardContactQr', args: [card, visitorBearer(request), url.searchParams.get('v')] });
  }
  return false;
}
import { sendHttpMedia } from './http-media.mjs';
