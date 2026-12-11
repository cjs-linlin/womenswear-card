import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const key = 'enterprise-card:merchant-session:v1';
const validSession = overrides => ({ token: 'synthetic-session-'.padEnd(43, 'x'),
  expiresAt: new Date(Date.now() + 3600000).toISOString(), merchant: { id: 'merchant-a', enabled: true }, ...overrides });

function mount(t, respond, provider) {
  let definition;
  const calls = [], storage = new Map();
  let wxLogins = 0, companyReads = 0;
  globalThis.Page = value => { definition = value; };
  globalThis.wx = {
    getDeviceInfo: () => ({ platform: 'devtools' }),
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getWindowInfo: () => ({ statusBarHeight: 44, windowWidth: 390 }),
    getStorageSync: name => storage.get(name),
    setStorageSync: (name, value) => storage.set(name, structuredClone(value)),
    removeStorageSync: name => storage.delete(name),
    login(options) { wxLogins++; if (provider) provider(options); else options.success({ code: 'wechat-one-use-code' }); },
    request(options) {
      const path = new URL(options.url).pathname;
      calls.push({ path, method: options.method, data: options.data, header: options.header });
      queueMicrotask(() => {
        const result = respond(path, options);
        options.success({ statusCode: result.status ?? 200, data: result.data });
      });
    },
  };
  const filename = '../../src/miniprogram/pages/index/index.js';
  delete require.cache[require.resolve(filename)];
  require(filename);
  const page = { ...definition, data: structuredClone(definition.data),
    setData(changes) { Object.assign(this.data, changes); } };
  page.loadCompany = async () => { companyReads++; };
  // Authentication is isolated from subsequent owner configuration/content reads.
  page.loadUiConfig = async () => {};
  t.after(() => { delete globalThis.Page; delete globalThis.wx; });
  return { page, calls, storage, wxLogins: () => wxLogins, companyReads: () => companyReads };
}

test('merchant login exchanges only the WeChat code and enters only a verified enabled merchant', async t => {
  const session = validSession();
  const f = mount(t, path => { assert.equal(path, '/api/auth/wechat'); return { data: session }; });
  await f.page.login();
  assert.equal(f.wxLogins(), 1);
  assert.deepEqual(f.calls[0].data, { code: 'wechat-one-use-code' });
  assert.equal(f.page.data.workspace, true);
  assert.equal(f.page.data.activeMerchantId, 'merchant-a');
  assert.equal(f.companyReads(), 1);
  assert.deepEqual(f.storage.get(key), { token: session.token, expiresAt: session.expiresAt });
  assert.equal(f.page.data.authBusy, false);
});

test('unimplemented authentication returns an honest error with no development-session fallback', async t => {
  for (const status of [404, 503]) {
    const f = mount(t, () => ({ status, data: { error: { message: 'internal service detail' } } }));
    await f.page.login();
    assert.equal(f.page.data.workspace, false);
    assert.match(f.page.data.loginError, /暂时无法登录/);
    assert.equal(f.page.data.authBusy, false);
    assert.equal(f.storage.size, 0);
    assert.deepEqual(f.calls.map(x => x.path), ['/api/auth/wechat']);
  }
});

test('malformed or expired authentication replies never cache a session or open the workspace', async t => {
  for (const reply of [null, validSession({ token: 'short' }), validSession({ expiresAt: 'invalid' }),
    validSession({ expiresAt: new Date(0).toISOString() }), validSession({ merchant: { id: 'merchant-a' } })]) {
    const f = mount(t, () => ({ data: reply }));
    await f.page.login();
    assert.equal(f.page.data.workspace, false);
    assert.equal(f.storage.size, 0);
    assert.equal(f.page.data.authBusy, false);
    assert.ok(f.page.data.loginError);
  }
});

test('WeChat cancellation and missing code issue no server request', async t => {
  for (const provider of [options => options.fail({ errMsg: 'cancel' }), options => options.success({ code: '' })]) {
    const f = mount(t, () => assert.fail('No server request expected'), provider);
    await f.page.login();
    assert.equal(f.calls.length, 0);
    assert.equal(f.page.data.workspace, false);
    assert.equal(f.page.data.authBusy, false);
  }
});

test('repeated login taps share one active exchange and unloaded pages do not enter a workspace', async t => {
  let waiting;
  const f = mount(t, () => ({ data: validSession() }), options => { waiting = options; });
  const first = f.page.login();
  await f.page.login();
  assert.equal(f.wxLogins(), 1);
  f.page.onUnload();
  waiting.success({ code: 'wechat-one-use-code' });
  await first;
  assert.equal(f.calls.length, 1);
  assert.equal(f.page.data.workspace, false);
});

test('a saved session is validated by the service before the workspace is restored', async t => {
  const saved = validSession();
  const f = mount(t, path => { assert.equal(path, '/api/auth/session'); return { data: { merchant: saved.merchant } }; });
  f.storage.set(key, { token: saved.token, expiresAt: saved.expiresAt });
  await f.page.onLoad();
  assert.equal(f.wxLogins(), 0);
  assert.equal(f.calls[0].header.Authorization, 'Bearer ' + saved.token);
  assert.equal(f.page.data.workspace, true);
  assert.equal(f.companyReads(), 1);
});

test('expired cache and server-rejected sessions are removed without silently creating an identity', async t => {
  const expired = mount(t, () => assert.fail('Expired cache should not be sent'));
  expired.storage.set(key, validSession({ expiresAt: new Date(0).toISOString() }));
  await expired.page.onLoad();
  assert.equal(expired.calls.length, 0);
  assert.equal(expired.storage.size, 0);
  const rejected = mount(t, () => ({ status: 401, data: {} }));
  rejected.storage.set(key, validSession());
  await rejected.page.onLoad();
  assert.equal(rejected.storage.size, 0);
  assert.equal(rejected.page.data.workspace, false);
  assert.equal(rejected.wxLogins(), 0);
});

test('an unbound verified account uses the opening code contract, while disabled accounts stay signed out', async t => {
  const session = validSession({ merchant: null });
  const f = mount(t, path => path === '/api/auth/wechat' ? { data: session } : { data: { merchantId: 'merchant-a' } });
  await f.page.login();
  assert.equal(f.page.data.workspace, false);
  assert.equal(f.page.data.inviteOpen, true);
  f.page.inputInvite({ detail: { value: 'opening-code' } });
  await f.page.bindInvite();
  assert.equal(f.calls[1].path, '/api/auth/invite');
  assert.deepEqual(f.calls[1].data, { code: 'opening-code' });
  assert.equal(f.page.data.workspace, true);
  const disabled = mount(t, () => ({ data: validSession({ merchant: { id: 'merchant-a', enabled: false } }) }));
  await disabled.page.login();
  assert.equal(disabled.page.data.workspace, false);
  assert.equal(disabled.storage.size, 0);
  assert.match(disabled.page.data.loginError, /停用/);
});

test('contact failure is visible in the active login or opening-code surface', t => {
  const f = mount(t, () => assert.fail('Contact feedback must not request a session'));
  f.page.contactAdminError();
  assert.match(f.page.data.loginError, /暂时无法联系客服/);
  f.page.setData({ inviteOpen: true, loginError: '' });
  f.page.contactAdminError();
  assert.match(f.page.data.inviteError, /暂时无法联系客服/);
  assert.equal(f.page.data.loginError, '');
  assert.equal(f.calls.length, 0);
});

test('opening-code completion after leaving the page cannot start company requests', async t => {
  const f = mount(t, () => { f.page.onUnload(); return { data: { merchantId: 'merchant-a' } }; });
  f.page.sessionToken = validSession().token;
  f.page.setData({ inviteOpen: true, inviteCode: 'opening-code' });
  await f.page.bindInvite();
  assert.equal(f.page.data.workspace, false);
  assert.equal(f.page.data.activeMerchantId, '');
  assert.equal(f.companyReads(), 0);
});

test('malformed opening-code replies show a short service error without internal exceptions', async t => {
  for (const data of [null, {}, { merchantId: 'invalid / id' }]) {
    const f = mount(t, () => ({ data }));
    f.page.sessionToken = validSession().token;
    f.page.setData({ inviteOpen: true, inviteCode: 'opening-code' });
    await f.page.bindInvite();
    assert.equal(f.page.data.inviteError, '暂时无法开通，请稍后重试。');
    assert.equal(f.page.data.workspace, false);
    assert.equal(f.page.data.authBusy, false);
    assert.equal(f.companyReads(), 0);
  }
});
