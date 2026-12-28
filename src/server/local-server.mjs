import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MerchantStoreError } from './storage/errors.mjs';
import { createStore, createAdminAuth, resolveStorageBackend } from './storage/create-store.mjs';
import { dispatchLocalContent } from './local-content-routes.mjs';
import { dispatchLocalCards } from './local-card-routes.mjs';
import { dispatchLocalLeads } from './local-lead-routes.mjs';
import { dispatchLocalNotifications } from './local-notification-routes.mjs';
import { createWechatCodeExchange, readWechatConfiguration, WechatLoginError } from './wechat-login.mjs';
import { isMerchantAvailable, UiConfigError } from './local-ui-config.mjs';
import { AdminAuthError, readAdminConfiguration, validateAdminConfiguration } from './storage/domain/admin-auth.mjs';
import { dispatchPlatformContact } from './local-platform-contact-routes.mjs';
import { dispatchAdminContent } from './admin-content-routes.mjs';
import { dispatchStudioProxy, isStudioPath, readStudioConfiguration } from './studio-proxy.mjs';
import { dispatchContentPreview } from './content-preview-routes.mjs';
import { createMobileMerchantDispatcher } from './mobile-merchant-routes.mjs';
import { createMobileAiDispatcher, isMobileAiPath } from './mobile-ai-routes.mjs';
import { createMobileAiPipelineWorker } from './mobile-ai-pipeline-worker.mjs';
import { createVisitorH5Dispatcher } from './visitor-h5-routes.mjs';

const LOOPBACK = '127.0.0.1';
const DEFAULT_PORT = 8787;
const SESSION_LIFETIME_MS = 60 * 60 * 1000;
const NOTIFICATION_RECHECK_MS = 3000;
const MAX_JSON_BYTES = 16 * 1024;
const DEFAULT_DATABASE = fileURLToPath(new URL('./local-data/merchants.sqlite', import.meta.url));
const ADMIN_WEB_ROOT = new URL('../admin-web/', import.meta.url);
const MOBILE_WEB_ROOT = new URL('../mobile-web/', import.meta.url);
const WECHAT_SITE_VERIFICATION_FILES = new Map([
  ['/db88ad9508bfe999518e45414826e70b.txt', { file: 'wechat-site-verification.txt', contentType: 'text/plain; charset=utf-8' }],
]);
const MOBILE_ASSETS = new Map([
  ['/m/', { file: 'index.html', contentType: 'text/html; charset=utf-8' }],
  ['/m/index.html', { file: 'index.html', contentType: 'text/html; charset=utf-8' }],
  ...['app.js', 'mobile-api.js', 'upload-queue.js', 'sw.js', 'visitor-preview.js', 'card-poster.js', 'mag-video.js'].map(file => ['/m/' + file, { file, contentType: 'text/javascript; charset=utf-8' }]),
  ['/m/styles.css', { file: 'styles.css', contentType: 'text/css; charset=utf-8' }],
  ['/m/visitor-preview.css', { file: 'visitor-preview.css', contentType: 'text/css; charset=utf-8' }],
  ['/m/assets/lock.svg', { file: 'assets/lock.svg', contentType: 'image/svg+xml' }],
  ['/m/manifest.webmanifest', { file: 'manifest.webmanifest', contentType: 'application/manifest+json; charset=utf-8' }],
  ['/m/manifest.json', { file: 'manifest.webmanifest', contentType: 'application/manifest+json; charset=utf-8' }],
  ...['icon-192.png', 'icon-512.png'].map(file => ['/m/icons/' + file, { file: 'icons/' + file, contentType: 'image/png' }]),
]);
const ADMIN_ASSETS = new Map([
  ['/admin/', { file: 'index.html', contentType: 'text/html; charset=utf-8' }],
  ['/admin/index.html', { file: 'index.html', contentType: 'text/html; charset=utf-8' }],
  ['/admin/styles.css', { file: 'styles.css', contentType: 'text/css; charset=utf-8' }],
  ['/admin/app.js', { file: 'app.js', contentType: 'text/javascript; charset=utf-8' }],
  ['/admin/platform-contact.js', { file: 'platform-contact.js', contentType: 'text/javascript; charset=utf-8' }],
  ...['ui-dialog.js','media-upload.js','image-crop.js','icon-catalog.js','admin-api.js','account-config.js','content-builder.js','catalog-batch.js','studio-library.js','home-preview.js','qr-code.js','readonly-preview.js','merchant-login.js'].map(file=>['/admin/'+file,{file,contentType:'text/javascript; charset=utf-8'}]),
  ['/admin/content-builder.css', { file: 'content-builder.css', contentType: 'text/css; charset=utf-8' }],
  ['/admin/preview.html', { file: 'preview.html', contentType: 'text/html; charset=utf-8' }],
  ...['ui-kit.css','tokens.css','components.css','loaders.css'].map(file => ['/admin/ui-kit/' + file, { file: 'ui-kit/' + file, contentType: 'text/css; charset=utf-8' }]),
  ['/admin/ui-kit/assets/fonts/Inter-latin-1.woff2', { file: 'ui-kit/assets/fonts/Inter-latin-1.woff2', contentType: 'font/woff2' }],
  ['/admin/ui-kit/assets/fonts/OFL.txt', { file: 'ui-kit/assets/fonts/OFL.txt', contentType: 'text/plain; charset=utf-8' }],
  ['/admin/media-policy.js',{file:'../miniprogram/lib/media-policy.js',contentType:'text/javascript; charset=utf-8'}],
  ['/admin/assets/fonts/cormorant-garamond.ttf',{file:'assets/fonts/cormorant-garamond.ttf',contentType:'font/ttf'}],
  ['/admin/assets/fonts/OFL.txt',{file:'assets/fonts/OFL.txt',contentType:'text/plain; charset=utf-8'}],
  ['/admin/assets/lucide/LICENSE.txt',{file:'assets/lucide/LICENSE.txt',contentType:'text/plain; charset=utf-8'}],
  ...["pen-tool","scissors","factory","truck","badge-check","sliders-horizontal","boxes","shirt","ruler","package","gem","swatch-book","handshake","warehouse","shopping-bag","tags","palette","layers","pencil","pencil-ruler","sparkles","chevron-left","x","plus","search","check","trash-2","ellipsis","grip-vertical","image","video","upload","crop","phone","copy","heart","archive","eye","send","house","id-card","chevron-right","chevron-down","qr-code","map-pin","user","lock"].map(key=>['/admin/assets/lucide/'+key+'.svg',{file:'assets/lucide/'+key+'.svg',contentType:'image/svg+xml'}]),
]);

const ADMIN_MOBILE_CREDENTIALS_PATH = /^\/api\/admin\/merchants\/[\w-]+\/mobile-credentials(?:\/reset)?$/;

// A disabled mobile surface is closed before any auth, body read or store call.
function isMobileSurface(pathname) {
  return pathname === '/m' || pathname.startsWith('/m/')
    || pathname === '/api/mobile' || pathname.startsWith('/api/mobile/')
    || isMobileAiPath(pathname)
    || ADMIN_MOBILE_CREDENTIALS_PATH.test(pathname);
}

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

async function sendAdminAsset(response, { file, contentType }, root = ADMIN_WEB_ROOT) {
  const body = await readFile(new URL(file, root));
  response.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "frame-ancestors 'none'",
    ...(contentType.startsWith('font/') ? {'Access-Control-Allow-Origin':'*'} : {}),
  });
  response.end(body);
}

function bearerToken(request) {
  return /^Bearer ([A-Za-z0-9_-]+)$/i.exec(request.headers.authorization ?? '')?.[1] ?? '';
}

export function requestPath(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('/') || rawUrl.startsWith('//')) {
    throw new HttpError(400, 'invalid_path', '请求路径无效。');
  }
  const path = rawUrl.split('?')[0];
  let decoded;
  try { decoded = decodeURIComponent(path); } catch { throw new HttpError(400, 'invalid_path', '请求路径无效。'); }
  if (path.includes('//') || path.includes('#') || /%2e|%2f|%5c|%00/i.test(path) || /[\x00-\x1f\x7f\\]/.test(decoded)
    || decoded.split('/').some(segment => segment === '.' || segment === '..')) {
    throw new HttpError(400, 'invalid_path', '请求路径无效。');
  }
  return path;
}

async function readJson(request, maxBytes = MAX_JSON_BYTES) {
  const contentType = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    request.resume();
    throw new HttpError(415, 'json_required', '请使用 JSON 请求体。');
  }

  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      request.resume();
      throw new HttpError(413, 'body_too_large', '请求内容超过允许大小。');
    }
    chunks.push(chunk);
  }

  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid_json', '请求体需要有效的 JSON。');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'invalid_json', '请求体必须是 JSON 对象。');
  }
  return value;
}

function requireSession(request, sessions, now) {
  const token = bearerToken(request);
  const session = sessions.get(token);
  if (!session || session.expiresAt <= now()) {
    sessions.delete(token);
    throw new HttpError(401, 'dev_session_required', '请创建一个有效的本地测试会话。');
  }
  return session;
}

async function requireMerchant(request, merchantId, store, sessions, now, wechat) {
  if (wechat) {
    const session = await store.getWechatSession(wechat.appId, bearerToken(request));
    if (!session) throw new HttpError(401, 'merchant_session_required', '登录已过期，请重新登录。');
    if (!session.merchant || session.merchant.id !== merchantId) {
      throw new HttpError(403, 'merchant_access_denied', '暂无工作台访问权限。');
    }
    return session.merchant;
  }
  const { openId } = requireSession(request, sessions, now);
  const merchant = await store.findMerchantForIdentity(openId);
  if (!merchant || !isMerchantAvailable(merchant, now()) || merchant.id !== merchantId) {
    throw new HttpError(403, 'merchant_access_denied', '当前身份无法访问该账号。');
  }
  return merchant;
}

function validateLocalHost(request) {
  const port = request.socket.localPort;
  const host = request.headers.host;
  const isLocalHost = host === `${LOOPBACK}:${port}` || host === `localhost:${port}`;
  const isDefaultPortHost = port === 80 && (host === LOOPBACK || host === 'localhost');
  if (!isLocalHost && !isDefaultPortHost) {
    throw new HttpError(400, 'local_host_required', '请通过本机地址访问开发服务。');
  }
}

export function createMerchantHttpHandler({
  store, adminAuth, now = Date.now, sessionTtlMs = SESSION_LIFETIME_MS,
  wakeNotifications = () => {}, wechat, storageContext, validateHost = validateLocalHost,
  mediaControls, publicationControls, mobileEnabled = true, publicOrigin, trustProxy = false,
  studioConfiguration, studioFetch, wakePipeline = () => {},
} = {}) {
  const sessions = new Map();
  const testCards = new Map();
  const loginCodes = new Map();
  const loginWindows = new Map();
  const inviteWindows = new Map();
  let activeLogins = 0;
  const authorizeAdmin = async request => {
    const session = await adminAuth.requireSession(request);
    adminAuth.checkOrigin(request);
    return session;
  };
  const dispatchMobileMerchant = createMobileMerchantDispatcher({ store, authorizeAdmin, readJson, sendJson, now, mediaControls, publicOrigin });
  const dispatchMobileAi = createMobileAiDispatcher({
    store, sendJson, now, publicOrigin, studioConfiguration, fetchImpl: studioFetch, wakePipeline,
  });
  const dispatchVisitorH5 = createVisitorH5Dispatcher({ store, readJson, sendJson, now, mediaControls, trustProxy });

  function limit(windows, key, maximum) {
    const time = now();
    for (const [id, window] of windows) if (window.until <= time) windows.delete(id);
    const window = windows.get(key) ?? { until: time + 60_000, count: 0 };
    if (window.count >= maximum) throw new HttpError(429, 'auth_rate_limited', '操作频繁，请稍后重试。');
    window.count++;
    windows.set(key, window);
  }

  async function requireWechatSession(request) {
    if (!wechat) throw new HttpError(503, 'wechat_not_configured', '登录服务暂不可用，请稍后重试。');
    const session = await store.getWechatSession(wechat.appId, bearerToken(request));
    if (!session) throw new HttpError(401, 'merchant_session_required', '登录已过期，请重新登录。');
    return session;
  }

  async function dispatch(request, response) {
    validateHost(request);
    const pathname = requestPath(request.url);
    const url = new URL(request.url, `http://${LOOPBACK}`);
    const { method } = request;

    const siteVerification = WECHAT_SITE_VERIFICATION_FILES.get(pathname);
    if (siteVerification) {
      if (method !== 'GET' && method !== 'HEAD') {
        request.resume();
        response.writeHead(405, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          Allow: 'GET, HEAD',
        });
        return response.end(JSON.stringify({ error: { code: 'method_not_allowed', message: '请求方法不支持。' } }));
      }
      const bytes = await readFile(new URL(siteVerification.file, import.meta.url));
      response.writeHead(200, {
        'Content-Type': siteVerification.contentType,
        'Content-Length': bytes.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "frame-ancestors 'none'",
      });
      if (method === 'HEAD') return response.end();
      return response.end(bytes);
    }

    if (isStudioPath(pathname)) {
      return dispatchStudioProxy({ request, response, pathname, url, authorizeAdmin, studioConfiguration });
    }

    if (await dispatchVisitorH5(request, response, url)) return;

    if (mobileEnabled === false && isMobileSurface(pathname)) {
      throw new HttpError(503, 'mobile_disabled', '手机工作台暂未开放。');
    }

    if (wechat && pathname.startsWith('/api/dev/')) {
      throw new HttpError(404, 'route_not_found', '找不到接口。');
    }

    if (pathname === '/api/admin/auth/login' && method === 'POST') {
      adminAuth.checkLoginAttempt(request);
      const input = await readJson(request, 2048);
      const login = await adminAuth.login(input, adminAuth.readToken(request));
      response.setHeader('Set-Cookie', adminAuth.setCookie(login.token, login.expiresAt, request));
      return sendJson(response, 200, { admin: login.admin, expiresAt: new Date(login.expiresAt).toISOString() });
    }
    let adminSession;
    if (pathname === '/api/admin' || pathname.startsWith('/api/admin/')) adminSession = await authorizeAdmin(request);
    if (await dispatchMobileMerchant(request, response, url)) return;
    if (await dispatchMobileAi(request, response, url)) return;
    if (await dispatchAdminContent({ request, response, pathname, url, store, authorizeAdmin, readJson, sendJson, mediaControls })) return;
    if (await dispatchContentPreview({ request, response, pathname, store, sendJson })) return;
    if (await dispatchPlatformContact({ request, response, pathname, store, readJson, sendJson, authorizeAdmin, mediaControls })) return;
    if (pathname === '/api/admin/auth/session' && method === 'GET') {
      return sendJson(response, 200, adminSession);
    }
    if (pathname === '/api/admin/auth/logout' && method === 'POST') {
      request.resume();
      await authorizeAdmin(request);
      await adminAuth.revoke(adminAuth.readToken(request));
      response.writeHead(204, { 'Cache-Control': 'no-store', 'Set-Cookie': adminAuth.clearCookie(request) });
      return response.end();
    }

    if (pathname === '/api/auth/wechat' && method === 'POST') {
      if (!wechat) throw new HttpError(503, 'wechat_not_configured', '登录服务暂不可用，请稍后重试。');
      limit(loginWindows, request.socket.remoteAddress, 20);
      const input = await readJson(request, 2048);
      if (Object.keys(input).length !== 1 || typeof input.code !== 'string' || !input.code.trim()
        || input.code.length > 512 || /\s|[\x00-\x1f\x7f]/.test(input.code)) {
        throw new HttpError(400, 'invalid_login_code', '微信登录未完成，请重试。');
      }
      const time = now();
      for (const [key, until] of loginCodes) if (until <= time) loginCodes.delete(key);
      const codeKey = createHash('sha256').update(input.code).digest('hex');
      if (loginCodes.has(codeKey)) throw new HttpError(401, 'login_code_reused', '请重新点击微信登录。');
      if (activeLogins >= 4) throw new HttpError(429, 'auth_rate_limited', '操作频繁，请稍后重试。');
      loginCodes.set(codeKey, time + 5 * 60_000);
      activeLogins++;
      try {
        const { openId } = await wechat.exchange(input.code);
        const createSession = () => store.createWechatSession(wechat.appId, openId, sessionTtlMs);
        const session = await (storageContext ? storageContext.runWorker(createSession) : createSession());
        if (publicationControls) response.setHeader('X-Card-Owner-Scope', createHash('sha256').update(wechat.appId + '\0' + openId).digest('hex'));
        return sendJson(response, 200, session);
      } finally { activeLogins--; }
    }
    if (pathname === '/api/auth/session' && method === 'GET') {
      const session = await requireWechatSession(request);
      if (publicationControls) response.setHeader('X-Card-Owner-Scope', createHash('sha256').update(session.appId + '\0' + session.openId).digest('hex'));
      return sendJson(response, 200, { merchant: session.merchant });
    }
    if (pathname === '/api/auth/invite' && method === 'POST') {
      const session = await requireWechatSession(request);
      limit(inviteWindows, session.appId + ':' + session.openId, 10);
      const input = await readJson(request, 1024);
      if (Object.keys(input).length !== 1 || typeof input.code !== 'string') {
        throw new HttpError(400, 'invalid_invite', '请输入有效开通码。');
      }
      return sendJson(response, 200, await store.redeemWechatInvite(wechat.appId, bearerToken(request), input.code));
    }
    if (pathname === '/api/auth/logout' && method === 'POST') {
      await requireWechatSession(request);
      request.resume();
      await store.revokeWechatSession(wechat.appId, bearerToken(request));
      response.writeHead(204, { 'Cache-Control': 'no-store' });
      return response.end();
    }

    if (pathname === '/admin' && method === 'GET') {
      response.writeHead(302, { Location: '/admin/', 'Cache-Control': 'no-store' });
      return response.end();
    }
    if (pathname === '/m' && method === 'GET') {
      response.writeHead(302, { Location: '/m/', 'Cache-Control': 'no-store' });
      return response.end();
    }
    const mobileAsset = MOBILE_ASSETS.get(pathname);
    if (mobileAsset && method === 'GET') return sendAdminAsset(response, mobileAsset, MOBILE_WEB_ROOT);
    const adminAsset = ADMIN_ASSETS.get(pathname);
    if (adminAsset && method === 'GET') {
      return sendAdminAsset(response, adminAsset);
    }

    if (pathname === '/api/admin/operations' && method === 'GET') {
      await authorizeAdmin(request);
      return sendJson(response, 200, await store.getAdminOperations());
    }

    if (pathname === '/api/admin/merchants' && method === 'GET') {
      await authorizeAdmin(request);
      const merchants = wechat ? await store.listWechatMerchants(wechat.appId) : await store.listMerchants();
      return sendJson(response, 200, await Promise.all(merchants.map(async merchant => ({ ...merchant, mediaUsage: await store.getMediaUsage(merchant.id) }))));
    }
    if (pathname === '/api/admin/merchants' && method === 'POST') {
      await authorizeAdmin(request);
      const input = await readJson(request);
      await authorizeAdmin(request);
      return sendJson(response, 201, await store.createMerchant(input.name, input));
    }

    const inviteRoute = /^\/api\/admin\/merchants\/([\w-]+)\/invites$/.exec(pathname);
    if (inviteRoute && method === 'POST') {
      await authorizeAdmin(request);
      request.resume();
      return sendJson(response, 201, await store.issueInvite(inviteRoute[1], wechat ? { appId: wechat.appId } : {}));
    }
    const adminMerchantRoute = /^\/api\/admin\/merchants\/([\w-]+)$/.exec(pathname);
    if (adminMerchantRoute && method === 'GET') {
      await authorizeAdmin(request);
      return sendJson(response, 200, await store.getMerchantDetails(adminMerchantRoute[1], wechat ? { appId: wechat.appId } : {}));
    }
    if (adminMerchantRoute && method === 'PATCH') {
      await authorizeAdmin(request);
      const input = await readJson(request);
      await authorizeAdmin(request);
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new HttpError(400, 'invalid_input', '请提供有效的账号更新字段。');
      }
      if (Object.hasOwn(input, 'name')) {
        if (Object.keys(input).some(key => key !== 'name')) {
          throw new HttpError(400, 'invalid_input', '请提供有效的账号更新字段。');
        }
        return sendJson(response, 200, await store.updateMerchantConfig(adminMerchantRoute[1], { name: input.name }));
      }
      const { enabled } = input;
      return sendJson(response, 200, await store.setMerchantEnabled(adminMerchantRoute[1], enabled));
    }
    const configRoute = /^\/api\/admin\/merchants\/([\w-]+)\/config$/.exec(pathname);
    if (configRoute && method === 'PATCH') {
      await authorizeAdmin(request);
      const input = await readJson(request);
      await authorizeAdmin(request);
      return sendJson(response, 200, await store.updateMerchantConfig(configRoute[1], input));
    }

    // The local administrator supplies a synthetic identity for development.
    if (pathname === '/api/dev/sessions' && method === 'POST') {
      await authorizeAdmin(request);
      const input = await readJson(request);
      await authorizeAdmin(request);
      const merchant = await store.findMerchantForIdentity(input.openId);
      const openId = input.openId.trim();
      const time = now();
      for (const [token, session] of sessions) {
        if (session.expiresAt <= time) sessions.delete(token);
      }
      const token = randomBytes(32).toString('base64url');
      const expiresAt = time + sessionTtlMs;
      sessions.set(token, { openId, expiresAt });
      return sendJson(response, 201, { token, expiresAt: new Date(expiresAt).toISOString(), merchant });
    }
    if (pathname === '/api/dev/session' && method === 'GET') {
      const { openId } = requireSession(request, sessions, now);
      return sendJson(response, 200, { merchant: await store.findMerchantForIdentity(openId) });
    }
    if (pathname === '/api/dev/invite/redemptions' && method === 'POST') {
      const session = requireSession(request, sessions, now);
      const { code } = await readJson(request);
      return sendJson(response, 200, await store.redeemInvite(session.openId, code));
    }

    // A local fixture verifies scoping and guest navigation before the M4 sharing engine.
    if (pathname === '/api/dev/cards' && method === 'POST') {
      await authorizeAdmin(request);
      const { merchantId } = await readJson(request);
      await authorizeAdmin(request);
      const { name, description } = await store.getCompany(merchantId);
      const card = randomBytes(24).toString('base64url');
      testCards.set(card, { name, description });
      return sendJson(response, 201, { card });
    }
    const testCardRoute = /^\/api\/dev\/cards\/([A-Za-z0-9_-]{32})$/.exec(pathname);
    if (testCardRoute && method === 'GET') {
      const card = testCards.get(testCardRoute[1]);
      if (!card) throw new HttpError(404, 'dev_card_not_found', '本地测试名片已失效。');
      return sendJson(response, 200, card);
    }

    const companyRoute = /^\/api\/merchants\/([\w-]+)\/company$/.exec(pathname);
    if (companyRoute && method === 'GET') {
      const merchant = await requireMerchant(request, companyRoute[1], store, sessions, now, wechat);
      return sendJson(response, 200, await store.getCompany(merchant.id));
    }
    if (companyRoute && method === 'PUT') {
      await requireMerchant(request, companyRoute[1], store, sessions, now, wechat);
      const { name, description } = await readJson(request);
      const merchant = await requireMerchant(request, companyRoute[1], store, sessions, now, wechat);
      return sendJson(response, 200, await store.saveCompany(merchant.id, { name, description }));
    }

    const handlers = {
      store,
      getMerchant: (merchantId) => requireMerchant(request, merchantId, store, sessions, now, wechat),
      readJson,
      sendJson,
      mediaControls,
      publicationControls,
    };
    if (await dispatchLocalNotifications(request, response, url, handlers)) return;
    if (await dispatchLocalLeads(request, response, url, handlers)) {
      if (method === 'POST' && pathname.endsWith('/contact')) wakeNotifications();
      return;
    }
    if (await dispatchLocalCards(request, response, url, handlers)) return;
    if (await dispatchLocalContent(request, response, url, handlers)) return;

    throw new HttpError(404, 'route_not_found', '找不到接口。');
  }

  return (request, response, { signal } = {}) => {
    const work = () => dispatch(request, response);
    let pending;
    try {
      pending = storageContext
        ? storageContext.runRequest(storageContext.httpActor(request, { appId: wechat?.appId }), work,
          signal === undefined ? undefined : { signal }) : work();
    } catch (error) { pending = Promise.reject(error); }
    return Promise.resolve(pending).catch((error) => {
      request.resume();
      if (response.destroyed || response.writableEnded) return;
      if (error instanceof HttpError || error instanceof MerchantStoreError || error instanceof WechatLoginError
        || error instanceof UiConfigError || error instanceof AdminAuthError) {
        if (error.status === 429) response.setHeader('Retry-After', '60');
        sendJson(response, error.status, { error: { code: error.code, message: error.message } });
        return;
      }
      sendJson(response, 500, { error: { code: 'internal_error', message: '服务暂不可用，请稍后重试。' } });
    });
  };
}

export async function startLocalMerchantServer({
  filename = DEFAULT_DATABASE,
  adminConfiguration,
  port = DEFAULT_PORT,
  now = Date.now,
  sessionTtlMs = SESSION_LIFETIME_MS,
  sendNotification,
  wecomEncryptionKey,
  wecomFetch,
  wechatConfiguration,
  wechatFetch,
  authMode = 'wechat',
  platformContactDefaults,
  storageBackend,
  storageEnvironment,
  storeFactory = createStore,
  adminAuthFactory = createAdminAuth,
  storageContext,
  mobileEnabled = true,
  trustProxy = false,
  studioConfiguration,
  pipelineWorkerOptions,
} = {}) {
  if (process.env.NODE_ENV === 'production') throw new Error('请在开发环境启动本地测试服务。');
  if (storageContext !== undefined && (!storageContext || ['runRequest', 'runWorker', 'httpActor'].some(key => typeof storageContext[key] !== 'function'))) {
    throw new Error('隔离存储上下文配置无效。');
  }
  if (!['wechat', 'development'].includes(authMode)) throw new Error('登录模式配置无效。');
  if (authMode === 'development' && wechatConfiguration !== undefined) throw new Error('开发模式不能加载真实登录配置。');
  if (authMode === 'development' && (typeof filename !== 'string' || !filename.trim() || resolve(filename) === resolve(DEFAULT_DATABASE))) {
    throw new Error('开发认证必须显式指定独立测试数据库。');
  }
  if (!Number.isSafeInteger(sessionTtlMs) || sessionTtlMs < 1 || sessionTtlMs > 86_400_000) throw new Error('登录有效期配置无效。');
  const administrator = adminConfiguration === undefined ? readAdminConfiguration() : adminConfiguration;
  validateAdminConfiguration(administrator, { businessFilename: filename });
  const backend = resolveStorageBackend({ backend: storageBackend, environment: storageEnvironment });
  const wechat = authMode === 'wechat' ? {
    appId: wechatConfiguration?.appId,
    exchange: createWechatCodeExchange({ ...wechatConfiguration, fetchImpl: wechatFetch ?? globalThis.fetch }),
  } : null;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('CARD_DEV_PORT 无效。');

  const databasePath = resolve(filename);
  const store = await storeFactory({ backend, filename: databasePath,
    options: { now, sendNotification, wecomEncryptionKey, wecomFetch, authMode, platformContactDefaults } });
  let adminAuth;
  try {
    adminAuth = await adminAuthFactory({ backend, configuration: administrator, businessFilename: databasePath, now });
  } catch (error) {
    await store.close();
    throw error;
  }
  let notificationWork;
  let stopping = false;
  const wakeNotifications = () => {
    if (stopping || notificationWork) return;
    notificationWork = Promise.resolve().then(() => storageContext
      ? storageContext.runWorker(() => store.drainNotifications()) : store.drainNotifications()).catch(() => {
      console.warn('本地通知队列暂时无法处理，将重新检查。');
    }).finally(() => { notificationWork = undefined; });
  };
  const resolvedStudioConfiguration = studioConfiguration === undefined
    ? readStudioConfiguration(process.env) : studioConfiguration;
  const pipelineWorker = createMobileAiPipelineWorker({
    store, storageContext, now, studioConfiguration: resolvedStudioConfiguration, ...(pipelineWorkerOptions || {}),
  });
  const server = createServer(createMerchantHttpHandler({ store, adminAuth, now, sessionTtlMs, wakeNotifications, wechat, storageContext,
    mediaControls: storageContext?.mediaControls, publicationControls: storageContext?.publicationControls, mobileEnabled,
    publicOrigin: administrator.publicOrigin, trustProxy, wakePipeline: () => pipelineWorker.wake(),
    studioConfiguration: resolvedStudioConfiguration }));
  try {
    await new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(port, LOOPBACK, resolveListen);
    });
  } catch (error) {
    try { await adminAuth.close(); } finally { await store.close(); }
    throw error;
  }

  const notificationTimer = setInterval(wakeNotifications, NOTIFICATION_RECHECK_MS);
  notificationTimer.unref();
  wakeNotifications();
  pipelineWorker.start();
  let closePromise;
  return {
    url: `http://${LOOPBACK}:${server.address().port}`,
    close: () => closePromise ??= new Promise((resolveClose, rejectClose) => {
      stopping = true;
      clearInterval(notificationTimer);
      const pipelineClosed = pipelineWorker.close();
      server.close(async (error) => {
        try {
          await notificationWork;
          await pipelineClosed;
          try { await adminAuth.close(); } finally { await store.close(); }
          if (error) throw error;
          resolveClose();
        } catch (closeError) {
          rejectClose(closeError);
        }
      });
    }),
  };
}

if (import.meta.main) {
  try {
    const filename = process.env.CARD_DEV_DB_PATH ?? DEFAULT_DATABASE;
    const authMode = process.env.CARD_AUTH_MODE ?? 'wechat';
    const rootConfig = JSON.parse(await readFile(new URL('../../project.config.json', import.meta.url), 'utf8'));
    const wechatConfiguration = authMode === 'wechat' ? await readWechatConfiguration(
      process.env.CARD_WECHAT_CONFIG_PATH ?? join(dirname(resolve(filename)), 'wechat-login.json'),
      { expectedAppId: rootConfig.appid },
    ) : undefined;
    const keyPath = join(dirname(resolve(filename)), 'wecom-encryption-key');
    const wecomEncryptionKey = process.env.CARD_WECOM_ENCRYPTION_KEY
      ?? await readFile(keyPath, 'utf8').then(value => value.trim(), error => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
      });
    const service = await startLocalMerchantServer({
      filename,
      port: Number(process.env.CARD_DEV_PORT ?? DEFAULT_PORT),
      wecomEncryptionKey,
      authMode,
      wechatConfiguration,
      mobileEnabled: process.env.CARD_MOBILE_ENABLED !== '0',
    });
    console.log(`本地账号开发服务 ${service.url}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
