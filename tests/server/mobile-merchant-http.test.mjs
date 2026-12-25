import assert from 'node:assert/strict';
import { test } from 'node:test';
import { request as httpRequest } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer, createMerchantHttpHandler } from '../../src/server/local-server.mjs';
import { createAsyncMerchantStore } from '../../src/server/storage/contracts.mjs';
import { readMobileToken, mobileCookie, mobileCookieHeaders, checkMobileOrigin } from '../../src/server/mobile-merchant-routes.mjs';

const password = 'Synthetic-http-mobile-2026!';
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');
const MP4 = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d646174', 'hex');

async function fixture(t, { publicOrigin } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'mobile-merchant-http-'));
  const filename = join(directory, 'isolated.sqlite');
  let raw, sessionRead;
  let clock = Date.now();
  const admin = { username: 'synthetic-admin', password: 'Synthetic-admin-http-2026!', sessionFilename: ':memory:',
    ...(publicOrigin ? { publicOrigin } : {}) };
  const service = await startLocalMerchantServer({ filename, port: 0, now: () => clock, authMode: 'development', adminConfiguration: admin,
    storeFactory: async ({ filename, options }) => {
      raw = openLocalMerchantStore(filename, options);
      const facade = createAsyncMerchantStore(raw);
      return { ...facade, mobileGetSession(...args) { sessionRead?.(); return facade.mobileGetSession(...args); } };
    },
  });
  t.after(async () => {
    await service.close();
    for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  const a = raw.createMerchant('合成商家A'), b = raw.createMerchant('合成商家B');
  await raw.setMobileCredentials(a.id, { phone: '13800000001', password });
  await raw.setMobileCredentials(b.id, { phone: '13900000002', password });
  async function send(path, { method = 'GET', body, cookie, origin = publicOrigin ?? service.url, headers = {}, rawBody } = {}) {
    const response = await fetch(service.url + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}),
      ...(origin === null ? {} : { Origin: origin }), ...(body === undefined && rawBody === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body) });
    const bytes = await response.arrayBuffer();
    let data; try { data = JSON.parse(Buffer.from(bytes).toString()); } catch {}
    return { status: response.status, data, bytes, headers: response.headers, setCookies: response.headers.getSetCookie(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const authA = await send('/api/mobile/auth/login', { method: 'POST', body: { phone: '13800000001', password } });
  assert.equal(authA.status, 200, JSON.stringify(authA.data));
  return { service, raw, a, b, send, authA, filename, advance(ms) { clock += ms; }, onSessionRead(fn) { sessionRead = fn; } };
}

test('mobile Cookie is exact, rejects duplicate tokens and cross-site/missing Origin, adds Secure only with TLS', () => {
  const token = randomBytes(32).toString('base64url');
  const request = { socket: {}, headers: { host: '127.0.0.1:18999', origin: 'http://127.0.0.1:18999' } };
  assert.equal(readMobileToken({ headers: { cookie: `card_mobile_session=${token}` } }), token);
  assert.equal(readMobileToken({ headers: { cookie: `card_mobile_session=${token}; card_mobile_session=${token}` } }), '');
  assert.equal(readMobileToken({ headers: { cookie: 'card_mobile_session=bad' } }), '');
  const cookie = mobileCookie(request, token, '2027-01-11T04:00:00.000Z');
  assert.match(cookie, /Path=\/api; HttpOnly; SameSite=Strict; Max-Age=2592000; Expires=Mon, 11 Jan 2027 04:00:00 GMT/);
  assert.equal(cookie.includes('; Secure'), false);
  assert.doesNotThrow(() => checkMobileOrigin(request));
  for (const headers of [{ origin: undefined }, { origin: 'https://evil.invalid' }, { 'sec-fetch-site': 'same-site' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'forged' }]) {
    assert.throws(() => checkMobileOrigin({ ...request, headers: { ...request.headers, ...headers } }), { code: 'mobile_origin_denied' });
  }
  assert.match(mobileCookie({ socket: { encrypted: true }, headers: { host: 'example.invalid' } }, token, '2027-01-11T04:00:00Z'), /; Secure;/);
  assert.throws(() => mobileCookie({ socket: {}, headers: { host: 'example.invalid' } }, token, '2027-01-11T04:00:00Z'), { code: 'mobile_origin_denied' });
  assert.match(mobileCookie(request, ''), /Path=\/api; HttpOnly; SameSite=Strict; Max-Age=0;/);
  const proxy = { socket: {}, headers: { host: 'card.zisen.work', origin: 'https://card.zisen.work' } };
  assert.throws(() => checkMobileOrigin(proxy), { code: 'mobile_origin_denied' });
  assert.throws(() => mobileCookie(proxy, token, '2027-01-11T04:00:00.000Z'), { code: 'mobile_origin_denied' });
  assert.doesNotThrow(() => checkMobileOrigin(proxy, 'https://card.zisen.work'));
  assert.throws(() => checkMobileOrigin({ ...proxy, headers: { ...proxy.headers, origin: 'https://evil.invalid' } }, 'https://card.zisen.work'), { code: 'mobile_origin_denied' });
  for (const badOrigin of ['http://card.zisen.work', 'https://card.zisen.work/', 'not-a-url']) {
    assert.throws(() => checkMobileOrigin(proxy, badOrigin), { code: 'mobile_origin_denied' });
  }
  assert.match(mobileCookie(proxy, token, '2027-01-11T04:00:00.000Z', 'https://card.zisen.work'), /Path=\/api; HttpOnly; SameSite=Strict; Secure;/);
  const headers = mobileCookieHeaders(request, token, '2027-01-11T04:00:00.000Z');
  assert.equal(headers.length, 2);
  assert.match(headers[0], /^card_mobile_session=[A-Za-z0-9_-]{43}; Path=\/api; HttpOnly; SameSite=Strict;/);
  assert.match(headers[1], /^card_mobile_session=; Path=\/api\/mobile; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT$/);
  const cleared = mobileCookieHeaders(request, '', undefined);
  assert.match(cleared[0], /^card_mobile_session=; Path=\/api; HttpOnly; SameSite=Strict; Max-Age=0;/);
  assert.match(cleared[1], /^card_mobile_session=; Path=\/api\/mobile; HttpOnly; SameSite=Strict; Max-Age=0;/);
  const secureHeaders = mobileCookieHeaders(proxy, token, '2027-01-11T04:00:00.000Z', 'https://card.zisen.work');
  assert.ok(secureHeaders.every(header => header.includes('; Secure;')));
  assert.match(secureHeaders[1], /Path=\/api\/mobile; HttpOnly; SameSite=Strict; Secure; Max-Age=0;/);
});

test('login and session clearing expire the legacy /api/mobile cookie so it cannot shadow /api', async t => {
  const origin = 'https://card.zisen.work';
  const f = await fixture(t, { publicOrigin: origin });
  assert.equal(f.authA.setCookies.length, 2);
  assert.match(f.authA.setCookies[0], /^card_mobile_session=[A-Za-z0-9_-]{43}; Path=\/api; HttpOnly; SameSite=Strict; Secure; Max-Age=2592000;/);
  assert.match(f.authA.setCookies[1], /^card_mobile_session=; Path=\/api\/mobile; HttpOnly; SameSite=Strict; Secure; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT$/);
  const refused = await f.send('/api/mobile/auth/session');
  assert.equal(refused.status, 401);
  assert.equal(refused.setCookies.length, 2);
  assert.match(refused.setCookies[0], /^card_mobile_session=; Path=\/api; HttpOnly; SameSite=Strict; Secure; Max-Age=0;/);
  assert.match(refused.setCookies[1], /^card_mobile_session=; Path=\/api\/mobile; HttpOnly; SameSite=Strict; Secure; Max-Age=0;/);
  const logout = await f.send('/api/mobile/auth/logout', { method: 'POST', cookie: f.authA.cookie });
  assert.equal(logout.status, 204);
  assert.equal(logout.setCookies.length, 2);
  assert.match(logout.setCookies[1], /^card_mobile_session=; Path=\/api\/mobile; HttpOnly; SameSite=Strict; Secure; Max-Age=0;/);
});

test('trusted HTTPS public origin supports proxied mobile login, cookie clearing and logout', async t => {
  const origin = 'https://card.zisen.work';
  const f = await fixture(t, { publicOrigin: origin });
  assert.ok(f.authA.setCookies.every(header => header.includes('; Secure;')));
  const missing = await f.send('/api/mobile/auth/session');
  assert.equal(missing.status, 401);
  assert.equal(missing.data.error.code, 'mobile_session_required');
  assert.equal(missing.setCookies.length, 2);
  assert.ok(missing.setCookies.every(header => /^card_mobile_session=; .*; Secure; Max-Age=0;/.test(header)));
  const rejected = await f.send('/api/mobile/auth/login', { method: 'POST', origin: 'https://evil.invalid',
    body: { phone: '13800000001', password } });
  assert.equal(rejected.status, 403);
  assert.equal(rejected.data.error.code, 'mobile_origin_denied');
  const session = await f.send('/api/mobile/auth/session', { cookie: f.authA.cookie });
  assert.equal(session.status, 200);
  const logout = await f.send('/api/mobile/auth/logout', { method: 'POST', cookie: f.authA.cookie });
  assert.equal(logout.status, 204);
  assert.equal(logout.setCookies.length, 2);
  assert.ok(logout.setCookies.every(header => /^card_mobile_session=; .*; Secure; Max-Age=0;/.test(header)));
});

test('real HTTP keeps role/tenant/whitelist boundaries and private media HEAD/Range non-oracular', async t => {
  const f = await fixture(t), { send, authA } = f, cookie = authA.cookie;
  assert.deepEqual(Object.keys(authA.data).sort(), ['expiresAt', 'merchant']);
  assert.match(authA.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const admin = await send('/api/admin/auth/login', { method: 'POST', body: { username: 'synthetic-admin', password: 'Synthetic-admin-http-2026!' } });
  assert.equal((await send('/api/mobile/products', { cookie: admin.cookie })).status, 401);
  assert.equal((await send('/api/admin/merchants', { cookie })).status, 401);
  assert.equal((await send(`/api/merchants/${f.a.id}/catalog/products`, { cookie })).status, 401);
  assert.equal((await send('/api/mobile/products', { headers: { Authorization: 'Bearer ' + cookie.split('=')[1] } })).status, 401);
  assert.equal((await send('/api/mobile/auth/session', { cookie: cookie + '; ' + cookie })).status, 401);
  for (const path of ['/api/mobile/products?merchantId=' + f.b.id, '/api/mobile/products?role=admin', '/api/mobile/products?__proto__=attack', '/api/mobile/products?page=1&page=2']) {
    assert.equal((await send(path, { cookie })).status, 400, path);
  }
  const ownMedia = f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: image, schemaVersion: 2 });
  const otherMedia = f.raw.uploadMedia(f.b.id, { kind: 'image', bytes: image, schemaVersion: 2 });
  const ownEtag = `"${createHash('sha256').update(image).digest('hex')}"`;
  const authB = await send('/api/mobile/auth/login', { method: 'POST', body: { phone: '13900000002', password } });
  assert.equal(authB.status, 200, JSON.stringify(authB.data));
  const draft = { name: '隔离款式', description: '', categoryId: '', mediaIds: [ownMedia.id] };
  assert.equal((await send('/api/mobile/products', { method: 'POST', cookie, body: { ...draft, merchantId: f.b.id } })).status, 400);
  assert.equal((await send('/api/mobile/products', { method: 'POST', cookie, body: { ...draft, mediaIds: [otherMedia.id] } })).status, 400);
  for (const method of ['GET', 'HEAD']) {
    const other = await send(`/api/mobile/media/${otherMedia.id}`, { method, cookie, headers: { Range: 'bytes=0-2', 'If-None-Match': '*' } });
    assert.equal(other.status, 404);
    assert.equal(other.headers.get('cache-control'), 'no-store');
    assert.equal(other.headers.get('etag'), null);
    const own = await send(`/api/mobile/media/${ownMedia.id}`, { method, cookie, headers: { Range: 'bytes=0-2' } });
    assert.equal(own.status, 206); assert.equal(own.headers.get('content-length'), '3');
    assert.equal(own.headers.get('cache-control'), 'private, no-cache');
    assert.equal(own.headers.get('vary'), 'Cookie');
    assert.equal(own.headers.get('etag'), ownEtag);
    assert.equal(own.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(own.headers.get('accept-ranges'), 'bytes');
    assert.equal(own.bytes.byteLength, method === 'HEAD' ? 0 : 3);
  }
  const ownPath = `/api/mobile/media/${ownMedia.id}`;
  const full = await send(ownPath, { cookie });
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-type'), 'image/png');
  assert.equal(full.headers.get('content-length'), String(image.length));
  assert.equal(full.headers.get('cache-control'), 'private, no-cache');
  assert.equal(full.headers.get('vary'), 'Cookie');
  assert.equal(full.headers.get('etag'), ownEtag);
  assert.equal(full.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  assert.deepEqual(Buffer.from(full.bytes), image);
  const fullHead = await send(ownPath, { method: 'HEAD', cookie });
  assert.equal(fullHead.status, 200);
  assert.equal(fullHead.bytes.byteLength, 0);
  assert.equal(fullHead.headers.get('content-length'), String(image.length));
  assert.equal(fullHead.headers.get('cache-control'), 'private, no-cache');
  assert.equal(fullHead.headers.get('vary'), 'Cookie');
  assert.equal(fullHead.headers.get('etag'), ownEtag);
  for (const method of ['GET', 'HEAD']) {
    for (const validator of [ownEtag, `W/${ownEtag}`, `"other", ${ownEtag}`, '*']) {
      const cached = await send(ownPath, { method, cookie, headers: { 'If-None-Match': validator } });
      assert.equal(cached.status, 304, `${method} ${validator}`);
      assert.equal(cached.bytes.byteLength, 0);
      assert.equal(cached.headers.get('etag'), ownEtag);
      assert.equal(cached.headers.get('cache-control'), 'private, no-cache');
      assert.equal(cached.headers.get('vary'), 'Cookie');
      assert.equal(cached.headers.get('content-length'), null);
    }
  }
  const rangedMatch = await send(ownPath, { cookie, headers: { 'If-None-Match': ownEtag, Range: 'bytes=0-2' } });
  assert.equal(rangedMatch.status, 304);
  assert.equal(rangedMatch.bytes.byteLength, 0);
  assert.equal(rangedMatch.headers.get('content-range'), null);
  assert.equal(rangedMatch.headers.get('etag'), ownEtag);
  const wrongEtag = await send(ownPath, { cookie, headers: { 'If-None-Match': '"wrong"', Range: 'bytes=0-2' } });
  assert.equal(wrongEtag.status, 206);
  assert.equal(wrongEtag.headers.get('content-range'), `bytes 0-2/${image.length}`);
  assert.equal(wrongEtag.headers.get('etag'), ownEtag);
  assert.deepEqual(Buffer.from(wrongEtag.bytes), image.subarray(0, 3));
  const badRange = await send(ownPath, { cookie, headers: { Range: 'bytes=999-' } });
  assert.equal(badRange.status, 416);
  assert.equal(badRange.headers.get('cache-control'), 'no-store');
  assert.equal(badRange.headers.get('etag'), null);
  for (const headers of [{ 'If-None-Match': ownEtag }, { 'If-None-Match': '*', Range: 'bytes=0-2' }]) {
    const anonymous = await send(ownPath, { headers });
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.headers.get('cache-control'), 'no-store');
    assert.equal(anonymous.headers.get('etag'), null);
    const crossTenant = await send(ownPath, { cookie: authB.cookie, headers });
    assert.equal(crossTenant.status, 404);
    assert.equal(crossTenant.headers.get('cache-control'), 'no-store');
    assert.equal(crossTenant.headers.get('etag'), null);
  }
  for (const path of ['/api/mobile/templates', '/api/mobile/publish', '/api/mobile/admin', '/api/mobile/questionnaire']) {
    assert.equal((await send(path, { cookie })).status, 404, path);
  }
  const notificationSettings = await send('/api/mobile/notifications', { cookie });
  assert.equal(notificationSettings.status, 200, JSON.stringify(notificationSettings.data));
  assert.equal(notificationSettings.headers.get('cache-control'), 'no-store');
  assert.equal(notificationSettings.data.mode, 'simulated');
  for (const extra of [{ origin: null }, { origin: 'http://evil.invalid' }, { headers: { 'Sec-Fetch-Site': 'same-site' } }]) {
    assert.equal((await send('/api/mobile/products', { method: 'POST', cookie, body: draft, ...extra })).status, 403);
  }
  assert.equal((await send('/api/mobile/auth/logout', { method: 'POST', cookie, origin: null })).status, 403);
  assert.equal((await send('/api/mobile/auth/logout', { method: 'POST', cookie })).status, 204);
  assert.equal((await send('/api/mobile/auth/logout', { method: 'POST', cookie })).status, 204);
  assert.equal((await send('/api/mobile/products', { cookie })).status, 401);
  for (const headers of [{ 'If-None-Match': ownEtag }, { 'If-None-Match': ownEtag, Range: 'bytes=0-2' }]) {
    const revoked = await send(ownPath, { cookie, headers });
    assert.equal(revoked.status, 401);
    assert.equal(revoked.headers.get('cache-control'), 'no-store');
    assert.equal(revoked.headers.get('etag'), null);
  }
  const missingMedia = await send('/api/mobile/media/missing-media', { cookie: authB.cookie, headers: { 'If-None-Match': ownEtag } });
  assert.equal(missingMedia.status, 404);
  assert.equal(missingMedia.headers.get('cache-control'), 'no-store');
  assert.equal(missingMedia.headers.get('etag'), null);
  f.raw.setMerchantEnabled(f.b.id, false);
  const disabledMerchant = await send(`/api/mobile/media/${otherMedia.id}`, { cookie: authB.cookie, headers: { 'If-None-Match': ownEtag } });
  assert.equal(disabledMerchant.status, 401);
  assert.equal(disabledMerchant.headers.get('cache-control'), 'no-store');
  assert.equal(disabledMerchant.headers.get('etag'), null);
});

test('revoke while HTTP body is suspended prevents final product commit', async t => {
  const f = await fixture(t), token = f.authA.cookie;
  const ownMedia = f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: image, schemaVersion: 2 });
  const body = JSON.stringify({ name: '不得保存', description: '', categoryId: '', mediaIds: [ownMedia.id] });
  let announceRead;
  const reading = new Promise(resolve => { announceRead = resolve; });
  let reads = 0;
  f.onSessionRead(() => { if (++reads >= 2) announceRead(); });
  let request;
  const result = new Promise((resolve, reject) => {
    request = httpRequest(f.service.url + '/api/mobile/products', { method: 'POST', headers: { Origin: f.service.url, Cookie: token, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, data: JSON.parse(Buffer.concat(chunks)) }));
    });
    request.on('error', reject); request.write('{');
  });
  await reading;
  await f.raw.setMobileCredentials(f.a.id, { phone: '13800000001', password: password + 'rotated' });
  request.end(body.slice(1));
  const response = await result;
  assert.equal(response.status, 401, JSON.stringify(response.data));
  assert.equal(f.raw.listProducts(f.a.id, {}).total, 0);
});

test('admin PUT mobile credentials accepts custom 6–128 passwords, rejects invalid input and revokes old sessions', async t => {
  const f = await fixture(t), { send } = f;
  const admin = await send('/api/admin/auth/login', { method: 'POST', body: { username: 'synthetic-admin', password: 'Synthetic-admin-http-2026!' } });
  assert.equal(admin.status, 200);
  const path = `/api/admin/merchants/${f.a.id}/mobile-credentials`;
  assert.equal((await send(path, { method: 'PUT', body: { phone: '13800000001', password: 'abcdef' } })).status, 401);
  assert.equal((await send(path, { method: 'PUT', cookie: f.authA.cookie, body: { phone: '13800000001', password: 'abcdef' } })).status, 401);

  for (const password of ['12345', 'a'.repeat(129), '      ', 'abcde\x00f', 'abcde\x1ff', 'abcde\x7ff']) {
    const result = await send(path, { method: 'PUT', cookie: admin.cookie, body: { phone: '13800000001', password } });
    assert.equal(result.status, 400, JSON.stringify(password));
    assert.deepEqual(result.data.error, { code: 'invalid_mobile_input', message: '请检查填写内容。' });
  }
  for (const body of [{ phone: '13800000001', password: 123456 }, { phone: '13800000001', password: 'abcdef', extra: true },
    { phone: '12345678901', password: 'abcdef' }]) {
    const result = await send(path, { method: 'PUT', cookie: admin.cookie, body });
    assert.equal(result.status, 400);
    assert.equal(result.data.error.code, 'invalid_mobile_input');
  }
  assert.equal((await send('/api/mobile/auth/login', { method: 'POST', body: { phone: '13800000001', password } })).status, 200);

  const six = 'Ab1!xy';
  const saved6 = await send(path, { method: 'PUT', cookie: admin.cookie, body: { phone: ' 13800000001 ', password: six } });
  assert.equal(saved6.status, 200);
  assert.deepEqual(Object.keys(saved6.data).sort(), ['configured', 'phone', 'updatedAt']);
  assert.equal(saved6.data.configured, true);
  assert.equal(saved6.data.phone, '13800000001');
  assert.equal(JSON.stringify(saved6.data).includes(six), false);
  assert.equal(JSON.stringify(saved6.data).includes('verifier'), false);
  assert.equal((await send('/api/mobile/auth/session', { cookie: f.authA.cookie })).status, 401);
  assert.equal((await send('/api/mobile/auth/login', { method: 'POST', body: { phone: '13800000001', password } })).status, 401);
  const login6 = await send('/api/mobile/auth/login', { method: 'POST', body: { phone: '13800000001', password: six } });
  assert.equal(login6.status, 200);
  assert.ok(login6.cookie);
  assert.equal(login6.setCookies.length, 2);
  assert.match(login6.setCookies[1], /^card_mobile_session=; Path=\/api\/mobile; HttpOnly; SameSite=Strict; Max-Age=0;/);

  const eleven = 'Eleven-pass';
  const saved11 = await send(path, { method: 'PUT', cookie: admin.cookie, body: { phone: '13800000001', password: eleven } });
  assert.equal(saved11.status, 200);
  assert.equal(saved11.data.phone, '13800000001');
  assert.equal(JSON.stringify(saved11.data).includes(eleven), false);
  assert.equal((await send('/api/mobile/auth/session', { cookie: login6.cookie })).status, 401);
  assert.equal((await send('/api/mobile/auth/login', { method: 'POST', body: { phone: '13800000001', password: six } })).status, 401);
  assert.equal((await send('/api/mobile/auth/login', { method: 'POST', body: { phone: '13800000001', password: eleven } })).status, 200);
});

test('mobile rejects hidden hero writes over HTTP and keeps dataVersion unchanged', async t => {
  const f = await fixture(t), cookie = f.authA.cookie;
  const before = await f.send('/api/mobile/home', { cookie });
  assert.equal(before.status, 200);
  const version = before.data.dataVersion;
  const layout = {
    expectedDataVersion: version,
    moduleOrder: before.data.home.moduleOrder,
    visibility: Object.fromEntries(before.data.home.moduleOrder.map(key => [key, key === 'hero' ? false : before.data.home.modules[key].enabled])),
  };
  const rejectedLayout = await f.send('/api/mobile/home/layout', { method: 'PUT', cookie, body: layout });
  assert.equal(rejectedLayout.status, 400);
  assert.equal(rejectedLayout.data.error.message, '品牌门面必须显示。');
  assert.equal((await f.send('/api/mobile/home', { cookie })).data.dataVersion, version);
  const rejectedHero = await f.send('/api/mobile/home/hero', { method: 'PUT', cookie, body: { expectedDataVersion: version, module: { ...before.data.home.modules.hero, enabled: false } } });
  assert.equal(rejectedHero.status, 400);
  assert.equal(rejectedHero.data.error.message, '品牌门面必须显示。');
  const after = await f.send('/api/mobile/home', { cookie });
  assert.equal(after.data.dataVersion, version);
  assert.equal(after.data.home.modules.hero.enabled, true);
});

test('login rate limit covers unknown phones and recovers after fixed window', async t => {
  const f = await fixture(t);
  for (let i = 0; i < 10; i++) {
    const failed = await f.send('/api/mobile/auth/login', { method: 'POST', body: { phone: '13800000009', password } });
    assert.equal(failed.status, 401); assert.equal(failed.data.error.code, 'mobile_login_failed');
  }
  const limited = await f.send('/api/mobile/auth/login', { method: 'POST', body: { phone: '13800000009', password } });
  assert.equal(limited.status, 429); assert.equal(limited.headers.get('retry-after'), '60');
  f.advance(60_000);
  assert.equal((await f.send('/api/mobile/auth/login', { method: 'POST', body: { phone: '13800000009', password } })).status, 401);
});

test('PG or partial providers fail closed before reading body or calling any mobile business capability', async () => {
  for (const store of [{}, { mobileLogin() { throw new Error('must not be called'); } }]) {
    const handler = createMerchantHttpHandler({ store, adminAuth: { requireSession: () => ({}), checkOrigin() {} }, validateHost() {} });
    for (const url of ['/api/mobile/auth/login', '/api/mobile/media/upload', '/api/admin/merchants/synthetic/mobile-credentials']) {
      let status, result;
      const request = { url, method: 'POST', headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' }, socket: {}, resume() {},
        iterator() { throw new Error('unsupported backend must never consume a body'); } };
      const response = { destroyed: false, writableEnded: false, setHeader() {}, writeHead(value) { status = value; }, end(value) { result = JSON.parse(value); } };
      await handler(request, response);
      assert.equal(status, 503); assert.equal(result.error.code, 'mobile_backend_unsupported');
    }
  }
});

test('mobile module save succeeds after media upload and still rejects stale version', async t => {
  const f = await fixture(t), cookie = f.authA.cookie;
  const before = await f.send('/api/mobile/home', { cookie });
  assert.equal(before.status, 200, JSON.stringify(before.data));
  const version = before.data.dataVersion;
  const form = new FormData();
  form.set('kind', 'image');
  form.set('file', new Blob([image], { type: 'image/png' }), 'upload.png');
  const uploadResponse = await fetch(f.service.url + '/api/mobile/media/upload', {
    method: 'POST', headers: { Cookie: cookie, Origin: f.service.url }, body: form,
  });
  const uploaded = await uploadResponse.json();
  assert.equal(uploadResponse.status, 201, JSON.stringify(uploaded));
  assert.match(uploaded.id, /^[0-9a-f-]{36}$/);
  assert.equal(uploaded.kind, 'image');
  const categories = before.data.home.modules.categories;
  const module = {
    enabled: categories.enabled,
    items: [{ id: 'cat-upload-1', title: '上传后的品类', description: '', mediaIds: [uploaded.id] }],
  };
  const saved = await f.send('/api/mobile/home/categories', {
    method: 'PUT', cookie, body: { expectedDataVersion: version, module },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const after = await f.send('/api/mobile/home', { cookie });
  assert.equal(after.status, 200);
  assert.ok(after.data.dataVersion > version);
  assert.deepEqual(after.data.home.modules.categories.items, [module.items[0]]);
  const media = await f.send(`/api/mobile/media/${uploaded.id}`, { cookie });
  assert.equal(media.status, 200);
  assert.equal(media.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(media.bytes), image);

  const stale = await f.send('/api/mobile/home/categories', {
    method: 'PUT', cookie,
    body: {
      expectedDataVersion: version,
      module: { enabled: categories.enabled, items: [{ id: 'cat-upload-1', title: '过期覆盖', description: '', mediaIds: [] }] },
    },
  });
  assert.equal(stale.status, 409, JSON.stringify(stale.data));
  assert.equal(stale.data.error.code, 'business_source_changed');
  assert.equal(typeof stale.data.error.message, 'string');
  assert.ok(stale.data.error.message.length > 0);
  const final = await f.send('/api/mobile/home', { cookie });
  assert.equal(final.status, 200);
  assert.equal(final.data.dataVersion, after.data.dataVersion);
  assert.deepEqual(final.data.home.modules.categories.items, [module.items[0]]);
  const wrongVersion = await f.send('/api/mobile/home/categories', {
    method: 'PUT', cookie,
    body: {
      expectedDataVersion: after.data.dataVersion + 50,
      module: { enabled: categories.enabled, items: [{ id: 'cat-upload-1', title: '非法版本覆盖', description: '', mediaIds: [] }] },
    },
  });
  assert.equal(wrongVersion.status, 409, JSON.stringify(wrongVersion.data));
  assert.equal(wrongVersion.data.error.code, 'business_source_changed');
  const finalAfterWrong = await f.send('/api/mobile/home', { cookie });
  assert.equal(finalAfterWrong.data.dataVersion, after.data.dataVersion);
  assert.deepEqual(finalAfterWrong.data.home.modules.categories.items, [module.items[0]]);
});

test('SQLite HTTP products preserve omitted/null sku/tagIds, clear explicit values and keep DB rows consistent', async t => {
  const f = await fixture(t), cookie = f.authA.cookie;
  const media = f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: image, schemaVersion: 2 });
  const tag = f.raw.saveTerm(f.a.id, 'tags', null, '标签一');
  assert.match(tag.id, /^[0-9a-f-]{36}$/);
  const payload = patch => ({ name: 'HTTP边界款', description: 'HTTP描述', categoryId: '', mediaIds: [media.id], ...patch });

  const create = await f.send('/api/mobile/products', {
    method: 'POST', cookie, body: payload({ sku: ' SKU-HTTP ', tagIds: [tag.id] }),
  });
  assert.equal(create.status, 201, JSON.stringify(create.data));
  const id = create.data.product.id;
  assert.equal(create.data.product.sku, 'SKU-HTTP');
  assert.deepEqual(create.data.product.tagIds, [tag.id]);

  const omit = await f.send(`/api/mobile/products/${id}`, { method: 'PUT', cookie, body: payload({ description: '省略保留' }) });
  assert.equal(omit.status, 200, JSON.stringify(omit.data));
  assert.equal(omit.data.product.sku, 'SKU-HTTP');
  assert.deepEqual(omit.data.product.tagIds, [tag.id]);

  const nulled = await f.send(`/api/mobile/products/${id}`, {
    method: 'PUT', cookie, body: payload({ description: 'null保留', sku: null, tagIds: null }),
  });
  assert.equal(nulled.status, 200, JSON.stringify(nulled.data));
  assert.equal(nulled.data.product.sku, 'SKU-HTTP');
  assert.deepEqual(nulled.data.product.tagIds, [tag.id]);

  const cleared = await f.send(`/api/mobile/products/${id}`, {
    method: 'PUT', cookie, body: payload({ description: '清空', sku: '', tagIds: [] }),
  });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.data));
  assert.equal(cleared.data.product.sku, '');
  assert.deepEqual(cleared.data.product.tagIds, []);
  assert.ok(cleared.data.dataVersion > nulled.data.dataVersion);

  const whitespace = await f.send(`/api/mobile/products/${id}`, {
    method: 'PUT', cookie, body: payload({ description: '空白清空', sku: '   ', tagIds: [] }),
  });
  assert.equal(whitespace.status, 200, JSON.stringify(whitespace.data));
  assert.equal(whitespace.data.product.sku, '');
  assert.deepEqual(whitespace.data.product.tagIds, []);
  assert.ok(whitespace.data.dataVersion > cleared.data.dataVersion);

  const get = await f.send(`/api/mobile/products/${id}`, { cookie });
  assert.equal(get.status, 200);
  assert.equal(get.data.product.sku, '');
  assert.deepEqual(get.data.product.tagIds, []);
  assert.equal(get.data.product.description, '空白清空');

  const db = new DatabaseSync(f.filename);
  try {
    const row = db.prepare('SELECT sku, description FROM catalog_products WHERE merchant_id=? AND id=?').get(f.a.id, id);
    assert.equal(row.sku, '');
    assert.equal(row.description, '空白清空');
    const links = db.prepare('SELECT COUNT(*) AS n FROM catalog_product_tags WHERE merchant_id=? AND product_id=?').get(f.a.id, id).n;
    assert.equal(Number(links), 0);
  } finally { db.close(); }

  const token = cookie.split('=')[1];
  for (const response of [create, omit, nulled, cleared, whitespace, get]) {
    const text = JSON.stringify(response.data);
    assert.equal(text.includes(token), false);
    assert.equal(text.includes('objectKey'), false);
    assert.equal(text.includes('bucket'), false);
  }
});

function cardBodyOfSize(targetBytes) {
  const prefix = '{"showcase":{"version":2,"columns":{"new":{"mode":"selected","productIds":[';
  const suffix = ']},"hot":{"mode":"all","productIds":[]}}}}';
  const fixed = Buffer.byteLength(prefix) + Buffer.byteLength(suffix);
  const budget = targetBytes - fixed;
  let count = Math.max(1, Math.ceil((budget + 1) / 131));
  while (4 * count - 1 > budget) count += 1;
  const remaining = budget - (3 * count - 1);
  const base = Math.floor(remaining / count);
  const extra = remaining - base * count;
  const ids = Array.from({ length: count }, (_, index) => 'a'.repeat(base + (index < extra ? 1 : 0)));
  const body = prefix + JSON.stringify(ids).slice(1, -1) + suffix;
  assert.equal(Buffer.byteLength(body), targetBytes);
  return body;
}

test('SQLite HTTP legacy tags stay read-only while every write method is frozen and unchanged', async t => {
  const f = await fixture(t), cookie = f.authA.cookie;
  const tag = f.raw.saveTerm(f.a.id, 'tags', null, '旧标签');
  const before = new DatabaseSync(f.filename);
  try {
    assert.deepEqual(before.prepare('SELECT id, name FROM catalog_tags WHERE merchant_id=?').all(f.a.id).map(row => ({ ...row })),
      [{ id: tag.id, name: '旧标签' }]);
  } finally { before.close(); }

  const read = await f.send('/api/mobile/tags', { cookie });
  assert.equal(read.status, 200, JSON.stringify(read.data));
  assert.deepEqual(read.data.items, [{ id: tag.id, name: '旧标签', count: 0 }]);

  for (const attempt of [
    { path: '/api/mobile/tags', method: 'POST', body: { name: '新标签' } },
    { path: '/api/mobile/tags', method: 'POST' },
    { path: '/api/mobile/tags', method: 'POST', body: { name: '' } },
    { path: `/api/mobile/tags/${tag.id}`, method: 'PUT', body: { name: '改名' } },
    { path: `/api/mobile/tags/${tag.id}`, method: 'PUT', body: { name: 'bad\nname' } },
    { path: `/api/mobile/tags/${tag.id}`, method: 'DELETE' },
    { path: '/api/mobile/tags', method: 'DELETE' },
    { path: '/api/mobile/tags', method: 'POST', body: { name: '跨站' }, origin: 'http://evil.invalid', expected: 403, code: 'mobile_origin_denied' },
  ]) {
    const response = await f.send(attempt.path, { method: attempt.method, cookie, body: attempt.body, origin: attempt.origin });
    assert.equal(response.status, attempt.expected ?? 403, JSON.stringify(attempt));
    assert.equal(response.data.error.code, attempt.code ?? 'tag_write_disabled');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  const anonymous = await f.send('/api/mobile/tags', { method: 'POST', cookie: undefined, body: { name: '未登录' } });
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.data.error.code, 'mobile_session_required');
  const unsupported = await f.send(`/api/mobile/tags/${tag.id}`, { method: 'PATCH', cookie, body: { name: '改名' } });
  assert.equal(unsupported.status, 405);

  const after = new DatabaseSync(f.filename);
  try {
    assert.deepEqual(after.prepare('SELECT id, name FROM catalog_tags WHERE merchant_id=?').all(f.a.id).map(row => ({ ...row })),
      [{ id: tag.id, name: '旧标签' }]);
  } finally { after.close(); }
  assert.deepEqual((await f.send('/api/mobile/tags', { cookie })).data.items, [{ id: tag.id, name: '旧标签', count: 0 }]);
});

test('SQLite HTTP card uses v2 showcase, validates product IDs and lifts the PUT body limit to 256 KiB', async t => {
  const f = await fixture(t), cookie = f.authA.cookie;
  const media = f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: image, schemaVersion: 2 });
  const product = f.raw.saveProduct(f.a.id, null, { name: '边界款', description: '', categoryId: '', mediaIds: [media.id], tagIds: [] });
  const allShowcase = { version: 2, columns: {
    new: { mode: 'all', productIds: [] }, hot: { mode: 'all', productIds: [] } } };
  const initial = await f.send('/api/mobile/card', { cookie });
  assert.equal(initial.status, 200, JSON.stringify(initial.data));
  assert.deepEqual(initial.data.showcase, allShowcase);
  assert.deepEqual(initial.data.tags, [
    { id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 1 },
  ]);
  const legacyBody = await f.send('/api/mobile/card', { method: 'PUT', cookie, body: { showcase: { mode: 'all', tabs: [] } } });
  assert.equal(legacyBody.status, 400);
  assert.equal(legacyBody.data.error.code, 'invalid_input');
  const unknownProduct = await f.send('/api/mobile/card', { method: 'PUT', cookie, body: {
    showcase: { version: 2, columns: { new: { mode: 'selected', productIds: ['missing'] }, hot: { mode: 'all', productIds: [] } } },
  } });
  assert.equal(unknownProduct.status, 400);
  assert.equal(unknownProduct.data.error.code, 'invalid_input');
  const saved = await f.send('/api/mobile/card', { method: 'PUT', cookie, body: {
    showcase: { version: 2, columns: {
      new: { mode: 'selected', productIds: [product.id, product.id] },
      hot: { mode: 'selected', productIds: [] },
    } },
  } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.deepEqual(saved.data.showcase, { version: 2, columns: {
    new: { mode: 'selected', productIds: [product.id] },
    hot: { mode: 'selected', productIds: [] },
  } });
  assert.deepEqual(saved.data.tags, [
    { id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 0 },
  ]);

  // A valid 2000-entry column above the old 16 KiB limit is accepted.
  const many = await f.send('/api/mobile/card', { method: 'PUT', cookie, body: {
    showcase: { version: 2, columns: {
      new: { mode: 'selected', productIds: Array.from({ length: 2000 }, () => product.id) },
      hot: { mode: 'all', productIds: [] },
    } },
  } });
  assert.equal(many.status, 200, JSON.stringify(many.data).slice(0, 200));
  assert.deepEqual(many.data.showcase.columns.new.productIds, [product.id]);
  const atLimit = await f.send('/api/mobile/card', { method: 'PUT', cookie, rawBody: cardBodyOfSize(256 * 1024) });
  assert.equal(atLimit.status, 400);
  assert.equal(atLimit.data.error.code, 'invalid_input');
  const overLimit = await f.send('/api/mobile/card', { method: 'PUT', cookie, rawBody: cardBodyOfSize(256 * 1024 + 1) });
  assert.equal(overLimit.status, 413);
  assert.equal(overLimit.data.error.code, 'body_too_large');
  assert.deepEqual((await f.send('/api/mobile/card', { cookie })).data.showcase.columns.new.productIds, [product.id]);
});

test('mobile HTTP uploads video with poster, serves poster HEAD/Range/ETag and allows one video with images in factory', async t => {
  const f = await fixture(t), cookie = f.authA.cookie;
  const authB = await f.send('/api/mobile/auth/login', { method: 'POST', body: { phone: '13900000002', password } });
  assert.equal(authB.status, 200, JSON.stringify(authB.data));
  const upload = async (kind, bytes, fileName, declaredType, poster) => {
    const form = new FormData();
    form.set('kind', kind);
    form.set('file', new Blob([bytes], { type: declaredType }), fileName);
    if (poster) form.set('poster', new Blob([poster], { type: 'image/png' }), 'poster.png');
    const response = await fetch(f.service.url + '/api/mobile/media/upload', {
      method: 'POST', headers: { Cookie: cookie, Origin: f.service.url }, body: form,
    });
    return { status: response.status, data: await response.json() };
  };
  const videoRes = await upload('video', MP4, 'clip.mp4', 'video/mp4', image);
  assert.equal(videoRes.status, 201, JSON.stringify(videoRes.data));
  assert.equal(videoRes.data.kind, 'video');
  assert.equal(videoRes.data.contentType, 'video/mp4');
  assert.equal(videoRes.data.bytes, MP4.length);
  assert.equal(videoRes.data.hasPoster, true);
  assert.equal(JSON.stringify(videoRes.data).includes('objectKey'), false);
  const posterEtag = `"${createHash('sha256').update(image).digest('hex')}"`;
  const posterPath = `/api/mobile/media/${videoRes.data.id}/poster`;
  const poster = await f.send(posterPath, { cookie, headers: { Range: 'bytes=0-2' } });
  assert.equal(poster.status, 206);
  assert.equal(poster.headers.get('content-type'), 'image/png');
  assert.equal(poster.headers.get('etag'), posterEtag);
  assert.equal(poster.headers.get('vary'), 'Cookie');
  assert.deepEqual(Buffer.from(poster.bytes), image.subarray(0, 3));
  const posterHead = await f.send(posterPath, { method: 'HEAD', cookie, headers: { 'If-None-Match': posterEtag } });
  assert.equal(posterHead.status, 304);
  assert.equal(posterHead.bytes.byteLength, 0);
  const fullPoster = await f.send(posterPath, { cookie });
  assert.equal(fullPoster.status, 200);
  assert.deepEqual(Buffer.from(fullPoster.bytes), image);
  assert.equal((await f.send(posterPath, { cookie })).headers.get('etag'), posterEtag);
  assert.equal((await f.send(posterPath, { cookie: authB.cookie })).status, 404);
  assert.equal((await f.send(posterPath)).status, 401);
  const main = await f.send(`/api/mobile/media/${videoRes.data.id}`, { cookie, headers: { Range: 'bytes=0-3' } });
  assert.equal(main.status, 206);
  assert.equal(main.headers.get('content-type'), 'video/mp4');
  assert.deepEqual(Buffer.from(main.bytes), MP4.subarray(0, 4));

  const firstImage = await upload('image', image, 'a.png', 'image/png');
  const secondImage = await upload('image', image, 'b.png', 'image/png');
  assert.equal(firstImage.status, 201);
  assert.equal(secondImage.status, 201);
  const secondVideo = await upload('video', MP4, 'second.mp4', 'video/mp4');
  assert.equal(secondVideo.status, 201);
  const saveFactory = async mediaIds => {
    const home = (await f.send('/api/mobile/home', { cookie })).data;
    return f.send('/api/mobile/home/factory', {
      method: 'PUT', cookie,
      body: { expectedDataVersion: home.dataVersion, module: { enabled: true, title: '工厂实力', description: '', mediaIds } },
    });
  };
  const mixed = await saveFactory([videoRes.data.id, firstImage.data.id, secondImage.data.id]);
  assert.equal(mixed.status, 200, JSON.stringify(mixed.data));
  const twoVideos = await saveFactory([videoRes.data.id, secondVideo.data.id]);
  assert.equal(twoVideos.status, 400);
  const fourItems = await saveFactory([videoRes.data.id, firstImage.data.id, secondImage.data.id, (await upload('image', image, 'c.png', 'image/png')).data.id]);
  assert.equal(fourItems.status, 400);
  const preserve = await f.send('/api/mobile/home', { cookie });
  assert.deepEqual(preserve.data.home.modules.factory.mediaIds, [videoRes.data.id, firstImage.data.id, secondImage.data.id]);

  // Visitor overview exposes asset kind/hasPoster and poster reads stay authenticated by visibility.
  const card = await f.send('/api/mobile/card', { cookie });
  const slug = card.data.slug;
  const overview = await f.send(`/api/visitor/cards/${slug}/overview`);
  assert.equal(overview.status, 200, JSON.stringify(overview.data));
  const videoAsset = overview.data.assets.find(asset => asset.id === videoRes.data.id);
  assert.deepEqual(videoAsset, {
    id: videoRes.data.id, kind: 'video', contentType: 'video/mp4', bytes: MP4.length, hasPoster: true,
  });
  const imageAsset = overview.data.assets.find(asset => asset.id === firstImage.data.id);
  assert.equal(imageAsset.kind, 'image');
  assert.equal(imageAsset.hasPoster, false);
  const visitorPoster = await f.send(`/api/visitor/cards/${slug}/media/${videoRes.data.id}/poster`);
  assert.equal(visitorPoster.status, 200);
  assert.equal(visitorPoster.headers.get('content-type'), 'image/png');
  assert.equal(visitorPoster.headers.get('etag'), posterEtag);
  assert.deepEqual(Buffer.from(visitorPoster.bytes), image);
  const visitorMain = await f.send(`/api/visitor/cards/${slug}/media/${videoRes.data.id}`);
  assert.equal(visitorMain.status, 200);
  assert.equal(visitorMain.headers.get('content-type'), 'video/mp4');
  assert.deepEqual(Buffer.from(visitorMain.bytes), MP4);
});
