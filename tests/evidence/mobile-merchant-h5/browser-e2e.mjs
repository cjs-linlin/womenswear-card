// Real browser DOM + file input + XHR, isolated fresh hidden profile, localhost only.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { garmentPng } from './fixture-image.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const output = resolve(root, 'tests/evidence/mobile-merchant-h5');
const visual = join(output, 'visual');
const temp = resolve(root, '.tmp/mobile-merchant-h5');
await mkdir(visual, { recursive: true });
const largeFile = join(temp, 'browser-large-photo.png'), secondFile = join(temp, 'browser-second-photo.png');
const large = garmentPng({ width: 2000, height: 2600, noise: true });
assert.ok(large.length > 300 * 1024, 'fixture must exercise real compression');
await writeFile(largeFile, large); await writeFile(secondFile, garmentPng({ variant: 1 }));
const suffix = String(Date.now()).slice(-8), phone = '136' + suffix;
let password = '';
const merchantName = '浏览器验收商家 ' + suffix;
const tempDirectory = await mkdtemp(join(tmpdir(), 'mobile-merchant-e2e-'));
let base = '';
let service = null;
let browser = null;
const forbiddenTransport = async () => { throw new Error('External transport forbidden in browser acceptance'); };
try {
  service = await startLocalMerchantServer({
    filename: join(tempDirectory, 'isolated.sqlite'), port: 0, authMode: 'development',
    adminConfiguration: { username: 'mobile_admin', password: 'LocalAdmin@2026!', sessionFilename: ':memory:' },
    sendNotification: forbiddenTransport, wecomFetch: forbiddenTransport, wechatFetch: forbiddenTransport,
  });
  base = service.url;
} catch (error) {
  await rm(tempDirectory, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 });
  throw error;
}
const checks = [], screenshots = [], viewports = [], blocked = [], consoleErrors = [];
let failedUploads = 0, uploadedRequests = 0;
browser = await launchHeadlessBrowser({ width: 1440, height: 900 });
try {
  const page = await browser.newPage();
  page.socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data));
    if (message.method === 'Fetch.requestPaused') {
      const { requestId, request } = message.params;
      const url = new URL(request.url);
      if (url.origin !== base) { blocked.push(request.url); void page.call('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }); }
      else if (url.pathname === '/api/mobile/media/upload' && request.method === 'POST') {
        uploadedRequests++;
        if (failedUploads === 0) {
          failedUploads++;
          void page.call('Fetch.fulfillRequest', { requestId, responseCode: 503, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Cache-Control', value: 'no-store' }], body: Buffer.from(JSON.stringify({ error: { code: 'local_test_failure', message: '上传中断，请重试这张图片。' } })).toString('base64') });
        } else void page.call('Fetch.continueRequest', { requestId });
      } else void page.call('Fetch.continueRequest', { requestId });
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') consoleErrors.push(message.params.args.map(item => item.value || item.description).join(' '));
  });
  await page.call('Fetch.enable', { patterns: [{ urlPattern: 'http*', requestStage: 'Request' }] });
  await page.call('Page.addScriptToEvaluateOnNewDocument', { source: 'window.alert=window.confirm=window.prompt=()=>{throw new Error("Native dialog forbidden during acceptance")};' });
  async function click(selector) { await page.evaluate(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)throw new Error('Missing or disabled '+${JSON.stringify(selector)});e.click();})()`); }
  async function fill(selector, value) { await page.evaluate(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw new Error('Missing '+${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`); }
  async function submit(selector) { await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).requestSubmit()`); }
  async function api(path) { return page.evaluate(`fetch(${JSON.stringify(path)},{cache:'no-store'}).then(async r=>({status:r.status,data:await r.json()}))`); }
  async function shot(name) { const path = join(visual, name + '.png'); await page.screenshot(path); screenshots.push(path); }
  async function files(selector, paths) {
    const { root: document } = await page.call('DOM.getDocument');
    const { nodeId } = await page.call('DOM.querySelector', { nodeId: document.nodeId, selector });
    assert.ok(nodeId, selector); await page.call('DOM.setFileInputFiles', { nodeId, files: paths });
  }
  async function mobileViewport(width) { await page.call('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: true }); }
  async function layout(state) {
    const result = await page.evaluate(() => {
      const dialog = document.querySelector('#dialog-root [role=dialog]');
      const scope = dialog || document.querySelector('#app');
      const visible = node => { const r = node.getBoundingClientRect(), s = getComputedStyle(node); return r.width && r.height && s.visibility !== 'hidden' && s.display !== 'none'; };
      const primary = [...scope.querySelectorAll('.btn-primary')].filter(visible);
      const controls = [...scope.querySelectorAll('input:not([type=file]),textarea,.btn')].filter(visible).map(node => ({ tag: node.tagName, height: node.getBoundingClientRect().height, text: node.getAttribute('aria-label') || node.textContent.slice(0, 16) }));
      const r = dialog?.getBoundingClientRect();
      return { width: innerWidth, scrollWidth: document.documentElement.scrollWidth, primary: primary.length, minControlHeight: Math.min(...controls.map(row => row.height)), controls, centered: !r || Math.abs(r.top + r.height / 2 - innerHeight / 2) < 2 };
    });
    assert.ok(result.scrollWidth <= result.width + 1, `${state}: horizontal overflow`);
    assert.ok(result.primary <= 1, `${state}: multiple primary actions`);
    assert.ok(result.minControlHeight >= 43, `${state}: short control ${JSON.stringify(result.controls)}`);
    assert.ok(result.centered, `${state}: dialog not centered`);
    viewports.push({ state, ...result, controls: undefined });
  }
  await page.navigate(base + '/admin/');
  await page.waitFor('!document.querySelector("#login-fields").hidden');
  await fill('#admin-account', 'mobile_admin'); await fill('#admin-password', 'LocalAdmin@2026!'); await submit('#login-form');
  await page.waitFor('!document.querySelector("#admin-view").hidden && !document.querySelector("#refresh-merchants").disabled');
  await click('#create-merchant'); await page.waitFor('document.querySelector("#create-merchant-dialog").open');
  await fill('#merchant-name', merchantName); await click('#confirm-create');
  await page.waitFor(`!document.querySelector('#create-merchant-dialog').open && document.querySelector('#merchant-rows').textContent.includes(${JSON.stringify(merchantName)})`);
  await page.evaluate(`(() => {const row=[...document.querySelectorAll('#merchant-rows tr')].find(row=>row.textContent.includes(${JSON.stringify(merchantName)}));row.querySelector('[data-action="mobile-login"]').click();})()`);
  await page.waitFor('document.querySelector("#merchant-login-dialog").open && !document.querySelector("#merchant-login-save").disabled');
  await fill('#merchant-login-phone', phone);
  await shot('admin-mobile-login-1440');
  await click('#merchant-login-save');
  await page.waitFor('document.querySelector("#merchant-login-password").value.length === 16 && document.querySelector("#merchant-login-status").textContent.includes("仅显示一次")');
  password = await page.evaluate('document.querySelector("#merchant-login-password").value');
  assert.equal(await page.evaluate('document.querySelector("#merchant-login-entry").value'), base + '/m');
  await click('#merchant-login-close');
  await page.waitFor('!document.querySelector("#merchant-login-dialog").open');
  checks.push('真实总控网页登录、建商家、统一入口生成一次性初始密码并关闭弹窗');
  await mobileViewport(390); await page.navigate(base + '/m/'); await page.waitFor('Boolean(document.querySelector("#login-form"))');
  await shot('mobile-login-390'); await layout('login-390');
  await fill('#login-form [name=phone]', phone); await fill('#login-form [name=password]', password); await submit('#login-form');
  await page.waitFor('Boolean(document.querySelector("[data-action=new-product]"))');
  await page.waitFor('!document.querySelector(".loading-state")');
  assert.ok(!(await page.evaluate('document.cookie')).includes('card_mobile_session'));
  await shot('mobile-empty-390'); await layout('empty-390');
  checks.push('手机登录后默认款式空态、商家HttpOnly Cookie不可由JS读取');
  await click('[data-action=new-product]'); await page.waitFor('Boolean(document.querySelector("#product-form"))');
  await fill('#product-form [data-bind=name]', '浏览器双图新款'); await fill('#product-form [data-bind=description]', '真实文件选择、自动压缩、失败后重试。');
  await click('[data-action=product-category]'); await click('[data-dialog-secondary]'); await page.waitFor('Boolean(document.querySelector("#dialog-text"))');
  await fill('#dialog-text', '浏览器分类'); await click('[data-dialog-submit]');
  await page.waitFor('!document.querySelector("#dialog-root [role=dialog]")');
  await click('[data-switch=featured]');
  await files('[data-file-album=product]', [largeFile, secondFile]);
  await page.waitFor('Boolean(document.querySelector(".photo-state.error")) && [...document.querySelectorAll(".photo-state")].some(e=>e.textContent.includes("已完成"))', 20000);
  assert.equal(await page.evaluate('document.querySelector("[data-action=save-product]").disabled'), true);
  await shot('upload-failure-390'); await layout('upload-failure-390');
  await page.call('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: 1024 * 1024, uploadThroughput: 48 * 1024 });
  await click('[data-queue-retry=product]');
  await page.waitFor('Boolean(document.querySelector("[role=progressbar]"))', 15000);
  await shot('upload-progress-390');
  await page.waitFor('document.querySelectorAll(".photo-state").length === 2 && [...document.querySelectorAll(".photo-state")].every(e=>e.textContent.includes("已完成"))', 20000);
  await page.call('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  assert.equal(uploadedRequests, 3, 'only the failed image is retried');
  for (const width of [320, 390, 430]) { await mobileViewport(width); await page.evaluate('window.scrollTo(0,0)'); await layout('editor-' + width); await shot('product-editor-' + width); }
  await mobileViewport(390); await click('[data-action=save-product]');
  await page.waitFor('Boolean(document.querySelector(".product-card")) && document.querySelector(".product-card").textContent.includes("浏览器双图新款")');
  const productList = (await api('/api/mobile/products')).data;
  assert.equal(productList.items.length, 1); const product = productList.items[0];
  assert.equal(product.mediaIds.length, 2); assert.equal(product.featured, true);
  assert.ok(product.assets.every(asset => asset.bytes <= 300 * 1024));
  await shot('product-list-390'); await layout('products-390');
  checks.push('实际大图压缩至300KiB、多图XHR进度、一次503后单图重试、分类与主打落库');
  await page.navigate(base + '/m/'); await page.waitFor('Boolean(document.querySelector(".product-card"))');
  assert.equal(await page.evaluate('Boolean(document.querySelector("#login-form"))'), false);
  checks.push('刷新浏览器无需重复登录');
  await click('[data-nav=home]'); await page.waitFor('document.querySelectorAll("[data-module]").length === 6');
  await shot('home-modules-390'); await layout('home-390');
  await click('[data-module=hero]'); await page.waitFor('Boolean(document.querySelector("#module-form"))');
  await fill('#module-form [data-bind=name]', '浏览器品牌门面'); await fill('#module-form [data-bind=description]', '由手机页面保存的品牌简介。');
  await shot('hero-editor-390'); await click('[data-action=save-module]');
  await page.waitFor('document.querySelectorAll("[data-module]").length === 6');
  const home = (await api('/api/mobile/home')).data;
  assert.equal(home.home.modules.hero.name, '浏览器品牌门面'); assert.equal(home.home.modules.hero.enabled, true);
  await click('[data-nav=contact]'); await page.waitFor('Boolean(document.querySelector("#contact-form [data-bind=name]"))');
  for (const [key, value] of Object.entries({ name: '浏览器联系人', phone: '13500001111', wechatId: 'browser-demo', address: '本地浏览器验收地址' })) await fill(`#contact-form [data-bind=${key}]`, value);
  await submit('#contact-form'); await page.waitFor('!document.querySelector("#contact-form [data-save]").disabled && document.querySelector("#toast").textContent.includes("保存")');
  assert.equal((await api('/api/mobile/contact')).data.wechatId, 'browser-demo');
  for (const width of [320, 390, 430]) { await mobileViewport(width); await layout('contact-' + width); await shot('contact-' + width); }
  checks.push('首页六模块入口、品牌门面编辑（常显）、联系方式真实保存回读');
  await mobileViewport(390); await click('[data-nav=products]'); await page.waitFor('Boolean(document.querySelector("[data-product-status]"))');
  await click('[data-product-status]'); await page.waitFor('Boolean(document.querySelector("#dialog-root [role=dialog]"))'); await layout('confirm-390'); await shot('status-confirm-390');
  await click('[data-dialog-submit]'); await page.waitFor('!document.querySelector("#dialog-root [role=dialog]") && !document.querySelector(".product-card")');
  assert.equal((await api('/api/mobile/products?archived=1')).data.items[0].archived, true);
  assert.equal((await api('/api/mobile/home')).data.home.modules.featured.items.length, 0);
  checks.push('居中自定义确认、实际下架、主打联动移除');
  await page.waitFor('Boolean(navigator.serviceWorker?.controller)', 12000);
  const cached = await page.evaluate('caches.keys().then(async keys=>(await Promise.all(keys.map(k=>caches.open(k).then(c=>c.keys())))).flat().map(r=>new URL(r.url).pathname))');
  assert.ok(cached.includes('/m/app.js')); assert.ok(cached.includes('/admin/ui-kit/ui-kit.css'));
  assert.ok(!cached.some(path => path.startsWith('/api/')));
  assert.equal((await page.call('Page.getAppManifest')).errors.length, 0);
  const manifestResponse = await fetch(base + '/m/manifest.json'); assert.equal(manifestResponse.status, 200);
  checks.push('PWA manifest解析、公共壳缓存、私有API和图片不进入缓存');
  assert.equal(page.exceptions.length, 0, page.exceptions.join('\n'));
  assert.equal(blocked.length, 0, blocked.join('\n'));
  const report = { passed: true, createdAt: new Date().toISOString(), method: 'fresh hidden Chromium profile; real DOM/file/XHR/HTTP; one deliberate local 503; no user browser or production', checks, screenshots, viewports, sourceImageBytes: large.length, storedImageBytes: product.assets.map(a => a.bytes), uploadedRequests, failedUploads, blocked, consoleErrors, exceptions: page.exceptions, cachedPublicPaths: cached, syntheticMerchant: { name: merchantName, phone } };
  await writeFile(join(output, 'browser-e2e.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: true, checks, screenshots: screenshots.length, viewports: viewports.length, uploadedRequests, sourceImageBytes: large.length, storedImageBytes: report.storedImageBytes }, null, 2));
} catch (error) {
  await writeFile(join(output, 'browser-e2e.json'), JSON.stringify({ passed: false, checks, screenshots, viewports, error: error.stack, blocked, consoleErrors }, null, 2)); throw error;
} finally {
  try { await browser?.close(); } catch { /* best effort */ }
  try { await service?.close(); } catch { /* best effort */ }
  await rm(tempDirectory, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 });
}
