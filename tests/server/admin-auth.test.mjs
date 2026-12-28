import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, rmdir, stat } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';

const USERNAME = 'synthetic-admin';
const PASSWORD = 'synthetic-admin-password-8A';
const LOGIN = '/api/admin/auth/login';
const SESSION = '/api/admin/auth/session';
const LOGOUT = '/api/admin/auth/logout';
const MERCHANTS = '/api/admin/merchants';

async function fixture(t, config = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'card-admin-auth-'));
  const filename = join(directory, 'business.sqlite');
  const sessionFilename = join(directory, 'admin-auth.sqlite');
  const legacyToken = randomBytes(32).toString('base64url');
  let time = Date.parse('2026-11-30T00:00:00Z'), service;
  let configuration = config === null ? {} : { username: USERNAME, password: PASSWORD, sessionFilename, ...config };
  async function start(changes = {}) {
    configuration = { ...configuration, ...changes };
    service = await startLocalMerchantServer({ filename, port: 0, authMode: 'development',
      adminToken: legacyToken, localAdminBrowser: true, now: () => time, adminConfiguration: configuration,
      sendNotification: async () => { throw new Error('External transport forbidden'); },
      wecomFetch: async () => { throw new Error('External transport forbidden'); },
    });
    assert.notEqual(new URL(service.url).port, '8787');
  }
  t.after(async () => {
    await service?.close();
    for (const path of [filename, sessionFilename]) {
      for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(path + suffix, { force: true });
    }
    await rmdir(directory);
  });
  await start();
  async function call(path, { method = 'GET', body, cookie, headers = {} } = {}) {
    const response = await fetch(service.url + path, { method,
      headers: { Origin: service.url, ...(cookie ? { Cookie: cookie } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = response.status === 204 ? null : await response.json();
    return { response, data, status: response.status,
      cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  return { filename, sessionFilename, legacyToken, call,
    get url() { return service.url; },
    get now() { return time; },
    advance(ms) { time += ms; },
    login: (password = PASSWORD, username = USERNAME) => call(LOGIN, { method: 'POST', body: { username, password } }),
    restart: async changes => { await service.close(); service = undefined; await start(changes); },
  };
}

test('password login and logout protect administrator account writes through real Cookie sessions', async t => {
  const f = await fixture(t);
  assert.equal((await f.call(MERCHANTS)).status, 401);
  assert.equal((await f.login('incorrect-synthetic-password')).status, 401);
  const login = await f.login();
  assert.equal(login.status, 200);
  assert.equal(login.data.admin.displayName, USERNAME);
  assert.ok(login.cookie);
  assert.match(login.response.headers.get('set-cookie'), /HttpOnly/i);
  assert.match(login.response.headers.get('set-cookie'), /SameSite=Lax/i);
  assert.doesNotMatch(JSON.stringify(login.data), /synthetic-admin-password|token|passwordHash/i);
  const created = await f.call(MERCHANTS, { method: 'POST', cookie: login.cookie, body: { name: '隔离登录测试' } });
  assert.equal(created.status, 201);
  const saved = await f.call(MERCHANTS + '/' + created.data.id + '/config', { method: 'PATCH', cookie: login.cookie,
    body: { sceneType: 'personal', uiConfig: { tabs: { company: '合成工作室' } } } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.uiConfig.tabs.company, '合成工作室');
  assert.equal((await f.call(SESSION, { cookie: login.cookie })).status, 200);
  assert.equal((await f.call(LOGOUT, { method: 'POST', cookie: login.cookie, body: {} })).status, 204);
  assert.equal((await f.call(MERCHANTS, { cookie: login.cookie })).status, 401);
  await f.restart();
  assert.equal((await f.call(SESSION, { cookie: login.cookie })).status, 401);
});

test('administrator rename updates only the account display name and validates permission and input', async t => {
  const f = await fixture(t);
  const login = await f.login();
  const cookie = login.cookie;
  const created = await f.call(MERCHANTS, { method: 'POST', cookie, body: { name: '待改名账号', sceneType: 'personal' } });
  assert.equal(created.status, 201);
  const id = created.data.id;
  const expireAt = '2030-12-31T15:59:59.999Z';
  const saved = await f.call(MERCHANTS + '/' + id + '/config', { method: 'PATCH', cookie, body: {
    sceneType: 'personal', expireAt, aiFlatDailyLimit: 7, uiConfig: { tabs: { company: '自定义首页' } },
  } });
  assert.equal(saved.status, 200);
  const other = await f.call(MERCHANTS, { method: 'POST', cookie, body: { name: '另一个账号' } });
  assert.equal(other.status, 201);

  // Bind a developer identity and seed media plus a product under the account.
  const dev = await f.call('/api/dev/sessions', { method: 'POST', cookie, body: { openId: 'rename-owner-openid' } });
  assert.equal(dev.status, 201);
  const token = dev.data.token;
  const invite = await f.call(MERCHANTS + '/' + id + '/invites', { method: 'POST', cookie, body: {} });
  assert.equal(invite.status, 201);
  const redeemed = await f.call('/api/dev/invite/redemptions', { method: 'POST',
    headers: { Authorization: 'Bearer ' + token }, body: { code: invite.data.code } });
  assert.equal(redeemed.status, 200);
  const photo = await f.call('/api/merchants/' + id + '/media', { method: 'POST',
    headers: { Authorization: 'Bearer ' + token },
    body: { kind: 'image', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=' } });
  assert.equal(photo.status, 201);
  const product = await f.call('/api/merchants/' + id + '/catalog/products', { method: 'POST',
    headers: { Authorization: 'Bearer ' + token },
    body: { name: '保留款式', description: '原款式说明', mediaIds: [photo.data.id] } });
  assert.equal(product.status, 201);

  const listBefore = await f.call(MERCHANTS, { cookie });
  assert.equal(listBefore.status, 200);
  const before = listBefore.data.find(row => row.id === id);
  assert.ok(before);
  assert.equal(before.name, '待改名账号');
  assert.equal(before.bound, true);
  assert.equal(before.sceneType, 'personal');
  assert.equal(before.expireAt, saved.data.expireAt);
  assert.equal(before.aiFlatDailyLimit, 7);
  assert.ok(before.mediaUsage.usedBytes > 0);
  const profileBefore = await f.call('/api/merchants/' + id + '/company/profile', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(profileBefore.status, 200);
  const productsBefore = await f.call('/api/merchants/' + id + '/catalog/products', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(productsBefore.status, 200);

  // Unauthenticated, legacy bypass, forged session and cross-origin writes are refused.
  const renamePath = MERCHANTS + '/' + id;
  for (const options of [
    { method: 'PATCH', body: { name: '越权改名' } },
    { method: 'PATCH', body: { name: '越权改名' }, headers: { Authorization: 'Bearer ' + f.legacyToken } },
    { method: 'PATCH', body: { name: '越权改名' }, headers: { 'X-Card-Local-Admin': '1', 'Sec-Fetch-Site': 'same-origin' } },
    { method: 'PATCH', body: { name: '越权改名' }, cookie: 'card_admin_session=forged-session-value' },
  ]) {
    const denied = await f.call(renamePath, options);
    assert.equal(denied.status, 401, JSON.stringify(options));
  }
  assert.equal((await f.call(renamePath, { method: 'PATCH', cookie, headers: { Origin: 'https://example.test' }, body: { name: '跨域改名' } })).status, 403);
  assert.equal((await f.call(renamePath, { method: 'PATCH', cookie, body: { name: '混合改名', enabled: false } })).status, 400);
  assert.equal((await f.call(renamePath, { method: 'PATCH', cookie, body: { name: '混合改名', extra: true } })).status, 400);

  // Empty, whitespace, wrong type and overlong names are rejected without mutation.
  for (const bad of ['', '   ', 'a'.repeat(101), null, 123, ['数组']]) {
    const rejected = await f.call(renamePath, { method: 'PATCH', cookie, body: { name: bad } });
    assert.equal(rejected.status, 400, String(bad));
    assert.match(rejected.data.error.message, /账号名称不能为空，且不能超过 100 个字符/);
  }
  assert.equal((await f.call(MERCHANTS, { cookie })).data.find(row => row.id === id).name, '待改名账号');

  // Successful rename trims the name and leaves ids, binding, expiry, config, usage, profile and products intact.
  const renamed = await f.call(renamePath, { method: 'PATCH', cookie, body: { name: '  已改名账号  ' } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.id, id);
  assert.equal(renamed.data.name, '已改名账号');

  const listAfter = await f.call(MERCHANTS, { cookie });
  const after = listAfter.data.find(row => row.id === id);
  assert.equal(after.name, '已改名账号');
  for (const field of ['id', 'enabled', 'sceneType', 'expireAt', 'uiConfig', 'aiFlatDailyLimit', 'bound', 'mediaUsage']) {
    assert.deepEqual(after[field], before[field], field);
  }
  assert.equal(listAfter.data.find(row => row.id === other.data.id).name, '另一个账号');
  assert.deepEqual((await f.call('/api/merchants/' + id + '/company/profile', { headers: { Authorization: 'Bearer ' + token } })).data, profileBefore.data);
  assert.deepEqual((await f.call('/api/merchants/' + id + '/catalog/products', { headers: { Authorization: 'Bearer ' + token } })).data, productsBefore.data);
  const session = await f.call('/api/dev/session', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(session.status, 200);
  assert.equal(session.data.merchant.id, id);
  assert.equal(session.data.merchant.name, '已改名账号');

  // Existing enable/disable PATCH semantics stay available.
  const disabled = await f.call(renamePath, { method: 'PATCH', cookie, body: { enabled: false } });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.data.enabled, false);
});

test('all administrator routes and developer management actions reject legacy bypasses', async t => {
  const f = await fixture(t);
  for (const [path, method] of [[SESSION, 'GET'], [LOGOUT, 'POST'], [MERCHANTS, 'GET'],
    [MERCHANTS, 'POST'], ['/api/admin/not-implemented', 'GET'], [LOGIN, 'GET'],
    ['/api/dev/sessions', 'POST'], ['/api/dev/cards', 'POST']]) {
    for (const headers of [{}, { Authorization: 'Bearer ' + f.legacyToken },
      { 'X-Card-Local-Admin': '1', 'Sec-Fetch-Site': 'same-origin' },
      { Cookie: 'card_admin_session=forged-session-value' }]) {
      assert.equal((await f.call(path, { method, headers })).status, 401, `${method} ${path}`);
    }
  }
  const login = await f.login();
  assert.equal(login.status, 200);
  assert.equal((await f.call('/api/admin/not-implemented', { cookie: login.cookie })).status, 404);
  assert.equal((await f.call('/api/dev/sessions', { method: 'POST', cookie: login.cookie,
    body: { openId: 'synthetic-admin-boundary' } })).status, 201);
  const html = await (await fetch(f.url + '/admin/')).text();
  assert.doesNotMatch(html, /data-local-admin="true"/);
  assert.ok(!html.includes(f.legacyToken));
});

test('administrator sessions persist across restart, rotate on login and expire at their absolute deadline', async t => {
  const f = await fixture(t, { sessionTtlMs: 60_000 });
  const first = await f.login();
  assert.equal(first.status, 200);
  const flags = first.response.headers.get('set-cookie');
  assert.match(flags, /(?:^|;)\s*Path=\/(?:;|$)/i);
  assert.doesNotMatch(flags, /(?:^|;)\s*Domain=/i);
  assert.doesNotMatch(flags, /(?:^|;)\s*Secure(?:;|$)/i);
  await f.restart();
  assert.equal((await f.call(SESSION, { cookie: first.cookie })).status, 200);
  const rotated = await f.call(LOGIN, { method: 'POST', cookie: first.cookie,
    body: { username: USERNAME, password: PASSWORD } });
  assert.equal(rotated.status, 200);
  assert.notEqual(rotated.cookie, first.cookie);
  assert.equal((await f.call(SESSION, { cookie: first.cookie })).status, 401);
  f.advance(59_999);
  assert.equal((await f.call(SESSION, { cookie: rotated.cookie })).status, 200);
  f.advance(1);
  assert.equal((await f.call(SESSION, { cookie: rotated.cookie })).status, 401);
});

test('changing administrator credentials revokes old sessions without altering business schema', async t => {
  const f = await fixture(t);
  const login = await f.login();
  assert.equal(login.status, 200);
  const token = login.cookie.slice(login.cookie.indexOf('=') + 1);
  const authBytes = await readFile(f.sessionFilename);
  assert.ok(!authBytes.includes(Buffer.from(token)), 'opaque session token must never be persisted');
  assert.ok(!authBytes.includes(Buffer.from(PASSWORD)), 'plaintext password must never be persisted');
  const authDatabase = new DatabaseSync(f.sessionFilename, { readOnly: true });
  try {
    const tables = authDatabase.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    const stored = JSON.stringify(tables.map(({ name }) => authDatabase.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"').all()));
    assert.ok(!stored.includes(token), 'live persisted rows must contain only a session digest');
    assert.ok(!stored.includes(PASSWORD), 'live persisted rows must contain only a salted password verifier');
  } finally { authDatabase.close(); }
  const expectedFilename = join(dirname(f.filename), 'expected-business.sqlite');
  const expectedStore = openLocalMerchantStore(expectedFilename, { authMode: 'development' });
  expectedStore.close();
  const business = new DatabaseSync(f.filename, { readOnly: true });
  const expectedBusiness = new DatabaseSync(expectedFilename, { readOnly: true });
  try {
    const structure = "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name";
    assert.deepEqual(business.prepare(structure).all(), expectedBusiness.prepare(structure).all(),
      'administrator persistence must not change the current business schema');
  } finally {
    business.close();
    expectedBusiness.close();
    for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(expectedFilename + suffix, { force: true });
  }
  await f.restart({ password: PASSWORD + '-rotated' });
  assert.equal((await f.call(SESSION, { cookie: login.cookie })).status, 401);
  assert.equal((await f.login()).status, 401);
  const current = await f.login(PASSWORD + '-rotated');
  assert.equal(current.status, 200);
  const logout = await f.call(LOGOUT, { method: 'POST', cookie: current.cookie, body: {} });
  assert.equal(logout.status, 204);
  assert.match(logout.response.headers.get('set-cookie'), /Max-Age=0/i);
});

test('administrator login validates inputs and gives identical credential failure responses', async t => {
  const f = await fixture(t);
  const wrongPassword = await f.login('wrong-password');
  const wrongAccount = await f.login(PASSWORD, 'another-synthetic-admin');
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongAccount.status, 401);
  assert.deepEqual(wrongPassword.data, wrongAccount.data);
  assert.equal(wrongPassword.response.headers.get('set-cookie'), null);
  for (const body of [{}, { username: USERNAME, password: [] },
    { username: USERNAME, password: 'x'.repeat(129) },
    { username: USERNAME, account: 'conflicting-account', password: PASSWORD }]) {
    f.advance(16 * 60_000);
    const result = await f.call(LOGIN, { method: 'POST', body });
    assert.equal(result.status, 400, 'invalid login fields must be rejected before authentication');
    assert.equal(result.response.headers.get('set-cookie'), null);
  }
});

test('Cookie authentication requires exact same Origin for writes and ignores forwarded identity claims', async t => {
  const f = await fixture(t);
  for (const origin of ['null', 'https://example.test', f.url + '/', f.url.replace('http:', 'https:')]) {
    assert.equal((await f.call(LOGIN, { method: 'POST', headers: { Origin: origin },
      body: { username: USERNAME, password: PASSWORD } })).status, 403);
  }
  const noOrigin = await fetch(f.url + LOGIN, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD }) });
  assert.equal(noOrigin.status, 403);
  await noOrigin.arrayBuffer();
  const login = await f.call(LOGIN, { method: 'POST', headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '198.51.100.9' },
    body: { username: USERNAME, password: PASSWORD } });
  assert.equal(login.status, 200);
  assert.doesNotMatch(login.response.headers.get('set-cookie'), /(?:^|;)\s*Secure(?:;|$)/i);
  assert.equal((await f.call(MERCHANTS, { cookie: login.cookie, headers: { Origin: 'https://example.test' } })).status, 403);
  assert.equal((await f.call(MERCHANTS, { method: 'POST', cookie: login.cookie,
    headers: { Origin: 'https://example.test' }, body: { name: '不应保存' } })).status, 403);
  assert.equal((await f.call(MERCHANTS, { cookie: login.cookie })).data.length, 0);
  const duplicate = await f.call(SESSION, { headers: { Cookie: login.cookie + '; ' + login.cookie } });
  assert.equal(duplicate.status, 401);
});

test('fixed public HTTPS Origin marks the session Cookie Secure without trusting arbitrary proxy headers', async t => {
  const f = await fixture(t, { publicOrigin: 'https://admin.example.test' });
  const login = await f.call(LOGIN, { method: 'POST', headers: { Origin: 'https://admin.example.test' },
    body: { username: USERNAME, password: PASSWORD } });
  assert.equal(login.status, 200);
  assert.match(login.response.headers.get('set-cookie'), /(?:^|;)\s*Secure(?:;|$)/i);
  assert.equal((await f.call(SESSION, { cookie: login.cookie, headers: { Origin: 'https://admin.example.test' } })).status, 200);
  assert.equal((await f.call(MERCHANTS, { method: 'POST', cookie: login.cookie,
    body: { name: 'Origin不匹配' } })).status, 403);
});

test('login attempts are bounded independently of forged forwarded addresses and recover after the window', async t => {
  const f = await fixture(t);
  let limited = false;
  for (let index = 0; index < 25; index++) {
    const result = await f.call(LOGIN, { method: 'POST', headers: { 'X-Forwarded-For': '198.51.100.' + index },
      body: { username: USERNAME, password: 'incorrect-password' } });
    if (result.status === 429) { limited = true; break; }
    assert.equal(result.status, 401);
  }
  assert.equal(limited, true, 'password hashing must be preceded by a bounded attempt budget');
  assert.equal((await f.login()).status, 429);
  f.advance(16 * 60_000);
  assert.equal((await f.login()).status, 200);
});

function raw(f, path, { method = 'GET', headers = {}, body } = {}) {
  const base = new URL(f.url);
  return new Promise((resolve, reject) => {
    const request = httpRequest({ hostname: base.hostname, port: base.port, path, method, headers }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() }));
    });
    request.on('error', reject);
    request.end(body);
  });
}

test('/admin static assets use a fixed same-origin allowlist and reject raw traversal before URL normalization', async t => {
  const f = await fixture(t);
  const redirect = await raw(f, '/admin');
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.location, '/admin/');
  for (const [path, mime] of [['/admin/', 'text/html'], ['/admin/index.html', 'text/html'],
    ['/admin/app.js', 'text/javascript'], ['/admin/styles.css', 'text/css']]) {
    const result = await raw(f, path);
    assert.equal(result.status, 200);
    assert.equal(result.headers['content-type'].split(';')[0], mime);
    assert.equal(result.headers['x-content-type-options'], 'nosniff');
    assert.ok(result.body.length > 0);
  }
  for (const path of ['/admin/../admin/app.js', '/admin/%2e%2e/admin/app.js', '/admin/..\\admin/app.js',
    '/admin/%2fapp.js', '/admin/%5capp.js', '/admin/%252e%252e/server/local-server.mjs',
    '/admin/%00index.html', '/admin/%ZZ', '//evil.test/admin/app.js',
    'http://evil.test/admin/app.js', '/admin/../../server/local-server.mjs', '/admin/unknown.js']) {
    const result = await raw(f, path);
    assert.ok([400, 404].includes(result.status), `raw path must be refused: ${path}`);
    assert.ok(!result.body.includes('openLocalMerchantStore'), 'server source must not leak');
  }
});

test('logout while a write body is delayed prevents that previously authenticated write from committing', async t => {
  const f = await fixture(t);
  const login = await f.login();
  assert.equal(login.status, 200);
  const body = JSON.stringify({ name: '已退出后不得写入' });
  const base = new URL(f.url);
  let delayed;
  const finished = new Promise((resolve, reject) => {
    delayed = httpRequest({ hostname: base.hostname, port: base.port, path: MERCHANTS, method: 'POST',
      headers: { Cookie: login.cookie, Origin: f.url, 'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body), Expect: '100-continue' } }, response => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    delayed.on('error', reject);
  });
  await new Promise((resolve, reject) => { delayed.once('continue', resolve); delayed.once('error', reject); delayed.flushHeaders(); });
  delayed.write(body.slice(0, 8));
  assert.equal((await f.call(LOGOUT, { method: 'POST', cookie: login.cookie, body: {} })).status, 204);
  delayed.end(body.slice(8));
  assert.equal(await finished, 401);
  const fresh = await f.login();
  assert.equal(fresh.status, 200);
  assert.deepEqual((await f.call(MERCHANTS, { cookie: fresh.cookie })).data, []);
});

test('unconfigured local administration fails closed, while invalid or overlapping configurations refuse startup', async t => {
  const f = await fixture(t, null);
  assert.equal((await f.call(MERCHANTS)).status, 401);
  const unavailable = await f.login();
  assert.equal(unavailable.status, 503);
  assert.match(unavailable.data.error.message, /ADMIN_USERNAME|配置/);
  assert.equal(unavailable.response.headers.get('set-cookie'), null);
  for (const config of [{ username: USERNAME }, { password: PASSWORD },
    { username: USERNAME, password: PASSWORD, passwordHash: 'invalid' },
    { username: USERNAME, passwordHash: 'invalid' },
    { username: USERNAME, password: PASSWORD, publicOrigin: 'https://admin.example.test/path' }]) {
    const directory = await mkdtemp(join(tmpdir(), 'card-admin-config-'));
    const missing = join(directory, 'must-not-be-created');
    try {
      await assert.rejects(startLocalMerchantServer({ filename: join(missing, 'business.sqlite'), authMode: 'development',
        adminToken: randomBytes(32).toString('base64url'), port: 0, adminConfiguration: config }));
      await assert.rejects(stat(missing), { code: 'ENOENT' });
    } finally { await rmdir(directory); }
  }
  await assert.rejects(startLocalMerchantServer({ filename: f.filename, authMode: 'development', port: 0,
    adminConfiguration: { username: USERNAME, password: PASSWORD, sessionFilename: f.filename } }));
});

test('pre-hashed administrator passwords authenticate and persist with no plaintext configuration', async t => {
  const { hashAdminPassword } = await import('../../src/server/local-admin-auth.mjs');
  const hash = await hashAdminPassword(PASSWORD);
  const f = await fixture(t, { password: undefined, passwordHash: hash });
  const login = await f.login();
  assert.equal(login.status, 200);
  await f.restart();
  assert.equal((await f.call(SESSION, { cookie: login.cookie })).status, 200);
  assert.equal((await f.login('incorrect-password')).status, 401);
});

test('hashPasswordVerifier accepts the caller minimum while administrator configuration stays 12+', async () => {
  const { hashPasswordVerifier, hashAdminPassword, verifyPassword, validateAdminConfiguration } =
    await import('../../src/server/storage/domain/admin-auth.mjs');
  const short = await hashPasswordVerifier('abcdef', { minLength: 6 });
  assert.match(short, /^scrypt\$32768\$8\$3\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}$/);
  assert.equal(short.includes('abcdef'), false);
  assert.equal(await verifyPassword('abcdef', short), true);
  assert.equal(await verifyPassword('abcdeg', short), false);
  for (const invalid of ['abcde', '      ', 'abcde\x00f', 123456, 'a'.repeat(129)]) {
    await assert.rejects(hashPasswordVerifier(invalid, { minLength: 6 }));
  }
  for (const invalid of ['abcdef', 'abcdefghijk', '            ', 'a'.repeat(129)]) {
    await assert.rejects(hashPasswordVerifier(invalid));
    await assert.rejects(hashAdminPassword(invalid));
  }
  for (const shortPassword of ['abcdef', 'abcdefghijk']) {
    assert.throws(() => validateAdminConfiguration({ username: USERNAME, password: shortPassword, sessionFilename: ':memory:' }));
    assert.throws(() => readAdminConfiguration({ ADMIN_USERNAME: USERNAME, ADMIN_PASSWORD: shortPassword }));
  }
  assert.equal(validateAdminConfiguration({ username: USERNAME, password: 'abcdefghijkl', sessionFilename: ':memory:' }).enabled, true);
});

test('production administrator policy requires credentials, HTTPS Origin and persistent session storage', async () => {
  const { validateAdminConfiguration, readAdminConfiguration } = await import('../../src/server/local-admin-auth.mjs');
  assert.throws(() => validateAdminConfiguration({}, { production: true }));
  assert.throws(() => validateAdminConfiguration({ username: USERNAME, password: PASSWORD }, { production: true }));
  assert.throws(() => validateAdminConfiguration({ username: USERNAME, password: PASSWORD,
    publicOrigin: 'http://127.0.0.1' }, { production: true }));
  assert.throws(() => validateAdminConfiguration({ username: USERNAME, password: PASSWORD,
    publicOrigin: 'https://admin.example.test', sessionFilename: ':memory:' }, { production: true }));
  assert.equal(validateAdminConfiguration({ username: USERNAME, password: PASSWORD,
    publicOrigin: 'https://admin.example.test', sessionFilename: 'synthetic-auth.sqlite' }, { production: true }).enabled, true);
  const parsed = readAdminConfiguration({ ADMIN_USERNAME: USERNAME, ADMIN_PASSWORD: PASSWORD,
    ADMIN_PUBLIC_ORIGIN: 'https://admin.example.test', ADMIN_SESSION_TTL_SECONDS: '1800' });
  assert.equal(parsed.sessionTtlMs, 1_800_000);
  assert.throws(() => readAdminConfiguration({ ADMIN_USERNAME: USERNAME, ADMIN_PASSWORD: PASSWORD,
    ADMIN_SESSION_TTL_SECONDS: 'Infinity' }));
});
