import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, FIXTURE_ADMIN_USERNAME, FIXTURE_ADMIN_PASSWORD } from '../support/admin-fixture.mjs';
import { launchHeadlessBrowser } from '../evidence/plain-card-20261128/visual-headless-helper.mjs';

// Real served assets and authentication. The temporary database, synthetic
// credentials and new headless profile never attach to an existing service.
test('admin browser authenticates, restores cookies, expires safely and synchronizes logout', { timeout: 120000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'card-admin-auth-'));
  const filename = join(directory, 'test.sqlite');
  const output = fileURLToPath(new URL('../evidence/step8a-20261130/', import.meta.url));
  await mkdir(output, { recursive: true });
  const sourceHashes = Object.fromEntries(await Promise.all(['app.js', 'styles.css', 'index.html'].map(async file =>
    [file, createHash('sha256').update(await readFile(new URL('../../src/admin-web/' + file, import.meta.url))).digest('hex')])));
  const options = adminTestOptions(randomBytes(24).toString('base64url'));
  options.adminConfiguration.sessionTtlMs = 60_000;
  let service, browser, page, peer, externalCalls = 0, passed = false, time = Date.now();
  const checks = [], captures = [], clicks = [];
  let failure;
  const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); checks.push(name); };
  const forbidden = async () => { externalCalls++; throw new Error('External transport forbidden'); };
  const loginVisible = target => target.waitFor("!document.querySelector('#login-view').hidden && !document.querySelector('#login-fields').hidden && !document.querySelector('#login-submit').disabled");
  const dashboardReady = target => target.waitFor("!document.querySelector('#admin-view').hidden && !document.querySelector('#refresh-merchants').disabled && document.querySelector('#merchant-total').textContent !== '—'");
  async function settle(target) {
    // A second target makes the first tab hidden. Bring only this isolated tab
    // forward so Chrome advances its animations and normal visibility checks.
    await target.call('Page.bringToFront');
    await target.waitFor("document.visibilityState === 'visible' && document.getAnimations().every(animation => animation.playState !== 'running')");
  }
  async function fill(target, selector, value) {
    await settle(target);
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
      const button = document.querySelector(${JSON.stringify(selector)});
      if (!button || button.disabled) throw new Error('Unavailable test control');
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const box = button.getBoundingClientRect();
      if (!box.width || !box.height) throw new Error('Hidden test control');
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, hitId: hit?.id || '', hitTag: hit?.tagName || '', hitTarget: hit === button || button.contains(hit),
        animations: document.getAnimations().filter(animation => animation.playState === 'running').length };
    })()`);
    clicks.push({ selector, ...point });
    assert.equal(point.hitTarget, true, selector + ': pointer must hit the settled control');
    const { x, y } = point;
    await target.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x, y });
    await target.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x, y });
  }
  async function diagnose(target) {
    if (!target) return null;
    try {
      return {
        dom: await target.evaluate(() => ({
          visibility: document.visibilityState,
          loginHidden: document.querySelector('#login-view').hidden,
          fieldsHidden: document.querySelector('#login-fields').hidden,
          submitDisabled: document.querySelector('#login-submit').disabled,
          loginStatus: document.querySelector('#login-status').textContent,
          adminHidden: document.querySelector('#admin-view').hidden,
          merchantRows: document.querySelector('#merchant-rows').rows.length,
          drawerOpen: document.querySelector('#config-dialog').open,
          configDisabled: document.querySelector('#config-fields').disabled,
          configSaveDisabled: document.querySelector('#config-save').disabled,
          configStatus: document.querySelector('#config-status').textContent,
          configValid: document.querySelector('#merchant-config-form').checkValidity(),
          invalidFields: [...document.querySelectorAll('#merchant-config-form :invalid')].map(input => input.id),
          activeElement: document.activeElement?.id || '',
          animations: document.getAnimations().map(animation => ({
            target: animation.effect?.target?.id || '', playState: animation.playState,
          })),
        })),
        requests: target.requests.filter(request => request.path.startsWith('/')),
      };
    } catch (error) { return { unavailable: error.message }; }
  }
  async function login(target, password = FIXTURE_ADMIN_PASSWORD) {
    await loginVisible(target);
    await fill(target, '#admin-account', FIXTURE_ADMIN_USERNAME);
    await fill(target, '#admin-password', password);
    await click(target, '#login-submit');
  }
  async function capture(name, width) {
    await page.setViewport(width, 900);
    await settle(page);
    const layout = await page.evaluate(() => ({
      width: innerWidth, documentWidth: document.documentElement.scrollWidth,
      controls: [...document.querySelectorAll('#login-fields input, #login-fields button')].map(input => {
        const box = input.getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      }),
    }));
    assert.ok(layout.documentWidth <= width + 1, name + ': page overflow');
    for (const control of layout.controls) {
      assert.ok(control.left >= 0 && control.right <= width && control.top >= 0 && control.bottom <= 900,
        name + ': login control outside viewport');
    }
    const screenshot = `${name}-${width}.png`;
    await page.screenshot(join(output, screenshot));
    captures.push({ screenshot, ...layout });
  }
  try {
    service = await startLocalMerchantServer({
      filename, port: 0, authMode: 'development', ...options, now: () => time,
      sendNotification: forbidden, wecomFetch: forbidden, wechatFetch: forbidden,
    });
    assert.notEqual(new URL(service.url).port, '8787');
    browser = await launchHeadlessBrowser();
    page = await browser.newPage();
    await page.navigate(service.url + '/admin/');
    await loginVisible(page);
    check('initial unauthorized session shows the form', await page.evaluate(() => ({
      title: document.querySelector('#login-title').textContent,
      adminHidden: document.querySelector('#admin-view').hidden,
      passwordType: document.querySelector('#admin-password').type,
    })), { title: '管理后台登录', adminHidden: true, passwordType: 'password' });
    for (const width of [1440, 390, 320]) await capture('admin-login', width);
    await login(page, 'synthetic-incorrect-password');
    await page.waitFor("document.querySelector('#login-status').textContent === '账号或密码不正确。' && !document.querySelector('#login-submit').disabled");
    check('wrong password is cleared', await page.evaluate("document.querySelector('#admin-password').value"), '');
    await capture('admin-login-error', 390);
    await page.setViewport(1440, 900);
    await login(page);
    await dashboardReady(page);
    check('successful login shows the administrator and logout control', await page.evaluate(() => ({
      name: document.querySelector('#admin-account-name').textContent,
      logout: document.querySelector('#logout').textContent,
      cookie: document.cookie, localEntries: localStorage.length, sessionEntries: sessionStorage.length,
      password: document.querySelector('#admin-password').value,
    })), { name: FIXTURE_ADMIN_USERNAME, logout: '退出登录', cookie: '', localEntries: 0, sessionEntries: 0, password: '' });
    const { cookies } = await page.call('Network.getCookies', { urls: [service.url + '/'] });
    const cookie = cookies.find(item => item.httpOnly);
    assert.ok(cookie, 'server must issue an HttpOnly cookie');
    check('session cookie is same-site and host-scoped', { sameSite: cookie.sameSite, path: cookie.path, secure: cookie.secure },
      { sameSite: 'Lax', path: '/', secure: false });
    await click(page, '#create-merchant');
    await fill(page, '#merchant-name', '第8A隔离账号');
    await click(page, '#confirm-create');
    await page.waitFor("!document.querySelector('#create-merchant-dialog').open && document.querySelector('#merchant-rows').rows.length === 1 && !document.querySelector('#refresh-merchants').disabled");
    await page.screenshot(join(output, 'admin-authenticated-1440.png'));
    captures.push({ screenshot: 'admin-authenticated-1440.png' });
    peer = await browser.newPage();
    await peer.navigate(service.url + '/admin/');
    await dashboardReady(peer);
    check('another tab restores the shared cookie', await peer.evaluate("document.querySelector('#merchant-rows').rows.length"), 1);
    await click(page, '[data-action="config"]');
    await page.waitFor("document.querySelector('#config-dialog').open && !document.querySelector('#config-fields').disabled");
    await fill(page, '[data-config-section="tabs"][data-config-key="company"]', '验证简介');
    await click(page, '#config-save');
    await page.waitFor("!document.querySelector('#config-dialog').open && !document.querySelector('#refresh-merchants').disabled");
    await click(page, '[data-action="config"]');
    await page.waitFor("document.querySelector('#config-dialog').open && !document.querySelector('#config-fields').disabled");
    check('configuration saves and reads through real DOM controls', await page.evaluate("document.querySelector('[data-config-section=\"tabs\"][data-config-key=\"company\"]').value"), '验证简介');
    await fill(page, '[data-config-section="tabs"][data-config-key="company"]', '到期未保存草稿');
    const writesBeforeExpiry = page.requests.filter(request => request.method === 'PATCH'
      && /^\/api\/admin\/merchants\/[^/]+\/config$/.test(request.path)).length;
    time += 60_000;
    await click(page, '#config-save');
    await loginVisible(page);
    await loginVisible(peer);
    check('expired save clears the drawer, rows and sensitive state', await page.evaluate(() => ({
      drawerOpen: document.querySelector('#config-dialog').open,
      rows: document.querySelector('#merchant-rows').rows.length,
      auditRows: document.querySelector('#operations-audit-rows').rows.length,
      invite: document.querySelector('#invite-code').value,
      configName: document.querySelector('#config-merchant-name').textContent,
    })), { drawerOpen: false, rows: 0, auditRows: 0, invite: '', configName: '' });
    check('an unauthorized write is not automatically replayed', page.requests.filter(request => request.method === 'PATCH'
      && /^\/api\/admin\/merchants\/[^/]+\/config$/.test(request.path)).length, writesBeforeExpiry + 1);
    await login(page);
    await dashboardReady(page);
    await click(page, '[data-action="config"]');
    await page.waitFor("document.querySelector('#config-dialog').open && !document.querySelector('#config-fields').disabled");
    check('expired draft did not modify saved configuration', await page.evaluate("document.querySelector('[data-config-section=\"tabs\"][data-config-key=\"company\"]').value"), '验证简介');
    await click(page, '#config-dialog [data-close="config-dialog"]');
    // Account rename uses a custom dialog, validates input, refreshes the row and shows a toast.
    const merchantId = await page.evaluate("document.querySelector('#merchant-rows tr').dataset.merchantId");
    const renamePatches = () => page.requests.filter(request => request.method === 'PATCH'
      && request.path === '/api/admin/merchants/' + merchantId).length;
    await click(page, '[data-action="rename"]');
    await page.waitFor("document.querySelector('#rename-merchant-dialog').open && document.activeElement?.id === 'rename-merchant-name'");
    check('rename dialog pre-fills the current account name', await page.evaluate(() => ({
      current: document.querySelector('#rename-merchant-current').textContent,
      value: document.querySelector('#rename-merchant-name').value,
      title: document.querySelector('#rename-merchant-title').textContent,
    })), { current: '当前名称：第8A隔离账号', value: '第8A隔离账号', title: '修改账号名称' });
    await page.screenshot(join(output, 'admin-rename-dialog-1440.png'));
    captures.push({ screenshot: 'admin-rename-dialog-1440.png' });
    const patchesBeforeRename = renamePatches();
    await fill(page, '#rename-merchant-name', '   ');
    await click(page, '#confirm-rename');
    await page.waitFor("document.querySelector('#rename-merchant-status').textContent === '账号名称不能为空，且不能超过 100 个字符。' && !document.querySelector('#confirm-rename').disabled");
    check('blank rename stays in the dialog without writing', await page.evaluate(() => ({
      open: document.querySelector('#rename-merchant-dialog').open,
      name: document.querySelector('#merchant-rows tr td').textContent,
      kind: document.querySelector('#rename-merchant-status').dataset.kind,
    })), { open: true, name: '第8A隔离账号', kind: 'error' });
    check('blank rename sends no PATCH', renamePatches(), patchesBeforeRename);
    await click(page, '#rename-merchant-dialog [data-close="rename-merchant-dialog"]');
    await page.waitFor("!document.querySelector('#rename-merchant-dialog').open && !document.querySelector('[data-action=\"rename\"]').disabled");
    await click(page, '[data-action="rename"]');
    await page.waitFor("document.querySelector('#rename-merchant-dialog').open && document.activeElement?.id === 'rename-merchant-name'");
    await fill(page, '#rename-merchant-name', '  第8A改名账号  ');
    await click(page, '#confirm-rename');
    await page.waitFor("!document.querySelector('#rename-merchant-dialog').open && document.querySelector('#merchant-rows tr td').textContent === '第8A改名账号' && document.querySelector('#toast').classList.contains('visible')");
    check('rename updates the row in real time and shows a toast', await page.evaluate(() => ({
      name: document.querySelector('#merchant-rows tr td').textContent,
      oldGone: !document.querySelector('#merchant-rows').textContent.includes('第8A隔离账号'),
      toast: document.querySelector('#toast').textContent,
      toastVisible: document.querySelector('#toast').classList.contains('visible'),
      rows: document.querySelector('#merchant-rows').rows.length,
      dialogClosed: !document.querySelector('#rename-merchant-dialog').open,
    })), { name: '第8A改名账号', oldGone: true, toast: '已将账号名称修改为「第8A改名账号」', toastVisible: true, rows: 1, dialogClosed: true });
    check('rename sent exactly one PATCH', renamePatches(), patchesBeforeRename + 1);
    await page.evaluate("document.querySelector('#toast').classList.remove('visible')");
    await peer.navigate(service.url + '/admin/');
    await dashboardReady(peer);

    // Hold one obsolete response while the other tab logs out. A later login
    // must survive that old 401, and the old operation must release no new lock.
    await page.evaluate(() => {
      const originalFetch = window.fetch;
      let held = false;
      window.fetch = (input, options) => {
        if (!held && String(input) === '/api/admin/merchants') {
          held = true;
          return new Promise(resolve => {
            window.releaseObsoleteAdminResponse = () => resolve(new Response(JSON.stringify({ error: { code: 'admin_required' } }),
              { status: 401, headers: { 'Content-Type': 'application/json' } }));
          });
        }
        return originalFetch(input, options);
      };
    });
    await click(page, '#refresh-merchants');
    await page.waitFor("typeof window.releaseObsoleteAdminResponse === 'function'");
    await click(peer, '#logout');
    await loginVisible(peer);
    await loginVisible(page);
    await login(page);
    await dashboardReady(page);
    await page.evaluate(async () => {
      window.releaseObsoleteAdminResponse();
      await new Promise(requestAnimationFrame);
    });
    await page.waitFor("!document.querySelector('#refresh-merchants').disabled");
    check('a late old 401 cannot remove the new login', await page.evaluate(() => ({
      loggedIn: !document.querySelector('#admin-view').hidden,
      rows: document.querySelector('#merchant-rows').rows.length,
    })), { loggedIn: true, rows: 1 });
    await page.navigate(service.url + '/admin/');
    await dashboardReady(page);
    check('full-page reload restores the server session', await page.evaluate("document.querySelector('#merchant-rows').rows.length"), 1);
    await peer.navigate(service.url + '/admin/');
    await dashboardReady(peer);
    const beforeLogout = (await page.call('Network.getCookies', { urls: [service.url + '/'] })).cookies.find(item => item.httpOnly);
    await click(page, '#logout');
    await loginVisible(page);
    await loginVisible(peer);
    check('logout clears both tabs', await peer.evaluate("document.querySelector('#merchant-rows').rows.length"), 0);
    const replay = await fetch(service.url + '/api/admin/auth/session', { headers: { Cookie: beforeLogout.name + '=' + beforeLogout.value } });
    check('logged-out cookie cannot be replayed', replay.status, 401);
    await replay.arrayBuffer();
    check('external transports were never called', externalCalls, 0);
    check('main page has no runtime exceptions', page.exceptions, []);
    check('peer page has no runtime exceptions', peer.exceptions, []);
    passed = true;
  } catch (error) {
    failure = { message: error.message, main: await diagnose(page), peer: await diagnose(peer), clicks };
    throw error;
  } finally {
    await writeFile(join(output, 'admin-auth-browser-results.json'), JSON.stringify({
      passed, checks, captures, sourceHashes, externalCalls, failure,
      exceptions: [...(page?.exceptions ?? []), ...(peer?.exceptions ?? [])],
    }, null, 2) + '\n');
    await browser?.close();
    await service?.close();
    for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  }
});
