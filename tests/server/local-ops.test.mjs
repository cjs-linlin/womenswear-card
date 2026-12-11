import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';

const ADMIN_MERCHANTS = '/api/admin/merchants';
const OPERATIONS = '/api/admin/operations';
const IMAGE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN+QAAAAASUVORK5CYII=';
const TEST_TIME = Date.parse('2026-01-01T00:00:00Z');

async function localFixture(t, sendNotification) {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-ops-'));
  const filename = join(directory, 'merchants.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  const start = () => startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development', filename, adminToken, port: 0, now: () => TEST_TIME, sendNotification });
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

  async function request(path, { method = 'GET', token, body, status = 200 } = {}) {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetchAsFixtureAdmin(service.url + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, data.error?.code);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return data;
  }

  return {
    filename, adminToken, request,
    operations: () => request(OPERATIONS, { token: adminToken }),
    async reopen() {
      await service.close();
      service = undefined;
      service = await start();
    },
  };
}

async function waitForOperations(readOperations, expected) {
  const end = Date.now() + 6000;
  while (Date.now() < end) {
    const snapshot = await readOperations();
    if (expected(snapshot.notifications)) return snapshot;
    await sleep(30);
  }
  assert.fail('Operations snapshot did not reach the expected notification state');
}

test('admin operations overview reports only storage, lead counts and successful actions', async (t) => {
  const { adminToken, request, operations, reopen } = await localFixture(t, ({ message }) => ({
    outcome: message.includes('重试示例') ? 'retry' : 'unknown',
  }));
  await request(OPERATIONS, { status: 401 });
  await request(OPERATIONS + '?token=' + adminToken, { status: 401 });
  const initial = await operations();
  const emptyQueue = {
    pending: 0, retrying: 0, sending: 0, delivered: 0, failed: 0, unknown: 0, cancelled: 0, nextAttemptAt: null,
  };
  assert.deepEqual(initial.audit, []);
  assert.deepEqual(initial.notifications, emptyQueue);
  assert.ok(initial.storage.databaseBytes > 0);
  assert.equal(initial.storage.mediaBytes, 0);

  const merchant = await request(ADMIN_MERCHANTS, {
    method: 'POST', token: adminToken, body: { name: '审计合成账号唯一名称' }, status: 201,
  });
  const adminMerchantPath = ADMIN_MERCHANTS + '/' + merchant.id;
  const { code } = await request(adminMerchantPath + '/invites', { method: 'POST', token: adminToken, status: 201 });
  const { token: merchantToken } = await request('/api/dev/sessions', {
    method: 'POST', token: adminToken, body: { openId: 'fixture-ops-identity' }, status: 201,
  });
  await request('/api/dev/invite/redemptions', { method: 'POST', token: merchantToken, body: { code } });
  await request(OPERATIONS, { token: merchantToken, status: 401 });
  await request(adminMerchantPath, { method: 'PATCH', token: adminToken, body: { enabled: false } });
  await request(adminMerchantPath, { method: 'PATCH', token: adminToken, body: { enabled: false } });
  await request(adminMerchantPath + '/invites', { method: 'POST', token: adminToken, status: 403 });
  await request(adminMerchantPath, { method: 'PATCH', token: adminToken, body: { enabled: true } });

  const merchantPath = '/api/merchants/' + merchant.id;
  const media = await request(merchantPath + '/media', {
    method: 'POST', token: merchantToken, body: { kind: 'image', data: IMAGE }, status: 201,
  });
  const privateContact = { name: '受保护联系名', phone: '010-00007891', address: '受保护地址', qrMediaId: media.id };
  await request(merchantPath + '/company/contact', { method: 'PUT', token: merchantToken, body: privateContact });
  await request(merchantPath + '/company/notifications', {
    method: 'PUT', token: merchantToken, body: { enabled: true, groupName: '独立的隐私模拟群名' },
  });
  await request(merchantPath + '/company/notifications/test', { method: 'POST', token: merchantToken });
  assert.deepEqual((await operations()).notifications, emptyQueue, 'synthetic tests are not customer lead deliveries');

  const templatesPath = merchantPath + '/cards/templates';
  const { id } = await request(templatesPath, {
    method: 'POST', token: merchantToken, body: { name: '受限名片名' }, status: 201,
  });
  const { card } = await request(templatesPath + '/' + id + '/publish', { method: 'POST', token: merchantToken });
  const cardPath = '/api/cards/' + card;
  const { revision, questions } = await request(cardPath + '/contact');
  const visitorTokens = [];
  for (const requirement of ['重试示例', '状态不明示例']) {
    const { token } = await request(cardPath + '/visitor', { method: 'POST', status: 201 });
    visitorTokens.push(token);
    await request(OPERATIONS, { token, status: 401 });
    const answers = { businessType: questions.find(q => q.id === 'businessType').options[0], requirement, contact: '保密的留资文本' };
    await request(cardPath + '/contact', { method: 'POST', token, body: { revision, submissionKey: randomBytes(18).toString('base64url'), answers } });
  }

  const snapshot = await waitForOperations(operations, counts => counts.retrying === 1 && counts.unknown === 1);
  assert.deepEqual(snapshot.notifications, {
    ...emptyQueue, retrying: 1, unknown: 1, nextAttemptAt: new Date(TEST_TIME + 2000).toISOString(),
  });
  assert.deepEqual(snapshot.storage, {
    databaseBytes: snapshot.storage.databaseBytes,
    mediaCount: 1, mediaBytes: Buffer.from(IMAGE, 'base64').length, imageCount: 1, videoCount: 0,
  });
  assert.ok(snapshot.storage.databaseBytes >= initial.storage.databaseBytes);
  assert.deepEqual(snapshot.audit, ['merchant_reactivated', 'merchant_disabled', 'invite_issued', 'merchant_created'].map(action => ({
    action, merchantId: merchant.id, at: new Date(TEST_TIME).toISOString(),
  })));

  const serialized = JSON.stringify(snapshot);
  for (const value of [
    adminToken, merchantToken, ...visitorTokens, code, card, id, media.id, merchant.name, IMAGE,
    privateContact.name, privateContact.phone, privateContact.address, '重试示例', '状态不明示例',
    '保密的留资文本', '独立的隐私模拟群名', '受限名片名',
  ]) assert.ok(!serialized.includes(value), 'operations response exposes non-operational data');
  await reopen();
  assert.deepEqual(await operations(), snapshot);
});

test('admin audit retains complete pageable history, keeps the overview at twenty, and rolls back failed invites atomically', async (t) => {
  const { adminToken, request, operations, filename } = await localFixture(t);
  const merchant = await request(ADMIN_MERCHANTS, {
    method: 'POST', token: adminToken, body: { name: '审计留存测试' }, status: 201,
  });
  const database = new DatabaseSync(filename);
  try {
    database.exec(`
      CREATE TRIGGER fail_invite_audit BEFORE INSERT ON local_admin_audit
      WHEN NEW.action = 'invite_issued' BEGIN SELECT RAISE(ABORT, 'fixture failure'); END
    `);
    const invitePath = ADMIN_MERCHANTS + '/' + merchant.id + '/invites';
    const failed = await request(invitePath, { method: 'POST', status: 500, token: adminToken });
    assert.equal(failed.error.code, 'internal_error');
    assert.ok(!JSON.stringify(failed).includes('fixture failure'), 'SQL diagnostics stay behind the HTTP error boundary');
    assert.equal(database.prepare('SELECT count(*) AS count FROM activation_invites').get().count, 0);
    assert.deepEqual((await operations()).audit.map(item => item.action), ['merchant_created']);

    database.exec('DROP TRIGGER fail_invite_audit');
    const prepare = database.prepare(`
      INSERT INTO local_admin_audit (action, merchant_id, occurred_at) VALUES ('invite_issued', ?, ?)
    `);
    database.exec('BEGIN');
    for (let i = 0; i < 501; i++) prepare.run(merchant.id, TEST_TIME + i);
    database.exec('COMMIT');

    await request(invitePath, { method: 'POST', status: 201, token: adminToken });
    assert.equal(database.prepare('SELECT count(*) AS count FROM local_admin_audit').get().count, 503, 'new actions never trim the historical audit');
    const all = database.prepare('SELECT id,action,merchant_id AS merchantId,occurred_at FROM local_admin_audit ORDER BY id DESC').all();
    const paged = [];
    let before;
    do {
      const page = await request('/api/admin/audit?limit=100' + (before ? '&before=' + before : ''), {token:adminToken});
      assert.equal(page.total, 503);
      assert.ok(page.items.length <= 100);
      paged.push(...page.items);
      if(page.nextCursor !== null) {assert.equal(page.nextCursor, page.items.at(-1).id);assert.ok(before === undefined || page.nextCursor < before);}
      before = page.nextCursor;
    } while(before !== null);
    assert.deepEqual(paged, all.map(({occurred_at,...row})=>({...row,at:new Date(occurred_at).toISOString()})));
    assert.equal(new Set(paged.map(row=>row.id)).size,503);
    assert.equal(paged.at(-1).action,'merchant_created', 'the oldest action remains reachable beyond the former 500-row bound');
    assert.equal((await operations()).audit.length, 20);
    assert.equal((await operations()).audit[0].at, new Date(TEST_TIME).toISOString());
  } finally {
    database.close();
  }
});
