import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdminAuthError as LocalAdminAuthError } from '../../src/server/local-admin-auth.mjs';
import {
  AdminAuthError, hashAdminPassword, verifyPassword, validateAdminConfiguration, validateAdminLogin,
  readToken, checkOrigin, cookieAttributes, createAdminLoginGuards,
} from '../../src/server/storage/domain/admin-auth.mjs';
import { createPlatformContactRules } from '../../src/server/storage/domain/platform-contact.mjs';

const errorCode = code => error => error instanceof AdminAuthError && error.code === code;
const request = (changes = {}) => ({ method: 'POST', socket: { remoteAddress: '127.0.0.1' },
  headers: { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787' }, ...changes });

test('pure administrator helpers preserve the exact local constructor and configuration contract', async () => {
  assert.equal(AdminAuthError, LocalAdminAuthError);
  assert.deepEqual(validateAdminConfiguration({}, { production: false }), { enabled: false });
  assert.throws(() => validateAdminConfiguration({}, { production: true }), errorCode('admin_configuration_error'));
  const password = 'Synthetic-core-password-2026';
  const verifier = await hashAdminPassword(password);
  assert.equal(await verifyPassword(password, verifier), true);
  assert.equal(await verifyPassword(password + 'wrong', verifier), false);
  assert.match(verifier, /^scrypt\$32768\$8\$3\$/);
  assert.equal(validateAdminConfiguration({ username: ' synthetic ', passwordHash: verifier }, { production: false }).username, 'synthetic');
  assert.throws(() => validateAdminConfiguration({ username: 'synthetic', passwordHash: verifier, password }), errorCode('admin_configuration_error'));
});

test('pure login validation keeps aliases, whitespace and invalid-input Chinese', () => {
  assert.deepEqual(validateAdminLogin({ account: ' admin ', password: 'x' }), { username: 'admin', password: 'x' });
  assert.deepEqual(validateAdminLogin({ username: 'admin', account: ' admin ', password: 'x' }), { username: 'admin', password: 'x' });
  for (const input of [null, [], {}, { username: 'x', account: 'y', password: 'x' }, { username: 'x', password: 'a\n' },
    { username: 1, password: 'x' }, { username: 'x', password: 'x', extra: true }]) {
    assert.throws(() => validateAdminLogin(input), error => errorCode('invalid_admin_login')(error)
      && error.status === 400 && error.message === '请输入有效的管理员账号和密码。');
  }
});

test('pure Origin and Cookie helpers use the socket and reject duplicate Cookie tokens', () => {
  const token = 'A'.repeat(43);
  assert.equal(readToken({ headers: { cookie: `other=x; card_admin_session=${token}` } }), token);
  assert.equal(readToken({ headers: { cookie: `card_admin_session=${token}; card_admin_session=${token}` } }), '');
  assert.equal(readToken({ headers: { cookie: 'card_admin_session=short' } }), '');
  checkOrigin({}, request());
  checkOrigin({}, request({ method: 'GET', headers: { host: '127.0.0.1:8787' } }));
  for (const headers of [{ host: '127.0.0.1:8787' }, { host: '127.0.0.1:8787', origin: 'https://bad.invalid' },
    { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787', 'sec-fetch-site': 'same-site' }]) {
    assert.throws(() => checkOrigin({}, request({ headers })), errorCode('admin_origin_denied'));
  }
  assert.equal(cookieAttributes({}, request({ headers: { 'x-forwarded-proto': 'https' } })), 'Path=/; HttpOnly; SameSite=Lax');
  assert.match(cookieAttributes({ publicOrigin: 'https://synthetic.invalid' }, request()), /; Secure$/);
});

test('pure process limiter preserves IP 10, global 30 and exact window expiry', () => {
  let time = 0;
  const guards = createAdminLoginGuards({}, () => time);
  for (let index = 0; index < 10; index++) guards.checkLoginAttempt(request());
  assert.throws(() => guards.checkLoginAttempt(request()), errorCode('admin_rate_limited'));
  for (let index = 0; index < 19; index++) guards.checkLoginAttempt(request({ socket: { remoteAddress: `synthetic-${index}` } }));
  assert.throws(() => guards.checkLoginAttempt(request({ socket: { remoteAddress: 'fresh' } })), errorCode('admin_rate_limited'));
  time = 60_000;
  guards.checkLoginAttempt(request());
  guards.close();
  for (let index = 0; index < 10; index++) guards.checkLoginAttempt(request());
});

test('pure KDF gate admits two operations and releases slots after rejection', async () => {
  const guards = createAdminLoginGuards({}, () => 0);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const first = guards.derive(() => gate);
  const second = guards.derive(() => gate);
  await assert.rejects(guards.derive(() => true), errorCode('admin_rate_limited'));
  release();
  await Promise.all([first, second]);
  await assert.rejects(guards.derive(() => { throw new Error('synthetic operation'); }));
  assert.equal(await guards.derive(() => true), true);
});

test('pure platform rules preserve Unicode lengths, replacement and fallback semantics', () => {
  const rules = createPlatformContactRules({ wechatId: 'synthetic_wechat', phone: 'bad', note: '合成默认' });
  assert.deepEqual(rules.project({ saved: false, contact: null }, true),
    { wechatId: 'synthetic_wechat', phone: '', qrUrl: '', note: '合成默认' });
  const empty = rules.normalize({});
  assert.deepEqual(empty, { wechatId: '', phone: '', note: '', qrAssetId: null });
  assert.deepEqual(rules.project({ saved: true, contact: empty }, true), { wechatId: '', phone: '', qrUrl: '', note: '' });
  assert.equal(rules.normalize({ note: '😀'.repeat(100) }).note.length, 200);
  assert.throws(() => rules.normalize({ note: '😀'.repeat(101) }), error => error.code === 'invalid_platform_contact' && error.message === '引导说明最多 100 字。');
  assert.throws(() => rules.normalize({ extra: true }), error => error.message === '联系方式配置格式不正确。');
  const withQr = rules.normalize({ qrAssetId: '合成 / 二维码' });
  const publicResult = rules.project({ saved: true, contact: withQr }, true);
  assert.equal(publicResult.qrUrl, `/api/public/platform-contact/qr/${encodeURIComponent(withQr.qrAssetId)}`);
  assert.equal(Object.hasOwn(publicResult, 'qrAssetId'), false);
});
