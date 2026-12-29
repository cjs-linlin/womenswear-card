import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { aiQuotaDate } from '../../src/server/storage/domain/mobile-ai.mjs';

const password = 'Synthetic-mobile-ai-2026!';
const jobA = 'mj-' + 'a'.repeat(32);
const jobB = 'mj-' + 'b'.repeat(32);
const jobC = 'mj-' + 'c'.repeat(32);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5QAAAABJRU5ErkJggg==', 'base64');
const MP4 = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d646174', 'hex');
const code = expected => error => error?.code === expected;

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'mobile-ai-storage-'));
  const filename = join(directory, 'isolated.sqlite');
  let clock = Date.parse('2026-12-24T15:59:59.000Z'); // 23:59:59 in Asia/Shanghai
  let store = openLocalMerchantStore(filename, { now: () => clock, authMode: 'development' });
  t.after(async () => {
    store?.close();
    for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  const merchant = store.createMerchant('合成AI额度商家');
  await store.setMobileCredentials(merchant.id, { phone: '13800000001', password });
  const session = await store.mobileLogin({ phone: '13800000001', password });
  const other = store.createMerchant('合成AI额度商家B');
  await store.setMobileCredentials(other.id, { phone: '13900000002', password });
  const otherSession = await store.mobileLogin({ phone: '13900000002', password });
  return {
    get store() { return store; }, merchant, other, token: session.token, otherToken: otherSession.token,
    clock: () => clock, advance: ms => { clock += ms; },
    reopen() { store.close(); store = openLocalMerchantStore(filename, { now: () => clock, authMode: 'development' }); },
  };
}

test('AI quota is disabled by default, validates admin limits and persists across reopen', async t => {
  const f = await fixture(t);
  assert.equal(f.store.getMerchant(f.merchant.id).aiFlatDailyLimit, 0);
  assert.deepEqual(f.store.mobileGetAiQuota(f.token),
    { enabled: false, dailyLimit: 0, usedToday: 0, remainingToday: 0 });
  assert.throws(() => f.store.mobileReserveAiFlatJob(f.token), code('ai_quota_not_enabled'));
  for (const bad of [-1, 1000, 1.5, '5', true, null]) {
    assert.throws(() => f.store.updateMerchantConfig(f.merchant.id, { aiFlatDailyLimit: bad }), code('invalid_input'));
  }
  assert.equal(f.store.getMerchant(f.merchant.id).aiFlatDailyLimit, 0);
  const updated = f.store.updateMerchantConfig(f.merchant.id, { aiFlatDailyLimit: 2 });
  assert.equal(updated.aiFlatDailyLimit, 2);
  f.reopen();
  assert.equal(f.store.getMerchant(f.merchant.id).aiFlatDailyLimit, 2);
  assert.deepEqual(f.store.mobileGetAiQuota(f.token),
    { enabled: true, dailyLimit: 2, usedToday: 0, remainingToday: 2 });
  assert.deepEqual(f.store.mobileGetAiQuota(f.otherToken),
    { enabled: false, dailyLimit: 0, usedToday: 0, remainingToday: 0 });
});

test('AI reservations enforce daily limits, attach/release/refund idempotency and tenant isolation', async t => {
  const f = await fixture(t);
  f.store.updateMerchantConfig(f.merchant.id, { aiFlatDailyLimit: 2 });
  const first = f.store.mobileReserveAiFlatJob(f.token);
  assert.match(first.reservationId, /^[0-9a-f-]{36}$/);
  assert.equal(first.quotaDate, '2026-12-24');
  assert.deepEqual(first.quota, { enabled: true, dailyLimit: 2, usedToday: 1, remainingToday: 1 });
  const second = f.store.mobileReserveAiFlatJob(f.token);
  assert.deepEqual(second.quota, { enabled: true, dailyLimit: 2, usedToday: 2, remainingToday: 0 });
  assert.throws(() => f.store.mobileReserveAiFlatJob(f.token), code('ai_quota_exhausted'));

  // Attach binds a Studio job to a reservation; conflicts never move it to another row.
  const attached = f.store.mobileAttachAiFlatJob(f.token, first.reservationId, jobA);
  assert.equal(attached.jobId, jobA);
  assert.equal(attached.state, 'reserved');
  assert.deepEqual(f.store.mobileAttachAiFlatJob(f.token, first.reservationId, jobA),
    { ...attached, quota: { enabled: true, dailyLimit: 2, usedToday: 2, remainingToday: 0 } });
  assert.throws(() => f.store.mobileAttachAiFlatJob(f.token, second.reservationId, jobA), code('ai_job_conflict'));
  assert.throws(() => f.store.mobileAttachAiFlatJob(f.token, first.reservationId, jobB), code('ai_job_conflict'));
  const releaseAttached = f.store.mobileReleaseAiFlatJob(f.token, first.reservationId);
  assert.equal(releaseAttached.refunded, false);
  assert.deepEqual(releaseAttached.quota, { enabled: true, dailyLimit: 2, usedToday: 2, remainingToday: 0 });

  // Unattached reservation can be released once; retry is an idempotent no-op.
  const released = f.store.mobileReleaseAiFlatJob(f.token, second.reservationId);
  assert.equal(released.refunded, true);
  assert.deepEqual(released.quota, { enabled: true, dailyLimit: 2, usedToday: 1, remainingToday: 1 });
  const releasedAgain = f.store.mobileReleaseAiFlatJob(f.token, second.reservationId);
  assert.equal(releasedAgain.refunded, false);
  assert.throws(() => f.store.mobileAttachAiFlatJob(f.token, second.reservationId, jobB), code('ai_job_conflict'));
  assert.throws(() => f.store.mobileReleaseAiFlatJob(f.token, '00000000-0000-4000-8000-000000000000'), code('ai_reservation_not_found'));

  // Job lookup and failure refund are idempotent and restore quota.
  assert.deepEqual(f.store.mobileGetAiFlatJob(f.token, jobA),
    { jobId: jobA, reservationId: first.reservationId, quotaDate: '2026-12-24', state: 'reserved' });
  const refunded = f.store.mobileRefundAiFlatJob(f.token, jobA);
  assert.equal(refunded.refunded, true);
  assert.deepEqual(refunded.quota, { enabled: true, dailyLimit: 2, usedToday: 0, remainingToday: 2 });
  assert.equal(f.store.mobileRefundAiFlatJob(f.token, jobA).refunded, false);
  assert.equal(f.store.mobileGetAiFlatJob(f.token, jobA).state, 'refunded');
  assert.equal(f.store.mobileReleaseAiFlatJob(f.token, first.reservationId).refunded, false);

  // Cross-tenant access stays not found and never alters tenant A rows.
  for (const call of [
    () => f.store.mobileGetAiFlatJob(f.otherToken, jobA),
    () => f.store.mobileRefundAiFlatJob(f.otherToken, jobA),
  ]) assert.throws(call, code('ai_job_not_found'));
  for (const call of [
    () => f.store.mobileReleaseAiFlatJob(f.otherToken, first.reservationId),
    () => f.store.mobileAttachAiFlatJob(f.otherToken, first.reservationId, jobC),
  ]) assert.throws(call, code('ai_reservation_not_found'));
  assert.throws(() => f.store.mobileReserveAiFlatJob(f.otherToken), code('ai_quota_not_enabled'));
  assert.equal(f.store.mobileGetAiFlatJob(f.token, jobA).state, 'refunded');
});

test('AI quota resets at Asia/Shanghai midnight using fixed UTC boundaries', async t => {
  assert.equal(aiQuotaDate(Date.parse('2026-12-24T15:59:59.999Z')), '2026-12-24');
  assert.equal(aiQuotaDate(Date.parse('2026-12-24T16:00:00.000Z')), '2026-12-25');
  const f = await fixture(t);
  f.store.updateMerchantConfig(f.merchant.id, { aiFlatDailyLimit: 1 });
  const before = f.store.mobileReserveAiFlatJob(f.token);
  assert.equal(before.quotaDate, '2026-12-24');
  assert.throws(() => f.store.mobileReserveAiFlatJob(f.token), code('ai_quota_exhausted'));
  f.advance(1000); // 2026-12-25 00:00:00 Asia/Shanghai
  assert.deepEqual(f.store.mobileGetAiQuota(f.token),
    { enabled: true, dailyLimit: 1, usedToday: 0, remainingToday: 1 });
  const after = f.store.mobileReserveAiFlatJob(f.token);
  assert.equal(after.quotaDate, '2026-12-25');
  assert.deepEqual(after.quota, { enabled: true, dailyLimit: 1, usedToday: 1, remainingToday: 0 });
  assert.throws(() => f.store.mobileGetAiFlatJob(f.token, jobA), code('ai_job_not_found'));
});

test('AI pipeline creates drafts, runs worker leases, redraws and refunds locally', async t => {
  const f = await fixture(t);
  f.store.updateMerchantConfig(f.merchant.id, { aiFlatDailyLimit: 20 });
  const video = f.store.uploadMedia(f.merchant.id, { kind: 'video', bytes: MP4, contentType: 'video/mp4' });
  const [key1, key2, key3] = [1, 2, 3].map(() => f.store.aiPipelineImportImage(f.merchant.id, { bytes: PNG, contentType: 'image/png' }));
  const created = f.store.mobileCreateAiPipeline(f.token, {
    sourceVideoMediaId: video.id, modelId: 'm-french', sceneId: 'studio',
  });
  assert.equal(created.pipeline.status, 'queued');
  assert.deepEqual(created.pipeline.keyframeMediaIds, []);
  assert.equal(created.pipeline.product, null);
  assert.equal(created.pipeline.awaitingConfirm, false);
  assert.deepEqual(created.quota, { enabled: true, dailyLimit: 20, usedToday: 2, remainingToday: 18 });
  const pipelineId = created.pipeline.id;

  // Tenant isolation and invalid creation inputs.
  assert.throws(() => f.store.mobileGetAiPipeline(f.otherToken, pipelineId), code('ai_pipeline_not_found'));
  assert.throws(() => f.store.mobileCreateAiPipeline(f.token, {
    sourceVideoMediaId: key1.id, modelId: 'm-french', sceneId: 'studio',
  }), code('invalid_mobile_input'));

  // Claim is single-worker and lease-bound.
  const claim1 = f.store.aiPipelineClaimNext('worker-1', 60000);
  assert.equal(claim1.claimed, true);
  assert.equal(claim1.pipeline.id, pipelineId);
  assert.equal(claim1.pipeline.leaseOwner, 'worker-1');
  assert.equal(claim1.pipeline.attemptCount, 1);
  assert.match(claim1.pipeline.flatReservationId, /^[0-9a-f-]{36}$/);
  assert.equal(f.store.aiPipelineClaimNext('worker-2', 60000).claimed, false);
  assert.deepEqual(f.store.aiPipelineHeartbeat(pipelineId, 'worker-1', 60000).alive, true);
  assert.equal(f.store.aiPipelineHeartbeat(pipelineId, 'worker-2', 60000).alive, false);
  assert.throws(() => f.store.aiPipelineUpdate(pipelineId, 'worker-2', { status: 'extracting' }), code('ai_pipeline_conflict'));

  const extracting = f.store.aiPipelineUpdate(pipelineId, 'worker-1', { status: 'extracting' });
  assert.equal(extracting.pipeline.status, 'extracting');
  assert.equal(extracting.pipeline.finishedAt, null);
  f.store.aiPipelineUpdate(pipelineId, 'worker-1', { status: 'flat_running', keyframeMediaIds: [key1.id, key2.id, key3.id] });
  const flatJob = 'mj-' + 'f'.repeat(32);
  const attached = f.store.aiPipelineAttachJob(pipelineId, 'worker-1', 'flat', flatJob);
  assert.equal(attached.pipeline.flatStudioJobId, flatJob);
  assert.equal(f.store.aiPipelineAttachJob(pipelineId, 'worker-1', 'flat', flatJob).pipeline.flatStudioJobId, flatJob);

  // Flat image import, atomic archived draft creation, copy update, then model image.
  const flat = f.store.aiPipelineImportImage(f.merchant.id, { bytes: PNG, contentType: 'image/png' });
  f.store.aiPipelineUpdate(pipelineId, 'worker-1', { status: 'copy_running', flatMediaId: flat.id });
  const draft = f.store.aiPipelineCreateDraftProduct(pipelineId, 'worker-1');
  const productId = draft.pipeline.draftProductId;
  assert.match(productId, /^[0-9a-f-]{36}$/);
  assert.equal(draft.pipeline.product.name, 'AI 上新款');
  assert.equal(draft.pipeline.product.archived, true);
  assert.deepEqual(draft.pipeline.product.mediaIds, [flat.id]);
  assert.equal(f.store.aiPipelineCreateDraftProduct(pipelineId, 'worker-1').pipeline.draftProductId, productId);

  const copyUpdated = f.store.aiPipelineUpdate(pipelineId, 'worker-1', {
    generatedName: '法式针织开衫', generatedDescription: '柔软亲肤 #法式 #针织', generatedTags: ['法式', '针织'],
    categoryId: null, categoryConfidence: null,
  });
  assert.equal(copyUpdated.pipeline.generatedName, '法式针织开衫');
  const productUpdated = f.store.aiPipelineUpdateDraftProduct(pipelineId, 'worker-1', {
    name: '法式针织开衫', description: '柔软亲肤 #法式 #针织',
  });
  assert.equal(productUpdated.pipeline.product.name, '法式针织开衫');
  assert.equal(productUpdated.pipeline.product.description, '柔软亲肤 #法式 #针织');

  const model = f.store.aiPipelineImportImage(f.merchant.id, { bytes: PNG, contentType: 'image/png' });
  f.store.aiPipelineUpdate(pipelineId, 'worker-1', { status: 'model_running' });
  const modelJob = 'mj-' + 'm'.repeat(32);
  assert.equal(f.store.aiPipelineAttachJob(pipelineId, 'worker-1', 'model', modelJob).pipeline.modelStudioJobId, modelJob);
  const done = f.store.aiPipelineUpdate(pipelineId, 'worker-1', {
    status: 'pending_confirm', modelMediaId: model.id,
  });
  assert.equal(done.pipeline.finishedAt, done.pipeline.updatedAt);
  f.store.aiPipelineUpdateDraftProduct(pipelineId, 'worker-1', { mediaIds: [model.id, flat.id] });
  const released = f.store.aiPipelineReleaseLease(pipelineId, 'worker-1');
  assert.equal(released.released, true);
  assert.equal(released.pipeline.leaseOwner, null);
  const listed = f.store.mobileListAiPipelines(f.token);
  assert.equal(listed.items[0].awaitingConfirm, true);
  assert.deepEqual(listed.items[0].product.mediaIds, [model.id, flat.id]);

  // Model redraw success replaces the model image and can switch model/scene.
  const redrawModel = f.store.mobileRedrawAiPipeline(f.token, pipelineId, {
    op: 'model', modelId: 'm-minimal', sceneId: 'street',
  });
  assert.equal(redrawModel.pipeline.activeOp, 'model');
  assert.equal(redrawModel.pipeline.activeOpStatus, 'running');
  assert.equal(redrawModel.pipeline.activeModelId, 'm-minimal');
  assert.equal(redrawModel.pipeline.activeSceneId, 'street');
  assert.deepEqual(redrawModel.quota, { enabled: true, dailyLimit: 20, usedToday: 3, remainingToday: 17 });
  const redrawClaim = f.store.aiPipelineClaimNext('worker-redraw', 60000);
  assert.equal(redrawClaim.pipeline.id, pipelineId);
  const activeJob = 'mj-' + 'r'.repeat(32);
  assert.equal(f.store.aiPipelineAttachJob(pipelineId, 'worker-redraw', 'active', activeJob).pipeline.activeStudioJobId, activeJob);
  const redrawModelImage = f.store.aiPipelineImportImage(f.merchant.id, { bytes: PNG, contentType: 'image/png' });
  const redrawDone = f.store.aiPipelineUpdate(pipelineId, 'worker-redraw', {
    modelMediaId: redrawModelImage.id, modelId: 'm-minimal', sceneId: 'street',
    activeOp: null, activeOpStatus: null, activeReservationId: null, activeStudioJobId: null,
    activeModelId: null, activeSceneId: null,
  });
  assert.equal(redrawDone.pipeline.modelId, 'm-minimal');
  assert.equal(redrawDone.pipeline.sceneId, 'street');
  assert.equal(redrawDone.pipeline.modelMediaId, redrawModelImage.id);
  f.store.aiPipelineUpdateDraftProduct(pipelineId, 'worker-redraw', { mediaIds: [redrawModelImage.id, flat.id] });
  f.store.aiPipelineReleaseLease(pipelineId, 'worker-redraw');

  // Failed model redraw keeps the old image and refunds one quota.
  const failedRedraw = f.store.mobileRedrawAiPipeline(f.token, pipelineId, { op: 'model', modelId: 'm-french', sceneId: 'interior' });
  assert.deepEqual(failedRedraw.quota, { enabled: true, dailyLimit: 20, usedToday: 4, remainingToday: 16 });
  assert.equal(f.store.aiPipelineClaimNext('worker-redraw', 60000).claimed, true);
  const refunded = f.store.aiPipelineRefundReservation(pipelineId, 'worker-redraw', 'active', '模特图生成失败');
  assert.equal(refunded.refunded, true);
  assert.deepEqual(refunded.quota, { enabled: true, dailyLimit: 20, usedToday: 3, remainingToday: 17 });
  assert.equal(refunded.pipeline.activeOpStatus, 'failed');
  assert.equal(refunded.pipeline.activeError, '模特图生成失败');
  assert.equal(refunded.pipeline.modelMediaId, redrawModelImage.id);
  assert.deepEqual(refunded.pipeline.product.mediaIds, [redrawModelImage.id, flat.id]);
  f.store.aiPipelineReleaseLease(pipelineId, 'worker-redraw');

  // Flat redraw replaces only the flat image and keeps the model image.
  const redrawFlat = f.store.mobileRedrawAiPipeline(f.token, pipelineId, { op: 'flat' });
  assert.equal(redrawFlat.pipeline.activeOp, 'flat');
  assert.equal(f.store.aiPipelineClaimNext('worker-flat', 60000).claimed, true);
  const newFlat = f.store.aiPipelineImportImage(f.merchant.id, { bytes: PNG, contentType: 'image/png' });
  const flatDone = f.store.aiPipelineUpdate(pipelineId, 'worker-flat', {
    flatMediaId: newFlat.id, activeOp: null, activeOpStatus: null, activeReservationId: null,
    activeStudioJobId: null, activeModelId: null, activeSceneId: null,
  });
  assert.equal(flatDone.pipeline.flatMediaId, newFlat.id);
  assert.equal(flatDone.pipeline.modelMediaId, redrawModelImage.id);
  f.store.aiPipelineUpdateDraftProduct(pipelineId, 'worker-flat', { mediaIds: [redrawModelImage.id, newFlat.id] });
  f.store.aiPipelineReleaseLease(pipelineId, 'worker-flat');
  assert.deepEqual(f.store.mobileGetAiPipeline(f.token, pipelineId).pipeline.product.mediaIds, [redrawModelImage.id, newFlat.id]);

  // Publishing clears the pinned state, and re-archiving does not pin the draft again.
  f.store.mobileSetProductArchived(f.token, productId, false);
  assert.equal(f.store.mobileListAiPipelines(f.token).items[0].awaitingConfirm, false);
  f.store.mobileSetProductArchived(f.token, productId, true);
  assert.equal(f.store.mobileListAiPipelines(f.token).items[0].awaitingConfirm, false);
  assert.throws(() => f.store.mobileRedrawAiPipeline(f.token, pipelineId, { op: 'flat' }), code('ai_pipeline_conflict'));

  // Imported media is readable by the worker.
  const media = f.store.aiPipelineGetMedia(f.merchant.id, newFlat.id);
  assert.equal(media.contentType, 'image/png');
  assert.equal(media.bytes, PNG.length);
});

test('AI pipeline accepts 1-3 image sources, skips extracting, validates ownership and reuses originals', async t => {
  const f = await fixture(t);
  f.store.updateMerchantConfig(f.merchant.id, { aiFlatDailyLimit: 20 });
  const first = f.store.uploadMedia(f.merchant.id, { kind: 'image', bytes: PNG, contentType: 'image/png' });
  const second = f.store.uploadMedia(f.merchant.id, { kind: 'image', bytes: PNG, contentType: 'image/png' });
  const extra = f.store.uploadMedia(f.merchant.id, { kind: 'image', bytes: PNG, contentType: 'image/png' });
  const video = f.store.uploadMedia(f.merchant.id, { kind: 'video', bytes: MP4, contentType: 'video/mp4' });
  const otherImage = f.store.uploadMedia(f.other.id, { kind: 'image', bytes: PNG, contentType: 'image/png' });

  for (const input of [
    { imageMediaIds: [], modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [first.id], sourceVideoMediaId: video.id, modelId: 'm-french', sceneId: 'studio' },
    { modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [first.id, second.id, extra.id, first.id], modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [first.id, first.id], modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [video.id], modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [otherImage.id], modelId: 'm-french', sceneId: 'studio' },
  ]) assert.throws(() => f.store.mobileCreateAiPipeline(f.token, input), code('invalid_mobile_input'), JSON.stringify(input));

  const created = f.store.mobileCreateAiPipeline(f.token, {
    imageMediaIds: [first.id, second.id], modelId: 'm-french', sceneId: 'studio',
  });
  assert.equal(created.pipeline.status, 'flat_running', 'image mode skips queued/extracting');
  assert.equal(created.pipeline.sourceVideoMediaId, null);
  assert.deepEqual(created.pipeline.keyframeMediaIds, [first.id, second.id]);
  assert.equal(created.pipeline.flatMediaId, null);
  assert.equal(created.pipeline.product, null);
  assert.deepEqual(created.quota, { enabled: true, dailyLimit: 20, usedToday: 2, remainingToday: 18 });
  const pipelineId = created.pipeline.id;
  assert.throws(() => f.store.mobileGetAiPipeline(f.otherToken, pipelineId), code('ai_pipeline_not_found'));

  const claim = f.store.aiPipelineClaimNext('worker-image', 60000);
  assert.equal(claim.claimed, true);
  assert.equal(claim.pipeline.id, pipelineId);
  assert.equal(claim.pipeline.status, 'flat_running');
  assert.deepEqual(claim.pipeline.keyframeMediaIds, [first.id, second.id]);
  const flatJob = 'mj-' + 'i'.repeat(32);
  assert.equal(f.store.aiPipelineAttachJob(pipelineId, 'worker-image', 'flat', flatJob).pipeline.flatStudioJobId, flatJob);
  const flat = f.store.aiPipelineImportImage(f.merchant.id, { bytes: PNG, contentType: 'image/png' });
  f.store.aiPipelineUpdate(pipelineId, 'worker-image', { status: 'copy_running', flatMediaId: flat.id });
  const draft = f.store.aiPipelineCreateDraftProduct(pipelineId, 'worker-image');
  assert.deepEqual(draft.pipeline.product.mediaIds, [flat.id]);
  f.store.aiPipelineUpdate(pipelineId, 'worker-image', {
    generatedName: '法式针织开衫', generatedDescription: '', generatedTags: [], categoryId: null, categoryConfidence: null,
  });
  f.store.aiPipelineUpdate(pipelineId, 'worker-image', { status: 'model_running' });
  const modelJob = 'mj-' + 'j'.repeat(32);
  f.store.aiPipelineAttachJob(pipelineId, 'worker-image', 'model', modelJob);
  const model = f.store.aiPipelineImportImage(f.merchant.id, { bytes: PNG, contentType: 'image/png' });
  const done = f.store.aiPipelineUpdate(pipelineId, 'worker-image', { status: 'pending_confirm', modelMediaId: model.id });
  assert.equal(done.pipeline.sourceVideoMediaId, null);
  assert.deepEqual(done.pipeline.keyframeMediaIds, [first.id, second.id]);
  f.store.aiPipelineUpdateDraftProduct(pipelineId, 'worker-image', { mediaIds: [model.id, flat.id] });
  f.store.aiPipelineReleaseLease(pipelineId, 'worker-image');

  const redraw = f.store.mobileRedrawAiPipeline(f.token, pipelineId, { op: 'flat' });
  assert.equal(redraw.pipeline.activeOp, 'flat');
  assert.equal(redraw.pipeline.sourceVideoMediaId, null);
  assert.deepEqual(redraw.pipeline.keyframeMediaIds, [first.id, second.id], 'flat redraw reuses the uploaded image ids');
  const redrawClaim = f.store.aiPipelineClaimNext('worker-image-redraw', 60000);
  assert.equal(redrawClaim.pipeline.id, pipelineId);
  assert.deepEqual(redrawClaim.pipeline.keyframeMediaIds, [first.id, second.id]);
  f.store.aiPipelineReleaseLease(pipelineId, 'worker-image-redraw');
});

test('AI pipeline pose fields persist, redraw and retry preserve poseId, scene defaults to studio', async t => {
  const f = await fixture(t);
  f.store.updateMerchantConfig(f.merchant.id, { aiFlatDailyLimit: 40 });
  const image = f.store.uploadMedia(f.merchant.id, { kind: 'image', bytes: PNG, contentType: 'image/png' });
  const created = f.store.mobileCreateAiPipeline(f.token, { imageMediaIds: [image.id], modelId: 'm-french' });
  assert.equal(created.pipeline.sceneId, 'studio');
  assert.equal(created.pipeline.poseId, null);
  assert.equal(created.pipeline.activePoseId, null);
  const pipelineId = created.pipeline.id;
  assert.throws(() => f.store.mobileCreateAiPipeline(f.token, {
    imageMediaIds: [image.id], modelId: 'm-french', poseId: 'pose-forged',
  }), code('invalid_mobile_input'));

  assert.equal(f.store.aiPipelineClaimNext('worker-pose', 60000).pipeline.id, pipelineId);
  const flatJob = 'mj-' + 'p'.repeat(32);
  f.store.aiPipelineAttachJob(pipelineId, 'worker-pose', 'flat', flatJob);
  const flat = f.store.aiPipelineImportImage(f.merchant.id, { bytes: PNG, contentType: 'image/png' });
  f.store.aiPipelineUpdate(pipelineId, 'worker-pose', { status: 'copy_running', flatMediaId: flat.id });
  f.store.aiPipelineCreateDraftProduct(pipelineId, 'worker-pose');
  f.store.aiPipelineUpdate(pipelineId, 'worker-pose', { generatedName: '旧款', sceneId: 'street' });
  const modelJob = 'mj-' + 'q'.repeat(32);
  f.store.aiPipelineUpdate(pipelineId, 'worker-pose', { status: 'model_running' });
  f.store.aiPipelineAttachJob(pipelineId, 'worker-pose', 'model', modelJob);
  const model = f.store.aiPipelineImportImage(f.merchant.id, { bytes: PNG, contentType: 'image/png' });
  const completed = f.store.aiPipelineUpdate(pipelineId, 'worker-pose', {
    status: 'pending_confirm', modelMediaId: model.id, poseId: 'pose-a',
  });
  assert.equal(completed.pipeline.sceneId, 'street');
  assert.equal(completed.pipeline.poseId, 'pose-a');
  f.store.aiPipelineReleaseLease(pipelineId, 'worker-pose');

  assert.throws(() => f.store.mobileRedrawAiPipeline(f.token, pipelineId, { op: 'model', poseId: 'pose-forged' }), code('invalid_mobile_input'));
  const redraw = f.store.mobileRedrawAiPipeline(f.token, pipelineId, { op: 'model' });
  assert.equal(redraw.pipeline.activeSceneId, 'studio');
  assert.equal(redraw.pipeline.activePoseId, null);
  assert.equal(redraw.pipeline.poseId, 'pose-a');
  assert.equal(f.store.aiPipelineClaimNext('worker-pose-redraw', 60000).pipeline.id, pipelineId);
  assert.throws(() => f.store.aiPipelineUpdate(pipelineId, 'worker-pose-redraw', { poseId: 'bad pose' }), code('invalid_mobile_input'));
  assert.throws(() => f.store.aiPipelineUpdate(pipelineId, 'worker-pose-redraw', { activePoseId: 'bad pose' }), code('invalid_mobile_input'));
  const active = f.store.aiPipelineUpdate(pipelineId, 'worker-pose-redraw', { activePoseId: 'pose-b' });
  assert.equal(active.pipeline.activePoseId, 'pose-b');
  assert.equal(active.pipeline.poseId, 'pose-a');
  const redrawn = f.store.aiPipelineUpdate(pipelineId, 'worker-pose-redraw', {
    sceneId: 'studio', poseId: 'pose-b', activePoseId: null, activeOp: null, activeOpStatus: null,
    activeReservationId: null, activeStudioJobId: null, activeModelId: null, activeSceneId: null,
  });
  assert.equal(redrawn.pipeline.poseId, 'pose-b');
  assert.equal(redrawn.pipeline.activePoseId, null);
  assert.equal(redrawn.pipeline.sceneId, 'studio');
  f.store.aiPipelineReleaseLease(pipelineId, 'worker-pose-redraw');

  const failed = f.store.mobileCreateAiPipeline(f.token, { imageMediaIds: [image.id], modelId: 'm-french' });
  const failedId = failed.pipeline.id;
  assert.equal(f.store.aiPipelineClaimNext('worker-pose-fail', 60000).pipeline.id, failedId);
  f.store.aiPipelineUpdate(failedId, 'worker-pose-fail', {
    status: 'failed', failedStep: 'flat', errorCode: 'flat_failed', errorMessage: '失败', poseId: 'pose-old',
  });
  f.store.aiPipelineReleaseLease(failedId, 'worker-pose-fail');
  const retried = f.store.mobileRetryAiPipeline(f.token, failedId);
  assert.equal(retried.pipeline.status, 'queued');
  assert.equal(retried.pipeline.poseId, 'pose-old', 'retry must not clear the recorded poseId');
  assert.equal(retried.pipeline.activePoseId, null);
});

test('AI pipeline claims up to three concurrent tasks per merchant and reclaims expired leases', async t => {
  const f = await fixture(t);
  f.store.updateMerchantConfig(f.merchant.id, { aiFlatDailyLimit: 30 });
  f.store.updateMerchantConfig(f.other.id, { aiFlatDailyLimit: 10 });
  const video = f.store.uploadMedia(f.merchant.id, { kind: 'video', bytes: MP4, contentType: 'video/mp4' });
  const otherVideo = f.store.uploadMedia(f.other.id, { kind: 'video', bytes: MP4, contentType: 'video/mp4' });
  const ids = [];
  for (let index = 0; index < 4; index += 1) {
    const created = f.store.mobileCreateAiPipeline(f.token, {
      sourceVideoMediaId: video.id, modelId: 'm-french', sceneId: 'studio',
    });
    ids.push(created.pipeline.id);
    f.advance(10);
  }
  const claimed = ['worker-1', 'worker-2', 'worker-3'].map(workerId => f.store.aiPipelineClaimNext(workerId, 60000));
  assert.deepEqual(claimed.map(item => item.claimed), [true, true, true]);
  assert.deepEqual(claimed.map(item => item.pipeline.id), ids.slice(0, 3));
  assert.deepEqual(claimed.map(item => item.pipeline.leaseOwner), ['worker-1', 'worker-2', 'worker-3']);
  assert.equal(f.store.aiPipelineClaimNext('worker-4', 60000).claimed, false, 'fourth same-merchant task waits');

  // Releasing one lease frees a concurrency slot for the queued task.
  const released = f.store.aiPipelineReleaseLease(ids[0], 'worker-1');
  assert.equal(released.released, true);
  const nextClaim = f.store.aiPipelineClaimNext('worker-4', 60000);
  assert.equal(nextClaim.claimed, true);
  assert.equal(nextClaim.pipeline.id, ids[0]);

  // Another merchant can still claim while the first merchant is at its cap.
  const otherCreated = f.store.mobileCreateAiPipeline(f.otherToken, {
    sourceVideoMediaId: otherVideo.id, modelId: 'm-french', sceneId: 'studio',
  });
  const otherClaim = f.store.aiPipelineClaimNext('worker-5', 60000);
  assert.equal(otherClaim.claimed, true);
  assert.equal(otherClaim.pipeline.id, otherCreated.pipeline.id);
  assert.equal(otherClaim.pipeline.merchantId, f.other.id);

  // Expired leases release their slots without leaking ownership.
  f.advance(60001);
  const recovered = f.store.aiPipelineClaimNext('worker-6', 60000);
  assert.equal(recovered.claimed, true);
  assert.equal(recovered.pipeline.leaseOwner, 'worker-6');
  assert.equal(f.store.aiPipelineHeartbeat(recovered.pipeline.id, recovered.pipeline.leaseOwner, 60000).alive, true);
});

test('AI pipeline enforces queue limits, failure refunds, retry and expired lease recovery', async t => {
  const f = await fixture(t);
  f.store.updateMerchantConfig(f.merchant.id, { aiFlatDailyLimit: 30 });
  const video = f.store.uploadMedia(f.merchant.id, { kind: 'video', bytes: MP4, contentType: 'video/mp4' });
  const ids = [];
  for (let index = 0; index < 5; index += 1) {
    const created = f.store.mobileCreateAiPipeline(f.token, {
      sourceVideoMediaId: video.id, modelId: 'm-french', sceneId: 'studio',
    });
    ids.push(created.pipeline.id);
    f.advance(10);
  }
  assert.throws(() => f.store.mobileCreateAiPipeline(f.token, {
    sourceVideoMediaId: video.id, modelId: 'm-french', sceneId: 'studio',
  }), code('ai_pipeline_queue_full'));
  assert.deepEqual(f.store.mobileListAiPipelines(f.token).quota,
    { enabled: true, dailyLimit: 30, usedToday: 10, remainingToday: 20 });

  // Lease expiry allows another worker to resume the same active pipeline.
  const first = f.store.aiPipelineClaimNext('worker-a', 60000);
  assert.equal(first.claimed, true);
  f.advance(60001);
  assert.equal(f.store.aiPipelineHeartbeat(first.pipeline.id, 'worker-a', 60000).alive, false);
  const resumed = f.store.aiPipelineClaimNext('worker-b', 60000);
  assert.equal(resumed.claimed, true);
  assert.equal(resumed.pipeline.id, first.pipeline.id);
  assert.equal(resumed.pipeline.leaseOwner, 'worker-b');
  assert.equal(resumed.pipeline.attemptCount, 2);

  // Flat failure refunds both reservations and marks the pipeline failed/retryable.
  f.store.aiPipelineUpdate(resumed.pipeline.id, 'worker-b', { status: 'flat_running' });
  const flatRefund = f.store.aiPipelineRefundReservation(resumed.pipeline.id, 'worker-b', 'flat', '平拍失败');
  assert.equal(flatRefund.refunded, true);
  const modelRefund = f.store.aiPipelineRefundReservation(resumed.pipeline.id, 'worker-b', 'model');
  assert.equal(modelRefund.refunded, true);
  // The 60s lease expiry crossed Asia/Shanghai midnight, so the new quota day is fresh.
  assert.deepEqual(modelRefund.quota, { enabled: true, dailyLimit: 30, usedToday: 0, remainingToday: 30 });
  const failed = f.store.aiPipelineUpdate(resumed.pipeline.id, 'worker-b', {
    status: 'failed', failedStep: 'flat', errorCode: 'flat_failed', errorMessage: '平拍失败',
  });
  assert.equal(failed.pipeline.status, 'failed');
  assert.equal(failed.pipeline.failedStep, 'flat');
  assert.notEqual(failed.pipeline.finishedAt, null);
  f.store.aiPipelineReleaseLease(resumed.pipeline.id, 'worker-b');

  const retried = f.store.mobileRetryAiPipeline(f.token, resumed.pipeline.id);
  assert.equal(retried.pipeline.status, 'queued');
  assert.equal(retried.pipeline.failedStep, null);
  assert.equal(retried.pipeline.errorCode, null);
  assert.deepEqual(retried.quota, { enabled: true, dailyLimit: 30, usedToday: 2, remainingToday: 28 });
  assert.throws(() => f.store.mobileRetryAiPipeline(f.token, resumed.pipeline.id), code('ai_pipeline_conflict'));

  // Insufficient quota for a redraw is rejected without consuming quota.
  const quotaFixture = await fixture(t);
  quotaFixture.store.updateMerchantConfig(quotaFixture.merchant.id, { aiFlatDailyLimit: 2 });
  const qVideo = quotaFixture.store.uploadMedia(quotaFixture.merchant.id, { kind: 'video', bytes: MP4, contentType: 'video/mp4' });
  const qCreated = quotaFixture.store.mobileCreateAiPipeline(quotaFixture.token, {
    sourceVideoMediaId: qVideo.id, modelId: 'm-french', sceneId: 'studio',
  });
  assert.deepEqual(qCreated.quota, { enabled: true, dailyLimit: 2, usedToday: 2, remainingToday: 0 });
  assert.throws(() => quotaFixture.store.mobileCreateAiPipeline(quotaFixture.token, {
    sourceVideoMediaId: qVideo.id, modelId: 'm-french', sceneId: 'studio',
  }), code('ai_quota_exhausted'));
});
