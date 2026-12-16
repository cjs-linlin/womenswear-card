// Isolated end-to-end functional evidence for the redesigned /m mobile workbench.
// Temporary SQLite + fresh hidden Chromium profile + fake WeCom transport; no user browser,
// desktop, external network, production data or real notification delivery is used.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
import { garmentPng } from './fixture-image.mjs';
import { openLocalMerchantStore } from '../../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { createAsyncMerchantStore } from '../../../src/server/storage/contracts.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const evidenceDir = resolve(root, 'tests/evidence/mobile-merchant-h5');
const visualDir = join(evidenceDir, 'redesign-e2e');
const reportPath = join(evidenceDir, 'redesign-e2e-results.json');
await mkdir(visualDir, { recursive: true });

const ADMIN_USERNAME = 'mobile_admin';
const ADMIN_PASSWORD = 'LocalAdmin@2026!';
const TEMP_PREFIX = 'mobile-redesign-e2e-';
const SYNTHETIC_WEBHOOK = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=synthetic_test_key_1234';
const ALLOWED_EXPECTED_STATUSES = new Set(['400', '401', '404', '409', '500', '503']);
const REQUIRED_SHELL_PATHS = [
  '/m/', '/m/index.html', '/m/styles.css', '/m/card-poster.js', '/m/app.js', '/m/mobile-api.js',
  '/m/upload-queue.js', '/m/visitor-preview.js', '/m/visitor-preview.css', '/m/assets/lock.svg',
  '/m/manifest.webmanifest', '/m/icons/icon-192.png', '/m/icons/icon-512.png',
  '/admin/ui-kit/ui-kit.css', '/admin/ui-kit/tokens.css', '/admin/ui-kit/components.css', '/admin/ui-kit/loaders.css',
  '/admin/media-policy.js', '/admin/qr-code.js', '/admin/ui-kit/assets/fonts/Inter-latin-1.woff2',
  '/admin/assets/lucide/house.svg', '/admin/assets/lucide/id-card.svg', '/admin/assets/lucide/chevron-right.svg',
  '/admin/assets/lucide/chevron-down.svg', '/admin/assets/lucide/qr-code.svg', '/admin/assets/lucide/map-pin.svg',
  '/admin/assets/lucide/user.svg', '/admin/assets/lucide/lock.svg',
];

const PLANNED_CASES = [
  '隔离环境、总控自定义密码与旧会话失效',
  '登录页校验与 /m 手机号新密码登录',
  '款式列表搜索、分类胶囊与上下架切换',
  '新增款式上传组件全流程与保存',
  '款式操作菜单（编辑/设为主打/下架上架/删除/错误）',
  '分类管理全屏页、批量保存与草稿保留',
  '首页模块 Toggle（直接保存/失败回滚/409 刷新）',
  '首页六个编辑抽屉（脏关闭/hero 简介保留/视频保留）',
  '联系页黑卡与编辑联系方式抽屉',
  '名片页海报、样式、链接与海报弹窗',
  '对外展示、访客问卷、留言通知与对外访问设置',
  '访客预览四 Tab 打开与关闭',
  'SW 缓存 v6 与离线壳缓存',
  '退出登录与受保护接口 401',
  '最终不变量核对',
];

const pendingWait = ms => new Promise(resolveWait => setTimeout(resolveWait, ms));
const caseResults = new Map();
let currentCase = null;
const checks = [];
const screenshots = [];
const blocked = [];
const consoleErrors = [];
const expectedHttpStatusLogs = [];
const exceptions = [];
const environmentLimitations = [];
const wecomFetches = [];
const layoutChecks = [];
let disallowedNotificationCalls = 0;
let disallowedWechatCalls = 0;

function clip(value, limit = 220) {
  if (value === undefined) return '';
  let text;
  try { text = typeof value === 'string' ? value : JSON.stringify(value); } catch { text = String(value); }
  if (text === undefined) text = String(value);
  return text.length > limit ? text.slice(0, limit) + '…' : text;
}
function recordAssertion(entry) {
  if (currentCase) currentCase.assertions.push(entry);
  checks.push({ case: currentCase?.name || '', ...entry });
}
function check(label, condition, detail = '') {
  const passed = Boolean(condition);
  recordAssertion({ label, kind: 'condition', passed, detail: clip(detail) });
  if (!passed) throw new Error(label + (detail !== '' ? ' :: ' + detail : ''));
}
function checkEqual(label, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  const passed = a === e;
  recordAssertion({ label, kind: 'equal', passed, actual: clip(actual), expected: clip(expected) });
  if (!passed) throw new Error(`${label}: expected ${clip(expected)} got ${clip(actual)}`);
}
function checkMatch(label, value, pattern) {
  const passed = typeof value === 'string' && pattern.test(value);
  recordAssertion({ label, kind: 'match', passed, value: clip(value), pattern: String(pattern) });
  if (!passed) throw new Error(`${label}: ${clip(value)} does not match ${pattern}`);
}
function checkIncludes(label, haystack, needle) {
  const text = typeof haystack === 'string' ? haystack : String(haystack ?? '');
  const passed = text.includes(needle);
  recordAssertion({ label, kind: 'includes', passed, needle, haystack: clip(text, 300) });
  if (!passed) throw new Error(`${label}: ${clip(text, 300)} missing ${needle}`);
}
function checkNotIncludes(label, haystack, needle) {
  const text = typeof haystack === 'string' ? haystack : String(haystack ?? '');
  const passed = !text.includes(needle);
  recordAssertion({ label, kind: 'excludes', passed, needle, haystack: clip(text, 300) });
  if (!passed) throw new Error(`${label}: unexpected ${needle}`);
}
function limitation(label, detail) {
  const entry = { case: currentCase?.name || '', label, detail: clip(detail, 300) };
  environmentLimitations.push(entry);
  if (currentCase) currentCase.limitations.push(entry);
}
async function runCase(name, fn) {
  const entry = { id: PLANNED_CASES.indexOf(name) + 1, name, status: 'passed', assertions: [], screenshots: [], limitations: [], error: null };
  caseResults.set(name, entry);
  currentCase = entry;
  try {
    await fn();
  } catch (error) {
    entry.status = 'failed';
    entry.error = { message: error.message, stack: error.stack };
    throw error;
  } finally {
    currentCase = null;
  }
}
function orderedCases() {
  return PLANNED_CASES.map((name, index) => caseResults.get(name) || {
    id: index + 1, name, status: 'not-run', assertions: [], screenshots: [], limitations: [], error: null,
  });
}

const rel = path => path.replaceAll('\\', '/');
const tempDir = await mkdtemp(join(tmpdir(), TEMP_PREFIX));
const filename = join(tempDir, 'isolated.sqlite');
const largeFile = join(tempDir, 'photo-large.png');
const secondFile = join(tempDir, 'photo-second.png');
const replaceFile = join(tempDir, 'photo-replace.png');
const categoryPhotoFile = join(tempDir, 'photo-category.png');
const contactQrFiles = [join(tempDir, 'qr-1.png'), join(tempDir, 'qr-2.png'), join(tempDir, 'qr-final.png')];
const smallFiles = Array.from({ length: 9 }, (_, index) => join(tempDir, `small-${index + 1}.png`));
const largeImage = garmentPng({ width: 2000, height: 2600, noise: true });
assert.ok(largeImage.length > 300 * 1024, 'large fixture must exercise compression');
await writeFile(largeFile, largeImage);
await writeFile(secondFile, garmentPng({ variant: 1 }));
await writeFile(replaceFile, garmentPng({ variant: 3 }));
await writeFile(categoryPhotoFile, garmentPng({ variant: 5 }));
for (let index = 0; index < contactQrFiles.length; index += 1) await writeFile(contactQrFiles[index], garmentPng({ variant: 6 + index }));
for (let index = 0; index < smallFiles.length; index += 1) await writeFile(smallFiles[index], garmentPng({ width: 240, height: 320, variant: index % 2 }));

let base = '';
let service = null;
let browser = null;
let page = null;
let raw = null;
let mobileCookie = '';
let tempDirCleanedUp = false;
let expectedStatusCount = 0;

const wecomEncryptionKey = randomBytes(32).toString('base64url');
const forbiddenSendNotification = async () => { disallowedNotificationCalls += 1; throw new Error('真实通知发送被禁止'); };
const forbiddenWechatFetch = async () => { disallowedWechatCalls += 1; throw new Error('外部微信请求被禁止'); };
const fakeWecomFetch = async (url, init = {}) => {
  let parsedBody = null;
  try { parsedBody = typeof init.body === 'string' ? JSON.parse(init.body) : null; } catch { parsedBody = null; }
  wecomFetches.push({ url: String(url), method: init.method || 'GET', body: parsedBody });
  return Response.json({ errcode: 0, errmsg: 'ok' });
};

// CDP-controlled request simulation flags and counters.
let failNextUpload = false;
let holdNextUpload = false;
let heldUpload = null;
let failLayoutStatus = 0;
let failFeaturedFull = false;
let failCategoryPostOnce = false;
let failContactPutOnce = false;
let uploadedRequests = 0;
let failedUploads = 0;

async function waitForHeldUpload(timeout = 15000) {
  const started = Date.now();
  while (!heldUpload) {
    if (Date.now() - started > timeout) throw new Error('Timed out waiting for a paused upload request');
    await pendingWait(30);
  }
  const held = heldUpload;
  heldUpload = null;
  return held;
}

function buildReport(passed, failure = null) {
  const cases = orderedCases();
  const summary = {
    total: cases.length,
    passed: cases.filter(item => item.status === 'passed').length,
    failed: cases.filter(item => item.status === 'failed').length,
    notRun: cases.filter(item => item.status === 'not-run').length,
    assertions: checks.filter(item => item.passed).length,
    failedAssertions: checks.filter(item => !item.passed).length,
    screenshots: screenshots.length,
  };
  return {
    passed,
    createdAt: new Date().toISOString(),
    method: 'isolated temp SQLite + fresh hidden Chromium profile + CDP Fetch interception + fake WeCom transport; external origins blocked; no real notification or external network',
    environment: {
      node: process.version,
      baseUrl: base,
      port: base ? new URL(base).port : '',
      tempDirPrefix: TEMP_PREFIX,
      tempSqlite: 'isolated.sqlite',
      viewport: '390x844 mobile for /m; 1440x900 for /admin',
      headless: true,
    },
    summary,
    cases,
    checks,
    screenshots,
    layoutChecks,
    blocked,
    consoleErrors,
    exceptions: [...exceptions, ...(page?.exceptions || [])],
    expectedHttpStatusLogs,
    expectedHttpStatusCount: expectedStatusCount,
    environmentLimitations,
    fakeWecom: {
      calls: wecomFetches.length,
      method: wecomFetches[0]?.method || '',
      endpointValid: wecomFetches[0]?.url?.startsWith('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=') || false,
      msgtype: wecomFetches[0]?.body?.msgtype || '',
      textIncludesTest: Boolean(wecomFetches[0]?.body?.text?.content?.includes('名片工具 · 群通知测试')),
      textIncludesGroup: Boolean(wecomFetches[0]?.body?.text?.content?.includes('合成客服群')),
    },
    disallowedNotificationCalls,
    disallowedWechatCalls,
    uploadRequests: uploadedRequests,
    failedUploads,
    failure,
  };
}

async function writeReport(passed, failure = null) {
  const report = buildReport(passed, failure);
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  return report;
}

async function cleanupTempDir() {
  if (tempDirCleanedUp) return;
  tempDirCleanedUp = true;
  const absolute = resolve(tempDir);
  const tempRoot = resolve(tmpdir()) + sep;
  if (!absolute.startsWith(tempRoot) || !absolute.slice(tempRoot.length).startsWith(TEMP_PREFIX)) {
    throw new Error('Refusing cleanup outside the isolated task temp prefix.');
  }
  await rm(absolute, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}

try {
  service = await startLocalMerchantServer({
    filename, port: 0, authMode: 'development',
    adminConfiguration: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD, sessionFilename: ':memory:' },
    wecomEncryptionKey, wecomFetch: fakeWecomFetch,
    sendNotification: forbiddenSendNotification, wechatFetch: forbiddenWechatFetch,
    storeFactory: async ({ filename: databasePath, options }) => {
      raw = openLocalMerchantStore(databasePath, options);
      return createAsyncMerchantStore(raw);
    },
  });
  base = service.url;

  browser = await launchHeadlessBrowser({ width: 1440, height: 900 });
  page = await browser.newPage();

  page.socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data));
    if (message.method === 'Fetch.requestPaused') {
      const { requestId, request } = message.params;
      let url;
      try { url = new URL(request.url); } catch { url = null; }
      if (!url || url.origin !== base) {
        blocked.push(request.url);
        void page.call('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
        return;
      }
      const path = url.pathname, method = request.method;
      const fulfill = (status, payload) => {
        expectedStatusCount += 1;
        return page.call('Fetch.fulfillRequest', {
          requestId, responseCode: status,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json; charset=utf-8' },
            { name: 'Cache-Control', value: 'no-store' },
          ],
          body: Buffer.from(JSON.stringify(payload)).toString('base64'),
        }).catch(() => {});
      };
      if (method === 'POST' && path === '/api/mobile/media/upload') {
        uploadedRequests += 1;
        if (failNextUpload) {
          failNextUpload = false; failedUploads += 1;
          void fulfill(503, { error: { code: 'local_test_failure', message: '上传中断，请重试这张图片。' } });
          return;
        }
        if (holdNextUpload) {
          holdNextUpload = false; heldUpload = { requestId };
          return;
        }
      }
      if (method === 'PUT' && path === '/api/mobile/home/layout' && failLayoutStatus) {
        const status = failLayoutStatus; failLayoutStatus = 0;
        void fulfill(status, {
          error: status === 409
            ? { code: 'business_source_changed', message: '资料已更新，请重试当前操作。' }
            : { code: 'local_test_failure', message: '保存失败，请重试。' },
        });
        return;
      }
      if (method === 'PUT' && /^\/api\/mobile\/products\/[^/]+$/.test(path) && failFeaturedFull) {
        failFeaturedFull = false;
        void fulfill(409, { error: { code: 'mobile_featured_full', message: '主打款式已满，请先移除一项。' } });
        return;
      }
      if (method === 'POST' && path === '/api/mobile/categories' && failCategoryPostOnce) {
        failCategoryPostOnce = false;
        void fulfill(503, { error: { code: 'local_test_failure', message: '保存失败，请重试。' } });
        return;
      }
      if (method === 'PUT' && path === '/api/mobile/contact' && failContactPutOnce) {
        failContactPutOnce = false;
        void fulfill(500, { error: { code: 'local_test_failure', message: '保存失败，请重试。' } });
        return;
      }
      void page.call('Fetch.continueRequest', { requestId }).catch(() => {});
    } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      consoleErrors.push(message.params.args.map(item => item.value || item.description || '').join(' '));
    } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      const entry = message.params.entry;
      const line = entry.text + (entry.url ? ' (' + entry.url + ')' : '');
      const statusMatch = /status of (\d+)/.exec(entry.text);
      if ((entry.source === 'network' || statusMatch) && statusMatch && ALLOWED_EXPECTED_STATUSES.has(statusMatch[1])) {
        expectedHttpStatusLogs.push(line);
      } else {
        consoleErrors.push('log: ' + line);
      }
    } else if (message.method === 'Runtime.exceptionThrown') {
      const detail = message.params.exceptionDetails;
      exceptions.push(detail.exception?.description || detail.text || 'exception');
    }
  });
  await page.call('Log.enable');
  await page.call('Fetch.enable', { patterns: [{ urlPattern: 'http*', requestStage: 'Request' }] });
  await page.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      window.alert = window.confirm = window.prompt = () => { throw new Error('Native dialog forbidden during acceptance'); };
      window.__copiedTexts = [];
      try {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => { window.__copiedTexts.push(String(value)); } } });
      } catch {}
      try { Object.defineProperty(navigator, 'share', { configurable: true, value: undefined }); } catch {}
      window.__apiCalls = [];
      const originalFetch = window.fetch.bind(window);
      window.fetch = (input, init = {}) => {
        try {
          const rawUrl = typeof input === 'string' ? input : (input && input.url) ? input.url : String(input);
          const resolved = new URL(rawUrl, location.origin);
          window.__apiCalls.push({
            path: resolved.pathname,
            search: resolved.search,
            method: String(init.method || (input && input.method) || 'GET').toUpperCase(),
            body: typeof init.body === 'string' ? init.body : null,
          });
        } catch {}
        return originalFetch(input, init);
      };
    })();`,
  });

  async function setViewport(width, height, mobile) {
    await page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  }
  async function waitFor(expression, timeout = 15000) {
    await page.waitFor(expression, timeout);
  }
  async function click(selector) {
    await page.evaluate(`(() => {
      const selector = ${JSON.stringify(selector)};
      const element = document.querySelector(selector);
      if (!element) throw new Error('Missing element: ' + selector);
      if (element.disabled) throw new Error('Disabled element: ' + selector);
      element.click();
    })()`);
  }
  async function focusClick(selector) {
    await page.evaluate(`(() => {
      const selector = ${JSON.stringify(selector)};
      const element = document.querySelector(selector);
      if (!element) throw new Error('Missing element: ' + selector);
      if (element.disabled) throw new Error('Disabled element: ' + selector);
      element.focus();
      element.click();
    })()`);
  }
  async function fill(selector, value) {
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
  async function submit(selector) {
    await page.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) throw new Error('Missing form ' + ${JSON.stringify(selector)});
      element.requestSubmit();
    })()`);
  }
  async function pressEscape() {
    await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  }
  async function setFiles(selector, paths) {
    const { root: documentNode } = await page.call('DOM.getDocument', { depth: 0 });
    const { nodeId } = await page.call('DOM.querySelector', { nodeId: documentNode.nodeId, selector });
    if (!nodeId) throw new Error('Missing file input: ' + selector);
    await page.call('DOM.setFileInputFiles', { nodeId, files: paths });
  }
  async function shot(name) {
    const file = join(visualDir, name + '.png');
    await page.call('Page.bringToFront');
    try { await page.screenshot(file); } catch {
      await page.call('Page.bringToFront');
      await pendingWait(150);
      await page.screenshot(file);
    }
    const relative = rel(file);
    screenshots.push(relative);
    if (currentCase) currentCase.screenshots.push(relative);
    return relative;
  }
  async function apiCalls() {
    return page.evaluate('(window.__apiCalls || []).slice()');
  }
  async function apiMark() {
    return page.evaluate('(window.__apiCalls || []).length');
  }
  async function callsSince(mark) {
    return page.evaluate(`(window.__apiCalls || []).slice(${Number(mark)})`);
  }
  async function copiedTexts() {
    return page.evaluate('(window.__copiedTexts || []).slice()');
  }
  async function httpJson(url, { method = 'GET', body, headers = {} } = {}) {
    const response = await fetch(url, {
      method,
      headers: {
        Origin: base,
        ...headers,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { status: response.status, data, headers: response.headers, text };
  }
  async function mobileNode(path, { method = 'GET', body, headers = {} } = {}) {
    return httpJson(base + '/api/mobile' + path, { method, body, headers: { Cookie: mobileCookie, ...headers } });
  }
  async function visitorNode(path) {
    return httpJson(base + path);
  }
  async function openRule(rule, title) {
    await click(`[data-card-rule="${rule}"]`);
    await waitFor(`Boolean(document.querySelector('#dialog-root [role="dialog"]')) && document.querySelector('#dialog-title')?.textContent === ${JSON.stringify(title)}`);
  }
  async function closeDialog() {
    await page.evaluate(`document.querySelector('#dialog-root [data-dialog-close]')?.click()`);
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")');
  }
  async function dialogSubmit() {
    await click('#dialog-root [data-dialog-submit]');
  }
  async function dialogCancel() {
    await click('#dialog-root [data-dialog-secondary]');
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")');
  }

  let merchantName = '';
  let merchantId = '';
  let phone = '';
  let password1 = '';
  let password2 = '';
  let brandName = '';
  let heroDescription = '记录剪裁、面料与日常穿着的女装作品。';
  let tagA = null, tagB = null, newTagId = '';
  let catA = null, catB = null, catC = null;
  let p1 = null, p2 = null, p3 = null, p4 = null;
  let videoMedia = null, heroMedia = null, qrMedia = null;
  let p1MediaIds = [];
  let createdProductId = '';
  let createdProductName = '浏览器新增衬衫';
  let slug = '';
  let hiddenShowcaseTagId = '', hiddenShowcaseProductId = '';
  let oldMobileCookie = '';

  await runCase('隔离环境、总控自定义密码与旧会话失效', async () => {
    const absoluteTemp = resolve(tempDir);
    const tempRoot = resolve(tmpdir()) + sep;
    check('临时 SQLite 位于系统临时目录并带固定前缀',
      absoluteTemp.startsWith(tempRoot) && absoluteTemp.slice(tempRoot.length).startsWith(TEMP_PREFIX),
      `${absoluteTemp} prefix=${TEMP_PREFIX}`);
    check('本地服务绑定随机端口（非 8787）', Boolean(new URL(base).port) && new URL(base).port !== '8787', base);
    check('本地存储工厂已挂载合成数据库句柄', Boolean(raw && typeof raw.createMerchant === 'function'), 'raw store ready');

    await page.navigate(base + '/admin/');
    await waitFor('!document.querySelector("#login-fields").hidden && !document.querySelector("#login-submit").disabled');
    await fill('#admin-account', ADMIN_USERNAME);
    await fill('#admin-password', ADMIN_PASSWORD);
    await click('#login-submit');
    await waitFor('!document.querySelector("#admin-view").hidden && !document.querySelector("#refresh-merchants").disabled && document.querySelector("#merchant-total").textContent !== "—"');

    const suffix = String(Date.now()).slice(-8);
    merchantName = '合成重构验收商家 ' + suffix;
    phone = '138' + suffix;
    password1 = 'Ab1!xy';
    password2 = 'Cd2#ef';
    brandName = '翎间工作室';
    await click('#create-merchant');
    await waitFor('document.querySelector("#create-merchant-dialog").open');
    await fill('#merchant-name', merchantName);
    await click('#confirm-create');
    await waitFor(`!document.querySelector('#create-merchant-dialog').open && document.querySelector('#merchant-rows').textContent.includes(${JSON.stringify(merchantName)}) && !document.querySelector('#refresh-merchants').disabled`);

    const merchantRow = raw.listMerchants().find(item => item.name === merchantName);
    check('总控界面创建商家并落库', Boolean(merchantRow?.id), merchantName);
    merchantId = merchantRow.id;

    // Seed synthetic data directly into the isolated store (no production asset is read).
    const uploadImage = variant => raw.uploadMedia(merchantId, { kind: 'image', bytes: garmentPng({ variant }) });
    const videoBytes = Buffer.alloc(24);
    videoBytes.writeUInt32BE(24);
    videoBytes.write('ftyp', 4);
    heroMedia = uploadImage(0);
    p1MediaIds = [uploadImage(1).id, uploadImage(2).id];
    const p2Media = uploadImage(3);
    const p3Media = uploadImage(4);
    const p4Media = uploadImage(5);
    const categoryMedia = uploadImage(6);
    qrMedia = uploadImage(7);
    videoMedia = raw.uploadMedia(merchantId, { kind: 'video', bytes: videoBytes, posterBytes: garmentPng({ variant: 8 }) });

    tagA = raw.saveTerm(merchantId, 'tags', null, '当季新款');
    tagB = raw.saveTerm(merchantId, 'tags', null, '经典常青');
    catA = raw.saveTerm(merchantId, 'categories', null, '上衣');
    catB = raw.saveTerm(merchantId, 'categories', null, '裙装');
    catC = raw.saveTerm(merchantId, 'categories', null, '配饰');

    p1 = raw.saveProduct(merchantId, null, { name: '挺括白衬衫', sku: 'SK-001', description: '高支棉质面料，直身廓形。', categoryId: catA.id, tagIds: [tagA.id], mediaIds: p1MediaIds });
    p2 = raw.saveProduct(merchantId, null, { name: '柔和针织衫', sku: 'SK-002', description: '细腻针织，柔和肩线。', categoryId: catB.id, tagIds: [tagA.id], mediaIds: [p2Media.id] });
    p3 = raw.saveProduct(merchantId, null, { name: '廓形外套', sku: 'SK-003', description: '挺括面料，利落线条。', categoryId: catA.id, tagIds: [tagB.id], mediaIds: [p3Media.id] });
    p4 = raw.saveProduct(merchantId, null, { name: '待删除测试款', sku: 'SK-004', description: '用于删除操作验证。', categoryId: null, tagIds: [], mediaIds: [p4Media.id] });

    const saveModuleRaw = (moduleId, module) => raw.saveHomeModule(merchantId, moduleId, { expectedDataVersion: raw.getHome(merchantId).dataVersion, module });
    saveModuleRaw('hero', {
      enabled: true, name: brandName, englishName: 'LIN STUDIO', slogan: '独立女装 · 极简日常',
      description: heroDescription, mediaIds: [heroMedia.id],
    });
    saveModuleRaw('business', {
      enabled: true, items: [
        { id: 'biz-1', title: '原创女装设计', icon: 'shirt' },
        { id: 'biz-2', title: '小批量柔性生产', icon: 'factory' },
      ],
    });
    saveModuleRaw('categories', {
      enabled: true, items: [{ id: 'cat-item-1', title: '连衣裙', description: '春夏系列', mediaIds: [categoryMedia.id] }],
    });
    saveModuleRaw('featured', { enabled: true, items: [] });
    saveModuleRaw('factory', {
      enabled: true, title: '自有工厂', description: '柔性供应链与质检。', mediaIds: [videoMedia.id],
    });
    saveModuleRaw('cooperation', {
      enabled: true, items: [{ id: 'coop-1', title: '起订量', description: '单款 30 件起订。' }],
    });
    raw.saveContact(merchantId, {
      schemaVersion: 2, name: '林然', phone: '138 0013 8000', address: '杭州市余杭区合成路 88 号',
      wechatId: 'lin_studio', qrMediaId: qrMedia.id,
    });
    check('合成种子数据入库（4 款、3 分类、2 标签、六模块、视频与二维码）',
      raw.listProducts(merchantId, { archived: '0', page: '1', limit: '20' }).total === 4
      && raw.listTerms(merchantId, 'categories').items.length === 3
      && raw.listTerms(merchantId, 'tags').items.length === 2, 'seed counts verified');

    // Open credentials dialog, manually enter a 6-character password and save via PUT.
    await page.evaluate(`(() => { const row = [...document.querySelectorAll('#merchant-rows tr')].find(item => item.textContent.includes(${JSON.stringify(merchantName)})); row.querySelector('[data-action="mobile-login"]').click(); })()`);
    await waitFor('document.querySelector("#merchant-login-dialog").open && !document.querySelector("#merchant-login-save").disabled');
    await fill('#merchant-login-phone', phone);
    await fill('#merchant-login-password', password1);
    await click('#merchant-login-save');
    await waitFor('!document.querySelector("#merchant-login-save").disabled && document.querySelector("#merchant-login-copy").disabled === false && document.querySelector("#merchant-login-status").textContent.includes("保存成功")');
    let adminWrites = (await apiCalls()).filter(call => call.path.endsWith('/mobile-credentials') && call.method === 'PUT');
    checkEqual('总控手动保存 6 位密码仅发一次 PUT', adminWrites.length, 1);
    let adminBody = adminWrites[0].body ? JSON.parse(adminWrites[0].body) : null;
    check('PUT 请求体严格为 {phone,password} 且为新输入值',
      Boolean(adminBody) && Object.keys(adminBody).sort().join(',') === 'password,phone' && adminBody.phone === phone && adminBody.password === password1,
      'keys/phone/password verified');
    await shot('admin-credential-1440');
    await click('#merchant-login-close');
    await waitFor('!document.querySelector("#merchant-login-dialog").open');

    const oldLogin = await httpJson(base + '/api/mobile/auth/login', { method: 'POST', body: { phone, password: password1 } });
    checkEqual('首次 6 位密码可通过手机接口登录', oldLogin.status, 200);
    oldMobileCookie = oldLogin.headers.get('set-cookie')?.split(';')[0] || '';
    check('旧手机会话 Cookie 已签发', oldMobileCookie.startsWith('card_mobile_session='), oldMobileCookie ? 'cookie issued' : 'missing');
    const oldSessionBefore = await httpJson(base + '/api/mobile/auth/session', { headers: { Cookie: oldMobileCookie } });
    checkEqual('改密前旧会话有效', oldSessionBefore.status, 200);

    // Reopen dialog and change to a second 6-character password.
    await page.evaluate(`(() => { const row = [...document.querySelectorAll('#merchant-rows tr')].find(item => item.textContent.includes(${JSON.stringify(merchantName)})); row.querySelector('[data-action="mobile-login"]').click(); })()`);
    await waitFor('document.querySelector("#merchant-login-dialog").open && !document.querySelector("#merchant-login-save").disabled');
    checkEqual('重新打开凭证弹窗回填已保存手机号', await page.evaluate('document.querySelector("#merchant-login-phone").value'), phone);
    await fill('#merchant-login-password', password2);
    await click('#merchant-login-save');
    await waitFor('!document.querySelector("#merchant-login-save").disabled && document.querySelector("#merchant-login-copy").disabled === false && document.querySelector("#merchant-login-status").textContent.includes("保存成功")');
    adminWrites = (await apiCalls()).filter(call => call.path.endsWith('/mobile-credentials') && call.method === 'PUT');
    checkEqual('第二次手动改密发 PUT', adminWrites.length, 2);
    adminBody = adminWrites[1].body ? JSON.parse(adminWrites[1].body) : null;
    check('第二次 PUT 保存新的 6 位密码',
      Boolean(adminBody) && Object.keys(adminBody).sort().join(',') === 'password,phone' && adminBody.phone === phone && adminBody.password === password2,
      'keys/phone/password verified');
    await click('#merchant-login-close');
    await waitFor('!document.querySelector("#merchant-login-dialog").open');

    const oldSessionAfter = await httpJson(base + '/api/mobile/auth/session', { headers: { Cookie: oldMobileCookie } });
    checkEqual('改密后旧手机会话立即 401', oldSessionAfter.status, 401);
    const oldPasswordLogin = await httpJson(base + '/api/mobile/auth/login', { method: 'POST', body: { phone, password: password1 } });
    checkEqual('旧密码登录被拒绝 401', oldPasswordLogin.status, 401);
    const newPasswordLogin = await httpJson(base + '/api/mobile/auth/login', { method: 'POST', body: { phone, password: password2 } });
    checkEqual('新 6 位密码可登录 200', newPasswordLogin.status, 200);
    mobileCookie = newPasswordLogin.headers.get('set-cookie')?.split(';')[0] || '';
    check('新手机会话 Cookie 已签发', mobileCookie.startsWith('card_mobile_session='), mobileCookie ? 'cookie issued' : 'missing');

    // Make p1 initially featured so the list/menu can verify the featured rules.
    const featuredSet = await mobileNode('/products/' + encodeURIComponent(p1.id), {
      method: 'PUT',
      body: {
        name: p1.name, description: p1.description, categoryId: catA.id, mediaIds: p1MediaIds,
        sku: p1.sku, tagIds: [tagA.id], featured: true,
      },
    });
    checkEqual('合成数据：p1 设为主打成功', featuredSet.status, 200);
    check('合成数据：p1 featured 标记为 true', featuredSet.data?.product?.featured === true, 'featured true');
    const seededHome = await mobileNode('/home');
    check('合成数据：主打模块已同步 p1', seededHome.data?.home?.modules?.featured?.items?.some(item => item.title === p1.name) === true, 'featured item present');
  });

  await runCase('登录页校验与 /m 手机号新密码登录', async () => {
    await setViewport(390, 844, true);
    await page.navigate(base + '/m/');
    await waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector(".loading-state")');
    checkEqual('登录页密码框 minlength=6', await page.evaluate('document.querySelector("#login-password").minLength'), 6);
    checkEqual('登录页密码框 maxlength=128', await page.evaluate('document.querySelector("#login-password").maxLength'), 128);
    checkEqual('登录页显示「商家工作台」标题', await page.evaluate('document.querySelector(".login-title").textContent'), '商家工作台');
    await shot('login-390');

    await click('[data-action="password"]');
    checkEqual('密码眼睛按钮可切换为明文', await page.evaluate('document.querySelector("#login-password").type'), 'text');
    await click('[data-action="password"]');
    checkEqual('再次点击眼睛按钮恢复密文', await page.evaluate('document.querySelector("#login-password").type'), 'password');

    const loginMark = await apiMark();
    await fill('#login-form [name="phone"]', phone);
    await fill('#login-form [name="password"]', '12345');
    await submit('#login-form');
    await waitFor('Boolean(document.querySelector("#login-form .form-error")) && document.querySelector("#login-form .form-error").textContent.includes("6–128")');
    checkEqual('5 位密码客户端报错且不发登录请求',
      (await callsSince(loginMark)).filter(call => call.path === '/api/mobile/auth/login').length, 0);

    await fill('#login-form [name="password"]', password2);
    await submit('#login-form');
    await waitFor('document.querySelectorAll(".bottom-nav [data-nav]").length === 4 && Boolean(document.querySelector("[data-action=new-product]")) && document.querySelectorAll(".product-card").length === 4 && !document.querySelector(".loading-state")');
    checkEqual('手机号 + 新 6 位密码登录成功并进入 /m',
      await page.evaluate('document.querySelector(".bottom-nav [aria-current=page]")?.dataset.nav || ""'), 'products');
    checkEqual('底部导航 4 个 Tab 文案', await page.evaluate('[...document.querySelectorAll(".bottom-nav [data-nav]")].map(item => item.textContent.trim())'), ['首页', '款式', '联系', '名片']);
    checkEqual('登录手机号写入 localStorage', await page.evaluate('localStorage.getItem("card-mobile-phone")'), phone);
    checkNotIncludes('HttpOnly 会话 Cookie 不可由 JS 读取', await page.evaluate('document.cookie'), 'card_mobile_session');
    check('登录用户可通过接口读取会话', await page.evaluate('fetch("/api/mobile/auth/session", { cache: "no-store" }).then(response => response.status)') === 200, 'session 200');
  });

  await runCase('款式列表搜索、分类胶囊与上下架切换', async () => {
    const initial = await page.evaluate(`(() => ({
      count: document.querySelectorAll('.product-grid .product-card').length,
      columns: getComputedStyle(document.querySelector('.product-grid')).gridTemplateColumns.split(' ').length,
      p1Featured: Boolean(document.querySelector('[data-product-id="${p1.id}"] .featured-badge')),
      p2Category: document.querySelector('[data-product-id="${p2.id}"] .product-category')?.textContent || '',
      moreButtons: document.querySelectorAll('[data-product-menu]').length,
    }))()`);
    checkEqual('上架款式初始 4 张卡片', initial.count, 4);
    checkEqual('款式列表为 2 列网格', initial.columns, 2);
    checkEqual('主打款式显示主打徽标', initial.p1Featured, true);
    checkEqual('卡片显示分类名称', initial.p2Category, '裙装');
    checkEqual('每张卡片带更多操作按钮', initial.moreButtons, 4);
    await shot('products-list-390');

    await fill('#search-form input[name="query"]', '针织');
    await submit('#search-form');
    await waitFor('document.querySelectorAll(".product-card").length === 1 && document.querySelector(".product-card").textContent.includes("柔和针织衫")');
    checkEqual('搜索「针织」过滤为 1 款', await page.evaluate('document.querySelectorAll(".product-card").length'), 1);
    await fill('#search-form input[name="query"]', '');
    await submit('#search-form');
    await waitFor('document.querySelectorAll(".product-card").length === 4');

    await click(`[data-category-pill="${catA.id}"]`);
    await waitFor('document.querySelectorAll(".product-card").length === 2');
    checkEqual('分类胶囊筛选「上衣」为 2 款',
      await page.evaluate('[...document.querySelectorAll(".product-name")].map(node => node.textContent).sort()'), ['挺括白衬衫', '廓形外套'].sort());
    await click('[data-category-pill=""]');
    await waitFor('document.querySelectorAll(".product-card").length === 4');

    await click('[data-archived="1"]');
    await waitFor('document.querySelector(".empty-state")?.textContent.includes("暂无下架款式")');
    checkEqual('初始下架列表为空态', await page.evaluate('document.querySelectorAll(".product-card").length'), 0);
    await click('[data-archived="0"]');
    await waitFor('document.querySelectorAll(".product-card").length === 4');
    checkEqual('切回上架列表恢复 4 款', await page.evaluate('document.querySelectorAll(".product-card").length'), 4);
  });

  await runCase('新增款式上传组件全流程与保存', async () => {
    await click('[data-action="new-product"]');
    await waitFor('Boolean(document.querySelector("#product-form")) && document.querySelector(".sheet[data-sheet=product]")?.querySelector("#sheet-title")?.textContent === "新增款式"');
    const component = await page.evaluate(`(() => {
      const sheet = document.querySelector('#product-form');
      const add = document.querySelector('[data-file-add="product"]');
      const replace = document.querySelector('[data-file-replace="product"]');
      const addButton = document.querySelector('[data-queue-add="product"]');
      return {
        oldSelectors: sheet.querySelectorAll('[data-choose-album], [data-choose-camera], [data-file-album], [data-file-camera], .photo-card, .photo-state').length,
        visibleDone: [...sheet.querySelectorAll('*')].some(node => !node.closest('.sr-only') && getComputedStyle(node).display !== 'none' && node.children.length === 0 && node.textContent.trim() === '已完成'),
        addAccept: add?.getAttribute('accept') || '', addMultiple: Boolean(add?.multiple), addCapture: add?.hasAttribute('capture') || false,
        replaceAccept: replace?.getAttribute('accept') || '', replaceCapture: replace?.hasAttribute('capture') || false,
        addText: addButton?.textContent.trim() || '',
        shellInert: document.querySelector('.app-shell')?.hasAttribute('inert') || false,
      };
    })()`);
    checkEqual('无旧上传控件选择器/旧已完成状态卡片', component.oldSelectors, 0);
    checkEqual('无可见旧「已完成」文字', component.visibleDone, false);
    checkEqual('新增图片 input 接受 image/* 多选且无 capture', { accept: component.addAccept, multiple: component.addMultiple, capture: component.addCapture }, { accept: 'image/*', multiple: true, capture: false });
    checkEqual('换图 input 接受 image/* 且无 capture', { accept: component.replaceAccept, capture: component.replaceCapture }, { accept: 'image/*', capture: false });
    checkEqual('添加方块显示「添加图片」', component.addText, '添加图片');
    checkEqual('打开款式抽屉时底层 app-shell 为 inert', component.shellInert, true);

    // Upload: first upload request is deliberately answered with 503.
    failNextUpload = true;
    await setFiles('[data-file-add="product"]', [largeFile, secondFile]);
    await waitFor(`document.querySelectorAll('.upload-tile').length === 2
      && [...document.querySelectorAll('.upload-tile')].some(tile => tile.dataset.state === 'error')
      && [...document.querySelectorAll('.upload-tile')].some(tile => tile.dataset.state === 'done')`, 30000);
    checkEqual('首次上传 2 张共发 2 次请求，其中 1 次 503', { uploadedRequests, failedUploads }, { uploadedRequests: 2, failedUploads: 1 });
    const failureState = await page.evaluate(`(() => {
      const tile = document.querySelector('.upload-tile[data-state="error"]');
      return {
        failedText: tile?.querySelector('.tile-failed')?.textContent || '',
        retry: Boolean(tile?.querySelector('[data-queue-retry="product"]')),
        saveDisabled: document.querySelector('[data-action="save-product"]')?.disabled ?? null,
        stateLabel: tile?.querySelector('[data-upload-state]')?.textContent || '',
      };
    })()`);
    checkEqual('失败瓦片显示上传失败叠层', failureState.failedText, '上传失败');
    checkEqual('失败瓦片提供重试按钮', failureState.retry, true);
    checkEqual('存在未完成上传时保存按钮禁用', failureState.saveDisabled, true);
    checkEqual('失败瓦片保留 sr-only 状态文字', failureState.stateLabel, '上传失败');
    await shot('upload-failure-390');

    // Retry with throttled upload so the progress state can be captured.
    await page.call('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: 1024 * 1024, uploadThroughput: 48 * 1024 });
    await click('[data-queue-retry="product"]');
    await waitFor('Boolean(document.querySelector("[role=progressbar]"))', 25000);
    await shot('upload-progress-390');
    await page.call('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await waitFor(`document.querySelectorAll('.upload-tile').length === 2 && [...document.querySelectorAll('.upload-tile')].every(tile => tile.dataset.state === 'done')`, 30000);
    checkEqual('重试仅重传失败项（总上传请求 3 次）', uploadedRequests, 3);
    await waitFor('!document.querySelector("[data-action=save-product]").disabled');

    // Set first image.
    const beforeFirst = await page.evaluate('[...document.querySelectorAll(".upload-tile")].map(tile => tile.dataset.item)');
    const promotedKey = await page.evaluate('document.querySelector("[data-queue-first=product]")?.dataset.item || ""');
    check('第二张图提供设为首图按钮', Boolean(promotedKey) && promotedKey === beforeFirst[1], promotedKey);
    await click(`[data-queue-first="product"][data-item="${promotedKey}"]`);
    await waitFor(`document.querySelector('.upload-tile')?.dataset.item === ${JSON.stringify(promotedKey)} && Boolean(document.querySelector('.upload-tile .cover-tag'))`);
    checkEqual('设为首图后首张瓦片带「首图」标记',
      await page.evaluate('document.querySelector(".upload-tile .cover-tag")?.textContent || ""'), '首图');
    checkEqual('全网格仅一个首图标记', await page.evaluate('document.querySelectorAll(".upload-tile .cover-tag").length'), 1);

    // Preview dialog for an uploaded image.
    await click('[data-queue-preview="product"]');
    await waitFor('Boolean(document.querySelector("#dialog-root #dialog-title")) && document.querySelector("#dialog-title").textContent === "媒体预览" && document.querySelector(".preview-image")?.naturalWidth > 0');
    checkEqual('预览弹窗标题为「媒体预览」', await page.evaluate('document.querySelector("#dialog-title").textContent'), '媒体预览');
    await closeDialog();

    // Replace the second image while holding its upload request.
    const tileKeysAfterFirst = await page.evaluate('[...document.querySelectorAll(".upload-tile")].map(tile => tile.dataset.item)');
    const replaceKey = tileKeysAfterFirst[1];
    const oldTileSrc = await page.evaluate(`document.querySelector('[data-upload-tile="${replaceKey}"] img')?.src || ''`);
    holdNextUpload = true;
    await click(`[data-queue-replace="product"][data-item="${replaceKey}"]`);
    await setFiles('[data-file-replace="product"]', [replaceFile]);
    const held = await waitForHeldUpload(15000);
    await waitFor(`document.querySelector('[data-upload-tile="${replaceKey}"]')?.dataset.state === "uploading"`);
    checkEqual('换图在途时保存按钮禁用', await page.evaluate('document.querySelector("[data-action=save-product]").disabled'), true);
    checkEqual('换图保持原有瓦片 key 与位置', await page.evaluate(`document.querySelector('[data-upload-tile="${replaceKey}"]')?.dataset.item || ""`), replaceKey);
    await shot('upload-replace-390');
    await page.call('Fetch.continueRequest', { requestId: held.requestId });
    await waitFor(`document.querySelectorAll('.upload-tile').length === 2 && [...document.querySelectorAll('.upload-tile')].every(tile => tile.dataset.state === 'done') && !document.querySelector('[data-action=save-product]').disabled`, 25000);
    const newTileSrc = await page.evaluate(`document.querySelector('[data-upload-tile="${replaceKey}"] img')?.src || ''`);
    check('换图成功后瓦片预览切换为新文件', newTileSrc !== '' && newTileSrc !== oldTileSrc, 'blob preview changed');
    checkEqual('换图上传使总上传请求增至 4 次', uploadedRequests, 4);

    // Delete the replaced second tile.
    await click(`[data-queue-remove="product"][data-item="${replaceKey}"]`);
    await waitFor('document.querySelectorAll(".upload-tile").length === 1 && Boolean(document.querySelector("[data-queue-add=product]"))');
    checkEqual('删除第二张瓦片后仅剩 1 张', await page.evaluate('document.querySelectorAll(".upload-tile").length'), 1);

    // 9-image upper bound: adding 9 files when 1 exists keeps 8 and toasts the excess.
    await setFiles('[data-file-add="product"]', smallFiles);
    await waitFor('document.querySelector("#toast").textContent.includes("最多选择 9 张")', 5000);
    checkIncludes('超出 9 张上限时 toast 提示', await page.evaluate('document.querySelector("#toast").textContent'), '最多选择 9 张，请移除后再添加。');
    await waitFor('document.querySelectorAll(".upload-tile").length === 9');
    checkEqual('达到 9 张上限隐藏添加入口', await page.evaluate('document.querySelector("[data-queue-add=product]") === null'), true);
    await waitFor('[...document.querySelectorAll(".upload-tile")].every(tile => tile.dataset.state === "done")', 30000);
    checkEqual('9 张图片全部上传完成（累计 12 次上传请求）', uploadedRequests, 12);
    await shot('upload-limit-9-390');

    // Reduce back to 2 images for the saved product.
    for (let remaining = 9; remaining > 2; remaining -= 1) {
      await page.evaluate('[...document.querySelectorAll("[data-queue-remove=product]")].at(-1).click()');
      await waitFor(`document.querySelectorAll(".upload-tile").length === ${remaining - 1}`);
    }
    checkEqual('缩减为 2 张后添加方块重新出现', await page.evaluate('Boolean(document.querySelector("[data-queue-add=product]"))'), true);
    checkEqual('删除图片不发上传请求', uploadedRequests, 12);

    await fill('#product-form [data-bind="name"]', createdProductName);
    await fill('#product-form [data-bind="description"]', '端到端新增款式简介。');
    await click(`[data-product-category-choice="${catA.id}"]`);
    await waitFor(`document.querySelector('[data-product-category-choice="${catA.id}"]').getAttribute("aria-pressed") === "true"`);
    await waitFor('document.querySelectorAll("[data-product-tag]").length === 2');
    await click(`[data-product-tag="${tagA.id}"]`);
    await click(`[data-product-tag="${tagB.id}"]`);
    await waitFor(`document.querySelector('[data-product-tag="${tagA.id}"]').getAttribute("aria-checked") === "true" && document.querySelector('[data-product-tag="${tagB.id}"]').getAttribute("aria-checked") === "true"`);
    await click('[data-action="new-tag"]');
    await waitFor('Boolean(document.querySelector("#dialog-text"))');
    await fill('#dialog-text', '浏览器新标签');
    await dialogSubmit();
    await waitFor('!document.querySelector("#dialog-root [role=dialog]") && document.querySelectorAll("[data-product-tag]").length === 3');
    newTagId = await page.evaluate(`([...document.querySelectorAll('[data-product-tag]')].find(node => node.textContent.includes('浏览器新标签'))?.dataset.productTag) || ''`);
    check('新建标签自动选中', Boolean(newTagId) && await page.evaluate(`document.querySelector('[data-product-tag="${newTagId}"]')?.getAttribute('aria-checked') === 'true'`), newTagId);
    await click('[data-action="new-tag"]');
    await waitFor('Boolean(document.querySelector("#dialog-text"))');
    await fill('#dialog-text', '当季新款');
    await dialogSubmit();
    await waitFor('document.querySelector("#dialog-error") && !document.querySelector("#dialog-error").hidden && document.querySelector("#dialog-error").textContent.includes("已有同名标签")');
    checkEqual('重名标签错误时保留弹窗', await page.evaluate('Boolean(document.querySelector("#dialog-root #dialog-text"))'), true);
    await closeDialog();
    await waitFor('Boolean(document.querySelector("#product-form"))');

    await click('[data-switch="featured"]');
    await waitFor('document.querySelector("[data-switch=featured]").getAttribute("aria-checked") === "true"');
    await shot('product-edit-drawer-390');
    const saveMark = await apiMark();
    await click('[data-action="save-product"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=product]") && document.querySelector("#toast").textContent.includes("款式已保存") && document.querySelectorAll(".product-card").length === 5 && !document.querySelector(".loading-state")', 20000);
    const saveCalls = (await callsSince(saveMark)).filter(call => call.path === '/api/mobile/products' && call.method === 'POST');
    checkEqual('保存新增款式发一次 POST /products', saveCalls.length, 1);
    const productBody = saveCalls[0].body ? JSON.parse(saveCalls[0].body) : {};
    checkEqual('新增款式 POST 请求体字段严格', Object.keys(productBody).sort(),
      ['categoryId', 'description', 'featured', 'mediaIds', 'name', 'sku', 'tagIds']);
    checkEqual('新增款式名称/简介/分类/主打正确',
      { name: productBody.name, description: productBody.description, categoryId: productBody.categoryId, featured: productBody.featured, sku: productBody.sku },
      { name: createdProductName, description: '端到端新增款式简介。', categoryId: catA.id, featured: true, sku: '' });
    checkEqual('新增款式保留 2 张图片与 3 个标签',
      { mediaCount: productBody.mediaIds?.length, tags: [...(productBody.tagIds || [])].sort() },
      { mediaCount: 2, tags: [tagA.id, tagB.id, newTagId].sort() });
    checkEqual('保存后列表刷新为 5 款', await page.evaluate('document.querySelectorAll(".product-card").length'), 5);
    const savedList = await mobileNode('/products?archived=0&page=1&limit=20');
    const savedProduct = savedList.data?.items?.find(item => item.name === createdProductName);
    check('新增款式落库且列表可见', Boolean(savedProduct?.id), createdProductName);
    createdProductId = savedProduct.id;
    const savedDetail = await mobileNode('/products/' + encodeURIComponent(createdProductId));
    checkEqual('新增款式详情图片/标签/分类回读一致',
      {
        media: savedDetail.data?.product?.mediaIds?.length,
        tags: [...(savedDetail.data?.product?.tagIds || [])].sort(),
        categoryId: savedDetail.data?.product?.categoryId,
        featured: savedDetail.data?.product?.featured,
      },
      { media: 2, tags: [tagA.id, tagB.id, newTagId].sort(), categoryId: catA.id, featured: true });
    await shot('products-after-save-390');
  });

  await runCase('款式操作菜单（编辑/设为主打/下架上架/删除/错误）', async () => {
    await click(`[data-product-menu="${p1.id}"]`);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product-menu]")) && document.querySelector(".sheet[data-sheet=product-menu] #sheet-title")?.textContent === "款式操作"');
    const menu = await page.evaluate(`(() => ({
      subtitle: document.querySelector('.sheet[data-sheet=product-menu] .sheet-subtitle')?.textContent || '',
      items: ['edit', 'featured', 'status', 'delete'].map(key => document.querySelector('[data-product-menu-' + key + ']')?.textContent.trim() || ''),
      featuredDisabled: document.querySelector('[data-product-menu-featured]')?.disabled ?? null,
    }))()`);
    checkEqual('操作菜单显示商品名', menu.subtitle, p1.name);
    checkEqual('操作菜单四行文案', menu.items, ['编辑款式', '已为主打', '下架', '删除']);
    checkEqual('已为主打时设为主打禁用', menu.featuredDisabled, true);
    await shot('product-menu-390');
    await click('[data-sheet-close]');
    await waitFor('!document.querySelector(".sheet[data-sheet=product-menu]")');

    // Down: confirmation cancel then confirm.
    await click(`[data-product-menu="${p1.id}"]`);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product-menu]"))');
    await click(`[data-product-menu-status="${p1.id}"]`);
    await waitFor('document.querySelector("#dialog-title")?.textContent === "下架款式？"');
    await dialogCancel();
    checkEqual('取消下架确认后 p1 仍在上架列表', await page.evaluate(`Boolean(document.querySelector('[data-product-id="${p1.id}"]'))`), true);
    await click(`[data-product-menu="${p1.id}"]`);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product-menu]"))');
    await click(`[data-product-menu-status="${p1.id}"]`);
    await waitFor('document.querySelector("#dialog-title")?.textContent === "下架款式？"');
    await dialogSubmit();
    await waitFor(`!document.querySelector("#dialog-root [role=dialog]") && !document.querySelector('[data-product-id="${p1.id}"]') && document.querySelectorAll(".product-card").length === 4`, 15000);
    const archivedList = await mobileNode('/products?archived=1&page=1&limit=20');
    check('下架后 archived 列表包含 p1', archivedList.data?.items?.some(item => item.id === p1.id && item.archived === true) === true, 'archived contains p1');
    const homeAfterArchive = await mobileNode('/home');
    check('下架后主打模块移除 p1', !homeAfterArchive.data?.home?.modules?.featured?.items?.some(item => item.title === p1.name), 'featured excludes p1');

    await click('[data-archived="1"]');
    await waitFor(`document.querySelectorAll('.product-card').length === 1 && Boolean(document.querySelector('[data-product-id="${p1.id}"]'))`);
    await click(`[data-product-edit="${p1.id}"]`);
    await waitFor('Boolean(document.querySelector("#product-form")) && document.querySelector("#sheet-title")?.textContent === "编辑款式"');
    const archivedEditor = await page.evaluate(`(() => ({
      hint: document.querySelector('.featured-section .hint')?.textContent || '',
      checked: document.querySelector('[data-switch=featured]')?.getAttribute('aria-checked') || '',
    }))()`);
    checkIncludes('下架款式编辑抽屉提示上架后可设为主打', archivedEditor.hint, '下架款式上架后可设为主打');
    checkEqual('下架款式 featured 开关为关', archivedEditor.checked, 'false');
    await click('[data-switch="featured"]');
    await waitFor('document.querySelector("#toast").textContent.includes("请先上架款式")');
    checkEqual('下架款式点击设为主打保持关闭且不发切换', await page.evaluate('document.querySelector("[data-switch=featured]").getAttribute("aria-checked")'), 'false');
    await click('[data-sheet-close]');
    await waitFor('!document.querySelector(".sheet[data-sheet=product]")');

    await click(`[data-product-menu="${p1.id}"]`);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product-menu]"))');
    const archivedMenu = await page.evaluate(`(() => ({
      status: document.querySelector('[data-product-menu-status]')?.textContent.trim() || '',
      featuredAriaDisabled: document.querySelector('[data-product-menu-featured]')?.getAttribute('aria-disabled') || '',
    }))()`);
    checkEqual('下架款菜单文案变为「上架」', archivedMenu.status, '上架');
    checkEqual('下架款菜单「设为主打」带 aria-disabled', archivedMenu.featuredAriaDisabled, 'true');
    await click('[data-product-menu-featured]');
    await waitFor('document.querySelector("#toast").textContent.includes("请先上架款式")');
    checkEqual('下架款点击设为主打仍保留操作菜单', await page.evaluate('Boolean(document.querySelector(".sheet[data-sheet=product-menu]"))'), true);
    await click(`[data-product-menu-status="${p1.id}"]`);
    await waitFor('document.querySelector("#dialog-title")?.textContent === "上架款式？"');
    await dialogSubmit();
    await waitFor('document.querySelector(".empty-state")?.textContent.includes("暂无下架款式")', 15000);
    await click('[data-archived="0"]');
    await waitFor(`document.querySelectorAll('.product-card').length === 5 && Boolean(document.querySelector('[data-product-id="${p1.id}"]'))`, 15000);
    const p1Restored = await mobileNode('/products/' + encodeURIComponent(p1.id));
    checkEqual('上架后 p1 archived=false', p1Restored.data?.product?.archived, false);

    // Set p2 as featured (success path).
    await click(`[data-product-menu="${p2.id}"]`);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product-menu]"))');
    checkEqual('未主打款菜单文案为「设为主打」', await page.evaluate('document.querySelector("[data-product-menu-featured]").textContent.trim()'), '设为主打');
    await click(`[data-product-menu-featured="${p2.id}"]`);
    await waitFor(`!document.querySelector(".sheet[data-sheet=product-menu]") && document.querySelector("#toast").textContent.includes("已设为主打") && Boolean(document.querySelector('[data-product-id="${p2.id}"] .featured-badge'))`, 15000);
    const homeAfterFeatured = await mobileNode('/home');
    check('设为主打后首页主打模块包含 p2', homeAfterFeatured.data?.home?.modules?.featured?.items?.some(item => item.title === p2.name) === true, 'featured contains p2');
    checkEqual('p2 featured 标记为 true', (await mobileNode('/products/' + encodeURIComponent(p2.id))).data?.product?.featured, true);

    // Simulated mobile_featured_full error.
    await click(`[data-product-menu="${p3.id}"]`);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product-menu]"))');
    failFeaturedFull = true;
    await click(`[data-product-menu-featured="${p3.id}"]`);
    await waitFor('document.querySelector("#toast").textContent.includes("主打款式已满，请先移除一项")', 10000);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product-menu]")) && !document.querySelector("[data-product-menu-featured]").disabled', 10000);
    checkEqual('主打已满错误时 p3 未被设为 featured', (await mobileNode('/products/' + encodeURIComponent(p3.id))).data?.product?.featured, false);
    const homeAfterFull = await mobileNode('/home');
    check('主打已满错误后主打模块未加入 p3', !homeAfterFull.data?.home?.modules?.featured?.items?.some(item => item.title === p3.name), 'featured excludes p3');
    await click('[data-sheet-close]');
    await waitFor('!document.querySelector(".sheet[data-sheet=product-menu]")');
    failFeaturedFull = false;

    // Delete p4: cancel first, then confirm.
    await click(`[data-product-menu="${p4.id}"]`);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product-menu]"))');
    await click(`[data-product-menu-delete="${p4.id}"]`);
    await waitFor('document.querySelector("#dialog-title")?.textContent === "删除款式？"');
    checkIncludes('删除确认文案包含款式名', await page.evaluate('document.querySelector("#dialog-root [role=dialog]").innerText'), p4.name);
    await dialogCancel();
    checkEqual('取消删除后 p4 仍在列表', await page.evaluate(`Boolean(document.querySelector('[data-product-id="${p4.id}"]'))`), true);
    await click(`[data-product-menu="${p4.id}"]`);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product-menu]"))');
    await click(`[data-product-menu-delete="${p4.id}"]`);
    await waitFor('document.querySelector("#dialog-title")?.textContent === "删除款式？"');
    await dialogSubmit();
    await waitFor(`!document.querySelector("#dialog-root [role=dialog]") && !document.querySelector('[data-product-id="${p4.id}"]') && document.querySelectorAll(".product-card").length === 4`, 15000);
    const listAfterDelete = await mobileNode('/products?archived=0&page=1&limit=20');
    check('删除后列表总数 4 且不含 p4', listAfterDelete.data?.total === 4 && !listAfterDelete.data?.items?.some(item => item.id === p4.id), 'total 4 without p4');

    // Edit via menu stays on products screen with sheet 'product'.
    await click(`[data-product-menu="${p2.id}"]`);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product-menu]"))');
    await click(`[data-product-menu-edit="${p2.id}"]`);
    await waitFor('Boolean(document.querySelector("#product-form")) && document.querySelector("#sheet-title")?.textContent === "编辑款式" && !document.querySelector(".sheet[data-sheet=product-menu]")');
    const editInfo = await page.evaluate(`(() => ({
      navPresent: Boolean(document.querySelector('.app-shell .bottom-nav')),
      tiles: document.querySelectorAll('.upload-tile').length,
      tileState: document.querySelector('.upload-tile')?.dataset.state || '',
      cover: document.querySelector('.upload-tile .cover-tag')?.textContent || '',
      name: document.querySelector('#product-form [data-bind=name]')?.value || '',
    }))()`);
    checkEqual('操作菜单编辑保留 products 屏幕的底部导航', editInfo.navPresent, true);
    checkEqual('编辑抽屉回显既有图片与名称', { tiles: editInfo.tiles, tileState: editInfo.tileState, cover: editInfo.cover, name: editInfo.name },
      { tiles: 1, tileState: 'done', cover: '首图', name: p2.name });
    await fill('#product-form [data-bind="description"]', '经操作菜单编辑后的说明。');
    const editMark = await apiMark();
    await click('[data-action="save-product"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=product]") && document.querySelector("#toast").textContent.includes("款式已保存") && document.querySelectorAll(".product-card").length === 4 && !document.querySelector(".loading-state")', 15000);
    const editCalls = (await callsSince(editMark)).filter(call => call.path === `/api/mobile/products/${p2.id}` && call.method === 'PUT');
    checkEqual('菜单编辑保存发一次 PUT', editCalls.length, 1);
    const editBody = editCalls[0].body ? JSON.parse(editCalls[0].body) : {};
    checkEqual('编辑 PUT 保留 sku/分类/标签/主打并更新简介',
      {
        name: editBody.name, description: editBody.description, sku: editBody.sku,
        categoryId: editBody.categoryId, tagIds: editBody.tagIds, featured: editBody.featured,
      },
      { name: p2.name, description: '经操作菜单编辑后的说明。', sku: 'SK-002', categoryId: catB.id, tagIds: [tagA.id], featured: true });
  });

  await runCase('分类管理全屏页、批量保存与草稿保留', async () => {
    await click('[data-action="manage-categories"]');
    await waitFor('Boolean(document.querySelector(".categories-page")) && document.querySelector(".categories-header .page-title")?.textContent === "分类管理"');
    const headerInfo = await page.evaluate(`(() => {
      const title = document.querySelector('.categories-header .page-title');
      const rect = title.getBoundingClientRect();
      const back = document.querySelector('.back-btn[data-action="categories-back"]');
      return {
        centerDelta: Math.abs(rect.left + rect.width / 2 - innerWidth / 2),
        backPresent: Boolean(back),
        backIcon: back?.querySelector('img')?.getAttribute('src') || '',
        backLeft: back ? back.getBoundingClientRect().left : 9999,
        closeButtons: document.querySelectorAll('.categories-page .sheet-close, .categories-page [data-action="categories-close"]').length,
        rows: document.querySelectorAll('.category-manage-row').length,
      };
    })()`);
    check('分类管理标题水平居中（偏差 ≤1px）', headerInfo.centerDelta <= 1, `delta=${headerInfo.centerDelta}`);
    checkEqual('左上返回按钮与 chevron-left 图标', { present: headerInfo.backPresent, icon: headerInfo.backIcon.includes('chevron-left') }, { present: true, icon: true });
    check('返回按钮位于左侧', headerInfo.backLeft < 100, `left=${headerInfo.backLeft}`);
    checkEqual('分类管理页无旧右上关闭 X', headerInfo.closeButtons, 0);
    checkEqual('初始分类草稿 3 项', headerInfo.rows, 3);

    const draftMark = await apiMark();
    await click('[data-action="categories-add"]');
    await waitFor('Boolean(document.querySelector("#dialog-text"))');
    await fill('#dialog-text', '草稿分类');
    await dialogSubmit();
    await waitFor('!document.querySelector("#dialog-root [role=dialog]") && document.querySelector(".category-manage-list")?.textContent.includes("草稿分类")');
    await click(`[data-category-edit="${catB.id}"]`);
    await waitFor('Boolean(document.querySelector("#dialog-text"))');
    await fill('#dialog-text', '裙装草稿');
    await dialogSubmit();
    await waitFor(`!document.querySelector("#dialog-root [role=dialog]") && document.querySelector('.category-manage-row[data-category-row="${catB.id}"] .category-manage-name')?.textContent === "裙装草稿"`);
    const draftWrites = (await callsSince(draftMark)).filter(call => call.path.startsWith('/api/mobile/categories') && call.method !== 'GET');
    checkEqual('分类草稿增改不产生写请求', draftWrites.length, 0);
    await shot('categories-page-390');

    await click('[data-action="categories-back"]');
    await waitFor('document.querySelector("#dialog-title")?.textContent === "放弃未保存修改？"');
    await dialogCancel();
    check('取消放弃后仍停留在分类页并保留草稿', await page.evaluate('Boolean(document.querySelector(".categories-page")) && document.querySelector(".categories-page").textContent.includes("裙装草稿")'), true);
    await click('[data-action="categories-back"]');
    await waitFor('document.querySelector("#dialog-title")?.textContent === "放弃未保存修改？"');
    await dialogSubmit();
    await waitFor('!document.querySelector("#dialog-root [role=dialog]") && Boolean(document.querySelector("[data-action=new-product]")) && !document.querySelector(".categories-page")');
    const categoriesAfterDiscard = await mobileNode('/categories');
    check('放弃草稿后服务端分类未变化',
      categoriesAfterDiscard.data?.items?.length === 3
      && categoriesAfterDiscard.data.items.find(item => item.id === catB.id)?.name === '裙装'
      && !categoriesAfterDiscard.data.items.some(item => item.name === '草稿分类'), 'categories unchanged');

    // Enter categories from product edit sheet, keep product draft while category draft fails then retries.
    await click(`[data-product-edit="${p2.id}"]`);
    await waitFor('Boolean(document.querySelector("#product-form"))');
    await fill('#product-form [data-bind="name"]', '柔和针织衫（草稿）');
    await click('.sheet [data-action="manage-categories"]');
    await waitFor('Boolean(document.querySelector(".categories-page")) && !document.querySelector(".sheet")');
    checkEqual('从商品抽屉进入分类页，初始草稿 3 项', await page.evaluate('document.querySelectorAll(".category-manage-row").length'), 3);

    await click(`[data-category-delete="${catC.id}"]`);
    await waitFor(`!document.querySelector('.category-manage-row[data-category-row="${catC.id}"]')`);
    await click(`[data-category-edit="${catB.id}"]`);
    await waitFor('Boolean(document.querySelector("#dialog-text"))');
    await fill('#dialog-text', '裙装定制');
    await dialogSubmit();
    await waitFor(`document.querySelector('.category-manage-row[data-category-row="${catB.id}"] .category-manage-name')?.textContent === "裙装定制"`);
    await click('[data-action="categories-add"]');
    await waitFor('Boolean(document.querySelector("#dialog-text"))');
    await fill('#dialog-text', '礼服');
    await dialogSubmit();
    await waitFor('!document.querySelector("#dialog-root [role=dialog]") && [...document.querySelectorAll(".category-manage-name")].some(node => node.textContent === "礼服")');
    const firstSaveMark = await apiMark();
    failCategoryPostOnce = true;
    await click('[data-action="categories-save"]');
    await waitFor('Boolean(document.querySelector("[data-category-error]")) && document.querySelector("[data-category-error]").textContent.includes("保存失败") && !document.querySelector("[data-action=categories-save]").disabled', 15000);
    check('部分失败时保持分类页并展示错误',
      await page.evaluate('Boolean(document.querySelector(".categories-page")) && document.querySelector("[data-category-error]").textContent.includes("保存失败")'), true);
    check('失败后分类草稿保留改名与新增项',
      await page.evaluate('[...document.querySelectorAll(".category-manage-name")].map(node => node.textContent).includes("裙装定制") && [...document.querySelectorAll(".category-manage-name")].map(node => node.textContent).includes("礼服")'), true);
    checkEqual('失败后已删除分类不回草稿', await page.evaluate(`Boolean(document.querySelector('.category-manage-row[data-category-row="${catC.id}"]'))`), false);
    await shot('category-error-390');
    const firstWrites = (await callsSince(firstSaveMark)).filter(call => call.path.startsWith('/api/mobile/categories') && call.method !== 'GET');
    checkEqual('首次保存写请求严格按 DELETE→PUT→POST 顺序',
      firstWrites.map(call => ({ method: call.method, path: call.path, body: call.body ? JSON.parse(call.body) : null })),
      [
        { method: 'DELETE', path: `/api/mobile/categories/${catC.id}`, body: null },
        { method: 'PUT', path: `/api/mobile/categories/${catB.id}`, body: { name: '裙装定制' } },
        { method: 'POST', path: '/api/mobile/categories', body: { name: '礼服' } },
      ]);
    const categoriesAfterFailure = await mobileNode('/categories');
    check('首次保存部分成功后：分类删除与改名已生效、新增未生效',
      !categoriesAfterFailure.data.items.some(item => item.id === catC.id)
      && categoriesAfterFailure.data.items.find(item => item.id === catB.id)?.name === '裙装定制'
      && !categoriesAfterFailure.data.items.some(item => item.name === '礼服'), 'baseline refreshed');

    const secondSaveMark = await apiMark();
    await click('[data-action="categories-save"]');
    await waitFor('Boolean(document.querySelector("#product-form")) && document.querySelector("#sheet-title")?.textContent === "编辑款式" && document.querySelector("#toast").textContent.includes("分类已保存")', 15000);
    const secondWrites = (await callsSince(secondSaveMark)).filter(call => call.path.startsWith('/api/mobile/categories') && call.method !== 'GET');
    checkEqual('再次保存仅重试剩余 POST，不重复 DELETE/PUT',
      secondWrites.map(call => ({ method: call.method, path: call.path, body: call.body ? JSON.parse(call.body) : null })),
      [{ method: 'POST', path: '/api/mobile/categories', body: { name: '礼服' } }]);
    const categoriesAfterRetry = await mobileNode('/categories');
    check('重试成功后分类列表含衣装定制与礼服、不含配饰',
      categoriesAfterRetry.data.items.find(item => item.id === catB.id)?.name === '裙装定制'
      && categoriesAfterRetry.data.items.some(item => item.name === '礼服')
      && !categoriesAfterRetry.data.items.some(item => item.id === catC.id), 'categories saved');
    checkEqual('返回商品抽屉后商品草稿名称保留', await page.evaluate('document.querySelector("#product-form [data-bind=name]").value'), '柔和针织衫（草稿）');
    checkEqual('返回商品抽屉后商品图片队列保留', await page.evaluate('document.querySelectorAll(".upload-tile").length + ":" + document.querySelector(".upload-tile")?.dataset.state'), '1:done');
    check('返回后分类胶囊同步新分类',
      await page.evaluate(`document.querySelector('[data-product-category-choice="${catB.id}"]')?.textContent.includes('裙装定制') && [...document.querySelectorAll('[data-product-category-choice]')].some(node => node.textContent.includes('礼服'))`), true);
    await click('[data-sheet-close]');
    await waitFor('document.querySelector("#dialog-title")?.textContent === "放弃未保存修改？"');
    await dialogSubmit();
    await waitFor('!document.querySelector(".sheet[data-sheet=product]")');
    check('商品列表分类胶囊同步新分类',
      await page.evaluate(`document.querySelector('[data-category-pill="${catB.id}"]')?.textContent.includes('裙装定制') && [...document.querySelectorAll('[data-category-pill]')].some(node => node.textContent.includes('礼服'))`), true);
  });

  await runCase('首页模块 Toggle（直接保存/失败回滚/409 刷新）', async () => {
    await click('[data-nav="home"]');
    await waitFor('document.querySelectorAll("[data-module-card]").length === 6 && !document.querySelector(".loading-state")', 15000);
    const homeInfo = await page.evaluate(`(() => ({
      order: [...document.querySelectorAll('[data-module-card]')].map(card => card.dataset.moduleCard),
      heroToggle: Boolean(document.querySelector('[data-home-toggle="hero"]')),
      heroLock: Boolean(document.querySelector('[data-module-card="hero"] .module-lock')),
      heroStatus: document.querySelector('[data-module-card="hero"] .module-copy small')?.textContent || '',
      toggles: [...document.querySelectorAll('[data-home-toggle]')].map(node => ({ key: node.dataset.homeToggle, checked: node.getAttribute('aria-checked'), status: node.closest('.module-card').querySelector('small')?.textContent || '' })),
      preview: document.querySelector('[data-preview-screen="home"]') !== null,
    }))()`);
    checkEqual('首页按 moduleOrder 渲染 6 张模块卡', homeInfo.order, ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation']);
    checkEqual('hero 常显锁且无 Toggle', { toggle: homeInfo.heroToggle, lock: homeInfo.heroLock, status: homeInfo.heroStatus }, { toggle: false, lock: true, status: '常显' });
    checkEqual('其余 5 个模块默认显示并带开关',
      homeInfo.toggles.map(item => `${item.key}:${item.checked}:${item.status}`),
      ['business:true:已显示', 'categories:true:已显示', 'featured:true:已显示', 'factory:true:已显示', 'cooperation:true:已显示']);
    checkEqual('首页顶栏带预览胶囊', homeInfo.preview, true);
    await shot('home-390');

    const homeBefore = await mobileNode('/home');
    const businessMark = await apiMark();
    await click('[data-home-toggle="business"]');
    await waitFor('document.querySelector("[data-home-toggle=business]").getAttribute("aria-checked") === "false" && document.querySelector("[data-module-card=business] small")?.textContent === "已隐藏" && document.querySelector("#toast").textContent.includes("已隐藏") && !document.querySelector("[data-home-toggle=business]").disabled', 15000);
    const layoutCalls = (await callsSince(businessMark)).filter(call => call.path === '/api/mobile/home/layout' && call.method === 'PUT');
    checkEqual('非 hero Toggle 直接发一次 PUT /home/layout', layoutCalls.length, 1);
    const layoutBody = layoutCalls[0].body ? JSON.parse(layoutCalls[0].body) : {};
    checkEqual('layout 请求体字段严格为 expectedDataVersion/moduleOrder/visibility',
      Object.keys(layoutBody).sort(), ['expectedDataVersion', 'moduleOrder', 'visibility']);
    checkEqual('layout.visibility 含全部 6 键且 hero=true/business=false',
      { order: layoutBody.moduleOrder, keys: Object.keys(layoutBody.visibility || {}).sort(), hero: layoutBody.visibility?.hero, business: layoutBody.visibility?.business },
      { order: ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'], keys: ['business', 'categories', 'cooperation', 'factory', 'featured', 'hero'], hero: true, business: false });
    checkEqual('layout expectedDataVersion 与当前 home 版本一致', layoutBody.expectedDataVersion, homeBefore.data?.dataVersion);
    const homeAfterToggle = await mobileNode('/home');
    checkEqual('Toggle 成功已持久化到服务端', homeAfterToggle.data?.home?.modules?.business?.enabled, false);

    await page.navigate(base + '/m/');
    await waitFor('Boolean(document.querySelector("[data-action=new-product]")) && !document.querySelector(".loading-state")', 15000);
    await click('[data-nav="home"]');
    await waitFor('document.querySelectorAll("[data-module-card]").length === 6 && !document.querySelector(".loading-state")');
    checkEqual('刷新后 business 隐藏状态保持',
      await page.evaluate('document.querySelector("[data-home-toggle=business]").getAttribute("aria-checked") + ":" + document.querySelector("[data-module-card=business] small").textContent'),
      'false:已隐藏');
    await click('[data-home-toggle="business"]');
    await waitFor('document.querySelector("[data-home-toggle=business]").getAttribute("aria-checked") === "true" && !document.querySelector("[data-home-toggle=business]").disabled', 15000);
    checkEqual('恢复 business 显示已持久化', (await mobileNode('/home')).data?.home?.modules?.business?.enabled, true);

    // Failure (500) -> optimistic rollback.
    failLayoutStatus = 500;
    const failMark = await apiMark();
    await click('[data-home-toggle="categories"]');
    await waitFor('document.querySelector("#toast").textContent.includes("保存失败，请重试") && document.querySelector("[data-home-toggle=categories]").getAttribute("aria-checked") === "true" && document.querySelector("[data-module-card=categories] small")?.textContent === "已显示" && !document.querySelector("[data-home-toggle=categories]").disabled', 15000);
    const failCalls = await callsSince(failMark);
    checkEqual('保存失败时已尝试 PUT layout', failCalls.filter(call => call.path === '/api/mobile/home/layout').length, 1);
    checkEqual('500 失败后乐观回滚且不再请求 /home', failCalls.filter(call => call.path === '/api/mobile/home').length, 0);
    checkEqual('500 失败后服务端状态未变', (await mobileNode('/home')).data?.home?.modules?.categories?.enabled, true);
    failLayoutStatus = 0;

    // 409: another operator updated cooperation=false; clicking a stale toggle triggers refresh.
    const freshHome = await mobileNode('/home');
    const visibility = Object.fromEntries(['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'].map(key => [
      key, key === 'hero' ? true : Boolean(freshHome.data.home.modules[key].enabled),
    ]));
    visibility.cooperation = false;
    const externalUpdate = await mobileNode('/home/layout', {
      method: 'PUT',
      body: { expectedDataVersion: freshHome.data.dataVersion, moduleOrder: [...freshHome.data.home.moduleOrder], visibility },
    });
    checkEqual('外部更新 cooperation=false 成功', externalUpdate.status, 200);
    failLayoutStatus = 409;
    const conflictMark = await apiMark();
    await click('[data-home-toggle="featured"]');
    await waitFor('document.querySelector("#toast").textContent.includes("资料已被其他操作更新，已刷新最新状态") && document.querySelector("[data-home-toggle=featured]").getAttribute("aria-checked") === "true" && document.querySelector("[data-home-toggle=cooperation]").getAttribute("aria-checked") === "false" && !document.querySelector("[data-home-toggle=featured]").disabled', 15000);
    checkEqual('409 后 featured 回滚为已显示、cooperation 刷新为最新隐藏',
      await page.evaluate('document.querySelector("[data-home-toggle=featured]").getAttribute("aria-checked") + ":" + document.querySelector("[data-home-toggle=cooperation]").getAttribute("aria-checked") + ":" + document.querySelector("[data-module-card=cooperation] small").textContent'),
      'true:false:已隐藏');
    const conflictCalls = await callsSince(conflictMark);
    const putIndex = conflictCalls.findIndex(call => call.path === '/api/mobile/home/layout' && call.method === 'PUT');
    const getIndex = conflictCalls.findIndex(call => call.path === '/api/mobile/home' && call.method === 'GET');
    check('409 后先发 PUT 再重新 GET /home 刷新', putIndex >= 0 && getIndex > putIndex, `put=${putIndex} get=${getIndex}`);
    await shot('home-toggle-conflict-390');
    failLayoutStatus = 0;
    await click('[data-home-toggle="cooperation"]');
    await waitFor('document.querySelector("[data-home-toggle=cooperation]").getAttribute("aria-checked") === "true" && !document.querySelector("[data-home-toggle=cooperation]").disabled', 15000);
    checkEqual('冲突刷新后再次 Toggle 成功持久化', (await mobileNode('/home')).data?.home?.modules?.cooperation?.enabled, true);
  });

  await runCase('首页六个编辑抽屉（脏关闭/hero 简介保留/视频保留）', async () => {
    // Business drawer: add/delete/limit 6/edit/save.
    await click('[data-module="business"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=module]")) && document.querySelector("#sheet-title")?.textContent === "编辑主营业务"');
    const businessInitial = await page.evaluate(`(() => {
      const sheet = document.querySelector('.sheet[data-sheet=module]');
      return {
        grip: Boolean(sheet.querySelector('.sheet-grip')),
        items: sheet.querySelectorAll('[data-home-item]').length,
        enabledSwitch: sheet.querySelectorAll('[data-switch=enabled]').length,
        text: sheet.innerText,
      };
    })()`);
    checkEqual('业务抽屉为底部 sheet 且无「显示此模块」开关', { grip: businessInitial.grip, enabledSwitch: businessInitial.enabledSwitch, mentions: businessInitial.text.includes('显示此模块') }, { grip: true, enabledSwitch: 0, mentions: false });
    checkEqual('业务抽屉初始 2 项', businessInitial.items, 2);
    const newBusinessTitles = ['服饰定制', '样衣打版', '质量检验', '批量交付'];
    for (let count = 3; count <= 6; count += 1) {
      await click('[data-action="add-home-item"]');
      await waitFor(`document.querySelectorAll('[data-home-item]').length === ${count}`);
    }
    checkEqual('业务条目达 6 项上限后添加按钮禁用', await page.evaluate('document.querySelector("[data-action=add-home-item]").disabled'), true);
    const lastBusinessId = await page.evaluate('[...document.querySelectorAll("[data-home-item]")].at(-1).dataset.homeItem');
    await click(`[data-remove-home-item="${lastBusinessId}"]`);
    await waitFor('document.querySelectorAll("[data-home-item]").length === 5 && !document.querySelector("[data-action=add-home-item]").disabled');
    await click('[data-action="add-home-item"]');
    await waitFor('document.querySelectorAll("[data-home-item]").length === 6');
    await fill('[data-bind="items.0.title"]', '原创女装设计（改）');
    for (let index = 0; index < 4; index += 1) await fill(`[data-bind="items.${index + 2}.title"]`, newBusinessTitles[index]);
    await shot('home-business-drawer-390');
    const businessSaveMark = await apiMark();
    await click('[data-action="save-module"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=module]") && document.querySelector("#toast").textContent.includes("模块已保存") && document.querySelectorAll("[data-module-card]").length === 6', 15000);
    const businessSave = (await callsSince(businessSaveMark)).find(call => call.path === '/api/mobile/home/business' && call.method === 'PUT');
    check('业务抽屉保存 PUT /home/business', Boolean(businessSave), 'PUT sent');
    const businessBody = businessSave?.body ? JSON.parse(businessSave.body) : {};
    checkEqual('业务模块保存 6 项且首项与新增项正确',
      { count: businessBody.module?.items?.length, first: businessBody.module?.items?.[0]?.title, titles: businessBody.module?.items?.slice(2).map(item => item.title) },
      { count: 6, first: '原创女装设计（改）', titles: newBusinessTitles });
    const homeBusinessSaved = (await mobileNode('/home')).data?.home?.modules?.business;
    checkEqual('业务模块服务端回读 6 项', homeBusinessSaved?.items?.length, 6);

    // Dirty close confirm: cancel keeps edits; Escape opens confirm; confirm discards.
    await click('[data-module="business"]');
    await waitFor('Boolean(document.querySelector("#module-form"))');
    await fill('[data-bind="items.0.title"]', '不应保存的改动');
    await click('[data-sheet-close]');
    await waitFor('document.querySelector("#dialog-title")?.textContent === "放弃未保存修改？"');
    checkEqual('脏关闭确认按钮为取消/放弃修改', await page.evaluate('document.querySelector("#dialog-root [data-dialog-secondary]").textContent + ":" + document.querySelector("#dialog-root [data-dialog-submit]").textContent'), '取消:放弃修改');
    await shot('dirty-confirm-390');
    await dialogCancel();
    checkEqual('取消后保留草稿输入', await page.evaluate('document.querySelector("[data-bind=\'items.0.title\']").value'), '不应保存的改动');
    await pressEscape();
    await waitFor('document.querySelector("#dialog-title")?.textContent === "放弃未保存修改？"');
    await dialogCancel();
    check('Escape 脏关闭取消后仍在抽屉', await page.evaluate('Boolean(document.querySelector("#module-form"))'), true);
    await click('[data-sheet-close]');
    await waitFor('document.querySelector("#dialog-title")?.textContent === "放弃未保存修改？"');
    await dialogSubmit();
    await waitFor('!document.querySelector(".sheet[data-sheet=module]")');
    checkEqual('确认放弃后服务端业务未写入未保存改动',
      (await mobileNode('/home')).data?.home?.modules?.business?.items?.[0]?.title, '原创女装设计（改）');

    // Hero drawer: no description input, backend description preserved.
    await click('[data-module="hero"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=module]")) && document.querySelector("#sheet-title")?.textContent === "品牌门面"');
    const heroInfo = await page.evaluate(`(() => {
      const sheet = document.querySelector('.sheet[data-sheet=module]');
      return {
        descriptionInput: sheet.querySelectorAll('[data-bind=description]').length,
        mentionsDescription: sheet.innerText.includes('商家简介'),
        enabledSwitch: sheet.querySelectorAll('[data-switch=enabled]').length,
        mentionsEnabled: sheet.innerText.includes('显示此模块'),
        lockRow: sheet.querySelectorAll('.hero-lock-row').length,
        count: sheet.querySelector('[data-upload-count="module-root"]')?.textContent || '',
        hasAdd: Boolean(sheet.querySelector('[data-queue-add="module-root"]')),
      };
    })()`);
    checkEqual('hero 抽屉无商家简介输入/无显示开关/无 hero-lock-row', {
      descriptionInput: heroInfo.descriptionInput, mentionsDescription: heroInfo.mentionsDescription,
      enabledSwitch: heroInfo.enabledSwitch, mentionsEnabled: heroInfo.mentionsEnabled, lockRow: heroInfo.lockRow,
    }, { descriptionInput: 0, mentionsDescription: false, enabledSwitch: 0, mentionsEnabled: false, lockRow: 0 });
    checkEqual('hero 门面图片队列新组件显示计数 1 / 3', heroInfo.count, '1 / 3');
    checkEqual('hero 门面图片队列有添加方块', heroInfo.hasAdd, true);
    await fill('#module-form [data-bind="slogan"]', '独立女装 · 新版定位');
    await shot('home-hero-drawer-390');
    const heroMark = await apiMark();
    await click('[data-action="save-module"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=module]") && document.querySelector("#toast").textContent.includes("模块已保存") && document.querySelectorAll("[data-module-card]").length === 6', 15000);
    const heroSave = (await callsSince(heroMark)).find(call => call.path === '/api/mobile/home/hero' && call.method === 'PUT');
    const heroBody = heroSave?.body ? JSON.parse(heroSave.body) : {};
    checkEqual('hero 保存保留后端原 description 并更新 slogan',
      { description: heroBody.module?.description, slogan: heroBody.module?.slogan, name: heroBody.module?.name, enabled: heroBody.module?.enabled },
      { description: heroDescription, slogan: '独立女装 · 新版定位', name: brandName, enabled: true });
    const homeHeroAfter = (await mobileNode('/home')).data?.home?.modules?.hero;
    checkEqual('hero 服务端 description 未丢失', homeHeroAfter?.description, heroDescription);
    checkEqual('hero 服务端 slogan 已更新', homeHeroAfter?.slogan, '独立女装 · 新版定位');

    // Categories drawer: add item with single-image queue limit 1.
    await click('[data-module="categories"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=module]")) && document.querySelector("#sheet-title")?.textContent === "编辑生产品类"');
    checkEqual('生产品类抽屉初始 1 项', await page.evaluate('document.querySelectorAll("[data-home-item]").length'), 1);
    await click('[data-action="add-home-item"]');
    await waitFor('document.querySelectorAll("[data-home-item]").length === 2');
    const newCategoryItemId = await page.evaluate('[...document.querySelectorAll("[data-home-item]")].at(-1).dataset.homeItem');
    await fill('[data-bind="items.1.title"]', '新品类项');
    await fill('[data-bind="items.1.description"]', '测试说明');
    await setFiles(`[data-file-add="item-${newCategoryItemId}"]`, [categoryPhotoFile]);
    await waitFor(`Boolean(document.querySelector('[data-upload-target="item-${newCategoryItemId}"] .upload-tile[data-state="done"]'))`, 20000);
    checkEqual('品类单图队列达 1 张后隐藏添加方块', await page.evaluate(`document.querySelector('[data-queue-add="item-${newCategoryItemId}"]') === null`), true);
    const categoryMark = await apiMark();
    await click('[data-action="save-module"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=module]") && document.querySelector("#toast").textContent.includes("模块已保存") && document.querySelectorAll("[data-module-card]").length === 6', 15000);
    const categorySave = (await callsSince(categoryMark)).find(call => call.path === '/api/mobile/home/categories' && call.method === 'PUT');
    const categoryBody = categorySave?.body ? JSON.parse(categorySave.body) : {};
    checkEqual('品类抽屉保存新条目与图片', {
      count: categoryBody.module?.items?.length,
      title: categoryBody.module?.items?.[1]?.title,
      desc: categoryBody.module?.items?.[1]?.description,
      mediaCount: categoryBody.module?.items?.[1]?.mediaIds?.length,
    }, { count: 2, title: '新品类项', desc: '测试说明', mediaCount: 1 });

    // Featured drawer: edit item description.
    await click('[data-module="featured"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=module]")) && document.querySelector("#sheet-title")?.textContent === "主打款式"');
    const featuredCount = await page.evaluate('document.querySelectorAll("[data-home-item]").length');
    check('主打款式抽屉含已同步条目', featuredCount >= 2, `items=${featuredCount}`);
    await fill('[data-bind="items.0.description"]', '主打说明');
    const featuredMark = await apiMark();
    await click('[data-action="save-module"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=module]") && document.querySelector("#toast").textContent.includes("模块已保存") && document.querySelectorAll("[data-module-card]").length === 6', 15000);
    const featuredSave = (await callsSince(featuredMark)).find(call => call.path === '/api/mobile/home/featured' && call.method === 'PUT');
    const featuredBody = featuredSave?.body ? JSON.parse(featuredSave.body) : {};
    checkEqual('主打款式抽屉保存 item 说明', featuredBody.module?.items?.[0]?.description, '主打说明');

    // Factory drawer: existing video preserved, previewable, not replaceable.
    await click('[data-module="factory"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=module]")) && document.querySelector("#sheet-title")?.textContent === "工厂实力"');
    const factoryInfo = await page.evaluate(`(() => {
      const tile = document.querySelector('.upload-tile[data-kind="video"]');
      const sheet = document.querySelector('.sheet[data-sheet=module]');
      return {
        videoTiles: document.querySelectorAll('.upload-tile[data-kind="video"]').length,
        hasVideo: Boolean(tile?.querySelector('video')),
        hasReplace: Boolean(tile?.querySelector('[data-queue-replace]')),
        hasRemove: Boolean(tile?.querySelector('[data-queue-remove]')),
        hasPreview: Boolean(tile?.querySelector('[data-queue-preview]')),
        oldSelectors: sheet.querySelectorAll('[data-choose-album], [data-choose-camera], .photo-card').length,
      };
    })()`);
    checkEqual('工厂实力保留视频瓦片（video 预览/可删/不可换图）',
      factoryInfo, { videoTiles: 1, hasVideo: true, hasReplace: false, hasRemove: true, hasPreview: true, oldSelectors: 0 });
    await click('.upload-tile[data-kind="video"] [data-queue-preview]');
    await waitFor('document.querySelector("#dialog-title")?.textContent === "媒体预览" && Boolean(document.querySelector("video.preview-image[controls]"))');
    await closeDialog();
    await fill('#module-form [data-bind="title"]', '自有工厂（改）');
    await shot('home-factory-drawer-390');
    const factoryMark = await apiMark();
    await click('[data-action="save-module"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=module]") && document.querySelector("#toast").textContent.includes("模块已保存") && document.querySelectorAll("[data-module-card]").length === 6', 15000);
    const factorySave = (await callsSince(factoryMark)).find(call => call.path === '/api/mobile/home/factory' && call.method === 'PUT');
    const factoryBody = factorySave?.body ? JSON.parse(factorySave.body) : {};
    check('工厂保存保留视频 mediaId 并更新标题',
      factoryBody.module?.title === '自有工厂（改）' && Array.isArray(factoryBody.module?.mediaIds) && factoryBody.module.mediaIds.includes(videoMedia.id), 'video retained');
    const homeFactoryAfter = (await mobileNode('/home')).data?.home?.modules?.factory;
    check('工厂服务端仍保留视频', homeFactoryAfter?.mediaIds?.includes(videoMedia.id) === true, 'server video retained');

    // Cooperation drawer: add/delete/save.
    await click('[data-module="cooperation"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=module]")) && document.querySelector("#sheet-title")?.textContent === "合作须知"');
    await click('[data-action="add-home-item"]');
    await waitFor('document.querySelectorAll("[data-home-item]").length === 2');
    await fill('[data-bind="items.1.title"]', '交期');
    await fill('[data-bind="items.1.description"]', '常规 7–10 天交付。');
    await click('[data-remove-home-item="coop-1"]');
    await waitFor('document.querySelectorAll("[data-home-item]").length === 1');
    checkEqual('删除旧条目后新条目内容保留', await page.evaluate('document.querySelector("[data-bind=\'items.0.title\']").value'), '交期');
    const cooperationMark = await apiMark();
    await click('[data-action="save-module"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=module]") && document.querySelector("#toast").textContent.includes("模块已保存") && document.querySelectorAll("[data-module-card]").length === 6', 15000);
    const cooperationSave = (await callsSince(cooperationMark)).find(call => call.path === '/api/mobile/home/cooperation' && call.method === 'PUT');
    const cooperationBody = cooperationSave?.body ? JSON.parse(cooperationSave.body) : {};
    checkEqual('合作须知保存条目列表', cooperationBody.module?.items?.map(item => [item.title, item.description]), [['交期', '常规 7–10 天交付。']]);
  });

  await runCase('联系页黑卡与编辑联系方式抽屉', async () => {
    await click('[data-nav="contact"]');
    await waitFor('Boolean(document.querySelector("[data-contact-preview]")) && !document.querySelector(".loading-state")', 15000);
    const contactCard = await page.evaluate(`(() => {
      const card = document.querySelector('[data-contact-preview]');
      const qr = card.querySelector('.contact-qr-img');
      const tel = card.querySelector('a[href^="tel:"]');
      return {
        background: getComputedStyle(card).backgroundColor,
        text: card.innerText,
        qrSrc: qr?.getAttribute('src') || '',
        telHref: tel?.getAttribute('href') || '',
        copyWechat: Boolean(card.querySelector('[data-action="contact-copy-wechat"]')),
        entry: Boolean(document.querySelector('[data-action="edit-contact"]')),
      };
    })()`);
    checkEqual('联系黑卡背景为 #161A1F', contactCard.background, 'rgb(22, 26, 31)');
    for (const expected of [brandName, 'LIN STUDIO', '联系人 · 林然', '138 0013 8000', '杭州市余杭区合成路 88 号']) {
      checkIncludes('联系黑卡包含 ' + expected, contactCard.text, expected);
    }
    checkIncludes('联系黑卡二维码图片指向已上传媒体', contactCard.qrSrc, `/api/mobile/media/${qrMedia.id}`);
    checkEqual('联系黑卡拨打电话为 tel 链接', contactCard.telHref, 'tel:13800138000');
    checkEqual('联系黑卡含复制微信号与编辑入口', { copy: contactCard.copyWechat, entry: contactCard.entry }, { copy: true, entry: true });
    await shot('contact-390');

    const copiedMark = (await copiedTexts()).length;
    await click('[data-action="contact-copy-wechat"]');
    await waitFor('document.querySelector("#toast").textContent.includes("微信号已复制")');
    check('复制微信号写入剪贴板', (await copiedTexts()).slice(copiedMark).includes('lin_studio'), 'clipboard contains lin_studio');

    await click('[data-action="edit-contact"]');
    await waitFor('Boolean(document.querySelector("#contact-form")) && document.querySelector(".sheet[data-sheet=contact] #sheet-title")?.textContent === "编辑联系方式"');
    check('编辑抽屉回显保存的联系方式',
      await page.evaluate('["name","phone","wechatId","address"].every(key => document.querySelector(`#contact-form [data-bind="${key}"]`).value.length > 0) && document.querySelector("#contact-form [data-bind=wechatId]").value === "lin_studio"'), true);

    await fill('#contact-form [data-bind="wechatId"]', 'temp_should_not_save');
    await pressEscape();
    await waitFor('document.querySelector("#dialog-title")?.textContent === "放弃未保存修改？"');
    await dialogCancel();
    checkEqual('取消放弃后联系方式草稿保留', await page.evaluate('document.querySelector("#contact-form [data-bind=wechatId]").value'), 'temp_should_not_save');
    await click('[data-sheet-close]');
    await waitFor('document.querySelector("#dialog-title")?.textContent === "放弃未保存修改？"');
    await dialogSubmit();
    await waitFor('!document.querySelector(".sheet[data-sheet=contact]")');
    await click('[data-action="edit-contact"]');
    await waitFor('Boolean(document.querySelector("#contact-form"))');
    checkEqual('重新打开编辑抽屉使用已保存数据而非被放弃草稿', await page.evaluate('document.querySelector("#contact-form [data-bind=wechatId]").value'), 'lin_studio');

    const invalidMark = await apiMark();
    await fill('#contact-form [data-bind="phone"]', '');
    await click('[data-action="save-contact"]');
    await waitFor('Boolean(document.querySelector(".sheet .form-error")) && document.querySelector(".sheet .form-error").textContent.includes("请填写联系电话")');
    checkEqual('联系电话为空时不发 PUT', (await callsSince(invalidMark)).filter(call => call.path === '/api/mobile/contact' && call.method === 'PUT').length, 0);

    await fill('#contact-form [data-bind="phone"]', '13900002222');
    await fill('#contact-form [data-bind="name"]', '林然');
    await fill('#contact-form [data-bind="wechatId"]', 'lin_studio_new');
    await fill('#contact-form [data-bind="address"]', '杭州市西湖区验收路 1 号');

    // QR queue: limit 1; delete existing, upload new, replace via pencil, delete, upload final.
    checkEqual('二维码队列初始 1 张且隐藏添加', await page.evaluate('document.querySelectorAll("[data-upload-target=contact-qr] .upload-tile").length + ":" + Boolean(document.querySelector("[data-queue-add=contact-qr]"))'), '1:false');
    await click('[data-queue-remove="contact-qr"]');
    await waitFor('document.querySelectorAll("[data-upload-target=contact-qr] .upload-tile").length === 0 && Boolean(document.querySelector("[data-queue-add=contact-qr]"))');
    await setFiles('[data-file-add="contact-qr"]', [contactQrFiles[0]]);
    await waitFor('Boolean(document.querySelector("[data-upload-target=contact-qr] .upload-tile[data-state=done]"))', 20000);
    checkEqual('上传二维码后 limit1 隐藏添加方块', await page.evaluate('document.querySelector("[data-queue-add=contact-qr]") === null'), true);
    const qrTileKey = await page.evaluate('document.querySelector("[data-upload-target=contact-qr] .upload-tile").dataset.item');
    holdNextUpload = true;
    await click(`[data-queue-replace="contact-qr"][data-item="${qrTileKey}"]`);
    await setFiles('[data-file-replace="contact-qr"]', [contactQrFiles[1]]);
    const heldQr = await waitForHeldUpload(15000);
    checkEqual('二维码换图在途时保存禁用', await page.evaluate('document.querySelector("[data-action=save-contact]").disabled'), true);
    await page.call('Fetch.continueRequest', { requestId: heldQr.requestId });
    await waitFor('Boolean(document.querySelector("[data-upload-target=contact-qr] .upload-tile[data-state=done]")) && !document.querySelector("[data-action=save-contact]").disabled', 20000);
    checkEqual('二维码换图保持单瓦片', await page.evaluate('document.querySelectorAll("[data-upload-target=contact-qr] .upload-tile").length'), 1);
    await click('[data-queue-remove="contact-qr"]');
    await waitFor('document.querySelectorAll("[data-upload-target=contact-qr] .upload-tile").length === 0');
    await setFiles('[data-file-add="contact-qr"]', [contactQrFiles[2]]);
    await waitFor('Boolean(document.querySelector("[data-upload-target=contact-qr] .upload-tile[data-state=done]")) && !document.querySelector("[data-action=save-contact]").disabled', 20000);

    await shot('contact-edit-drawer-390');
    failContactPutOnce = true;
    const failContactMark = await apiMark();
    await click('[data-action="save-contact"]');
    await waitFor('Boolean(document.querySelector(".sheet .form-error")) && document.querySelector(".sheet .form-error").textContent.includes("保存失败，请重试")', 15000);
    check('联系保存失败时抽屉保留且草稿不丢',
      await page.evaluate('Boolean(document.querySelector("#contact-form")) && document.querySelector("#contact-form [data-bind=wechatId]").value === "lin_studio_new"'), true);
    checkEqual('联系保存失败请求一次 PUT', (await callsSince(failContactMark)).filter(call => call.path === '/api/mobile/contact' && call.method === 'PUT').length, 1);
    checkEqual('联系保存失败后服务端未变化', (await mobileNode('/contact')).data?.wechatId, 'lin_studio');

    const contactMark = await apiMark();
    await click('[data-action="save-contact"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=contact]") && document.querySelector("#toast").textContent.includes("联系方式已保存")', 15000);
    const contactSave = (await callsSince(contactMark)).find(call => call.path === '/api/mobile/contact' && call.method === 'PUT');
    const contactBody = contactSave?.body ? JSON.parse(contactSave.body) : {};
    checkEqual('联系保存 PUT 字段严格',
      Object.keys(contactBody).sort(), ['address', 'name', 'phone', 'qrMediaId', 'schemaVersion', 'wechatId']);
    checkEqual('联系保存字段值正确', {
      schemaVersion: contactBody.schemaVersion, name: contactBody.name, phone: contactBody.phone,
      wechatId: contactBody.wechatId, address: contactBody.address,
      newQr: typeof contactBody.qrMediaId === 'string' && contactBody.qrMediaId.length > 0 && contactBody.qrMediaId !== qrMedia.id,
    }, {
      schemaVersion: 2, name: '林然', phone: '13900002222', wechatId: 'lin_studio_new',
      address: '杭州市西湖区验收路 1 号', newQr: true,
    });
    const savedContact = (await mobileNode('/contact')).data;
    checkEqual('联系保存服务端回读一致', {
      name: savedContact?.name, phone: savedContact?.phone, wechatId: savedContact?.wechatId,
      address: savedContact?.address, qrMediaId: savedContact?.qrMediaId,
    }, {
      name: '林然', phone: '13900002222', wechatId: 'lin_studio_new', address: '杭州市西湖区验收路 1 号', qrMediaId: contactBody.qrMediaId,
    });
    const previewAfter = await page.evaluate(`(() => {
      const card = document.querySelector('[data-contact-preview]');
      return {
        text: card.innerText,
        tel: card.querySelector('a[href^="tel:"]')?.getAttribute('href') || '',
        qr: card.querySelector('.contact-qr-img')?.getAttribute('src') || '',
        copyWechat: Boolean(card.querySelector('[data-action="contact-copy-wechat"]')),
      };
    })()`);
    check('保存后黑卡预览同步更新',
      previewAfter.text.includes('13900002222')
      && previewAfter.text.includes('杭州市西湖区验收路 1 号')
      && previewAfter.tel === 'tel:13900002222' && previewAfter.qr.includes(savedContact.qrMediaId)
      && previewAfter.copyWechat, 'preview updated');
    const copiedAfterSave = (await copiedTexts()).length;
    await click('[data-action="contact-copy-wechat"]');
    await waitFor('document.querySelector("#toast").textContent.includes("微信号已复制")');
    check('保存后复制微信号使用新保存的微信号', (await copiedTexts()).slice(copiedAfterSave).includes('lin_studio_new'), 'clipboard contains updated wechatId');
  });

  await runCase('名片页海报、样式、链接与海报弹窗', async () => {
    await click('[data-nav="card"]');
    await waitFor('Boolean(document.querySelector("[data-card-poster-preview]")) && document.querySelector("[data-card-poster-preview]").complete && document.querySelector("[data-card-poster-preview]").naturalWidth === 750 && document.querySelector("[data-card-poster-preview]").naturalHeight === 1200 && Boolean(document.querySelector("[data-card-rule=showcase]"))', 25000);
    const cardData = await mobileNode('/card');
    checkEqual('读取名片数据成功', cardData.status, 200);
    slug = cardData.data?.slug || '';
    checkMatch('名片 slug 格式正确', slug, /^[A-Za-z0-9_-]{8,32}$/);
    const cardInfo = await page.evaluate(`(() => ({
      rules: ['showcase', 'questionnaire', 'notifications'].map(key => Boolean(document.querySelector('[data-card-rule="' + key + '"]'))).concat(Boolean(document.querySelector('[data-card-access]'))),
      notificationRule: document.querySelector('[data-card-rule="notifications"]')?.innerText || '',
      linkText: document.querySelector('[data-card-link]')?.textContent || '',
      linkHidden: document.querySelector('[data-card-link]')?.classList.contains('sr-only') || false,
      styles: [...document.querySelectorAll('[data-poster-style]')].map(node => [node.dataset.posterStyle, node.getAttribute('aria-pressed')]),
      account: document.querySelector('[data-account-phone]')?.textContent || '',
      logout: Boolean(document.querySelector('[data-action="logout"]')),
    }))()`);
    checkEqual('名片页含三规则行与对外访问开关', cardInfo.rules, [true, true, true, true]);
    checkIncludes('规则卡留言通知显示 GET /notifications 绑定状态', cardInfo.notificationRule, '未绑定');
    checkEqual('隐藏名片链接文本正确', cardInfo.linkText, `${base}/c/${slug}`);
    checkEqual('名片链接文本视觉隐藏（sr-only）', cardInfo.linkHidden, true);
    checkEqual('海报样式初始为极简封面', cardInfo.styles, [['minimal', 'true'], ['gallery', 'false'], ['single', 'false']]);
    checkEqual('底部账号显示登录手机号并带退出', { account: cardInfo.account, logout: cardInfo.logout }, { account: phone, logout: true });
    await shot('card-390');

    const styleSources = { minimal: await page.evaluate('document.querySelector("[data-card-poster-preview]").src') };
    for (const style of ['gallery', 'single', 'minimal']) {
      const previous = await page.evaluate('document.querySelector("[data-card-poster-preview]").src');
      const styleMark = await apiMark();
      await click(`[data-poster-style="${style}"]`);
      await waitFor(`document.querySelector('[data-poster-style="${style}"]').getAttribute('aria-pressed') === "true" && (() => { const image = document.querySelector('[data-card-poster-preview]'); return Boolean(image && image.complete && image.naturalWidth === 750 && image.naturalHeight === 1200 && image.src && image.src !== ${JSON.stringify(previous)}); })()`, 25000);
      const styleCalls = (await callsSince(styleMark)).filter(call => call.path === '/api/mobile/card' && call.method === 'PUT');
      checkEqual(`切换样式 ${style} 发一次 PUT /card`, styleCalls.length, 1);
      checkEqual(`切换样式 ${style} PUT 体为 posterStyle`, styleCalls[0]?.body ? JSON.parse(styleCalls[0].body) : null, { posterStyle: style });
      checkEqual(`切换样式 ${style} 服务端持久化`, (await mobileNode('/card')).data?.posterStyle, style);
      if (style === 'gallery' || style === 'single') styleSources[style] = await page.evaluate('document.querySelector("[data-card-poster-preview]").src');
    }
    checkEqual('三种海报样式生成三张不同图片', new Set(Object.values(styleSources)).size, 3);

    await click('[data-action="card-copy-link"]');
    await waitFor(`document.querySelector("#toast").textContent.includes("已复制名片链接") && (window.__copiedTexts || []).includes(${JSON.stringify(`${base}/c/${slug}`)})`);
    check('复制名片链接写入剪贴板', (await copiedTexts()).includes(`${base}/c/${slug}`), 'card link copied');

    await click('[data-action="card-poster-open"]');
    await waitFor('Boolean(document.querySelector("#card-poster-image")) && document.querySelector("#card-poster-image").complete && document.querySelector("#card-poster-image").naturalWidth === 750 && document.querySelector("#card-poster-image").naturalHeight === 1200', 25000);
    const posterStats = await page.evaluate(`(() => {
      const image = document.querySelector('#card-poster-image');
      const canvas = document.createElement('canvas');
      canvas.width = 750; canvas.height = 1200;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(480, 916, 240, 240).data;
      let dark = 0, light = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        const sum = pixels[index] + pixels[index + 1] + pixels[index + 2];
        if (sum < 180) dark += 1; else if (sum > 690) light += 1;
      }
      const download = document.querySelector('#card-poster-download');
      return {
        width: image.naturalWidth, height: image.naturalHeight,
        isPng: image.src.startsWith('data:image/png;base64,'),
        hint: document.querySelector('.poster-hint')?.textContent || '',
        hasDownload: Boolean(download && download.getAttribute('download') === 'card-poster.png' && download.href.startsWith('data:image/png;base64,')),
        hasClose: Boolean(document.querySelector('#dialog-root [data-dialog-close]')),
        dark, light, total: pixels.length / 4,
      };
    })()`);
    checkEqual('海报弹窗为 750×1200 PNG（5:8）', { width: posterStats.width, height: posterStats.height, isPng: posterStats.isPng }, { width: 750, height: 1200, isPng: true });
    checkEqual('海报弹窗提示文案', posterStats.hint, '长按保存图片发朋友圈');
    checkEqual('海报弹窗保留下载次按钮', posterStats.hasDownload, true);
    checkEqual('海报弹窗含关闭按钮', posterStats.hasClose, true);
    check('海报二维码区域黑白像素统计有效', posterStats.dark > 1500 && posterStats.light > 8000 && posterStats.dark + posterStats.light > posterStats.total * 0.4, `dark=${posterStats.dark} light=${posterStats.light}`);
    await shot('card-poster-modal-390');
    await click('#dialog-root [data-dialog-close]');
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")');
    checkEqual('关闭海报弹窗后焦点回到生成按钮', await page.evaluate('document.activeElement?.dataset?.action || ""'), 'card-poster-open');
    await click('[data-action="card-poster-open"]');
    await waitFor('Boolean(document.querySelector("#card-poster-image"))', 20000);
    await pressEscape();
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")');
    checkEqual('Escape 关闭海报弹窗并恢复焦点', await page.evaluate('document.activeElement?.dataset?.action || ""'), 'card-poster-open');
  });

  await runCase('对外展示、访客问卷、留言通知与对外访问设置', async () => {
    // Showcase drawer.
    await openRule('showcase', '对外展示设置');
    await waitFor('document.querySelectorAll("[data-showcase-tag]").length === 3 && Boolean(document.querySelector("[data-showcase-summary]"))');
    const showcaseInitial = await page.evaluate(`(() => {
      const summary = document.querySelector('[data-showcase-summary]');
      return { text: summary.textContent.trim(), tags: summary.dataset.tags, products: summary.dataset.products };
    })()`);
    checkMatch('对外展示统计文案格式', showcaseInitial.text, /^已选展示 \d+ 款$/);
    check('对外展示标签全部默认选中', await page.evaluate('[...document.querySelectorAll("[data-showcase-tag]")].every(node => node.getAttribute("aria-checked") === "true")'), true);
    await click('[data-showcase-reset]');
    await waitFor(`document.querySelector('[data-showcase-summary]').dataset.products === ${JSON.stringify(showcaseInitial.products)}`);
    const productSelector = '[data-showcase-product]';
    const showcaseValue = await page.evaluate(`document.querySelector(${JSON.stringify(productSelector)})?.dataset.showcaseProduct || ''`);
    const separator = showcaseValue.indexOf(':');
    hiddenShowcaseTagId = showcaseValue.slice(0, separator);
    hiddenShowcaseProductId = showcaseValue.slice(separator + 1);
    check('对外展示抽屉含可勾选款式行', Boolean(hiddenShowcaseTagId && hiddenShowcaseProductId), showcaseValue);
    await click(productSelector);
    await waitFor(`document.querySelector(${JSON.stringify(productSelector)}).getAttribute("aria-checked") === "false" && document.querySelector('[data-showcase-summary]').dataset.products === ${JSON.stringify(String(Number(showcaseInitial.products) - 1))}`);
    checkEqual('隐藏单款后行状态文字为「已隐藏」', await page.evaluate(`document.querySelector(${JSON.stringify(productSelector)}).querySelector('.showcase-row-state')?.textContent || ''`), '已隐藏');
    await shot('card-showcase-drawer-390');
    const showcaseMark = await apiMark();
    await click('[data-showcase-save]');
    await waitFor('!document.querySelector("#dialog-root [role=dialog]") && document.querySelector("#toast").textContent.includes("对外展示设置已保存")', 15000);
    const showcasePut = (await callsSince(showcaseMark)).find(call => call.path === '/api/mobile/card' && call.method === 'PUT');
    const showcaseBody = showcasePut?.body ? JSON.parse(showcasePut.body) : {};
    const savedTab = showcaseBody.showcase?.tabs?.find(tab => tab.tagId === hiddenShowcaseTagId);
    checkEqual('对外展示 PUT 保存 selected 展示与隐藏款', { mode: showcaseBody.showcase?.mode, hidden: savedTab?.hiddenProductIds || [] }, { mode: 'selected', hidden: [hiddenShowcaseProductId] });
    const cardAfterShowcase = await mobileNode('/card');
    check('对外展示服务端已保存隐藏款',
      cardAfterShowcase.data?.showcase?.tabs?.some(tab => tab.tagId === hiddenShowcaseTagId && tab.hiddenProductIds.includes(hiddenShowcaseProductId)) === true, 'showcase persisted');
    const visitorProductsForTag = await visitorNode('/api/visitor/cards/' + slug + '/products?tagId=' + encodeURIComponent(hiddenShowcaseTagId));
    checkEqual('访客产品接口返回 200', visitorProductsForTag.status, 200);
    check('访客产品接口已隐藏所选单款', !visitorProductsForTag.data?.items?.some(item => item.id === hiddenShowcaseProductId), 'hidden product excluded');
    check('访客 overview 接口可用', (await visitorNode('/api/visitor/cards/' + slug + '/overview')).status === 200, 'overview 200');

    // Questionnaire drawer.
    await openRule('questionnaire', '访客问卷设置');
    await waitFor('document.querySelectorAll("[data-questionnaire-row]").length === 3');
    checkEqual('问卷总开关默认开启', await page.evaluate('document.querySelector("[data-questionnaire-enabled]").getAttribute("aria-checked")'), 'true');
    checkIncludes('问卷抽屉显示最多 6 项提示', await page.evaluate('document.querySelector("#dialog-root [role=dialog]").innerText'), '最多可添加 6 项');
    await click('[data-q-add]');
    await waitFor('document.querySelectorAll("[data-questionnaire-row]").length === 4');
    const qMark = await apiMark();
    await click('[data-questionnaire-save]');
    await waitFor('Boolean(document.querySelector("[data-panel-error]")) && !document.querySelector("[data-panel-error]").hidden && document.querySelector("[data-panel-error]").textContent.includes("请填写每个问题的文案")');
    checkEqual('问卷空问题阻止 PUT', (await callsSince(qMark)).filter(call => call.path === '/api/mobile/card/questionnaire' && call.method === 'PUT').length, 0);
    await fill('[data-q-label="3"]', '门店名称');
    await click('[data-q-required="3"]');
    await waitFor('document.querySelector("[data-q-required=\'3\']").getAttribute("aria-pressed") === "true"');
    await shot('card-questionnaire-drawer-390');
    const qSaveMark = await apiMark();
    await click('[data-questionnaire-save]');
    await waitFor('!document.querySelector("#dialog-root [role=dialog]") && document.querySelector("#toast").textContent.includes("访客问卷已保存")', 15000);
    const qPut = (await callsSince(qSaveMark)).find(call => call.path === '/api/mobile/card/questionnaire' && call.method === 'PUT');
    const qBody = qPut?.body ? JSON.parse(qPut.body) : {};
    checkEqual('问卷保存 PUT 含 4 项且新增项必填', {
      enabled: qBody.enabled,
      labels: qBody.fields?.map(field => field.label),
      required: qBody.fields?.map(field => field.required),
    }, { enabled: true, labels: ['您的称呼', '微信号', '采购渠道/店铺名', '门店名称'], required: [true, true, true, true] });
    const savedQuestionnaire = (await mobileNode('/card')).data?.questionnaire;
    checkEqual('问卷服务端回读 4 项', savedQuestionnaire?.fields?.map(field => field.label), ['您的称呼', '微信号', '采购渠道/店铺名', '门店名称']);
    checkIncludes('问卷规则卡显示已开启', await page.evaluate('document.querySelector(\'[data-card-rule="questionnaire"]\').innerText'), '已开启');

    // Notification drawer (WeCom only, fake transport).
    await openRule('notifications', '留言通知');
    await waitFor('Boolean(document.querySelector("[data-notification-status-chip]")) && !document.querySelector("[data-notification-save]").disabled', 15000);
    const notifyInitial = await page.evaluate(`(() => {
      const root = document.querySelector('#dialog-root [role=dialog]');
      return {
        text: root.innerText,
        status: document.querySelector('[data-notification-status-chip]').textContent,
        example: document.querySelector('[data-notification-example]')?.innerText || '',
      };
    })()`);
    checkIncludes('留言通知文案包含企业微信群机器人 Webhook', notifyInitial.text, '企业微信群');
    checkIncludes('留言通知文案包含 Webhook', notifyInitial.text, 'Webhook');
    checkNotIncludes('留言通知不含普通微信群文案', notifyInitial.text, '普通微信群');
    checkNotIncludes('留言通知不含个人微信文案', notifyInitial.text, '个人微信');
    checkIncludes('通知示例包含标题与问卷字段', notifyInitial.example, '名片工具 · 新留言');
    checkIncludes('通知示例包含新增问题字段', notifyInitial.example, '门店名称');
    checkEqual('通知初始状态为未绑定企业微信群', notifyInitial.status, '未绑定企业微信群');
    await click('[data-notification-test]');
    await waitFor('Boolean(document.querySelector("[data-panel-error]")) && !document.querySelector("[data-panel-error]").hidden && document.querySelector("[data-panel-error]").textContent.includes("请先保存企业微信群绑定")');
    checkEqual('未绑定时发送测试不调用企微', wecomFetches.length, 0);

    await fill('[data-notification-group]', '合成客服群');
    await fill('[data-notification-webhook]', 'https://example.com/not-wecom');
    await click('[data-notification-save]');
    await waitFor('Boolean(document.querySelector("[data-panel-error]")) && !document.querySelector("[data-panel-error]").hidden && document.querySelector("[data-panel-error]").textContent.includes("Webhook")', 10000);
    checkEqual('非法 Webhook 地址保留群名输入', await page.evaluate('document.querySelector("[data-notification-group]").value'), '合成客服群');
    checkEqual('非法 Webhook 地址保留输入且不调用企微', await page.evaluate('document.querySelector("[data-notification-webhook]").value'), 'https://example.com/not-wecom');
    checkEqual('非法 Webhook 未触发 fake WeCom', wecomFetches.length, 0);

    await fill('[data-notification-webhook]', SYNTHETIC_WEBHOOK);
    await click('[data-notification-save]');
    await waitFor('document.querySelector("[data-notification-status-chip]").textContent === "待测试" && document.querySelector("[data-notification-webhook]").value === ""', 10000);
    const notifyBound = await mobileNode('/notifications');
    check('通知绑定保存后服务端为 wecom 且未开启', notifyBound.data?.mode === 'wecom' && notifyBound.data?.enabled === false && Boolean(notifyBound.data?.revision) && notifyBound.data?.groupName === '合成客服群', 'bound');
    checkIncludes('绑定后提示已绑定不回显原地址', await page.evaluate('document.querySelector("#dialog-root [role=dialog]").innerText'), '已绑定，如需更换请粘贴新的 Webhook 地址');

    await click('[data-notification-enabled]');
    await waitFor('document.querySelector("[data-notification-enabled]").getAttribute("aria-checked") === "true"');
    await click('[data-notification-save]');
    await waitFor('Boolean(document.querySelector("[data-panel-error]")) && !document.querySelector("[data-panel-error]").hidden && document.querySelector("[data-panel-error]").textContent.includes("请先发送测试消息")', 10000);
    checkEqual('未测试开启被阻止并复位开关', await page.evaluate('document.querySelector("[data-notification-enabled]").getAttribute("aria-checked")'), 'false');
    checkEqual('未测试开启未调用 fake WeCom', wecomFetches.length, 0);
    checkEqual('未测试开启服务端 enabled 仍为 false', (await mobileNode('/notifications')).data?.enabled, false);

    await click('[data-notification-test]');
    await waitFor('document.querySelector("[data-notification-status-chip]").textContent === "已验证" && document.querySelector("[data-notification-notice]")?.textContent.includes("测试消息已发送")', 15000);
    checkEqual('发送测试触发 fake WeCom 恰好 1 次', wecomFetches.length, 1);
    checkEqual('fake WeCom 调用方法与端点/消息正确', {
      method: wecomFetches[0]?.method,
      endpoint: wecomFetches[0]?.url?.startsWith('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key='),
      msgtype: wecomFetches[0]?.body?.msgtype,
      testText: Boolean(wecomFetches[0]?.body?.text?.content?.includes('名片工具 · 群通知测试')),
      groupText: Boolean(wecomFetches[0]?.body?.text?.content?.includes('合成客服群')),
    }, { method: 'POST', endpoint: true, msgtype: 'text', testText: true, groupText: true });
    await shot('card-notification-drawer-390');
    await click('[data-notification-enabled]');
    await waitFor('document.querySelector("[data-notification-enabled]").getAttribute("aria-checked") === "true"');
    const notifySaveMark = await apiMark();
    await click('[data-notification-save]');
    await waitFor('document.querySelector("[data-notification-notice]")?.textContent.includes("已开启留言通知")', 10000);
    const notifyPut = (await callsSince(notifySaveMark)).find(call => call.path === '/api/mobile/notifications' && call.method === 'PUT');
    const notifyBody = notifyPut?.body ? JSON.parse(notifyPut.body) : {};
    checkEqual('开启通知 PUT 体字段与值正确',
      { keys: Object.keys(notifyBody).sort(), mode: notifyBody.mode, enabled: notifyBody.enabled, groupName: notifyBody.groupName },
      { keys: ['enabled', 'groupName', 'mode', 'revision'], mode: 'wecom', enabled: true, groupName: '合成客服群' });
    const notifyAfter = (await mobileNode('/notifications')).data;
    check('通知服务端已开启且已验证', notifyAfter?.enabled === true && notifyAfter?.status === 'verified' && notifyAfter?.lastTestResult === 'succeeded', 'enabled+verified');
    checkEqual('开启通知后 fake WeCom 总调用仍为 1 次', wecomFetches.length, 1);
    await closeDialog();
    checkIncludes('关闭通知抽屉后规则卡显示已绑定', await page.evaluate('document.querySelector(\'[data-card-rule="notifications"]\').innerText'), '已绑定');

    // Access switch immediate effect + reload persistence.
    await click('[data-card-access]');
    await waitFor('document.querySelector("[data-card-access]").getAttribute("aria-checked") === "false" && document.querySelector("#toast").textContent.includes("已暂停访客访问") && !document.querySelector("[data-card-access]").disabled', 10000);
    checkEqual('暂停访问后访客 overview 404', (await visitorNode('/api/visitor/cards/' + slug + '/overview')).status, 404);
    const pausedOverview = await visitorNode('/api/visitor/cards/' + slug + '/overview');
    checkEqual('暂停访问错误码 visitor_card_not_found', pausedOverview.data?.error?.code, 'visitor_card_not_found');
    await page.navigate(base + '/m/');
    await waitFor('Boolean(document.querySelector("[data-action=new-product]")) && !document.querySelector(".loading-state")', 15000);
    await click('[data-nav="card"]');
    await waitFor('Boolean(document.querySelector("[data-card-poster-preview]")) && document.querySelector("[data-card-poster-preview]").complete && document.querySelector("[data-card-poster-preview]").naturalWidth === 750', 25000);
    checkEqual('刷新后名片对外访问开关保持关闭', await page.evaluate('document.querySelector("[data-card-access]").getAttribute("aria-checked")'), 'false');
    checkIncludes('刷新后规则卡仍显示留言通知已绑定', await page.evaluate('document.querySelector(\'[data-card-rule="notifications"]\').innerText'), '已绑定');
    checkEqual('刷新后访客 overview 仍 404', (await visitorNode('/api/visitor/cards/' + slug + '/overview')).status, 404);
    await click('[data-card-access]');
    await waitFor('document.querySelector("[data-card-access]").getAttribute("aria-checked") === "true" && document.querySelector("#toast").textContent.includes("已恢复访客访问") && !document.querySelector("[data-card-access]").disabled', 10000);
    checkEqual('恢复访问后访客 overview 200', (await visitorNode('/api/visitor/cards/' + slug + '/overview')).status, 200);
  });

  await runCase('访客预览四 Tab 打开与关闭', async () => {
    const tabs = [
      ['products', 'products'],
      ['home', 'home'],
      ['contact', 'contact'],
      ['card', 'home'],
    ];
    for (const [tab, expectedScreen] of tabs) {
      await click(`[data-nav="${tab}"]`);
      if (tab === 'products') await waitFor('document.querySelectorAll(".product-card").length > 0 && !document.querySelector(".loading-state")', 15000);
      else if (tab === 'home') await waitFor('document.querySelectorAll("[data-module-card]").length === 6 && !document.querySelector(".loading-state")', 15000);
      else if (tab === 'contact') await waitFor('Boolean(document.querySelector("[data-contact-preview]")) && !document.querySelector(".loading-state")', 15000);
      else await waitFor('Boolean(document.querySelector("[data-card-poster-preview]")) && document.querySelector("[data-card-poster-preview]").complete && document.querySelector("[data-card-poster-preview]").naturalWidth === 750', 25000);
      checkEqual(`${tab} 顶栏预览胶囊指向 ${expectedScreen}`, await page.evaluate('document.querySelector("[data-preview-screen]")?.dataset.previewScreen || ""'), expectedScreen);
      const writesBefore = (await apiCalls()).filter(call => call.method !== 'GET').length;
      await focusClick('[data-action="visitor-preview"]');
      await waitFor('Boolean(document.querySelector("#visitor-preview-root .visitor-preview"))');
      if (expectedScreen === 'products') await waitFor('document.querySelectorAll(".visitor-preview .vp-product").length > 0', 15000);
      else if (expectedScreen === 'home') await waitFor('Boolean(document.querySelector(".visitor-preview .vp-hero"))', 15000);
      else await waitFor('Boolean(document.querySelector(".visitor-preview .vp-contact-page"))', 15000);
      const previewInfo = await page.evaluate(`(() => {
        const root = document.querySelector('#visitor-preview-root');
        return {
          inert: document.querySelector('#app').inert,
          hero: Boolean(root.querySelector('.vp-hero')),
          contactPage: Boolean(root.querySelector('.vp-contact-page')),
          products: root.querySelectorAll('.vp-product').length,
          text: root.innerText,
        };
      })()`);
      checkEqual(`${tab} 预览打开时 app 为 inert`, previewInfo.inert, true);
      if (expectedScreen === 'home') {
        check(`${tab} 预览渲染访客首页并含品牌名`, previewInfo.hero && previewInfo.text.includes(brandName), `hero=${previewInfo.hero}`);
        if (tab === 'card') { checkEqual('名片 Tab 预览不渲染联系页', previewInfo.contactPage, false); await shot('visitor-preview-390'); }
      } else if (expectedScreen === 'products') {
        checkEqual(`${tab} 预览渲染款式列表`, previewInfo.products > 0, true);
      } else {
        check(`${tab} 预览渲染联系页并含最新电话`, previewInfo.contactPage && previewInfo.text.includes('13900002222'), 'contact preview');
      }
      const writesAfter = (await apiCalls()).filter(call => call.method !== 'GET').length;
      checkEqual(`${tab} 预览期间无写请求`, writesAfter, writesBefore);
      if (tab === 'home' || tab === 'products') await click('[data-vp-close]');
      else await pressEscape();
      await waitFor('!document.querySelector("#visitor-preview-root .visitor-preview") && document.querySelector("#visitor-preview-root").children.length === 0');
      const closedState = await page.evaluate(`(() => ({
        inert: document.querySelector('#app').inert,
        bodyOverflow: document.body.style.overflow,
        htmlOverflow: document.documentElement.style.overflow,
        masks: document.querySelectorAll('.sheet-layer, .dialog-mask').length,
        focusAction: document.activeElement?.dataset?.action || '',
      }))()`);
      checkEqual(`${tab} 预览关闭后清理 inert/遮罩/滚动锁`,
        closedState, { inert: false, bodyOverflow: '', htmlOverflow: '', masks: 0, focusAction: 'visitor-preview' });
    }
    check('四 Tab 预览结束后底部导航可交互且无残留遮罩',
      await page.evaluate('document.querySelectorAll(".sheet-layer, .dialog-mask, .vp-mask").length === 0 && document.querySelectorAll(".bottom-nav [data-nav]").length === 4'), true);
  });

  await runCase('SW 缓存 v6 与离线壳缓存', async () => {
    const swResponse = await fetch(base + '/m/sw.js');
    const swText = await swResponse.text();
    checkEqual('sw.js 返回 200', swResponse.status, 200);
    checkIncludes('sw.js 缓存名 card-mobile-public-shell-v6', swText, "const CACHE = 'card-mobile-public-shell-v6'");
    for (const required of ['/m/visitor-preview.js', '/m/visitor-preview.css', '/m/assets/lock.svg']) {
      checkIncludes(`sw.js SHELL 包含 ${required}`, swText, required);
    }
    for (const iconName of ['house', 'id-card', 'chevron-right', 'chevron-down', 'qr-code', 'map-pin', 'user', 'lock']) {
      checkIncludes(`sw.js LUCIDE 列表包含 ${iconName}`, swText, `'${iconName}'`);
    }
    checkNotIncludes('sw.js SHELL 未缓存 /api/', swText, "'/api/");
    for (const required of ['/m/app.js', '/m/styles.css', '/m/upload-queue.js', '/m/visitor-preview.js', '/m/assets/lock.svg', '/admin/assets/lucide/house.svg', '/admin/assets/lucide/qr-code.svg']) {
      const response = await fetch(base + required);
      await response.arrayBuffer();
      checkEqual(`${required} 静态资源返回 200`, response.status, 200);
    }

    const swInfo = await page.evaluate(`(async () => {
      if (!('serviceWorker' in navigator)) return { supported: false, ready: false };
      const timeout = ms => new Promise(resolveWait => setTimeout(() => resolveWait(null), ms));
      const registration = await Promise.race([navigator.serviceWorker.ready, timeout(12000)]);
      if (!registration) return { supported: true, ready: false };
      let updated = false, updateError = '';
      try { await registration.update(); updated = true; } catch (error) { updateError = String(error?.message || error); }
      return { supported: true, ready: true, scope: registration.scope, active: registration.active?.state || '', updated, updateError };
    })()`);
    if (!swInfo.ready) {
      limitation('Service Worker ready 超时/不可用', JSON.stringify(swInfo));
    } else {
      check('Service Worker 已注册并激活', swInfo.scope.endsWith('/m/') && swInfo.active.length > 0, `${swInfo.scope} ${swInfo.active}`);
      check('Service Worker 可调用 update 更新', swInfo.updated === true, swInfo.updateError || 'updated');
    }
    const cacheCheck = await page.evaluate(`(async () => {
      if (!('caches' in window)) return { available: false };
      const keys = await caches.keys();
      const name = keys.find(key => key.startsWith('card-mobile-public-shell-')) || '';
      if (!name) return { available: true, keys, name: '', urls: [] };
      const cache = await caches.open(name);
      const urls = (await cache.keys()).map(request => new URL(request.url).pathname);
      return { available: true, keys, name, urls };
    })()`);
    if (!cacheCheck.available) {
      limitation('CacheStorage 不可用', JSON.stringify(cacheCheck));
    } else if (!swInfo.ready || !cacheCheck.name) {
      limitation('离线壳缓存未在当前无头环境就绪', JSON.stringify({ swInfo, cacheCheck }));
    } else {
      checkEqual('CacheStorage 缓存名为 card-mobile-public-shell-v6', cacheCheck.name, 'card-mobile-public-shell-v6');
      check('仅存在 card-mobile-public-shell-* 缓存前缀', cacheCheck.keys.every(key => key.startsWith('card-mobile-public-shell-')), cacheCheck.keys.join(','));
      for (const required of REQUIRED_SHELL_PATHS) {
        check(`SHELL 缓存包含 ${required}`, cacheCheck.urls.includes(required), `${cacheCheck.urls.length} cached`);
      }
      check('SHELL 缓存不包含任何 /api/ 路径', !cacheCheck.urls.some(path => path.startsWith('/api/')), 'no api paths');
      checkEqual('缓存路径数量不少于必需清单', cacheCheck.urls.length >= REQUIRED_SHELL_PATHS.length, true);
    }
    const manifest = await page.call('Page.getAppManifest');
    checkEqual('Web App Manifest 无解析错误', Array.isArray(manifest.errors) ? manifest.errors.length : -1, 0);
  });

  await runCase('退出登录与受保护接口 401', async () => {
    await click('[data-nav="card"]');
    await waitFor('Boolean(document.querySelector("[data-action=logout]")) && Boolean(document.querySelector("[data-card-poster-preview]"))', 15000);
    await click('[data-action="logout"]');
    await waitFor('document.querySelector("#dialog-title")?.textContent === "退出登录？"');
    await dialogCancel();
    check('取消退出后仍停留在名片页', await page.evaluate('Boolean(document.querySelector("[data-nav=card]")) && Boolean(document.querySelector("[data-action=logout]"))'), true);
    await click('[data-action="logout"]');
    await waitFor('document.querySelector("#dialog-title")?.textContent === "退出登录？"');
    await dialogSubmit();
    await waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector(".bottom-nav")', 15000);
    checkEqual('退出后清除本地手机号', await page.evaluate('localStorage.getItem("card-mobile-phone")'), null);
    const sessionStatus = await page.evaluate('fetch("/api/mobile/auth/session", { cache: "no-store" }).then(response => response.status)');
    checkEqual('退出后受保护会话接口 401', sessionStatus, 401);
    const homeStatus = await page.evaluate('fetch("/api/mobile/home", { cache: "no-store" }).then(response => response.status)');
    checkEqual('退出后受保护业务接口 401', homeStatus, 401);
    await page.navigate(base + '/m/');
    await waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector(".loading-state")', 15000);
    checkEqual('刷新后未登录仍回到登录页', await page.evaluate('Boolean(document.querySelector("#login-form")) && !document.querySelector("[data-action=new-product]")'), true);
    checkEqual('刷新后本地手机号仍为空', await page.evaluate('localStorage.getItem("card-mobile-phone")'), null);
  });

  await runCase('最终不变量核对', async () => {
    checkEqual('无被拦截的非本地请求', blocked, []);
    checkEqual('无 consoleError', consoleErrors, []);
    checkEqual('无未捕获异常（CDP 监听）', exceptions, []);
    checkEqual('无未捕获异常（helper 记录）', page.exceptions || [], []);
    check('预期网络 4xx/5xx 日志均属于已核对状态码', expectedHttpStatusLogs.every(line => /\b(400|401|404|409|500|503)\b/.test(line)), `count=${expectedHttpStatusLogs.length}`);
    checkEqual('fake WeCom 调用次数为 1', wecomFetches.length, 1);
    checkEqual('禁止的真实通知发送回调未被调用', disallowedNotificationCalls, 0);
    checkEqual('禁止的外部微信请求回调未被调用', disallowedWechatCalls, 0);
    check('上传请求计数符合完整流程（款式 12 + 分类 1 + 联系二维码 3 = 16 次，其中 1 次 503）', uploadedRequests === 16 && failedUploads === 1, `uploads=${uploadedRequests} failed=${failedUploads}`);
  });

  const report = await writeReport(true);
  console.log(JSON.stringify({
    passed: true,
    cases: report.summary,
    screenshots: screenshots.length,
    blocked: blocked.length,
    consoleErrors: consoleErrors.length,
    exceptions: report.exceptions.length,
    expectedHttpStatusLogs: expectedHttpStatusLogs.length,
    fakeWecomCalls: wecomFetches.length,
    environmentLimitations: environmentLimitations.length,
    uploadRequests: uploadedRequests,
    report: rel(reportPath),
  }, null, 2));
} catch (error) {
  let report = null;
  try {
    if (page && !page.socket?.closed) {
      try { await shot('failure-390'); } catch { /* best effort failure screenshot */ }
    }
    report = await writeReport(false, { message: error.message, stack: error.stack });
  } catch (writeError) {
    console.error('Failed to write report:', writeError);
  }
  console.error(error);
  if (report) console.error(JSON.stringify({ passed: false, summary: report.summary, failure: error.message }));
  process.exitCode = 1;
} finally {
  try { if (page) await page.close(); } catch { /* best effort */ }
  try { if (browser) await browser.close(); } catch { /* best effort */ }
  try { if (service) await service.close(); } catch { /* best effort */ }
  try { await cleanupTempDir(); } catch (cleanupError) { console.error(cleanupError); process.exitCode = 1; }
}
