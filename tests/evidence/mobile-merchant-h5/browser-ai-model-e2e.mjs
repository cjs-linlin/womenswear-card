// Isolated headless acceptance for /m/ AI model-shot flow.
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
const outputDir = join(root, 'tests/evidence/mobile-ai-model');
await mkdir(outputDir, { recursive: true });
const STUDIO_TOKEN = 'synthetic-browser-mobile-model-token';
const phone = '13800000092';
const password = 'Synthetic-Model-browser-2026!';
const checks = [];
const screenshots = [];
const studioCalls = [];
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

const imageBytes = garmentPng({ width: 720, height: 960, variant: 0 });
const resultBytes = garmentPng({ width: 720, height: 960, variant: 1 });
const personaBytes = garmentPng({ width: 480, height: 640, variant: 3 });
const frameBytes = garmentPng({ width: 640, height: 480, variant: 2 });
const tempDir = await mkdtemp(join(tmpdir(), 'mobile-ai-model-e2e-'));
const imageFile = join(tempDir, 'ref.png');
const videoFile = join(tempDir, 'clip.mp4');
await writeFile(imageFile, imageBytes);
await writeFile(videoFile, Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d61646174', 'hex'));

const studioState = { nextJob: 0, jobs: new Map(), failNextJob: false, emptyPick: false };
const studioSessionId = 'vf-0123456789abcdef0123456789abcdef';
const studioSession = id => ({
  id, createdAt: '2026-12-25T00:00:00.000Z', filename: 'clip.mp4', targetFrames: 6,
  model: 'secret-model', garmentPrompt: 'secret-prompt', elapsedMs: 12,
  frames: [0, 1, 2, 3, 4, 5].map(index => ({
    index, timeSec: 0.5 + index * 0.5, frameNumber: index + 1, width: 640, height: 480, segment: index,
    originalUrl: `/admin/studio/raw/${index}.png`, thumbUrl: `/admin/studio/raw/${index}-thumb.png`,
  })),
});
const studio = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const url = new URL(request.url, 'http://127.0.0.1');
  const record = { method: request.method, path: url.pathname, contentType: request.headers['content-type'] || '', bytes: body.length };
  studioCalls.push(record);
  const send = (status, value) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(value));
  };
  if (request.headers['x-studio-internal-token'] !== STUDIO_TOKEN) return send(401, { error: { code: 'UNAUTHORIZED' } });
  if (url.pathname === '/admin/studio/api/internal/merchant/model-options' && request.method === 'GET') {
    return send(200, {
      models: [
        { id: 'm-french', name: '法式温柔', promptHint: 'secret-model-hint' },
        { id: 'm-minimal', name: '极简高冷', promptHint: 'secret-model-hint' },
      ],
      scenes: [
        { id: 'studio', name: '纯色棚拍', prompt: 'secret-scene-prompt' },
        { id: 'interior', name: '极简室内', prompt: 'secret-scene-prompt' },
        { id: 'street', name: '自然街拍', prompt: 'secret-scene-prompt' },
      ],
      defaultModelId: 'm-french', defaultSceneId: 'studio', size: '3:4',
      secretModel: 'secret-model', secretChannel: 'secret-channel',
    });
  }
  const modelImageMatch = /^\/admin\/studio\/api\/internal\/merchant\/model-options\/models\/([A-Za-z0-9_-]{1,64})\/image$/.exec(url.pathname);
  if (modelImageMatch && (request.method === 'GET' || request.method === 'HEAD')) {
    response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(personaBytes.length), 'Cache-Control': 'private, max-age=3600' });
    return response.end(request.method === 'HEAD' ? undefined : personaBytes);
  }
  if (url.pathname === '/admin/studio/api/internal/merchant/model-shot' && request.method === 'POST') {
    if (record.contentType.startsWith('multipart/form-data')) {
      const form = await new Request('http://localhost/model-shot', { method: 'POST', headers: { 'content-type': record.contentType }, body }).formData();
      record.multipart = {
        formKeys: [...form.keys()],
        merchantId: form.get('merchantId'),
        modelId: form.get('modelId'),
        sceneId: form.get('sceneId'),
        excludePoseId: form.get('excludePoseId'),
        mediaIds: form.get('mediaIds'),
        files: [],
      };
      for (const entry of form.getAll('files')) {
        record.multipart.files.push({
          name: entry.name, type: entry.type, size: entry.size,
          bytes: Buffer.from(await entry.arrayBuffer()).length,
        });
      }
    } else if (record.contentType.startsWith('application/json')) {
      try { record.json = JSON.parse(body.toString('utf8') || '{}'); } catch { record.json = null; }
    }
    studioState.nextJob += 1;
    const jobId = 'mj-' + studioState.nextJob.toString(16).padStart(32, '0');
    const poseId = `pose-${studioState.nextJob}`;
    studioState.jobs.set(jobId, { fail: studioState.failNextJob, polls: 0, input: record.contentType, poseId });
    studioState.failNextJob = false;
    record.jobId = jobId;
    record.poseId = poseId;
    return send(200, { jobId, status: 'queued', poseId, secretModel: 'secret-model', prompt: 'secret-prompt', channel: 'secret-channel' });
  }
  let match = /^\/admin\/studio\/api\/internal\/merchant\/jobs\/(mj-[0-9a-f]{32})$/.exec(url.pathname);
  if (match && request.method === 'GET') {
    const job = studioState.jobs.get(match[1]);
    if (!job) return send(404, { error: { code: 'MERCHANT_JOB_NOT_FOUND' } });
    job.polls += 1;
    if (job.fail) return send(200, { jobId: match[1], status: 'failed', poseId: job.poseId, error: '合成模特生成失败，请稍后重试。', model: 'secret-model' });
    return send(200, { jobId: match[1], status: job.polls < 2 ? 'running' : 'succeeded', poseId: job.poseId, model: 'secret-model', channel: 'secret-channel' });
  }
  match = /^\/admin\/studio\/api\/internal\/merchant\/jobs\/(mj-[0-9a-f]{32})\/image$/.exec(url.pathname);
  if (match && (request.method === 'GET' || request.method === 'HEAD')) {
    const job = studioState.jobs.get(match[1]);
    if (!job || job.fail || job.polls < 2) return send(409, { error: { code: 'MERCHANT_JOB_NOT_READY' } });
    response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(resultBytes.length) });
    return response.end(request.method === 'HEAD' ? undefined : resultBytes);
  }
  if (url.pathname === '/admin/studio/api/video-frames/extract' && request.method === 'POST') {
    record.targetFrames = url.searchParams.get('targetFrames');
    record.filename = url.searchParams.get('filename');
    return send(200, { session: studioSession(studioSessionId) });
  }
  if (url.pathname === `/admin/studio/api/video-frames/sessions/${studioSessionId}/ai-pick` && request.method === 'POST') {
    return send(200, {
      ok: true, session: {
        ...studioSession(studioSessionId),
        aiPick: { model: 'secret-model', garmentPrompt: 'secret-prompt', elapsedMs: 9,
          picks: studioState.emptyPick ? [] : [{ index: 1, category: 'best', reason: '正面清晰', model: 'secret-model', garmentPrompt: 'secret-prompt' }] },
      },
      picks: [], garmentPrompt: 'secret-prompt',
    });
  }
  if (new RegExp(`^/admin/studio/api/video-frames/sessions/${studioSessionId}/frames/\\d+$`).test(url.pathname)
    && (request.method === 'GET' || request.method === 'HEAD')) {
    response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(frameBytes.length) });
    return response.end(request.method === 'HEAD' ? undefined : frameBytes);
  }
  return send(404, { error: { code: 'NOT_FOUND' } });
});
await new Promise((resolveListen, reject) => { studio.once('error', reject); studio.listen(0, '127.0.0.1', resolveListen); });
const studioOrigin = `http://127.0.0.1:${studio.address().port}`;

let browser, service, raw;
try {
  const dbFile = join(tempDir, 'isolated.sqlite');
  let clock = Date.parse('2026-12-25T05:00:00.000Z');
  service = await startLocalMerchantServer({
    filename: dbFile, port: 0, now: () => clock, authMode: 'development',
    adminConfiguration: { username: 'synthetic-model-browser-admin', password: 'Synthetic-Model-admin-2026!', sessionFilename: ':memory:' },
    studioConfiguration: { enabled: true, upstreamUrl: studioOrigin, internalToken: STUDIO_TOKEN },
    storeFactory: async ({ filename, options }) => {
      raw = openLocalMerchantStore(filename, options);
      return createAsyncMerchantStore(raw);
    },
  });
  const base = service.url;
  const merchant = raw.createMerchant('合成AI模特验收商家');
  await raw.setMobileCredentials(merchant.id, { phone, password });
  raw.updateMerchantConfig(merchant.id, { aiFlatDailyLimit: 3 });
  const login = await fetch(base + '/api/mobile/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ phone, password }),
  });
  assert.equal(login.status, 200);

  browser = await launchHeadlessBrowser({ width: 390, height: 844 });
  const page = await browser.newPage();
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
  const waitFor = async (expression, timeout = 20000) => {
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
  const confirmCrop = async () => {
    await waitFor('Boolean(document.querySelector(".crop-confirm")) && !document.querySelector(".crop-confirm").disabled', 15000);
    await page.evaluate('document.querySelector(".crop-confirm").click()');
    await waitFor('!document.querySelector(".crop-dialog")', 15000);
  };
  const screenshot = async name => {
    await page.call('Page.bringToFront');
    await page.waitFor("document.visibilityState === 'visible' && document.getAnimations().every(animation => animation.playState !== 'running')");
    await page.screenshot(join(outputDir, name + '.png'));
    screenshots.push(name + '.png');
  };
  const openAiOnProduct = async () => {
    await click('[data-ai-flat-slot] [data-action="ai-flat-open"]');
    await waitFor('Boolean(document.querySelector(".sheet-ai-flat")) && Boolean(document.querySelector("[data-ai-files]"))');
  };
  const switchToModel = async expectedPrefill => {
    await click('.ai-type-card[data-ai-type="model"]');
    await waitFor(`document.querySelector('.ai-type-card[data-ai-type="model"]').getAttribute('aria-pressed') === 'true'
      && !document.querySelector('[data-ai-model-section]').hidden
      && document.querySelectorAll('.ai-model-card').length === 2
      && document.querySelectorAll('.ai-scene-pill, .ai-scene-list, [data-ai-scene]').length === 0
      && document.querySelectorAll('[data-ai-panel="images"] .ai-ref-tile').length === ${expectedPrefill}`, 20000);
  };

  await page.navigate(base + '/m/');
  await waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector(".loading-state")');
  await fill('#login-form [name="phone"]', phone);
  await fill('#login-form [name="password"]', password);
  await page.evaluate('document.querySelector("#login-form").requestSubmit()');
  await waitFor('Boolean(document.querySelector("[data-action=new-product]")) && !document.querySelector(".loading-state")', 20000);
  await pause(300);

  await click('[data-action="new-product"]');
  await waitFor('Boolean(document.querySelector("#product-form")) && Boolean(document.querySelector("[data-ai-flat-slot] [data-action=ai-flat-open]"))', 15000);
  check('新增款式表单显示 AI 生图入口且剩余 3 次', await page.evaluate(`document.querySelector('[data-ai-flat-slot] [data-action=ai-flat-open]').textContent.includes('AI 生图（剩 3/3）')`));

  // No form images: model type shows upload hint, loading/ready options, and disabled generate.
  await openAiOnProduct();
  await click('.ai-type-card[data-ai-type="model"]');
  await waitFor(`document.querySelector('.ai-type-card[data-ai-type="model"]').getAttribute('aria-pressed') === 'true'
    && document.querySelectorAll('.ai-model-card').length === 2
    && document.querySelector('.ai-model-card[data-ai-model="m-french"]').getAttribute('aria-pressed') === 'true'
    && document.querySelectorAll('.ai-scene-pill, .ai-scene-list, [data-ai-scene]').length === 0`, 20000);
  const emptyModel = await page.evaluate(`(() => {
    const panel = document.querySelector('[data-ai-panel="images"]');
    return {
      prefilled: panel.querySelectorAll('.ai-ref-tile').length,
      hint: panel.querySelector('.ai-hint')?.textContent || '',
      generateText: document.querySelector('[data-ai-generate]')?.textContent.trim() || '',
      generateDisabled: document.querySelector('[data-ai-generate]')?.disabled,
      modelSectionHidden: document.querySelector('[data-ai-model-section]')?.hidden,
      sceneControls: document.querySelectorAll('.sheet-ai-flat .ai-scene-pill, .sheet-ai-flat .ai-scene-list, .sheet-ai-flat [data-ai-scene]').length,
      sectionText: document.querySelector('[data-ai-model-section]')?.textContent || '',
    };
  })()`);
  check('无款式图片时切到模特图不报错：无预填图、提示上传 1–3 张服装参考图、无场景控件且生成禁用',
    emptyModel.prefilled === 0 && emptyModel.hint.includes('上传 1–3 张服装参考图') && emptyModel.generateText === '生成模特图（消耗 1 次）'
      && emptyModel.generateDisabled === true && emptyModel.modelSectionHidden === false
      && emptyModel.sceneControls === 0 && !emptyModel.sectionText.includes('场景'), emptyModel);
  await screenshot('01-ai-model-empty');
  await click('[data-sheet-close]');
  await waitFor('!document.querySelector(".sheet-ai-flat") && Boolean(document.querySelector(".sheet[data-sheet=product]"))');

  // Upload one product image through the existing crop + upload queue.
  await setFiles('[data-file-add="product"]', [imageFile]);
  await confirmCrop();
  await waitFor(`document.querySelectorAll('.upload-tile').length === 1 && document.querySelector('.upload-tile').dataset.state === 'done'`, 30000);
  await waitFor('document.querySelector("[data-upload-count=product]").textContent.trim() === "1 / 9"');

  // Open wizard, switch to model, verify in-place DOM and auto-prefill from form.
  await openAiOnProduct();
  await page.evaluate(`(() => {
    window.__modelLayer = document.querySelector('.sheet-layer');
    window.__modelSheet = document.querySelector('.sheet-ai-flat');
  })()`);
  await switchToModel(1);
  const prefillState = await page.evaluate(`(() => ({
    layerSame: document.querySelector('.sheet-layer') === window.__modelLayer,
    sheetSame: document.querySelector('.sheet-ai-flat') === window.__modelSheet,
    hint: document.querySelector('[data-ai-panel="images"] .ai-hint')?.textContent || '',
    generateDisabled: document.querySelector('[data-ai-generate]')?.disabled,
    generateText: document.querySelector('[data-ai-generate]')?.textContent.trim() || '',
    modelCards: [...document.querySelectorAll('.ai-model-card')].map(card => {
      const rect = card.getBoundingClientRect();
      return {
        id: card.dataset.aiModel, name: card.querySelector('.ai-model-name')?.textContent.trim() || '',
        pressed: card.getAttribute('aria-pressed'), img: card.querySelector('img')?.getAttribute('src') || '',
        width: Math.round(rect.width), height: Math.round(rect.height), left: Math.round(rect.left),
      };
    }),
    sceneControls: document.querySelectorAll('.sheet-ai-flat .ai-scene-pill, .sheet-ai-flat .ai-scene-list, .sheet-ai-flat [data-ai-scene]').length,
    sectionText: document.querySelector('[data-ai-model-section]')?.textContent || '',
  }))()`);
  check('切到模特图原地更新并自动带入款式表单已有图片',
    prefillState.layerSame && prefillState.sheetSame && prefillState.hint.includes('已带入当前款式图片')
      && prefillState.generateDisabled === false && prefillState.generateText === '生成模特图（消耗 1 次）', prefillState);
  check('2 个正式预设模特横向卡片正常展示，默认选中第 1 个且不再提供场景选择',
    prefillState.modelCards.map(card => card.id).join(',') === 'm-french,m-minimal'
      && prefillState.modelCards.map(card => card.name).join(',') === '法式温柔,极简高冷'
      && prefillState.modelCards[0].pressed === 'true' && prefillState.modelCards[1].pressed === 'false'
      && prefillState.modelCards.every(card => card.img.startsWith('/api/m/ai/model-options/models/'))
      && prefillState.modelCards.every(card => card.width > 70 && card.height > 100)
      && prefillState.modelCards[1].left > prefillState.modelCards[0].left
      && prefillState.sceneControls === 0 && !prefillState.sectionText.includes('场景'), prefillState);

  await page.evaluate(`(() => {
    window.__firstModelCard = document.querySelector('.ai-model-card[data-ai-model="m-french"]');
  })()`);
  await click('.ai-model-card[data-ai-model="m-minimal"]');
  const selectionState = await page.evaluate(`(() => ({
    layerSame: document.querySelector('.sheet-layer') === window.__modelLayer,
    sheetSame: document.querySelector('.sheet-ai-flat') === window.__modelSheet,
    cardSame: document.querySelector('.ai-model-card[data-ai-model="m-french"]') === window.__firstModelCard,
    modelPressed: [...document.querySelectorAll('.ai-model-card')].map(card => card.getAttribute('aria-pressed')),
    sceneControls: document.querySelectorAll('.sheet-ai-flat .ai-scene-pill, .sheet-ai-flat .ai-scene-list, .sheet-ai-flat [data-ai-scene]').length,
    checks: [...document.querySelectorAll('.ai-model-card')].map(card => getComputedStyle(card.querySelector('.ai-model-check')).display),
  }))()`);
  check('切换模特仅更新 aria-pressed / 选中样式，不替换抽屉或卡片节点且无场景控件',
    selectionState.layerSame && selectionState.sheetSame && selectionState.cardSame
      && selectionState.modelPressed.join(',') === 'false,true' && selectionState.sceneControls === 0
      && selectionState.checks.join(',') === 'none,flex', selectionState);

  // Manual upload adds to prefilled form image (total 2, mixed mediaIds + files).
  await setFiles('[data-ai-files]', [imageFile]);
  await waitFor('document.querySelectorAll("[data-ai-panel=images] .ai-ref-tile").length === 2 && !document.querySelector(".ai-ref-status") && !document.querySelector("[data-ai-generate]").disabled', 20000);
  check('自动带入 + 手动上传合计 2 张，生成按钮保持可用', true);

  // Same drawer open: switching material/type tabs preserves manual additions and selections.
  await click('[data-ai-mode="video"]');
  await waitFor('document.querySelector(\'[data-ai-mode="video"]\').getAttribute("aria-pressed") === "true" && !document.querySelector(\'[data-ai-panel="video"]\').hidden');
  await click('[data-ai-mode="images"]');
  await waitFor('document.querySelector(\'[data-ai-mode="images"]\').getAttribute("aria-pressed") === "true" && document.querySelectorAll(\'[data-ai-panel="images"] .ai-ref-tile\').length === 2');
  await click('.ai-type-card[data-ai-type="flat"]');
  await waitFor('document.querySelector(\'.ai-type-card[data-ai-type="flat"]\').getAttribute("aria-pressed") === "true" && document.querySelector(\'[data-ai-model-section]\').hidden');
  await click('.ai-type-card[data-ai-type="model"]');
  await waitFor('document.querySelector(\'.ai-type-card[data-ai-type="model"]\').getAttribute("aria-pressed") === "true" && document.querySelectorAll(\'[data-ai-panel="images"] .ai-ref-tile\').length === 2 && document.querySelector(\'.ai-model-card[data-ai-model="m-minimal"]\').getAttribute("aria-pressed") === "true" && document.querySelectorAll(\'.ai-scene-pill, .ai-scene-list, [data-ai-scene]\').length === 0');
  const preserved = await page.evaluate(`(() => ({
    layerSame: document.querySelector('.sheet-layer') === window.__modelLayer,
    sheetSame: document.querySelector('.sheet-ai-flat') === window.__modelSheet,
    tiles: document.querySelectorAll('[data-ai-panel="images"] .ai-ref-tile').length,
    model: document.querySelector('.ai-model-card[data-ai-model="m-minimal"]').getAttribute('aria-pressed'),
    sceneControls: document.querySelectorAll('.sheet-ai-flat .ai-scene-pill, .sheet-ai-flat .ai-scene-list, .sheet-ai-flat [data-ai-scene]').length,
  }))()`);
  check('同一次打开期间切换图片/视频 Tab 与类型 Tab 不覆盖用户增删和选择',
    preserved.layerSame && preserved.sheetSame && preserved.tiles === 2 && preserved.model === 'true' && preserved.sceneControls === 0, preserved);
  await screenshot('02-ai-model-step1-prefilled');

  await click('[data-ai-generate]');
  await waitFor('document.querySelector(".sheet-ai-flat .sheet-subtitle").textContent.includes("第 2 步")', 15000);
  const step2Same = await page.evaluate(`document.querySelector('.sheet-layer') === window.__modelLayer && document.querySelector('.sheet-ai-flat') === window.__modelSheet`);
  check('点击生成进入第 2 步时原地更新，不重挂抽屉节点', step2Same);
  await waitFor('Boolean(document.querySelector(".ai-result-image")) && document.querySelector(".ai-result-image").complete && document.querySelector(".ai-result-image").naturalWidth > 0', 25000);
  await waitFor('document.querySelector(".sheet-ai-flat .sheet-subtitle").textContent.includes("今日剩余 2/3 次")', 15000);
  const modelStep2 = await page.evaluate(`(() => ({
    subtitle: document.querySelector('.sheet-ai-flat .sheet-subtitle')?.textContent || '',
    alt: document.querySelector('.ai-result-image')?.getAttribute('alt') || '',
    hint: document.querySelector('.ai-result .ai-hint')?.textContent || '',
    addText: document.querySelector('[data-ai-add]')?.textContent.trim() || '',
  }))()`);
  check('模特图第 2 步展示模特图文案、额度与追加按钮',
    modelStep2.subtitle.includes('第 2 步 / 共 2 步') && modelStep2.subtitle.includes('今日剩余 2/3 次')
      && modelStep2.alt === 'AI 生成的模特图' && modelStep2.hint.includes('模特图已生成')
      && modelStep2.addText.includes('添加到款式图片'), modelStep2);
  await screenshot('03-ai-model-step2-result');

  const firstShot = studioCalls.filter(call => call.path === '/admin/studio/api/internal/merchant/model-shot')[0];
  const firstShotRequest = (await page.evaluate('window.__aiFetchLog || []')).filter(entry => entry.path === '/api/m/ai/model-shot' && entry.method === 'POST')[0];
  check('前端模特图请求不提交 sceneId/poseId/excludePoseId，BFF 默认棚拍并回传 Studio poseId',
    Boolean(firstShotRequest) && firstShotRequest.keys.every(key => !['sceneId', 'poseId', 'excludePoseId'].includes(key))
      && Boolean(firstShot?.poseId) && firstShotRequest.response?.poseId === firstShot.poseId
      && firstShotRequest.response?.jobId === firstShot.jobId, { request: firstShotRequest, studioPoseId: firstShot?.poseId });
  checkEqual('模特图提交以 multipart 转发默认 sceneId/modelId 与 2 张参考图', {
    contentType: firstShot?.contentType.startsWith('multipart/form-data; boundary='),
    merchantId: firstShot?.multipart?.merchantId === merchant.id,
    modelId: firstShot?.multipart?.modelId,
    sceneId: firstShot?.multipart?.sceneId,
    excludePoseId: firstShot?.multipart?.excludePoseId,
    files: firstShot?.multipart?.files?.length,
    mediaFirst: /^media-1\.(png|jpe?g|webp)$/.test(firstShot?.multipart?.files?.[0]?.name || ''),
    secondIsUpload: !/^media-/.test(firstShot?.multipart?.files?.[1]?.name || ''),
    hasNoInternalFields: !firstShot?.multipart?.formKeys?.some(key => ['prompt', 'model', 'channel'].includes(key)),
    hasBytes: firstShot?.multipart?.files?.every(file => file.bytes > 0),
  }, {
    contentType: true, merchantId: true, modelId: 'm-minimal', sceneId: 'studio', excludePoseId: null, files: 2,
    mediaFirst: true, secondIsUpload: true, hasNoInternalFields: true, hasBytes: true,
  });

  await click('[data-ai-add]');
  await waitFor('!document.querySelector(".sheet-ai-flat") && Boolean(document.querySelector(".sheet[data-sheet=product]"))', 20000);
  await waitFor(`document.querySelectorAll('.upload-tile').length === 2 && [...document.querySelectorAll('.upload-tile')].every(tile => tile.dataset.state === 'done')`, 30000);
  await waitFor('document.querySelector("#toast").textContent.includes("已添加到款式图片")', 15000);
  const afterFirstAdd = await page.evaluate(`(() => ({
    count: document.querySelector('[data-upload-count=product]')?.textContent.trim() || '',
    firstCover: Boolean(document.querySelector('.upload-tile .cover-tag')),
    covers: document.querySelectorAll('.upload-tile .cover-tag').length,
    flatText: document.querySelector('[data-ai-flat-slot] [data-action=ai-flat-open]')?.textContent.trim() || '',
  }))()`);
  checkEqual('模特图结果追加为第 2 张，不覆盖原有首图', { count: afterFirstAdd.count, covers: afterFirstAdd.covers }, { count: '2 / 9', covers: 1 });
  check('添加模特图后返回表单并更新剩余额度为 2/3', afterFirstAdd.flatText.includes('AI 生图（剩 2/3）'), afterFirstAdd);
  await screenshot('04-product-after-model-add');

  // Reopen: prefill re-initializes from latest form images; then manual deletions/selections survive tab switches.
  await openAiOnProduct();
  await switchToModel(2);
  check('重新打开 AI 抽屉切到模特图时按当前最新表单图片重新带入 2 张', true);
  await page.evaluate(`(() => {
    window.__reopenLayer = document.querySelector('.sheet-layer');
    window.__reopenSheet = document.querySelector('.sheet-ai-flat');
    const removes = [...document.querySelectorAll('[data-ai-remove-image]')];
    removes[1].click();
  })()`);
  await waitFor('document.querySelectorAll(\'[data-ai-panel="images"] .ai-ref-tile\').length === 1');
  await click('.ai-model-card[data-ai-model="m-minimal"]');
  await click('.ai-type-card[data-ai-type="flat"]');
  await waitFor('document.querySelector(\'.ai-type-card[data-ai-type="flat"]\').getAttribute("aria-pressed") === "true"');
  await click('.ai-type-card[data-ai-type="model"]');
  await waitFor('document.querySelector(\'.ai-type-card[data-ai-type="model"]\').getAttribute("aria-pressed") === "true" && document.querySelectorAll(\'[data-ai-panel="images"] .ai-ref-tile\').length === 1 && document.querySelector(\'.ai-model-card[data-ai-model="m-minimal"]\').getAttribute("aria-pressed") === "true" && document.querySelectorAll(\'.ai-scene-pill, .ai-scene-list, [data-ai-scene]\').length === 0');
  const rePreserved = await page.evaluate(`(() => ({
    layerSame: document.querySelector('.sheet-layer') === window.__reopenLayer,
    sheetSame: document.querySelector('.sheet-ai-flat') === window.__reopenSheet,
    tiles: document.querySelectorAll('[data-ai-panel="images"] .ai-ref-tile').length,
    model: document.querySelector('.ai-model-card[data-ai-model="m-minimal"]').getAttribute('aria-pressed'),
    sceneControls: document.querySelectorAll('.sheet-ai-flat .ai-scene-pill, .sheet-ai-flat .ai-scene-list, .sheet-ai-flat [data-ai-scene]').length,
  }))()`);
  check('同一次打开中删除图片并切换类型后不被重新带入覆盖',
    rePreserved.layerSame && rePreserved.sheetSame && rePreserved.tiles === 1 && rePreserved.model === 'true' && rePreserved.sceneControls === 0, rePreserved);
  await screenshot('05-ai-model-preserved-tabs');

  // Failure refunds quota and keeps remaining unchanged.
  studioState.failNextJob = true;
  await click('[data-ai-generate]');
  await waitFor('document.querySelector(".sheet-ai-flat .sheet-subtitle").textContent.includes("第 2 步") && Boolean(document.querySelector(".ai-result .error-text")) && document.body.textContent.includes("本次未消耗额度，已自动退回")', 20000);
  await waitFor('document.querySelector(".sheet-ai-flat .sheet-subtitle").textContent.includes("今日剩余 2/3 次")', 15000);
  const failState = await page.evaluate(`(() => ({
    error: document.querySelector('.ai-result .error-text')?.textContent || '',
    refund: document.querySelector('.ai-result .ai-hint')?.textContent || '',
    regenerate: document.querySelector('[data-ai-regenerate]')?.textContent.trim() || '',
    regenerateDisabled: document.querySelector('[data-ai-regenerate]')?.disabled,
    subtitle: document.querySelector('.sheet-ai-flat .sheet-subtitle')?.textContent || '',
  }))()`);
  check('模特图任务失败显示失败原因与退额提示，额度恢复 2/3',
    failState.error.includes('合成模特生成失败') && failState.refund.includes('本次未消耗额度')
      && failState.regenerate === '重新生成' && failState.regenerateDisabled === false
      && failState.subtitle.includes('今日剩余 2/3 次'), failState);
  await screenshot('06-ai-model-failed-refund');
  await click('[data-sheet-close]');
  await waitFor('!document.querySelector(".sheet-ai-flat") && Boolean(document.querySelector(".sheet[data-sheet=product]"))');
  check('失败关闭后款式表单 AI 入口剩余额度仍为 2/3', await page.evaluate(`document.querySelector('[data-ai-flat-slot] [data-action=ai-flat-open]').textContent.includes('AI 生图（剩 2/3）')`));

  // Video frames + model selection, JSON submit.
  await waitFor('document.querySelector("#toast").hidden === true', 6000);
  await openAiOnProduct();
  await switchToModel(2);
  await click('[data-ai-mode="video"]');
  await waitFor('document.querySelector(\'[data-ai-mode="video"]\').getAttribute("aria-pressed") === "true" && !document.querySelector(\'[data-ai-panel="video"]\').hidden');
  await setFiles('[data-ai-video]', [videoFile]);
  await waitFor('document.querySelectorAll(".ai-frame-tile").length === 6 && document.querySelectorAll(".ai-frame-badge").length === 1 && document.querySelector("[data-ai-picked-count]").textContent.trim() === "已选 1 / 5 张"', 20000);
  await click('[data-ai-frame="0"]');
  await waitFor('document.querySelector("[data-ai-picked-count]").textContent.trim() === "已选 2 / 5 张"');
  await click('.ai-model-card[data-ai-model="m-french"]');
  await screenshot('07-ai-model-video-auto');
  await click('[data-ai-generate]');
  await waitFor('document.querySelector(".sheet-ai-flat .sheet-subtitle").textContent.includes("第 2 步") && Boolean(document.querySelector(".ai-result-image")) && document.querySelector(".ai-result-image").complete && document.querySelector(".ai-result-image").naturalWidth > 0', 25000);
  await waitFor('document.querySelector(".sheet-ai-flat .sheet-subtitle").textContent.includes("今日剩余 1/3 次")', 15000);
  const videoResult = await page.evaluate(`(() => ({
    alt: document.querySelector('.ai-result-image')?.getAttribute('alt') || '',
    hint: document.querySelector('.ai-result .ai-hint')?.textContent || '',
    subtitle: document.querySelector('.sheet-ai-flat .sheet-subtitle')?.textContent || '',
  }))()`);
  check('模特图视频抽帧提交成功，第 2 步显示模特图文案与剩余 1/3',
    videoResult.alt === 'AI 生成的模特图' && videoResult.hint.includes('模特图已生成') && videoResult.subtitle.includes('今日剩余 1/3 次'), videoResult);
  const videoShot = studioCalls.filter(call => call.path === '/admin/studio/api/internal/merchant/model-shot').at(-1);
  const videoShotRequest = (await page.evaluate('window.__aiFetchLog || []')).filter(entry => entry.path === '/api/m/ai/model-shot' && entry.method === 'POST').at(-1);
  check('视频模特图前端请求不提交 sceneId/poseId，BFF 默认棚拍并回传新 poseId',
    Boolean(videoShotRequest) && videoShotRequest.keys.join(',') === 'frameIndices,modelId,sessionId'
      && videoShotRequest.json?.modelId === 'm-french'
      && Boolean(videoShot?.poseId) && videoShot.poseId !== firstShot?.poseId
      && videoShotRequest.response?.poseId === videoShot.poseId, { request: videoShotRequest, studioPoseId: videoShot?.poseId });
  checkEqual('模特图视频提交以 JSON 转发抽帧编号、模特与默认棚拍场景',
    { contentType: videoShot?.contentType, merchantId: videoShot?.json?.merchantId, sessionId: videoShot?.json?.sessionId, frameIndices: videoShot?.json?.frameIndices, modelId: videoShot?.json?.modelId, sceneId: videoShot?.json?.sceneId, hasExcludePoseId: Object.hasOwn(videoShot?.json || {}, 'excludePoseId'), hasPoseId: Object.hasOwn(videoShot?.json || {}, 'poseId') },
    { contentType: 'application/json', merchantId: merchant.id, sessionId: studioSessionId, frameIndices: [1, 0], modelId: 'm-french', sceneId: 'studio', hasExcludePoseId: false, hasPoseId: false });
  await screenshot('08-ai-model-video-result');

  await click('[data-ai-add]');
  await waitFor('!document.querySelector(".sheet-ai-flat") && Boolean(document.querySelector(".sheet[data-sheet=product]"))', 20000);
  await waitFor(`document.querySelectorAll('.upload-tile').length === 3 && [...document.querySelectorAll('.upload-tile')].every(tile => tile.dataset.state === 'done')`, 30000);
  await waitFor('document.querySelector("#toast").textContent.includes("已添加到款式图片")', 15000);
  const afterVideoAdd = await page.evaluate(`(() => ({
    count: document.querySelector('[data-upload-count=product]')?.textContent.trim() || '',
    covers: document.querySelectorAll('.upload-tile .cover-tag').length,
    flatText: document.querySelector('[data-ai-flat-slot] [data-action=ai-flat-open]')?.textContent.trim() || '',
  }))()`);
  checkEqual('视频模特图结果继续追加为第 3 张，首图仍保留', { count: afterVideoAdd.count, covers: afterVideoAdd.covers }, { count: '3 / 9', covers: 1 });
  check('最终 AI 入口显示剩余 1/3', afterVideoAdd.flatText.includes('AI 生图（剩 1/3）'), afterVideoAdd);
  await screenshot('09-product-after-model-video-add');

  check('浏览器未泄漏 Studio 内部字段或密钥', await page.evaluate(`!document.documentElement.innerHTML.includes('secret-model')
    && !document.documentElement.innerHTML.includes('secret-prompt')
    && !document.documentElement.innerHTML.includes('secret-channel')
    && !document.documentElement.innerHTML.includes('secret-model-hint')
    && !document.documentElement.innerHTML.includes(${JSON.stringify(STUDIO_TOKEN)})`));
  checkEqual('浏览器页面无未捕获异常', page.exceptions, []);
  checkEqual('浏览器 console error 为 0', consoleErrors, []);
  check('前端未请求 Studio 直连路径', page.requests.every(request => !request.path.startsWith('/admin/studio/api')));

  await writeFile(join(outputDir, 'results.json'), JSON.stringify({
    checks, screenshots, consoleErrors, exceptions: page.exceptions,
    studioCalls: studioCalls.map(({ method, path, contentType, bytes, targetFrames, filename, multipart, json, jobId, poseId }) => ({
      method, path, contentType, bytes, targetFrames, filename, jobId, poseId,
      ...(multipart ? { multipart: { merchantId: multipart.merchantId, modelId: multipart.modelId, sceneId: multipart.sceneId, excludePoseId: multipart.excludePoseId, mediaIds: multipart.mediaIds, files: multipart.files } } : {}),
      ...(json ? { json } : {}),
    })),
    productQueueCount: 3,
  }, null, 2));
  console.log(`AI model product-form E2E passed: ${checks.length} checks, ${screenshots.length} screenshots`);
} finally {
  await browser?.close();
  await service?.close();
  await new Promise(resolveClose => { studio.closeAllConnections(); studio.close(() => resolveClose()); });
  try { raw?.close(); } catch { /* service may already close the store */ }
  for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(join(tempDir, 'isolated.sqlite') + suffix, { force: true });
  await rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
