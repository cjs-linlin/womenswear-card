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
    'state', 'productsToolbarHtml', 'newAiWizardState', 'aiTypeCardsHtml', 'aiFlatSheetParts', 'setAiType',
    'pipelineTopSectionsHtml', 'aiPipelineDetailSheet',
    'loadAiPipelines', 'updatePipelineLocal', 'ensurePipelineOptions', 'readPipelineSelection',
    'aiPipelineFormReady', 'pipelineModelPickerHtml', 'submitAiPipeline', 'initAiPipelineDraft', 'resetAiPipelineDraft',
    'patchAiPipelineMode', 'aiSetPipelineParts',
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

test('list keeps direct + 新增 without AI banner and AI wizard set tab hosts the video pipeline for new drafts only', () => {
  const { hooks } = fixture();
  const { state } = hooks;
  state.aiQuota = { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 };
  const toolbar = hooks.productsToolbarHtml();
  assert.ok(toolbar.includes('data-action="new-product"'));
  assert.ok(!toolbar.includes('data-ai-pipeline-entry'));
  assert.ok(!toolbar.includes('ai-pipeline-entry'));
  assert.ok(!toolbar.includes('AI 一键上新'));
  assert.ok(!toolbar.includes('上传视频'));

  state.sheet = 'ai-flat';
  state.draft = { name: '', description: '', categoryId: null, mediaIds: [] };
  state.ai = hooks.newAiWizardState();
  const newCards = hooks.aiTypeCardsHtml(state.ai);
  assert.ok(newCards.includes('data-ai-type="set" aria-pressed="false"'));
  assert.ok(newCards.includes('<span>套图</span><small>图片/视频一键上新</small>'));
  assert.ok(!newCards.includes('敬请期待'));
  assert.ok(!newCards.match(/data-ai-type="set"[^>]*aria-disabled="true"/));

  state.draft = { id: 'product-1', name: '已有款式' };
  const editCards = hooks.aiTypeCardsHtml(state.ai);
  assert.ok(editCards.includes('<span>套图</span><small>仅新建款式可用</small>'));
  assert.ok(editCards.match(/data-ai-type="set"[^>]*disabled/));
  assert.ok(editCards.match(/data-ai-type="set"[^>]*aria-disabled="true"/));
  hooks.setAiType('set');
  assert.equal(state.ai.type, 'flat', 'edit mode must not switch to the set tab');

  state.draft = { name: '', description: '', categoryId: null, mediaIds: [] };
  state.ai.type = 'set';
  state.pipelineOptions = {
    status: 'ready', error: '',
    models: [
      { id: 'm-french', name: '法式温柔', imageUrl: '/api/m/ai/model-options/models/m-french/image?v=a1b2c3d4e5f60718' },
      { id: 'm-minimal', name: '极简高冷', imageUrl: '/api/m/ai/model-options/models/m-minimal/image?v=0011223344556677' },
    ],
    defaultModelId: 'm-french',
  };
  state.aiPipeline = { modelId: 'm-french', submitting: false, error: '' };
  state.queues.set('pipeline', { items: [], limit: 1, ready: true, dispose() {} });
  state.queues.set('pipeline-images', { items: [], limit: 3, ready: true, dispose() {} });
  const parts = hooks.aiFlatSheetParts(state.ai);
  assert.ok(parts.body.includes('data-ai-pipeline-panel'));
  assert.ok(parts.body.includes('data-upload-target="pipeline"'));
  assert.ok(parts.body.includes('data-upload-target="pipeline-images"'));
  assert.ok(parts.body.includes('ai-mode-switch'));
  assert.ok(parts.body.includes('data-ai-pipeline-mode="images"'));
  assert.ok(parts.body.includes('data-ai-pipeline-mode="video"'));
  assert.ok(parts.body.includes('图片（1–3 张）'));
  assert.ok(parts.body.includes('支持 JPG / PNG / WebP'));
  assert.ok(parts.body.includes('不超过 18 MB'));
  assert.ok(parts.body.includes('data-ai-pipeline-model="m-french"'));
  assert.ok(parts.body.includes('选择模特'));
  assert.ok(!parts.body.includes('data-ai-pipeline-scene'));
  assert.ok(!parts.body.includes('选择场景'));
  assert.ok(!parts.body.includes('data-ai-mode='), 'set tab replaces the manual image/video material controls');
  assert.ok(parts.foot.includes('data-ai-pipeline-submit'));
  assert.ok(parts.foot.includes('开始后台生成（消耗 2 次）'));
  assert.ok(!parts.foot.includes('data-ai-generate'));
});

test('AI pipeline top sections render only active, failed and awaiting drafts', () => {
  const { hooks } = fixture();
  const { state } = hooks;
  assert.equal(hooks.pipelineTopSectionsHtml(), '', 'no sections without active, failed or awaiting tasks');
  state.aiPipelines = [
    basePipeline({ id: 'p-active', status: 'extracting', awaitingConfirm: false, generatedName: null, product: null, draftProductId: null, flatMediaId: null, modelMediaId: null }),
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
  assert.ok(html.includes('ai-pipeline-cards product-grid'), 'pipeline uses the two-column product grid');
  assert.ok(html.includes('product-card product-grid-card ai-pipeline-card'));
  assert.ok(html.includes('class="product-cover ai-pipeline-cover'), '3:4 cover uses the formal product cover slot');
  assert.ok(html.includes('class="product-info"'), 'bottom info uses the formal product info slot');
  assert.ok(html.includes('data-pipeline-state="running"'));
  assert.ok(html.includes('抽帧中…'));
  assert.ok(html.includes('ai-pipeline-skeleton'));
  assert.ok(html.includes('ai-pipeline-title-placeholder'));
  assert.ok(html.includes('生成失败'));
  assert.ok(html.includes('data-pipeline-state="failed"'));
  assert.ok(html.includes('data-pipeline-retry="p-failed"'));
  assert.ok(html.includes('平拍图生成失败，已退还 2 次额度，请重试。'));
  assert.ok(html.includes('点击重试'));
  assert.ok(html.includes('法式收腰连衣裙'));
  assert.ok(html.includes('data-pipeline-open="p-awaiting"'));
  assert.ok(!html.includes('data-pipeline-edit-product="p-awaiting"'), 'awaiting card stays visually identical to product cards');
  assert.ok(!html.includes('data-pipeline-publish="p-awaiting"'), 'publish lives in the detail sheet');
  assert.ok(html.includes('featured-badge">待确认</span>'));
  assert.ok(html.includes('<p class="product-category">连衣裙</p>'));
  assert.ok(!html.includes('草稿未上架'));
  assert.ok(html.includes('针织开衫'));
  assert.ok(html.includes('模特图失败'));
  assert.ok(html.includes('data-pipeline-state="partial-failed"'));
  assert.ok(html.includes('data-pipeline-open="p-partial"'));
  assert.ok(!html.includes('已上架款式'), 'published drafts must leave the awaiting section');
  assert.ok(!html.includes('data-ai-pipeline-card="p-published"'));

  state.aiPipelines = [basePipeline({
    id: 'p-progressive', status: 'model_running', awaitingConfirm: false, generatedName: null,
    product: null, draftProductId: null, modelMediaId: null, flatMediaId: 'flat-1',
  })];
  const progressive = hooks.pipelineTopSectionsHtml();
  assert.ok(progressive.includes('/api/mobile/media/flat-1'));
  assert.ok(progressive.includes('ai-pipeline-cover-scan'), 'flat image gets a scan overlay while model generates');
  assert.ok(progressive.includes('生成模特图中…'));
  assert.ok(progressive.includes('ai-pipeline-title-placeholder'), 'title stays a placeholder before copy arrives');

  state.aiPipelines = [basePipeline({
    id: 'p-image-progressive', status: 'flat_running', awaitingConfirm: false, generatedName: null,
    sourceVideoMediaId: null, keyframeMediaIds: ['upload-img-1', 'upload-img-2'], product: null,
    draftProductId: null, modelMediaId: null, flatMediaId: null,
  })];
  const imageProgressive = hooks.pipelineTopSectionsHtml();
  assert.ok(imageProgressive.includes('/api/mobile/media/upload-img-1'), 'image mode uses the first uploaded image as its progressive cover');
  assert.ok(imageProgressive.includes('ai-pipeline-cover-scan'));
  assert.ok(imageProgressive.includes('生成平拍图中…'));
  assert.ok(!imageProgressive.includes('ai-pipeline-skeleton'), 'image mode has no grey placeholder phase');
  assert.ok(!imageProgressive.includes('抽帧中…'));
  state.aiPipelines = [basePipeline({
    id: 'p-video-progressive', status: 'flat_running', awaitingConfirm: false, generatedName: null,
    sourceVideoMediaId: 'video-1', keyframeMediaIds: ['kf-1', 'kf-2'], product: null,
    draftProductId: null, modelMediaId: null, flatMediaId: null,
  })];
  assert.ok(hooks.pipelineTopSectionsHtml().includes('ai-pipeline-skeleton'), 'video mode keeps the extract/flat skeleton phase');

  state.aiPipelines = [basePipeline({ activeOp: 'flat', activeOpStatus: 'running' })];
  const redrawing = hooks.pipelineTopSectionsHtml();
  assert.ok(redrawing.includes('data-pipeline-state="redrawing"'));
  assert.ok(redrawing.includes('ai-pipeline-redraw-mask'));
  assert.ok(redrawing.includes('重绘中…'));
  assert.ok(redrawing.includes('featured-badge">待确认</span>'));
  assert.ok(!redrawing.includes('data-pipeline-publish="p-1"'), 'redraw progress keeps card identical to product cards');
  state.aiPipelines = [basePipeline({ activeOp: 'model', activeOpStatus: 'failed', activeError: '模特图重绘失败，已退还 1 次额度。' })];
  const redrawFailed = hooks.pipelineTopSectionsHtml();
  assert.ok(redrawFailed.includes('data-pipeline-state="redraw-failed"'));
  assert.ok(redrawFailed.includes('重绘失败'));
  assert.ok(redrawFailed.includes('模特图重绘失败，已退还 1 次额度。'));
  assert.ok(redrawFailed.includes('点击重试'));

  state.archived = true;
  assert.equal(hooks.pipelineTopSectionsHtml(), '');
  state.archived = false;
  state.aiPipelines = [basePipeline({ awaitingConfirm: false, product: { id: 'product-live', name: '已上架款式', categoryId: 'cat-1', mediaIds: ['model-1'], archived: false }, draftProductId: 'product-live' })];
  assert.equal(hooks.pipelineTopSectionsHtml(), '', 'published drafts must not keep top sections visible');
});

test('pipeline detail sheet renders draft fields, previews order, model switching and redraw controls', () => {
  const { hooks } = fixture();
  const { state } = hooks;
  state.screen = 'products';
  state.sheet = 'ai-pipeline-detail';
  state.categories = [{ id: 'cat-1', name: '连衣裙' }];
  state.aiQuota = { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 };
  state.pipelineOptions = {
    status: 'ready', error: '',
    models: [{ id: 'm-french', name: '法式温柔', imageUrl: '/api/m/ai/model-options/models/m-french/image?v=a1b2c3d4e5f60718' }],
    defaultModelId: 'm-french',
  };
  state.aiPipelines = [basePipeline()];
  state.aiPipelineDetailId = 'p-1';
  state.aiPipelineDetail = { modelId: 'm-french', busyOp: '', error: '' };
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
  assert.ok(!sheet.includes('data-pipeline-detail-scene'));
  assert.ok(!sheet.includes('选择场景'));
  assert.ok(sheet.includes('可切换模特，重绘会自动换一个姿势'));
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

test('pipeline model options restore the last selected model when valid and fall back to default', async () => {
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
  hooks.state.aiPipeline = { modelId: '', submitting: false, error: '' };
  await hooks.ensurePipelineOptions();
  assert.equal(hooks.state.pipelineOptions.status, 'ready');
  assert.equal(hooks.state.aiPipeline.modelId, 'm-minimal');
  assert.equal(Object.hasOwn(hooks.state.aiPipeline, 'sceneId'), false);
  assert.equal(Object.hasOwn(hooks.state.pipelineOptions, 'scenes'), false);
  assert.equal(storage.get('card-mobile-ai-pipeline-selection'), JSON.stringify({ modelId: 'm-minimal', sceneId: 's-street' }));

  storage.set('card-mobile-ai-pipeline-selection', JSON.stringify({ modelId: 'missing', sceneId: 'missing' }));
  hooks.state.pipelineOptions = { status: 'idle', error: '', models: [], defaultModelId: '' };
  hooks.state.aiPipeline = { modelId: '', submitting: false, error: '' };
  await hooks.ensurePipelineOptions();
  assert.equal(hooks.state.aiPipeline.modelId, 'm-french');
  assert.equal(Object.hasOwn(hooks.state.aiPipeline, 'sceneId'), false);
});

test('AI pipeline frontend wires create, poll, detail, edit, publish, redraw and retry against the BFF', async () => {
  const source = await readFile(new URL('../../src/mobile-web/app.js', import.meta.url), 'utf8');
  for (const token of [
    "api.requestAi('/pipelines'",
    "const value = await api.requestAi('/pipelines', {",
    "body: requestBody,",
    'videoMediaId: video.mediaId, modelId: pipeline.modelId',
    'imageMediaIds: mediaIds, modelId: pipeline.modelId',
    "'/pipelines/' + encodeURIComponent(id) + '/retry', { method: 'POST' }",
    "'/pipelines/' + encodeURIComponent(id) + '/redraw', { method: 'POST', body }",
    "op === 'flat' ? { op: 'flat' } : { op: 'model', modelId: detail.modelId }",
    '可切换模特，重绘会自动换一个姿势',
    "api.request('/products/' + encodeURIComponent(productId) + '/status', { method: 'PATCH', body: { archived: false } })",
    'await Promise.all([loadAiPipelines(), loadProducts()])',
    'const AI_PIPELINE_SELECTION_KEY',
    'schedulePipelinePolling',
    'pipelineNeedsPolling',
    "if (action === 'new-product') { await editProduct(); return; }",
    'data-ai-type="set"',
    '图片/视频一键上新',
    '仅新建款式可用',
    'initAiPipelineDraft',
    '开始后台生成（消耗 2 次）',
    "closeSheet({ dispose: true, patch: true, restoreFocus: true })",
    'data-ai-pipeline-mode="images"',
    'data-ai-pipeline-mode="video"',
    "if (pipeline.mode === 'images')",
    "state.queues.get('pipeline-images')",
    "createQueue('pipeline-images', [], [], 3",
    "if (key === 'pipeline' || key === 'pipeline-images')",
  ]) assert.ok(source.includes(token), 'app.js missing ' + token);
  assert.ok(!source.includes('new-product-menu'), 'new product action sheet must be removed');
  assert.ok(!source.includes('new-product-ai'), 'old action sheet AI choice must be removed');
  assert.ok(!source.includes('new-product-manual'), 'old action sheet manual choice must be removed');
  assert.ok(!source.includes('敬请期待'), 'set tab placeholder must be removed');
  assert.ok(!source.includes("type: 'ai-pipeline'"), 'standalone pipeline sheet must be removed');
  assert.ok(!source.includes('data-ai-pipeline-entry'), 'permanent list banner must be removed');
  assert.ok(!source.includes('ai-pipeline-open'), 'old banner action must be removed');
  assert.ok(!source.includes('不超过 20 MB'), 'old 20 MB video limit must be removed');
  assert.ok(!source.includes('20 * 1024 * 1024'), 'old 20 MiB validation must be removed');
  assert.ok(!source.includes('sceneId'), 'scene selection must be removed from all pipeline UI and requests');
  assert.ok(!source.includes('ai-scene'), 'legacy scene picker markup must be removed');
  assert.ok(!source.includes('模特与场景'), 'legacy model/scene copy must be removed');
  assert.ok(source.includes('不超过 18 MB'));
  assert.ok(source.includes('18 * 1024 * 1024'));
});
test('AI pipeline image mode keeps 1-3 uploaded images and submits imageMediaIds with the shared model memory', async () => {
  const { hooks, calls } = fixture({
    requestAi: async (path, options) => {
      if (path === '/pipelines' && options.method === 'POST') {
        const body = options.body;
        return {
          pipeline: basePipeline({
            id: 'p-image-created', status: 'flat_running', awaitingConfirm: false, generatedName: null,
            sourceVideoMediaId: null, keyframeMediaIds: [...body.imageMediaIds], product: null,
            draftProductId: null, modelMediaId: null, flatMediaId: null,
          }),
          quota: { enabled: true, dailyLimit: 10, usedToday: 2, remainingToday: 8 },
        };
      }
      throw new Error('unexpected path ' + path);
    },
  });
  const { state } = hooks;
  state.aiQuota = { enabled: true, dailyLimit: 10, usedToday: 0, remainingToday: 10 };
  state.draft = { name: '', description: '', categoryId: null, mediaIds: [] };
  state.ai = hooks.newAiWizardState();
  state.ai.type = 'set';
  state.sheet = 'ai-flat';
  state.pipelineOptions = {
    status: 'ready', error: '',
    models: [{ id: 'm-french', name: '法式温柔', imageUrl: '/api/m/ai/model-options/models/m-french/image?v=a1b2c3d4e5f60718' }],
    defaultModelId: 'm-french',
  };
  state.aiPipeline = { mode: 'images', modelId: 'm-french', submitting: false, error: '' };
  const imageQueue = {
    items: [], limit: 3, ready: true, dispose() {},
  };
  state.queues.set('pipeline', { items: [], limit: 1, ready: true, dispose() {} });
  state.queues.set('pipeline-images', imageQueue);
  assert.equal(hooks.aiPipelineFormReady(), false, 'image mode requires at least one uploaded image');
  imageQueue.items = [
    { kind: 'image', state: 'done', mediaId: 'img-1' },
    { kind: 'image', state: 'done', mediaId: 'img-2' },
  ];
  assert.equal(hooks.aiPipelineFormReady(), true);
  imageQueue.items.push({ kind: 'image', state: 'uploading', mediaId: undefined });
  imageQueue.ready = false;
  assert.equal(hooks.aiPipelineFormReady(), false, 'uploads must finish before submitting');
  imageQueue.items.pop();
  imageQueue.ready = true;
  const parts = hooks.aiFlatSheetParts(state.ai);
  assert.ok(parts.body.includes('data-ai-pipeline-panel-mode="images"'));
  assert.ok(parts.body.includes('data-ai-pipeline-panel-mode="video" hidden'));
  assert.ok(parts.body.includes('data-ai-pipeline-mode="images" aria-pressed="true"'));
  assert.ok(parts.body.includes('data-upload-target="pipeline-images"'));
  assert.ok(parts.foot.includes('data-ai-pipeline-submit'));
  assert.ok(!parts.foot.includes('data-ai-pipeline-submit disabled'));
  await hooks.submitAiPipeline();
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].body)), {
    imageMediaIds: ['img-1', 'img-2'], modelId: 'm-french',
  });
  assert.equal(state.aiPipelines[0].id, 'p-image-created');
  assert.equal(state.aiPipelines[0].status, 'flat_running');
});
