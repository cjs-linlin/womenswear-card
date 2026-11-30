import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { AsyncResource } from 'node:async_hooks';
import { createBusinessHarness } from '../support/cloudbase-pg-business-harness.mjs';
import { businessDigest } from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import { createMediaExtension, createMemoryBlobStore } from '../../src/server/storage/cloudbase-pg/media-adapter.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';
import { createStore, createAdminAuth } from '../../src/server/storage/create-store.mjs';
import { COOKIE_NAME } from '../../src/server/storage/domain/admin-auth.mjs';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { createCloudbasePgBusinessFixture } from '../../src/server/storage/cloudbase-pg/business-runtime.mjs';

const APP = 'wxabcdef1234567890';
const ADMIN = { username: 'business_fixture_admin', password: 'Synthetic-business-fixture-password' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5QAAAABJRU5ErkJggg==', 'base64');
const error = (code, status) => e => e.code === code && e.status === status;
async function prepare(t, options = {}) {
  const h = await createBusinessHarness(t, { adminConfiguration: ADMIN, ...options });
  const signed = await h.adminAuth.login({ username: ADMIN.username, password: ADMIN.password });
  const adminRequest = { url: '/api/admin/merchants', headers: { cookie: `${COOKIE_NAME}=${signed.token}` } };
  const admin = fn => h.runRequest(h.httpActor(adminRequest), fn);
  const merchant = await admin(() => h.store.createMerchant('隔离合成商户'));
  const invite = await admin(() => h.store.issueInvite(merchant.id, { appId: APP }));
  const session = await h.runWorker(() => h.store.createWechatSession(APP, 'synthetic_business_open', 86400000));
  const actor = { kind: 'owner', appId: APP, tokenDigest: businessDigest(session.token) };
  const owner = fn => h.runRequest(actor, fn), pub = fn => h.runRequest({ kind: 'public' }, fn);
  await owner(() => h.store.redeemWechatInvite(APP, session.token, invite.code));
  return { ...h, merchant, session, actor, owner, pub, admin };
}

test('composed fixture exposes 63 methods and three explicit policy refusals; production factories stay closed', async t => {
  const h = await prepare(t);
  assert.equal(h.capabilities.implemented.length, 63);
  assert.equal(h.capabilities.policyUnsupported.length, 3);
  assert.equal(h.capabilities.productionEnabled, false);
  for (const name of h.capabilities.policyUnsupported) await assert.rejects(h.store[name](), error('development_auth_disabled', 403));
  await assert.rejects(createStore({ backend: 'cloudbase-pg' }), error('storage_backend_unavailable', 503));
  await assert.rejects(createAdminAuth({ backend: 'cloudbase-pg' }), error('storage_backend_unavailable', 503));
  await assert.rejects(h.store.getCompany(h.merchant.id), error('merchant_session_required', 401));
  const other = { ...h.actor, tokenDigest: 'f'.repeat(64) };
  const results = await Promise.allSettled([h.owner(() => h.store.getCompany(h.merchant.id)), h.runRequest(other, () => h.store.getCompany(h.merchant.id))]);
  assert.equal(results[0].status, 'fulfilled'); assert.equal(results[1].reason.status, 401);
  assert.deepEqual(h.httpActor({ url: '/api/public/cards/old', headers: { authorization: `Bearer ${h.session.token}` } }, { appId: APP }), { kind: 'public' });
});

test('seven media paths return real bytes; private QR stays outside snapshots; source configuration advances versions', async t => {
  const h = await prepare(t), id = h.merchant.id;
  const image = await h.owner(() => h.store.uploadMedia(id, { kind: 'image', bytes: PNG }));
  const qr = await h.owner(() => h.store.uploadMedia(id, { kind: 'image', bytes: PNG }));
  const videoBytes = Buffer.alloc(24); videoBytes.writeUInt32BE(24); videoBytes.write('ftyp', 4);
  const video = await h.owner(() => h.store.uploadMedia(id, { kind: 'video', bytes: videoBytes, posterBytes: PNG }));
  assert.deepEqual((await h.owner(() => h.store.getMedia(id, image.id))).content, PNG);
  assert.deepEqual((await h.owner(() => h.store.getMediaPoster(id, video.id))).content, PNG);
  const source = await h.owner(() => h.store.uploadMedia(id, { kind: 'image', bytes: PNG, sourceMediaId: image.id }));
  assert.equal(source.sourceMediaId, image.id);
  await h.owner(() => h.store.saveProfile(id, { name: '中文介绍', description: '保持自定义标题', intro: { enabled: true, title: '简介😀', mediaIds: [image.id, qr.id] } }));
  await h.owner(() => h.store.saveContact(id, { name: '合成联系', phone: '13812345678', address: '隔离地址', qrMediaId: qr.id }));
  await h.owner(() => h.store.saveQuestionnaire(id, { questions: [{ id: 'message', title: '留言', type: 'text', required: false }] }));
  const template = await h.owner(() => h.store.saveTemplate(id, null, { name: '冻结名片', sections: { intro: { selected: true } }, categories: [] }));
  const published = await h.owner(() => h.store.publishCard(id, template.id));
  const current = await h.pub(() => h.store.readPublishedCard(published.card));
  assert.equal(current.company.intro.title, '简介😀');
  assert.equal(current.assets.some(a => a.id === qr.id), false);
  assert.deepEqual((await h.pub(() => h.store.readPublishedMedia(published.card, image.id))).content, PNG);
  const visitor = await h.pub(() => h.store.createCardVisitor(published.card));
  await assert.rejects(h.pub(() => h.store.readCardContactQr(published.card, visitor.token)), error('card_contact_locked', 403));
  await h.pub(() => h.store.submitCardContact(published.card, visitor.token, { revision: published.revision, submissionKey: 'synthetic-runtime-key', answers: {} }));
  assert.deepEqual((await h.pub(() => h.store.readCardContactQr(published.card, visitor.token))).content, PNG);
  const platform = await h.admin(() => h.store.uploadPlatformContactQr({ kind: 'image', bytes: PNG }));
  assert.deepEqual((await h.admin(() => h.store.getPlatformContactQr(platform.id))).content, PNG);
  await assert.rejects(h.pub(() => h.store.getPlatformContactQr(platform.id, { publicOnly: true })), error('media_not_found', 404));
  await h.admin(() => h.store.savePlatformContact({ wechatId: 'fixture_only', qrAssetId: platform.id }));
  assert.deepEqual((await h.pub(() => h.store.getPlatformContactQr(platform.id, { publicOnly: true }))).content, PNG);
  const version = () => h.db.query('SELECT data_version AS version FROM card_app.merchants WHERE id=$1', [id]).then(r => Number(r.rows[0].version));
  const before = await version();
  await h.admin(() => h.store.updateMerchantConfig(id, { sceneType: 'personal', uiConfig: { contact: { questionnaireMode: 'optional' } } }));
  assert.equal(await version(), before + 1);
  const again = await h.owner(() => h.store.publishCard(id, template.id));
  assert.notEqual(again.revision, published.revision);
  assert.equal((await h.pub(() => h.store.readPublishedCard(published.card))).sceneType, 'merchant');
  const refs = h.blobStore.references();
  assert.equal(refs.length, 6); // image, QR, video+poster, derived image, platform
  const meta = await h.db.query('SELECT objects FROM card_app.merchant_media WHERE id=$1', [image.id]);
  assert.equal(meta.rows[0].objects.main.sha256, businessDigest(PNG));
});

test('a committed media upload with lost response retains its bytes after a later same-envelope authorization refusal', async () => {
  const blobs = createMemoryBlobStore(), e = { token: 'a'.repeat(43) }, memo = new Map();
  let attempts = 0, committed = false;
  const bus = { digest: businessDigest, newEnvelope: () => e, id: () => 'synthetic-id',
    memo: (ignored, key, fn) => { if (!memo.has(key)) memo.set(key, fn()); return memo.get(key); },
    read: async () => ({}), readBlob: ref => blobs.get(ref),
    write: async () => { attempts++; if (attempts === 1) { committed = true; throw new MerchantStoreError('storage_backend_unavailable', 503, '受控失败'); }
      throw new MerchantStoreError('merchant_session_required', 401, '受控拒绝'); } };
  const api = createMediaExtension(bus, { blobStore: blobs }).methods;
  await assert.rejects(api.uploadMedia('synthetic-owner', { kind: 'image', bytes: PNG }), error('storage_backend_unavailable', 503));
  await assert.rejects(api.uploadMedia('synthetic-owner', { kind: 'image', bytes: PNG }), error('merchant_session_required', 401));
  assert.equal(committed, true); assert.equal(blobs.references().length, 1);
  assert.deepEqual((await blobs.get(blobs.references()[0])).bytes, PNG);
});

test('close waits for accepted compound RPCs and refuses unrelated new work without closing the client early', async t => {
  let release, entered;
  const blocked = new Promise(resolve => { release = resolve; }), ready = new Promise(resolve => { entered = resolve; });
  const h = await prepare(t, { beforeRpc: async name => { if (name === 'card_content_v1_company_save') { entered(); await blocked; } } });
  const pending = h.owner(() => h.store.saveCompany(h.merchant.id, { name: '在途写入', description: '' }));
  await ready;
  let settled = false; const closing = h.store.close().then(() => { settled = true; });
  await delay(5); assert.equal(settled, false);
  await assert.rejects(h.store.getCompany(h.merchant.id), error('storage_closed', 503));
  release(); assert.equal((await pending).name, '在途写入'); await closing;
  assert.equal(h.store.close(), h.store.close());
  assert.equal(h.adminAuth.close(), h.adminAuth.close());
  await assert.rejects(h.adminAuth.login({ username: ADMIN.username, password: ADMIN.password }), error('admin_store_unavailable', 503));
});

test('isolated HTTP bridge derives owner/admin/public contexts and refuses a queued write after session revocation', async t => {
  let blocked = false, release, entered;
  const ready = new Promise(resolve => { entered = resolve; }), wait = new Promise(resolve => { release = resolve; });
  const h = await prepare(t, { beforeRpc: async name => { if (blocked && name === 'card_content_v1_company_save') { entered(); await wait; } } });
  const service = await startLocalMerchantServer({ filename: new URL('../../.tmp/step8b56-complete-20261130/never-opened.sqlite', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'),
    port: 0, adminConfiguration: ADMIN, authMode: 'wechat',
    wechatConfiguration: { appId: APP, appSecret: 'a'.repeat(32) },
    wechatFetch: async () => { throw new Error('No real exchange allowed.'); },
    storeFactory: async () => h.store, adminAuthFactory: async () => h.adminAuth, storageContext: h });
  t.after(service.close);
  const call = (path, options = {}) => fetch(service.url + path, options);
  const ownerHeaders = { authorization: `Bearer ${h.session.token}` };
  const path = `/api/merchants/${h.merchant.id}/company`;
  const results = await Promise.all([call(path, { headers: ownerHeaders }), call(path)]);
  assert.deepEqual(results.map(r => r.status), [200, 401]);
  const login = await call('/api/admin/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: service.url }, body: JSON.stringify({ username: ADMIN.username, password: ADMIN.password }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('/api/admin/platform-contact', { headers: { cookie } })).status, 200);
  assert.equal((await call('/api/public/platform-contact', { headers: ownerHeaders })).status, 200);
  blocked = true;
  const pending = call(path, { method: 'PUT', headers: { ...ownerHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '排队后不应写入', description: '' }) });
  await ready;
  await h.admin(() => h.store.revokeMerchantWechatSessions(h.merchant.id));
  release(); const response = await pending; assert.equal(response.status, 401);
  assert.equal((await h.db.query('SELECT profile->>\'name\' AS name FROM card_app.merchants WHERE id=$1', [h.merchant.id])).rows[0].name, '隔离合成商户');
});

test('close tracks a nested upload independently of its parent handler and rejects leaked completed contexts', async t => {
  const memory = createMemoryBlobStore();
  let entered, release, nested, leaked;
  const ready = new Promise(resolve => { entered = resolve; }), wait = new Promise(resolve => { release = resolve; });
  const h = await prepare(t, { blobStore: { ...memory, put: async (...args) => { entered(); await wait; return memory.put(...args); } } });
  await h.runRequest(h.actor, () => {
    nested = h.store.uploadMedia(h.merchant.id, { kind: 'image', bytes: PNG });
    leaked = AsyncResource.bind(() => h.store.getCompany(h.merchant.id));
  });
  await ready;
  let ended = false; const shutdown = h.store.close().then(() => { ended = true; });
  await delay(5); assert.equal(ended, false);
  release(); await nested; await shutdown;
  await assert.rejects(leaked(), error('storage_closed', 503));
});

test('fixture construction and close errors retain the controlled administrator/storage error boundary', async () => {
  let closes = 0;
  const h = await createCloudbasePgBusinessFixture({ client: { async rpc() {}, close() { closes++; throw new Error('SYNTHETIC INTERNAL DIAGNOSTIC'); } } });
  await assert.rejects(h.adminAuth.close(), e => e.constructor.name === 'AdminAuthError' && error('admin_store_unavailable', 503)(e) && !String(e).includes('SYNTHETIC'));
  await assert.rejects(h.close(), e => e.status === 503 && !String(e).includes('SYNTHETIC'));
  assert.equal(closes, 1);
  for (const options of [null, [], { get client() { throw new Error('SYNTHETIC INTERNAL DIAGNOSTIC'); } }]) {
    await assert.rejects(createCloudbasePgBusinessFixture(options), e => error('storage_configuration_error', 503)(e) && !String(e).includes('SYNTHETIC'));
  }
});

test('close waits for the actual injected sender even after its five second outcome has become unknown', async t => {
  let release;
  const rawSender = new Promise(resolve => { release = resolve; });
  const h = await prepare(t, { sendNotification: () => rawSender });
  await h.owner(() => h.store.saveNotificationSettings(h.merchant.id, { enabled: true, groupName: '仅内存发送夹具' }));
  await h.owner(() => h.store.testNotification(h.merchant.id));
  let ended = false; const shutdown = h.close().then(() => { ended = true; });
  await delay(5); assert.equal(ended, false);
  release({ outcome: 'delivered' }); await shutdown; assert.equal(ended, true);
});
