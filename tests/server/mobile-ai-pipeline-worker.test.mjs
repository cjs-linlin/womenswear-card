import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import {
  createMobileAiPipelineWorker, normalizeGeneratedCopy, selectPipelineKeyframes,
} from '../../src/server/mobile-ai-pipeline-worker.mjs';

const password = 'Synthetic-pipeline-mobile-2026!';
const studioToken = 'synthetic-studio-pipeline-token';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5QAAAABJRU5ErkJggg==', 'base64');
const MP4 = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d646174', 'hex');
const job = suffix => `mj-${suffix.repeat(32)}`;

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

function createFakeStudio(options = {}) {
  const state = {
    flatStatuses: [...(options.flatStatuses || [])],
    modelStatuses: [...(options.modelStatuses || [])],
    failCopy: options.failCopy === true,
    failExtract: options.failExtract === true,
    pickFails: options.pickFails === true,
    picks: options.picks === undefined ? [{ index: 1 }, { index: 3 }] : options.picks,
    categoryId: options.categoryId || null,
    holdFlat: options.holdFlat === true,
    holdModel: options.holdModel === true,
    held: [],
    jobs: new Map(),
    calls: { extract: 0, aiPick: 0, frames: [], flatLay: [], modelShot: [], garment: [], jobImage: [] },
    nextJob: 0,
    nextPose: 0,
  };
  const nextId = kind => {
    state.nextJob += 1;
    const id = job(String(state.nextJob));
    const queue = kind === 'flat' ? state.flatStatuses : state.modelStatuses;
    const held = (kind === 'flat' && state.holdFlat) || (kind === 'model' && state.holdModel);
    let status;
    if (held) {
      status = 'running';
      state.held.push(id);
    } else {
      status = queue.length ? queue.shift() : 'succeeded';
    }
    state.jobs.set(id, { kind, status });
    return id;
  };
  async function fetchImpl(url, init = {}) {
    const parsed = new URL(url);
    if (init.headers?.['X-Studio-Internal-Token'] !== studioToken) return jsonResponse({ error: { code: 'UNAUTHORIZED' } }, 401);
    const path = parsed.pathname;
    const method = init.method || 'GET';
    if (path === '/admin/studio/api/video-frames/extract' && method === 'POST') {
      state.calls.extract += 1;
      if (state.failExtract) return jsonResponse({ error: { code: 'INTERNAL_ERROR' } }, 500);
      return jsonResponse({ session: { id: 'vf-0123456789abcdef0123456789abcdef', frames: Array.from({ length: 12 }, (_, index) => ({ index })) } });
    }
    if (/^\/admin\/studio\/api\/video-frames\/sessions\/vf-[0-9a-f]{32}\/ai-pick$/.test(path)) {
      state.calls.aiPick += 1;
      if (state.pickFails) return jsonResponse({ error: { code: 'INTERNAL_ERROR' } }, 500);
      return jsonResponse({ ok: true, picks: state.picks, session: { id: 'vf-0123456789abcdef0123456789abcdef', frames: [] } });
    }
    const frame = /^\/admin\/studio\/api\/video-frames\/sessions\/vf-[0-9a-f]{32}\/frames\/(\d+)$/.exec(path);
    if (frame && method === 'GET') {
      state.calls.frames.push({ index: Number(frame[1]), variant: parsed.searchParams.get('variant') });
      return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    if (path === '/admin/studio/api/internal/merchant/flat-lay' && method === 'POST') {
      const form = init.body;
      const files = form.getAll('files');
      const fileBytes = await Promise.all(files.map(entry => entry.arrayBuffer().then(bytes => Buffer.from(bytes))));
      const record = {
        merchantId: form.get('merchantId'),
        pipelineKeyframes: form.get('pipelineKeyframes'),
        requestId: form.get('requestId'),
        files: files.length,
        fileBytes: fileBytes.map(bytes => bytes.toString('base64')),
        fileBytesMatch: fileBytes.every(bytes => bytes.equals(PNG)),
      };
      state.calls.flatLay.push(record);
      return jsonResponse({ jobId: nextId('flat'), status: 'queued' });
    }
    if (path === '/admin/studio/api/internal/merchant/model-shot' && method === 'POST') {
      const form = init.body;
      const jobId = nextId('model');
      const poseId = `pose-${++state.nextPose}`;
      state.jobs.get(jobId).poseId = poseId;
      const record = {
        merchantId: form.get('merchantId'),
        modelId: form.get('modelId'),
        sceneId: form.get('sceneId'),
        excludePoseId: form.get('excludePoseId'),
        requestId: form.get('requestId'),
        files: form.getAll('files').length,
        poseId,
      };
      state.calls.modelShot.push(record);
      return jsonResponse({ jobId, status: 'queued', poseId });
    }
    const jobRoute = /^\/admin\/studio\/api\/internal\/merchant\/jobs\/(mj-[0-9a-f]{32})$/.exec(path);
    if (jobRoute && method === 'GET') {
      const entry = state.jobs.get(jobRoute[1]);
      if (!entry) return jsonResponse({ error: { code: 'MERCHANT_JOB_NOT_FOUND' } }, 404);
      return jsonResponse({ jobId: jobRoute[1], status: entry.status,
        ...(entry.poseId ? { poseId: entry.poseId } : {}),
        ...(entry.status === 'failed' ? { error: '上游生成失败' } : {}) });
    }
    const imageRoute = /^\/admin\/studio\/api\/internal\/merchant\/jobs\/(mj-[0-9a-f]{32})\/image$/.exec(path);
    if (imageRoute && method === 'GET') {
      const entry = state.jobs.get(imageRoute[1]);
      if (!entry) return jsonResponse({ error: { code: 'MERCHANT_JOB_NOT_FOUND' } }, 404);
      state.calls.jobImage.push({ jobId: imageRoute[1], kind: entry.kind, variant: parsed.searchParams.get('variant') });
      return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    if (path === '/admin/studio/api/ai/garment-name' && method === 'POST') {
      const body = JSON.parse(init.body);
      state.calls.garment.push(body);
      if (state.failCopy) return jsonResponse({ error: { code: 'INTERNAL_ERROR' } }, 500);
      return jsonResponse({
        name: '法式收腰连衣裙', sellingPoint: '垂感显瘦',
        tags: ['法式', '连衣裙', '#通勤'], categoryId: state.categoryId, categoryConfidence: 0.82,
      });
    }
    return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
  }
  return {
    fetch: fetchImpl,
    state,
    seedJob(kind, id, status = 'succeeded', poseId = '') {
      state.jobs.set(id, { kind, status, ...(poseId ? { poseId } : {}) });
    },
    releaseOne(kind = 'flat', outcome = 'succeeded') {
      const id = state.held.find(item => state.jobs.get(item)?.kind === kind);
      if (!id) return null;
      state.held = state.held.filter(item => item !== id);
      state.jobs.get(id).status = outcome;
      return id;
    },
    releaseAll(kind = 'flat', outcome = 'succeeded') {
      for (const id of [...state.held]) {
        if (state.jobs.get(id)?.kind === kind) {
          state.held = state.held.filter(item => item !== id);
          state.jobs.get(id).status = outcome;
        }
      }
    },
  };
}

async function fixture(t, studioOptions = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'mobile-ai-pipeline-'));
  const filename = join(directory, 'isolated.sqlite');
  let clock = Date.parse('2026-12-28T04:00:00.000Z');
  const store = openLocalMerchantStore(filename, { now: () => clock, authMode: 'development' });
  t.after(async () => {
    store.close();
    for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  const merchant = store.createMerchant('合成流水线商家');
  await store.setMobileCredentials(merchant.id, { phone: '13800000031', password });
  store.updateMerchantConfig(merchant.id, { aiFlatDailyLimit: 10 });
  const session = await store.mobileLogin({ phone: '13800000031', password });
  const category = store.mobileSaveCategory(session.token, null, '连衣裙');
  const video = store.mobileUploadMedia(session.token, { kind: 'video', bytes: MP4, contentType: 'video/mp4' });
  const studio = createFakeStudio({ categoryId: category.id, ...studioOptions });
  const studioConfiguration = { enabled: true, upstreamUrl: 'http://studio.test', internalToken: studioToken };
  return {
    store, merchant, token: session.token, category, video, studio, studioConfiguration,
    now: () => clock,
    advance(ms) { clock += ms; },
    createWorker(overrides = {}) {
      return createMobileAiPipelineWorker({
        store, studioConfiguration, fetchImpl: studio.fetch, now: () => clock,
        workerId: 'worker-test', leaseMs: 60000, pollIntervalMs: 10, jobPollMs: 2,
        stepTimeoutMs: 600000, ...overrides,
      });
    },
    async createPipeline(modelId = 'm-french', sceneId = 'studio') {
      const created = store.mobileCreateAiPipeline(session.token, {
        sourceVideoMediaId: video.id, modelId, sceneId,
      });
      return created.pipeline.id;
    },
  };
}

test('pipeline keyframe selection fills to three, respects AI picks and falls back evenly', () => {
  const frames = Array.from({ length: 12 }, (_, index) => ({ index }));
  const fallback = selectPipelineKeyframes(frames, []);
  assert.equal(fallback.length, 3);
  assert.deepEqual(selectPipelineKeyframes(frames, null), fallback);
  const filled = selectPipelineKeyframes(frames, [{ index: 9 }, { index: 2 }]);
  assert.equal(filled.length, 3);
  assert.deepEqual(filled.slice(0, 2), [9, 2]);
  assert.equal(new Set(filled).size, 3);
  assert.deepEqual(selectPipelineKeyframes(frames, [{ index: 1 }, { index: 4 }, { index: 7 }, { index: 10 }]),
    [1, 4, 7, 10]);
  assert.equal(selectPipelineKeyframes(frames, [0, 1, 2, 3, 4, 5, 6]).length, 5);
  assert.deepEqual(selectPipelineKeyframes(frames, [{ index: 99 }]), fallback);
});

test('generated copy normalizes title, description tags and category confidence', () => {
  const categories = [{ id: 'cat-1', name: '连衣裙' }];
  const copy = normalizeGeneratedCopy({
    name: ' 法式收腰连衣裙 ', sellingPoint: ' 垂感显瘦 ', tags: ['#法式', '连衣裙', '通勤', '通勤', '温柔', '多余'],
    categoryId: 'cat-1', categoryConfidence: 0.6,
  }, categories);
  assert.equal(copy.name, '法式收腰连衣裙');
  assert.equal(copy.description, '垂感显瘦 #法式 #连衣裙 #通勤 #温柔');
  assert.deepEqual(copy.tags, ['法式', '连衣裙', '通勤', '温柔']);
  assert.equal(copy.categoryId, 'cat-1');
  assert.equal(copy.confidence, 0.6);
  const low = normalizeGeneratedCopy({ name: 'x', categoryId: 'cat-1', categoryConfidence: 0.59 }, categories);
  assert.equal(low.categoryId, null);
  assert.equal(low.confidence, 0.59);
  const unknown = normalizeGeneratedCopy({ name: 'x', categoryId: 'cat-x', categoryConfidence: 0.9 }, categories);
  assert.equal(unknown.categoryId, null);
  assert.deepEqual(normalizeGeneratedCopy(null, categories), {
    name: 'AI 上新款', description: '', tags: [], categoryId: null, confidence: null,
  });
});

async function waitFor(predicate, label, timeoutMs = 5000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timeout waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

test('pipeline worker runs up to three tasks concurrently and refills the pool', async t => {
  const f = await fixture(t, { holdFlat: true });
  const ids = [];
  for (let index = 0; index < 4; index += 1) ids.push(await f.createPipeline());
  const worker = f.createWorker({ globalConcurrency: 3, pollIntervalMs: 10, jobPollMs: 2 });
  t.after(() => worker.close());
  worker.start();

  await waitFor(() => f.studio.state.calls.flatLay.length === 3, 'three concurrent flat submissions');
  await pause(80);
  assert.equal(f.studio.state.calls.flatLay.length, 3, 'global and per-merchant caps hold at three');
  assert.equal(new Set(f.studio.state.calls.flatLay.map(call => call.requestId)).size, 3);
  let items = f.store.mobileListAiPipelines(f.token).items;
  assert.equal(items.filter(item => item.status === 'flat_running').length, 3);
  assert.equal(items.filter(item => item.status === 'queued').length, 1);
  const queuedId = items.find(item => item.status === 'queued').id;

  f.studio.releaseAll('flat');
  await waitFor(() => f.studio.state.calls.flatLay.length === 4, 'fourth task starts after a slot frees');
  items = f.store.mobileListAiPipelines(f.token).items;
  assert.equal(items.find(item => item.id === queuedId)?.status, 'flat_running');
  assert.equal(f.studio.state.held.filter(id => f.studio.state.jobs.get(id)?.kind === 'flat').length, 1);

  f.studio.releaseAll('flat');
  await waitFor(() => f.store.mobileListAiPipelines(f.token).items.every(item => item.status === 'pending_confirm'), 'all four tasks complete');
  assert.equal(f.studio.state.calls.modelShot.length, 4);
  assert.equal(f.studio.state.calls.jobImage.length, 8);
  assert.deepEqual(f.store.mobileListAiPipelines(f.token).quota,
    { enabled: true, dailyLimit: 10, usedToday: 8, remainingToday: 2 });
  await worker.close();
});

test('pipeline worker honors configurable globalConcurrency and releases active leases on close', async t => {
  const f = await fixture(t, { holdFlat: true });
  for (let index = 0; index < 4; index += 1) await f.createPipeline();
  assert.throws(() => f.createWorker({ globalConcurrency: 0 }), RangeError);
  const worker = f.createWorker({ workerId: 'worker-two', globalConcurrency: 2, pollIntervalMs: 10, jobPollMs: 2 });
  assert.equal(worker.globalConcurrency, 2);
  worker.start();

  await waitFor(() => f.studio.state.calls.flatLay.length === 2, 'two concurrent flat submissions');
  await pause(80);
  assert.equal(f.studio.state.calls.flatLay.length, 2);
  const items = f.store.mobileListAiPipelines(f.token).items;
  const active = items.filter(item => item.status === 'flat_running');
  assert.equal(active.length, 2);
  assert.equal(items.filter(item => item.status === 'queued').length, 2);

  await worker.close();
  await waitFor(() => f.store.mobileListAiPipelines(f.token).items
    .filter(item => item.status === 'flat_running')
    .every(item => f.store.aiPipelineHeartbeat(item.id, 'worker-two', 60000).alive === false), 'active leases released on close');
});

test('pipeline worker runs image pipelines without extraction, reuses uploaded images on redraw, retries and refunds failures', async t => {
  const f = await fixture(t);
  const uploadImage = () => f.store.mobileUploadMedia(f.token, { kind: 'image', bytes: PNG, contentType: 'image/png' });
  const first = uploadImage();
  const second = uploadImage();
  const created = f.store.mobileCreateAiPipeline(f.token, {
    imageMediaIds: [first.id, second.id], modelId: 'm-french', sceneId: 'studio',
  });
  assert.equal(created.pipeline.status, 'flat_running');
  assert.equal(created.pipeline.sourceVideoMediaId, null);
  assert.deepEqual(created.pipeline.keyframeMediaIds, [first.id, second.id]);
  assert.deepEqual(created.quota, { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 });
  const pipelineId = created.pipeline.id;
  const worker = f.createWorker();
  t.after(() => worker.close());

  assert.equal(await worker.runOnce(), true);
  let pipeline = f.store.mobileGetAiPipeline(f.token, pipelineId);
  assert.equal(pipeline.pipeline.status, 'pending_confirm');
  assert.equal(pipeline.pipeline.sourceVideoMediaId, null);
  assert.deepEqual(pipeline.pipeline.keyframeMediaIds, [first.id, second.id]);
  assert.equal(f.studio.state.calls.extract, 0, 'image mode must skip video extraction');
  assert.equal(f.studio.state.calls.aiPick, 0);
  assert.equal(f.studio.state.calls.frames.length, 0);
  assert.equal(f.studio.state.calls.flatLay.length, 1);
  assert.equal(f.studio.state.calls.flatLay[0].files, 2);
  assert.equal(f.studio.state.calls.flatLay[0].fileBytesMatch, true, 'flat submission receives the uploaded images');
  assert.equal(f.studio.state.calls.modelShot[0].files, 1);
  assert.deepEqual(pipeline.pipeline.product.mediaIds,
    [pipeline.pipeline.modelMediaId, pipeline.pipeline.flatMediaId]);
  const firstFlatId = pipeline.pipeline.flatMediaId;

  f.store.mobileRedrawAiPipeline(f.token, pipelineId, { op: 'flat' });
  assert.equal(await worker.runOnce(), true);
  pipeline = f.store.mobileGetAiPipeline(f.token, pipelineId);
  assert.equal(pipeline.pipeline.status, 'pending_confirm');
  assert.notEqual(pipeline.pipeline.flatMediaId, firstFlatId);
  assert.equal(pipeline.pipeline.sourceVideoMediaId, null);
  assert.deepEqual(pipeline.pipeline.keyframeMediaIds, [first.id, second.id]);
  assert.equal(f.studio.state.calls.extract, 0, 'flat redraw must not extract video');
  assert.equal(f.studio.state.calls.flatLay.length, 2);
  assert.equal(f.studio.state.calls.flatLay[1].files, 2, 'flat redraw reuses both original uploads');
  assert.equal(f.studio.state.calls.flatLay[1].fileBytesMatch, true);
  assert.notEqual(f.studio.state.calls.flatLay[1].requestId, f.studio.state.calls.flatLay[0].requestId);
  assert.deepEqual(pipeline.quota, { enabled: true, dailyLimit: 10, usedToday: 3, remainingToday: 7 });

  const failedImage = uploadImage();
  f.studio.state.flatStatuses.push('failed');
  const failing = f.store.mobileCreateAiPipeline(f.token, {
    imageMediaIds: [failedImage.id], modelId: 'm-french', sceneId: 'studio',
  });
  assert.equal(await worker.runOnce(), true);
  const failed = f.store.mobileGetAiPipeline(f.token, failing.pipeline.id);
  assert.equal(failed.pipeline.status, 'failed');
  assert.equal(failed.pipeline.failedStep, 'flat');
  assert.equal(failed.pipeline.errorCode, 'ai_pipeline_flat_failed');
  assert.equal(failed.pipeline.sourceVideoMediaId, null);
  assert.deepEqual(failed.pipeline.keyframeMediaIds, [failedImage.id]);
  assert.deepEqual(failed.quota, { enabled: true, dailyLimit: 10, usedToday: 3, remainingToday: 7 }, 'flat failure refunds both reservations');
  assert.equal(f.studio.state.calls.extract, 0);

  const retried = f.store.mobileRetryAiPipeline(f.token, failing.pipeline.id);
  assert.equal(retried.pipeline.status, 'queued');
  assert.equal(await worker.runOnce(), true);
  pipeline = f.store.mobileGetAiPipeline(f.token, failing.pipeline.id);
  assert.equal(pipeline.pipeline.status, 'pending_confirm');
  assert.equal(f.studio.state.calls.extract, 0, 'image retry also skips extraction');
  assert.equal(f.studio.state.calls.flatLay.at(-1).files, 1);
  assert.equal(f.studio.state.calls.flatLay.at(-1).fileBytesMatch, true);
  assert.deepEqual(pipeline.pipeline.keyframeMediaIds, [failedImage.id]);
  assert.deepEqual(pipeline.quota, { enabled: true, dailyLimit: 10, usedToday: 5, remainingToday: 5 });
});

test('pipeline worker runs video extraction, copy, draft creation, model generation and media order', async t => {
  const f = await fixture(t);
  const pipelineId = await f.createPipeline();
  const worker = f.createWorker();
  assert.equal(worker.enabled, true);
  assert.equal(await worker.runOnce(), true);
  assert.equal(await worker.runOnce(), false);

  const pipeline = f.store.mobileGetAiPipeline(f.token, pipelineId);
  assert.equal(pipeline.pipeline.status, 'pending_confirm');
  assert.equal(pipeline.pipeline.awaitingConfirm, true);
  assert.equal(pipeline.pipeline.keyframeMediaIds.length, 3);
  assert.equal(pipeline.pipeline.failedStep, null);
  assert.equal(pipeline.pipeline.errorCode, null);
  assert.equal(pipeline.pipeline.activeOp, null);
  assert.deepEqual(pipeline.quota, { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 });
  assert.match(pipeline.pipeline.flatMediaId, /^[0-9a-f-]{36}$/);
  assert.match(pipeline.pipeline.modelMediaId, /^[0-9a-f-]{36}$/);
  assert.notEqual(pipeline.pipeline.flatMediaId, pipeline.pipeline.modelMediaId);
  assert.equal(pipeline.pipeline.generatedName, '法式收腰连衣裙');
  assert.equal(pipeline.pipeline.generatedDescription, '垂感显瘦 #法式 #连衣裙 #通勤');
  assert.deepEqual(pipeline.pipeline.generatedTags, ['法式', '连衣裙', '通勤']);
  assert.equal(pipeline.pipeline.categoryId, f.category.id);
  assert.equal(pipeline.pipeline.categoryConfidence, 0.82);
  assert.equal(pipeline.pipeline.product.archived, true);
  assert.equal(pipeline.pipeline.product.name, '法式收腰连衣裙');
  assert.equal(pipeline.pipeline.product.description, '垂感显瘦 #法式 #连衣裙 #通勤');
  assert.equal(pipeline.pipeline.product.categoryId, f.category.id);
  assert.deepEqual(pipeline.pipeline.product.mediaIds,
    [pipeline.pipeline.modelMediaId, pipeline.pipeline.flatMediaId]);

  assert.equal(f.studio.state.calls.extract, 1);
  assert.equal(f.studio.state.calls.aiPick, 1);
  assert.equal(f.studio.state.calls.frames.length, 3);
  assert.ok(f.studio.state.calls.frames.every(item => item.variant === 'card'));
  assert.equal(f.studio.state.calls.flatLay.length, 1);
  assert.equal(f.studio.state.calls.flatLay[0].pipelineKeyframes, '1');
  assert.equal(f.studio.state.calls.flatLay[0].files, 3);
  assert.match(f.studio.state.calls.flatLay[0].requestId, /^pl-flat-[0-9a-f]{40}$/);
  assert.equal(f.studio.state.calls.garment.length, 1);
  assert.equal(f.studio.state.calls.garment[0].merchantId, f.merchant.id);
  assert.deepEqual(f.studio.state.calls.garment[0].categories, [{ id: f.category.id, name: '连衣裙' }]);
  assert.equal(f.studio.state.calls.modelShot.length, 1);
  assert.equal(f.studio.state.calls.modelShot[0].modelId, 'm-french');
  assert.equal(f.studio.state.calls.modelShot[0].sceneId, 'studio');
  assert.equal(f.studio.state.calls.modelShot[0].excludePoseId, null);
  assert.equal(f.studio.state.calls.modelShot[0].files, 1);
  assert.match(f.studio.state.calls.modelShot[0].requestId, /^pl-model-[0-9a-f]{40}$/);
  assert.equal(pipeline.pipeline.poseId, f.studio.state.calls.modelShot[0].poseId);
  assert.equal(pipeline.pipeline.activePoseId, null);
  assert.equal(f.studio.state.calls.jobImage.length, 2);
  assert.ok(f.studio.state.calls.jobImage.every(item => item.variant === 'card'));
});

test('pipeline worker falls back to evenly sampled frames when AI pick fails', async t => {
  const f = await fixture(t, { pickFails: true });
  const pipelineId = await f.createPipeline();
  const worker = f.createWorker();
  assert.equal(await worker.runOnce(), true);
  const pipeline = f.store.mobileGetAiPipeline(f.token, pipelineId).pipeline;
  assert.equal(pipeline.status, 'pending_confirm');
  assert.equal(pipeline.keyframeMediaIds.length, 3);
  assert.equal(f.studio.state.calls.aiPick, 1);
  assert.equal(f.studio.state.calls.frames.length, 3);
  assert.equal(f.studio.state.calls.flatLay[0].files, 3);
});

test('pipeline worker refunds both reservations on flat failure and retries with copy fallback', async t => {
  const f = await fixture(t, { flatStatuses: ['failed'], failCopy: true });
  const pipelineId = await f.createPipeline();
  const worker = f.createWorker();
  assert.equal(await worker.runOnce(), true);
  let pipeline = f.store.mobileGetAiPipeline(f.token, pipelineId);
  assert.equal(pipeline.pipeline.status, 'failed');
  assert.equal(pipeline.pipeline.failedStep, 'flat');
  assert.equal(pipeline.pipeline.errorCode, 'ai_pipeline_flat_failed');
  assert.match(pipeline.pipeline.errorMessage, /平拍图生成失败/);
  assert.equal(pipeline.pipeline.draftProductId, null);
  assert.equal(pipeline.pipeline.product, null);
  assert.deepEqual(pipeline.quota, { enabled: true, dailyLimit: 10, usedToday: 0, remainingToday: 10 });
  assert.equal(f.store.aiPipelineHeartbeat(pipelineId, 'worker-test', 60000).alive, false);

  const retried = f.store.mobileRetryAiPipeline(f.token, pipelineId);
  assert.equal(retried.pipeline.status, 'queued');
  assert.deepEqual(retried.quota, { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 });
  assert.equal(await worker.runOnce(), true);
  pipeline = f.store.mobileGetAiPipeline(f.token, pipelineId);
  assert.equal(pipeline.pipeline.status, 'pending_confirm');
  assert.equal(pipeline.pipeline.generatedName, 'AI 上新款');
  assert.equal(pipeline.pipeline.generatedDescription, '');
  assert.deepEqual(pipeline.pipeline.generatedTags, []);
  assert.equal(pipeline.pipeline.categoryId, null);
  assert.equal(pipeline.pipeline.product.name, 'AI 上新款');
  assert.equal(pipeline.pipeline.product.description, '');
  assert.equal(pipeline.pipeline.product.categoryId, '');
  assert.deepEqual(pipeline.pipeline.product.mediaIds,
    [pipeline.pipeline.modelMediaId, pipeline.pipeline.flatMediaId]);
  assert.equal(f.studio.state.calls.flatLay.length, 2);
  assert.notEqual(f.studio.state.calls.flatLay[0].requestId, f.studio.state.calls.flatLay[1].requestId);
  assert.deepEqual(pipeline.quota, { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 });
});

test('pipeline worker resumes persisted Studio job and times out lost steps with refunds', async t => {
  const f = await fixture(t);
  const resumeId = await f.createPipeline();
  const seedKeyframe = f.store.aiPipelineImportImage(f.merchant.id, { bytes: PNG, contentType: 'image/png' });
  const seededJob = job('e');
  f.studio.seedJob('flat', seededJob, 'succeeded');
  f.store.aiPipelineClaimNext('seed-worker', 60000);
  f.store.aiPipelineUpdate(resumeId, 'seed-worker', {
    keyframeMediaIds: [seedKeyframe.id], status: 'flat_running',
  });
  f.store.aiPipelineAttachJob(resumeId, 'seed-worker', 'flat', seededJob);
  f.store.aiPipelineReleaseLease(resumeId, 'seed-worker');
  const resumeWorker = f.createWorker();
  assert.equal(await resumeWorker.runOnce(), true);
  const resumed = f.store.mobileGetAiPipeline(f.token, resumeId);
  assert.equal(resumed.pipeline.status, 'pending_confirm');
  assert.equal(f.studio.state.calls.flatLay.length, 0);
  assert.equal(f.studio.state.calls.frames.length, 0);

  const timeoutId = await f.createPipeline();
  const timeoutKeyframe = f.store.aiPipelineImportImage(f.merchant.id, { bytes: PNG, contentType: 'image/png' });
  const timeoutJob = job('d');
  f.studio.seedJob('flat', timeoutJob, 'running');
  f.store.aiPipelineClaimNext('seed-worker', 60000);
  f.store.aiPipelineUpdate(timeoutId, 'seed-worker', {
    keyframeMediaIds: [timeoutKeyframe.id], status: 'flat_running',
  });
  f.store.aiPipelineAttachJob(timeoutId, 'seed-worker', 'flat', timeoutJob);
  f.store.aiPipelineReleaseLease(timeoutId, 'seed-worker');
  f.advance(600001);
  const timeoutWorker = f.createWorker({ workerId: 'timeout-worker', stepTimeoutMs: 600000 });
  assert.equal(await timeoutWorker.runOnce(), true);
  const timedOut = f.store.mobileGetAiPipeline(f.token, timeoutId);
  assert.equal(timedOut.pipeline.status, 'failed');
  assert.equal(timedOut.pipeline.failedStep, 'flat');
  assert.equal(timedOut.pipeline.errorCode, 'ai_pipeline_flat_timeout');
  assert.match(timedOut.pipeline.errorMessage, /超时/);
  assert.deepEqual(timedOut.quota, { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 });
});

test('initial model failure is partial with refund; redraw failures keep images and redraws replace only the chosen image', async t => {
  const f = await fixture(t, { modelStatuses: ['failed'] });
  const partialId = await f.createPipeline();
  const worker = f.createWorker();
  assert.equal(await worker.runOnce(), true);
  let partial = f.store.mobileGetAiPipeline(f.token, partialId);
  assert.equal(partial.pipeline.status, 'partial_failed');
  assert.equal(partial.pipeline.failedStep, 'model');
  assert.equal(partial.pipeline.errorCode, 'ai_pipeline_model_failed');
  assert.equal(partial.pipeline.modelMediaId, null);
  assert.equal(partial.pipeline.poseId, null);
  assert.equal(partial.pipeline.awaitingConfirm, true);
  assert.deepEqual(partial.pipeline.product.mediaIds, [partial.pipeline.flatMediaId]);
  assert.deepEqual(partial.quota, { enabled: true, dailyLimit: 10, usedToday: 1, remainingToday: 9 });

  const partialFlat = partial.pipeline.flatMediaId;
  f.studio.state.modelStatuses.push('succeeded');
  f.store.mobileRedrawAiPipeline(f.token, partialId, { op: 'model', modelId: 'm-minimal', sceneId: 'street' });
  assert.equal(await worker.runOnce(), true);
  partial = f.store.mobileGetAiPipeline(f.token, partialId);
  assert.equal(partial.pipeline.status, 'pending_confirm');
  assert.equal(partial.pipeline.modelId, 'm-minimal');
  assert.equal(partial.pipeline.sceneId, 'street');
  assert.equal(f.studio.state.calls.modelShot[1].excludePoseId, null);
  assert.equal(partial.pipeline.poseId, f.studio.state.calls.modelShot[1].poseId);
  assert.equal(partial.pipeline.activePoseId, null);
  assert.equal(partial.pipeline.failedStep, null);
  assert.equal(partial.pipeline.activeOp, null);
  assert.equal(partial.pipeline.flatMediaId, partialFlat);
  assert.equal(partial.pipeline.product.name, '法式收腰连衣裙');
  assert.deepEqual(partial.pipeline.product.mediaIds,
    [partial.pipeline.modelMediaId, partialFlat]);
  assert.deepEqual(partial.quota, { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 });

  const oldModel = partial.pipeline.modelMediaId;
  const oldPose = partial.pipeline.poseId;
  f.studio.state.modelStatuses.push('failed', 'succeeded');
  f.store.mobileRedrawAiPipeline(f.token, partialId, { op: 'model', modelId: 'm-french', sceneId: 'interior' });
  assert.equal(await worker.runOnce(), true);
  let redraw = f.store.mobileGetAiPipeline(f.token, partialId);
  assert.equal(f.studio.state.calls.modelShot[2].excludePoseId, oldPose);
  assert.equal(redraw.pipeline.status, 'pending_confirm');
  assert.equal(redraw.pipeline.modelId, 'm-minimal');
  assert.equal(redraw.pipeline.sceneId, 'street');
  assert.equal(redraw.pipeline.modelMediaId, oldModel);
  assert.equal(redraw.pipeline.poseId, oldPose);
  assert.equal(redraw.pipeline.activePoseId, f.studio.state.calls.modelShot[2].poseId);
  assert.equal(redraw.pipeline.activeOp, 'model');
  assert.equal(redraw.pipeline.activeOpStatus, 'failed');
  assert.match(redraw.pipeline.activeError, /模特图重绘失败，已退还 1 次额度/);
  assert.deepEqual(redraw.pipeline.product.mediaIds, [oldModel, partialFlat]);
  assert.deepEqual(redraw.quota, { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 });

  f.store.mobileRedrawAiPipeline(f.token, partialId, { op: 'model', modelId: 'm-french', sceneId: 'interior' });
  assert.equal(await worker.runOnce(), true);
  redraw = f.store.mobileGetAiPipeline(f.token, partialId);
  assert.equal(f.studio.state.calls.modelShot[3].excludePoseId, oldPose);
  assert.equal(redraw.pipeline.status, 'pending_confirm');
  assert.equal(redraw.pipeline.modelId, 'm-french');
  assert.equal(redraw.pipeline.sceneId, 'interior');
  assert.equal(redraw.pipeline.poseId, f.studio.state.calls.modelShot[3].poseId);
  assert.notEqual(redraw.pipeline.poseId, oldPose);
  assert.equal(redraw.pipeline.activePoseId, null);
  assert.notEqual(redraw.pipeline.modelMediaId, oldModel);
  assert.equal(redraw.pipeline.flatMediaId, partialFlat);
  assert.equal(redraw.pipeline.activeOp, null);
  assert.equal(redraw.pipeline.activeOpStatus, null);
  assert.equal(redraw.pipeline.activeError, null);
  assert.deepEqual(redraw.pipeline.product.mediaIds,
    [redraw.pipeline.modelMediaId, partialFlat]);

  const modelBeforeFlatRedraw = redraw.pipeline.modelMediaId;
  const poseBeforeFlatRedraw = redraw.pipeline.poseId;
  f.store.mobileRedrawAiPipeline(f.token, partialId, { op: 'flat' });
  assert.equal(await worker.runOnce(), true);
  const flatRedraw = f.store.mobileGetAiPipeline(f.token, partialId);
  assert.equal(flatRedraw.pipeline.status, 'pending_confirm');
  assert.equal(flatRedraw.pipeline.modelMediaId, modelBeforeFlatRedraw);
  assert.equal(flatRedraw.pipeline.poseId, poseBeforeFlatRedraw);
  assert.equal(flatRedraw.pipeline.activePoseId, null);
  assert.notEqual(flatRedraw.pipeline.flatMediaId, partialFlat);
  assert.equal(flatRedraw.pipeline.activeOp, null);
  assert.deepEqual(flatRedraw.pipeline.product.mediaIds,
    [modelBeforeFlatRedraw, flatRedraw.pipeline.flatMediaId]);
  assert.deepEqual(flatRedraw.quota, { enabled: true, dailyLimit: 10, usedToday: 4, remainingToday: 6 });
});

test('pipeline worker retry preserves recorded poseId as excludePoseId and redraw defaults scene to studio', async t => {
  const f = await fixture(t);
  const image = f.store.mobileUploadMedia(f.token, { kind: 'image', bytes: PNG, contentType: 'image/png' });
  const created = f.store.mobileCreateAiPipeline(f.token, { imageMediaIds: [image.id], modelId: 'm-french' });
  const pipelineId = created.pipeline.id;
  const worker = f.createWorker();
  t.after(() => worker.close());

  f.store.aiPipelineClaimNext('worker-retry-seed', 60000);
  f.store.aiPipelineUpdate(pipelineId, 'worker-retry-seed', {
    status: 'failed', failedStep: 'flat', errorCode: 'flat_failed', errorMessage: '失败', sceneId: 'street', poseId: 'pose-legacy',
  });
  f.store.aiPipelineReleaseLease(pipelineId, 'worker-retry-seed');
  const retried = f.store.mobileRetryAiPipeline(f.token, pipelineId);
  assert.equal(retried.pipeline.poseId, 'pose-legacy');
  assert.equal(retried.pipeline.sceneId, 'street');

  assert.equal(await worker.runOnce(), true);
  let pipeline = f.store.mobileGetAiPipeline(f.token, pipelineId).pipeline;
  assert.equal(pipeline.status, 'pending_confirm');
  assert.equal(f.studio.state.calls.modelShot.length, 1);
  assert.equal(f.studio.state.calls.modelShot[0].excludePoseId, 'pose-legacy');
  assert.equal(f.studio.state.calls.modelShot[0].sceneId, 'street');
  assert.equal(pipeline.poseId, f.studio.state.calls.modelShot[0].poseId);
  assert.notEqual(pipeline.poseId, 'pose-legacy');

  const oldPose = pipeline.poseId;
  f.store.mobileRedrawAiPipeline(f.token, pipelineId, { op: 'model' });
  assert.equal(await worker.runOnce(), true);
  pipeline = f.store.mobileGetAiPipeline(f.token, pipelineId).pipeline;
  assert.equal(pipeline.status, 'pending_confirm');
  assert.equal(f.studio.state.calls.modelShot.length, 2);
  assert.equal(f.studio.state.calls.modelShot[1].excludePoseId, oldPose);
  assert.equal(f.studio.state.calls.modelShot[1].sceneId, 'studio');
  assert.equal(pipeline.sceneId, 'studio');
  assert.equal(pipeline.poseId, f.studio.state.calls.modelShot[1].poseId);
  assert.notEqual(pipeline.poseId, oldPose);
  assert.equal(pipeline.activePoseId, null);
});
