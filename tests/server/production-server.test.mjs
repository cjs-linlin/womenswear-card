import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { test } from 'node:test';
import rootConfiguration from '../../project.config.json' with { type: 'json' };
import { checkOrigin, cookieAttributes, readToken, AdminAuthError } from '../../src/server/storage/domain/admin-auth.mjs';
import { startProductionMerchantServer, runProductionCli, ProductionShutdownError } from '../../src/server/production-server.mjs';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';

const ORIGIN = 'https://admin.production.invalid';
const HOST = new URL(ORIGIN).host;
const TOKEN = 's'.repeat(43);
const forbiddenNetwork = async () => { throw new Error('External transport forbidden in offline production test'); };

function environment(patch = {}) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  return {
    NODE_ENV: 'production', PORT: '8080', CARD_STORAGE_BACKEND: 'cloudbase-pg', CARD_CLOUDBASE_PG_ENABLED: '1',
    CARD_CLOUDBASE_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438', CARD_CLOUDBASE_REGION: 'ap-shanghai',
    CARD_CLOUDBASE_BASE_URL: 'https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com',
    CARD_CLOUDBASE_STORAGE_BUCKET: 'card-business-private',
    CLOUDBASE_APIKEY: `${encode({ alg: 'HS256' })}.${encode({ role: 'service_role' })}.${Buffer.from('synthetic-signature').toString('base64url')}`,
    CARD_WECHAT_APP_ID: rootConfiguration.appid, CARD_WECHAT_APP_SECRET: 'a'.repeat(32),
    ADMIN_USERNAME: 'synthetic-operator', ADMIN_PASSWORD: 'Synthetic-password-123', ADMIN_PUBLIC_ORIGIN: ORIGIN,
    CARD_WECOM_ENCRYPTION_KEY: Buffer.alloc(32, 23).toString('base64url'), ...patch,
  };
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function createServices(overrides = {}) {
  const counts = { close: 0, runRequest: 0, runWorker: 0, drain: 0, operations: 0 };
  const settings = { publicOrigin: ORIGIN };
  const adminAuth = {
    enabled: true, readToken,
    checkOrigin: request => checkOrigin(settings, request),
    checkLoginAttempt: request => checkOrigin(settings, request),
    login: async () => ({ token: TOKEN, expiresAt: Date.now() + 3600000, admin: { id: 'synthetic-operator' } }),
    setCookie: (token, expiresAt, request) => `card_admin_session=${token}; ${cookieAttributes(settings, request)}`,
    clearCookie: request => `card_admin_session=; ${cookieAttributes(settings, request)}; Max-Age=0`,
    requireSession(request) {
      if (readToken(request) !== TOKEN) throw new AdminAuthError(401, 'admin_session_required', '登录已过期，请重新登录。');
      return { admin: { id: 'synthetic-operator' } };
    },
    revoke: async () => {},
  };
  const services = {
    ready: true, adminAuth,
    store: {
      getAdminOperations: async () => { counts.operations++; return { status: 'synthetic' }; },
      getPlatformContact: async () => ({ note: '', wechatId: '', phone: '', qrAssetId: null }),
      drainNotifications: async () => { counts.drain++; },
    },
    runRequest: (actor, work) => { counts.runRequest++; return Promise.resolve().then(work); },
    runWorker: work => { counts.runWorker++; return Promise.resolve().then(work); },
    httpActor: () => ({ kind: 'public' }),
    close: async () => { counts.close++; },
    ...overrides,
  };
  return { services, counts };
}

async function fixture(t, options = {}) {
  const data = createServices(options.services);
  let input, factoryCalls = 0;
  const service = await startProductionMerchantServer({ environment: environment(options.environment), port: 0,
    wechatFetch: forbiddenNetwork, storageServicesFactory: async value => { factoryCalls++; input = value; return data.services; } });
  t.after(() => service.close().catch(() => {}));
  return { ...data, service, get input() { return input; }, get factoryCalls() { return factoryCalls; } };
}

function call(service, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ hostname: '127.0.0.1', port: service.port, path, method,
      headers: { Host: HOST, ...headers }, agent: false }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end(body);
  });
}

test('production serves the fixed admin allowlist and health endpoints from one port with one storage bundle', async t => {
  const f = await fixture(t);
  assert.equal(f.factoryCalls, 1);
  assert.equal(f.service.host, '0.0.0.0');
  assert.equal(f.input.backend, 'cloudbase-pg');
  assert.equal(f.input.options.authMode, 'wechat');
  assert.equal(f.input.options.workerEnabled, false);
  for (const path of ['/healthz', '/livez', '/readyz']) {
    const result = await call(f.service, path);
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { status: 'ok' });
    assert.equal(result.headers['cache-control'], 'no-store');
  }
  assert.equal((await call(f.service, '/readyz', { method: 'HEAD' })).body, '');
  const dockerfile = await readFile(new URL('../../Dockerfile', import.meta.url), 'utf8');
  const healthCommand = JSON.parse(/^  CMD (\[.*\])$/m.exec(dockerfile)[1]);
  const dockerProbe = spawn(process.execPath, healthCommand.slice(1), {
    windowsHide: true, env: { SystemRoot: process.env.SystemRoot, ADMIN_PUBLIC_ORIGIN: ORIGIN, PORT: String(f.service.port) },
    stdio: 'ignore',
  });
  const probeExit = await new Promise((resolve, reject) => { dockerProbe.once('error', reject); dockerProbe.once('exit', resolve); });
  assert.equal(probeExit, 0, 'the exact Docker health-check command works against the canonical Host');
  assert.equal((await call(f.service, '/healthz', { method: 'POST' })).status, 405);
  assert.equal(f.counts.runRequest, 0, 'health checks do not enter the business runtime');
  const redirect = await call(f.service, '/admin');
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.location, '/admin/');
  const page = await call(f.service, '/admin/');
  assert.equal(page.status, 200);
  assert.equal(page.headers['x-card-publication-protocol'], 'v2');
  assert.match(page.body, /<html/);
  const mobileRedirect = await call(f.service, '/m');
  assert.equal(mobileRedirect.status, 302);
  assert.equal(mobileRedirect.headers.location, '/m/');
  const mobilePage = await call(f.service, '/m/');
  assert.equal(mobilePage.status, 200);
  assert.match(mobilePage.body, /<html/);
  const verification = await call(f.service, '/db88ad9508bfe999518e45414826e70b.txt');
  assert.equal(verification.status, 200);
  assert.equal(verification.headers['content-type'], 'text/plain; charset=utf-8');
  assert.equal(verification.headers['content-length'], '40');
  assert.equal(verification.body, '86e9bbd5fd74b11f8bd15c41193c3fa2e2e1c603');
  const verificationHead = await call(f.service, '/db88ad9508bfe999518e45414826e70b.txt', { method: 'HEAD' });
  assert.equal(verificationHead.status, 200);
  assert.equal(verificationHead.body, '');
  assert.equal(verificationHead.headers['content-length'], '40');
  assert.equal((await call(f.service, '/db88ad9508bfe999518e45414826e70b.txt', { method: 'POST' })).status, 405);
  for (const path of ['/admin/app.js', '/admin/styles.css', '/admin/platform-contact.js']) assert.equal((await call(f.service, path)).status, 200);
  assert.equal((await call(f.service, '/api/dev/sessions', { method: 'POST' })).status, 404);
  assert.equal(f.counts.drain, 0);
  assert.equal(f.counts.runWorker, 0, 'worker off never claims jobs');
  await f.service.close();
  assert.equal(f.counts.close, 1);
});

test('CARD_MOBILE_ENABLED=0 closes /m and every mobile endpoint while admin and health stay available', async t => {
  const f = await fixture(t, { environment: { CARD_MOBILE_ENABLED: '0' } });
  assert.equal(f.factoryCalls, 1);
  assert.equal(f.input.options.authMode, 'wechat');
  for (const path of ['/healthz', '/livez', '/readyz']) {
    const result = await call(f.service, path);
    assert.equal(result.status, 200, path);
    assert.deepEqual(JSON.parse(result.body), { status: 'ok' });
  }
  assert.equal((await call(f.service, '/admin/')).status, 200);
  const adminHeaders = { Cookie: `card_admin_session=${TOKEN}`, Origin: ORIGIN };
  const jsonHeaders = { Origin: ORIGIN, 'Content-Type': 'application/json' };
  const closed = [
    ['/m', {}],
    ['/m?from=bookmark', {}],
    ['/m/', {}],
    ['/m/app.js', {}],
    ['/m/styles.css', {}],
    ['/m/manifest.webmanifest', {}],
    ['/api/mobile/auth/login', { method: 'POST', headers: jsonHeaders, body: '{"phone":"13800000001","password":"Synthetic-password-2026!"}' }],
    ['/api/mobile/auth/session', {}],
    ['/api/mobile/products', { method: 'POST', headers: jsonHeaders, body: '{"name":"不得写入","description":"","categoryId":"","mediaIds":[]}' }],
    ['/api/mobile/home/layout', { method: 'PUT', headers: jsonHeaders, body: '{}' }],
    ['/api/mobile/media/synthetic-media', { method: 'GET', headers: { Range: 'bytes=0-1' } }],
    ['/api/admin/merchants/synthetic-merchant/mobile-credentials', { headers: adminHeaders }],
    ['/api/admin/merchants/synthetic-merchant/mobile-credentials', { method: 'PUT', headers: { ...adminHeaders, 'Content-Type': 'application/json' }, body: '{"phone":"13800000001","password":"Synthetic-password-2026!"}' }],
  ];
  for (const [path, options] of closed) {
    const result = await call(f.service, path, options);
    assert.equal(result.status, 503, path);
    assert.deepEqual(JSON.parse(result.body).error, { code: 'mobile_disabled', message: '手机工作台暂未开放。' }, path);
  }
  assert.equal(f.counts.operations, 0, 'closed mobile requests never reach business storage');
  const admin = await call(f.service, '/api/admin/operations', { headers: adminHeaders });
  assert.equal(admin.status, 200);
  assert.equal(f.counts.operations, 1);
});

test('readiness remains false until the shared runtime reports verified readiness', async t => {
  const f = await fixture(t, { services: { ready: false } });
  assert.equal((await call(f.service, '/healthz')).status, 200);
  assert.deepEqual(JSON.parse((await call(f.service, '/readyz')).body), { status: 'not_ready' });
  assert.equal((await call(f.service, '/readyz')).status, 503);
  assert.equal((await call(f.service, '/api/public/platform-contact')).status, 503);
  assert.equal(f.counts.runRequest, 0);
});

test('production rejects raw traversal, arbitrary Host and forged forwarded hosts', async t => {
  const f = await fixture(t);
  for (const path of ['/admin/../project.config.json', '/admin/%2e%2e/project.config.json', '/admin/%2fapp.js',
    '/admin/%5capp.js', '/admin//app.js', '//admin/app.js', '/admin/%00', '/admin/%ZZ', 'https://attacker.invalid/admin/']) {
    assert.equal((await call(f.service, path)).status, 400, path);
  }
  for (const host of ['attacker.invalid', 'localhost', HOST + '.']) {
    const result = await call(f.service, '/admin/', { headers: { Host: host, 'X-Forwarded-Host': HOST,
      'X-Forwarded-Proto': 'https', Forwarded: `host=${HOST};proto=https` } });
    assert.equal(result.status, 400, host);
    assert.equal(JSON.parse(result.body).error.code, 'production_host_required');
  }
  assert.equal((await call(f.service, '/healthz', { headers: { Host: 'attacker.invalid', 'X-Forwarded-Host': HOST } })).status, 400);
  assert.equal((await call(f.service, '/admin/', { headers: { 'X-Forwarded-Host': 'attacker.invalid' } })).status, 200);
});

test('same fixed HTTPS Origin and existing administrator authorization apply behind the proxy', async t => {
  const f = await fixture(t);
  const loginBody = JSON.stringify({ username: 'synthetic-operator', password: 'Synthetic-password-123' });
  for (const origin of [undefined, 'null', 'https://attacker.invalid', ORIGIN + '/']) {
    const result = await call(f.service, '/api/admin/auth/login', { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}),
        'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': HOST }, body: loginBody });
    assert.equal(result.status, 403);
  }
  const login = await call(f.service, '/api/admin/auth/login', { method: 'POST',
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: loginBody });
  assert.equal(login.status, 200);
  assert.match(login.headers['set-cookie'][0], /; Secure/);
  assert.match(login.headers['set-cookie'][0], /HttpOnly; SameSite=Lax/);
  const cookie = `card_admin_session=${TOKEN}`;
  assert.equal((await call(f.service, '/api/admin/operations', { headers: { Cookie: cookie, Origin: ORIGIN } })).status, 200);
  assert.equal((await call(f.service, '/api/admin/operations')).status, 401);
  assert.equal((await call(f.service, '/api/admin/operations', { headers: { Cookie: cookie, Origin: 'https://attacker.invalid' } })).status, 403);
});

test('mobile APIs trust the validated HTTPS public origin behind the TLS proxy', async t => {
  const store = new Proxy({}, { get: (_target, property) => {
    if (property === 'mobileGetSession') return async () => { throw new MerchantStoreError('mobile_session_required', 401, '登录已过期，请重新登录。'); };
    if (property === 'mobileLogin') return async () => ({ token: TOKEN, expiresAt: Date.now() + 3600000, merchant: { id: 'synthetic' } });
    return async () => { throw new Error('unexpected mobile capability'); };
  } });
  const f = await fixture(t, { services: { store } });
  const session = await call(f.service, '/api/mobile/auth/session');
  assert.equal(session.status, 401);
  assert.equal(JSON.parse(session.body).error.code, 'mobile_session_required');
  assert.match(session.headers['set-cookie'][0], /; Secure/);
  const rejected = await call(f.service, '/api/mobile/auth/login', { method: 'POST',
    headers: { Origin: 'https://attacker.invalid', 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '13800000001', password: 'Synthetic-mobile-2026!' }) });
  assert.equal(rejected.status, 403);
  assert.equal(JSON.parse(rejected.body).error.code, 'mobile_origin_denied');
  const login = await call(f.service, '/api/mobile/auth/login', { method: 'POST',
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '13800000001', password: 'Synthetic-mobile-2026!' }) });
  assert.equal(login.status, 200);
  assert.match(login.headers['set-cookie'][0], /^card_mobile_session=.*; Path=\/api\/mobile; HttpOnly; SameSite=Strict; Secure/);
});

test('close is idempotent, marks readiness false and waits for accepted request work before closing the bundle', async t => {
  const entered = deferred(), finish = deferred(), events = [];
  const data = createServices();
  data.services.store.getAdminOperations = async () => {
    entered.resolve(); await finish.promise; events.push('accepted-finished'); return { ok: true };
  };
  data.services.close = async () => { events.push('runtime-closed'); };
  const service = await startProductionMerchantServer({ environment: environment(), port: 0, storageServices: data.services, wechatFetch: forbiddenNetwork });
  t.after(() => { finish.resolve(); return service.close(); });
  const pending = call(service, '/api/admin/operations', { headers: { Cookie: `card_admin_session=${TOKEN}`, Origin: ORIGIN } });
  await entered.promise;
  const closing = service.close();
  assert.strictEqual(service.close(), closing);
  assert.equal(service.isReady(), false);
  await pause(25);
  assert.deepEqual(events, []);
  await assert.rejects(call(service, '/api/admin/operations'), error => ['ECONNREFUSED', 'ECONNRESET'].includes(error.code));
  finish.resolve();
  assert.equal((await pending).status, 200);
  await closing;
  assert.deepEqual(events, ['accepted-finished', 'runtime-closed']);
});

test('only the enabled inline worker drains, and shutdown waits for the current worker before closing storage', async t => {
  const entered = deferred(), finish = deferred(), events = [];
  const data = createServices();
  data.services.store.drainNotifications = async () => { data.counts.drain++; entered.resolve(); await finish.promise; events.push('worker-finished'); };
  data.services.close = async () => { events.push('runtime-closed'); };
  const service = await startProductionMerchantServer({ environment: environment({ CARD_NOTIFICATION_WORKER_ENABLED: '1',
    CARD_NOTIFICATION_SEND_ENABLED: '1' }), port: 0, storageServices: data.services, wechatFetch: forbiddenNetwork });
  t.after(() => { finish.resolve(); return service.close(); });
  await entered.promise;
  const closing = service.close();
  await pause(25);
  assert.deepEqual(events, []);
  finish.resolve(); await closing;
  assert.equal(data.counts.runWorker, 1);
  assert.equal(data.counts.drain, 1);
  assert.deepEqual(events, ['worker-finished', 'runtime-closed']);
});

test('shutdown has a bounded deadline and seals storage when accepted work stalls', async t => {
  const entered = deferred(), finish = deferred();
  const data = createServices();
  data.services.store.getAdminOperations = async () => { entered.resolve(); await finish.promise; return {}; };
  const service = await startProductionMerchantServer({ environment: environment({ CARD_SHUTDOWN_TIMEOUT_MS: '100' }),
    port: 0, storageServices: data.services, wechatFetch: forbiddenNetwork });
  const pending = call(service, '/api/admin/operations', { headers: { Cookie: `card_admin_session=${TOKEN}` } }).catch(error => error);
  t.after(async () => { finish.resolve(); await pending; await service.close().catch(() => {}); });
  await entered.promise;
  const started = performance.now();
  const closing = service.close();
  await assert.rejects(closing, ProductionShutdownError);
  assert.ok(performance.now() - started < 2000);
  assert.strictEqual(service.close(), closing);
  assert.equal(data.counts.close, 1);
  finish.resolve(); await pending;
});

test('production rejects an HTTP deadline above 55 seconds before opening storage', async () => {
  for (const requestTimeoutMs of [55_001, 900_000]) {
    let opened = false;
    await assert.rejects(startProductionMerchantServer({ environment: environment(), port: 0, requestTimeoutMs,
      storageServicesFactory: async () => { opened = true; return createServices().services; }, wechatFetch: forbiddenNetwork }),
    error => error.name === 'ProductionConfigurationError');
    assert.equal(opened, false);
  }
});

test('the total HTTP deadline aborts the shared request signal and closes the transport', { timeout: 5000 }, async t => {
  const entered = deferred(), finish = deferred();
  const data = createServices();
  let requestSignal;
  data.services.runRequest = (actor, work, options) => { requestSignal = options.signal; return Promise.resolve().then(work); };
  data.services.store.getAdminOperations = async () => { entered.resolve(); await finish.promise; return {}; };
  const service = await startProductionMerchantServer({ environment: environment(), port: 0, requestTimeoutMs: 40,
    storageServices: data.services, wechatFetch: forbiddenNetwork });
  const pending = call(service, '/api/admin/operations', { headers: { Cookie: `card_admin_session=${TOKEN}` } }).catch(error => error);
  t.after(async () => { finish.resolve(); await pending; await service.close(); });
  await entered.promise;
  const result = await pending;
  assert.equal(requestSignal.aborted, true);
  assert.ok(result instanceof Error);
  assert.equal(service.isReady(), true);
  finish.resolve();
});

test('import installs no signal listeners; only the CLI runner handles SIGTERM and SIGINT without leaking errors', async () => {
  const before = ['SIGTERM', 'SIGINT'].map(name => process.listenerCount(name));
  await import('../../src/server/production-server.mjs?no-side-effects');
  assert.deepEqual(['SIGTERM', 'SIGINT'].map(name => process.listenerCount(name)), before);
  for (const signal of ['SIGTERM', 'SIGINT']) {
    const processImpl = new EventEmitter();
    processImpl.exit = code => { throw new Error(`unexpected forced exit ${code}`); };
    const gate = deferred(); let closes = 0;
    await runProductionCli({ startServer: async () => ({ close: () => { closes++; return gate.promise; } }),
      processImpl, logger: { log() {}, error() {} } });
    processImpl.emit(signal);
    processImpl.emit(signal === 'SIGTERM' ? 'SIGINT' : 'SIGTERM');
    assert.equal(closes, 1);
    gate.resolve(); await pause(0);
    assert.equal(processImpl.exitCode, 0);
  }
  const processImpl = new EventEmitter(), messages = [];
  await runProductionCli({ startServer: async () => { throw new Error('synthetic-secret-should-not-escape'); },
    processImpl, logger: { log() {}, error(message) { messages.push(message); } } });
  assert.equal(processImpl.exitCode, 1);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].includes('synthetic-secret'), false);
});

test('the local server still rejects production before its store factory can run', async () => {
  const previous = process.env.NODE_ENV;
  let opened = false;
  try {
    process.env.NODE_ENV = 'production';
    await assert.rejects(startLocalMerchantServer({ storeFactory: () => { opened = true; } }), /开发环境/);
    assert.equal(opened, false);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});
