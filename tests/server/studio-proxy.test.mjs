import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import rootConfiguration from '../../project.config.json' with { type: 'json' };
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { parseProductionConfig } from '../../src/server/production-config.mjs';
import { startProductionMerchantServer } from '../../src/server/production-server.mjs';
import { readStudioConfiguration, STUDIO_UPSTREAM_TIMEOUT_MS } from '../../src/server/studio-proxy.mjs';
import { AdminAuthError, checkOrigin, readToken } from '../../src/server/storage/domain/admin-auth.mjs';
import { FIXTURE_ADMIN_PASSWORD, FIXTURE_ADMIN_USERNAME, adminTestOptions } from '../support/admin-fixture.mjs';

const SERVER_TOKEN = 'synthetic-server-studio-token';
const FORGED_TOKEN = 'synthetic-forged-studio-token';

function productionEnvironment(patch = {}) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  return {
    NODE_ENV: 'production', PORT: '8080', CARD_STORAGE_BACKEND: 'cloudbase-pg', CARD_CLOUDBASE_PG_ENABLED: '1',
    CARD_CLOUDBASE_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438', CARD_CLOUDBASE_REGION: 'ap-shanghai',
    CARD_CLOUDBASE_BASE_URL: 'https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com',
    CARD_CLOUDBASE_STORAGE_BUCKET: 'card-business-private',
    CLOUDBASE_APIKEY: `${encode({ alg: 'HS256' })}.${encode({ role: 'service_role' })}.${Buffer.from('synthetic-signature').toString('base64url')}`,
    CARD_WECHAT_APP_ID: rootConfiguration.appid, CARD_WECHAT_APP_SECRET: 'a'.repeat(32),
    ADMIN_USERNAME: 'synthetic-operator', ADMIN_PASSWORD: 'Synthetic-password-123',
    ADMIN_PUBLIC_ORIGIN: 'https://admin.production.invalid',
    CARD_WECOM_ENCRYPTION_KEY: Buffer.alloc(32, 23).toString('base64url'), ...patch,
  };
}

async function startMockStudio(t) {
  const requests = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      const body = Buffer.concat(chunks);
      requests.push({ method: request.method, url: request.url, headers: request.headers, body });
      const token = request.headers['x-studio-internal-token'];
      if (token !== SERVER_TOKEN) {
        response.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: '内部令牌无效或缺失' } }));
        return;
      }
      const path = request.url.split('?')[0];
      if (path === '/admin/studio') {
        response.writeHead(307, { Location: '/admin/studio/' });
        response.end();
        return;
      }
      if (path === '/admin/studio/') {
        response.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': "frame-ancestors 'self'",
          'X-Studio-Upstream': 'synthetic',
        });
        response.end('<!doctype html><html><body><h1 id="studio-ok">Studio</h1></body></html>');
        return;
      }
      if (path === '/admin/studio/api/state') {
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({
          ok: true, token, cookie: request.headers.cookie ?? null, authorization: request.headers.authorization ?? null,
          host: request.headers.host ?? null, origin: request.headers.origin ?? null,
        }));
        return;
      }
      if (path === '/admin/studio/api/upload') {
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({
          ok: true, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex'),
          contentType: request.headers['content-type'] ?? null, contentLength: request.headers['content-length'] ?? null,
          token, cookie: request.headers.cookie ?? null,
        }));
        return;
      }
      if (path === '/admin/studio/api/slow') {
        setTimeout(() => {
          response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ ok: true, delayed: true }));
        }, 120);
        return;
      }
      if (path === '/admin/studio/api/chunks') {
        response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.write('first-');
        setTimeout(() => response.end('second'), 80);
        return;
      }
      response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'not found' } }));
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  return { origin: `http://127.0.0.1:${server.address().port}`, requests };
}

async function startCard(t, { studioConfiguration, prefix = 'card-studio-proxy-' } = {}) {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  const filename = join(directory, 'business.sqlite');
  const service = await startLocalMerchantServer({
    ...adminTestOptions(prefix + randomBytes(4).toString('hex')),
    authMode: 'development', filename, port: 0, studioConfiguration,
  });
  t.after(async () => {
    await service.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return service;
}

async function login(service) {
  const response = await fetch(service.url + '/api/admin/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: service.url },
    body: JSON.stringify({ username: FIXTURE_ADMIN_USERNAME, password: FIXTURE_ADMIN_PASSWORD }),
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^card_admin_session=/);
  return cookie;
}

test('studio configuration is optional, disables on incomplete or invalid input and never throws', () => {
  assert.deepEqual(readStudioConfiguration({}), { enabled: false });
  assert.deepEqual(readStudioConfiguration({ STUDIO_UPSTREAM_URL: 'http://host.docker.internal:18090' }), { enabled: false });
  assert.deepEqual(readStudioConfiguration({ STUDIO_INTERNAL_TOKEN: SERVER_TOKEN }), { enabled: false });
  for (const [url, token] of [
    ['ftp://host:18090', SERVER_TOKEN], ['http://user:pass@host:18090', SERVER_TOKEN],
    ['http://host:18090/prefix', SERVER_TOKEN], ['http://host:18090?x=1', SERVER_TOKEN],
    ['http://host:18090', 'bad token'], ['not-a-url', SERVER_TOKEN],
  ]) assert.deepEqual(readStudioConfiguration({ STUDIO_UPSTREAM_URL: url, STUDIO_INTERNAL_TOKEN: token }), { enabled: false });
  assert.deepEqual(readStudioConfiguration({ STUDIO_UPSTREAM_URL: ' http://host.docker.internal:18090/ ', STUDIO_INTERNAL_TOKEN: ` ${SERVER_TOKEN} ` }),
    { enabled: true, upstreamUrl: 'http://host.docker.internal:18090', internalToken: SERVER_TOKEN });
  const disabled = parseProductionConfig(productionEnvironment());
  assert.deepEqual(disabled.studioConfiguration, { enabled: false });
  const enabled = parseProductionConfig(productionEnvironment({ STUDIO_UPSTREAM_URL: 'http://host.docker.internal:18090', STUDIO_INTERNAL_TOKEN: SERVER_TOKEN }));
  assert.deepEqual(enabled.studioConfiguration, { enabled: true, upstreamUrl: 'http://host.docker.internal:18090', internalToken: SERVER_TOKEN });
  assert.ok(STUDIO_UPSTREAM_TIMEOUT_MS >= 120_000);
});

test('local HTTP proxy requires the admin session, strips forged token and cookie, injects server token and streams', async t => {
  const upstream = await startMockStudio(t);
  const service = await startCard(t, {
    studioConfiguration: { enabled: true, upstreamUrl: upstream.origin, internalToken: SERVER_TOKEN },
  });

  const unauthenticatedPage = await fetch(service.url + '/admin/studio/', { redirect: 'manual', headers: { Accept: 'text/html' } });
  assert.equal(unauthenticatedPage.status, 302);
  assert.equal(unauthenticatedPage.headers.get('location'), '/admin/');
  const unauthenticatedApi = await fetch(service.url + '/admin/studio/api/state', { redirect: 'manual' });
  assert.equal(unauthenticatedApi.status, 401);
  assert.equal((await unauthenticatedApi.json()).error.code, 'admin_session_required');
  const unauthenticatedStatic = await fetch(service.url + '/admin/studio/static/app.js');
  assert.equal(unauthenticatedStatic.status, 401);
  assert.equal(upstream.requests.length, 0, 'unauthenticated requests must never reach the studio upstream');

  const cookie = await login(service);
  const page = await fetch(service.url + '/admin/studio/', {
    headers: { Cookie: cookie, Accept: 'text/html', 'X-Studio-Internal-Token': FORGED_TOKEN },
  });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('content-security-policy'), "frame-ancestors 'self'");
  assert.equal(page.headers.get('x-studio-upstream'), 'synthetic');
  assert.match(await page.text(), /studio-ok/);
  const pageUpstream = upstream.requests.at(-1);
  assert.equal(pageUpstream.headers['x-studio-internal-token'], SERVER_TOKEN);
  assert.equal(pageUpstream.headers.cookie, undefined, 'admin session cookie must not be forwarded upstream');
  assert.equal(pageUpstream.headers.host, new URL(upstream.origin).host);

  const state = await fetch(service.url + '/admin/studio/api/state?from=test', {
    headers: { Cookie: cookie, Origin: service.url, Authorization: 'Bearer client-secret', 'X-Studio-Internal-Token': FORGED_TOKEN },
  });
  assert.equal(state.status, 200);
  assert.deepEqual(await state.json(), {
    ok: true, token: SERVER_TOKEN, cookie: null, authorization: null,
    host: new URL(upstream.origin).host, origin: null,
  });

  const payload = Buffer.alloc(1024 * 1024 + 123, 7);
  const body = new FormData();
  body.append('file', new Blob([payload], { type: 'image/jpeg' }), 'large.jpg');
  const upload = await fetch(service.url + '/admin/studio/api/upload', {
    method: 'POST', headers: { Cookie: cookie, Origin: service.url, 'X-Studio-Internal-Token': FORGED_TOKEN }, body,
  });
  assert.equal(upload.status, 200);
  const uploaded = await upload.json();
  assert.ok(uploaded.bytes > payload.length);
  const uploadUpstream = upstream.requests.at(-1);
  assert.equal(uploaded.sha256, createHash('sha256').update(uploadUpstream.body).digest('hex'));
  assert.equal(uploaded.token, SERVER_TOKEN);
  assert.equal(uploaded.cookie, null);
  assert.equal(uploadUpstream.body.includes(payload), true, 'large multipart payload must arrive byte-for-byte');

  const redirect = await fetch(service.url + '/admin/studio', { redirect: 'manual', headers: { Cookie: cookie, Accept: 'text/html' } });
  assert.equal(redirect.status, 307);
  assert.equal(redirect.headers.get('location'), '/admin/studio/');

  const slow = await fetch(service.url + '/admin/studio/api/slow', { headers: { Cookie: cookie } });
  assert.equal(slow.status, 200);
  assert.deepEqual(await slow.json(), { ok: true, delayed: true });

  const chunks = await fetch(service.url + '/admin/studio/api/chunks', { headers: { Cookie: cookie } });
  assert.equal(chunks.status, 200);
  assert.equal(await chunks.text(), 'first-second');

  const beforeTraversal = upstream.requests.length;
  const traversal = await fetch(service.url + '/admin/studio/%2e%2e%2fsecret', { headers: { Cookie: cookie } });
  assert.equal(traversal.status, 400);
  assert.equal(upstream.requests.length, beforeTraversal);
});

test('studio submodule returns 503 when unconfigured without affecting core card routes', async t => {
  const service = await startCard(t, { studioConfiguration: { enabled: false } });
  const cookie = await login(service);
  for (const path of ['/admin/studio/', '/admin/studio/api/internal/outputs?kind=generated&limit=40']) {
    const response = await fetch(service.url + path, { headers: { Cookie: cookie, Accept: path.endsWith('/') ? 'text/html' : 'application/json' } });
    assert.equal(response.status, 503, path);
    assert.equal((await response.json()).error.code, 'studio_not_configured');
  }
  assert.equal((await fetch(service.url + '/admin/')).status, 200);
  assert.equal((await fetch(service.url + '/api/admin/auth/session', { headers: { Cookie: cookie } })).status, 200);
  const unauthPage = await fetch(service.url + '/admin/studio/', { redirect: 'manual', headers: { Accept: 'text/html' } });
  assert.equal(unauthPage.status, 302);
});

test('studio proxy returns 502 when upstream is unreachable', async t => {
  const probe = createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
  const port = probe.address().port;
  await new Promise(resolve => probe.close(() => resolve()));
  const service = await startCard(t, {
    studioConfiguration: { enabled: true, upstreamUrl: `http://127.0.0.1:${port}`, internalToken: SERVER_TOKEN },
  });
  const cookie = await login(service);
  const response = await fetch(service.url + '/admin/studio/api/state', { headers: { Cookie: cookie } });
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error.code, 'studio_upstream_unreachable');
});

test('production server wires optional studio configuration through to the same authenticated proxy', async t => {
  const upstream = await startMockStudio(t);
  const ORIGIN = 'https://admin.production.invalid', HOST = new URL(ORIGIN).host, TOKEN = 's'.repeat(43);
  const settings = { publicOrigin: ORIGIN };
  const adminAuth = {
    enabled: true, readToken, checkOrigin: request => checkOrigin(settings, request),
    requireSession(request) { if (readToken(request) !== TOKEN) throw new AdminAuthError(401, 'admin_session_required', '登录已过期，请重新登录。'); return { admin: { id: 'synthetic' } }; },
  };
  const services = {
    ready: true, adminAuth,
    store: { getPlatformContact: async () => ({}), getAdminOperations: async () => ({}) },
    runRequest: (actor, work) => Promise.resolve().then(work), runWorker: work => Promise.resolve().then(work),
    httpActor: () => ({}), close: async () => {},
  };
  const call = (service, path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const request = httpRequest({ hostname: '127.0.0.1', port: service.port, path, method, headers: { Host: HOST, ...headers }, agent: false }, response => {
      const chunks = []; response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    request.on('error', reject); request.end(body);
  });
  const disabledService = await startProductionMerchantServer({
    environment: productionEnvironment(), port: 0, storageServices: services,
    wechatFetch: async () => { throw new Error('offline'); },
  });
  t.after(() => disabledService.close().catch(() => {}));
  const disabled = await call(disabledService, '/admin/studio/api/state', { headers: { Cookie: `card_admin_session=${TOKEN}` } });
  assert.equal(disabled.status, 503);

  const service = await startProductionMerchantServer({
    environment: productionEnvironment({ STUDIO_UPSTREAM_URL: upstream.origin, STUDIO_INTERNAL_TOKEN: SERVER_TOKEN }),
    port: 0, storageServices: services, wechatFetch: async () => { throw new Error('offline'); },
  });
  t.after(() => service.close().catch(() => {}));
  const page = await call(service, '/admin/studio/', { headers: { Accept: 'text/html' } });
  assert.equal(page.status, 302);
  assert.equal(page.headers.location, '/admin/');
  const state = await call(service, '/admin/studio/api/state', { headers: { Cookie: `card_admin_session=${TOKEN}`, 'X-Studio-Internal-Token': FORGED_TOKEN } });
  assert.equal(state.status, 200);
  assert.equal(JSON.parse(state.body).token, SERVER_TOKEN);
});
