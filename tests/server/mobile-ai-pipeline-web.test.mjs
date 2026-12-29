import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

const source = (await readFile(new URL('../../src/mobile-web/app.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\r?$/gm, '')
  .replace(/\nstart\(\);\s*$/, '\n');

function emptyElement() {
  return {
    hidden: false, style: {}, dataset: {}, innerHTML: '',
    addEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    appendChild() {},
  };
}

function fixture({ requestAi = async () => { throw new Error('unexpected requestAi'); } } = {}) {
  const element = emptyElement();
  const storage = new Map();
  const timers = { next: 0, set: [], cleared: [] };
  const calls = [];
  const document = {
    querySelector() { return element; },
    addEventListener() {},
    body: { style: {} },
    activeElement: null,
    visibilityState: 'visible',
  };
  const context = createContext({
    document,
    window: { addEventListener() {}, scrollTo() {} },
    navigator: { onLine: true },
    location: { origin: 'http://127.0.0.1', search: '' },
    history: { replaceState() {} },
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storage.set(key, String(value)); },
      removeItem(key) { storage.delete(key); },
    },
    sessionStorage: {
      getItem() { return null; },
      setItem() {},
      removeItem() {},
    },
    setTimeout: callback => { timers.set.push(callback); timers.next += 1; return timers.next; },
    clearTimeout: id => { timers.cleared.push(id); },
    requestAnimationFrame() {},
    DOMException,
    URLSearchParams,
    FormData: class {},
    AbortController,
    MobileApi: class {
      constructor(onUnauthorized) { this.onUnauthorized = onUnauthorized; this.generation = 0; }
      reset() {}
      request() { return Promise.reject(new Error('unexpected request')); }
      requestAi(path, options = {}) { calls.push({ path, method: options.method || 'GET', body: options.body }); return requestAi(path, options); }
    },
    UploadQueue: class { constructor() { this.items = []; this.limit = 0; this.ready = true; } dispose() {} },
    mediaUrl: id => '/api/mobile/media/' + id,
    openImageCrop: async () => null,
    isVideoFile: () => false,
    videoFileError: () => '',
    videoPlayerHtml: () => '',
    bindMagVideos: () => {},
    VisitorPreview: class { close() {} },
  });
  const hookNames = [
    'state', 'productsToolbarHtml', 'newProductMenuSheet', 'pipelineTopSectionsHtml', 'aiPipelineDetailSheet',
    'loadAiPipelines', 'updatePipelineLocal', 'ensurePipelineOptions', 'readPipelineSelection',
    'aiPipelineFormReady', 'aiPipelineSheet', 'pipelineModelPickerHtml',
  ];
  const injected = `\nglobalThis.hooks={${hookNames.join(',')}};`;
  runInContext(source + injected, context, { timeout: 2000 });
  const hooks = context.hooks;
  hooks.state.merchant = { id: 'M1' };
  hooks.state.screen = 'products';
  hooks.state.active = 'products';
  return { hooks, storage, timers, calls };
}

const basePipeline = (overrides = {}) => ({
  id: 'p-1',
  status: 'pending_confirm',
  sourceVideoMediaId: 'video-1',
  keyframeMediaIds: ['kf-1', 'kf-2', 'kf-3'],
  draftProductId: 'product-draft',
  modelId: 'm-french',
  sceneId: 's-studio',
  flatMediaId: 'flat-1',
  modelMediaId: 'model-1',
  generatedName: '法式收腰连衣裙',
  generatedDescription: '垂感显瘦 #法式 #连衣裙',
  generatedTags: ['法式', '连衣裙'],
  categoryId: 'cat-1',
  categoryConfidence: 0.82,
  failedStep: null,
  errorCode: null,
  errorMessage: null,
  activeOp: null,
  activeOpStatus: null,
  activeModelId: null,
  activeSceneId: null,
  activeError: null,
  awaitingConfirm: true,
  createdAt: '2026-12-28T08:00:00.000Z',
  updatedAt: '2026-12-28T08:00:00.000Z',
  product: {
    id: 'product-draft',
    name: '法式收腰连衣裙',
    description: '垂感显瘦 #法式 #连衣裙',
    categoryId: 'cat-1',
    mediaIds: ['model-1', 'flat-1'],
    archived: true,
  },
  ...overrides,
});

test('list toolbar has no permanent AI banner and new product sheet offers AI pipeline and manual add', () => {
  const { hooks } = fixture();
  const { state } = hooks;
  state.aiQuota = { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 };
  const toolbar = hooks.productsToolbarHtml();
  assert.ok(toolbar.includes('data-action="new-product"'));
  assert.ok(!toolbar.includes('data-ai-pipeline-entry'));
  assert.ok(!toolbar.includes('ai-pipeline-entry'));
  assert.ok(!toolbar.includes('AI 一键上新'));
  assert.ok(!toolbar.includes('上传视频'));

  state.sheet = 'new-product-menu';
  const sheet = hooks.newProductMenuSheet();
  assert.ok(sheet.includes('data-sheet="new-product-menu"'));
  assert.ok(sheet.includes('新增款式'));
  assert.ok(sheet.includes('data-action="new-product-ai"'));
  assert.ok(sheet.includes('AI 一键上新'));
  assert.ok(sheet.includes('上传视频，后台自动生成平拍图、模特图和文案'));
  assert.ok(sheet.includes('今日剩余 8/10 次'));
  assert.ok(sheet.includes('data-action="new-product-manual"'));
  assert.ok(sheet.includes('手动新增款式'));
  assert.ok(sheet.includes('自行上传图片与填写信息'));
  assert.ok(!sheet.includes('is-warn'));

  state.aiQuota = { enabled: true, dailyLimit: 10, usedToday: 10, remainingToday: 0 };
  assert.ok(hooks.newProductMenuSheet().includes('is-warn'));
  state.aiQuota = { enabled: false, dailyLimit: 0, usedToday: 0, remainingToday: 0 };
  assert.ok(hooks.newProductMenuSheet().includes('暂未开通'));
});

test('AI pipeline top sections render only active, failed and awaiting drafts', () => {
  const { hooks } = fixture();
  const { state } = hooks;
  assert.equal(hooks.pipelineTopSectionsHtml(), '', 'no sections without active, failed or awaiting tasks');
  state.aiPipelines = [
    basePipeline({ id: 'p-active', status: 'extracting', awaitingConfirm: false, product: null, draftProductId: null, flatMediaId: null, modelMediaId: null }),
    basePipeline({ id: 'p-failed', status: 'failed', awaitingConfirm: false, product: null, draftProductId: null, flatMediaId: null, modelMediaId: null, errorMessage: '平拍图生成失败，已退还 2 次额度，请重试。' }),
    basePipeline({ id: 'p-awaiting' }),
    basePipeline({
      id: 'p-partial', status: 'partial_failed', modelMediaId: null,
      errorMessage: '模特图生成失败，已退还 1 次额度，可重绘模特图。',
      product: { id: 'product-partial', name: '针织开衫', description: '', categoryId: null, mediaIds: ['flat-1'], archived: true },
      draftProductId: 'product-partial',
    }),
    basePipeline({ id: 'p-published', awaitingConfirm: false, product: { id: 'product-live', name: '已上架款式', categoryId: 'cat-1', mediaIds: ['model-1'], archived: false }, draftProductId: 'product-live' }),
  ];
  state.categories = [{ id: 'cat-1', name: '连衣裙' }];

  const html = hooks.pipelineTopSectionsHtml();
  assert.ok(html.includes('data-ai-pipeline-section="active"'));
  assert.ok(html.includes('data-ai-pipeline-section="awaiting"'));
  assert.ok(html.includes('AI 上新任务'));
  assert.ok(html.includes('待确认上架'));
  assert.ok(html.includes('抽帧中'));
  assert.ok(html.includes('生成失败'));
  assert.ok(html.includes('data-pipeline-retry="p-failed"'));
  assert.ok(html.includes('平拍图生成失败，已退还 2 次额度，请重试。'));
  assert.ok(html.includes('法式收腰连衣裙'));
  assert.ok(html.includes('data-pipeline-open="p-awaiting"'));
  assert.ok(html.includes('data-pipeline-edit-product="p-awaiting"'));
  assert.ok(html.includes('data-pipeline-publish="p-awaiting"'));
  assert.ok(html.includes('连衣裙 · 草稿未上架'));
  assert.ok(html.includes('针织开衫'));
  assert.ok(html.includes('模特图待重绘'));
  assert.ok(!html.includes('已上架款式'), 'published drafts must leave the awaiting section');
  assert.ok(!html.includes('data-ai-pipeline-card="p-published"'));

  state.aiPipelines = [basePipeline({ activeOp: 'flat', activeOpStatus: 'running' })];
  const redrawing = hooks.pipelineTopSectionsHtml();
  assert.ok(redrawing.includes('正在重绘平拍图…'));
  assert.ok(redrawing.includes('重绘中'));
  assert.ok(redrawing.includes('data-pipeline-publish="p-1" disabled'));
  state.aiPipelines = [basePipeline({ activeOp: 'model', activeOpStatus: 'failed', activeError: '模特图重绘失败，已退还 1 次额度。' })];
  const redrawFailed = hooks.pipelineTopSectionsHtml();
  assert.ok(redrawFailed.includes('重绘失败'));
  assert.ok(redrawFailed.includes('模特图重绘失败，已退还 1 次额度。'));

  state.archived = true;
  assert.equal(hooks.pipelineTopSectionsHtml(), '');
  state.archived = false;
  state.aiPipelines = [basePipeline({ awaitingConfirm: false, product: { id: 'product-live', name: '已上架款式', categoryId: 'cat-1', mediaIds: ['model-1'], archived: false }, draftProductId: 'product-live' })];
  assert.equal(hooks.pipelineTopSectionsHtml(), '', 'published drafts must not keep top sections visible');
});

test('pipeline detail sheet renders draft fields, previews order, model/scene switching and redraw controls', () => {
  const { hooks } = fixture();
  const { state } = hooks;
  state.screen = 'products';
  state.sheet = 'ai-pipeline-detail';
  state.categories = [{ id: 'cat-1', name: '连衣裙' }];
  state.aiQuota = { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 };
  state.pipelineOptions = {
    status: 'ready', error: '',
    models: [{ id: 'm-french', name: '法式温柔', imageUrl: '/api/m/ai/model-options/models/m-french/image?v=a1b2c3d4e5f60718' }],
    scenes: [{ id: 's-studio', name: '室内景' }],
    defaultModelId: 'm-french', defaultSceneId: 's-studio',
  };
  state.aiPipelines = [basePipeline()];
  state.aiPipelineDetailId = 'p-1';
  state.aiPipelineDetail = { modelId: 'm-french', sceneId: 's-studio', busyOp: '', error: '' };
  const sheet = hooks.aiPipelineDetailSheet();
  assert.ok(sheet.includes('AI 上新草稿'));
  assert.ok(sheet.includes('待确认上架'));
  assert.ok(sheet.includes('草稿已生成并保持下架，请确认后上架。'));
  assert.ok(sheet.includes('法式收腰连衣裙'));
  assert.ok(sheet.includes('连衣裙'));
  assert.ok(sheet.includes('垂感显瘦 #法式 #连衣裙'));
  assert.ok(sheet.includes('模特图（封面）'));
  assert.ok(sheet.includes('平拍图'));
  assert.ok(sheet.indexOf('model-1') < sheet.indexOf('flat-1'), 'model image stays first');
  assert.ok(sheet.includes('data-pipeline-detail-model="m-french"'));
  assert.ok(sheet.includes('data-pipeline-detail-scene="s-studio"'));
  assert.ok(sheet.includes('data-pipeline-redraw="flat" data-pipeline-id="p-1"'));
  assert.ok(sheet.includes('data-pipeline-redraw="model" data-pipeline-id="p-1"'));
  assert.ok(sheet.includes('data-pipeline-publish="p-1"'));
  assert.ok(sheet.includes('data-pipeline-edit-product="p-1"'));
  assert.ok(sheet.includes('确认上架'));

  state.aiPipelines = [basePipeline({
    id: 'p-1', status: 'partial_failed', modelMediaId: null,
    errorMessage: '模特图生成失败，已退还 1 次额度，可重绘模特图。',
  })];
  const partial = hooks.aiPipelineDetailSheet();
  assert.ok(partial.includes('模特图生成失败，已退还 1 次额度，可重绘模特图。'));
  assert.ok(partial.includes('模特图待重绘'));
  assert.ok(partial.indexOf('flat-1') >= 0);

  state.aiPipelines = [basePipeline({ activeOp: 'model', activeOpStatus: 'running', activeModelId: 'm-french', activeSceneId: 's-studio' })];
  const running = hooks.aiPipelineDetailSheet();
  assert.ok(running.includes('正在重绘模特图…'));
  assert.ok(running.includes('data-pipeline-publish="p-1" disabled'));
  assert.ok(running.includes('data-pipeline-redraw="flat" data-pipeline-id="p-1" disabled'));

  state.aiPipelines = [basePipeline({ activeOp: 'flat', activeOpStatus: 'failed', activeError: '平拍图重绘失败，已退还 1 次额度。' })];
  const failed = hooks.aiPipelineDetailSheet();
  assert.ok(failed.includes('平拍图重绘失败，已退还 1 次额度。'));
  assert.ok(failed.includes('重绘失败'));
});

test('loadAiPipelines applies quota, schedules polling only while work is active and resumes persisted jobs', async () => {
  let active = true;
  const responses = [];
  const { hooks, calls, timers } = fixture({
    requestAi: async path => {
      if (path === '/pipelines') {
        const status = active ? 'model_running' : 'pending_confirm';
        return {
          items: [basePipeline({ id: 'p-resume', status, awaitingConfirm: !active, flatStudioJobId: 'internal-hidden' })],
          quota: { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 },
        };
      }
      throw new Error('unexpected path ' + path);
    },
  });
  await hooks.loadAiPipelines();
  assert.equal(calls[0].path, '/pipelines');
  assert.equal(calls[0].method, 'GET');
  assert.equal(hooks.state.aiPipelines.length, 1);
  assert.equal(hooks.state.aiPipelines[0].status, 'model_running');
  assert.deepEqual(JSON.parse(JSON.stringify(hooks.state.aiQuota)), { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 });
  assert.notEqual(hooks.state.pipelinePollTimer, null, 'active job should schedule polling');
  assert.equal(timers.set.length, 1);

  active = false;
  hooks.updatePipelineLocal(basePipeline({ id: 'p-resume', status: 'pending_confirm', awaitingConfirm: true }));
  assert.equal(hooks.state.aiPipelines[0].status, 'pending_confirm');
  assert.equal(hooks.state.pipelinePollTimer, null, 'idle job should stop polling');
  assert.equal(timers.cleared.length, 1);
});

test('pipeline model options restore the last selected model/scene when valid and fall back to defaults', async () => {
  const { hooks, storage } = fixture({
    requestAi: async path => {
      if (path === '/model-options') {
        return {
          models: [
            { id: 'm-french', name: '法式温柔', imageUrl: '/api/m/ai/model-options/models/m-french/image?v=a1b2c3d4e5f60718' },
            { id: 'm-minimal', name: '极简高冷', imageUrl: '/api/m/ai/model-options/models/m-minimal/image?v=0011223344556677' },
          ],
          scenes: [{ id: 's-studio', name: '室内景' }, { id: 's-street', name: '街拍' }],
          defaultModelId: 'm-french', defaultSceneId: 's-studio',
        };
      }
      throw new Error('unexpected path ' + path);
    },
  });
  storage.set('card-mobile-ai-pipeline-selection', JSON.stringify({ modelId: 'm-minimal', sceneId: 's-street' }));
  hooks.state.aiPipeline = { modelId: '', sceneId: '', submitting: false, error: '' };
  await hooks.ensurePipelineOptions();
  assert.equal(hooks.state.pipelineOptions.status, 'ready');
  assert.equal(hooks.state.aiPipeline.modelId, 'm-minimal');
  assert.equal(hooks.state.aiPipeline.sceneId, 's-street');

  storage.set('card-mobile-ai-pipeline-selection', JSON.stringify({ modelId: 'missing', sceneId: 'missing' }));
  hooks.state.pipelineOptions = { status: 'idle', error: '', models: [], scenes: [], defaultModelId: '', defaultSceneId: '' };
  hooks.state.aiPipeline = { modelId: '', sceneId: '', submitting: false, error: '' };
  await hooks.ensurePipelineOptions();
  assert.equal(hooks.state.aiPipeline.modelId, 'm-french');
  assert.equal(hooks.state.aiPipeline.sceneId, 's-studio');
});

test('AI pipeline frontend wires create, poll, detail, edit, publish, redraw and retry against the BFF', async () => {
  const source = await readFile(new URL('../../src/mobile-web/app.js', import.meta.url), 'utf8');
  for (const token of [
    "api.requestAi('/pipelines'",
    "const value = await api.requestAi('/pipelines', {",
    "sourceVideoMediaId: video.mediaId, modelId: pipeline.modelId, sceneId: pipeline.sceneId",
    "'/pipelines/' + encodeURIComponent(id) + '/retry', { method: 'POST' }",
    "'/pipelines/' + encodeURIComponent(id) + '/redraw', { method: 'POST', body }",
    "op === 'flat' ? { op: 'flat' } : { op: 'model', modelId: detail.modelId, sceneId: detail.sceneId }",
    "api.request('/products/' + encodeURIComponent(productId) + '/status', { method: 'PATCH', body: { archived: false } })",
    'await Promise.all([loadAiPipelines(), loadProducts()])',
    'const AI_PIPELINE_SELECTION_KEY',
    'schedulePipelinePolling',
    'pipelineNeedsPolling',
    "if (action === 'new-product') { openNewProductMenu(); return; }",
    "if (action === 'new-product-ai') { openAiPipelineSheet(); return; }",
    "if (action === 'new-product-manual') { forceCloseSheet({ restoreFocus: false }); await editProduct(); return; }",
    'data-action="new-product-ai"',
    'data-action="new-product-manual"',
    '上传视频，后台自动生成平拍图、模特图和文案',
    '自行上传图片与填写信息',
  ]) assert.ok(source.includes(token), 'app.js missing ' + token);
  assert.ok(!source.includes('data-ai-pipeline-entry'), 'permanent list banner must be removed');
  assert.ok(!source.includes('ai-pipeline-open'), 'old banner action must be removed');
  assert.ok(!source.includes('不超过 20 MB'), 'old 20 MB video limit must be removed');
  assert.ok(!source.includes('20 * 1024 * 1024'), 'old 20 MiB validation must be removed');
  assert.ok(source.includes('不超过 18 MB'));
  assert.ok(source.includes('18 * 1024 * 1024'));
});
