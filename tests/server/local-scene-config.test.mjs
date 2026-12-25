import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';
import { resolveUiConfig } from '../../src/server/local-ui-config.mjs';

// Step 2 contract: server only; temporary databases, no real identities or transports.
// PATCH uiConfig replaces sparse overrides; null resets. Published content stays versioned.
// Expiry follows disabled-account rules: owner/notifications stop; existing shared cards stay readable.
const ADMIN = '/api/admin/merchants';
const APP_ID = 'wx1111111111111111';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');
const ANSWERS = { businessType: '了解资料', requirement: '合成留言', contact: '合成联络' };

async function databaseFixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'card-scene-config-'));
  const filename = join(directory, 'test.sqlite');
  t.after(async () => {
    for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  return filename;
}

async function httpFixture(t, authMode = 'development') {
  const directory = await mkdtemp(join(tmpdir(), 'card-scene-http-'));
  const filename = join(directory, 'test.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  let time = Date.parse('2026-11-29T00:00:00.000Z'), service, inspector;
  const start = () => startLocalMerchantServer({ ...adminTestOptions(adminToken), filename, port: 0, adminToken, authMode, now: () => time,
    ...(authMode === 'wechat' ? { wechatConfiguration: { appId: APP_ID, appSecret: 'a'.repeat(32) },
      wechatFetch: async url => Response.json({ openid: 'fixture_' + new URL(url).searchParams.get('js_code') }) } : {}),
  });
  t.after(async () => {
    inspector?.close();
    await service?.close();
    for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  service = await start();
  inspector = new DatabaseSync(filename);

  async function request(path, { method = 'GET', token, body, status = 200 } = {}) {
    const response = await fetchAsFixtureAdmin(service.url + path, { method,
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const result = response.headers.get('content-type')?.includes('application/json')
      ? await response.json() : Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, status, `${method} ${path}: ${result.error?.code ?? ''}`);
    return result;
  }
  const admin = (path, options = {}) => request(path, { token: adminToken, ...options });
  const create = body => admin(ADMIN, { method: 'POST', body, status: 201 });
  async function bind(id, identity = 'owner') {
    const { code } = await admin(`${ADMIN}/${id}/invites`, { method: 'POST', status: 201 });
    const session = authMode === 'wechat'
      ? await request('/api/auth/wechat', { method: 'POST', body: { code: identity } })
      : await admin('/api/dev/sessions', { method: 'POST', body: { openId: identity }, status: 201 });
    await request(authMode === 'wechat' ? '/api/auth/invite' : '/api/dev/invite/redemptions', {
      token: session.token, method: 'POST', body: { code },
    });
    const base = `/api/merchants/${id}`;
    return { token: session.token, request: (path, options = {}) => request(base + path, { token: session.token, ...options }) };
  }
  return { filename, inspector, adminToken, request, admin, create, bind,
    now: () => time, advance: delta => { time += delta; },
    restart: async () => { await service.close(); service = await start(); },
  };
}

test('old and partly migrated databases acquire account columns idempotently without rewriting existing data', async t => {
  for (const existing of ['', 'scene_type', 'expire_at', 'ui_config']) {
    await t.test(existing || 'legacy three-column table', async child => {
      const filename = await databaseFixture(child);
      let database = new DatabaseSync(filename), store;
      database.exec(`CREATE TABLE merchants (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE company_profiles (merchant_id TEXT PRIMARY KEY NOT NULL REFERENCES merchants(id), name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '');
        INSERT INTO merchants VALUES ('legacy', '旧账号', 1), ('disabled', '已停用账号', 0);
        INSERT INTO company_profiles VALUES ('legacy', '旧资料名称', '既有资料保留');`);
      if (existing) database.exec(`ALTER TABLE merchants ADD COLUMN ${existing} TEXT`);
      if (existing === 'ui_config') database.prepare('UPDATE merchants SET ui_config = ? WHERE id = ?').run('{"tabs":{"company":"旧标题"}}', 'legacy');
      const originalAccounts = database.prepare('SELECT * FROM merchants ORDER BY id').all();
      const originalProfiles = database.prepare('SELECT * FROM company_profiles ORDER BY merchant_id').all();
      database.close(); database = undefined;
      try {
        store = openLocalMerchantStore(filename);
        const account = store.getMerchant('legacy');
        assert.equal(account.sceneType, 'merchant');
        assert.equal(account.expireAt, null);
        assert.equal(account.isExpired, false);
        assert.equal(account.uiConfig.contact.questionnaireMode, 'required');
        assert.equal(account.uiConfig.tabs.company, existing === 'ui_config' ? '旧标题' : '介绍');
        assert.equal(store.getMerchant('disabled').enabled, false);
        assert.deepEqual(store.getCompany('legacy'), { merchantId: 'legacy', name: '旧资料名称', description: '既有资料保留' });
        store.close(); store = undefined;
        store = openLocalMerchantStore(filename);
        assert.deepEqual(store.getMerchant('legacy'), account);
        database = new DatabaseSync(filename);
        const columns = database.prepare('PRAGMA table_info(merchants)').all();
        assert.deepEqual(columns.map(row => row.name).sort(), ['id', 'name', 'enabled', 'scene_type', 'expire_at', 'ui_config', 'data_version', 'internal_note', 'media_limit_bytes', 'ai_flat_daily_limit'].sort());
        if (existing !== 'scene_type') {
          assert.equal(columns.find(row => row.name === 'scene_type').notnull, 1);
          assert.equal(columns.find(row => row.name === 'scene_type').dflt_value, "'merchant'");
        }
        for (const original of originalAccounts) {
          const persisted = database.prepare('SELECT * FROM merchants WHERE id = ?').get(original.id);
          for (const [key,value] of Object.entries(original)) assert.equal(persisted[key],value,`original ${original.id}.${key} remains untouched`);
        }
        assert.deepEqual(database.prepare('SELECT * FROM company_profiles ORDER BY merchant_id').all(),originalProfiles);
        const raw = database.prepare('SELECT * FROM merchants WHERE id = ?').get('legacy');
        assert.equal(raw.name, '旧账号');
        assert.equal(raw.enabled, 1);
        assert.equal(raw.data_version, 0, 'initialization does not mark existing content as edited');
        assert.equal(raw.internal_note, '');
        assert.equal(raw.media_limit_bytes, 500 * 1024 ** 2);
        assert.equal(raw.ai_flat_daily_limit, 0);
        assert.equal(columns.find(row => row.name === 'data_version').notnull, 1);
        assert.equal(columns.find(row => row.name === 'media_limit_bytes').notnull, 1);
        assert.deepEqual(store.getCompany('legacy'), {merchantId:'legacy',name:'旧资料名称',description:'既有资料保留'});
        assert.equal(raw.ui_config, existing === 'ui_config' ? '{"tabs":{"company":"旧标题"}}' : null);
      } finally { database?.close(); store?.close(); }
    });
  }
});

test('admin creates and updates personal configuration with stable PATCH, reset and authorization semantics', async t => {
  const f = await httpFixture(t);
  const expireAt = '2026-12-01T08:00:00+08:00';
  const override = { tabs: { products: '我的作品' }, contact: { questionnaireMode: 'optional' } };
  const account = await f.create({ name: '合成作者', sceneType: 'personal', expireAt, uiConfig: override });
  const path = `${ADMIN}/${account.id}`, configPath = path + '/config';
  assert.equal(account.sceneType, 'personal');
  assert.equal(account.expireAt, '2026-12-01T00:00:00.000Z');
  assert.equal(account.isExpired, false);
  assert.deepEqual(account.uiConfig, resolveUiConfig('personal', override));
  assert.deepEqual(JSON.parse(f.inspector.prepare('SELECT ui_config FROM merchants WHERE id = ?').get(account.id).ui_config), override);
  await f.request(path, { status: 401 });
  await f.request(configPath, { method: 'PATCH', body: { sceneType: 'merchant' }, status: 401 });
  assert.deepEqual(await f.admin(path), { ...account, bound: false });
  assert.deepEqual(await f.admin(ADMIN), [{ ...account, bound: false }]);
  await f.admin(`${ADMIN}/missing`, { status: 404 });
  await f.admin(`${ADMIN}/missing/config`, { method: 'PATCH', body: { sceneType: 'personal' }, status: 404 });
  const owner = await f.bind(account.id);
  await f.request(configPath, { method: 'PATCH', token: owner.token, body: { sceneType: 'merchant' }, status: 401 });
  assert.equal((await f.admin(path)).bound, true);
  const patch = body => f.admin(configPath, { method: 'PATCH', body });
  const changed = await patch({ sceneType: 'merchant' });
  assert.equal(changed.uiConfig.tabs.products, '我的作品');
  assert.equal(changed.uiConfig.showcase.showCode, true);
  assert.equal(changed.expireAt, account.expireAt);
  const replaced = await patch({ uiConfig: { showcase: { showCode: false } } });
  assert.equal(replaced.uiConfig.tabs.products, '展示', 'uiConfig object replaces the prior sparse overrides');
  assert.equal(replaced.uiConfig.contact.questionnaireMode, 'required');
  assert.equal(replaced.uiConfig.showcase.showCode, false);
  const reset = await patch({ sceneType: 'personal', expireAt: null, uiConfig: null });
  assert.equal(reset.expireAt, null);
  assert.deepEqual(reset.uiConfig, resolveUiConfig('personal'));
  const before = f.inspector.prepare('SELECT * FROM merchants WHERE id = ?').get(account.id);
  for (const body of [{}, { enabled: false }, { sceneType: 'bad' }, { expireAt: '2026-02-30T00:00:00Z' },
    { sceneType: 'merchant', uiConfig: { contact: { questionnaireMode: 'bad' } } }, { uiConfig: [] },
    { uiConfig: { tabs: { company: '长'.repeat(21) } } }, { uiConfig: { showcase: { showCode: 'true' } } }]) {
    await f.admin(configPath, { method: 'PATCH', body, status: 400 });
    assert.deepEqual(f.inspector.prepare('SELECT * FROM merchants WHERE id = ?').get(account.id), before);
  }
  await f.admin(ADMIN, { method: 'POST', body: { name: '不应创建', sceneType: 'bad' }, status: 400 });
  assert.equal(f.inspector.prepare('SELECT count(*) AS n FROM merchants').get().n, 1);
  await f.restart();
  assert.deepEqual(await f.admin(path), { ...reset, bound: true });
});

test('five optional module titles survive profile storage and publication while old title-less payloads still work', async t => {
  const f = await httpFixture(t);
  const account = await f.create({ name: '合成资料' });
  const owner = await f.bind(account.id);
  const original = await owner.request('/company/profile');
  const sections = ['intro', 'services', 'series', 'cases', 'qualifications'];
  for (const section of sections) assert.equal(Object.hasOwn(original[section], 'title'), false);
  const body = { ...original, description: '合成简介', uiConfig: { contact: { questionnaireMode: 'off' } } };
  sections.forEach((section, index) => { body[section] = { ...body[section], title: `  标题${index}  ` }; });
  const saved = await owner.request('/company/profile', { method: 'PUT', body });
  for (const [index, section] of sections.entries()) assert.equal(saved[section].title, `标题${index}`);
  assert.equal(saved.uiConfig.contact.questionnaireMode, 'required', 'profile cannot change account configuration');
  assert.deepEqual(await owner.request('/company/profile'), saved);
  const template = await owner.request('/cards/templates', { method: 'POST', status: 201,
    body: { name: '标题名片', sections: { intro: { selected: true } } } });
  const card = await owner.request(`/cards/templates/${template.id}/publish`, { method: 'POST' });
  const published = await f.request('/api/cards/' + card.card);
  for (const [index, section] of sections.entries()) assert.equal(published.company[section].title, `标题${index}`);
  for (const title of ['  ', '字'.repeat(20), '😀'.repeat(20)]) {
    const result = await owner.request('/company/profile', { method: 'PUT', body: { ...saved, intro: { ...saved.intro, title } } });
    assert.equal(result.intro.title, title.trim());
  }
  const before = f.inspector.prepare('SELECT contents FROM company_details WHERE merchant_id = ?').get(account.id).contents;
  for (const section of sections) {
    for (const title of ['字'.repeat(21), 1, null, []]) {
      await owner.request('/company/profile', { method: 'PUT', status: 400, body: { ...saved, [section]: { ...saved[section], title } } });
      assert.equal(f.inspector.prepare('SELECT contents FROM company_details WHERE merchant_id = ?').get(account.id).contents, before);
    }
  }
  const legacy = { name: '旧客户端资料', description: '旧客户端简介' };
  assert.deepEqual((await owner.request('/company/profile', { method: 'PUT', body: legacy })).uiConfig, resolveUiConfig('merchant'));
  assert.equal((await f.request('/api/cards/' + card.card)).company.intro.title, '标题0', 'profile edits do not change old publications');
});

test('questionnaire modes stay frozen until explicit sync and enforce the synchronized version without reusing old QR grants', async t => {
  const f = await httpFixture(t);
  const account = await f.create({ name: '三档模式资料' });
  const owner = await f.bind(account.id);
  const qr = await owner.request('/media', { method: 'POST', status: 201, body: { kind: 'image', data: PNG.toString('base64') } });
  const privateContact = { name: '发布版联系人', phone: '10123456789', address: '发布版地址', qrMediaId: qr.id };
  await owner.request('/company/contact', { method: 'PUT', body: privateContact });
  await owner.request('/company/profile', { method: 'PUT', body: { name: account.name, description: '公开简介', intro: { enabled: true, mediaIds: [qr.id] } } });
  const template = await owner.request('/cards/templates', { method: 'POST', status: 201, body: { name: '测试模板', sections: { intro: { selected: true } } } });
  const card = await owner.request(`/cards/templates/${template.id}/publish`, { method: 'POST' });
  const path = '/api/cards/' + card.card, contactPath = path + '/contact';
  const snapshot = f.inspector.prepare('SELECT * FROM card_publications WHERE id = ?').get(card.revision);
  const leadCount = () => f.inspector.prepare('SELECT count(*) AS n FROM card_leads').get().n;
  const visitor = async () => (await f.request(path + '/visitor', { method: 'POST', status: 201 })).token;
  const submit = (token, options = {}) => f.request(contactPath, { method: 'POST', token,
    body: { revision: currentRevision, submissionKey: 'synthetic_submission_123', answers: ANSWERS }, ...options });
  let currentRevision = card.revision;
  const mode = async questionnaireMode => {
    const previous = await f.request(path);
    await f.admin(`${ADMIN}/${account.id}/config`, { method: 'PATCH', body: { uiConfig: { contact: { questionnaireMode } } } });
    assert.deepEqual(await f.request(path), previous, 'unsynchronized mode and contact changes leave the full publication intact');
    const synced = await owner.request(`/cards/templates/${template.id}/sync`, { method: 'POST' });
    assert.equal(synced.updated, 1);
    assert.notEqual(synced.revision, currentRevision);
    currentRevision = synced.revision;
  };
  const locked = { maskedPhone: '101****6789', locked: true };
  assert.deepEqual((await f.request(path)).contact, locked);
  assert.deepEqual((await f.request(contactPath)).contact, locked);
  for (const value of Object.values(privateContact)) assert.ok(!JSON.stringify(await f.request(path)).includes(value));
  await f.request(contactPath + '/qr', { status: 401 });
  await f.request(path + '/media/' + qr.id, { status: 404 });
  const requiredVisitor = await visitor();
  await submit(requiredVisitor, { body: { revision: card.revision, submissionKey: 'synthetic_submission_123', answers: {} }, status: 400 });
  assert.equal(leadCount(), 0);
  assert.equal((await submit(requiredVisitor)).contact.locked, false);
  await submit(requiredVisitor);
  assert.equal(leadCount(), 1);
  assert.deepEqual(await f.request(contactPath + '/qr', { token: requiredVisitor }), PNG);
  const updatedContact = { ...privateContact, phone: '10987654321', name: '新联系人' };
  await owner.request('/company/contact', { method: 'PUT', body: updatedContact });
  const fullContact = { ...updatedContact, maskedPhone: '109****4321', locked: false };
  await mode('optional');
  assert.deepEqual((await f.request(path)).contact, fullContact);
  assert.deepEqual((await f.request(contactPath)).contact, fullContact);
  assert.deepEqual(await f.request(contactPath + '/qr'), PNG);
  assert.equal(leadCount(), 1, 'reading open contacts does not create leads or grants');
  const optionalVisitor = await visitor();
  await submit(optionalVisitor);
  await submit(optionalVisitor);
  assert.equal(leadCount(), 2);
  await mode('off');
  assert.deepEqual((await f.request(path)).contact, fullContact);
  assert.deepEqual((await f.request(contactPath)).questions, []);
  assert.deepEqual((await f.request(contactPath)).contact, fullContact);
  assert.deepEqual(await f.request(contactPath + '/qr'), PNG);
  assert.equal((await submit(optionalVisitor, { status: 409 })).error.code, 'card_questionnaire_disabled');
  assert.equal(leadCount(), 2);
  const noGrant = await visitor();
  await mode('required');
  assert.deepEqual((await f.request(contactPath, { token: noGrant })).contact, { locked: true, maskedPhone: '109****4321' });
  await f.request(contactPath + '/qr', { token: noGrant, status: 403 });
  assert.equal((await f.request(contactPath, { token: requiredVisitor })).contact.locked, true, 'old grants cannot unlock a changed required revision');
  await f.request(contactPath + '/qr', { token: requiredVisitor, status: 403 });
  await f.request(path + '/media/' + qr.id, { status: 404 });
  assert.equal((await f.request(path)).revision, currentRevision);
  assert.deepEqual(f.inspector.prepare('SELECT * FROM card_publications WHERE id = ?').get(card.revision), snapshot);
  assert.equal((await owner.request(`/cards/templates/${template.id}/publish`, { method: 'POST' })).revision, currentRevision,
    'republishing the unchanged synchronized content and configuration reuses its revision');
});

for (const authMode of ['development', 'wechat']) {
  test(`account expiry preserves enabled, blocks owner authorization and invitation redemption, and permits admin renewal (${authMode})`, async t => {
    const f = await httpFixture(t, authMode);
    const expireAt = new Date(f.now() + 1000).toISOString();
    const account = await f.create({ name: '会到期的账号', expireAt });
    const owner = await f.bind(account.id);
    const invite = await f.admin(`${ADMIN}/${account.id}/invites`, { method: 'POST', status: 201 });
    const unbound = authMode === 'wechat'
      ? await f.request('/api/auth/wechat', { method: 'POST', body: { code: 'unbound' } })
      : await f.admin('/api/dev/sessions', { method: 'POST', body: { openId: 'unbound' }, status: 201 });
    const template = await owner.request('/cards/templates', { method: 'POST', status: 201, body: { name: '到期前名片' } });
    const card = await owner.request(`/cards/templates/${template.id}/publish`, { method: 'POST' });
    f.advance(999);
    assert.equal((await f.admin(`${ADMIN}/${account.id}`)).isExpired, false);
    await owner.request('/company/profile');
    f.advance(1);
    const detail = await f.admin(`${ADMIN}/${account.id}`);
    assert.equal(detail.enabled, true);
    assert.equal(detail.isExpired, true);
    assert.deepEqual(await f.admin(ADMIN), [detail]);
    await owner.request('/company/profile', { status: 403 });
    await owner.request(`/cards/templates/${template.id}/publish`, { method: 'POST', status: 403 });
    await f.admin(`${ADMIN}/${account.id}/invites`, { method: 'POST', status: 403 });
    await f.request(authMode === 'wechat' ? '/api/auth/invite' : '/api/dev/invite/redemptions', {
      method: 'POST', token: unbound.token, body: { code: invite.code }, status: 403,
    });
    if (authMode === 'wechat') await f.request('/api/auth/session', { token: owner.token, status: 403 });
    assert.equal((await f.request('/api/cards/' + card.card)).revision, card.revision, 'existing share access follows disabled-account compatibility');
    await f.admin(`${ADMIN}/${account.id}/config`, { method: 'PATCH', body: { expireAt: null } });
    assert.equal((await f.admin(`${ADMIN}/${account.id}`)).isExpired, false);
    await owner.request('/company/profile');
  });
}

test('expired accounts cancel queued notification retries and cannot enqueue or send a new notification', async t => {
  const filename = await databaseFixture(t);
  let time = Date.parse('2026-11-29T00:00:00.000Z'), calls = 0;
  const store = openLocalMerchantStore(filename, { now: () => time, sendNotification: async () => { calls += 1; return { outcome: 'retry' }; } });
  const inspector = new DatabaseSync(filename);
  try {
    const account = store.createMerchant('通知到期合成资料', { expireAt: new Date(time + 1000).toISOString() });
    store.saveNotificationSettings(account.id, { enabled: true, groupName: '隔离模拟群' });
    const template = store.saveTemplate(account.id, null, { name: '通知名片' });
    const card = store.publishCard(account.id, template.id);
    const visitor = store.createCardVisitor(card.card);
    store.submitCardContact(card.card, visitor.token, { revision: card.revision, submissionKey: 'queued_submission_123', answers: ANSWERS });
    await store.drainNotifications();
    assert.equal(calls, 1);
    assert.equal(inspector.prepare('SELECT state FROM notification_outbox').get().state, 'pending');
    time += 1000;
    await store.drainNotifications();
    assert.equal(calls, 1);
    assert.equal(inspector.prepare('SELECT state FROM notification_outbox').get().state, 'cancelled');
    const afterExpiry = store.createCardVisitor(card.card);
    store.submitCardContact(card.card, afterExpiry.token, { revision: card.revision, submissionKey: 'expired_submission_123', answers: ANSWERS });
    assert.equal(inspector.prepare('SELECT count(*) AS n FROM card_leads').get().n, 2);
    assert.equal(inspector.prepare('SELECT count(*) AS n FROM notification_outbox').get().n, 1);
    await assert.rejects(store.testNotification(account.id), { status: 409 });
    assert.equal(calls, 1);
  } finally { inspector.close(); store.close(); }
});
