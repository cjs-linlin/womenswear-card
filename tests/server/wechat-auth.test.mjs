import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';

const appA = 'wx1111111111111111', appB = 'wx2222222222222222';
const fixtureSecret = 'a'.repeat(32);
const require = createRequire(import.meta.url);

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-wechat-'));
  const filename = join(directory, 'merchants.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  const codes = [];
  let time = Date.now(), service, currentOptions = {};
  const fakeWechat = async url => {
    const code = new URL(url).searchParams.get('js_code');
    codes.push(code);
    if (code.startsWith('invalid')) return Response.json({ errcode: 40029, errmsg: 'fixture provider detail' });
    return Response.json({ openid: ('openid_' + code.split('_')[0]).padEnd(28, 'x'),
      session_key: Buffer.alloc(16, 7).toString('base64'), unionid: 'fixture_unionid' });
  };
  const restart = async changes => {
    await service?.close();
    service = undefined;
    currentOptions = { ...currentOptions, ...changes };
    const { appId = appA, authMode = 'wechat', wechatFetch = fakeWechat, ...rest } = currentOptions;
    service = await startLocalMerchantServer({ ...adminTestOptions(adminToken), filename, adminToken, port: 0, now: () => time,
      authMode, ...(authMode === 'wechat' ? { wechatConfiguration: { appId, appSecret: fixtureSecret }, wechatFetch } : {}), ...rest });
  };
  t.after(async () => {
    await service?.close();
    for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  await restart(options);
  const request = async (path, { method = 'GET', token, body } = {}) => {
    const response = await fetchAsFixtureAdmin(service.url + path, { method,
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: response.status === 204 ? null : await response.json() };
  };
  const expect = async (path, options, status = 200) => {
    const result = await request(path, options);
    assert.equal(result.status, status, result.data?.error?.code);
    return result.data;
  };
  return { filename, codes, adminToken, restart, request, expect,
    clock: delta => { time += delta; },
    login: code => expect('/api/auth/wechat', { method: 'POST', body: { code } }),
    merchant: name => expect('/api/admin/merchants', { method: 'POST', token: adminToken, body: { name } }, 201),
    invite: id => expect(`/api/admin/merchants/${id}/invites`, { method: 'POST', token: adminToken }, 201),
    bind: (token, code) => expect('/api/auth/invite', { method: 'POST', token, body: { code } }),
  };
}

test('real authentication fails closed without configuration, while isolated development is explicit', async t => {
  const f = await fixture(t, { authMode: 'development' });
  await assert.rejects(startLocalMerchantServer({ ...adminTestOptions(f.adminToken), filename: f.filename, adminToken: f.adminToken, port: 0 }),
    error => error.status === 503 || /配置/.test(error.message));
  await assert.rejects(startLocalMerchantServer({ ...adminTestOptions(f.adminToken), filename: f.filename, adminToken: f.adminToken, port: 0,
    authMode: 'development', wechatConfiguration: { appId: appA, appSecret: fixtureSecret } }), /开发模式不能加载真实登录配置/);
  await assert.rejects(startLocalMerchantServer({ ...adminTestOptions(f.adminToken), adminToken: f.adminToken, port: 0, authMode: 'development' }), /独立测试数据库/);
  await f.expect('/api/auth/wechat', { method: 'POST', body: { code: 'alice_1' } }, 503);
  await f.expect('/api/auth/session', {}, 503);
  assert.equal(f.codes.length, 0);
});

test('a database enabled for real WeChat cannot downgrade to developer authentication or mutate on refusal', async t => {
  const f = await fixture(t, { authMode: 'development' });
  const merchant = await f.merchant('旧资料合成资料');
  const legacy = await f.expect('/api/dev/sessions', { method: 'POST', token: f.adminToken, body: { openId: 'old_owner' } }, 201);
  await f.expect('/api/dev/invite/redemptions', { method: 'POST', token: legacy.token, body: { code: (await f.invite(merchant.id)).code } });
  await f.restart({ authMode: 'wechat' });
  const before = createHash('sha256').update(await readFile(f.filename)).digest('hex');
  await assert.rejects(f.restart({ authMode: 'development' }), /真实微信数据库不能用于开发认证/);
  assert.equal(createHash('sha256').update(await readFile(f.filename)).digest('hex'), before);
  await f.restart({ authMode: 'wechat' });
  await f.expect('/api/dev/sessions', { method: 'POST', token: f.adminToken, body: { openId: 'old_owner' } }, 404);
});

test('verified code creates only an unbound identity; namespace, secrets and raw tokens stay private', async t => {
  const f = await fixture(t);
  const merchant = await f.merchant('合成资料甲');
  const session = await f.login('alice_1');
  assert.equal(session.merchant, null);
  assert.match(session.token, /^[\w-]{43}$/);
  assert.deepEqual(Object.keys(session).sort(), ['expiresAt', 'merchant', 'token']);
  assert.equal((await f.expect('/api/admin/merchants', { token: f.adminToken }))[0].bound, false);
  await f.expect(`/api/merchants/${merchant.id}/company`, { token: session.token }, 403);
  const db = new DatabaseSync(f.filename, { readOnly: true });
  try {
    const row = db.prepare('SELECT token_digest,created_at,expires_at FROM wechat_sessions').get();
    assert.equal(row.token_digest, createHash('sha256').update(session.token).digest('hex'));
    assert.notEqual(row.token_digest, session.token);
    assert.equal(row.expires_at - row.created_at, 3600000);
  } finally { db.close(); }
  const safe = JSON.stringify(session);
  for (const secret of ['session_key', 'unionid', 'openid_', fixtureSecret, 'alice_1']) assert.equal(safe.includes(secret), false);
});

test('opening codes authorize the existing merchant, and the resulting session survives service restart', async t => {
  const f = await fixture(t);
  const merchant = await f.merchant('合成资料甲');
  const session = await f.login('alice_1');
  const invite = await f.invite(merchant.id);
  assert.deepEqual(await f.bind(session.token, invite.code), { merchantId: merchant.id });
  const company = await f.expect(`/api/merchants/${merchant.id}/company`, { token: session.token });
  assert.equal(company.name, '合成资料甲');
  await f.restart({});
  assert.equal((await f.expect('/api/auth/session', { token: session.token })).merchant.id, merchant.id);
  assert.equal((await f.expect(`/api/merchants/${merchant.id}/company`, { token: session.token })).name, company.name);
  assert.equal((await f.expect('/api/admin/merchants', { token: f.adminToken }))[0].bound, true);
  assert.equal(f.codes.length, 1);
});

test('legacy synthetic bindings, developer codes and all developer routes are rejected in real mode', async t => {
  const f = await fixture(t, { authMode: 'development' });
  const merchant = await f.merchant('旧资料合成资料');
  const oldInvite = await f.invite(merchant.id);
  const oldSession = await f.expect('/api/dev/sessions', { method: 'POST', token: f.adminToken,
    body: { openId: 'openid_alice'.padEnd(28, 'x') } }, 201);
  const used = await f.invite(merchant.id);
  await f.expect('/api/dev/invite/redemptions', { method: 'POST', token: oldSession.token, body: { code: used.code } });
  await f.restart({ authMode: 'wechat' });
  const session = await f.login('alice_1');
  assert.equal(session.merchant, null);
  await f.expect('/api/auth/session', { token: oldSession.token }, 401);
  await f.expect('/api/auth/invite', { method: 'POST', token: session.token, body: { code: oldInvite.code } }, 400);
  for (const path of ['/api/dev/session', '/api/dev/sessions', '/api/dev/cards', '/api/dev/invite/redemptions']) {
    await f.expect(path, { method: 'POST', token: f.adminToken, body: {} }, 404);
  }
  const list = await f.expect('/api/admin/merchants', { token: f.adminToken });
  assert.equal(list.length, 1);
  assert.equal(list[0].bound, false);
  const db = new DatabaseSync(f.filename, { readOnly: true });
  try { assert.equal(db.prepare("SELECT used_at FROM activation_invites WHERE auth_kind='dev' AND used_at IS NULL").all().length, 1); }
  finally { db.close(); }
});

test('the same provider openid cannot reuse a session or invitation across AppIDs', async t => {
  const f = await fixture(t);
  const merchant = await f.merchant('合成资料甲');
  const sessionA = await f.login('alice_1');
  const inviteA = await f.invite(merchant.id);
  await f.restart({ appId: appB });
  const sessionB = await f.login('alice_2');
  assert.equal(sessionB.merchant, null);
  await f.expect('/api/auth/session', { token: sessionA.token }, 401);
  await f.expect('/api/auth/invite', { method: 'POST', token: sessionB.token, body: { code: inviteA.code } }, 400);
  const own = await f.invite(merchant.id);
  await f.bind(sessionB.token, own.code);
  await f.restart({ appId: appA });
  assert.equal((await f.expect('/api/auth/session', { token: sessionA.token })).merchant, null);
  await f.bind(sessionA.token, inviteA.code);
});

test('concurrent code redemption is single use, and a bound identity cannot consume another invitation', async t => {
  const f = await fixture(t);
  const merchant = await f.merchant('合成资料甲');
  const [a, b] = await Promise.all([f.login('alice_1'), f.login('bob_1')]);
  const invite = await f.invite(merchant.id);
  const results = await Promise.all([a, b].map(session => f.request('/api/auth/invite', {
    method: 'POST', token: session.token, body: { code: invite.code } })));
  assert.deepEqual(results.map(result => result.status).sort(), [200, 400]);
  const winner = results[0].status === 200 ? a : b;
  const spare = await f.invite(merchant.id);
  await f.expect('/api/auth/invite', { method: 'POST', token: winner.token, body: { code: spare.code } }, 409);
  const loser = winner === a ? b : a;
  await f.bind(loser.token, spare.code);
  const db = new DatabaseSync(f.filename, { readOnly: true });
  try { assert.equal(db.prepare('SELECT COUNT(*) AS n FROM wechat_identities WHERE merchant_id=?').get(merchant.id).n, 2); }
  finally { db.close(); }
});

test('expired invitations and merchant disable revoke access without resurrecting old tokens', async t => {
  const f = await fixture(t);
  const merchant = await f.merchant('合成资料甲');
  const session = await f.login('alice_1');
  const expired = await f.invite(merchant.id);
  const db = new DatabaseSync(f.filename);
  try { db.prepare('UPDATE activation_invites SET expires_at=0').run(); } finally { db.close(); }
  await f.expect('/api/auth/invite', { method: 'POST', token: session.token, body: { code: expired.code } }, 400);
  await f.bind(session.token, (await f.invite(merchant.id)).code);
  await f.expect(`/api/admin/merchants/${merchant.id}`, { method: 'PATCH', token: f.adminToken, body: { enabled: false } });
  await f.expect('/api/auth/session', { token: session.token }, 401);
  await f.expect('/api/auth/wechat', { method: 'POST', body: { code: 'alice_2' } }, 403);
  await f.expect(`/api/admin/merchants/${merchant.id}`, { method: 'PATCH', token: f.adminToken, body: { enabled: true } });
  await f.expect('/api/auth/session', { token: session.token }, 401);
  const fresh = await f.login('alice_3');
  assert.equal(fresh.merchant.id, merchant.id);
  await f.expect('/api/auth/logout', { method: 'POST', token: fresh.token }, 204);
  await f.expect('/api/auth/session', { token: fresh.token }, 401);
  const expiry = await f.login('alice_4');
  f.clock(3600001);
  await f.expect('/api/auth/session', { token: expiry.token }, 401);
});

test('real merchant tokens cannot access another tenant or administrator actions', async t => {
  const f = await fixture(t);
  const [ma, mb] = await Promise.all([f.merchant('合成资料甲'), f.merchant('合成资料乙')]);
  const [a, b] = await Promise.all([f.login('alice_1'), f.login('bob_1')]);
  await f.bind(a.token, (await f.invite(ma.id)).code);
  await f.bind(b.token, (await f.invite(mb.id)).code);
  for (const suffix of ['company', 'company/profile', 'company/contact', 'catalog/products', 'cards/templates', 'company/notifications']) {
    await f.expect(`/api/merchants/${mb.id}/${suffix}`, { token: a.token }, 403);
  }
  await f.expect(`/api/merchants/${mb.id}/company`, { method: 'PUT', token: a.token, body: { name: '不得保存' } }, 403);
  assert.equal((await f.expect(`/api/merchants/${mb.id}/company`, { token: b.token })).name, '合成资料乙');
  await f.expect('/api/admin/merchants', { token: a.token }, 401);
});

test('forged identity fields and bad codes cannot create identities or leak provider errors', async t => {
  const f = await fixture(t);
  for (const body of [{ code: 'alice_1', openId: 'forged' }, { code: 'alice_1', merchantId: 'forged' }, { code: ' ' }, { code: 123 }]) {
    await f.expect('/api/auth/wechat', { method: 'POST', body }, 400);
  }
  assert.equal(f.codes.length, 0);
  const rejected = await f.expect('/api/auth/wechat', { method: 'POST', body: { code: 'invalid_code' } }, 401);
  assert.equal(JSON.stringify(rejected).includes('fixture provider detail'), false);
  const db = new DatabaseSync(f.filename, { readOnly: true });
  try { assert.equal(db.prepare('SELECT COUNT(*) AS n FROM wechat_identities').get().n, 0); }
  finally { db.close(); }
});

test('parallel reuse exchanges a login code once and login attempts are bounded', async t => {
  let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  const waiting = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const f = await fixture(t, { wechatFetch: async () => {
    calls++; entered(); await waiting;
    return Response.json({ openid: 'openid_alice'.padEnd(28, 'x'), session_key: Buffer.alloc(16, 7).toString('base64') });
  } });
  t.after(() => release());
  const first = f.request('/api/auth/wechat', { method: 'POST', body: { code: 'alice_1' } });
  await started;
  await f.expect('/api/auth/wechat', { method: 'POST', body: { code: 'alice_1' } }, 401);
  release();
  assert.equal((await first).status, 200);
  assert.equal(calls, 1);
  for (let i = 0; i < 18; i++) await f.expect('/api/auth/wechat', { method: 'POST', body: { code: '' } }, 400);
  await f.expect('/api/auth/wechat', { method: 'POST', body: { code: 'alice_2' } }, 429);
  assert.equal(calls, 1);
});

test('the actual mini-program handlers use the real HTTP auth routes and read existing company data', async t => {
  const f = await fixture(t);
  const merchant = await f.merchant('合成资料甲');
  const invite = await f.invite(merchant.id);
  let definition;
  const storage = new Map(), paths = [];
  globalThis.Page = value => { definition = value; };
  globalThis.wx = {
    getDeviceInfo: () => ({ platform: 'devtools' }),
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getWindowInfo: () => ({ statusBarHeight: 44, windowWidth: 390 }),
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
    removeStorageSync: key => storage.delete(key),
    login: options => options.success({ code: 'alice_1' }),
    request(options) {
      const path = new URL(options.url).pathname;
      paths.push(path);
      f.request(path, { method: options.method, token: options.header.Authorization?.slice(7), body: options.data })
        .then(result => options.success({ statusCode: result.status, data: result.data }), () => options.fail({}));
    },
  };
  t.after(() => { delete globalThis.Page; delete globalThis.wx; });
  const pageFile = '../../src/miniprogram/pages/index/index.js';
  delete require.cache[require.resolve(pageFile)];
  require(pageFile);
  const page = { ...definition, data: structuredClone(definition.data), setData(changes) { Object.assign(this.data, changes); } };
  await page.onLoad();
  await page.login();
  assert.equal(page.data.inviteOpen, true);
  assert.equal(page.data.workspace, false);
  page.inputInvite({ detail: { value: invite.code } });
  await page.bindInvite();
  assert.equal(page.data.workspace, true);
  assert.equal(page.data.activeMerchantId, merchant.id);
  assert.equal(page.data.companyView.name, '合成资料甲');
  assert.ok(paths.includes(`/api/merchants/${merchant.id}/company/profile`));
  assert.equal(paths.some(path => path.startsWith('/api/dev/')), false);
});
