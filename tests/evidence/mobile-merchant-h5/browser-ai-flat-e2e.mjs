// Isolated headless acceptance for /m/ AI flat-lay wizard.
// Temporary SQLite, synthetic local Studio mock and a fresh hidden Chromium profile only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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

const studioState = { nextJob: 0, jobs: new Map(), failNextJob: false };
const studioSessionId = 'vf-0123456789abcdef0123456789abcdef';
const studioSession = id => ({
  id, createdAt: '2026-12-25T00:00:00.000Z', filename: 'clip.mp4', targetFrames: 3,
  model: 'secret-model', garmentPrompt: 'secret-prompt', elapsedMs: 12,
  frames: [0, 1, 2].map(index => ({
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
  if (url.pathname === '/admin/studio/api/internal/merchant/flat-lay' && request.method === 'POST') {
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
    record.json = JSON.parse(body.toString('utf8') || '{}');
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
          picks: [{ index: 1, category: 'best', reason: '正面清晰', model: 'secret-model', garmentPrompt: 'secret-prompt' }] },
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
  await waitFor('document.querySelector("[data-ai-entry-slot]") !== null');
  check('额度为 0 时手机端不显示 AI 入口', await page.evaluate('document.querySelector("[data-action=ai-flat-open]") === null'));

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
  await waitFor('Boolean(document.querySelector("[data-action=ai-flat-open]"))', 15000);
  check('管理员设置额度后入口显示剩余次数',
    (await page.evaluate('document.querySelector("[data-action=ai-flat-open]").textContent')).includes('今日剩余 2/2 次'));
  await screenshot('01-products-ai-entry');

  await click('[data-action="ai-flat-open"]');
  await waitFor('Boolean(document.querySelector(".sheet-ai-flat")) && Boolean(document.querySelector("[data-ai-files]"))');
  check('向导第 1 步展示步骤条与额度',
    (await page.evaluate('document.querySelector(".sheet-subtitle").textContent')).includes('第 1 步 / 共 3 步 · 今日剩余 2/2 次'));
  await setFiles('[data-ai-files]', [imageFile]);
  try {
    await waitFor('document.querySelectorAll(".ai-ref-tile > img").length === 1 && !document.querySelector(".ai-ref-status") && !document.querySelector("[data-ai-generate]").disabled');
  } catch (error) {
    console.log('DEBUG', JSON.stringify(await page.evaluate(`({
      toast: document.querySelector('#toast')?.textContent || '',
      tiles: document.querySelectorAll('.ai-ref-tile').length,
      body: document.querySelector('.sheet-body')?.innerText || '',
      inputFiles: document.querySelector('[data-ai-files]')?.files?.length || 0,
      generateDisabled: document.querySelector('[data-ai-generate]')?.disabled,
      imgCount: document.querySelectorAll('.ai-ref-tile > img').length,
      imgSrc: document.querySelector('.ai-ref-tile > img')?.getAttribute('src') || '',
      statusCount: document.querySelectorAll('.ai-ref-status').length,
      tileHtml: document.querySelector('.ai-ref-tile')?.outerHTML.slice(0, 500) || '',
    })`)));
    console.log('EXCEPTIONS', page.exceptions);
    throw error;
  }
  await screenshot('02-step1-reference-image');
  await click('[data-ai-generate]');
  await waitFor('Boolean(document.querySelector(".sheet-ai-flat")) && document.querySelector(".sheet-subtitle").textContent.includes("第 2 步")', 15000);
  await waitFor('Boolean(document.querySelector(".ai-result-image")) && document.querySelector(".ai-result-image").complete && document.querySelector(".ai-result-image").naturalWidth > 0', 20000);
  check('图片平拍成功后显示成片并更新剩余额度',
    (await page.evaluate('document.querySelector(".sheet-subtitle").textContent')).includes('今日剩余 1/2 次'));
  await screenshot('03-step2-result');

  await click('[data-ai-next]');
  await waitFor('Boolean(document.querySelector("[data-ai-field=name]")) && document.querySelector("[data-ai-field=name]").value === "法式白衬衫"', 15000);
  await waitFor('document.querySelectorAll(".ai-tag").length === 4 && document.querySelectorAll("[data-ai-category]").length >= 2 && !document.querySelector(".ai-status .spinner") && !document.querySelector("[data-ai-save]").disabled', 20000);
  const copyState = await page.evaluate(`(() => ({
    name: document.querySelector('[data-ai-field=name]').value,
    sellingPoint: document.querySelector('[data-ai-field=sellingPoint]').value,
    tags: [...document.querySelectorAll('.ai-tag')].map(node => node.textContent.trim()),
    tagInputs: document.querySelectorAll('[data-ai-field=tags], input[name=tags], [data-ai-category] input').length,
    categories: [...document.querySelectorAll('[data-ai-category]')].map(node => node.textContent.trim()),
  }))()`);
  checkEqual('AI 文案回填名称与简介', { name: copyState.name, sellingPoint: copyState.sellingPoint },
    { name: '法式白衬衫', sellingPoint: '柔软棉质，挺括有型，通勤约会都合适。' });
  checkEqual('AI 标签只读展示，不提供编辑输入', copyState.tags, ['法式', '通勤', '显瘦', '百搭']);
  check('标签区只读', copyState.tagInputs === 0);
  check('分类候选中包含已有分类衬衫', copyState.categories.includes('衬衫'));
  await page.evaluate(`(() => {
    const node = [...document.querySelectorAll('[data-ai-category]')].find(item => item.textContent.trim() === '衬衫');
    node.click();
  })()`);
  await waitFor(`[...document.querySelectorAll('[data-ai-category]')].some(item => item.textContent.trim() === '衬衫' && item.getAttribute('aria-pressed') === 'true')`);
  await fill('[data-ai-field=sku]', 'SH-001');
  await screenshot('04-step3-copy-and-publish');
  await page.evaluate('(() => { const body = document.querySelector(".sheet-ai-flat .sheet-body"); body.scrollTop = body.scrollHeight; })()');
  await pause(120);
  await screenshot('04b-step3-tags-category');
  check('第 3 步无价格输入与标签编辑控件', await page.evaluate(`document.querySelectorAll('[data-ai-field=price], input[name=price], [data-ai-edit-tags]').length === 0`));
  await click('[data-ai-save]');
  await waitFor('!document.querySelector(".sheet-layer") && document.querySelector("#toast").textContent.includes("已保存并上架")', 20000);
  await waitFor('document.querySelector("[data-action=ai-flat-open]") && document.querySelector("[data-action=ai-flat-open]").textContent.includes("今日剩余 1/2 次")', 15000);
  await waitFor('document.querySelector("#toast").hidden === true', 6000);
  await screenshot('05-saved-products');

  const productsResponse = await fetch(base + '/api/mobile/products?q=' + encodeURIComponent('法式白衬衫'), { headers: { Cookie: cookie } });
  assert.equal(productsResponse.status, 200);
  const productList = await productsResponse.json();
  check('保存后产品列表出现新款式', productList.items.length === 1 && productList.items[0].name === '法式白衬衫');
  const savedProduct = productList.items[0];
  checkEqual('AI 保存字段：简介/分类/款号/成片', {
    description: savedProduct.description, categoryId: savedProduct.categoryId, sku: savedProduct.sku,
    mediaCount: savedProduct.mediaIds.length,
  }, { description: '柔软棉质，挺括有型，通勤约会都合适。', categoryId: category.id, sku: 'SH-001', mediaCount: 1 });
  checkEqual('AI 保存不写入 tagIds 且无 price 字段', { tags: savedProduct.tagIds, hasPrice: Object.hasOwn(savedProduct, 'price') },
    { tags: [], hasPrice: false });
  check('成片已入库为私有媒体', /^[\w-]+$/.test(savedProduct.mediaIds[0]));

  // Failed generation refunds quota and shows a retry action.
  studioState.failNextJob = true;
  await click('[data-action="ai-flat-open"]');
  await waitFor('Boolean(document.querySelector(".sheet-ai-flat")) && Boolean(document.querySelector("[data-ai-files]"))');
  await setFiles('[data-ai-files]', [imageFile]);
  await waitFor('document.querySelectorAll(".ai-ref-tile > img").length === 1 && !document.querySelector(".ai-ref-status") && !document.querySelector("[data-ai-generate]").disabled');
  await click('[data-ai-generate]');
  await waitFor('document.querySelector(".sheet-subtitle").textContent.includes("第 2 步") && document.querySelector(".ai-result .error-text") && document.body.textContent.includes("本次未消耗额度，已自动退回")', 20000);
  check('生成失败展示失败原因与退额提示', (await page.evaluate('document.querySelector(".sheet-ai-flat").textContent')).includes('合成生成失败'));
  await waitFor('document.querySelector("[data-ai-regenerate]") && !document.querySelector("[data-ai-regenerate]").disabled');
  await waitFor('document.querySelector(".sheet-subtitle").textContent.includes("今日剩余 1/2 次")', 15000);
  await screenshot('06-step2-failed-refund');
  await click('[data-sheet-close]');
  await waitFor('!document.querySelector(".sheet-layer")');

  // Video extraction + AI pick + generated flat-lay.
  await click('[data-action="ai-flat-open"]');
  await waitFor('Boolean(document.querySelector(".sheet-ai-flat"))');
  await click('[data-ai-mode="video"]');
  await waitFor('Boolean(document.querySelector("[data-ai-video]"))');
  await setFiles('[data-ai-video]', [videoFile]);
  await waitFor('document.querySelectorAll(".ai-frame-tile").length === 3 && document.querySelectorAll(".ai-frame-badge").length === 1 && !document.querySelector("[data-ai-open-video]").disabled', 20000);
  check('视频抽帧展示 3 帧与 AI 推荐标注',
    (await page.evaluate('document.body.textContent')).includes('第2帧（正面清晰）'));
  await click('[data-ai-frame="1"]');
  await waitFor('document.querySelector("[data-ai-frame=\\"1\\"]").getAttribute("aria-pressed") === "true" && !document.querySelector("[data-ai-generate]").disabled');
  await screenshot('07-step1-video-frames');
  await click('[data-ai-generate]');
  await waitFor('document.querySelector(".sheet-subtitle").textContent.includes("第 2 步") && Boolean(document.querySelector(".ai-result-image")) && document.querySelector(".ai-result-image").complete && document.querySelector(".ai-result-image").naturalWidth > 0', 20000);
  await waitFor('document.querySelector(".sheet-subtitle").textContent.includes("今日剩余 0/2 次")', 15000);
  await screenshot('08-step2-video-result');
  await click('[data-sheet-close]');
  await waitFor('!document.querySelector(".sheet-layer")');

  const submitCalls = studioCalls.filter(call => call.path === '/admin/studio/api/internal/merchant/flat-lay');
  checkEqual('Studio 收到两次图片提交与一次视频提交', submitCalls.map(call => call.bytes > 0), [true, true, true]);
  check('浏览器未泄漏 Studio 内部字段', await page.evaluate(`!document.documentElement.innerHTML.includes('secret-model')
    && !document.documentElement.innerHTML.includes('secret-prompt')
    && !document.documentElement.innerHTML.includes(${JSON.stringify(STUDIO_TOKEN)})
    && !document.documentElement.innerHTML.includes('garmentPrompt')`));
  checkEqual('浏览器页面无未捕获异常', page.exceptions, []);
  check('前端未请求 Studio 直连路径', page.requests.every(request => !request.path.startsWith('/admin/studio/api')));

  await writeFile(join(outputDir, 'results.json'), JSON.stringify({
    checks, screenshots, studioCalls: studioCalls.map(({ method, path, contentType, bytes, targetFrames, filename }) =>
      ({ method, path, contentType, bytes, targetFrames, filename })),
    savedProduct: { name: savedProduct.name, sku: savedProduct.sku, categoryId: savedProduct.categoryId, tagIds: savedProduct.tagIds, mediaIds: savedProduct.mediaIds },
    exceptions: page.exceptions,
  }, null, 2));
  console.log(`AI flat-lay browser E2E passed: ${checks.length} checks, ${screenshots.length} screenshots`);
} finally {
  await browser?.close();
  await service?.close();
  await new Promise(resolveClose => { studio.closeAllConnections(); studio.close(() => resolveClose()); });
  try { raw?.close(); } catch { /* service may already close the store */ }
  for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(join(tempDir, 'isolated.sqlite') + suffix, { force: true });
  await rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
