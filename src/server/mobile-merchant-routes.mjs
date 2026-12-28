import { randomInt } from 'node:crypto';
import { MerchantStoreError } from './storage/errors.mjs';
import { MOBILE_STORE_METHODS, VISITOR_STORE_METHODS } from './storage/contracts.mjs';
import { MOBILE_SESSION_TTL_MS, mobileLoginInput, mobileShape } from './local-mobile-merchant.mjs';
import { MOBILE_COOKIE_NAME, readMobileToken } from './storage/domain/mobile-auth.mjs';
import { readMultipartMedia } from './local-media-upload.mjs';
import { sendHttpMedia } from './http-media.mjs';

export { readMobileToken };
const COOKIE_NAME = MOBILE_COOKIE_NAME;
const fail = (code, status, message) => { throw new MerchantStoreError(code, status, message); };
const loopbackNames = new Set(['127.0.0.1', 'localhost', '[::1]']);
const maxWindows = 2048;
const PASSWORD_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
function generateMobilePassword() {
  let password = '';
  for (let index = 0; index < 16; index++) password += PASSWORD_CHARSET[randomInt(PASSWORD_CHARSET.length)];
  return password;
}

function originFor(request, publicOrigin) {
  if (publicOrigin !== undefined) {
    let trusted;
    try { trusted = new URL(publicOrigin); } catch { fail('mobile_origin_denied', 403, '请从手机工作台执行此操作。'); }
    if (trusted.origin !== publicOrigin
      || (trusted.protocol === 'http:' && !loopbackNames.has(trusted.hostname))) {
      fail('mobile_origin_denied', 403, '请使用安全连接。');
    }
    return trusted.origin;
  }
  const protocol = request.socket.encrypted === true ? 'https:' : 'http:';
  let url;
  try { url = new URL(`${protocol}//${request.headers.host}`); } catch { fail('mobile_origin_denied', 403, '请从手机工作台执行此操作。'); }
  if (protocol === 'http:' && !loopbackNames.has(url.hostname)) fail('mobile_origin_denied', 403, '请使用安全连接。');
  return url.origin;
}

export function checkMobileOrigin(request, publicOrigin) {
  const origin = originFor(request, publicOrigin);
  if (request.headers.origin !== origin || ![undefined, 'same-origin', 'none'].includes(request.headers['sec-fetch-site'])) {
    fail('mobile_origin_denied', 403, '请从手机工作台执行此操作。');
  }
}

export function mobileCookie(request, token, expiresAt, publicOrigin) {
  const origin = originFor(request, publicOrigin);
  const secure = origin.startsWith('https://') ? '; Secure' : '';
  const common = `Path=/api; HttpOnly; SameSite=Strict${secure}`;
  return token ? `${COOKIE_NAME}=${token}; ${common}; Max-Age=${MOBILE_SESSION_TTL_MS / 1000}; Expires=${new Date(expiresAt).toUTCString()}`
    : `${COOKIE_NAME}=; ${common}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

// Browsers keep cookies by name+path, so the pre-v18 `/api/mobile` cookie would
// otherwise shadow the new `/api` cookie on `/api/mobile/*` requests. Always
// expire the legacy path alongside the current cookie header.
export function mobileCookieHeaders(request, token, expiresAt, publicOrigin) {
  const current = mobileCookie(request, token, expiresAt, publicOrigin);
  const secure = current.includes('; Secure') ? '; Secure' : '';
  const legacy = `${COOKIE_NAME}=; Path=/api/mobile; HttpOnly; SameSite=Strict${secure}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  return [current, legacy];
}

export function createMobileMerchantDispatcher({ store, authorizeAdmin, readJson, sendJson, now = Date.now, mediaControls, publicOrigin }) {
  const windows = new Map();
  function limit(key, maximum) {
    const time = now();
    for (const [id, window] of windows) if (window.until <= time) windows.delete(id);
    const window = windows.get(key);
    if (!window && windows.size >= maxWindows || window && window.count >= maximum) {
      fail('mobile_rate_limited', 429, '登录尝试过于频繁，请稍后重试。');
    }
    windows.set(key, { until: window?.until ?? time + 60_000, count: (window?.count ?? 0) + 1 });
  }
  function capable() {
    if (!MOBILE_STORE_METHODS.every(method => typeof store?.[method] === 'function')) {
      fail('mobile_backend_unsupported', 503, '当前存储暂不支持手机工作台。');
    }
  }
  function visitorCapable() {
    if (!VISITOR_STORE_METHODS.every(method => typeof store?.[method] === 'function')) {
      fail('mobile_backend_unsupported', 503, '当前存储暂不支持手机工作台。');
    }
  }
  const hasBody = request => Boolean(request.headers['transfer-encoding'] || Number(request.headers['content-length'] ?? 0) > 0);
  const noQuery = url => {
    if ([...url.searchParams].length) fail('invalid_mobile_input', 400, '请求参数不正确。');
  };
  const noBody = request => {
    if (request.headers['transfer-encoding'] || Number(request.headers['content-length'] ?? 0) > 0) fail('invalid_mobile_input', 400, '此操作不接受请求内容。');
  };
  const methodRequired = () => fail('mobile_method_not_allowed', 405, '请求方法不支持。');

  async function dispatchMobileMerchant(request, response, url) {
    const path = url.pathname, method = request.method;
    const admin = /^\/api\/admin\/merchants\/([\w-]+)\/mobile-credentials(\/reset)?$/.exec(path);
    if (admin) {
      capable();
      noQuery(url);
      if (admin[2]) {
        if (method !== 'POST') return methodRequired();
        await authorizeAdmin(request);
        let input = {};
        if (hasBody(request)) input = mobileShape(await readJson(request, 2048), [], ['phone']);
        else request.resume();
        const summary = await store.getMobileCredentialSummary(admin[1]);
        const phone = input.phone ?? summary.phone;
        if (typeof phone !== 'string' || !phone.trim()) fail('mobile_phone_required', 400, '请填写手机号。');
        const password = generateMobilePassword();
        await authorizeAdmin(request);
        const updated = await store.setMobileCredentials(admin[1], { phone, password });
        sendJson(response, 200, { configured: true, phone: updated.phone, updatedAt: updated.updatedAt, password });
        return true;
      }
      await authorizeAdmin(request);
      if (method === 'GET') { sendJson(response, 200, await store.getMobileCredentialSummary(admin[1])); return true; }
      if (method !== 'PUT') return methodRequired();
      const input = mobileLoginInput(await readJson(request, 2048), { setting: true });
      await authorizeAdmin(request);
      sendJson(response, 200, await store.setMobileCredentials(admin[1], input));
      return true;
    }
    if (path !== '/api/mobile' && !path.startsWith('/api/mobile/')) return false;
    capable();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) checkMobileOrigin(request, publicOrigin);
    const token = readMobileToken(request);
    const respond = (status, value) => { sendJson(response, status, value); return true; };
    async function body(limit = 16 * 1024) {
      await store.mobileGetSession(token);
      const input = await readJson(request, limit);
      await store.mobileGetSession(token);
      return input;
    }
    if (path !== '/api/mobile/products') noQuery(url);

    if (path === '/api/mobile/auth/login') {
      if (method !== 'POST') return methodRequired();
      limit(`ip:${request.socket.remoteAddress ?? 'unknown'}`, 20);
      const input = mobileLoginInput(await readJson(request, 2048));
      limit(`phone:${input.phone}`, 10);
      const result = await store.mobileLogin(input, token);
      response.setHeader('Set-Cookie', mobileCookieHeaders(request, result.token, result.expiresAt, publicOrigin));
      return respond(200, { merchant: result.merchant, expiresAt: result.expiresAt });
    }
    if (path === '/api/mobile/auth/session') {
      if (method !== 'GET') return methodRequired();
      return respond(200, await store.mobileGetSession(token));
    }
    if (path === '/api/mobile/auth/logout') {
      if (method !== 'POST') return methodRequired();
      noBody(request);
      await store.mobileLogout(token);
      response.writeHead(204, { 'Cache-Control': 'no-store', 'Set-Cookie': mobileCookieHeaders(request, '', undefined, publicOrigin) });
      response.end(); return true;
    }
    // Fail authentication before any business input is consumed. Every provider
    // method repeats this inside its synchronous transaction before using tenant.
    await store.mobileGetSession(token);
    const tagRoute = /^\/api\/mobile\/tags(?:\/([\w-]+))?$/.exec(path);
    if (path === '/api/mobile/card' || path === '/api/mobile/card/questionnaire' || tagRoute
      || path === '/api/mobile/notifications' || path === '/api/mobile/notifications/test') {
      visitorCapable();
      if (path === '/api/mobile/card') {
        if (method === 'GET') return respond(200, await store.mobileGetVisitorCard(token));
        if (method === 'PUT') return respond(200, await store.mobileSaveVisitorCard(token, await body(256 * 1024)));
        return methodRequired();
      }
      if (path === '/api/mobile/card/questionnaire') {
        if (method !== 'PUT') return methodRequired();
        return respond(200, await store.mobileSaveVisitorQuestionnaire(token, await body()));
      }
      if (tagRoute) {
        if (!tagRoute[1] && method === 'GET') return respond(200, await store.mobileListTags(token));
        if (['POST', 'PUT', 'DELETE'].includes(method)) {
          // Tag writes are frozen: authenticate (origin + session) without reading or mutating business data.
          await store.mobileSaveTag(token, tagRoute[1] ?? null, undefined);
          fail('tag_write_disabled', 403, '展示标签已停用，不能再新建、修改或删除。');
        }
        return methodRequired();
      }
      if (path === '/api/mobile/notifications') {
        if (method === 'GET') return respond(200, await store.mobileGetNotificationSettings(token));
        if (method === 'PUT') return respond(200, await store.mobileSaveNotificationSettings(token, await body()));
        return methodRequired();
      }
      if (method !== 'POST') return methodRequired();
      let revision;
      if (hasBody(request)) {
        const input = mobileShape(await body(), [], ['revision']);
        if (Object.hasOwn(input, 'revision')) revision = input.revision;
      } else request.resume();
      return respond(200, await store.mobileTestNotification(token, revision));
    }
    if (path === '/api/mobile/products') {
      if (method === 'GET') {
        const query = Object.create(null);
        for (const [key, value] of url.searchParams) {
          if (Object.hasOwn(query, key)) fail('invalid_mobile_input', 400, '请求参数重复。');
          query[key] = value;
        }
        return respond(200, await store.mobileListProducts(token, query));
      }
      noQuery(url);
      if (method === 'POST') return respond(201, await store.mobileSaveProduct(token, null, await body()));
      return methodRequired();
    }
    const product = /^\/api\/mobile\/products\/([\w-]+)(\/status)?$/.exec(path);
    if (product) {
      if (product[2]) {
        if (method !== 'PATCH') return methodRequired();
        const input = mobileShape(await body(), ['archived']);
        return respond(200, await store.mobileSetProductArchived(token, product[1], input.archived));
      }
      if (method === 'GET') return respond(200, await store.mobileGetProduct(token, product[1]));
      if (method === 'PUT') return respond(200, await store.mobileSaveProduct(token, product[1], await body()));
      if (method === 'DELETE') { noBody(request); return respond(200, await store.mobileDeleteProduct(token, product[1])); }
      return methodRequired();
    }
    const category = /^\/api\/mobile\/categories(?:\/([\w-]+))?$/.exec(path);
    if (category) {
      if (!category[1] && method === 'GET') return respond(200, await store.mobileListCategories(token));
      if (!category[1] && method === 'POST' || category[1] && method === 'PUT') {
        const input = mobileShape(await body(), ['name']);
        return respond(category[1] ? 200 : 201, await store.mobileSaveCategory(token, category[1] ?? null, input.name));
      }
      if (category[1] && method === 'DELETE') { noBody(request); return respond(200, await store.mobileDeleteCategory(token, category[1])); }
      return methodRequired();
    }
    if (path === '/api/mobile/home') {
      if (method !== 'GET') return methodRequired();
      return respond(200, await store.mobileGetHome(token));
    }
    if (path === '/api/mobile/home/layout') {
      if (method !== 'PUT') return methodRequired();
      return respond(200, await store.mobileSaveHomeLayout(token, await body()));
    }
    const module = /^\/api\/mobile\/home\/(hero|business|categories|featured|factory|cooperation)$/.exec(path);
    if (module) {
      if (method !== 'PUT') return methodRequired();
      return respond(200, await store.mobileSaveHomeModule(token, module[1], await body()));
    }
    if (path === '/api/mobile/contact') {
      if (method === 'GET') return respond(200, await store.mobileGetContact(token));
      if (method === 'PUT') return respond(200, await store.mobileSaveContact(token, await body()));
      return methodRequired();
    }
    if (path === '/api/mobile/media/upload') {
      if (method !== 'POST') return methodRequired();
      const input = await readMultipartMedia(request);
      await store.mobileGetSession(token);
      if (Object.keys(input).some(key => !['kind', 'bytes', 'contentType', 'posterBytes'].includes(key))) fail('invalid_mobile_input', 400, '上传内容不正确。');
      return respond(201, await store.mobileUploadMedia(token, input));
    }
    if (path === '/api/mobile/media/usage') {
      if (method !== 'GET') return methodRequired();
      return respond(200, await store.mobileGetMediaUsage(token));
    }
    const media = /^\/api\/mobile\/media\/([\w-]+)(\/poster)?$/.exec(path);
    if (media) {
      if (!['GET', 'HEAD'].includes(method)) return methodRequired();
      return sendHttpMedia(request, response, { store, mediaControls, method: media[2] ? 'mobileGetMediaPoster' : 'mobileGetMedia',
        args: [token, media[1]], cache: { mode: 'negotiated', vary: 'Cookie' } });
    }
    fail('route_not_found', 404, '找不到接口。');
  }
  return async (request, response, url) => {
    try { return await dispatchMobileMerchant(request, response, url); }
    catch (error) {
      if (error?.code === 'mobile_session_required') response.setHeader('Set-Cookie', mobileCookieHeaders(request, '', undefined, publicOrigin));
      throw error;
    }
  };
}
