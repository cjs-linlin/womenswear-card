import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, FIXTURE_ADMIN_USERNAME, FIXTURE_ADMIN_PASSWORD } from '../support/admin-fixture.mjs';
import { launchHeadlessBrowser } from '../evidence/plain-card-20261128/visual-headless-helper.mjs';

// Real admin assets and APIs with a temporary database, synthetic credentials
// and a fresh headless profile. Transport callbacks forbid external sends.
const RANDOM_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const RANDOM_PATTERN = new RegExp(`^[${RANDOM_CHARSET}]{16}$`);

test('admin credentials dialog supports editable custom passwords, local random generation and guarded copy', { timeout: 120000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'card-merchant-login-'));
  const filename = join(directory, 'test.sqlite');
  const options = adminTestOptions(randomBytes(24).toString('base64url'));
  let service, browser, page, externalCalls = 0, passed = false;
  let failure;
  const checks = [];
  const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); checks.push(name); };
  const forbidden = async () => { externalCalls++; throw new Error('External transport forbidden'); };
  const loginVisible = target => target.waitFor("!document.querySelector('#login-view').hidden && !document.querySelector('#login-fields').hidden && !document.querySelector('#login-submit').disabled");
  const dashboardReady = target => target.waitFor("!document.querySelector('#admin-view').hidden && !document.querySelector('#refresh-merchants').disabled && document.querySelector('#merchant-total').textContent !== '—'");
  async function settle(target) {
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
      return { x, y, hitTarget: hit === button || button.contains(hit) };
    })()`);
    assert.equal(point.hitTarget, true, selector + ': pointer must hit the settled control');
    await target.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: point.x, y: point.y });
    await target.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: point.x, y: point.y });
    await target.evaluate('new Promise(requestAnimationFrame)');
  }
  const dialogReady = target => target.waitFor("document.querySelector('#merchant-login-dialog').open && !document.querySelector('#merchant-login-save').disabled");
  const putWrites = target => target.evaluate("window.__credentialRequests.filter(entry => entry.method === 'PUT')");
  const statusText = target => target.evaluate("document.querySelector('#merchant-login-status').textContent");
  async function diagnose(target) {
    if (!target) return null;
    try {
      return await target.evaluate(() => ({
        dialogOpen: document.querySelector('#merchant-login-dialog')?.open ?? false,
        status: document.querySelector('#merchant-login-status')?.textContent ?? '',
        saveDisabled: document.querySelector('#merchant-login-save')?.disabled ?? true,
        copyDisabled: document.querySelector('#merchant-login-copy')?.disabled ?? true,
        requests: window.__credentialRequests ?? [],
      }));
    } catch (error) { return { unavailable: error.message }; }
  }
  try {
    service = await startLocalMerchantServer({
      filename, port: 0, authMode: 'development', ...options,
      sendNotification: forbidden, wecomFetch: forbidden, wechatFetch: forbidden,
    });
    assert.notEqual(new URL(service.url).port, '8787');
    browser = await launchHeadlessBrowser();
    page = await browser.newPage();
    await page.navigate(service.url + '/admin/');
    await loginVisible(page);
    await fill(page, '#admin-account', FIXTURE_ADMIN_USERNAME);
    await fill(page, '#admin-password', FIXTURE_ADMIN_PASSWORD);
    await click(page, '#login-submit');
    await dashboardReady(page);

    const merchantName = '合成凭证弹窗商家';
    await click(page, '#create-merchant');
    await fill(page, '#merchant-name', merchantName);
    await click(page, '#confirm-create');
    await page.waitFor(`!document.querySelector('#create-merchant-dialog').open && document.querySelector('#merchant-rows').rows.length === 1 && !document.querySelector('#refresh-merchants').disabled`);
    const list = await page.evaluate(() => {
      const row = [...document.querySelectorAll('#merchant-rows tr')].find(item => item.textContent.includes('合成凭证弹窗商家'));
      const button = row?.querySelector('[data-action="mobile-login"]');
      return {
        actions: row ? [...row.querySelectorAll('[data-action]')].map(element => element.dataset.action) : [],
        credentialLabel: button?.textContent || '',
        buttonId: button?.id || '',
      };
    });
    check('list keeps the credential entry and action order', { actions: list.actions, label: list.credentialLabel },
      { actions: ['build', 'config', 'mobile-login', 'permission'], label: '登录凭证' });
    const merchantId = list.buttonId.replace(/^merchant-mobile-login-/, '');
    assert.match(merchantId, /^[0-9a-f-]{36}$/);

    await page.evaluate(`(() => {
      window.__credentialRequests = [];
      window.__copiedTexts = [];
      const originalFetch = window.fetch.bind(window);
      window.fetch = (input, options = {}) => {
        const url = String(input);
        if (url.includes('/mobile-credentials')) {
          window.__credentialRequests.push({ method: options.method || 'GET', url,
            body: typeof options.body === 'string' ? JSON.parse(options.body) : null });
        }
        return originalFetch(input, options);
      };
      try {
        Object.defineProperty(navigator, 'clipboard', { configurable: true,
          value: { writeText: async text => { window.__copiedTexts.push(text); } } });
      } catch {}
      const originalExec = document.execCommand?.bind(document);
      document.execCommand = command => {
        if (command === 'copy') {
          const proxy = [...document.querySelectorAll('textarea')].at(-1);
          window.__copiedTexts.push(proxy?.value || '');
          return true;
        }
        return originalExec ? originalExec(command) : false;
      };
    })()`);

    await click(page, '[data-action="mobile-login"]');
    await dialogReady(page);
    const initial = await page.evaluate(() => {
      const password = document.querySelector('#merchant-login-password');
      return {
        heading: document.querySelector('#merchant-login-heading').textContent,
        name: document.querySelector('#merchant-login-name').textContent,
        entry: document.querySelector('#merchant-login-entry').value,
        phone: document.querySelector('#merchant-login-phone').value,
        password: password.value,
        passwordReadonly: password.readOnly,
        passwordType: password.type,
        minLength: password.minLength,
        maxLength: password.maxLength,
        placeholder: password.placeholder,
        passwordInputs: document.querySelectorAll('#merchant-login-dialog input[type="password"]').length,
        randomText: document.querySelector('#merchant-login-random')?.textContent || '',
        saveText: document.querySelector('#merchant-login-save').textContent,
        copyDisabled: document.querySelector('#merchant-login-copy').disabled,
        ids: ['merchant-login-dialog', 'merchant-login-heading', 'merchant-login-name', 'merchant-login-entry',
          'merchant-login-phone', 'merchant-login-password', 'merchant-login-random', 'merchant-login-status',
          'merchant-login-close', 'merchant-login-copy', 'merchant-login-save']
          .every(id => Boolean(document.getElementById(id))),
        status: document.querySelector('#merchant-login-status').textContent,
      };
    });
    check('credential dialog exposes required controls with an editable password', {
      heading: initial.heading, name: initial.name, entry: initial.entry, phone: initial.phone,
      password: initial.password, passwordReadonly: initial.passwordReadonly, passwordType: initial.passwordType,
      minLength: initial.minLength, maxLength: initial.maxLength, placeholder: initial.placeholder,
      passwordInputs: initial.passwordInputs, randomText: initial.randomText, saveText: initial.saveText,
      copyDisabled: initial.copyDisabled, ids: initial.ids,
    }, {
      heading: '登录凭证', name: merchantName, entry: service.url + '/m', phone: '',
      password: '', passwordReadonly: false, passwordType: 'text',
      minLength: 6, maxLength: 128, placeholder: '输入 6–128 位登录密码',
      passwordInputs: 0, randomText: '随机生成', saveText: '保存登录凭证',
      copyDisabled: true, ids: true,
    });

    // Random generation stays local: no save request and copy stays disabled.
    await click(page, '#merchant-login-random');
    await page.waitFor("document.querySelector('#merchant-login-password').value.length === 16");
    const firstRandom = await page.evaluate("document.querySelector('#merchant-login-password').value");
    assert.match(firstRandom, RANDOM_PATTERN);
    check('random generation does not trigger a save request or enable copy', {
      puts: (await putWrites(page)).length,
      copyDisabled: await page.evaluate("document.querySelector('#merchant-login-copy').disabled"),
      message: await statusText(page),
    }, { puts: 0, copyDisabled: true, message: '已随机生成密码，保存后生效。' });
    await click(page, '#merchant-login-random');
    await page.waitFor(`document.querySelector('#merchant-login-password').value.length === 16 && document.querySelector('#merchant-login-password').value !== ${JSON.stringify(firstRandom)}`);
    const secondRandom = await page.evaluate("document.querySelector('#merchant-login-password').value");
    assert.match(secondRandom, RANDOM_PATTERN);
    check('two random generations differ', secondRandom !== firstRandom, true);
    checks.push('随机生成两次均为 16 位 charset 且不发请求');

    // Frontend validation blocks short, long, blank and malformed phone input.
    await fill(page, '#merchant-login-phone', '13800138000');
    const invalidPasswords = ['12345', 'a'.repeat(129), '      '];
    for (const invalid of invalidPasswords) {
      await fill(page, '#merchant-login-password', invalid);
      await click(page, '#merchant-login-save');
      await page.waitFor("!document.querySelector('#merchant-login-save').disabled && document.querySelector('#merchant-login-status').textContent.length > 0");
      assert.equal(await statusText(page), '请输入 6–128 位登录密码，不能为全空格。', JSON.stringify(invalid));
      assert.equal((await putWrites(page)).length, 0, 'invalid password must not send PUT');
    }
    await fill(page, '#merchant-login-phone', '1380013800');
    await fill(page, '#merchant-login-password', 'Ab1!xy');
    await click(page, '#merchant-login-save');
    await page.waitFor("!document.querySelector('#merchant-login-save').disabled");
    assert.equal(await statusText(page), '请输入 11 位大陆手机号。');
    assert.equal((await putWrites(page)).length, 0, 'invalid phone must not send PUT');
    checks.push('前端拦截 5 位/129 位/全空格密码与非法手机号且不发 PUT');

    // Manual 6-character custom password saves through PUT.
    await fill(page, '#merchant-login-phone', '13800138000');
    await fill(page, '#merchant-login-password', 'Ab1!xy');
    await click(page, '#merchant-login-save');
    await page.waitFor("!document.querySelector('#merchant-login-save').disabled && document.querySelector('#merchant-login-copy').disabled === false && document.querySelector('#merchant-login-status').textContent.includes('保存成功')");
    const saved6Writes = await putWrites(page);
    check('manual 6-character save sends strict PUT body', saved6Writes, [{
      method: 'PUT', url: `/api/admin/merchants/${merchantId}/mobile-credentials`,
      body: { phone: '13800138000', password: 'Ab1!xy' },
    }]);
    check('saved 6-character password remains visible with copy enabled', await page.evaluate(() => ({
      password: document.querySelector('#merchant-login-password').value,
      phone: document.querySelector('#merchant-login-phone').value,
      saveText: document.querySelector('#merchant-login-save').textContent,
      copyDisabled: document.querySelector('#merchant-login-copy').disabled,
      status: document.querySelector('#merchant-login-status').textContent,
    })), {
      password: 'Ab1!xy', phone: '13800138000', saveText: '保存修改', copyDisabled: false,
      status: '保存成功，请立即复制登录信息；原手机登录会话已失效。',
    });

    await click(page, '#merchant-login-copy');
    await page.waitFor('window.__copiedTexts.length === 1');
    const copiedFirst = await page.evaluate('window.__copiedTexts[0]');
    check('copy includes saved entry, phone and password', {
      entry: copiedFirst.includes('登录入口：' + service.url + '/m'),
      phone: copiedFirst.includes('登录手机号：13800138000'),
      password: copiedFirst.includes('登录密码：Ab1!xy'),
    }, { entry: true, phone: true, password: true });

    // Editing after save invalidates copy.
    await fill(page, '#merchant-login-password', 'Ab1!xy2');
    await page.waitFor("document.querySelector('#merchant-login-copy').disabled === true");
    checks.push('编辑密码后复制按钮失效');
    await fill(page, '#merchant-login-phone', '13800138001');
    await page.waitFor("document.querySelector('#merchant-login-copy').disabled === true");

    // The saved 6-character password authenticates a mobile session.
    const login6Response = await fetch(service.url + '/api/mobile/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: service.url },
      body: JSON.stringify({ phone: '13800138000', password: 'Ab1!xy' }),
    });
    assert.equal(login6Response.status, 200, await login6Response.clone().text());
    const oldMobileCookie = login6Response.headers.get('set-cookie')?.split(';')[0];
    assert.ok(oldMobileCookie?.startsWith('card_mobile_session='));
    await login6Response.arrayBuffer();

    // Saving an 11-character password revokes the old mobile session.
    await fill(page, '#merchant-login-phone', '13800138000');
    await fill(page, '#merchant-login-password', 'Eleven-pass');
    await click(page, '#merchant-login-save');
    await page.waitFor("!document.querySelector('#merchant-login-save').disabled && document.querySelector('#merchant-login-copy').disabled === false && document.querySelector('#merchant-login-status').textContent.includes('保存成功')");
    const allWrites = await putWrites(page);
    check('second custom save sends an 11-character PUT', allWrites.length, 2);
    assert.deepEqual(allWrites[1].body, { phone: '13800138000', password: 'Eleven-pass' });
    await click(page, '#merchant-login-copy');
    await page.waitFor('window.__copiedTexts.length === 2');
    const copiedSecond = await page.evaluate('window.__copiedTexts[1]');
    check('copy reflects the latest saved password', {
      phone: copiedSecond.includes('登录手机号：13800138000'),
      password: copiedSecond.includes('登录密码：Eleven-pass'),
      oldPassword: copiedSecond.includes('Ab1!xy'),
    }, { phone: true, password: true, oldPassword: false });

    const oldSession = await fetch(service.url + '/api/mobile/auth/session', { headers: { Cookie: oldMobileCookie } });
    await oldSession.arrayBuffer();
    check('old mobile session is revoked after credential change', oldSession.status, 401);
    const oldPasswordLogin = await fetch(service.url + '/api/mobile/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: service.url },
      body: JSON.stringify({ phone: '13800138000', password: 'Ab1!xy' }),
    });
    await oldPasswordLogin.arrayBuffer();
    check('old password no longer logs in', oldPasswordLogin.status, 401);
    const newPasswordLogin = await fetch(service.url + '/api/mobile/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: service.url },
      body: JSON.stringify({ phone: '13800138000', password: 'Eleven-pass' }),
    });
    await newPasswordLogin.arrayBuffer();
    check('new 11-character password logs in', newPasswordLogin.status, 200);

    // Changing the phone disables copy again.
    await fill(page, '#merchant-login-phone', '13800138009');
    await page.waitFor("document.querySelector('#merchant-login-copy').disabled === true");
    checks.push('编辑手机号后复制按钮失效');

    await click(page, '#merchant-login-close');
    await page.waitFor("!document.querySelector('#merchant-login-dialog').open");
    await click(page, '[data-action="mobile-login"]');
    await dialogReady(page);
    const reopened = await page.evaluate(() => ({
      phone: document.querySelector('#merchant-login-phone').value,
      password: document.querySelector('#merchant-login-password').value,
      saveText: document.querySelector('#merchant-login-save').textContent,
      copyDisabled: document.querySelector('#merchant-login-copy').disabled,
      status: document.querySelector('#merchant-login-status').textContent,
      passwordReadonly: document.querySelector('#merchant-login-password').readOnly,
    }));
    check('reopening clears plaintext and restores the saved phone', reopened, {
      phone: '13800138000', password: '', saveText: '保存修改', copyDisabled: true,
      status: '已设置登录凭证，可修改密码或重新生成。', passwordReadonly: false,
    });

    const summary = await page.evaluate(`fetch('/api/admin/merchants/${merchantId}/mobile-credentials').then(response => response.json())`);
    check('GET summary exposes no plaintext password or verifier', {
      keys: Object.keys(summary).sort(),
      configured: summary.configured,
      phone: summary.phone,
      leak: JSON.stringify(summary).includes('Eleven-pass') || JSON.stringify(summary).includes('Ab1!xy')
        || JSON.stringify(summary).includes('verifier'),
    }, { keys: ['configured', 'phone', 'updatedAt'], configured: true, phone: '13800138000', leak: false });

    // Layout stays within 1440 and 390 viewports without horizontal overflow.
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await page.setViewport(width, height);
      await settle(page);
      const layout = await page.evaluate(() => {
        const dialog = document.querySelector('#merchant-login-dialog');
        const passwordRow = document.querySelector('.merchant-login-password-row');
        const dialogBox = dialog.getBoundingClientRect();
        const rowBox = passwordRow.getBoundingClientRect();
        const controls = [...dialog.querySelectorAll('input,button')].map(element => {
          const box = element.getBoundingClientRect();
          return { id: element.id, left: box.left, right: box.right, top: box.top, bottom: box.bottom };
        });
        return {
          innerWidth, innerHeight,
          documentWidth: document.documentElement.scrollWidth,
          dialog: { left: dialogBox.left, right: dialogBox.right, top: dialogBox.top, bottom: dialogBox.bottom },
          dialogScrollWidth: dialog.scrollWidth, dialogClientWidth: dialog.clientWidth,
          row: { left: rowBox.left, right: rowBox.right, scrollWidth: passwordRow.scrollWidth, clientWidth: passwordRow.clientWidth },
          randomHeight: document.querySelector('#merchant-login-random').getBoundingClientRect().height,
          passwordHeight: document.querySelector('#merchant-login-password').getBoundingClientRect().height,
          controls,
        };
      });
      assert.ok(layout.documentWidth <= width + 1, `${width}: page overflow ${layout.documentWidth}`);
      assert.ok(layout.dialog.left >= 0 && layout.dialog.right <= width, `${width}: dialog outside viewport`);
      assert.ok(layout.dialog.top >= 0 && layout.dialog.bottom <= height, `${width}: dialog vertical overflow`);
      assert.ok(layout.dialogScrollWidth <= layout.dialogClientWidth + 1, `${width}: dialog horizontal overflow`);
      assert.ok(layout.row.left >= 0 && layout.row.right <= width, `${width}: password row outside viewport`);
      assert.ok(layout.row.scrollWidth <= layout.row.clientWidth + 1, `${width}: password row overflow`);
      assert.ok(layout.randomHeight >= 43 && layout.passwordHeight >= 43, `${width}: password row controls must be 44px tall`);
      for (const control of layout.controls) {
        assert.ok(control.left >= 0 && control.right <= width && control.top >= 0 && control.bottom <= height,
          `${width}: control ${control.id} outside viewport`);
      }
      checks.push(`凭证弹窗 ${width}px 无溢出且密码行控件高度 ${Math.round(layout.randomHeight)}px`);
    }

    check('external transports were never called', externalCalls, 0);
    check('page has no runtime exceptions', page.exceptions, []);
    passed = true;
  } catch (error) {
    failure = { message: error.message, main: await diagnose(page) };
    throw error;
  } finally {
    await browser?.close();
    await service?.close();
    for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(filename + suffix, { force: true });
    const absolute = resolve(directory), tempRoot = resolve(tmpdir()) + sep;
    if (absolute.startsWith(tempRoot) && absolute.slice(tempRoot.length).startsWith('card-merchant-login-')) {
      await rm(absolute, { recursive: true, force: true });
    }
    if (!passed && failure) console.error('Merchant login browser failure:', JSON.stringify(failure));
  }
});
