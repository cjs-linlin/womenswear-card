import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
import { garmentPng } from '../mobile-merchant-h5/fixture-image.mjs';
import { FIXTURE_ADMIN_USERNAME, FIXTURE_ADMIN_PASSWORD, adminTestOptions } from '../../support/admin-fixture.mjs';

const evidenceDir = fileURLToPath(new URL('./', import.meta.url));
const run = await mkdtemp(join(evidenceDir, 'joint-acceptance-runtime-'));
const temp = await mkdtemp(join(tmpdir(), 'card-joint-acceptance-'));
const filename = join(temp, 'business.sqlite');
const adminLogin = { username: FIXTURE_ADMIN_USERNAME, password: FIXTURE_ADMIN_PASSWORD };
const mobilePhone = '13800000161';
const mobilePassword = 'JointAcceptanceMobile@2026!';
const CHECK_NAMES = Object.freeze([
  'mobile-login-products-thumbnails',
  'mobile-product-edit-save',
  'mobile-home-hero-lock-and-save',
  'mobile-business-toggle-save',
  'mobile-contact-save',
  'mobile-previews-320-390-430',
  'mobile-401-clear',
  'mobile-no-js-errors-no-external-no-preview-writes',
  'admin-09-builder-shows-mobile-image',
  'admin-readonly-preview-shows-mobile-image',
]);
const checkResults = new Map(CHECK_NAMES.map(name => [name, false]));
const findings = [];
const screenshots = [];
const badResources = [];
const browserProbes = [];
const externalRequests = [];
const writes = [];
let previewWrites = 0;
let inPreview = false;
let unauthorized = false;
let stage = 'setup';
let service, browser;

const pause = ms => new Promise(resolvePause => setTimeout(resolvePause, ms));
async function api(path, { method = 'GET', body, cookie = '', multipart } = {}) {
  const response = await fetch(service.url + path, { method, headers: {
    Origin: service.url,
    ...(cookie ? { Cookie: cookie } : {}),
    ...(body === undefined || multipart ? {} : { 'Content-Type': 'application/json' }),
  }, body: multipart ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const bytes = await response.arrayBuffer();
  let data = null;
  try { data = JSON.parse(Buffer.from(bytes).toString('utf8')); } catch {}
  assert.ok(response.ok, `${path}: ${response.status} ${JSON.stringify(data)}`);
  return { data, status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
function recordCheck(name) {
  assert.ok(CHECK_NAMES.includes(name));
  checkResults.set(name, true);
}
function finish() {
  const checks = CHECK_NAMES.map(name => checkResults.get(name) === true);
  const passed = checks.every(Boolean) && findings.length === 0;
  return {
    passed,
    checks,
    checkNames: [...CHECK_NAMES],
    checkResults: Object.fromEntries(CHECK_NAMES.map((name, index) => [name, checks[index]])),
    findings,
    exceptions: trackedPages.flatMap(page => page.exceptions.map(message => ({ page: page.label, message }))),
    badResources,
    browserProbes,
    externalRequests,
    writes,
    previewWrites,
    screenshots,
    run,
  };
}
const trackedPages = [];
async function trackPage(page, label, { mobileWrites = false } = {}) {
  trackedPages.push(page);
  page.label = label;
  page.socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data));
    if (message.method === 'Fetch.requestPaused') {
      const { requestId, request } = message.params;
      const url = new URL(request.url);
      if (url.origin !== service.url) {
        externalRequests.push({ page: label, method: request.method, url: request.url });
        void page.call('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
        return;
      }
      if (mobileWrites && unauthorized && url.pathname === '/api/mobile/home') {
        void page.call('Fetch.fulfillRequest', { requestId, responseCode: 401,
          responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }],
          body: Buffer.from(JSON.stringify({ error: { code: 'mobile_session_required', message: '会话已失效' } })).toString('base64'),
        }).catch(() => {});
        return;
      }
      void page.call('Fetch.continueRequest', { requestId }).catch(() => {});
    } else if (message.method === 'Network.requestWillBeSent') {
      const request = message.params.request;
      const url = new URL(request.url);
      if (!mobileWrites || url.origin !== service.url) return;
      if (!['GET', 'HEAD'].includes(request.method)) {
        writes.push({ method: request.method, path: url.pathname });
        if (inPreview) previewWrites++;
      }
    } else if (message.method === 'Network.responseReceived') {
      const response = message.params.response;
      const url = new URL(response.url);
      if (url.origin === service.url && response.status >= 400) {
        if (url.pathname === '/favicon.ico') {
          browserProbes.push({ page: label, path: url.pathname, status: response.status });
        } else {
          badResources.push({ page: label, path: url.pathname, status: response.status });
        }
      }
    }
  });
  await page.call('Fetch.enable', { patterns: [{ urlPattern: 'http*', requestStage: 'Request' }] });
}
const fill = (page, selector, value) => page.evaluate(`(() => {
  const node = document.querySelector(${JSON.stringify(selector)});
  if (!node) throw new Error('missing control: ' + ${JSON.stringify(selector)});
  node.value = ${JSON.stringify(value)};
  node.dispatchEvent(new Event('input', { bubbles: true }));
  node.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
const click = (page, selector) => page.evaluate(`(() => {
  const node = document.querySelector(${JSON.stringify(selector)});
  if (!node) throw new Error('missing control: ' + ${JSON.stringify(selector)});
  if (node.disabled) throw new Error('disabled control: ' + ${JSON.stringify(selector)});
  node.click();
})()`);
const realClick = async (page, selector) => {
  await page.call('Page.bringToFront');
  await page.waitFor(`!!document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`);
  const point = await page.evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    node.scrollIntoView({ block: 'nearest' });
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) throw new Error('hidden control ${selector}');
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  })()`);
  await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
};
const waitImagesLoaded = async (page, selector, { min = 1 } = {}) => {
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(selector)}).length >= ${min}`);
  await page.evaluate(`(() => {
    for (const img of document.querySelectorAll(${JSON.stringify(selector)})) img.scrollIntoView({ block: 'nearest' });
  })()`);
  await page.waitFor(`[...document.querySelectorAll(${JSON.stringify(selector)})].length >= ${min}
    && [...document.querySelectorAll(${JSON.stringify(selector)})].every(img => img.complete && img.naturalWidth > 0)`);
};
const assertNoHorizontalOverflow = async (page, label) => {
  const layout = await page.evaluate(`({ doc: document.documentElement.scrollWidth, width: innerWidth })`);
  assert.ok(layout.doc <= layout.width + 1, `${label} horizontal overflow: ${JSON.stringify(layout)}`);
};
const assertPreviewLayout = async (page, label) => {
  const layout = await page.evaluate(`(() => ({
    doc: document.documentElement.scrollWidth,
    width: innerWidth,
    broken: [...document.querySelectorAll('.visitor-preview img')].filter(img => img.complete && !img.naturalWidth).map(img => img.src),
  }))()`);
  assert.ok(layout.doc <= layout.width + 1, `${label} preview horizontal overflow: ${JSON.stringify(layout)}`);
  assert.deepEqual(layout.broken, [], `${label} broken preview images`);
};
const openPreview = async (page, waitExpression, label) => {
  await page.evaluate(`document.querySelector('[data-action=visitor-preview]').focus()`);
  inPreview = true;
  await click(page, '[data-action=visitor-preview]');
  await page.waitFor(waitExpression);
  return label;
};
const closePreview = async (page, label) => {
  await click(page, '[data-vp-close]');
  await page.waitFor(`!document.querySelector('.visitor-preview')`);
  assert.equal(await page.evaluate(`document.activeElement?.dataset?.action`), 'visitor-preview', `${label} focus restore`);
  inPreview = false;
};
const previewScreenshot = async (page, name) => {
  const path = join(run, name);
  await page.screenshot(path);
  screenshots.push(path);
};

try {
  service = await startLocalMerchantServer({
    filename, port: 0, authMode: 'development', storageBackend: 'sqlite', storageEnvironment: {},
    ...adminTestOptions('joint-acceptance'),
  });

  stage = 'prepare-data';
  const setupAdmin = await api('/api/admin/auth/login', { method: 'POST', body: adminLogin });
  const setupMerchant = (await api('/api/admin/merchants', { method: 'POST', body: { name: '联合验收商家' }, cookie: setupAdmin.cookie })).data;
  await api(`/api/admin/merchants/${setupMerchant.id}/mobile-credentials`, {
    method: 'PUT', body: { phone: mobilePhone, password: mobilePassword }, cookie: setupAdmin.cookie,
  });
  const setupMobile = await api('/api/mobile/auth/login', { method: 'POST', body: { phone: mobilePhone, password: mobilePassword } });
  const mobileCookie = setupMobile.cookie;
  assert.match(mobileCookie ?? '', /^card_mobile_session=/);
  const uploadImage = async variant => {
    const multipart = new FormData();
    multipart.append('kind', 'image');
    multipart.append('file', new Blob([garmentPng({ width: 180, height: 240, variant })], { type: 'image/png' }), 'fixture.png');
    return (await api('/api/mobile/media/upload', { method: 'POST', cookie: mobileCookie, multipart })).data.id;
  };
  const images = [await uploadImage(0), await uploadImage(1)];
  const category = (await api('/api/mobile/categories', { method: 'POST', body: { name: '验收分类' }, cookie: mobileCookie })).data;
  const products = [];
  for (let index = 0; index < 2; index++) {
    products.push((await api('/api/mobile/products', { method: 'POST', cookie: mobileCookie, body: {
      name: `验收款式${index === 0 ? '一' : '二'}`, description: `验收说明${index === 0 ? '一' : '二'}`,
      categoryId: category.id, mediaIds: [images[index]], featured: index === 0,
    } })).data.product);
  }
  let home = (await api('/api/mobile/home', { cookie: mobileCookie })).data;
  await api('/api/mobile/home/hero', { method: 'PUT', cookie: mobileCookie, body: {
    expectedDataVersion: home.dataVersion,
    module: { ...home.home.modules.hero, enabled: true, name: '验收品牌', englishName: 'JOINT', slogan: '验收定位',
      description: '验收品牌简介', mediaIds: [images[0]] },
  } });
  home = (await api('/api/mobile/home', { cookie: mobileCookie })).data;
  await api('/api/mobile/home/business', { method: 'PUT', cookie: mobileCookie, body: {
    expectedDataVersion: home.dataVersion,
    module: { enabled: true, items: [{ id: 'business-one', title: '验收业务', icon: 'truck' }] },
  } });
  await api('/api/mobile/contact', { method: 'PUT', cookie: mobileCookie, body: {
    schemaVersion: 2, name: '验收联系人', phone: mobilePhone, wechatId: 'joint-acceptance-wx',
    address: '隔离验收地址', qrMediaId: images[1],
  } });

  browser = await launchHeadlessBrowser({ width: 390, height: 844 });
  const mobilePage = await browser.newPage();
  await trackPage(mobilePage, 'mobile', { mobileWrites: true });
  await mobilePage.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  stage = 'mobile-login-products-thumbnails';
  await mobilePage.navigate(service.url + '/m/');
  await mobilePage.waitFor(`document.querySelector('#login-form')`);
  await fill(mobilePage, '[name=phone]', mobilePhone);
  await fill(mobilePage, '[name=password]', mobilePassword);
  await mobilePage.evaluate(`document.querySelector('#login-form').requestSubmit()`);
  await mobilePage.waitFor(`document.querySelectorAll('.product-card').length === 2`);
  await waitImagesLoaded(mobilePage, '.product-card .product-thumb', { min: 2 });
  assert.equal(await mobilePage.evaluate(`[...document.querySelectorAll('.product-card')].length`), 2);
  await assertNoHorizontalOverflow(mobilePage, 'products list');
  recordCheck('mobile-login-products-thumbnails');

  stage = 'mobile-product-edit-save';
  await mobilePage.evaluate(`(() => {
    const card = [...document.querySelectorAll('.product-card')].find(node => node.querySelector('.product-name')?.textContent === '验收款式一');
    if (!card) throw new Error('missing product 验收款式一');
    card.querySelector('[data-product-edit]').click();
  })()`);
  await mobilePage.waitFor(`document.querySelector('#product-form') && document.querySelector('[data-bind=name]')`);
  await fill(mobilePage, '[data-bind=name]', '验收款式一改');
  await fill(mobilePage, '[data-bind=description]', '已保存简介');
  await click(mobilePage, '[data-action=save-product]');
  await mobilePage.waitFor(`document.querySelectorAll('.product-card').length === 2
    && [...document.querySelectorAll('.product-name')].some(node => node.textContent === '验收款式一改')`);
  const savedProducts = (await api('/api/mobile/products?limit=20', { cookie: mobileCookie })).data;
  const savedProduct = savedProducts.items.find(item => item.id === products[0].id);
  assert.equal(savedProduct?.name, '验收款式一改');
  assert.equal(savedProduct?.description, '已保存简介');
  recordCheck('mobile-product-edit-save');

  stage = 'mobile-home-hero-lock-and-save';
  await click(mobilePage, '[data-nav=home]');
  await mobilePage.waitFor(`document.querySelector('[data-module=hero]')`);
  await click(mobilePage, '[data-module=hero]');
  await mobilePage.waitFor(`document.querySelector('#module-form') && document.querySelector('.hero-lock-row')`);
  assert.equal(await mobilePage.evaluate(`!!document.querySelector('[data-switch=enabled]')`), false);
  assert.ok(await mobilePage.evaluate(`document.querySelector('.hero-lock-row').textContent.includes('常显')`));
  await fill(mobilePage, '[data-bind=name]', '验收品牌新名');
  await click(mobilePage, '[data-action=save-module]');
  await mobilePage.waitFor(`document.querySelector('[data-module=hero]') && !document.querySelector('#module-form')`);
  const savedHomeHero = (await api('/api/mobile/home', { cookie: mobileCookie })).data;
  assert.equal(savedHomeHero.home.modules.hero.name, '验收品牌新名');
  recordCheck('mobile-home-hero-lock-and-save');

  stage = 'mobile-business-toggle-save';
  await click(mobilePage, '[data-module=business]');
  await mobilePage.waitFor(`document.querySelector('#module-form') && document.querySelector('[data-switch="enabled"]')`);
  assert.equal(await mobilePage.evaluate(`document.querySelector('[data-switch="enabled"]').getAttribute('aria-checked')`), 'true');
  await click(mobilePage, '[data-switch="enabled"]');
  assert.equal(await mobilePage.evaluate(`document.querySelector('[data-switch="enabled"]').getAttribute('aria-checked')`), 'false');
  await click(mobilePage, '[data-action=save-module]');
  await mobilePage.waitFor(`document.querySelector('[data-module=business]') && !document.querySelector('#module-form')`);
  const savedHomeBusiness = (await api('/api/mobile/home', { cookie: mobileCookie })).data;
  assert.equal(savedHomeBusiness.home.modules.business.enabled, false);
  assert.equal(savedHomeBusiness.home.modules.hero.name, '验收品牌新名');
  recordCheck('mobile-business-toggle-save');

  stage = 'mobile-contact-save';
  await click(mobilePage, '[data-nav=contact]');
  await mobilePage.waitFor(`document.querySelector('#contact-form') && document.querySelector('[data-bind=name]')`);
  await fill(mobilePage, '[data-bind=name]', '验收联系人改');
  await click(mobilePage, '#contact-form [data-save]');
  await mobilePage.waitFor(`!document.querySelector('#toast').hidden && document.querySelector('#toast').textContent.includes('联系方式已保存')`);
  const savedContact = (await api('/api/mobile/contact', { cookie: mobileCookie })).data;
  assert.equal(savedContact.name, '验收联系人改');
  recordCheck('mobile-contact-save');

  stage = 'mobile-previews-320-390-430';
  for (const width of [320, 390, 430]) {
    await mobilePage.call('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: true });
    await click(mobilePage, '[data-nav=products]');
    await mobilePage.waitFor(`document.querySelectorAll('.product-card').length === 2`);
    await openPreview(mobilePage, `document.querySelectorAll('.vp-product').length === 2`, `products-${width}`);
    await waitImagesLoaded(mobilePage, '.vp-product img', { min: 2 });
    await assertPreviewLayout(mobilePage, `products-${width}`);
    await closePreview(mobilePage, `products-${width}`);

    await click(mobilePage, '[data-nav=home]');
    await mobilePage.waitFor(`document.querySelector('[data-module=hero]')`);
    await openPreview(mobilePage, `document.querySelector('.vp-hero') && document.querySelector('.vp-hero').textContent.includes('验收品牌新名')`, `home-${width}`);
    assert.equal(await mobilePage.evaluate(`!!document.querySelector('[data-vp-module=business]')`), false);
    await waitImagesLoaded(mobilePage, '.visitor-preview img', { min: 1 });
    await assertPreviewLayout(mobilePage, `home-${width}`);
    await closePreview(mobilePage, `home-${width}`);

    await click(mobilePage, '[data-nav=contact]');
    await mobilePage.waitFor(`document.querySelector('#contact-form') && document.querySelector('[data-bind=name]')`);
    await openPreview(mobilePage, `document.querySelector('.vp-contact-card')`, `contact-${width}`);
    assert.ok(await mobilePage.evaluate(`document.querySelector('.vp-contact-card').textContent.includes('验收联系人改')`));
    await waitImagesLoaded(mobilePage, '.visitor-preview img', { min: 1 });
    await assertPreviewLayout(mobilePage, `contact-${width}`);
    await closePreview(mobilePage, `contact-${width}`);
  }
  assert.equal(previewWrites, 0, 'preview phase must not issue writes');
  recordCheck('mobile-previews-320-390-430');

  stage = 'mobile-401-clear';
  unauthorized = true;
  await openPreview(mobilePage, `document.querySelector('#login-form')`, '401');
  await mobilePage.waitFor(`!!document.querySelector('#login-form') && !document.querySelector('.visitor-preview')`);
  assert.equal(await mobilePage.evaluate(`!!document.querySelector('.visitor-preview')`), false);
  assert.equal(await mobilePage.evaluate(`document.querySelector('#app').inert`), false);
  unauthorized = false;
  inPreview = false;
  recordCheck('mobile-401-clear');

  stage = 'admin-09-builder-shows-mobile-image';
  const adminPage = await browser.newPage();
  await trackPage(adminPage, 'admin-builder');
  await adminPage.setViewport(1440, 960);
  await adminPage.navigate(service.url + '/admin/');
  await adminPage.waitFor(`!document.querySelector('#login-fields').hidden`);
  await fill(adminPage, '#admin-account', FIXTURE_ADMIN_USERNAME);
  await fill(adminPage, '#admin-password', FIXTURE_ADMIN_PASSWORD);
  await realClick(adminPage, '#login-submit');
  await adminPage.waitFor(`!document.querySelector('#admin-view').hidden && !!document.querySelector('tr[data-merchant-id="${setupMerchant.id}"] [data-action="build"]')`);
  await realClick(adminPage, `tr[data-merchant-id="${setupMerchant.id}"] [data-action="build"]`);
  await adminPage.waitFor(`!document.querySelector('#content-builder').hidden && document.querySelector('#content-builder').getAttribute('aria-busy') === 'false'
    && !!document.querySelector('#builder-phone .phone-page')`);
  assert.ok(await adminPage.evaluate(`document.querySelector('#builder-phone').textContent.includes('验收品牌新名')`));
  const builderMediaPath = `/api/admin/merchants/${setupMerchant.id}/content/media/${images[0]}`;
  const foundBuilderImage = await adminPage.evaluate(`(() => {
    const img = [...document.querySelectorAll('#builder-phone img')].find(node => new URL(node.src).pathname === ${JSON.stringify(builderMediaPath)});
    if (!img) return false;
    img.scrollIntoView({ block: 'center' });
    return true;
  })()`);
  assert.equal(foundBuilderImage, true, 'builder phone preview must reference the mobile uploaded image');
  await adminPage.waitFor(`(() => {
    const img = [...document.querySelectorAll('#builder-phone img')].find(node => new URL(node.src).pathname === ${JSON.stringify(builderMediaPath)});
    return !!img && img.complete && img.naturalWidth > 0;
  })()`);
  await previewScreenshot(adminPage, 'admin-builder-1440.png');
  recordCheck('admin-09-builder-shows-mobile-image');

  stage = 'admin-readonly-preview-shows-mobile-image';
  await realClick(adminPage, '#builder-preview');
  await adminPage.waitFor(`!!document.querySelector('.preview-code-dialog a')`);
  const previewUrl = await adminPage.evaluate(`document.querySelector('.preview-code-dialog a').href`);
  const previewToken = new URL(previewUrl).hash.slice(1);
  assert.match(previewToken, /^[A-Za-z0-9_-]{43}$/);
  const previewPage = await browser.newPage();
  await trackPage(previewPage, 'admin-readonly-preview');
  await previewPage.setViewport(390, 844);
  await previewPage.navigate(previewUrl);
  await previewPage.waitFor(`!document.querySelector('#preview-content').hidden && !!document.querySelector('#preview-content .phone-page')`);
  assert.ok(await previewPage.evaluate(`document.querySelector('#preview-content').textContent.includes('验收品牌新名')`));
  const expectedPreviewMedia = `/api/content-previews/${previewToken}/media/${images[0]}`;
  await waitImagesLoaded(previewPage, '#preview-content img', { min: 1 });
  const previewImages = await previewPage.evaluate(`[...document.querySelectorAll('#preview-content img')].map(img => ({ path: new URL(img.src).pathname, loaded: img.complete && img.naturalWidth > 0 }))`);
  assert.ok(previewImages.every(image => image.loaded), 'all readonly preview images must load');
  assert.ok(previewImages.some(image => image.path === expectedPreviewMedia), `readonly preview must show mobile image ${expectedPreviewMedia}: ${JSON.stringify(previewImages)}`);
  await previewScreenshot(previewPage, 'admin-readonly-preview-390.png');
  recordCheck('admin-readonly-preview-shows-mobile-image');

  stage = 'mobile-no-js-errors-no-external-no-preview-writes';
  const exceptions = trackedPages.flatMap(page => page.exceptions.map(message => ({ page: page.label, message })));
  assert.deepEqual(exceptions, [], 'zero JS exceptions');
  const unexpectedBad = badResources.filter(item => item.status !== 401);
  assert.deepEqual(unexpectedBad, [], 'only expected 401 responses allowed');
  assert.deepEqual(externalRequests, [], 'no external origin requests');
  assert.equal(previewWrites, 0, 'no writes during preview');
  recordCheck('mobile-no-js-errors-no-external-no-preview-writes');

  stage = 'done';
  const result = finish();
  assert.equal(result.passed, true);
  assert.equal(result.checks.length, 10);
  await writeFile(join(evidenceDir, 'joint-acceptance-results.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ passed: result.passed, checks: result.checkNames, findings: result.findings,
    exceptions: result.exceptions, badResources: result.badResources, browserProbes: result.browserProbes,
    previewWrites: result.previewWrites, screenshots: result.screenshots, run: result.run }, null, 2));
} catch (error) {
  findings.push({ stage, error: error.stack || String(error) });
  const result = finish();
  result.passed = false;
  await writeFile(join(evidenceDir, 'joint-acceptance-results.json'), JSON.stringify(result, null, 2));
  console.error(JSON.stringify({ passed: false, stage, error: error.message, checkResults: result.checkResults,
    findings: result.findings, exceptions: result.exceptions, badResources: result.badResources, run: result.run }, null, 2));
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  try { await service?.close(); } catch {}
  const absolute = resolve(temp);
  const tempRoot = resolve(tmpdir()) + sep;
  if (absolute.startsWith(tempRoot) && absolute.slice(tempRoot.length).startsWith('card-joint-acceptance-')) {
    await rm(absolute, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
