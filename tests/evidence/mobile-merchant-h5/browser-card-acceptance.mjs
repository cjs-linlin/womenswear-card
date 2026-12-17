// Isolated headless Chromium acceptance for batch 3 (/m 4 tabs + card drawers/posters + /admin credentials).
// Temporary SQLite, fake WeCom transport, fresh browser profile; no user browser/desktop/external network.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
import { garmentPng } from './fixture-image.mjs';
import { openLocalMerchantStore } from '../../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { createAsyncMerchantStore } from '../../../src/server/storage/contracts.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const output = resolve(root, 'tests/evidence/mobile-merchant-h5');
const visual = join(output, 'visual-card');
const reportPath = join(output, 'browser-card-results.json');
await mkdir(visual, { recursive: true });

const checks = [];
const screenshots = [];
const layoutChecks = [];
const posterRuns = [];
const blocked = [];
const consoleErrors = [];
const expectedHttpStatusLogs = [];
const exceptions = [];
const wecomFetches = [];
const pages = [];
const rel = path => path.replaceAll('\\', '/');
const pending = ms => new Promise(resolveWait => setTimeout(resolveWait, ms));

let base = '';
let browser = null;
let service = null;
let tempDir = '';
let raw = null;
let slug = '';
let phone = '';
let oldPassword = '';
let newPassword = '';
let newTag = null;

const ADMIN_USERNAME = 'mobile_admin';
const ADMIN_PASSWORD = 'LocalAdmin@2026!';

async function nodeJson(path, { method = 'GET', body, cookie } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      Origin: base,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { status: response.status, data, headers: response.headers, text };
}

async function pageJson(page, path, { method = 'GET', body } = {}) {
  return page.evaluate(`fetch(${JSON.stringify(path)}, {
    method: ${JSON.stringify(method)}, credentials: 'same-origin', cache: 'no-store',
    headers: ${body === undefined ? '{}' : JSON.stringify({ 'Content-Type': 'application/json' })},
    ${body === undefined ? '' : `body: ${JSON.stringify(JSON.stringify(body))},`}
  }).then(async response => {
    const text = await response.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch {}
    return { status: response.status, data };
  })`);
}

async function openPage(label, { width = 1440, height = 900, mobile = false } = {}) {
  const page = await browser.newPage();
  pages.push({ page, label });
  page.socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data));
    if (message.method === 'Fetch.requestPaused') {
      const { requestId, request } = message.params;
      let origin = '';
      try { origin = new URL(request.url).origin; } catch { origin = ''; }
      if (origin !== base) {
        blocked.push({ label, url: request.url });
        void page.call('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      } else void page.call('Fetch.continueRequest', { requestId }).catch(() => {});
    } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      consoleErrors.push(label + ': ' + message.params.args.map(item => item.value || item.description || '').join(' '));
    } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      const entry = message.params.entry;
      const line = label + ': log ' + entry.text + (entry.url ? ' (' + entry.url + ')' : '');
      if (entry.source === 'network' || /^Failed to load resource: the server responded with a status of (400|401|404|409|503)/.test(entry.text)) {
        expectedHttpStatusLogs.push(line);
      } else consoleErrors.push(line);
    } else if (message.method === 'Runtime.exceptionThrown') {
      const detail = message.params.exceptionDetails;
      exceptions.push(label + ': ' + (detail.exception?.description || detail.text || 'exception'));
    }
  });
  await page.call('Log.enable');
  await page.call('Fetch.enable', { patterns: [{ urlPattern: 'http*', requestStage: 'Request' }] });
  await page.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.alert = window.confirm = window.prompt = () => { throw new Error('Native dialog forbidden during acceptance'); };
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (value) => { window.__copiedTexts = Array.isArray(window.__copiedTexts) ? window.__copiedTexts.concat([String(value)]) : [String(value)]; } },
      });
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    `,
  });
  await setViewport(page, width, height, mobile);
  return page;
}

async function setViewport(page, width, height, mobile = true) {
  await page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
}

async function click(page, selector) {
  await page.evaluate(`(() => {
    const selector = ${JSON.stringify(selector)};
    const element = document.querySelector(selector);
    if (!element) throw new Error('Missing element: ' + selector);
    if (element.disabled) throw new Error('Disabled element: ' + selector);
    element.click();
  })()`);
}

async function fill(page, selector, value) {
  await page.evaluate(`(() => {
    const selector = ${JSON.stringify(selector)};
    const element = document.querySelector(selector);
    if (!element) throw new Error('Missing field: ' + selector);
    const proto = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(element, ${JSON.stringify(value)});
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

async function submit(page, selector) {
  await page.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) throw new Error('Missing form ' + ${JSON.stringify(selector)});
    element.requestSubmit();
  })()`);
}

async function pressEscape(page) {
  await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
}

async function shot(page, name) {
  const file = join(visual, name + '.png');
  await page.call('Page.bringToFront');
  try { await page.screenshot(file); } catch {
    await page.call('Page.bringToFront');
    await pending(150);
    await page.screenshot(file);
  }
  screenshots.push(rel(file));
}

async function checkLayout(page, label, width) {
  const layout = await page.evaluate(`(() => {
    const visible = element => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && !element.closest('[hidden]');
    };
    const dialog = document.querySelector('#dialog-root [role=dialog]');
    const scope = dialog || document.querySelector('#app');
    const controls = [...scope.querySelectorAll('button, a[href], input, textarea')].filter(visible).map(element => {
      const rect = element.getBoundingClientRect();
      return {
        tag: element.tagName,
        action: element.dataset.action || element.dataset.cardRule || '',
        text: (element.textContent || element.getAttribute('aria-label') || '').trim().slice(0, 18),
        height: Math.round(rect.height * 10) / 10,
        width: Math.round(rect.width * 10) / 10,
      };
    });
    const short = controls.filter(control => control.height < 43);
    let dialogBox = null;
    if (dialog) {
      const rect = dialog.getBoundingClientRect();
      const body = dialog.querySelector('.dialog-body');
      dialogBox = {
        left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        width: rect.width, height: rect.height,
        scrollWidth: dialog.scrollWidth, clientWidth: dialog.clientWidth,
        bodyOverflow: body ? body.scrollWidth - body.clientWidth : 0,
      };
    }
    return {
      innerWidth, innerHeight, scrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth,
      controls: controls.length, minHeight: controls.length ? Math.min(...controls.map(control => control.height)) : null,
      short, dialogBox,
    };
  })()`);
  assert.ok(layout.scrollWidth <= layout.innerWidth + 1, `${label}: horizontal overflow ${JSON.stringify(layout)}`);
  assert.ok(layout.bodyScrollWidth <= layout.innerWidth + 1, `${label}: body horizontal overflow ${JSON.stringify(layout)}`);
  assert.equal(layout.short.length, 0, `${label}: short touch controls ${JSON.stringify(layout.short)}`);
  if (layout.dialogBox) {
    const box = layout.dialogBox;
    assert.ok(box.left >= -1 && box.right <= layout.innerWidth + 1, `${label}: dialog horizontal bounds ${JSON.stringify(box)}`);
    assert.ok(box.top >= -1 && box.bottom <= layout.innerHeight + 1, `${label}: dialog vertical bounds ${JSON.stringify(box)}`);
    assert.ok(box.scrollWidth <= box.clientWidth + 1, `${label}: dialog inner overflow ${JSON.stringify(box)}`);
    assert.ok(box.bodyOverflow <= 1, `${label}: dialog body overflow ${JSON.stringify(box)}`);
  }
  layoutChecks.push({ width, label, innerWidth: layout.innerWidth, scrollWidth: layout.scrollWidth, bodyScrollWidth: layout.bodyScrollWidth,
    controls: layout.controls, minHeight: layout.minHeight, dialogBox: layout.dialogBox });
}

function posterStatsScript(selector = '#card-poster-image') {
  return `(() => {
    const image = document.querySelector(${JSON.stringify(selector)});
    if (!image) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 750; canvas.height = 1200;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(480, 916, 240, 240).data;
    let dark = 0, light = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      const sum = pixels[index] + pixels[index + 1] + pixels[index + 2];
      if (sum < 180) dark++;
      else if (sum > 690) light++;
    }
    const download = document.querySelector('#card-poster-download');
    return {
      width: image.naturalWidth, height: image.naturalHeight,
      isPng: image.src.startsWith('data:image/png;base64,'),
      alt: image.alt,
      tip: document.querySelector('.poster-hint')?.textContent || '',
      hasDownload: Boolean(download && download.getAttribute('download') === 'card-poster.png' && download.href.startsWith('data:image/png;base64,')),
      hasClose: Boolean(document.querySelector('#dialog-root [data-dialog-close]')),
      dark, light, total: pixels.length / 4,
      srcLength: image.src.length,
    };
  })()`;
}

async function waitCardReady(page) {
  await page.waitFor('Boolean(document.querySelector("[data-card-poster-preview]") && document.querySelector("[data-card-poster-preview]").complete && document.querySelector("[data-card-poster-preview]").naturalWidth === 750 && document.querySelector("[data-card-poster-preview]").naturalHeight === 1200)', 20000);
  await page.waitFor('Boolean(document.querySelector("[data-card-rule=showcase]") && document.querySelector("[data-poster-style]"))', 10000);
}

async function openRule(page, rule, title) {
  await click(page, `[data-card-rule="${rule}"]`);
  await page.waitFor(`Boolean(document.querySelector('#dialog-root [role="dialog"]')) && document.querySelector('#dialog-title')?.textContent === ${JSON.stringify(title)}`, 10000);
}

async function closeDialog(page) {
  await page.evaluate(`document.querySelector('#dialog-root [data-dialog-close]')?.click()`);
  await page.waitFor('!document.querySelector("#dialog-root [role=dialog]")', 10000);
}

async function cleanup() {
  for (const { page } of pages) { try { await page.close?.(); } catch { /* best effort */ } }
  try { if (browser) await browser.close(); } catch { /* best effort */ }
  try { if (service) await service.close(); } catch { /* best effort */ }
  if (tempDir) await rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
}

try {
  tempDir = await mkdtemp(join(tmpdir(), 'mobile-card-acceptance-'));
  const filename = join(tempDir, 'isolated.sqlite');
  const wecomEncryptionKey = randomBytes(32).toString('base64url');
  const wecomFetch = async (url, init = {}) => {
    let parsedBody = null;
    try { parsedBody = typeof init.body === 'string' ? JSON.parse(init.body) : null; } catch { parsedBody = null; }
    wecomFetches.push({ url: String(url), method: init.method || 'GET', body: parsedBody });
    return Response.json({ errcode: 0, errmsg: 'ok' });
  };
  let clock = Date.parse('2026-12-15T04:00:00.000Z');
  service = await startLocalMerchantServer({
    filename, port: 0, now: () => clock, authMode: 'development',
    adminConfiguration: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD, sessionFilename: ':memory:' },
    wecomEncryptionKey, wecomFetch,
    sendNotification: async () => { throw new Error('Simulated notification transport forbidden'); },
    storeFactory: async ({ filename: databasePath, options }) => {
      raw = openLocalMerchantStore(databasePath, options);
      return createAsyncMerchantStore(raw);
    },
  });
  base = service.url;

  // --- Seed synthetic merchant data ---
  const suffix = String(Date.now()).slice(-8);
  const merchantName = '名片验收商家 ' + suffix;
  phone = '138' + suffix;
  const brandName = '翎间工作室';
  const merchant = raw.createMerchant(merchantName);
  const legacyInvite = raw.issueInvite(merchant.id);
  raw.redeemInvite('synthetic-card-acceptance-owner', legacyInvite.code);
  assert.equal(raw.listMerchants().find(row => row.id === merchant.id)?.bound, true, 'synthetic merchant should be bound to verify hidden unbind entry');

  const upload = variant => raw.uploadMedia(merchant.id, { kind: 'image', bytes: garmentPng({ variant }) });
  const heroMedia = upload(0), productMedia = [upload(1), upload(2), upload(3), upload(4)], qrMedia = upload(5);
  const tagA = raw.saveTerm(merchant.id, 'tags', null, '当季新款');
  const tagB = raw.saveTerm(merchant.id, 'tags', null, '经典常青');
  const makeProduct = body => { clock += 1000; return raw.saveProduct(merchant.id, null, body); };
  const p1 = makeProduct({ name: '挺括白衬衫', sku: 'AC-001', description: '高支棉质面料，直身廓形。', tagIds: [tagA.id], mediaIds: [productMedia[0].id, productMedia[1].id] });
  const p2 = makeProduct({ name: '柔和针织衫', sku: 'AC-002', description: '细腻针织，柔和肩线。', tagIds: [tagA.id], mediaIds: [productMedia[2].id] });
  const p3 = makeProduct({ name: '廓形长风衣', sku: 'AC-003', description: '挺括面料，利落长线条。', tagIds: [tagB.id], mediaIds: [productMedia[3].id] });
  raw.saveProfile(merchant.id, {
    name: brandName, description: '记录剪裁、面料与日常穿着的女装作品。',
    englishName: 'LIN STUDIO', slogan: '独立女装 · 极简日常',
    intro: { enabled: true, mediaIds: [heroMedia.id] },
  });
  const saveModule = (moduleId, module) => raw.saveHomeModule(merchant.id, moduleId, {
    expectedDataVersion: raw.getHome(merchant.id).dataVersion, module,
  });
  saveModule('hero', {
    enabled: true, name: brandName, englishName: 'LIN STUDIO', slogan: '独立女装 · 极简日常',
    description: '记录剪裁、面料与日常穿着的女装作品。', mediaIds: [heroMedia.id],
  });
  saveModule('featured', {
    enabled: true,
    items: [
      { id: 'feat-1', title: '挺括白衬衫', description: '挺括廓形', mediaIds: [productMedia[0].id] },
      { id: 'feat-2', title: '柔和针织衫', description: '柔和线条', mediaIds: [productMedia[2].id] },
    ],
  });
  raw.saveContact(merchant.id, {
    schemaVersion: 2, name: '林然', phone: '138 0013 8000', address: '杭州市余杭区合成路 88 号',
    wechatId: 'lin_studio', qrMediaId: qrMedia.id,
  });
  checks.push('隔离本地服务与合成种子数据入库（商家/标签/3 款多图/首页/联系二维码；商家已绑定微信用于校验解绑入口隐藏）');

  browser = await launchHeadlessBrowser({ width: 1440, height: 900 });
  const page = await openPage('main', { width: 1440, height: 900, mobile: false });

  // --- /admin credentials alignment ---
  await page.navigate(base + '/admin/');
  await page.waitFor('!document.querySelector("#login-fields").hidden && !document.querySelector("#login-submit").disabled');
  await fill(page, '#admin-account', ADMIN_USERNAME);
  await fill(page, '#admin-password', ADMIN_PASSWORD);
  await page.evaluate('document.querySelector("#login-submit").click()');
  await page.waitFor('!document.querySelector("#admin-view").hidden && !document.querySelector("#refresh-merchants").disabled', 15000);
  await page.waitFor(`document.querySelector('#merchant-rows').textContent.includes(${JSON.stringify(merchantName)})`);
  const adminList = await page.evaluate(`(() => {
    const row = [...document.querySelectorAll('#merchant-rows tr')].find(row => row.textContent.includes(${JSON.stringify(merchantName)}));
    return {
      actions: [...row.querySelectorAll('[data-action]')].map(element => element.dataset.action),
      credentialLabel: row.querySelector('[data-action="mobile-login"]')?.textContent || '',
      boundText: row.querySelector('.binding')?.textContent || '',
      invite: row.querySelector('[data-action="invite"]') === null,
      unbind: row.querySelector('[data-action="unbind"]') === null,
    };
  })()`);
  assert.deepEqual(adminList.actions, ['build', 'config', 'mobile-login', 'permission']);
  assert.equal(adminList.credentialLabel, '登录凭证');
  assert.equal(adminList.boundText, '已绑定');
  assert.equal(adminList.invite, true);
  assert.equal(adminList.unbind, true);
  await shot(page, 'admin-list-1440');
  checks.push('/admin 列表隐藏旧 invite/unbind 入口，凭证按钮文案为「登录凭证」，账号操作顺序 build/config/mobile-login/permission');

  await page.evaluate(`(() => { const row = [...document.querySelectorAll('#merchant-rows tr')].find(row => row.textContent.includes(${JSON.stringify(merchantName)})); row.querySelector('[data-action="mobile-login"]').click(); })()`);
  await page.waitFor('document.querySelector("#merchant-login-dialog").open && !document.querySelector("#merchant-login-save").disabled');
  const firstDialog = await page.evaluate(`(() => ({
    heading: document.querySelector('#merchant-login-heading').textContent,
    entry: document.querySelector('#merchant-login-entry').value,
    phone: document.querySelector('#merchant-login-phone').value,
    password: document.querySelector('#merchant-login-password').value,
    passwordReadonly: document.querySelector('#merchant-login-password').readOnly,
    passwordInputs: document.querySelectorAll('#merchant-login-dialog input[type="password"]').length,
    saveText: document.querySelector('#merchant-login-save').textContent,
    copyDisabled: document.querySelector('#merchant-login-copy').disabled,
  }))()`);
  assert.equal(firstDialog.heading, '登录凭证');
  assert.equal(firstDialog.entry, base + '/m');
  assert.equal(firstDialog.phone, '');
  assert.equal(firstDialog.password, '');
  assert.equal(firstDialog.passwordReadonly, true);
  assert.equal(firstDialog.passwordInputs, 0);
  assert.equal(firstDialog.saveText, '生成初始密码');
  assert.equal(firstDialog.copyDisabled, true);
  await shot(page, 'admin-credential-empty-1440');
  await fill(page, '#merchant-login-phone', phone);
  await click(page, '#merchant-login-save');
  await page.waitFor('document.querySelector("#merchant-login-password").value.length === 16 && document.querySelector("#merchant-login-status").textContent.includes("仅显示一次")');
  oldPassword = await page.evaluate('document.querySelector("#merchant-login-password").value');
  assert.match(oldPassword, /^[A-Za-z0-9]{16}$/);
  assert.notEqual(oldPassword, phone);
  await page.waitFor('!document.querySelector("#merchant-login-copy").disabled');
  await click(page, '#merchant-login-copy');
  await page.waitFor('Array.isArray(window.__copiedTexts) && window.__copiedTexts.length >= 1');
  const copiedFirst = await page.evaluate('window.__copiedTexts[window.__copiedTexts.length - 1]');
  assert.ok(copiedFirst.includes('登录入口：' + base + '/m'), 'copied entry: ' + copiedFirst.replace(/登录密码：.*/, '登录密码：<redacted>'));
  assert.ok(copiedFirst.includes('登录手机号：' + phone));
  assert.ok(copiedFirst.includes('登录密码：' + oldPassword));
  await click(page, '#merchant-login-close');
  await page.waitFor('!document.querySelector("#merchant-login-dialog").open');
  await page.evaluate(`(() => { const row = [...document.querySelectorAll('#merchant-rows tr')].find(row => row.textContent.includes(${JSON.stringify(merchantName)})); row.querySelector('[data-action="mobile-login"]').click(); })()`);
  await page.waitFor('document.querySelector("#merchant-login-dialog").open && !document.querySelector("#merchant-login-save").disabled');
  const reopened = await page.evaluate(`(() => ({
    phone: document.querySelector('#merchant-login-phone').value,
    password: document.querySelector('#merchant-login-password').value,
    saveText: document.querySelector('#merchant-login-save').textContent,
    copyDisabled: document.querySelector('#merchant-login-copy').disabled,
  }))()`);
  assert.equal(reopened.phone, phone);
  assert.equal(reopened.password, '');
  assert.equal(reopened.saveText, '重置密码');
  assert.equal(reopened.copyDisabled, true);
  await click(page, '#merchant-login-save');
  await page.waitFor('document.querySelector("#merchant-login-password").value.length === 16 && document.querySelector("#merchant-login-password").value !== ' + JSON.stringify(oldPassword) + ' && document.querySelector("#merchant-login-status").textContent.includes("仅显示一次")');
  newPassword = await page.evaluate('document.querySelector("#merchant-login-password").value');
  assert.match(newPassword, /^[A-Za-z0-9]{16}$/);
  assert.notEqual(newPassword, oldPassword);
  await page.waitFor('!document.querySelector("#merchant-login-copy").disabled');
  await click(page, '#merchant-login-copy');
  await page.waitFor('Array.isArray(window.__copiedTexts) && window.__copiedTexts.length >= 2');
  const copiedSecond = await page.evaluate('window.__copiedTexts[window.__copiedTexts.length - 1]');
  assert.ok(copiedSecond.includes('登录密码：' + newPassword));
  assert.ok(!copiedSecond.includes(oldPassword));
  await page.evaluate(`(() => { const input = document.querySelector('#merchant-login-password'); input.value = '•'.repeat(input.value.length); })()`);
  await shot(page, 'admin-credential-reset-1440');
  await click(page, '#merchant-login-close');
  await page.waitFor('!document.querySelector("#merchant-login-dialog").open');
  checks.push('/admin 凭证弹窗：统一入口、唯一手机号、服务端生成 16 位一次性密码仅显示一次、关闭重开清空、重置生成不同密码、一键复制登录信息');

  // --- /m mobile login: old password fails, new password succeeds ---
  await setViewport(page, 390, 844, true);
  await page.navigate(base + '/m/');
  await page.waitFor('Boolean(document.querySelector("#login-form"))');
  await fill(page, '#login-form [name=phone]', phone);
  await fill(page, '#login-form [name=password]', oldPassword);
  await submit(page, '#login-form');
  await page.waitFor('Boolean(document.querySelector("#login-form .form-error")) && document.querySelector("#login-form .form-error").textContent.length > 0', 10000);
  assert.match(await page.evaluate('document.querySelector("#login-form .form-error").textContent'), /手机号或密码不正确/);
  await fill(page, '#login-form [name=phone]', phone);
  await fill(page, '#login-form [name=password]', newPassword);
  await submit(page, '#login-form');
  await page.waitFor('document.querySelectorAll(".bottom-nav [data-nav]").length === 4 && Boolean(document.querySelector("[data-action=new-product]")) && !document.querySelector(".loading-state")', 15000);
  const shellInfo = await page.evaluate(`(() => ({
    nav: [...document.querySelectorAll('.bottom-nav [data-nav]')].map(element => ({ key: element.dataset.nav, text: element.textContent.trim() })),
    preview: document.querySelector('[data-action="visitor-preview"]') === null,
    storedPhone: localStorage.getItem('card-mobile-phone'),
    active: document.querySelector('.bottom-nav [aria-current="page"]')?.dataset.nav || '',
  }))()`);
  assert.deepEqual(shellInfo.nav, [
    { key: 'home', text: '首页' }, { key: 'products', text: '款式' },
    { key: 'contact', text: '联系' }, { key: 'card', text: '名片' },
  ]);
  assert.equal(shellInfo.preview, true);
  assert.equal(shellInfo.storedPhone, phone);
  assert.equal(shellInfo.active, 'products');
  checks.push('/m 旧密码登录失败、新密码登录成功；底部 4 Tab=首页/款式/联系/名片；header 无预览按钮；登录手机号写入 localStorage');

  // --- Products tab: tag multi-select, create tag, duplicate error, save/reopen, failure tolerance ---
  await page.waitFor('document.querySelectorAll(".product-card").length === 3', 15000);
  await click(page, `[data-product-edit="${p1.id}"]`);
  await page.waitFor('Boolean(document.querySelector("#product-form")) && document.querySelectorAll(".tag-chip").length === 2', 15000);
  const initialTags = await page.evaluate(`(() => [...document.querySelectorAll('.tag-chip')].map(button => ({ id: button.dataset.productTag, text: button.textContent.trim(), pressed: button.getAttribute('aria-pressed') })))()`);
  assert.deepEqual(initialTags.map(tag => tag.text), ['当季新款', '经典常青']);
  assert.deepEqual(initialTags.map(tag => tag.pressed), ['true', 'false']);
  await shot(page, 'card-accept-product-tags-390');
  await click(page, '[data-action=new-tag]');
  await page.waitFor('Boolean(document.querySelector("#dialog-text"))');
  await fill(page, '#dialog-text', '婚礼系列');
  await page.evaluate('document.querySelector("[data-dialog-submit]").click()');
  await page.waitFor('!document.querySelector("#dialog-root [role=dialog]") && document.querySelectorAll(".tag-chip").length === 3', 10000);
  const createdTags = await page.evaluate(`(() => [...document.querySelectorAll('.tag-chip')].map(button => ({ id: button.dataset.productTag, text: button.textContent.trim(), pressed: button.getAttribute('aria-pressed') })))()`);
  newTag = { id: createdTags.find(tag => tag.text === '婚礼系列').id, name: '婚礼系列' };
  assert.equal(createdTags.find(tag => tag.id === newTag.id).pressed, 'true');
  const tagsAfterCreate = await pageJson(page, '/api/mobile/tags');
  assert.equal(tagsAfterCreate.data.items.length, 3);
  await click(page, '[data-action=new-tag]');
  await page.waitFor('Boolean(document.querySelector("#dialog-text"))');
  await fill(page, '#dialog-text', '当季新款');
  await page.evaluate('document.querySelector("[data-dialog-submit]").click()');
  await page.waitFor('Boolean(document.querySelector("#dialog-error") && !document.querySelector("#dialog-error").hidden)');
  assert.match(await page.evaluate('document.querySelector("#dialog-error").textContent'), /已有同名标签/);
  assert.equal(await page.evaluate('Boolean(document.querySelector("#dialog-root [role=dialog]"))'), true);
  await click(page, '#dialog-root [data-dialog-close]');
  await page.waitFor('!document.querySelector("#dialog-root [role=dialog]")');
  await click(page, `[data-product-tag="${tagB.id}"]`);
  await click(page, '[data-action=save-product]');
  await page.waitFor('Boolean(document.querySelector(".product-card")) && document.querySelector("#toast").textContent.includes("款式已保存")', 15000);
  let productAfter = await pageJson(page, '/api/mobile/products/' + encodeURIComponent(p1.id));
  assert.ok(productAfter.data.product.tagIds.includes(tagA.id) && productAfter.data.product.tagIds.includes(newTag.id) && productAfter.data.product.tagIds.includes(tagB.id));
  await click(page, `[data-product-edit="${p1.id}"]`);
  await page.waitFor('Boolean(document.querySelector("#product-form")) && document.querySelectorAll(".tag-chip").length === 3', 15000);
  const reopenedTags = await page.evaluate(`(() => [...document.querySelectorAll('.tag-chip')].map(button => ({ id: button.dataset.productTag, text: button.textContent.trim(), pressed: button.getAttribute('aria-pressed') })))()`);
  assert.equal(reopenedTags.find(tag => tag.id === tagA.id).pressed, 'true');
  assert.equal(reopenedTags.find(tag => tag.id === tagB.id).pressed, 'true');
  assert.equal(reopenedTags.find(tag => tag.id === newTag.id).pressed, 'true');
  await page.evaluate(`document.querySelector('[data-action=close-editor]').click()`);
  await page.waitFor('Boolean(document.querySelector("[data-action=new-product]")) && !document.querySelector(".loading-state")', 10000);
  checks.push('款式编辑：展示标签多选、新建标签并自动选中、重名错误保持弹窗、保存后 API 与再次打开回显');

  // --- Contact tab: black card preview + edit/save ---
  await click(page, '[data-nav=contact]');
  await page.waitFor('Boolean(document.querySelector("#contact-form [data-bind=name]")) && !document.querySelector(".loading-state")', 15000);
  const contactPreview = await page.evaluate(`(() => {
    const card = document.querySelector('[data-contact-preview]');
    const style = card ? getComputedStyle(card) : null;
    return {
      hasPreview: Boolean(card),
      background: style?.backgroundColor || '',
      text: card?.innerText || '',
      values: Object.fromEntries([...document.querySelectorAll('#contact-form [data-bind]')].map(input => [input.dataset.bind, input.value])),
      save: Boolean(document.querySelector('#contact-form [data-save]')),
    };
  })()`);
  assert.equal(contactPreview.hasPreview, true);
  assert.ok(contactPreview.background.includes('rgb(24, 24, 27)'), 'black contact preview: ' + contactPreview.background);
  assert.ok(contactPreview.text.includes(brandName) && contactPreview.text.includes('138 0013 8000'));
  assert.equal(contactPreview.values.wechatId, 'lin_studio');
  await fill(page, '#contact-form [data-bind=wechatId]', 'lin_studio_new');
  await fill(page, '#contact-form [data-bind=address]', '杭州市西湖区验收路 1 号');
  await shot(page, 'card-accept-contact-390');
  await submit(page, '#contact-form');
  await page.waitFor('!document.querySelector("#contact-form [data-save]").disabled && document.querySelector("#toast").textContent.includes("保存")', 15000);
  const contactAfter = await pageJson(page, '/api/mobile/contact');
  assert.equal(contactAfter.data.wechatId, 'lin_studio_new');
  assert.equal(contactAfter.data.address, '杭州市西湖区验收路 1 号');
  assert.ok(await page.evaluate('document.querySelector("[data-contact-preview]").innerText.includes("lin_studio_new") && document.querySelector("[data-contact-preview]").innerText.includes("杭州市西湖区验收路 1 号")'));
  checks.push('联系页：炭黑名片预览 + 表单编辑保存，保存后 API 与预览同步更新');

  // --- Card tab: poster preview, 3 styles persisted, copy link, poster modal ---
  await click(page, '[data-nav=card]');
  await page.waitFor('Boolean(document.querySelector("[data-card-poster-preview]"))', 15000);
  await waitCardReady(page);
  const cardInfo = await pageJson(page, '/api/mobile/card');
  assert.equal(cardInfo.status, 200);
  slug = cardInfo.data.slug;
  assert.match(slug, /^[A-Za-z0-9_-]{8,32}$/);
  const initialPreview = await page.evaluate(`(() => ({ style: [...document.querySelectorAll('[data-poster-style]')].map(button => [button.dataset.posterStyle, button.getAttribute('aria-pressed')]), src: document.querySelector('[data-card-poster-preview]').src, width: document.querySelector('[data-card-poster-preview]').getBoundingClientRect().width, link: document.querySelector('[data-card-link]').textContent, account: document.querySelector('[data-account-phone]').textContent, hasLogout: Boolean(document.querySelector('[data-action="logout"]')) }))()`);
  assert.deepEqual(initialPreview.style, [['minimal', 'true'], ['gallery', 'false'], ['single', 'false']]);
  assert.ok(initialPreview.width >= 180 && initialPreview.width <= 245, 'poster preview width: ' + initialPreview.width);
  assert.equal(initialPreview.link, base + '/c/' + slug);
  assert.equal(initialPreview.account, phone);
  assert.equal(initialPreview.hasLogout, true);
  const styleUrls = { minimal: initialPreview.src };
  await shot(page, 'card-accept-card-minimal-390');
  for (const style of ['gallery', 'single', 'gallery']) {
    const previous = await page.evaluate('document.querySelector("[data-card-poster-preview]").src');
    await click(page, `[data-poster-style="${style}"]`);
    await page.waitFor(`document.querySelector('[data-poster-style="${style}"]').getAttribute('aria-pressed') === 'true' && (() => { const image = document.querySelector('[data-card-poster-preview]'); return Boolean(image && image.complete && image.naturalWidth === 750 && image.naturalHeight === 1200 && image.src && image.src !== ${JSON.stringify(previous)}); })()`, 20000);
    const saved = await pageJson(page, '/api/mobile/card');
    assert.equal(saved.data.posterStyle, style);
    if (!styleUrls[style]) styleUrls[style] = await page.evaluate('document.querySelector("[data-card-poster-preview]").src');
    if (style === 'gallery') await shot(page, 'card-accept-card-gallery-390');
    if (style === 'single') await shot(page, 'card-accept-card-single-390');
  }
  assert.equal(new Set(Object.values(styleUrls)).size, 3, 'three poster styles must produce distinct images');
  await click(page, '[data-action=card-copy-link]');
  await page.waitFor(`Array.isArray(window.__copiedTexts) && window.__copiedTexts.includes(${JSON.stringify(base + '/c/' + slug)}) && document.querySelector('#toast').textContent.includes('已复制名片链接')`);
  await click(page, '[data-action=card-poster-open]');
  await page.waitFor('Boolean(document.querySelector("#card-poster-image"))', 20000);
  await page.waitFor('document.querySelector("#card-poster-image").complete && document.querySelector("#card-poster-image").naturalWidth === 750 && document.querySelector("#card-poster-image").naturalHeight === 1200', 20000);
  const modalStats = await page.evaluate(posterStatsScript());
  assert.equal(modalStats.width, 750);
  assert.equal(modalStats.height, 1200);
  assert.equal(modalStats.isPng, true);
  assert.ok(modalStats.alt.includes(brandName));
  assert.match(modalStats.tip, /长按图片保存到相册/);
  assert.equal(modalStats.hasDownload, true);
  assert.equal(modalStats.hasClose, true);
  assert.ok(modalStats.dark > 1500, 'QR dark modules: ' + JSON.stringify(modalStats));
  assert.ok(modalStats.light > 8000, 'QR light modules: ' + JSON.stringify(modalStats));
  assert.ok(modalStats.dark + modalStats.light > modalStats.total * 0.4, 'QR area must not be blank');
  posterRuns.push({ style: 'gallery', ...modalStats });
  await shot(page, 'card-accept-poster-modal-390');
  await click(page, '#dialog-root [data-dialog-close]');
  await page.waitFor('!document.querySelector("#dialog-root [role=dialog]")');
  assert.equal(await page.evaluate('document.activeElement?.dataset?.action'), 'card-poster-open');
  await click(page, '[data-action=card-poster-open]');
  await page.waitFor('Boolean(document.querySelector("#card-poster-image"))', 20000);
  await pressEscape(page);
  await page.waitFor('!document.querySelector("#dialog-root [role=dialog]") && document.activeElement?.dataset?.action === "card-poster-open"');
  checks.push('名片 Tab：竖版海报预览、3 样式切换持久化且视觉不同、复制公网链接、生成海报 750×1200 PNG（二维码黑白模块/长按提示/下载/关闭/ESC/焦点恢复）');

  // Reload: session, phone localStorage and saved style persist
  await page.navigate(base + '/m/');
  await page.waitFor('Boolean(document.querySelector("[data-nav=card]")) && !document.querySelector(".loading-state")', 15000);
  assert.equal(await page.evaluate('localStorage.getItem("card-mobile-phone")'), phone);
  await click(page, '[data-nav=card]');
  await page.waitFor('Boolean(document.querySelector("[data-card-poster-preview]"))', 15000);
  await waitCardReady(page);
  assert.equal(await page.evaluate('document.querySelector("[data-poster-style=gallery]").getAttribute("aria-pressed")'), 'true');
  checks.push('刷新后手机会话、localStorage 手机号与名片海报样式 gallery 均保持');

  // --- Showcase drawer ---
  await openRule(page, 'showcase', '对外展示设置');
  await page.waitFor('document.querySelectorAll("[data-showcase-tag]").length === 3');
  const showcaseInitial = await page.evaluate(`(() => ({
    desc: document.querySelector('.panel-desc')?.textContent || '',
    summary: document.querySelector('[data-showcase-summary]').textContent,
    tags: [...document.querySelectorAll('[data-showcase-tag]')].map(button => ({ id: button.dataset.showcaseTag, text: button.textContent.trim(), checked: button.getAttribute('aria-checked') })),
  }))()`);
  assert.match(showcaseInitial.desc, /不设款数上限/);
  assert.equal(showcaseInitial.summary, '当前展示 3 个标签 / 5 款');
  assert.ok(showcaseInitial.tags.every(tag => tag.checked === 'true'));
  await shot(page, 'card-accept-showcase-initial-390');
  await click(page, `[data-showcase-tag="${newTag.id}"]`);
  await page.waitFor(`document.querySelector('[data-showcase-tag="${newTag.id}"]').getAttribute('aria-checked') === 'false' && document.querySelector('[data-showcase-summary]').textContent === '当前展示 2 个标签 / 4 款'`);
  const productSelector = `[data-showcase-product="${tagA.id}:${p1.id}"]`;
  await click(page, productSelector);
  await page.waitFor(`document.querySelector(${JSON.stringify(productSelector)}).getAttribute('aria-pressed') === 'true' && document.querySelector('[data-showcase-summary]').textContent === '当前展示 2 个标签 / 3 款'`);
  await click(page, `[data-showcase-all="${tagA.id}"]`);
  await page.waitFor(`document.querySelector(${JSON.stringify(productSelector)}).getAttribute('aria-pressed') === 'false'`);
  assert.equal(await page.evaluate('document.querySelector("[data-showcase-summary]").textContent'), '当前展示 2 个标签 / 4 款');
  await click(page, '[data-showcase-reset]');
  await page.waitFor('document.querySelector("[data-showcase-summary]").textContent === "当前展示 3 个标签 / 5 款"');
  assert.equal(await page.evaluate('document.querySelector(\'[data-showcase-tag="' + newTag.id + '"]\').getAttribute("aria-checked")'), 'true');
  await click(page, `[data-showcase-tag="${newTag.id}"]`);
  await click(page, productSelector);
  await page.waitFor(`document.querySelector(${JSON.stringify(productSelector)}).getAttribute('aria-pressed') === 'true' && document.querySelector('[data-showcase-summary]').textContent === '当前展示 2 个标签 / 3 款'`);
  await shot(page, 'card-accept-showcase-final-390');
  await click(page, '[data-showcase-save]');
  await page.waitFor('!document.querySelector("#dialog-root [role=dialog]") && document.querySelector("#toast").textContent.includes("对外展示设置已保存")', 15000);
  const showcaseSaved = await pageJson(page, '/api/mobile/card');
  assert.equal(showcaseSaved.data.showcase.mode, 'selected');
  const selectedTabIds = showcaseSaved.data.tags.filter(tag => tag.id !== newTag.id).map(tag => tag.id);
  const savedTabs = new Map(showcaseSaved.data.showcase.tabs.map(tab => [tab.tagId, tab.hiddenProductIds]));
  assert.deepEqual([...savedTabs.keys()], selectedTabIds);
  assert.deepEqual(savedTabs.get(tagA.id), [p1.id]);
  assert.equal(savedTabs.has(newTag.id), false);
  assert.match(await page.evaluate('document.querySelector(\'[data-card-rule="showcase"]\').innerText'), /2 个标签 \/ 3 款/);
  const overviewAfterShowcase = await nodeJson('/api/visitor/cards/' + slug + '/overview');
  assert.equal(overviewAfterShowcase.status, 200);
  assert.deepEqual(overviewAfterShowcase.data.tags.map(tag => tag.id).sort(), selectedTabIds.slice().sort());
  assert.equal(overviewAfterShowcase.data.tags.find(tag => tag.id === tagA.id).count, 1);
  const productsAfterShowcase = await nodeJson('/api/visitor/cards/' + slug + '/products?tagId=' + encodeURIComponent(tagA.id));
  assert.equal(productsAfterShowcase.status, 200);
  assert.deepEqual(productsAfterShowcase.data.items.map(item => item.id), [p2.id]);
  const visitorPage = await openPage('visitor', { width: 390, height: 844, mobile: true });
  await visitorPage.navigate(base + '/c/' + slug);
  await visitorPage.waitFor('document.querySelectorAll(".visitor-tab").length === 3', 15000);
  await click(visitorPage, '.visitor-tab[data-tab="products"]');
  await visitorPage.waitFor('document.querySelectorAll(".tag-tab").length === 2', 15000);
  const visitorTags = await visitorPage.evaluate(`(() => [...document.querySelectorAll('.tag-tab')].map(node => ({ id: node.dataset.tagId, name: node.textContent.trim() })))()`);
  assert.ok(visitorTags.some(tag => tag.id === tagA.id));
  assert.ok(visitorTags.every(tag => !tag.name.includes('婚礼系列')));
  await click(visitorPage, `.tag-tab[data-tag-id="${tagA.id}"]`);
  await visitorPage.waitFor('Boolean(document.querySelector(".products-view")) && !document.querySelector(".products-loading") && document.querySelectorAll(".product-card").length === 1', 15000);
  const visitorProductsText = await visitorPage.evaluate('document.querySelector(".products-view").innerText');
  assert.ok(visitorProductsText.includes('柔和针织衫'));
  assert.ok(!visitorProductsText.includes('挺括白衬衫'));
  checks.push('对外展示设置：标签选择/隐藏单款/单标签全部展示/重置草稿/保存；访客 API 与 /c/:slug 页面真实生效（隐藏款不展示、未选标签无 Tab）');

  // --- Questionnaire drawer ---
  await openRule(page, 'questionnaire', '访客问卷设置');
  await page.waitFor('document.querySelectorAll("[data-questionnaire-row]").length === 3');
  assert.equal(await page.evaluate('document.querySelector("[data-questionnaire-enabled]").getAttribute("aria-checked")'), 'true');
  for (let index = 0; index < 3; index++) await click(page, '[data-q-add]');
  await page.waitFor('document.querySelectorAll("[data-questionnaire-row]").length === 6 && document.querySelector("[data-q-add]").disabled === true');
  assert.match(await page.evaluate('document.querySelector("#dialog-root [role=dialog]").innerText'), /最多 6 项问题/);
  await click(page, '[data-q-delete="5"]');
  await page.waitFor('document.querySelectorAll("[data-questionnaire-row]").length === 5 && document.querySelector("[data-q-add]").disabled === false');
  await click(page, '[data-q-add]');
  await page.waitFor('document.querySelectorAll("[data-questionnaire-row]").length === 6 && document.querySelector("[data-q-add]").disabled === true');
  await fill(page, '[data-q-label="2"]', '门店名称');
  await fill(page, '[data-q-label="3"]', '公司名称');
  await fill(page, '[data-q-label="4"]', '采购渠道');
  await click(page, '[data-q-required="1"]');
  await page.waitFor('document.querySelector(\'[data-q-required="1"]\').getAttribute("aria-pressed") === "false" && document.querySelector(\'[data-q-required="1"]\').textContent.trim() === "选填"');
  const questionnairePutBefore = page.requests.filter(request => request.method === 'PUT' && request.path === '/api/mobile/card/questionnaire').length;
  await click(page, '[data-questionnaire-save]');
  await page.waitFor('document.querySelector("[data-panel-error]") && !document.querySelector("[data-panel-error]").hidden');
  assert.match(await page.evaluate('document.querySelector("[data-panel-error]").textContent'), /请填写每个问题的文案/);
  assert.equal(page.requests.filter(request => request.method === 'PUT' && request.path === '/api/mobile/card/questionnaire').length, questionnairePutBefore);
  await fill(page, '[data-q-label="5"]', '您的称呼');
  await click(page, '[data-questionnaire-save]');
  await page.waitFor('document.querySelector("[data-panel-error]").textContent.includes("不能重复")');
  assert.equal(await page.evaluate('Boolean(document.querySelector("#dialog-root [role=dialog]"))'), true);
  await fill(page, '[data-q-label="5"]', '店铺名称');
  await click(page, '[data-questionnaire-enabled]');
  await page.waitFor('document.querySelector("[data-questionnaire-enabled]").getAttribute("aria-checked") === "false" && document.querySelector("#dialog-root [role=dialog]").innerText.includes("访客无需填写，直接查看联系方式")');
  await click(page, '[data-questionnaire-enabled]');
  await page.waitFor('document.querySelector("[data-questionnaire-enabled]").getAttribute("aria-checked") === "true"');
  await shot(page, 'card-accept-questionnaire-390');
  await click(page, '[data-questionnaire-save]');
  await page.waitFor('!document.querySelector("#dialog-root [role=dialog]") && document.querySelector("#toast").textContent.includes("访客问卷已保存")', 15000);
  const savedQuestionnaire = await pageJson(page, '/api/mobile/card');
  assert.equal(savedQuestionnaire.data.questionnaire.enabled, true);
  assert.deepEqual(savedQuestionnaire.data.questionnaire.fields.map(field => field.label), ['您的称呼', '微信号', '门店名称', '公司名称', '采购渠道', '店铺名称']);
  assert.deepEqual(savedQuestionnaire.data.questionnaire.fields.map(field => field.required), [true, false, true, false, false, false]);
  let overviewQuestionnaire = await nodeJson('/api/visitor/cards/' + slug + '/overview');
  assert.equal(overviewQuestionnaire.data.questionnaire.enabled, true);
  assert.equal(overviewQuestionnaire.data.questionnaire.fields.length, 6);
  assert.equal(overviewQuestionnaire.data.contactLocked, true);
  assert.match(await page.evaluate('document.querySelector(\'[data-card-rule="questionnaire"]\').innerText'), /6 项问题/);
  await openRule(page, 'questionnaire', '访客问卷设置');
  await page.waitFor('document.querySelectorAll("[data-questionnaire-row]").length === 6');
  await click(page, '[data-questionnaire-enabled]');
  await click(page, '[data-questionnaire-save]');
  await page.waitFor('!document.querySelector("#dialog-root [role=dialog]") && document.querySelector("#toast").textContent.includes("访客问卷已保存")', 15000);
  overviewQuestionnaire = await nodeJson('/api/visitor/cards/' + slug + '/overview');
  assert.equal(overviewQuestionnaire.data.questionnaire.enabled, false);
  assert.equal(overviewQuestionnaire.data.contactLocked, false);
  await openRule(page, 'questionnaire', '访客问卷设置');
  await page.waitFor('document.querySelectorAll("[data-questionnaire-row]").length === 6');
  assert.equal(await page.evaluate('document.querySelector("[data-questionnaire-enabled]").getAttribute("aria-checked")'), 'false');
  await click(page, '[data-questionnaire-enabled]');
  await click(page, '[data-questionnaire-save]');
  await page.waitFor('!document.querySelector("#dialog-root [role=dialog]") && document.querySelector("#toast").textContent.includes("访客问卷已保存")', 15000);
  overviewQuestionnaire = await nodeJson('/api/visitor/cards/' + slug + '/overview');
  assert.equal(overviewQuestionnaire.data.questionnaire.enabled, true);
  assert.equal(overviewQuestionnaire.data.contactLocked, true);
  checks.push('访客问卷设置：总开关、最多 6 项增删改、必填/选填切换、空值与重名校验阻止提交、保存后访客 API 与开关禁用态生效');

  // --- Notification drawer (WeCom only) ---
  await openRule(page, 'notifications', '留言通知');
  await page.waitFor('Boolean(document.querySelector("[data-notification-status-chip]")) && Boolean(document.querySelector("[data-notification-enable]")) === false', 10000).catch(() => {});
  await page.waitFor('Boolean(document.querySelector("[data-notification-status-chip]")) && !document.querySelector("[data-notification-save]").disabled', 10000);
  const notificationInitial = await page.evaluate(`(() => ({
    text: document.querySelector('#dialog-root [role=dialog]').innerText,
    status: document.querySelector('[data-notification-status-chip]').textContent,
    example: document.querySelector('[data-notification-example]')?.innerText || '',
  }))()`);
  assert.ok(!/个人微信|微信推送|模拟通知/.test(notificationInitial.text), 'notification drawer must be WeCom-only: ' + notificationInitial.text);
  assert.ok(notificationInitial.text.includes('企业微信群') && notificationInitial.text.includes('群机器人') && notificationInitial.text.includes('Webhook'));
  for (const expected of ['名片工具 · 新留言', '账号：', '来源：', '提交时间：', '门店名称：', '店铺名称：']) {
    assert.ok(notificationInitial.example.includes(expected), 'notification example missing ' + expected + ': ' + notificationInitial.example);
  }
  await click(page, '[data-notification-test]');
  await page.waitFor('document.querySelector("[data-panel-error]") && !document.querySelector("[data-panel-error]").hidden');
  assert.match(await page.evaluate('document.querySelector("[data-panel-error]").textContent'), /请先保存企业微信群绑定/);
  assert.equal(wecomFetches.length, 0);
  await fill(page, '[data-notification-group]', '女装客服群');
  await fill(page, '[data-notification-webhook]', 'https://example.com/not-wecom');
  await click(page, '[data-notification-save]');
  await page.waitFor('document.querySelector("[data-panel-error]") && document.querySelector("[data-panel-error]").textContent.includes("Webhook")', 10000);
  assert.equal(await page.evaluate('document.querySelector("[data-notification-group]").value'), '女装客服群');
  assert.equal(await page.evaluate('document.querySelector("[data-notification-webhook]").value'), 'https://example.com/not-wecom');
  assert.equal(wecomFetches.length, 0);
  const validWebhook = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=' + 'a'.repeat(32);
  await fill(page, '[data-notification-webhook]', validWebhook);
  await click(page, '[data-notification-save]');
  await page.waitFor('document.querySelector("[data-notification-status-chip]").textContent === "待测试" && document.querySelector("[data-notification-webhook]").value === ""', 10000);
  let notificationSettings = await pageJson(page, '/api/mobile/notifications');
  assert.equal(notificationSettings.data.mode, 'wecom');
  assert.equal(notificationSettings.data.enabled, false);
  assert.equal(notificationSettings.data.groupName, '女装客服群');
  assert.match(await page.evaluate('document.querySelector("#dialog-root [role=dialog]").innerText'), /已绑定，如需更换请粘贴新的 Webhook 地址/);
  await click(page, '[data-notification-enabled]');
  await page.waitFor('document.querySelector("[data-notification-enabled]").getAttribute("aria-checked") === "true"');
  await click(page, '[data-notification-save]');
  await page.waitFor('document.querySelector("[data-panel-error]") && document.querySelector("[data-panel-error]").textContent.includes("请先发送测试消息")', 10000);
  assert.equal(await page.evaluate('document.querySelector("[data-notification-enabled]").getAttribute("aria-checked")'), 'false');
  notificationSettings = await pageJson(page, '/api/mobile/notifications');
  assert.equal(notificationSettings.data.enabled, false);
  assert.equal(wecomFetches.length, 0);
  await shot(page, 'card-accept-notification-unverified-390');
  await click(page, '[data-notification-test]');
  await page.waitFor('document.querySelector("[data-notification-status-chip]").textContent === "已验证" && document.querySelector("[data-notification-notice]")?.textContent.includes("测试消息已发送")', 15000);
  assert.equal(wecomFetches.length, 1);
  assert.ok(wecomFetches[0].url.startsWith('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key='));
  assert.equal(wecomFetches[0].method, 'POST');
  assert.equal(wecomFetches[0].body?.msgtype, 'text');
  assert.ok(wecomFetches[0].body?.text?.content.includes('名片工具 · 群通知测试'));
  assert.ok(wecomFetches[0].body?.text?.content.includes('女装客服群'));
  notificationSettings = await pageJson(page, '/api/mobile/notifications');
  assert.equal(notificationSettings.data.lastTestResult, 'succeeded');
  assert.equal(notificationSettings.data.status, 'verified');
  await shot(page, 'card-accept-notification-verified-390');
  await click(page, '[data-notification-enabled]');
  await page.waitFor('document.querySelector("[data-notification-enabled]").getAttribute("aria-checked") === "true"');
  await click(page, '[data-notification-save]');
  await page.waitFor('document.querySelector("[data-notification-notice]")?.textContent.includes("已开启留言通知")', 10000);
  notificationSettings = await pageJson(page, '/api/mobile/notifications');
  assert.equal(notificationSettings.data.enabled, true);
  assert.equal(notificationSettings.data.status, 'verified');
  assert.ok(!/个人微信|微信推送/.test(await page.evaluate('document.querySelector("#dialog-root [role=dialog]").innerText')));
  await shot(page, 'card-accept-notification-enabled-390');
  await closeDialog(page);
  checks.push('留言通知：仅企业微信群 Webhook、群名与示例文本、错误地址与未测试开启错误提示、假企微测试送达 1 次、开启后状态已验证；无个人微信通道');

  // --- Access switch immediate effect ---
  await click(page, '[data-card-access]');
  await page.waitFor('document.querySelector("[data-card-access]").getAttribute("aria-checked") === "false" && document.querySelector("#toast").textContent.includes("已暂停访客访问")', 10000);
  const pausedOverview = await nodeJson('/api/visitor/cards/' + slug + '/overview');
  assert.equal(pausedOverview.status, 404);
  assert.equal(pausedOverview.data?.error?.code, 'visitor_card_not_found');
  await page.waitFor('!document.querySelector("[data-card-access]").disabled');
  await click(page, '[data-card-access]');
  await page.waitFor('document.querySelector("[data-card-access]").getAttribute("aria-checked") === "true" && document.querySelector("#toast").textContent.includes("已恢复访客访问")', 10000);
  const resumedOverview = await nodeJson('/api/visitor/cards/' + slug + '/overview');
  assert.equal(resumedOverview.status, 200);
  checks.push('名片对外访问开关即时生效：暂停后访客 overview 404，恢复后 200');

  // --- Responsive 320/390/430 screens and drawers ---
  for (const width of [320, 390, 430]) {
    await setViewport(page, width, 844, true);
    await page.evaluate('window.scrollTo(0, 0)');
    await click(page, '[data-nav=products]');
    await page.waitFor('Boolean(document.querySelector("[data-action=new-product]")) && document.querySelectorAll(".product-card").length === 3 && !document.querySelector(".loading-state")', 15000);
    await checkLayout(page, 'products-' + width, width);
    await shot(page, `card-accept-products-${width}`);
    await click(page, '[data-nav=contact]');
    await page.waitFor('Boolean(document.querySelector("#contact-form [data-bind=name]")) && !document.querySelector(".loading-state")', 15000);
    await checkLayout(page, 'contact-' + width, width);
    await shot(page, `card-accept-contact-${width}`);
    await click(page, '[data-nav=home]');
    await page.waitFor('document.querySelectorAll("[data-module]").length === 6 && !document.querySelector(".loading-state")', 15000);
    await checkLayout(page, 'home-' + width, width);
    await shot(page, `card-accept-home-${width}`);
    await click(page, '[data-nav=card]');
    await page.waitFor('Boolean(document.querySelector("[data-card-poster-preview]"))', 15000);
    await waitCardReady(page);
    await checkLayout(page, 'card-' + width, width);
    await shot(page, `card-accept-card-${width}`);
    for (const [rule, title, label] of [
      ['showcase', '对外展示设置', 'showcase'],
      ['questionnaire', '访客问卷设置', 'questionnaire'],
      ['notifications', '留言通知', 'notifications'],
    ]) {
      await openRule(page, rule, title);
      if (rule === 'notifications') await page.waitFor('Boolean(document.querySelector("[data-notification-status-chip]")) && !document.querySelector("[data-notification-save]").disabled', 10000);
      await checkLayout(page, `${label}-${width}`, width);
      await shot(page, `card-accept-${label}-${width}`);
      await closeDialog(page);
    }
  }
  checks.push('320/390/430：首页/款式/联系/名片四屏与三个抽屉无横向溢出、关键控件≥43px，截图完成');

  // --- Account phone + logout ---
  await setViewport(page, 390, 844, true);
  const accountInfo = await page.evaluate('document.querySelector("[data-account-phone]").textContent');
  assert.equal(accountInfo, phone);
  await click(page, '[data-action=logout]');
  await page.waitFor('Boolean(document.querySelector("#dialog-root [role=dialog]"))');
  await click(page, '#dialog-root [data-dialog-submit]');
  await page.waitFor('Boolean(document.querySelector("#login-form"))', 15000);
  assert.equal(await page.evaluate('localStorage.getItem("card-mobile-phone")'), null);
  const loggedOutSession = await pageJson(page, '/api/mobile/auth/session');
  assert.equal(loggedOutSession.status, 401);
  checks.push('名片 Tab 底部显示当前登录手机号；退出登录返回登录页、清除本地手机号且会话失效');

  assert.equal(page.exceptions.length, 0, page.exceptions.join('\n'));
  assert.equal(blocked.length, 0, blocked.join('\n'));
  assert.equal(consoleErrors.length, 0, consoleErrors.join('\n'));
  assert.equal(exceptions.length, 0, exceptions.join('\n'));
  assert.equal(wecomFetches.length, 1, 'expected exactly one fake WeCom test delivery');
  const report = {
    passed: true, createdAt: new Date().toISOString(),
    method: 'isolated temp SQLite + fake WeCom fetch + fresh hidden Chromium profile; real DOM/CDP/HTTP; external requests blocked; no user browser or production',
    checks, screenshots, layoutChecks, posterRuns,
    wecomDeliveries: wecomFetches.length,
    blocked, consoleErrors, exceptions, expectedHttpStatusLogs,
    widths: [320, 390, 430],
    syntheticMerchant: { name: merchantName, slug },
  };
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: true, checks: checks.length, screenshots: screenshots.length, layoutChecks: layoutChecks.length, posterStyles: posterRuns.length, wecomDeliveries: wecomFetches.length, blocked: blocked.length, consoleErrors: consoleErrors.length, exceptions: exceptions.length }, null, 2));
} catch (error) {
  await writeFile(reportPath, JSON.stringify({ passed: false, checks, screenshots, layoutChecks, posterRuns, blocked, consoleErrors, exceptions, expectedHttpStatusLogs, error: error.stack }, null, 2));
  throw error;
} finally {
  await cleanup();
}
