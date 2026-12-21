import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { MerchantStoreError } from './storage/errors.mjs';
import { ifNoneMatchMatches, sendHttpMedia } from './http-media.mjs';
import { isMediaRefererAllowed, resolveClientAddress } from './client-address.mjs';
import {
  isValidVisitorSlug, isValidVisitorToken, visitorCardNotFound, visitorRateLimited, invalidVisitorInput,
} from './storage/domain/visitor-h5.mjs';

const VISITOR_WEB_ROOT = new URL('../visitor-web/', import.meta.url);
const VISITOR_INDEX = new URL('index.html', VISITOR_WEB_ROOT);
const VISITOR_STATIC_FILES = new Map([
  ['/c/visitor.css', { file: 'visitor.css', contentType: 'text/css; charset=utf-8' }],
  ...['visitor.js', 'visitor-view.js', 'visitor-poster.js', 'mag-video.js'].map(file =>
    ['/c/' + file, { file, contentType: 'text/javascript; charset=utf-8' }]),
]);
const VISITOR_CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'";
const PLACEHOLDER_HTML = '<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n'
  + '<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>名片</title>\n</head>\n'
  + '<body>\n<main><p>访客名片页面正在加载。</p></main>\n</body>\n</html>\n';
const MAX_WINDOWS = 4096;
const ROUTE_LIMIT = 120;
const UNLOCK_LIMIT = 10;
const MEDIA_CACHE_MAX_AGE_SECONDS = 300;
const ASSET_IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';
const ASSET_REVALIDATE_CACHE = 'public, max-age=0, must-revalidate';

const fail = (code, status, message) => { throw new MerchantStoreError(code, status, message); };

// Content-addressed static assets: index.html references /c/<file>?v=<hash>
// (long immutable cache) so a deploy changes the URL immediately, while
// unversioned requests (module imports) revalidate with ETag and a 304.
const assetEntries = new Map();

async function loadAssetEntry(asset) {
  const file = new URL(asset.file, VISITOR_WEB_ROOT);
  const info = await stat(file);
  const cached = assetEntries.get(asset.file);
  if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return cached;
  const bytes = await readFile(file);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const entry = Object.freeze({
    mtimeMs: info.mtimeMs, size: info.size, bytes,
    version: digest.slice(0, 12), etag: `"${digest.slice(0, 32)}"`,
  });
  assetEntries.set(asset.file, entry);
  return entry;
}

async function versionedHtml(html) {
  let output = html;
  for (const [path, asset] of VISITOR_STATIC_FILES) {
    const entry = await loadAssetEntry(asset);
    const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    output = output.replace(new RegExp(`(src|href)="${escaped}"`, 'g'), `$1="${path}?v=${entry.version}"`);
  }
  return output;
}

export function createVisitorH5Dispatcher({ store, readJson, sendJson, now = Date.now, mediaControls, trustProxy = false }) {
  const windows = new Map();

  function limit(key, maximum) {
    const time = now();
    for (const [id, window] of windows) if (window.until <= time) windows.delete(id);
    const window = windows.get(key);
    if (!window && windows.size >= MAX_WINDOWS || window && window.count >= maximum) throw visitorRateLimited();
    windows.set(key, { until: window?.until ?? time + 60_000, count: (window?.count ?? 0) + 1 });
  }

  function capable() {
    for (const name of ['getVisitorOverview', 'listVisitorProducts', 'getVisitorContact', 'submitVisitorQuestionnaire', 'getVisitorMedia', 'getVisitorMediaPoster']) {
      if (typeof store?.[name] !== 'function') {
        fail('storage_backend_unavailable', 503, '所选存储后端暂不可用。');
      }
    }
  }

  function unlockToken(request) {
    const raw = request.headers['x-visitor-unlock'];
    return typeof raw === 'string' && isValidVisitorToken(raw) ? raw : null;
  }

  function strictQuery(url, allowed) {
    const query = Object.create(null);
    for (const [key, value] of url.searchParams) {
      if (!allowed.includes(key)) throw invalidVisitorInput();
      if (Object.hasOwn(query, key)) throw invalidVisitorInput();
      query[key] = value;
    }
    return query;
  }

  async function htmlBody() {
    try { return Buffer.from(await versionedHtml(await readFile(VISITOR_INDEX, 'utf8')), 'utf8'); }
    catch (error) { if (error?.code === 'ENOENT') return Buffer.from(PLACEHOLDER_HTML, 'utf8'); throw error; }
  }

  function sendHtml(request, response, body) {
    const payload = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': payload.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': VISITOR_CSP,
    });
    if (request.method === 'HEAD') { response.end(); return; }
    response.end(payload);
  }

  async function sendAsset(request, response, asset, url) {
    const entry = await loadAssetEntry(asset);
    const cacheControl = url.searchParams.get('v') === entry.version ? ASSET_IMMUTABLE_CACHE : ASSET_REVALIDATE_CACHE;
    if (ifNoneMatchMatches(request.headers?.['if-none-match'], entry.etag)) {
      response.writeHead(304, {
        'Cache-Control': cacheControl,
        ETag: entry.etag,
        'X-Content-Type-Options': 'nosniff',
      });
      response.end();
      return true;
    }
    response.writeHead(200, {
      'Content-Type': asset.contentType,
      'Content-Length': entry.bytes.length,
      'Cache-Control': cacheControl,
      ETag: entry.etag,
      'X-Content-Type-Options': 'nosniff',
    });
    if (request.method === 'HEAD') { response.end(); return true; }
    response.end(entry.bytes);
    return true;
  }

  async function dispatchVisitorH5(request, response, url) {
    let path;
    try { path = decodeURIComponent(url.pathname); } catch { return false; }
    const isPage = path === '/c' || path.startsWith('/c/');
    const isApi = path === '/api/visitor' || path.startsWith('/api/visitor/');
    if (!isPage && !isApi) return false;
    const method = request.method;
    const asset = VISITOR_STATIC_FILES.get(path);
    if (asset) {
      if (method !== 'GET' && method !== 'HEAD') fail('method_not_allowed', 405, '请求方法不支持。');
      return await sendAsset(request, response, asset, url);
    }
    capable();
    response.setHeader('Cache-Control', 'no-store');
    const address = resolveClientAddress(request, { trustProxy });

    if (isPage) {
      const page = /^\/c\/([^/]+)$/.exec(path);
      if (!page) { fail('route_not_found', 404, '找不到页面。'); }
      if (method !== 'GET' && method !== 'HEAD') fail('method_not_allowed', 405, '请求方法不支持。');
      const slug = page[1];
      if (!isValidVisitorSlug(slug)) throw visitorCardNotFound();
      await store.getVisitorOverview(slug);
      sendHtml(request, response, await htmlBody());
      return true;
    }

    const api = /^\/api\/visitor\/cards\/([^/]+)\/(overview|products|contact|contact-unlock|media\/[^/]+(?:\/poster)?)$/.exec(path);
    if (!api) fail('route_not_found', 404, '找不到接口。');
    const slug = api[1];
    const action = api[2];
    if (!isValidVisitorSlug(slug)) throw visitorCardNotFound();

    if (action === 'overview') {
      if (method !== 'GET') fail('method_not_allowed', 405, '请求方法不支持。');
      strictQuery(url, []);
      limit(`ip:${address}:overview`, ROUTE_LIMIT);
      sendJson(response, 200, await store.getVisitorOverview(slug));
      return true;
    }
    if (action === 'products') {
      if (method !== 'GET') fail('method_not_allowed', 405, '请求方法不支持。');
      const query = strictQuery(url, ['tagId', 'page', 'limit']);
      limit(`ip:${address}:products`, ROUTE_LIMIT);
      sendJson(response, 200, await store.listVisitorProducts(slug, query));
      return true;
    }
    if (action === 'contact') {
      if (method !== 'GET') fail('method_not_allowed', 405, '请求方法不支持。');
      strictQuery(url, []);
      limit(`ip:${address}:contact`, ROUTE_LIMIT);
      sendJson(response, 200, await store.getVisitorContact(slug, unlockToken(request)));
      return true;
    }
    if (action === 'contact-unlock') {
      if (method !== 'POST') fail('method_not_allowed', 405, '请求方法不支持。');
      strictQuery(url, []);
      limit(`unlock:${address}:${slug}`, UNLOCK_LIMIT);
      const input = await readJson(request, 8 * 1024);
      sendJson(response, 200, await store.submitVisitorQuestionnaire(slug, input));
      return true;
    }
    if (action.startsWith('media/')) {
      if (method !== 'GET' && method !== 'HEAD') fail('method_not_allowed', 405, '请求方法不支持。');
      strictQuery(url, []);
      if (!isMediaRefererAllowed(request)) fail('visitor_media_referer_forbidden', 403, '该媒体资源仅允许在名片页面内访问。');
      limit(`ip:${address}:media`, ROUTE_LIMIT);
      const mediaRoute = /^media\/([^/]+)(\/poster)?$/.exec(action);
      const mediaId = mediaRoute[1], poster = Boolean(mediaRoute[2]);
      const unlock = unlockToken(request);
      await sendHttpMedia(request, response, {
        store, mediaControls, method: poster ? 'getVisitorMediaPoster' : 'getVisitorMedia', args: [slug, mediaId, unlock],
        cache: unlock ? { mode: 'no-store' }
          : { mode: 'negotiated', vary: 'X-Visitor-Unlock', maxAge: MEDIA_CACHE_MAX_AGE_SECONDS },
      });
      return true;
    }
    fail('route_not_found', 404, '找不到接口。');
  }

  return async function dispatch(request, response, url) {
    try { return await dispatchVisitorH5(request, response, url); }
    catch (error) {
      if (response.destroyed || response.writableEnded) return true;
      request.resume?.();
      const status = Number.isInteger(error?.status) && typeof error?.code === 'string' ? error.status : 500;
      const code = status === 500 ? 'internal_error' : error.code;
      const message = status === 500 ? '服务暂不可用，请稍后重试。' : error.message;
      if (status === 429) response.setHeader('Retry-After', '60');
      response.setHeader('Cache-Control', 'no-store');
      try { sendJson(response, status, { error: { code, message } }); }
      catch { try { sendJson(response, 500, { error: { code: 'internal_error', message: '服务暂不可用，请稍后重试。' } }); } catch { /* response already closed */ } }
      return true;
    }
  };
}
