// Isolated headless acceptance for /m/ AI one-click video-to-draft pipeline.
// Temporary SQLite, synthetic local Studio mock and a fresh hidden Chromium profile only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
import { garmentPng } from './fixture-image.mjs';
import { openLocalMerchantStore } from '../../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { createAsyncMerchantStore } from '../../../src/server/storage/contracts.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const outputDir = join(root, 'tests/evidence/mobile-ai-pipeline');
await mkdir(outputDir, { recursive: true });
const STUDIO_TOKEN = 'synthetic-browser-ai-pipeline-token';
const phone = '13800000128';
const password = 'Synthetic-Pipeline-browser-2026!';
const checks = [];
const screenshots = [];
const consoleErrors = [];
const pause = ms => new Promise(resolveWait => setTimeout(resolveWait, ms));
function check(label, condition, detail = '') {
  assert.ok(condition, `${label}${detail ? ' :: ' + JSON.stringify(detail) : ''}`);
  checks.push(label);
}
function checkEqual(label, actual, expected) {
  assert.deepEqual(actual, expected, label);
  checks.push(label);
}

const videoBytes = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d61646174', 'hex');
const personaBytes = garmentPng({ width: 480, height: 640, variant: 3 });
const keyframeBytes = index => garmentPng({ width: 700 + index * 4, height: 940 + index * 4, variant: index });
const tempDir = await mkdtemp(join(tmpdir(), 'mobile-ai-pipeline-e2e-'));
const videoFile = join(tempDir, 'clip.mp4');
const imageFile1 = join(tempDir, 'look-1.png');
const imageFile2 = join(tempDir, 'look-2.png');
await writeFile(videoFile, videoBytes);
await writeFile(imageFile1, garmentPng({ width: 720, height: 960, variant: 7 }));
await writeFile(imageFile2, garmentPng({ width: 720, height: 960, variant: 8 }));

const studioState = {
  flatPolicy: [], modelPolicy: [], garmentFail: false,
  jobs: new Map(), nextJob: 0, calls: [], sessionId: 'vf-0123456789abcdef0123456789abcdef',
  garmentCalls: [],
};
const studioCallsOf = path => studioState.calls.filter(call => call.path === path);
const studio = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const url = new URL(request.url, 'http://127.0.0.1');
  const contentType = request.headers['content-type'] || '';
  const send = (status, value) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(value));
  };
  if (request.headers['x-studio-internal-token'] !== STUDIO_TOKEN) return send(401, { error: { code: 'UNAUTHORIZED' } });
  const record = { method: request.method, path: url.pathname, contentType, query: Object.fromEntries(url.searchParams) };

  if (url.pathname === '/admin/studio/api/internal/merchant/model-options' && request.method === 'GET') {
    return send(200, {
      models: [
        { id: 'm-french', name: '法式温柔', promptHint: 'secret-model', imageVersion: 'a1b2c3d4e5f60718' },
        { id: 'm-minimal', name: '极简高冷', promptHint: 'secret-model', imageVersion: '0011223344556677' },
      ],
      scenes: [
        { id: 'studio', name: '纯色棚拍', prompt: 'secret-scene' },
        { id: 'interior', name: '极简室内', prompt: 'secret-scene' },
        { id: 'street', name: '自然街拍', prompt: 'secret-scene' },
      ],
      defaultModelId: 'm-french', defaultSceneId: 'studio', size: '3:4',
      secretModel: 'secret-model', secretChannel: 'secret-channel',
    });
  }
  if (/^\/admin\/studio\/api\/internal\/merchant\/model-options\/models\/[A-Za-z0-9_-]{1,64}\/image$/.test(url.pathname)) {
    response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(personaBytes.length) });
    response.end(personaBytes);
    return;
  }
  if (url.pathname === '/admin/studio/api/video-frames/extract' && request.method === 'POST') {
    studioState.calls.push(record);
    return send(200, {
      session: {
        id: studioState.sessionId, filename: url.searchParams.get('filename') || 'clip.mp4', targetFrames: Number(url.searchParams.get('targetFrames')) || 20,
        frames: Array.from({ length: 12 }, (_, index) => ({ index, frameNumber: index + 1, timeSec: index * 0.5 })),
      },
    });
  }
  if (url.pathname === `/admin/studio/api/video-frames/sessions/${studioState.sessionId}/ai-pick` && request.method === 'POST') {
    studioState.calls.push(record);
    return send(200, { picks: [{ index: 1, reason: '正面清晰' }, { index: 3, reason: '背面细节' }] });
  }
  const frameMatch = /^\/admin\/studio\/api\/video-frames\/sessions\/vf-[0-9a-f]{32}\/frames\/(\d+)$/.exec(url.pathname);
  if (frameMatch && request.method === 'GET') {
    record.index = Number(frameMatch[1]);
    studioState.calls.push(record);
    const bytes = keyframeBytes(record.index);
    response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(bytes.length) });
    response.end(bytes);
    return;
  }
  if ((url.pathname === '/admin/studio/api/internal/merchant/flat-lay' || url.pathname === '/admin/studio/api/internal/merchant/model-shot') && request.method === 'POST') {
    const kind = url.pathname.endsWith('flat-lay') ? 'flat' : 'model';
    record.kind = kind;
    let form = null;
    try {
      form = await new Request('http://localhost/upload', { method: 'POST', headers: { 'content-type': contentType }, body }).formData();
    } catch { form = null; }
    record.form = form ? {
      merchantId: form.get('merchantId'), pipelineKeyframes: form.get('pipelineKeyframes'),
      requestId: form.get('requestId'), modelId: form.get('modelId'), sceneId: form.get('sceneId'),
      excludePoseId: form.get('excludePoseId'),
      files: form.getAll('files').map(entry => ({ name: entry.name, type: entry.type, size: entry.size })),
    } : null;
    studioState.nextJob += 1;
    const index = studioState.nextJob;
    const jobId = 'mj-' + index.toString(16).padStart(32, '0');
    const mode = (kind === 'flat' ? studioState.flatPolicy : studioState.modelPolicy).shift() || 'succeed';
    const poseId = kind === 'model' ? `pose-${index}` : null;
    const job = {
      id: jobId, kind, index, mode, status: mode === 'hold' ? 'held' : mode === 'fail' ? 'failed' : 'running', polls: 0,
      requestId: record.form?.requestId || '', modelId: record.form?.modelId || '', sceneId: record.form?.sceneId || '',
      poseId, excludePoseId: record.form?.excludePoseId || null,
      bytes: garmentPng({ width: 704 + (index % 5) * 16, height: 944 + (index % 5) * 16, variant: index }),
    };
    studioState.jobs.set(jobId, job);
    record.jobId = jobId;
    record.poseId = poseId;
    studioState.calls.push(record);
    return send(200, { jobId, status: 'queued', ...(poseId ? { poseId } : {}), secretModel: 'secret-model' });
  }
  const jobMatch = /^\/admin\/studio\/api\/internal\/merchant\/jobs\/(mj-[0-9a-f]{32})$/.exec(url.pathname);
  if (jobMatch && request.method === 'GET') {
    const job = studioState.jobs.get(jobMatch[1]);
    if (!job) return send(404, { error: { code: 'MERCHANT_JOB_NOT_FOUND' } });
    job.polls += 1;
    const poseField = job.poseId ? { poseId: job.poseId } : {};
    if (job.mode === 'fail') return send(200, { jobId: job.id, status: 'failed', ...poseField, error: '合成上游生成失败。' });
    if (job.mode === 'hold') return send(200, { jobId: job.id, status: 'running', ...poseField });
    if (job.mode === 'released') {
      return job.releaseOutcome === 'fail'
        ? send(200, { jobId: job.id, status: 'failed', ...poseField, error: '合成上游生成失败。' })
        : send(200, { jobId: job.id, status: 'succeeded', ...poseField });
    }
    return send(200, { jobId: job.id, status: job.polls < 2 ? 'running' : 'succeeded', ...poseField });
  }
  const jobImageMatch = /^\/admin\/studio\/api\/internal\/merchant\/jobs\/(mj-[0-9a-f]{32})\/image$/.exec(url.pathname);
  if (jobImageMatch && request.method === 'GET') {
    const job = studioState.jobs.get(jobImageMatch[1]);
    if (!job) return send(404, { error: { code: 'MERCHANT_JOB_NOT_FOUND' } });
    const succeeded = job.mode === 'succeed' ? job.polls >= 2 : job.mode === 'released' && job.releaseOutcome !== 'fail';
    if (!succeeded) return send(409, { error: { code: 'MERCHANT_JOB_NOT_READY' } });
    response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(job.bytes.length) });
    response.end(job.bytes);
    return;
  }
  if (url.pathname === '/admin/studio/api/ai/garment-name' && request.method === 'POST') {
    let payload = {};
    try { payload = JSON.parse(body.toString('utf8') || '{}'); } catch { payload = {}; }
    record.payload = payload;
    studioState.calls.push(record);
    studioState.garmentCalls.push(payload);
    if (studioState.garmentFail) return send(500, { error: { code: 'INTERNAL_ERROR' } });
    const category = Array.isArray(payload.categories) && payload.categories[0] ? payload.categories[0] : null;
    return send(200, {
      name: '法式收腰连衣裙', sellingPoint: '轻盈垂感，通勤约会都合适。',
      tags: ['法式', '连衣裙', '通勤', '温柔'], categoryId: category?.id || null, categoryConfidence: category ? 0.82 : 0.2,
    });
  }
  return send(404, { error: { code: 'NOT_FOUND' } });
});
await new Promise((resolveListen, reject) => { studio.once('error', reject); studio.listen(0, '127.0.0.1', resolveListen); });
const studioOrigin = `http://127.0.0.1:${studio.address().port}`;

function releaseLatestStudioJob(kind, outcome = 'succeed') {
  const job = [...studioState.jobs.values()].filter(entry => entry.kind === kind && entry.mode === 'hold').at(-1);
  if (!job) throw new Error('No held Studio job for ' + kind);
  job.mode = 'released';
  job.releaseOutcome = outcome;
  return job.id;
}
function heldStudioJob(kind) {
  return [...studioState.jobs.values()].filter(entry => entry.kind === kind && entry.mode === 'hold').at(-1) || null;
}
function releaseAllHeldStudioJobs(kind, outcome = 'succeed') {
  let released = 0;
  for (const job of studioState.jobs.values()) {
    if (job.kind !== kind || job.mode !== 'hold') continue;
    job.mode = 'released';
    job.releaseOutcome = outcome;
    released += 1;
  }
  return released;
}

const dbFile = join(tempDir, 'isolated.sqlite');
let currentBase = '';
let currentCookie = '';
async function startService(workerId) {
  let rawStore = null;
  const service = await startLocalMerchantServer({
    filename: dbFile, port: 0, authMode: 'development',
    adminConfiguration: { username: 'synthetic-pipeline-browser-admin', password: 'Synthetic-Pipeline-admin-2026!', sessionFilename: ':memory:' },
    studioConfiguration: { enabled: true, upstreamUrl: studioOrigin, internalToken: STUDIO_TOKEN },
    pipelineWorkerOptions: { workerId, pollIntervalMs: 40, jobPollMs: 40, leaseMs: 2000 },
    storeFactory: async ({ filename, options }) => {
      rawStore = openLocalMerchantStore(filename, options);
      return createAsyncMerchantStore(rawStore);
    },
  });
  return { service, rawStore };
}
async function loginMerchant(base) {
  const response = await fetch(base + '/api/mobile/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ phone, password }),
  });
  assert.equal(response.status, 200, 'merchant login');
  return response.headers.get('set-cookie')?.split(';')[0] || '';
}
async function apiJson(path, { method = 'GET', body, cookie = currentCookie } = {}) {
  const headers = { Cookie: cookie };
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; headers.Origin = currentBase; }
  const response = await fetch(currentBase + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  return { status: response.status, data };
}
async function quotaSummary() {
  const response = await apiJson('/api/m/ai/quota');
  assert.equal(response.status, 200);
  return response.data;
}
async function pipelineItems() {
  const response = await apiJson('/api/m/ai/pipelines');
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data.items;
}
async function waitPipeline(id, predicate, label, timeout = 25000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    const items = await pipelineItems();
    last = items.find(item => item.id === id) || null;
    if (last && predicate(last)) return last;
    await pause(40);
  }
  throw new Error(`Pipeline condition timed out (${label}): ${JSON.stringify(last)}`);
}
async function waitForPipelineCount(timeout = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const items = await pipelineItems();
    if (items.length) return items;
    await pause(40);
  }
  throw new Error('No pipeline returned by list API');
}

let browser = null, page = null, service = null, rawStore = null;
try {
  const first = await startService('e2e-worker-1');
  service = first.service; rawStore = first.rawStore;
  const merchant = rawStore.createMerchant('合成AI一键上新验收商家');
  await rawStore.setMobileCredentials(merchant.id, { phone, password });
  rawStore.updateMerchantConfig(merchant.id, { aiFlatDailyLimit: 20 });
  currentBase = service.url;
  currentCookie = await loginMerchant(currentBase);
  const categoryResponse = await apiJson('/api/mobile/categories', { method: 'POST', body: { name: '连衣裙' } });
  assert.equal(categoryResponse.status, 201, JSON.stringify(categoryResponse.data));
  const category = categoryResponse.data;
  const cardResponse = await apiJson('/api/mobile/card');
  assert.equal(cardResponse.status, 200);
  const visitorSlug = cardResponse.data.slug;
  check('测试分类与公开名片 slug 已创建', Boolean(category.id) && /^[A-Za-z0-9_-]{8,32}$/.test(visitorSlug));

  browser = await launchHeadlessBrowser({ width: 390, height: 844 });
  page = await browser.newPage();
  await page.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      window.__aiFetchLog = [];
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init = {}) => {
        const url = typeof input === 'string' ? input : input?.url || '';
        let path = '';
        try { path = new URL(url, location.href).pathname; } catch {}
        const tracked = path.startsWith('/api/m/ai/') || path === '/api/m/ai';
        const entry = { path, method: String(init.method || 'GET').toUpperCase(), keys: [], json: null, response: null };
        if (tracked) {
          const raw = init.body;
          if (typeof raw === 'string') {
            try { entry.json = JSON.parse(raw); entry.keys = Object.keys(entry.json || {}).sort(); } catch {}
          } else if (raw && typeof FormData !== 'undefined' && raw instanceof FormData) {
            entry.keys = [...new Set(raw.keys())].sort();
          }
          try {
            const response = await originalFetch(input, init);
            const clone = response.clone();
            if ((clone.headers.get('content-type') || '').includes('application/json')) {
              entry.response = await clone.json().catch(() => null);
            }
            window.__aiFetchLog.push(entry);
            return response;
          } catch (error) {
            window.__aiFetchLog.push(entry);
            throw error;
          }
        }
        return originalFetch(input, init);
      };
    })();`,
  });
  page.socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data));
    if (message.method !== 'Runtime.consoleAPICalled' || message.params.type !== 'error') return;
    consoleErrors.push(message.params.args.map(item => item.value || item.description || '').join(' '));
  });
  const waitFor = async (expression, timeout = 25000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (await page.evaluate(expression)) return;
      await pause(50);
    }
    throw new Error('Headless condition timed out: ' + expression);
  };
  const click = selector => page.evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node) throw new Error('Missing ${selector}');
    if (node.disabled) throw new Error('Disabled ${selector}');
    node.click();
  })()`);
  const fill = (selector, value) => page.evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node) throw new Error('Missing ${selector}');
    const proto = node.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(node, ${JSON.stringify(value)});
    node.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const setFiles = async (selector, paths) => {
    await waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    const { root: documentNode } = await page.call('DOM.getDocument', { depth: 0 });
    const { nodeId } = await page.call('DOM.querySelector', { nodeId: documentNode.nodeId, selector });
    if (!nodeId) throw new Error('Missing file input: ' + selector);
    await page.call('DOM.setFileInputFiles', { nodeId, files: paths });
  };
  const screenshot = async name => {
    await page.call('Page.bringToFront');
    await pause(180);
    await page.screenshot(join(outputDir, name + '.png'));
    screenshots.push(name + '.png');
  };
  const openProducts = async url => {
    await page.navigate(url);
    await waitFor('Boolean(document.querySelector("#login-form")) || Boolean(document.querySelector("[data-action=new-product]"))', 20000);
    if (await page.evaluate('Boolean(document.querySelector("#login-form"))')) {
      await fill('#login-form [name="phone"]', phone);
      await fill('#login-form [name="password"]', password);
      await page.evaluate('document.querySelector("#login-form").requestSubmit()');
    }
    await waitFor('Boolean(document.querySelector("[data-action=new-product]")) && !document.querySelector(".loading-state") && !document.querySelector("[data-ai-pipeline-entry], .ai-pipeline-entry")', 25000);
  };
  const submitDialog = async () => {
    await waitFor('Boolean(document.querySelector(".dialog-mask [data-dialog-submit]")) && !document.querySelector(".dialog-mask [data-dialog-submit]").disabled', 15000);
    await page.evaluate('document.querySelector(".dialog-mask [data-dialog-submit]").click()');
    await waitFor('!document.querySelector(".dialog-mask")', 25000);
  };
  const uploadVideoAndWait = async () => {
    await setFiles('[data-file-add="pipeline"]', [videoFile]);
    await waitFor(`Boolean(document.querySelector('.sheet-ai-flat [data-upload-target="pipeline"] .upload-tile')) && document.querySelector('.sheet-ai-flat [data-upload-target="pipeline"] .upload-tile').dataset.state === 'done'`, 45000);
    await waitFor('Boolean(document.querySelector("[data-ai-pipeline-submit]")) && !document.querySelector("[data-ai-pipeline-submit]").disabled', 20000);
  };
  const waitValue = async (read, label, timeout = 20000) => {
    const started = Date.now();
    for (;;) {
      const value = await read();
      if (value) return value;
      if (Date.now() - started > timeout) throw new Error('Timed out: ' + label);
      await pause(40);
    }
  };
  const uploadImagesAndWait = async paths => {
    for (const path of paths) {
      await setFiles('[data-file-add="pipeline-images"]', [path]);
      await waitFor('Boolean(document.querySelector(".crop-confirm")) && !document.querySelector(".crop-confirm").disabled', 20000);
      await page.evaluate('document.querySelector(".crop-confirm").click()');
      await waitFor('!document.querySelector(".crop-dialog")', 20000);
    }
    await waitFor(`document.querySelectorAll('.sheet-ai-flat [data-upload-target="pipeline-images"] .upload-tile').length === ${paths.length} && [...document.querySelectorAll('.sheet-ai-flat [data-upload-target="pipeline-images"] .upload-tile')].every(tile => tile.dataset.state === 'done')`, 45000);
    await waitFor('Boolean(document.querySelector("[data-ai-pipeline-submit]")) && !document.querySelector("[data-ai-pipeline-submit]").disabled', 20000);
  };
  const waitCreateSheet = async () => {
    await waitFor(`Boolean(document.querySelector(".sheet-ai-flat")) && document.querySelector('.sheet-ai-flat .ai-type-card[data-ai-type="set"]')?.getAttribute('aria-pressed') === 'true' && document.querySelectorAll(".sheet-ai-flat [data-ai-pipeline-model]").length === 2 && document.querySelectorAll(".sheet-ai-flat [data-ai-pipeline-scene], .sheet-ai-flat .ai-scene-list").length === 0`, 20000);
  };
  const openCreateSheet = async () => {
    await click('[data-action="new-product"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product] #product-form")) && Boolean(document.querySelector("[data-ai-flat-slot] [data-action=ai-flat-open]")) && !document.querySelector("[data-ai-flat-slot] [data-action=ai-flat-open]").disabled', 15000);
    await click('[data-ai-flat-slot] [data-action="ai-flat-open"]');
    await waitFor('Boolean(document.querySelector(".sheet-ai-flat")) && Boolean(document.querySelector(".sheet-ai-flat .ai-type-card[data-ai-type=set]"))', 15000);
    await click('.sheet-ai-flat .ai-type-card[data-ai-type="set"]');
    await waitCreateSheet();
  };
  const chooseCreate = async modelId => {
    await page.evaluate(`(() => {
      const model = document.querySelector('.sheet-ai-flat [data-ai-pipeline-model="${modelId}"]');
      if (!model) throw new Error('Missing create picker');
      if (model.getAttribute('aria-pressed') !== 'true') model.click();
    })()`);
    await waitFor(`document.querySelector('.sheet-ai-flat [data-ai-pipeline-model="${modelId}"]').getAttribute('aria-pressed') === 'true' && document.querySelectorAll('.sheet-ai-flat [data-ai-pipeline-scene], .sheet-ai-flat .ai-scene-list').length === 0`);
  };
  const chooseDetail = async modelId => {
    await waitFor(`Boolean(document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-detail-model="${modelId}"]')) && document.querySelectorAll('.sheet-ai-pipeline-detail [data-pipeline-detail-scene], .sheet-ai-pipeline-detail .ai-scene-list').length === 0`, 20000);
    await page.evaluate(`(() => {
      const model = document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-detail-model="${modelId}"]');
      if (model.getAttribute('aria-pressed') !== 'true') model.click();
    })()`);
    await waitFor(`document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-detail-model="${modelId}"]').getAttribute('aria-pressed') === 'true' && document.querySelectorAll('.sheet-ai-pipeline-detail [data-pipeline-detail-scene], .sheet-ai-pipeline-detail .ai-scene-list').length === 0`);
  };

  // ---------- A. Entry, create sheet, virtual card, background completion ----------
  await openProducts(currentBase + '/m/');
  const initialQuota = await quotaSummary();
  checkEqual('初始 AI 额度为 20 且未使用', initialQuota, { enabled: true, dailyLimit: 20, usedToday: 0, remainingToday: 20 });
  check('列表页移除常驻 AI 横幅并保留右上角新增入口', await page.evaluate(`(() => {
    return Boolean(document.querySelector('[data-action="new-product"]'))
      && !document.querySelector('[data-ai-pipeline-entry], .ai-pipeline-entry')
      && !document.body.textContent.includes('上传视频，后台自动生成平拍图、模特图和文案');
  })()`));
  await screenshot('01-products-entry');
  await click('[data-action="new-product"]');
  await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product] #product-form")) && Boolean(document.querySelector("[data-ai-flat-slot] [data-action=ai-flat-open]")) && !document.querySelector("[data-ai-flat-slot] [data-action=ai-flat-open]").disabled', 15000);
  const newProductEntry = await page.evaluate(`(() => {
    const sheet = document.querySelector('.sheet[data-sheet="product"]');
    return {
      title: sheet?.querySelector('#sheet-title')?.textContent || '',
      hasForm: Boolean(sheet?.querySelector('#product-form')),
      chooser: Boolean(document.querySelector('.sheet[data-sheet="new-product-menu"]')),
      aiEntry: Boolean(sheet?.querySelector('[data-ai-flat-slot] [data-action="ai-flat-open"]')),
      bodyText: document.body.textContent || '',
    };
  })()`);
  check('点击新增直接打开新增款式表单，不再弹出二选一操作表',
    newProductEntry.title === '新增款式' && newProductEntry.hasForm && !newProductEntry.chooser
      && newProductEntry.aiEntry && !newProductEntry.bodyText.includes('手动新增款式'), newProductEntry);
  await screenshot('01-new-product-form');
  await click('[data-ai-flat-slot] [data-action="ai-flat-open"]');
  await waitFor('Boolean(document.querySelector(".sheet-ai-flat")) && Boolean(document.querySelector(".sheet-ai-flat .ai-type-card[data-ai-type=set]"))', 15000);
  const setTabBefore = await page.evaluate(`(() => {
    const card = document.querySelector('.sheet-ai-flat .ai-type-card[data-ai-type="set"]');
    return {
      title: document.querySelector('.sheet-ai-flat #sheet-title')?.textContent || '',
      subtitle: document.querySelector('.sheet-ai-flat .sheet-subtitle')?.textContent || '',
      cardText: card?.textContent || '',
      disabled: card?.disabled,
      ariaDisabled: card?.getAttribute('aria-disabled'),
      pressed: card?.getAttribute('aria-pressed'),
    };
  })()`);
  check('AI 生图第 1 步「套图」对新建款式启用并标注图片/视频一键上新',
    setTabBefore.title === 'AI 生图' && setTabBefore.subtitle.includes('第 1 步 / 共 2 步')
      && setTabBefore.cardText.includes('套图') && setTabBefore.cardText.includes('图片/视频一键上新')
      && setTabBefore.disabled === false && setTabBefore.ariaDisabled === null && setTabBefore.pressed === 'false', setTabBefore);
  await click('.sheet-ai-flat .ai-type-card[data-ai-type="set"]');
  await waitCreateSheet();
  const createSheetMeta = await page.evaluate(`(() => ({
    title: document.querySelector('.sheet-ai-flat #sheet-title')?.textContent || '',
    text: document.querySelector('.sheet-ai-flat')?.textContent || '',
    models: [...document.querySelectorAll('.sheet-ai-flat [data-ai-pipeline-model]')].map(node => node.dataset.aiPipelineModel),
    sceneControls: document.querySelectorAll('.sheet-ai-flat [data-ai-pipeline-scene], .sheet-ai-flat .ai-scene-list, .sheet-ai-flat [data-ai-scene]').length,
    submitText: document.querySelector('.sheet-ai-flat [data-ai-pipeline-submit]')?.textContent.trim() || '',
    submitDisabled: document.querySelector('.sheet-ai-flat [data-ai-pipeline-submit]')?.disabled,
    hasManualPanels: Boolean(document.querySelector('.sheet-ai-flat [data-ai-panel="images"]')) || Boolean(document.querySelector('.sheet-ai-flat [data-ai-panel="video"]')),
  }))()`);
  check('套图面板包含 18 MB 视频提示、仅保留模特选项且未上传时禁用提交',
    createSheetMeta.title === 'AI 生图' && createSheetMeta.text.includes('支持 MP4 / MOV，不超过 18 MB')
      && createSheetMeta.models.join(',') === 'm-french,m-minimal' && createSheetMeta.sceneControls === 0
      && !createSheetMeta.text.includes('场景')
      && createSheetMeta.submitText === '开始后台生成（消耗 2 次）' && createSheetMeta.submitDisabled === true && !createSheetMeta.hasManualPanels, createSheetMeta);
  await screenshot('01-ai-set-panel');
  await uploadVideoAndWait();
  await chooseCreate('m-minimal');
  await screenshot('02-create-sheet');
  studioState.flatPolicy.push('hold');
  studioState.modelPolicy.push('hold');
  await click('[data-ai-pipeline-submit]');
  await waitFor('!document.querySelector(".sheet-layer") && Boolean(document.querySelector("[data-products-list]"))', 15000);
  const createRequest = (await page.evaluate('window.__aiFetchLog || []')).filter(entry => entry.path === '/api/m/ai/pipelines' && entry.method === 'POST').at(-1);
  check('套图创建请求只带上传素材与 modelId，不提交 sceneId/poseId',
    Boolean(createRequest) && createRequest.keys.includes('modelId') && createRequest.json?.modelId === 'm-minimal'
      && !createRequest.keys.includes('sceneId') && !createRequest.keys.includes('poseId')
      && !Object.hasOwn(createRequest.json || {}, 'sceneId') && !Object.hasOwn(createRequest.json || {}, 'poseId'), createRequest);
  check('提交后同时关闭 AI 生图与空白新增表单并回到列表，不阻塞页面', await page.evaluate('Boolean(document.querySelector("[data-products-list]")) && !document.querySelector(".sheet-layer") && !document.querySelector(".sheet-ai-flat") && !document.querySelector(".sheet[data-sheet=product]")'));
  const afterCreateItems = await waitForPipelineCount();
  const pipelineAId = afterCreateItems[0].id;
  await waitPipeline(pipelineAId, pipeline => pipeline.status === 'flat_running', 'A flat_running');
  await waitFor(`Boolean(document.querySelector('[data-ai-pipeline-section="active"]')) && document.querySelector('[data-ai-pipeline-section="active"]').textContent.includes('生成平拍图中')`, 20000);
  const activeCardText = await page.evaluate(`document.querySelector('[data-ai-pipeline-card="${pipelineAId}"]')?.textContent || ''`);
  check('抽帧/平拍期间显示虚拟流水线卡片且无待确认区', activeCardText.includes('AI 上新') && activeCardText.includes('生成平拍图') && !(await page.evaluate('Boolean(document.querySelector(\'[data-ai-pipeline-section="awaiting"]\'))')), activeCardText);
  const activeCardStyle = await page.evaluate(`(() => {
    const card = document.querySelector('[data-ai-pipeline-card="${pipelineAId}"]');
    const grid = card?.closest('.ai-pipeline-cards');
    const cover = card?.querySelector('.ai-pipeline-cover');
    const rect = cover?.getBoundingClientRect();
    return {
      cardClass: card?.className || '',
      gridClass: grid?.className || '',
      columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
      coverRatio: rect && rect.height ? Number((rect.width / rect.height).toFixed(3)) : 0,
      state: card?.dataset.pipelineState || '',
      skeleton: Boolean(card?.querySelector('.ai-pipeline-skeleton')),
      statusSpinner: Boolean(card?.querySelector('.ai-pipeline-cover-status .spinner')),
      statusText: card?.querySelector('.ai-pipeline-cover-status')?.textContent.trim() || '',
      titlePlaceholder: Boolean(card?.querySelector('.ai-pipeline-title-placeholder')),
    };
  })()`);
  check('进行中卡片采用双列 3:4 成品卡片网格并展示骨架光扫与步骤提示',
    activeCardStyle.cardClass.includes('product-card') && activeCardStyle.cardClass.includes('product-grid-card')
      && activeCardStyle.gridClass.includes('product-grid') && activeCardStyle.columns === 2
      && Math.abs(activeCardStyle.coverRatio - 0.75) < 0.03 && activeCardStyle.state === 'running'
      && activeCardStyle.skeleton && activeCardStyle.statusSpinner && activeCardStyle.statusText.includes('生成平拍图')
      && activeCardStyle.titlePlaceholder, activeCardStyle);
  const productsBeforeDraft = await apiJson('/api/mobile/products?archived=0');
  const archivedBeforeDraft = await apiJson('/api/mobile/products?archived=1');
  const visitorBeforeDraft = await apiJson(`/api/visitor/cards/${visitorSlug}/products`);
  check('平拍完成前不创建草稿商品且公开端不可见', productsBeforeDraft.data.total === 0 && archivedBeforeDraft.data.total === 0 && visitorBeforeDraft.data.total === 0, {
    active: productsBeforeDraft.data.total, archived: archivedBeforeDraft.data.total, visitor: visitorBeforeDraft.data.total,
  });
  checkEqual('创建任务先预留 2 次额度', await quotaSummary(), { enabled: true, dailyLimit: 20, usedToday: 2, remainingToday: 18 });
  await screenshot('03-active-virtual-card');

  // Non-blocking navigation while extracting/flat: switch tabs and come back.
  await click('[data-nav="home"]');
  await waitFor('!document.querySelector("[data-products-list]")');
  await click('[data-nav="products"]');
  await waitFor(`Boolean(document.querySelector('[data-ai-pipeline-section="active"]')) && document.querySelector('[data-ai-pipeline-card="${pipelineAId}"]')?.textContent.includes('生成平拍图中')`, 20000);
  check('生成期间切到其他 Tab 再返回，流水线卡片与进度保持', true);

  const flatJobAId = releaseLatestStudioJob('flat', 'succeed');
  const flatJobA = studioState.jobs.get(flatJobAId);
  const pipelineAModelRunning = await waitPipeline(pipelineAId, pipeline => pipeline.status === 'model_running' && Boolean(pipeline.draftProductId), 'A model_running');
  check('平拍成功后原子创建归档草稿并写入文案/分类', pipelineAModelRunning.product?.archived === true && pipelineAModelRunning.product?.name === '法式收腰连衣裙'
    && pipelineAModelRunning.product?.description === '轻盈垂感，通勤约会都合适。 #法式 #连衣裙 #通勤 #温柔'
    && pipelineAModelRunning.categoryId === category.id && pipelineAModelRunning.generatedTags.length === 4, {
    status: pipelineAModelRunning.status, product: pipelineAModelRunning.product, categoryId: pipelineAModelRunning.categoryId,
  });
  await waitFor(`document.querySelector('[data-ai-pipeline-card="${pipelineAId}"]')?.textContent.includes('生成模特图中')`, 20000);
  const progressiveState = await page.evaluate(`(() => {
    const card = document.querySelector('[data-ai-pipeline-card="${pipelineAId}"]');
    return {
      img: card?.querySelector('img')?.getAttribute('src') || '',
      scan: Boolean(card?.querySelector('.ai-pipeline-cover-scan')),
      status: card?.querySelector('.ai-pipeline-cover-status')?.textContent.trim() || '',
      state: card?.dataset.pipelineState || '',
      text: card?.textContent || '',
    };
  })()`);
  check('平拍图产出后直接展示平拍图并叠加半透明光扫蒙层与生成模特图提示',
    progressiveState.img === `/api/mobile/media/${pipelineAModelRunning.flatMediaId}`
      && progressiveState.scan && progressiveState.status.includes('生成模特图中')
      && progressiveState.state === 'running' && progressiveState.text.includes('法式收腰连衣裙'), progressiveState);
  await screenshot('03b-progressive-model');
  const flatSubmitA = studioCallsOf('/admin/studio/api/internal/merchant/flat-lay')[0];
  checkEqual('平拍提交带 pipelineKeyframes=1、幂等 requestId 与 3 张关键帧', {
    merchantId: flatSubmitA?.form?.merchantId === merchant.id,
    pipelineKeyframes: flatSubmitA?.form?.pipelineKeyframes,
    requestId: /^pl-[a-z0-9-]+-[0-9a-f]{40}$/.test(flatSubmitA?.form?.requestId || ''),
    files: flatSubmitA?.form?.files?.length,
    keyframeVariant: studioCallsOf('/admin/studio/api/video-frames/sessions/vf-0123456789abcdef0123456789abcdef/frames/1')[0]?.query?.variant,
  }, { merchantId: true, pipelineKeyframes: '1', requestId: true, files: 3, keyframeVariant: 'card' });
  const garmentACall = studioState.garmentCalls.at(-1);
  check('文案请求携带商家分类并仍不暴露内部字段', garmentACall?.merchantId === merchant.id && garmentACall?.jobId === flatJobAId
    && garmentACall?.categories?.some(item => item.id === category.id && item.name === '连衣裙') && !Object.hasOwn(garmentACall || {}, 'prompt'), garmentACall);
  checkEqual('平拍图与模特图生成前公开端仍无草稿', (await apiJson(`/api/visitor/cards/${visitorSlug}/products`)).data.total, 0);

  const modelJobAId = releaseLatestStudioJob('model', 'succeed');
  const pipelineAAwaiting = await waitPipeline(pipelineAId, pipeline => pipeline.status === 'pending_confirm' && pipeline.awaitingConfirm === true, 'A pending_confirm');
  const oldModelMediaId = pipelineAAwaiting.modelMediaId;
  const oldFlatMediaId = pipelineAAwaiting.flatMediaId;
  const initialPoseId = pipelineAAwaiting.poseId;
  check('模特图成功进入待确认上架、记录 Studio 返回的 poseId 且封面顺序为模特图在前、平拍图在后',
    Boolean(oldModelMediaId) && Boolean(oldFlatMediaId) && oldModelMediaId !== oldFlatMediaId
      && pipelineAAwaiting.product?.mediaIds?.join(',') === [oldModelMediaId, oldFlatMediaId].join(',')
      && Boolean(initialPoseId) && initialPoseId === studioState.jobs.get(modelJobAId)?.poseId
      && pipelineAAwaiting.activePoseId === null && pipelineAAwaiting.sceneId === 'studio',
    { poseId: pipelineAAwaiting.poseId, activePoseId: pipelineAAwaiting.activePoseId, studioPoseId: studioState.jobs.get(modelJobAId)?.poseId, sceneId: pipelineAAwaiting.sceneId });
  await waitFor(`Boolean(document.querySelector('[data-ai-pipeline-section="awaiting"]')) && document.querySelector('[data-ai-pipeline-section="awaiting"]').textContent.includes('法式收腰连衣裙')`, 20000);
  await waitFor(`!document.querySelector('[data-ai-pipeline-section="active"]')`, 15000);
  const awaitingState = await page.evaluate(`(() => {
    const card = document.querySelector('[data-ai-pipeline-section="awaiting"] [data-ai-pipeline-card="${pipelineAId}"]');
    const grid = card?.closest('.ai-pipeline-cards');
    const cover = card?.querySelector('.ai-pipeline-cover');
    const rect = cover?.getBoundingClientRect();
    return {
      text: card?.textContent || '',
      img: card?.querySelector('img')?.getAttribute('src') || '',
      open: Boolean(card?.querySelector('[data-pipeline-open="${pipelineAId}"]')),
      edit: Boolean(card?.querySelector('[data-pipeline-edit-product="${pipelineAId}"]')),
      publish: Boolean(card?.querySelector('[data-pipeline-publish="${pipelineAId}"]')),
      cardClass: card?.className || '',
      gridColumns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
      coverRatio: rect && rect.height ? Number((rect.width / rect.height).toFixed(3)) : 0,
      badge: card?.querySelector('.featured-badge')?.textContent.trim() || '',
      badgeClass: card?.querySelector('.featured-badge')?.className || '',
      infoClass: card?.querySelector('.product-info')?.className || '',
      nameClass: card?.querySelector('.product-name')?.className || '',
      category: card?.querySelector('.product-category')?.textContent.trim() || '',
      more: Boolean(card?.querySelector('.product-more')),
      state: card?.dataset.pipelineState || '',
    };
  })()`);
  check('待确认上架卡片与下方成品卡片同为双列 3:4 网格并显示主打同款待确认角标',
    awaitingState.text.includes('法式收腰连衣裙') && awaitingState.category === '连衣裙' && !awaitingState.text.includes('草稿未上架')
      && awaitingState.img === `/api/mobile/media/${oldModelMediaId}` && awaitingState.open && awaitingState.more
      && !awaitingState.edit && !awaitingState.publish
      && awaitingState.cardClass.includes('product-card') && awaitingState.cardClass.includes('product-grid-card')
      && awaitingState.gridColumns === 2 && Math.abs(awaitingState.coverRatio - 0.75) < 0.03
      && awaitingState.badge === '待确认' && awaitingState.badgeClass === 'featured-badge'
      && awaitingState.infoClass === 'product-info' && awaitingState.nameClass === 'product-name'
      && awaitingState.state === 'awaiting', awaitingState);
  await screenshot('04-awaiting-card');
  const modelSubmitA = studioCallsOf('/admin/studio/api/internal/merchant/model-shot')[0];
  check('模特提交带默认棚拍场景、初始无排除姿势与 requestId',
    modelSubmitA?.form?.modelId === 'm-minimal' && modelSubmitA?.form?.sceneId === 'studio'
      && modelSubmitA?.form?.excludePoseId === null && Boolean(modelSubmitA?.poseId)
      && /^pl-[a-z0-9-]+-[0-9a-f]{40}$/.test(modelSubmitA?.form?.requestId || '') && modelSubmitA?.form?.files?.length === 1, {
      form: modelSubmitA?.form, poseId: modelSubmitA?.poseId,
    });
  checkEqual('草稿尚未上架时公开端不可见', (await apiJson(`/api/visitor/cards/${visitorSlug}/products`)).data.total, 0);
  const quotaAfterA = await quotaSummary();
  checkEqual('A 整套完成消耗 2 次额度', quotaAfterA, { enabled: true, dailyLimit: 20, usedToday: 2, remainingToday: 18 });

  // ---------- B. Draft detail, model/flat redraw failure/success ----------
  await click(`[data-ai-pipeline-section="awaiting"] [data-pipeline-open="${pipelineAId}"]`);
  await waitFor(`Boolean(document.querySelector(".sheet-ai-pipeline-detail")) && document.querySelectorAll('.sheet-ai-pipeline-detail .ai-model-card').length === 2`, 20000);
  const detailInitial = await page.evaluate(`(() => ({
    title: document.querySelector('.sheet-ai-pipeline-detail #sheet-title')?.textContent || '',
    text: document.querySelector('.sheet-ai-pipeline-detail')?.textContent || '',
    labels: [...document.querySelectorAll('.sheet-ai-pipeline-detail .ai-pipeline-preview figcaption')].map(node => node.textContent),
    images: [...document.querySelectorAll('.sheet-ai-pipeline-detail .ai-pipeline-preview img')].map(node => node.getAttribute('src')),
    flatDisabled: document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-redraw="flat"]')?.disabled,
    modelDisabled: document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-redraw="model"]')?.disabled,
    publishDisabled: document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-publish="${pipelineAId}"]')?.disabled,
    sceneControls: document.querySelectorAll('.sheet-ai-pipeline-detail [data-pipeline-detail-scene], .sheet-ai-pipeline-detail .ai-scene-list, .sheet-ai-pipeline-detail [data-ai-scene]').length,
  }))()`);
  check('草稿详情展示名称/分类/简介、模特图在前平拍图在后及无场景选择的重绘/上架操作',
    detailInitial.title === 'AI 上新草稿' && detailInitial.text.includes('法式收腰连衣裙')
      && detailInitial.text.includes('轻盈垂感，通勤约会都合适。 #法式 #连衣裙 #通勤 #温柔')
      && detailInitial.labels.join(',') === '模特图（封面）,平拍图'
      && detailInitial.images[0] === `/api/mobile/media/${oldModelMediaId}` && detailInitial.images[1] === `/api/mobile/media/${oldFlatMediaId}`
      && detailInitial.flatDisabled === false && detailInitial.modelDisabled === false && detailInitial.publishDisabled === false
      && detailInitial.sceneControls === 0 && !detailInitial.text.includes('场景')
      && detailInitial.text.includes('可切换模特，重绘会自动换一个姿势'), detailInitial);
  await screenshot('05-detail');

  // Model redraw failure keeps old model/flat + refunds 1.
  await chooseDetail('m-french');
  studioState.modelPolicy.push('fail');
  const modelSubmitCountBefore = studioCallsOf('/admin/studio/api/internal/merchant/model-shot').length;
  await click(`.sheet-ai-pipeline-detail [data-pipeline-redraw="model"]`);
  await waitFor('Boolean(document.querySelector(".dialog-mask [data-dialog-submit]"))');
  const redrawDialogText = await page.evaluate('document.querySelector(".dialog-mask").textContent');
  check('重绘模特图前确认说明消耗 1 次额度并提示自动换姿势',
    redrawDialogText.includes('重绘会消耗 1 次今日额度') && redrawDialogText.includes('可切换模特，重绘会自动换一个姿势'), redrawDialogText);
  await submitDialog();
  const pipelineAModelFailed = await waitPipeline(pipelineAId, pipeline => pipeline.activeOpStatus === 'failed', 'A active model failed');
  const failedModelSubmit = studioCallsOf('/admin/studio/api/internal/merchant/model-shot').slice(modelSubmitCountBefore).at(-1);
  check('模特图重绘失败标记 activeOpStatus=failed、请求带旧姿势 excludePoseId 并保留旧图与旧 poseId',
    pipelineAModelFailed.activeError === '模特图重绘失败，已退还 1 次额度。' && pipelineAModelFailed.modelMediaId === oldModelMediaId
      && pipelineAModelFailed.flatMediaId === oldFlatMediaId
      && pipelineAModelFailed.product?.mediaIds?.join(',') === [oldModelMediaId, oldFlatMediaId].join(',')
      && pipelineAModelFailed.poseId === initialPoseId && pipelineAModelFailed.activePoseId === failedModelSubmit?.poseId
      && pipelineAModelFailed.activePoseId !== initialPoseId
      && failedModelSubmit?.form?.modelId === 'm-french' && failedModelSubmit?.form?.sceneId === 'studio'
      && failedModelSubmit?.form?.excludePoseId === initialPoseId, {
      activeError: pipelineAModelFailed.activeError, modelMediaId: pipelineAModelFailed.modelMediaId, form: failedModelSubmit?.form,
      poseId: pipelineAModelFailed.poseId, activePoseId: pipelineAModelFailed.activePoseId,
    });
  checkEqual('模特图重绘失败退额后额度不变', await quotaSummary(), quotaAfterA);
  await waitFor(`document.querySelector('.sheet-ai-pipeline-detail')?.textContent.includes('模特图重绘失败，已退还 1 次额度。') && !document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-redraw="model"]').disabled`, 20000);
  await screenshot('06-redraw-model-failed');

  // Model redraw success switches model/pose and replaces only the model image.
  studioState.modelPolicy.push('succeed');
  await click(`.sheet-ai-pipeline-detail [data-pipeline-redraw="model"]`);
  await submitDialog();
  const pipelineAModelSuccess = await waitPipeline(pipelineAId, pipeline => pipeline.activeOpStatus === null && pipeline.modelId === 'm-french' && pipeline.sceneId === 'studio' && pipeline.modelMediaId && pipeline.modelMediaId !== oldModelMediaId, 'A model redraw succeeded');
  const newModelMediaId = pipelineAModelSuccess.modelMediaId;
  const successfulModelSubmit = studioCallsOf('/admin/studio/api/internal/merchant/model-shot').slice(modelSubmitCountBefore).at(-1);
  check('模特图重绘成功切换模特并换新姿势，仅替换模特图、保留旧图直到成功且保持待确认上架',
    pipelineAModelSuccess.flatMediaId === oldFlatMediaId && pipelineAModelSuccess.awaitingConfirm === true
      && pipelineAModelSuccess.product?.mediaIds?.join(',') === [newModelMediaId, oldFlatMediaId].join(',')
      && pipelineAModelSuccess.poseId && pipelineAModelSuccess.poseId !== initialPoseId
      && pipelineAModelSuccess.poseId === successfulModelSubmit?.poseId && pipelineAModelSuccess.activePoseId === null
      && pipelineAModelSuccess.sceneId === 'studio'
      && successfulModelSubmit?.form?.sceneId === 'studio'
      && successfulModelSubmit?.form?.excludePoseId === initialPoseId, {
      productMediaIds: pipelineAModelSuccess.product?.mediaIds, poseId: pipelineAModelSuccess.poseId,
      activePoseId: pipelineAModelSuccess.activePoseId, form: successfulModelSubmit?.form,
    });
  const modelRedrawRequests = (await page.evaluate('window.__aiFetchLog || []'))
    .filter(entry => entry.path === `/api/m/ai/pipelines/${pipelineAId}/redraw` && entry.json?.op === 'model');
  const modelRedrawRequest = modelRedrawRequests.at(-1);
  check('前端模特重绘请求只提交 op 与 modelId，不提交 sceneId/poseId',
    modelRedrawRequests.length === 2 && Boolean(modelRedrawRequest)
      && modelRedrawRequest.keys.join(',') === 'modelId,op'
      && modelRedrawRequest.json?.modelId === 'm-french'
      && !Object.hasOwn(modelRedrawRequest.json || {}, 'sceneId') && !Object.hasOwn(modelRedrawRequest.json || {}, 'poseId'),
    modelRedrawRequests);
  const quotaAfterModelRedraw = await quotaSummary();
  checkEqual('模特图重绘成功消耗 1 次额度', quotaAfterModelRedraw, { enabled: true, dailyLimit: 20, usedToday: 3, remainingToday: 17 });
  await waitFor(`document.querySelector('.sheet-ai-pipeline-detail .ai-pipeline-preview img')?.getAttribute('src') === "/api/mobile/media/${newModelMediaId}"`, 20000);

  // Flat redraw failure keeps old flat + refunds 1.
  studioState.flatPolicy.push('fail');
  const flatSubmitCountBefore = studioCallsOf('/admin/studio/api/internal/merchant/flat-lay').length;
  await click(`.sheet-ai-pipeline-detail [data-pipeline-redraw="flat"]`);
  await submitDialog();
  const pipelineAFlatFailed = await waitPipeline(pipelineAId, pipeline => pipeline.activeOp === 'flat' && pipeline.activeOpStatus === 'failed', 'A active flat failed');
  const failedFlatSubmit = studioCallsOf('/admin/studio/api/internal/merchant/flat-lay').slice(flatSubmitCountBefore).at(-1);
  check('平拍图重绘失败保留旧平拍图与新模特图并退 1 次额度',
    pipelineAFlatFailed.activeError === '平拍图重绘失败，已退还 1 次额度。' && pipelineAFlatFailed.flatMediaId === oldFlatMediaId
      && pipelineAFlatFailed.modelMediaId === newModelMediaId
      && pipelineAFlatFailed.product?.mediaIds?.join(',') === [newModelMediaId, oldFlatMediaId].join(',')
      && failedFlatSubmit?.form?.pipelineKeyframes === '1' && failedFlatSubmit?.form?.files?.length === 3, {
      activeError: pipelineAFlatFailed.activeError, productMediaIds: pipelineAFlatFailed.product?.mediaIds, form: failedFlatSubmit?.form,
    });
  checkEqual('平拍图重绘失败退额后额度不变', await quotaSummary(), quotaAfterModelRedraw);
  await waitFor(`document.querySelector('.sheet-ai-pipeline-detail')?.textContent.includes('平拍图重绘失败，已退还 1 次额度。')`, 20000);

  // Flat redraw held in progress, then success replaces only the flat image.
  studioState.flatPolicy.push('hold');
  await click(`.sheet-ai-pipeline-detail [data-pipeline-redraw="flat"]`);
  await submitDialog();
  await waitPipeline(pipelineAId, pipeline => pipeline.activeOp === 'flat' && pipeline.activeOpStatus === 'running', 'A active flat running');
  await waitFor(`document.querySelector('.sheet-ai-pipeline-detail')?.textContent.includes('正在重绘平拍图') && document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-redraw="flat"]').disabled && document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-publish="${pipelineAId}"]').disabled`, 20000);
  check('平拍图重绘进行中禁用重绘与上架操作', true);
  await waitFor(`document.querySelector('[data-ai-pipeline-card="${pipelineAId}"]')?.dataset.pipelineState === 'redrawing'`, 20000);
  const redrawCard = await page.evaluate(`(() => {
    const card = document.querySelector('[data-ai-pipeline-card="${pipelineAId}"]');
    return {
      state: card?.dataset.pipelineState || '',
      img: card?.querySelector('img')?.getAttribute('src') || '',
      mask: card?.querySelector('.ai-pipeline-redraw-mask')?.textContent.trim() || '',
      spinner: Boolean(card?.querySelector('.ai-pipeline-redraw-mask .spinner')),
      badge: card?.querySelector('.featured-badge')?.textContent.trim() || '',
    };
  })()`);
  check('单张重绘中保持当前封面图并叠加轻量加载蒙层与重绘提示',
    redrawCard.state === 'redrawing' && redrawCard.img === `/api/mobile/media/${newModelMediaId}`
      && redrawCard.mask.includes('重绘中') && redrawCard.spinner && redrawCard.badge === '待确认', redrawCard);
  await screenshot('07-redraw-flat-running');
  releaseLatestStudioJob('flat', 'succeed');
  const pipelineAFlatSuccess = await waitPipeline(pipelineAId, pipeline => pipeline.activeOpStatus === null && pipeline.flatMediaId && pipeline.flatMediaId !== oldFlatMediaId, 'A active flat succeeded');
  const newFlatMediaId = pipelineAFlatSuccess.flatMediaId;
  check('平拍图重绘成功仅替换平拍图并保留新模特图',
    pipelineAFlatSuccess.modelMediaId === newModelMediaId && pipelineAFlatSuccess.awaitingConfirm === true
      && pipelineAFlatSuccess.product?.mediaIds?.join(',') === [newModelMediaId, newFlatMediaId].join(','), pipelineAFlatSuccess.product?.mediaIds);
  const quotaAfterFlatRedraw = await quotaSummary();
  checkEqual('平拍图重绘成功消耗 1 次额度', quotaAfterFlatRedraw, { enabled: true, dailyLimit: 20, usedToday: 4, remainingToday: 16 });
  await waitFor(`[...document.querySelectorAll('.sheet-ai-pipeline-detail .ai-pipeline-preview img')].map(node => node.getAttribute('src')).join(',') === "/api/mobile/media/${newModelMediaId},/api/mobile/media/${newFlatMediaId}"`, 20000);
  await screenshot('08-detail-after-redraws');

  // ---------- C. Publish from detail, then re-archive must not re-pin ----------
  await click(`.sheet-ai-pipeline-detail [data-pipeline-publish="${pipelineAId}"]`);
  await waitFor('Boolean(document.querySelector(".dialog-mask [data-dialog-submit]"))');
  await submitDialog();
  await waitFor('!document.querySelector(".sheet-ai-pipeline-detail")', 20000);
  await waitFor(`!document.querySelector('[data-ai-pipeline-section="awaiting"]') && Boolean([...document.querySelectorAll('.product-card')].find(card => card.textContent.includes('法式收腰连衣裙')))`, 20000);
  const pipelineAPublished = await waitPipeline(pipelineAId, pipeline => pipeline.awaitingConfirm === false && pipeline.product?.archived === false, 'A published');
  check('手动确认上架后立即移出「待确认上架」进入普通列表', pipelineAPublished.awaitingConfirm === false && pipelineAPublished.product?.archived === false);
  const visitorAfterPublish = await apiJson(`/api/visitor/cards/${visitorSlug}/products`);
  check('上架后公开端可见且封面为模特图在前', visitorAfterPublish.data.total === 1 && visitorAfterPublish.data.items[0]?.name === '法式收腰连衣裙'
    && visitorAfterPublish.data.items[0]?.mediaIds?.[0] === newModelMediaId, visitorAfterPublish.data.items[0]);
  await screenshot('09-published-list');

  // Re-archive through existing product menu, verify not pinned as AI draft again.
  await click(`.product-card .product-more`);
  await waitFor('Boolean(document.querySelector(".sheet-product-menu"))');
  await click('[data-product-menu-status]');
  await submitDialog();
  await waitFor(`!document.querySelector('.product-card')`, 20000);
  await click('[data-archived="1"]');
  await waitFor(`Boolean([...document.querySelectorAll('.product-card')].find(card => card.textContent.includes('法式收腰连衣裙')))`, 20000);
  const pipelineAReArchived = await waitPipeline(pipelineAId, pipeline => pipeline.awaitingConfirm === false && pipeline.product?.archived === true, 'A re-archived');
  check('再次下架后不再作为 AI 草稿置顶', pipelineAReArchived.awaitingConfirm === false && pipelineAReArchived.product?.archived === true);
  await click('[data-archived="0"]');
  await waitFor(`!document.querySelector('.product-card') && !document.querySelector('[data-ai-pipeline-section="awaiting"]')`, 20000);
  await screenshot('10-rearchived-not-pinned');

  // ---------- D. Initial failure/refund, retry -> partial_failed, quick publish ----------
  studioState.flatPolicy.push('fail');
  await openCreateSheet();
  await uploadVideoAndWait();
  await click('[data-ai-pipeline-submit]');
  await waitFor('!document.querySelector(".sheet-layer") && Boolean(document.querySelector("[data-products-list]"))', 15000);
  await waitForPipelineCount();
  const pipelineBId = (await pipelineItems()).find(item => item.id !== pipelineAId).id;
  const pipelineBFailed = await waitPipeline(pipelineBId, pipeline => pipeline.status === 'failed', 'B failed');
  check('平拍失败退 2 次额度、不创建草稿并标记可重试', pipelineBFailed.failedStep === 'flat'
    && pipelineBFailed.errorMessage === '平拍图生成失败，已退还 2 次额度，请重试。' && pipelineBFailed.draftProductId === null, pipelineBFailed);
  checkEqual('初始失败退额后额度回到 4/20', await quotaSummary(), { enabled: true, dailyLimit: 20, usedToday: 4, remainingToday: 16 });
  await waitFor(`document.querySelector('[data-ai-pipeline-card="${pipelineBId}"]')?.textContent.includes('平拍图生成失败，已退还 2 次额度，请重试。') && Boolean(document.querySelector('[data-pipeline-retry="${pipelineBId}"]'))`, 20000);
  const failedCard = await page.evaluate(`(() => {
    const card = document.querySelector('[data-ai-pipeline-card="${pipelineBId}"]');
    const retry = card?.querySelector('.ai-pipeline-retry-hint');
    const cover = card?.querySelector('.ai-pipeline-cover');
    const rect = cover?.getBoundingClientRect();
    return {
      state: card?.dataset.pipelineState || '',
      badge: card?.querySelector('.featured-badge')?.textContent.trim() || '',
      badgeClass: card?.querySelector('.featured-badge')?.className || '',
      photo: Boolean(card?.querySelector('img.product-image:not(.product-image-empty)')),
      placeholder: Boolean(card?.querySelector('.ai-pipeline-cover-placeholder')),
      retryText: retry?.textContent || '',
      retrySelector: retry?.getAttribute('data-pipeline-retry') || '',
      coverRatio: rect && rect.height ? Number((rect.width / rect.height).toFixed(3)) : 0,
      cardClass: card?.className || '',
    };
  })()`);
  check('失败卡片保持 3:4 卡片结构，展示柔和占位底、生成失败角标与可点击重试提示',
    failedCard.state === 'failed' && failedCard.badge === '生成失败' && failedCard.badgeClass.includes('ai-pipeline-badge-error')
      && !failedCard.photo && failedCard.placeholder && failedCard.retryText.includes('点击重试')
      && failedCard.retrySelector === pipelineBId && Math.abs(failedCard.coverRatio - 0.75) < 0.03
      && failedCard.cardClass.includes('product-grid-card'), failedCard);
  await screenshot('11-failed-card');

  studioState.flatPolicy.push('succeed');
  studioState.modelPolicy.push('fail');
  await click(`[data-pipeline-retry="${pipelineBId}"]`);
  await waitFor('Boolean(document.querySelector(".dialog-mask [data-dialog-submit]"))');
  await submitDialog();
  const pipelineBPartial = await waitPipeline(pipelineBId, pipeline => pipeline.status === 'partial_failed' && pipeline.awaitingConfirm === true, 'B partial_failed');
  check('重试后平拍成功、模特失败进入 partial_failed 并只退 1 次额度', pipelineBPartial.failedStep === 'model'
    && pipelineBPartial.errorMessage === '模特图生成失败，已退还 1 次额度，可重绘模特图。'
    && pipelineBPartial.modelMediaId === null && Boolean(pipelineBPartial.flatMediaId)
    && pipelineBPartial.product?.mediaIds?.join(',') === pipelineBPartial.flatMediaId, pipelineBPartial);
  checkEqual('重试并退模特额度后消耗 1 次（累计 5/20，剩 15）', await quotaSummary(), { enabled: true, dailyLimit: 20, usedToday: 5, remainingToday: 15 });
  await waitFor(`document.querySelector('[data-ai-pipeline-card="${pipelineBId}"]')?.textContent.includes('模特图生成失败，已退还 1 次额度，可重绘模特图。')`, 20000);
  const partialCard = await page.evaluate(`(() => {
    const card = document.querySelector('[data-ai-pipeline-card="${pipelineBId}"]');
    const retry = card?.querySelector('.ai-pipeline-retry-hint');
    const cover = card?.querySelector('.ai-pipeline-cover');
    const rect = cover?.getBoundingClientRect();
    return {
      state: card?.dataset.pipelineState || '',
      badge: card?.querySelector('.featured-badge')?.textContent.trim() || '',
      img: card?.querySelector('img')?.getAttribute('src') || '',
      retryText: retry?.textContent || '',
      retryOpen: retry?.getAttribute('data-pipeline-open') || '',
      publish: Boolean(card?.querySelector('[data-pipeline-publish]')),
      coverRatio: rect && rect.height ? Number((rect.width / rect.height).toFixed(3)) : 0,
      cardClass: card?.className || '',
    };
  })()`);
  check('部分失败卡片展示平拍图、模特图失败角标与可点击重试提示且无直达上架按钮',
    partialCard.state === 'partial-failed' && partialCard.badge === '模特图失败'
      && partialCard.img === `/api/mobile/media/${pipelineBPartial.flatMediaId}`
      && partialCard.retryText.includes('点击重试') && partialCard.retryOpen === pipelineBId
      && !partialCard.publish && Math.abs(partialCard.coverRatio - 0.75) < 0.03
      && partialCard.cardClass.includes('product-grid-card'), partialCard);
  await screenshot('12-partial-card');
  await click(`[data-ai-pipeline-section="awaiting"] [data-pipeline-open="${pipelineBId}"]`);
  await waitFor(`Boolean(document.querySelector(".sheet-ai-pipeline-detail")) && document.querySelector('.sheet-ai-pipeline-detail')?.textContent.includes('模特图生成失败，已退还 1 次额度，可重绘模特图。')`, 20000);
  const partialDetail = await page.evaluate(`(() => ({
    labels: [...document.querySelectorAll('.sheet-ai-pipeline-detail .ai-pipeline-preview figcaption')].map(node => node.textContent),
    flatDisabled: document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-redraw="flat"]')?.disabled,
    modelDisabled: document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-redraw="model"]')?.disabled,
  }))()`);
  check('partial_failed 详情仅展示平拍图并可重绘模特图', partialDetail.labels.join(',') === '平拍图' && partialDetail.modelDisabled === false, partialDetail);
  await click('[data-sheet-close]');
  await waitFor('!document.querySelector(".sheet-layer")', 15000);

  // Publish from the awaiting card's detail sheet.
  await click(`[data-ai-pipeline-section="awaiting"] [data-ai-pipeline-card="${pipelineBId}"] [data-pipeline-open="${pipelineBId}"]`);
  await waitFor(`Boolean(document.querySelector(".sheet-ai-pipeline-detail")) && !document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-publish="${pipelineBId}"]')?.disabled`, 20000);
  await click(`.sheet-ai-pipeline-detail [data-pipeline-publish="${pipelineBId}"]`);
  await waitFor('Boolean(document.querySelector(".dialog-mask [data-dialog-submit]"))');
  await submitDialog();
  await waitFor('!document.querySelector(".sheet-ai-pipeline-detail")', 20000);
  await waitFor(`!document.querySelector('[data-ai-pipeline-card="${pipelineBId}"]') && Boolean([...document.querySelectorAll('.product-card')].find(card => card.textContent.includes('法式收腰连衣裙')))`, 20000);
  const pipelineBPublished = await waitPipeline(pipelineBId, pipeline => pipeline.awaitingConfirm === false && pipeline.product?.archived === false, 'B published');
  check('待确认卡片经详情上架成功并进入普通列表', pipelineBPublished.awaitingConfirm === false);
  await screenshot('13-partial-published');

  // ---------- E. Refresh + server restart recovery with persisted jobId, copy fallback ----------
  studioState.garmentFail = true;
  studioState.flatPolicy.push('hold');
  studioState.modelPolicy.push('succeed');
  await openCreateSheet();
  await waitFor(`document.querySelector('.sheet-ai-flat [data-ai-pipeline-model="m-french"]')?.getAttribute('aria-pressed') === 'true' && document.querySelectorAll('.sheet-ai-flat [data-ai-pipeline-scene], .sheet-ai-flat .ai-scene-list').length === 0`, 15000);
  check('套图面板记住上次成功选择的模特且不展示场景选项', true);
  await uploadVideoAndWait();
  await click('[data-ai-pipeline-submit]');
  await waitFor('!document.querySelector(".sheet-layer") && Boolean(document.querySelector("[data-products-list]"))', 15000);
  await waitForPipelineCount();
  const pipelineCId = (await pipelineItems()).find(item => item.id !== pipelineAId && item.id !== pipelineBId).id;
  await waitPipeline(pipelineCId, pipeline => pipeline.status === 'flat_running', 'C flat_running');
  await waitFor(`document.querySelector('[data-ai-pipeline-card="${pipelineCId}"]')?.textContent.includes('生成平拍图中')`, 20000);
  const cFlatJob = heldStudioJob('flat');
  check('重启前流水线 C 已提交并持久化平拍任务', Boolean(cFlatJob));
  const flatSubmissionsBeforeRestart = studioCallsOf('/admin/studio/api/internal/merchant/flat-lay').length;

  // Page refresh resumes persisted active pipeline.
  await openProducts(currentBase + '/m/');
  await waitFor(`document.querySelector('[data-ai-pipeline-card="${pipelineCId}"]')?.textContent.includes('生成平拍图中')`, 20000);
  check('刷新页面后自动恢复进行中流水线卡片', (await pipelineItems()).find(item => item.id === pipelineCId)?.status === 'flat_running');
  await screenshot('14-refresh-recovery');

  // Server restart: close old server while job held, start new server on same DB.
  await page.call('Page.navigate', { url: 'about:blank' });
  await pause(200);
  await service.close();
  service = null;
  const second = await startService('e2e-worker-2');
  service = second.service; rawStore = second.rawStore;
  currentBase = service.url;
  currentCookie = await loginMerchant(currentBase);
  await openProducts(currentBase + '/m/');
  await waitFor(`Boolean(document.querySelector('[data-ai-pipeline-card="${pipelineCId}"]')) && document.querySelector('[data-ai-pipeline-card="${pipelineCId}"]')?.textContent.includes('生成平拍图中')`, 25000);
  const pollsBeforeRestart = cFlatJob.polls;
  const restartStarted = Date.now();
  while (cFlatJob.polls <= pollsBeforeRestart && Date.now() - restartStarted < 15000) await pause(40);
  check('服务重启后按持久化 jobId 续轮询且未重复提交平拍任务',
    cFlatJob.polls > pollsBeforeRestart
      && studioCallsOf('/admin/studio/api/internal/merchant/flat-lay').length === flatSubmissionsBeforeRestart,
    { pollsBeforeRestart, pollsAfter: cFlatJob.polls, flatSubmissionsBeforeRestart, flatSubmissionsNow: studioCallsOf('/admin/studio/api/internal/merchant/flat-lay').length });
  const pipelineCAfterRestart = await waitPipeline(pipelineCId, pipeline => pipeline.status === 'flat_running', 'C still flat_running after restart');
  check('重启后任务状态保持 flat_running', pipelineCAfterRestart.status === 'flat_running');

  releaseLatestStudioJob('flat', 'succeed');
  const pipelineCDone = await waitPipeline(pipelineCId, pipeline => pipeline.status === 'pending_confirm' && pipeline.awaitingConfirm === true, 'C pending_confirm with copy fallback', 30000);
  check('文案接口失败兜底「AI 上新款」并继续完成模特图', pipelineCDone.generatedName === 'AI 上新款'
    && pipelineCDone.generatedDescription === '' && pipelineCDone.generatedTags.length === 0
    && pipelineCDone.categoryId === null && pipelineCDone.product?.name === 'AI 上新款'
    && pipelineCDone.product?.description === '' && Boolean(pipelineCDone.modelMediaId) && Boolean(pipelineCDone.flatMediaId), {
    generatedName: pipelineCDone.generatedName, generatedDescription: pipelineCDone.generatedDescription,
    categoryId: pipelineCDone.categoryId, product: pipelineCDone.product,
  });
  checkEqual('C 完成（含文案失败兜底）共消耗 2 次额度（累计 7/20，剩 13）', await quotaSummary(), { enabled: true, dailyLimit: 20, usedToday: 7, remainingToday: 13 });
  check('C 完成后模型图仍提交且草稿保持归档', studioCallsOf('/admin/studio/api/internal/merchant/model-shot').length >= 5 && pipelineCDone.product?.archived === true,
    { modelSubmissions: studioCallsOf('/admin/studio/api/internal/merchant/model-shot').length });
  await waitFor(`document.querySelector('[data-ai-pipeline-section="awaiting"]')?.textContent.includes('AI 上新款') && !document.querySelector('[data-ai-pipeline-card="${pipelineCId}"][data-status="flat_running"]')`, 25000);
  await screenshot('15-recovery-complete');
  const visitorFinal = await apiJson(`/api/visitor/cards/${visitorSlug}/products`);
  check('重启恢复完成的 AI 草稿未公开，公开列表仅含已上架商品', visitorFinal.data.total === 1 && visitorFinal.data.items.every(item => item.name === '法式收腰连衣裙'), visitorFinal.data.items.map(item => item.name));
  await click(`[data-ai-pipeline-section="awaiting"] [data-ai-pipeline-card="${pipelineCId}"] [data-pipeline-open="${pipelineCId}"]`);
  await waitFor(`Boolean(document.querySelector(".sheet-ai-pipeline-detail")) && !document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-publish="${pipelineCId}"]')?.disabled`, 20000);
  await click(`.sheet-ai-pipeline-detail [data-pipeline-publish="${pipelineCId}"]`);
  await waitFor('Boolean(document.querySelector(".dialog-mask [data-dialog-submit]"))');
  await submitDialog();
  await waitFor(`!document.querySelector('[data-ai-pipeline-card="${pipelineCId}"]') && !document.querySelector(".sheet-ai-pipeline-detail")`, 20000);
  check('恢复后的草稿可正常手动上架', (await waitPipeline(pipelineCId, pipeline => pipeline.awaitingConfirm === false && pipeline.product?.archived === false, 'C published')).awaitingConfirm === false);

  // ---------- F. Edit-existing boundary: set tab stays disabled ----------
  await click('.product-card [data-product-edit]');
  await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product] #product-form")) && document.querySelector(".sheet[data-sheet=product] #sheet-title")?.textContent === "编辑款式"', 15000);
  await waitFor('Boolean(document.querySelector("[data-ai-flat-slot] [data-action=ai-flat-open]")) && !document.querySelector("[data-ai-flat-slot] [data-action=ai-flat-open]").disabled', 15000);
  await click('[data-ai-flat-slot] [data-action="ai-flat-open"]');
  await waitFor('Boolean(document.querySelector(".sheet-ai-flat .ai-type-card[data-ai-type=set]"))', 15000);
  const editBoundary = await page.evaluate(`(() => {
    const card = document.querySelector('.sheet-ai-flat .ai-type-card[data-ai-type="set"]');
    if (card && !card.disabled) card.click();
    return {
      title: document.querySelector('.sheet-ai-flat #sheet-title')?.textContent || '',
      text: card?.textContent || '',
      disabled: card?.disabled,
      ariaDisabled: card?.getAttribute('aria-disabled'),
      pressed: card?.getAttribute('aria-pressed'),
      hasPipelinePanel: Boolean(document.querySelector('.sheet-ai-flat [data-ai-pipeline-panel]')),
    };
  })()`);
  check('编辑已有款式时「套图」不可点并提示仅新建款式可用',
    editBoundary.title === 'AI 生图' && editBoundary.disabled === true && editBoundary.ariaDisabled === 'true'
      && editBoundary.text.includes('套图') && editBoundary.text.includes('仅新建款式可用')
      && editBoundary.pressed === 'false' && !editBoundary.hasPipelinePanel, editBoundary);
  await screenshot('16-edit-set-disabled');
  await click('[data-sheet-close]');
  await waitFor('!document.querySelector(".sheet-ai-flat") && Boolean(document.querySelector(".sheet[data-sheet=product] #product-form"))');
  await click('[data-sheet-close]');
  await waitFor('!document.querySelector(".sheet-layer") && Boolean(document.querySelector("[data-products-list]"))', 15000);

  // ---------- G. Concurrent pipeline cards in the two-column 3:4 grid ----------
  const existingPipelineIds = new Set((await pipelineItems()).map(item => item.id));
  studioState.flatPolicy.push('hold', 'hold', 'hold');
  for (let index = 0; index < 3; index += 1) {
    await openCreateSheet();
    await uploadVideoAndWait();
    await chooseCreate('m-french');
    await click('[data-ai-pipeline-submit]');
    await waitFor('!document.querySelector(".sheet-layer") && Boolean(document.querySelector("[data-products-list]"))', 15000);
  }
  const concurrentIds = (await pipelineItems()).map(item => item.id).filter(id => !existingPipelineIds.has(id));
  checkEqual('并发场景创建三条流水线任务', concurrentIds.length, 3);
  for (const id of concurrentIds) await waitPipeline(id, pipeline => pipeline.status === 'flat_running', 'concurrent flat_running');
  await waitFor(`(() => {
    const cards = [...document.querySelectorAll('[data-ai-pipeline-section="active"] [data-ai-pipeline-card][data-pipeline-state="running"]')];
    return cards.length === 3 && cards.every(card => card.querySelector('.ai-pipeline-cover-status')?.textContent.includes('生成平拍图中'));
  })()`, 20000);
  const concurrentCards = await page.evaluate(`(() => {
    const cards = [...document.querySelectorAll('[data-ai-pipeline-section="active"] [data-ai-pipeline-card]')];
    const grid = cards[0]?.closest('.ai-pipeline-cards');
    return {
      count: cards.length,
      states: cards.map(card => card.dataset.pipelineState),
      statuses: cards.map(card => card.querySelector('.ai-pipeline-cover-status')?.textContent.trim() || ''),
      skeletons: cards.every(card => Boolean(card.querySelector('.ai-pipeline-skeleton'))),
      placeholders: cards.every(card => Boolean(card.querySelector('.ai-pipeline-title-placeholder'))),
      columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
      ratios: cards.map(card => {
        const rect = card.querySelector('.ai-pipeline-cover')?.getBoundingClientRect();
        return rect && rect.height ? Number((rect.width / rect.height).toFixed(3)) : 0;
      }),
    };
  })()`);
  check('三条任务并发运行并同时以双列 3:4 骨架卡片呈现生成状态',
    concurrentCards.count === 3 && concurrentCards.columns === 2
      && concurrentCards.states.every(state => state === 'running')
      && concurrentCards.statuses.every(text => text.includes('生成平拍图中'))
      && concurrentCards.skeletons && concurrentCards.placeholders
      && concurrentCards.ratios.every(ratio => Math.abs(ratio - 0.75) < 0.03), concurrentCards);
  const heldFlatCount = [...studioState.jobs.values()].filter(job => job.kind === 'flat' && job.mode === 'hold').length;
  checkEqual('并发执行时三条平拍任务均已提交并处于保持状态', heldFlatCount, 3);
  await screenshot('17-concurrent-cards');
  releaseAllHeldStudioJobs('flat', 'succeed');
  for (const id of concurrentIds) await waitPipeline(id, pipeline => pipeline.status === 'pending_confirm' && pipeline.awaitingConfirm === true, 'concurrent pending_confirm', 30000);
  await waitFor(`document.querySelectorAll('[data-ai-pipeline-section="awaiting"] [data-ai-pipeline-card]').length >= 3 && !document.querySelector('[data-ai-pipeline-section="active"]')`, 25000);
  const concurrentAwaiting = await page.evaluate(`(() => {
    const cards = [...document.querySelectorAll('[data-ai-pipeline-section="awaiting"] [data-ai-pipeline-card]')];
    const grid = cards[0]?.closest('.ai-pipeline-cards');
    return {
      count: cards.length,
      badges: cards.map(card => card.querySelector('.featured-badge')?.textContent.trim() || ''),
      columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
      images: cards.every(card => Boolean(card.querySelector('.product-cover img'))),
      cardClass: cards.every(card => card.className.includes('product-card') && card.className.includes('product-grid-card')),
    };
  })()`);
  check('并发完成的待确认卡片全部以双列 3:4 成品卡片与待确认角标呈现',
    concurrentAwaiting.count >= 3 && concurrentAwaiting.badges.every(text => text === '待确认')
      && concurrentAwaiting.columns === 2 && concurrentAwaiting.images && concurrentAwaiting.cardClass, concurrentAwaiting);
  await screenshot('18-concurrent-awaiting');
  checkEqual('三条并发任务累计消耗 6 次额度（累计 13/20，剩 7）', await quotaSummary(), { enabled: true, dailyLimit: 20, usedToday: 13, remainingToday: 7 });

  // ---------- H. Image mode pipeline: mode switch, uploads, first-image progressive cover, redraw reuse ----------
  const imageQuotaBefore = await quotaSummary();
  const imageExtractBefore = studioCallsOf('/admin/studio/api/video-frames/extract').length;
  const imageFlatCallsBefore = studioCallsOf('/admin/studio/api/internal/merchant/flat-lay').length;
  const imagePipelineIdsBefore = new Set((await pipelineItems()).map(item => item.id));
  await openCreateSheet();
  const imageModeSwitch = await page.evaluate(`(() => {
    const switchEl = document.querySelector('.sheet-ai-flat .ai-mode-switch');
    const buttons = [...document.querySelectorAll('.sheet-ai-flat [data-ai-pipeline-mode]')];
    const imagesPanel = document.querySelector('.sheet-ai-flat [data-ai-pipeline-panel-mode="images"]');
    const videoPanel = document.querySelector('.sheet-ai-flat [data-ai-pipeline-panel-mode="video"]');
    return {
      hasSwitch: Boolean(switchEl),
      labels: buttons.map(button => button.textContent.trim()),
      pressed: buttons.map(button => button.getAttribute('aria-pressed')),
      imagesHidden: imagesPanel?.hidden,
      videoHidden: videoPanel?.hidden,
      hasImageUpload: Boolean(document.querySelector('.sheet-ai-flat [data-upload-target="pipeline-images"]')),
      submitDisabled: document.querySelector('.sheet-ai-flat [data-ai-pipeline-submit]')?.disabled,
    };
  })()`);
  check('套图面板顶部提供图片（1–3 张）/视频分段切换，默认视频且未上传图片时禁用提交',
    imageModeSwitch.hasSwitch && imageModeSwitch.labels.join(',') === '图片（1–3 张）,视频'
      && imageModeSwitch.pressed.join(',') === 'false,true'
      && imageModeSwitch.imagesHidden === true && imageModeSwitch.videoHidden === false
      && imageModeSwitch.hasImageUpload && imageModeSwitch.submitDisabled === true, imageModeSwitch);
  await page.evaluate(`document.querySelector('.sheet-ai-flat [data-ai-pipeline-mode="images"]').click()`);
  await waitFor(`document.querySelector('.sheet-ai-flat [data-ai-pipeline-mode="images"]').getAttribute('aria-pressed') === 'true'
    && !document.querySelector('.sheet-ai-flat [data-ai-pipeline-panel-mode="images"]').hidden
    && document.querySelector('.sheet-ai-flat [data-ai-pipeline-panel-mode="video"]').hidden`);
  const imageModePanel = await page.evaluate(`(() => ({
    uploadHint: document.querySelector('.sheet-ai-flat [data-upload-target="pipeline-images"]')?.textContent || '',
    body: document.querySelector('.sheet-ai-flat .sheet-body')?.textContent || '',
    submitDisabled: document.querySelector('.sheet-ai-flat [data-ai-pipeline-submit]')?.disabled,
  }))()`);
  check('切到图片模式显示 1–3 张图片上传区、模特选择与消耗 2 次提示且无场景控件',
    imageModePanel.uploadHint.includes('添加图片') && imageModePanel.body.includes('支持 JPG / PNG / WebP')
      && imageModePanel.body.includes('图片（1–3 张）') && imageModePanel.body.includes('选择模特')
      && !imageModePanel.body.includes('场景') && imageModePanel.submitDisabled === true, imageModePanel);
  await screenshot('19-image-mode-panel');
  await uploadImagesAndWait([imageFile1, imageFile2]);
  await chooseCreate('m-french');
  studioState.flatPolicy.push('hold');
  studioState.modelPolicy.push('hold');
  await click('[data-ai-pipeline-submit]');
  await waitFor('!document.querySelector(".sheet-layer") && Boolean(document.querySelector("[data-products-list]"))', 15000);
  const imageCreated = await waitValue(async () => {
    const items = await pipelineItems();
    return items.find(item => !imagePipelineIdsBefore.has(item.id)) || null;
  }, 'new image pipeline');
  const imagePipelineId = imageCreated.id;
  const imagePipelineRunning = await waitPipeline(imagePipelineId, pipeline => pipeline.status === 'flat_running', 'image flat_running');
  await waitFor(`document.querySelector('[data-ai-pipeline-card="${imagePipelineId}"]')?.textContent.includes('生成平拍图中')`, 20000);
  const imageProgressiveState = await page.evaluate(`(() => {
    const card = document.querySelector('[data-ai-pipeline-card="${imagePipelineId}"]');
    const cover = card?.querySelector('.ai-pipeline-cover');
    const rect = cover?.getBoundingClientRect();
    const grid = card?.closest('.ai-pipeline-cards');
    return {
      keyframes: ${JSON.stringify(imagePipelineRunning.keyframeMediaIds)},
      img: card?.querySelector('img.product-image')?.getAttribute('src') || '',
      scan: Boolean(card?.querySelector('.ai-pipeline-cover-scan')),
      skeleton: Boolean(card?.querySelector('.ai-pipeline-skeleton')),
      statusText: card?.querySelector('.ai-pipeline-cover-status')?.textContent.trim() || '',
      state: card?.dataset.pipelineState || '',
      cardClass: card?.className || '',
      columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
      coverRatio: rect && rect.height ? Number((rect.width / rect.height).toFixed(3)) : 0,
    };
  })()`);
  const imageFlatCall = await waitValue(() => {
    const calls = studioCallsOf('/admin/studio/api/internal/merchant/flat-lay');
    return calls.length > imageFlatCallsBefore ? calls.at(-1) : null;
  }, 'image flat submission');
  check('图片模式直接以第 1 张上传图片为 3:4 渐进底图并叠加光扫与生成平拍图提示，无灰色占位期',
    imageProgressiveState.keyframes.length === 2
      && imageProgressiveState.keyframes[0] !== imageProgressiveState.keyframes[1]
      && imageProgressiveState.img === `/api/mobile/media/${imageProgressiveState.keyframes[0]}`
      && imageProgressiveState.scan && !imageProgressiveState.skeleton
      && imageProgressiveState.statusText.includes('生成平拍图中') && imageProgressiveState.state === 'running'
      && imageProgressiveState.cardClass.includes('product-card') && imageProgressiveState.columns === 2
      && Math.abs(imageProgressiveState.coverRatio - 0.75) < 0.03, imageProgressiveState);
  check('图片模式跳过视频抽帧并以 2 张上传图片提交平拍生成',
    studioCallsOf('/admin/studio/api/video-frames/extract').length === imageExtractBefore
      && imageFlatCall?.form?.files?.length === 2 && imageFlatCall?.form?.pipelineKeyframes === '1', {
    extractBefore: imageExtractBefore, extractNow: studioCallsOf('/admin/studio/api/video-frames/extract').length,
    form: imageFlatCall?.form,
  });
  await screenshot('20-image-progressive-card');
  releaseLatestStudioJob('flat', 'succeed');
  const imageModelRunning = await waitPipeline(imagePipelineId, pipeline => pipeline.status === 'model_running', 'image model_running');
  releaseLatestStudioJob('model', 'succeed');
  const imageCompleted = await waitPipeline(imagePipelineId, pipeline => pipeline.status === 'pending_confirm' && pipeline.awaitingConfirm === true, 'image pending_confirm');
  check('图片模式完成后保持原始上传关键帧与空视频来源并进入待确认上架',
    imageCompleted.sourceVideoMediaId === null
      && imageCompleted.keyframeMediaIds.join(',') === imagePipelineRunning.keyframeMediaIds.join(',')
      && Boolean(imageCompleted.flatMediaId) && Boolean(imageCompleted.modelMediaId)
      && imageCompleted.product?.mediaIds?.join(',') === [imageCompleted.modelMediaId, imageCompleted.flatMediaId].join(','),
    { source: imageCompleted.sourceVideoMediaId, keyframes: imageCompleted.keyframeMediaIds, mediaIds: imageCompleted.product?.mediaIds });
  check('图片模式整套完成消耗 2 次额度',
    (await quotaSummary()).usedToday === imageQuotaBefore.usedToday + 2
      && (await quotaSummary()).remainingToday === imageQuotaBefore.remainingToday - 2, await quotaSummary());
  await waitFor(`Boolean(document.querySelector('[data-ai-pipeline-section="awaiting"] [data-ai-pipeline-card="${imagePipelineId}"]'))`, 20000);

  const oldImageFlatId = imageCompleted.flatMediaId;
  const oldImageModelId = imageCompleted.modelMediaId;
  await click(`[data-ai-pipeline-section="awaiting"] [data-ai-pipeline-card="${imagePipelineId}"] [data-pipeline-open="${imagePipelineId}"]`);
  await waitFor(`Boolean(document.querySelector(".sheet-ai-pipeline-detail")) && !document.querySelector('.sheet-ai-pipeline-detail [data-pipeline-redraw="flat"]')?.disabled`, 20000);
  const imageFlatCallsBeforeRedraw = studioCallsOf('/admin/studio/api/internal/merchant/flat-lay').length;
  const imageExtractBeforeRedraw = studioCallsOf('/admin/studio/api/video-frames/extract').length;
  await click(`.sheet-ai-pipeline-detail [data-pipeline-redraw="flat"]`);
  await submitDialog();
  const imageRedrawCall = await waitValue(() => {
    const calls = studioCallsOf('/admin/studio/api/internal/merchant/flat-lay');
    return calls.length > imageFlatCallsBeforeRedraw ? calls.at(-1) : null;
  }, 'image flat redraw submission');
  const imageRedrawn = await waitPipeline(imagePipelineId, pipeline => pipeline.activeOp === null && pipeline.status === 'pending_confirm' && pipeline.flatMediaId && pipeline.flatMediaId !== oldImageFlatId, 'image flat redraw completion');
  check('图片模式重绘平拍图复用原始上传图片且不重新抽帧',
    imageRedrawCall?.form?.files?.length === 2
      && imageRedrawCall?.form?.requestId !== imageFlatCall?.form?.requestId
      && studioCallsOf('/admin/studio/api/video-frames/extract').length === imageExtractBeforeRedraw
      && imageRedrawn.sourceVideoMediaId === null
      && imageRedrawn.keyframeMediaIds.join(',') === imagePipelineRunning.keyframeMediaIds.join(',')
      && imageRedrawn.modelMediaId === oldImageModelId
      && imageRedrawn.product?.mediaIds?.join(',') === [oldImageModelId, imageRedrawn.flatMediaId].join(','), {
    form: imageRedrawCall?.form, keyframes: imageRedrawn.keyframeMediaIds, mediaIds: imageRedrawn.product?.mediaIds,
    extractBefore: imageExtractBeforeRedraw, extractNow: studioCallsOf('/admin/studio/api/video-frames/extract').length,
  });
  await waitFor(`[...document.querySelectorAll('.sheet-ai-pipeline-detail .ai-pipeline-preview img')].map(node => node.getAttribute('src')).join(',') === "/api/mobile/media/${oldImageModelId},/api/mobile/media/${imageRedrawn.flatMediaId}"`, 20000);
  check('图片模式整套加平拍重绘共消耗 3 次额度',
    (await quotaSummary()).usedToday === imageQuotaBefore.usedToday + 3
      && (await quotaSummary()).remainingToday === imageQuotaBefore.remainingToday - 3, await quotaSummary());
  await screenshot('21-image-redraw-detail');
  await click('[data-sheet-close]');
  await waitFor('!document.querySelector(".sheet-layer")', 15000);

  const exceptions = Array.isArray(page.exceptions) ? [...page.exceptions] : [];
  checkEqual('浏览器 console error 为 0 且无未捕获异常', { consoleErrors, exceptions }, { consoleErrors: [], exceptions: [] });
  check('全流程包含关键交互检查', checks.length >= 30);
  await mkdir(outputDir, { recursive: true });
  await writeFile(join(outputDir, 'browser-e2e-results.json'), JSON.stringify({
    checks, screenshots, consoleErrors, exceptions,
    studioCalls: {
      extract: studioCallsOf('/admin/studio/api/video-frames/extract').length,
      flatLay: studioCallsOf('/admin/studio/api/internal/merchant/flat-lay').length,
      modelShot: studioCallsOf('/admin/studio/api/internal/merchant/model-shot').length,
      garment: studioState.garmentCalls.length,
      jobs: studioState.jobs.size,
    },
  }, null, 2));
  console.log(`OK ${checks.length} checks, ${screenshots.length} screenshots, 0 console errors`);
} finally {
  try { await page?.close?.(); } catch {}
  try { await browser?.close?.(); } catch {}
  try { if (service) await service.close(); } catch {}
  try { await new Promise(resolveClose => studio.close(resolveClose)); } catch {}
  try { await rm(tempDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch {}
}
