import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { adminTestOptions, FIXTURE_ADMIN_USERNAME, FIXTURE_ADMIN_PASSWORD } from '../support/admin-fixture.mjs';
import { launchHeadlessBrowser } from '../evidence/plain-card-20261128/visual-headless-helper.mjs';

const SHOWCASE = '/api/admin/visitor-showcase';
const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');
const MOBILE_PHONE = '13800000001';
const MOBILE_PASSWORD = 'Synthetic-showcase-2026!';
const NOTICE = '平台全局栏目名称，修改后所有商家与访客端同步生效。';
const DEFAULT_COLUMNS = [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }];
const SAVED_COLUMNS = [{ id: 'new', name: '新品' }, { id: 'hot', name: '热卖' }];

test('admin manages global visitor showcase columns through the real drawer with validation, immediate public reads and session recovery', { timeout: 120000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'visitor-showcase-web-'));
  const filename = join(directory, 'test.sqlite');
  const output = fileURLToPath(new URL('../evidence/visitor-showcase-admin/', import.meta.url));
  await mkdir(output, { recursive: true });
  let clock = Date.parse('2026-12-17T02:00:00.000Z');
  const now = () => clock;
  let service, browser, page, mobilePage, visitorPage;
  const checks = [], screenshots = [], responses = [], consoleErrors = [], networkErrors = [];
  const requestMap = new Map();
  const forbidden = async () => { throw new Error('External transport forbidden'); };
  const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); checks.push(name); };
  const loginReady = "!document.querySelector('#login-view').hidden && !document.querySelector('#login-fields').hidden && !document.querySelector('#login-submit').disabled";
  const dashboardReady = "!document.querySelector('#admin-view').hidden && !document.querySelector('#refresh-merchants').disabled";
  const showcaseReady = "document.querySelector('#visitor-showcase-dialog').open && !document.querySelector('#visitor-showcase-fields').disabled && !document.querySelector('#visitor-showcase-save').disabled";
  const showcaseWrites = () => (page?.requests ?? []).filter(request => request.path === SHOWCASE && request.method === 'PUT').length;

  function observe(target, label) {
    target.socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data));
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        consoleErrors.push(label + ': ' + message.params.args.map(item => item.value || item.description || '').join(' '));
      } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
        const entry = message.params.entry;
        if (entry.source === 'network' || /^Failed to load resource:/.test(entry.text)) networkErrors.push(label + ': ' + entry.text + (entry.url ? ' [' + entry.url + ']' : ''));
        else consoleErrors.push(label + ': log ' + entry.text);
      }
    });
    return target.call('Log.enable');
  }

  async function settle(target) {
    await target.call('Page.bringToFront');
    await target.waitFor("document.visibilityState === 'visible' && document.getAnimations().every(animation => animation.playState !== 'running')");
  }
  async function fill(target, selector, value) {
    await target.waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled)`);
    await target.evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  }
  async function click(target, selector) {
    await settle(target);
    await target.waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled)`);
    const point = await target.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const box = element.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, hit: Boolean(box.width && box.height && (element === hit || element.contains(hit))) };
    })()`);
    assert.equal(point.hit, true, selector + ': pointer must hit the settled control');
    for (const type of ['mousePressed', 'mouseReleased']) {
      await target.call('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x: point.x, y: point.y });
    }
  }
  async function capture(name, width) {
    await page.setViewport(width, 900);
    await settle(page);
    const layout = await page.evaluate(() => {
      const dialog = document.querySelector('#visitor-showcase-dialog');
      const box = dialog.open ? dialog.getBoundingClientRect() : null;
      return {
        width: innerWidth, documentWidth: document.documentElement.scrollWidth,
        dialog: box && { left: box.left, right: box.right, top: box.top, bottom: box.bottom,
          clientWidth: dialog.clientWidth, scrollWidth: dialog.scrollWidth },
      };
    });
    assert.ok(layout.documentWidth <= width + 1, name + ': horizontal overflow ' + JSON.stringify(layout));
    if (layout.dialog) {
      assert.ok(layout.dialog.left >= -1 && layout.dialog.right <= width + 1, name + ': drawer overflow ' + JSON.stringify(layout));
      assert.ok(layout.dialog.top >= -1 && layout.dialog.bottom <= 901, name + ': drawer height ' + JSON.stringify(layout));
      assert.ok(layout.dialog.scrollWidth <= layout.dialog.clientWidth + 1, name + ': inner overflow ' + JSON.stringify(layout));
    }
    await page.screenshot(join(output, name));
    screenshots.push({ screenshot: name, ...layout });
  }
  async function adminColumns() {
    return page.evaluate(`fetch(${JSON.stringify(SHOWCASE)}).then(response => response.json())`);
  }
  async function fillShowcase(newName, hotName) {
    await fill(page, '#visitor-showcase-new', newName);
    await fill(page, '#visitor-showcase-hot', hotName);
  }
  async function expectClientError(message) {
    await page.waitFor("document.querySelector('#visitor-showcase-status').classList.contains('error') && document.querySelector('#visitor-showcase-status').textContent === " + JSON.stringify(message));
  }

  try {
    const seed = openLocalMerchantStore(filename, { authMode: 'development', platformContactDefaults: {}, now });
    try {
      const merchant = seed.createMerchant('合成展示栏目商家');
      await seed.setMobileCredentials(merchant.id, { phone: MOBILE_PHONE, password: MOBILE_PASSWORD });
      const media = seed.uploadMedia(merchant.id, { kind: 'image', bytes: PHOTO });
      seed.saveProfile(merchant.id, { name: '合成品牌', description: '合成简介', intro: { enabled: true, mediaIds: [media.id] } });
      seed.saveContact(merchant.id, { schemaVersion: 2, name: '合成联系人', phone: '13800000000', address: '合成地址',
        wechatId: 'wx-synthetic-showcase', qrMediaId: media.id });
      const category = seed.saveTerm(merchant.id, 'categories', null, '合成分类');
      seed.saveProduct(merchant.id, null, { name: '合成款式', sku: 'SHOW-1', description: '说明',
        categoryId: category.id, mediaIds: [media.id], tagIds: [] });
    } finally { seed.close(); }

    const base = adminTestOptions('visitor-showcase-browser-' + randomUUID());
    service = await startLocalMerchantServer({
      ...base, adminConfiguration: { ...base.adminConfiguration, sessionTtlMs: 60_000 },
      authMode: 'development', filename, port: 0, now,
      platformContactDefaults: {}, sendNotification: forbidden, wecomFetch: forbidden, wechatFetch: forbidden,
    });
    assert.notEqual(new URL(service.url).port, '8787');

    browser = await launchHeadlessBrowser({ width: 1440, height: 900 });
    page = await browser.newPage();
    await observe(page, 'admin');
    page.socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data));
      if (message.method === 'Network.requestWillBeSent') {
        requestMap.set(message.params.requestId, { path: new URL(message.params.request.url).pathname, method: message.params.request.method });
      } else if (message.method === 'Network.responseReceived') {
        const request = requestMap.get(message.params.requestId);
        if (request?.path.startsWith('/api/')) responses.push({ ...request, status: message.params.response.status });
      }
    });

    await page.navigate(service.url + '/admin/');
    await page.waitFor(loginReady);
    check('showcase entry is hidden before admin login', await page.evaluate(() =>
      document.querySelector('#admin-nav').hidden && !document.querySelector('#open-visitor-showcase').getClientRects().length), true);
    await fill(page, '#admin-account', FIXTURE_ADMIN_USERNAME);
    await fill(page, '#admin-password', FIXTURE_ADMIN_PASSWORD);
    await click(page, '#login-submit');
    await page.waitFor(dashboardReady);
    check('logged-in admin sees the visitor showcase entry', await page.evaluate(() => ({
      navHidden: document.querySelector('#admin-nav').hidden,
      text: document.querySelector('#open-visitor-showcase').textContent.trim(),
      controls: document.querySelector('#open-visitor-showcase').getAttribute('aria-controls'),
      visible: document.querySelector('#open-visitor-showcase').getClientRects().length > 0,
    })), { navHidden: false, text: '访客端展示栏目', controls: 'visitor-showcase-dialog', visible: true });

    await click(page, '#open-visitor-showcase');
    await page.waitFor(showcaseReady);
    check('drawer title, notice and two inputs are exact', await page.evaluate(() => ({
      title: document.querySelector('#visitor-showcase-title').textContent.trim(),
      notice: document.querySelector('#visitor-showcase-notice').textContent.trim(),
      labels: [...document.querySelectorAll('#visitor-showcase-fields label')].map(label => label.textContent.trim()),
      maxlengths: ['#visitor-showcase-new', '#visitor-showcase-hot'].map(selector => document.querySelector(selector).getAttribute('maxlength')),
      values: ['#visitor-showcase-new', '#visitor-showcase-hot'].map(selector => document.querySelector(selector).value),
      status: document.querySelector('#visitor-showcase-status').textContent,
      retryHidden: document.querySelector('#visitor-showcase-retry').hidden,
    })), { title: '访客端展示栏目设置', notice: NOTICE, labels: ['栏目一名称', '栏目二名称'],
      maxlengths: ['20', '20'], values: ['新款', '热销'], status: '', retryHidden: true });
    check('notice is preserved verbatim', await page.evaluate(() => document.querySelector('#visitor-showcase-notice').textContent.includes('平台全局栏目名称，修改后所有商家与访客端同步生效')), true);
    check('default columns returned from the real admin API', await adminColumns(), { columns: DEFAULT_COLUMNS });
    await capture('admin-showcase-default-1440.png', 1440);

    // Client-side validation mirrors the server rules; nothing is written.
    await fillShowcase('   ', '热销');
    await click(page, '#visitor-showcase-save');
    await expectClientError('栏目一名称需为 1 到 20 个字符，且不能包含控制字符。');
    check('blank first name keeps dialog, values and database', await page.evaluate(() =>
      document.querySelector('#visitor-showcase-dialog').open && document.querySelector('#visitor-showcase-new').value === '   '), true);

    await fillShowcase('新品', '');
    await click(page, '#visitor-showcase-save');
    await expectClientError('栏目二名称需为 1 到 20 个字符，且不能包含控制字符。');

    await fillShowcase('新品', '   ');
    await click(page, '#visitor-showcase-save');
    await expectClientError('栏目二名称需为 1 到 20 个字符，且不能包含控制字符。');

    await fillShowcase('一二三四五六七八九十一二三四五六七八九十一', '热销');
    await click(page, '#visitor-showcase-save');
    await expectClientError('栏目一名称需为 1 到 20 个字符，且不能包含控制字符。');
    check('overlong name remains in the input without saving', await page.evaluate(() =>
      document.querySelector('#visitor-showcase-new').value.length === 21), true);

    await fillShowcase('新\u0001款', '热销');
    await click(page, '#visitor-showcase-save');
    await expectClientError('栏目一名称需为 1 到 20 个字符，且不能包含控制字符。');
    check('control character remains in the input without saving', await page.evaluate(() =>
      document.querySelector('#visitor-showcase-new').value === '新\u0001款'), true);

    await fillShowcase('New', 'new');
    await click(page, '#visitor-showcase-save');
    await expectClientError('两个栏目名称不能相同。');
    check('ascii case-insensitive duplicate keeps both values', await page.evaluate(() =>
      document.querySelector('#visitor-showcase-new').value === 'New' && document.querySelector('#visitor-showcase-hot').value === 'new'), true);

    await fillShowcase('热卖', '热卖');
    await click(page, '#visitor-showcase-save');
    await expectClientError('两个栏目名称不能相同。');
    check('validation sent no PUT and kept dialog open', {
      writes: showcaseWrites(),
      open: await page.evaluate(() => document.querySelector('#visitor-showcase-dialog').open),
      api: await adminColumns(),
    }, { writes: 0, open: true, api: { columns: DEFAULT_COLUMNS } });

    // Real save trims names and closes the drawer with a success message.
    await fillShowcase('  新品  ', ' 热卖 ');
    await capture('admin-showcase-filled-1440.png', 1440);
    await capture('admin-showcase-filled-390.png', 390);
    await page.setViewport(1440, 900);
    await click(page, '#visitor-showcase-save');
    await page.waitFor("!document.querySelector('#visitor-showcase-dialog').open && document.querySelector('#admin-status').textContent === '访客端展示栏目设置已保存。'");
    check('successful save closes drawer and announces result', await page.evaluate(() => ({
      open: document.querySelector('#visitor-showcase-dialog').open,
      statusHidden: document.querySelector('#admin-status').hidden,
      statusText: document.querySelector('#admin-status').textContent,
      statusError: document.querySelector('#admin-status').classList.contains('error'),
    })), { open: false, statusHidden: false, statusText: '访客端展示栏目设置已保存。', statusError: false });
    check('save put response and stored columns', {
      writes: showcaseWrites(),
      lastPutStatus: responses.filter(response => response.path === SHOWCASE && response.method === 'PUT').at(-1)?.status,
      api: await adminColumns(),
    }, { writes: 1, lastPutStatus: 200, api: { columns: SAVED_COLUMNS } });

    // /m reads the new global names on the next request without restart.
    mobilePage = await browser.newPage();
    await observe(mobilePage, 'mobile');
    await mobilePage.setViewport(390, 844);
    await mobilePage.navigate(service.url + '/m/');
    await mobilePage.waitFor("Boolean(document.querySelector('#login-form'))");
    await fill(mobilePage, '#login-phone', MOBILE_PHONE);
    await fill(mobilePage, '#login-password', MOBILE_PASSWORD);
    await mobilePage.evaluate("document.querySelector('.login-submit').click()");
    await mobilePage.waitFor("Boolean(document.querySelector('[data-nav=\"card\"]'))", 15000);
    await mobilePage.evaluate("document.querySelector('[data-nav=\"card\"]').click()");
    await mobilePage.waitFor("Boolean(document.querySelector('[data-card-rule=\"showcase\"]'))", 15000);
    await mobilePage.evaluate("document.querySelector('[data-card-rule=\"showcase\"]').click()");
    await mobilePage.waitFor("Boolean(document.querySelector('.dialog')) && document.querySelector('.dialog').innerText.includes('新品') && document.querySelector('.dialog').innerText.includes('热卖')", 15000);
    const mobileCard = await mobilePage.evaluate("fetch('/api/mobile/card').then(response => response.json())");
    check('mobile workbench reads updated column names immediately', mobileCard.tags.map(tag => tag.name), ['新品', '热卖']);
    check('mobile showcase drawer renders updated column names immediately', await mobilePage.evaluate(() =>
      document.querySelector('.dialog').innerText.includes('新品') && document.querySelector('.dialog').innerText.includes('热卖')), true);

    // /c reads the new global names on page load.
    visitorPage = await browser.newPage();
    await observe(visitorPage, 'visitor');
    await visitorPage.setViewport(390, 844);
    await visitorPage.navigate(service.url + '/c/' + encodeURIComponent(mobileCard.slug));
    await visitorPage.waitFor("Boolean(document.querySelector('.visitor-tab[data-tab=\"products\"]'))", 15000);
    await visitorPage.evaluate("document.querySelector('.visitor-tab[data-tab=\"products\"]').click()");
    await visitorPage.waitFor("document.querySelectorAll('.tag-tab .tag-name').length >= 2", 15000);
    const visitorTabNames = await visitorPage.evaluate("[...document.querySelectorAll('.tag-tab .tag-name')].map(element => element.textContent.trim())");
    check('visitor H5 page renders updated column names immediately', visitorTabNames, ['新品', '热卖']);
    const overview = await visitorPage.evaluate(`fetch('/api/visitor/cards/${encodeURIComponent(mobileCard.slug)}/overview').then(response => response.json())`);
    check('visitor overview API returns updated column names immediately', overview.tags.map(tag => tag.name), ['新品', '热卖']);
    await visitorPage.screenshot(join(output, 'visitor-showcase-c-390.png'));
    screenshots.push({ screenshot: 'visitor-showcase-c-390.png' });

    // Reopening shows the persisted names.
    await click(page, '#open-visitor-showcase');
    await page.waitFor(showcaseReady);
    check('reopened drawer shows persisted trimmed names', await page.evaluate(() => ({
      values: ['#visitor-showcase-new', '#visitor-showcase-hot'].map(selector => document.querySelector(selector).value),
      status: document.querySelector('#visitor-showcase-status').textContent,
    })), { values: ['新品', '热卖'], status: '' });

    // Session expiry during save closes the drawer, returns to login and never replays the write.
    await fillShowcase('草稿不保存', '也不保存');
    await page.evaluate(() => {
      window.showcaseExpiryEvents = 0;
      document.addEventListener('admin-session-expired', () => window.showcaseExpiryEvents++);
    });
    const writesBeforeExpiry = showcaseWrites();
    clock += 60_000;
    await click(page, '#visitor-showcase-save');
    await page.waitFor(loginReady);
    await page.waitFor("!document.querySelector('#visitor-showcase-dialog').open && document.querySelector('#visitor-showcase-new').value === ''");
    check('expired save clears drawer and returns to administrator login', await page.evaluate(() => ({
      bridgeEvents: window.showcaseExpiryEvents,
      navHidden: document.querySelector('#admin-nav').hidden,
      adminHidden: document.querySelector('#admin-view').hidden,
      dialogOpen: document.querySelector('#visitor-showcase-dialog').open,
      values: ['#visitor-showcase-new', '#visitor-showcase-hot'].map(selector => document.querySelector(selector).value),
      status: document.querySelector('#visitor-showcase-status').textContent,
      saveText: document.querySelector('#visitor-showcase-save').textContent,
    })), { bridgeEvents: 1, navHidden: true, adminHidden: true, dialogOpen: false,
      values: ['', ''], status: '', saveText: '保存' });
    check('expired PUT returned 401 exactly once', {
      lastPutStatus: responses.filter(response => response.path === SHOWCASE && response.method === 'PUT').at(-1)?.status,
      writes: showcaseWrites(),
    }, { lastPutStatus: 401, writes: writesBeforeExpiry + 1 });

    await fill(page, '#admin-account', FIXTURE_ADMIN_USERNAME);
    await fill(page, '#admin-password', FIXTURE_ADMIN_PASSWORD);
    await click(page, '#login-submit');
    await page.waitFor(dashboardReady);
    check('re-login never replays the unauthorized write and keeps saved values', {
      writes: showcaseWrites(),
      api: await adminColumns(),
    }, { writes: writesBeforeExpiry + 1, api: { columns: SAVED_COLUMNS } });
    await click(page, '#open-visitor-showcase');
    await page.waitFor(showcaseReady);
    check('after re-login the drawer shows last saved values, not the expired draft', await page.evaluate(() =>
      ['#visitor-showcase-new', '#visitor-showcase-hot'].map(selector => document.querySelector(selector).value)), ['新品', '热卖']);
    await click(page, '#visitor-showcase-dialog [data-showcase-close]');
    await page.waitFor("!document.querySelector('#visitor-showcase-dialog').open");

    check('no browser exceptions across isolated pages', {
      admin: page.exceptions, mobile: mobilePage.exceptions, visitor: visitorPage.exceptions,
    }, { admin: [], mobile: [], visitor: [] });
    const unexpectedNetworkErrors = networkErrors.filter(entry =>
      !/status of 401/.test(entry) && !/favicon\.ico/.test(entry));
    const expectedAuthNetwork401 = networkErrors.filter(entry =>
      /status of 401.*\/api\/(admin\/auth\/session|mobile\/auth\/session|admin\/visitor-showcase)/.test(entry)).length;
    check('no console errors or unexpected network errors', {
      consoleErrors, unexpectedNetworkErrors, expectedAuthNetwork401,
    }, { consoleErrors: [], unexpectedNetworkErrors: [], expectedAuthNetwork401: 3 });
  } finally {
    await browser?.close();
    await service?.close();
    await rm(directory, { recursive: true, force: true });
    await writeFile(join(output, 'visitor-showcase-browser-results.json'), JSON.stringify({
      checks, screenshots, responses, consoleErrors, networkErrors,
      exceptions: { admin: page?.exceptions ?? [], mobile: mobilePage?.exceptions ?? [], visitor: visitorPage?.exceptions ?? [] },
      method: 'Real served admin/mobile/visitor pages, temporary SQLite, fake clock and fresh headless browser; no existing service, browser or external transport',
    }, null, 2) + '\n');
  }
});
