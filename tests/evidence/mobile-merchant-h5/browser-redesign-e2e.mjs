// Isolated end-to-end functional evidence for the redesigned /m mobile workbench.
// Temporary SQLite + fresh hidden Chromium profile + fake WeCom transport; no user browser,
// desktop, external network, production data or real notification delivery is used.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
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
  '/m/upload-queue.js', '/m/visitor-preview.js', '/m/visitor-preview.css', '/m/mag-video.js', '/m/assets/lock.svg',
  '/m/manifest.webmanifest', '/m/icons/icon-192.png', '/m/icons/icon-512.png',
  '/admin/media-policy.js', '/admin/qr-code.js',
  '/admin/assets/lucide/house.svg', '/admin/assets/lucide/id-card.svg', '/admin/assets/lucide/chevron-right.svg',
  '/admin/assets/lucide/chevron-down.svg', '/admin/assets/lucide/qr-code.svg', '/admin/assets/lucide/map-pin.svg',
  '/admin/assets/lucide/user.svg', '/admin/assets/lucide/lock.svg',
];

const PLANNED_CASES = [
  '隔离环境、总控自定义密码与旧会话失效',
  '登录页校验与 /m 手机号新密码登录',
  '款式列表搜索、分类胶囊与上下架切换',
  '新增款式上传组件全流程与保存',
  '图片裁剪弹层全交互与上传点比例',
  '款式操作菜单（编辑/设为主打/下架上架/删除/错误）',
  '分类管理全屏页、批量保存与草稿保留',
  '首页模块 Toggle（直接保存/失败回滚/409 刷新）',
  '首页六个编辑抽屉（脏关闭/hero 简介保留/视频保留）',
  '上传后一次保存回归（hero/categories/featured 无 409）',
  '联系页黑卡与编辑联系方式抽屉',
  '名片页海报、样式、链接与海报弹窗',
  '对外展示、访客问卷、留言通知与对外访问设置',
  '访客预览前三 Tab 打开与关闭',
  'SW 缓存 v25 与离线壳缓存',
  '会话失效 401 清空与受保护接口 401',
  '当前账号抽屉与真实退出登录',
  '裁剪弹层遇 401 会话失效后重登恢复',
  '性能防闪烁：首页 Toggle 节点不变量（成功/失败/409）',
  '性能防闪烁：抽屉与面板不重建/滚动保持/动画一次性',
  '性能防闪烁：款式与名片局部更新、四 Tab 缓存',
  '访客 H5 /c/:slug 横向轨道与拖拽不误触',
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
const mobileRequests = [];
const performanceMetrics = [];
const horizontalMetrics = [];
let mobilePhase = false;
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
function pngCrc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(kind, data) {
  const type = Buffer.from(kind), size = Buffer.alloc(4), crc = Buffer.alloc(4);
  size.writeUInt32BE(data.length); crc.writeUInt32BE(pngCrc32(Buffer.concat([type, data])));
  return Buffer.concat([size, type, data, crc]);
}
function rgbaPng(width, height, pixel) {
  const rowLength = width * 4 + 1, raw = Buffer.alloc(rowLength * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [r, g, b, a] = pixel(x, y);
    const offset = y * rowLength + 1 + x * 4;
    raw[offset] = r; raw[offset + 1] = g; raw[offset + 2] = b; raw[offset + 3] = a;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}
const cropFixtureBytes = (tint) => rgbaPng(600, 600, (x, y) => {
  const u = x / 600, v = y / 600;
  const edge = Math.min(u, 1 - u, v, 1 - v);
  if (edge < 0.3) return [0, 0, 0, 0];
  const stripe = Math.floor((x + y) / 30) % 2 === 0 ? 0 : 36;
  return [Math.min(255, tint[0] + stripe + Math.round(u * 110)), Math.min(255, tint[1] + stripe + Math.round(v * 110)), Math.min(255, tint[2] + stripe), 255];
});
const tempDir = await mkdtemp(join(tmpdir(), TEMP_PREFIX));
const filename = join(tempDir, 'isolated.sqlite');
const largeFile = join(tempDir, 'photo-large.png');
const secondFile = join(tempDir, 'photo-second.png');
const replaceFile = join(tempDir, 'photo-replace.png');
const categoryPhotoFile = join(tempDir, 'photo-category.png');
const cropAlphaFile = join(tempDir, 'crop-alpha.png');
const cropSecondFile = join(tempDir, 'crop-second.png');
const cropThirdFile = join(tempDir, 'crop-third.png');
const contactQrFiles = [join(tempDir, 'qr-1.png'), join(tempDir, 'qr-2.png'), join(tempDir, 'qr-final.png')];
const smallFiles = Array.from({ length: 9 }, (_, index) => join(tempDir, `small-${index + 1}.png`));
const largeImage = garmentPng({ width: 2000, height: 2600, noise: true });
assert.ok(largeImage.length > 300 * 1024, 'large fixture must exercise compression');
await writeFile(largeFile, largeImage);
await writeFile(secondFile, garmentPng({ variant: 1 }));
await writeFile(replaceFile, garmentPng({ variant: 3 }));
await writeFile(categoryPhotoFile, garmentPng({ variant: 5 }));
await writeFile(cropAlphaFile, cropFixtureBytes([190, 70, 90]));
await writeFile(cropSecondFile, cropFixtureBytes([70, 140, 190]));
await writeFile(cropThirdFile, cropFixtureBytes([80, 170, 110]));
for (let index = 0; index < contactQrFiles.length; index += 1) await writeFile(contactQrFiles[index], garmentPng({ variant: 6 + index }));
for (let index = 0; index < smallFiles.length; index += 1) await writeFile(smallFiles[index], garmentPng({ width: 240, height: 320, variant: index % 2 }));

let base = '';
let service = null;
let browser = null;
let page = null;
let visitorPage = null;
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
let unauthorizedUploads = 0;
let holdRules = [];
const heldRequests = [];

function addHold({ method = 'GET', path }) {
  const rule = { method, path };
  holdRules.push(rule);
  return rule;
}
function clearHold(rule) {
  holdRules = holdRules.filter(entry => entry !== rule);
}
function fulfillHeld(held, status, payload) {
  return page.call('Fetch.fulfillRequest', {
    requestId: held.requestId, responseCode: status,
    responseHeaders: [
      { name: 'Content-Type', value: 'application/json; charset=utf-8' },
      { name: 'Cache-Control', value: 'no-store' },
    ],
    body: Buffer.from(JSON.stringify(payload)).toString('base64'),
  }).catch(() => {});
}
async function waitForHeld(predicate = () => true, timeout = 15000) {
  const started = Date.now();
  while (true) {
    const index = heldRequests.findIndex(predicate);
    if (index >= 0) return heldRequests.splice(index, 1)[0];
    if (Date.now() - started > timeout) throw new Error('Timed out waiting for a held request');
    await pendingWait(20);
  }
}
async function apiResponseCount(pathname, method = 'GET') {
  return page.evaluate(`(window.__apiResponses || []).filter(entry => entry.method === ${JSON.stringify(method)} && entry.path === ${JSON.stringify(pathname)}).length`);
}
async function waitForApiResponse(pathname, mark, { method = 'GET', timeout = 15000 } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if ((await apiResponseCount(pathname, method)) > mark) return true;
    await pendingWait(25);
  }
  throw new Error('Timed out waiting for API response ' + method + ' ' + pathname);
}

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
    exceptions: [...exceptions, ...(page?.exceptions || []), ...(visitorPage?.exceptions || [])],
    expectedHttpStatusLogs,
    performanceMetrics,
    horizontalMetrics,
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
    unauthorizedUploads,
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
      if (mobilePhase) mobileRequests.push(request.url);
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
      const holdIndex = holdRules.findIndex(rule => rule.method === method && rule.path === path);
      if (holdIndex >= 0) {
        const [rule] = holdRules.splice(holdIndex, 1);
        heldRequests.push({ requestId, method, path, url: request.url, rule });
        return;
      }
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
      window.__apiResponses = [];
      const originalFetch = window.fetch.bind(window);
      window.fetch = (input, init = {}) => {
        let meta = null;
        try {
          const rawUrl = typeof input === 'string' ? input : (input && input.url) ? input.url : String(input);
          const resolved = new URL(rawUrl, location.origin);
          const method = String(init.method || (input && input.method) || 'GET').toUpperCase();
          window.__apiCalls.push({
            path: resolved.pathname,
            search: resolved.search,
            method,
            body: typeof init.body === 'string' ? init.body : null,
          });
          meta = { path: resolved.pathname, search: resolved.search, method };
        } catch {}
        return originalFetch(input, init).then(response => {
          try { if (meta) window.__apiResponses.push({ ...meta, status: response.status }); } catch {}
          return response;
        });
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
  async function pressTab(shift = false) {
    const modifiers = shift ? 8 : 0;
    await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers });
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers });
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
  async function clickAt(x, y) {
    await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x, y, buttons: 1 });
    await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x, y, buttons: 0 });
  }
  function colorNear(actual, expected, tolerance) {
    return Array.isArray(actual) && expected.every((value, index) => Math.abs(actual[index] - value) <= tolerance);
  }
  const POSTER_QR_RECTS = {
    minimal: { x: 558, y: 1008, width: 144, height: 144 },
    gallery: { x: 574, y: 1024, width: 128, height: 128 },
    single: { x: 574, y: 1028, width: 128, height: 128 },
  };
  function posterTextHookSource() {
    return `(() => {
      window.__posterTextLog = [];
      const proto = CanvasRenderingContext2D && CanvasRenderingContext2D.prototype;
      if (!proto || proto.__posterTextHook) return;
      const original = proto.fillText;
      proto.fillText = function (...args) {
        try {
          if (this.canvas && this.canvas.width === 750 && this.canvas.height === 1200) window.__posterTextLog.push(String(args[0] ?? ''));
        } catch { /* instrumentation must never break drawing */ }
        return original.apply(this, args);
      };
      Object.defineProperty(proto, '__posterTextHook', { value: true, configurable: true });
    })();`;
  }
  async function installPosterTextHook() {
    const source = posterTextHookSource();
    await page.call('Page.addScriptToEvaluateOnNewDocument', { source });
    await page.evaluate(source);
  }
  async function resetPosterTextLog() {
    await page.evaluate('window.__posterTextLog = [];');
  }
  async function readPosterTextLog() {
    return (await page.evaluate('(window.__posterTextLog || []).join("")')).trim();
  }
  function posterPixelScript(selector, expectedStyle) {
    const qr = POSTER_QR_RECTS[expectedStyle];
    return `(() => {
      const image = document.querySelector(${JSON.stringify(selector)});
      if (!image) return null;
      const canvas = document.createElement('canvas');
      canvas.width = 750; canvas.height = 1200;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const qr = ${JSON.stringify(qr)};
      const pixels = context.getImageData(qr.x, qr.y, qr.width, qr.height).data;
      let dark = 0, light = 0, mid = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        const sum = pixels[index] + pixels[index + 1] + pixels[index + 2];
        if (sum < 180) dark++; else if (sum > 690) light++; else mid++;
      }
      const pixel = (x, y) => { const data = context.getImageData(x, y, 1, 1).data; return [data[0], data[1], data[2]]; };
      let addressInk = 0;
      if (${JSON.stringify(expectedStyle)} === 'gallery') {
        const band = context.getImageData(48, 1064, 500, 40).data;
        for (let index = 0; index < band.length; index += 4) {
          if (Math.abs(band[index] - 247) + Math.abs(band[index + 1] - 245) + Math.abs(band[index + 2] - 240) > 60) addressInk++;
        }
      }
      let englishInk = 0;
      if (${JSON.stringify(expectedStyle)} !== 'minimal') {
        const bandY = ${JSON.stringify(expectedStyle)} === 'gallery' ? 84 : 48;
        const background = ${JSON.stringify(expectedStyle)} === 'gallery' ? [247, 245, 240] : [249, 248, 246];
        const band = context.getImageData(422, bandY, 280, 36).data;
        for (let index = 0; index < band.length; index += 4) {
          if (Math.abs(band[index] - background[0]) + Math.abs(band[index + 1] - background[1]) + Math.abs(band[index + 2] - background[2]) > 50) englishInk++;
        }
      }
      return {
        width: image.naturalWidth, height: image.naturalHeight,
        isPng: image.src.startsWith('data:image/png;base64,'),
        src: image.src,
        qr, dark, light, mid, total: pixels.length / 4,
        bg: pixel(10, 10),
        divider: ${JSON.stringify(expectedStyle)} === 'gallery' ? pixel(100, 158) : ${JSON.stringify(expectedStyle)} === 'single' ? pixel(100, 100) : null,
        gradientTop: pixel(374, 840),
        gradientBottom: pixel(374, 1199),
        addressInk, englishInk,
      };
    })()`;
  }
  function assertPosterPixels(label, stats, style, { expectAddress = style === 'gallery', expectEnglish = true } = {}) {
    check(`${label}: 海报为 750×1200 PNG`, stats && stats.width === 750 && stats.height === 1200 && stats.isPng, stats && { width: stats.width, height: stats.height, isPng: stats.isPng });
    check(`${label}: ${style} QR 卡片区域深浅像素合理`, stats && stats.dark > 1200 && stats.light > 3000 && stats.dark + stats.light > stats.total * 0.4, stats && { qr: stats.qr, dark: stats.dark, light: stats.light, total: stats.total });
    if (style === 'gallery') {
      check(`${label}: gallery 背景色 #F7F5F0`, colorNear(stats.bg, [247, 245, 240], 2), stats.bg);
      check(`${label}: gallery 页眉分割线 #DDD9D0`, colorNear(stats.divider, [221, 217, 208], 3), stats.divider);
      if (expectAddress) check(`${label}: gallery 页脚渲染地址文字像素`, stats.addressInk > 80, stats.addressInk);
      else check(`${label}: gallery 缺失地址时页脚留白`, stats.addressInk < 10, stats.addressInk);
    } else if (style === 'single') {
      check(`${label}: single 背景色 #F9F8F6`, colorNear(stats.bg, [249, 248, 246], 2), stats.bg);
      check(`${label}: single 分割线 #E2DFD9`, colorNear(stats.divider, [226, 223, 217], 3), stats.divider);
    } else {
      const top = stats.gradientTop.reduce((sum, value) => sum + value, 0);
      const bottom = stats.gradientBottom.reduce((sum, value) => sum + value, 0);
      check(`${label}: minimal 底部渐变暗于上方`, bottom < top - 80, { top, bottom });
    }
    if (style !== 'minimal') {
      if (expectEnglish) check(`${label}: ${style} 英文副标可见`, stats.englishInk > 40, stats.englishInk);
      else check(`${label}: ${style} 缺失英文时顶部留白`, stats.englishInk < 5, stats.englishInk);
    }
  }
  async function handleCropDialogs(decisions, { ratio = '', label = '裁剪' } = {}) {
    for (let index = 0; index < decisions.length; index += 1) {
      await waitFor("Boolean(document.querySelector('.crop-dialog')) && Boolean(document.querySelector('.crop-confirm')) && !document.querySelector('.crop-confirm').disabled", 20000);
      if (ratio) {
        const hint = await page.evaluate("document.querySelector('[data-crop-hint]')?.textContent || ''");
        checkIncludes(`${label} 第 ${index + 1} 次裁剪提示保持 ${ratio} 展示比例`, hint, `保持 ${ratio} 展示比例`);
        const lock = await page.evaluate("document.querySelector('[data-crop-lock]')?.textContent.trim() || ''");
        checkIncludes(`${label} 第 ${index + 1} 次裁剪锁定徽标 ${ratio}`, lock, `${ratio} 锁定`);
      }
      await page.evaluate("document.querySelector('.crop-dialog').dataset.cropMarker = 'current'");
      const action = decisions[index];
      if (action === 'confirm') await click('.crop-confirm');
      else if (action === 'cancel') await click('.crop-cancel');
      else if (action === 'close') await click('.crop-close');
      else throw new Error('Unknown crop action: ' + action);
      if (index < decisions.length - 1) await waitFor("Boolean(document.querySelector('.crop-dialog')) && document.querySelector('.crop-dialog').dataset.cropMarker !== 'current'", 20000);
      else await waitFor('!document.querySelector(".crop-dialog")', 20000);
    }
    await pendingWait(120);
  }
  async function confirmCrops(count, options = {}) {
    await handleCropDialogs(Array.from({ length: count }, () => 'confirm'), options);
  }
  async function dismissCrop(action = 'cancel') {
    await waitFor("Boolean(document.querySelector('.crop-dialog')) && Boolean(document.querySelector('.crop-confirm')) && !document.querySelector('.crop-confirm').disabled", 15000);
    if (action === 'escape') await pressEscape();
    else if (action === 'mask') await page.evaluate("document.querySelector('.crop-mask')?.click()");
    else if (action === 'close') await click('.crop-close');
    else if (action === 'cancel') await click('.crop-cancel');
    else throw new Error('Unknown crop dismiss action: ' + action);
    await waitFor('!document.querySelector(".crop-dialog")', 15000);
    await pendingWait(140);
  }
  async function cropModalInfo(ratio, label) {
    await waitFor("Boolean(document.querySelector('.crop-dialog')) && Boolean(document.querySelector('.crop-confirm')) && !document.querySelector('.crop-confirm').disabled", 15000);
    await pendingWait(80);
    const info = await page.evaluate(`(() => {
      const dialog = document.querySelector('.crop-dialog');
      const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, centerX: (r.left + r.right) / 2, centerY: (r.top + r.bottom) / 2 }; };
      const style = el => el ? getComputedStyle(el) : null;
      const mask = dialog?.closest('.dialog-mask') || document.querySelector('.crop-mask');
      const title = dialog?.querySelector('#dialog-title');
      const hint = dialog?.querySelector('[data-crop-hint]');
      const lock = dialog?.querySelector('[data-crop-lock]');
      const confirm = dialog?.querySelector('.crop-confirm');
      const cancel = dialog?.querySelector('.crop-cancel');
      const close = dialog?.querySelector('.crop-close');
      const foot = dialog?.querySelector('.crop-foot');
      const canvas = dialog?.querySelector('.crop-canvas');
      const range = dialog?.querySelector('[data-crop-range]');
      const percent = dialog?.querySelector('[data-crop-percent]');
      const active = document.activeElement;
      return {
        viewportWidth: innerWidth, viewportHeight: innerHeight,
        box: rect(dialog), maskBg: style(mask)?.backgroundColor || '', dialogBg: style(dialog)?.backgroundColor || '', footBg: style(foot)?.backgroundColor || '',
        title: title?.textContent.trim() || '', hint: hint?.textContent.trim() || '', lock: lock?.textContent.trim() || '',
        activeInside: Boolean(active && dialog && dialog.contains(active)), activeIsContainer: active === dialog, activeClass: typeof active?.className === 'string' ? active.className : '', activeClose: active === close,
        confirm: confirm ? { text: confirm.textContent.trim(), rect: rect(confirm), bg: getComputedStyle(confirm).backgroundColor, color: getComputedStyle(confirm).color, radius: getComputedStyle(confirm).borderTopLeftRadius } : null,
        cancel: rect(cancel), close: rect(close), foot: rect(foot),
        canvas: canvas ? { width: canvas.getAttribute('width'), height: canvas.getAttribute('height'), touchAction: getComputedStyle(canvas).touchAction, rect: rect(canvas) } : null,
        range: range ? { min: range.getAttribute('min'), max: range.getAttribute('max'), step: range.getAttribute('step'), value: range.value } : null,
        percent: percent?.textContent.trim() || '',
        text: dialog?.innerText || '',
      };
    })()`);
    checkEqual(`${label}: 初始焦点落在裁剪关闭按钮而非容器`, { inside: info.activeInside, isContainer: info.activeIsContainer, isClose: info.activeClose, cls: info.activeClass }, { inside: true, isContainer: false, isClose: true, cls: 'crop-close' });
    checkEqual(`${label}: 裁剪弹层标题为裁剪图片`, info.title, '裁剪图片');
    checkIncludes(`${label}: 提示含保持 ${ratio} 展示比例`, info.hint, `保持 ${ratio} 展示比例`);
    checkIncludes(`${label}: 锁定徽标含 ${ratio} 锁定`, info.lock, `${ratio} 锁定`);
    checkEqual(`${label}: 裁剪弹层深色底与底栏`, { mask: info.maskBg, dialog: info.dialogBg, foot: info.footBg }, { mask: 'rgb(14, 17, 20)', dialog: 'rgb(14, 17, 20)', foot: 'rgb(20, 24, 29)' });
    checkEqual(`${label}: 确认裁剪按钮白底黑字 48px r10`, {
      text: info.confirm?.text, bg: info.confirm?.bg, color: info.confirm?.color, radius: info.confirm?.radius,
      height: Math.round(info.confirm?.rect?.height || 0),
    }, { text: '确认裁剪', bg: 'rgb(255, 255, 255)', color: 'rgb(22, 26, 31)', radius: '10px', height: 48 });
    check(`${label}: 取消/关闭按钮热区 >= 43`, info.cancel && info.cancel.width >= 43 && info.cancel.height >= 43 && info.close && info.close.width >= 43 && info.close.height >= 43, { cancel: info.cancel, close: info.close });
    checkEqual(`${label}: 裁剪画布与滑杆初始值`, { touchAction: info.canvas?.touchAction, min: info.range?.min, max: info.range?.max, step: info.range?.step, value: info.range?.value, percent: info.percent }, { touchAction: 'none', min: '1', max: '3', step: '0.05', value: '1', percent: '100%' });
    check(`${label}: 不提供旋转/更换图片按钮`, !/旋转/.test(info.text) && !/更换图片/.test(info.text), info.text.slice(0, 120));
    check(`${label}: 裁剪弹层铺满视口且无横向溢出`, info.box && info.box.left >= -1 && info.box.right <= info.viewportWidth + 1 && info.box.top >= -1 && info.box.bottom <= info.viewportHeight + 1, info.box);
    return info;
  }
  async function tileSnapshots(scope) {
    return page.evaluate(`(() => [...document.querySelectorAll('[data-upload-target=${JSON.stringify(scope)}] .upload-tile')].map(tile => ({
      key: tile.dataset.uploadTile || '', item: tile.dataset.item || '', state: tile.dataset.state || '',
      src: tile.querySelector('.tile-media')?.getAttribute('src') || '',
    })))()`);
  }
  async function canvasHash() {
    return page.evaluate(`(() => {
      const canvas = document.querySelector('.crop-canvas');
      if (!canvas) return '';
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let hash = 2166136261;
      for (let y = 0; y < canvas.height; y += 13) for (let x = 0; x < canvas.width; x += 13) {
        const offset = (y * canvas.width + x) * 4;
        hash ^= data[offset]; hash = Math.imul(hash, 16777619);
        hash ^= data[offset + 1]; hash = Math.imul(hash, 16777619);
        hash ^= data[offset + 2]; hash = Math.imul(hash, 16777619);
      }
      return String(hash >>> 0);
    })()`);
  }
  // Canvas rasterization can differ by +/-1 LSB between draws on the same view, so
  // composition restoration is asserted by per-pixel delta rather than exact hash.
  async function saveCropBaseline() {
    return page.evaluate(`(() => {
      const canvas = document.querySelector('.crop-canvas');
      if (!canvas) throw new Error('Missing crop canvas');
      window.__cropBaseline = new Uint8ClampedArray(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data);
      return canvas.width * canvas.height;
    })()`);
  }
  async function cropBaselineDiff() {
    return page.evaluate(`(() => {
      const canvas = document.querySelector('.crop-canvas');
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      const base = window.__cropBaseline;
      if (!base) throw new Error('Missing crop baseline');
      let changed = 0, maxDelta = 0;
      for (let i = 0; i < data.length; i += 4) {
        const delta = Math.max(Math.abs(data[i] - base[i]), Math.abs(data[i + 1] - base[i + 1]), Math.abs(data[i + 2] - base[i + 2]));
        if (delta > maxDelta) maxDelta = delta;
        if (delta > 2) changed += 1;
      }
      return { changed, maxDelta, total: canvas.width * canvas.height };
    })()`);
  }
  async function dragCanvasBy(dx, dy) {
    const rect = await page.evaluate(`(() => { const r = document.querySelector('.crop-canvas').getBoundingClientRect(); return { centerX: r.left + r.width / 2, centerY: r.top + r.height / 2 }; })()`);
    const startX = rect.centerX, startY = rect.centerY;
    await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: startX, y: startY });
    await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: startX, y: startY, buttons: 1 });
    for (let step = 1; step <= 4; step += 1) {
      await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: startX + dx * step / 4, y: startY + dy * step / 4, button: 'left', buttons: 1 });
      await pendingWait(25);
    }
    await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: startX + dx, y: startY + dy, buttons: 0 });
    await pendingWait(80);
  }
  const isUploadedMediaSrc = src => typeof src === 'string' && (src.startsWith('blob:') || src.includes('/api/mobile/media/'));
  async function verifyUploadedImage(src, { ratio, label, tolerance = 0.02 }) {
    const result = await page.evaluate(`(async () => {
      const url = ${JSON.stringify(src)};
      const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
      const bytes = new Uint8Array(await response.arrayBuffer());
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const size = Math.min(6, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, size, size).data;
      let cornerMin = 255;
      for (let index = 0; index < pixels.length; index += 4) cornerMin = Math.min(cornerMin, pixels[index], pixels[index + 1], pixels[index + 2]);
      return {
        status: response.status, type: response.headers.get('content-type') || '',
        magic: Array.from(bytes.slice(0, 12)), width: image.naturalWidth, height: image.naturalHeight, cornerMin,
      };
    })()`);
    const jpeg = result.status === 200 && result.type === 'image/jpeg' && result.magic[0] === 255 && result.magic[1] === 216 && result.magic[2] === 255;
    const webp = result.status === 200 && result.type === 'image/webp' && result.magic.slice(0, 4).join(',') === '82,73,70,70'
      && result.magic.slice(8, 12).map(code => String.fromCharCode(code)).join('') === 'WEBP';
    check(`${label}: 上传文件为真实 WebP 或 JPEG`, jpeg || webp, result);
    check(`${label}: 输出像素比例符合 ${ratio}`, result.width > 0 && result.height > 0 && Math.abs(result.width / result.height - ratio) <= tolerance, `size=${result.width}x${result.height} ratio=${(result.width / result.height).toFixed(3)}`);
    check(`${label}: 透明区域输出为白底`, result.cornerMin >= 240, `cornerMin=${result.cornerMin}`);
    return result;
  }

  /* ---------- Performance no-flicker & visitor H5 horizontal helpers ---------- */
  const settle = (ms = 160) => pendingWait(ms);

  async function shotVisitor(name) {
    const file = join(visualDir, name + '.png');
    await visitorPage.call('Page.bringToFront');
    await pendingWait(120);
    await visitorPage.screenshot(file);
    const relative = rel(file);
    screenshots.push(relative);
    if (currentCase) currentCase.screenshots.push(relative);
    return relative;
  }

  async function clickAtPage(targetPage, x, y) {
    await targetPage.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await targetPage.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x, y, buttons: 1 });
    await targetPage.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x, y, buttons: 0 });
  }

  async function captureHomeToggleBaseline(targetPage) {
    return targetPage.evaluate(`(() => {
      try { window.__toggleObserver?.disconnect?.(); } catch {}
      window.__toggleRefs = { cards: [...document.querySelectorAll('[data-module-card]')], shell: document.querySelector('.app-shell'), header: document.querySelector('.home-header'), nav: document.querySelector('.bottom-nav') };
      window.__toggleSnap = Object.fromEntries(window.__toggleRefs.cards.map(card => [card.dataset.moduleCard, { checked: card.querySelector('[data-home-toggle]')?.getAttribute('aria-checked') ?? '', status: card.querySelector('.module-copy small')?.textContent || '' }]));
      window.__toggleLoadingHits = 0;
      window.__toggleObserver = new MutationObserver(() => { if (document.querySelector('#app .loading-state')) window.__toggleLoadingHits += 1; });
      window.__toggleObserver.observe(document.querySelector('#app'), { childList: true, subtree: true });
      return { count: window.__toggleRefs.cards.length };
    })()`);
  }

  async function checkHomeToggleInvariant(targetPage, label, changes = {}, { toastIncludes = '' } = {}) {
    const state = await targetPage.evaluate(`(() => {
      const refs = window.__toggleRefs;
      const current = [...document.querySelectorAll('[data-module-card]')];
      const snap = Object.fromEntries(current.map(card => [card.dataset.moduleCard, { checked: card.querySelector('[data-home-toggle]')?.getAttribute('aria-checked') ?? '', status: card.querySelector('.module-copy small')?.textContent || '' }]));
      return {
        sameCount: current.length === refs.cards.length,
        sameNodes: current.every((card, index) => card === refs.cards[index]),
        sameOrder: current.map(card => card.dataset.moduleCard).join(',') === refs.cards.map(card => card.dataset.moduleCard).join(','),
        sameShell: document.querySelector('.app-shell') === refs.shell,
        sameHeader: document.querySelector('.home-header') === refs.header,
        sameNav: document.querySelector('.bottom-nav') === refs.nav,
        loadingHits: window.__toggleLoadingHits,
        loadingNow: Boolean(document.querySelector('#app .loading-state')),
        disabledToggles: [...document.querySelectorAll('[data-home-toggle]')].filter(button => button.disabled).length,
        busy: document.querySelectorAll('[data-home-toggle][aria-busy="true"]').length,
        snap, base: JSON.parse(JSON.stringify(window.__toggleSnap)),
        toast: document.querySelector('#toast')?.textContent || ''
      };
    })()`);
    const expected = { ...state.base };
    for (const [key, value] of Object.entries(changes)) expected[key] = { checked: value.checked, status: value.status };
    check(`${label}: 模块卡节点引用全部保持不变`, state.sameCount && state.sameNodes && state.sameOrder, { sameCount: state.sameCount, sameNodes: state.sameNodes, sameOrder: state.sameOrder });
    check(`${label}: app-shell/顶栏/底栏节点不重建`, state.sameShell && state.sameHeader && state.sameNav, { shell: state.sameShell, header: state.sameHeader, nav: state.sameNav });
    check(`${label}: 无 loading/白屏闪烁且开关恢复可用`, state.loadingHits === 0 && state.loadingNow === false && state.disabledToggles === 0 && state.busy === 0, { loadingHits: state.loadingHits, loadingNow: state.loadingNow, disabledToggles: state.disabledToggles, busy: state.busy });
    checkEqual(`${label}: 仅当前模块状态/文案局部更新`, state.snap, expected);
    if (toastIncludes) check(`${label}: toast 提示`, state.toast.includes(toastIncludes), state.toast);
    performanceMetrics.push({ label, kind: 'home-toggle', cardsSameNodes: state.sameNodes, sameShell: state.sameShell, loadingHits: state.loadingHits, snap: state.snap });
  }

  async function measureVisitorTrack(targetPage, selector) {
    return targetPage.evaluate(`(() => {
      const el = document.querySelector('#visitor-view ' + ${JSON.stringify(selector)});
      if (!el) return { selector: ${JSON.stringify(selector)}, exists: false };
      const s = getComputedStyle(el); const r = el.getBoundingClientRect();
      return { selector: ${JSON.stringify(selector)}, exists: true, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, maxScroll: Math.max(0, el.scrollWidth - el.clientWidth), overflowing: el.scrollWidth > el.clientWidth, overflowX: s.overflowX, overflowY: s.overflowY, touchAction: s.touchAction, webkitOverflowScrolling: s.getPropertyValue('-webkit-overflow-scrolling') || '', scrollbarWidth: s.scrollbarWidth, msOverflowStyle: s.msOverflowStyle, cursor: s.cursor, scrollLeft: el.scrollLeft, rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } };
    })()`);
  }

  function assertVisitorTrack(label, metrics, { requireOverflow = true } = {}) {
    check(`${label}: 轨道存在${requireOverflow ? '且可横向溢出' : ''}`, metrics?.exists === true && (!requireOverflow || (metrics.overflowing === true && metrics.scrollWidth > metrics.clientWidth)), metrics);
    check(`${label}: overflow-x auto / overflow-y hidden`, metrics?.overflowX === 'auto' && metrics?.overflowY === 'hidden', { overflowX: metrics?.overflowX, overflowY: metrics?.overflowY });
    check(`${label}: touch-action 含 pan-x`, (metrics?.touchAction || '').includes('pan-x'), metrics?.touchAction);
    check(`${label}: scrollbar-width none`, metrics?.scrollbarWidth === 'none', metrics?.scrollbarWidth);
    check(`${label}: -webkit-overflow-scrolling 计算值实际记录`, metrics?.webkitOverflowScrolling === '' || metrics.webkitOverflowScrolling.includes('touch'), { webkitOverflowScrolling: metrics?.webkitOverflowScrolling });
    check(`${label}: cursor grab`, metrics?.cursor === 'grab', metrics?.cursor);
  }

  async function scrollVisitorTrack(targetPage, selector, targetLeft = 'max') {
    return targetPage.evaluate(`(() => {
      const el = document.querySelector('#visitor-view ' + ${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      const maxLeft = Math.max(0, el.scrollWidth - el.clientWidth);
      const wanted = ${JSON.stringify(String(targetLeft))} === 'max' ? maxLeft : maxLeft;
      el.scrollLeft = wanted;
      return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => { const value = el.scrollLeft; el.scrollLeft = 0; requestAnimationFrame(() => resolve({ wanted, set: value, reset: el.scrollLeft, max: maxLeft })); })));
    })()`);
  }

  async function dragVisitorTrack(targetPage, selector, innerSelector, dx) {
    const point = await targetPage.evaluate(`(() => {
      const el = document.querySelector('#visitor-view ' + ${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      el.scrollLeft = 0;
      const target = el.querySelector(${JSON.stringify(innerSelector)}) || el;
      const r = target.getBoundingClientRect();
      return { x: Math.min(r.right - 12, innerWidth - 20), y: Math.min(Math.max(r.top + Math.min(r.height / 2, 90), 70), innerHeight - 60), before: el.scrollLeft, max: Math.max(0, el.scrollWidth - el.clientWidth) };
    })()`);
    if (!point) return null;
    await pendingWait(120);
    const fresh = await targetPage.evaluate(`(() => {
      const el = document.querySelector('#visitor-view ' + ${JSON.stringify(selector)});
      const target = el.querySelector(${JSON.stringify(innerSelector)}) || el;
      const r = target.getBoundingClientRect();
      return { x: Math.min(r.right - 12, innerWidth - 20), y: Math.min(Math.max(r.top + Math.min(r.height / 2, 90), 70), innerHeight - 60), before: el.scrollLeft, max: Math.max(0, el.scrollWidth - el.clientWidth) };
    })()`);
    const steps = 8;
    await targetPage.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fresh.x, y: fresh.y });
    await targetPage.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: fresh.x, y: fresh.y, button: 'left', clickCount: 1, buttons: 1 });
    let duringMax = 0;
    for (let index = 1; index <= steps; index += 1) {
      await targetPage.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fresh.x + (dx * index) / steps, y: fresh.y, button: 'left', buttons: 1 });
      await pendingWait(18);
      const value = await targetPage.evaluate(`document.querySelector('#visitor-view ' + ${JSON.stringify(selector)})?.scrollLeft || 0`);
      if (value > duringMax) duringMax = value;
    }
    const held = await targetPage.evaluate(`(() => { const el = document.querySelector('#visitor-view ' + ${JSON.stringify(selector)}); return { scrollLeft: el?.scrollLeft || 0, draggingClass: el?.classList.contains('is-dragging') || false }; })()`);
    await targetPage.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: fresh.x + dx, y: fresh.y, button: 'left', clickCount: 1, buttons: 0 });
    await pendingWait(220);
    const after = await targetPage.evaluate(`(() => { const el = document.querySelector('#visitor-view ' + ${JSON.stringify(selector)}); return { scrollLeft: el?.scrollLeft || 0, draggingClass: el?.classList.contains('is-dragging') || false }; })()`);
    return { selector, before: fresh.before, max: fresh.max, duringMax, held, after };
  }

  async function visitorPointAt(targetPage, selector) {
    return targetPage.evaluate(`(() => {
      const el = document.querySelector('#visitor-view ' + ${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      return { x: (r.left + r.right) / 2, y: Math.min(Math.max((r.top + r.bottom) / 2, 8), innerHeight - 60), rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } };
    })()`);
  }

  let merchantName = '';
  let merchantId = '';
  let phone = '';
  let password1 = '';
  let password2 = '';
  let brandName = '';
  let heroDescription = '记录剪裁、面料与日常穿着的女装作品。';
  const p2LongDescription = '经操作菜单编辑后的说明。采用高支精梳棉与细腻针织工艺，肩线柔和、下摆收束利落；适合日常通勤与周末叠穿，反复洗涤后依然保持挺括不易变形，版型松弛有度。';
  let tagA = null, tagB = null;
  let catA = null, catB = null, catC = null;
  let p1 = null, p2 = null, p3 = null, p4 = null;
  let videoMedia = null, heroMedia = null, qrMedia = null;
  let p1MediaIds = [];
  let createdProductId = '';
  let createdProductName = '浏览器新增衬衫';
  let slug = '';
  let emptyShowcaseCategoryId = '';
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

    // Legacy merchant tags and product tag relations stay only as old data seeds (read-only compatibility).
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
    check('合成种子数据入库（4 款、3 分类、2 个旧标签、六模块、视频与二维码；旧标签仅作兼容数据）',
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
    mobilePhase = true;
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
    const newProductDrawerMark = await apiMark();
    await click('[data-action="new-product"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=new-product-menu]")) && Boolean(document.querySelector("[data-action=new-product-manual]"))');
    const newProductMenu = await page.evaluate(`(() => {
      const sheet = document.querySelector('.sheet[data-sheet="new-product-menu"]');
      return {
        title: sheet?.querySelector('#sheet-title')?.textContent || '',
        text: sheet?.textContent || '',
        aiAction: Boolean(sheet?.querySelector('[data-action="new-product-ai"]')),
        manualAction: Boolean(sheet?.querySelector('[data-action="new-product-manual"]')),
      };
    })()`);
    check('新增按钮先弹出二选一操作表', newProductMenu.title === '新增款式' && newProductMenu.aiAction && newProductMenu.manualAction, newProductMenu);
    check('操作表包含 AI 一键上新与手动新增款式',
      newProductMenu.text.includes('AI 一键上新') && newProductMenu.text.includes('上传视频，后台自动生成平拍图、模特图和文案')
        && newProductMenu.text.includes('手动新增款式') && newProductMenu.text.includes('自行上传图片与填写信息'), newProductMenu);
    await click('[data-action="new-product-manual"]');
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
    const newProductDrawerCalls = (await callsSince(newProductDrawerMark)).map(call => call.path);
    check('新增款式抽屉打开不请求 /tags 且无展示标签区块',
      newProductDrawerCalls.includes('/api/mobile/categories') && !newProductDrawerCalls.includes('/api/mobile/tags'), newProductDrawerCalls);
    checkEqual('新增款式抽屉无标签区块/新建标签/标签按钮',
      await page.evaluate('document.querySelectorAll("#product-form [data-tags-section], #product-form .tag-chip, #product-form .tags-section, #product-form .tag-choices, [data-product-tag], [data-action=\\"new-tag\\"], [data-action=\\"reload-tags\\"]").length'), 0);

    // Upload: first upload request is deliberately answered with 503.
    failNextUpload = true;
    await setFiles('[data-file-add="product"]', [largeFile, secondFile]);
    await confirmCrops(2, { ratio: '3:4', label: '新增款式首传' });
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
    await confirmCrops(1, { ratio: '3:4', label: '新增款式换图' });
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
    await confirmCrops(8, { ratio: '3:4', label: '新增款式上限批量' });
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
    await waitFor(`Boolean(document.querySelector('#product-form [data-bind="name"]')) && document.querySelectorAll("[data-product-tag], [data-tags-section], [data-action='new-tag'], [data-action='reload-tags'], .tag-chip").length === 0`);
    await click('[data-switch="featured"]');
    await waitFor('document.querySelector("[data-switch=featured]").getAttribute("aria-checked") === "true"');
    await shot('product-edit-drawer-390');
    const saveMark = await apiMark();
    await click('[data-action="save-product"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=product]") && document.querySelector("#toast").textContent.includes("款式已保存") && document.querySelectorAll(".product-card").length === 5 && !document.querySelector(".loading-state")', 20000);
    const saveCalls = (await callsSince(saveMark)).filter(call => call.path === '/api/mobile/products' && call.method === 'POST');
    checkEqual('保存新增款式发一次 POST /products', saveCalls.length, 1);
    const productBody = saveCalls[0].body ? JSON.parse(saveCalls[0].body) : {};
    checkEqual('新增款式 POST 请求体字段严格（不含 tagIds）', Object.keys(productBody).sort(),
      ['categoryId', 'description', 'featured', 'mediaIds', 'name', 'sku']);
    check('新增款式 POST 不携带 tagIds', !Object.hasOwn(productBody, 'tagIds'), Object.keys(productBody));
    checkEqual('新增款式名称/简介/分类/主打正确',
      { name: productBody.name, description: productBody.description, categoryId: productBody.categoryId, featured: productBody.featured, sku: productBody.sku },
      { name: createdProductName, description: '端到端新增款式简介。', categoryId: catA.id, featured: true, sku: '' });
    checkEqual('新增款式保留 2 张图片且不写标签', { mediaCount: productBody.mediaIds?.length, hasTagIds: Object.hasOwn(productBody, 'tagIds') }, { mediaCount: 2, hasTagIds: false });
    checkEqual('保存后列表刷新为 5 款', await page.evaluate('document.querySelectorAll(".product-card").length'), 5);
    const savedList = await mobileNode('/products?archived=0&page=1&limit=20');
    const savedProduct = savedList.data?.items?.find(item => item.name === createdProductName);
    check('新增款式落库且列表可见', Boolean(savedProduct?.id), createdProductName);
    createdProductId = savedProduct.id;
    const savedDetail = await mobileNode('/products/' + encodeURIComponent(createdProductId));
    checkEqual('新增款式详情图片/分类/主打回读一致且无标签',
      {
        media: savedDetail.data?.product?.mediaIds?.length,
        tags: savedDetail.data?.product?.tagIds || [],
        categoryId: savedDetail.data?.product?.categoryId,
        featured: savedDetail.data?.product?.featured,
      },
      { media: 2, tags: [], categoryId: catA.id, featured: true });
    await shot('products-after-save-390');
  });

  await runCase('图片裁剪弹层全交互与上传点比例', async () => {
    await click(`[data-product-edit="${createdProductId}"]`);
    await waitFor('Boolean(document.querySelector("#product-form")) && document.querySelectorAll(".upload-tile").length === 2 && [...document.querySelectorAll(".upload-tile")].every(tile => tile.dataset.state === "done")');
    const productInitial = await tileSnapshots('product');
    checkEqual('产品编辑抽屉初始 2 张完成瓦片', { count: productInitial.length, states: productInitial.map(tile => tile.state) }, { count: 2, states: ['done', 'done'] });

    for (const [action, label] of [['close', '关闭 X'], ['escape', 'Escape'], ['mask', '遮罩点击']]) {
      const uploadsBefore = uploadedRequests;
      await setFiles('[data-file-add="product"]', [cropAlphaFile]);
      await waitFor("Boolean(document.querySelector('.crop-dialog'))");
      await dismissCrop(action);
      checkEqual(`裁剪弹层${label}取消后队列瓦片不变`, await tileSnapshots('product'), productInitial);
      checkEqual(`裁剪弹层${label}取消后不发上传请求`, uploadedRequests, uploadsBefore);
    }

    await setFiles('[data-file-add="product"]', [cropAlphaFile]);
    await cropModalInfo('3:4', '裁剪弹层 3:4');
    await shot('crop-modal-3-4-390');
    // Focus trap: Tab / Shift+Tab stay inside the crop dialog even from its container or outside focus.
    await pressTab(true);
    const trapFromClose = await page.evaluate("(() => { const d = document.querySelector('.crop-dialog'); const a = document.activeElement; return { inside: Boolean(a && d && d.contains(a)), isLast: a === d?.querySelector('.crop-confirm') }; })()");
    checkEqual('裁剪弹层从关闭按钮 Shift+Tab 回绕到确认按钮', trapFromClose, { inside: true, isLast: true });
    await pressTab(false);
    const trapFromLast = await page.evaluate("(() => { const d = document.querySelector('.crop-dialog'); const a = document.activeElement; return { inside: Boolean(a && d && d.contains(a)), isClose: a === d?.querySelector('.crop-close') }; })()");
    checkEqual('裁剪弹层从确认按钮 Tab 回绕到关闭按钮', trapFromLast, { inside: true, isClose: true });
    await page.evaluate("document.activeElement?.blur?.()");
    await pressTab(false);
    const trapFromBody = await page.evaluate("(() => { const d = document.querySelector('.crop-dialog'); const a = document.activeElement; return { inside: Boolean(a && d && d.contains(a)), isClose: a === d?.querySelector('.crop-close') }; })()");
    checkEqual('焦点落到弹层外后 Tab 拉回裁剪弹层首控件', trapFromBody, { inside: true, isClose: true });
    await page.evaluate("document.querySelector('.crop-dialog')?.focus()");
    await pressTab(true);
    const trapFromContainer = await page.evaluate("(() => { const d = document.querySelector('.crop-dialog'); const a = document.activeElement; return { inside: Boolean(a && d && d.contains(a)), isLast: a === d?.querySelector('.crop-confirm') }; })()");
    checkEqual('焦点在裁剪容器自身 Shift+Tab 拉回最后控件', trapFromContainer, { inside: true, isLast: true });
    await page.evaluate("document.querySelector('.crop-dialog')?.focus()");
    await saveCropBaseline();
    const baselineHash = await canvasHash();
    check('裁剪画布初始像素哈希非空', baselineHash.length > 0, baselineHash);
    await dragCanvasBy(52, 18);
    const draggedDiff = await cropBaselineDiff();
    const draggedHash = await canvasHash();
    check('拖动画布改变预览像素（非仅 DOM 状态）', draggedHash !== baselineHash && draggedDiff.changed > 1000 && draggedDiff.maxDelta > 20, { draggedDiff, draggedHash });
    await click('[data-crop-reset]');
    await waitFor("document.querySelector('[data-crop-percent]')?.textContent.trim() === '100%' && document.querySelector('[data-crop-range]')?.value === '1'");
    const resetAfterDragDiff = await cropBaselineDiff();
    check('拖动后重置恢复初始构图（像素差 ≤ 2）', resetAfterDragDiff.maxDelta <= 2 && resetAfterDragDiff.changed === 0, resetAfterDragDiff);
    await click('[data-crop-zoom-in]');
    await waitFor("document.querySelector('[data-crop-percent]')?.textContent.trim() === '110%'");
    checkEqual('点击放大 + 后滑杆为 1.1', await page.evaluate("document.querySelector('[data-crop-range]').value"), '1.1');
    const zoomedDiff = await cropBaselineDiff();
    check('放大后预览像素改变', zoomedDiff.changed > 500 && zoomedDiff.maxDelta > 8, zoomedDiff);
    await click('[data-crop-zoom-out]');
    await waitFor("document.querySelector('[data-crop-percent]')?.textContent.trim() === '100%'");
    const zoomOutDiff = await cropBaselineDiff();
    check('点击缩小 - 后画布像素回到初始（像素差 ≤ 2）', zoomOutDiff.maxDelta <= 2 && zoomOutDiff.changed === 0, zoomOutDiff);
    await page.evaluate(`(() => { const range = document.querySelector('[data-crop-range]'); range.value = '2'; range.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await waitFor("document.querySelector('[data-crop-percent]')?.textContent.trim() === '200%'");
    const sliderDiff = await cropBaselineDiff();
    check('缩放滑杆到 200% 后像素改变且滑杆值同步', sliderDiff.changed > 1000 && sliderDiff.maxDelta > 20 && (await page.evaluate("document.querySelector('[data-crop-range]').value")) === '2', sliderDiff);
    await click('[data-crop-zoom-out]');
    await waitFor("document.querySelector('[data-crop-percent]')?.textContent.trim() === '190%'");
    checkEqual('滑杆 200% 后点缩小 - 到 190%', await page.evaluate("document.querySelector('[data-crop-range]').value"), '1.9');
    await click('[data-crop-reset]');
    await waitFor("document.querySelector('[data-crop-percent]')?.textContent.trim() === '100%' && document.querySelector('[data-crop-range]').value === '1'");
    const resetAfterZoomDiff = await cropBaselineDiff();
    check('交互后重置恢复初始画布像素（像素差 ≤ 2）', resetAfterZoomDiff.maxDelta <= 2 && resetAfterZoomDiff.changed === 0, resetAfterZoomDiff);

    const uploadsBeforeConfirm = uploadedRequests;
    await click('.crop-confirm');
    await waitFor('!document.querySelector(".crop-dialog")');
    await waitFor('document.querySelectorAll(".upload-tile").length === 3 && [...document.querySelectorAll(".upload-tile")].every(tile => tile.dataset.state === "done")', 25000);
    checkEqual('3:4 裁剪确认后新增 1 张并上传 1 次', uploadedRequests, uploadsBeforeConfirm + 1);
    const productAfterCrop = await tileSnapshots('product');
    const newTile = productAfterCrop.find(tile => !productInitial.some(old => old.key === tile.key));
    check('3:4 裁剪新增瓦片完成且含媒体路径', Boolean(newTile) && newTile.state === 'done' && isUploadedMediaSrc(newTile.src), newTile);
    await verifyUploadedImage(newTile.src, { ratio: 0.75, label: '3:4 产品图片' });

    const uploadsBeforeReplaceCancel = uploadedRequests;
    await click(`[data-queue-replace="product"][data-item="${newTile.key}"]`);
    await setFiles('[data-file-replace="product"]', [cropSecondFile]);
    await dismissCrop('cancel');
    checkEqual('换图取消裁剪保留原瓦片 key/url/state/mediaId', await tileSnapshots('product'), productAfterCrop);
    checkEqual('换图取消裁剪不发上传请求', uploadedRequests, uploadsBeforeReplaceCancel);

    const multiBefore = await tileSnapshots('product');
    const uploadsBeforeMulti = uploadedRequests;
    await setFiles('[data-file-add="product"]', [cropAlphaFile, cropSecondFile, cropThirdFile]);
    await handleCropDialogs(['confirm', 'cancel', 'confirm'], { ratio: '3:4', label: '多选顺序裁剪' });
    await waitFor('document.querySelectorAll(".upload-tile").length === 5 && [...document.querySelectorAll(".upload-tile")].every(tile => tile.dataset.state === "done")', 30000);
    const multiAfter = await tileSnapshots('product');
    checkEqual('多选 3 文件按序裁剪确认 2 个仅新增 2 张', multiAfter.length - multiBefore.length, 2);
    checkEqual('多选部分取消仅上传确认项（+2 次上传）', uploadedRequests, uploadsBeforeMulti + 2);
    check('多选新增瓦片均完成上传', multiAfter.slice(-2).every(tile => tile.state === 'done' && isUploadedMediaSrc(tile.src)), multiAfter.slice(-2));
    for (const tile of multiAfter.slice(-2)) await verifyUploadedImage(tile.src, { ratio: 0.75, label: '多选 3:4 图片' });

    await click('[data-sheet-close]');
    await waitFor('document.querySelector("#dialog-title")?.textContent === "放弃未保存修改？"');
    await dialogSubmit();
    await waitFor('!document.querySelector(".sheet[data-sheet=product]")');

    // 1:1 contact QR crop output.
    await click('[data-nav="contact"]');
    await waitFor('Boolean(document.querySelector("[data-contact-preview]")) && !document.querySelector(".loading-state")', 15000);
    await click('[data-action="edit-contact"]');
    await waitFor('Boolean(document.querySelector("#contact-form")) && Boolean(document.querySelector("[data-upload-target=contact-qr] .upload-tile[data-state=done]"))');
    const qrBefore = await tileSnapshots('contact-qr');
    const uploadsBeforeQr = uploadedRequests;
    const qrKey = qrBefore[0].key;
    await click(`[data-queue-replace="contact-qr"][data-item="${qrKey}"]`);
    await setFiles('[data-file-replace="contact-qr"]', [cropAlphaFile]);
    await cropModalInfo('1:1', '裁剪弹层 1:1');
    await shot('crop-modal-1-1-390');
    await click('.crop-confirm');
    await waitFor('!document.querySelector(".crop-dialog")');
    await waitFor('Boolean(document.querySelector("[data-upload-target=contact-qr] .upload-tile[data-state=done]")) && !document.querySelector("[data-action=save-contact]").disabled', 25000);
    checkEqual('1:1 二维码替换裁剪确认后上传 1 次', uploadedRequests, uploadsBeforeQr + 1);
    const qrAfter = await tileSnapshots('contact-qr');
    checkEqual('1:1 二维码替换保持单瓦片原 key', { count: qrAfter.length, key: qrAfter[0].key }, { count: 1, key: qrKey });
    check('1:1 二维码瓦片预览更新为新媒体', qrAfter[0].src !== qrBefore[0].src && qrAfter[0].state === 'done', { before: qrBefore[0], after: qrAfter[0] });
    await verifyUploadedImage(qrAfter[0].src, { ratio: 1, label: '1:1 联系二维码' });
    await click('[data-sheet-close]');
    await waitFor('document.querySelector("#dialog-title")?.textContent === "放弃未保存修改？"');
    await dialogSubmit();
    await waitFor('!document.querySelector(".sheet[data-sheet=contact]")');
    checkEqual('1:1 二维码裁剪未保存时服务端联系资料保持不变', (await mobileNode('/contact')).data.qrMediaId, qrMedia.id);

    // 16:9 factory image crop output (discard, no module change).
    await click('[data-nav="home"]');
    await waitFor('document.querySelectorAll("[data-module-card]").length === 6 && !document.querySelector(".loading-state")', 15000);
    const factoryBefore = (await mobileNode('/home')).data.home.modules.factory;
    await click('[data-module="factory"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=module]")) && document.querySelector("#sheet-title")?.textContent === "工厂实力"');
    const uploadsBeforeFactory = uploadedRequests;
    await setFiles('[data-file-add="module-root"]', [cropSecondFile]);
    await cropModalInfo('16:9', '裁剪弹层 16:9');
    await click('.crop-confirm');
    await waitFor('!document.querySelector(".crop-dialog")');
    await waitFor('document.querySelectorAll("[data-upload-target=module-root] .upload-tile").length === 2 && [...document.querySelectorAll("[data-upload-target=module-root] .upload-tile")].every(tile => tile.dataset.state === "done")', 25000);
    checkEqual('工厂 16:9 裁剪确认后上传 1 次', uploadedRequests, uploadsBeforeFactory + 1);
    const factoryTiles = await tileSnapshots('module-root');
    const factoryNew = factoryTiles.find(tile => tile.state === 'done' && isUploadedMediaSrc(tile.src) && !factoryBefore.mediaIds.some(id => tile.src.includes(id)));
    check('工厂新增 16:9 图片瓦片完成', Boolean(factoryNew), factoryTiles);
    await verifyUploadedImage(factoryNew.src, { ratio: 16 / 9, label: '16:9 工厂图片', tolerance: 0.03 });
    await click('[data-sheet-close]');
    await waitFor('document.querySelector("#dialog-title")?.textContent === "放弃未保存修改？"');
    await dialogSubmit();
    await waitFor('!document.querySelector(".sheet[data-sheet=module]")');
    checkEqual('工厂 16:9 裁剪未保存时服务端媒体保持原视频', (await mobileNode('/home')).data.home.modules.factory.mediaIds, factoryBefore.mediaIds);
    await click('[data-nav="products"]');
    await waitFor('document.querySelectorAll(".product-card").length === 5 && !document.querySelector(".loading-state")', 15000);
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
    await pendingWait(180);
    const toastOverSheet = await page.evaluate(`(() => {
      const toast = document.querySelector('#toast');
      const style = getComputedStyle(toast);
      const rect = toast.getBoundingClientRect();
      const sheet = document.querySelector('.sheet-layer');
      return {
        position: style.position,
        zIndex: Number(style.zIndex) || 0,
        sheetZ: sheet ? Number(getComputedStyle(sheet).zIndex) || 0 : 0,
        opacity: Number(style.opacity),
        inViewport: rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth,
        text: toast.textContent.trim(),
      };
    })()`);
    check('抽屉打开时 toast 固定可见且层级高于抽屉',
      toastOverSheet.position === 'fixed' && toastOverSheet.zIndex > toastOverSheet.sheetZ && toastOverSheet.opacity > 0 &&
      toastOverSheet.inViewport && toastOverSheet.text.includes('请先上架款式'), toastOverSheet);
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
    const featuredMenuMark = await apiMark();
    await click(`[data-product-menu-featured="${p2.id}"]`);
    await waitFor(`!document.querySelector(".sheet[data-sheet=product-menu]") && document.querySelector("#toast").textContent.includes("已设为主打") && Boolean(document.querySelector('[data-product-id="${p2.id}"] .featured-badge'))`, 15000);
    const homeAfterFeatured = await mobileNode('/home');
    check('设为主打后首页主打模块包含 p2', homeAfterFeatured.data?.home?.modules?.featured?.items?.some(item => item.title === p2.name) === true, 'featured contains p2');
    const p2FeaturedDetail = await mobileNode('/products/' + encodeURIComponent(p2.id));
    checkEqual('p2 featured 标记为 true', p2FeaturedDetail.data?.product?.featured, true);
    const featuredMenuPut = (await callsSince(featuredMenuMark)).find(call => call.path === `/api/mobile/products/${p2.id}` && call.method === 'PUT');
    const featuredMenuBody = featuredMenuPut?.body ? JSON.parse(featuredMenuPut.body) : {};
    checkEqual('设为主打 PUT 不含 tagIds 且旧标签关系保留',
      { keys: Object.keys(featuredMenuBody).sort(), hasTagIds: Object.hasOwn(featuredMenuBody, 'tagIds'), tagIds: [...(p2FeaturedDetail.data?.product?.tagIds || [])].sort() },
      { keys: ['categoryId', 'description', 'featured', 'mediaIds', 'name', 'sku'], hasTagIds: false, tagIds: [tagA.id] });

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
      tagControls: document.querySelectorAll('#product-form [data-product-tag], #product-form [data-tags-section], #product-form .tag-chip, [data-action="new-tag"], [data-action="reload-tags"]').length,
    }))()`);
    checkEqual('操作菜单编辑保留 products 屏幕的底部导航', editInfo.navPresent, true);
    checkEqual('操作菜单编辑抽屉无展示标签控件', editInfo.tagControls, 0);
    checkEqual('编辑抽屉回显既有图片与名称', { tiles: editInfo.tiles, tileState: editInfo.tileState, cover: editInfo.cover, name: editInfo.name },
      { tiles: 1, tileState: 'done', cover: '首图', name: p2.name });
    await fill('#product-form [data-bind="description"]', p2LongDescription);
    const editMark = await apiMark();
    await click('[data-action="save-product"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=product]") && document.querySelector("#toast").textContent.includes("款式已保存") && document.querySelectorAll(".product-card").length === 4 && !document.querySelector(".loading-state")', 15000);
    const editCalls = (await callsSince(editMark)).filter(call => call.path === `/api/mobile/products/${p2.id}` && call.method === 'PUT');
    checkEqual('菜单编辑保存发一次 PUT', editCalls.length, 1);
    const editBody = editCalls[0].body ? JSON.parse(editCalls[0].body) : {};
    checkEqual('编辑 PUT 请求体字段严格（不含 tagIds）', Object.keys(editBody).sort(),
      ['categoryId', 'description', 'featured', 'mediaIds', 'name', 'sku']);
    checkEqual('编辑 PUT 更新简介并保留 sku/分类/主打',
      {
        name: editBody.name, description: editBody.description, sku: editBody.sku,
        categoryId: editBody.categoryId, featured: editBody.featured,
      },
      { name: p2.name, description: p2LongDescription, sku: 'SK-002', categoryId: catB.id, featured: true });
    const p2AfterEdit = await mobileNode('/products/' + encodeURIComponent(p2.id));
    checkEqual('编辑保存不带 tagIds 时旧标签关系保留', [...(p2AfterEdit.data?.product?.tagIds || [])].sort(), [tagA.id]);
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
    await confirmCrops(1, { ratio: '3:4', label: '生产品类图片' });
    await waitFor(`Boolean(document.querySelector('[data-upload-target="item-${newCategoryItemId}"] .upload-tile[data-state="done"]'))`, 20000);
    const categoryTileRatio = await page.evaluate(`(() => { const r = document.querySelector('[data-upload-target="item-${newCategoryItemId}"] .upload-tile').getBoundingClientRect(); return r.height ? r.width / r.height : 0; })()`);
    check('生产品类抽屉缩略图为 3:4 竖图', Math.abs(categoryTileRatio - 0.75) < 0.05, categoryTileRatio);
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
    await waitFor('document.querySelector("#dialog-title")?.textContent === "媒体预览" && Boolean(document.querySelector(".preview-video .mag-video video")) && !document.querySelector(".preview-video video[controls]")');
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

  await runCase('上传后一次保存回归（hero/categories/featured 无 409）', async () => {
    const statusLogStart = expectedHttpStatusLogs.length;
    const moduleSaveCalls = (calls, key) => calls.filter(call => (call.method === 'GET' && call.path === '/api/mobile/home') || (call.method === 'PUT' && call.path === '/api/mobile/home/' + key));

    // Hero: add a 3:4 image, confirm crop, wait done, save once.
    await click('[data-module="hero"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=module]")) && document.querySelector("#sheet-title")?.textContent === "品牌门面"');
    const heroTilesBefore = await tileSnapshots('module-root');
    await setFiles('[data-file-add="module-root"]', [cropAlphaFile]);
    await confirmCrops(1, { ratio: '3:4', label: 'hero 上传' });
    await waitFor('document.querySelectorAll("[data-upload-target=module-root] .upload-tile").length === 2 && [...document.querySelectorAll("[data-upload-target=module-root] .upload-tile")].every(tile => tile.dataset.state === "done")', 25000);
    const heroTilesAfter = await tileSnapshots('module-root');
    const heroNew = heroTilesAfter.find(tile => !heroTilesBefore.some(old => old.key === tile.key));
    check('hero 上传裁剪确认后新增完成瓦片', Boolean(heroNew) && heroNew.state === 'done' && isUploadedMediaSrc(heroNew.src), heroTilesAfter);
    const homeBeforeHeroSave = (await mobileNode('/home')).data;
    const heroBeforeIds = homeBeforeHeroSave.home.modules.hero.mediaIds;
    const heroSaveMark = await apiMark();
    await click('[data-action="save-module"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=module]") && document.querySelector("#toast").textContent.includes("模块已保存") && document.querySelectorAll("[data-module-card]").length === 6', 20000);
    const heroCalls = moduleSaveCalls(await callsSince(heroSaveMark), 'hero');
    checkEqual('hero 上传后保存请求序列为 GET /home → 一次 PUT /home/hero', heroCalls.map(call => `${call.method} ${call.path}`), ['GET /api/mobile/home', 'PUT /api/mobile/home/hero']);
    const heroAfter = (await mobileNode('/home')).data;
    const heroNewIds = heroAfter.home.modules.hero.mediaIds.filter(id => !heroBeforeIds.includes(id));
    checkEqual('hero 服务端回读新增 1 个媒体并保留原有媒体', { added: heroNewIds.length, kept: heroBeforeIds.every(id => heroAfter.home.modules.hero.mediaIds.includes(id)) }, { added: 1, kept: true });
    const heroNewId = heroNewIds[0];
    const heroBody = heroCalls[1]?.body ? JSON.parse(heroCalls[1].body) : {};
    checkEqual('hero PUT 仅一次、带当前 dataVersion 且保留 description 与新媒体', {
      expectedDataVersion: heroBody.expectedDataVersion, currentVersion: homeBeforeHeroSave.dataVersion,
      description: heroBody.module?.description, hasNewMedia: heroBody.module?.mediaIds?.includes(heroNewId), enabled: heroBody.module?.enabled,
    }, { expectedDataVersion: homeBeforeHeroSave.dataVersion, currentVersion: homeBeforeHeroSave.dataVersion, description: heroDescription, hasNewMedia: true, enabled: true });
    check('hero 服务端回读包含新媒体且 description 未丢失', heroAfter.home.modules.hero.mediaIds.includes(heroNewId) && heroAfter.home.modules.hero.description === heroDescription, heroAfter.home.modules.hero);
    check('hero 上传后保存成功无冲突面板且无 409 日志', await page.evaluate('!document.querySelector(".conflict-panel") && document.querySelector("#toast").textContent.includes("模块已保存")') && expectedHttpStatusLogs.slice(statusLogStart).every(line => !line.includes('409')), expectedHttpStatusLogs.slice(statusLogStart));

    // Categories: add item with 3:4 image matching visitor card ratio, confirm crop, wait done, save once.
    await click('[data-module="categories"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=module]")) && document.querySelector("#sheet-title")?.textContent === "编辑生产品类"');
    const categoriesBeforeCount = await page.evaluate('document.querySelectorAll("[data-home-item]").length');
    await click('[data-action="add-home-item"]');
    await waitFor(`document.querySelectorAll("[data-home-item]").length === ${categoriesBeforeCount + 1}`);
    const regressionCategoryId = await page.evaluate('[...document.querySelectorAll("[data-home-item]")].at(-1).dataset.homeItem');
    await fill('[data-bind="items.' + categoriesBeforeCount + '.title"]', '上传回归品类');
    await setFiles(`[data-file-add="item-${regressionCategoryId}"]`, [cropThirdFile]);
    await confirmCrops(1, { ratio: '3:4', label: 'categories 上传' });
    await waitFor(`Boolean(document.querySelector('[data-upload-target="item-${regressionCategoryId}"] .upload-tile[data-state="done"]'))`, 25000);
    const categoryTiles = await tileSnapshots('item-' + regressionCategoryId);
    check('categories 新增条目上传 1 张完成瓦片', categoryTiles.length === 1 && categoryTiles[0].state === 'done' && isUploadedMediaSrc(categoryTiles[0].src), categoryTiles);
    const homeBeforeCategorySave = (await mobileNode('/home')).data;
    const categorySaveMark = await apiMark();
    await click('[data-action="save-module"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=module]") && document.querySelector("#toast").textContent.includes("模块已保存") && document.querySelectorAll("[data-module-card]").length === 6', 20000);
    const categoryCalls = moduleSaveCalls(await callsSince(categorySaveMark), 'categories');
    checkEqual('categories 上传后保存请求序列为 GET /home → 一次 PUT /home/categories', categoryCalls.map(call => `${call.method} ${call.path}`), ['GET /api/mobile/home', 'PUT /api/mobile/home/categories']);
    const categoriesAfter = (await mobileNode('/home')).data;
    const savedRegressionItem = categoriesAfter.home.modules.categories.items.find(item => item.title === '上传回归品类');
    const categoryNewId = savedRegressionItem?.mediaIds?.[0] || '';
    const categoryBody = categoryCalls[1]?.body ? JSON.parse(categoryCalls[1].body) : {};
    const bodyRegressionItem = categoryBody.module?.items?.find(item => item.title === '上传回归品类');
    checkEqual('categories PUT 仅一次、带当前 dataVersion 且含新媒体', {
      expectedDataVersion: categoryBody.expectedDataVersion, currentVersion: homeBeforeCategorySave.dataVersion,
      media: bodyRegressionItem?.mediaIds,
    }, { expectedDataVersion: homeBeforeCategorySave.dataVersion, currentVersion: homeBeforeCategorySave.dataVersion, media: [categoryNewId] });
    check('categories 服务端回读包含新条目图片', Boolean(categoryNewId) && savedRegressionItem.mediaIds.length === 1, savedRegressionItem);
    check('categories 上传后保存成功无冲突面板且无 409 日志', await page.evaluate('!document.querySelector(".conflict-panel") && document.querySelector("#toast").textContent.includes("模块已保存")') && expectedHttpStatusLogs.slice(statusLogStart).every(line => !line.includes('409')), expectedHttpStatusLogs.slice(statusLogStart));

    // Featured: replace one existing item image with 3:4 crop, wait done, save once.
    await click('[data-module="featured"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=module]")) && document.querySelector("#sheet-title")?.textContent === "主打款式"');
    const featuredGrid = await page.evaluate('document.querySelector(\'.sheet[data-sheet=module] [data-upload-grid^="item-"]\')?.dataset.uploadGrid || ""');
    check('主打款式抽屉存在可裁剪图片队列', featuredGrid.startsWith('item-'), featuredGrid);
    const featuredBefore = await tileSnapshots(featuredGrid);
    check('主打款式队列初始含 1 张完成瓦片', featuredBefore.length === 1 && featuredBefore[0].state === 'done', featuredBefore);
    const featuredTileKey = featuredBefore[0].key;
    await click(`[data-queue-replace="${featuredGrid}"][data-item="${featuredTileKey}"]`);
    await setFiles(`[data-file-replace="${featuredGrid}"]`, [cropAlphaFile]);
    await confirmCrops(1, { ratio: '3:4', label: 'featured 换图' });
    await waitFor(`document.querySelector('[data-upload-target="${featuredGrid}"] .upload-tile[data-state="done"]')?.querySelector('.tile-media')?.getAttribute('src') !== ${JSON.stringify(featuredBefore[0].src)} && !document.querySelector("[data-action=save-module]").disabled`, 25000);
    const featuredTilesAfter = await tileSnapshots(featuredGrid);
    checkEqual('featured 换图保持原瓦片 key 且状态完成', { count: featuredTilesAfter.length, key: featuredTilesAfter[0].key, state: featuredTilesAfter[0].state }, { count: 1, key: featuredTileKey, state: 'done' });
    check('featured 换图后瓦片预览指向新上传文件', featuredTilesAfter[0].src !== featuredBefore[0].src && isUploadedMediaSrc(featuredTilesAfter[0].src), { before: featuredBefore[0], after: featuredTilesAfter[0] });
    const homeBeforeFeaturedSave = (await mobileNode('/home')).data;
    const featuredBeforeIds = homeBeforeFeaturedSave.home.modules.featured.items.flatMap(item => item.mediaIds || []);
    const featuredSaveMark = await apiMark();
    await click('[data-action="save-module"]');
    await waitFor('!document.querySelector(".sheet[data-sheet=module]") && document.querySelector("#toast").textContent.includes("模块已保存") && document.querySelectorAll("[data-module-card]").length === 6', 20000);
    const featuredCalls = moduleSaveCalls(await callsSince(featuredSaveMark), 'featured');
    checkEqual('featured 上传后保存请求序列为 GET /home → 一次 PUT /home/featured', featuredCalls.map(call => `${call.method} ${call.path}`), ['GET /api/mobile/home', 'PUT /api/mobile/home/featured']);
    const featuredAfter = (await mobileNode('/home')).data;
    const featuredAfterIds = featuredAfter.home.modules.featured.items.flatMap(item => item.mediaIds || []);
    const featuredNewIds = featuredAfterIds.filter(id => !featuredBeforeIds.includes(id));
    checkEqual('featured 服务端回读新增 1 个媒体', { added: featuredNewIds.length, total: featuredAfterIds.length }, { added: 1, total: featuredBeforeIds.length });
    const featuredNewId = featuredNewIds[0];
    const featuredBody = featuredCalls[1]?.body ? JSON.parse(featuredCalls[1].body) : {};
    checkEqual('featured PUT 仅一次、带当前 dataVersion 且含新媒体', {
      expectedDataVersion: featuredBody.expectedDataVersion, currentVersion: homeBeforeFeaturedSave.dataVersion,
      hasNewMedia: Array.isArray(featuredBody.module?.items) && featuredBody.module.items.some(item => item.mediaIds?.includes(featuredNewId)),
    }, { expectedDataVersion: homeBeforeFeaturedSave.dataVersion, currentVersion: homeBeforeFeaturedSave.dataVersion, hasNewMedia: true });
    check('featured 服务端回读包含新媒体', Boolean(featuredNewId) && featuredAfterIds.includes(featuredNewId), featuredAfter.home.modules.featured.items);
    check('featured 上传后保存成功无冲突面板且无 409 日志', await page.evaluate('!document.querySelector(".conflict-panel") && document.querySelector("#toast").textContent.includes("模块已保存")') && expectedHttpStatusLogs.slice(statusLogStart).every(line => !line.includes('409')), expectedHttpStatusLogs.slice(statusLogStart));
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
    const contactRules = await page.evaluate(`(() => ({
      rules: [...document.querySelectorAll('.contact-rules > .card-rule')].map(el => ({ rule: el.dataset.cardRule, text: el.innerText, chevron: Boolean(el.querySelector('.rule-right img')), rect: el.getBoundingClientRect().height })),
      showcase: document.querySelectorAll('#app [data-card-rule="showcase"]').length,
    }))()`);
    checkEqual('联系页含访客问卷与留言通知两条规则入口', contactRules.rules.map(rule => rule.rule), ['questionnaire', 'notifications']);
    check('联系页规则入口含状态文案、chevron 与热区且无对外展示入口', contactRules.showcase === 0 && contactRules.rules.every(rule => rule.chevron && rule.rect >= 63) && contactRules.rules[0].text.includes('访客问卷设置') && contactRules.rules[0].text.includes('已开启') && contactRules.rules[1].text.includes('留言通知') && contactRules.rules[1].text.includes('未绑定'), contactRules);
    const contactUi = await page.evaluate(`(() => {
      const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, centerX: (r.left + r.right) / 2 }; };
      const header = document.querySelector('.home-header');
      const heading = header?.querySelector('.merchant-name');
      const headingRange = heading ? (() => { const range = document.createRange(); range.selectNodeContents(heading); return rect(range); })() : null;
      const headingStyle = heading ? getComputedStyle(heading) : null;
      const entry = document.querySelector('.contact-edit-entry');
      const rules = [...document.querySelectorAll('.contact-rules > .card-rule')].map(el => ({
        rule: el.dataset.cardRule,
        icon: (el.querySelector('.entry-icon img')?.getAttribute('src') || '').replace('/admin/assets/lucide/', '').replace('.svg', ''),
        hasIconBox: Boolean(el.querySelector('.entry-icon')),
        hasSmall: Boolean(el.querySelector('small')),
        hasChevron: Boolean(el.querySelector('.rule-right img')),
        height: rect(el)?.height || 0,
      }));
      return {
        viewportCenterX: innerWidth / 2,
        header: header ? { isHomeHeader: header.classList.contains('home-header'), hasPageTitle: Boolean(header.querySelector('.page-title')), headingTruncated: Boolean(heading && heading.scrollWidth > heading.clientWidth + 1), headingText: heading?.textContent.trim() || '', headingRect: rect(heading), headingRange, fontSize: headingStyle?.fontSize, fontWeight: headingStyle?.fontWeight } : null,
        pill: document.querySelector('.preview-pill')?.dataset.previewScreen || '',
        entry: entry ? { icon: (entry.querySelector('.entry-icon img')?.getAttribute('src') || '').replace('/admin/assets/lucide/', '').replace('.svg', ''), hasSmall: Boolean(entry.querySelector('small')), height: rect(entry)?.height || 0, text: entry.innerText } : null,
        rules,
        rulesText: document.querySelector('.contact-rules')?.innerText || '',
      };
    })()`);
    check('联系页顶栏复用 home 品牌名居中样式且无页面大标题', contactUi.header?.isHomeHeader === true && contactUi.header.hasPageTitle === false && contactUi.header.headingText === merchantName && contactUi.header.fontSize === '20px' && contactUi.header.fontWeight === '600' && Math.abs(contactUi.header.headingRect?.centerX - contactUi.viewportCenterX) <= 1 && (contactUi.header.headingTruncated || Math.abs(contactUi.header.headingRange?.centerX - contactUi.viewportCenterX) <= 1), contactUi.header);
    checkEqual('联系页预览胶囊仍指向 contact', contactUi.pill, 'contact');
    check('联系编辑入口使用 pencil 图标、无副标题且热区 >= 64px', contactUi.entry?.icon === 'pencil' && contactUi.entry.hasSmall === false && contactUi.entry.height >= 64 && !contactUi.entry.text.includes('修改电话、微信、地址与二维码'), contactUi.entry);
    check('联系规则使用新图标 sliders-horizontal / send 且无三条副标题', contactUi.rules.map(rule => rule.icon).join(',') === 'sliders-horizontal,send' && contactUi.rules.every(rule => rule.hasIconBox && rule.hasChevron && rule.hasSmall === false && rule.height >= 63) && !contactUi.rulesText.includes('解锁联系方式前需填写') && !contactUi.rulesText.includes('企业微信群实时提醒'), contactUi.rules);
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
    await confirmCrops(1, { ratio: '1:1', label: '二维码首次上传' });
    await waitFor('Boolean(document.querySelector("[data-upload-target=contact-qr] .upload-tile[data-state=done]"))', 20000);
    checkEqual('上传二维码后 limit1 隐藏添加方块', await page.evaluate('document.querySelector("[data-queue-add=contact-qr]") === null'), true);
    const qrTileKey = await page.evaluate('document.querySelector("[data-upload-target=contact-qr] .upload-tile").dataset.item');
    holdNextUpload = true;
    await click(`[data-queue-replace="contact-qr"][data-item="${qrTileKey}"]`);
    await setFiles('[data-file-replace="contact-qr"]', [contactQrFiles[1]]);
    await confirmCrops(1, { ratio: '1:1', label: '二维码换图' });
    const heldQr = await waitForHeldUpload(15000);
    checkEqual('二维码换图在途时保存禁用', await page.evaluate('document.querySelector("[data-action=save-contact]").disabled'), true);
    await page.call('Fetch.continueRequest', { requestId: heldQr.requestId });
    await waitFor('Boolean(document.querySelector("[data-upload-target=contact-qr] .upload-tile[data-state=done]")) && !document.querySelector("[data-action=save-contact]").disabled', 20000);
    checkEqual('二维码换图保持单瓦片', await page.evaluate('document.querySelectorAll("[data-upload-target=contact-qr] .upload-tile").length'), 1);
    await click('[data-queue-remove="contact-qr"]');
    await waitFor('document.querySelectorAll("[data-upload-target=contact-qr] .upload-tile").length === 0');
    await setFiles('[data-file-add="contact-qr"]', [contactQrFiles[2]]);
    await confirmCrops(1, { ratio: '1:1', label: '二维码最终上传' });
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
    check('新商家名片默认 showcase v2 双栏目 all 且栏目为 新款/热销 各 4 款',
      cardData.data?.showcase?.version === 2
      && JSON.stringify(cardData.data.showcase.columns) === JSON.stringify({ new: { mode: 'all', productIds: [] }, hot: { mode: 'all', productIds: [] } })
      && JSON.stringify(cardData.data?.tags) === JSON.stringify([
        { id: 'new', name: '新款', count: 4 }, { id: 'hot', name: '热销', count: 4 },
      ]), { showcase: cardData.data?.showcase, tags: cardData.data?.tags });
    const cardInfo = await page.evaluate(`(() => {
      const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, centerX: (r.left + r.right) / 2, centerY: (r.top + r.bottom) / 2 }; };
      const header = document.querySelector('.home-header');
      const heading = header?.querySelector('.merchant-name');
      const headingRange = heading ? (() => { const range = document.createRange(); range.selectNodeContents(heading); return rect(range); })() : null;
      const headingStyle = heading ? getComputedStyle(heading) : null;
      const accountBtn = document.querySelector('#app [data-action="card-account"]');
      const accountInner = accountBtn?.querySelector('.account-entry-inner');
      const accountIcon = accountInner?.querySelector('img');
      const innerStyle = accountInner ? getComputedStyle(accountInner) : null;
      const preview = document.querySelector('[data-card-poster-preview]');
      const previewStyle = preview ? getComputedStyle(preview) : null;
      const frame = document.querySelector('.card-poster-frame');
      return {
        rules: ['showcase', 'questionnaire', 'notifications'].map(key => Boolean(document.querySelector('#app [data-card-rule="' + key + '"]'))).concat(Boolean(document.querySelector('[data-card-access]'))),
        rulesText: document.querySelector('.card-rules')?.innerText || '',
        linkText: document.querySelector('[data-card-link]')?.textContent || '',
        linkHidden: document.querySelector('[data-card-link]')?.classList.contains('sr-only') || false,
        styles: [...document.querySelectorAll('[data-poster-style]')].map(node => [node.dataset.posterStyle, node.getAttribute('aria-pressed')]),
        accountCount: document.querySelectorAll('.card-account, [data-account-phone], [data-action="logout"]').length,
        hasOldAccountLabel: (document.querySelector('#app')?.innerText || '').includes('当前登录账号'),
        hasLogoutText: (document.querySelector('#app')?.innerText || '').includes('退出登录'),
        header: header ? { isHomeHeader: header.classList.contains('home-header'), hasPageTitle: Boolean(header.querySelector('.page-title')), headingTruncated: Boolean(heading && heading.scrollWidth > heading.clientWidth + 1), headingText: heading?.textContent.trim() || '', headingRect: rect(heading), headingRange, fontSize: headingStyle?.fontSize, fontWeight: headingStyle?.fontWeight } : null,
        account: accountBtn ? {
          exists: true, label: accountBtn.getAttribute('aria-label') || '', haspopup: accountBtn.getAttribute('aria-haspopup') || '',
          rect: rect(accountBtn), innerRect: rect(accountInner),
          innerStyle: innerStyle ? { backgroundColor: innerStyle.backgroundColor, borderTopWidth: innerStyle.borderTopWidth, borderTopColor: innerStyle.borderTopColor, borderTopLeftRadius: innerStyle.borderTopLeftRadius } : null,
          icon: accountIcon?.getAttribute('src') || '', iconRect: rect(accountIcon),
        } : { exists: false },
        previewPillCount: document.querySelectorAll('#app .preview-pill').length,
        preview: preview ? {
          naturalWidth: preview.naturalWidth, naturalHeight: preview.naturalHeight, complete: preview.complete,
          srcIsPng: preview.src.startsWith('data:image/png;base64,'), src: preview.src,
          rect: rect(preview), aspectRatio: previewStyle?.aspectRatio || '', objectFit: previewStyle?.objectFit || '',
        } : null,
        frameMinHeight: frame ? getComputedStyle(frame).minHeight : '',
        viewportWidth: innerWidth, viewportHeight: innerHeight,
        viewportCenterX: innerWidth / 2,
      };
    })()`);
    checkEqual('名片页规则仅对外展示与对外访问开关', cardInfo.rules, [true, false, false, true]);
    check('名片 Tab 规则不含访客问卷/留言通知入口', !cardInfo.rulesText.includes('访客问卷设置') && !cardInfo.rulesText.includes('留言通知'), cardInfo.rulesText);
    checkEqual('隐藏名片链接文本正确', cardInfo.linkText, `${base}/c/${slug}`);
    checkEqual('名片链接文本视觉隐藏（sr-only）', cardInfo.linkHidden, true);
    checkEqual('海报样式初始为极简封面', cardInfo.styles, [['minimal', 'true'], ['gallery', 'false'], ['single', 'false']]);
    check('名片页已移除底部账号/手机号/退出登录入口与死代码 UI', cardInfo.accountCount === 0 && cardInfo.hasOldAccountLabel === false && cardInfo.hasLogoutText === false, { accountCount: cardInfo.accountCount, hasOldAccountLabel: cardInfo.hasOldAccountLabel, hasLogoutText: cardInfo.hasLogoutText });
    check('名片页顶栏复用 home 品牌名居中样式且无页面大标题', cardInfo.header?.isHomeHeader === true && cardInfo.header.hasPageTitle === false && cardInfo.header.headingText === merchantName && cardInfo.header.fontSize === '20px' && cardInfo.header.fontWeight === '600' && Math.abs(cardInfo.header.headingRect?.centerX - cardInfo.viewportCenterX) <= 1 && (cardInfo.header.headingTruncated || Math.abs(cardInfo.header.headingRange?.centerX - cardInfo.viewportCenterX) <= 1), cardInfo.header);
    checkEqual('名片页顶栏为账号入口且无预览胶囊', { account: cardInfo.account?.exists, previewPillCount: cardInfo.previewPillCount }, { account: true, previewPillCount: 0 });
    checkEqual('名片顶栏账号按钮 aria 与 user 图标', { label: cardInfo.account?.label, haspopup: cardInfo.account?.haspopup, icon: (cardInfo.account?.icon || '').split('/').pop() }, { label: '当前账号', haspopup: 'dialog', icon: 'user.svg' });
    check('名片顶栏账号按钮 44×44 命中、内 32×32 圆、白底 1px 边框、user 图标 16px、右缘 20 垂直居中',
      cardInfo.account?.exists === true
      && Math.abs(cardInfo.account.rect.width - 44) <= 1 && Math.abs(cardInfo.account.rect.height - 44) <= 1
      && Math.abs(cardInfo.account.innerRect.width - 32) <= 0.5 && Math.abs(cardInfo.account.innerRect.height - 32) <= 0.5
      && cardInfo.account.innerStyle.backgroundColor === 'rgb(255, 255, 255)'
      && cardInfo.account.innerStyle.borderTopWidth === '1px' && cardInfo.account.innerStyle.borderTopColor === 'rgb(221, 225, 230)'
      && cardInfo.account.innerStyle.borderTopLeftRadius === '999px'
      && Math.abs(cardInfo.account.iconRect.width - 16) <= 0.5 && Math.abs(cardInfo.account.iconRect.height - 16) <= 0.5
      && Math.abs((cardInfo.viewportWidth - cardInfo.account.rect.right) - 20) <= 2
      && Math.abs(cardInfo.account.rect.centerY - 30) <= 1,
      cardInfo.account);
    check('名片页竖版海报微缩预览 180×288（5:8）且自然 750×1200 PNG',
      cardInfo.preview?.complete === true && cardInfo.preview.naturalWidth === 750 && cardInfo.preview.naturalHeight === 1200 && cardInfo.preview.srcIsPng === true
      && Math.abs(cardInfo.preview.rect.width - 180) <= 1 && Math.abs(cardInfo.preview.rect.height - 288) <= 1
      && Math.abs(cardInfo.preview.rect.width / cardInfo.preview.rect.height - 0.625) <= 0.01
      && cardInfo.preview.aspectRatio.replace(/\s+/g, '') === '5/8' && cardInfo.preview.objectFit === 'contain'
      && cardInfo.frameMinHeight === '288px',
      { preview: cardInfo.preview && { rect: cardInfo.preview.rect, natural: [cardInfo.preview.naturalWidth, cardInfo.preview.naturalHeight], aspectRatio: cardInfo.preview.aspectRatio, objectFit: cardInfo.preview.objectFit }, frameMinHeight: cardInfo.frameMinHeight });
    await shot('card-390');

    const styleSources = { minimal: await page.evaluate('document.querySelector("[data-card-poster-preview]").src') };
    await installPosterTextHook();
    await page.evaluate(`(() => {
      window.__cardStyleRefs = { shell: document.querySelector('.app-shell'), header: document.querySelector('.home-header'), nav: document.querySelector('.bottom-nav'), posterCard: document.querySelector('.card-poster-card'), frame: document.querySelector('.card-poster-frame'), styles: document.querySelector('.poster-styles'), buttons: [...document.querySelectorAll('[data-poster-style]')], openButton: document.querySelector('[data-action="card-poster-open"]') };
    })()`);
    const cardStyleSnapshot = () => page.evaluate(`(() => {
      const refs = window.__cardStyleRefs;
      const buttons = [...document.querySelectorAll('[data-poster-style]')];
      return {
        sameShell: document.querySelector('.app-shell') === refs.shell,
        sameHeader: document.querySelector('.home-header') === refs.header,
        sameNav: document.querySelector('.bottom-nav') === refs.nav,
        samePosterCard: document.querySelector('.card-poster-card') === refs.posterCard,
        sameFrame: document.querySelector('.card-poster-frame') === refs.frame,
        sameStyles: document.querySelector('.poster-styles') === refs.styles,
        sameButtons: buttons.length === refs.buttons.length && buttons.every((button, index) => button === refs.buttons[index]),
        sameOpenButton: document.querySelector('[data-action="card-poster-open"]') === refs.openButton,
        loading: Boolean(document.querySelector('#app .loading-state')),
        stylesDisabled: buttons.length > 0 && buttons.every(button => button.disabled),
        pressed: Object.fromEntries(buttons.map(button => [button.dataset.posterStyle, button.getAttribute('aria-pressed')])),
      };
    })()`);
    const firstProductName = (await mobileNode('/products?archived=0&page=1&limit=100')).data?.items?.[0]?.name || '';
    check('名片海报首款款式名可读取', Boolean(firstProductName), firstProductName);
    for (const style of ['gallery', 'single', 'minimal']) {
      await resetPosterTextLog();
      const previous = await page.evaluate('document.querySelector("[data-card-poster-preview]").src');
      const styleMark = await apiMark();
      await click(`[data-poster-style="${style}"]`);
      const styleMid = await cardStyleSnapshot();
      check(`切换样式 ${style} 生成中不重建卡片外壳/样式胶囊/海报按钮`, styleMid.sameShell && styleMid.sameHeader && styleMid.sameNav && styleMid.samePosterCard && styleMid.sameFrame && styleMid.sameStyles && styleMid.sameButtons && styleMid.sameOpenButton && styleMid.loading === false && (styleMid.pressed[style] === 'true' || styleMid.stylesDisabled === true), styleMid);
      await waitFor(`document.querySelector('[data-poster-style="${style}"]').getAttribute('aria-pressed') === "true" && (() => { const image = document.querySelector('[data-card-poster-preview]'); return Boolean(image && image.complete && image.naturalWidth === 750 && image.naturalHeight === 1200 && image.src && image.src !== ${JSON.stringify(previous)}); })()`, 25000);
      const styleAfter = await cardStyleSnapshot();
      check(`切换样式 ${style} 完成后仅局部更新海报帧且节点保持`, styleAfter.sameShell && styleAfter.sameHeader && styleAfter.sameNav && styleAfter.samePosterCard && styleAfter.sameFrame && styleAfter.sameStyles && styleAfter.sameButtons && styleAfter.sameOpenButton && styleAfter.loading === false, styleAfter);
      performanceMetrics.push({ case: 'card-style-switch', style, ...styleAfter });
      const styleCalls = (await callsSince(styleMark)).filter(call => call.path === '/api/mobile/card' && call.method === 'PUT');
      checkEqual(`切换样式 ${style} 发一次 PUT /card`, styleCalls.length, 1);
      checkEqual(`切换样式 ${style} PUT 体为 posterStyle`, styleCalls[0]?.body ? JSON.parse(styleCalls[0].body) : null, { posterStyle: style });
      checkEqual(`切换样式 ${style} 服务端持久化`, (await mobileNode('/card')).data?.posterStyle, style);
      const stylePixels = await page.evaluate(posterPixelScript('[data-card-poster-preview]', style));
      assertPosterPixels(`切换样式 ${style}`, stylePixels, style);
      const styleTexts = await readPosterTextLog();
      const styleBrandCount = styleTexts.split(brandName).length - 1;
      check(`切换样式 ${style} 海报品牌名仅出现一次`, styleBrandCount === 1, { styleTexts, styleBrandCount });
      check(`切换样式 ${style} 海报无旧文案/电话/微信/简介/SKU`, !/扫码查看名片|139\s*0000\s*2222|lin_studio|记录剪裁|SK-00|SKU|款号/.test(styleTexts), styleTexts);
      check(`切换样式 ${style} 海报英文副标大写 LIN STUDIO`, styleTexts.includes('LIN STUDIO'), styleTexts);
      if (style === 'gallery') {
        check('切换样式 gallery 海报页脚包含已保存地址', styleTexts.includes('杭州市西湖区验收路 1 号'), styleTexts);
        check('切换样式 gallery 海报不渲染款式名，仅地址', !styleTexts.includes(firstProductName) && !styleTexts.includes('挺括白衬衫'), styleTexts);
      } else if (style === 'single') {
        check('切换样式 single 海报含「单品推荐」眉标与首款款式名', styleTexts.includes('单品推荐') && styleTexts.includes(firstProductName), { styleTexts, firstProductName });
        check('切换样式 single 海报不渲染地址', !styleTexts.includes('验收路'), styleTexts);
      } else {
        check('切换样式 minimal 海报仅英文眉标与品牌名', !styleTexts.includes('验收路') && !styleTexts.includes(firstProductName) && !styleTexts.includes('挺括白衬衫') && !styleTexts.includes('单品推荐'), styleTexts);
      }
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
      const pixels = context.getImageData(558, 1008, 144, 144).data;
      let dark = 0, light = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        const sum = pixels[index] + pixels[index + 1] + pixels[index + 2];
        if (sum < 180) dark += 1; else if (sum > 690) light += 1;
      }
      const pixel = (x, y) => { const data = context.getImageData(x, y, 1, 1).data; return [data[0], data[1], data[2]]; };
      const dialog = document.querySelector('#dialog-root [role="dialog"]');
      const actions = dialog?.querySelector('.poster-modal-actions');
      const actionButtons = actions ? [...actions.querySelectorAll('button')] : [];
      const closeButton = actionButtons[0];
      const closeRect = closeButton?.getBoundingClientRect();
      const imageStyle = getComputedStyle(image);
      const preview = document.querySelector('[data-card-poster-preview]');
      return {
        width: image.naturalWidth, height: image.naturalHeight,
        isPng: image.src.startsWith('data:image/png;base64,'),
        sameAsPreview: Boolean(preview && preview.src === image.src),
        alt: image.alt || '',
        hint: dialog?.querySelector('.poster-hint')?.textContent || '',
        dialogText: dialog?.innerText || '',
        hasHead: Boolean(dialog?.querySelector('.dialog-head')),
        hasClose: Boolean(dialog?.querySelector('[data-dialog-close]')),
        downloadNodes: dialog?.querySelectorAll('#card-poster-download, [download], .poster-download, a[href^="data:image"]').length ?? -1,
        actionButtons: actionButtons.length,
        closeText: closeButton?.textContent.trim() || '',
        closeIcon: closeButton?.querySelector('img')?.getAttribute('src') || '',
        closeCenterDelta: closeRect ? Math.abs((closeRect.left + closeRect.right) / 2 - innerWidth / 2) : 999,
        closeHeight: closeRect?.height || 0,
        touchCallout: imageStyle.getPropertyValue('-webkit-touch-callout'),
        userSelect: imageStyle.userSelect || imageStyle.webkitUserSelect,
        gradientTop: pixel(374, 840), gradientBottom: pixel(374, 1199),
        dark, light, total: pixels.length / 4,
      };
    })()`);
    checkEqual('海报弹窗为 750×1200 PNG（5:8）', { width: posterStats.width, height: posterStats.height, isPng: posterStats.isPng }, { width: 750, height: 1200, isPng: true });
    checkEqual('海报弹窗与名片页微缩预览为同一 PNG dataURL', posterStats.sameAsPreview, true);
    checkIncludes('海报替代文本含品牌名', posterStats.alt, brandName);
    checkEqual('海报弹窗提示文案', posterStats.hint, '长按上方海报保存图片或直接转发');
    checkEqual('海报弹窗无下载按钮/链接/下载文案', { downloadNodes: posterStats.downloadNodes, hasDownloadText: posterStats.dialogText.includes('下载图片') || posterStats.dialogText.includes('下载海报') || posterStats.dialogText.includes('下载') }, { downloadNodes: 0, hasDownloadText: false });
    checkEqual('海报弹窗底部仅一个居中的 x 关闭按钮', { buttons: posterStats.actionButtons, text: posterStats.closeText, icon: posterStats.closeIcon.endsWith('/lucide/x.svg'), centered: posterStats.closeCenterDelta <= 1, height: posterStats.closeHeight >= 43 }, { buttons: 1, text: '关闭', icon: true, centered: true, height: true });
    checkEqual('海报弹窗无白色 dialog-head 且保留关闭入口', { hasHead: posterStats.hasHead, hasClose: posterStats.hasClose }, { hasHead: false, hasClose: true });
    check('海报不禁止长按保存/选择', posterStats.touchCallout !== 'none' && posterStats.userSelect !== 'none', `touchCallout=${posterStats.touchCallout} userSelect=${posterStats.userSelect}`);
    check('海报二维码区域黑白像素统计有效（minimal 558,1008,144,144）', posterStats.dark > 1200 && posterStats.light > 3000 && posterStats.dark + posterStats.light > posterStats.total * 0.4, `dark=${posterStats.dark} light=${posterStats.light}`);
    const modalGradientTop = posterStats.gradientTop.reduce((sum, value) => sum + value, 0);
    const modalGradientBottom = posterStats.gradientBottom.reduce((sum, value) => sum + value, 0);
    check('海报 minimal 底部渐变明显暗于上方', modalGradientBottom < modalGradientTop - 80, { top: modalGradientTop, bottom: modalGradientBottom });
    await shot('card-poster-modal-390');
    await click('#dialog-root [data-dialog-close]');
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")');
    checkEqual('关闭海报弹窗后焦点回到生成按钮', await page.evaluate('document.activeElement?.dataset?.action || ""'), 'card-poster-open');
    await click('[data-action="card-poster-open"]');
    await waitFor('Boolean(document.querySelector("#card-poster-image"))', 20000);
    await pressEscape();
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")');
    checkEqual('Escape 关闭海报弹窗并恢复焦点', await page.evaluate('document.activeElement?.dataset?.action || ""'), 'card-poster-open');
    await click('[data-action="card-poster-open"]');
    await waitFor('Boolean(document.querySelector("#card-poster-image")) && document.querySelector("#card-poster-image").complete && document.querySelector("#card-poster-image").naturalWidth === 750', 20000);
    await clickAt(4, 4);
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")');
    checkEqual('点击遮罩关闭海报弹窗并恢复焦点', await page.evaluate('document.activeElement?.dataset?.action || ""'), 'card-poster-open');
  });

  await runCase('对外展示、访客问卷、留言通知与对外访问设置', async () => {
    // Showcase drawer (v2): two global columns, category filter, tri-state select-all, no reset.
    await openRule('showcase', '对外展示设置');
    await waitFor('Boolean(document.querySelector("#dialog-root [role=dialog]")) && document.querySelectorAll("[data-showcase-column]").length === 2 && Boolean(document.querySelector("[data-showcase-summary]")) && document.querySelectorAll("[data-showcase-category]").length === 4');
    const showcaseCategories = (await mobileNode('/categories')).data?.items || [];
    const emptyShowcaseCategory = showcaseCategories.find(category => category.name === '礼服') || null;
    emptyShowcaseCategoryId = emptyShowcaseCategory?.id || '';
    check('对外展示分类为 上衣/礼服/裙装定制（配饰已删除）',
      showcaseCategories.length === 3
      && showcaseCategories.some(category => category.id === catA.id && category.name === '上衣')
      && showcaseCategories.some(category => category.id === catB.id && category.name === '裙装定制')
      && Boolean(emptyShowcaseCategoryId), showcaseCategories);
    const showcaseInitial = await page.evaluate(`(() => {
      const summary = document.querySelector('[data-showcase-summary]');
      return {
        text: summary.textContent.trim(), columns: summary.dataset.columns, products: summary.dataset.products,
        columnButtons: [...document.querySelectorAll('[data-showcase-column]')].map(button => ({ id: button.dataset.showcaseColumn, text: (button.querySelector('.showcase-column-inner')?.textContent || button.textContent).trim(), selected: button.getAttribute('aria-selected') })),
        categories: [...document.querySelectorAll('[data-showcase-category]')].map(button => ({ id: button.dataset.showcaseCategory, text: (button.querySelector('.showcase-category-inner')?.textContent || button.textContent).trim(), pressed: button.getAttribute('aria-pressed') })),
        resetCount: document.querySelectorAll('[data-showcase-reset]').length,
        legacyTagCount: document.querySelectorAll('[data-showcase-tag], [data-showcase-products]').length,
        allChecked: document.querySelector('[data-showcase-all]')?.getAttribute('aria-checked') || '',
        rows: [...document.querySelectorAll('[data-showcase-product]')].map(row => ({ key: row.dataset.showcaseProduct, checked: row.getAttribute('aria-checked'), state: row.querySelector('.showcase-row-state')?.textContent || '' })),
      };
    })()`);
    checkMatch('对外展示统计文案格式', showcaseInitial.text, /^已选展示 \d+ 款$/);
    checkEqual('对外展示底部统计为并集去重 2 栏目 4 款', { text: showcaseInitial.text, columns: showcaseInitial.columns, products: showcaseInitial.products }, { text: '已选展示 4 款', columns: '2', products: '4' });
    checkEqual('对外展示抽屉为 2 个全局栏目分段且默认新款选中/计数为 4',
      showcaseInitial.columnButtons,
      [{ id: 'new', text: '新款（4）', selected: 'true' }, { id: 'hot', text: '热销（4）', selected: 'false' }]);
    checkEqual('对外展示分类胶囊为 全部+3 个商家分类且默认全部',
      showcaseInitial.categories,
      [{ id: '', text: '全部', pressed: 'true' }, ...showcaseCategories.map(category => ({ id: category.id, text: category.name, pressed: 'false' }))]);
    checkEqual('对外展示抽屉无重置按钮与旧标签控件', { reset: showcaseInitial.resetCount, legacy: showcaseInitial.legacyTagCount }, { reset: 0, legacy: 0 });
    checkEqual('对外展示初始全选状态为 true 且 4 款全部展示中',
      { all: showcaseInitial.allChecked, rows: showcaseInitial.rows.length, checked: showcaseInitial.rows.every(row => row.checked === 'true' && row.state === '展示中') },
      { all: 'true', rows: 4, checked: true });

    // Category filter narrows rows without changing selection.
    await click(`[data-showcase-category="${catB.id}"]`);
    await waitFor(`document.querySelector('[data-showcase-category="${catB.id}"]')?.getAttribute("aria-pressed") === "true" && document.querySelectorAll("[data-showcase-product]").length === 1`);
    const catBView = await page.evaluate(`(() => ({
      rows: [...document.querySelectorAll('[data-showcase-product]')].map(row => row.dataset.showcaseProduct),
      all: document.querySelector('[data-showcase-all]')?.getAttribute('aria-checked'),
      summary: document.querySelector('[data-showcase-summary]')?.dataset.products,
    }))()`);
    checkEqual('分类筛选仅显示该分类上架款且不改底部并集统计', catBView, { rows: ['new:' + p2.id], all: 'true', summary: '4' });
    await click(`[data-showcase-category="${catA.id}"]`);
    await waitFor(`document.querySelector('[data-showcase-category="${catA.id}"]')?.getAttribute("aria-pressed") === "true" && document.querySelectorAll("[data-showcase-product]").length === 3`);
    checkEqual('上衣分类含 3 款上架款且全选仍为 true', await page.evaluate('({ rows: document.querySelectorAll("[data-showcase-product]").length, all: document.querySelector("[data-showcase-all]")?.getAttribute("aria-checked"), summary: document.querySelector("[data-showcase-summary]")?.dataset.products })'), { rows: 3, all: 'true', summary: '4' });
    await click(`[data-showcase-category="${emptyShowcaseCategoryId}"]`);
    await waitFor(`document.querySelector('[data-showcase-category="${emptyShowcaseCategoryId}"]')?.getAttribute("aria-pressed") === "true" && document.querySelectorAll("[data-showcase-product]").length === 0`);
    const catCView = await page.evaluate(`(() => ({
      hint: document.querySelector('[data-showcase-list] .hint')?.textContent.trim() || '',
      allDisabled: document.querySelector('[data-showcase-all]')?.disabled === true,
      all: document.querySelector('[data-showcase-all]')?.getAttribute('aria-checked'),
    }))()`);
    checkEqual('空分类显示提示且全选禁用为 false', catCView, { hint: '该分类暂无上架款式', allDisabled: true, all: 'false' });
    await click('[data-showcase-category=""]');
    await waitFor(`document.querySelector('[data-showcase-category=""]')?.getAttribute("aria-pressed") === "true" && document.querySelectorAll("[data-showcase-product]").length === 4`);

    // Single product toggle in new; union summary stays 4 because hot still selects all.
    const showcaseValue = await page.evaluate(`document.querySelector('[data-showcase-product="new:${p3.id}"]')?.dataset.showcaseProduct || ''`);
    check('对外展示抽屉含可勾选款式行且列前缀为 new/hot', showcaseValue === 'new:' + p3.id, showcaseValue);
    await click(`[data-showcase-product="new:${p3.id}"]`);
    await waitFor(`document.querySelector('[data-showcase-product="new:${p3.id}"]')?.getAttribute("aria-checked") === "false" && document.querySelector('[data-showcase-column="new"] .showcase-column-inner')?.textContent === "新款（3）"`);
    const singleToggle = await page.evaluate(`(() => {
      const row = document.querySelector('[data-showcase-product="new:${p3.id}"]');
      const all = document.querySelector('[data-showcase-all]');
      const summary = document.querySelector('[data-showcase-summary]');
      return {
        rowChecked: row?.getAttribute('aria-checked'),
        rowState: row?.querySelector('.showcase-row-state')?.textContent || '',
        rowStateShown: row?.querySelector('.showcase-row-state')?.classList.contains('is-shown') === true,
        newText: document.querySelector('[data-showcase-column="new"] .showcase-column-inner')?.textContent || '',
        hotText: document.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent || '',
        all: all?.getAttribute('aria-checked'),
        mixed: all?.querySelector('.checkbox-visual')?.classList.contains('is-mixed') === true,
        checkedVisual: all?.querySelector('.checkbox-visual')?.classList.contains('is-checked') === true,
        summary: summary?.dataset.products, summaryText: summary?.textContent.trim(),
      };
    })()`);
    checkEqual('单款取消展示：行状态 未展示、栏内计数-1、全选半选、并集仍 4（热销仍全选）',
      singleToggle,
      { rowChecked: 'false', rowState: '未展示', rowStateShown: false, newText: '新款（3）', hotText: '热销（4）', all: 'mixed', mixed: true, checkedVisual: false, summary: '4', summaryText: '已选展示 4 款' });

    // Hot column stays independently all-selected; hiding the same product there drops the union to 3.
    await click('[data-showcase-column="hot"]');
    await waitFor(`document.querySelector('[data-showcase-column="hot"]')?.getAttribute("aria-selected") === "true" && document.querySelector('[data-showcase-column="new"]')?.getAttribute("aria-selected") === "false" && Boolean(document.querySelector('[data-showcase-product^="hot:"]'))`);
    const hotView = await page.evaluate(`(() => ({
      rows: [...document.querySelectorAll('[data-showcase-product]')].map(row => ({ key: row.dataset.showcaseProduct, checked: row.getAttribute('aria-checked') })),
      all: document.querySelector('[data-showcase-all]')?.getAttribute('aria-checked'),
    }))()`);
    check('切换热销栏目显示独立全选状态（4 款全部勾选，不受新款取消影响）',
      hotView.rows.length === 4 && hotView.rows.every(row => row.key.startsWith('hot:') && row.checked === 'true') && hotView.all === 'true', hotView);
    await click(`[data-showcase-product="hot:${p3.id}"]`);
    await waitFor(`document.querySelector('[data-showcase-product="hot:${p3.id}"]')?.getAttribute("aria-checked") === "false" && document.querySelector('[data-showcase-summary]')?.dataset.products === '3'`);
    const bothHidden = await page.evaluate(`(() => ({
      rowState: document.querySelector('[data-showcase-product="hot:${p3.id}"]')?.querySelector('.showcase-row-state')?.textContent || '',
      hotText: document.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent || '',
      newText: document.querySelector('[data-showcase-column="new"] .showcase-column-inner')?.textContent || '',
      summary: document.querySelector('[data-showcase-summary]')?.dataset.products,
      summaryText: document.querySelector('[data-showcase-summary]')?.textContent.trim(),
      all: document.querySelector('[data-showcase-all]')?.getAttribute('aria-checked'),
    }))()`);
    checkEqual('两栏同时取消同款后并集去重统计降为 3', bothHidden, { rowState: '未展示', hotText: '热销（3）', newText: '新款（3）', summary: '3', summaryText: '已选展示 3 款', all: 'mixed' });

    // Tri-state select-all transitions in hot: mixed -> none, none -> all, all -> none (leaves hot empty for save).
    await click('[data-showcase-all]');
    await waitFor(`document.querySelector('[data-showcase-all]')?.getAttribute("aria-checked") === "false" && [...document.querySelectorAll("[data-showcase-product]")].every(row => row.getAttribute("aria-checked") === "false") && document.querySelector('[data-showcase-summary]')?.dataset.products === '3'`);
    const allNone = await page.evaluate(`(() => ({ hotText: document.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent || '', summary: document.querySelector('[data-showcase-summary]')?.dataset.products, all: document.querySelector('[data-showcase-all]')?.getAttribute('aria-checked'), checkedVisual: document.querySelector('[data-showcase-all] .checkbox-visual')?.classList.contains('is-checked') === true, mixedVisual: document.querySelector('[data-showcase-all] .checkbox-visual')?.classList.contains('is-mixed') === true }))()`);
    checkEqual('全选半选点击后清空热销栏，并集维持新款 3 款', allNone, { hotText: '热销（0）', summary: '3', all: 'false', checkedVisual: false, mixedVisual: false });
    await click('[data-showcase-all]');
    await waitFor(`document.querySelector('[data-showcase-all]')?.getAttribute("aria-checked") === "true" && [...document.querySelectorAll("[data-showcase-product]")].every(row => row.getAttribute("aria-checked") === "true") && document.querySelector('[data-showcase-summary]')?.dataset.products === '4'`);
    const allTrue = await page.evaluate(`(() => ({ hotText: document.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent || '', summary: document.querySelector('[data-showcase-summary]')?.dataset.products, summaryText: document.querySelector('[data-showcase-summary]')?.textContent.trim(), all: document.querySelector('[data-showcase-all]')?.getAttribute('aria-checked'), checkedVisual: document.querySelector('[data-showcase-all] .checkbox-visual')?.classList.contains('is-checked') === true, mixedVisual: document.querySelector('[data-showcase-all] .checkbox-visual')?.classList.contains('is-mixed') === true }))()`);
    checkEqual('全选未勾选点击后选中热销全部 4 款，并集恢复 4', allTrue, { hotText: '热销（4）', summary: '4', summaryText: '已选展示 4 款', all: 'true', checkedVisual: true, mixedVisual: false });
    await click('[data-showcase-all]');
    await waitFor(`document.querySelector('[data-showcase-all]')?.getAttribute("aria-checked") === "false" && document.querySelector('[data-showcase-summary]')?.dataset.products === '3'`);
    const finalColumns = await page.evaluate(`(() => ({ newText: document.querySelector('[data-showcase-column="new"] .showcase-column-inner')?.textContent || '', hotText: document.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent || '', summary: document.querySelector('[data-showcase-summary]')?.dataset.products, summaryColumns: document.querySelector('[data-showcase-summary]')?.dataset.columns || '', all: document.querySelector('[data-showcase-all]')?.getAttribute('aria-checked') }))()`);
    checkEqual('全选已勾选点击后清空热销栏并回到并集 3 款', finalColumns, { newText: '新款（3）', hotText: '热销（0）', summary: '3', summaryColumns: '2', all: 'false' });

    await shot('card-showcase-drawer-390');
    const showcaseMark = await apiMark();
    await click('[data-showcase-save]');
    await waitFor('!document.querySelector("#dialog-root [role=dialog]") && document.querySelector("#toast").textContent.includes("对外展示设置已保存")', 15000);
    const showcasePut = (await callsSince(showcaseMark)).find(call => call.path === '/api/mobile/card' && call.method === 'PUT');
    const showcaseBody = showcasePut?.body ? JSON.parse(showcasePut.body) : {};
    const savedColumns = showcaseBody.showcase?.columns || {};
    const expectedSavedIds = [p1.id, p2.id, createdProductId].sort();
    checkEqual('对外展示 PUT 保存 v2 双栏目 selected（新款 3 款不含 p3，热销空栏）',
      {
        version: showcaseBody.showcase?.version,
        newMode: savedColumns.new?.mode, hotMode: savedColumns.hot?.mode,
        newIds: [...(savedColumns.new?.productIds || [])].sort(),
        hotIds: [...(savedColumns.hot?.productIds || [])].sort(),
      },
      { version: 2, newMode: 'selected', hotMode: 'selected', newIds: expectedSavedIds, hotIds: [] });
    const showcaseRuleAfter = await page.evaluate(`(() => {
      const rule = document.querySelector('#app [data-card-rule="showcase"]');
      return { small: rule?.querySelector('small')?.textContent.trim() || '', summary: rule?.querySelector('[data-rule-summary]')?.textContent.trim() || '' };
    })()`);
    checkEqual('对外展示保存后名片规则副标题更新为 2 个栏目 · 共展示 3 款', showcaseRuleAfter, { small: '2 个栏目 · 共展示 3 款', summary: '3 款' });
    const cardAfterShowcase = await mobileNode('/card');
    const savedShowcase = cardAfterShowcase.data?.showcase;
    check('对外展示服务端已保存 v2 双栏目 selected（新款排除所选单款，热销空栏）',
      cardAfterShowcase.status === 200 && savedShowcase?.version === 2
      && savedShowcase?.columns?.new?.mode === 'selected' && [...(savedShowcase.columns.new.productIds || [])].sort().join(',') === expectedSavedIds.join(',')
      && savedShowcase?.columns?.hot?.mode === 'selected' && (savedShowcase.columns.hot.productIds || []).length === 0
      && Array.isArray(cardAfterShowcase.data?.tags) && cardAfterShowcase.data.tags.map(tag => tag.name).join(',') === '新款,热销', savedShowcase);
    const visitorProductsForNew = await visitorNode('/api/visitor/cards/' + slug + '/products?tagId=new');
    const visitorProductsForHot = await visitorNode('/api/visitor/cards/' + slug + '/products?tagId=hot');
    checkEqual('访客新款/热销接口返回 200', { new: visitorProductsForNew.status, hot: visitorProductsForHot.status }, { new: 200, hot: 200 });
    check('访客新款隐藏所选单款共 3 款，热销为空栏',
      !visitorProductsForNew.data?.items?.some(item => item.id === p3.id) && visitorProductsForNew.data?.total === 3
      && Array.isArray(visitorProductsForHot.data?.items) && visitorProductsForHot.data.items.length === 0 && visitorProductsForHot.data?.total === 0,
      { newTotal: visitorProductsForNew.data?.total, hotTotal: visitorProductsForHot.data?.total });
    const overviewAfterShowcase = await visitorNode('/api/visitor/cards/' + slug + '/overview');
    check('访客 overview 接口可用且返回两栏目 3/0 计数',
      overviewAfterShowcase.status === 200 && overviewAfterShowcase.data?.tags?.length === 2
      && overviewAfterShowcase.data.tags.map(tag => ({ id: tag.id, name: tag.name, count: tag.count })).every((tag, index) => index === 0 ? (tag.id === 'new' && tag.name === '新款' && tag.count === 3) : (tag.id === 'hot' && tag.name === '热销' && tag.count === 0)),
      overviewAfterShowcase.data?.tags);

    // Questionnaire & notification drawers now live under the contact tab.
    await click('[data-nav="contact"]');
    await waitFor('Boolean(document.querySelector("[data-contact-preview]")) && Boolean(document.querySelector(".contact-rules")) && !document.querySelector(".loading-state")', 15000);

    // Questionnaire drawer.
    await openRule('questionnaire', '访客问卷设置');
    await waitFor('document.querySelectorAll("[data-questionnaire-row]").length === 3');
    checkEqual('问卷总开关默认开启', await page.evaluate('document.querySelector("[data-questionnaire-enabled]").getAttribute("aria-checked")'), 'true');
    checkIncludes('问卷抽屉显示最多 6 项提示', await page.evaluate('document.querySelector("#dialog-root [role=dialog]").innerText'), '最多可添加 6 项');
    const removedQuestionnaireCopy = ['开启后，访客需填写问卷才可查看联系方式。', '访客无需填写，直接查看联系方式。'];
    const questionnaireOpenText = await page.evaluate('document.querySelector("#dialog-root [role=dialog]").innerText');
    check('问卷抽屉开启态不出现已删开启/关闭说明文案', removedQuestionnaireCopy.every(text => !questionnaireOpenText.includes(text)), questionnaireOpenText.slice(0, 200));
    await click('[data-questionnaire-enabled]');
    await waitFor('document.querySelector("[data-questionnaire-enabled]").getAttribute("aria-checked") === "false"');
    const questionnaireOffText = await page.evaluate('document.querySelector("#dialog-root [role=dialog]").innerText');
    check('问卷抽屉关闭态不出现已删开启/关闭说明文案', removedQuestionnaireCopy.every(text => !questionnaireOffText.includes(text)), questionnaireOffText.slice(0, 200));
    await click('[data-questionnaire-enabled]');
    await waitFor('document.querySelector("[data-questionnaire-enabled]").getAttribute("aria-checked") === "true"');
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
    checkEqual('问卷保存后联系页规则即时显示已开启', await page.evaluate('document.querySelector(\'.contact-rules [data-card-rule="questionnaire"] .rule-right\')?.innerText.trim() || ""'), '已开启');

    // Notification drawer (WeCom only, fake transport; accordion default collapsed).
    await openRule('notifications', '留言通知');
    await waitFor('Boolean(document.querySelector("[data-notification-status-chip]")) && !document.querySelector("[data-notification-save]").disabled', 15000);
    const notifyCollapsed = await page.evaluate(`(() => {
      const dialog = document.querySelector('#dialog-root [role=dialog]');
      const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, centerX: (r.left + r.right) / 2, centerY: (r.top + r.bottom) / 2 }; };
      const read = key => {
        const trigger = dialog.querySelector('[data-notification-accordion="' + key + '"]');
        const panel = dialog.querySelector('[data-notification-panel="' + key + '"]');
        return { expanded: trigger?.getAttribute('aria-expanded') ?? null, controls: trigger?.getAttribute('aria-controls') ?? '', panelId: panel?.id ?? '', open: panel?.dataset.open ?? '', inert: panel ? panel.hasAttribute('inert') : null, ariaHidden: panel?.getAttribute('aria-hidden') ?? null, height: panel ? rect(panel).height : null, transitionDuration: panel ? getComputedStyle(panel).transitionDuration : '', triggerHeight: trigger ? rect(trigger).height : 0 };
      };
      const chip = dialog.querySelector('[data-notification-status-chip]');
      const pre = dialog.querySelector('[data-notification-example] pre');
      const group = dialog.querySelector('[data-notification-group]');
      window.__notifyDialog = dialog;
      window.__notifyChip = chip;
      window.__notifyNotice = dialog.querySelector('[data-notification-notice]');
      const clippedByPanel = el => { const panel = el?.closest('[data-notification-panel]'); return Boolean(panel) && rect(panel).height <= 1 && !el.closest('[hidden]'); };
      return {
        bind: read('bind'), example: read('example'),
        chipText: chip?.textContent.trim() || '', chipVisible: Boolean(chip) && rect(chip).width > 1 && rect(chip).height > 1 && !chip.closest('[hidden]'),
        bindTitle: dialog.querySelector('[data-notification-bind-section] .panel-title')?.textContent.trim() || '',
        exampleTitle: dialog.querySelector('[data-notification-example] h3')?.textContent.trim() || '',
        preClipped: clippedByPanel(pre), groupClipped: clippedByPanel(group),
        dialogCount: document.querySelectorAll('#dialog-root [role="dialog"]').length,
      };
    })()`);
    checkEqual('通知手风琴默认折叠 bind', { expanded: notifyCollapsed.bind.expanded, open: notifyCollapsed.bind.open, inert: notifyCollapsed.bind.inert, ariaHidden: notifyCollapsed.bind.ariaHidden, controls: notifyCollapsed.bind.controls, panelId: notifyCollapsed.bind.panelId }, { expanded: 'false', open: 'false', inert: true, ariaHidden: 'true', controls: 'notification-bind-panel', panelId: 'notification-bind-panel' });
    checkEqual('通知手风琴默认折叠 example', { expanded: notifyCollapsed.example.expanded, open: notifyCollapsed.example.open, inert: notifyCollapsed.example.inert, ariaHidden: notifyCollapsed.example.ariaHidden, controls: notifyCollapsed.example.controls, panelId: notifyCollapsed.example.panelId }, { expanded: 'false', open: 'false', inert: true, ariaHidden: 'true', controls: 'notification-example-panel', panelId: 'notification-example-panel' });
    check('默认折叠时绑定/示例面板高度 0 且字段与示例被裁切不可见', notifyCollapsed.bind.height <= 1 && notifyCollapsed.example.height <= 1 && notifyCollapsed.preClipped === true && notifyCollapsed.groupClipped === true && notifyCollapsed.dialogCount === 1, notifyCollapsed);
    checkIncludes('折叠面板使用 0.22s 过渡', notifyCollapsed.bind.transitionDuration, '0.22s');
    checkIncludes('折叠面板使用 0.22s 过渡（example）', notifyCollapsed.example.transitionDuration, '0.22s');
    check('默认折叠时绑定标题与状态胶囊仍可见且手风琴热区 >= 43px', notifyCollapsed.bindTitle === '绑定企业微信群' && notifyCollapsed.exampleTitle === '通知示例' && notifyCollapsed.chipText === '未绑定企业微信群' && notifyCollapsed.chipVisible === true && notifyCollapsed.bind.triggerHeight >= 43 && notifyCollapsed.example.triggerHeight >= 43, notifyCollapsed);

    await click('[data-notification-accordion="bind"]');
    await waitFor('document.querySelector("[data-notification-accordion=bind]").getAttribute("aria-expanded") === "true" && document.querySelector("[data-notification-panel=bind]").getBoundingClientRect().height > 20', 5000);
    await pendingWait(280);
    const notifyBindOpen = await page.evaluate(`(() => {
      const dialog = document.querySelector('#dialog-root [role=dialog]');
      const trigger = dialog.querySelector('[data-notification-accordion="bind"]');
      const panel = dialog.querySelector('[data-notification-panel="bind"]');
      const examplePanel = dialog.querySelector('[data-notification-panel="example"]');
      return { sameDialog: dialog === window.__notifyDialog, expanded: trigger.getAttribute('aria-expanded'), open: panel.dataset.open, inert: panel.hasAttribute('inert'), ariaHidden: panel.getAttribute('aria-hidden'), height: panel.getBoundingClientRect().height, exampleHeight: examplePanel.getBoundingClientRect().height, groupVisible: dialog.querySelector('[data-notification-group]').getBoundingClientRect().width > 1 };
    })()`);
    check('点击 bind 标题展开绑定面板且不重建 dialog/示例保持折叠', notifyBindOpen.sameDialog && notifyBindOpen.expanded === 'true' && notifyBindOpen.open === 'true' && notifyBindOpen.inert === false && notifyBindOpen.ariaHidden === null && notifyBindOpen.height > 30 && notifyBindOpen.exampleHeight <= 1 && notifyBindOpen.groupVisible === true, notifyBindOpen);

    await click('[data-notification-accordion="example"]');
    await waitFor('document.querySelector("[data-notification-accordion=example]").getAttribute("aria-expanded") === "true" && document.querySelector("[data-notification-panel=example]").getBoundingClientRect().height > 20', 5000);
    await pendingWait(280);
    const notifyExampleOpen = await page.evaluate(`(() => {
      const dialog = document.querySelector('#dialog-root [role=dialog]');
      const examplePanel = dialog.querySelector('[data-notification-panel="example"]');
      return { sameDialog: dialog === window.__notifyDialog, expanded: dialog.querySelector('[data-notification-accordion="example"]').getAttribute('aria-expanded'), open: examplePanel.dataset.open, inert: examplePanel.hasAttribute('inert'), ariaHidden: examplePanel.getAttribute('aria-hidden'), height: examplePanel.getBoundingClientRect().height };
    })()`);
    check('点击 example 标题展开示例面板且不重建 dialog', notifyExampleOpen.sameDialog && notifyExampleOpen.expanded === 'true' && notifyExampleOpen.open === 'true' && notifyExampleOpen.inert === false && notifyExampleOpen.ariaHidden === null && notifyExampleOpen.height > 30, notifyExampleOpen);

    const notifyInitial = await page.evaluate(`(() => {
      const root = document.querySelector('#dialog-root [role=dialog]');
      const chip = document.querySelector('[data-notification-status-chip]');
      const head = chip?.closest('.panel-card-head');
      const title = head?.querySelector('.panel-title');
      const chevron = head?.querySelector('.accordion-chevron');
      const r = el => { if (!el) return null; const box = el.getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height, centerX: (box.left + box.right) / 2, centerY: (box.top + box.bottom) / 2 }; };
      return {
        text: root.innerText,
        status: chip?.textContent || '',
        example: document.querySelector('[data-notification-example]')?.innerText || '',
        guide: Boolean(root.querySelector('.notify-guide')),
        statusLine: Boolean(root.querySelector('.notify-status-line')),
        chipHead: chip && head ? {
          title: title?.textContent.trim() || '', sameHead: chip.parentElement === head,
          chipRect: r(chip), headRect: r(head), titleRect: r(title), chevronRect: r(chevron), hasChevron: Boolean(chevron?.querySelector('img')),
        } : null,
      };
    })()`);
    checkIncludes('留言通知文案包含企业微信群机器人 Webhook', notifyInitial.text, '企业微信群');
    checkIncludes('留言通知文案包含 Webhook', notifyInitial.text, 'Webhook');
    checkNotIncludes('留言通知不含普通微信群文案', notifyInitial.text, '普通微信群');
    checkNotIncludes('留言通知不含个人微信文案', notifyInitial.text, '个人微信');
    check('留言通知抽屉不含已删推送说明/尚未绑定/最近测试/如何获取 guide/首次绑定提示', !notifyInitial.text.includes('访客提交留言后，实时推送到已绑定的企微群') && !notifyInitial.text.includes('尚未绑定企业微信群') && !notifyInitial.text.includes('最近测试：尚未测试') && !notifyInitial.text.includes('如何获取？') && !notifyInitial.text.includes('首次绑定需填写群名称与 Webhook 地址。') && notifyInitial.guide === false && notifyInitial.statusLine === false, notifyInitial.text.slice(0, 260));
    checkEqual('通知未绑定 chip 与绑定标题在同一 panel-card-head', { title: notifyInitial.chipHead?.title, sameHead: notifyInitial.chipHead?.sameHead }, { title: '绑定企业微信群', sameHead: true });
    check('绑定标题行含标题/状态胶囊/chevron，胶囊在标题右侧且 chevron 最右', notifyInitial.chipHead && notifyInitial.chipHead.hasChevron === true && notifyInitial.chipHead.chipRect.left >= notifyInitial.chipHead.titleRect.right && notifyInitial.chipHead.chipRect.right <= notifyInitial.chipHead.chevronRect.left + 0.5 && notifyInitial.chipHead.chevronRect.right <= notifyInitial.chipHead.headRect.right + 0.5 && Math.abs(notifyInitial.chipHead.chevronRect.right - notifyInitial.chipHead.headRect.right) <= 1 && notifyInitial.chipHead.chipRect.top >= notifyInitial.chipHead.headRect.top - 0.5 && notifyInitial.chipHead.chipRect.bottom <= notifyInitial.chipHead.headRect.bottom + 0.5 && Math.abs(notifyInitial.chipHead.chipRect.centerY - notifyInitial.chipHead.titleRect.centerY) <= 2, notifyInitial.chipHead);
    checkIncludes('通知示例包含标题与问卷字段', notifyInitial.example, '名片工具 · 新留言');
    checkIncludes('通知示例包含新增问题字段', notifyInitial.example, '门店名称');
    checkEqual('通知初始状态为未绑定企业微信群', notifyInitial.status, '未绑定企业微信群');

    let notifyAdjusted = false;
    const measureNotifyBody = () => page.evaluate("(() => { const body = document.querySelector('#dialog-root .dialog-body'); return { max: Math.max(0, body.scrollHeight - body.clientHeight), top: body.scrollTop }; })()");
    let notifyGeometry = await measureNotifyBody();
    if (notifyGeometry.max === 0) {
      await setViewport(390, 560, true);
      await pendingWait(160);
      notifyAdjusted = true;
      notifyGeometry = await measureNotifyBody();
    }
    const notifyTopSet = await page.evaluate("(() => { const body = document.querySelector('#dialog-root .dialog-body'); const max = Math.max(0, body.scrollHeight - body.clientHeight); body.scrollTop = Math.min(40, max); const group = document.querySelector('[data-notification-group]'); group?.focus(); return { top: body.scrollTop, max, expandedBind: document.querySelector('[data-notification-accordion=bind]').getAttribute('aria-expanded'), expandedExample: document.querySelector('[data-notification-accordion=example]').getAttribute('aria-expanded') }; })()");
    check('双面板展开后 dialog-body 可滚动并设置 scrollTop', notifyTopSet.max > 0 && notifyTopSet.top > 0 && notifyTopSet.expandedBind === 'true' && notifyTopSet.expandedExample === 'true', { notifyGeometry, notifyTopSet });
    const notifyTop = notifyTopSet.top;
    const notifyStable = () => page.evaluate(`(() => {
      const dialog = document.querySelector('#dialog-root [role=dialog]');
      const body = dialog?.querySelector('.dialog-body');
      const group = dialog.querySelector('[data-notification-group]');
      const webhook = dialog.querySelector('[data-notification-webhook]');
      const active = document.activeElement;
      const error = dialog.querySelector('[data-panel-error]');
      return {
        sameDialog: dialog === window.__notifyDialog,
        sameChip: dialog.querySelector('[data-notification-status-chip]') === window.__notifyChip,
        sameNotice: dialog.querySelector('[data-notification-notice]') === window.__notifyNotice,
        top: body?.scrollTop ?? -1,
        bindExpanded: dialog.querySelector('[data-notification-accordion="bind"]').getAttribute('aria-expanded'),
        exampleExpanded: dialog.querySelector('[data-notification-accordion="example"]').getAttribute('aria-expanded'),
        groupValue: group?.value ?? null, webhookValue: webhook?.value ?? null,
        activeIsGroup: active === group, activeIsWebhook: active === webhook,
        errorHidden: error ? error.hidden : null, errorText: error?.textContent.trim() || '',
        status: dialog.querySelector('[data-notification-status-chip]')?.textContent.trim() || '',
        notice: dialog.querySelector('[data-notification-notice]')?.textContent || '',
      };
    })()`);

    await click('[data-notification-test]');
    await waitFor('Boolean(document.querySelector("[data-panel-error]")) && !document.querySelector("[data-panel-error]").hidden && document.querySelector("[data-panel-error]").textContent.includes("请先保存企业微信群绑定")');
    let notifyState = await notifyStable();
    check('未绑定测试失败仅局部提示并聚焦 Webhook，不重建 dialog/保持 scrollTop/展开态', notifyState.sameDialog && notifyState.sameChip && notifyState.sameNotice && notifyState.bindExpanded === 'true' && notifyState.exampleExpanded === 'true' && notifyState.errorHidden === false && notifyState.errorText.includes('请先保存企业微信群绑定') && notifyState.activeIsWebhook === true && notifyState.top === notifyTop, notifyState);
    checkEqual('未绑定时发送测试不调用企微', wecomFetches.length, 0);

    await fill('[data-notification-group]', '合成客服群');
    await fill('[data-notification-webhook]', 'https://example.com/not-wecom');
    await click('[data-notification-save]');
    await waitFor('Boolean(document.querySelector("[data-panel-error]")) && !document.querySelector("[data-panel-error]").hidden && document.querySelector("[data-panel-error]").textContent.includes("Webhook")', 10000);
    notifyState = await notifyStable();
    checkEqual('非法 Webhook 地址保留群名输入', notifyState.groupValue, '合成客服群');
    checkEqual('非法 Webhook 地址保留输入且不调用企微', notifyState.webhookValue, 'https://example.com/not-wecom');
    checkEqual('非法 Webhook 未触发 fake WeCom', wecomFetches.length, 0);
    check('非法 Webhook 保存失败不重建 dialog/保留展开态与 scrollTop/自动聚焦 Webhook', notifyState.sameDialog && notifyState.sameChip && notifyState.sameNotice && notifyState.bindExpanded === 'true' && notifyState.exampleExpanded === 'true' && notifyState.activeIsWebhook === true && notifyState.top === notifyTop && notifyState.errorText.includes('Webhook'), notifyState);

    await fill('[data-notification-webhook]', SYNTHETIC_WEBHOOK);
    await page.evaluate("document.querySelector('[data-notification-group]')?.focus()");
    await click('[data-notification-save]');
    await waitFor('document.querySelector("[data-notification-status-chip]").textContent === "待测试" && document.querySelector("[data-notification-webhook]").value === ""', 10000);
    notifyState = await notifyStable();
    const notifyBound = await mobileNode('/notifications');
    check('通知绑定保存后服务端为 wecom 且未开启', notifyBound.data?.mode === 'wecom' && notifyBound.data?.enabled === false && Boolean(notifyBound.data?.revision) && notifyBound.data?.groupName === '合成客服群', 'bound');
    checkIncludes('绑定后提示已绑定不回显原地址', await page.evaluate('document.querySelector("#dialog-root [role=dialog]").innerText'), '已绑定，如需更换请粘贴新的 Webhook 地址');
    check('绑定保存成功后不重建 dialog/保持展开态/输入值/焦点/scrollTop，仅局部更新胶囊与提示', notifyState.sameDialog && notifyState.sameChip && notifyState.sameNotice && notifyState.bindExpanded === 'true' && notifyState.exampleExpanded === 'true' && notifyState.groupValue === '合成客服群' && notifyState.webhookValue === '' && notifyState.activeIsGroup === true && notifyState.top === notifyTop && notifyState.status === '待测试', notifyState);

    await click('[data-notification-enabled]');
    await waitFor('document.querySelector("[data-notification-enabled]").getAttribute("aria-checked") === "true"');
    await click('[data-notification-save]');
    await waitFor('Boolean(document.querySelector("[data-panel-error]")) && !document.querySelector("[data-panel-error]").hidden && document.querySelector("[data-panel-error]").textContent.includes("请先发送测试消息")', 10000);
    notifyState = await notifyStable();
    checkEqual('未测试开启被阻止并复位开关', await page.evaluate('document.querySelector("[data-notification-enabled]").getAttribute("aria-checked")'), 'false');
    checkEqual('未测试开启未调用 fake WeCom', wecomFetches.length, 0);
    checkEqual('未测试开启服务端 enabled 仍为 false', (await mobileNode('/notifications')).data?.enabled, false);
    check('未测试开启失败不重建 dialog/保持展开态、群名与 scrollTop 并聚焦 Webhook', notifyState.sameDialog && notifyState.sameChip && notifyState.sameNotice && notifyState.bindExpanded === 'true' && notifyState.groupValue === '合成客服群' && notifyState.top === notifyTop && notifyState.activeIsWebhook === true && notifyState.errorText.includes('请先发送测试消息'), notifyState);

    await click('[data-notification-test]');
    await waitFor('document.querySelector("[data-notification-status-chip]").textContent === "已验证" && document.querySelector("[data-notification-notice]")?.textContent.includes("测试消息已发送")', 15000);
    notifyState = await notifyStable();
    checkEqual('发送测试触发 fake WeCom 恰好 1 次', wecomFetches.length, 1);
    checkEqual('fake WeCom 调用方法与端点/消息正确', {
      method: wecomFetches[0]?.method,
      endpoint: wecomFetches[0]?.url?.startsWith('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key='),
      msgtype: wecomFetches[0]?.body?.msgtype,
      testText: Boolean(wecomFetches[0]?.body?.text?.content?.includes('名片工具 · 群通知测试')),
      groupText: Boolean(wecomFetches[0]?.body?.text?.content?.includes('合成客服群')),
    }, { method: 'POST', endpoint: true, msgtype: 'text', testText: true, groupText: true });
    check('测试成功后不重建 dialog/保持展开态与群名/胶囊与 notice 局部更新/scrollTop 保持', notifyState.sameDialog && notifyState.sameChip && notifyState.sameNotice && notifyState.bindExpanded === 'true' && notifyState.exampleExpanded === 'true' && notifyState.groupValue === '合成客服群' && notifyState.top === notifyTop && notifyState.status === '已验证' && notifyState.notice.includes('测试消息已发送'), notifyState);
    performanceMetrics.push({ case: 'notification-dialog', dialogSame: notifyState.sameDialog, chipSame: notifyState.sameChip, noticeSame: notifyState.sameNotice, scrollTop: notifyTop, maxScroll: notifyTopSet.max, viewportHeightUsed: notifyAdjusted ? 560 : 844, fakeWecomCalls: wecomFetches.length });

    if (notifyAdjusted) {
      await setViewport(390, 844, true);
      await pendingWait(160);
    }
    await shot('card-notification-drawer-390');
    await click('[data-notification-enabled]');
    await waitFor('document.querySelector("[data-notification-enabled]").getAttribute("aria-checked") === "true"');
    await page.evaluate("document.querySelector('[data-notification-group]')?.focus()");
    const notifySaveMark = await apiMark();
    await click('[data-notification-save]');
    await waitFor('document.querySelector("[data-notification-notice]")?.textContent.includes("已开启留言通知")', 10000);
    notifyState = await notifyStable();
    const notifyPut = (await callsSince(notifySaveMark)).find(call => call.path === '/api/mobile/notifications' && call.method === 'PUT');
    const notifyBody = notifyPut?.body ? JSON.parse(notifyPut.body) : {};
    checkEqual('开启通知 PUT 体字段与值正确',
      { keys: Object.keys(notifyBody).sort(), mode: notifyBody.mode, enabled: notifyBody.enabled, groupName: notifyBody.groupName },
      { keys: ['enabled', 'groupName', 'mode', 'revision'], mode: 'wecom', enabled: true, groupName: '合成客服群' });
    const notifyAfter = (await mobileNode('/notifications')).data;
    check('通知服务端已开启且已验证', notifyAfter?.enabled === true && notifyAfter?.status === 'verified' && notifyAfter?.lastTestResult === 'succeeded', 'enabled+verified');
    checkEqual('开启通知后 fake WeCom 总调用仍为 1 次', wecomFetches.length, 1);
    check('开启保存成功不重建 dialog/保持展开态与输入焦点，局部更新胶囊与 notice', notifyState.sameDialog && notifyState.sameChip && notifyState.sameNotice && notifyState.bindExpanded === 'true' && notifyState.exampleExpanded === 'true' && notifyState.groupValue === '合成客服群' && notifyState.activeIsGroup === true && notifyState.notice.includes('已开启留言通知'), notifyState);
    await closeDialog();
    checkIncludes('关闭通知抽屉后联系页规则卡显示已绑定', await page.evaluate('document.querySelector(\'.contact-rules [data-card-rule="notifications"]\').innerText'), '已绑定');
    checkEqual('通知保存/测试后联系页规则即时显示已绑定', await page.evaluate('document.querySelector(\'.contact-rules [data-card-rule="notifications"] .rule-right\')?.innerText.trim() || ""'), '已绑定');

    // Access switch immediate effect + reload persistence.
    await click('[data-nav="card"]');
    await waitFor('Boolean(document.querySelector("[data-card-poster-preview]")) && document.querySelector("[data-card-poster-preview]").complete && document.querySelector("[data-card-poster-preview]").naturalWidth === 750 && Boolean(document.querySelector("[data-card-access]"))', 25000);
    await click('[data-card-access]');
    await waitFor('document.querySelector("[data-card-access]").getAttribute("aria-checked") === "false" && document.querySelector("#toast").textContent.includes("已暂停访客访问") && !document.querySelector("[data-card-access]").disabled', 10000);
    checkEqual('暂停访问后访客 overview 404', (await visitorNode('/api/visitor/cards/' + slug + '/overview')).status, 404);
    const pausedOverview = await visitorNode('/api/visitor/cards/' + slug + '/overview');
    checkEqual('暂停访问错误码 visitor_card_not_found', pausedOverview.data?.error?.code, 'visitor_card_not_found');
    await page.navigate(base + '/m/');
    await waitFor('Boolean(document.querySelector("[data-action=new-product]")) && !document.querySelector(".loading-state")', 15000);
    await click('[data-nav="card"]');
    await waitFor('Boolean(document.querySelector("[data-card-poster-preview]")) && document.querySelector("[data-card-poster-preview]").complete && document.querySelector("[data-card-poster-preview]").naturalWidth === 750 && Boolean(document.querySelector("[data-card-access]"))', 25000);
    checkEqual('刷新后名片对外访问开关保持关闭', await page.evaluate('document.querySelector("[data-card-access]").getAttribute("aria-checked")'), 'false');
    await click('[data-nav="contact"]');
    await waitFor('Boolean(document.querySelector("[data-contact-preview]")) && Boolean(document.querySelector(".contact-rules")) && !document.querySelector(".loading-state")', 15000);
    checkEqual('刷新后联系页规则卡仍显示留言通知已绑定', await page.evaluate('document.querySelector(\'.contact-rules [data-card-rule="notifications"] .rule-right\')?.innerText.trim() || ""'), '已绑定');
    checkEqual('刷新后联系页规则卡仍显示问卷已开启', await page.evaluate('document.querySelector(\'.contact-rules [data-card-rule="questionnaire"] .rule-right\')?.innerText.trim() || ""'), '已开启');
    checkEqual('刷新后访客 overview 仍 404', (await visitorNode('/api/visitor/cards/' + slug + '/overview')).status, 404);
    await click('[data-nav="card"]');
    await waitFor('Boolean(document.querySelector("[data-card-poster-preview]")) && document.querySelector("[data-card-poster-preview]").complete && document.querySelector("[data-card-poster-preview]").naturalWidth === 750 && Boolean(document.querySelector("[data-card-access]"))', 25000);
    await click('[data-card-access]');
    await waitFor('document.querySelector("[data-card-access]").getAttribute("aria-checked") === "true" && document.querySelector("#toast").textContent.includes("已恢复访客访问") && !document.querySelector("[data-card-access]").disabled', 10000);
    checkEqual('恢复访问后访客 overview 200', (await visitorNode('/api/visitor/cards/' + slug + '/overview')).status, 200);
  });

  await runCase('访客预览前三 Tab 打开与关闭', async () => {
    const tabs = [
      ['products', 'products'],
      ['home', 'home'],
      ['contact', 'contact'],
    ];
    for (const [tab, expectedScreen] of tabs) {
      await click(`[data-nav="${tab}"]`);
      if (tab === 'products') await waitFor('document.querySelectorAll(".product-card").length > 0 && !document.querySelector(".loading-state")', 15000);
      else if (tab === 'home') await waitFor('document.querySelectorAll("[data-module-card]").length === 6 && !document.querySelector(".loading-state")', 15000);
      else await waitFor('Boolean(document.querySelector("[data-contact-preview]")) && !document.querySelector(".loading-state")', 15000);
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
          heroIntroNodes: root.querySelectorAll('.vp-hero-description, .hero-intro').length,
          contactPage: Boolean(root.querySelector('.vp-contact-page')),
          products: root.querySelectorAll('.vp-product').length,
          columns: [...root.querySelectorAll('[data-vp-column]')].map(button => ({ id: button.dataset.vpColumn, name: button.textContent.trim(), pressed: button.getAttribute('aria-pressed') })),
          legacyFilters: root.querySelectorAll('[data-vp-category]').length,
          emptyText: root.querySelector('.vp-empty')?.textContent.trim() || '',
          productNames: [...root.querySelectorAll('.vp-product h2')].map(node => node.textContent.trim()),
          posterButtons: root.querySelectorAll('[data-action="open-poster"], #poster-trigger, .poster-trigger').length,
          viewHeaders: root.querySelectorAll('.view-header, .view-title').length,
          filtersCentered: (() => {
            const filters = root.querySelector('.vp-filters');
            const buttons = [...root.querySelectorAll('[data-vp-column]')];
            const bar = filters?.getBoundingClientRect();
            const first = buttons[0]?.getBoundingClientRect(), last = buttons[buttons.length - 1]?.getBoundingClientRect();
            return Boolean(filters && bar && first && last) && getComputedStyle(filters).justifyContent.includes('center') && Math.abs(((first.left + last.right) / 2) - (bar.left + bar.width / 2)) <= 2;
          })(),
          contactTopPadding: parseFloat(getComputedStyle(root.querySelector('.vp-contact-page') || document.body).paddingTop) || 0,
          text: root.innerText,
        };
      })()`);
      checkEqual(`${tab} 预览无悬浮海报按钮与页面标题`, { posterButtons: previewInfo.posterButtons, viewHeaders: previewInfo.viewHeaders }, { posterButtons: 0, viewHeaders: 0 });
      checkEqual(`${tab} 预览打开时 app 为 inert`, previewInfo.inert, true);
      if (expectedScreen === 'home') {
        check(`${tab} 预览渲染访客首页并含品牌名`, previewInfo.hero && previewInfo.text.includes(brandName), `hero=${previewInfo.hero}`);
        check(`${tab} 预览保留英文名与定位`, previewInfo.text.includes('LIN STUDIO') && previewInfo.text.includes('独立女装 · 新版定位'), 'english/slogan');
        checkNotIncludes(`${tab} 预览首页不输出商家简介`, previewInfo.text, heroDescription);
        checkEqual(`${tab} 预览无 hero 简介节点`, previewInfo.heroIntroNodes, 0);
        if (tab === 'home') await shot('visitor-preview-390');
        await page.evaluate(`document.querySelector('#visitor-preview-root [data-vp-key="featured"][data-vp-item="1"]')?.click()`);
        await waitFor('document.querySelector("#visitor-preview-root .visitor-preview .vp-detail[data-vp-detail-kind=product]") && document.querySelector("#visitor-preview-root .vp-detail-copy h2")?.textContent.trim() === ' + JSON.stringify(p2.name), 15000);
        const previewProductDetail = await page.evaluate(`(() => {
          const detail = document.querySelector('#visitor-preview-root .vp-detail');
          const desc = detail?.querySelector('.vp-detail-copy p:not(.vp-detail-sku)');
          const style = desc ? getComputedStyle(desc) : null;
          const actions = [...(detail?.querySelectorAll('.vp-detail-actions .vp-action') || [])];
          return {
            kind: detail?.dataset.vpDetailKind || '',
            name: detail?.querySelector('.vp-detail-copy h2')?.textContent.trim() || '',
            desc: desc?.textContent.trim() || '',
            truncated: desc ? desc.scrollHeight > desc.clientHeight + 1 : true,
            clamp: style?.webkitLineClamp || style?.getPropertyValue('-webkit-line-clamp') || '',
            maxHeight: style?.maxHeight || '',
            actions: actions.map(button => button.textContent.trim()),
          };
        })()`);
        check('预览主打查看详情打开对应商品完整详情且简介不截断',
          previewProductDetail.kind === 'product' && previewProductDetail.name === p2.name &&
          previewProductDetail.desc === p2LongDescription && !previewProductDetail.truncated &&
          (previewProductDetail.clamp === 'none' || previewProductDetail.clamp === '') && previewProductDetail.maxHeight === 'none' &&
          previewProductDetail.actions.join('|') === '收藏|转发好友|查看联系方式', previewProductDetail);
        await page.evaluate(`document.querySelector('#visitor-preview-root [data-vp-favorite]')?.click()`);
        await waitFor('document.querySelector("#visitor-preview-root [data-vp-favorite]")?.getAttribute("aria-pressed") === "true"');
        const previewFavorite = await page.evaluate(`({ pressed: document.querySelector('#visitor-preview-root [data-vp-favorite]')?.getAttribute('aria-pressed'), label: document.querySelector('#visitor-preview-root [data-vp-favorite] span')?.textContent.trim() })`);
        check('预览详情收藏按钮本地切换为已收藏', previewFavorite.pressed === 'true' && previewFavorite.label === '已收藏', previewFavorite);
        await click('#visitor-preview-root [data-vp-back]');
        await waitFor('Boolean(document.querySelector("#visitor-preview-root .visitor-preview .vp-hero")) && !document.querySelector("#visitor-preview-root .vp-detail")', 10000);
      } else if (expectedScreen === 'products') {
        checkEqual(`${tab} 预览渲染两个全局栏目（新款/热销）且默认新款、无旧分类筛选`,
          { columns: previewInfo.columns, legacyFilters: previewInfo.legacyFilters },
          { columns: [{ id: 'new', name: '新款', pressed: 'true' }, { id: 'hot', name: '热销', pressed: 'false' }], legacyFilters: 0 });
        check(`${tab} 预览款式栏目水平居中且顶部留白`, previewInfo.filtersCentered, { filtersCentered: previewInfo.filtersCentered });
        checkEqual(`${tab} 预览按展示 v2 过滤默认新款 3 款且无旧标签/空态`,
          { products: previewInfo.products, empty: previewInfo.emptyText, hasCreated: previewInfo.productNames.includes(createdProductName), hasP3: previewInfo.productNames.includes(p3.name) },
          { products: 3, empty: '', hasCreated: true, hasP3: false });
        await click('[data-vp-column="hot"]');
        await waitFor('document.querySelector("#visitor-preview-root [data-vp-column=\\"hot\\"]")?.getAttribute("aria-pressed") === "true"');
        const hotPreview = await page.evaluate(`(() => {
          const root = document.querySelector('#visitor-preview-root');
          return {
            pressed: [...root.querySelectorAll('[data-vp-column]')].map(button => button.getAttribute('aria-pressed')),
            focused: root.querySelector('[data-vp-column="hot"]') === document.activeElement,
            products: root.querySelectorAll('.vp-product').length,
            empty: root.querySelector('.vp-empty')?.textContent.trim() || '',
          };
        })()`);
        checkEqual(`${tab} 预览切换热销栏目显示空栏空态 该系列暂无款式 并聚焦栏目按钮`,
          hotPreview, { pressed: ['false', 'true'], focused: true, products: 0, empty: '该系列暂无款式' });
        await click('[data-vp-column="new"]');
        await waitFor('document.querySelector("#visitor-preview-root [data-vp-column=\\"new\\"]")?.getAttribute("aria-pressed") === "true" && document.querySelectorAll("#visitor-preview-root .vp-product").length === 3');
        const newPreview = await page.evaluate(`(() => {
          const root = document.querySelector('#visitor-preview-root');
          return {
            pressed: [...root.querySelectorAll('[data-vp-column]')].map(button => button.getAttribute('aria-pressed')),
            focused: root.querySelector('[data-vp-column="new"]') === document.activeElement,
            products: root.querySelectorAll('.vp-product').length,
            empty: root.querySelector('.vp-empty')?.textContent.trim() || '',
          };
        })()`);
        checkEqual(`${tab} 预览切回新款栏目恢复 3 款并聚焦`,
          newPreview, { pressed: ['true', 'false'], focused: true, products: 3, empty: '' });
      } else {
        check(`${tab} 预览渲染联系页并含最新电话`, previewInfo.contactPage && previewInfo.text.includes('13900002222'), 'contact preview');
        check(`${tab} 预览联系页无页面标题且保留顶部留白`, previewInfo.viewHeaders === 0 && previewInfo.contactTopPadding >= 12, { headers: previewInfo.viewHeaders, padding: previewInfo.contactTopPadding });
        await waitFor('Boolean(document.querySelector("#visitor-preview-root .vp-qr")?.complete && document.querySelector("#visitor-preview-root .vp-qr")?.naturalWidth > 0)', 15000);
        const previewContactInfo = await page.evaluate(`(() => {
          const root = document.querySelector('#visitor-preview-root');
          const phone = root.querySelector('.vp-contact-phone');
          const qr = root.querySelector('.vp-qr');
          const style = phone ? getComputedStyle(phone) : null;
          const copy = root.querySelector('[data-vp-copy-phone]');
          const copyRect = copy?.getBoundingClientRect();
          return {
            phone: phone?.textContent.trim() || '',
            fontSize: style?.fontSize || '', fontWeight: style?.fontWeight || '',
            copyButton: Boolean(copy), copyWidth: copyRect?.width || 0, copyHeight: copyRect?.height || 0,
            qrLoaded: Boolean(qr && qr.complete && qr.naturalWidth > 0), qrVisible: qr ? !qr.hidden : false,
            hasOldCopy: root.innerText.includes('联系方式已保护') || root.innerText.includes('填写问卷后即可查看'),
          };
        })()`);
        check('预览联系页电话收敛为 15px/500、复制按钮热区 44px、二维码正常加载且无旧锁卡文案',
          previewContactInfo.phone === '13900002222' && previewContactInfo.fontSize === '15px' && previewContactInfo.fontWeight === '500' &&
          previewContactInfo.copyButton && previewContactInfo.copyWidth >= 44 && previewContactInfo.copyHeight >= 44 &&
          previewContactInfo.qrLoaded && previewContactInfo.qrVisible && !previewContactInfo.hasOldCopy, previewContactInfo);
        const copyPhoneMark = (await copiedTexts()).length;
        await page.evaluate(`document.querySelector('#visitor-preview-root [data-vp-copy-phone]')?.click()`);
        await waitFor('(window.__copiedTexts || []).includes("13900002222")', 5000);
        check('预览联系页点击复制电话写入纯号码并提示', (await copiedTexts()).slice(copyPhoneMark).includes('13900002222') && await page.evaluate('document.querySelector("#toast")?.textContent.includes("已复制电话号码") === true'), await copiedTexts());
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
    await click('[data-nav="card"]');
    await waitFor('Boolean(document.querySelector("[data-card-poster-preview]")) && document.querySelector("[data-card-poster-preview]").complete && document.querySelector("[data-card-poster-preview]").naturalWidth === 750', 25000);
    const cardHeaderEntry = await page.evaluate(`(() => ({
      previewScreens: document.querySelectorAll('#app [data-preview-screen]').length,
      previewTriggers: document.querySelectorAll('#app [data-action="visitor-preview"]').length,
      previewPills: document.querySelectorAll('#app .preview-pill').length,
      accountEntry: Boolean(document.querySelector('#app [data-action="card-account"]')),
    }))()`);
    checkEqual('名片 Tab 顶栏无预览胶囊/触发，改为账号入口', cardHeaderEntry, { previewScreens: 0, previewTriggers: 0, previewPills: 0, accountEntry: true });
    check('前三 Tab 预览与名片顶栏账号入口结束后底部导航可交互且无残留遮罩',
      await page.evaluate('document.querySelectorAll(".sheet-layer, .dialog-mask, .vp-mask").length === 0 && document.querySelectorAll(".bottom-nav [data-nav]").length === 4'), true);
  });

  await runCase('SW 缓存 v25 与离线壳缓存', async () => {
    const swResponse = await fetch(base + '/m/sw.js');
    const swText = await swResponse.text();
    checkEqual('sw.js 返回 200', swResponse.status, 200);
    checkIncludes('sw.js 缓存名 card-mobile-public-shell-v25', swText, "const CACHE = 'card-mobile-public-shell-v25'");
    checkNotIncludes('sw.js 不再声明 v10 缓存名', swText, 'card-mobile-public-shell-v10');
    checkNotIncludes('sw.js 不再声明 v8 缓存名', swText, 'card-mobile-public-shell-v8');
    checkNotIncludes('sw.js 不再声明 v7 缓存名', swText, 'card-mobile-public-shell-v7');
    checkNotIncludes('sw.js 不再声明 v6 缓存名', swText, 'card-mobile-public-shell-v6');
    checkIncludes('sw.js 仅按缓存前缀清理旧版本', swText, "key.startsWith('card-mobile-public-shell-') && key !== CACHE");
    const lucideMatch = /const LUCIDE = \[([\s\S]*?)\];/.exec(swText);
    const lucideNames = lucideMatch ? [...lucideMatch[1].matchAll(/'([^']+)'/g)].map(match => match[1]) : [];
    const shellMatch = /const SHELL = \[([\s\S]*?)\];/.exec(swText);
    const fixedShell = shellMatch ? [...shellMatch[1].matchAll(/'((?:\/m\/|\/admin\/)[^']*)'/g)].map(match => match[1]).filter(path => path !== '/admin/assets/lucide/') : [];
    const expectedShell = [...fixedShell, ...lucideNames.map(name => '/admin/assets/lucide/' + name + '.svg')];
    checkEqual('sw.js SHELL 由固定路径 + LUCIDE 图标组成 61 项', { fixed: fixedShell.length, lucide: lucideNames.length, total: expectedShell.length }, { fixed: 16, lucide: 45, total: 61 });
    checkEqual('sw.js SHELL 61 项互不重复', new Set(expectedShell).size, 61);
    for (const required of ['/m/visitor-preview.js', '/m/visitor-preview.css', '/m/mag-video.js', '/m/assets/lock.svg']) {
      checkIncludes(`sw.js SHELL 包含 ${required}`, swText, required);
    }
    for (const iconName of ['house', 'id-card', 'chevron-right', 'chevron-down', 'qr-code', 'map-pin', 'user', 'lock']) {
      checkIncludes(`sw.js LUCIDE 列表包含 ${iconName}`, swText, `'${iconName}'`);
    }
    checkNotIncludes('sw.js SHELL 未缓存 /api/', swText, "'/api/");
    checkNotIncludes('sw.js SHELL 未缓存 /admin/ui-kit/ CSS', swText, '/admin/ui-kit/');
    checkNotIncludes('sw.js SHELL 未缓存 Inter woff2 字体', swText, 'Inter-latin-1.woff2');
    check('sw.js SHELL 不含任何 .woff2 字体', !/\.woff2/.test(swText), 'no woff2');
    for (const required of ['/m/app.js', '/m/styles.css', '/m/upload-queue.js', '/m/visitor-preview.js', '/m/mag-video.js', '/m/assets/lock.svg', '/admin/assets/lucide/house.svg', '/admin/assets/lucide/qr-code.svg']) {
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
      checkEqual('CacheStorage 缓存名为 card-mobile-public-shell-v25', cacheCheck.name, 'card-mobile-public-shell-v25');
      checkEqual('CacheStorage 不再保留 v9/v8/v7/v6 缓存', cacheCheck.keys.some(key => ['card-mobile-public-shell-v9', 'card-mobile-public-shell-v8', 'card-mobile-public-shell-v7', 'card-mobile-public-shell-v6'].includes(key)), false);
      check('仅存在 card-mobile-public-shell-* 缓存前缀', cacheCheck.keys.every(key => key.startsWith('card-mobile-public-shell-')), cacheCheck.keys.join(','));
      check('SHELL 缓存不包含 /admin/ui-kit/ 资源', !cacheCheck.urls.some(path => path.startsWith('/admin/ui-kit/')), 'no ui-kit paths');
      check('SHELL 缓存不包含字体文件', !cacheCheck.urls.some(path => /\.woff2?$/i.test(path)), 'no font paths');
      for (const required of REQUIRED_SHELL_PATHS) {
        check(`SHELL 缓存包含 ${required}`, cacheCheck.urls.includes(required), `${cacheCheck.urls.length} cached`);
      }
      check('SHELL 缓存不包含任何 /api/ 路径', !cacheCheck.urls.some(path => path.startsWith('/api/')), 'no api paths');
      checkEqual('缓存路径数量不少于必需清单', cacheCheck.urls.length >= REQUIRED_SHELL_PATHS.length, true);
      checkEqual('SHELL 缓存恰为 61 项且互不重复', { count: cacheCheck.urls.length, unique: new Set(cacheCheck.urls).size }, { count: 61, unique: 61 });
      const cacheMissing = expectedShell.filter(path => !cacheCheck.urls.includes(path));
      checkEqual('SHELL 缓存完整覆盖 sw.js 声明的 61 项', cacheMissing, []);
    }
    const pageResources = await page.evaluate(`(() => ({
      links: Array.from(document.querySelectorAll('link[href], script[src]')).map(node => node.getAttribute('href') || node.getAttribute('src') || ''),
      resources: performance.getEntriesByType('resource').map(entry => entry.name),
    }))()`);
    const loadedUrls = [...pageResources.links, ...pageResources.resources];
    check('当前 /m 页面 DOM 不引用 admin ui-kit', !pageResources.links.some(url => url.includes('/admin/ui-kit/')), pageResources.links.join(','));
    check('当前 /m 页面性能资源不含 admin ui-kit', !pageResources.resources.some(url => url.includes('/admin/ui-kit/')), 'no ui-kit resource');
    check('当前 /m 页面不加载 Inter/woff2 字体', !loadedUrls.some(url => /\.woff2?(\?|$)/i.test(url)), 'no woff font');
    check('当前 /m 页面已加载 /m/styles.css', pageResources.resources.some(url => new URL(url).pathname === '/m/styles.css'), 'styles loaded');
    check('全程未请求 admin ui-kit 资源', !mobileRequests.some(url => url.includes('/admin/ui-kit/')), `requests=${mobileRequests.length}`);
    check('全程未请求 woff/woff2 字体', !mobileRequests.some(url => /\.woff2?(\?|$)/i.test(url)), `requests=${mobileRequests.length}`);
    check('全程已请求 /m/styles.css', mobileRequests.some(url => new URL(url).pathname === '/m/styles.css'), `requests=${mobileRequests.length}`);
    const manifest = await page.call('Page.getAppManifest');
    checkEqual('Web App Manifest 无解析错误', Array.isArray(manifest.errors) ? manifest.errors.length : -1, 0);
  });

  await runCase('会话失效 401 清空与受保护接口 401', async () => {
    await click('[data-nav="card"]');
    await waitFor('Boolean(document.querySelector("[data-card-poster-preview]")) && Boolean(document.querySelector("[data-card-access]")) && !document.querySelector(".loading-state")', 15000);
    checkEqual('名片页无旧底部账号/手机号/退出登录入口（新入口在顶栏、抽屉在 dialog-root）', await page.evaluate('document.querySelectorAll(".card-account, [data-account-phone], [data-action=logout]").length'), 0);
    checkEqual('名片页顶栏存在当前账号入口且无预览胶囊', await page.evaluate('Boolean(document.querySelector("#app [data-action=card-account]")) && document.querySelectorAll("#app .preview-pill").length === 0'), true);
    const preExpire = await page.evaluate(`(() => ({ login: Boolean(document.querySelector('#login-form')), bottomNav: Boolean(document.querySelector('.bottom-nav')), localPhone: localStorage.getItem('card-mobile-phone') }))()`);
    checkEqual('会话失效前处于已登录名片页', { login: preExpire.login, bottomNav: preExpire.bottomNav, phoneStored: preExpire.localPhone === phone }, { login: false, bottomNav: true, phoneStored: true });

    await page.call('Network.clearBrowserCookies');
    await click('[data-nav="home"]');
    await waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector(".bottom-nav") && !document.querySelector(".loading-state")', 15000);
    await pendingWait(160);
    const expiredState = await page.evaluate(`(() => {
      const app = document.querySelector('#app');
      return {
        login: Boolean(document.querySelector('#login-form')),
        bottomNav: Boolean(document.querySelector('.bottom-nav')),
        cards: document.querySelectorAll('[data-module-card]').length,
        homeContent: Boolean(document.querySelector('.home-content')),
        cardContent: Boolean(document.querySelector('[data-card-poster-preview]')),
        shell: Boolean(document.querySelector('.app-shell')),
        localPhone: localStorage.getItem('card-mobile-phone'),
        toast: document.querySelector('#toast')?.textContent || '',
        sheets: document.querySelectorAll('.sheet-layer').length,
        dialogs: document.querySelectorAll('#dialog-root [role=dialog]').length,
        loading: Boolean(app?.querySelector('.loading-state')),
      };
    })()`);
    checkEqual('会话过期 401 后 clearPrivate 清空私有界面并回到登录页', {
      login: expiredState.login, bottomNav: expiredState.bottomNav, cards: expiredState.cards,
      homeContent: expiredState.homeContent, cardContent: expiredState.cardContent, shell: expiredState.shell,
      localPhone: expiredState.localPhone, sheets: expiredState.sheets, dialogs: expiredState.dialogs, loading: expiredState.loading,
    }, { login: true, bottomNav: false, cards: 0, homeContent: false, cardContent: false, shell: false, localPhone: null, sheets: 0, dialogs: 0, loading: false });
    checkIncludes('会话过期 toast 提示重新登录', expiredState.toast, '登录已失效');
    const sessionStatus = await page.evaluate('fetch("/api/mobile/auth/session", { cache: "no-store" }).then(response => response.status)');
    checkEqual('会话过期后受保护会话接口 401', sessionStatus, 401);
    const homeStatus = await page.evaluate('fetch("/api/mobile/home", { cache: "no-store" }).then(response => response.status)');
    checkEqual('会话过期后受保护业务接口 401', homeStatus, 401);
    await page.navigate(base + '/m/');
    await waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector(".loading-state")', 15000);
    checkEqual('刷新后未登录仍回到登录页', await page.evaluate('Boolean(document.querySelector("#login-form")) && !document.querySelector("[data-action=new-product]")'), true);
    checkEqual('刷新后本地手机号仍为空', await page.evaluate('localStorage.getItem("card-mobile-phone")'), null);
    performanceMetrics.push({ case: 'session-expired-401', clearedDom: expiredState.cards === 0 && expiredState.homeContent === false, login: expiredState.login, toast: expiredState.toast });
  });

  await runCase('当前账号抽屉与真实退出登录', async () => {
    await fill('#login-form [name="phone"]', phone);
    await fill('#login-form [name="password"]', password2);
    await submit('#login-form');
    await waitFor('document.querySelectorAll(".bottom-nav [data-nav]").length === 4 && Boolean(document.querySelector("[data-action=new-product]")) && document.querySelectorAll(".product-card").length === 4 && !document.querySelector(".loading-state")', 20000);
    await click('[data-nav="card"]');
    await waitFor('Boolean(document.querySelector("[data-card-poster-preview]")) && document.querySelector("[data-card-poster-preview]").complete && document.querySelector("[data-card-poster-preview]").naturalWidth === 750 && document.querySelector("[data-card-poster-preview]").naturalHeight === 1200 && Boolean(document.querySelector("[data-card-rule=showcase]"))', 25000);
    checkEqual('登录后名片页顶栏为账号入口且无预览胶囊', await page.evaluate('Boolean(document.querySelector("#app [data-action=card-account]")) && document.querySelectorAll("#app .preview-pill").length === 0 && document.querySelectorAll("#app [data-preview-screen]").length === 0'), true);
    const oldCard = await page.evaluate(`(() => ({ poster: document.querySelector('[data-card-poster-preview]')?.src || '', link: document.querySelector('[data-card-link]')?.textContent || '' }))()`);
    check('退出登录前已生成名片海报与链接', oldCard.poster.startsWith('data:image/png;base64,') && oldCard.link === `${base}/c/${slug}`, { link: oldCard.link });

    await click('[data-action="card-account"]');
    await waitFor('Boolean(document.querySelector("#dialog-root .account-drawer[role=dialog]")) && Boolean(document.querySelector("#dialog-root .account-drawer .account-card")) && Boolean(document.activeElement && document.querySelector("#dialog-root .account-drawer")?.contains(document.activeElement))');
    const drawer = await page.evaluate(`(() => {
      const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, centerX: (r.left + r.right) / 2, centerY: (r.top + r.bottom) / 2 }; };
      const dialog = document.querySelector('#dialog-root .account-drawer[role=dialog]');
      const card = dialog.querySelector('.account-card');
      const switchBtn = dialog.querySelector('[data-account-action="switch"]');
      const logoutBtn = dialog.querySelector('[data-account-action="logout"]');
      const active = document.activeElement;
      return {
        title: dialog.querySelector('#dialog-title')?.textContent.trim() || '',
        box: rect(dialog),
        style: { backgroundColor: getComputedStyle(dialog).backgroundColor, borderTopLeftRadius: getComputedStyle(dialog).borderTopLeftRadius, borderBottomLeftRadius: getComputedStyle(dialog).borderBottomLeftRadius },
        viewportHeight: innerHeight, viewportWidth: innerWidth,
        appInert: Boolean(document.querySelector('#app')?.inert || document.querySelector('#app')?.hasAttribute('inert')),
        focusInside: Boolean(active && dialog.contains(active)),
        bodyOverflow: document.body.style.overflow,
        phone: dialog.querySelector('[data-account-phone]')?.textContent.trim() || '',
        brand: dialog.querySelector('[data-account-brand]')?.textContent.trim() || '',
        labels: [...dialog.querySelectorAll('.account-label')].map(el => el.textContent.trim()),
        cardStyle: card ? { backgroundColor: getComputedStyle(card).backgroundColor, borderTopLeftRadius: getComputedStyle(card).borderTopLeftRadius, padding: getComputedStyle(card).padding } : null,
        switch: switchBtn ? { text: switchBtn.textContent.trim(), rect: rect(switchBtn), bg: getComputedStyle(switchBtn).backgroundColor, color: getComputedStyle(switchBtn).color, radius: getComputedStyle(switchBtn).borderTopLeftRadius, fontSize: getComputedStyle(switchBtn).fontSize, fontWeight: getComputedStyle(switchBtn).fontWeight } : null,
        logout: logoutBtn ? { text: logoutBtn.textContent.trim(), rect: rect(logoutBtn), bg: getComputedStyle(logoutBtn).backgroundColor, color: getComputedStyle(logoutBtn).color, radius: getComputedStyle(logoutBtn).borderTopLeftRadius, fontSize: getComputedStyle(logoutBtn).fontSize, fontWeight: getComputedStyle(logoutBtn).fontWeight } : null,
      };
    })()`);
    checkEqual('当前账号抽屉标题/手机号/品牌/标签', { title: drawer.title, phone: drawer.phone, brand: drawer.brand, labels: drawer.labels }, { title: '当前账号', phone, brand: merchantName, labels: ['登录手机号', '当前品牌'] });
    check('当前账号抽屉为紧凑底部抽屉贴底且高 <= 420', drawer.box && Math.abs(drawer.box.bottom - drawer.viewportHeight) <= 1 && Math.abs(drawer.box.width - drawer.viewportWidth) <= 0.5 && drawer.box.height <= 420 && drawer.box.height > 200, drawer.box);
    checkEqual('当前账号抽屉底色/圆角', { bg: drawer.style.backgroundColor, top: drawer.style.borderTopLeftRadius, bottom: drawer.style.borderBottomLeftRadius }, { bg: 'rgb(246, 247, 248)', top: '20px', bottom: '0px' });
    check('当前账号抽屉打开时 app inert、焦点在 dialog、锁定滚动', drawer.appInert === true && drawer.focusInside === true && drawer.bodyOverflow === 'hidden', { inert: drawer.appInert, focusInside: drawer.focusInside, overflow: drawer.bodyOverflow });
    check('当前账号信息卡白底 r14 padding16', drawer.cardStyle?.backgroundColor === 'rgb(255, 255, 255)' && drawer.cardStyle?.borderTopLeftRadius === '14px' && drawer.cardStyle?.padding === '16px', drawer.cardStyle);
    check('切换账号按钮 h48 全宽黑底白字 r10', drawer.switch && drawer.switch.text === '切换账号' && Math.abs(drawer.switch.rect.height - 48) <= 0.5 && drawer.switch.rect.width >= drawer.viewportWidth - 41 && drawer.switch.bg === 'rgb(22, 26, 31)' && drawer.switch.color === 'rgb(255, 255, 255)' && drawer.switch.radius === '10px' && drawer.switch.fontSize === '15px' && drawer.switch.fontWeight === '500', drawer.switch);
    check('退出登录按钮 h48 全宽浅红底红字 r10', drawer.logout && drawer.logout.text === '退出登录' && Math.abs(drawer.logout.rect.height - 48) <= 0.5 && drawer.logout.rect.width >= drawer.viewportWidth - 41 && drawer.logout.bg === 'rgb(251, 239, 237)' && drawer.logout.color === 'rgb(176, 74, 66)' && drawer.logout.radius === '10px' && drawer.logout.fontSize === '15px' && drawer.logout.fontWeight === '500', drawer.logout);
    await shot('card-account-drawer-390');

    await pressEscape();
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")');
    checkEqual('Escape 关闭账号抽屉后焦点回到顶栏账号按钮', await page.evaluate('document.activeElement?.dataset?.action || ""'), 'card-account');
    checkEqual('关闭账号抽屉后仍保持登录会话', await page.evaluate('fetch("/api/mobile/auth/session", { cache: "no-store" }).then(response => response.status)'), 200);

    await click('[data-action="card-account"]');
    await waitFor('Boolean(document.querySelector("#dialog-root .account-drawer[role=dialog]"))');
    await closeDialog();
    checkEqual('关闭按钮关闭账号抽屉后焦点回到账号按钮', await page.evaluate('document.activeElement?.dataset?.action || ""'), 'card-account');

    await click('[data-action="card-account"]');
    await waitFor('Boolean(document.querySelector("#dialog-root .account-drawer[role=dialog]"))');
    await clickAt(4, 4);
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")');
    checkEqual('点击遮罩关闭账号抽屉后焦点回到账号按钮', await page.evaluate('document.activeElement?.dataset?.action || ""'), 'card-account');

    await click('[data-action="card-account"]');
    await waitFor('Boolean(document.querySelector("#dialog-root .account-drawer[role=dialog]"))');
    const logoutMark = await apiMark();
    await click('[data-account-action="logout"]');
    await waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector(".bottom-nav") && !document.querySelector(".loading-state")', 15000);
    await pendingWait(120);
    const logoutCalls = (await callsSince(logoutMark)).filter(call => call.path === '/api/mobile/auth/logout' && call.method === 'POST');
    checkEqual('真实退出登录发出一次 POST /api/mobile/auth/logout', logoutCalls.length, 1);
    const logoutResponses = await page.evaluate(`(window.__apiResponses || []).filter(entry => entry.path === '/api/mobile/auth/logout' && entry.method === 'POST').slice(-1)`);
    checkEqual('退出登录接口返回 204', logoutResponses[0]?.status, 204);
    const loggedOut = await page.evaluate(`(() => ({
      login: Boolean(document.querySelector('#login-form')), bottomNav: Boolean(document.querySelector('.bottom-nav')),
      appShell: Boolean(document.querySelector('.app-shell')), poster: Boolean(document.querySelector('[data-card-poster-preview]')),
      cardContent: Boolean(document.querySelector('.card-content')), dialogs: document.querySelectorAll('#dialog-root [role=dialog]').length,
      localPhone: localStorage.getItem('card-mobile-phone'), toast: document.querySelector('#toast')?.textContent || '',
      loading: Boolean(document.querySelector('#app .loading-state')),
    }))()`);
    checkEqual('退出登录后回到登录页并清空私有界面/本地手机号', { login: loggedOut.login, bottomNav: loggedOut.bottomNav, appShell: loggedOut.appShell, poster: loggedOut.poster, cardContent: loggedOut.cardContent, dialogs: loggedOut.dialogs, localPhone: loggedOut.localPhone, loading: loggedOut.loading }, { login: true, bottomNav: false, appShell: false, poster: false, cardContent: false, dialogs: 0, localPhone: null, loading: false });
    checkIncludes('退出登录 toast 提示已退出登录', loggedOut.toast, '已退出登录');
    const sessionAfterLogout = await page.evaluate('fetch("/api/mobile/auth/session", { cache: "no-store" }).then(response => response.status)');
    checkEqual('退出登录后受保护会话接口 401', sessionAfterLogout, 401);
    const homeAfterLogout = await page.evaluate('fetch("/api/mobile/home", { cache: "no-store" }).then(response => response.status)');
    checkEqual('退出登录后受保护业务接口 401', homeAfterLogout, 401);
    const cookiesAfterLogout = await page.call('Network.getAllCookies');
    check('退出登录后卡片会话 Cookie 已被清除', !(cookiesAfterLogout?.cookies || []).some(cookie => cookie.name === 'card_mobile_session' && cookie.value), (cookiesAfterLogout?.cookies || []).map(cookie => cookie.name));
    await page.navigate(base + '/m/');
    await waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector(".loading-state")', 15000);
    checkEqual('退出登录后刷新仍停留登录页且无旧海报/手机号', await page.evaluate('Boolean(document.querySelector("#login-form")) && !document.querySelector("[data-card-poster-preview]") && localStorage.getItem("card-mobile-phone") === null'), true);
    performanceMetrics.push({ case: 'account-logout', logoutStatus: logoutResponses[0]?.status, clearedDom: !loggedOut.poster && !loggedOut.appShell, localPhoneCleared: loggedOut.localPhone === null });
  });

  await runCase('裁剪弹层遇 401 会话失效后重登恢复', async () => {
    await fill('#login-form [name="phone"]', phone);
    await fill('#login-form [name="password"]', password2);
    await submit('#login-form');
    await waitFor('document.querySelectorAll(".bottom-nav [data-nav]").length === 4 && Boolean(document.querySelector("[data-action=new-product]")) && document.querySelectorAll(".product-card").length === 4 && !document.querySelector(".loading-state")', 20000);
    checkEqual('P1 回归：重新登录后进入款式页', await page.evaluate('document.querySelector(".bottom-nav [aria-current=page]")?.dataset.nav || ""'), 'products');

    await click(`[data-product-edit="${p2.id}"]`);
    await waitFor('Boolean(document.querySelector("#product-form")) && document.querySelectorAll(".upload-tile").length === 1 && [...document.querySelectorAll(".upload-tile")].every(tile => tile.dataset.state === "done")', 15000);
    const beforeTiles = await tileSnapshots('product');
    const tileKey = beforeTiles[0].key;
    const uploadsBefore = uploadedRequests;
    holdNextUpload = true;
    await click(`[data-queue-replace="product"][data-item="${tileKey}"]`);
    await setFiles('[data-file-replace="product"]', [replaceFile]);
    await confirmCrops(1, { ratio: '3:4', label: '401 前换图裁剪' });
    const held = await waitForHeldUpload(15000);
    await waitFor(`document.querySelector('[data-upload-tile="${tileKey}"]')?.dataset.state === "uploading"`, 5000);
    checkEqual('P1 回归：401 前在途上传已计入上传请求', uploadedRequests, uploadsBefore + 1);

    await setFiles('[data-file-add="product"]', [cropAlphaFile]);
    await waitFor("Boolean(document.querySelector('.crop-dialog')) && Boolean(document.querySelector('.crop-confirm')) && !document.querySelector('.crop-confirm').disabled", 15000);
    await pendingWait(80);
    const openState = await page.evaluate(`(() => {
      const tileKey = ${JSON.stringify(tileKey)};
      const dialog = document.querySelector('.crop-dialog');
      const active = document.activeElement;
      return {
        crop: Boolean(dialog),
        activeInside: Boolean(active && dialog && dialog.contains(active)),
        activeClose: active === dialog?.querySelector('.crop-close'),
        uploading: document.querySelector('[data-upload-tile="' + tileKey + '"]')?.dataset.state || '',
      };
    })()`);
    checkEqual('P1 回归：在途上传期间可打开裁剪弹层且上传仍在途', { crop: openState.crop, uploading: openState.uploading, activeInside: openState.activeInside, activeClose: openState.activeClose }, { crop: true, uploading: 'uploading', activeInside: true, activeClose: true });
    const exceptionsBefore = exceptions.length + (page.exceptions?.length || 0);

    unauthorizedUploads += 1;
    expectedStatusCount += 1;
    await page.call('Fetch.fulfillRequest', {
      requestId: held.requestId, responseCode: 401,
      responseHeaders: [
        { name: 'Content-Type', value: 'application/json; charset=utf-8' },
        { name: 'Cache-Control', value: 'no-store' },
      ],
      body: Buffer.from(JSON.stringify({ error: { code: 'mobile_session_expired', message: '登录已失效，请重新登录。' } })).toString('base64'),
    });
    await waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector(".loading-state") && !document.querySelector(".sheet") && !document.querySelector(".crop-dialog") && !document.querySelector("#dialog-root [role=dialog]")', 15000);
    await pendingWait(160);
    const expiredState = await page.evaluate(`(() => ({
      login: Boolean(document.querySelector('#login-form')),
      bottomNav: Boolean(document.querySelector('.bottom-nav')),
      cropDialog: Boolean(document.querySelector('.crop-dialog')),
      anyDialog: Boolean(document.querySelector('#dialog-root [role=dialog]')),
      dialogChildren: document.querySelector('#dialog-root')?.children.length ?? -1,
      toast: document.querySelector('#toast')?.textContent || '',
      localPhone: localStorage.getItem('card-mobile-phone'),
    }))()`);
    checkEqual('P1 回归：裁剪弹层被程序化关闭并回到登录页', { login: expiredState.login, bottomNav: expiredState.bottomNav, cropDialog: expiredState.cropDialog, anyDialog: expiredState.anyDialog, dialogChildren: expiredState.dialogChildren }, { login: true, bottomNav: false, cropDialog: false, anyDialog: false, dialogChildren: 0 });
    checkIncludes('P1 回归：会话失效 toast 提示重新登录', expiredState.toast, '登录已失效');
    checkEqual('P1 回归：裁剪弹层被程序化关闭无未捕获异常', exceptions.length + (page.exceptions?.length || 0), exceptionsBefore);

    await fill('#login-form [name="phone"]', phone);
    await fill('#login-form [name="password"]', password2);
    await submit('#login-form');
    await waitFor('document.querySelectorAll(".bottom-nav [data-nav]").length === 4 && Boolean(document.querySelector("[data-action=new-product]")) && document.querySelectorAll(".product-card").length === 4 && !document.querySelector(".loading-state")', 20000);
    checkEqual('P1 回归：重新用测试账号登录进入款式页', await page.evaluate('document.querySelector(".bottom-nav [aria-current=page]")?.dataset.nav || ""'), 'products');

    await click(`[data-product-edit="${p2.id}"]`);
    await waitFor('Boolean(document.querySelector("#product-form")) && document.querySelectorAll(".upload-tile").length === 1 && [...document.querySelectorAll(".upload-tile")].every(tile => tile.dataset.state === "done")', 15000);
    const reloginTiles = await tileSnapshots('product');
    const uploadsBeforeReloginAdd = uploadedRequests;
    await setFiles('[data-file-add="product"]', [cropAlphaFile]);
    await waitFor("Boolean(document.querySelector('.crop-dialog')) && Boolean(document.querySelector('.crop-confirm')) && !document.querySelector('.crop-confirm').disabled", 15000);
    checkEqual('P1 回归：重登后添图裁剪弹层正常出现（cropInFlight 已复位）', await page.evaluate("Boolean(document.querySelector('.crop-dialog'))"), true);
    await dismissCrop('cancel');
    checkEqual('P1 回归：重登后取消裁剪不改队列瓦片', await tileSnapshots('product'), reloginTiles);
    checkEqual('P1 回归：重登后取消裁剪不发上传请求', uploadedRequests, uploadsBeforeReloginAdd);
    await click('[data-sheet-close]');
    await waitFor('!document.querySelector(".sheet[data-sheet=product]")', 10000);
  });

  await runCase('性能防闪烁：首页 Toggle 节点不变量（成功/失败/409）', async () => {
    const cookies = await page.call('Network.getAllCookies');
    const sessionCookie = (cookies?.cookies || []).find(cookie => cookie.name === 'card_mobile_session');
    mobileCookie = sessionCookie ? `${sessionCookie.name}=${sessionCookie.value}` : '';
    check('移动端当前会话 Cookie 已从浏览器同步用于接口回读', mobileCookie.startsWith('card_mobile_session='), mobileCookie ? 'cookie synced' : `names=${(cookies?.cookies || []).map(cookie => cookie.name).join(',')}`);

    await click('[data-nav="home"]');
    await waitFor('document.querySelectorAll("[data-module-card]").length === 6 && !document.querySelector(".loading-state")', 15000);
    await settle();
    await captureHomeToggleBaseline(page);
    checkEqual('首页初始 6 张模块卡全部记录引用', (await page.evaluate('window.__toggleRefs.cards.length')), 6);

    await click('[data-home-toggle="business"]');
    await waitFor('document.querySelector("[data-home-toggle=business]").getAttribute("aria-checked") === "false" && document.querySelector("[data-module-card=business] small")?.textContent === "已隐藏" && document.querySelector("#toast").textContent.includes("已隐藏") && !document.querySelector("[data-home-toggle=business]").disabled', 15000);
    await settle();
    await checkHomeToggleInvariant(page, 'redesign-home-toggle-390-off', { business: { checked: 'false', status: '已隐藏' } }, { toastIncludes: '已隐藏' });
    await click('[data-home-toggle="business"]');
    await waitFor('document.querySelector("[data-home-toggle=business]").getAttribute("aria-checked") === "true" && document.querySelector("[data-module-card=business] small")?.textContent === "已显示" && document.querySelector("#toast").textContent.includes("已显示") && !document.querySelector("[data-home-toggle=business]").disabled', 15000);
    await settle();
    await checkHomeToggleInvariant(page, 'redesign-home-toggle-390-on', {}, { toastIncludes: '已显示' });

    addHold({ method: 'PUT', path: '/api/mobile/home/layout' });
    await click('[data-home-toggle="categories"]');
    const heldFail = await waitForHeld(entry => entry.method === 'PUT' && entry.path === '/api/mobile/home/layout');
    await page.waitFor('document.querySelector("[data-home-toggle=categories]")?.getAttribute("aria-checked") === "false" && document.querySelector("[data-home-toggle=categories]")?.disabled === true && document.querySelector("[data-home-toggle=categories]")?.getAttribute("aria-busy") === "true"', 5000);
    const pendingFail = await page.evaluate(`(() => {
      const refs = window.__toggleRefs; const current = [...document.querySelectorAll('[data-module-card]')];
      const toggle = document.querySelector('[data-home-toggle="categories"]');
      return { sameNodes: current.length === refs.cards.length && current.every((card, index) => card === refs.cards[index]), sameShell: document.querySelector('.app-shell') === refs.shell, loadingHits: window.__toggleLoadingHits, loadingNow: Boolean(document.querySelector('#app .loading-state')), checked: toggle?.getAttribute('aria-checked'), busy: toggle?.getAttribute('aria-busy'), disabled: toggle?.disabled, status: document.querySelector('[data-module-card="categories"] .module-copy small')?.textContent || '' };
    })()`);
    check('redesign-home-toggle-500: 请求进行中先乐观局部更新且不替换节点/不闪烁', pendingFail.sameNodes && pendingFail.sameShell && pendingFail.loadingHits === 0 && pendingFail.loadingNow === false && pendingFail.checked === 'false' && pendingFail.busy === 'true' && pendingFail.disabled === true && pendingFail.status === '已隐藏', pendingFail);
    expectedStatusCount += 1;
    await fulfillHeld(heldFail, 500, { error: { code: 'local_test_failure', message: '保存失败，请重试。' } });
    await waitFor('document.querySelector("[data-home-toggle=categories]")?.getAttribute("aria-checked") === "true" && !document.querySelector("[data-home-toggle=categories]")?.disabled && document.querySelector("#toast")?.textContent.includes("保存失败，请重试。")', 10000);
    await settle();
    await checkHomeToggleInvariant(page, 'redesign-home-toggle-500-failure', {}, { toastIncludes: '保存失败，请重试。' });

    const homeNow = await mobileNode('/home');
    checkEqual('redesign-home-toggle-409: 读取首页当前版本成功', homeNow.status, 200);
    const homeData = homeNow.data;
    const visibility = Object.fromEntries(['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'].map(key => [key, key === 'hero' ? true : Boolean(homeData.home.modules[key]?.enabled)]));
    visibility.cooperation = false;
    const external = await mobileNode('/home/layout', { method: 'PUT', body: { expectedDataVersion: homeData.dataVersion, moduleOrder: homeData.home.moduleOrder, visibility } });
    check('redesign-home-toggle-409: 外部并发更新 cooperation=false 成功', external.status === 200 && external.data?.home?.modules?.cooperation?.enabled === false, { status: external.status, cooperation: external.data?.home?.modules?.cooperation?.enabled });
    addHold({ method: 'PUT', path: '/api/mobile/home/layout' });
    await click('[data-home-toggle="featured"]');
    const heldConflict = await waitForHeld(entry => entry.method === 'PUT' && entry.path === '/api/mobile/home/layout');
    expectedStatusCount += 1;
    await fulfillHeld(heldConflict, 409, { error: { code: 'business_source_changed', message: '资料已更新，请重试当前操作。' } });
    await waitFor('document.querySelector("#toast")?.textContent.includes("资料已被其他操作更新") && document.querySelector("[data-home-toggle=featured]")?.getAttribute("aria-checked") === "true" && document.querySelector("[data-home-toggle=cooperation]")?.getAttribute("aria-checked") === "false" && !document.querySelector("[data-home-toggle=featured]")?.disabled', 15000);
    await settle();
    await checkHomeToggleInvariant(page, 'redesign-home-toggle-409-refresh', { cooperation: { checked: 'false', status: '已隐藏' } }, { toastIncludes: '资料已被其他操作更新' });

    await click('[data-home-toggle="cooperation"]');
    await waitFor('document.querySelector("[data-home-toggle=cooperation]")?.getAttribute("aria-checked") === "true" && !document.querySelector("[data-home-toggle=cooperation]")?.disabled && document.querySelector("#toast")?.textContent.includes("已显示")', 10000);
    await settle();
    await checkHomeToggleInvariant(page, 'redesign-home-toggle-409-restore', {}, { toastIncludes: '已显示' });
    const finalHome = await mobileNode('/home');
    check('redesign-home-toggle-409-restore: 服务端所有模块恢复显示', finalHome.status === 200 && ['business', 'categories', 'featured', 'factory', 'cooperation'].every(key => finalHome.data?.home?.modules?.[key]?.enabled === true), { enabled: finalHome.data?.home?.modules });

    for (const width of [320, 430]) {
      await setViewport(width, 844, true);
      await settle(220);
      await captureHomeToggleBaseline(page);
      await click('[data-home-toggle="categories"]');
      await waitFor('document.querySelector("[data-home-toggle=categories]").getAttribute("aria-checked") === "false" && document.querySelector("[data-module-card=categories] small")?.textContent === "已隐藏" && document.querySelector("#toast").textContent.includes("已隐藏") && !document.querySelector("[data-home-toggle=categories]").disabled', 15000);
      await settle();
      await checkHomeToggleInvariant(page, `redesign-home-toggle-${width}-off`, { categories: { checked: 'false', status: '已隐藏' } }, { toastIncludes: '已隐藏' });
      await click('[data-home-toggle="categories"]');
      await waitFor('document.querySelector("[data-home-toggle=categories]").getAttribute("aria-checked") === "true" && document.querySelector("[data-module-card=categories] small")?.textContent === "已显示" && document.querySelector("#toast").textContent.includes("已显示") && !document.querySelector("[data-home-toggle=categories]").disabled', 15000);
      await settle();
      await checkHomeToggleInvariant(page, `redesign-home-toggle-${width}-on`, {}, { toastIncludes: '已显示' });
    }
    await setViewport(390, 844, true);
    await settle(180);
  });

  await runCase('性能防闪烁：抽屉与面板不重建/滚动保持/动画一次性', async () => {
    // Module drawer: add/remove rows, failed save with conflict, no rebuild/animation replay.
    await click('[data-module="cooperation"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=module]")) && document.querySelector("#sheet-title")?.textContent === "合作须知"', 10000);
    await settle(220);
    await page.evaluate(`(() => {
      window.__moduleDrawerRef = document.querySelector('.sheet');
      window.__moduleDrawerAnims = [];
      window.__moduleDrawerHandler = event => { if (event.animationName !== 'spin') window.__moduleDrawerAnims.push(event.animationName); };
      document.addEventListener('animationstart', window.__moduleDrawerHandler, true);
    })()`);
    for (let index = 0; index < 6; index += 1) {
      await click('[data-action="add-home-item"]');
      await waitFor(`document.querySelectorAll('.sheet [data-home-item]').length === ${2 + index}`, 5000);
    }
    await settle();
    await fill('.sheet [data-home-item] .coop-title', '暂改标题');
    await page.evaluate(`(() => {
      const inputs = [...document.querySelectorAll('.sheet [data-home-item] .coop-title')];
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      inputs.forEach((input, index) => {
        if (input.value.trim()) return;
        setter.call(input, '协作条款 ' + (index + 1));
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    })()`);
    const drawerBase = await page.evaluate(`(() => {
      const sheet = document.querySelector('.sheet'); const body = sheet.querySelector('.sheet-body');
      const max = Math.max(0, body.scrollHeight - body.clientHeight);
      const first = document.querySelector('.sheet [data-home-item] .coop-title');
      first?.focus();
      body.scrollTop = Math.min(60, max);
      return { rows: document.querySelectorAll('.sheet [data-home-item]').length, max, top: body.scrollTop, sameSheet: sheet === window.__moduleDrawerRef, activeIsFirst: document.activeElement === first };
    })()`);
    check('redesign-module-drawer: 增行后可滚动并设置 scrollTop/聚焦首行', drawerBase.rows === 7 && drawerBase.max > 0 && drawerBase.top > 0 && drawerBase.sameSheet === true && drawerBase.activeIsFirst === true, drawerBase);
    const readModuleDrawer = () => page.evaluate(`(() => {
      const sheet = document.querySelector('.sheet'); const body = sheet?.querySelector('.sheet-body'); const input = sheet?.querySelector('.sheet [data-home-item] .coop-title'); const titles = [...(sheet?.querySelectorAll('.sheet [data-home-item] .coop-title') || [])]; const save = sheet?.querySelector('[data-action="save-module"]');
      return { sameSheet: Boolean(sheet) && sheet === window.__moduleDrawerRef, anims: [...(window.__moduleDrawerAnims || [])], top: body?.scrollTop ?? -1, firstValue: input?.value ?? null, activeIsFirst: Boolean(input) && document.activeElement === input, activeIsLast: titles.length > 0 && document.activeElement === titles[titles.length - 1], saveText: save?.textContent.trim() || '', saveDisabled: save ? save.disabled : null, conflict: Boolean(sheet?.querySelector('.conflict-panel')), rows: sheet?.querySelectorAll('[data-home-item]').length || 0 };
    })()`);

    await click('[data-action="add-home-item"]');
    await waitFor('document.querySelectorAll(".sheet [data-home-item]").length === 8', 5000);
    let moduleState = await readModuleDrawer();
    check('redesign-module-drawer: 添加行不重建 sheet/不重播动画/保留首行值并聚焦新行', moduleState.sameSheet === true && moduleState.anims.length === 0 && moduleState.firstValue === '暂改标题' && moduleState.rows === 8 && moduleState.activeIsLast === true && moduleState.top > 0, moduleState);

    const removeBase = await page.evaluate(`(() => { const body = document.querySelector('.sheet-body'); const first = document.querySelector('.sheet [data-home-item] .coop-title'); first?.focus(); body.scrollTop = Math.min(60, Math.max(0, body.scrollHeight - body.clientHeight)); return { top: body.scrollTop, activeIsFirst: document.activeElement === first }; })()`);
    check('redesign-module-drawer: 删除前重新聚焦首行并设置 scrollTop', removeBase.activeIsFirst === true && removeBase.top > 0, removeBase);
    await page.evaluate("(() => { const rows = [...document.querySelectorAll('.sheet [data-home-item]')]; rows[rows.length - 1]?.querySelector('[data-remove-home-item]')?.click(); })()");
    await waitFor('document.querySelectorAll(".sheet [data-home-item]").length === 7', 5000);
    moduleState = await readModuleDrawer();
    check('redesign-module-drawer: 删除行不重建 sheet/不重播动画/保持 scrollTop、焦点与首行值', moduleState.sameSheet === true && moduleState.anims.length === 0 && moduleState.top === removeBase.top && moduleState.firstValue === '暂改标题' && moduleState.activeIsFirst === true, moduleState);

    await page.evaluate("document.querySelector('.sheet [data-home-item] .coop-title')?.focus()");
    const saveTop = await page.evaluate("(() => { const body = document.querySelector('.sheet-body'); body.scrollTop = Math.min(60, Math.max(0, body.scrollHeight - body.clientHeight)); return body.scrollTop; })()");
    addHold({ method: 'PUT', path: '/api/mobile/home/cooperation' });
    await click('[data-action="save-module"]');
    const heldModule = await waitForHeld(entry => entry.method === 'PUT' && entry.path === '/api/mobile/home/cooperation');
    await page.waitFor('document.querySelector("[data-action=save-module]")?.disabled === true && document.querySelector("[data-action=save-module]")?.textContent.includes("保存中")', 5000);
    moduleState = await readModuleDrawer();
    check('redesign-module-drawer: 保存开始仅局部忙碌态，不重建 sheet/不重播动画/保持 scrollTop 与输入焦点', moduleState.sameSheet === true && moduleState.anims.length === 0 && moduleState.top === saveTop && moduleState.firstValue === '暂改标题' && moduleState.activeIsFirst === true && moduleState.saveDisabled === true && moduleState.saveText === '保存中', moduleState);
    expectedStatusCount += 1;
    await fulfillHeld(heldModule, 409, { error: { code: 'business_source_changed', message: '资料已更新，请重试当前操作。' } });
    await waitFor('Boolean(document.querySelector(".sheet .conflict-panel")) && !document.querySelector("[data-action=save-module]")?.disabled', 10000);
    await settle();
    moduleState = await readModuleDrawer();
    check('redesign-module-drawer: 保存 409 冲突仅增量提示，不重建 sheet/不重播动画/保持 scrollTop、输入值与焦点', moduleState.sameSheet === true && moduleState.anims.length === 0 && moduleState.top === saveTop && moduleState.firstValue === '暂改标题' && moduleState.activeIsFirst === true && moduleState.conflict === true && moduleState.saveDisabled === false && moduleState.saveText === '保存修改' && moduleState.rows === 7, moduleState);
    performanceMetrics.push({ label: 'redesign-module-drawer', kind: 'drawer-no-replay', sheetSame: moduleState.sameSheet, animationStarts: moduleState.anims.length, scrollTop: moduleState.top, scrollTopExpected: saveTop });

    await click('[data-sheet-close]');
    await waitFor('Boolean(document.querySelector("#dialog-root [role=dialog]")) && document.querySelector("#dialog-title")?.textContent === "放弃未保存修改？"', 10000);
    await click('#dialog-root [data-dialog-submit]');
    await waitFor('!document.querySelector(".sheet") && !document.querySelector("#dialog-root [role=dialog]")', 10000);
    await settle();
    await page.evaluate("document.removeEventListener('animationstart', window.__moduleDrawerHandler, true)");
    const serverCoop = await mobileNode('/home');
    const coop = serverCoop.data?.home?.modules?.cooperation;
    check('redesign-module-drawer: 放弃修改后服务端合作须知保持 1 项原内容', serverCoop.status === 200 && coop && Array.isArray(coop.items) && coop.items.length === 1 && coop.items[0].title === '交期', coop);

    await page.evaluate("(() => { window.__reopenDrawerAnims = []; window.__reopenDrawerHandler = event => { if (event.animationName !== 'spin') window.__reopenDrawerAnims.push(event.animationName); }; document.addEventListener('animationstart', window.__reopenDrawerHandler, true); })()");
    await click('[data-module="cooperation"]');
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=module]"))', 10000);
    await waitFor('window.__reopenDrawerAnims.includes("sheet-up") && window.__reopenDrawerAnims.includes("mask-in")', 3000).catch(() => {});
    await settle();
    const reopenedModule = await page.evaluate("(() => { document.removeEventListener('animationstart', window.__reopenDrawerHandler, true); const counts = window.__reopenDrawerAnims.reduce((acc, name) => { acc[name] = (acc[name] || 0) + 1; return acc; }, {}); return { counts, newSheet: document.querySelector('.sheet') !== window.__moduleDrawerRef, rows: document.querySelectorAll('.sheet [data-home-item]').length }; })()");
    check('redesign-module-drawer: 关闭后重新打开新 sheet 且入场动画只播放一次', reopenedModule.newSheet === true && reopenedModule.counts['sheet-up'] === 1 && reopenedModule.counts['mask-in'] === 1 && reopenedModule.rows === 1, reopenedModule);
    performanceMetrics.push({ label: 'redesign-module-drawer-reopen', kind: 'drawer-reopen-animation', animationCounts: reopenedModule.counts, newSheet: reopenedModule.newSheet });
    await click('[data-sheet-close]');
    await waitFor('!document.querySelector(".sheet")', 10000);
    await settle();

    // Product drawer: category/featured local updates, no tag UI or /tags requests, failed save, reopen animation once.
    await click('[data-nav="products"]');
    await waitFor('document.querySelectorAll(".product-card").length === 4 && !document.querySelector(".loading-state")', 15000);
    await settle();
    const p1Before = (await mobileNode('/products/' + encodeURIComponent(p1.id))).data?.product || {};
    const productDrawerMark = await apiMark();
    await click(`[data-product-edit="${p1.id}"]`);
    await waitFor(`Boolean(document.querySelector(".sheet[data-sheet=product]")) && document.querySelector('#product-form [data-bind="name"]')?.value === ${JSON.stringify(p1.name)} && document.querySelectorAll(".tag-chip, #product-form [data-tags-section], [data-product-tag], [data-action='new-tag'], [data-action='reload-tags']").length === 0`, 15000);
    await settle(200);
    const productDrawerCalls = (await callsSince(productDrawerMark)).map(call => call.path);
    check('redesign-product-drawer: 打开编辑抽屉仅请求款式与分类，不请求 /tags 且无展示标签控件',
      productDrawerCalls.includes('/api/mobile/products/' + encodeURIComponent(p1.id)) && productDrawerCalls.includes('/api/mobile/categories') && !productDrawerCalls.includes('/api/mobile/tags'),
      productDrawerCalls);
    await page.evaluate(`(() => {
      window.__productDrawerRef = document.querySelector('.sheet');
      window.__productDrawerAnims = [];
      window.__productDrawerHandler = event => { if (event.animationName !== 'spin') window.__productDrawerAnims.push(event.animationName); };
      document.addEventListener('animationstart', window.__productDrawerHandler, true);
    })()`);
    const measureProductBase = () => page.evaluate(`(() => { const body = document.querySelector('.sheet-body'); const max = Math.max(0, body.scrollHeight - body.clientHeight); body.scrollTop = Math.min(60, max); const name = document.querySelector('#product-form [data-bind="name"]'); name?.focus(); return { max, top: body.scrollTop, name: name?.value || '', focused: document.activeElement === name }; })()`);
    let productBase = await measureProductBase();
    let productViewportAdjusted = false;
    if (productBase.max === 0) {
      await setViewport(390, 560, true);
      await settle(160);
      productViewportAdjusted = true;
      productBase = await measureProductBase();
    }
    check('redesign-product-drawer: 内容区可滚动并设置 scrollTop、聚焦名称', productBase.max > 0 && productBase.top > 0 && productBase.focused === true && productBase.name === p1.name, productBase);
    const readProductDrawer = () => page.evaluate(`(() => {
      const sheet = document.querySelector('.sheet'); const body = sheet?.querySelector('.sheet-body'); const name = sheet?.querySelector('#product-form [data-bind="name"]'); const save = sheet?.querySelector('[data-action="save-product"]'); const error = sheet?.querySelector('.form-error');
      return { sameSheet: Boolean(sheet) && sheet === window.__productDrawerRef, anims: [...(window.__productDrawerAnims || [])], top: body?.scrollTop ?? -1, nameValue: name?.value ?? null, activeIsName: document.activeElement === name, saveText: save?.textContent.trim() || '', saveDisabled: save ? save.disabled : null, errorHidden: error ? error.hidden : null, errorText: error?.textContent.trim() || '', catPressed: Object.fromEntries([...(sheet?.querySelectorAll('[data-product-category-choice]') || [])].map(button => [button.dataset.productCategoryChoice, button.getAttribute('aria-pressed')])), tagControls: sheet ? sheet.querySelectorAll('[data-product-tag], [data-tags-section], [data-action="new-tag"], [data-action="reload-tags"], .tag-chip').length : 0, featuredChecked: sheet?.querySelector('[data-switch="featured"]')?.getAttribute('aria-checked') ?? null };
    })()`);
    let productState = await readProductDrawer();

    await click(`[data-product-category-choice="${catB.id}"]`);
    await waitFor(`document.querySelector('[data-product-category-choice="${catB.id}"]')?.getAttribute('aria-pressed') === 'true'`, 5000);
    productState = await readProductDrawer();
    check('redesign-product-drawer: 切换分类不重建 sheet/不重播动画/保持 scrollTop、名称值与焦点', productState.sameSheet === true && productState.anims.length === 0 && productState.top === productBase.top && productState.nameValue === p1.name && productState.activeIsName === true && productState.catPressed[catB.id] === 'true' && productState.catPressed[catA.id] === 'false', productState);
    check('redesign-product-drawer: 抽屉内无展示标签/新建标签控件且全程未请求 /tags',
      productState.tagControls === 0 && productState.sameSheet === true && productState.top === productBase.top && !(await callsSince(productDrawerMark)).some(call => call.path === '/api/mobile/tags'),
      { tagControls: productState.tagControls, top: productState.top, paths: (await callsSince(productDrawerMark)).map(call => call.path) });
    const featuredBefore = productState.featuredChecked;
    await click('[data-switch="featured"]');
    await waitFor(`document.querySelector('[data-switch="featured"]')?.getAttribute('aria-checked') === '${featuredBefore === 'true' ? 'false' : 'true'}'`, 5000);
    productState = await readProductDrawer();
    check('redesign-product-drawer: 切换主打开关不重建 sheet/不重播动画/保持 scrollTop、名称值与焦点', productState.sameSheet === true && productState.anims.length === 0 && productState.top === productBase.top && productState.nameValue === p1.name && productState.activeIsName === true && productState.featuredChecked === (featuredBefore === 'true' ? 'false' : 'true'), productState);

    addHold({ method: 'PUT', path: '/api/mobile/products/' + p1.id });
    await click('[data-action="save-product"]');
    const heldProduct = await waitForHeld(entry => entry.method === 'PUT' && entry.path === '/api/mobile/products/' + p1.id);
    const productSaveCall = (await callsSince(productDrawerMark)).find(call => call.path === '/api/mobile/products/' + encodeURIComponent(p1.id) && call.method === 'PUT');
    const productSaveBody = productSaveCall?.body ? JSON.parse(productSaveCall.body) : {};
    check('redesign-product-drawer: 保存 PUT 不含 tagIds 且字段规范',
      Boolean(productSaveCall) && !Object.hasOwn(productSaveBody, 'tagIds') && Object.keys(productSaveBody).sort().join(',') === 'categoryId,description,featured,mediaIds,name,sku', Object.keys(productSaveBody));
    await page.waitFor('document.querySelector("[data-action=save-product]")?.disabled === true && document.querySelector("[data-action=save-product]")?.textContent.includes("保存中")', 5000);
    productState = await readProductDrawer();
    check('redesign-product-drawer: 保存开始仅局部忙碌态，不重建 sheet/不重播动画/保持 scrollTop 与输入焦点', productState.sameSheet === true && productState.anims.length === 0 && productState.top === productBase.top && productState.nameValue === p1.name && productState.activeIsName === true && productState.saveDisabled === true && productState.saveText === '保存中', productState);
    expectedStatusCount += 1;
    await fulfillHeld(heldProduct, 500, { error: { code: 'local_test_failure', message: '保存失败，请重试。' } });
    await waitFor('Boolean(document.querySelector(".sheet .form-error:not([hidden])")) && (document.querySelector(".sheet .form-error")?.textContent || "").includes("保存失败，请重试。") && !document.querySelector("[data-action=save-product]")?.disabled', 10000);
    await settle();
    productState = await readProductDrawer();
    check('redesign-product-drawer: 保存失败仅局部错误提示，不重建 sheet/不重播动画/保持 scrollTop、名称值与焦点', productState.sameSheet === true && productState.anims.length === 0 && productState.top === productBase.top && productState.nameValue === p1.name && productState.activeIsName === true && productState.errorHidden === false && productState.errorText.includes('保存失败，请重试。') && productState.saveDisabled === false && productState.saveText === '保存修改', productState);
    performanceMetrics.push({ label: 'redesign-product-drawer', kind: 'drawer-no-replay', sheetSame: productState.sameSheet, animationStarts: productState.anims.length, scrollTop: productState.top, scrollTopExpected: productBase.top });

    await click('[data-sheet-close]');
    await waitFor('Boolean(document.querySelector("#dialog-root [role=dialog]")) && document.querySelector("#dialog-title")?.textContent === "放弃未保存修改？"', 10000);
    await click('#dialog-root [data-dialog-submit]');
    await waitFor('!document.querySelector(".sheet") && !document.querySelector("#dialog-root [role=dialog]")', 10000);
    await settle();
    await page.evaluate("document.removeEventListener('animationstart', window.__productDrawerHandler, true)");
    const p1After = (await mobileNode('/products/' + encodeURIComponent(p1.id))).data?.product || {};
    checkEqual('redesign-product-drawer: 放弃修改后服务端款式保持原分类/标签/主打/名称', {
      categoryId: p1After.categoryId, tagIds: [...(p1After.tagIds || [])].sort(), featured: p1After.featured, name: p1After.name,
    }, {
      categoryId: p1Before.categoryId, tagIds: [...(p1Before.tagIds || [])].sort(), featured: p1Before.featured, name: p1Before.name,
    });

    await page.evaluate("(() => { window.__productReopenAnims = []; window.__productReopenHandler = event => { if (event.animationName !== 'spin') window.__productReopenAnims.push(event.animationName); }; document.addEventListener('animationstart', window.__productReopenHandler, true); })()");
    await click(`[data-product-edit="${p1.id}"]`);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product]"))', 10000);
    await waitFor('window.__productReopenAnims.includes("sheet-up") && window.__productReopenAnims.includes("mask-in")', 3000).catch(() => {});
    await settle();
    const reopenedProduct = await page.evaluate("(() => { document.removeEventListener('animationstart', window.__productReopenHandler, true); const counts = window.__productReopenAnims.reduce((acc, name) => { acc[name] = (acc[name] || 0) + 1; return acc; }, {}); return { counts, newSheet: document.querySelector('.sheet') !== window.__productDrawerRef }; })()");
    check('redesign-product-drawer: 关闭后重新打开新 sheet 且入场动画只播放一次', reopenedProduct.newSheet === true && reopenedProduct.counts['sheet-up'] === 1 && reopenedProduct.counts['mask-in'] === 1, reopenedProduct);
    performanceMetrics.push({ label: 'redesign-product-drawer-reopen', kind: 'drawer-reopen-animation', animationCounts: reopenedProduct.counts, newSheet: reopenedProduct.newSheet });
    await click('[data-sheet-close]');
    await waitFor('!document.querySelector(".sheet[data-sheet=product]")', 10000);
    await settle();
    if (productViewportAdjusted) { await setViewport(390, 844, true); await settle(160); }

    // Showcase panel (v2): local updates, scroll/focus/selection retention, failed save keeps dialog and is retryable.
    await click('[data-nav="card"]');
    await waitFor('Boolean(document.querySelector("[data-card-poster-preview]")) && document.querySelector("[data-card-poster-preview]").complete && document.querySelector("[data-card-poster-preview]").naturalWidth === 750 && Boolean(document.querySelector("[data-card-rule=showcase]")) && !document.querySelector(".loading-state")', 25000);
    const cardRuleBeforeShowcase409 = await page.evaluate(`(() => {
      const rule = document.querySelector('#app [data-card-rule="showcase"]');
      return { small: rule?.querySelector('small')?.textContent.trim() || '', summary: rule?.querySelector('[data-rule-summary]')?.textContent.trim() || '' };
    })()`);
    checkEqual('redesign-showcase-panel: 进入前名片规则副标题为 2 个栏目 · 共展示 3 款', cardRuleBeforeShowcase409, { small: '2 个栏目 · 共展示 3 款', summary: '3 款' });
    await settle();
    await click('[data-card-rule="showcase"]');
    await waitFor('Boolean(document.querySelector("#dialog-root [role=dialog]")) && document.querySelector("#dialog-title")?.textContent === "对外展示设置" && document.querySelectorAll("[data-showcase-column]").length === 2 && Boolean(document.querySelector("[data-showcase-summary]"))', 10000);
    await settle(180);
    const setupShowcase = () => page.evaluate(`(() => {
      const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]');
      const columnA = dialog?.querySelector('[data-showcase-column="new"]');
      if (!dialog || !columnA) return { ok: false };
      window.__showcaseDialog = dialog; window.__showcaseColumnA = columnA;
      columnA.focus();
      const body = dialog.querySelector('.dialog-body');
      const max = Math.max(0, body.scrollHeight - body.clientHeight);
      body.scrollTop = Math.min(24, max);
      const summary = dialog.querySelector('[data-showcase-summary]');
      const columns = [...dialog.querySelectorAll('[data-showcase-column]')].map(button => ({ id: button.dataset.showcaseColumn, text: (button.querySelector('.showcase-column-inner')?.textContent || button.textContent).trim(), selected: button.getAttribute('aria-selected') }));
      return { ok: true, max, top: body.scrollTop, columnId: columnA.dataset.showcaseColumn, columns, summaryProducts: summary?.dataset.products || '', summaryText: summary?.textContent.trim() || '', summaryColumns: summary?.dataset.columns || '', resetCount: dialog.querySelectorAll('[data-showcase-reset]').length, legacyTagCount: dialog.querySelectorAll('[data-showcase-tag]').length, rows: [...dialog.querySelectorAll('[data-showcase-product]')].map(row => ({ key: row.dataset.showcaseProduct, checked: row.getAttribute('aria-checked'), state: row.querySelector('.showcase-row-state')?.textContent || '' })) };
    })()`);
    let showcaseSetup = await setupShowcase();
    let showcaseAdjusted = false;
    if (showcaseSetup.max < 450) {
      await setViewport(390, 560, true);
      await settle(160);
      showcaseAdjusted = true;
      showcaseSetup = await setupShowcase();
    }
    const setupP3Row = showcaseSetup.rows.find(row => row.key === 'new:' + p3.id);
    check('redesign-showcase-panel: 面板与 2 栏目/款式行存在且内容区可滚动',
      showcaseSetup.ok === true && showcaseSetup.columns.length === 2
      && showcaseSetup.columns[0].id === 'new' && showcaseSetup.columns[0].selected === 'true' && showcaseSetup.columns[0].text === '新款（3）'
      && showcaseSetup.columns[1].id === 'hot' && showcaseSetup.columns[1].selected === 'false' && showcaseSetup.columns[1].text === '热销（0）'
      && showcaseSetup.resetCount === 0 && showcaseSetup.legacyTagCount === 0
      && showcaseSetup.summaryColumns === '2' && showcaseSetup.summaryProducts === '3' && showcaseSetup.summaryText === '已选展示 3 款'
      && showcaseSetup.max > 0 && showcaseSetup.top > 0
      && showcaseSetup.rows.length === 4 && showcaseSetup.rows.filter(row => row.checked === 'true').length === 3
      && setupP3Row?.checked === 'false' && setupP3Row?.state === '未展示', showcaseSetup);
    const showcaseRowKey = showcaseSetup.rows.find(row => row.checked === 'true').key;
    await click(`[data-showcase-product="${showcaseRowKey}"]`);
    await waitFor(`document.querySelector('[data-showcase-product="${showcaseRowKey}"]')?.getAttribute("aria-checked") === "false" && document.querySelector('[data-showcase-column="new"] .showcase-column-inner')?.textContent === "新款（2）"`);
    let showcaseState = await page.evaluate(`(() => {
      const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const body = dialog.querySelector('.dialog-body');
      const row = [...dialog.querySelectorAll('[data-showcase-product]')].find(el => el.dataset.showcaseProduct === ${JSON.stringify(showcaseRowKey)});
      const summary = dialog.querySelector('[data-showcase-summary]'); const all = dialog.querySelector('[data-showcase-all]');
      return { sameDialog: dialog === window.__showcaseDialog, sameColumnFocus: document.activeElement === window.__showcaseColumnA, rowChecked: row?.getAttribute('aria-checked'), rowState: row?.querySelector('.showcase-row-state')?.textContent || '', newText: dialog.querySelector('[data-showcase-column="new"] .showcase-column-inner')?.textContent || '', hotText: dialog.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent || '', all: all?.getAttribute('aria-checked'), mixed: all?.querySelector('.checkbox-visual')?.classList.contains('is-mixed') === true, checkedVisual: all?.querySelector('.checkbox-visual')?.classList.contains('is-checked') === true, summaryProducts: summary?.dataset.products || '', summaryText: summary?.textContent.trim() || '', top: body.scrollTop };
    })()`);
    check('redesign-showcase-panel: 单款取消展示局部更新行/栏计数/并集摘要，不重建 dialog/不丢栏目焦点/保持 scrollTop',
      showcaseState.sameDialog === true && showcaseState.sameColumnFocus === true && showcaseState.rowChecked === 'false' && showcaseState.rowState === '未展示'
      && showcaseState.newText === '新款（2）' && showcaseState.hotText === '热销（0）' && showcaseState.all === 'mixed' && showcaseState.mixed === true && showcaseState.checkedVisual === false
      && showcaseState.summaryProducts === '2' && showcaseState.summaryText === '已选展示 2 款' && showcaseState.top === showcaseSetup.top, showcaseState);
    await click(`[data-showcase-product="${showcaseRowKey}"]`);
    await waitFor(`document.querySelector('[data-showcase-product="${showcaseRowKey}"]')?.getAttribute("aria-checked") === "true" && document.querySelector('[data-showcase-summary]')?.dataset.products === '3'`);
    showcaseState = await page.evaluate(`(() => { const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const body = dialog.querySelector('.dialog-body'); const row = [...dialog.querySelectorAll('[data-showcase-product]')].find(el => el.dataset.showcaseProduct === ${JSON.stringify(showcaseRowKey)}); const summary = dialog.querySelector('[data-showcase-summary]'); const all = dialog.querySelector('[data-showcase-all]'); return { sameDialog: dialog === window.__showcaseDialog, sameColumnFocus: document.activeElement === window.__showcaseColumnA, rowChecked: row?.getAttribute('aria-checked'), rowState: row?.querySelector('.showcase-row-state')?.textContent || '', newText: dialog.querySelector('[data-showcase-column="new"] .showcase-column-inner')?.textContent || '', all: all?.getAttribute('aria-checked'), mixed: all?.querySelector('.checkbox-visual')?.classList.contains('is-mixed') === true, summaryProducts: summary?.dataset.products || '', summaryText: summary?.textContent.trim() || '', top: body.scrollTop }; })()`);
    check('redesign-showcase-panel: 恢复展示后摘要与款式行还原，dialog/栏目焦点保持',
      showcaseState.sameDialog === true && showcaseState.sameColumnFocus === true && showcaseState.rowChecked === 'true' && showcaseState.rowState === '展示中'
      && showcaseState.newText === '新款（3）' && showcaseState.all === 'mixed' && showcaseState.mixed === true
      && showcaseState.summaryProducts === showcaseSetup.summaryProducts && showcaseState.summaryText === showcaseSetup.summaryText && showcaseState.top === showcaseSetup.top, showcaseState);
    await click('[data-showcase-column="hot"]');
    await waitFor(`document.querySelector('[data-showcase-column="hot"]')?.getAttribute("aria-selected") === "true" && document.querySelector('[data-showcase-column="new"]')?.getAttribute("aria-selected") === "false" && document.querySelectorAll('[data-showcase-product]').length === 4 && [...document.querySelectorAll('[data-showcase-product]')].every(row => row.dataset.showcaseProduct.startsWith("hot:"))`);
    showcaseState = await page.evaluate(`(() => {
      const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const body = dialog.querySelector('.dialog-body');
      const rows = [...dialog.querySelectorAll('[data-showcase-product]')]; const summary = dialog.querySelector('[data-showcase-summary]'); const all = dialog.querySelector('[data-showcase-all]');
      return { sameDialog: dialog === window.__showcaseDialog, sameColumnFocus: document.activeElement === window.__showcaseColumnA, newSelected: dialog.querySelector('[data-showcase-column="new"]')?.getAttribute('aria-selected'), hotSelected: dialog.querySelector('[data-showcase-column="hot"]')?.getAttribute('aria-selected'), newText: dialog.querySelector('[data-showcase-column="new"] .showcase-column-inner')?.textContent || '', hotText: dialog.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent || '', all: all?.getAttribute('aria-checked'), rowsChecked: rows.filter(row => row.getAttribute('aria-checked') === 'true').length, summaryProducts: summary?.dataset.products || '', summaryText: summary?.textContent.trim() || '', top: body.scrollTop };
    })()`);
    check('redesign-showcase-panel: 切换热销栏目显示独立空栏状态，不重建 dialog/不丢栏目焦点/保持 scrollTop',
      showcaseState.sameDialog === true && showcaseState.sameColumnFocus === true && showcaseState.newSelected === 'false' && showcaseState.hotSelected === 'true'
      && showcaseState.newText === '新款（3）' && showcaseState.hotText === '热销（0）' && showcaseState.all === 'false' && showcaseState.rowsChecked === 0
      && showcaseState.summaryProducts === '3' && showcaseState.summaryText === '已选展示 3 款' && showcaseState.top === showcaseSetup.top, showcaseState);

    // Category filter in hot; rows stay unchecked and select-all disabled on empty category.
    await click(`[data-showcase-category="${catB.id}"]`);
    await waitFor(`document.querySelector('[data-showcase-category="${catB.id}"]')?.getAttribute("aria-pressed") === "true" && document.querySelectorAll("[data-showcase-product]").length === 1`);
    showcaseState = await page.evaluate(`(() => { const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); return { sameDialog: dialog === window.__showcaseDialog, sameColumnFocus: document.activeElement === window.__showcaseColumnA, rows: [...dialog.querySelectorAll('[data-showcase-product]')].map(row => row.dataset.showcaseProduct), all: dialog.querySelector('[data-showcase-all]')?.getAttribute('aria-checked'), top: dialog.querySelector('.dialog-body').scrollTop }; })()`);
    checkEqual('redesign-showcase-panel: 热销分类筛选仅显示该分类款式且保持局部状态',
      showcaseState, { sameDialog: true, sameColumnFocus: true, rows: ['hot:' + p2.id], all: 'false', top: showcaseSetup.top });
    await click(`[data-showcase-category="${catA.id}"]`);
    await waitFor(`document.querySelector('[data-showcase-category="${catA.id}"]')?.getAttribute("aria-pressed") === "true" && document.querySelectorAll("[data-showcase-product]").length === 3`);
    checkEqual('redesign-showcase-panel: 上衣分类含 3 款且热销均未勾选', await page.evaluate(`(() => { const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); return { rows: dialog.querySelectorAll('[data-showcase-product]').length, checked: [...dialog.querySelectorAll('[data-showcase-product]')].filter(row => row.getAttribute('aria-checked') === 'true').length, all: dialog.querySelector('[data-showcase-all]')?.getAttribute('aria-checked'), top: dialog.querySelector('.dialog-body').scrollTop }; })()`), { rows: 3, checked: 0, all: 'false', top: showcaseSetup.top });
    await click(`[data-showcase-category="${emptyShowcaseCategoryId}"]`);
    await waitFor(`document.querySelector('[data-showcase-category="${emptyShowcaseCategoryId}"]')?.getAttribute("aria-pressed") === "true" && document.querySelectorAll("[data-showcase-product]").length === 0`);
    const emptyState = await page.evaluate(`(() => { const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const body = dialog.querySelector('.dialog-body'); const max = Math.max(0, body.scrollHeight - body.clientHeight); return { hint: dialog.querySelector('[data-showcase-list] .hint')?.textContent.trim() || '', allDisabled: dialog.querySelector('[data-showcase-all]')?.disabled === true, all: dialog.querySelector('[data-showcase-all]')?.getAttribute('aria-checked'), sameDialog: dialog === window.__showcaseDialog, top: body.scrollTop, max }; })()`);
    check('redesign-showcase-panel: 空分类显示提示且全选禁用为 false，scrollTop 保持在可达范围', emptyState.hint === '该分类暂无上架款式' && emptyState.allDisabled === true && emptyState.all === 'false' && emptyState.sameDialog === true && emptyState.top === Math.min(showcaseSetup.top, emptyState.max), emptyState);
    const showcaseTopAfterEmpty = emptyState.top;
    await click('[data-showcase-category=""]');
    await waitFor(`document.querySelector('[data-showcase-category=""]')?.getAttribute("aria-pressed") === "true" && document.querySelectorAll("[data-showcase-product]").length === 4`);

    // Tri-state select-all transitions in hot (false -> all -> none -> mixed via single row -> none -> all -> mixed).
    await click('[data-showcase-all]');
    await waitFor(`document.querySelector('[data-showcase-all]')?.getAttribute("aria-checked") === "true" && [...document.querySelectorAll("[data-showcase-product]")].every(row => row.getAttribute("aria-checked") === "true") && document.querySelector('[data-showcase-summary]')?.dataset.products === '4'`);
    checkEqual('redesign-showcase-panel: 全选未勾选点击后选中热销全部 4 款，并集升为 4',
      await page.evaluate(`(() => { const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const all = dialog.querySelector('[data-showcase-all]'); return { hotText: dialog.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent || '', summaryProducts: dialog.querySelector('[data-showcase-summary]')?.dataset.products || '', summaryText: dialog.querySelector('[data-showcase-summary]')?.textContent.trim() || '', all: all?.getAttribute('aria-checked'), checkedVisual: all?.querySelector('.checkbox-visual')?.classList.contains('is-checked') === true, mixedVisual: all?.querySelector('.checkbox-visual')?.classList.contains('is-mixed') === true, sameDialog: dialog === window.__showcaseDialog, sameColumnFocus: document.activeElement === window.__showcaseColumnA, top: dialog.querySelector('.dialog-body').scrollTop }; })()`),
      { hotText: '热销（4）', summaryProducts: '4', summaryText: '已选展示 4 款', all: 'true', checkedVisual: true, mixedVisual: false, sameDialog: true, sameColumnFocus: true, top: showcaseTopAfterEmpty });
    await click('[data-showcase-all]');
    await waitFor(`document.querySelector('[data-showcase-all]')?.getAttribute("aria-checked") === "false" && [...document.querySelectorAll("[data-showcase-product]")].every(row => row.getAttribute("aria-checked") === "false") && document.querySelector('[data-showcase-summary]')?.dataset.products === '3'`);
    checkEqual('redesign-showcase-panel: 全选已勾选点击后清空热销栏，并集回到新款 3 款',
      await page.evaluate(`(() => { const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const all = dialog.querySelector('[data-showcase-all]'); return { hotText: dialog.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent || '', summaryProducts: dialog.querySelector('[data-showcase-summary]')?.dataset.products || '', all: all?.getAttribute('aria-checked'), checkedVisual: all?.querySelector('.checkbox-visual')?.classList.contains('is-checked') === true, mixedVisual: all?.querySelector('.checkbox-visual')?.classList.contains('is-mixed') === true, sameDialog: dialog === window.__showcaseDialog, top: dialog.querySelector('.dialog-body').scrollTop }; })()`),
      { hotText: '热销（0）', summaryProducts: '3', all: 'false', checkedVisual: false, mixedVisual: false, sameDialog: true, top: showcaseTopAfterEmpty });
    await click(`[data-showcase-product="hot:${p3.id}"]`);
    await waitFor(`document.querySelector('[data-showcase-product="hot:${p3.id}"]')?.getAttribute("aria-checked") === "true" && document.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent === "热销（1）"`);
    checkEqual('redesign-showcase-panel: 热销单款勾选呈现半选并让并集回升 4',
      await page.evaluate(`(() => { const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const all = dialog.querySelector('[data-showcase-all]'); const row = dialog.querySelector('[data-showcase-product="hot:${p3.id}"]'); return { rowChecked: row?.getAttribute('aria-checked'), rowState: row?.querySelector('.showcase-row-state')?.textContent || '', hotText: dialog.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent || '', newText: dialog.querySelector('[data-showcase-column="new"] .showcase-column-inner')?.textContent || '', summaryProducts: dialog.querySelector('[data-showcase-summary]')?.dataset.products || '', all: all?.getAttribute('aria-checked'), mixedVisual: all?.querySelector('.checkbox-visual')?.classList.contains('is-mixed') === true, sameDialog: dialog === window.__showcaseDialog, sameColumnFocus: document.activeElement === window.__showcaseColumnA, top: dialog.querySelector('.dialog-body').scrollTop }; })()`),
      { rowChecked: 'true', rowState: '展示中', hotText: '热销（1）', newText: '新款（3）', summaryProducts: '4', all: 'mixed', mixedVisual: true, sameDialog: true, sameColumnFocus: true, top: showcaseTopAfterEmpty });
    await click('[data-showcase-all]');
    await waitFor(`document.querySelector('[data-showcase-all]')?.getAttribute("aria-checked") === "false" && document.querySelector('[data-showcase-summary]')?.dataset.products === '3'`);
    await click('[data-showcase-all]');
    await waitFor(`document.querySelector('[data-showcase-all]')?.getAttribute("aria-checked") === "true" && [...document.querySelectorAll("[data-showcase-product]")].every(row => row.getAttribute("aria-checked") === "true") && document.querySelector('[data-showcase-summary]')?.dataset.products === '4'`);
    await click(`[data-showcase-product="hot:${p3.id}"]`);
    await waitFor(`document.querySelector('[data-showcase-product="hot:${p3.id}"]')?.getAttribute("aria-checked") === "false" && document.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent === "热销（3）" && document.querySelector('[data-showcase-summary]')?.dataset.products === '3'`);
    const pre409 = await page.evaluate(`(() => {
      const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const body = dialog.querySelector('.dialog-body');
      const summary = dialog.querySelector('[data-showcase-summary]'); const all = dialog.querySelector('[data-showcase-all]');
      return { sameDialog: dialog === window.__showcaseDialog, sameColumnFocus: document.activeElement === window.__showcaseColumnA, newText: dialog.querySelector('[data-showcase-column="new"] .showcase-column-inner')?.textContent || '', hotText: dialog.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent || '', summaryText: summary?.textContent.trim() || '', summaryProducts: summary?.dataset.products || '', summaryColumns: summary?.dataset.columns || '', all: all?.getAttribute('aria-checked'), mixed: all?.querySelector('.checkbox-visual')?.classList.contains('is-mixed') === true, top: body.scrollTop, rows: [...dialog.querySelectorAll('[data-showcase-product]')].map(row => ({ key: row.dataset.showcaseProduct, checked: row.getAttribute('aria-checked'), state: row.querySelector('.showcase-row-state')?.textContent || '' })) };
    })()`);
    checkEqual('redesign-showcase-panel: 分类/全选/单款操作全程局部 patch 回到双栏各 3 款（排除 p3）并保持焦点/scrollTop',
      { sameDialog: pre409.sameDialog, sameColumnFocus: pre409.sameColumnFocus, top: pre409.top, newText: pre409.newText, hotText: pre409.hotText, summaryText: pre409.summaryText, summaryProducts: pre409.summaryProducts, summaryColumns: pre409.summaryColumns, all: pre409.all, mixed: pre409.mixed, checkedCount: pre409.rows.filter(row => row.checked === 'true').length, p3Checked: pre409.rows.find(row => row.key === 'hot:' + p3.id)?.checked, p3State: pre409.rows.find(row => row.key === 'hot:' + p3.id)?.state },
      { sameDialog: true, sameColumnFocus: true, top: showcaseTopAfterEmpty, newText: '新款（3）', hotText: '热销（3）', summaryText: '已选展示 3 款', summaryProducts: '3', summaryColumns: '2', all: 'mixed', mixed: true, checkedCount: 3, p3Checked: 'false', p3State: '未展示' });

    addHold({ method: 'PUT', path: '/api/mobile/card' });
    await click('[data-showcase-save]');
    const heldShowcase = await waitForHeld(entry => entry.method === 'PUT' && entry.path === '/api/mobile/card');
    const showcaseBusy = await page.evaluate('(() => { const dialog = document.querySelector("#dialog-root .dialog[role=dialog]"); const save = dialog?.querySelector("[data-showcase-save]"); return { sameDialog: dialog === window.__showcaseDialog, saveDisabled: save?.disabled, saveText: save?.textContent.trim() || "" }; })()');
    check('redesign-showcase-panel: 保存开始仅局部忙碌态，不重建 dialog', showcaseBusy.sameDialog === true && showcaseBusy.saveDisabled === true && showcaseBusy.saveText.includes('保存中'), showcaseBusy);
    expectedStatusCount += 1;
    await fulfillHeld(heldShowcase, 409, { error: { code: 'business_source_changed', message: '对外展示保存失败，请重试。' } });
    await waitFor('Boolean(document.querySelector("#dialog-root [data-panel-error]:not([hidden])")) && (document.querySelector("#dialog-root [data-panel-error]")?.textContent || "").includes("对外展示保存失败，请重试。") && document.querySelector("#dialog-root [data-showcase-save]")?.disabled === false', 10000);
    await settle();
    const readShowcaseState = () => page.evaluate(`(() => {
      const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const body = dialog.querySelector('.dialog-body');
      const summary = dialog.querySelector('[data-showcase-summary]'); const save = dialog.querySelector('[data-showcase-save]'); const error = dialog.querySelector('[data-panel-error]'); const all = dialog.querySelector('[data-showcase-all]');
      return { sameDialog: dialog === window.__showcaseDialog, sameColumnFocus: document.activeElement === window.__showcaseColumnA, newText: dialog.querySelector('[data-showcase-column="new"] .showcase-column-inner')?.textContent || '', hotText: dialog.querySelector('[data-showcase-column="hot"] .showcase-column-inner')?.textContent || '', summaryProducts: summary?.dataset.products || '', summaryText: summary?.textContent.trim() || '', summaryColumns: summary?.dataset.columns || '', top: body.scrollTop, saveDisabled: save?.disabled, saveText: save?.textContent.trim() || '', errorHidden: error?.hidden, errorText: error?.textContent.trim() || '', all: all?.getAttribute('aria-checked'), mixed: all?.querySelector('.checkbox-visual')?.classList.contains('is-mixed') === true, rows: [...dialog.querySelectorAll('[data-showcase-product]')].map(row => ({ key: row.dataset.showcaseProduct, checked: row.getAttribute('aria-checked'), state: row.querySelector('.showcase-row-state')?.textContent || '' })) };
    })()`);
    showcaseState = await readShowcaseState();
    check('redesign-showcase-panel: 保存 409 仅局部错误提示，不重建 dialog/保留双栏选择/scrollTop 与栏目焦点',
      showcaseState.sameDialog === true && showcaseState.sameColumnFocus === true
      && showcaseState.newText === pre409.newText && showcaseState.hotText === pre409.hotText
      && showcaseState.summaryProducts === pre409.summaryProducts && showcaseState.summaryText === pre409.summaryText && showcaseState.summaryColumns === pre409.summaryColumns
      && showcaseState.top === pre409.top && showcaseState.saveDisabled === false && showcaseState.saveText === '保存修改'
      && showcaseState.errorHidden === false && showcaseState.errorText.includes('对外展示保存失败，请重试。')
      && showcaseState.all === pre409.all && showcaseState.mixed === pre409.mixed
      && JSON.stringify(showcaseState.rows) === JSON.stringify(pre409.rows), { showcaseState, pre409 });

    // Retry after 409 sends a v2 payload and keeps the dialog/selection stable when it fails again.
    const retryMark = await apiMark();
    addHold({ method: 'PUT', path: '/api/mobile/card' });
    await click('[data-showcase-save]');
    const heldRetry = await waitForHeld(entry => entry.method === 'PUT' && entry.path === '/api/mobile/card');
    const retryCall = (await callsSince(retryMark)).find(call => call.path === '/api/mobile/card' && call.method === 'PUT');
    const retryBody = retryCall?.body ? JSON.parse(retryCall.body) : {};
    const retryColumns = retryBody.showcase?.columns || {};
    const expectedRetryIds = [p1.id, p2.id, createdProductId].sort();
    expectedStatusCount += 1;
    await fulfillHeld(heldRetry, 409, { error: { code: 'business_source_changed', message: '对外展示保存失败，请重试。' } });
    await waitFor('Boolean(document.querySelector("#dialog-root [data-panel-error]:not([hidden])")) && (document.querySelector("#dialog-root [data-panel-error]")?.textContent || "").includes("对外展示保存失败，请重试。") && document.querySelector("#dialog-root [data-showcase-save]")?.textContent.trim() === "保存修改" && document.querySelector("#dialog-root [data-showcase-save]")?.disabled === false', 10000);
    await settle();
    const retryState = await readShowcaseState();
    check('redesign-showcase-panel: 409 后可重试保存，重试请求 v2 双栏目 payload 正确且失败后状态保持',
      Boolean(retryCall) && retryBody.showcase?.version === 2
      && Object.keys(retryColumns).join(',') === 'new,hot'
      && retryColumns.new?.mode === 'selected' && retryColumns.hot?.mode === 'selected'
      && JSON.stringify([...(retryColumns.new?.productIds || [])].sort()) === JSON.stringify(expectedRetryIds)
      && JSON.stringify([...(retryColumns.hot?.productIds || [])].sort()) === JSON.stringify(expectedRetryIds)
      && retryState.sameDialog === true && retryState.sameColumnFocus === true
      && retryState.summaryProducts === pre409.summaryProducts && retryState.summaryText === pre409.summaryText && retryState.top === pre409.top
      && retryState.saveDisabled === false && retryState.saveText === '保存修改' && retryState.errorHidden === false && retryState.errorText.includes('对外展示保存失败，请重试。')
      && JSON.stringify(retryState.rows) === JSON.stringify(pre409.rows), { retryBody, retryState, expectedRetryIds });

    performanceMetrics.push({ label: 'redesign-showcase-panel', kind: 'panel-no-rebuild', dialogSame: retryState.sameDialog, scrollTop: retryState.top, scrollTopExpected: pre409.top, viewportUsed: showcaseAdjusted ? '390x560' : '390x844', animationStarts: 0 });
    if (showcaseAdjusted) { await setViewport(390, 844, true); await settle(160); }
    await click('#dialog-root [data-dialog-close]');
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")', 10000);
    await settle();
    const cardAfterShowcase = await mobileNode('/card');
    const persistedShowcase = cardAfterShowcase.data?.showcase;
    const expectedPersistedIds = [p1.id, p2.id, createdProductId].sort();
    check('redesign-showcase-panel: 保存 409 后服务端 v2 对外展示保持原选款（新款 3 款、热销空栏）',
      cardAfterShowcase.status === 200 && persistedShowcase?.version === 2
      && persistedShowcase?.columns?.new?.mode === 'selected' && JSON.stringify([...(persistedShowcase.columns.new.productIds || [])].sort()) === JSON.stringify(expectedPersistedIds)
      && persistedShowcase?.columns?.hot?.mode === 'selected' && (persistedShowcase.columns.hot.productIds || []).length === 0,
      persistedShowcase);

    // Questionnaire panel: 4 -> 6 rows, required toggle and validation retain dialog/scroll/focus/value.
    await click('[data-nav="contact"]');
    await waitFor('Boolean(document.querySelector("[data-contact-preview]")) && Boolean(document.querySelector(".contact-rules")) && !document.querySelector(".loading-state")', 15000);
    await settle();
    await click('[data-card-rule="questionnaire"]');
    await waitFor('Boolean(document.querySelector("#dialog-root [role=dialog]")) && document.querySelector("#dialog-title")?.textContent === "访客问卷设置" && document.querySelectorAll("[data-questionnaire-row]").length === 4', 10000);
    await settle(180);
    const qSetup = await page.evaluate("(() => { const dialog = document.querySelector('#dialog-root .dialog[role=dialog]'); window.__qDialog = dialog; return { labels: [...dialog.querySelectorAll('[data-q-label]')].map(input => input.value) }; })()");
    checkEqual('redesign-questionnaire-panel: 初始 4 个问题文案', qSetup.labels, ['您的称呼', '微信号', '采购渠道/店铺名', '门店名称']);
    for (let index = 0; index < 2; index += 1) {
      await click('[data-q-add]');
      await waitFor(`document.querySelectorAll('[data-questionnaire-row]').length === ${5 + index}`, 5000);
    }
    await settle();
    const qViewport = await page.evaluate('({ width: innerWidth, height: innerHeight })');
    let qAdjusted = false;
    const measureQ = () => page.evaluate(`(() => { const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const body = dialog.querySelector('.dialog-body'); const input = dialog.querySelector('[data-q-label="1"]'); input?.focus(); const max = Math.max(0, body.scrollHeight - body.clientHeight); body.scrollTop = Math.min(48, max); return { sameDialog: dialog === window.__qDialog, max, top: body.scrollTop, rows: dialog.querySelectorAll('[data-questionnaire-row]').length, value: input?.value || '', focused: document.activeElement === input, required1: dialog.querySelector('[data-q-required="1"]')?.getAttribute('aria-pressed') }; })()`);
    let qGeometry = await measureQ();
    if (qGeometry.max === 0) {
      await setViewport(qViewport.width, 560, true);
      await settle(160);
      qAdjusted = true;
      qGeometry = await measureQ();
    }
    const qViewportUsed = qAdjusted ? `${qViewport.width}x560` : `${qViewport.width}x${qViewport.height}`;
    check(`redesign-questionnaire-panel: 添加至 6 项后内容区可滚动并设置 scrollTop/聚焦输入（视口 ${qViewportUsed}）`, qGeometry.sameDialog === true && qGeometry.rows === 6 && qGeometry.max > 0 && qGeometry.top > 0 && qGeometry.focused === true && qGeometry.value === '微信号' && qGeometry.required1 === 'true', qGeometry);
    await click('[data-q-required="1"]');
    await waitFor('document.querySelector("[data-q-required=\\"1\\"]")?.getAttribute("aria-pressed") === "false"', 5000);
    let qState = await page.evaluate(`(() => { const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const body = dialog.querySelector('.dialog-body'); const input = dialog.querySelector('[data-q-label="1"]'); return { sameDialog: dialog === window.__qDialog, rows: dialog.querySelectorAll('[data-questionnaire-row]').length, top: body.scrollTop, value: input?.value, focused: document.activeElement === input, required1: dialog.querySelector('[data-q-required="1"]')?.getAttribute('aria-pressed'), requiredText1: dialog.querySelector('[data-q-required="1"]')?.textContent.trim() || '' }; })()`);
    check('redesign-questionnaire-panel: 切换必填局部更新按钮，不重建 dialog/保持 scrollTop、输入值与焦点', qState.sameDialog === true && qState.rows === 6 && qState.top === qGeometry.top && qState.value === '微信号' && qState.focused === true && qState.required1 === 'false' && qState.requiredText1 === '选填', qState);
    await click('[data-q-required="1"]');
    await waitFor('document.querySelector("[data-q-required=\\"1\\"]")?.getAttribute("aria-pressed") === "true"', 5000);
    const qReqMark = await apiMark();
    await click('[data-questionnaire-save]');
    await waitFor('Boolean(document.querySelector("#dialog-root [data-panel-error]:not([hidden])")) && (document.querySelector("#dialog-root [data-panel-error]")?.textContent || "").includes("请填写每个问题的文案。")', 5000);
    await settle();
    qState = await page.evaluate(`(() => { const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const body = dialog.querySelector('.dialog-body'); const input = dialog.querySelector('[data-q-label="1"]'); const error = dialog.querySelector('[data-panel-error]'); return { sameDialog: dialog === window.__qDialog, rows: dialog.querySelectorAll('[data-questionnaire-row]').length, top: body.scrollTop, value: input?.value, focused: document.activeElement === input, errorHidden: error?.hidden, errorText: error?.textContent.trim() || '' }; })()`);
    check('redesign-questionnaire-panel: 保存校验失败仅局部错误提示，不重建 dialog/保持 scrollTop、输入焦点', qState.sameDialog === true && qState.rows === 6 && qState.top === qGeometry.top && qState.value === '微信号' && qState.focused === true && qState.errorHidden === false && qState.errorText.includes('请填写每个问题的文案。'), qState);
    checkEqual('redesign-questionnaire-panel: 校验失败不发问卷 PUT', (await callsSince(qReqMark)).filter(call => call.path === '/api/mobile/card/questionnaire' && call.method === 'PUT').length, 0);
    for (const index of [5, 4]) {
      await click(`[data-q-delete="${index}"]`);
      await waitFor(`document.querySelectorAll('[data-questionnaire-row]').length === ${index}`, 5000);
    }
    await pendingWait(100);
    qState = await page.evaluate("(() => { const dialog = document.querySelector('#dialog-root .dialog[role=dialog]'); return { sameDialog: dialog === window.__qDialog, rows: dialog.querySelectorAll('[data-questionnaire-row]').length, labels: [...dialog.querySelectorAll('[data-q-label]')].map(input => input.value) }; })()");
    check('redesign-questionnaire-panel: 删除新增行仅局部替换列表，不重建 dialog 且原 4 项恢复', qState.sameDialog === true && qState.rows === 4 && JSON.stringify(qState.labels) === JSON.stringify(['您的称呼', '微信号', '采购渠道/店铺名', '门店名称']), qState);
    if (qAdjusted) { await setViewport(qViewport.width, qViewport.height, true); await settle(160); }
    performanceMetrics.push({ label: 'redesign-questionnaire-panel', kind: 'panel-no-rebuild', dialogSame: qState.sameDialog, scrollTop: qGeometry.top, scrollTopExpected: qGeometry.top, viewportUsed: qViewportUsed, animationStarts: 0 });
    await click('#dialog-root [data-dialog-close]');
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")', 10000);
    await settle();
    const questionnaireAfter = await mobileNode('/card');
    check('redesign-questionnaire-panel: 未保存关闭后服务端问卷保持 4 项', questionnaireAfter.status === 200 && JSON.stringify(questionnaireAfter.data?.questionnaire?.fields?.map(field => field.label)) === JSON.stringify(['您的称呼', '微信号', '采购渠道/店铺名', '门店名称']), questionnaireAfter.data?.questionnaire);

    // Notification panel: default collapsed, expand/collapse preserves value/focus, no dialog rebuild.
    await click('[data-card-rule="notifications"]');
    await waitFor('Boolean(document.querySelector("[data-notification-status-chip]")) && !document.querySelector("[data-notification-save]")?.disabled', 15000);
    await settle(200);
    const notifyCollapsed = await page.evaluate(`(() => {
      const dialog = document.querySelector('#dialog-root [role=dialog]');
      const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { width: r.width, height: r.height }; };
      const read = key => {
        const trigger = dialog.querySelector('[data-notification-accordion="' + key + '"]');
        const panel = dialog.querySelector('[data-notification-panel="' + key + '"]');
        return { expanded: trigger?.getAttribute('aria-expanded') ?? null, open: panel?.dataset.open ?? '', inert: panel ? panel.hasAttribute('inert') : null, ariaHidden: panel?.getAttribute('aria-hidden') ?? null, height: panel ? rect(panel).height : null, transitionDuration: panel ? getComputedStyle(panel).transitionDuration : '', triggerHeight: trigger ? rect(trigger).height : 0 };
      };
      const chip = dialog.querySelector('[data-notification-status-chip]');
      const group = dialog.querySelector('[data-notification-group]');
      window.__notifyDialog = dialog; window.__notifyChip = chip; window.__notifyNotice = dialog.querySelector('[data-notification-notice]');
      return { bind: read('bind'), example: read('example'), chipText: chip?.textContent.trim() || '', chipVisible: Boolean(chip) && rect(chip).width > 1 && rect(chip).height > 1 && !chip.closest('[hidden]'), groupValue: group?.value ?? null, dialogCount: document.querySelectorAll('#dialog-root [role="dialog"]').length };
    })()`);
    checkEqual('redesign-notification: 手风琴默认折叠 bind', { expanded: notifyCollapsed.bind.expanded, open: notifyCollapsed.bind.open, inert: notifyCollapsed.bind.inert, ariaHidden: notifyCollapsed.bind.ariaHidden, heightAtMostOne: notifyCollapsed.bind.height <= 1 }, { expanded: 'false', open: 'false', inert: true, ariaHidden: 'true', heightAtMostOne: true });
    checkEqual('redesign-notification: 手风琴默认折叠 example', { expanded: notifyCollapsed.example.expanded, open: notifyCollapsed.example.open, inert: notifyCollapsed.example.inert, ariaHidden: notifyCollapsed.example.ariaHidden, heightAtMostOne: notifyCollapsed.example.height <= 1 }, { expanded: 'false', open: 'false', inert: true, ariaHidden: 'true', heightAtMostOne: true });
    check('redesign-notification: 默认折叠使用 0.22s 过渡，状态胶囊可见且手风琴热区 >= 43px', notifyCollapsed.bind.transitionDuration.includes('0.22s') && notifyCollapsed.example.transitionDuration.includes('0.22s') && notifyCollapsed.chipText === '已验证' && notifyCollapsed.chipVisible === true && notifyCollapsed.bind.triggerHeight >= 43 && notifyCollapsed.example.triggerHeight >= 43 && notifyCollapsed.dialogCount === 1, notifyCollapsed);
    checkEqual('redesign-notification: 已绑定群名已回显', notifyCollapsed.groupValue, '合成客服群');

    await click('[data-notification-accordion="bind"]');
    await waitFor('document.querySelector("[data-notification-accordion=bind]")?.getAttribute("aria-expanded") === "true" && document.querySelector("[data-notification-panel=bind]")?.getBoundingClientRect().height > 20', 5000);
    await settle(280);
    await click('[data-notification-accordion="example"]');
    await waitFor('document.querySelector("[data-notification-accordion=example]")?.getAttribute("aria-expanded") === "true" && document.querySelector("[data-notification-panel=example]")?.getBoundingClientRect().height > 20', 5000);
    await settle(280);
    await fill('[data-notification-group]', '折叠保留检查');
    await page.evaluate("document.querySelector('[data-notification-accordion=\"bind\"]')?.focus()");
    const readNotifyStable = () => page.evaluate(`(() => {
      const dialog = document.querySelector('#dialog-root [role=dialog]'); const body = dialog?.querySelector('.dialog-body'); const group = dialog?.querySelector('[data-notification-group]'); const webhook = dialog?.querySelector('[data-notification-webhook]'); const error = dialog?.querySelector('[data-panel-error]');
      return { sameDialog: dialog === window.__notifyDialog, sameChip: dialog?.querySelector('[data-notification-status-chip]') === window.__notifyChip, sameNotice: dialog?.querySelector('[data-notification-notice]') === window.__notifyNotice, bindExpanded: dialog?.querySelector('[data-notification-accordion="bind"]')?.getAttribute('aria-expanded'), exampleExpanded: dialog?.querySelector('[data-notification-accordion="example"]')?.getAttribute('aria-expanded'), exampleInert: dialog?.querySelector('[data-notification-panel="example"]')?.hasAttribute('inert'), groupValue: group?.value ?? null, webhookValue: webhook?.value ?? null, activeIsBind: document.activeElement === dialog?.querySelector('[data-notification-accordion="bind"]'), activeIsGroup: document.activeElement === group, enabled: dialog?.querySelector('[data-notification-enabled]')?.getAttribute('aria-checked'), top: body?.scrollTop ?? -1, errorHidden: error?.hidden, errorText: error?.textContent.trim() || '' };
    })()`);

    await click('[data-notification-accordion="example"]');
    await waitFor('document.querySelector("[data-notification-accordion=example]")?.getAttribute("aria-expanded") === "false" && document.querySelector("[data-notification-panel=example]")?.getBoundingClientRect().height <= 1', 5000);
    await settle(280);
    let notifyState = await readNotifyStable();
    check('redesign-notification: 折叠 example 保留 bind 输入值、焦点与 dialog 节点', notifyState.sameDialog === true && notifyState.sameChip === true && notifyState.sameNotice === true && notifyState.bindExpanded === 'true' && notifyState.exampleExpanded === 'false' && notifyState.exampleInert === true && notifyState.groupValue === '折叠保留检查' && notifyState.activeIsBind === true, notifyState);
    await click('[data-notification-accordion="example"]');
    await waitFor('document.querySelector("[data-notification-accordion=example]")?.getAttribute("aria-expanded") === "true" && document.querySelector("[data-notification-panel=example]")?.getBoundingClientRect().height > 20', 5000);
    await settle(280);
    notifyState = await readNotifyStable();
    check('redesign-notification: 重新展开 example 后 dialog 节点与输入值保持', notifyState.sameDialog === true && notifyState.sameChip === true && notifyState.sameNotice === true && notifyState.groupValue === '折叠保留检查' && notifyState.activeIsBind === true, notifyState);

    const notifyViewport = await page.evaluate('({ width: innerWidth, height: innerHeight })');
    let notifyAdjusted = false;
    const setNotifyScroll = () => page.evaluate("(() => { const body = document.querySelector('#dialog-root .dialog-body'); const max = Math.max(0, body.scrollHeight - body.clientHeight); body.scrollTop = Math.min(40, max); return { set: body.scrollTop, max }; })()");
    let notifyScroll = await setNotifyScroll();
    if (notifyScroll.max === 0) {
      await setViewport(notifyViewport.width, 560, true);
      await settle(180);
      notifyAdjusted = true;
      notifyScroll = await setNotifyScroll();
    }
    const notifyViewportUsed = notifyAdjusted ? `${notifyViewport.width}x560` : `${notifyViewport.width}x${notifyViewport.height}`;
    check(`redesign-notification: 双面板展开后内容区可滚动并设置 scrollTop（视口 ${notifyViewportUsed}）`, notifyScroll.max > 0 && notifyScroll.set > 0, notifyScroll);
    const notifyTop = notifyScroll.set;
    await click('[data-notification-enabled]');
    await waitFor('document.querySelector("[data-notification-enabled]")?.getAttribute("aria-checked") === "false"', 5000);
    notifyState = await readNotifyStable();
    check('redesign-notification: 切换开关仅局部更新属性，不重建 dialog/保持 scrollTop、输入值与焦点', notifyState.sameDialog === true && notifyState.sameChip === true && notifyState.sameNotice === true && notifyState.bindExpanded === 'true' && notifyState.exampleExpanded === 'true' && notifyState.groupValue === '折叠保留检查' && notifyState.activeIsBind === true && notifyState.enabled === 'false' && notifyState.top === notifyTop, { notifyState, notifyTop });
    await click('[data-notification-enabled]');
    await waitFor('document.querySelector("[data-notification-enabled]")?.getAttribute("aria-checked") === "true"', 5000);
    notifyState = await readNotifyStable();
    check('redesign-notification: 再次切换开关仍不重建 dialog 且 scrollTop/焦点/输入保持', notifyState.sameDialog === true && notifyState.groupValue === '折叠保留检查' && notifyState.activeIsBind === true && notifyState.enabled === 'true' && notifyState.top === notifyTop, { notifyState, notifyTop });
    performanceMetrics.push({ label: 'redesign-notification-dialog', kind: 'notification-accordion', dialogSame: notifyState.sameDialog, chipSame: notifyState.sameChip, noticeSame: notifyState.sameNotice, scrollTop: notifyTop, maxScroll: notifyScroll.max, viewportUsed: notifyViewportUsed, fakeWecomCalls: wecomFetches.length });

    const notifySaveMark = await apiMark();
    await fill('[data-notification-group]', '');
    await click('[data-notification-save]');
    await waitFor('Boolean(document.querySelector("#dialog-root [data-panel-error]:not([hidden])")) && (document.querySelector("#dialog-root [data-panel-error]")?.textContent || "").includes("请填写接收群名称。")', 5000);
    await settle();
    notifyState = await readNotifyStable();
    check('redesign-notification: 保存校验失败仅局部提示并聚焦群名，不重建 dialog/不发请求', notifyState.sameDialog === true && notifyState.sameChip === true && notifyState.sameNotice === true && notifyState.bindExpanded === 'true' && notifyState.errorHidden === false && notifyState.errorText.includes('请填写接收群名称。') && notifyState.activeIsGroup === true && notifyState.groupValue === '', notifyState);
    checkEqual('redesign-notification: 校验失败不发通知 PUT', (await callsSince(notifySaveMark)).filter(call => call.path === '/api/mobile/notifications' && call.method === 'PUT').length, 0);
    if (notifyAdjusted) { await setViewport(notifyViewport.width, notifyViewport.height, true); await settle(160); }
    await click('#dialog-root [data-dialog-close]');
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")', 10000);
    await settle();
    const notifyAfter = (await mobileNode('/notifications')).data;
    check('redesign-notification: 未保存关闭后服务端通知仍为已验证开启且群名不变', notifyAfter?.enabled === true && notifyAfter?.status === 'verified' && notifyAfter?.mode === 'wecom' && notifyAfter?.groupName === '合成客服群', notifyAfter);
    checkEqual('redesign-notification: 全程 fake WeCom 调用仍为 1 次', wecomFetches.length, 1);
  });

  await runCase('性能防闪烁：款式与名片局部更新、四 Tab 缓存', async () => {
    // Card local updates: style switch, access toggle, poster modal open/close.
    await click('[data-nav="card"]');
    await waitFor('Boolean(document.querySelector("[data-card-poster-preview]")) && document.querySelector("[data-card-poster-preview]").complete && document.querySelector("[data-card-poster-preview]").naturalWidth === 750 && document.querySelector("[data-card-poster-preview]").naturalHeight === 1200 && Boolean(document.querySelector("[data-card-access]")) && !document.querySelector(".loading-state")', 25000);
    await settle();
    const cardPerfInitial = await page.evaluate(`(() => {
      const img = document.querySelector('[data-card-poster-preview]');
      window.__cardPerfRefs = { shell: document.querySelector('.app-shell'), header: document.querySelector('.home-header'), nav: document.querySelector('.bottom-nav'), posterCard: document.querySelector('.card-poster-card'), frame: document.querySelector('.card-poster-frame'), styles: document.querySelector('.poster-styles'), buttons: [...document.querySelectorAll('[data-poster-style]')], openButton: document.querySelector('[data-action="card-poster-open"]'), access: document.querySelector('[data-card-access]'), accessRule: document.querySelector('.card-rules .card-rule-static') };
      const buttons = [...document.querySelectorAll('[data-poster-style]')];
      return { posterSrc: img?.src || '', accessChecked: document.querySelector('[data-card-access]')?.getAttribute('aria-checked'), pressed: Object.fromEntries(buttons.map(button => [button.dataset.posterStyle, button.getAttribute('aria-pressed')])) };
    })()`);
    check('redesign-card-local: 初始海报已加载、访问开关开启且样式为 minimal', Boolean(cardPerfInitial.posterSrc.startsWith('data:image/png;base64,')) && cardPerfInitial.accessChecked === 'true' && cardPerfInitial.pressed.minimal === 'true', cardPerfInitial);
    const cardPerfSnapshot = () => page.evaluate(`(() => {
      const refs = window.__cardPerfRefs; const buttons = [...document.querySelectorAll('[data-poster-style]')]; const image = document.querySelector('[data-card-poster-preview]'); const access = document.querySelector('[data-card-access]');
      return {
        sameShell: document.querySelector('.app-shell') === refs.shell, sameHeader: document.querySelector('.home-header') === refs.header, sameNav: document.querySelector('.bottom-nav') === refs.nav, samePosterCard: document.querySelector('.card-poster-card') === refs.posterCard, sameFrame: document.querySelector('.card-poster-frame') === refs.frame, sameStyles: document.querySelector('.poster-styles') === refs.styles, sameButtons: buttons.length === refs.buttons.length && buttons.every((button, index) => button === refs.buttons[index]), sameOpenButton: document.querySelector('[data-action="card-poster-open"]') === refs.openButton, sameAccess: access === refs.access, sameAccessRule: document.querySelector('.card-rules .card-rule-static') === refs.accessRule,
        loading: Boolean(document.querySelector('#app .loading-state')), posterSrc: image?.src || '', posterComplete: Boolean(image && image.complete && image.naturalWidth === 750 && image.naturalHeight === 1200),
        accessChecked: access?.getAttribute('aria-checked') ?? null, accessDisabled: access ? access.disabled : null, accessBusy: access?.getAttribute('aria-busy') ?? null,
        pressed: Object.fromEntries(buttons.map(button => [button.dataset.posterStyle, button.getAttribute('aria-pressed')]))
      };
    })()`);
    const cardRefsSame = snap => snap.sameShell && snap.sameHeader && snap.sameNav && snap.samePosterCard && snap.sameFrame && snap.sameStyles && snap.sameButtons && snap.sameOpenButton && snap.sameAccess && snap.sameAccessRule;

    const styleBefore = await cardPerfSnapshot();
    await click('[data-poster-style="gallery"]');
    const styleMid = await cardPerfSnapshot();
    check('redesign-card-style: 切换中卡片外壳/海报帧/样式胶囊/访问开关节点不重建且无 loading', cardRefsSame(styleMid) && styleMid.loading === false, styleMid);
    await waitFor(`document.querySelector('[data-poster-style="gallery"]')?.getAttribute('aria-pressed') === 'true' && (() => { const image = document.querySelector('[data-card-poster-preview]'); return Boolean(image && image.complete && image.naturalWidth === 750 && image.naturalHeight === 1200 && image.src && image.src !== ${JSON.stringify(styleBefore.posterSrc)}); })()`, 25000);
    const styleAfter = await cardPerfSnapshot();
    check('redesign-card-style: 切换 gallery 完成后仅海报帧局部更新且节点保持', cardRefsSame(styleAfter) && styleAfter.loading === false && styleAfter.pressed.gallery === 'true' && styleAfter.posterSrc !== styleBefore.posterSrc, styleAfter);
    performanceMetrics.push({ label: 'redesign-card-style-gallery', kind: 'card-local-update', refsSame: cardRefsSame(styleAfter), loading: styleAfter.loading, pressed: styleAfter.pressed });
    await click('[data-poster-style="minimal"]');
    await waitFor(`document.querySelector('[data-poster-style="minimal"]')?.getAttribute('aria-pressed') === 'true' && (() => { const image = document.querySelector('[data-card-poster-preview]'); return Boolean(image && image.complete && image.naturalWidth === 750 && image.naturalHeight === 1200 && image.src && image.src !== ${JSON.stringify(styleAfter.posterSrc)}); })()`, 25000);
    const styleBack = await cardPerfSnapshot();
    check('redesign-card-style: 恢复 minimal 同样局部更新且节点保持', cardRefsSame(styleBack) && styleBack.loading === false && styleBack.pressed.minimal === 'true' && styleBack.posterSrc !== styleAfter.posterSrc, styleBack);
    performanceMetrics.push({ label: 'redesign-card-style-minimal', kind: 'card-local-update', refsSame: cardRefsSame(styleBack), loading: styleBack.loading, pressed: styleBack.pressed });

    const accessBefore = await cardPerfSnapshot();
    checkEqual('redesign-card-access: 访问开关初始开启', accessBefore.accessChecked, 'true');
    addHold({ method: 'PUT', path: '/api/mobile/card' });
    await click('[data-card-access]');
    const heldAccessOff = await waitForHeld(entry => entry.method === 'PUT' && entry.path === '/api/mobile/card');
    await page.waitFor('document.querySelector("[data-card-access]")?.getAttribute("aria-checked") === "false" && document.querySelector("[data-card-access]")?.disabled === true && document.querySelector("[data-card-access]")?.getAttribute("aria-busy") === "true"', 5000);
    const accessPendingOff = await cardPerfSnapshot();
    check('redesign-card-access: 请求进行中乐观局部更新且外壳/海报帧/按钮/预览/访问规则节点不变', cardRefsSame(accessPendingOff) && accessPendingOff.loading === false && accessPendingOff.accessChecked === 'false' && accessPendingOff.accessDisabled === true && accessPendingOff.accessBusy === 'true' && accessPendingOff.posterSrc === accessBefore.posterSrc, accessPendingOff);
    await page.call('Fetch.continueRequest', { requestId: heldAccessOff.requestId }).catch(() => {});
    await waitFor('document.querySelector("[data-card-access]")?.getAttribute("aria-checked") === "false" && !document.querySelector("[data-card-access]")?.disabled && document.querySelector("#toast")?.textContent.includes("已暂停访客访问")', 10000);
    await settle();
    const accessOff = await cardPerfSnapshot();
    check('redesign-card-access: 暂停成功仅局部更新开关，不重建外壳/海报帧且无 loading', cardRefsSame(accessOff) && accessOff.loading === false && accessOff.accessChecked === 'false' && accessOff.accessDisabled === false && accessOff.posterSrc === accessBefore.posterSrc, accessOff);
    checkEqual('redesign-card-access: 服务端 accessEnabled=false', (await mobileNode('/card')).data?.accessEnabled, false);
    performanceMetrics.push({ label: 'redesign-card-access-off', kind: 'card-local-update', refsSame: cardRefsSame(accessOff), loading: accessOff.loading, accessChecked: accessOff.accessChecked });

    addHold({ method: 'PUT', path: '/api/mobile/card' });
    await click('[data-card-access]');
    const heldAccessFail = await waitForHeld(entry => entry.method === 'PUT' && entry.path === '/api/mobile/card');
    await page.waitFor('document.querySelector("[data-card-access]")?.getAttribute("aria-checked") === "true" && document.querySelector("[data-card-access]")?.disabled === true && document.querySelector("[data-card-access]")?.getAttribute("aria-busy") === "true"', 5000);
    const accessPendingOn = await cardPerfSnapshot();
    check('redesign-card-access: 尝试恢复进行中乐观更新且节点/预览不变', cardRefsSame(accessPendingOn) && accessPendingOn.accessChecked === 'true' && accessPendingOn.accessDisabled === true && accessPendingOn.accessBusy === 'true' && accessPendingOn.posterSrc === accessBefore.posterSrc, accessPendingOn);
    expectedStatusCount += 1;
    await fulfillHeld(heldAccessFail, 500, { error: { code: 'local_test_failure', message: '保存失败，请重试。' } });
    await waitFor('document.querySelector("[data-card-access]")?.getAttribute("aria-checked") === "false" && !document.querySelector("[data-card-access]")?.disabled && document.querySelector("#toast")?.textContent.includes("保存失败，请重试。")', 10000);
    await settle();
    const accessFail = await cardPerfSnapshot();
    check('redesign-card-access: 500 失败回滚到关闭且节点/预览不变、无 loading', cardRefsSame(accessFail) && accessFail.loading === false && accessFail.accessChecked === 'false' && accessFail.accessDisabled === false && accessFail.posterSrc === accessBefore.posterSrc, accessFail);
    checkEqual('redesign-card-access: 失败后服务端 accessEnabled 保持 false', (await mobileNode('/card')).data?.accessEnabled, false);
    performanceMetrics.push({ label: 'redesign-card-access-500-rollback', kind: 'card-local-update', refsSame: cardRefsSame(accessFail), loading: accessFail.loading, accessChecked: accessFail.accessChecked });

    await click('[data-card-access]');
    await waitFor('document.querySelector("[data-card-access]")?.getAttribute("aria-checked") === "true" && !document.querySelector("[data-card-access]")?.disabled && document.querySelector("#toast")?.textContent.includes("已恢复访客访问")', 15000);
    await settle();
    const accessOn = await cardPerfSnapshot();
    check('redesign-card-access: 恢复访问成功仅局部更新且节点/预览保持', cardRefsSame(accessOn) && accessOn.loading === false && accessOn.accessChecked === 'true' && accessOn.accessDisabled === false && accessOn.posterSrc === accessBefore.posterSrc, accessOn);
    checkEqual('redesign-card-access: 服务端 accessEnabled 恢复 true', (await mobileNode('/card')).data?.accessEnabled, true);
    performanceMetrics.push({ label: 'redesign-card-access-restore', kind: 'card-local-update', refsSame: cardRefsSame(accessOn), loading: accessOn.loading, accessChecked: accessOn.accessChecked });

    const beforePoster = await cardPerfSnapshot();
    await click('[data-action="card-poster-open"]');
    await waitFor('Boolean(document.querySelector("#card-poster-image")) && document.querySelector("#card-poster-image").complete && document.querySelector("#card-poster-image").naturalWidth === 750 && document.querySelector("#card-poster-image").naturalHeight === 1200', 20000);
    await settle(120);
    const posterOpen = await cardPerfSnapshot();
    const posterDialogOpen = await page.evaluate('Boolean(document.querySelector("#dialog-root [role=dialog] #card-poster-image")) && Boolean(document.querySelector("#dialog-root [role=dialog] .poster-hint"))');
    check('redesign-card-poster: 打开海报弹窗不重建名片页外壳/海报帧/动作按钮且无 loading', cardRefsSame(posterOpen) && posterOpen.loading === false && posterOpen.posterSrc === beforePoster.posterSrc && posterOpen.accessChecked === 'true' && posterDialogOpen === true, posterOpen);
    performanceMetrics.push({ label: 'redesign-card-poster-modal', kind: 'card-local-update', refsSame: cardRefsSame(posterOpen), loading: posterOpen.loading, posterDialogOpen });
    await click('#dialog-root [data-dialog-close]');
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")', 10000);
    await settle();
    const posterClosed = await cardPerfSnapshot();
    const posterFocusBack = await page.evaluate('document.activeElement?.dataset?.action || ""');
    check('redesign-card-poster: 关闭海报弹窗后名片页节点/预览保持且焦点回到生成按钮', cardRefsSame(posterClosed) && posterClosed.loading === false && posterClosed.posterSrc === beforePoster.posterSrc && posterFocusBack === 'card-poster-open', { posterClosed, posterFocusBack });

    // Products list local updates: search/filter/pagination/empty/menu.
    await click('[data-nav="products"]');
    await waitFor('document.querySelectorAll(".product-card").length === 4 && !document.querySelector(".loading-state")', 15000);
    await settle();
    await page.evaluate(`(() => {
      window.__plRefs = { shell: document.querySelector('.app-shell'), header: document.querySelector('.products-header'), nav: document.querySelector('.bottom-nav'), form: document.querySelector('#search-form'), input: document.querySelector('#search-form input[name="query"]'), toolbar: document.querySelector('.products-toolbar'), list: document.querySelector('[data-products-list]'), pills: document.querySelector('.category-pills'), pillButtons: [...document.querySelectorAll('[data-category-pill]')], statusButtons: [...document.querySelectorAll('[data-archived]')] };
      window.__plFullLoadingHits = 0; window.__plInnerLoadingHits = 0;
      window.__plObserver?.disconnect?.();
      window.__plObserver = new MutationObserver(() => {
        const loading = [...document.querySelectorAll('#app .loading-state')];
        if (loading.length) {
          if (loading.some(el => !el.closest('[data-products-list]'))) window.__plFullLoadingHits += 1;
          else window.__plInnerLoadingHits += 1;
        }
      });
      window.__plObserver.observe(document.querySelector('#app'), { childList: true, subtree: true });
    })()`);
    const readProductsPerf = () => page.evaluate(`(() => {
      const refs = window.__plRefs; const pills = [...document.querySelectorAll('[data-category-pill]')]; const statuses = [...document.querySelectorAll('[data-archived]')]; const input = document.querySelector('#search-form input[name="query"]');
      return {
        sameShell: document.querySelector('.app-shell') === refs.shell, sameHeader: document.querySelector('.products-header') === refs.header, sameNav: document.querySelector('.bottom-nav') === refs.nav, sameForm: document.querySelector('#search-form') === refs.form, sameInput: input === refs.input, inputValue: input?.value ?? null, inputFocused: Boolean(input) && document.activeElement === input, sameToolbar: document.querySelector('.products-toolbar') === refs.toolbar, sameList: document.querySelector('[data-products-list]') === refs.list, samePills: document.querySelector('.category-pills') === refs.pills, samePillNodes: pills.length === refs.pillButtons.length && pills.every((button, index) => button === refs.pillButtons[index]), sameStatusNodes: statuses.length === refs.statusButtons.length && statuses.every((button, index) => button === refs.statusButtons[index]),
        fullLoadingHits: window.__plFullLoadingHits, innerLoadingHits: window.__plInnerLoadingHits, loadingNow: Boolean(document.querySelector('#app .loading-state')), fullLoadingNow: [...document.querySelectorAll('#app .loading-state')].some(el => !el.closest('[data-products-list]')), cards: document.querySelectorAll('.product-card').length, emptyText: document.querySelector('.products-content .empty-state')?.innerText || '', archivedPressed: document.querySelector('.status-option[data-archived="1"]')?.getAttribute('aria-pressed') || '', activePill: document.querySelector('[data-category-pill][aria-pressed="true"]')?.dataset.categoryPill ?? null, toast: document.querySelector('#toast')?.textContent || ''
      };
    })()`);
    const checkProductsPerf = (label, snap, { inputValue = '', focused = true, cards = null, emptyIncludes = '' } = {}) => {
      check(`${label}: 顶栏/搜索表单/底栏/工具栏/列表/pills/状态按钮节点引用全部不变`, snap.sameShell && snap.sameHeader && snap.sameNav && snap.sameForm && snap.sameInput && snap.sameToolbar && snap.sameList && snap.samePills && snap.samePillNodes && snap.sameStatusNodes, snap);
      check(`${label}: 无全页 loading 重建闪烁`, snap.fullLoadingHits === 0 && snap.fullLoadingNow === false && snap.loadingNow === false, { fullLoadingHits: snap.fullLoadingHits, fullLoadingNow: snap.fullLoadingNow, loadingNow: snap.loadingNow });
      check(`${label}: 搜索框值/焦点保持`, snap.inputValue === inputValue && (focused ? snap.inputFocused === true : true), { value: snap.inputValue, focused: snap.inputFocused });
      if (cards !== null) checkEqual(`${label}: 卡片数量`, snap.cards, cards);
      if (emptyIncludes) check(`${label}: 空状态文案`, snap.emptyText.includes(emptyIncludes), snap.emptyText);
      performanceMetrics.push({ label, kind: 'products-local-update', sameHeader: snap.sameHeader, sameInput: snap.sameInput, sameNav: snap.sameNav, sameList: snap.sameList, samePills: snap.samePills, fullLoadingHits: snap.fullLoadingHits, innerLoadingHits: snap.innerLoadingHits, cards: snap.cards });
    };

    await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
    await fill('#search-form [name=query]', '针织');
    await submit('#search-form');
    await waitFor('document.querySelectorAll(".product-card").length === 1 && document.querySelector(".product-name")?.textContent.includes("柔和针织衫") && !document.querySelector(".loading-state")', 15000);
    let productsSnapshot = await readProductsPerf();
    checkProductsPerf('redesign-products-search', productsSnapshot, { inputValue: '针织', cards: 1 });

    await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
    await fill('#search-form [name=query]', '');
    await submit('#search-form');
    await waitFor('document.querySelectorAll(".product-card").length === 4 && !document.querySelector(".loading-state")', 15000);
    productsSnapshot = await readProductsPerf();
    checkProductsPerf('redesign-products-search-clear', productsSnapshot, { inputValue: '', cards: 4 });

    await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
    await click(`[data-category-pill="${catA.id}"]`);
    await waitFor('document.querySelectorAll(".product-card").length === 3 && !document.querySelector(".loading-state")', 15000);
    productsSnapshot = await readProductsPerf();
    checkProductsPerf('redesign-products-category-filter', productsSnapshot, { inputValue: '', cards: 3 });
    const categoryPillState = await page.evaluate(`document.querySelector('[data-category-pill="${catA.id}"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('[data-category-pill=""]')?.getAttribute('aria-pressed') === 'false'`);
    check('redesign-products-category-filter: 分类胶囊原节点 aria-pressed 局部更新', productsSnapshot.activePill === catA.id && categoryPillState === true, { activePill: productsSnapshot.activePill, categoryPillState });

    await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
    await click('[data-category-pill=""]');
    await waitFor('document.querySelectorAll(".product-card").length === 4 && !document.querySelector(".loading-state")', 15000);
    productsSnapshot = await readProductsPerf();
    checkProductsPerf('redesign-products-category-all', productsSnapshot, { inputValue: '', cards: 4 });

    await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
    await click('.status-option[data-archived="1"]');
    await waitFor(`document.querySelector('.status-option[data-archived="1"]')?.getAttribute('aria-pressed') === 'true' && Boolean(document.querySelector('.products-content .empty-state')) && document.querySelector('.products-content .empty-state').innerText.includes('暂无下架款式') && !document.querySelector('.loading-state')`, 15000);
    productsSnapshot = await readProductsPerf();
    checkProductsPerf('redesign-products-archived-empty', productsSnapshot, { inputValue: '', cards: 0, emptyIncludes: '暂无下架款式' });
    check('redesign-products-archived-empty: 状态按钮原节点局部切换', productsSnapshot.sameStatusNodes === true && productsSnapshot.archivedPressed === 'true', { sameStatusNodes: productsSnapshot.sameStatusNodes, archivedPressed: productsSnapshot.archivedPressed });

    await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
    await click('.status-option[data-archived="0"]');
    await waitFor('document.querySelectorAll(".product-card").length === 4 && !document.querySelector(".loading-state")', 15000);
    productsSnapshot = await readProductsPerf();
    checkProductsPerf('redesign-products-archived-restore', productsSnapshot, { inputValue: '', cards: 4 });

    await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
    await fill('#search-form [name=query]', '不存在的款式');
    await submit('#search-form');
    await waitFor(`Boolean(document.querySelector('.products-content .empty-state')) && document.querySelector('.products-content .empty-state').innerText.includes('没有找到款式') && !document.querySelector('.loading-state')`, 15000);
    productsSnapshot = await readProductsPerf();
    checkProductsPerf('redesign-products-empty-filter', productsSnapshot, { inputValue: '不存在的款式', cards: 0, emptyIncludes: '没有找到款式' });
    await click('[data-action="clear-product-filter"]');
    await waitFor('document.querySelectorAll(".product-card").length === 4 && !document.querySelector(".products-content .empty-state") && !document.querySelector(".loading-state")', 15000);
    productsSnapshot = await readProductsPerf();
    checkProductsPerf('redesign-products-clear-filter', productsSnapshot, { inputValue: '', cards: 4 });
    checkEqual('redesign-products-clear-filter: 恢复全部/上架状态', { cards: productsSnapshot.cards, archivedPressed: productsSnapshot.archivedPressed, activePill: productsSnapshot.activePill }, { cards: 4, archivedPressed: 'false', activePill: '' });

    await click(`[data-product-menu="${p2.id}"]`);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product-menu]"))', 10000);
    await settle();
    productsSnapshot = await readProductsPerf();
    checkProductsPerf('redesign-products-menu-open', productsSnapshot, { inputValue: '', focused: false });
    await click(`[data-product-menu-edit="${p2.id}"]`);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product]")) && Boolean(document.querySelector("#product-form"))', 15000);
    await settle();
    productsSnapshot = await readProductsPerf();
    checkProductsPerf('redesign-products-menu-edit-open', productsSnapshot, { inputValue: '', focused: false });
    await click('[data-sheet-close]');
    await waitFor('!document.querySelector(".sheet")', 10000);
    await settle();
    productsSnapshot = await readProductsPerf();
    checkProductsPerf('redesign-products-menu-edit-close', productsSnapshot, { inputValue: '', focused: false });
    await click(`[data-product-menu="${p2.id}"]`);
    await waitFor('Boolean(document.querySelector(".sheet[data-sheet=product-menu]"))', 10000);
    await settle();
    await click(`[data-product-menu-status="${p2.id}"]`);
    await waitFor('Boolean(document.querySelector("#dialog-root [role=dialog]")) && document.querySelector("#dialog-title")?.textContent === "下架款式？"', 10000);
    await settle();
    productsSnapshot = await readProductsPerf();
    checkProductsPerf('redesign-products-menu-status-confirm', productsSnapshot, { inputValue: '', focused: false });
    await click('#dialog-root [data-dialog-secondary]');
    await waitFor('!document.querySelector("#dialog-root [role=dialog]")', 10000);
    await settle();
    productsSnapshot = await readProductsPerf();
    checkProductsPerf('redesign-products-menu-status-cancel', productsSnapshot, { inputValue: '', focused: false });
    const p2AfterPerf = (await mobileNode('/products/' + encodeURIComponent(p2.id))).data?.product || {};
    check('redesign-products-menu-status-cancel: 取消后服务端 p2 保持上架且名称不变', p2AfterPerf.archived === false && p2AfterPerf.name === p2.name, { archived: p2AfterPerf.archived, name: p2AfterPerf.name });

    // 4-tab cache-first: cached content is immediate, held same-data responses do not rewrite DOM.
    const holdPaths = async paths => {
      for (const path of paths) addHold({ method: 'GET', path });
      const marks = {};
      for (const path of paths) marks[path] = await apiResponseCount(path, 'GET');
      return marks;
    };
    const acquireHeldPaths = async paths => {
      const map = new Map();
      while (map.size < paths.length) {
        const item = await waitForHeld(entry => entry.method === 'GET' && paths.includes(entry.path) && !map.has(entry.path));
        map.set(item.path, item);
      }
      return map;
    };
    const releaseHeldPaths = async (map, paths) => {
      for (const path of paths) {
        const item = map.get(path);
        if (item) await page.call('Fetch.continueRequest', { requestId: item.requestId }).catch(() => {});
      }
    };
    const waitHeldResponses = async (paths, marks) => {
      for (const path of paths) await waitForApiResponse(path, marks[path], { method: 'GET', timeout: 15000 });
    };
    // Home tab cache.
    const homePaths = ['/api/mobile/home'];
    let marks = await holdPaths(homePaths);
    await click('[data-nav="home"]');
    await waitFor('document.querySelectorAll("[data-module-card]").length === 6 && !document.querySelector(".loading-state")', 5000);
    let heldMap = await acquireHeldPaths(homePaths);
    const homeCached = await page.evaluate(`(() => { window.__cacheHomeRefs = { shell: document.querySelector('.app-shell'), header: document.querySelector('.home-header'), nav: document.querySelector('.bottom-nav'), cards: [...document.querySelectorAll('[data-module-card]')] }; return { cards: window.__cacheHomeRefs.cards.length, loading: Boolean(document.querySelector('#app .loading-state')) }; })()`);
    check('redesign-cache-home: 缓存优先立即渲染 6 张模块卡且无 loading', homeCached.cards === 6 && homeCached.loading === false, homeCached);
    await releaseHeldPaths(heldMap, homePaths);
    await waitHeldResponses(homePaths, marks);
    await settle();
    const homeAfterCache = await page.evaluate(`(() => { const refs = window.__cacheHomeRefs; const cards = [...document.querySelectorAll('[data-module-card]')]; return { sameShell: document.querySelector('.app-shell') === refs.shell, sameHeader: document.querySelector('.home-header') === refs.header, sameNav: document.querySelector('.bottom-nav') === refs.nav, sameCards: cards.length === refs.cards.length && cards.every((card, index) => card === refs.cards[index]), loading: Boolean(document.querySelector('#app .loading-state')) }; })()`);
    check('redesign-cache-home: 后台同数据响应不改写 DOM 节点', homeAfterCache.sameShell && homeAfterCache.sameHeader && homeAfterCache.sameNav && homeAfterCache.sameCards && homeAfterCache.loading === false, homeAfterCache);
    performanceMetrics.push({ label: 'redesign-cache-home', kind: 'tab-cache-first', ...homeAfterCache });

    // Contact tab cache (four background requests all held).
    const contactPaths = ['/api/mobile/contact', '/api/mobile/home', '/api/mobile/card', '/api/mobile/notifications'];
    marks = await holdPaths(contactPaths);
    await click('[data-nav="contact"]');
    await waitFor('Boolean(document.querySelector("[data-contact-preview]")) && Boolean(document.querySelector(".contact-rules")) && !document.querySelector(".loading-state")', 5000);
    heldMap = await acquireHeldPaths(contactPaths);
    const contactCached = await page.evaluate(`(() => { window.__cacheContactRefs = { shell: document.querySelector('.app-shell'), header: document.querySelector('.home-header'), nav: document.querySelector('.bottom-nav'), card: document.querySelector('[data-contact-preview]'), rules: document.querySelector('.contact-rules'), rulesText: document.querySelector('.contact-rules')?.innerText || '' }; return { card: Boolean(window.__cacheContactRefs.card), rules: Boolean(window.__cacheContactRefs.rules), loading: Boolean(document.querySelector('#app .loading-state')) }; })()`);
    check('redesign-cache-contact: 缓存优先立即渲染联系黑卡与规则且无 loading', contactCached.card === true && contactCached.rules === true && contactCached.loading === false, contactCached);
    await releaseHeldPaths(heldMap, contactPaths);
    await waitHeldResponses(contactPaths, marks);
    await settle();
    const contactAfterCache = await page.evaluate(`(() => { const refs = window.__cacheContactRefs; return { sameShell: document.querySelector('.app-shell') === refs.shell, sameHeader: document.querySelector('.home-header') === refs.header, sameNav: document.querySelector('.bottom-nav') === refs.nav, sameCard: document.querySelector('[data-contact-preview]') === refs.card, sameRules: document.querySelector('.contact-rules') === refs.rules, sameRulesText: (document.querySelector('.contact-rules')?.innerText || '') === refs.rulesText, loading: Boolean(document.querySelector('#app .loading-state')) }; })()`);
    check('redesign-cache-contact: 后台同数据响应不改写 DOM 节点', contactAfterCache.sameShell && contactAfterCache.sameHeader && contactAfterCache.sameNav && contactAfterCache.sameCard && contactAfterCache.sameRules && contactAfterCache.sameRulesText && contactAfterCache.loading === false, contactAfterCache);
    performanceMetrics.push({ label: 'redesign-cache-contact', kind: 'tab-cache-first', ...contactAfterCache });

    // Card tab cache.
    const cardPaths = ['/api/mobile/card', '/api/mobile/home', '/api/mobile/contact', '/api/mobile/products'];
    marks = await holdPaths(cardPaths);
    await click('[data-nav="card"]');
    await waitFor('Boolean(document.querySelector("[data-card-poster-preview]")) && Boolean(document.querySelector("[data-card-access]")) && !document.querySelector(".loading-state")', 5000);
    heldMap = await acquireHeldPaths(cardPaths);
    const cardCached = await page.evaluate(`(() => { const image = document.querySelector('[data-card-poster-preview]'); window.__cacheCardRefs = { shell: document.querySelector('.app-shell'), header: document.querySelector('.home-header'), nav: document.querySelector('.bottom-nav'), posterCard: document.querySelector('.card-poster-card'), frame: document.querySelector('.card-poster-frame'), openButton: document.querySelector('[data-action="card-poster-open"]'), access: document.querySelector('[data-card-access]'), src: image?.src || '' }; return { poster: Boolean(image), access: Boolean(window.__cacheCardRefs.access), loading: Boolean(document.querySelector('#app .loading-state')) }; })()`);
    check('redesign-cache-card: 缓存优先立即渲染名片海报与开关且无 loading', cardCached.poster === true && cardCached.access === true && cardCached.loading === false, cardCached);
    await releaseHeldPaths(heldMap, cardPaths);
    await waitHeldResponses(cardPaths, marks);
    await pendingWait(220);
    const cardAfterCache = await page.evaluate(`(() => { const refs = window.__cacheCardRefs; return { sameShell: document.querySelector('.app-shell') === refs.shell, sameHeader: document.querySelector('.home-header') === refs.header, sameNav: document.querySelector('.bottom-nav') === refs.nav, samePosterCard: document.querySelector('.card-poster-card') === refs.posterCard, sameFrame: document.querySelector('.card-poster-frame') === refs.frame, sameOpenButton: document.querySelector('[data-action="card-poster-open"]') === refs.openButton, sameAccess: document.querySelector('[data-card-access]') === refs.access, sameSrc: (document.querySelector('[data-card-poster-preview]')?.src || '') === refs.src, loading: Boolean(document.querySelector('#app .loading-state')) }; })()`);
    check('redesign-cache-card: 后台同数据响应不改写 DOM 节点/海报预览', cardAfterCache.sameShell && cardAfterCache.sameHeader && cardAfterCache.sameNav && cardAfterCache.samePosterCard && cardAfterCache.sameFrame && cardAfterCache.sameOpenButton && cardAfterCache.sameAccess && cardAfterCache.sameSrc && cardAfterCache.loading === false, cardAfterCache);
    performanceMetrics.push({ label: 'redesign-cache-card', kind: 'tab-cache-first', ...cardAfterCache });

    // Products tab cache.
    const productsPaths = ['/api/mobile/products', '/api/mobile/categories'];
    marks = await holdPaths(productsPaths);
    await click('[data-nav="products"]');
    await waitFor('document.querySelectorAll(".product-card").length === 4 && !document.querySelector(".loading-state")', 5000);
    heldMap = await acquireHeldPaths(productsPaths);
    const productsCached = await page.evaluate(`(() => { window.__cacheProductsRefs = { shell: document.querySelector('.app-shell'), header: document.querySelector('.products-header'), nav: document.querySelector('.bottom-nav'), toolbar: document.querySelector('.products-toolbar'), list: document.querySelector('[data-products-list]'), pills: document.querySelector('.category-pills'), cards: [...document.querySelectorAll('.product-card')] }; return { cards: window.__cacheProductsRefs.cards.length, loading: Boolean(document.querySelector('#app .loading-state')) }; })()`);
    check('redesign-cache-products: 缓存优先立即渲染 4 张款式卡且无 loading', productsCached.cards === 4 && productsCached.loading === false, productsCached);
    await releaseHeldPaths(heldMap, productsPaths);
    await waitHeldResponses(productsPaths, marks);
    await settle();
    const productsAfterCache = await page.evaluate(`(() => { const refs = window.__cacheProductsRefs; const cards = [...document.querySelectorAll('.product-card')]; return { sameShell: document.querySelector('.app-shell') === refs.shell, sameHeader: document.querySelector('.products-header') === refs.header, sameNav: document.querySelector('.bottom-nav') === refs.nav, sameToolbar: document.querySelector('.products-toolbar') === refs.toolbar, sameList: document.querySelector('[data-products-list]') === refs.list, samePills: document.querySelector('.category-pills') === refs.pills, sameCards: cards.length === refs.cards.length && cards.every((card, index) => card === refs.cards[index]), loading: Boolean(document.querySelector('#app .loading-state')) }; })()`);
    check('redesign-cache-products: 后台同数据响应不改写 DOM 节点', productsAfterCache.sameShell && productsAfterCache.sameHeader && productsAfterCache.sameNav && productsAfterCache.sameToolbar && productsAfterCache.sameList && productsAfterCache.samePills && productsAfterCache.sameCards && productsAfterCache.loading === false, productsAfterCache);
    performanceMetrics.push({ label: 'redesign-cache-products', kind: 'tab-cache-first', ...productsAfterCache });
    await page.evaluate("window.__plObserver?.disconnect?.()");

    // Late response after 401 clearPrivate must not write DOM or storage.
    const homeSnapshot = await mobileNode('/home');
    checkEqual('redesign-late-401: 读取首页快照用于迟到响应', homeSnapshot.status, 200);
    const lateHomeRule = addHold({ method: 'GET', path: '/api/mobile/home' });
    await click('[data-nav="home"]');
    const lateHeld = await waitForHeld(entry => entry.method === 'GET' && entry.path === '/api/mobile/home');
    clearHold(lateHomeRule);
    await waitFor('document.querySelectorAll("[data-module-card]").length === 6 && !document.querySelector(".loading-state")', 5000);
    await page.call('Network.clearBrowserCookies');
    await click('[data-nav="contact"]');
    await waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector(".bottom-nav") && !document.querySelector(".loading-state")', 15000);
    await settle();
    const after401 = await page.evaluate(`(() => { const app = document.querySelector('#app'); return { login: Boolean(document.querySelector('#login-form')), bottomNav: Boolean(document.querySelector('.bottom-nav')), cards: document.querySelectorAll('[data-module-card]').length, homeContent: Boolean(document.querySelector('.home-content')), contactContent: Boolean(document.querySelector('.contact-content')), shell: Boolean(document.querySelector('.app-shell')), localPhone: localStorage.getItem('card-mobile-phone'), toast: document.querySelector('#toast')?.textContent || '', sheets: document.querySelectorAll('.sheet-layer').length, dialogs: document.querySelectorAll('#dialog-root [role="dialog"]').length, loading: Boolean(app?.querySelector('.loading-state')) }; })()`);
    checkEqual('redesign-late-401: 401 后 clearPrivate 清空私有界面并回到登录页', { login: after401.login, bottomNav: after401.bottomNav, cards: after401.cards, homeContent: after401.homeContent, contactContent: after401.contactContent, shell: after401.shell, localPhone: after401.localPhone, sheets: after401.sheets, dialogs: after401.dialogs, loading: after401.loading }, { login: true, bottomNav: false, cards: 0, homeContent: false, contactContent: false, shell: false, localPhone: null, sheets: 0, dialogs: 0, loading: false });
    checkIncludes('redesign-late-401: toast 提示登录失效', after401.toast, '登录已失效');
    const [lateSessionStatus, lateHomeStatus] = await page.evaluate('Promise.all([fetch("/api/mobile/auth/session", { cache: "no-store" }).then(response => response.status), fetch("/api/mobile/home", { cache: "no-store" }).then(response => response.status)])');
    checkEqual('redesign-late-401: 会话失效后受保护接口返回 401', [lateSessionStatus, lateHomeStatus], [401, 401]);
    await page.evaluate("(() => { window.__lateWrites = 0; window.__lateObserver?.disconnect?.(); window.__lateObserver = new MutationObserver(() => { window.__lateWrites += 1; }); window.__lateObserver.observe(document.querySelector('#app'), { childList: true, subtree: true, attributes: true }); window.__lateObserver.observe(document.querySelector('#dialog-root'), { childList: true, subtree: true }); })()");
    await fulfillHeld(lateHeld, 200, homeSnapshot.data);
    await pendingWait(220);
    await settle();
    const afterLate = await page.evaluate("(() => { window.__lateObserver?.disconnect?.(); const app = document.querySelector('#app'); return { writes: window.__lateWrites, login: Boolean(document.querySelector('#login-form')), cards: document.querySelectorAll('[data-module-card]').length, homeContent: Boolean(document.querySelector('.home-content')), contactContent: Boolean(document.querySelector('.contact-content')), shell: Boolean(document.querySelector('.app-shell')), loading: Boolean(app?.querySelector('.loading-state')), toggles: document.querySelectorAll('[data-home-toggle]').length, localPhone: localStorage.getItem('card-mobile-phone') }; })()");
    check('redesign-late-401: 迟到首页 200 响应不写回 DOM/本地存储', afterLate.writes === 0 && afterLate.login === true && afterLate.cards === 0 && afterLate.homeContent === false && afterLate.contactContent === false && afterLate.shell === false && afterLate.loading === false && afterLate.toggles === 0 && afterLate.localPhone === null, afterLate);
    performanceMetrics.push({ label: 'redesign-late-401', kind: 'session-expired-late-200', writesAfterClear: afterLate.writes, clearedOn401: after401.cards === 0 && after401.homeContent === false, lateResponseWroteDom: afterLate.cards > 0 || afterLate.homeContent === true });
  });

  await runCase('访客 H5 /c/:slug 横向轨道与拖拽不误触', async () => {
    check('访客 H5: 已知有效名片 slug', /^[A-Za-z0-9_-]{8,32}$/.test(slug), slug);
    visitorPage = await browser.newPage();
    const visitorRequests = [];
    visitorPage.socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data));
      if (message.method === 'Fetch.requestPaused') {
        const { requestId, request } = message.params;
        visitorRequests.push(request.url);
        let url;
        try { url = new URL(request.url); } catch { url = null; }
        if (!url || url.origin !== base) {
          blocked.push(request.url);
          void visitorPage.call('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
          return;
        }
        void visitorPage.call('Fetch.continueRequest', { requestId }).catch(() => {});
      } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        consoleErrors.push('visitor: ' + message.params.args.map(item => item.value || item.description || '').join(' '));
      } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
        const entry = message.params.entry;
        const line = 'visitor: ' + entry.text + (entry.url ? ' (' + entry.url + ')' : '');
        const statusMatch = /status of (\d+)/.exec(entry.text);
        if ((entry.source === 'network' || statusMatch) && statusMatch && ALLOWED_EXPECTED_STATUSES.has(statusMatch[1])) expectedHttpStatusLogs.push(line);
        else consoleErrors.push('log: ' + line);
      }
    });
    await visitorPage.call('Log.enable');
    await visitorPage.call('Fetch.enable', { patterns: [{ urlPattern: 'http*', requestStage: 'Request' }] });
    await visitorPage.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await visitorPage.call('Page.bringToFront');
    await visitorPage.navigate(base + '/c/' + slug);
    await visitorPage.waitFor('Boolean(document.querySelector("#visitor-view .home-view .featured-strip")) && Boolean(document.querySelector("#visitor-view .home-view .category-strip")) && !document.querySelector("#visitor-tabs").hidden && !document.querySelector(".loading-screen")', 20000);
    await pendingWait(240);
    const visitorHomeCopy = await visitorPage.evaluate('document.querySelector("#visitor-view .home-view").innerText');
    check('访客 /c 首页标题与 /m 预览一致且无旧 PoC 标题',
      ['主营业务', 'OUR BUSINESS', '生产品类', 'PRODUCT CATEGORIES', '主打款式', 'FEATURED STYLES', '自有工厂（改）', 'FACTORY', '合作须知', 'COOPERATION'].every(text => visitorHomeCopy.includes(text)) &&
      ['风格方向', '作品分类', '精选主打', '作品说明', 'COLLECTIONS'].every(text => !visitorHomeCopy.includes(text)), visitorHomeCopy);
    const visitorPosterButton = await visitorPage.evaluate("Boolean(document.querySelector('#poster-trigger, .poster-trigger, [data-action=\"open-poster\"]')) || document.querySelector('#visitor-view')?.innerText.includes('名片海报')");
    check('访客 /c 首页不显示右上角悬浮名片海报按钮', visitorPosterButton === false, visitorPosterButton);

    const visitorCss = await visitorPage.evaluate("fetch('/c/visitor.css', { cache: 'no-store' }).then(response => response.text())");
    const cssChecks = {
      touch: visitorCss.includes('-webkit-overflow-scrolling: touch'),
      scrollbarWidth: visitorCss.includes('scrollbar-width: none'),
      hiddenScrollbars: ['.featured-strip', '.category-strip', '.tag-tabs', '.gallery'].every(name => visitorCss.includes(name + '::-webkit-scrollbar { display: none; }')),
      touchAction: visitorCss.includes('touch-action: pan-x pan-y'),
      dragging: visitorCss.includes('.featured-strip.is-dragging') && visitorCss.includes('.gallery.is-dragging') && visitorCss.includes('scroll-snap-type: none')
    };
    check('visitor-css: 横向轨道含 touch 滚动/隐藏滚动条/拖拽样式', Object.values(cssChecks).every(Boolean), cssChecks);
    horizontalMetrics.push({ context: 'visitor-css-source', selector: '/c/visitor.css', ...cssChecks });
    await shotVisitor('visitor-h5-home-390');

    const featured = await measureVisitorTrack(visitorPage, '.featured-strip');
    horizontalMetrics.push({ track: '.featured-strip', context: 'visitor-home', ...featured });
    assertVisitorTrack('visitor-horizontal-featured', featured);
    const category = await measureVisitorTrack(visitorPage, '.category-strip');
    horizontalMetrics.push({ track: '.category-strip', context: 'visitor-home', ...category });
    assertVisitorTrack('visitor-horizontal-category', category);

    const featuredScroll = await scrollVisitorTrack(visitorPage, '.featured-strip', 'max');
    horizontalMetrics.push({ track: '.featured-strip', context: 'visitor-scrollLeft-set', ...featuredScroll });
    const categoryScroll = await scrollVisitorTrack(visitorPage, '.category-strip', 'max');
    horizontalMetrics.push({ track: '.category-strip', context: 'visitor-scrollLeft-set', ...categoryScroll });
    check('visitor-horizontal: 设置 scrollLeft 到末端可滚动且可归零', featuredScroll && categoryScroll && featuredScroll.set > 0 && featuredScroll.reset === 0 && categoryScroll.set > 0 && categoryScroll.reset === 0, { featuredScroll, categoryScroll });

    const featuredDrag = await dragVisitorTrack(visitorPage, '.featured-strip', '.featured-more', -260);
    horizontalMetrics.push({ track: '.featured-strip', context: 'visitor-mouse-drag', ...featuredDrag });
    check('visitor-horizontal-featured: 鼠标按住左拖使 scrollLeft 增大且拖拽中加 is-dragging', featuredDrag && featuredDrag.duringMax > featuredDrag.before && featuredDrag.held.draggingClass === true, featuredDrag);
    check('visitor-horizontal-featured: 拖拽不误触详情', await visitorPage.evaluate("!document.querySelector('#visitor-view .detail-view') && Boolean(document.querySelector('#visitor-view .featured-strip'))"), true);
    const featuredButtonPoint = await visitorPointAt(visitorPage, '.featured-strip .featured-more');
    await clickAtPage(visitorPage, featuredButtonPoint.x, featuredButtonPoint.y);
    await visitorPage.waitFor('Boolean(document.querySelector("#visitor-view .detail-view")) && Boolean(document.querySelector("#visitor-view .detail-copy .detail-name"))', 10000);
    await pendingWait(180);
    check('visitor-horizontal-featured: 非拖拽点击查看详情正常', await visitorPage.evaluate('Boolean(document.querySelector("#visitor-view .detail-view[data-detail-kind=product]"))'), true);
    await visitorPage.evaluate('document.querySelector("#visitor-view [data-action=close-detail]")?.click()');
    await visitorPage.waitFor('Boolean(document.querySelector("#visitor-view .home-view .featured-strip")) && !document.querySelector("#visitor-view .detail-view")', 10000);
    await pendingWait(180);
    await visitorPage.evaluate(`document.querySelectorAll('#visitor-view .featured-strip .featured-more')[1]?.click()`);
    await visitorPage.waitFor('Boolean(document.querySelector("#visitor-view .detail-view[data-detail-kind=product]")) && document.querySelector("#visitor-view .detail-name")?.textContent.trim() === ' + JSON.stringify(p2.name), 10000);
    await pendingWait(180);
    const visitorProductDetail = await visitorPage.evaluate(`(() => {
      const detail = document.querySelector('#visitor-view .detail-view');
      const desc = detail?.querySelector('.detail-desc');
      const style = desc ? getComputedStyle(desc) : null;
      return {
        kind: detail?.dataset.detailKind || '',
        name: detail?.querySelector('.detail-name')?.textContent.trim() || '',
        desc: desc?.textContent.trim() || '',
        truncated: desc ? desc.scrollHeight > desc.clientHeight + 1 : true,
        clamp: style?.webkitLineClamp || style?.getPropertyValue('-webkit-line-clamp') || '',
        maxHeight: style?.maxHeight || '',
        actions: [...(detail?.querySelectorAll('.detail-actions .action-button') || [])].map(button => button.textContent.trim()),
      };
    })()`);
    check('访客主打查看详情打开对应商品完整详情且简介不截断',
      visitorProductDetail.kind === 'product' && visitorProductDetail.name === p2.name &&
      visitorProductDetail.desc === p2LongDescription && !visitorProductDetail.truncated &&
      (visitorProductDetail.clamp === 'none' || visitorProductDetail.clamp === '') && visitorProductDetail.maxHeight === 'none' &&
      visitorProductDetail.actions.join('|') === '收藏|转发好友|查看联系方式', visitorProductDetail);
    await visitorPage.evaluate('document.querySelector("#visitor-view [data-action=close-detail]")?.click()');
    await visitorPage.waitFor('Boolean(document.querySelector("#visitor-view .home-view .featured-strip")) && !document.querySelector("#visitor-view .detail-view")', 10000);
    await pendingWait(180);

    const categoryDrag = await dragVisitorTrack(visitorPage, '.category-strip', '.category-card', -150);
    horizontalMetrics.push({ track: '.category-strip', context: 'visitor-mouse-drag', ...categoryDrag });
    check('visitor-horizontal-category: 鼠标按住左拖使 scrollLeft 增大且拖拽中加 is-dragging', categoryDrag && categoryDrag.duringMax > categoryDrag.before && categoryDrag.held.draggingClass === true, categoryDrag);
    check('visitor-horizontal-category: 拖拽不误触详情/分类切换', await visitorPage.evaluate("!document.querySelector('#visitor-view .detail-view') && !document.querySelector('#visitor-view .products-view') && Boolean(document.querySelector('#visitor-view .home-view .category-strip'))"), true);

    await visitorPage.evaluate('window.scrollTo(0, 0)');
    await pendingWait(80);
    const wheelPoint = await visitorPointAt(visitorPage, '.category-strip .category-card');
    const verticalWheelBefore = await visitorPage.evaluate("({ scrollY: window.scrollY, scrollLeft: document.querySelector('#visitor-view .category-strip')?.scrollLeft || 0 })");
    await visitorPage.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: wheelPoint.x, y: wheelPoint.y, deltaX: 0, deltaY: 180 });
    await pendingWait(200);
    const verticalWheelAfter = await visitorPage.evaluate("({ scrollY: window.scrollY, scrollLeft: document.querySelector('#visitor-view .category-strip')?.scrollLeft || 0 })");
    check('visitor-horizontal: 普通竖向滚轮不被劫持（窗口正常纵向滚动）', verticalWheelAfter.scrollY > verticalWheelBefore.scrollY, { before: verticalWheelBefore, after: verticalWheelAfter });
    await visitorPage.evaluate("window.scrollTo(0, 0); document.querySelector('#visitor-view .category-strip').scrollLeft = 0");
    await pendingWait(80);
    const horizontalWheelPoint = await visitorPointAt(visitorPage, '.category-strip .category-card');
    const horizontalWheelBefore = await visitorPage.evaluate("document.querySelector('#visitor-view .category-strip').scrollLeft");
    await visitorPage.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: horizontalWheelPoint.x, y: horizontalWheelPoint.y, deltaX: 120, deltaY: 0 });
    await pendingWait(180);
    const horizontalWheelAfter = await visitorPage.evaluate("document.querySelector('#visitor-view .category-strip').scrollLeft");
    check('visitor-horizontal: 原生横向 deltaX 滚轮驱动轨道 scrollLeft', horizontalWheelAfter > horizontalWheelBefore, { before: horizontalWheelBefore, after: horizontalWheelAfter });
    horizontalMetrics.push({ track: '.category-strip', context: 'visitor-wheel', verticalScrollYBefore: verticalWheelBefore.scrollY, verticalScrollYAfter: verticalWheelAfter.scrollY, horizontalScrollLeftBefore: horizontalWheelBefore, horizontalScrollLeftAfter: horizontalWheelAfter });

    await visitorPage.evaluate("document.querySelector('#visitor-view .category-strip').scrollLeft = 0");
    await pendingWait(80);
    const categoryPoint = await visitorPointAt(visitorPage, '.category-strip .category-card');
    await clickAtPage(visitorPage, categoryPoint.x, categoryPoint.y);
    await visitorPage.waitFor('Boolean(document.querySelector("#visitor-view .products-view")) && Boolean(document.querySelector("#visitor-view .tag-tabs")) && !document.querySelector("#visitor-view .products-loading") && !document.querySelector("#visitor-view .detail-view")', 15000);
    await pendingWait(180);
    check('visitor-horizontal-category: 非拖拽点击分类正常进入款式视图', await visitorPage.evaluate('Boolean(document.querySelector("#visitor-view .products-view")) && !document.querySelector("#visitor-view .home-view") && document.querySelector("#visitor-tabs [data-tab=products]")?.getAttribute("aria-current") === "page"'), true);

    const visitorColumnInfo = await visitorPage.evaluate(`(() => ({
      ariaLabel: document.querySelector('#visitor-view .tag-tabs')?.getAttribute('aria-label') || '',
      names: [...document.querySelectorAll('#visitor-view .tag-tab .tag-name')].map(node => node.textContent.trim()),
      counts: [...document.querySelectorAll('#visitor-view .tag-tab .tag-count')].map(node => node.textContent.trim()),
      ids: [...document.querySelectorAll('#visitor-view .tag-tab')].map(node => node.dataset.tagId),
      selected: [...document.querySelectorAll('#visitor-view .tag-tab')].map(node => node.getAttribute('aria-selected')),
    }))()`);
    checkEqual('visitor-h5: 款式页恰 2 个展示栏目（新款/热销）含计数、默认新款',
      visitorColumnInfo, { ariaLabel: '展示栏目', names: ['新款', '热销'], counts: ['3', '0'], ids: ['new', 'hot'], selected: ['true', 'false'] });
    const visitorProductsTop = await visitorPage.evaluate(`(() => {
      const tabs = [...document.querySelectorAll('#visitor-view .tag-tab')];
      const bar = document.querySelector('#visitor-view .tag-tabs')?.getBoundingClientRect();
      const first = tabs[0]?.getBoundingClientRect(), last = tabs[tabs.length - 1]?.getBoundingClientRect();
      const view = document.querySelector('#visitor-view .products-view');
      return {
        hasPageTitle: Boolean(document.querySelector('#visitor-view .view-header, #visitor-view .view-title')),
        textHasTitle: Boolean(view?.innerText.includes('款式画册')),
        centered: Boolean(bar && first && last) && Math.abs(((first.left + last.right) / 2) - (bar.left + bar.width / 2)) <= 2,
        topPadding: parseFloat(getComputedStyle(view).paddingTop) || 0,
      };
    })()`);
    check('访客 /c 款式页无标题、栏目居中且顶部留白', !visitorProductsTop.hasPageTitle && !visitorProductsTop.textHasTitle && visitorProductsTop.centered && visitorProductsTop.topPadding > 0, visitorProductsTop);
    const legacyTagQuery = await visitorNode('/api/visitor/cards/' + slug + '/products?tagId=' + encodeURIComponent(tagA.id));
    checkEqual('visitor-h5: 旧 tagId 查询返回 400', { status: legacyTagQuery.status, code: legacyTagQuery.data?.error?.code }, { status: 400, code: 'invalid_input' });

    const tagTabs = await measureVisitorTrack(visitorPage, '.tag-tabs');
    horizontalMetrics.push({ track: '.tag-tabs', context: 'visitor-products', ...tagTabs });
    assertVisitorTrack('visitor-horizontal-tag-tabs', tagTabs, { requireOverflow: false });
    if (tagTabs.overflowing) {
      const tagScroll = await scrollVisitorTrack(visitorPage, '.tag-tabs', 'max');
      horizontalMetrics.push({ track: '.tag-tabs', context: 'visitor-scrollLeft-set', ...tagScroll });
      check('visitor-horizontal-tag-tabs: 设置 scrollLeft 到末端可滚动且可归零', tagScroll && tagScroll.set > 0 && tagScroll.reset === 0, tagScroll);
      const selectedBeforeDrag = await visitorPage.evaluate("document.querySelector('#visitor-view .tag-tab[aria-selected=\"true\"]')?.dataset.tagId || ''");
      const tagDrag = await dragVisitorTrack(visitorPage, '.tag-tabs', '.tag-tab', -120);
      horizontalMetrics.push({ track: '.tag-tabs', context: 'visitor-mouse-drag', ...tagDrag });
      const selectedAfterDrag = await visitorPage.evaluate("document.querySelector('#visitor-view .tag-tab[aria-selected=\"true\"]')?.dataset.tagId || ''");
      const tagNoMisfire = await visitorPage.evaluate("!document.querySelector('#visitor-view .detail-view') && !document.querySelector('#dialog-root .lightbox')");
      check('visitor-horizontal-tag-tabs: 鼠标拖拽使 scrollLeft 增大且不误触切换/详情/灯箱', tagDrag && tagDrag.duringMax > tagDrag.before && tagDrag.held.draggingClass === true && selectedAfterDrag === selectedBeforeDrag && tagNoMisfire === true, { tagDrag, selectedBeforeDrag, selectedAfterDrag, tagNoMisfire });
    } else {
      horizontalMetrics.push({ track: '.tag-tabs', context: 'visitor-scrollLeft-drag-skipped', overflowing: false, scrollLeft: tagTabs.scrollLeft, scrollWidth: tagTabs.scrollWidth, clientWidth: tagTabs.clientWidth, reason: 'tag-tabs not overflowing at 390px; scrollLeft remains 0' });
      const tagNoMisfire = await visitorPage.evaluate("!document.querySelector('#visitor-view .detail-view') && !document.querySelector('#dialog-root .lightbox')");
      check('visitor-horizontal-tag-tabs: 未横向溢出时记录真实 scrollLeft/宽度且无误触', tagTabs.scrollWidth <= tagTabs.clientWidth && tagTabs.scrollLeft === 0 && tagNoMisfire === true, tagTabs);
    }

    const hotTagPoint = await visitorPointAt(visitorPage, '.tag-tab[data-tag-id="hot"]');
    await clickAtPage(visitorPage, hotTagPoint.x, hotTagPoint.y);
    await visitorPage.waitFor('document.querySelector("#visitor-view .tag-tab[data-tag-id=\\"hot\\"]")?.getAttribute("aria-selected") === "true" && !document.querySelector("#visitor-view .products-loading") && Boolean(document.querySelector("#visitor-view .empty-state"))', 15000);
    await pendingWait(180);
    const emptyColumn = await visitorPage.evaluate(`(() => ({
      cards: document.querySelectorAll('#visitor-view .product-card').length,
      emptyText: document.querySelector('#visitor-view .empty-state')?.innerText || '',
      selected: [...document.querySelectorAll('#visitor-view .tag-tab')].map(node => node.getAttribute('aria-selected')),
      counts: [...document.querySelectorAll('#visitor-view .tag-tab .tag-count')].map(node => node.textContent.trim()),
    }))()`);
    checkEqual('visitor-h5: 空栏显示「该系列暂无款式」空态且无款式卡片',
      { cards: emptyColumn.cards, emptyEmptyCopy: emptyColumn.emptyText.includes('该系列暂无款式'), emptyHint: emptyColumn.emptyText.includes('联系获取完整图册与报价'), selected: emptyColumn.selected, counts: emptyColumn.counts },
      { cards: 0, emptyEmptyCopy: true, emptyHint: true, selected: ['false', 'true'], counts: ['3', '0'] });
    check('visitor-h5: 切换热销栏目真实请求 tagId=hot', visitorRequests.some(url => url.includes('/api/visitor/cards/' + slug + '/products?') && url.includes('tagId=hot')), visitorRequests.filter(url => url.includes('/products')).slice(-3));
    await shotVisitor('visitor-h5-empty-column-390');
    const newTagPoint = await visitorPointAt(visitorPage, '.tag-tab[data-tag-id="new"]');
    await clickAtPage(visitorPage, newTagPoint.x, newTagPoint.y);
    await visitorPage.waitFor(`document.querySelector('#visitor-view .tag-tab[data-tag-id="new"]')?.getAttribute('aria-selected') === 'true' && !document.querySelector('#visitor-view .products-loading') && Boolean(document.querySelector('#visitor-view .product-card-button[data-product-id="${createdProductId}"]'))`, 20000);
    await pendingWait(180);
    check('visitor-horizontal-tag-tabs: 非拖拽点击标签切换回新款并显示含双图款式',
      await visitorPage.evaluate(`document.querySelector('#visitor-view .tag-tab[data-tag-id="new"]')?.getAttribute('aria-selected') === 'true' && Boolean(document.querySelector('#visitor-view .product-card-button[data-product-id="${createdProductId}"]'))`), true);

    const productPoint = await visitorPointAt(visitorPage, `.product-card-button[data-product-id="${createdProductId}"]`);
    await clickAtPage(visitorPage, productPoint.x, productPoint.y);
    await visitorPage.waitFor('Boolean(document.querySelector("#visitor-view .detail-view .gallery"))', 15000);
    await pendingWait(220);
    checkEqual('visitor-h5: 款式详情无旧标签 chips', await visitorPage.evaluate("document.querySelectorAll('#visitor-view .detail-tag, #visitor-view .detail-tags').length"), 0);
    const gallery = await measureVisitorTrack(visitorPage, '.gallery');
    horizontalMetrics.push({ track: '.gallery', context: 'visitor-detail', ...gallery });
    assertVisitorTrack('visitor-horizontal-gallery', gallery);
    const galleryScroll = await scrollVisitorTrack(visitorPage, '.gallery', 'max');
    horizontalMetrics.push({ track: '.gallery', context: 'visitor-scrollLeft-set', ...galleryScroll });
    check('visitor-horizontal-gallery: 设置 scrollLeft 到末端可滚动且可归零', galleryScroll && galleryScroll.set > 0 && galleryScroll.reset === 0, galleryScroll);
    await shotVisitor('visitor-h5-detail-390');

    const galleryDrag = await dragVisitorTrack(visitorPage, '.gallery', '.gallery-slide', -300);
    horizontalMetrics.push({ track: '.gallery', context: 'visitor-mouse-drag', ...galleryDrag });
    const galleryAfterDrag = await visitorPage.evaluate("({ detail: Boolean(document.querySelector('#visitor-view .detail-view .gallery')), lightbox: Boolean(document.querySelector('#dialog-root .lightbox[data-dialog=lightbox]')) })");
    check('visitor-horizontal-gallery: 鼠标按住左拖使 scrollLeft 增大且不误触灯箱/详情保持', galleryDrag && galleryDrag.duringMax > galleryDrag.before && galleryDrag.held.draggingClass === true && galleryAfterDrag.detail === true && galleryAfterDrag.lightbox === false, { galleryDrag, galleryAfterDrag });

    await visitorPage.evaluate("document.querySelector('#visitor-view .gallery').scrollLeft = 0");
    await pendingWait(100);
    const slidePoint = await visitorPointAt(visitorPage, '.gallery-slide');
    await clickAtPage(visitorPage, slidePoint.x, slidePoint.y);
    await visitorPage.waitFor('Boolean(document.querySelector("#dialog-root .overlay.lightbox[data-dialog=lightbox] .lightbox-image"))', 10000);
    check('visitor-horizontal-gallery: 非拖拽点击图片正常打开灯箱', await visitorPage.evaluate('Boolean(document.querySelector("#dialog-root .overlay.lightbox .lightbox-image")) && Boolean(document.querySelector("#dialog-root [data-action=close-lightbox]"))'), true);
    await visitorPage.evaluate('document.querySelector("#dialog-root [data-action=close-lightbox]")?.click()');
    await visitorPage.waitFor('!document.querySelector("#dialog-root .lightbox")', 5000);
    await visitorPage.evaluate('document.querySelector("#visitor-view [data-action=close-detail]")?.click()');
    await visitorPage.waitFor('Boolean(document.querySelector("#visitor-view .products-view")) && !document.querySelector("#visitor-view .detail-view")', 10000);
    await pendingWait(180);
    check('visitor-horizontal-gallery: 收起详情回到款式列表', await visitorPage.evaluate('Boolean(document.querySelector("#visitor-view .products-view .product-grid")) && !(document.querySelector("#visitor-view .products-view")?.innerText || "").includes("款式画册") && !document.querySelector("#visitor-view .products-view .view-header")'), true);
  });

  await runCase('最终不变量核对', async () => {
    checkEqual('无被拦截的非本地请求', blocked, []);
    checkEqual('无 consoleError', consoleErrors, []);
    checkEqual('无未捕获异常（CDP 监听）', exceptions, []);
    checkEqual('无未捕获异常（helper 记录）', page.exceptions || [], []);
    checkEqual('无未捕获异常（访客 H5 页面）', visitorPage?.exceptions || [], []);
    check('预期网络 4xx/5xx 日志均属于已核对状态码', expectedHttpStatusLogs.every(line => /\b(400|401|404|409|500|503)\b/.test(line)), `count=${expectedHttpStatusLogs.length}`);
    checkEqual('fake WeCom 调用次数为 1', wecomFetches.length, 1);
    checkEqual('禁止的真实通知发送回调未被调用', disallowedNotificationCalls, 0);
    checkEqual('禁止的外部微信请求回调未被调用', disallowedWechatCalls, 0);
    check('上传请求计数符合完整流程（款式 15 + 401 在途 1 + 分类 2 + 联系二维码 4 + hero 1 + featured 1 + factory 1 = 25 次，其中 1 次 503、1 次 401 会话失效）', uploadedRequests === 25 && failedUploads === 1 && unauthorizedUploads === 1, `uploads=${uploadedRequests} failed=${failedUploads} unauthorized=${unauthorizedUploads}`);
    check('全程未请求旧 /api/mobile/tags 接口', !mobileRequests.some(url => { try { return new URL(url).pathname === '/api/mobile/tags'; } catch { return false; } }), `requests=${mobileRequests.length}`);
    checkEqual('旧商家展示标签数据保留（只读兼容）', raw.listTerms(merchantId, 'tags').items.length, 2);
    const p1Final = await mobileNode('/products/' + encodeURIComponent(p1.id));
    check('最终 p1 旧标签关系保留', Array.isArray(p1Final.data?.product?.tagIds) && p1Final.data.product.tagIds.includes(tagA.id), p1Final.data?.product?.tagIds);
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
    unauthorizedUploads,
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
