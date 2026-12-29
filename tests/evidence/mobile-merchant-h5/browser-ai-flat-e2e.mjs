// Isolated headless acceptance for /m/ AI interactions decoupled into the product form.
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
const outputDir = join(root, 'tests/evidence/mobile-ai-flat-lay');
await mkdir(outputDir, { recursive: true });
const STUDIO_TOKEN = 'synthetic-browser-mobile-ai-token';
const phone = '13800000091';
const password = 'Synthetic-AI-browser-2026!';
const checks = [];
const screenshots = [];
const studioCalls = [];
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
const frameBytes = garmentPng({ width: 640, height: 480, variant: 2 });
const tempDir = await mkdtemp(join(tmpdir(), 'mobile-ai-flat-e2e-'));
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
    response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(imageBytes.length) });
    return response.end(request.method === 'HEAD' ? undefined : imageBytes);
  }
  if (url.pathname === '/admin/studio/api/internal/merchant/flat-lay' && request.method === 'POST') {
    if (record.contentType.startsWith('application/json')) {
      try { record.json = JSON.parse(body.toString('utf8') || '{}'); } catch { record.json = null; }
    }
    studioState.nextJob += 1;
    const jobId = 'mj-' + studioState.nextJob.toString(16).padStart(32, '0');
    studioState.jobs.set(jobId, { fail: studioState.failNextJob, polls: 0, input: record.contentType });
    studioState.failNextJob = false;
    record.jobId = jobId;
    return send(200, { jobId, status: 'queued', secretModel: 'secret-model', prompt: 'secret-prompt' });
  }
  let match = /^\/admin\/studio\/api\/internal\/merchant\/jobs\/(mj-[0-9a-f]{32})$/.exec(url.pathname);
  if (match && request.method === 'GET') {
    const job = studioState.jobs.get(match[1]);
    if (!job) return send(404, { error: { code: 'MERCHANT_JOB_NOT_FOUND' } });
    job.polls += 1;
    if (job.fail) return send(200, { jobId: match[1], status: 'failed', error: '合成生成失败，请稍后重试。', model: 'secret-model' });
    return send(200, { jobId: match[1], status: job.polls < 2 ? 'running' : 'succeeded', model: 'secret-model', channel: 'secret-channel' });
  }
  match = /^\/admin\/studio\/api\/internal\/merchant\/jobs\/(mj-[0-9a-f]{32})\/image$/.exec(url.pathname);
  if (match && (request.method === 'GET' || request.method === 'HEAD')) {
    const job = studioState.jobs.get(match[1]);
    if (!job || job.fail || job.polls < 2) return send(409, { error: { code: 'MERCHANT_JOB_NOT_READY' } });
    response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(imageBytes.length) });
    return response.end(request.method === 'HEAD' ? undefined : imageBytes);
  }
  if (url.pathname === '/admin/studio/api/ai/garment-name' && request.method === 'POST') {
    if (record.contentType.startsWith('multipart/form-data')) {
      const form = await new Request('http://localhost/garment-name', { method: 'POST', headers: { 'content-type': record.contentType }, body }).formData();
      const file = form.get('file');
      record.garment = {
        kind: 'multipart',
        keys: [...form.keys()],
        file: file && typeof file === 'object'
          ? { name: file.name, type: file.type, size: file.size, bytes: Buffer.from(await file.arrayBuffer()).length }
          : null,
      };
    } else {
      record.json = JSON.parse(body.toString('utf8') || '{}');
      record.garment = { kind: 'json', body: record.json };
    }
    return send(200, {
      name: '法式白衬衫', sellingPoint: '柔软棉质，挺括有型，通勤约会都合适。',
      tags: ['法式', '通勤', '显瘦', '百搭'], model: 'secret-model', prompt: 'secret-prompt', garmentPrompt: 'secret-garment',
    });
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
        aiPick: { model: 'secret-model', garmentPrompt: 'secret-garment', elapsedMs: 9,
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
  let clock = Date.parse('2026-12-25T04:00:00.000Z');
  service = await startLocalMerchantServer({
    filename: dbFile, port: 0, now: () => clock, authMode: 'development',
    adminConfiguration: { username: 'synthetic-ai-browser-admin', password: 'Synthetic-AI-admin-2026!', sessionFilename: ':memory:' },
    studioConfiguration: { enabled: true, upstreamUrl: studioOrigin, internalToken: STUDIO_TOKEN },
    storeFactory: async ({ filename, options }) => {
      raw = openLocalMerchantStore(filename, options);
      return createAsyncMerchantStore(raw);
    },
  });
  const base = service.url;
  const merchant = raw.createMerchant('合成AI平拍验收商家');
  await raw.setMobileCredentials(merchant.id, { phone, password });
  raw.updateMerchantConfig(merchant.id, { aiFlatDailyLimit: 0 });
  const category = raw.saveTerm(merchant.id, 'categories', null, '衬衫');
  const login = await fetch(base + '/api/mobile/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ phone, password }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];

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
        const entry = { path, method: String(init.method || 'GET').toUpperCase(), keys: [], json: null };
        if (tracked) {
          const raw = init.body;
          if (typeof raw === 'string') {
            try { entry.json = JSON.parse(raw); entry.keys = Object.keys(entry.json || {}).sort(); } catch {}
          } else if (raw && typeof FormData !== 'undefined' && raw instanceof FormData) {
            entry.keys = [...new Set(raw.keys())].sort();
          }
        }
        return originalFetch(input, init).then(response => {
          if (tracked) window.__aiFetchLog.push(entry);
          return response;
        }, error => {
          if (tracked) window.__aiFetchLog.push(entry);
          throw error;
        });
      };
    })();`,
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

  await page.navigate(base + '/m/');
  await waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector(".loading-state")');
  await fill('#login-form [name="phone"]', phone);
  await fill('#login-form [name="password"]', password);
  await page.evaluate('document.querySelector("#login-form").requestSubmit()');
  await waitFor('Boolean(document.querySelector("[data-action=new-product]")) && !document.querySelector(".loading-state")', 20000);
  await pause(300);
  check('额度为 0 时列表页无 AI 入口与独立横幅', await page.evaluate(`document.querySelector('[data-action=ai-flat-open]') === null
    && !document.body.textContent.includes('AI 出平拍上新')
    && !document.querySelector('[data-ai-entry-slot]')`));

  // Configure the quota through the real admin account-config drawer.
  const adminPage = await browser.newPage();
  await adminPage.setViewport(1440, 960);
  await adminPage.navigate(base + '/admin/');
  await adminPage.waitFor("!document.querySelector('#login-fields').hidden && !document.querySelector('#login-submit').disabled");
  await adminPage.evaluate(`(() => {
    const fill = (selector, value) => {
      const node = document.querySelector(selector);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, value);
      node.dispatchEvent(new Event('input', { bubbles: true }));
    };
    fill('#admin-account', 'synthetic-ai-browser-admin');
    fill('#admin-password', 'Synthetic-AI-admin-2026!');
  })()`);
  await adminPage.evaluate("document.querySelector('#login-submit').click()");
  await adminPage.waitFor("document.querySelector('#login-view').hidden && !document.querySelector('#refresh-merchants').disabled");
  await adminPage.evaluate(`(() => {
    const node = document.querySelector('#merchant-search');
    node.value = '合成AI平拍验收商家';
    node.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await adminPage.waitFor(`Boolean(document.querySelector('#merchant-config-${merchant.id}'))`);
  await adminPage.evaluate(`document.querySelector('#merchant-config-${merchant.id}').click()`);
  await adminPage.waitFor("document.querySelector('#config-dialog').open && !document.querySelector('#config-fields').disabled && !document.querySelector('#config-fields').hidden");
  check('总控账号配置显示每日 AI 平拍额度初始值 0',
    (await adminPage.evaluate("document.querySelector('#config-ai-flat-daily-limit').value")) === '0');
  check('总控额度输入范围 0–999',
    await adminPage.evaluate("(() => { const n = document.querySelector('#config-ai-flat-daily-limit'); return n.type === 'number' && n.min === '0' && n.max === '999' && n.step === '1'; })()"));
  await adminPage.evaluate(`(() => {
    const node = document.querySelector('#config-ai-flat-daily-limit');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, '2');
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await adminPage.screenshot(join(outputDir, '00-admin-ai-quota.png'));
  screenshots.push('00-admin-ai-quota.png');
  await adminPage.evaluate("document.querySelector('#config-save').click()");
  await adminPage.waitFor("!document.querySelector('#config-dialog').open && !document.querySelector('#refresh-merchants').disabled", 15000);
  check('总控保存后 SQLite 持久化 AI 额度为 2', raw.getMerchant(merchant.id).aiFlatDailyLimit === 2);
  await adminPage.close();

  await page.navigate(base + '/m/');
  await waitFor('Boolean(document.querySelector("[data-action=new-product]")) && !document.querySelector(".loading-state")', 15000);
  await pause(300);
  check('列表页移除「AI 出平拍上新」独立横幅且不展示 AI 按钮', await page.evaluate(`document.querySelector('[data-action=ai-flat-open]') === null
    && !document.body.textContent.includes('AI 出平拍上新')
    && !document.querySelector('[data-ai-entry-slot]')`));
  await screenshot('01-products-no-banner');

  await click('[data-action="new-product"]');
  await waitFor('Boolean(document.querySelector("#product-form")) && document.querySelector(".sheet[data-sheet=product]")?.querySelector("#sheet-title")?.textContent === "新增款式"');
  await waitFor('Boolean(document.querySelector("[data-ai-flat-slot] [data-action=ai-flat-open]"))', 15000);
  const entryState = await page.evaluate(`(() => {
    const flat = document.querySelector('[data-ai-flat-slot] [data-action=ai-flat-open]');
    const copy = document.querySelector('[data-ai-copy-slot] [data-action=ai-copy-write]');
    const heading = flat?.closest('.upload-heading');
    return {
      flatText: flat?.textContent.trim() || '',
      inUploadHeading: Boolean(heading) && heading.querySelector('.field-label')?.textContent.trim() === '款式图片 *',
      flatCountText: heading?.querySelector('[data-upload-count]')?.textContent.trim() || '',
      copyText: copy?.textContent.trim() || '',
      copyDisabled: copy?.disabled ?? null,
      copyInNameField: Boolean(copy?.closest('.ai-name-field')) && copy.closest('.ai-name-field').querySelector('.field-label')?.textContent.trim() === '款式名称 *',
    };
  })()`);
  check('AI 生图按钮展示在款式图片标题栏右侧并带剩余次数',
    entryState.flatText.includes('AI 生图（剩 2/2）') && entryState.inUploadHeading && entryState.flatCountText === '0 / 9', entryState);
  check('AI 写文案按钮展示在款式名称标题右侧，未上传图片时禁用',
    entryState.copyText.includes('AI 写文案') && entryState.copyInNameField && entryState.copyDisabled === true, entryState);
  await screenshot('02-product-form-ai-entries');

  // Upload the first product image through the existing crop + upload queue.
  await setFiles('[data-file-add="product"]', [imageFile]);
  await confirmCrop();
  await waitFor(`document.querySelectorAll('.upload-tile').length === 1 && document.querySelector('.upload-tile').dataset.state === 'done'`, 30000);
  await waitFor('document.querySelector("[data-upload-count=product]").textContent.trim() === "1 / 9"');
  await waitFor('!document.querySelector("[data-ai-copy-slot] [data-action=ai-copy-write]").disabled');
  check('上传 1 张款式图后 AI 写文案按钮可点', true);

  // Use AI flat-lay to add a second image without overwriting the first.
  await click('[data-ai-flat-slot] [data-action="ai-flat-open"]');
  await waitFor('Boolean(document.querySelector(".sheet-ai-flat")) && Boolean(document.querySelector("[data-ai-files]"))');
  const step1 = await page.evaluate(`(() => {
    const subtitle = document.querySelector('.sheet-ai-flat .sheet-subtitle')?.textContent || '';
    const cards = [...document.querySelectorAll('.ai-type-card')].map(card => ({
      type: card.dataset.aiType || '', selected: card.getAttribute('aria-pressed') === 'true', disabled: card.disabled,
      ariaDisabled: card.getAttribute('aria-disabled') === 'true', text: card.textContent.trim(),
    }));
    return {
      subtitle,
      title: document.querySelector('.sheet-ai-flat #sheet-title')?.textContent.trim() || '',
      steps: document.querySelectorAll('.ai-steps .ai-step').length,
      cards,
    };
  })()`);
  check('AI 生图子抽屉第 1 步标题与步骤条为 2 步',
    step1.title === 'AI 生图' && step1.subtitle.includes('第 1 步 / 共 2 步') && step1.subtitle.includes('今日剩余 2/2 次') && step1.steps === 2, step1);
  check('平拍图与模特图类型卡片均可用，套图启用为图片/视频一键上新，默认选中平拍图',
    step1.cards.length === 3 && step1.cards[0].type === 'flat' && step1.cards[0].selected && !step1.cards[0].disabled && !step1.cards[0].ariaDisabled
      && step1.cards[1].type === 'model' && !step1.cards[1].selected && !step1.cards[1].ariaDisabled && !step1.cards[1].disabled && !step1.cards[1].text.includes('敬请期待')
      && step1.cards[2].type === 'set' && !step1.cards[2].ariaDisabled && !step1.cards[2].disabled && step1.cards[2].text.includes('图片/视频一键上新'), step1.cards);
  await page.evaluate(`(() => {
    window.__aiLayer = document.querySelector('.sheet-layer');
    window.__aiSheet = document.querySelector('.sheet-ai-flat');
    window.__aiFlatCard = document.querySelector('.ai-type-card[data-ai-type="flat"]');
  })()`);
  await click('.ai-type-card[data-ai-type="set"]');
  await waitFor(`document.querySelector('.sheet-ai-flat .ai-type-card[data-ai-type="set"]').getAttribute('aria-pressed') === 'true'
    && Boolean(document.querySelector('.sheet-ai-flat [data-upload-target="pipeline"]'))
    && Boolean(document.querySelector('.sheet-ai-flat [data-ai-pipeline-submit]'))
    && document.querySelector('.sheet-ai-flat [data-ai-pipeline-submit]').textContent.trim() === '开始后台生成（消耗 2 次）'
    && document.querySelectorAll('.sheet-ai-flat [data-ai-pipeline-model]').length === 2
    && document.querySelectorAll('.sheet-ai-flat [data-ai-pipeline-scene], .sheet-ai-flat .ai-scene-list, .sheet-ai-flat [data-ai-scene]').length === 0`, 15000);
  const setTabSwitch = await page.evaluate(`(() => ({
    layerSame: document.querySelector('.sheet-layer') === window.__aiLayer,
    sheetSame: document.querySelector('.sheet-ai-flat') === window.__aiSheet,
    pressed: [...document.querySelectorAll('.ai-type-card')].map(card => card.getAttribute('aria-pressed')),
    uploadHint: document.querySelector('.sheet-ai-flat [data-upload-target="pipeline"]')?.textContent || '',
    panelText: document.querySelector('.sheet-ai-flat .sheet-body')?.textContent || '',
    submitText: document.querySelector('.sheet-ai-flat [data-ai-pipeline-submit]')?.textContent.trim() || '',
    submitDisabled: document.querySelector('.sheet-ai-flat [data-ai-pipeline-submit]')?.disabled,
    sceneControls: document.querySelectorAll('.sheet-ai-flat [data-ai-pipeline-scene], .sheet-ai-flat .ai-scene-list, .sheet-ai-flat [data-ai-scene]').length,
    hasManualPanels: Boolean(document.querySelector('.sheet-ai-flat [data-ai-panel="images"]')) || Boolean(document.querySelector('.sheet-ai-flat [data-ai-panel="video"]')),
  }))()`);
  check('点击套图在同抽屉内切换为图片/视频一键上新面板（上传视频、仅模特选择与后台生成按钮）',
    setTabSwitch.layerSame && setTabSwitch.sheetSame && setTabSwitch.pressed.join(',') === 'false,false,true'
      && setTabSwitch.uploadHint.includes('上传视频') && setTabSwitch.panelText.includes('不超过 18 MB')
      && setTabSwitch.panelText.includes('选择模特') && !setTabSwitch.panelText.includes('场景') && setTabSwitch.sceneControls === 0
      && setTabSwitch.submitText === '开始后台生成（消耗 2 次）' && setTabSwitch.submitDisabled === true && !setTabSwitch.hasManualPanels, setTabSwitch);
  await click('.ai-type-card[data-ai-type="flat"]');
  await waitFor(`document.querySelector('.ai-type-card[data-ai-type="flat"]').getAttribute('aria-pressed') === 'true'
    && Boolean(document.querySelector('.sheet-ai-flat [data-ai-panel="images"]'))
    && !document.querySelector('.sheet-ai-flat [data-ai-pipeline-submit]')`, 15000);
  await page.evaluate(`(() => {
    window.__aiLayer = document.querySelector('.sheet-layer');
    window.__aiSheet = document.querySelector('.sheet-ai-flat');
    window.__aiFlatCard = document.querySelector('.ai-type-card[data-ai-type="flat"]');
  })()`);
  await click('.ai-type-card[data-ai-type="model"]');
  await waitFor(`document.querySelector('.ai-type-card[data-ai-type="model"]').getAttribute('aria-pressed') === 'true'
    && !document.querySelector('[data-ai-model-section]').hidden
    && document.querySelectorAll('.ai-model-card').length === 2
    && document.querySelector('.ai-model-card[data-ai-model="m-french"]').getAttribute('aria-pressed') === 'true'
    && document.querySelectorAll('.ai-scene-pill, .ai-scene-list, [data-ai-scene]').length === 0
    && document.querySelectorAll('[data-ai-panel="images"] .ai-ref-tile').length === 1`, 15000);
  const modelSwitch = await page.evaluate(`(() => ({
    layerSame: document.querySelector('.sheet-layer') === window.__aiLayer,
    sheetSame: document.querySelector('.sheet-ai-flat') === window.__aiSheet,
    flatCardSame: document.querySelector('.ai-type-card[data-ai-type="flat"]') === window.__aiFlatCard,
    pressed: [...document.querySelectorAll('.ai-type-card')].map(card => card.getAttribute('aria-pressed')),
    prefilled: document.querySelectorAll('[data-ai-panel="images"] .ai-ref-tile').length,
    generateText: document.querySelector('[data-ai-generate]')?.textContent.trim() || '',
    generateDisabled: document.querySelector('[data-ai-generate]')?.disabled,
    sceneControls: document.querySelectorAll('.sheet-ai-flat .ai-scene-pill, .sheet-ai-flat .ai-scene-list, .sheet-ai-flat [data-ai-scene]').length,
    sectionText: document.querySelector('[data-ai-model-section]')?.textContent || '',
  }))()`);
  check('切到模特图原地切换并自动带入当前款式图片，默认选中第 1 个模特且无场景控件',
    modelSwitch.layerSame && modelSwitch.sheetSame && modelSwitch.flatCardSame && modelSwitch.pressed.join(',') === 'false,true,false'
      && modelSwitch.prefilled === 1 && modelSwitch.generateText === '生成模特图（消耗 1 次）' && modelSwitch.generateDisabled === false
      && modelSwitch.sceneControls === 0 && !modelSwitch.sectionText.includes('场景'), modelSwitch);
  await page.evaluate(`(() => {
    window.__modelCard = document.querySelector('.ai-model-card[data-ai-model="m-french"]');
  })()`);
  await click('.ai-model-card[data-ai-model="m-minimal"]');
  const modelPick = await page.evaluate(`(() => ({
    layerSame: document.querySelector('.sheet-layer') === window.__aiLayer,
    sheetSame: document.querySelector('.sheet-ai-flat') === window.__aiSheet,
    cardSame: document.querySelector('.ai-model-card[data-ai-model="m-french"]') === window.__modelCard,
    modelPressed: [...document.querySelectorAll('.ai-model-card')].map(card => card.getAttribute('aria-pressed')),
    sceneControls: document.querySelectorAll('.sheet-ai-flat .ai-scene-pill, .sheet-ai-flat .ai-scene-list, .sheet-ai-flat [data-ai-scene]').length,
  }))()`);
  check('切换模特只更新选中态，不重建抽屉或卡片节点且无场景控件',
    modelPick.layerSame && modelPick.sheetSame && modelPick.cardSame
      && modelPick.modelPressed.join(',') === 'false,true' && modelPick.sceneControls === 0, modelPick);
  await click('.ai-type-card[data-ai-type="flat"]');
  await waitFor(`document.querySelector('.ai-type-card[data-ai-type="flat"]').getAttribute('aria-pressed') === 'true'
    && document.querySelector('[data-ai-model-section]').hidden
    && document.querySelectorAll('[data-ai-panel="images"] .ai-ref-tile').length === 0
    && document.querySelector('[data-ai-generate]').disabled
    && document.querySelector('[data-ai-generate]').textContent.trim() === '生成平拍图（消耗 1 次）'`);
  await click('[data-ai-mode="video"]');
  await waitFor(`document.querySelector('[data-ai-mode="video"]').getAttribute('aria-pressed') === 'true' && !document.querySelector('[data-ai-panel="video"]').hidden && document.querySelector('[data-ai-panel="images"]').hidden`);
  await click('[data-ai-mode="images"]');
  await waitFor(`document.querySelector('[data-ai-mode="images"]').getAttribute('aria-pressed') === 'true' && !document.querySelector('[data-ai-panel="images"]').hidden && document.querySelector('[data-ai-panel="video"]').hidden`);
  const modeSwitch = await page.evaluate(`(() => ({
    layerSame: document.querySelector('.sheet-layer') === window.__aiLayer,
    sheetSame: document.querySelector('.sheet-ai-flat') === window.__aiSheet,
    imagesText: document.querySelector('[data-ai-mode="images"]').textContent.trim(),
  }))()`);
  check('切换图片/视频抽帧只更新状态与显隐，不重挂抽屉节点，图片文案仍为 1–3 张',
    modeSwitch.layerSame && modeSwitch.sheetSame && modeSwitch.imagesText.includes('图片（1–3 张）'), modeSwitch);
  await setFiles('[data-ai-files]', [imageFile]);
  await waitFor('document.querySelectorAll(".ai-ref-tile > img").length === 1 && !document.querySelector(".ai-ref-status") && !document.querySelector("[data-ai-generate]").disabled');
  await screenshot('03-ai-step1');

  await click('[data-ai-generate]');
  await waitFor('Boolean(document.querySelector(".sheet-ai-flat")) && document.querySelector(".sheet-ai-flat .sheet-subtitle").textContent.includes("第 2 步")', 15000);
  const step2Same = await page.evaluate(`document.querySelector('.sheet-layer') === window.__aiLayer && document.querySelector('.sheet-ai-flat') === window.__aiSheet`);
  check('点击生成进入第 2 步时原地更新，不重挂抽屉节点', step2Same);
  await waitFor('Boolean(document.querySelector(".ai-result-image")) && document.querySelector(".ai-result-image").complete && document.querySelector(".ai-result-image").naturalWidth > 0', 20000);
  const step2 = await page.evaluate(`(() => ({
    subtitle: document.querySelector('.sheet-ai-flat .sheet-subtitle')?.textContent || '',
    legacyFields: document.querySelectorAll('[data-ai-field], [data-ai-category], [data-ai-save], [data-ai-next], [data-ai-edit-tags]').length,
    addText: document.querySelector('[data-ai-add]')?.textContent.trim() || '',
  }))()`);
  check('平拍图成功后停留在第 2 步预览并显示剩余额度', step2.subtitle.includes('第 2 步 / 共 2 步') && step2.subtitle.includes('今日剩余 1/2 次'), step2);
  check('AI 子抽屉已移除原第 3 步商品字段与保存按钮', step2.legacyFields === 0, step2);
  check('成片预览提供「添加到款式图片」', step2.addText.includes('添加到款式图片'), step2.addText);
  await screenshot('04-ai-step2-result');

  await click('[data-ai-add]');
  await waitFor('!document.querySelector(".sheet-ai-flat") && Boolean(document.querySelector(".sheet[data-sheet=product]"))', 20000);
  await waitFor(`document.querySelectorAll('.upload-tile').length === 2 && [...document.querySelectorAll('.upload-tile')].every(tile => tile.dataset.state === 'done')`, 30000);
  await waitFor('document.querySelector("#toast").textContent.includes("已添加到款式图片")', 15000);
  const afterAdd = await page.evaluate(`(() => {
    const tiles = [...document.querySelectorAll('.upload-tile')];
    const flat = document.querySelector('[data-ai-flat-slot] [data-action=ai-flat-open]');
    return {
      count: document.querySelector('[data-upload-count=product]')?.textContent.trim() || '',
      firstCover: Boolean(tiles[0]?.querySelector('.cover-tag')),
      secondCover: Boolean(tiles[1]?.querySelector('.cover-tag')),
      flatText: flat?.textContent.trim() || '',
      copyDisabled: document.querySelector('[data-ai-copy-slot] [data-action=ai-copy-write]')?.disabled ?? null,
    };
  })()`);
  checkEqual('AI 成片追加为第 2 张，保留原有首图', { count: afterAdd.count, firstCover: afterAdd.firstCover, secondCover: afterAdd.secondCover }, { count: '2 / 9', firstCover: true, secondCover: false });
  check('添加成片后回到表单并更新剩余额度', afterAdd.flatText.includes('AI 生图（剩 1/2）') && afterAdd.copyDisabled === false, afterAdd);
  await screenshot('05-product-after-ai-add');

  await page.evaluate(`window.__copyBtn = document.querySelector('[data-ai-copy-slot] [data-action="ai-copy-write"]')`);
  await click('[data-ai-copy-slot] [data-action="ai-copy-write"]');
  await waitFor(`document.querySelector('[data-bind=name]').value === '法式白衬衫' && document.querySelector('[data-bind=description]').value === '柔软棉质，挺括有型，通勤约会都合适。' && document.querySelectorAll('.ai-copy-tags .ai-tag').length === 4`, 20000);
  const copyState = await page.evaluate(`(() => ({
    name: document.querySelector('[data-bind=name]').value,
    description: document.querySelector('[data-bind=description]').value,
    tags: [...document.querySelectorAll('.ai-copy-tags .ai-tag')].map(node => node.textContent.trim()),
    tagInputs: document.querySelectorAll('.ai-copy-tags input, .ai-copy-tags textarea, input[name=tags], [data-ai-edit-tags]').length,
    error: document.querySelector('[data-ai-copy-error]')?.textContent || '',
    toast: document.querySelector('#toast')?.textContent || '',
    copyBtnSame: document.querySelector('[data-ai-copy-slot] [data-action=ai-copy-write]') === window.__copyBtn,
    copyBtnDisabled: document.querySelector('[data-ai-copy-slot] [data-action=ai-copy-write]')?.disabled ?? null,
    copyBtnText: document.querySelector('[data-ai-copy-slot] [data-action=ai-copy-write]')?.textContent.trim() || '',
  }))()`);
  check('AI 写文案点击期间原地更新按钮文本/禁用态，不替换按钮节点',
    copyState.copyBtnSame && copyState.copyBtnDisabled === false && copyState.copyBtnText.includes('AI 写文案'), copyState);
  checkEqual('AI 写文案回填名称与简介', { name: copyState.name, description: copyState.description },
    { name: '法式白衬衫', description: '柔软棉质，挺括有型，通勤约会都合适。' });
  checkEqual('AI 推荐标签展示在表单下方且只读', { tags: copyState.tags, tagInputs: copyState.tagInputs }, { tags: ['法式', '通勤', '显瘦', '百搭'], tagInputs: 0 });
  check('AI 写文案成功后给出可手动修改提示且无错误', copyState.toast.includes('AI 文案已填入，可手动修改') && copyState.error === '', copyState);
  await screenshot('06-product-ai-copy-filled');

  await fill('[data-bind=sku]', 'SH-001');
  await page.evaluate(`(() => {
    const node = [...document.querySelectorAll('[data-product-category-choice]')].find(item => item.textContent.trim() === '衬衫');
    if (!node) throw new Error('Missing category 衬衫');
    node.click();
  })()`);
  await waitFor(`[...document.querySelectorAll('[data-product-category-choice]')].some(item => item.textContent.trim() === '衬衫' && item.getAttribute('aria-pressed') === 'true')`);
  await screenshot('07-product-filled');
  await click('[data-action="save-product"]');
  await waitFor('!document.querySelector(".sheet-layer") && document.querySelector("#toast").textContent.includes("款式已保存")', 20000);

  const productsResponse = await fetch(base + '/api/mobile/products?q=' + encodeURIComponent('法式白衬衫'), { headers: { Cookie: cookie } });
  assert.equal(productsResponse.status, 200);
  const productList = await productsResponse.json();
  check('保存后产品列表出现新款式', productList.items.length === 1 && productList.items[0].name === '法式白衬衫');
  const savedProduct = productList.items[0];
  checkEqual('保存字段：简介/分类/款号/追加后的 2 张图片', {
    description: savedProduct.description, categoryId: savedProduct.categoryId, sku: savedProduct.sku,
    mediaCount: savedProduct.mediaIds.length,
  }, { description: '柔软棉质，挺括有型，通勤约会都合适。', categoryId: category.id, sku: 'SH-001', mediaCount: 2 });
  checkEqual('AI 写文案不写入 tagIds 且无 price 字段', { tags: savedProduct.tagIds, hasPrice: Object.hasOwn(savedProduct, 'price') },
    { tags: [], hasPrice: false });
  check('两张图片均有私有媒体编号', savedProduct.mediaIds.every(id => /^[\w-]+$/.test(id)));

  const garmentCalls = studioCalls.filter(call => call.path === '/admin/studio/api/ai/garment-name');
  checkEqual('AI 写文案以 multipart 文件转发首张款式图片', {
    calls: garmentCalls.length,
    kind: garmentCalls[0]?.garment?.kind,
    keys: garmentCalls[0]?.garment?.keys,
    fileType: /^image\//.test(garmentCalls[0]?.garment?.file?.type || ''),
    fileName: /^garment\.(png|jpe?g|webp|gif|avif)$/.test(garmentCalls[0]?.garment?.file?.name || ''),
    bytesMatch: garmentCalls[0]?.garment?.file?.size === garmentCalls[0]?.garment?.file?.bytes,
  }, { calls: 1, kind: 'multipart', keys: ['file'], fileType: true, fileName: true, bytesMatch: true });

  // Failed generation refunds quota and shows a retry action inside the same product form.
  studioState.failNextJob = true;
  await click('[data-action="new-product"]');
  await waitFor('Boolean(document.querySelector("#product-form")) && Boolean(document.querySelector("[data-ai-flat-slot] [data-action=ai-flat-open]"))', 15000);
  await waitFor('document.querySelector("[data-ai-flat-slot] [data-action=ai-flat-open]").textContent.includes("AI 生图（剩 1/2）")', 15000);
  await click('[data-ai-flat-slot] [data-action="ai-flat-open"]');
  await waitFor('Boolean(document.querySelector(".sheet-ai-flat")) && Boolean(document.querySelector("[data-ai-files]"))');
  await setFiles('[data-ai-files]', [imageFile]);
  await waitFor('document.querySelectorAll(".ai-ref-tile > img").length === 1 && !document.querySelector(".ai-ref-status") && !document.querySelector("[data-ai-generate]").disabled');
  await click('[data-ai-generate]');
  await waitFor('document.querySelector(".sheet-ai-flat .sheet-subtitle").textContent.includes("第 2 步") && document.querySelector(".ai-result .error-text") && document.body.textContent.includes("本次未消耗额度，已自动退回")', 20000);
  check('生成失败展示失败原因与退额提示', (await page.evaluate('document.querySelector(".sheet-ai-flat").textContent')).includes('合成生成失败'));
  await waitFor('document.querySelector("[data-ai-regenerate]") && !document.querySelector("[data-ai-regenerate]").disabled');
  await waitFor('document.querySelector(".sheet-ai-flat .sheet-subtitle").textContent.includes("今日剩余 1/2 次")', 15000);
  await screenshot('08-ai-failed-refund');
  await click('[data-sheet-close]');
  await waitFor('!document.querySelector(".sheet-ai-flat") && Boolean(document.querySelector(".sheet[data-sheet=product]"))');

  // Video extraction + AI pick + generated flat-lay, still inside the product form subsheet.
  await waitFor('document.querySelector("#toast").hidden === true', 6000);
  await click('[data-ai-flat-slot] [data-action="ai-flat-open"]');
  await waitFor('Boolean(document.querySelector(".sheet-ai-flat"))');
  await page.evaluate(`(() => {
    window.__aiLayer = document.querySelector('.sheet-layer');
    window.__aiSheet = document.querySelector('.sheet-ai-flat');
  })()`);
  await click('[data-ai-mode="video"]');
  await waitFor('document.querySelector(\'[data-ai-mode="video"]\').getAttribute("aria-pressed") === "true" && !document.querySelector(\'[data-ai-panel="video"]\').hidden');
  const uploadCard = await page.evaluate(`(() => {
    const panel = document.querySelector('[data-ai-panel="video"]');
    const card = panel.querySelector('.ai-video-upload');
    const style = card ? getComputedStyle(card) : null;
    const panelRect = panel.getBoundingClientRect();
    const cardRect = card ? card.getBoundingClientRect() : null;
    return {
      tag: card?.tagName || '',
      text: (card?.textContent || '').replace(/\\s+/g, ' ').trim(),
      hasLegacyButton: Boolean(panel.querySelector('.btn[data-ai-open-video]')),
      icon: card?.querySelector('img.icon')?.getAttribute('src') || '',
      borderStyle: style?.borderTopStyle || '',
      background: style?.backgroundColor || '',
      width: Math.round(cardRect?.width || 0),
      panelWidth: Math.round(panelRect.width),
      hasGrid: Boolean(panel.querySelector('.ai-frame-grid')),
      generateDisabled: document.querySelector('[data-ai-generate]').disabled,
    };
  })()`);
  check('未选视频时展示通栏虚线上传卡片（替代旧小按钮）',
    uploadCard.tag === 'BUTTON' && !uploadCard.hasLegacyButton
      && uploadCard.text.includes('上传短视频自动抽帧') && uploadCard.text.includes('支持 MP4 / MOV，不超过 18 MB')
      && uploadCard.icon.endsWith('/video.svg') && uploadCard.borderStyle === 'dashed' && uploadCard.background === 'rgb(241, 243, 245)'
      && uploadCard.width === uploadCard.panelWidth && uploadCard.width > 200 && !uploadCard.hasGrid && uploadCard.generateDisabled === true,
    uploadCard);
  await screenshot('09a-ai-step1-video-upload');

  await setFiles('[data-ai-video]', [videoFile]);
  await waitFor('document.querySelectorAll(".ai-frame-tile").length === 6 && document.querySelectorAll(".ai-frame-badge").length === 1 && Boolean(document.querySelector(".ai-video-toolbar")) && document.querySelector("[data-ai-open-video]").textContent.trim() === "重新选择视频" && document.querySelector("[data-ai-picked-count]").textContent.trim() === "已选 1 / 5 张"', 20000);
  const videoHint = await page.evaluate('document.querySelector("[data-ai-panel=video]").textContent');
  const autoState = await page.evaluate(`(() => {
    const panel = document.querySelector('[data-ai-panel="video"]');
    const toolbar = panel.querySelector('.ai-video-toolbar');
    const grid = panel.querySelector('.ai-frame-grid');
    const tiles = [...panel.querySelectorAll('.ai-frame-tile')];
    return {
      layerSame: document.querySelector('.sheet-layer') === window.__aiLayer,
      sheetSame: document.querySelector('.sheet-ai-flat') === window.__aiSheet,
      cardGone: !panel.querySelector('.ai-video-upload'),
      toolbarBeforeGrid: Boolean(toolbar && grid && (toolbar.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING)),
      count: document.querySelector('[data-ai-picked-count]').textContent.trim(),
      reselectText: toolbar?.querySelector('[data-ai-open-video]')?.textContent.trim() || '',
      pressed: tiles.map(tile => tile.getAttribute('aria-pressed')),
      checks: panel.querySelectorAll('.ai-frame-check').length,
      generateDisabled: document.querySelector('[data-ai-generate]').disabled,
      toolbarHeight: Math.round(toolbar.getBoundingClientRect().height),
    };
  })()`);
  check('抽帧完成后展示紧凑工具栏、6 帧与 AI 推荐标注',
    videoHint.includes('第2帧（正面清晰）') && autoState.cardGone && autoState.toolbarBeforeGrid
      && autoState.reselectText === '重新选择视频' && autoState.toolbarHeight <= 44, autoState);
  check('AI 推荐帧自动勾选 1 张并立即启用生成按钮',
    autoState.layerSame && autoState.sheetSame && autoState.count === '已选 1 / 5 张'
      && autoState.pressed.join(',') === 'false,true,false,false,false,false'
      && autoState.checks === 1 && autoState.generateDisabled === false, autoState);
  await screenshot('09b-ai-step1-video-auto-pick');

  await click('[data-ai-frame="1"]');
  await waitFor('document.querySelector(\'[data-ai-frame="1"]\').getAttribute("aria-pressed") === "false" && document.querySelector("[data-ai-picked-count]").textContent.trim() === "已选 0 / 5 张" && document.querySelector("[data-ai-generate]").disabled === true');
  check('用户可取消 AI 推荐帧：计数归零且生成按钮禁用', true);

  for (const index of [0, 1, 2, 3, 4]) {
    await click(`[data-ai-frame="${index}"]`);
    await waitFor(`document.querySelector('[data-ai-frame="${index}"]').getAttribute("aria-pressed") === "true"`);
  }
  await waitFor('!document.querySelector("[data-ai-generate]").disabled && document.querySelector("[data-ai-picked-count]").textContent.trim() === "已选 5 / 5 张"');
  const fiveState = await page.evaluate(`(() => ({
    layerSame: document.querySelector('.sheet-layer') === window.__aiLayer,
    sheetSame: document.querySelector('.sheet-ai-flat') === window.__aiSheet,
    count: document.querySelector('[data-ai-picked-count]').textContent.trim(),
    checks: document.querySelectorAll('.ai-frame-check').length,
    generateDisabled: document.querySelector('[data-ai-generate]').disabled,
  }))()`);
  check('视频抽帧可取消后改选至上限 5 张且不重挂抽屉节点',
    fiveState.layerSame && fiveState.sheetSame && fiveState.count === '已选 5 / 5 张' && fiveState.checks === 5 && fiveState.generateDisabled === false, fiveState);
  await click('[data-ai-frame="5"]');
  await waitFor('document.querySelector("#toast").textContent.includes("最多选择 5 张抽帧")');
  const sixState = await page.evaluate(`(() => ({
    layerSame: document.querySelector('.sheet-layer') === window.__aiLayer,
    sheetSame: document.querySelector('.sheet-ai-flat') === window.__aiSheet,
    sixthPressed: document.querySelector('[data-ai-frame="5"]').getAttribute('aria-pressed'),
    checks: document.querySelectorAll('.ai-frame-check').length,
    count: document.querySelector('[data-ai-picked-count]').textContent.trim(),
    generateDisabled: document.querySelector('[data-ai-generate]').disabled,
  }))()`);
  check('第 6 张抽帧被拦截：不新增勾选、不重挂抽屉节点',
    sixState.layerSame && sixState.sheetSame && sixState.sixthPressed === 'false' && sixState.checks === 5
      && sixState.count === '已选 5 / 5 张' && sixState.generateDisabled === false, sixState);

  // Re-select video when AI pick returns no recommendation: fallback selects frame 1.
  studioState.emptyPick = true;
  await setFiles('[data-ai-video]', [videoFile]);
  await waitFor('document.querySelectorAll(".ai-frame-tile").length === 6 && document.querySelectorAll(".ai-frame-badge").length === 0 && document.querySelector("[data-ai-picked-count]").textContent.trim() === "已选 1 / 5 张" && document.querySelector(\'[data-ai-frame="0"]\').getAttribute("aria-pressed") === "true" && document.querySelector(\'[data-ai-frame="1"]\').getAttribute("aria-pressed") === "false"', 20000);
  studioState.emptyPick = false;
  const fallbackState = await page.evaluate(`(() => ({
    layerSame: document.querySelector('.sheet-layer') === window.__aiLayer,
    sheetSame: document.querySelector('.sheet-ai-flat') === window.__aiSheet,
    cardGone: !document.querySelector('[data-ai-panel="video"] .ai-video-upload'),
    count: document.querySelector('[data-ai-picked-count]').textContent.trim(),
    checks: document.querySelectorAll('.ai-frame-check').length,
    generateDisabled: document.querySelector('[data-ai-generate]').disabled,
    firstPressed: document.querySelector('[data-ai-frame="0"]').getAttribute('aria-pressed'),
  }))()`);
  check('无 AI 推荐时默认勾选第 1 张并重建可生成状态',
    fallbackState.layerSame && fallbackState.sheetSame && fallbackState.cardGone && fallbackState.firstPressed === 'true'
      && fallbackState.count === '已选 1 / 5 张' && fallbackState.checks === 1 && fallbackState.generateDisabled === false, fallbackState);
  for (const index of [1, 2, 3, 4]) {
    await click(`[data-ai-frame="${index}"]`);
    await waitFor(`document.querySelector('[data-ai-frame="${index}"]').getAttribute("aria-pressed") === "true"`);
  }
  await waitFor('!document.querySelector("[data-ai-generate]").disabled && document.querySelector("[data-ai-picked-count]").textContent.trim() === "已选 5 / 5 张"');
  check('fallback 默认勾选后仍可增选至 5 张', true);
  await screenshot('09-ai-step1-video');
  await click('[data-ai-generate]');
  await waitFor('document.querySelector(".sheet-ai-flat .sheet-subtitle").textContent.includes("第 2 步") && Boolean(document.querySelector(".ai-result-image")) && document.querySelector(".ai-result-image").complete && document.querySelector(".ai-result-image").naturalWidth > 0', 20000);
  const videoStep2Same = await page.evaluate(`document.querySelector('.sheet-layer') === window.__aiLayer && document.querySelector('.sheet-ai-flat') === window.__aiSheet`);
  check('视频抽帧提交进入第 2 步时原地更新，不重挂抽屉节点', videoStep2Same);
  await waitFor('document.querySelector(".sheet-ai-flat .sheet-subtitle").textContent.includes("今日剩余 0/2 次")', 15000);
  await screenshot('10-ai-step2-video');
  await click('[data-sheet-close]');
  await waitFor('!document.querySelector(".sheet-ai-flat") && Boolean(document.querySelector(".sheet[data-sheet=product]"))');
  await click('[data-sheet-close]');
  await waitFor('!document.querySelector(".sheet-layer")');

  const submitCalls = studioCalls.filter(call => call.path === '/admin/studio/api/internal/merchant/flat-lay');
  checkEqual('Studio 收到两次图片提交与一次视频提交', submitCalls.map(call => call.bytes > 0), [true, true, true]);
  const videoSubmit = submitCalls[2];
  check('视频提交向 Studio 转发 5 张抽帧编号',
    Array.isArray(videoSubmit?.json?.frameIndices) && videoSubmit.json.frameIndices.join(',') === '0,1,2,3,4'
      && videoSubmit.json.sessionId === studioSessionId && !Object.hasOwn(videoSubmit.json, 'sceneId'), videoSubmit?.json);
  const aiFetchLog = await page.evaluate('window.__aiFetchLog || []');
  const forbiddenAiFields = aiFetchLog.filter(entry => entry.keys.includes('sceneId') || entry.keys.includes('poseId') || entry.keys.includes('excludePoseId'));
  check('前端所有 AI 请求均不提交 sceneId/poseId/excludePoseId',
    aiFetchLog.some(entry => entry.path === '/api/m/ai/flat-lay' && entry.method === 'POST')
      && forbiddenAiFields.length === 0, { requests: aiFetchLog.length, forbiddenAiFields });
  check('浏览器未泄漏 Studio 内部字段', await page.evaluate(`!document.documentElement.innerHTML.includes('secret-model')
    && !document.documentElement.innerHTML.includes('secret-prompt')
    && !document.documentElement.innerHTML.includes(${JSON.stringify(STUDIO_TOKEN)})
    && !document.documentElement.innerHTML.includes('garmentPrompt')`));
  checkEqual('浏览器页面无未捕获异常', page.exceptions, []);
  check('前端未请求 Studio 直连路径', page.requests.every(request => !request.path.startsWith('/admin/studio/api')));

  await writeFile(join(outputDir, 'results.json'), JSON.stringify({
    checks, screenshots, studioCalls: studioCalls.map(({ method, path, contentType, bytes, targetFrames, filename, garment, json }) =>
      ({ method, path, contentType, bytes, targetFrames, filename, garment, frameIndices: json?.frameIndices })),
    savedProduct: { name: savedProduct.name, sku: savedProduct.sku, categoryId: savedProduct.categoryId, tagIds: savedProduct.tagIds, mediaIds: savedProduct.mediaIds },
    exceptions: page.exceptions,
  }, null, 2));
  console.log(`AI flat-lay product-form E2E passed: ${checks.length} checks, ${screenshots.length} screenshots`);
} finally {
  await browser?.close();
  await service?.close();
  await new Promise(resolveClose => { studio.closeAllConnections(); studio.close(() => resolveClose()); });
  try { raw?.close(); } catch { /* service may already close the store */ }
  for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(join(tempDir, 'isolated.sqlite') + suffix, { force: true });
  await rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
