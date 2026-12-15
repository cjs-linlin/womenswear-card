import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin, FIXTURE_ADMIN_USERNAME, FIXTURE_ADMIN_PASSWORD } from '../support/admin-fixture.mjs';
import { resolveUiConfig } from '../../src/server/local-ui-config.mjs';
import { launchHeadlessBrowser } from '../evidence/plain-card-20261128/visual-headless-helper.mjs';

// Real admin assets and APIs; only synthetic data in a fresh database and headless browser profile.
// Never attach to the user's browser or the existing service. Transport callbacks forbid external sends.
test('admin scene configuration works through real DOM controls and isolated HTTP endpoints', { timeout: 120000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'card-admin-scene-'));
  const filename = join(directory, 'test.sqlite');
  const output = fileURLToPath(new URL('../evidence/step8a-20261130/scene-regression/', import.meta.url));
  await mkdir(output, { recursive: true });
  const sourceHashes = Object.fromEntries(await Promise.all(['app.js', 'styles.css', 'index.html'].map(async file =>
    [file, createHash('sha256').update(await readFile(new URL('../../src/admin-web/' + file, import.meta.url))).digest('hex')])));
  const adminToken = randomBytes(32).toString('base64url');
  const checks = [], captures = [];
  let service, browser, page, inspector, externalCalls = 0, passed = false;
  const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); checks.push(name); };
  async function api(path, { method = 'GET', body } = {}) {
    const response = await fetchAsFixtureAdmin(service.url + path, { method,
      headers: { Authorization: 'Bearer ' + adminToken, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json();
    assert.ok(response.ok, `${method} ${path}: ${data.error?.code ?? ''}`);
    return data;
  }
  async function click(selector) {
    await settle();
    const point = await page.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element || element.disabled) throw new Error('Unavailable control: ' + ${JSON.stringify(selector)});
      const panel=element.closest('[data-config-panel]'); if(panel?.hidden) document.querySelector('#config-tab-'+panel.dataset.configPanel).click();
      element.scrollIntoView({block:'nearest',inline:'nearest'});
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height) throw new Error('Hidden control');
      return {x:box.x+box.width/2,y:box.y+box.height/2};
    })()`);
    await pointer(point.x, point.y);
  }
  async function pointer(x, y) {
    await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x, y });
    await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x, y });
  }
  async function fill(selector, value) {
    await page.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      const panel=element.closest('[data-config-panel]'); if(panel?.hidden) document.querySelector('#config-tab-'+panel.dataset.configPanel).click();
      element.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(element,${JSON.stringify(value)});
      element.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
  }
  async function select(selector, value) {
    await page.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      element.value=${JSON.stringify(value)}; element.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
  }
  const value = selector => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).value`);
  const idle = () => page.waitFor("!document.querySelector('#refresh-merchants').disabled");
  async function settle() { await page.evaluate('Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {})))'); }
  async function search(name) { await idle(); await fill('#merchant-search', name); }
  async function open(account) {
    await search(account.name);
    await click('#merchant-config-' + account.id);
    try { await page.waitFor("document.querySelector('#config-dialog').open && !document.querySelector('#config-fields').disabled"); } catch (error) {
      console.log('Drawer diagnostic:', await page.evaluate(() => ({
        open: document.querySelector('#config-dialog').open,
        disabled: document.querySelector('#config-fields').disabled,
        hidden: document.querySelector('#config-fields').hidden,
        message: document.querySelector('#config-status').textContent,
        pending: document.querySelector('#refresh-merchants').disabled,
        focused: document.activeElement.id,
      })));
      throw error;
    }
    await settle();
  }
  async function save() {
    await click('#config-save');
    await page.waitFor("!document.querySelector('#config-dialog').open");
    await idle();
  }
  async function capture(name, width) {
    await settle();
    const layout = await page.evaluate(() => {
      const dialog = document.querySelector('dialog[open]');
      const box = dialog?.getBoundingClientRect();
      return { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth,
        dialog: box && { left: box.left, right: box.right, top: box.top, bottom: box.bottom,
          clientWidth: dialog.clientWidth, scrollWidth: dialog.scrollWidth },
        footerButtons: [...document.querySelectorAll('#config-dialog[open] .config-footer-actions button')].map(button => {
          const rect = button.getBoundingClientRect(); return { text: button.innerText, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
        }),
      };
    });
    assert.ok(layout.documentWidth <= width + 1, name + ': page overflow');
    if (layout.dialog) {
      assert.ok(layout.dialog.left >= -1 && layout.dialog.right <= width + 1, name + ': drawer overflow');
      assert.ok(layout.dialog.top >= -1 && layout.dialog.bottom <= layout.height + 1, name + ': drawer height');
      assert.ok(layout.dialog.scrollWidth <= layout.dialog.clientWidth + 1, name + ': inner overflow');
      for (const button of layout.footerButtons) assert.ok(button.left >= -1 && button.right <= width + 1
        && button.top >= 0 && button.bottom <= layout.height + 1, name + ': footer button outside viewport');
    }
    const screenshot = `${name}-${width}.png`;
    await page.screenshot(join(output, screenshot)); captures.push({ screenshot, ...layout });
  }
  try {
    service = await startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development', filename, adminToken, port: 0,
      now: () => Date.parse('2026-11-29T00:00:00.000Z'),
      sendNotification: async () => { externalCalls += 1; throw new Error('External transport forbidden'); },
      wecomFetch: async () => { externalCalls += 1; throw new Error('External transport forbidden'); },
    });
    assert.notEqual(new URL(service.url).port, '8787');
    const create = body => api('/api/admin/merchants', { method: 'POST', body });
    const merchant = await create({ name: '商贸演示' });
    const personal = await create({ name: '个人作品演示', sceneType: 'personal', expireAt: '2036-12-01T01:02:03.004Z' });
    const expired = await create({ name: '到期演示', expireAt: '2026-01-01T00:00:00.000Z' });
    const disabled = await create({ name: '停用演示', sceneType: 'personal' });
    await api('/api/admin/merchants/' + disabled.id, { method: 'PATCH', body: { enabled: false } });
    for (let index = 1; index <= 15; index++) await create({ name: '示例账号 ' + String(index).padStart(2, '0') });
    inspector = new DatabaseSync(filename);
    browser = await launchHeadlessBrowser(); page = await browser.newPage();
    await page.navigate(service.url + '/admin/');
    await page.waitFor("!document.querySelector('#login-fields').hidden && !document.querySelector('#login-submit').disabled");
    await fill('#admin-account', FIXTURE_ADMIN_USERNAME);
    await fill('#admin-password', FIXTURE_ADMIN_PASSWORD);
    await click('#login-submit');
    await page.waitFor("document.querySelector('#login-view').hidden");
    await idle();
    check('seven list columns include actual media usage', await page.evaluate("[...document.querySelectorAll('#merchants thead th')].map(el=>el.textContent)"), ['名称', '微信绑定', '场景类型', '有效期', '媒体用量', '使用权限', '操作']);
    check('pagination uses ten rows per Pen', await page.evaluate("document.querySelectorAll('#merchant-rows tr').length"), 10);
    await click('#merchant-next'); check('next page works', await page.evaluate("document.querySelector('#merchant-range').textContent"), '11–19 / 19 个');
    await search(expired.name);
    check('expiry does not change enabled', await page.evaluate("[...document.querySelectorAll('#merchant-rows .status-label')].map(el=>el.textContent)"), ['已到期', '已开通']);
    check('legacy invite entry is hidden', await page.evaluate("document.querySelector('#merchant-rows [data-action=invite]') === null"), true);
    check('expired account can be configured', await page.evaluate("document.querySelector('#merchant-rows [data-action=config]').disabled"), false);
    await capture('expired-list', 1440);
    await search(merchant.name);
    check('merchant tag and permanent expiry', await page.evaluate("document.querySelector('#merchant-rows').innerText.includes('商贸版') && document.querySelector('#merchant-rows').innerText.includes('永久有效')"), true);
    check('row actions keep build/config/credentials/permission without invite or unbind', await page.evaluate("[...document.querySelectorAll('#merchant-rows [data-action]')].map(el=>el.dataset.action)"), ['build', 'config', 'mobile-login', 'permission']);
    check('credential action uses unified login credentials label', await page.evaluate("document.querySelector('#merchant-rows [data-action=mobile-login]').textContent"), '登录凭证');
    await search(disabled.name);
    check('disabled account also has no legacy invite entry', await page.evaluate("document.querySelector('#merchant-rows [data-action=invite]') === null"), true);
    await click('#merchant-permission-' + disabled.id); await click('#confirm-permissions'); await idle();
    check('existing permission action works', (await api('/api/admin/merchants/' + disabled.id)).enabled, true);

    await click('#create-merchant'); await settle();
    check('creation defaults to merchant', await page.evaluate("document.querySelector('#create-scene-options input:checked').value"), 'merchant');
    await click('#create-scene-options input[value=personal]'); await fill('#merchant-name', '新建个人演示');
    await fill('#merchant-expire-at', '2037-06-18'); await capture('create-personal', 1440);
    await click('#confirm-create'); await page.waitFor("!document.querySelector('#create-merchant-dialog').open"); await idle();
    const created = (await api('/api/admin/merchants')).find(row => row.name === '新建个人演示');
    check('personal creation scene', created.sceneType, 'personal');
    check('creation end of Beijing day', created.expireAt, '2037-06-18T15:59:59.999Z');
    await click('#create-merchant'); await fill('#merchant-name', '新建永久演示'); await click('#confirm-create');
    await page.waitFor("!document.querySelector('#create-merchant-dialog').open"); await idle();
    const permanent = (await api('/api/admin/merchants')).find(row => row.name === '新建永久演示');
    check('empty creation date is permanent', permanent.expireAt, null);
    check('new creation resets selected scene', permanent.sceneType, 'merchant');

    // Update after the list was fetched: opening must GET fresh detail rather than reuse the list row.
    await api('/api/admin/merchants/' + personal.id + '/config', { method: 'PATCH', body: { uiConfig: { tabs: { company: '最新工作室' } } } });
    await open(personal);
    check('fresh detail is fetched', await value('#config-tab-company'), '最新工作室');
    check('exact expiry displayed in Beijing', await value('#config-expire-at'), '2036-12-01');
    check('personal folds code controls', await page.evaluate("document.querySelector('#config-code-details').open"), false);
    check('personal defaults to off', await value('#config-questionnaire-mode'), 'off');
    await capture('personal-drawer', 1440);
    await fill('#config-tab-company', '字'.repeat(21)); await click('#config-save');
    check('long label blocked locally', await page.evaluate("document.querySelector('#config-dialog').open && !document.querySelector('#config-tab-company').validity.valid"), true);
    await fill('#config-tab-company', '😀'.repeat(20));
    check('twenty Unicode characters accepted', await page.evaluate("document.querySelector('#config-tab-company').validity.valid"), true);
    await fill('#config-tab-company', '作者首页'); await fill('#config-tab-products', '精选作品');
    await fill('#config-intro', '认识作者'); await select('#config-questionnaire-mode', 'optional');
    await save();
    let detail = await api('/api/admin/merchants/' + personal.id);
    check('custom copy saved', detail.uiConfig.tabs.company, '作者首页');
    check('other custom fields preserved', detail.uiConfig.tabs.products, '精选作品');
    check('questionnaire mode saved', detail.uiConfig.contact.questionnaireMode, 'optional');
    check('unchanged precise expiry preserved', detail.expireAt, '2036-12-01T01:02:03.004Z');

    await open(personal); await select('#config-scene-type', 'merchant');
    check('scene switch warns before overwriting custom copy', await page.evaluate("!document.querySelector('#config-scene-confirm').hidden && document.querySelector('#config-save').disabled"), true);
    check('scene switch remains unsaved', (await api('/api/admin/merchants/' + personal.id)).sceneType, 'personal');
    await capture('scene-confirm', 1440);
    await click('#config-keep-scene'); check('keep current custom copy', await value('#config-tab-company'), '作者首页');
    await select('#config-scene-type', 'merchant'); await click('#config-switch-scene');
    check('switch prefills merchant copy', await value('#config-tab-company'), '介绍');
    check('switch prefills merchant code flag', await page.evaluate("document.querySelector('#config-show-code').checked"), true);
    check('switch prefills merchant questionnaire', await value('#config-questionnaire-mode'), 'required');
    await fill('#config-cases', '临时标题'); await fill('#config-expire-at', '2038-07-19'); await click('#config-reset');
    check('reset restores selected scene', await value('#config-cases'), '工厂实力');
    check('reset does not discard expiry edits', await value('#config-expire-at'), '2038-07-19');
    await save(); detail = await api('/api/admin/merchants/' + personal.id);
    check('scene persisted', detail.sceneType, 'merchant');
    check('reset saves exact defaults', detail.uiConfig, resolveUiConfig('merchant'));
    check('reset clears stored sparse overrides', inspector.prepare('SELECT ui_config FROM merchants WHERE id=?').get(personal.id).ui_config, null);
    check('drawer date has exact accepted format', detail.expireAt, '2038-07-19T15:59:59.999Z');
    await open(personal); await click('#config-permanent'); await save();
    check('set permanent sends null', (await api('/api/admin/merchants/' + personal.id)).expireAt, null);

    await open(merchant);
    const invalidCode = '字'.repeat(21);
    await fill('#config-code-label', invalidCode); await click('#config-show-code');
    check('code off preserves invalid draft', await value('#config-code-label'), invalidCode);
    check('code off folds inputs', await page.evaluate("document.querySelector('#config-code-details').open"), false);
    const patchesBeforeInvalid = page.requests.filter(request => request.method === 'PATCH' && request.path.endsWith('/config')).length;
    await click('#config-save');
    check('invalid folded copy opens for correction', await page.evaluate("document.querySelector('#config-dialog').open && document.querySelector('#config-code-details').open && !document.querySelector('#config-code-label').validity.valid"), true);
    check('validation keeps code hidden', await page.evaluate("document.querySelector('#config-show-code').checked"), false);
    check('invalid label receives focus', await page.evaluate('document.activeElement.id'), 'config-code-label');
    check('invalid label issues no PATCH', page.requests.filter(request => request.method === 'PATCH' && request.path.endsWith('/config')).length, patchesBeforeInvalid);
    await fill('#config-code-label', '自定义编号'); await click('#config-show-code');
    check('code on preserves custom copy', await value('#config-code-label'), '自定义编号');
    const invalidPlaceholder = '字'.repeat(101);
    await fill('#config-code-placeholder', invalidPlaceholder); await click('#config-show-code');
    check('code off preserves invalid placeholder', await value('#config-code-placeholder'), invalidPlaceholder);
    await click('#config-save');
    check('invalid placeholder receives focus', await page.evaluate('document.activeElement.id'), 'config-code-placeholder');
    check('invalid placeholder keeps flag and draft', await page.evaluate("!document.querySelector('#config-show-code').checked && document.querySelector('#config-code-details').open"), true);
    check('invalid placeholder issues no PATCH', page.requests.filter(request => request.method === 'PATCH' && request.path.endsWith('/config')).length, patchesBeforeInvalid);
    await fill('#config-code-placeholder', '例如：PORT-01');
    await click('#config-code-hint'); await click('#config-code-hint');
    check('hidden code copy remains editable', await page.evaluate("document.querySelector('#config-code-details').open && !document.querySelector('#config-code-label').disabled"), true);
    await click('#config-dialog .dialog-close');
    check('cancelled copy draft changes no stored data', (await api('/api/admin/merchants/' + merchant.id)).uiConfig.showcase.codeLabel, '款号');

    await open(merchant); await fill('#config-code-label', '自定义编号'); await fill('#config-code-placeholder', '例如：PORT-01');
    await click('#config-show-code'); await click('#config-show-code');
    check('valid placeholder survives toggle cycle', await value('#config-code-placeholder'), '例如：PORT-01');
    await click('#config-show-code'); await save();
    const savedCode = (await api('/api/admin/merchants/' + merchant.id)).uiConfig.showcase;
    check('valid label saved while hidden', savedCode.codeLabel, '自定义编号');
    check('valid placeholder saved while hidden', savedCode.codePlaceholder, '例如：PORT-01');
    check('code flag saved off', savedCode.showCode, false);
    await open(merchant); await click('#config-reset'); await save();

    await open(merchant); await fill('#config-tab-company', '校验失败仍保留');
    await page.evaluate(`(() => {
      window.__sceneOriginalFetch = window.fetch;
      let reject = true;
      window.fetch = (path, options) => {
        if (reject && String(path).endsWith('/config') && options?.method === 'PATCH') {
          reject = false; options = {...options, body:JSON.stringify({uiConfig:{contact:{questionnaireMode:'invalid'}}})};
        }
        return window.__sceneOriginalFetch(path, options);
      };
    })()`);
    await click('#config-save'); await idle();
    check('backend validation error stays in drawer', await page.evaluate("document.querySelector('#config-dialog').open && document.querySelector('#config-status').getAttribute('role')==='alert' && document.querySelector('#config-status').textContent.includes('选项无效')"), true);
    check('failed save retains draft', await value('#config-tab-company'), '校验失败仍保留');
    check('failed save changes no account data', (await api('/api/admin/merchants/' + merchant.id)).uiConfig.tabs.company, '介绍');
    await capture('server-validation', 1440);
    await page.evaluate('window.fetch = window.__sceneOriginalFetch; delete window.__sceneOriginalFetch');
    await save();
    check('retry after validation succeeds', (await api('/api/admin/merchants/' + merchant.id)).uiConfig.tabs.company, '校验失败仍保留');
    check('top notice reused', await page.evaluate("!document.querySelector('#admin-status').hidden && document.querySelector('#admin-status').textContent.includes('已保存')"), true);

    await search(merchant.name);
    await page.evaluate(`(() => {
      window.__sceneOriginalFetch=window.fetch;
      window.fetch=(path,options)=>String(path)===${JSON.stringify('/api/admin/merchants/' + merchant.id)}
        ? Promise.resolve(Response.json({error:{message:'隔离测试：详情暂不可用。'}},{status:503}))
        : window.__sceneOriginalFetch(path,options);
    })()`);
    await click('#merchant-config-' + merchant.id); await idle();
    check('detail failure is recoverable', await page.evaluate("document.querySelector('#config-save').disabled && !document.querySelector('#config-retry').hidden && document.querySelector('#config-status').textContent.includes('详情暂不可用')"), true);
    await page.evaluate('window.fetch=window.__sceneOriginalFetch; delete window.__sceneOriginalFetch');
    await click('#config-retry'); await idle();
    await page.waitFor("!document.querySelector('#config-fields').hidden && !document.querySelector('#config-fields').disabled");
    check('detail retry loads latest data', await value('#config-tab-company'), '校验失败仍保留');
    await settle(); await pointer(10, 200);
    await page.waitFor("!document.querySelector('#config-dialog').open");
    check('backdrop close returns focus', await page.evaluate('document.activeElement.id'), 'merchant-config-' + merchant.id);

    for (const width of [1440, 980, 390, 320]) {
      await page.setViewport(width, width < 500 ? 844 : 900);
      await open(merchant); await capture('drawer-top', width);
      await page.evaluate("document.querySelector('.config-scroll').scrollTop = document.querySelector('.config-scroll').scrollHeight");
      await capture('drawer-bottom', width);
      await click('#config-dialog .dialog-close'); await idle();
      if (width === 390) {
        await click('#create-merchant'); await capture('create-dialog', width);
        await click('#create-merchant-dialog [data-close]');
      }
    }
    await page.setViewport(1440, 900); await open(merchant);
    await page.evaluate(`document.querySelector('#config-dialog').close(); document.querySelector(${JSON.stringify('#merchant-config-' + merchant.id)}).click()`);
    await page.waitFor("document.querySelector('#config-dialog').open && !document.querySelector('#config-fields').disabled");
    check('queued close cannot clear a reopened draft', await value('#config-tab-company'), '校验失败仍保留');
    await page.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    check('reduced motion respected', await page.evaluate("getComputedStyle(document.querySelector('#config-dialog')).animationName"), 'none');
    await page.evaluate("document.querySelector('#config-dialog .dialog-close').focus()");
    await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: 1 });
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: 0 });
    check('modal keyboard focus remains inside', await page.evaluate("document.querySelector('#config-dialog').contains(document.activeElement)"), true);
    await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await page.waitFor("!document.querySelector('#config-dialog').open");
    await click('#toggle-operations'); await idle();
    check('operations view still works', await page.evaluate("!document.querySelector('#operations-data').hidden"), true);
    check('no script exceptions', page.exceptions, []);
    check('no external transport calls', externalCalls, 0);
    passed = true;
    console.log(`Admin browser: ${checks.length} checks passed; ${captures.length} screenshots; no external sends.`);
  } finally {
    const exceptions = page?.exceptions || [];
    try { inspector?.close(); } finally {
      try { await browser?.close(); } finally {
        await service?.close();
        const absolute = resolve(directory), root = resolve(tmpdir()) + sep;
        if (!absolute.startsWith(root) || !absolute.slice(root.length).startsWith('card-admin-scene-')) throw new Error('Unsafe temporary cleanup target');
        await rm(absolute, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
      }
    }
    await writeFile(join(output, 'results.json'), JSON.stringify({ passed, sourceHashes, checks, captures, exceptions, externalCalls,
      method: 'Current admin HTML/CSS/JS, synthetic SQLite on port 0, new temporary headless browser profile; no existing browser or service touched.' }, null, 2));
  }
});
