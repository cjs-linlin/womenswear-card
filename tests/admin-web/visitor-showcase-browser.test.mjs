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

const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');
const DEFAULT_COLUMNS = [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }];
const SAVED_COLUMNS = [{ id: 'new', name: '新品' }, { id: 'hot', name: '热卖' }];
const ACCOUNT_COLUMN_HINT = '仅对当前账号生效；访客端与商家预览显示此名称，商家端不可修改。';
const FIRST_NAME_MESSAGE = '栏目一名称需为 1 到 20 个字符，且不能包含控制字符。';
const DUPLICATE_MESSAGE = '两个栏目名称不能相同。';
const showcasePath = merchantId => `/api/admin/merchants/${encodeURIComponent(merchantId)}/visitor-showcase`;
const configPath = merchantId => `/api/admin/merchants/${encodeURIComponent(merchantId)}/config`;

test('admin manages per-account visitor showcase columns inside account config with validation, immediate public reads and session recovery', { timeout: 180000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'visitor-showcase-web-'));
  const filename = join(directory, 'test.sqlite');
  const output = fileURLToPath(new URL('../evidence/visitor-showcase-admin/', import.meta.url));
  await mkdir(output, { recursive: true });
  let clock = Date.parse('2026-12-17T02:00:00.000Z');
  const now = () => clock;
  let service, browser, adminPage, mobileA, mobileB, visitorA, visitorB, merchantA, merchantB;
  const checks = [], screenshots = [], responses = [], consoleErrors = [], networkErrors = [];
  const requestMap = new Map();
  const forbidden = async () => { throw new Error('External transport forbidden'); };
  const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); checks.push(name); };
  const loginReady = "!document.querySelector('#login-view').hidden && !document.querySelector('#login-fields').hidden && !document.querySelector('#login-submit').disabled";
  const dashboardReady = "!document.querySelector('#admin-view').hidden && !document.querySelector('#refresh-merchants').disabled";
  const configReady = "document.querySelector('#config-dialog').open && !document.querySelector('#config-fields').disabled && !document.querySelector('#config-fields').hidden";

  const configPatches = merchantId => (adminPage?.requests ?? []).filter(request => request.path === configPath(merchantId) && request.method === 'PATCH').length;
  const showcaseWrites = merchantId => (adminPage?.requests ?? []).filter(request => request.path === showcasePath(merchantId) && request.method === 'PUT').length;
  const showcasePutStatus = merchantId => responses.filter(response => response.path === showcasePath(merchantId) && response.method === 'PUT').at(-1)?.status;
  const configPatchStatus = merchantId => responses.filter(response => response.path === configPath(merchantId) && response.method === 'PATCH').at(-1)?.status;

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
      const panel = input.closest('[data-config-panel]');
      if (panel?.hidden) document.querySelector('#config-tab-' + panel.dataset.configPanel)?.click();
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
  const idle = () => adminPage.waitFor("!document.querySelector('#refresh-merchants').disabled");
  const columnValues = () => adminPage.evaluate("['#config-visitor-column-new','#config-visitor-column-hot'].map(selector => document.querySelector(selector).value)");
  const columnValidity = () => adminPage.evaluate(`(() => {
    const inputs = ['#config-visitor-column-new', '#config-visitor-column-hot'].map(selector => document.querySelector(selector));
    return {
      values: inputs.map(input => input.value),
      valid: inputs.map(input => input.validity.valid),
      messages: inputs.map(input => input.validationMessage),
      ariaInvalid: inputs.map(input => input.getAttribute('aria-invalid')),
    };
  })()`);
  async function adminColumns(merchantId) {
    return adminPage.evaluate(`fetch(${JSON.stringify(showcasePath(merchantId))}).then(response => response.json())`);
  }
  async function openConfig(account) {
    await click(adminPage, '#merchant-config-' + account.id);
    try {
      await adminPage.waitFor(configReady);
    } catch (error) {
      console.log('Config diagnostic:', await adminPage.evaluate(() => ({
        open: document.querySelector('#config-dialog').open,
        disabled: document.querySelector('#config-fields').disabled,
        hidden: document.querySelector('#config-fields').hidden,
        message: document.querySelector('#config-status').textContent,
        pending: document.querySelector('#refresh-merchants').disabled,
      })));
      throw error;
    }
    await settle(adminPage);
    await click(adminPage, '#config-tab-2');
    await adminPage.waitFor("!document.querySelector('#config-panel-2').hidden");
  }
  async function closeConfig() {
    await click(adminPage, '#config-dialog .config-heading [data-close="config-dialog"]');
    await adminPage.waitFor("!document.querySelector('#config-dialog').open");
    await idle();
  }
  async function captureAdmin(name, width) {
    await adminPage.setViewport(width, 900);
    await settle(adminPage);
    if (await adminPage.evaluate("Boolean(document.querySelector('#config-dialog').open && document.querySelector('#config-visitor-columns'))")) {
      await adminPage.evaluate("document.querySelector('#config-visitor-columns').scrollIntoView({ block: 'nearest', inline: 'nearest' })");
    }
    const layout = await adminPage.evaluate(() => {
      const dialog = document.querySelector('#config-dialog');
      const box = dialog.open ? dialog.getBoundingClientRect() : null;
      const block = document.querySelector('#config-visitor-columns');
      const blockBox = block ? block.getBoundingClientRect() : null;
      const inputs = ['#config-visitor-column-new', '#config-visitor-column-hot'].map(selector => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: rect.width };
      });
      return {
        width: innerWidth, documentWidth: document.documentElement.scrollWidth,
        dialog: box && { left: box.left, right: box.right, top: box.top, bottom: box.bottom,
          clientWidth: dialog.clientWidth, scrollWidth: dialog.scrollWidth },
        block: blockBox && { left: blockBox.left, right: blockBox.right,
          clientWidth: block.clientWidth, scrollWidth: block.scrollWidth },
        inputs,
      };
    });
    assert.ok(layout.documentWidth <= width + 1, name + ': horizontal overflow ' + JSON.stringify(layout));
    if (layout.dialog) {
      assert.ok(layout.dialog.left >= -1 && layout.dialog.right <= width + 1, name + ': drawer overflow ' + JSON.stringify(layout));
      assert.ok(layout.dialog.top >= -1 && layout.dialog.bottom <= 901, name + ': drawer height ' + JSON.stringify(layout));
      assert.ok(layout.dialog.scrollWidth <= layout.dialog.clientWidth + 1, name + ': inner overflow ' + JSON.stringify(layout));
    }
    if (layout.block) {
      assert.ok(layout.block.left >= -1 && layout.block.right <= width + 1, name + ': visitor columns block overflow ' + JSON.stringify(layout));
      assert.ok(layout.block.scrollWidth <= layout.block.clientWidth + 1, name + ': visitor columns inner overflow ' + JSON.stringify(layout));
    }
    for (const input of layout.inputs) assert.ok(input.width > 0 && input.left >= -1 && input.right <= width + 1, name + ': input outside viewport ' + JSON.stringify(layout));
    await adminPage.screenshot(join(output, name));
    screenshots.push({ screenshot: name, ...layout });
  }
  async function loginMobile(target, phone, password) {
    await target.navigate(service.url + '/m/');
    await target.waitFor("Boolean(document.querySelector('#login-form'))", 15000);
    await fill(target, '#login-phone', phone);
    await fill(target, '#login-password', password);
    await target.evaluate("document.querySelector('.login-submit').click()");
    await target.waitFor("Boolean(document.querySelector('[data-nav=\"card\"]'))", 15000);
  }
  async function mobilePreviewColumns(target) {
    await target.evaluate("document.querySelector('[data-nav=\"products\"]').click()");
    await target.waitFor("Boolean(document.querySelector('[data-action=\"visitor-preview\"][data-preview-screen=\"products\"]'))", 15000);
    await target.evaluate("document.querySelector('[data-action=\"visitor-preview\"][data-preview-screen=\"products\"]').click()");
    await target.waitFor("document.querySelectorAll('#visitor-preview-root [data-vp-column]').length >= 2", 15000);
    return target.evaluate("[...document.querySelectorAll('#visitor-preview-root [data-vp-column]')].map(element => element.textContent.trim())");
  }
  async function closeMobilePreview(target) {
    await target.evaluate("document.querySelector('#visitor-preview-root [data-vp-close]')?.click()");
    await target.waitFor("document.querySelector('#visitor-preview-root')?.innerHTML === ''", 5000);
  }
  async function mobileShowcaseColumns(target) {
    await target.evaluate("document.querySelector('[data-nav=\"card\"]').click()");
    await target.waitFor("Boolean(document.querySelector('[data-card-rule=\"showcase\"]'))", 15000);
    await target.evaluate("document.querySelector('[data-card-rule=\"showcase\"]').click()");
    await target.waitFor("document.querySelectorAll('.dialog .showcase-column-inner').length >= 2", 15000);
    return target.evaluate("[...document.querySelectorAll('.dialog .showcase-column-inner')].map(element => element.textContent.replace(/（.*$/, '').trim())");
  }
  async function visitorTags(target, slug, refreshToken = '') {
    const url = service.url + '/c/' + encodeURIComponent(slug) + (refreshToken ? '?refresh=' + encodeURIComponent(refreshToken) : '');
    await target.navigate(url);
    await target.waitFor("Boolean(document.querySelector('.visitor-tab[data-tab=\"products\"]'))", 15000);
    await target.evaluate("document.querySelector('.visitor-tab[data-tab=\"products\"]').click()");
    await target.waitFor("document.querySelectorAll('.tag-tab .tag-name').length >= 2", 15000);
    return target.evaluate("[...document.querySelectorAll('.tag-tab .tag-name')].map(element => element.textContent.trim())");
  }

  try {
    const seed = openLocalMerchantStore(filename, { authMode: 'development', platformContactDefaults: {}, now });
    try {
      const seedAccount = async (name, phone, password, wechatId) => {
        const merchant = seed.createMerchant(name);
        await seed.setMobileCredentials(merchant.id, { phone, password });
        const media = seed.uploadMedia(merchant.id, { kind: 'image', bytes: PHOTO });
        seed.saveProfile(merchant.id, { name, description: '合成简介', intro: { enabled: true, mediaIds: [media.id] } });
        seed.saveContact(merchant.id, { schemaVersion: 2, name: '合成联系人', phone: '13800000000', address: '合成地址',
          wechatId, qrMediaId: media.id });
        const category = seed.saveTerm(merchant.id, 'categories', null, '合成分类');
        seed.saveProduct(merchant.id, null, { name: '合成款式', sku: 'SHOW-1', description: '说明',
          categoryId: category.id, mediaIds: [media.id], tagIds: [] });
        return merchant;
      };
      merchantA = await seedAccount('合成展示栏目商家A', '13800000001', 'Synthetic-showcase-A-2026!', 'wx-synthetic-showcase-a');
      merchantB = await seedAccount('合成展示栏目商家B', '13800000002', 'Synthetic-showcase-B-2026!', 'wx-synthetic-showcase-b');
    } finally { seed.close(); }

    const base = adminTestOptions('visitor-showcase-browser-' + randomUUID());
    service = await startLocalMerchantServer({
      ...base, adminConfiguration: { ...base.adminConfiguration, sessionTtlMs: 60_000 },
      authMode: 'development', filename, port: 0, now,
      platformContactDefaults: {}, sendNotification: forbidden, wecomFetch: forbidden, wechatFetch: forbidden,
    });
    assert.notEqual(new URL(service.url).port, '8787');

    browser = await launchHeadlessBrowser({ width: 1440, height: 900 });
    adminPage = await browser.newPage();
    await observe(adminPage, 'admin');
    adminPage.socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data));
      if (message.method === 'Network.requestWillBeSent') {
        requestMap.set(message.params.requestId, { path: new URL(message.params.request.url).pathname, method: message.params.request.method });
      } else if (message.method === 'Network.responseReceived') {
        const request = requestMap.get(message.params.requestId);
        if (request?.path.startsWith('/api/')) responses.push({ ...request, status: message.params.response.status });
      }
    });

    await adminPage.navigate(service.url + '/admin/');
    await adminPage.waitFor(loginReady);
    check('global visitor showcase entry and dialog are absent before admin login', await adminPage.evaluate(() =>
      document.querySelector('#admin-nav').hidden && !document.querySelector('#open-visitor-showcase') && !document.querySelector('#visitor-showcase-dialog')), true);
    await fill(adminPage, '#admin-account', FIXTURE_ADMIN_USERNAME);
    await fill(adminPage, '#admin-password', FIXTURE_ADMIN_PASSWORD);
    await click(adminPage, '#login-submit');
    await adminPage.waitFor(dashboardReady);
    await idle();
    check('logged-in admin top navigation has no global visitor showcase entry or dialog', await adminPage.evaluate(() => ({
      navHidden: document.querySelector('#admin-nav').hidden,
      entryExists: Boolean(document.querySelector('#open-visitor-showcase')),
      dialogExists: Boolean(document.querySelector('#visitor-showcase-dialog')),
      navLabels: [...document.querySelectorAll('#admin-nav .nav-item')].map(button => button.textContent.trim()),
    })), { navHidden: false, entryExists: false, dialogExists: false, navLabels: ['账号管理', '运行状态', '开通联系方式'] });

    await openConfig(merchantA);
    check('account config third tab contains visitor columns block with exact copy and defaults', await adminPage.evaluate(() => {
      const block = document.querySelector('#config-panel-2 #config-visitor-columns');
      const inputs = ['#config-visitor-column-new', '#config-visitor-column-hot'].map(selector => document.querySelector(selector));
      return {
        tabLabel: document.querySelector('#config-tab-2').textContent.trim(),
        panelIndex: block?.closest('[data-config-panel]')?.dataset.configPanel,
        heading: block?.querySelector('h3')?.textContent.trim(),
        notice: block?.querySelector('p')?.textContent.trim(),
        labels: [...block.querySelectorAll('label')].map(label => label.textContent.trim()),
        maxlengths: inputs.map(input => input.getAttribute('maxlength')),
        required: inputs.map(input => input.required),
        values: inputs.map(input => input.value),
        ariaInvalid: inputs.map(input => input.getAttribute('aria-invalid')),
      };
    }), { tabLabel: '展示与联系规则', panelIndex: '2', heading: '访客端展示栏目', notice: ACCOUNT_COLUMN_HINT,
      labels: ['栏目一名称', '栏目二名称'], maxlengths: ['20', '20'], required: [true, true],
      values: ['新款', '热销'], ariaInvalid: ['false', 'false'] });
    check('default columns are fetched from the per-account admin API', await adminColumns(merchantA.id), { columns: DEFAULT_COLUMNS });
    await captureAdmin('account-visitor-columns-default-1440.png', 1440);
    await captureAdmin('account-visitor-columns-default-390.png', 390);
    await adminPage.setViewport(1440, 900);
    await settle(adminPage);
    await fill(adminPage, '#config-visitor-column-new', '  新品  ');
    await fill(adminPage, '#config-visitor-column-hot', ' 热卖 ');
    await captureAdmin('account-visitor-columns-filled-1440.png', 1440);
    await captureAdmin('account-visitor-columns-filled-390.png', 390);
    await adminPage.setViewport(1440, 900);
    await settle(adminPage);

    // Client-side validation mirrors the server rules and blocks every write.
    const writesBeforeValidation = { config: configPatches(merchantA.id), showcase: showcaseWrites(merchantA.id) };
    const invalidCases = [
      { name: 'empty first name', newName: '', hotName: '热销', input: '#config-visitor-column-new', message: FIRST_NAME_MESSAGE },
      { name: 'whitespace-only first name', newName: '   ', hotName: '热销', input: '#config-visitor-column-new', message: FIRST_NAME_MESSAGE },
      { name: 'over-20-character first name', newName: '一二三四五六七八九十一二三四五六七八九十一', hotName: '热销', input: '#config-visitor-column-new', message: FIRST_NAME_MESSAGE },
      { name: 'control character in first name', newName: '新\u0001款', hotName: '热销', input: '#config-visitor-column-new', message: FIRST_NAME_MESSAGE },
      { name: 'ASCII case-insensitive duplicate', newName: 'New', hotName: 'new', input: '#config-visitor-column-hot', message: DUPLICATE_MESSAGE },
    ];
    for (const item of invalidCases) {
      await fill(adminPage, '#config-visitor-column-new', item.newName);
      await fill(adminPage, '#config-visitor-column-hot', item.hotName);
      await click(adminPage, '#config-save');
      await adminPage.waitFor("document.querySelector('#config-status').textContent === '请检查标记字段。'");
      const state = await adminPage.evaluate(`(() => {
        const input = document.querySelector(${JSON.stringify(item.input)});
        const status = document.querySelector('#config-status');
        return {
          message: input.validationMessage,
          invalid: input.getAttribute('aria-invalid'),
          valid: input.validity.valid,
          open: document.querySelector('#config-dialog').open,
          statusKind: status.dataset.kind,
          statusRole: status.getAttribute('role'),
        };
      })()`);
      check(item.name + ' is blocked by client validation with a clear message', state, {
        message: item.message, invalid: 'true', valid: false, open: true, statusKind: 'error', statusRole: 'alert',
      });
      check(item.name + ' keeps the draft values in the form', await columnValues(), [item.newName, item.hotName]);
    }
    await captureAdmin('account-visitor-columns-invalid-1440.png', 1440);
    await new Promise(resolveWait => setTimeout(resolveWait, 120));
    check('client validation sent no config or visitor showcase write', {
      configWrites: configPatches(merchantA.id) - writesBeforeValidation.config,
      showcaseWrites: showcaseWrites(merchantA.id) - writesBeforeValidation.showcase,
      open: await adminPage.evaluate("document.querySelector('#config-dialog').open"),
      api: await adminColumns(merchantA.id),
    }, { configWrites: 0, showcaseWrites: 0, open: true, api: { columns: DEFAULT_COLUMNS } });

    await fill(adminPage, '#config-visitor-column-hot', '热销');
    check('editing clears custom validation messages in real time', await columnValidity(), {
      values: ['New', '热销'], valid: [true, true], messages: ['', ''], ariaInvalid: ['false', 'false'],
    });

    await fill(adminPage, '#config-visitor-column-new', '  新品  ');
    await fill(adminPage, '#config-visitor-column-hot', ' 热卖 ');
    await click(adminPage, '#config-save');
    await adminPage.waitFor("!document.querySelector('#config-dialog').open && document.querySelector('#admin-status').textContent === '已保存 合成展示栏目商家A 的配置。'");
    await idle();
    check('successful account config save closes the drawer and announces result', await adminPage.evaluate(() => {
      const status = document.querySelector('#admin-status');
      return {
        open: document.querySelector('#config-dialog').open,
        statusHidden: status.hidden,
        statusText: status.textContent,
        statusKind: status.dataset.kind,
        statusRole: status.getAttribute('role'),
      };
    }), { open: false, statusHidden: false, statusText: '已保存 合成展示栏目商家A 的配置。', statusKind: '', statusRole: 'status' });
    check('save updates the UI with server-normalized trimmed column names', await columnValues(), ['新品', '热卖']);
    check('save sends one per-account showcase PUT and leaves account B untouched', {
      writes: showcaseWrites(merchantA.id),
      lastPutStatus: showcasePutStatus(merchantA.id),
      lastConfigPatchStatus: configPatchStatus(merchantA.id),
      accountA: await adminColumns(merchantA.id),
      accountB: await adminColumns(merchantB.id),
    }, { writes: 1, lastPutStatus: 200, lastConfigPatchStatus: 200,
      accountA: { columns: SAVED_COLUMNS }, accountB: { columns: DEFAULT_COLUMNS } });

    await openConfig(merchantA);
    check('reopened account A config loads persisted trimmed column names', await columnValues(), ['新品', '热卖']);
    await captureAdmin('account-visitor-columns-reopened-1440.png', 1440);
    await closeConfig();
    await openConfig(merchantB);
    check('switching to account B loads its own default column names', await columnValues(), ['新款', '热销']);
    await closeConfig();

    // Account A's mobile workbench, visitor preview and public /c reflect its names.
    mobileA = await browser.newPage();
    await observe(mobileA, 'mobile-a');
    await mobileA.setViewport(390, 844);
    await loginMobile(mobileA, '13800000001', 'Synthetic-showcase-A-2026!');
    const mobileALayout = await mobileA.evaluate("({ width: innerWidth, documentWidth: document.documentElement.scrollWidth })");
    check('mobile A workbench has no horizontal overflow at 390', mobileALayout.documentWidth <= mobileALayout.width + 1, true);
    check('mobile A visitor preview shows account column names', await mobilePreviewColumns(mobileA), ['新品', '热卖']);
    const previewALayout = await mobileA.evaluate("({ width: innerWidth, documentWidth: document.documentElement.scrollWidth })");
    check('mobile A visitor preview has no horizontal overflow at 390', previewALayout.documentWidth <= previewALayout.width + 1, true);
    await mobileA.screenshot(join(output, 'mobile-preview-a-390.png'));
    screenshots.push({ screenshot: 'mobile-preview-a-390.png', ...previewALayout });
    await closeMobilePreview(mobileA);
    check('mobile A showcase drawer shows account column names', await mobileShowcaseColumns(mobileA), ['新品', '热卖']);
    await mobileA.screenshot(join(output, 'mobile-showcase-a-390.png'));
    screenshots.push({ screenshot: 'mobile-showcase-a-390.png' });
    const mobileCardA = await mobileA.evaluate("fetch('/api/mobile/card').then(response => response.json())");
    check('mobile A card API returns account column names', mobileCardA.tags.map(tag => tag.name), ['新品', '热卖']);

    check('mobile logout clears account A session for account B login', await mobileA.evaluate(
      "fetch('/api/mobile/auth/logout', { method: 'POST', headers: { Origin: location.origin } }).then(response => response.status)"), 204);
    mobileB = await browser.newPage();
    await observe(mobileB, 'mobile-b');
    await mobileB.setViewport(390, 844);
    await loginMobile(mobileB, '13800000002', 'Synthetic-showcase-B-2026!');
    check('mobile B visitor preview keeps default column names', await mobilePreviewColumns(mobileB), ['新款', '热销']);
    await closeMobilePreview(mobileB);
    check('mobile B showcase drawer keeps default column names', await mobileShowcaseColumns(mobileB), ['新款', '热销']);
    await mobileB.screenshot(join(output, 'mobile-showcase-b-390.png'));
    screenshots.push({ screenshot: 'mobile-showcase-b-390.png' });
    const mobileCardB = await mobileB.evaluate("fetch('/api/mobile/card').then(response => response.json())");
    check('mobile B card API keeps default column names', mobileCardB.tags.map(tag => tag.name), ['新款', '热销']);

    visitorA = await browser.newPage();
    await observe(visitorA, 'visitor-a');
    await visitorA.setViewport(390, 844);
    check('visitor A page renders account column names', await visitorTags(visitorA, mobileCardA.slug), ['新品', '热卖']);
    const overviewPathA = '/api/visitor/cards/' + encodeURIComponent(mobileCardA.slug) + '/overview';
    const overviewA = await visitorA.evaluate(`fetch(${JSON.stringify(overviewPathA)}).then(response => response.json())`);
    check('visitor A overview API returns account column names', overviewA.tags.map(tag => tag.name), ['新品', '热卖']);
    const visitorALayout = await visitorA.evaluate("({ width: innerWidth, documentWidth: document.documentElement.scrollWidth })");
    check('visitor A page has no horizontal overflow at 390', visitorALayout.documentWidth <= visitorALayout.width + 1, true);
    await visitorA.screenshot(join(output, 'visitor-showcase-a-c-390.png'));
    screenshots.push({ screenshot: 'visitor-showcase-a-c-390.png', ...visitorALayout });

    visitorB = await browser.newPage();
    await observe(visitorB, 'visitor-b');
    await visitorB.setViewport(390, 844);
    check('visitor B page keeps default column names', await visitorTags(visitorB, mobileCardB.slug), ['新款', '热销']);
    const overviewPathB = '/api/visitor/cards/' + encodeURIComponent(mobileCardB.slug) + '/overview';
    const overviewB = await visitorB.evaluate(`fetch(${JSON.stringify(overviewPathB)}).then(response => response.json())`);
    check('visitor B overview API keeps default column names', overviewB.tags.map(tag => tag.name), ['新款', '热销']);
    const visitorBLayout = await visitorB.evaluate("({ width: innerWidth, documentWidth: document.documentElement.scrollWidth })");
    check('visitor B page has no horizontal overflow at 390', visitorBLayout.documentWidth <= visitorBLayout.width + 1, true);
    await visitorB.screenshot(join(output, 'visitor-showcase-b-c-390.png'));
    screenshots.push({ screenshot: 'visitor-showcase-b-c-390.png', ...visitorBLayout });

    // Scene switching and restore-default both return to 新款 / 热销.
    await openConfig(merchantA);
    check('account A still loads saved custom columns before scene changes', await columnValues(), ['新品', '热卖']);
    const showcaseWritesBeforeScene = showcaseWrites(merchantA.id);
    await adminPage.evaluate(`(() => {
      const select = document.querySelector('#config-scene-type');
      select.value = 'personal';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await adminPage.waitFor("!document.querySelector('#config-scene-confirm').hidden || (document.querySelector('#config-visitor-column-new').value === '新款' && document.querySelector('#config-visitor-column-hot').value === '热销')");
    if (!(await adminPage.evaluate("document.querySelector('#config-scene-confirm').hidden"))) {
      await click(adminPage, '#config-switch-scene');
      await adminPage.waitFor("document.querySelector('#config-scene-confirm').hidden");
    }
    await adminPage.waitFor("document.querySelector('#config-visitor-column-new').value === '新款' && document.querySelector('#config-visitor-column-hot').value === '热销'");
    check('switching scene resets visitor columns to defaults and clears validation state', await columnValidity(), {
      values: ['新款', '热销'], valid: [true, true], messages: ['', ''], ariaInvalid: ['false', 'false'],
    });
    await closeConfig();
    check('cancelled scene switch did not persist column changes', {
      writes: showcaseWrites(merchantA.id) - showcaseWritesBeforeScene,
      api: await adminColumns(merchantA.id),
    }, { writes: 0, api: { columns: SAVED_COLUMNS } });

    await openConfig(merchantA);
    check('reopening after cancelled scene switch loads persisted custom columns', await columnValues(), ['新品', '热卖']);

    // Session expiry during save returns to login and never replays the draft write.
    await fill(adminPage, '#config-visitor-column-new', '草稿不保存');
    await fill(adminPage, '#config-visitor-column-hot', '也不保存');
    const showcaseWritesBeforeExpiry = showcaseWrites(merchantA.id);
    const configPatchesBeforeExpiry = configPatches(merchantA.id);
    clock += 60_000;
    await click(adminPage, '#config-save');
    await adminPage.waitFor(loginReady);
    await adminPage.waitFor("!document.querySelector('#config-dialog').open");
    check('expired save returns to administrator login and closes config dialog', await adminPage.evaluate(() => ({
      navHidden: document.querySelector('#admin-nav').hidden,
      adminHidden: document.querySelector('#admin-view').hidden,
      dialogOpen: document.querySelector('#config-dialog').open,
      loginStatus: document.querySelector('#login-status').textContent,
    })), { navHidden: true, adminHidden: true, dialogOpen: false, loginStatus: '登录已过期，请重新登录。' });
    check('expired save stops at unauthorized config PATCH without sending showcase PUT', {
      configPatches: configPatches(merchantA.id) - configPatchesBeforeExpiry,
      lastConfigPatchStatus: configPatchStatus(merchantA.id),
      showcaseWrites: showcaseWrites(merchantA.id) - showcaseWritesBeforeExpiry,
    }, { configPatches: 1, lastConfigPatchStatus: 401, showcaseWrites: 0 });

    await fill(adminPage, '#admin-account', FIXTURE_ADMIN_USERNAME);
    await fill(adminPage, '#admin-password', FIXTURE_ADMIN_PASSWORD);
    await click(adminPage, '#login-submit');
    await adminPage.waitFor(dashboardReady);
    await idle();
    check('re-login never replays the expired save and keeps saved account columns', {
      configPatches: configPatches(merchantA.id) - configPatchesBeforeExpiry,
      showcaseWrites: showcaseWrites(merchantA.id) - showcaseWritesBeforeExpiry,
      api: await adminColumns(merchantA.id),
    }, { configPatches: 1, showcaseWrites: 0, api: { columns: SAVED_COLUMNS } });
    await openConfig(merchantA);
    check('after re-login account A config shows last saved columns, not the expired draft', await columnValues(), ['新品', '热卖']);

    await click(adminPage, '#config-reset');
    await adminPage.waitFor("document.querySelector('#config-visitor-column-new').value === '新款' && document.querySelector('#config-visitor-column-hot').value === '热销'");
    check('restore-default button resets visitor columns and clears validation state', await columnValidity(), {
      values: ['新款', '热销'], valid: [true, true], messages: ['', ''], ariaInvalid: ['false', 'false'],
    });
    const showcaseWritesBeforeReset = showcaseWrites(merchantA.id);
    await click(adminPage, '#config-save');
    await adminPage.waitFor("!document.querySelector('#config-dialog').open && document.querySelector('#admin-status').textContent === '已保存 合成展示栏目商家A 的配置。'");
    await idle();
    check('reset save persists default columns and notifies success', {
      writes: showcaseWrites(merchantA.id) - showcaseWritesBeforeReset,
      lastPutStatus: showcasePutStatus(merchantA.id),
      api: await adminColumns(merchantA.id),
    }, { writes: 1, lastPutStatus: 200, api: { columns: DEFAULT_COLUMNS } });
    check('visitor A page shows default column names after reset save', await visitorTags(visitorA, mobileCardA.slug, 'reset'), ['新款', '热销']);
    const overviewAfterReset = await visitorA.evaluate(`fetch(${JSON.stringify(overviewPathA)}).then(response => response.json())`);
    check('visitor A overview API shows default column names after reset save', overviewAfterReset.tags.map(tag => tag.name), ['新款', '热销']);

    const pageExceptions = {
      admin: adminPage.exceptions, mobileA: mobileA.exceptions, mobileB: mobileB.exceptions,
      visitorA: visitorA.exceptions, visitorB: visitorB.exceptions,
    };
    check('no browser exceptions across isolated pages', pageExceptions, { admin: [], mobileA: [], mobileB: [], visitorA: [], visitorB: [] });
    const expected401Patterns = [
      /status of 401.*\/api\/admin\/auth\/session/,
      /status of 401.*\/api\/mobile\/auth\/session/,
      /status of 401.*\/api\/admin\/merchants\/[^/\s\[\]]+\/config/,
    ];
    const unexpectedNetworkErrors = networkErrors.filter(entry => !/favicon\.ico/.test(entry) && !expected401Patterns.some(pattern => pattern.test(entry)));
    const expectedAuthNetwork401 = networkErrors.filter(entry => !/favicon\.ico/.test(entry) && expected401Patterns.some(pattern => pattern.test(entry)));
    check('no console errors or unexpected network errors', { consoleErrors, unexpectedNetworkErrors }, { consoleErrors: [], unexpectedNetworkErrors: [] });
    check('authentication 401 responses covered only expected session checks and expired save',
      expected401Patterns.map(pattern => expectedAuthNetwork401.some(entry => pattern.test(entry))), [true, true, true]);
  } finally {
    await browser?.close();
    await service?.close();
    await rm(directory, { recursive: true, force: true });
    await writeFile(join(output, 'visitor-showcase-browser-results.json'), JSON.stringify({
      checks, screenshots, responses, consoleErrors, networkErrors,
      exceptions: {
        admin: adminPage?.exceptions ?? [], mobileA: mobileA?.exceptions ?? [], mobileB: mobileB?.exceptions ?? [],
        visitorA: visitorA?.exceptions ?? [], visitorB: visitorB?.exceptions ?? [],
      },
      method: 'Real served admin/mobile/visitor pages, temporary SQLite with two accounts, fake clock and fresh headless browser; no existing service, browser or external transport',
    }, null, 2) + '\n');
  }
});
