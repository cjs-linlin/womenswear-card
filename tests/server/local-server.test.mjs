import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin, FIXTURE_ADMIN_USERNAME, FIXTURE_ADMIN_PASSWORD } from '../support/admin-fixture.mjs';

test('local HTTP verifies merchant activation, isolation, persistence and session expiry', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-http-'));
  const filename = join(directory, 'merchants.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  const sessionTtlMs = 60_000;
  let currentTime = Date.now();
  const start = () => startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development',
    filename, adminToken, port: 0, now: () => currentTime, sessionTtlMs,
  });
  let service;

  t.after(async () => {
    try {
      await service?.close();
    } finally {
      for (const suffix of ['', '-wal', '-shm', '-journal']) {
        await rm(filename + suffix, { force: true });
      }
      await rmdir(directory);
    }
  });
  service = await start();

  async function request(path, { method = 'GET', token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetchAsFixtureAdmin(service.url + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }

  function expectStatus(result, status) {
    assert.equal(result.status, status, result.data?.error?.code);
    return result.data;
  }

  const merchantList = '/api/admin/merchants';
  const sessionPath = '/api/dev/sessions';
  const sessionStatusPath = '/api/dev/session';
  const cardPath = '/api/dev/cards';
  const redeemPath = '/api/dev/invite/redemptions';
  const login = async (openId) => expectStatus(await request(sessionPath, {
    method: 'POST', token: adminToken, body: { openId },
  }), 201);
  const createMerchant = async (name) => expectStatus(await request(merchantList, {
    method: 'POST', token: adminToken, body: { name },
  }), 201);
  const issueInvite = async (merchantId) => expectStatus(await request(`${merchantList}/${merchantId}/invites`, {
    method: 'POST', token: adminToken,
  }), 201);
  const redeemInvite = (token, code) => request(redeemPath, { method: 'POST', token, body: { code } });

  expectStatus(await request(merchantList), 401);
  expectStatus(await request(sessionPath, { method: 'POST', body: { openId: 'demo-untrusted' } }), 401);
  expectStatus(await request(sessionStatusPath), 401);
  expectStatus(await request(sessionStatusPath, { token: adminToken }), 401);
  const merchantA = await createMerchant('测试账号甲');
  const merchantB = await createMerchant('测试账号乙');
  const beforeBinding = expectStatus(await request(merchantList, { token: adminToken }), 200);
  assert.equal(beforeBinding.length, 2);
  assert.deepEqual(beforeBinding.find(merchant => merchant.id === merchantA.id), { ...merchantA, bound: false });
  const companyA = `/api/merchants/${merchantA.id}/company`;
  const companyB = `/api/merchants/${merchantB.id}/company`;
  const inviteA = await issueInvite(merchantA.id);
  const inviteB = await issueInvite(merchantB.id);
  const loginA = await login('demo-identity-a');
  const loginB = await login('demo-identity-b');

  assert.equal(loginA.merchant, null);
  assert.deepEqual(expectStatus(await request(sessionStatusPath, { token: loginA.token }), 200), { merchant: null });
  assert.notEqual(loginA.token, loginB.token);
  expectStatus(await request(companyA, { token: loginA.token }), 403);
  const invalid = expectStatus(await redeemInvite(loginA.token, 'demo-invalid-invite'), 400);
  assert.equal(invalid.error.code, 'invalid_invite');
  assert.equal(expectStatus(await redeemInvite(loginA.token, inviteA.code), 200).merchantId, merchantA.id);
  const reused = expectStatus(await redeemInvite(loginB.token, inviteA.code), 400);
  assert.equal(reused.error.code, 'invalid_invite');
  assert.equal(expectStatus(await redeemInvite(loginB.token, inviteB.code), 200).merchantId, merchantB.id);
  expectStatus(await request(merchantList, { token: loginA.token }), 401);
  assert.deepEqual(expectStatus(await request(sessionStatusPath, { token: loginA.token }), 200), { merchant: merchantA });
  const bound = expectStatus(await request(merchantList, { token: adminToken }), 200);
  assert.deepEqual(bound.find(merchant => merchant.id === merchantA.id), { ...merchantA, bound: true });

  const fixtureInput = { merchantId: merchantA.id };
  expectStatus(await request(cardPath, { method: 'POST', body: fixtureInput }), 401);
  expectStatus(await request(cardPath, { method: 'POST', token: loginA.token, body: fixtureInput }), 401);
  const { card } = expectStatus(await request(cardPath, { method: 'POST', token: adminToken, body: fixtureInput }), 201);
  assert.match(card, /^[A-Za-z0-9_-]{32}$/);
  const guestPath = `${cardPath}/${card}`;
  const unknownCard = `${card[0] === 'a' ? 'b' : 'a'}${card.slice(1)}`;
  expectStatus(await request(`${cardPath}/${unknownCard}`), 404);
  expectStatus(await request(companyA), 401);

  const companyInput = { name: '测试资料甲', description: '这条资料用于本地测试。' };
  const saved = { merchantId: merchantA.id, ...companyInput };
  assert.deepEqual(expectStatus(await request(companyA, {
    method: 'PUT', token: loginA.token, body: { ...companyInput, merchantId: merchantB.id },
  }), 200), saved);
  expectStatus(await request(companyA, { token: loginB.token }), 403);
  expectStatus(await request(companyA, { method: 'PUT', token: loginB.token, body: { name: '越权修改' } }), 403);
  assert.equal(expectStatus(await request(companyB, { token: loginB.token }), 200).name, merchantB.name);
  assert.deepEqual(expectStatus(await request(guestPath), 200), { name: merchantA.name, description: '' });

  await service.close();
  service = undefined;
  service = await start();
  expectStatus(await request(companyA, { token: loginA.token }), 401);
  expectStatus(await request(guestPath), 404);
  const reopenedA = await login('demo-identity-a');
  const reopenedB = await login('demo-identity-b');
  assert.equal(reopenedA.merchant.id, merchantA.id);
  assert.deepEqual(expectStatus(await request(companyA, { token: reopenedA.token }), 200), saved);
  assert.equal(expectStatus(await request(`${merchantList}/${merchantA.id}`, {
    method: 'PATCH', token: adminToken, body: { enabled: false },
  }), 200).enabled, false);
  assert.deepEqual(expectStatus(await request(sessionStatusPath, { token: reopenedA.token }), 200), {
    merchant: { ...merchantA, enabled: false },
  });
  expectStatus(await request(companyA, { token: reopenedA.token }), 403);
  expectStatus(await request(companyA, { method: 'PUT', token: reopenedA.token, body: companyInput }), 403);
  expectStatus(await request(companyB, { token: reopenedB.token }), 200);

  currentTime += sessionTtlMs;
  expectStatus(await request(companyB, { token: reopenedB.token }), 401);
  expectStatus(await request(sessionStatusPath, { token: reopenedB.token }), 401);

  await t.test('admin assets use scoped, same-origin paths', async () => {
    const redirect = await fetch(`${service.url}/admin`, { redirect: 'manual' });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), '/admin/');
    await redirect.text();

    const expectedAssets = [
      ['/admin/', 'text/html'], ['/admin/styles.css', 'text/css'], ['/admin/app.js', 'text/javascript'],
    ];
    for (const [path, contentType] of expectedAssets) {
      const asset = await fetch(service.url + path);
      assert.equal(asset.status, 200, path);
      assert.equal(asset.headers.get('content-type')?.split(';')[0], contentType);
      assert.ok((await asset.text()).trim().length > 0, path);
    }
    expectStatus(await request('/admin/not-allowed.txt'), 404);
    expectStatus(await request('/admin/%2e%2e/server/src/local-server.mjs'), 404);
  });
});

test('legacy local admin flags and Bearer headers require a real administrator Cookie', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-local-admin-'));
  const filename = join(directory, 'merchants.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  let service;
  t.after(async () => {
    try {
      await service?.close();
    } finally {
      for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(filename + suffix, { force: true });
      await rmdir(directory);
    }
  });
  service = await startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development', filename, adminToken, localAdminBrowser: true, port: 0 });

  const admin = await fetch(service.url + '/admin/');
  const html = await admin.text();
  assert.doesNotMatch(html, /data-local-admin="true"/);
  assert.match(html, /id="login-form"/);
  assert.ok(!html.includes(adminToken));
  assert.equal(admin.headers.get('content-security-policy'), "frame-ancestors 'none'");
  const browser = { 'X-Card-Local-Admin': '1', 'Sec-Fetch-Site': 'same-origin' };
  const write = { ...browser, Origin: service.url, 'Content-Type': 'application/json' };
  const list = service.url + '/api/admin/merchants';
  assert.equal((await fetch(list)).status, 401);
  assert.equal((await fetch(list, { headers: browser })).status, 401);
  assert.equal((await fetch(list, { headers: { ...browser, 'Sec-Fetch-Site': 'cross-site' } })).status, 401);
  assert.equal((await fetch(list, { headers: { ...browser, 'X-Forwarded-For': '192.0.2.4' } })).status, 401);
  assert.equal((await fetch(list, { headers: { Authorization: 'Bearer ' + adminToken } })).status, 401);
  const newMerchant = { name: '本机后台测试账号' };
  const create = headers => fetch(list, { method: 'POST', headers, body: JSON.stringify(newMerchant) });
  assert.equal((await create({ ...write, Origin: 'https://example.test' })).status, 401);
  assert.equal((await create(write)).status, 401);
  assert.equal((await fetch(service.url + '/api/dev/sessions', {
    method: 'POST', headers: write, body: JSON.stringify({ openId: 'local-admin-test' }),
  })).status, 401);

  // Authentication regressions use native fetch so the fixture adapter cannot
  // turn the intentionally rejected legacy headers into an authenticated call.
  const login = await fetch(service.url + '/api/admin/auth/login', {
    method: 'POST', headers: { Origin: service.url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: FIXTURE_ADMIN_USERNAME, password: FIXTURE_ADMIN_PASSWORD }),
  });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).admin.displayName, FIXTURE_ADMIN_USERNAME);
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  const authenticatedWrite = { ...write, Cookie: cookie };
  assert.deepEqual(await (await fetch(list, { headers: { Cookie: cookie } })).json(), []);
  const result = await create(authenticatedWrite);
  assert.equal(result.status, 201);
  const merchant = await result.json();
  assert.equal((await fetch(list + '/' + merchant.id + '/invites', { method: 'POST', headers: authenticatedWrite })).status, 201);
  assert.equal((await fetch(service.url + '/api/dev/sessions', {
    method: 'POST', headers: authenticatedWrite, body: JSON.stringify({ openId: 'local-admin-test' }),
  })).status, 201);
  assert.equal((await fetch(service.url + '/api/merchants/' + merchant.id + '/company', { headers: browser })).status, 401);
  assert.equal((await fetch(service.url + '/api/merchants/' + merchant.id + '/company', { headers: { Cookie: cookie } })).status, 401);

  await service.close();
  service = undefined;
  service = await startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development', filename, adminToken, port: 0 });
  assert.equal((await fetch(service.url + '/api/admin/merchants', { headers: browser })).status, 401);
  assert.equal((await fetch(service.url + '/api/admin/merchants', { headers: { Cookie: cookie } })).status, 401);
});
