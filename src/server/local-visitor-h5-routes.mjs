// SPIKE ONLY (branch spike/visitor-h5-poc). Public, unauthenticated visitor H5
// routes served by the local server. Never touches mobile/merchant cookies.
import { readFile } from 'node:fs/promises';
import { sendHttpMedia } from './http-media.mjs';
import { MerchantStoreError } from './storage/errors.mjs';

const MOBILE_WEB_ROOT = new URL('../mobile-web/', import.meta.url);
const maxWindows = 2048;

export const VISITOR_H5_ASSETS = new Map([
  ['/c/visitor-h5.js', { file: 'visitor-h5.js', contentType: 'text/javascript; charset=utf-8' }],
  ['/c/visitor-h5.css', { file: 'visitor-h5.css', contentType: 'text/css; charset=utf-8' }],
  ['/c/visitor-view.js', { file: 'visitor-view.js', contentType: 'text/javascript; charset=utf-8' }],
]);

async function sendPage(response) {
  const body = await readFile(new URL('visitor-h5.html', MOBILE_WEB_ROOT));
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "frame-ancestors 'none'",
  });
  response.end(body);
  return true;
}

function bearer(request) {
  return /^Bearer ([A-Za-z0-9_-]+)$/i.exec(request.headers.authorization ?? '')?.[1] ?? '';
}

function fail(code, status, message) { throw new MerchantStoreError(code, status, message); }

export function createVisitorH5Dispatcher({ visitorH5, sendJson, readJson, now = Date.now }) {
  const windows = new Map();
  function limit(key, maximum) {
    const time = now();
    for (const [id, window] of windows) if (window.until <= time) windows.delete(id);
    const window = windows.get(key);
    if (!window && windows.size >= maxWindows || window && window.count >= maximum) fail('visitor_rate_limited', 429, '操作频繁，请稍后重试。');
    windows.set(key, { until: window?.until ?? time + 60_000, count: (window?.count ?? 0) + 1 });
  }
  const noQuery = url => { if ([...url.searchParams].length) fail('invalid_visitor_input', 400, '请求参数不正确。'); };
  const methodRequired = () => fail('visitor_method_not_allowed', 405, '请求方法不支持。');

  return async function dispatchVisitorH5({ request, response, url, pathname }) {
    if (!visitorH5) return false;
    const { method } = request;
    if (pathname === '/healthz') {
      if (method !== 'GET') return methodRequired();
      sendJson(response, 200, { status: 'ok', service: 'visitor-h5-poc' });
      return true;
    }
    if (pathname === '/' && (method === 'GET' || method === 'HEAD')) {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(method === 'HEAD' ? undefined : 'visitor-h5-poc');
      return true;
    }
    const page = /^\/c\/([A-Za-z0-9_-]{8,32})\/?$/.exec(pathname);
    if (page) {
      if (method !== 'GET') return methodRequired();
      return sendPage(response);
    }
    const route = /^\/api\/visitor\/cards\/([A-Za-z0-9_-]{8,32})(?:\/(overview|products|contact|contact-unlock|media\/([\w-]+)))?$/.exec(pathname);
    if (!route) return false;
    const [, slug, action, mediaId] = route;
    if (action === 'overview') {
      if (method !== 'GET') return methodRequired();
      noQuery(url);
      sendJson(response, 200, await visitorH5.getOverview(slug));
      return true;
    }
    if (action === 'products') {
      if (method !== 'GET') return methodRequired();
      const query = Object.create(null);
      for (const [key, value] of url.searchParams) {
        if (Object.hasOwn(query, key)) fail('invalid_visitor_input', 400, '请求参数重复。');
        query[key] = value;
      }
      sendJson(response, 200, await visitorH5.listProducts(slug, query));
      return true;
    }
    if (action === 'contact') {
      if (method !== 'GET') return methodRequired();
      noQuery(url);
      sendJson(response, 200, await visitorH5.getContact(slug, bearer(request)));
      return true;
    }
    if (action === 'contact-unlock') {
      if (method !== 'POST') return methodRequired();
      noQuery(url);
      limit(`ip:${request.socket.remoteAddress ?? 'unknown'}`, 20);
      const input = await readJson(request, 8 * 1024);
      sendJson(response, 200, await visitorH5.submitQuestionnaire(slug, input));
      return true;
    }
    if (action?.startsWith('media/')) {
      if (!['GET', 'HEAD'].includes(method)) return methodRequired();
      noQuery(url);
      return sendHttpMedia(request, response, {
        store: { visitorGetMedia: (...args) => visitorH5.getMedia(...args) },
        method: 'visitorGetMedia',
        args: [slug, mediaId],
      });
    }
    return false;
  };
}
