import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { createProductionHarness } from '../support/cloudbase-pg-production-harness.mjs';

const APP = 'wx1234567890abcdef';
const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5QAAAABJRU5ErkJggg==', 'base64');
async function backend(t, kind) {
  let time = Date.now(); const now = () => time;
  let store, admin, owner, pub, worker;
  if (kind === 'sqlite') {
    store = openLocalMerchantStore(':memory:', { now, authMode: 'wechat', sendNotification: async () => ({ delivered: true }) });
    t.after(() => store.close()); admin = owner = pub = worker = async fn => fn();
  } else {
    const h = await createProductionHarness(t, { now }), s = await h.createServices(); store = s.store;
    const login = await s.adminAuth.login({ username: h.environment.ADMIN_USERNAME, password: h.environment.ADMIN_PASSWORD });
    const actor = s.httpActor({ url: '/api/admin/merchants', headers: { cookie: 'card_admin_session=' + login.token } });
    admin = fn => s.runRequest(actor, fn); pub = fn => s.runRequest({ kind: 'public' }, fn); worker = fn => s.runWorker(fn);
    owner = token => fn => s.runRequest({ kind: 'owner', appId: APP, tokenDigest: createHash('sha256').update(token).digest('hex') }, fn);
  }
  const merchant = await admin(() => store.createMerchant('合成验收账号'));
  const invite = await admin(() => store.issueInvite(merchant.id, { appId: APP }));
  const session = await worker(() => store.createWechatSession(APP, 'synthetic-ui2-owner', 86400000));
  if (kind !== 'sqlite') owner = owner(session.token);
  await owner(() => store.redeemWechatInvite(APP, session.token, invite.code));
  return { store, id: merchant.id, admin, owner, pub, session, advance: ms => { time += ms; } };
}
for (const kind of ['sqlite', 'pglite']) {
  test(`UI2 ${kind} admin CAS, durable row receipts, partial batch and SQL audit pagination`, async t => {
    const h = await backend(t, kind), { store, id, admin, owner } = h;
    const initial = await admin(() => store.adminGetContent(id));
    assert.equal(initial.mediaUsage.limitBytes, 524288000);
    const body = { requestKey: 'receipt_0001', clientItemId: 'row1', expectedDataVersion: initial.dataVersion, resource: 'internalNote', payload: { text: '只限运营的合成备注' } };
    const receipt = await admin(() => store.adminSaveContent(id, body));
    assert.ok(receipt.dataVersion > initial.dataVersion);
    assert.deepEqual(await admin(() => store.adminSaveContent(id, body)), receipt);
    await assert.rejects(admin(() => store.adminSaveContent(id, { ...body, payload: { text: '不同内容' } })), e => e.code === 'idempotency_conflict');
    await assert.rejects(admin(() => store.adminSaveContent(id, { ...body, requestKey: 'receipt_0002' })), e => e.status === 409);
    const batch = await admin(() => store.adminBatchContent(id, { items: [
      { ...body, clientItemId: 'row2', requestKey: 'receipt_0003', expectedDataVersion: receipt.dataVersion, payload: { text: '第二条合成备注' } },
      { ...body, clientItemId: 'row3', requestKey: 'receipt_0004', expectedDataVersion: receipt.dataVersion },
    ] }));
    assert.deepEqual(batch.items.map(item => item.ok), [true, false]);
    assert.equal(batch.items[1].error.status, 409);
    const status = await admin(() => store.adminBatchStatus(id, { requestKeys: ['receipt_0003', 'receipt_0004'] }));
    assert.equal(status.items[0].receipt.saved, true); assert.equal(status.items[1].receipt, null);
    const all = await admin(() => store.listAdminAudit({ merchantId: id, limit: 100 }));
    const first = await admin(() => store.listAdminAudit({ merchantId: id, limit: 2 }));
    const second = await admin(() => store.listAdminAudit({ merchantId: id, limit: 100, before: first.nextCursor }));
    assert.deepEqual([...first.items, ...second.items], all.items); assert.equal(first.total, all.items.length);
    assert.equal(JSON.stringify(await owner(() => store.getHome(id))).includes('第二条合成备注'), false);
    assert.equal(JSON.stringify(await owner(() => store.getMerchant(id))).includes('第二条合成备注'), false);
    if (kind === 'pglite') await assert.rejects(owner(() => store.adminGetContent(id)), e => e.status === 401 || e.status === 403);
    const nextVersion = (await admin(() => store.getHome(id))).dataVersion;
    await admin(() => store.saveUiConfigV2(id, { expectedDataVersion: nextVersion, config: { homeModules: { business: { subtitleEn: 'CUSTOM' } }, catalogPublicGroups: [{ id: 'group1', name: '一组', enabled: true, order: 0 }] } }));
    assert.ok((await owner(() => store.getWechatSession(APP, h.session.token))).merchant);
    await admin(() => store.updateMerchantConfig(id, { uiConfig: { tabs: { company: '品牌' } } }));
    const config = await owner(() => store.getUiConfigV2(id));
    assert.equal(config.config.homeModules.business.subtitleEn, 'CUSTOM'); assert.equal(config.config.catalogPublicGroups[0].id, 'group1');
  });
  test(`UI2 ${kind} preview is frozen, private, scoped, revocable and expiring; unbind revokes sessions`, async t => {
    const h = await backend(t, kind), { store, id, admin, owner, pub } = h;
    const asset = await owner(() => store.uploadMedia(id, { schemaVersion: 2, kind: 'image', bytes: photo }));
    await owner(() => store.saveProfile(id, { name: '品牌', intro: { mediaIds: [asset.id] } }));
    await owner(() => store.saveContact(id, { schemaVersion: 2, name: '联系人', phone: '13800000000', wechatId: 'synthetic-wechat-secret' }));
    const dataVersion = (await admin(() => store.adminGetContent(id))).dataVersion;
    const template = { schemaVersion: 2, name: '预览', sections: { hero: { selected: true } }, publicGroupSelections: [], displayLimit: null };
    const credential = await admin(() => store.createContentPreview(id, { expectedDataVersion: dataVersion, template, ttlSeconds: 60 }));
    const preview = await pub(() => store.readContentPreview(credential.token));
    assert.equal(preview.draftVersion, dataVersion);
    assert.equal(JSON.stringify(preview).includes('synthetic-wechat-secret'), false);
    assert.equal(JSON.stringify(preview).includes('13800000000'), false);
    assert.equal(Object.hasOwn(preview.snapshot, 'contact'), false);
    assert.deepEqual(Buffer.from((await pub(() => store.readContentPreviewMedia(credential.token, asset.id))).content), photo);
    await assert.rejects(pub(() => store.readContentPreviewMedia(credential.token, 'not-in-snapshot')));
    await owner(() => store.saveProfile(id, { name: '新品牌' }));
    assert.deepEqual(await pub(() => store.readContentPreview(credential.token)), preview);
    await admin(() => store.revokeContentPreview(id, credential.id));
    await assert.rejects(pub(() => store.readContentPreview(credential.token)), e => e.status === 404);
    const nextVersion = (await admin(() => store.adminGetContent(id))).dataVersion;
    const next = await admin(() => store.createContentPreview(id, { expectedDataVersion: nextVersion, template, ttlSeconds: 60 }));
    h.advance(61000); await assert.rejects(pub(() => store.readContentPreview(next.token)), e => e.status === 404);
    await admin(() => store.adminUnbindMerchant(id, { appId: APP }));
    assert.equal(await owner(() => store.getWechatSession(APP, h.session.token)), null);
    assert.equal((await admin(() => store.getMerchant(id))).enabled, true);
    await assert.rejects(owner(() => store.redeemWechatInvite(APP, h.session.token, 'synthetic-invalid-invite')));
  });
}
