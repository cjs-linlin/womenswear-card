// Isolated headless Chromium acceptance for /m .pen alignment (UujIS) + admin credentials dialog.
// Temporary SQLite, fresh browser profile via launchHeadlessBrowser, synthetic garment fixtures.
// Non-local requests are blocked at the protocol layer (CDP Fetch BlockedByClient); no user browser/desktop/network.
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
import { garmentPng } from './fixture-image.mjs';
import { openLocalMerchantStore } from '../../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { createAsyncMerchantStore } from '../../../src/server/storage/contracts.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const outputDir = resolve(root, 'tests/evidence/mobile-merchant-h5');
const visualDir = join(outputDir, 'pen-acceptance');
const resultsPath = join(outputDir, 'pen-acceptance-results.json');
const TEMP_PREFIX = 'mobile-pen-acceptance-';
const ADMIN_USERNAME = 'pen_acceptance_admin';
const ADMIN_PASSWORD = 'PenAcceptance@2026!';
const rel = path => path.replaceAll('\\', '/');
const pending = ms => new Promise(resolveWait => setTimeout(resolveWait, ms));
await mkdir(visualDir, { recursive: true });

const MODULE_CARDS = {
  hero: ['品牌门面', 'shirt'],
  business: ['主营业务', 'scissors'],
  categories: ['生产品类', 'layers'],
  featured: ['主打款式', 'gem'],
  factory: ['工厂实力', 'factory'],
  cooperation: ['合作须知', 'handshake'],
};
const MODULE_ORDER = ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'];
const MODULE_SHEETS = {
  business: { title: '编辑主营业务', bg: 'rgb(255, 255, 255)', pen: 'XznJN' },
  categories: { title: '编辑生产品类', bg: 'rgb(246, 247, 248)', pen: 'Y8HrM' },
  hero: { title: '品牌门面', bg: 'rgb(255, 255, 255)', pen: 'KfDE2' },
  featured: { title: '主打款式', bg: 'rgb(246, 247, 248)', pen: 'Maj4t' },
  factory: { title: '工厂实力', bg: 'rgb(255, 255, 255)', pen: 'OAl1P' },
  cooperation: { title: '合作须知', bg: 'rgb(242, 243, 245)', pen: 'y50MS' },
};
const SHEET_ORDER = ['business', 'categories', 'hero', 'featured', 'factory', 'cooperation'];
const MODULE_SHEET_FILES = {
  business: '02-home-business-drawer-390',
  categories: '03-home-categories-drawer-390',
  hero: '04-home-hero-drawer-390',
  featured: '05-home-featured-drawer-390',
  factory: '06-home-factory-drawer-390',
  cooperation: '07-home-cooperation-drawer-390',
};
const SCREEN_META = {
  '00-login-390': { pen: 'iUW6x', title: '登录页' },
  '01-home-390': { pen: 'Z9AVg', title: '首页主界面' },
  '02-home-business-drawer-390': { pen: 'XznJN', title: '编辑主营业务抽屉' },
  '03-home-categories-drawer-390': { pen: 'Y8HrM', title: '编辑生产品类抽屉' },
  '04-home-hero-drawer-390': { pen: 'KfDE2', title: '编辑品牌门面抽屉' },
  '05-home-featured-drawer-390': { pen: 'Maj4t', title: '编辑主打款式抽屉' },
  '06-home-factory-drawer-390': { pen: 'OAl1P', title: '编辑工厂实力抽屉' },
  '07-home-cooperation-drawer-390': { pen: 'y50MS', title: '编辑合作须知抽屉' },
  '08-products-390': { pen: 'bq7OJ', title: '款式列表主界面' },
  '09-product-edit-drawer-390': { pen: 'r9mXf', title: '新增/编辑款式抽屉' },
  '10-product-action-menu-390': { pen: 'E2HI9i', title: '款式操作菜单' },
  '11-categories-page-390': { pen: 'MR6Pa', title: '分类管理' },
  '12-contact-390': { pen: 'OVvuv', title: '联系合作主界面' },
  '13-contact-edit-drawer-390': { pen: 'EUbUb', title: '编辑联系方式抽屉' },
  '14-card-390': { pen: 'dO5Kg', title: '名片主界面' },
  '15-card-showcase-drawer-390': { pen: 'c47ix', title: '对外展示设置抽屉' },
  '16-card-poster-modal-390': { pen: 'i4xmcn', title: '海报预览与保存弹窗' },
  '17-card-questionnaire-drawer-390': { pen: 'SSnOF', title: '访客问卷设置抽屉' },
  '18-card-notification-drawer-390': { pen: 'A5krA', title: '留言通知抽屉' },
  '19-admin-credential-dialog-1440': { pen: 'MUcxK', title: '总控凭证弹窗（RZgqP 参考）' },
  '20-card-account-drawer-390': { pen: 'FtUJW', title: '当前账号抽屉' },
  'crop-modal-3-4-390': { pen: 'TA56j', title: '通用图片裁剪弹层（3:4）' },
  'crop-modal-1-1-390': { pen: 'TA56j', title: '通用图片裁剪弹层（1:1）' },
  'login-320': { pen: 'iUW6x', title: '登录页（320 宽度溢出检查）' },
  'login-430': { pen: 'iUW6x', title: '登录页（430 宽度溢出检查）' },
  'home-320': { pen: 'Z9AVg', title: '首页（320 宽度）' },
  'home-430': { pen: 'Z9AVg', title: '首页（430 宽度）' },
  'products-320': { pen: 'bq7OJ', title: '款式列表（320 宽度）' },
  'products-430': { pen: 'bq7OJ', title: '款式列表（430 宽度）' },
  'contact-320': { pen: 'OVvuv', title: '联系（320 宽度）' },
  'contact-430': { pen: 'OVvuv', title: '联系（430 宽度）' },
  'card-320': { pen: 'dO5Kg', title: '名片（320 宽度）' },
  'card-430': { pen: 'dO5Kg', title: '名片（430 宽度）' },
  'product-edit-drawer-320': { pen: 'r9mXf', title: '编辑款式抽屉（320 宽度）' },
  'product-edit-drawer-430': { pen: 'r9mXf', title: '编辑款式抽屉（430 宽度）' },
  'hero-drawer-320': { pen: 'KfDE2', title: '品牌门面抽屉（320 宽度）' },
  'showcase-drawer-320': { pen: 'c47ix', title: '对外展示设置抽屉（320 宽度）' },
  'notification-drawer-430': { pen: 'A5krA', title: '留言通知抽屉（430 宽度）' },
  'categories-page-320': { pen: 'MR6Pa', title: '分类管理（320 宽度）' },
  'categories-page-430': { pen: 'MR6Pa', title: '分类管理（430 宽度）' },
  'poster-modal-320': { pen: 'i4xmcn', title: '海报弹窗（320 宽度）' },
};
const EXPECTED_390 = [
  '00-login-390', '01-home-390', '02-home-business-drawer-390', '03-home-categories-drawer-390',
  '04-home-hero-drawer-390', '05-home-featured-drawer-390', '06-home-factory-drawer-390',
  '07-home-cooperation-drawer-390', '08-products-390', '09-product-edit-drawer-390',
  '10-product-action-menu-390', '11-categories-page-390', '12-contact-390',
  '13-contact-edit-drawer-390', '14-card-390', '15-card-showcase-drawer-390',
  '16-card-poster-modal-390', '17-card-questionnaire-drawer-390', '18-card-notification-drawer-390',
  '19-admin-credential-dialog-1440', '20-card-account-drawer-390', 'crop-modal-3-4-390', 'crop-modal-1-1-390',
];
const EXPECTED_EXTRA = [
  'login-320', 'login-430', 'home-320', 'home-430', 'products-320', 'products-430',
  'contact-320', 'contact-430', 'card-320', 'card-430', 'product-edit-drawer-320',
  'product-edit-drawer-430', 'hero-drawer-320', 'showcase-drawer-320', 'notification-drawer-430',
  'categories-page-320', 'categories-page-430', 'poster-modal-320',
];

const checks = [];
const screenshots = [];
const layoutChecks = [];
const uploadTileHits = [];
const blocked = [];
const consoleErrors = [];
const exceptions = [];
const expectedHttpStatusLogs = [];
const expectedServerFailureLogs = [];
const wecomFetches = [];
const POSTER_QR_RECTS = {
  minimal: { x: 558, y: 1008, width: 144, height: 144 },
  gallery: { x: 574, y: 1024, width: 128, height: 128 },
  single: { x: 574, y: 1028, width: 128, height: 128 },
};
const colorNear = (actual, expected, tolerance = 2) => Array.isArray(actual) && expected.every((value, index) => Math.abs(actual[index] - value) <= tolerance);
let currentScreen = 'setup';
let merchantName = '翎间工作室';
const brandName = merchantName;
const heroDescription = '记录剪裁、面料与日常穿着的女装作品。';
const heroSlogan = '独立女装 · 极简日常';
const contactFixture = { name: '林然', phone: '138 0013 8000', wechatId: 'lin_studio', address: '杭州市余杭区合成路 88 号' };
const HOME_ENABLED = { hero: true, business: true, categories: true, featured: false, factory: true, cooperation: false };
// Legacy catalog tag names: seeded only as old merchant tag data (relations must be preserved); /m no longer displays or writes tags.
const EXPECTED_TAG_NAMES = ['当季新款', '经典常青', '通勤系列'];
const EXPECTED_CATEGORY_NAMES = ['上衣', '外套', '连衣裙'];
const EXPECTED_PRODUCTS = [
  { name: '挺括白衬衫', sku: 'AC-001', category: '上衣', featured: true },
  { name: '柔和针织衫', sku: 'AC-002', category: '上衣', featured: false },
  { name: '廓形长风衣', sku: 'AC-003', category: '外套', featured: false },
  { name: '轻盈半裙', sku: 'AC-004', category: '连衣裙', featured: false },
];

function setScreen(id) { currentScreen = id; }
function check(name, condition, detail) {
  const passed = Boolean(condition);
  checks.push({ screen: currentScreen, name, passed, ...(passed ? {} : { detail: detail === undefined ? null : detail }) });
  return passed;
}
function eq(name, actual, expected) {
  const passed = JSON.stringify(actual) === JSON.stringify(expected);
  checks.push({ screen: currentScreen, name, passed, ...(passed ? {} : { expected, actual }) });
  return passed;
}
function nearCheck(name, actual, expected, tolerance) {
  const passed = typeof actual === 'number' && Math.abs(actual - expected) <= tolerance;
  checks.push({ screen: currentScreen, name, passed, ...(passed ? { actual } : { expected, tolerance, actual }) });
  return passed;
}
function matchCheck(name, actual, regex) {
  const passed = typeof actual === 'string' && regex.test(actual);
  checks.push({ screen: currentScreen, name, passed, ...(passed ? {} : { pattern: String(regex), actual }) });
  return passed;
}
function rgbaCheck(name, actual, prefix) {
  const passed = typeof actual === 'string' && actual.startsWith(prefix);
  checks.push({ screen: currentScreen, name, passed, ...(passed ? {} : { expectedPrefix: prefix, actual }) });
  return passed;
}

const DOM_HELPERS = `
  const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, centerX: (r.left + r.right) / 2, centerY: (r.top + r.bottom) / 2 }; };
  const style = (el, pseudo) => { if (!el) return null; const s = getComputedStyle(el, pseudo || null); return { fontSize: s.fontSize, fontWeight: s.fontWeight, color: s.color, backgroundColor: s.backgroundColor, borderRadius: s.borderRadius, borderTopLeftRadius: s.borderTopLeftRadius, borderTopRightRadius: s.borderTopRightRadius, borderBottomLeftRadius: s.borderBottomLeftRadius, borderBottomRightRadius: s.borderBottomRightRadius, width: s.width, height: s.height, display: s.display, overflowX: s.overflowX, textAlign: s.textAlign, alignItems: s.alignItems, justifyContent: s.justifyContent, gap: s.gap, padding: s.padding, borderTopColor: s.borderTopColor, borderTopWidth: s.borderTopWidth, letterSpacing: s.letterSpacing, opacity: s.opacity, lineHeight: s.lineHeight, gridTemplateColumns: s.gridTemplateColumns, columnGap: s.columnGap, rowGap: s.rowGap, position: s.position, left: s.left, right: s.right, top: s.top, bottom: s.bottom, content: s.content, minWidth: s.minWidth, maxWidth: s.maxWidth, minHeight: s.minHeight, maxHeight: s.maxHeight, objectFit: s.objectFit, aspectRatio: s.aspectRatio }; };
  const visible = el => { if (!el) return false; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.display !== 'none' && s.visibility !== 'hidden' && !el.closest('[hidden]') && !el.closest('.sr-only'); };
  const textCenter = el => { if (!el) return null; const range = document.createRange(); range.selectNodeContents(el); const r = range.getBoundingClientRect(); return { left: r.left, right: r.right, centerX: (r.left + r.right) / 2, width: r.width, height: r.height }; };
  const near = (a, b, tolerance) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tolerance;
  const overlapArea = (a, b) => { if (!a || !b) return 0; const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)); const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)); return Math.round(w * h * 100) / 100; };
  const circleBox = (buttonEl, buttonRect) => {
    if (!buttonEl || !buttonRect) return null;
    const ps = getComputedStyle(buttonEl, '::before');
    if (!ps || ps.content === 'none' || ps.display === 'none') return null;
    const w = parseFloat(ps.width), h = parseFloat(ps.height);
    const top = parseFloat(ps.top), right = parseFloat(ps.right), bottom = parseFloat(ps.bottom), left = parseFloat(ps.left);
    if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
    const cx = Number.isFinite(right) ? buttonRect.right - right - w / 2 : (Number.isFinite(left) ? buttonRect.left + left + w / 2 : null);
    const cy = Number.isFinite(top) ? buttonRect.top + top + h / 2 : (Number.isFinite(bottom) ? buttonRect.bottom - bottom - h / 2 : null);
    if (cx === null || cy === null) return null;
    return { width: w, height: h, centerX: cx, centerY: cy };
  };
  const probeTileHit = (tileEl, removeEl, replaceEl) => {
    if (!removeEl && !replaceEl) return null;
    const scroller = tileEl.closest('.sheet-body, .dialog-body');
    const savedScroll = scroller ? scroller.scrollTop : null;
    const savedWin = { x: window.scrollX, y: window.scrollY };
    const iconOf = el => (el ? el.querySelector('.icon') : null);
    const inViewport = r => Boolean(r) && r.centerX >= 0 && r.centerY >= 0 && r.centerX <= innerWidth && r.centerY <= innerHeight;
    const needsScroll = [removeEl, replaceEl].some(el => { const r = rect(iconOf(el)); return r && !inViewport(r); });
    if (needsScroll) tileEl.scrollIntoView({ block: 'center', inline: 'nearest' });
    const probe = (el, otherEl) => {
      if (!el) return null;
      const iconEl = iconOf(el);
      const iconRect = rect(iconEl);
      const buttonRect = rect(el);
      const otherRect = otherEl ? rect(otherEl) : null;
      const cx = iconRect ? iconRect.centerX : null;
      const cy = iconRect ? iconRect.centerY : null;
      const vp = cx !== null && cy !== null && cx >= 0 && cy >= 0 && cx <= innerWidth && cy <= innerHeight;
      const target = vp ? document.elementFromPoint(cx, cy) : null;
      const hitButton = target ? target.closest('button') : null;
      const inRect = (x, y, r) => Boolean(r) && x !== null && y !== null && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      return {
        iconRect, buttonRect,
        iconCenter: { x: cx, y: cy },
        inViewport: vp,
        hitTag: target ? target.tagName : null,
        hitClass: target && typeof target.className === 'string' ? target.className : '',
        hitSelf: Boolean(hitButton && hitButton === el),
        hitRemove: Boolean(target && target.closest('.tile-remove')),
        hitReplace: Boolean(target && target.closest('.tile-replace')),
        centerInOwnButton: inRect(cx, cy, buttonRect),
        centerInOtherButton: inRect(cx, cy, otherRect),
        circle: circleBox(el, buttonRect)
      };
    };
    const removeProbe = probe(removeEl, replaceEl);
    const replaceProbe = probe(replaceEl, removeEl);
    let circleDistance = null;
    if (removeProbe?.circle && replaceProbe?.circle) {
      circleDistance = Math.hypot(removeProbe.circle.centerX - replaceProbe.circle.centerX, removeProbe.circle.centerY - replaceProbe.circle.centerY);
      circleDistance = Math.round(circleDistance * 100) / 100;
    }
    if (needsScroll) {
      if (scroller && savedScroll !== null) scroller.scrollTop = savedScroll;
      window.scrollTo(savedWin.x, savedWin.y);
    }
    return { remove: removeProbe, replace: replaceProbe, circleDistance, scrolledIntoView: needsScroll };
  };
  const collectUpload = grid => {
    if (!grid) return null;
    const tiles = [...grid.querySelectorAll('.upload-tile')].map(tile => {
      const tr = rect(tile);
      const removeEl = tile.querySelector('.tile-remove');
      const replaceEl = tile.querySelector('.tile-replace');
      const firstEl = tile.querySelector('.tile-first');
      const rm = rect(removeEl); const rp = rect(replaceEl);
      const hit = probeTileHit(tile, removeEl, replaceEl);
      return {
        key: tile.dataset.uploadTile, state: tile.dataset.state, kind: tile.dataset.kind, rect: tr,
        square: Math.abs(tr.width - tr.height) <= 0.75,
        mediaSrc: tile.querySelector('.tile-media')?.getAttribute('src') || '',
        coverTag: tile.querySelector('.cover-tag')?.textContent || '',
        remove: removeEl ? { rect: rm, icon: removeEl.querySelector('img')?.getAttribute('src') || '', label: removeEl.getAttribute('aria-label') || '', inTopRight: rm.centerX > tr.left + tr.width / 2 && rm.centerY < tr.top + tr.height / 2, contained: rm.left >= tr.left - 1 && rm.right <= tr.right + 1 && rm.top >= tr.top - 1 && rm.bottom <= tr.bottom + 1 } : null,
        replace: replaceEl ? { rect: rp, icon: replaceEl.querySelector('img')?.getAttribute('src') || '', label: replaceEl.getAttribute('aria-label') || '', inBottomRight: rp.centerX > tr.left + tr.width / 2 && rp.centerY > tr.top + tr.height / 2, contained: rp.left >= tr.left - 1 && rp.right <= tr.right + 1 && rp.top >= tr.top - 1 && rp.bottom <= tr.bottom + 1 } : null,
        overlapArea: overlapArea(rm, rp),
        hit,
        first: firstEl ? { rect: rect(firstEl), text: firstEl.textContent.trim(), label: firstEl.getAttribute('aria-label') || '' } : null,
        srState: tile.querySelector('[data-upload-state]')?.textContent || ''
      };
    });
    const addEl = grid.querySelector('.upload-add');
    const addRect = rect(addEl);
    return {
      gridRect: rect(grid), display: getComputedStyle(grid).display, columns: getComputedStyle(grid).gridTemplateColumns, gap: getComputedStyle(grid).gap,
      tiles, tileCount: tiles.length,
      add: addEl ? { rect: addRect, square: Math.abs(addRect.width - addRect.height) <= 0.75, icon: addEl.querySelector('img')?.getAttribute('src') || '', text: addEl.textContent.trim(), ariaLabel: addEl.getAttribute('aria-label') || '' } : null
    };
  };
  const collectOldUpload = rootEl => {
    const scope = rootEl || document;
    const visibleText = text => [...scope.querySelectorAll('*')].some(el => el.children.length === 0 && el.textContent.trim() === text && visible(el));
    const fileAdd = scope.querySelector('[data-file-add]');
    const fileReplace = scope.querySelector('[data-file-replace]');
    return {
      chooseAlbum: scope.querySelectorAll('[data-choose-album]').length,
      chooseCamera: scope.querySelectorAll('[data-choose-camera]').length,
      fileAlbum: scope.querySelectorAll('[data-file-album]').length,
      fileCamera: scope.querySelectorAll('[data-file-camera]').length,
      photoCard: scope.querySelectorAll('.photo-card').length,
      photoState: scope.querySelectorAll('.photo-state').length,
      visibleAlbum: visibleText('从相册选择'),
      visibleCamera: visibleText('+ 拍照') || visibleText('拍照'),
      visibleDone: visibleText('已完成'),
      fileAdd: fileAdd ? { accept: fileAdd.getAttribute('accept'), multiple: fileAdd.multiple, capture: fileAdd.hasAttribute('capture'), hidden: fileAdd.hidden } : null,
      fileReplace: fileReplace ? { accept: fileReplace.getAttribute('accept'), capture: fileReplace.hasAttribute('capture'), hidden: fileReplace.hidden } : null
    };
  };
`;

const INJECTED_SCRIPT = `
  (() => {
    window.__apiRequests = [];
    window.__apiResponses = [];
    window.__nativeDialogs = [];
    window.__copiedTexts = [];
    const nativeDialog = name => function () { window.__nativeDialogs.push(name); throw new Error('Native dialog forbidden during acceptance: ' + name); };
    window.alert = nativeDialog('alert');
    window.confirm = nativeDialog('confirm');
    window.prompt = nativeDialog('prompt');
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, options = {}) => {
      let meta = null;
      try {
        const url = typeof input === 'string' ? input : (input && input.url) || String(input);
        const method = String((options && options.method) || (input && input.method) || 'GET').toUpperCase();
        let body = null;
        if (options && typeof options.body === 'string') { try { body = JSON.parse(options.body); } catch { body = options.body; } }
        window.__apiRequests.push({ url, method, body });
        meta = { url, method };
      } catch (error) { /* recording must never break app requests */ }
      return originalFetch(input, options).then(response => {
        try { if (meta) window.__apiResponses.push({ url: meta.url, method: meta.method, status: response.status }); } catch (error) { /* ignore */ }
        return response;
      });
    };
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async value => { window.__copiedTexts.push(String(value)); } }
      });
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    } catch (error) { /* ignore */ }
  })();
`;

let base = '';
let browser = null;
let service = null;
let tempDir = '';
let cropFixturePath = '';
let raw = null;
let mobilePage = null;
let adminPage = null;
let auxPage = null;
let wecomFetchCalls = 0;
let sendNotificationCalls = 0;
let fatalError = null;
const pages = [];
let phone = '';
let password = 'Card26';
let seeded = null;
let failLayoutStatus = 0;
let holdRules = [];
const heldRequests = [];
const performanceMetrics = [];
const horizontalMetrics = [];

function addHold({ method = 'GET', path, prefix = false }) {
  const rule = { method, path, prefix };
  holdRules.push(rule);
  return rule;
}
function clearHold(rule) {
  holdRules = holdRules.filter(entry => entry !== rule);
}
function fulfillHeld(held, status, payload) {
  return held.page.call('Fetch.fulfillRequest', {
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
    await pending(20);
  }
}
async function responseCount(page, pathname, method = 'GET') {
  return page.evaluate(`window.__apiResponses.filter(r => r.method === ${JSON.stringify(method)} && (() => { try { return new URL(r.url, location.origin).pathname === ${JSON.stringify(pathname)}; } catch { return false; } })()).length`);
}
async function waitForResponse(page, pathname, mark, { method = 'GET', timeout = 15000 } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if ((await responseCount(page, pathname, method)) > mark) return true;
    await pending(25);
  }
  throw new Error('Timed out waiting for API response ' + method + ' ' + pathname);
}

async function openPage(label, { width, height, mobile }) {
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
        return;
      }
      const method = String(request.method || 'GET').toUpperCase();
      let pathname = '';
      try { pathname = new URL(request.url).pathname; } catch { pathname = ''; }
      const ruleIndex = holdRules.findIndex(rule => rule.method === method && (rule.prefix ? pathname.startsWith(rule.path) : pathname === rule.path));
      if (ruleIndex >= 0) {
        const [rule] = holdRules.splice(ruleIndex, 1);
        heldRequests.push({ page, label, requestId, method, path: pathname, url: request.url, rule });
        return;
      }
      void page.call('Fetch.continueRequest', { requestId }).catch(() => {});
    } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      consoleErrors.push(label + ': ' + message.params.args.map(item => item.value || item.description || '').join(' '));
    } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      const entry = message.params.entry;
      const line = label + ': log ' + entry.text + (entry.url ? ' (' + entry.url + ')' : '');
      if (entry.source === 'network' || /^Failed to load resource: the server responded with a status of (400|401|403|404|409|503)/.test(entry.text)) {
        expectedHttpStatusLogs.push(line);
      } else consoleErrors.push(line);
    } else if (message.method === 'Runtime.exceptionThrown') {
      const detail = message.params.exceptionDetails;
      exceptions.push(label + ': ' + (detail.exception?.description || detail.text || 'exception'));
    }
  });
  await page.call('Log.enable');
  await page.call('Fetch.enable', { patterns: [{ urlPattern: 'http*', requestStage: 'Request' }] });
  await page.call('Page.addScriptToEvaluateOnNewDocument', { source: INJECTED_SCRIPT });
  await setViewport(page, width, height, mobile);
  return page;
}

async function setViewport(page, width, height, mobile = true) {
  await page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
}

async function settle(page) {
  await page.call('Page.bringToFront').catch(() => {});
  await page.waitFor("document.visibilityState === 'visible' && document.getAnimations().every(animation => animation.playState !== 'running' || animation.animationName === 'spin')", 4000).catch(() => {});
  await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))').catch(() => {});
}

async function waitImages(page) {
  await page.waitFor(`(() => {
    const images = [...document.querySelectorAll('img')].filter(image => {
      const r = image.getBoundingClientRect();
      return r.width > 1 && r.height > 1 && !image.closest('[hidden]');
    });
    return images.every(image => image.complete && image.naturalWidth > 0);
  })()`, 6000).catch(() => {});
}

async function click(page, selector) {
  await page.waitFor(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return Boolean(el) && !el.disabled; })()`, 10000);
  await page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('Missing element: ' + ${JSON.stringify(selector)});
    if (el.disabled) throw new Error('Disabled element: ' + ${JSON.stringify(selector)});
    el.click();
  })()`);
}

async function fill(page, selector, value) {
  await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, 10000);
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
  await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, 10000);
  await page.evaluate(`(() => {
    const form = document.querySelector(${JSON.stringify(selector)});
    if (!form) throw new Error('Missing form ' + ${JSON.stringify(selector)});
    form.requestSubmit();
  })()`);
}

async function pressEscape(page) {
  await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
}

async function clickAt(page, x, y) {
  await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x, y });
  await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x, y });
}

async function setFiles(page, selector, files) {
  const { root: documentNode } = await page.call('DOM.getDocument', { depth: 0 });
  const { nodeId } = await page.call('DOM.querySelector', { nodeId: documentNode.nodeId, selector });
  if (!nodeId) throw new Error('Missing file input: ' + selector);
  await page.call('DOM.setFileInputFiles', { nodeId, files });
}

async function checkCropModal(page, label, ratio) {
  await page.waitFor("Boolean(document.querySelector('.crop-dialog')) && Boolean(document.querySelector('.crop-confirm'))", 10000);
  await settle(page);
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('.crop-dialog');
    if (!dialog) return null;
    const mask = dialog.closest('.dialog-mask') || document.querySelector('#dialog-root .dialog-mask');
    const title = dialog.querySelector('#dialog-title');
    const hint = dialog.querySelector('[data-crop-hint]');
    const lock = dialog.querySelector('[data-crop-lock]');
    const confirm = dialog.querySelector('.crop-confirm');
    const cancel = dialog.querySelector('.crop-cancel');
    const close = dialog.querySelector('.crop-close');
    const foot = dialog.querySelector('.crop-foot');
    const canvas = dialog.querySelector('.crop-canvas');
    const range = dialog.querySelector('[data-crop-range]');
    const percent = dialog.querySelector('[data-crop-percent]');
    return {
      viewportWidth: innerWidth, viewportHeight: innerHeight,
      box: rect(dialog), maskStyle: style(mask), dialogStyle: style(dialog),
      title: title?.textContent.trim() || '', titleStyle: style(title),
      hint: hint?.textContent.trim() || '', hintStyle: style(hint),
      lock: lock?.textContent.trim() || '',
      confirm: confirm ? { text: confirm.textContent.trim(), rect: rect(confirm), style: style(confirm) } : null,
      cancel: cancel ? { text: cancel.textContent.trim(), rect: rect(cancel), style: style(cancel) } : null,
      close: close ? { rect: rect(close), style: style(close) } : null,
      foot: foot ? { rect: rect(foot), style: style(foot) } : null,
      canvas: canvas ? { width: canvas.getAttribute('width'), height: canvas.getAttribute('height'), rect: rect(canvas), touchAction: getComputedStyle(canvas).touchAction } : null,
      range: range ? { min: range.getAttribute('min'), max: range.getAttribute('max'), value: range.value } : null,
      percent: percent?.textContent.trim() || '',
      text: dialog.innerText,
      buttons: [...dialog.querySelectorAll('button')].map(b => b.textContent.trim()).filter(Boolean),
    };
  })()`);
  check(`${label}: 裁剪弹层存在`, Boolean(info), info);
  if (!info) return null;
  eq(`${label}: 标题为裁剪图片`, info.title, '裁剪图片');
  check(`${label}: 提示含 ${ratio} 展示比例`, info.hint.includes(`保持 ${ratio} 展示比例`), info.hint);
  check(`${label}: 锁定徽标含 ${ratio}`, info.lock.includes(`${ratio} 锁定`), info.lock);
  check(`${label}: 深色底 #0E1114`, info.maskStyle?.backgroundColor === 'rgb(14, 17, 20)' && info.dialogStyle?.backgroundColor === 'rgb(14, 17, 20)', { mask: info.maskStyle?.backgroundColor, dialog: info.dialogStyle?.backgroundColor });
  check(`${label}: 底部操作条 #14181D`, info.foot?.style?.backgroundColor === 'rgb(20, 24, 29)', info.foot?.style?.backgroundColor);
  check(`${label}: 确认按钮白底黑字 48px r10`, info.confirm && info.confirm.text.includes('确认裁剪') && info.confirm.style.backgroundColor === 'rgb(255, 255, 255)' && info.confirm.style.color === 'rgb(22, 26, 31)' && Math.abs(info.confirm.rect.height - 48) <= 0.5 && info.confirm.style.borderTopLeftRadius === '10px', info.confirm);
  check(`${label}: 取消/关闭按钮热区 >= 43`, info.cancel && info.cancel.rect.width >= 43 && info.cancel.rect.height >= 43 && info.close && info.close.rect.width >= 43 && info.close.rect.height >= 43, { cancel: info.cancel?.rect, close: info.close?.rect });
  check(`${label}: 裁剪画布与缩放控件`, info.canvas && Number(info.canvas.width) > 0 && Number(info.canvas.height) > 0 && info.canvas.touchAction === 'none' && info.range && info.range.min === '1' && info.range.max === '3' && info.percent === '100%', { canvas: info.canvas, range: info.range, percent: info.percent });
  check(`${label}: 未提供旋转/更换图片按钮`, !/旋转/.test(info.text) && !/更换图片/.test(info.text), info.buttons);
  check(`${label}: 弹层在视口内且无横向溢出`, info.box.left >= -1 && info.box.right <= info.viewportWidth + 1 && info.box.top >= -1 && info.box.bottom <= info.viewportHeight + 1, info.box);
  await settle(page);
  const focusState = await page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('.crop-dialog');
    const active = document.activeElement;
    return {
      activeInside: Boolean(active && dialog && dialog.contains(active)),
      activeIsContainer: active === dialog,
      activeClass: typeof active?.className === 'string' ? active.className : '',
      activeLabel: active?.getAttribute?.('aria-label') || '',
      closeFocused: active === dialog?.querySelector('.crop-close'),
    };
  })()`);
  check(`${label}: 初始焦点落在裁剪弹层关闭按钮而非容器`, focusState.activeInside === true && focusState.activeIsContainer === false && focusState.closeFocused === true, focusState);
  await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: 8 });
  await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: 8 });
  const afterShiftTab = await page.evaluate("(() => { const d = document.querySelector('.crop-dialog'); const a = document.activeElement; return { inside: Boolean(a && d && d.contains(a)), isLast: a === d?.querySelector('.crop-confirm'), label: a?.getAttribute?.('aria-label') || a?.textContent?.trim() || '' }; })()");
  check(`${label}: 关闭按钮 Shift+Tab 回绕到裁剪弹层最后控件而不逃出`, afterShiftTab.inside === true && afterShiftTab.isLast === true, afterShiftTab);
  await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
  await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
  const afterTab = await page.evaluate("(() => { const d = document.querySelector('.crop-dialog'); const a = document.activeElement; return { inside: Boolean(a && d && d.contains(a)), isClose: a === d?.querySelector('.crop-close') }; })()");
  check(`${label}: 最后控件 Tab 回绕到关闭按钮而不逃出`, afterTab.inside === true && afterTab.isClose === true, afterTab);
  await page.evaluate("(() => { const d = document.querySelector('.crop-dialog'); d?.focus(); })()");
  await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: 8 });
  await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: 8 });
  const afterContainerShiftTab = await page.evaluate("(() => { const d = document.querySelector('.crop-dialog'); const a = document.activeElement; return { inside: Boolean(a && d && d.contains(a)), isLast: a === d?.querySelector('.crop-confirm') }; })()");
  check(`${label}: 容器自身 Shift+Tab 也被拉回最后控件`, afterContainerShiftTab.inside === true && afterContainerShiftTab.isLast === true, afterContainerShiftTab);
  await page.evaluate("document.querySelector('.crop-dialog')?.focus()");
  return info;
}

async function hoverState(page, selector) {
  return page.evaluate(`(() => { ${DOM_HELPERS}
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, rect: rect(el), viewportWidth: innerWidth, viewportHeight: innerHeight, backgroundColor: s.backgroundColor, backgroundImage: s.backgroundImage, color: s.color, opacity: s.opacity };
  })()`);
}

async function checkHoverNoGray(page, selector, label) {
  const savedScroll = await page.evaluate('window.scrollY');
  await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) el.scrollIntoView({ block: 'center', inline: 'nearest' }); })()`);
  await pending(50);
  const before = await hoverState(page, selector);
  if (!before) { check(`${label}: 元素存在`, false, selector); return null; }
  check(`${label}: 元素可 hover`, before.rect.width > 0 && before.rect.height > 0 && before.x >= 0 && before.x <= before.viewportWidth && before.y >= 0 && before.y <= before.viewportHeight, before.rect);
  await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: before.x, y: before.y });
  await pending(90);
  const after = await hoverState(page, selector);
  const gray = new Set(['rgb(235, 237, 240)', 'rgb(221, 225, 230)']);
  check(`${label}: 真实 hover 背景不变且无灰块`, after.backgroundColor === before.backgroundColor && after.backgroundImage === before.backgroundImage && !gray.has(after.backgroundColor), { before, after });
  await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 70 });
  await pending(60);
  await page.evaluate(`window.scrollTo(0, ${Number(savedScroll) || 0})`);
  return { before, after };
}

async function checkActiveFeedback(page, selector, label) {
  const savedScroll = await page.evaluate('window.scrollY');
  const info = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return { x: r.left + r.width / 2, y: r.top + r.height / 2, opacity: s.opacity, backgroundColor: s.backgroundColor }; })()`);
  if (!info) { check(`${label}: 元素存在`, false, selector); return; }
  await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y });
  await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: info.x, y: info.y });
  await pending(80);
  const pressed = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const s = getComputedStyle(el); return { opacity: s.opacity, backgroundColor: s.backgroundColor }; })()`);
  await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: 2, y: 70 });
  await pending(80);
  const released = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const s = getComputedStyle(el); return { opacity: s.opacity, backgroundColor: s.backgroundColor }; })()`);
  check(`${label}: 按下时 active 半透明反馈且不变灰底`, pressed.opacity === '0.78' && pressed.backgroundColor === info.backgroundColor, { before: info, pressed });
  check(`${label}: 松开后恢复常态`, released.opacity === info.opacity && released.backgroundColor === info.backgroundColor, { before: info, released });
  await page.evaluate(`window.scrollTo(0, ${Number(savedScroll) || 0})`);
}

async function checkFocusVisible(page, label) {
  await page.evaluate('document.activeElement?.blur?.();');
  await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
  await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
  await pending(80);
  const info = await page.evaluate(`(() => { const el = document.activeElement; if (!el || el === document.body) return null; const s = getComputedStyle(el); return { tag: el.tagName, text: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 20), focusVisible: el.matches(':focus-visible'), outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, outlineColor: s.outlineColor }; })()`);
  check(`${label}: 键盘 Tab 聚焦命中 :focus-visible 并显示轮廓`, info && info.focusVisible === true && info.outlineStyle !== 'none' && parseFloat(info.outlineWidth) >= 1, info);
  await page.evaluate('document.activeElement?.blur?.();');
  return info;
}

async function checkNoUIKit(page, label) {
  const info = await page.evaluate(`(() => ({
    sheets: [...document.styleSheets].map(sheet => sheet.href || ''),
    links: [...document.querySelectorAll('link[rel="stylesheet"]')].map(link => link.getAttribute('href') || ''),
    resources: performance.getEntriesByType('resource').map(entry => { try { return new URL(entry.name).pathname; } catch { return entry.name; } }).filter(path => path.startsWith('/admin/ui-kit/') || /\\.woff2?$/.test(path)),
  }))()`);
  check(`${label}: 未加载 admin ui-kit 样式与字体资源`, info.links.every(href => !href.includes('/admin/ui-kit/')) && info.sheets.every(href => !href.includes('/admin/ui-kit/')) && info.resources.length === 0, info);
}

async function pageJson(page, path, { method = 'GET', body } = {}) {
  return page.evaluate(`fetch(${JSON.stringify(path)}, {
    method: ${JSON.stringify(method)}, credentials: 'same-origin', cache: 'no-store',
    headers: ${body === undefined ? '{}' : JSON.stringify({ 'Content-Type': 'application/json' })},
    ${body === undefined ? '' : `body: ${JSON.stringify(JSON.stringify(body))},`}
  }).then(async response => {
    const text = await response.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { status: response.status, data };
  })`);
}

async function shot(page, name) {
  await settle(page);
  await waitImages(page);
  const file = join(visualDir, name + '.png');
  await page.call('Page.bringToFront').catch(() => {});
  try { await page.screenshot(file); } catch {
    await page.call('Page.bringToFront').catch(() => {});
    await pending(150);
    await page.screenshot(file);
  }
  const buffer = await readFile(file);
  const width = buffer.readUInt32BE(16), height = buffer.readUInt32BE(20);
  const viewport = await page.evaluate('({ width: innerWidth, height: innerHeight })');
  const meta = SCREEN_META[name] || { pen: 'n/a', title: name };
  screenshots.push({
    file: name + '.png', name, path: rel(file), width, height, bytes: buffer.length,
    viewportWidth: viewport.width, viewportHeight: viewport.height,
    pen: meta.pen, title: meta.title, screenAtCapture: currentScreen,
    blockedAtCapture: blocked.length, consoleErrorsAtCapture: consoleErrors.length, exceptionsAtCapture: exceptions.length,
  });
}

async function inspectLayout(page, label) {
  const result = await page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet');
    const dialog = document.querySelector('#dialog-root [role="dialog"]');
    const scope = sheet || dialog || document.querySelector('#app');
    const controls = scope ? [...scope.querySelectorAll('button, a[href], input, textarea')].filter(visible) : [];
    const measured = controls.map(el => {
      const r = el.getBoundingClientRect();
      let insideScrollX = false;
      let parent = el.parentElement;
      while (parent) {
        const cs = getComputedStyle(parent);
        if (['auto', 'scroll'].includes(cs.overflowX)) { insideScrollX = true; break; }
        parent = parent.parentElement;
      }
      return {
        tag: el.tagName,
        key: el.dataset.action || el.dataset.homeToggle || el.dataset.productMenu || el.dataset.sheetClose || el.dataset.dialogClose || el.dataset.cardRule || el.dataset.posterStyle || '',
        text: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24),
        height: Math.round(r.height * 10) / 10, width: Math.round(r.width * 10) / 10,
        left: Math.round(r.left * 10) / 10, right: Math.round(r.right * 10) / 10, insideScrollX
      };
    });
    const short = measured.filter(c => c.height < 43);
    const clipped = measured.filter(c => !c.insideScrollX && (c.left < -1 || c.right > innerWidth + 1));
    let layerBox = null;
    if (sheet || dialog) {
      const box = sheet || dialog;
      const r = box.getBoundingClientRect();
      const body = box.querySelector('.sheet-body, .dialog-body');
      layerBox = {
        kind: sheet ? 'sheet' : 'dialog',
        left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height,
        scrollWidth: box.scrollWidth, clientWidth: box.clientWidth,
        bodyOverflowX: body ? body.scrollWidth - body.clientWidth : 0,
        borderRadius: getComputedStyle(box).borderRadius
      };
    }
    return {
      innerWidth, innerHeight,
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      controls: measured.length,
      minHeight: measured.length ? Math.min(...measured.map(c => c.height)) : null,
      minWidth: measured.length ? Math.min(...measured.map(c => c.width)) : null,
      below44: measured.filter(c => c.height < 44).length,
      short, clipped, layerBox,
      appInert: Boolean(document.querySelector('#app')?.inert || document.querySelector('#app')?.hasAttribute('inert'))
    };
  })()`);
  const tag = label;
  const docOk = result.docScrollWidth <= result.innerWidth + 1;
  const bodyOk = result.bodyScrollWidth <= result.innerWidth + 1;
  const heightOk = result.short.length === 0;
  const clippedOk = result.clipped.length === 0;
  let layerOk = true;
  const layerChecks = [];
  if (result.layerBox) {
    const b = result.layerBox;
    const boundsOk = b.left >= -1 && b.right <= result.innerWidth + 1 && b.top >= -1 && b.bottom <= result.innerHeight + 1;
    const innerOk = b.scrollWidth <= b.clientWidth + 1 && b.bodyOverflowX <= 1;
    layerOk = boundsOk && innerOk;
    layerChecks.push({ boundsOk, innerOk });
    check(`${tag}: 弹层在视口范围内`, boundsOk, b);
    check(`${tag}: 弹层内部无横向溢出`, innerOk, b);
  }
  check(`${tag}: 无横向溢出 (scrollWidth<=innerWidth+1)`, docOk, { docScrollWidth: result.docScrollWidth, innerWidth: result.innerWidth });
  check(`${tag}: body 无横向溢出`, bodyOk, { bodyScrollWidth: result.bodyScrollWidth, innerWidth: result.innerWidth });
  check(`${tag}: 可见控件热区高度 >= 43px`, heightOk, result.short.slice(0, 12));
  check(`${tag}: 可见控件无越界/裁切`, clippedOk, result.clipped.slice(0, 12));
  layoutChecks.push({
    screen: currentScreen, label, innerWidth: result.innerWidth, innerHeight: result.innerHeight,
    docScrollWidth: result.docScrollWidth, bodyScrollWidth: result.bodyScrollWidth,
    controls: result.controls, minHeight: result.minHeight, minWidth: result.minWidth, below44: result.below44,
    shortCount: result.short.length, short: result.short.slice(0, 12),
    clippedCount: result.clipped.length, clipped: result.clipped.slice(0, 12),
    layerBox: result.layerBox, layerChecks,
    passed: docOk && bodyOk && heightOk && clippedOk && layerOk,
  });
  return result;
}

/* ---------- Login screen ---------- */
async function checkLogin390(page) {
  setScreen('00-login-390');
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const q = sel => document.querySelector(sel);
    const title = q('.login-title');
    const subtitle = q('.login-subtitle');
    const mark = q('.login-mark');
    const markIcon = q('.login-mark img');
    const submit = q('.login-submit');
    const password = q('#login-form [name=password]');
    const phoneInput = q('#login-form [name=phone]');
    const eye = q('[data-action="password"]');
    const footer = [...document.querySelectorAll('.login-foot p')].map(p => ({ text: p.textContent.trim(), rect: rect(p), range: textCenter(p), style: style(p) }));
    const icpEl = q('.login-foot .login-icp');
    return {
      viewportWidth: innerWidth, viewportHeight: innerHeight, viewportCenterX: innerWidth / 2,
      title: document.title,
      bg: getComputedStyle(document.body).backgroundColor,
      css: {
        mBg: getComputedStyle(document.documentElement).getPropertyValue('--m-bg').trim(),
        mAccent: getComputedStyle(document.documentElement).getPropertyValue('--m-accent').trim(),
        font: getComputedStyle(document.documentElement).getPropertyValue('--m-font').trim(),
        bodyFont: getComputedStyle(document.body).fontFamily
      },
      mark: mark ? { rect: rect(mark), style: style(mark), icon: markIcon?.getAttribute('src') || '', iconRect: rect(markIcon) } : null,
      titleText: title?.textContent, titleRange: textCenter(title), titleStyle: style(title),
      subtitleText: subtitle?.textContent, subtitleRange: textCenter(subtitle), subtitleStyle: style(subtitle),
      labels: [...document.querySelectorAll('.login-field .field-label')].map(el => ({ text: el.textContent.trim(), style: style(el) })),
      phoneInput: phoneInput ? { exists: true, type: phoneInput.type, placeholder: phoneInput.placeholder, height: rect(phoneInput).height, shellHeight: rect(phoneInput.closest('.login-input-shell')).height, shellRadius: style(phoneInput.closest('.login-input-shell')).borderTopLeftRadius } : null,
      passwordInput: password ? { exists: true, type: password.type, minLength: password.getAttribute('minlength'), maxLength: password.getAttribute('maxlength'), placeholder: password.placeholder, height: rect(password).height } : null,
      inputIcons: [...document.querySelectorAll('.login-input-shell img')].map(img => img.getAttribute('src')),
      eye: eye ? { exists: true, label: eye.getAttribute('aria-label'), rect: rect(eye), icon: eye.querySelector('img')?.getAttribute('src') || '' } : { exists: false },
      submit: submit ? { text: submit.textContent.trim(), rect: rect(submit), style: style(submit) } : null,
      aux: q('.login-aux')?.textContent.trim() || '',
      footer,
      icp: icpEl ? { text: icpEl.textContent.trim(), href: icpEl.getAttribute('href'), target: icpEl.getAttribute('target'), rel: icpEl.getAttribute('rel'), rect: rect(icpEl), range: textCenter(icpEl), style: style(icpEl), textDecoration: getComputedStyle(icpEl).textDecorationLine } : null,
      old: { minlength12: Boolean(q('[minlength="12"]')), oldError: /密码需要 12/.test(document.body.innerText), oldBrandClass: document.querySelectorAll('.login-shell .legacy-brand').length },
      docScrollWidth: document.documentElement.scrollWidth,
    };
  })()`);

  eq('login: document.title 为商家工作台', info.title, '商家工作台');
  eq('login: 页面底色 #F6F7F8', info.bg, 'rgb(246, 247, 248)');
  eq('login: Token --m-bg = #F6F7F8', info.css.mBg, '#F6F7F8');
  eq('login: Token --m-accent = #161A1F', info.css.mAccent, '#161A1F');
  check('login: 字体栈含 Noto Sans SC 与 sans-serif', /Noto Sans SC/.test(info.css.font) && /sans-serif/.test(info.css.bodyFont), info.css);
  matchCheck('login: 顶部图标为 lucide shirt', info.mark?.icon || '', /\/admin\/assets\/lucide\/shirt\.svg$/);
  nearCheck('login: 顶部图标容器宽 48px', info.mark?.rect?.width, 48, 0.5);
  nearCheck('login: 顶部图标容器高 48px', info.mark?.rect?.height, 48, 0.5);
  eq('login: 顶部图标容器底色 #EAECEF', info.mark?.style?.backgroundColor, 'rgb(234, 236, 239)');
  eq('login: 顶部图标容器圆角 14px', info.mark?.style?.borderTopLeftRadius, '14px');
  nearCheck('login: 顶部图标 26px', info.mark?.iconRect?.width, 26, 0.5);
  nearCheck('login: 顶部图标水平居中', info.mark?.rect?.centerX, info.viewportCenterX, 1);
  eq('login: 标题文案为商家工作台', info.titleText, '商家工作台');
  eq('login: 标题字号 22px', info.titleStyle?.fontSize, '22px');
  eq('login: 标题字重 600', info.titleStyle?.fontWeight, '600');
  eq('login: 标题颜色 #161A1F', info.titleStyle?.color, 'rgb(22, 26, 31)');
  nearCheck('login: 标题文字水平居中', info.titleRange?.centerX, info.viewportCenterX, 1);
  eq('login: 副标题文案', info.subtitleText, '用管理员设置的手机号和登录密码登录');
  eq('login: 副标题字号 12px', info.subtitleStyle?.fontSize, '12px');
  eq('login: 副标题颜色 #8A919B', info.subtitleStyle?.color, 'rgb(138, 145, 155)');
  nearCheck('login: 副标题文字水平居中', info.subtitleRange?.centerX, info.viewportCenterX, 1);
  eq('login: 字段 label 文案', info.labels.map(label => label.text), ['手机号', '登录密码']);
  check('login: 字段 label 12px/500/#4D555F', info.labels.every(label => label.style?.fontSize === '12px' && label.style?.fontWeight === '500' && label.style?.color === 'rgb(77, 85, 95)'), info.labels);
  check('login: 手机号/密码输入框存在', info.phoneInput?.exists === true && info.passwordInput?.exists === true, { phone: info.phoneInput, password: info.passwordInput });
  eq('login: 密码输入 minlength=6', info.passwordInput?.minLength, '6');
  eq('login: 密码输入 maxlength=128', info.passwordInput?.maxLength, '128');
  check('login: 输入框高度 48px', info.phoneInput?.height === 48 && info.passwordInput?.height === 48, { phone: info.phoneInput?.height, password: info.passwordInput?.height });
  check('login: 输入框图标含 user/lock/eye', ['user', 'lock', 'eye'].every(name => info.inputIcons.some(src => src.endsWith(`/lucide/${name}.svg`))), info.inputIcons);
  matchCheck('login: 密码眼睛按钮为 eye 图标', info.eye?.icon || '', /\/admin\/assets\/lucide\/eye\.svg$/);
  check('login: 密码眼睛按钮热区高度 >= 43px', info.eye?.exists === true && info.eye.rect.height >= 43, info.eye);
  eq('login: 登录按钮文案', info.submit?.text, '登录');
  nearCheck('login: 登录按钮高度 48px', info.submit?.rect?.height, 48, 0.5);
  eq('login: 登录按钮底色 #161A1F', info.submit?.style?.backgroundColor, 'rgb(22, 26, 31)');
  eq('login: 登录按钮圆角 10px', info.submit?.style?.borderTopLeftRadius, '10px');
  eq('login: 登录按钮字号 15px', info.submit?.style?.fontSize, '15px');
  eq('login: 登录按钮字重 500', info.submit?.style?.fontWeight, '500');
  eq('login: 登录按钮文字白色', info.submit?.style?.color, 'rgb(255, 255, 255)');
  check('login: 辅助行含 30 天与忘记密码文案', info.aux.includes('30 天内免重复登录') && info.aux.includes('忘记密码请联系客服重置'), info.aux);
  eq('login: 页脚两行文案', info.footer.map(item => item.text), ['登录状态保留 30 天。公用手机使用后请退出。', '仅限受邀合作商家登录，忘记密码请联系客服重置']);
  check('login: 页脚 30 天提示居中', info.footer.length >= 1 && Math.abs(info.footer[0].rect.centerX - info.viewportCenterX) <= 1.5 && info.footer[0].style.textAlign === 'center', info.footer.map(item => ({ centerX: item.rect.centerX, textAlign: item.style.textAlign })));
  check('login: 页脚受邀提示居中', info.footer.length >= 2 && Math.abs(info.footer[1].rect.centerX - info.viewportCenterX) <= 1.5 && info.footer[1].style.textAlign === 'center', info.footer.map(item => ({ centerX: item.rect.centerX, textAlign: item.style.textAlign })));
  eq('login: ICP 备案号文案', info.icp?.text, '粤ICP备2026173420号-3');
  eq('login: ICP 备案链接地址与安全属性', [info.icp?.href, info.icp?.target, info.icp?.rel], ['https://beian.miit.gov.cn/', '_blank', 'noopener noreferrer']);
  check('login: ICP 为极简浅灰小字', info.icp?.style?.fontSize === '10px' && info.icp?.style?.color === 'rgb(138, 145, 155)' && info.icp?.textDecoration === 'none', info.icp && { style: info.icp.style, textDecoration: info.icp.textDecoration });
  check('login: ICP 位于页脚底部居中且不裁切', info.icp && Math.abs(info.icp.rect.centerX - info.viewportCenterX) <= 1.5 && info.icp.rect.left >= 0 && info.icp.rect.right <= info.viewportWidth + 0.5 && info.icp.rect.top >= info.footer[1]?.rect?.bottom - 0.5, info.icp && { rect: info.icp.rect, footer: info.footer.map(item => item.rect), viewportCenterX: info.viewportCenterX, viewportWidth: info.viewportWidth });
  check('login: 无横向溢出', info.docScrollWidth <= info.viewportWidth + 1, { docScrollWidth: info.docScrollWidth, viewportWidth: info.viewportWidth });
  check('login: 已移除旧 12 位最小长度限制', info.old.minlength12 === false && info.passwordInput?.minLength === '6', info.old);
}

/* ---------- Home screen ---------- */
async function checkHome390(page) {
  setScreen('01-home-390');
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const q = sel => document.querySelector(sel);
    const header = q('.home-header');
    const heading = q('.merchant-name');
    const pill = q('.preview-pill');
    const cards = [...document.querySelectorAll('[data-module-card]')].map(card => {
      const open = card.querySelector('.module-open');
      const iconBox = card.querySelector('.module-icon');
      const toggle = card.querySelector('[data-home-toggle]');
      const lock = card.querySelector('.module-lock');
      return {
        key: card.dataset.moduleCard,
        rect: rect(card), style: style(card),
        openRect: rect(open),
        title: card.querySelector('.module-copy strong')?.textContent || '',
        status: card.querySelector('.module-copy small')?.textContent || '',
        icon: iconBox?.querySelector('img')?.getAttribute('src') || '', iconRect: rect(iconBox), iconStyle: style(iconBox),
        grip: card.querySelector('.module-grip img')?.getAttribute('src') || '',
        chevron: card.querySelector('.module-chevron img')?.getAttribute('src') || '',
        hasToggle: Boolean(toggle),
        toggleRole: toggle?.getAttribute('role') || '', toggleChecked: toggle?.getAttribute('aria-checked') || '', toggleRect: rect(toggle),
        hasLock: Boolean(lock), lockIcon: lock?.querySelector('img')?.getAttribute('src') || '', lockRect: rect(lock), lockStyle: style(lock),
        switchInsideOpen: Boolean(open?.querySelector('[role=switch]')),
      };
    });
    const nav = [...document.querySelectorAll('.bottom-nav [data-nav]')].map(el => ({ key: el.dataset.nav, text: el.textContent.trim(), icon: el.querySelector('img')?.getAttribute('src') || '', current: el.getAttribute('aria-current'), color: style(el).color, fontWeight: style(el).fontWeight, rect: rect(el) }));
    const navEl = q('.bottom-nav');
    return {
      viewportWidth: innerWidth, viewportHeight: innerHeight, viewportCenterX: innerWidth / 2,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      header: header ? { rect: rect(header), innerText: header.innerText.trim(), hasPageTitle: Boolean(header.querySelector('.page-title')), headingText: heading?.textContent.trim() || '', headingRect: rect(heading), headingStyle: style(heading), headingRange: textCenter(heading) } : null,
      pill: pill ? { exists: true, screen: pill.dataset.previewScreen, label: pill.getAttribute('aria-label'), text: pill.innerText.trim(), rect: rect(pill), innerRect: rect(pill.querySelector('.preview-pill-inner')), innerStyle: style(pill.querySelector('.preview-pill-inner')), icon: pill.querySelector('img')?.getAttribute('src') || '' } : { exists: false },
      cards,
      nav, navRect: rect(navEl), navStyle: style(navEl),
      old: { menuTrigger: document.querySelectorAll('.menu-trigger').length, dataMenu: document.querySelectorAll('[data-menu]').length, headerEllipsis: document.querySelectorAll('.app-header img[src*="ellipsis"]').length, cardEllipsis: document.querySelectorAll('[data-module-card] img[src*="ellipsis"]').length, logout: document.querySelectorAll('[data-action="logout"]').length, heroLockRow: document.querySelectorAll('.hero-lock-row').length, showModuleText: /显示此模块/.test(q('#app')?.innerText || ''), enabledSwitch: document.querySelectorAll('[data-switch="enabled"]').length },
    };
  })()`);

  eq('home: 页面底色 #F6F7F8', info.bodyBg, 'rgb(246, 247, 248)');
  check('home: 顶栏存在且高 60px', info.header && Math.abs(info.header.rect.height - 60) <= 1, info.header?.rect);
  check('home: 顶栏无「首页」大标题', info.header?.hasPageTitle === false && !info.header.innerText.split(/\s+/).includes('首页'), info.header);
  eq('home: 顶栏居中显示商家名', info.header?.headingText, merchantName);
  eq('home: 商家名字号 20px', info.header?.headingStyle?.fontSize, '20px');
  eq('home: 商家名字重 600', info.header?.headingStyle?.fontWeight, '600');
  nearCheck('home: 商家名块居中偏差 <=1px', info.header?.headingRect?.centerX, info.viewportCenterX, 1);
  nearCheck('home: 商家名文字居中偏差 <=1px', info.header?.headingRange?.centerX, info.viewportCenterX, 1);
  check('home: 右上常驻预览胶囊存在', info.pill.exists === true && info.pill.screen === 'home', info.pill);
  check('home: 预览胶囊文案含预览', info.pill.text?.includes('预览') === true, info.pill.text);
  matchCheck('home: 预览胶囊为 eye 图标', info.pill.icon || '', /\/admin\/assets\/lucide\/eye\.svg$/);
  nearCheck('home: 预览胶囊视觉高 32px', info.pill.innerRect?.height, 32, 0.5);
  eq('home: 预览胶囊底色白色', info.pill.innerStyle?.backgroundColor, 'rgb(255, 255, 255)');
  eq('home: 预览胶囊圆角 999px', info.pill.innerStyle?.borderTopLeftRadius, '999px');
  check('home: 预览胶囊点击热区高度 >= 43px', info.pill.rect?.height >= 43, info.pill.rect);
  check('home: 预览胶囊位于右上角', info.pill.rect && info.pill.rect.right <= info.viewportWidth - 20 + 1 && info.pill.rect.right >= info.viewportWidth - 20 - 2 && info.pill.rect.top >= 0 && info.pill.rect.bottom <= 60 + 1, info.pill.rect);
  check('home: 预览胶囊完整在视口内不裁切', info.pill.rect && info.pill.rect.left >= 0 && info.pill.rect.right <= info.viewportWidth + 0.5, info.pill.rect);
  check('home: 6 个模块卡按默认顺序渲染', JSON.stringify(info.cards.map(card => card.key)) === JSON.stringify(MODULE_ORDER), info.cards.map(card => card.key));
  eq('home: 模块卡数量为 6', info.cards.length, 6);
  for (const card of info.cards) {
    const expected = MODULE_CARDS[card.key];
    nearCheck(`home: ${card.key} 卡片高 76px`, card.rect?.height, 76, 0.5);
    eq(`home: ${card.key} 卡片底色白色`, card.style?.backgroundColor, 'rgb(255, 255, 255)');
    eq(`home: ${card.key} 卡片圆角 14px`, card.style?.borderTopLeftRadius, '14px');
    eq(`home: ${card.key} 标题`, card.title, expected[0]);
    eq(`home: ${card.key} 图标`, card.icon, `/admin/assets/lucide/${expected[1]}.svg`);
    nearCheck(`home: ${card.key} 图标底 40×40`, card.iconRect?.width, 40, 0.5);
    nearCheck(`home: ${card.key} 图标底高度 40`, card.iconRect?.height, 40, 0.5);
    eq(`home: ${card.key} 图标底底色 #F1F3F5`, card.iconStyle?.backgroundColor, 'rgb(241, 243, 245)');
    eq(`home: ${card.key} 图标底圆角 10px`, card.iconStyle?.borderTopLeftRadius, '10px');
    matchCheck(`home: ${card.key} 拖拽手柄`, card.grip, /\/admin\/assets\/lucide\/grip-vertical\.svg$/);
    matchCheck(`home: ${card.key} chevron 图标`, card.chevron, /\/admin\/assets\/lucide\/chevron-right\.svg$/);
    eq(`home: ${card.key} 状态文案`, card.status, card.key === 'hero' ? '常显' : (HOME_ENABLED[card.key] ? '已显示' : '已隐藏'));
    check(`home: ${card.key} 开关不在打开按钮内部`, card.switchInsideOpen === false);
    if (card.key === 'hero') {
      check('home: hero 为锁 pill 且没有 Toggle', card.hasToggle === false && card.hasLock === true, { hasToggle: card.hasToggle, hasLock: card.hasLock });
      matchCheck('home: hero 锁图标为 lock.svg', card.lockIcon, /\/admin\/assets\/lucide\/lock\.svg$/);
      nearCheck('home: hero 锁 pill 高 24px', card.lockRect?.height, 24, 0.5);
      eq('home: hero 锁 pill 底色 #F1F3F5', card.lockStyle?.backgroundColor, 'rgb(241, 243, 245)');
    } else {
      check(`home: ${card.key} 右侧直接 Toggle`, card.hasToggle === true && card.toggleRole === 'switch' && card.hasLock === false, { hasToggle: card.hasToggle, role: card.toggleRole, hasLock: card.hasLock });
      eq(`home: ${card.key} Toggle aria-checked 与状态一致`, card.toggleChecked, String(HOME_ENABLED[card.key]));
      check(`home: ${card.key} Toggle 热区高度 >= 43px`, card.toggleRect?.height >= 43, card.toggleRect);
    }
  }
  eq('home: 底部导航 4 项文案', info.nav.map(item => item.text), ['首页', '款式', '联系', '名片']);
  eq('home: 底部导航图标', info.nav.map(item => item.icon), ['house', 'shirt', 'phone', 'id-card'].map(name => `/admin/assets/lucide/${name}.svg`));
  check('home: 底部导航激活态唯一且为首页', info.nav.filter(item => item.current === 'page').length === 1 && info.nav[0].current === 'page', info.nav.map(item => ({ key: item.key, current: item.current })));
  eq('home: 底部导航激活态文字颜色 #161A1F', info.nav[0].color, 'rgb(22, 26, 31)');
  eq('home: 底部导航激活态字重 600', info.nav[0].fontWeight, '600');
  eq('home: 底部导航非激活文字颜色 #8A919B', info.nav[1].color, 'rgb(138, 145, 155)');
  eq('home: 底部导航非激活字重 400', info.nav[1].fontWeight, '400');
  nearCheck('home: 底部导航高 76px', info.navRect?.height, 76, 1);
  eq('home: 底部导航底色白色', info.navStyle?.backgroundColor, 'rgb(255, 255, 255)');
  eq('home: 底部导航顶线 #EAECEF', info.navStyle?.borderTopColor, 'rgb(234, 236, 239)');
  check('home: 无旧「...」菜单/分类管理/退出入口', info.old.menuTrigger === 0 && info.old.dataMenu === 0 && info.old.headerEllipsis === 0 && info.old.cardEllipsis === 0 && info.old.logout === 0, info.old);
  check('home: 卡片无旧「显示此模块」/hero-lock-row/enabled 开关', info.old.heroLockRow === 0 && info.old.showModuleText === false && info.old.enabledSwitch === 0, info.old);
  await inspectLayout(page, 'home-390');
}

async function checkHomeHoverFocusAndPreview(page) {
  setScreen('01-home-390');
  await checkNoUIKit(page, 'home');
  await checkHoverNoGray(page, '[data-module-card="hero"] .module-open', 'home 模块卡左半 .module-open');
  await checkHoverNoGray(page, '[data-module-card="business"]', 'home 模块卡容器');
  await checkHoverNoGray(page, '[data-home-toggle="factory"]', 'home 模块卡 toggle');
  await checkFocusVisible(page, 'home');
  await checkActiveFeedback(page, '[data-module-card="hero"] .module-open', 'home 模块卡左半点击反馈');
  check('home: active 反馈释放到空白处不误触抽屉', await page.evaluate("!document.querySelector('.sheet')"), true);
  await click(page, '[data-preview-screen="home"]');
  await page.waitFor("Boolean(document.querySelector('#visitor-preview-root .visitor-preview .vp-hero')) && !document.querySelector('#visitor-preview-root .vp-status')", 15000);
  await settle(page);
  const preview = await page.evaluate(`(() => {
    const root = document.querySelector('#visitor-preview-root');
    const hero = root?.querySelector('.vp-hero');
    return {
      inert: Boolean(document.querySelector('#app')?.inert),
      text: root?.innerText || '',
      html: root?.innerHTML || '',
      hasDescriptionClass: Boolean(root?.querySelector('.vp-hero-description')),
      hasHeroIntro: Boolean(root?.querySelector('.hero-intro')),
      hasHero: Boolean(hero),
      heroText: hero?.innerText || '',
      heroImage: Boolean(hero?.querySelector('img')),
      merchantIntroBlock: /商家简介/.test(root?.innerText || ''),
    };
  })()`);
  check('preview: 访客预览打开且 app inert', preview.inert === true && preview.hasHero === true, preview.inert);
  check('preview: 首屏渲染品牌名', preview.heroText.includes(brandName), preview.heroText);
  check('preview: 首屏渲染英文名', preview.heroText.includes('LIN STUDIO'), preview.heroText);
  check('preview: 首屏渲染定位 slogan', preview.heroText.includes(heroSlogan), preview.heroText);
  check('preview: 即使 seeded hero.description 存在也不显示', !preview.text.includes(heroDescription) && !preview.heroText.includes(heroDescription) && preview.merchantIntroBlock === false, preview.heroText);
  check('preview: 无 vp-hero-description / hero-intro 节点', preview.hasDescriptionClass === false && preview.hasHeroIntro === false && !preview.html.includes('vp-hero-description'), preview.html.slice(0, 300));
  check('preview: 首屏品牌门面图渲染', preview.heroImage === true, preview.heroImage);
  await click(page, '[data-vp-close]');
  await page.waitFor("document.querySelector('#visitor-preview-root').children.length === 0 && !document.querySelector('#app').inert", 10000);
  await settle(page);
}

async function checkHomeToggleDirect(page) {
  setScreen('01-home-390');
  await captureHomeToggleBaseline(page);
  const before = await page.evaluate("window.__apiRequests.filter(r => r.method === 'PUT' && r.url.includes('/home/layout')).length");
  await click(page, '[data-home-toggle="factory"]');
  await page.waitFor("document.querySelector('[data-home-toggle=\"factory\"]')?.getAttribute('aria-checked') === 'false' && !document.querySelector('[data-home-toggle=\"factory\"]')?.disabled && document.querySelector('#toast')?.textContent.includes('已隐藏')", 10000);
  const middle = await page.evaluate(`(() => {
    const requests = window.__apiRequests.filter(r => r.method === 'PUT' && r.url.includes('/home/layout'));
    const last = requests[requests.length - 1] || null;
    return { count: requests.length, last };
  })()`);
  eq('home: Toggle 直接调用一次 PUT /home/layout', middle.count - before, 1);
  const body = middle.last?.body || {};
  eq('home: layout 请求体字段严格', Object.keys(body).sort(), ['expectedDataVersion', 'moduleOrder', 'visibility']);
  check('home: layout 请求体 moduleOrder 含 6 模块', Array.isArray(body.moduleOrder) && body.moduleOrder.length === 6 && MODULE_ORDER.every(key => body.moduleOrder.includes(key)), body.moduleOrder);
  check('home: layout 请求体 visibility 含 6 键且 hero=true', body.visibility && Object.keys(body.visibility).sort().join(',') === [...MODULE_ORDER].sort().join(',') && body.visibility.hero === true && body.visibility.factory === false, body.visibility);
  check('home: layout 请求体 expectedDataVersion 为数字', typeof body.expectedDataVersion === 'number', body.expectedDataVersion);
  const persistedOff = await pageJson(page, '/api/mobile/home');
  check('home: Toggle 关闭后服务端持久化', persistedOff.status === 200 && persistedOff.data?.home?.modules?.factory?.enabled === false, persistedOff.data?.home?.modules?.factory);
  await settle(page);
  await checkHomeToggleInvariant(page, 'home-toggle-factory-off', { factory: { checked: 'false', status: '已隐藏' } }, { toastIncludes: '已隐藏' });
  await click(page, '[data-home-toggle="factory"]');
  await page.waitFor("document.querySelector('[data-home-toggle=\"factory\"]')?.getAttribute('aria-checked') === 'true' && !document.querySelector('[data-home-toggle=\"factory\"]')?.disabled && document.querySelector('#toast')?.textContent.includes('已显示')", 10000);
  const persistedOn = await pageJson(page, '/api/mobile/home');
  check('home: Toggle 恢复后服务端持久化', persistedOn.status === 200 && persistedOn.data?.home?.modules?.factory?.enabled === true, persistedOn.data?.home?.modules?.factory);
  await settle(page);
  await checkHomeToggleInvariant(page, 'home-toggle-factory-on', {}, { toastIncludes: '已显示' });
}

/* ---------- Shared sheet helpers ---------- */
async function sheetInfo(page) {
  return page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet');
    if (!sheet) return null;
    const titleEl = sheet.querySelector('#sheet-title');
    const grip = sheet.querySelector('.sheet-grip');
    const close = sheet.querySelector('[data-sheet-close]');
    const save = sheet.querySelector('.sheet-save');
    const add = sheet.querySelector('.sheet-add');
    const body = sheet.querySelector('.sheet-body');
    const foot = sheet.querySelector('.sheet-foot');
    const gripBefore = grip ? getComputedStyle(grip, '::before') : null;
    const closeBefore = close ? getComputedStyle(close, '::before') : null;
    let bodyScroll = null;
    if (body) {
      const footBefore = foot ? rect(foot) : null;
      const beforeTop = body.scrollTop;
      body.scrollTop = body.scrollHeight;
      const scrolled = body.scrollTop;
      const footAfter = foot ? rect(foot) : null;
      body.scrollTop = beforeTop;
      bodyScroll = {
        scrollable: body.scrollHeight > body.clientHeight + 1,
        moved: scrolled > 0,
        footStable: !footBefore || !footAfter || Math.abs(footBefore.bottom - footAfter.bottom) <= 1
      };
    }
    return {
      viewportWidth: innerWidth, viewportHeight: innerHeight,
      type: sheet.dataset.sheet,
      title: titleEl?.textContent, titleStyle: style(titleEl),
      box: rect(sheet), style: style(sheet),
      body: body ? { rect: rect(body), scrollHeight: body.scrollHeight, clientHeight: body.clientHeight, scrollWidth: body.scrollWidth, clientWidth: body.clientWidth, overflowY: getComputedStyle(body).overflowY, scrollTest: bodyScroll } : null,
      foot: foot ? { rect: rect(foot), style: style(foot) } : null,
      mask: Boolean(document.querySelector('.sheet-layer .sheet-mask')),
      appShellInert: Boolean(document.querySelector('.app-shell')?.hasAttribute('inert') || document.querySelector('.app-shell')?.inert),
      bodyOverflow: document.body.style.overflow,
      grip: grip ? { rect: rect(grip), beforeWidth: gripBefore.width, beforeHeight: gripBefore.height, beforeBg: gripBefore.backgroundColor } : null,
      close: close ? { rect: rect(close), beforeWidth: closeBefore.width, beforeHeight: closeBefore.height, beforeBg: closeBefore.backgroundColor, icon: close.querySelector('img')?.getAttribute('src') || '' } : null,
      save: save ? { text: save.textContent.trim(), rect: rect(save), style: style(save), disabled: save.disabled } : null,
      add: add ? { text: add.textContent.trim(), rect: rect(add), style: style(add), disabled: add.disabled, icon: add.querySelector('img')?.getAttribute('src') || '' } : null,
      text: sheet.innerText,
      hasMerchantName: sheet.innerText.includes(${JSON.stringify(merchantName)}),
      showEnabledSwitch: Boolean(sheet.querySelector('[data-switch="enabled"]')),
      heroLockRow: Boolean(sheet.querySelector('.hero-lock-row')),
      hasDisplayModuleText: /显示此模块/.test(sheet.innerText),
      conflictPanel: Boolean(sheet.querySelector('.conflict-panel')),
      oldPageTitle: Boolean(sheet.querySelector('.app-header, .bottom-nav')),
    };
  })()`);
}

function verifySheetCommon(info, { title, bg, allowAdd, viewportWidth = 390, labelPrefix = '', type = 'module', expectSave = true }) {
  const prefix = labelPrefix ? `${labelPrefix}: ` : '';
  check(`${prefix}底部抽屉 sheet 存在`, Boolean(info), info);
  if (!info) return;
  eq(`${prefix}抽屉标题`, info.title, title);
  eq(`${prefix}抽屉类型`, info.type, type);
  nearCheck(`${prefix}抽屉贴底`, info.box.bottom, info.viewportHeight, 1);
  check(`${prefix}抽屉左右不超出视口`, info.box.left >= -1 && info.box.right <= info.viewportWidth + 1, info.box);
  nearCheck(`${prefix}抽屉宽度等于视口`, info.box.width, viewportWidth, 0.5);
  eq(`${prefix}抽屉左上圆角 20px`, info.style.borderTopLeftRadius, '20px');
  eq(`${prefix}抽屉右上圆角 20px`, info.style.borderTopRightRadius, '20px');
  eq(`${prefix}抽屉左下圆角 0px`, info.style.borderBottomLeftRadius, '0px');
  eq(`${prefix}抽屉右下圆角 0px`, info.style.borderBottomRightRadius, '0px');
  eq(`${prefix}抽屉背景色`, info.style.backgroundColor, bg);
  const isProductMenu = info.type === 'product-menu';
  if (!isProductMenu) {
    check(`${prefix}抽屉高度 >= 65% 视口`, info.box.height >= info.viewportHeight * 0.65 - 1.5, { height: info.box.height, min: info.viewportHeight * 0.65 });
    check(`${prefix}抽屉高度 <= 88% 视口`, info.box.height <= info.viewportHeight * 0.88 + 1.5, { height: info.box.height, max: info.viewportHeight * 0.88 });
  } else {
    check(`${prefix}操作菜单高度保持紧凑（< 65% 视口）`, info.box.height < info.viewportHeight * 0.65, { height: info.box.height, limit: info.viewportHeight * 0.65 });
    check(`${prefix}操作菜单高度不超过 88% 视口上限`, info.box.height <= info.viewportHeight * 0.88 + 1.5, { height: info.box.height, max: info.viewportHeight * 0.88 });
    eq(`${prefix}操作菜单 min-height 覆盖为 0px`, info.style.minHeight, '0px');
  }
  check(`${prefix}内容区 overflow-y auto`, info.body?.overflowY === 'auto', info.body);
  if (info.body?.scrollTest?.scrollable) {
    check(`${prefix}内容过长时内容区可滚动且底栏固定`, info.body.scrollTest.moved && info.body.scrollTest.footStable, info.body.scrollTest);
  }
  if (!isProductMenu) {
    check(`${prefix}底栏固定在抽屉底部`, info.foot && Math.abs(info.foot.rect.bottom - info.box.bottom) <= 1, { foot: info.foot?.rect, box: info.box });
  }
  check(`${prefix}关闭按钮完整位于抽屉内且不贴边`, info.close && info.close.rect.left >= info.box.left - 0.5 && info.close.rect.right <= info.box.right - 8 + 0.5 && info.close.rect.top >= info.box.top - 0.5 && info.close.rect.bottom <= info.box.bottom + 0.5, { close: info.close?.rect, box: info.box });
  check(`${prefix}抽屉遮罩存在`, info.mask === true);
  check(`${prefix}app-shell 已 inert`, info.appShellInert === true, info.appShellInert);
  eq(`${prefix}打开抽屉时锁定 body 滚动`, info.bodyOverflow, 'hidden');
  nearCheck(`${prefix}抽屉把手容器高 20px`, info.grip?.rect?.height, 20, 0.5);
  eq(`${prefix}抽屉把手 36×4`, [info.grip?.beforeWidth, info.grip?.beforeHeight], ['36px', '4px']);
  eq(`${prefix}抽屉把手颜色 #DDE1E6`, info.grip?.beforeBg, 'rgb(221, 225, 230)');
  eq(`${prefix}抽屉标题字号 17px`, info.titleStyle?.fontSize, '17px');
  eq(`${prefix}抽屉标题字重 600`, info.titleStyle?.fontWeight, '600');
  check(`${prefix}关闭按钮热区 >= 43×43`, info.close && info.close.rect.height >= 43 && info.close.rect.width >= 43, info.close);
  eq(`${prefix}关闭按钮视觉圆 32×32`, [info.close?.beforeWidth, info.close?.beforeHeight], ['32px', '32px']);
  if (expectSave) {
    check(`${prefix}保存按钮存在且可用`, info.save && info.save.disabled === false, info.save);
    eq(`${prefix}保存按钮文案`, info.save?.text, '保存修改');
    nearCheck(`${prefix}保存按钮高 48px`, info.save?.rect?.height, 48, 0.5);
    eq(`${prefix}保存按钮底色 #161A1F`, info.save?.style?.backgroundColor, 'rgb(22, 26, 31)');
    eq(`${prefix}保存按钮圆角 10px`, info.save?.style?.borderTopLeftRadius, '10px');
    eq(`${prefix}保存按钮字号 15px`, info.save?.style?.fontSize, '15px');
    eq(`${prefix}保存按钮字重 500`, info.save?.style?.fontWeight, '500');
    eq(`${prefix}保存按钮文字白色`, info.save?.style?.color, 'rgb(255, 255, 255)');
  } else {
    check(`${prefix}该抽屉无保存底栏`, info.save === null, info.save);
  }
  if (allowAdd) {
    check(`${prefix}添加按钮存在`, Boolean(info.add) && info.add.disabled === false, info.add);
    nearCheck(`${prefix}添加按钮宽 120px`, info.add?.rect?.width, 120, 0.5);
    nearCheck(`${prefix}添加按钮高 48px`, info.add?.rect?.height, 48, 0.5);
    eq(`${prefix}添加按钮底色 #F1F3F5`, info.add?.style?.backgroundColor, 'rgb(241, 243, 245)');
    eq(`${prefix}添加按钮圆角 10px`, info.add?.style?.borderTopLeftRadius, '10px');
    check(`${prefix}添加按钮含 plus 图标与「添加」`, (info.add?.icon || '').endsWith('/lucide/plus.svg') && (info.add?.text || '').includes('添加'), info.add);
  } else {
    check(`${prefix}无底部添加按钮`, info.add === null, info.add);
  }
  check(`${prefix}抽屉内无重复商家名`, info.hasMerchantName === false, info.text?.slice(0, 120));
  check(`${prefix}抽屉内无「显示此模块」/enabled 开关/hero-lock-row`, info.showEnabledSwitch === false && info.heroLockRow === false && info.hasDisplayModuleText === false, { showEnabledSwitch: info.showEnabledSwitch, heroLockRow: info.heroLockRow, hasDisplayModuleText: info.hasDisplayModuleText });
  check(`${prefix}无旧全屏二级页壳（仍为底部 sheet）`, info.oldPageTitle === false && info.box.top > 1, { oldPageTitle: info.oldPageTitle, top: info.box.top });
  check(`${prefix}无冲突面板（正常态）`, info.conflictPanel === false);
}

async function verifyUploadTiles(prefix, upload, { expectAdd, expectedTileCount }) {
  check(`${prefix}: 上传网格存在`, Boolean(upload), upload);
  if (!upload) return;
  const columns = String(upload.columns || '').trim().split(/\s+/).filter(Boolean);
  eq(`${prefix}: 上传网格为 3 列`, columns.length, 3);
  eq(`${prefix}: 上传网格间距 8px`, upload.gap, '8px');
  if (expectedTileCount !== undefined) eq(`${prefix}: 上传瓦片数量`, upload.tileCount, expectedTileCount);
  for (const [index, tile] of upload.tiles.entries()) {
    const label = `${prefix} 瓦片#${index + 1}`;
    check(`${label}为正方形`, tile.square === true, tile.rect);
    check(`${label}为已完成状态`, tile.state === 'done' && tile.srState === '已完成', { state: tile.state, srState: tile.srState });
    check(`${label}有缩略图`, tile.mediaSrc.startsWith('/api/mobile/media/'), tile.mediaSrc);
    check(`${label}删除按钮存在且在右上`, tile.remove && tile.remove.inTopRight && tile.remove.contained, tile.remove);
    matchCheck(`${label}删除图标为 x.svg`, tile.remove?.icon || '', /\/admin\/assets\/lucide\/x\.svg$/);
    check(`${label}换图按钮存在且在右下`, tile.replace && tile.replace.inBottomRight && tile.replace.contained, tile.replace);
    matchCheck(`${label}换图图标为 pencil.svg`, tile.replace?.icon || '', /\/admin\/assets\/lucide\/pencil\.svg$/);
    check(`${label}删除热区 >= 44px（宽/高，容差 0.5）`, tile.remove && tile.remove.rect.width >= 43.5 && tile.remove.rect.height >= 43.5, tile.remove?.rect);
    check(`${label}换图热区 >= 44px（宽/高，容差 0.5）`, tile.replace && tile.replace.rect.width >= 43.5 && tile.replace.rect.height >= 43.5, tile.replace?.rect);
    const tileShortSide = Math.min(tile.rect?.width ?? 0, tile.rect?.height ?? 0);
    const hit = tile.hit;
    const hitSummary = side => side ? {
      rect: side.rect,
      iconCenter: side.iconCenter,
      iconCenterInOwnButton: side.centerInOwnButton,
      iconCenterInOtherButton: side.centerInOtherButton,
      inViewport: side.inViewport,
      hitTag: side.hitTag,
      hitClass: side.hitClass,
      hitSelf: side.hitSelf,
      hitRemove: side.hitRemove,
      hitReplace: side.hitReplace,
      circle: side.circle
    } : null;
    uploadTileHits.push({
      screen: currentScreen, tile: label, tileRect: tile.rect, shortSide: tileShortSide,
      rule: tileShortSide >= 88 ? 'overlap<=0.25' : 'icon-hit-44px',
      overlapArea: tile.overlapArea,
      remove: hitSummary(hit?.remove), replace: hitSummary(hit?.replace),
      circleDistance: hit?.circleDistance ?? null,
      scrolledIntoView: hit?.scrolledIntoView ?? false
    });
    if (tileShortSide >= 88) {
      check(`${label}删除与换图热区不重叠`, tile.overlapArea <= 0.25, { overlapArea: tile.overlapArea, remove: tile.remove?.rect, replace: tile.replace?.rect, tile: tile.rect });
    } else {
      // 小瓦片（品类 72、主打 64、320 窄屏 60/64/75.7 等）短边 < 88px：两个 44×44 透明热区在几何上必然交叠，
      // 无法同时满足矩形不相交；改为验证真实可点性——图标视觉中心唯一命中各自按钮、点位互不侵犯、20px 视觉圆不相交。
      if (tile.remove) {
        check(`${label}删除图标中心命中删除按钮`, hit?.remove && hit.remove.inViewport === true && hit.remove.hitSelf === true && hit.remove.hitRemove === true && hit.remove.hitReplace === false, hit?.remove);
        check(`${label}删除图标中心在删除热区内且不在换图热区内`, hit?.remove && hit.remove.centerInOwnButton === true && hit.remove.centerInOtherButton === false, hit?.remove);
      }
      if (tile.replace) {
        check(`${label}换图图标中心命中换图按钮`, hit?.replace && hit.replace.inViewport === true && hit.replace.hitSelf === true && hit.replace.hitReplace === true && hit.replace.hitRemove === false, hit?.replace);
        check(`${label}换图图标中心在换图热区内且不在删除热区内`, hit?.replace && hit.replace.centerInOwnButton === true && hit.replace.centerInOtherButton === false, hit?.replace);
      }
      if (tile.remove && tile.replace) {
        check(`${label}删除与换图视觉圆（20px）不相交`, typeof hit?.circleDistance === 'number' && hit.circleDistance >= 20, { circleDistance: hit?.circleDistance, remove: hit?.remove?.circle, replace: hit?.replace?.circle });
      }
    }
  }
  if (expectAdd) {
    check(`${prefix}: 添加方块存在`, Boolean(upload.add), upload.add);
    check(`${prefix}: 添加方块为正方形`, upload.add?.square === true, upload.add?.rect);
    matchCheck(`${prefix}: 添加方块含 plus 图标`, upload.add?.icon || '', /\/admin\/assets\/lucide\/plus\.svg$/);
    check(`${prefix}: 添加方块文案含添加图片`, (upload.add?.text || '').includes('添加图片') && (upload.add?.ariaLabel || '').length > 0, upload.add);
  } else {
    check(`${prefix}: 已达上限时无添加方块`, upload.add === null, upload.add);
  }
}

function verifyOldUpload(prefix, old, { expectAddInput, expectReplaceInput }) {
  eq(`${prefix}: 无 data-choose-album/camera`, [old.chooseAlbum, old.chooseCamera], [0, 0]);
  eq(`${prefix}: 无 data-file-album/camera`, [old.fileAlbum, old.fileCamera], [0, 0]);
  eq(`${prefix}: 无旧 photo-card/photo-state`, [old.photoCard, old.photoState], [0, 0]);
  check(`${prefix}: 无可见「从相册选择」「拍照」「已完成」`, old.visibleAlbum === false && old.visibleCamera === false && old.visibleDone === false, old);
  if (expectAddInput) {
    check(`${prefix}: 添加文件输入 accept=image/* multiple 无 capture`, old.fileAdd && old.fileAdd.accept === 'image/*' && old.fileAdd.multiple === true && old.fileAdd.capture === false && old.fileAdd.hidden === true, old.fileAdd);
  }
  if (expectReplaceInput) {
    check(`${prefix}: 换图文件输入 accept=image/* 无 capture`, old.fileReplace && old.fileReplace.accept === 'image/*' && old.fileReplace.capture === false && old.fileReplace.hidden === true, old.fileReplace);
  }
}

/* ---------- Module drawers ---------- */
async function openModuleSheet(page, key) {
  await click(page, `[data-module-card="${key}"] .module-open`);
  await page.waitFor(`Boolean(document.querySelector('.sheet[data-sheet="module"]')) && document.querySelector('#sheet-title')?.textContent === ${JSON.stringify(MODULE_SHEETS[key].title)}`, 10000);
  await settle(page);
}

async function closeSheet(page, { expectGone = true } = {}) {
  await click(page, '[data-sheet-close]');
  if (expectGone) await page.waitFor("!document.querySelector('.sheet')", 10000);
  await settle(page);
}

async function checkBusinessSheet(page, label = 'business', viewportWidth = 390) {
  const info = await sheetInfo(page);
  verifySheetCommon(info, { title: MODULE_SHEETS.business.title, bg: MODULE_SHEETS.business.bg, allowAdd: true, viewportWidth, labelPrefix: label });
  const detail = await page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet');
    if (!sheet) return null;
    const rows = [...sheet.querySelectorAll('.biz-row')].map(row => {
      const iconBtn = row.querySelector('.biz-icon-btn');
      const input = row.querySelector('.biz-input');
      const remove = row.querySelector('.biz-remove');
      const marker = row.querySelector('.biz-icon-marker');
      return {
        id: row.dataset.homeItem, iconRect: rect(iconBtn), iconBefore: style(iconBtn, '::before'),
        iconSrc: iconBtn?.querySelector('img')?.getAttribute('src') || '',
        markerSrc: marker?.querySelector('img')?.getAttribute('src') || '', markerRect: rect(marker),
        inputRect: rect(input), inputStyle: style(input), value: input?.value,
        maxLength: input?.getAttribute('maxlength'), required: input?.required,
        removeRect: rect(remove), removeIcon: remove?.querySelector('img')?.getAttribute('src') || ''
      };
    });
    return { formExists: Boolean(sheet.querySelector('#module-form')), rows, listGap: style(sheet.querySelector('[data-home-items]'))?.gap, oldUpload: collectOldUpload(sheet) };
  })()`);
  check(`${label}: 表单 #module-form 存在`, detail?.formExists === true);
  eq(`${label}: 业务项数量为 4`, detail?.rows?.length, 4);
  eq(`${label}: 业务项顺序/ID`, detail?.rows?.map(row => row.id), ['biz-1', 'biz-2', 'biz-3', 'biz-4']);
  eq(`${label}: 业务项文案`, detail?.rows?.map(row => row.value), ['女装设计', '小批量打样', '面辅料采购', '成衣生产']);
  for (const [index, row] of (detail?.rows || []).entries()) {
    nearCheck(`${label}: 业务项#${index + 1} 图标按钮 44×44`, row.iconRect?.width, 44, 0.5);
    nearCheck(`${label}: 业务项#${index + 1} 图标按钮高度 44`, row.iconRect?.height, 44, 0.5);
    eq(`${label}: 业务项#${index + 1} 图标底宽 40px`, row.iconBefore?.width, '40px');
    eq(`${label}: 业务项#${index + 1} 图标底高 40px`, row.iconBefore?.height, '40px');
    eq(`${label}: 业务项#${index + 1} 图标底圆角 10px`, row.iconBefore?.borderTopLeftRadius, '10px');
    eq(`${label}: 业务项#${index + 1} 图标底底色 #F1F3F5`, row.iconBefore?.backgroundColor, 'rgb(241, 243, 245)');
    matchCheck(`${label}: 业务项#${index + 1} 图标为 lucide`, row.iconSrc, /\/admin\/assets\/lucide\/[a-z-]+\.svg$/);
    matchCheck(`${label}: 业务项#${index + 1} 右下角标 chevron-down`, row.markerSrc, /\/admin\/assets\/lucide\/chevron-down\.svg$/);
    nearCheck(`${label}: 业务项#${index + 1} 名称输入高 >= 43px`, row.inputRect?.height, 44, 1);
    eq(`${label}: 业务项#${index + 1} 名称输入底色 #F1F3F5`, row.inputStyle?.backgroundColor, 'rgb(241, 243, 245)');
    eq(`${label}: 业务项#${index + 1} 名称输入圆角 6px`, row.inputStyle?.borderTopLeftRadius, '6px');
    eq(`${label}: 业务项#${index + 1} maxlength=100 required`, [row.maxLength, row.required], ['100', true]);
    check(`${label}: 业务项#${index + 1} 删除按钮热区高度 >= 43px`, row.removeRect?.height >= 43, row.removeRect);
    matchCheck(`${label}: 业务项#${index + 1} 删除图标 trash-2`, row.removeIcon, /\/admin\/assets\/lucide\/trash-2\.svg$/);
  }
  verifyOldUpload(label, detail?.oldUpload || {}, { expectAddInput: false, expectReplaceInput: false });
}

async function checkCategoriesSheet(page, label = 'categories', viewportWidth = 390) {
  const info = await sheetInfo(page);
  verifySheetCommon(info, { title: MODULE_SHEETS.categories.title, bg: MODULE_SHEETS.categories.bg, allowAdd: true, viewportWidth, labelPrefix: label });
  const detail = await page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet');
    if (!sheet) return null;
    const cards = [...sheet.querySelectorAll('.item-card')].map(card => {
      const media = card.querySelector('.item-media');
      const title = card.querySelector('[data-bind$=".title"]');
      const desc = card.querySelector('[data-bind$=".description"]');
      const remove = card.querySelector('.item-remove');
      return {
        id: card.dataset.homeItem, cardRect: rect(card), cardStyle: style(card),
        mediaRect: rect(media), upload: collectUpload(card.querySelector('.upload-tiles')),
        titleValue: title?.value, titleMax: title?.getAttribute('maxlength'), titleRequired: title?.required, titleRect: rect(title),
        descValue: desc?.value, descMax: desc?.getAttribute('maxlength'), descRect: rect(desc),
        removeRect: rect(remove), removeIcon: remove?.querySelector('img')?.getAttribute('src') || '',
        titleStyle: style(title), descStyle: style(desc)
      };
    });
    return { cards, oldUpload: collectOldUpload(sheet) };
  })()`);
  eq(`${label}: 品类卡片数量为 3`, detail?.cards?.length, 3);
  eq(`${label}: 品类条目 ID 顺序`, detail?.cards?.map(card => card.id), ['cat-1', 'cat-2', 'cat-3']);
  eq(`${label}: 品类名称文案`, detail?.cards?.map(card => card.titleValue), ['女装上衣', '连衣裙', '外套']);
  eq(`${label}: 品类说明文案`, detail?.cards?.map(card => card.descValue), ['衬衫与针织', '通勤与日常', '风衣与西装']);
  for (const [index, card] of (detail?.cards || []).entries()) {
    const tag = `${label}#${index + 1}`;
    eq(`${tag} 白卡底色`, card.cardStyle?.backgroundColor, 'rgb(255, 255, 255)');
    eq(`${tag} 白卡圆角 14px`, card.cardStyle?.borderTopLeftRadius, '14px');
    nearCheck(`${tag} 白卡高度 96px`, card.cardRect?.height, 96, 1);
    nearCheck(`${tag} 缩略图容器 72×72`, card.mediaRect?.width, 72, 0.5);
    nearCheck(`${tag} 缩略图容器高 72`, card.mediaRect?.height, 72, 0.5);
    verifyUploadTiles(tag, card.upload, { expectAdd: false, expectedTileCount: 1 });
    nearCheck(`${tag} 缩略图边长 72px`, card.upload?.tiles?.[0]?.rect?.width, 72, 0.5);
    eq(`${tag} 首图标签`, card.upload?.tiles?.[0]?.coverTag, '首图');
    check(`${tag} 名称输入高 >= 43px`, card.titleRect?.height >= 43, card.titleRect);
    eq(`${tag} 名称 maxlength=100 required`, [card.titleMax, card.titleRequired], ['100', true]);
    eq(`${tag} 说明 maxlength=20`, card.descMax, '20');
    check(`${tag} 说明输入高 >= 43px`, card.descRect?.height >= 43, card.descRect);
    check(`${tag} 删除按钮热区高度 >= 43px`, card.removeRect?.height >= 43, card.removeRect);
    matchCheck(`${tag} 删除图标 trash-2`, card.removeIcon, /\/admin\/assets\/lucide\/trash-2\.svg$/);
  }
  verifyOldUpload(label, detail?.oldUpload || {}, { expectAddInput: true, expectReplaceInput: true });
}

async function checkFeaturedSheet(page, label = 'featured', viewportWidth = 390) {
  const info = await sheetInfo(page);
  verifySheetCommon(info, { title: MODULE_SHEETS.featured.title, bg: MODULE_SHEETS.featured.bg, allowAdd: true, viewportWidth, labelPrefix: label });
  const detail = await page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet');
    if (!sheet) return null;
    const cards = [...sheet.querySelectorAll('.item-card-featured')].map(card => {
      const media = card.querySelector('.item-media');
      const title = card.querySelector('[data-bind$=".title"]');
      const desc = card.querySelector('[data-bind$=".description"]');
      const remove = card.querySelector('.item-remove');
      return {
        id: card.dataset.homeItem, cardRect: rect(card), cardStyle: style(card),
        mediaRect: rect(media), upload: collectUpload(card.querySelector('.upload-tiles')),
        titleValue: title?.value, titleMax: title?.getAttribute('maxlength'), titleRequired: title?.required, titleRect: rect(title),
        descValue: desc?.value, descMax: desc?.getAttribute('maxlength'), descRect: rect(desc),
        removeRect: rect(remove), removeIcon: remove?.querySelector('img')?.getAttribute('src') || ''
      };
    });
    return { cards, oldUpload: collectOldUpload(sheet) };
  })()`);
  eq(`${label}: 主打款式卡片数量为 2`, detail?.cards?.length, 2);
  check(`${label}: 主打款式名称包含挺括白衬衫与柔和针织衫`, (detail?.cards || []).some(card => card.titleValue === '挺括白衬衫') && (detail?.cards || []).some(card => card.titleValue === '柔和针织衫'), detail?.cards?.map(card => card.titleValue));
  for (const [index, card] of (detail?.cards || []).entries()) {
    const tag = `${label}#${index + 1}`;
    eq(`${tag} 白卡底色`, card.cardStyle?.backgroundColor, 'rgb(255, 255, 255)');
    eq(`${tag} 白卡圆角 14px`, card.cardStyle?.borderTopLeftRadius, '14px');
    nearCheck(`${tag} 缩略图容器 64×64`, card.mediaRect?.width, 64, 0.5);
    nearCheck(`${tag} 缩略图容器高 64`, card.mediaRect?.height, 64, 0.5);
    verifyUploadTiles(tag, card.upload, { expectAdd: false, expectedTileCount: 1 });
    nearCheck(`${tag} 缩略图边长 64px`, card.upload?.tiles?.[0]?.rect?.width, 64, 0.5);
    eq(`${tag} 首图标签`, card.upload?.tiles?.[0]?.coverTag, '首图');
    check(`${tag} 名称输入高 >= 43px`, card.titleRect?.height >= 43, card.titleRect);
    eq(`${tag} 名称 maxlength=100 required`, [card.titleMax, card.titleRequired], ['100', true]);
    eq(`${tag} 说明 maxlength=20`, card.descMax, '20');
    check(`${tag} 说明输入高 >= 43px`, card.descRect?.height >= 43, card.descRect);
    check(`${tag} 删除按钮热区高度 >= 43px`, card.removeRect?.height >= 43, card.removeRect);
    matchCheck(`${tag} 删除图标 trash-2`, card.removeIcon, /\/admin\/assets\/lucide\/trash-2\.svg$/);
  }
  verifyOldUpload(label, detail?.oldUpload || {}, { expectAddInput: true, expectReplaceInput: true });
}

async function checkHeroSheet(page, label = 'hero', viewportWidth = 390) {
  const info = await sheetInfo(page);
  verifySheetCommon(info, { title: MODULE_SHEETS.hero.title, bg: MODULE_SHEETS.hero.bg, allowAdd: false, viewportWidth, labelPrefix: label });
  const detail = await page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet');
    if (!sheet) return null;
    const labels = [...sheet.querySelectorAll('.field-label')].map(el => el.textContent.trim());
    const binds = [...sheet.querySelectorAll('[data-bind]')].map(el => ({ bind: el.dataset.bind, value: el.value, maxLength: el.getAttribute('maxlength'), required: el.required, rect: rect(el), style: style(el), tag: el.tagName }));
    const grid = sheet.querySelector('[data-upload-grid]');
    const upload = collectUpload(grid);
    return {
      labels, binds,
      hasDescriptionBind: Boolean(sheet.querySelector('[data-bind="description"]')),
      textareaCount: sheet.querySelectorAll('textarea').length,
      sheetText: sheet.innerText,
      countText: sheet.querySelector('.upload-count')?.textContent.trim() || '',
      upload, oldUpload: collectOldUpload(sheet)
    };
  })()`);
  check(`${label}: 字段 label 含 商家名称/英文名称/简短定位/门面图片`, ['商家名称 *', '英文名称', '简短定位', '门面图片'].every(text => detail?.labels?.includes(text)), detail?.labels);
  check(`${label}: 无「商家简介」字段`, detail?.labels?.every(text => !text.includes('商家简介')) && detail?.hasDescriptionBind === false && detail?.textareaCount === 0 && !detail?.sheetText?.includes('商家简介'), { labels: detail?.labels, hasDescriptionBind: detail?.hasDescriptionBind, textareaCount: detail?.textareaCount });
  eq(`${label}: 品牌门面字段 data-bind`, detail?.binds?.map(item => item.bind), ['name', 'englishName', 'slogan']);
  eq(`${label}: 品牌门面字段值`, detail?.binds?.map(item => item.value), [merchantName, 'LIN STUDIO', heroSlogan]);
  eq(`${label}: 品牌门面 maxlength`, detail?.binds?.map(item => item.maxLength), ['100', '100', '20']);
  check(`${label}: 商家名称必填`, detail?.binds?.[0]?.required === true);
  for (const [index, bind] of (detail?.binds || []).entries()) {
    check(`${label}: 字段 ${bind.bind} 高 >= 43px`, bind.rect?.height >= 43, bind.rect);
    eq(`${label}: 字段 ${bind.bind} 底色 #F1F3F5`, bind.style?.backgroundColor, 'rgb(241, 243, 245)');
    eq(`${label}: 字段 ${bind.bind} 圆角 8px`, bind.style?.borderTopLeftRadius, '8px');
  }
  eq(`${label}: 门面图片计数`, detail?.countText, '1 / 3');
  verifyUploadTiles(label, detail?.upload, { expectAdd: true, expectedTileCount: 1 });
  eq(`${label}: 门面图片首图标签`, detail?.upload?.tiles?.[0]?.coverTag, '首图');
  const heroAddWidth = detail?.upload?.add?.rect?.width ?? 0;
  const heroAddMaxWidth = viewportWidth <= 390 ? 120 : 125;
  check(`${label}: 门面图片添加方块为正方形且紧凑`, detail?.upload?.add?.square === true && heroAddWidth >= 60 && heroAddWidth <= heroAddMaxWidth, detail?.upload?.add?.rect);
  nearCheck(`${label}: 门面图片添加方块宽为三列网格等分`, heroAddWidth, (viewportWidth - (viewportWidth <= 350 ? 48 : 56)) / 3, 0.75);
  verifyOldUpload(label, detail?.oldUpload || {}, { expectAddInput: true, expectReplaceInput: true });
}

async function checkHeroSavePreservesDescription(page) {
  setScreen('04-home-hero-drawer-390');
  await click(page, '[data-action="save-module"]');
  await page.waitFor("!document.querySelector('.sheet') && document.querySelector('#toast')?.textContent.includes('模块已保存')", 15000);
  const saveReq = await page.evaluate(`(() => {
    const requests = window.__apiRequests.filter(r => r.method === 'PUT' && r.url.includes('/home/hero'));
    return requests[requests.length - 1] || null;
  })()`);
  check('hero: 保存请求仍携带原商家简介 description', saveReq?.body?.module?.description === heroDescription, saveReq?.body?.module);
  eq('hero: 保存请求 module.enabled 为 true', saveReq?.body?.module?.enabled, true);
  const after = await pageJson(page, '/api/mobile/home');
  check('hero: 保存后 GET /home 原 description 不丢失', after.status === 200 && after.data?.home?.modules?.hero?.description === heroDescription, after.data?.home?.modules?.hero);
  setScreen('01-home-390');
}

async function checkFactorySheet(page, label = 'factory', viewportWidth = 390) {
  const info = await sheetInfo(page);
  verifySheetCommon(info, { title: MODULE_SHEETS.factory.title, bg: MODULE_SHEETS.factory.bg, allowAdd: false, viewportWidth, labelPrefix: label });
  const detail = await page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet');
    if (!sheet) return null;
    const labels = [...sheet.querySelectorAll('.field-label')].map(el => el.textContent.trim());
    const binds = [...sheet.querySelectorAll('[data-bind]')].map(el => ({ bind: el.dataset.bind, value: el.value, maxLength: el.getAttribute('maxlength'), rect: rect(el), style: style(el), tag: el.tagName }));
    const upload = collectUpload(sheet.querySelector('[data-upload-grid]'));
    return { labels, binds, countText: sheet.querySelector('.upload-count')?.textContent.trim() || '', upload, oldUpload: collectOldUpload(sheet) };
  })()`);
  check(`${label}: 字段 label 含 标题/简述/工厂媒体`, ['标题', '简述', '工厂媒体'].every(text => detail?.labels?.includes(text)), detail?.labels);
  eq(`${label}: 工厂字段 data-bind`, detail?.binds?.map(item => item.bind), ['title', 'description']);
  eq(`${label}: 工厂字段值`, detail?.binds?.map(item => item.value), ['自有合作工厂', '稳定产能，支持小单快返。']);
  eq(`${label}: 工厂字段 maxlength`, detail?.binds?.map(item => item.maxLength), ['100', '60']);
  nearCheck(`${label}: 简述 textarea 高 72px`, detail?.binds?.[1]?.rect?.height, 72, 1);
  eq(`${label}: 工厂媒体计数`, detail?.countText, '1 / 3');
  verifyUploadTiles(label, detail?.upload, { expectAdd: true, expectedTileCount: 1 });
  eq(`${label}: 工厂媒体首图标签`, detail?.upload?.tiles?.[0]?.coverTag, '首图');
  verifyOldUpload(label, detail?.oldUpload || {}, { expectAddInput: true, expectReplaceInput: true });
}

async function checkCooperationSheet(page, label = 'cooperation', viewportWidth = 390) {
  const info = await sheetInfo(page);
  verifySheetCommon(info, { title: MODULE_SHEETS.cooperation.title, bg: MODULE_SHEETS.cooperation.bg, allowAdd: true, viewportWidth, labelPrefix: label });
  const detail = await page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet');
    if (!sheet) return null;
    const cards = [...sheet.querySelectorAll('.coop-card')].map(card => {
      const title = card.querySelector('[data-bind$=".title"]');
      const desc = card.querySelector('[data-bind$=".description"]');
      const remove = card.querySelector('.coop-remove');
      return {
        id: card.dataset.homeItem, cardRect: rect(card), cardStyle: style(card),
        headLabel: card.querySelector('.coop-head .field-label')?.textContent.trim() || '',
        titleValue: title?.value, titleMax: title?.getAttribute('maxlength'), titleRequired: title?.required, titleRect: rect(title),
        descValue: desc?.value, descMax: desc?.getAttribute('maxlength'), descRect: rect(desc), descStyle: style(desc),
        removeRect: rect(remove), removeIcon: remove?.querySelector('img')?.getAttribute('src') || ''
      };
    });
    const labels = [...sheet.querySelectorAll('.field-label')].map(el => el.textContent.trim());
    return { cards, labels, oldUpload: collectOldUpload(sheet) };
  })()`);
  eq(`${label}: 合作须知卡片数量为 2`, detail?.cards?.length, 2);
  eq(`${label}: 合作须知标题值`, detail?.cards?.map(card => card.titleValue), ['起订量与打样', '交付与结算']);
  check(`${label}: 合作须知内容字段存在`, (detail?.cards || []).every(card => typeof card.descValue === 'string' && card.descValue.length > 0), detail?.cards?.map(card => card.descValue));
  for (const [index, card] of (detail?.cards || []).entries()) {
    const tag = `${label}#${index + 1}`;
    eq(`${tag} 白卡底色`, card.cardStyle?.backgroundColor, 'rgb(255, 255, 255)');
    eq(`${tag} 白卡圆角 14px`, card.cardStyle?.borderTopLeftRadius, '14px');
    eq(`${tag} 顶部标题标签`, card.headLabel, '标题 *');
    check(`${tag} 标题输入高 >= 43px`, card.titleRect?.height >= 43, card.titleRect);
    eq(`${tag} 标题 maxlength=100 required`, [card.titleMax, card.titleRequired], ['100', true]);
    check(`${tag} 内容 textarea 高 >= 43px`, card.descRect?.height >= 43, card.descRect);
    nearCheck(`${tag} 内容 textarea 高 54px`, card.descRect?.height, 54, 1);
    eq(`${tag} 内容 maxlength=1000`, card.descMax, '1000');
    check(`${tag} 删除按钮热区高度 >= 43px`, card.removeRect?.height >= 43, card.removeRect);
    matchCheck(`${tag} 删除图标 trash-2`, card.removeIcon, /\/admin\/assets\/lucide\/trash-2\.svg$/);
  }
  verifyOldUpload(label, detail?.oldUpload || {}, { expectAddInput: false, expectReplaceInput: false });
}

/* ---------- Products list ---------- */
async function checkProductsScreen(page, label = '08-products-390') {
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const q = sel => document.querySelector(sel);
    const header = q('.products-header');
    const status = [...document.querySelectorAll('.status-option')].map(b => ({ archived: b.dataset.archived, text: b.textContent.trim(), pressed: b.getAttribute('aria-pressed'), color: style(b).color, fontWeight: style(b).fontWeight, rect: rect(b) }));
    const divider = q('.status-divider');
    const pill = q('.preview-pill');
    const searchForm = q('#search-form');
    const searchInput = q('#search-form input[name=query]');
    const newBtn = q('[data-action="new-product"]');
    const visual = newBtn?.querySelector('.btn-dark-visual');
    const pills = [...document.querySelectorAll('[data-category-pill]')].map(b => {
      const inner = b.querySelector('.category-pill-inner');
      return { id: b.dataset.categoryPill, text: b.textContent.trim(), pressed: b.getAttribute('aria-pressed'), innerRect: rect(inner), innerStyle: style(inner), rect: rect(b) };
    });
    const manage = q('.manage-categories-btn');
    const manageVisual = manage?.querySelector('.icon-box-visual');
    const grid = q('.product-grid');
    const cards = [...document.querySelectorAll('.product-card')].map(card => {
      const cover = card.querySelector('.product-cover');
      const img = card.querySelector('.product-image');
      const more = card.querySelector('.product-more');
      return {
        id: card.dataset.productId,
        coverRect: rect(cover), coverTag: cover?.tagName, coverStyle: style(cover),
        editAttr: cover?.dataset.productEdit || '',
        imgSrc: img?.getAttribute('src') || '',
        badge: card.querySelector('.featured-badge')?.textContent.trim() || '',
        name: card.querySelector('.product-name')?.textContent || '',
        nameStyle: style(card.querySelector('.product-name')),
        more: more ? { exists: true, attr: more.dataset.productMenu || '', rect: rect(more), icon: more.querySelector('img')?.getAttribute('src') || '', label: more.getAttribute('aria-label') || '' } : null,
        category: card.querySelector('.product-category')?.textContent || '',
        categoryStyle: style(card.querySelector('.product-category')),
        buttons: [...card.querySelectorAll('button')].map(b => ({ cls: b.className, text: b.textContent.trim().slice(0, 16) }))
      };
    });
    const statusSwitch = header?.querySelector('.status-switch');
    return {
      viewportWidth: innerWidth, bodyBg: getComputedStyle(document.body).backgroundColor,
      header: header ? { rect: rect(header), hasTitle: Boolean(header.querySelector('.page-title')), text: header.innerText.trim(), title: q('.products-header .page-title')?.textContent, leftHasStatus: Boolean(header.querySelector('.header-left .status-switch') || header.querySelector('.status-switch')), rightHasPill: Boolean(header.querySelector('.header-right .preview-pill')), statusRect: rect(statusSwitch) } : null,
      status, divider: divider ? { width: rect(divider).width, height: rect(divider).height, bg: style(divider).backgroundColor } : null,
      pill: pill ? { exists: true, screen: pill.dataset.previewScreen, text: pill.innerText.trim(), icon: pill.querySelector('img')?.getAttribute('src') || '', rect: rect(pill), innerRect: rect(pill.querySelector('.preview-pill-inner')), overlapStatus: overlapArea(rect(statusSwitch), rect(pill)) } : { exists: false },
      search: searchInput ? { placeholder: searchInput.placeholder, rect: rect(searchInput), formBefore: style(searchForm, '::before'), icon: q('.search-icon img')?.getAttribute('src') || '' } : null,
      newBtn: newBtn ? { text: newBtn.innerText.trim(), rect: rect(newBtn), visualRect: rect(visual), visualStyle: style(visual), icon: newBtn.querySelector('img')?.getAttribute('src') || '' } : null,
      pills, pillsRow: (() => { const row = q('.category-pills'); return row ? { overflowX: getComputedStyle(row).overflowX, rect: rect(row) } : null; })(),
      manage: manage ? { action: manage.dataset.action, rect: rect(manage), visualRect: rect(manageVisual), visualStyle: style(manageVisual), icon: manage.querySelector('img')?.getAttribute('src') || '' } : null,
      grid: grid ? { columns: getComputedStyle(grid).gridTemplateColumns, columnGap: getComputedStyle(grid).columnGap, rowGap: getComputedStyle(grid).rowGap, rect: rect(grid) } : null,
      cards,
      old: { pillClass: document.querySelectorAll('.product-card .pill').length, segmented: document.querySelectorAll('.segmented').length, chooseAlbum: document.querySelectorAll('[data-choose-album]').length, chooseCamera: document.querySelectorAll('[data-choose-camera]').length, filterCategory: document.querySelectorAll('[data-filter-category]').length, actionButtons: [...document.querySelectorAll('.product-card button')].map(b => b.textContent.trim()).filter(text => ['编辑', '下架', '上架', '删除'].includes(text)) },
      navActive: q('.bottom-nav [aria-current="page"]')?.dataset.nav || ''
    };
  })()`);
  eq(`${label}: 页面底色 #F6F7F8`, info.bodyBg, 'rgb(246, 247, 248)');
  check(`${label}: 顶栏高 60px`, info.header && Math.abs(info.header.rect.height - 60) <= 1, info.header?.rect);
  check(`${label}: 顶栏左侧无「款式」标题`, info.header?.hasTitle === false && !info.header.text.split(/\s+/).includes('款式'), info.header);
  check(`${label}: 顶栏左组含上下架切换、右组含预览胶囊`, info.header?.leftHasStatus === true && info.header?.rightHasPill === true && info.header?.statusRect?.width > 0, info.header);
  nearCheck(`${label}: 上架|下架组水平中心与视口中心偏差 <=1px`, info.header?.statusRect?.centerX, info.viewportWidth / 2, 1);
  eq(`${label}: 上下架文本切换`, info.status.map(item => [item.archived, item.text, item.pressed, item.color, item.fontWeight]), [['0', '上架', 'true', 'rgb(22, 26, 31)', '600'], ['1', '下架', 'false', 'rgb(138, 145, 155)', '400']]);
  check(`${label}: 上下架按钮热区高度 >= 43px`, info.status.every(item => item.rect?.height >= 43), info.status.map(item => item.rect));
  check(`${label}: 分隔线 1×10 #DDE1E6`, info.divider && Math.abs(info.divider.width - 1) <= 0.5 && Math.abs(info.divider.height - 10) <= 0.5 && info.divider.bg === 'rgb(221, 225, 230)', info.divider);
  check(`${label}: 预览胶囊指向 products`, info.pill.exists === true && info.pill.screen === 'products' && info.pill.text.includes('预览') && info.pill.icon.endsWith('/lucide/eye.svg'), info.pill);
  check(`${label}: 预览胶囊不裁切且不与上下架组重叠`, info.pill.rect && info.pill.rect.left >= 0 && info.pill.rect.right <= info.viewportWidth + 0.5 && info.pill.overlapStatus <= 0.5, { pill: info.pill.rect, status: info.header?.statusRect, overlap: info.pill.overlapStatus });
  nearCheck(`${label}: 预览胶囊高 32px`, info.pill.innerRect?.height, 32, 0.5);
  eq(`${label}: 搜索框 placeholder`, info.search?.placeholder, '搜索款式');
  check(`${label}: 搜索框热区高 >= 43px`, info.search?.rect?.height >= 43, info.search?.rect);
  eq(`${label}: 搜索框视觉底白色`, info.search?.formBefore?.backgroundColor, 'rgb(255, 255, 255)');
  eq(`${label}: 搜索框视觉圆角 10px`, info.search?.formBefore?.borderTopLeftRadius, '10px');
  matchCheck(`${label}: 搜索图标为 search.svg`, info.search?.icon || '', /\/admin\/assets\/lucide\/search\.svg$/);
  check(`${label}: 新增按钮文案与图标`, info.newBtn?.text.includes('新增') && info.newBtn?.icon.endsWith('/lucide/plus.svg'), info.newBtn);
  nearCheck(`${label}: 新增按钮视觉高 36px`, info.newBtn?.visualRect?.height, 36, 0.5);
  eq(`${label}: 新增按钮视觉底色 #161A1F`, info.newBtn?.visualStyle?.backgroundColor, 'rgb(22, 26, 31)');
  check(`${label}: 新增按钮热区高度 >= 43px`, info.newBtn?.rect?.height >= 43, info.newBtn?.rect);
  eq(`${label}: 分类胶囊数量为 4（全部 + 3 分类）`, info.pills.length, 4);
  eq(`${label}: 分类胶囊文案集合`, info.pills.map(item => item.text).slice().sort(), ['全部', ...EXPECTED_CATEGORY_NAMES].sort());
  eq(`${label}: 「全部」选中态`, [info.pills[0]?.text, info.pills[0]?.pressed, info.pills[0]?.innerStyle?.backgroundColor, info.pills[0]?.innerStyle?.color, info.pills[0]?.innerStyle?.fontWeight], ['全部', 'true', 'rgb(22, 26, 31)', 'rgb(255, 255, 255)', '600']);
  check(`${label}: 未选分类胶囊样式`, info.pills.slice(1).every(item => item.pressed === 'false' && item.innerStyle.backgroundColor === 'rgb(255, 255, 255)' && item.innerStyle.color === 'rgb(77, 85, 95)' && item.innerStyle.fontWeight === '400'), info.pills.slice(1).map(item => ({ text: item.text, bg: item.innerStyle.backgroundColor, color: item.innerStyle.color })));
  check(`${label}: 分类胶囊视觉高 30px 热区高 >= 43px`, info.pills.every(item => Math.abs(item.innerRect.height - 30) <= 0.5 && item.rect.height >= 43), info.pills.map(item => ({ inner: item.innerRect?.height, hit: item.rect?.height })));
  eq(`${label}: 分类胶囊栏可横向滚动`, info.pillsRow?.overflowX, 'auto');
  check(`${label}: 管理分类按钮 data-action 与图标`, info.manage?.action === 'manage-categories' && (info.manage?.icon || '').endsWith('/lucide/tags.svg'), info.manage);
  check(`${label}: 管理分类视觉 32×32 白底 r8`, info.manage && Math.abs(info.manage.visualRect.width - 32) <= 0.5 && Math.abs(info.manage.visualRect.height - 32) <= 0.5 && info.manage.visualStyle.backgroundColor === 'rgb(255, 255, 255)' && info.manage.visualStyle.borderTopLeftRadius === '8px', info.manage);
  check(`${label}: 管理分类热区 >= 43×43`, info.manage?.rect?.width >= 43 && info.manage?.rect?.height >= 43, info.manage?.rect);
  const gridColumns = String(info.grid?.columns || '').trim().split(/\s+/).filter(Boolean);
  eq(`${label}: 款式网格为 2 列`, gridColumns.length, 2);
  eq(`${label}: 款式网格间距 12/16`, [info.grid?.columnGap, info.grid?.rowGap], ['12px', '16px']);
  eq(`${label}: 款式卡片数量为 4`, info.cards.length, 4);
  eq(`${label}: 款式名称集合`, info.cards.map(card => card.name).slice().sort(), EXPECTED_PRODUCTS.map(item => item.name).sort());
  for (const expectedProduct of EXPECTED_PRODUCTS) {
    const card = info.cards.find(item => item.name === expectedProduct.name);
    const seededProduct = [seeded.p1, seeded.p2, seeded.p3, seeded.p4].find(item => item && item.name === expectedProduct.name);
    check(`${label}: ${expectedProduct.name} 卡片存在`, Boolean(card), expectedProduct);
    if (!card) continue;
    eq(`${label}: ${expectedProduct.name} 图片按钮打开编辑`, [card.coverTag, card.editAttr], ['BUTTON', seededProduct?.id]);
    check(`${label}: ${expectedProduct.name} 封面 3:4 比例`, card.coverRect && Math.abs(card.coverRect.width / card.coverRect.height - 0.75) <= 0.02, card.coverRect);
    eq(`${label}: ${expectedProduct.name} 封面圆角 6px`, card.coverStyle?.borderTopLeftRadius, '6px');
    check(`${label}: ${expectedProduct.name} 封面图存在`, card.imgSrc.startsWith('/api/mobile/media/'), card.imgSrc);
    eq(`${label}: ${expectedProduct.name} 主打 badge`, card.badge, expectedProduct.featured ? '主打' : '');
    eq(`${label}: ${expectedProduct.name} 名称 14px/500`, [card.nameStyle?.fontSize, card.nameStyle?.fontWeight], ['14px', '500']);
    eq(`${label}: ${expectedProduct.name} 分类文案`, card.category, expectedProduct.category);
    eq(`${label}: ${expectedProduct.name} 分类 11px/#8A919B`, [card.categoryStyle?.fontSize, card.categoryStyle?.color], ['11px', 'rgb(138, 145, 155)']);
    check(`${label}: ${expectedProduct.name} 更多操作按钮存在`, card.more?.exists === true && card.more.attr === seededProduct?.id && card.more.icon.endsWith('/lucide/ellipsis.svg') && card.more.label === '更多操作', card.more);
    check(`${label}: ${expectedProduct.name} 更多按钮热区 >= 43px`, card.more?.rect?.width >= 43 && card.more?.rect?.height >= 43, card.more?.rect);
    check(`${label}: ${expectedProduct.name} 卡片无旧操作按钮`, !card.buttons.some(button => /编辑|下架|上架|删除/.test(button.text)), card.buttons);
  }
  check(`${label}: 无旧筛选弹窗入口/分段/相册拍照`, info.old.pillClass === 0 && info.old.segmented === 0 && info.old.chooseAlbum === 0 && info.old.chooseCamera === 0 && info.old.filterCategory === 0 && info.old.actionButtons.length === 0, info.old);
  eq(`${label}: 底部导航激活款式`, info.navActive, 'products');
}

async function checkProductsHeader(page, label) {
  setScreen(label);
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const header = document.querySelector('.products-header');
    if (!header) return null;
    const status = header.querySelector('.status-switch');
    const pill = header.querySelector('.preview-pill');
    return {
      viewportWidth: innerWidth,
      hasTitle: Boolean(header.querySelector('.page-title')),
      text: header.innerText.trim(),
      statusRect: rect(status),
      pillRect: rect(pill),
      overlapStatus: overlapArea(rect(status), rect(pill)),
      statusTexts: [...status.querySelectorAll('.status-option')].map(b => b.textContent.trim())
    };
  })()`);
  check(`${label}: 顶栏存在且左侧无「款式」标题`, info && info.hasTitle === false && !info.text.split(/\s+/).includes('款式'), info);
  if (!info) return;
  nearCheck(`${label}: 上架|下架组水平中心与视口中心偏差 <=1px`, info.statusRect?.centerX, info.viewportWidth / 2, 1);
  check(`${label}: 预览胶囊完整不裁切且不与上下架组重叠`, info.pillRect && info.pillRect.left >= 0 && info.pillRect.right <= info.viewportWidth + 0.5 && info.overlapStatus <= 0.5, info);
  eq(`${label}: 上下架文案`, info.statusTexts, ['上架', '下架']);
}

async function checkProductsInteractions(page) {
  setScreen('08-products-390');
  await checkHoverNoGray(page, '.product-cover', 'products 产品封面');
  await checkHoverNoGray(page, '.product-more', 'products 更多操作');
  await checkHoverNoGray(page, '.status-option[data-archived="0"]', 'products 上架选项');
  await checkFocusVisible(page, 'products');
  await checkActiveFeedback(page, '.product-cover', 'products 产品封面点击反馈');
  check('products: active 释放到空白处不误开编辑抽屉', await page.evaluate("!document.querySelector('.sheet')"), true);
}

async function checkProductsStates(page, label = '08-products-390') {
  setScreen('08-products-390');
  await fill(page, '#search-form [name=query]', '不存在的款式');
  await submit(page, '#search-form');
  await page.waitFor("Boolean(document.querySelector('.products-content .empty-state')) && document.querySelector('.products-content .empty-state').innerText.includes('没有找到款式') && !document.querySelector('.loading-state')", 10000);
  await settle(page);
  let info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const empty = document.querySelector('.products-content .empty-state');
    return {
      text: empty?.innerText || '',
      fill: Boolean(empty?.classList.contains('products-empty-fill')),
      action: empty?.querySelector('[data-action="clear-product-filter"]')?.textContent.trim() || '',
      height: rect(empty)?.height || 0,
      cards: document.querySelectorAll('.product-card').length
    };
  })()`);
  check(`${label}: 筛选无结果文案与清除筛选按钮`, info.text.includes('没有找到款式') && info.action === '清除筛选', info);
  check(`${label}: 筛选无结果非主空态铺满`, info.fill === false && info.height >= 180 && info.height < 400 && info.cards === 0, info);
  await click(page, '[data-action="clear-product-filter"]');
  await page.waitFor("document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.products-content .empty-state') && !document.querySelector('.loading-state')", 10000);
  await settle(page);
  await click(page, '.status-option[data-archived="1"]');
  await page.waitFor("document.querySelector('.status-option[data-archived=\"1\"]')?.getAttribute('aria-pressed') === 'true' && Boolean(document.querySelector('.products-content .empty-state')) && document.querySelector('.products-content .empty-state').innerText.includes('暂无下架款式') && !document.querySelector('.loading-state')", 10000);
  await settle(page);
  info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const empty = document.querySelector('.products-content .empty-state');
    return {
      text: empty?.innerText || '',
      fill: Boolean(empty?.classList.contains('products-empty-fill')),
      action: empty?.querySelector('[data-action="clear-product-filter"]')?.textContent.trim() || '',
      height: rect(empty)?.height || 0,
      cards: document.querySelectorAll('.product-card').length
    };
  })()`);
  check(`${label}: 下架空态文案`, info.text.includes('暂无下架款式') && info.cards === 0, info);
  check(`${label}: 下架空态不是主空态铺满`, info.fill === false && info.height >= 180 && info.height < 400, info);
  await click(page, '.status-option[data-archived="0"]');
  await page.waitFor("document.querySelector('.status-option[data-archived=\"0\"]')?.getAttribute('aria-pressed') === 'true' && document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.products-content .empty-state') && !document.querySelector('.loading-state')", 10000);
  await settle(page);
  check(`${label}: 清除筛选/恢复上架后回到 4 款数据态`, await page.evaluate("document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.products-content .empty-state')"), true);
}

async function checkEmptyProductsState(page, label = 'products-empty-390') {
  setScreen('products-empty-390');
  await page.waitFor("Boolean(document.querySelector('.products-empty-fill')) && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const fill = document.querySelector('.products-empty-fill');
    const nav = document.querySelector('.bottom-nav');
    const content = document.querySelector('.products-content');
    const r = rect(fill);
    const children = [...fill.children].map(el => rect(el)).filter(Boolean);
    return {
      viewportWidth: innerWidth, viewportHeight: innerHeight,
      text: fill?.innerText.trim() || '', style: style(fill), rect: r, navRect: rect(nav), contentRect: rect(content),
      actionCount: fill?.querySelectorAll('button').length || 0,
      children
    };
  })()`);
  check(`${label}: 主空态文案为还没有款式，先新增一款`, info.text === '还没有款式，先新增一款', info.text);
  eq(`${label}: 主空态白卡样式`, [info.style?.backgroundColor, info.style?.borderTopLeftRadius], ['rgb(255, 255, 255)', '14px']);
  check(`${label}: 主空态白卡铺满至底部 Tab 附近`, info.rect && info.rect.height >= info.viewportHeight * 0.65 && info.rect.bottom <= info.navRect.top + 0.5 && info.rect.bottom >= info.navRect.top - 24 && info.rect.width >= info.viewportWidth - 40 - 1, { fill: info.rect, nav: info.navRect, content: info.contentRect });
  const minX = Math.min(...info.children.map(item => item.left));
  const maxX = Math.max(...info.children.map(item => item.right));
  const minY = Math.min(...info.children.map(item => item.top));
  const maxY = Math.max(...info.children.map(item => item.bottom));
  nearCheck(`${label}: 主空态内容水平居中`, (minX + maxX) / 2, info.rect.centerX, 2);
  nearCheck(`${label}: 主空态内容垂直居中`, (minY + maxY) / 2, info.rect.centerY, 2);
  check(`${label}: 主空态无清除筛选按钮且无横向溢出`, info.actionCount === 0 && info.rect.left >= 0 && info.rect.right <= info.viewportWidth + 0.5, { actions: info.actionCount, rect: info.rect });
  await inspectLayout(page, 'products-empty-390');
}

async function checkNewProductDrawerNoTags(page, label = 'product-new-no-tags-390') {
  setScreen('product-new-no-tags-390');
  const tagsRequestCount = "window.__apiRequests.filter(r => { try { const p = new URL(r.url, location.origin).pathname; return p === '/api/mobile/tags' || p.startsWith('/api/mobile/tags/'); } catch { return false; } }).length";
  const tagsReqBefore = await page.evaluate(tagsRequestCount);
  await click(page, '[data-action="new-product"]');
  await page.waitFor("Boolean(document.querySelector('.sheet[data-sheet=\"product\"]')) && Boolean(document.querySelector('#product-form [data-bind=\"name\"]')) && !document.querySelector('.sheet .loading-state')", 15000);
  await settle(page);
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet[data-sheet="product"]');
    if (!sheet) return null;
    const panel = sheet.querySelector('.form-panel');
    const children = [...(panel?.children || [])].map(el => ({ tag: el.tagName, cls: el.className, bind: el.querySelector('[data-bind]')?.dataset.bind || '', hasUpload: Boolean(el.querySelector('.upload-tiles')), hasCategory: el.matches('.category-field'), hasFeatured: el.matches('.featured-section') }));
    return {
      sheetTitle: sheet.querySelector('#sheet-title')?.textContent,
      children,
      hasTagsSection: Boolean(sheet.querySelector('[data-tags-section]')),
      productTags: sheet.querySelectorAll('[data-product-tag]').length,
      newTag: sheet.querySelectorAll('[data-action="new-tag"]').length,
      reloadTags: sheet.querySelectorAll('[data-action="reload-tags"]').length,
      tagChips: sheet.querySelectorAll('.tag-chip').length,
      labels: [...sheet.querySelectorAll('.field-label')].map(el => el.textContent.trim()),
      text: panel?.innerText || ''
    };
  })()`);
  check(`${label}: 新增款式抽屉打开且表单字段仅 5 项`, info?.sheetTitle === '新增款式' && info?.children?.length === 5 && info.children[0].hasUpload && info.children[1].bind === 'name' && info.children[2].hasCategory && info.children[3].bind === 'description' && info.children[4].hasFeatured, info);
  check(`${label}: 新增款式空态无展示标签/新建标签/重载标签/标签 chip`, info && info.hasTagsSection === false && info.productTags === 0 && info.newTag === 0 && info.reloadTags === 0 && info.tagChips === 0, info);
  check(`${label}: 新增款式无展示标签标题与旧提示文案`, info && !info.labels.includes('展示标签') && !info.text.includes('新建标签') && !info.text.includes('展示标签') && !info.text.includes('还没有标签') && !info.text.includes('保存后，访客名片可按这些标签展示款式'), { labels: info?.labels, text: info?.text?.slice(0, 200) });
  const tagsReqAfter = await page.evaluate(tagsRequestCount);
  check(`${label}: 打开新增款式抽屉不请求 /tags`, tagsReqAfter - tagsReqBefore === 0, { before: tagsReqBefore, after: tagsReqAfter });
  await closeSheet(page);
}

async function checkPaginationState(page, label = 'products-pagination-390') {
  setScreen('products-pagination-390');
  await page.waitFor("document.querySelectorAll('.product-card').length === 20 && Boolean(document.querySelector('.pagination')) && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  let info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const pagination = document.querySelector('.pagination');
    const buttons = [...pagination.querySelectorAll('button[data-page]')].map(b => ({ page: b.dataset.page, text: b.textContent.trim(), disabled: b.disabled, rect: rect(b) }));
    return { cards: document.querySelectorAll('.product-card').length, range: pagination.querySelector('span')?.textContent.trim() || '', buttons, names: [...document.querySelectorAll('.product-name')].map(el => el.textContent.trim()).slice(0, 3) };
  })()`);
  eq(`${label}: 第 1 页 20 张卡片`, info.cards, 20);
  eq(`${label}: 分页文案 1 / 2`, info.range, '1 / 2');
  check(`${label}: 第 1 页上一页禁用/下一页可用`, info.buttons.length === 2 && info.buttons[0].text === '上一页' && info.buttons[0].disabled === true && info.buttons[1].text === '下一页' && info.buttons[1].disabled === false, info.buttons);
  check(`${label}: 分页按钮热区高度 >= 43px`, info.buttons.every(item => item.rect.height >= 43), info.buttons);
  eq(`${label}: 第 1 页首款为分页款 21`, info.names[0], '分页款 21');
  await inspectLayout(page, 'products-pagination-390');
  await page.evaluate(`(() => {
    window.__pgRefs = { shell: document.querySelector('.app-shell'), header: document.querySelector('.products-header') || document.querySelector('.app-header'), input: document.querySelector('#search-form input[name="query"]'), form: document.querySelector('#search-form'), nav: document.querySelector('.bottom-nav'), list: document.querySelector('[data-products-list]'), toolbar: document.querySelector('.products-toolbar'), pills: document.querySelector('.category-pills') };
    window.__pgFullLoadingHits = 0;
    window.__pgObserver?.disconnect?.();
    window.__pgObserver = new MutationObserver(() => { if ([...document.querySelectorAll('#app .loading-state')].some(el => !el.closest('[data-products-list]'))) window.__pgFullLoadingHits += 1; });
    window.__pgObserver.observe(document.querySelector('#app'), { childList: true, subtree: true });
    document.querySelector('#search-form input[name="query"]')?.focus();
  })()`);
  const paginationChrome = () => page.evaluate(`(() => { const refs = window.__pgRefs; const input = document.querySelector('#search-form input[name="query"]'); return { sameShell: document.querySelector('.app-shell') === refs.shell, sameHeader: (document.querySelector('.products-header') || document.querySelector('.app-header')) === refs.header, sameInput: input === refs.input, sameForm: document.querySelector('#search-form') === refs.form, sameNav: document.querySelector('.bottom-nav') === refs.nav, sameList: document.querySelector('[data-products-list]') === refs.list, sameToolbar: document.querySelector('.products-toolbar') === refs.toolbar, samePills: document.querySelector('.category-pills') === refs.pills, inputValue: input?.value ?? null, focused: document.activeElement === input, fullLoadingHits: window.__pgFullLoadingHits, loadingNow: Boolean(document.querySelector('#app .loading-state')) }; })()`);
  await click(page, '.pagination button[data-page="2"]');
  await page.waitFor("document.querySelectorAll('.product-card').length === 1 && document.querySelector('.pagination span')?.textContent.trim() === '2 / 2' && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  let chrome = await paginationChrome();
  check(`${label}: 翻到第 2 页仅局部更新列表，不重建 Header/搜索/导航/壳且保持搜索框值与焦点`, chrome.sameShell && chrome.sameHeader && chrome.sameInput && chrome.sameForm && chrome.sameNav && chrome.sameList && chrome.sameToolbar && chrome.samePills && chrome.fullLoadingHits === 0 && chrome.loadingNow === false && chrome.inputValue === '' && chrome.focused === true, chrome);
  performanceMetrics.push({ label: `${label}-page2`, kind: 'products-pagination-local', ...chrome });
  info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const pagination = document.querySelector('.pagination');
    const buttons = [...pagination.querySelectorAll('button[data-page]')].map(b => ({ page: b.dataset.page, text: b.textContent.trim(), disabled: b.disabled, rect: rect(b) }));
    return { cards: document.querySelectorAll('.product-card').length, range: pagination.querySelector('span')?.textContent.trim() || '', buttons, names: [...document.querySelectorAll('.product-name')].map(el => el.textContent.trim()) };
  })()`);
  eq(`${label}: 第 2 页 1 张卡片`, info.cards, 1);
  eq(`${label}: 分页文案 2 / 2`, info.range, '2 / 2');
  eq(`${label}: 第 2 页款名为分页款 01`, info.names, ['分页款 01']);
  check(`${label}: 第 2 页上一页可用/下一页禁用`, info.buttons[0].disabled === false && info.buttons[1].disabled === true, info.buttons);
  await click(page, '.pagination button[data-page="1"]');
  await page.waitFor("document.querySelectorAll('.product-card').length === 20 && document.querySelector('.pagination span')?.textContent.trim() === '1 / 2' && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  eq(`${label}: 返回第 1 页恢复 20 张卡片`, await page.evaluate("document.querySelectorAll('.product-card').length"), 20);
  chrome = await paginationChrome();
  check(`${label}: 返回第 1 页仍仅局部更新列表且保持搜索框值与焦点`, chrome.sameShell && chrome.sameHeader && chrome.sameInput && chrome.sameForm && chrome.sameNav && chrome.sameList && chrome.sameToolbar && chrome.samePills && chrome.fullLoadingHits === 0 && chrome.loadingNow === false && chrome.inputValue === '' && chrome.focused === true, chrome);
  performanceMetrics.push({ label: `${label}-page1`, kind: 'products-pagination-local', ...chrome });
}

/* ---------- Product edit drawer ---------- */
async function checkProductEditSheet(page, label = 'product-edit', viewportWidth = 390) {
  const info = await sheetInfo(page);
  verifySheetCommon(info, { title: '编辑款式', bg: 'rgb(246, 247, 248)', allowAdd: false, viewportWidth, labelPrefix: label, type: 'product' });
  const detail = await page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet');
    if (!sheet) return null;
    const form = sheet.querySelector('#product-form');
    const panel = sheet.querySelector('.form-panel');
    const upload = collectUpload(sheet.querySelector('[data-upload-grid="product"]'));
    const children = [...(panel?.children || [])].map(el => ({
      tag: el.tagName, cls: el.className,
      bind: el.querySelector('[data-bind]')?.dataset.bind || '',
      hasUpload: Boolean(el.querySelector('.upload-tiles')),
      hasTags: el.matches('[data-tags-section]'),
      hasCategory: el.matches('.category-field'),
      hasFeatured: el.matches('.featured-section')
    }));
    const nameInput = sheet.querySelector('[data-bind="name"]');
    const desc = sheet.querySelector('[data-bind="description"]');
    const cats = [...sheet.querySelectorAll('[data-product-category-choice]')].map(b => {
      const inner = b.querySelector('.choice-pill-inner');
      return { id: b.dataset.productCategoryChoice, text: b.textContent.trim(), pressed: b.getAttribute('aria-pressed'), innerStyle: style(inner), innerRect: rect(inner), rect: rect(b) };
    });
    const manage = sheet.querySelector('.category-field [data-action="manage-categories"]');
    const sw = sheet.querySelector('[data-switch="featured"]');
    const divider = sheet.querySelector('.featured-divider');
    const save = sheet.querySelector('[data-action="save-product"]');
    return {
      formExists: Boolean(form),
      panelStyle: style(panel),
      children, upload,
      countText: sheet.querySelector('.upload-count')?.textContent.trim() || '',
      oldUpload: collectOldUpload(sheet),
      name: nameInput ? { value: nameInput.value, maxLength: nameInput.getAttribute('maxlength'), required: nameInput.required, rect: rect(nameInput), style: style(nameInput), label: nameInput.closest('.field')?.querySelector('.field-label')?.textContent.trim() || '' } : null,
      desc: desc ? { value: desc.value, maxLength: desc.getAttribute('maxlength'), rect: rect(desc), style: style(desc), label: desc.closest('.field')?.querySelector('.field-label')?.textContent.trim() || '' } : null,
      cats,
      hasTagsSection: Boolean(sheet.querySelector('[data-tags-section]')),
      productTags: sheet.querySelectorAll('[data-product-tag]').length,
      newTag: sheet.querySelectorAll('[data-action="new-tag"]').length,
      reloadTags: sheet.querySelectorAll('[data-action="reload-tags"]').length,
      tagChips: sheet.querySelectorAll('.tag-chip').length,
      fieldLabels: [...sheet.querySelectorAll('.field-label')].map(el => el.textContent.trim()),
      panelText: panel?.innerText || '',
      manage: manage ? { rect: rect(manage), icon: manage.querySelector('img')?.getAttribute('src') || '', visualRect: rect(manage.querySelector('.icon-box-visual')) } : null,
      featured: sw ? { exists: true, checked: sw.getAttribute('aria-checked'), role: sw.getAttribute('role'), rect: rect(sw), trackRect: rect(sw.querySelector('.switch-track')), knobRect: rect(sw.querySelector('.switch-knob')), rowText: sheet.querySelector('.featured-row')?.innerText.trim() || '' } : { exists: false },
      divider: divider ? { rect: rect(divider), bg: style(divider).backgroundColor } : null,
      save: save ? { exists: true, text: save.textContent.trim(), rect: rect(save), style: style(save), disabled: save.disabled } : null
    };
  })()`);
  check(`${label}: 表单 #product-form 存在`, detail?.formExists === true);
  eq(`${label}: 白色表单面板样式`, [detail?.panelStyle?.backgroundColor, detail?.panelStyle?.borderTopLeftRadius, detail?.panelStyle?.padding, detail?.panelStyle?.gap], ['rgb(255, 255, 255)', '14px', viewportWidth <= 350 ? '16px' : '20px', '22px']);
  const children = detail?.children || [];
  check(`${label}: 表单字段顺序（图片→名称→分类→简介→主打）`, children.length === 5 && children[0].hasUpload && children[1].bind === 'name' && children[2].hasCategory && children[3].bind === 'description' && children[4].hasFeatured, children);
  check(`${label}: 表单无展示标签区块`, children.every(item => item.hasTags === false), children);
  eq(`${label}: 图片计数 2 / 9`, detail?.countText, '2 / 9');
  verifyUploadTiles(label, detail?.upload, { expectAdd: true, expectedTileCount: 2 });
  eq(`${label}: 第 1 张为首图标签`, detail?.upload?.tiles?.[0]?.coverTag, '首图');
  eq(`${label}: 第 2 张无首图标签`, detail?.upload?.tiles?.[1]?.coverTag, '');
  check(`${label}: 第 2 张可设为首图`, detail?.upload?.tiles?.[1]?.first?.text === '首图' && detail?.upload?.tiles?.[1]?.first?.label === '设为首图', detail?.upload?.tiles?.[1]?.first);
  check(`${label}: 第 1 张无设为首图按钮`, detail?.upload?.tiles?.[0]?.first == null, detail?.upload?.tiles?.[0]?.first);
  check(`${label}: 添加方块为正方形且紧凑`, detail?.upload?.add?.square === true && detail.upload.add.rect.width >= 60 && detail.upload.add.rect.width <= 160, detail?.upload?.add?.rect);
  verifyOldUpload(label, detail?.oldUpload || {}, { expectAddInput: true, expectReplaceInput: true });
  check(`${label}: 款式名称字段`, detail?.name && detail.name.value === '挺括白衬衫' && detail.name.maxLength === '100' && detail.name.required === true && detail.name.label === '款式名称 *' && detail.name.rect.height >= 43, detail?.name);
  eq(`${label}: 款式名称输入样式`, [detail?.name?.style?.backgroundColor, detail?.name?.style?.borderTopLeftRadius], ['rgb(246, 247, 248)', '8px']);
  check(`${label}: 款式简介字段`, detail?.desc && detail.desc.value === '高支棉质面料，直身廓形。' && detail.desc.maxLength === '1000' && detail.desc.label === '款式简介' && detail.desc.rect.height >= 43, detail?.desc);
  eq(`${label}: 分类点选胶囊数量 4`, detail?.cats?.length, 4);
  eq(`${label}: 分类胶囊文案集合`, (detail?.cats || []).map(item => item.text).slice().sort(), ['未分类', ...EXPECTED_CATEGORY_NAMES].sort());
  const pressedCategory = (detail?.cats || []).find(item => item.pressed === 'true');
  check(`${label}: 当前分类选中项为上衣`, pressedCategory?.id === seeded.catTop.id && pressedCategory?.text === '上衣', pressedCategory);
  check(`${label}: 未选分类样式`, (detail?.cats || []).filter(item => item.pressed === 'false').every(item => item.innerStyle.backgroundColor === 'rgb(246, 247, 248)' && item.innerStyle.color === 'rgb(77, 85, 95)'), detail?.cats);
  eq(`${label}: 选中分类胶囊深色底白字`, [pressedCategory?.innerStyle?.backgroundColor, pressedCategory?.innerStyle?.color, pressedCategory?.innerStyle?.fontWeight], ['rgb(22, 26, 31)', 'rgb(255, 255, 255)', '600']);
  check(`${label}: 分类胶囊视觉高 28px 热区高 >= 43px`, (detail?.cats || []).every(item => Math.abs(item.innerRect.height - 28) <= 0.5 && item.rect.height >= 43), detail?.cats?.map(item => ({ inner: item.innerRect?.height, hit: item.rect?.height })));
  check(`${label}: 管理分类按钮位于分类区`, detail?.manage && detail.manage.rect.height >= 43 && detail.manage.rect.width >= 43 && detail.manage.icon.endsWith('/lucide/tags.svg'), detail?.manage);
  check(`${label}: 编辑抽屉无展示标签区/新建标签/重载标签/旧标签胶囊`, detail?.hasTagsSection === false && detail.productTags === 0 && detail.newTag === 0 && detail.reloadTags === 0 && detail.tagChips === 0, { hasTagsSection: detail?.hasTagsSection, productTags: detail?.productTags, newTag: detail?.newTag, reloadTags: detail?.reloadTags, tagChips: detail?.tagChips });
  check(`${label}: 编辑抽屉字段标签与文案不含展示标签`, !(detail?.fieldLabels || []).includes('展示标签') && !(detail?.panelText || '').includes('展示标签') && !(detail?.panelText || '').includes('新建标签') && !(detail?.panelText || '').includes('按访客端展示分类选款') && !(detail?.panelText || '').includes('还没有标签') && !(detail?.panelText || '').includes('访客名片可按这些标签展示款式'), { fieldLabels: detail?.fieldLabels, text: detail?.panelText?.slice(0, 200) });
  check(`${label}: 设为主打开关`, detail?.featured?.exists === true && detail.featured.role === 'switch' && detail.featured.checked === 'true' && detail.featured.rowText === '设为主打' && detail.featured.rect.height >= 43, detail?.featured);
  check(`${label}: 设为主打开关轨道 38×22`, detail?.featured && Math.abs(detail.featured.trackRect.width - 38) <= 0.5 && Math.abs(detail.featured.trackRect.height - 22) <= 0.5 && Math.abs(detail.featured.knobRect.width - 18) <= 0.5, detail?.featured);
  check(`${label}: 设为主打分割线 1px #F0F1F3`, detail?.divider && Math.abs(detail.divider.rect.height - 1) <= 0.5 && detail.divider.bg === 'rgb(240, 241, 243)', detail?.divider);
  check(`${label}: 保存修改按钮可用且高 48px`, detail?.save?.exists === true && detail.save.text === '保存修改' && detail.save.rect.height === 48 && detail.save.disabled === false, detail?.save);
  eq(`${label}: 保存修改按钮样式`, [detail?.save?.style?.backgroundColor, detail?.save?.style?.borderTopLeftRadius], ['rgb(22, 26, 31)', '10px']);
}

async function checkProductTagInteractions(page) {
  setScreen('09-product-edit-drawer-390');
  const tagsRequestCount = "window.__apiRequests.filter(r => { try { const p = new URL(r.url, location.origin).pathname; return p === '/api/mobile/tags' || p.startsWith('/api/mobile/tags/'); } catch { return false; } }).length";
  const tagsReqBefore = await page.evaluate(tagsRequestCount);
  const noTags = await page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet[data-sheet="product"]');
    if (!sheet) return null;
    return {
      sheetTitle: sheet.querySelector('#sheet-title')?.textContent || '',
      hasTagsSection: Boolean(sheet.querySelector('[data-tags-section]')),
      productTags: sheet.querySelectorAll('[data-product-tag]').length,
      newTag: sheet.querySelectorAll('[data-action="new-tag"]').length,
      reloadTags: sheet.querySelectorAll('[data-action="reload-tags"]').length,
      tagChips: sheet.querySelectorAll('.tag-chip').length,
      text: sheet.querySelector('#product-form')?.innerText || ''
    };
  })()`);
  check('product-edit: 编辑抽屉打开且无展示标签区/新建标签/重载标签/标签胶囊', noTags?.sheetTitle === '编辑款式' && noTags.hasTagsSection === false && noTags.productTags === 0 && noTags.newTag === 0 && noTags.reloadTags === 0 && noTags.tagChips === 0, noTags);
  check('product-edit: 编辑抽屉文案不含展示标签/新建标签/旧选款提示', noTags && !noTags.text.includes('展示标签') && !noTags.text.includes('新建标签') && !noTags.text.includes('按访客端展示分类选款') && !noTags.text.includes('还没有标签'), noTags?.text?.slice(0, 200));
  const putBefore = await page.evaluate("window.__apiRequests.filter(r => r.method === 'PUT' && r.url.includes('/api/mobile/products/')).length");
  await click(page, '[data-action="save-product"]');
  await page.waitFor("!document.querySelector('.sheet') && document.querySelector('#toast')?.textContent.includes('款式已保存') && document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  const saved = await page.evaluate(`(() => {
    const requests = window.__apiRequests.filter(r => r.method === 'PUT' && r.url.includes('/api/mobile/products/'));
    return { count: requests.length, last: requests[requests.length - 1] || null };
  })()`);
  eq('product-edit: 保存修改发送一次 PUT /products/:id', saved.count - putBefore, 1);
  const savedBody = saved.last?.body || {};
  eq('product-edit: 保存请求体键集合不含 tagIds', Object.keys(savedBody).sort(), ['categoryId', 'description', 'featured', 'mediaIds', 'name', 'sku']);
  check('product-edit: 保存请求体保留款式资料且不含 tagIds', Object.hasOwn(savedBody, 'tagIds') === false && savedBody.name === seeded.p1.name && savedBody.categoryId === seeded.catTop.id && savedBody.featured === true && savedBody.sku === 'AC-001' && JSON.stringify(savedBody.mediaIds) === JSON.stringify(seeded.p1.mediaIds), savedBody);
  const tagsReqAfter = await page.evaluate(tagsRequestCount);
  check('product-edit: 编辑与保存全程不请求 /tags 且无标签写请求', tagsReqAfter === tagsReqBefore && tagsReqAfter === 0, { before: tagsReqBefore, after: tagsReqAfter });
  const serverProduct = await pageJson(page, `/api/mobile/products/${seeded.p1.id}`);
  const product = serverProduct.data?.product || {};
  check('product-edit: 保存后旧标签关系保留（服务端未清空 tagIds）', serverProduct.status === 200 && JSON.stringify((product.tagIds || []).slice().sort()) === JSON.stringify([seeded.tagA.id, seeded.tagC.id].sort()) && product.categoryId === seeded.catTop.id && product.featured === true, { status: serverProduct.status, tagIds: product.tagIds, categoryId: product.categoryId, featured: product.featured });
  check('product-edit: 保存成功关闭抽屉并提示款式已保存', await page.evaluate("!document.querySelector('.sheet') && document.querySelector('#toast')?.textContent.includes('款式已保存')"), true);
  await settle(page);
}
async function checkProductMenuSheet(page, label = 'product-menu') {
  const info = await sheetInfo(page);
  verifySheetCommon(info, { title: '款式操作', bg: 'rgb(255, 255, 255)', allowAdd: false, viewportWidth: 390, labelPrefix: label, type: 'product-menu', expectSave: false });
  const detail = await page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet');
    if (!sheet) return null;
    const sheetRect = rect(sheet);
    const items = [...sheet.querySelectorAll('.menu-item')].map(b => {
      const before = getComputedStyle(b, '::before');
      return { text: b.textContent.trim(), icon: b.querySelector('img')?.getAttribute('src') || '', rect: rect(b), style: style(b), disabled: b.disabled, danger: b.classList.contains('menu-item-danger'), dividerHeight: before.height, dividerBg: before.backgroundColor };
    });
    return { subtitle: sheet.querySelector('.sheet-subtitle')?.textContent || '', items, foot: Boolean(sheet.querySelector('.sheet-foot')), box: sheetRect, bottomGap: items.length ? sheetRect.bottom - items[items.length - 1].rect.bottom : null };
  })()`);
  eq(`${label}: 菜单副标题为款式名`, detail?.subtitle, seeded.p2.name);
  eq(`${label}: 菜单四项文案`, detail?.items?.map(item => item.text), ['编辑款式', '设为主打', '下架', '删除']);
  eq(`${label}: 菜单四项图标`, detail?.items?.map(item => item.icon.replace('/admin/assets/lucide/', '').replace('.svg', '')), ['pencil', 'gem', 'archive', 'trash-2']);
  check(`${label}: 菜单项高 52px`, detail?.items?.every(item => Math.abs(item.rect.height - 52) <= 0.5), detail?.items?.map(item => item.rect?.height));
  eq(`${label}: 删除项危险色 #B04A42`, detail?.items?.[3]?.style?.color, 'rgb(176, 74, 66)');
  check(`${label}: 菜单分割线 1px #EAECEF`, detail?.items?.slice(1).every(item => item.dividerHeight === '1px' && item.dividerBg === 'rgb(234, 236, 239)'), detail?.items?.slice(1));
  check(`${label}: 操作菜单无底栏`, detail?.foot === false);
  check(`${label}: 菜单紧凑无大块底部空白（末项距底 <=24px）`, typeof detail?.bottomGap === 'number' && detail.bottomGap >= 0 && detail.bottomGap <= 24, { bottomGap: detail?.bottomGap, height: detail?.box?.height });
}

/* ---------- Categories page ---------- */
async function checkCategoriesPage(page, label = '11-categories-page-390') {
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const pageEl = document.querySelector('.categories-page');
    if (!pageEl) return null;
    const header = pageEl.querySelector('.categories-header');
    const title = header?.querySelector('.page-title');
    const back = pageEl.querySelector('[data-action="categories-back"]');
    const rows = [...pageEl.querySelectorAll('.category-manage-row')].map(row => ({
      id: row.dataset.categoryRow,
      name: row.querySelector('.category-manage-name')?.textContent.trim() || '',
      rect: rect(row),
      nameStyle: style(row.querySelector('.category-manage-name')),
      editRect: rect(row.querySelector('[data-category-edit]')),
      editIcon: row.querySelector('[data-category-edit] img')?.getAttribute('src') || '',
      deleteRect: rect(row.querySelector('[data-category-delete]')),
      deleteIcon: row.querySelector('[data-category-delete] img')?.getAttribute('src') || ''
    }));
    const list = pageEl.querySelector('.category-manage-list');
    const foot = pageEl.querySelector('.page-foot');
    const add = pageEl.querySelector('[data-action="categories-add"]');
    const save = pageEl.querySelector('[data-action="categories-save"]');
    return {
      viewportWidth: innerWidth, viewportHeight: innerHeight,
      header: header ? { rect: rect(header), height: rect(header).height, titleText: title?.textContent, titleRect: rect(title), titleRange: textCenter(title), titleStyle: style(title), backRect: rect(back), backIcon: back?.querySelector('img')?.getAttribute('src') || '', backLabel: back?.getAttribute('aria-label') || '', hasCloseX: Boolean(pageEl.querySelector('[data-sheet-close], .dialog-close, .round-hit')), spacer: Boolean(header.querySelector('.header-spacer')) } : null,
      rows,
      list: list ? { rect: rect(list), style: style(list) } : null,
      foot: foot ? { rect: rect(foot), style: style(foot) } : null,
      add: add ? { rect: rect(add), text: add.textContent.trim(), style: style(add), icon: add.querySelector('img')?.getAttribute('src') || '' } : null,
      save: save ? { rect: rect(save), text: save.textContent.trim(), style: style(save) } : null,
      hasBottomNav: Boolean(pageEl.querySelector('.bottom-nav')),
      bodyBg: getComputedStyle(document.body).backgroundColor
    };
  })()`);
  check(`${label}: 分类管理页存在`, Boolean(info), info);
  if (!info) return;
  eq(`${label}: 页面底色 #F6F7F8`, info.bodyBg, 'rgb(246, 247, 248)');
  check(`${label}: 顶栏高 60px`, Math.abs(info.header?.height - 60) <= 1, info.header?.height);
  eq(`${label}: 标题为分类管理`, info.header?.titleText, '分类管理');
  eq(`${label}: 标题 20px/600`, [info.header?.titleStyle?.fontSize, info.header?.titleStyle?.fontWeight], ['20px', '600']);
  nearCheck(`${label}: 标题水平居中偏差 <=1px（rect）`, info.header?.titleRect?.centerX, info.viewportWidth / 2, 1);
  nearCheck(`${label}: 标题水平居中偏差 <=1px（文字）`, info.header?.titleRange?.centerX, info.viewportWidth / 2, 1);
  matchCheck(`${label}: 左上返回按钮为 chevron-left`, info.header?.backIcon || '', /\/admin\/assets\/lucide\/chevron-left\.svg$/);
  check(`${label}: 返回按钮位于左上且热区 >= 43×43`, info.header?.backRect && info.header.backRect.left <= 21 && info.header.backRect.left >= -1 && info.header.backRect.width >= 43 && info.header.backRect.height >= 43, info.header?.backRect);
  check(`${label}: 无旧右上关闭 X / 无底部导航`, info.header?.hasCloseX === false && info.hasBottomNav === false, { hasCloseX: info.header?.hasCloseX, hasBottomNav: info.hasBottomNav });
  eq(`${label}: 分类行数量为 3`, info.rows.length, 3);
  eq(`${label}: 分类名称顺序`, info.rows.map(row => row.name), EXPECTED_CATEGORY_NAMES);
  for (const [index, row] of info.rows.entries()) {
    nearCheck(`${label}: 分类行#${index + 1} 高 56px`, row.rect?.height, 56, 0.5);
    eq(`${label}: 分类行#${index + 1} 名称 14px/500`, [row.nameStyle?.fontSize, row.nameStyle?.fontWeight], ['14px', '500']);
    check(`${label}: 分类行#${index + 1} 编辑/删除热区 >= 43×43`, row.editRect?.width >= 43 && row.editRect?.height >= 43 && row.deleteRect?.width >= 43 && row.deleteRect?.height >= 43, { edit: row.editRect, delete: row.deleteRect });
    matchCheck(`${label}: 分类行#${index + 1} 编辑图标 pencil`, row.editIcon, /\/admin\/assets\/lucide\/pencil\.svg$/);
    matchCheck(`${label}: 分类行#${index + 1} 删除图标 trash-2`, row.deleteIcon, /\/admin\/assets\/lucide\/trash-2\.svg$/);
  }
  eq(`${label}: 分类列表白卡 r14`, [info.list?.style?.backgroundColor, info.list?.style?.borderTopLeftRadius], ['rgb(255, 255, 255)', '14px']);
  check(`${label}: 底部操作栏贴底固定`, info.foot && Math.abs(info.foot.rect.bottom - info.viewportHeight) <= 1 && info.foot.style.position === 'fixed', info.foot);
  eq(`${label}: 底部操作栏顶线 #EAECEF`, info.foot?.style?.borderTopColor, 'rgb(234, 236, 239)');
  nearCheck(`${label}: 添加按钮宽 120px`, info.add?.rect?.width, 120, 0.5);
  nearCheck(`${label}: 添加按钮高 48px`, info.add?.rect?.height, 48, 0.5);
  eq(`${label}: 添加按钮样式`, [info.add?.style?.backgroundColor, info.add?.style?.borderTopLeftRadius], ['rgb(241, 243, 245)', '10px']);
  check(`${label}: 添加按钮含 plus 图标与文案`, info.add?.text.includes('添加') && (info.add?.icon || '').endsWith('/lucide/plus.svg'), info.add);
  eq(`${label}: 保存按钮文案`, info.save?.text, '保存修改');
  check(`${label}: 保存按钮高度 48px 且铺满剩余宽度`, info.save && Math.abs(info.save.rect.height - 48) <= 0.5 && info.save.rect.width >= 150, info.save?.rect);
  eq(`${label}: 保存按钮样式`, [info.save?.style?.backgroundColor, info.save?.style?.borderTopLeftRadius], ['rgb(22, 26, 31)', '10px']);
}

/* ---------- Performance no-flicker & horizontal tracks ---------- */
async function captureHomeToggleBaseline(page) {
  return page.evaluate(`(() => {
    try { window.__toggleObserver?.disconnect?.(); } catch { /* ignore */ }
    window.__toggleRefs = { cards: [...document.querySelectorAll('[data-module-card]')], shell: document.querySelector('.app-shell'), header: document.querySelector('.home-header'), nav: document.querySelector('.bottom-nav') };
    window.__toggleSnap = Object.fromEntries(window.__toggleRefs.cards.map(card => [card.dataset.moduleCard, { checked: card.querySelector('[data-home-toggle]')?.getAttribute('aria-checked') ?? '', status: card.querySelector('.module-copy small')?.textContent || '' }]));
    window.__toggleLoadingHits = 0;
    window.__toggleObserver = new MutationObserver(() => { if (document.querySelector('#app .loading-state')) window.__toggleLoadingHits += 1; });
    window.__toggleObserver.observe(document.querySelector('#app'), { childList: true, subtree: true });
    return { count: window.__toggleRefs.cards.length };
  })()`);
}

async function checkHomeToggleInvariant(page, label, changes = {}, { toastIncludes = '' } = {}) {
  const state = await page.evaluate(`(() => {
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
  eq(`${label}: 仅当前模块状态/文案局部更新`, state.snap, expected);
  if (toastIncludes) check(`${label}: toast 提示`, state.toast.includes(toastIncludes), state.toast);
  performanceMetrics.push({ label, kind: 'home-toggle', cardsSameNodes: state.sameNodes, sameShell: state.sameShell, loadingHits: state.loadingHits, snap: state.snap });
}

async function checkHomeToggleFailureAndConflict(page) {
  setScreen('01-home-390');
  await captureHomeToggleBaseline(page);
  addHold({ method: 'PUT', path: '/api/mobile/home/layout' });
  await click(page, '[data-home-toggle="business"]');
  const held = await waitForHeld(entry => entry.label === 'mobile' && entry.method === 'PUT' && entry.path === '/api/mobile/home/layout');
  await page.waitFor("document.querySelector('[data-home-toggle=\"business\"]')?.getAttribute('aria-checked') === 'false' && document.querySelector('[data-home-toggle=\"business\"]')?.disabled === true", 5000);
  const pending = await page.evaluate(`(() => {
    const refs = window.__toggleRefs; const current = [...document.querySelectorAll('[data-module-card]')];
    const toggle = document.querySelector('[data-home-toggle="business"]');
    return { sameNodes: current.length === refs.cards.length && current.every((card, index) => card === refs.cards[index]), sameShell: document.querySelector('.app-shell') === refs.shell, loadingHits: window.__toggleLoadingHits, loadingNow: Boolean(document.querySelector('#app .loading-state')), checked: toggle?.getAttribute('aria-checked'), busy: toggle?.getAttribute('aria-busy'), disabled: toggle?.disabled, status: document.querySelector('[data-module-card="business"] .module-copy small')?.textContent || '' };
  })()`);
  check('home-toggle-failure: 请求进行中先乐观局部更新且不替换节点/不闪烁', pending.sameNodes && pending.sameShell && pending.loadingHits === 0 && pending.loadingNow === false && pending.checked === 'false' && pending.busy === 'true' && pending.disabled === true && pending.status === '已隐藏', pending);
  await page.call('Fetch.failRequest', { requestId: held.requestId, errorReason: 'Failed' }).catch(() => {});
  await page.waitFor("document.querySelector('[data-home-toggle=\"business\"]')?.getAttribute('aria-checked') === 'true' && !document.querySelector('[data-home-toggle=\"business\"]')?.disabled && document.querySelector('#toast')?.textContent.includes('连接失败')", 10000);
  await settle(page);
  await checkHomeToggleInvariant(page, 'home-toggle-network-failure', {}, { toastIncludes: '连接失败' });

  const home = await pageJson(page, '/api/mobile/home');
  const homeData = home.data;
  const visibility = Object.fromEntries(MODULE_ORDER.map(key => [key, homeData.home.modules[key].enabled]));
  visibility.hero = true; visibility.cooperation = true;
  const external = await pageJson(page, '/api/mobile/home/layout', { method: 'PUT', body: { expectedDataVersion: homeData.dataVersion, moduleOrder: homeData.home.moduleOrder, visibility } });
  check('home-toggle-409: 外部并发更新成功', external.status === 200 && external.data?.home?.modules?.cooperation?.enabled === true, { status: external.status, cooperation: external.data?.home?.modules?.cooperation });
  addHold({ method: 'PUT', path: '/api/mobile/home/layout' });
  await click(page, '[data-home-toggle="featured"]');
  const held2 = await waitForHeld(entry => entry.label === 'mobile' && entry.method === 'PUT' && entry.path === '/api/mobile/home/layout');
  await fulfillHeld(held2, 409, { error: { code: 'business_source_changed', message: '资料已更新，请刷新后重试。' } });
  await page.waitFor("document.querySelector('#toast')?.textContent.includes('资料已被其他操作更新') && document.querySelector('[data-home-toggle=\"cooperation\"]')?.getAttribute('aria-checked') === 'true' && document.querySelector('[data-home-toggle=\"featured\"]')?.getAttribute('aria-checked') === 'false' && !document.querySelector('[data-home-toggle=\"featured\"]')?.disabled", 15000);
  await settle(page);
  await checkHomeToggleInvariant(page, 'home-toggle-409-refresh', { cooperation: { checked: 'true', status: '已显示' } }, { toastIncludes: '资料已被其他操作更新' });

  await click(page, '[data-home-toggle="cooperation"]');
  await page.waitFor("document.querySelector('[data-home-toggle=\"cooperation\"]')?.getAttribute('aria-checked') === 'false' && !document.querySelector('[data-home-toggle=\"cooperation\"]')?.disabled && document.querySelector('#toast')?.textContent.includes('已隐藏')", 10000);
  await settle(page);
  await checkHomeToggleInvariant(page, 'home-toggle-restore', {}, { toastIncludes: '已隐藏' });
  const finalHome = await pageJson(page, '/api/mobile/home');
  check('home-toggle-restore: 服务端恢复 HOME_ENABLED', finalHome.status === 200 && MODULE_ORDER.filter(key => key !== 'hero').every(key => Boolean(finalHome.data.home.modules[key].enabled) === HOME_ENABLED[key]), Object.fromEntries(MODULE_ORDER.map(key => [key, finalHome.data?.home?.modules?.[key]?.enabled])));
}

async function checkHomeToggleWidthVariant(page, label) {
  setScreen(label);
  await captureHomeToggleBaseline(page);
  await click(page, '[data-home-toggle="categories"]');
  await page.waitFor("document.querySelector('[data-home-toggle=\"categories\"]')?.getAttribute('aria-checked') === 'false' && !document.querySelector('[data-home-toggle=\"categories\"]')?.disabled && document.querySelector('#toast')?.textContent.includes('已隐藏')", 10000);
  await settle(page);
  await checkHomeToggleInvariant(page, label + '-toggle-off', { categories: { checked: 'false', status: '已隐藏' } }, { toastIncludes: '已隐藏' });
  await click(page, '[data-home-toggle="categories"]');
  await page.waitFor("document.querySelector('[data-home-toggle=\"categories\"]')?.getAttribute('aria-checked') === 'true' && !document.querySelector('[data-home-toggle=\"categories\"]')?.disabled && document.querySelector('#toast')?.textContent.includes('已显示')", 10000);
  await settle(page);
  await checkHomeToggleInvariant(page, label + '-toggle-on', {}, { toastIncludes: '已显示' });
}

async function checkProductsListNoFlicker(page) {
  setScreen('08-products-390');
  await page.waitFor("document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  await page.evaluate(`(() => {
    window.__plRefs = {
      shell: document.querySelector('.app-shell'), header: document.querySelector('.products-header') || document.querySelector('.app-header'),
      nav: document.querySelector('.bottom-nav'), form: document.querySelector('#search-form'), input: document.querySelector('#search-form input[name="query"]'),
      toolbar: document.querySelector('.products-toolbar'), list: document.querySelector('[data-products-list]'), pills: document.querySelector('.category-pills'),
      pillButtons: [...document.querySelectorAll('[data-category-pill]')], statusButtons: [...document.querySelectorAll('[data-archived]')]
    };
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
  const snapshot = () => page.evaluate(`(() => {
    const refs = window.__plRefs;
    const pills = [...document.querySelectorAll('[data-category-pill]')];
    const statuses = [...document.querySelectorAll('[data-archived]')];
    const input = document.querySelector('#search-form input[name="query"]');
    return {
      sameShell: document.querySelector('.app-shell') === refs.shell,
      sameHeader: (document.querySelector('.products-header') || document.querySelector('.app-header')) === refs.header,
      sameNav: document.querySelector('.bottom-nav') === refs.nav,
      sameForm: document.querySelector('#search-form') === refs.form,
      sameInput: input === refs.input,
      inputValue: input?.value ?? null,
      inputFocused: Boolean(input) && document.activeElement === input,
      sameToolbar: document.querySelector('.products-toolbar') === refs.toolbar,
      sameList: document.querySelector('[data-products-list]') === refs.list,
      samePills: document.querySelector('.category-pills') === refs.pills,
      samePillNodes: pills.length === refs.pillButtons.length && pills.every((button, index) => button === refs.pillButtons[index]),
      sameStatusNodes: statuses.length === refs.statusButtons.length && statuses.every((button, index) => button === refs.statusButtons[index]),
      fullLoadingHits: window.__plFullLoadingHits,
      innerLoadingHits: window.__plInnerLoadingHits,
      loadingNow: Boolean(document.querySelector('#app .loading-state')),
      fullLoadingNow: [...document.querySelectorAll('#app .loading-state')].some(el => !el.closest('[data-products-list]')),
      cards: document.querySelectorAll('.product-card').length,
      emptyText: document.querySelector('.products-content .empty-state')?.innerText || '',
      archivedPressed: document.querySelector('.status-option[data-archived="1"]')?.getAttribute('aria-pressed') || '',
      activePill: document.querySelector('[data-category-pill][aria-pressed="true"]')?.dataset.categoryPill ?? null,
      toast: document.querySelector('#toast')?.textContent || ''
    };
  })()`);
  const baseCheck = (label, snap, { inputValue = '', focused = true } = {}) => {
    check(`${label}: 顶栏/搜索表单/底栏/工具栏/列表/pills/状态按钮节点引用全部不变`, snap.sameShell && snap.sameHeader && snap.sameNav && snap.sameForm && snap.sameInput && snap.sameToolbar && snap.sameList && snap.samePills && snap.samePillNodes && snap.sameStatusNodes, snap);
    check(`${label}: 无全页 loading 重建闪烁`, snap.fullLoadingHits === 0 && snap.fullLoadingNow === false && snap.loadingNow === false, { fullLoadingHits: snap.fullLoadingHits, fullLoadingNow: snap.fullLoadingNow, loadingNow: snap.loadingNow });
    if (inputValue !== undefined) check(`${label}: 搜索框值/焦点保持`, snap.inputValue === inputValue && (focused ? snap.inputFocused === true : true), { value: snap.inputValue, focused: snap.inputFocused });
    performanceMetrics.push({ label, kind: 'products-local-update', sameHeader: snap.sameHeader, sameInput: snap.sameInput, sameNav: snap.sameNav, sameList: snap.sameList, samePills: snap.samePills, fullLoadingHits: snap.fullLoadingHits, innerLoadingHits: snap.innerLoadingHits, cards: snap.cards });
  };

  await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
  await fill(page, '#search-form [name=query]', '针织');
  await submit(page, '#search-form');
  await page.waitFor("document.querySelectorAll('.product-card').length === 1 && document.querySelector('.product-name')?.textContent.includes('柔和针织衫') && !document.querySelector('.loading-state')", 15000);
  let snap = await snapshot();
  baseCheck('products-search', snap, { inputValue: '针织' });

  await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
  await fill(page, '#search-form [name=query]', '');
  await submit(page, '#search-form');
  await page.waitFor("document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.loading-state')", 15000);
  snap = await snapshot();
  baseCheck('products-search-clear', snap, { inputValue: '' });

  await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
  await click(page, `[data-category-pill="${seeded.catTop.id}"]`);
  await page.waitFor("document.querySelectorAll('.product-card').length === 2 && !document.querySelector('.loading-state')", 15000);
  snap = await snapshot();
  baseCheck('products-category-filter', snap, { inputValue: '' });
  eq('products-category-filter: 分类胶囊原节点 aria-pressed 局部更新', [snap.activePill, await page.evaluate(`document.querySelector('[data-category-pill="${seeded.catTop.id}"]')?.getAttribute('aria-pressed')`)], [seeded.catTop.id, 'true']);

  await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
  await click(page, '[data-category-pill=""]');
  await page.waitFor("document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.loading-state')", 15000);
  snap = await snapshot();
  baseCheck('products-category-all', snap, { inputValue: '' });

  await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
  await click(page, '.status-option[data-archived="1"]');
  await page.waitFor("document.querySelector('.status-option[data-archived=\"1\"]')?.getAttribute('aria-pressed') === 'true' && Boolean(document.querySelector('.products-content .empty-state')) && document.querySelector('.products-content .empty-state').innerText.includes('暂无下架款式') && !document.querySelector('.loading-state')", 15000);
  snap = await snapshot();
  baseCheck('products-archived-empty', snap, { inputValue: '' });
  eq('products-archived-empty: 状态按钮原节点局部切换', [snap.sameStatusNodes, snap.archivedPressed], [true, 'true']);

  await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
  await click(page, '.status-option[data-archived="0"]');
  await page.waitFor("document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.loading-state')", 15000);
  snap = await snapshot();
  baseCheck('products-archived-restore', snap, { inputValue: '' });

  await page.evaluate("document.querySelector('#search-form input[name=\"query\"]')?.focus()");
  await fill(page, '#search-form [name=query]', '不存在的款式');
  await submit(page, '#search-form');
  await page.waitFor("Boolean(document.querySelector('.products-content .empty-state')) && document.querySelector('.products-content .empty-state').innerText.includes('没有找到款式') && !document.querySelector('.loading-state')", 15000);
  snap = await snapshot();
  baseCheck('products-empty-filter', snap, { inputValue: '不存在的款式' });
  await click(page, '[data-action="clear-product-filter"]');
  await page.waitFor("document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.products-content .empty-state') && !document.querySelector('.loading-state')", 15000);
  snap = await snapshot();
  baseCheck('products-clear-filter', snap, { inputValue: '' });
  eq('products-clear-filter: 恢复全部/上架状态', [snap.cards, snap.archivedPressed, snap.activePill], [4, 'false', '']);

  // menu / edit drawer do not rebuild products chrome
  await click(page, `[data-product-menu="${seeded.p2.id}"]`);
  await page.waitFor("Boolean(document.querySelector('.sheet[data-sheet=\"product-menu\"]'))", 10000);
  await settle(page);
  snap = await snapshot();
  baseCheck('products-menu-open', snap, { inputValue: '', focused: false });
  await click(page, `[data-product-menu-edit="${seeded.p2.id}"]`);
  await page.waitFor("Boolean(document.querySelector('.sheet[data-sheet=\"product\"]')) && Boolean(document.querySelector('#product-form'))", 15000);
  await settle(page);
  snap = await snapshot();
  baseCheck('products-menu-edit-open', snap, { inputValue: '', focused: false });
  await closeSheet(page);
  snap = await snapshot();
  baseCheck('products-menu-edit-close', snap, { inputValue: '', focused: false });
  await click(page, `[data-product-menu="${seeded.p2.id}"]`);
  await page.waitFor("Boolean(document.querySelector('.sheet[data-sheet=\"product-menu\"]'))", 10000);
  await settle(page);
  await click(page, `[data-product-menu-status="${seeded.p2.id}"]`);
  await page.waitFor("Boolean(document.querySelector('#dialog-root [role=dialog]')) && document.querySelector('#dialog-title')?.textContent === '下架款式？'", 10000);
  await settle(page);
  snap = await snapshot();
  baseCheck('products-menu-status-confirm', snap, { inputValue: '', focused: false });
  await click(page, '#dialog-root [data-dialog-secondary]');
  await page.waitFor("!document.querySelector('#dialog-root [role=dialog]')", 10000);
  await settle(page);
  snap = await snapshot();
  baseCheck('products-menu-status-cancel', snap, { inputValue: '', focused: false });
  const p2After = await pageJson(page, `/api/mobile/products/${seeded.p2.id}`);
  const p2Product = p2After.data?.product || {};
  check('products-menu-status-cancel: 取消后服务端款式保持上架', p2After.status === 200 && p2Product.archived === false && p2Product.name === seeded.p2.name, { status: p2After.status, product: p2Product });
}

async function checkModuleDrawerNoFlicker(page) {
  setScreen('07-home-cooperation-drawer-390');
  await click(page, '[data-nav="home"]');
  await page.waitFor("document.querySelectorAll('[data-module-card]').length === 6 && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  await openModuleSheet(page, 'cooperation');
  await page.evaluate(`(() => {
    window.__moduleDrawerRef = document.querySelector('.sheet');
    window.__moduleDrawerAnims = [];
    window.__moduleDrawerHandler = event => { if (event.animationName !== 'spin') window.__moduleDrawerAnims.push(event.animationName); };
    document.addEventListener('animationstart', window.__moduleDrawerHandler, true);
  })()`);
  for (let index = 0; index < 5; index += 1) {
    await click(page, '[data-action="add-home-item"]');
    await page.waitFor(`document.querySelectorAll('.sheet [data-home-item]').length === ${3 + index}`, 5000);
  }
  await settle(page);
  const before = await page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet'); const body = sheet.querySelector('.sheet-body');
    const max = Math.max(0, body.scrollHeight - body.clientHeight);
    const first = document.querySelector('.sheet [data-home-item] .coop-title');
    first?.focus();
    body.scrollTop = Math.min(60, max);
    return { rows: document.querySelectorAll('.sheet [data-home-item]').length, max, top: body.scrollTop, sameSheet: sheet === window.__moduleDrawerRef, activeIsFirst: document.activeElement === first };
  })()`);
  check('module-drawer: 增行后内容区可滚动并设置 scrollTop', before.rows === 7 && before.max > 0 && before.top > 0 && before.sameSheet === true && before.activeIsFirst === true, before);
  await fill(page, '.sheet [data-home-item] .coop-title', '暂改标题');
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
  const readDrawer = () => page.evaluate(`(() => {
    const sheet = document.querySelector('.sheet'); const body = sheet?.querySelector('.sheet-body'); const input = sheet?.querySelector('.sheet [data-home-item] .coop-title'); const titles = [...(sheet?.querySelectorAll('.sheet [data-home-item] .coop-title') || [])]; const save = sheet?.querySelector('[data-action="save-module"]');
    return { sameSheet: Boolean(sheet) && sheet === window.__moduleDrawerRef, anims: [...window.__moduleDrawerAnims], top: body?.scrollTop ?? -1, firstValue: input?.value ?? null, activeIsFirst: Boolean(input) && document.activeElement === input, activeIsLast: titles.length > 0 && document.activeElement === titles[titles.length - 1], saveText: save?.textContent.trim() || '', saveDisabled: save ? save.disabled : null, conflict: Boolean(sheet?.querySelector('.conflict-panel')), rows: sheet?.querySelectorAll('[data-home-item]').length || 0, emptyTitles: titles.filter(item => !item.value.trim()).length };
  })()`);

  await click(page, '[data-action="add-home-item"]');
  await page.waitFor("document.querySelectorAll('.sheet [data-home-item]').length === 8", 5000);
  let state = await readDrawer();
  check('module-drawer: 添加行不重建 sheet/不重播动画/保留首行值并聚焦新行', state.sameSheet === true && state.anims.length === 0 && state.firstValue === '暂改标题' && state.rows === 8 && state.activeIsLast === true && state.top > 0, state);

  const removeBase = await page.evaluate(`(() => { const body = document.querySelector('.sheet-body'); const first = document.querySelector('.sheet [data-home-item] .coop-title'); first?.focus(); body.scrollTop = Math.min(60, Math.max(0, body.scrollHeight - body.clientHeight)); return { top: body.scrollTop, activeIsFirst: document.activeElement === first }; })()`);
  check('module-drawer: 删除前重新聚焦首行并设置 scrollTop', removeBase.activeIsFirst === true && removeBase.top > 0, removeBase);
  await page.evaluate("(() => { const rows = [...document.querySelectorAll('.sheet [data-home-item]')]; rows[rows.length - 1]?.querySelector('[data-remove-home-item]')?.click(); })()");
  await page.waitFor("document.querySelectorAll('.sheet [data-home-item]').length === 7", 5000);
  state = await readDrawer();
  check('module-drawer: 删除行不重建 sheet/不重播动画/保持 scrollTop、焦点与首行值', state.sameSheet === true && state.anims.length === 0 && state.top === removeBase.top && state.firstValue === '暂改标题' && state.activeIsFirst === true, state);

  await page.evaluate("document.querySelector('.sheet [data-home-item] .coop-title')?.focus()");
  addHold({ method: 'PUT', path: '/api/mobile/home/cooperation' });
  await click(page, '[data-action="save-module"]');
  const held = await waitForHeld(entry => entry.label === 'mobile' && entry.method === 'PUT' && entry.path === '/api/mobile/home/cooperation');
  await page.waitFor("document.querySelector('[data-action=\"save-module\"]')?.disabled === true && document.querySelector('[data-action=\"save-module\"]')?.textContent.includes('保存中')", 5000);
  state = await readDrawer();
  check('module-drawer: 保存开始仅局部忙碌态，不重建 sheet/不重播动画/保持 scrollTop 与输入', state.sameSheet === true && state.anims.length === 0 && state.top === removeBase.top && state.firstValue === '暂改标题' && state.activeIsFirst === true && state.saveDisabled === true && state.saveText === '保存中', state);
  await fulfillHeld(held, 409, { error: { code: 'business_source_changed', message: '资料已更新，请重试当前操作。' } });
  await page.waitFor("Boolean(document.querySelector('.sheet .conflict-panel')) && !document.querySelector('[data-action=\"save-module\"]')?.disabled", 10000);
  await settle(page);
  state = await readDrawer();
  check('module-drawer: 保存 409 冲突仅增量提示，不重建 sheet/不重播动画/保持 scrollTop、输入值与焦点', state.sameSheet === true && state.anims.length === 0 && state.top === removeBase.top && state.firstValue === '暂改标题' && state.activeIsFirst === true && state.conflict === true && state.saveDisabled === false && state.saveText === '保存修改' && state.rows === 7, state);
  performanceMetrics.push({ label: 'module-drawer', kind: 'drawer-no-replay', sheetSame: state.sameSheet, animationStarts: state.anims.length, scrollTop: state.top, scrollTopExpected: removeBase.top });

  await click(page, '[data-sheet-close]');
  await page.waitFor("Boolean(document.querySelector('#dialog-root [role=dialog]')) && document.querySelector('#dialog-title')?.textContent === '放弃未保存修改？'", 10000);
  await click(page, '#dialog-root [data-dialog-submit]');
  await page.waitFor("!document.querySelector('.sheet') && !document.querySelector('#dialog-root [role=dialog]')", 10000);
  await settle(page);
  const server = await pageJson(page, '/api/mobile/home');
  const coop = server.data?.home?.modules?.cooperation;
  check('module-drawer: 放弃修改后服务端合作须知保持 2 项原内容且开关仍关闭', server.status === 200 && coop && coop.enabled === false && Array.isArray(coop.items) && coop.items.length === 2 && coop.items[0].title === '起订量与打样' && coop.items[1].title === '交付与结算', coop);

  await page.evaluate(`(() => {
    window.__reopenDrawerAnims = [];
    window.__reopenDrawerHandler = event => { if (event.animationName !== 'spin') window.__reopenDrawerAnims.push(event.animationName); };
    document.addEventListener('animationstart', window.__reopenDrawerHandler, true);
  })()`);
  await click(page, '[data-module-card="cooperation"] .module-open');
  await page.waitFor("Boolean(document.querySelector('.sheet[data-sheet=\"module\"]'))", 10000);
  await page.waitFor("window.__reopenDrawerAnims.includes('sheet-up') && window.__reopenDrawerAnims.includes('mask-in')", 3000).catch(() => {});
  await settle(page);
  const reopened = await page.evaluate(`(() => { document.removeEventListener('animationstart', window.__reopenDrawerHandler, true); const counts = window.__reopenDrawerAnims.reduce((acc, name) => { acc[name] = (acc[name] || 0) + 1; return acc; }, {}); return { counts, newSheet: document.querySelector('.sheet') !== window.__moduleDrawerRef, rows: document.querySelectorAll('.sheet [data-home-item]').length }; })()`);
  check('module-drawer: 关闭后重新打开新 sheet 且入场动画只播放一次', reopened.newSheet === true && reopened.counts['sheet-up'] === 1 && reopened.counts['mask-in'] === 1 && reopened.rows === 2, reopened);
  await closeSheet(page);
  await page.evaluate(`document.removeEventListener('animationstart', window.__moduleDrawerHandler, true)`);
  performanceMetrics.push({ label: 'module-drawer-reopen', kind: 'drawer-reopen-animation', animationCounts: reopened.counts, newSheet: reopened.newSheet });
}

async function checkProductDrawerNoFlicker(page) {
  setScreen('09-product-edit-drawer-390');
  await click(page, '[data-nav="products"]');
  await page.waitFor("document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  await click(page, `[data-product-edit="${seeded.p1.id}"]`);
  await page.waitFor(`Boolean(document.querySelector('.sheet[data-sheet="product"]')) && document.querySelector('#product-form [data-bind="name"]')?.value === ${JSON.stringify(seeded.p1.name)}`, 15000);
  await settle(page);
  await page.evaluate(`(() => {
    window.__productDrawerRef = document.querySelector('.sheet');
    window.__productDrawerAnims = [];
    window.__productDrawerHandler = event => { if (event.animationName !== 'spin') window.__productDrawerAnims.push(event.animationName); };
    document.addEventListener('animationstart', window.__productDrawerHandler, true);
  })()`);
  const viewport = await page.evaluate('({ width: innerWidth, height: innerHeight })');
  const measureGeometry = () => page.evaluate(`(() => { const body = document.querySelector('.sheet-body'); const max = Math.max(0, body.scrollHeight - body.clientHeight); body.scrollTop = Math.min(60, max); const name = document.querySelector('#product-form [data-bind="name"]'); name?.focus(); return { max, scrollHeight: body.scrollHeight, clientHeight: body.clientHeight, top: body.scrollTop, name: name?.value || '', focused: document.activeElement === name }; })()`);
  let geometry = await measureGeometry();
  let adjusted = false;
  let viewportUsed = viewport.width + 'x' + viewport.height;
  if (geometry.max === 0) {
    await setViewport(page, viewport.width, 560, true);
    await settle(page);
    adjusted = true;
    viewportUsed = viewport.width + 'x560';
    geometry = await measureGeometry();
  }
  check(`product-drawer: 款式抽屉内容区可滚动并设置 scrollTop、聚焦名称（视口 ${viewportUsed}）`, geometry.max > 0 && geometry.top > 0 && geometry.focused === true && geometry.name === seeded.p1.name, geometry);
  const readProductDrawer = () => page.evaluate(`(() => {
    const sheet = document.querySelector('.sheet'); const body = sheet?.querySelector('.sheet-body'); const name = sheet?.querySelector('#product-form [data-bind="name"]'); const save = sheet?.querySelector('[data-action="save-product"]');
    return { sameSheet: Boolean(sheet) && sheet === window.__productDrawerRef, anims: [...window.__productDrawerAnims], top: body?.scrollTop ?? -1, nameValue: name?.value ?? null, activeIsName: document.activeElement === name, saveText: save?.textContent.trim() || '', saveDisabled: save ? save.disabled : null, errorHidden: sheet?.querySelector('.form-error')?.hidden ?? null, errorText: sheet?.querySelector('.form-error')?.textContent.trim() || '', catPressed: Object.fromEntries([...sheet.querySelectorAll('[data-product-category-choice]')].map(button => [button.dataset.productCategoryChoice, button.getAttribute('aria-pressed')])), hasTagsUi: sheet ? Boolean(sheet.querySelector('[data-tags-section], [data-product-tag], [data-action="new-tag"], [data-action="reload-tags"], .tag-chip')) : null, featuredChecked: sheet?.querySelector('[data-switch="featured"]')?.getAttribute('aria-checked') ?? null };
  })()`);
  let state = await readProductDrawer();
  check('product-drawer: 抽屉 DOM 无展示标签/新建标签/重载标签/旧标签胶囊', state.hasTagsUi === false, state);
  const tagsRequestCount = "window.__apiRequests.filter(r => { try { const p = new URL(r.url, location.origin).pathname; return p === '/api/mobile/tags' || p.startsWith('/api/mobile/tags/'); } catch { return false; } }).length";
  const tagsReqCount = await page.evaluate(tagsRequestCount);
  check('product-drawer: 运行期不请求 /tags', tagsReqCount === 0, tagsReqCount);

  await click(page, `[data-product-category-choice="${seeded.catDress.id}"]`);
  await page.waitFor(`document.querySelector('[data-product-category-choice="${seeded.catDress.id}"]')?.getAttribute('aria-pressed') === 'true'`, 5000);
  state = await readProductDrawer();
  check('product-drawer: 切换分类胶囊不重建 sheet/不重播动画/保持 scrollTop、名称值与焦点', state.sameSheet === true && state.anims.length === 0 && state.top === geometry.top && state.nameValue === seeded.p1.name && state.activeIsName === true && state.catPressed[seeded.catDress.id] === 'true' && state.catPressed[seeded.catTop.id] === 'false' && state.hasTagsUi === false, state);

  const featuredBefore = state.featuredChecked;
  await click(page, '[data-switch="featured"]');
  await page.waitFor(`document.querySelector('[data-switch="featured"]')?.getAttribute('aria-checked') === '${featuredBefore === 'true' ? 'false' : 'true'}'`, 5000);
  state = await readProductDrawer();
  check('product-drawer: 切换主打开关不重建 sheet/不重播动画/保持 scrollTop、名称值与焦点', state.sameSheet === true && state.anims.length === 0 && state.top === geometry.top && state.nameValue === seeded.p1.name && state.activeIsName === true, state);

  addHold({ method: 'PUT', path: '/api/mobile/products/' + seeded.p1.id });
  await click(page, '[data-action="save-product"]');
  const held = await waitForHeld(entry => entry.label === 'mobile' && entry.method === 'PUT' && entry.path === '/api/mobile/products/' + seeded.p1.id);
  await page.waitFor("document.querySelector('[data-action=\"save-product\"]')?.disabled === true && document.querySelector('[data-action=\"save-product\"]')?.textContent.includes('保存中')", 5000);
  state = await readProductDrawer();
  check('product-drawer: 保存开始仅局部忙碌态，不重建 sheet/不重播动画/保持 scrollTop、名称值与焦点', state.sameSheet === true && state.anims.length === 0 && state.top === geometry.top && state.nameValue === seeded.p1.name && state.activeIsName === true && state.saveDisabled === true && state.saveText === '保存中', state);
  await fulfillHeld(held, 400, { error: { code: 'local_test_failure', message: '保存失败，请重试。' } });
  await page.waitFor("Boolean(document.querySelector('.sheet .form-error:not([hidden])')) && (document.querySelector('.sheet .form-error')?.textContent || '').includes('保存失败，请重试。') && !document.querySelector('[data-action=\"save-product\"]')?.disabled", 10000);
  await settle(page);
  state = await readProductDrawer();
  check('product-drawer: 保存失败仅局部错误提示，不重建 sheet/不重播动画/保持 scrollTop、名称值与焦点', state.sameSheet === true && state.anims.length === 0 && state.top === geometry.top && state.nameValue === seeded.p1.name && state.activeIsName === true && state.errorHidden === false && state.errorText.includes('保存失败，请重试。') && state.saveDisabled === false && state.saveText === '保存修改', state);
  performanceMetrics.push({ label: 'product-drawer', kind: 'drawer-no-replay', sheetSame: state.sameSheet, animationStarts: state.anims.length, scrollTop: state.top, scrollTopExpected: geometry.top, viewportUsed });

  await click(page, '[data-sheet-close]');
  await page.waitFor("Boolean(document.querySelector('#dialog-root [role=dialog]')) && document.querySelector('#dialog-title')?.textContent === '放弃未保存修改？'", 10000);
  await click(page, '#dialog-root [data-dialog-submit]');
  await page.waitFor("!document.querySelector('.sheet') && !document.querySelector('#dialog-root [role=dialog]')", 10000);
  await settle(page);
  const serverProduct = await pageJson(page, `/api/mobile/products/${seeded.p1.id}`);
  const product = serverProduct.data?.product || {};
  check('product-drawer: 放弃修改后服务端款式保持原分类/标签/主打', serverProduct.status === 200 && product.categoryId === seeded.catTop.id && JSON.stringify((product.tagIds || []).slice().sort()) === JSON.stringify([seeded.tagA.id, seeded.tagC.id].sort()) && product.featured === true && product.name === seeded.p1.name, { status: serverProduct.status, product });

  await page.evaluate(`(() => { window.__productReopenAnims = []; window.__productReopenHandler = event => { if (event.animationName !== 'spin') window.__productReopenAnims.push(event.animationName); }; document.addEventListener('animationstart', window.__productReopenHandler, true); })()`);
  await click(page, `[data-product-edit="${seeded.p1.id}"]`);
  await page.waitFor("Boolean(document.querySelector('.sheet[data-sheet=\"product\"]'))", 10000);
  await page.waitFor("window.__productReopenAnims.includes('sheet-up') && window.__productReopenAnims.includes('mask-in')", 3000).catch(() => {});
  await settle(page);
  const reopened = await page.evaluate(`(() => { document.removeEventListener('animationstart', window.__productReopenHandler, true); const counts = window.__productReopenAnims.reduce((acc, name) => { acc[name] = (acc[name] || 0) + 1; return acc; }, {}); return { counts, newSheet: document.querySelector('.sheet') !== window.__productDrawerRef }; })()`);
  check('product-drawer: 关闭后重新打开新 sheet 且入场动画只播放一次', reopened.newSheet === true && reopened.counts['sheet-up'] === 1 && reopened.counts['mask-in'] === 1, reopened);
  await closeSheet(page);
  await page.evaluate(`document.removeEventListener('animationstart', window.__productDrawerHandler, true)`);
  if (adjusted) {
    await setViewport(page, viewport.width, viewport.height, true);
    await settle(page);
  }
  performanceMetrics.push({ label: 'product-drawer-reopen', kind: 'drawer-reopen-animation', animationCounts: reopened.counts, newSheet: reopened.newSheet });
}

async function checkShowcasePanelStability(page) {
  setScreen('15-card-showcase-drawer-390');
  const viewport = await page.evaluate('({ width: innerWidth, height: innerHeight })');
  const setup = await page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]');
    const tab = dialog?.querySelector('[data-showcase-column="new"]');
    if (!dialog || !tab) return { ok: false };
    window.__showcaseDialog = dialog;
    window.__showcaseTab = tab;
    tab.focus();
    const body = dialog.querySelector('.dialog-body');
    const max = Math.max(0, body.scrollHeight - body.clientHeight);
    body.scrollTop = Math.min(24, max);
    const summary = dialog.querySelector('[data-showcase-summary]');
    return { ok: true, max, top: body.scrollTop, summaryProducts: summary?.dataset.products || '', summaryText: summary?.textContent.trim() || '', rows: [...dialog.querySelectorAll('[data-showcase-product]')].map(row => row.dataset.showcaseProduct) };
  })()`);
  check('showcase-panel: 面板与 2 栏目/4 款行存在且初始摘要 4 款', setup.ok === true && setup.rows.length === 4 && setup.summaryProducts === '4' && setup.summaryText === '已选展示 4 款', setup);
  if (!setup.ok) return;
  let adjusted = false;
  if (setup.max === 0) {
    await setViewport(page, viewport.width, 560, true);
    await settle(page);
    adjusted = true;
    const remeasure = await page.evaluate(`(() => {
      const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]');
      const body = dialog?.querySelector('.dialog-body');
      const tab = dialog?.querySelector('[data-showcase-column="new"]');
      if (!body || !tab) return null;
      const max = Math.max(0, body.scrollHeight - body.clientHeight);
      body.scrollTop = Math.min(24, max);
      tab.focus();
      window.__showcaseDialog = dialog;
      window.__showcaseTab = tab;
      const summary = dialog.querySelector('[data-showcase-summary]');
      return { max, top: body.scrollTop, summaryProducts: summary?.dataset.products || '', summaryText: summary?.textContent.trim() || '' };
    })()`);
    setup.max = remeasure?.max || 0;
    setup.top = remeasure?.top ?? 0;
    setup.summaryProducts = remeasure?.summaryProducts || '';
    setup.summaryText = remeasure?.summaryText || '';
  }
  const viewportUsed = adjusted ? viewport.width + 'x560' : viewport.width + 'x' + viewport.height;
  check(`showcase-panel: 内容区可滚动并设置 scrollTop（视口 ${viewportUsed}）`, setup.max > 0 && setup.top > 0, setup);
  const before = { max: setup.max, top: setup.top, summaryProducts: setup.summaryProducts, summaryText: setup.summaryText };

  const readPanel = () => page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]');
    if (!dialog) return null;
    const body = dialog.querySelector('.dialog-body');
    const summary = dialog.querySelector('[data-showcase-summary]');
    const allBtn = dialog.querySelector('[data-showcase-all]');
    const visual = allBtn?.querySelector('.checkbox-visual');
    const parseRow = row => {
      const value = row.dataset.showcaseProduct || '';
      const index = value.indexOf(':');
      return { key: value, column: value.slice(0, index), id: value.slice(index + 1), checked: row.getAttribute('aria-checked'), state: row.querySelector('.showcase-row-state')?.textContent.trim() || '' };
    };
    const save = dialog.querySelector('[data-showcase-save]');
    const error = dialog.querySelector('[data-panel-error]');
    return {
      sameDialog: dialog === window.__showcaseDialog,
      focusOnTab: document.activeElement === window.__showcaseTab,
      activeColumn: [...dialog.querySelectorAll('[data-showcase-column]')].find(button => button.getAttribute('aria-selected') === 'true')?.dataset.showcaseColumn || '',
      columnTexts: Object.fromEntries([...dialog.querySelectorAll('[data-showcase-column]')].map(button => [button.dataset.showcaseColumn, button.textContent.trim()])),
      columnSelected: Object.fromEntries([...dialog.querySelectorAll('[data-showcase-column]')].map(button => [button.dataset.showcaseColumn, button.getAttribute('aria-selected')])),
      categoryPressed: [...dialog.querySelectorAll('[data-showcase-category]')].filter(button => button.getAttribute('aria-pressed') === 'true').map(button => button.dataset.showcaseCategory),
      allChecked: allBtn?.getAttribute('aria-checked') ?? null,
      allClasses: visual ? [...visual.classList] : [],
      allMixedLine: visual ? getComputedStyle(visual, '::after').content : '',
      rows: [...dialog.querySelectorAll('[data-showcase-product]')].map(parseRow),
      summaryProducts: summary?.dataset.products || '',
      summaryText: summary?.textContent.trim() || '',
      top: body?.scrollTop ?? -1,
      max: body ? Math.max(0, body.scrollHeight - body.clientHeight) : 0,
      errorHidden: error?.hidden ?? null,
      errorText: error?.textContent.trim() || '',
      saveDisabled: save?.disabled ?? null,
      saveText: save?.textContent.trim() || ''
    };
  })()`);

  // Save attempt 0 at initial all/all: 409 verifies all→[] payload and keeps dialog/focus/scroll intact.
  addHold({ method: 'PUT', path: '/api/mobile/card' });
  await click(page, '[data-showcase-save]');
  const heldAll = await waitForHeld(entry => entry.label === 'mobile' && entry.method === 'PUT' && entry.path === '/api/mobile/card');
  const busyAll = await readPanel();
  check('showcase-panel: 初始保存开始仅局部忙碌态（保存中/禁用），不重建 dialog', busyAll.sameDialog === true && busyAll.saveDisabled === true && busyAll.saveText === '保存中', busyAll);
  const allReq = await page.evaluate("(() => { const requests = window.__apiRequests.filter(r => r.method === 'PUT' && r.url.includes('/api/mobile/card')); return requests[requests.length - 1]?.body || null; })()");
  const expectedAllShowcase = { version: 2, columns: { new: { mode: 'all', productIds: [] }, hot: { mode: 'all', productIds: [] } } };
  check('showcase-panel: 初始保存请求体为 v2 且 all 栏目 productIds 规范化为空数组', JSON.stringify(allReq?.showcase) === JSON.stringify(expectedAllShowcase) && JSON.stringify(Object.keys(allReq || {})) === JSON.stringify(['showcase']), allReq);
  await fulfillHeld(heldAll, 409, { error: { code: 'business_source_changed', message: '对外展示保存失败，请重试。' } });
  await page.waitFor("Boolean(document.querySelector('#dialog-root [data-panel-error]:not([hidden])')) && (document.querySelector('#dialog-root [data-panel-error]')?.textContent || '').includes('对外展示保存失败，请重试。')", 10000);
  await settle(page);
  let state = await readPanel();
  check('showcase-panel: 保存 409 仅局部错误提示，不重建 dialog/保留摘要/焦点/scrollTop，可继续重试', state.sameDialog === true && state.focusOnTab === true && state.errorHidden === false && state.errorText.includes('对外展示保存失败，请重试。') && state.summaryProducts === '4' && state.summaryText === '已选展示 4 款' && state.columnTexts.new === '新款（4）' && state.columnTexts.hot === '热销（4）' && state.allChecked === 'true' && state.rows.length === 4 && state.rows.every(row => row.checked === 'true') && state.top === before.top && state.saveDisabled === false && state.saveText === '保存修改', state);

  // 1. Single toggle in new column converts all→selected and affects only new column.
  await click(page, `[data-showcase-product="new:${seeded.p1.id}"]`);
  await page.waitFor(`document.querySelector('[data-showcase-product="new:${seeded.p1.id}"]')?.getAttribute('aria-checked') === 'false'`, 5000);
  state = await readPanel();
  let row = state.rows.find(item => item.key === `new:${seeded.p1.id}`);
  check('showcase-panel: 取消单款局部更新行/全选半选/栏计数/摘要，不重建 dialog/保持焦点与 scrollTop', state.sameDialog === true && state.focusOnTab === true && state.activeColumn === 'new' && row?.checked === 'false' && row?.state === '未展示' && state.allChecked === 'mixed' && state.allClasses.includes('is-mixed') && !state.allClasses.includes('is-checked') && state.allMixedLine !== 'none' && state.allMixedLine !== 'normal' && state.columnTexts.new === '新款（3）' && state.columnTexts.hot === '热销（4）' && state.summaryProducts === '4' && state.summaryText === '已选展示 4 款' && state.top === before.top, state);
  // 2. Restore single row.
  await click(page, `[data-showcase-product="new:${seeded.p1.id}"]`);
  await page.waitFor(`document.querySelector('[data-showcase-product="new:${seeded.p1.id}"]')?.getAttribute('aria-checked') === 'true'`, 5000);
  state = await readPanel();
  row = state.rows.find(item => item.key === `new:${seeded.p1.id}`);
  check('showcase-panel: 恢复单款后行/全选/计数/摘要还原，dialog/焦点/scrollTop 保持', state.sameDialog === true && state.focusOnTab === true && row?.checked === 'true' && row?.state === '展示中' && state.allChecked === 'true' && state.allClasses.includes('is-checked') && !state.allClasses.includes('is-mixed') && state.columnTexts.new === '新款（4）' && state.columnTexts.hot === '热销（4）' && state.summaryProducts === '4' && state.summaryText === '已选展示 4 款' && state.top === before.top, state);
  // 3. All-checked → click all clears current filtered category (new becomes empty selected).
  await click(page, '[data-showcase-all]');
  await page.waitFor("document.querySelector('[data-showcase-all]')?.getAttribute('aria-checked') === 'false'", 5000);
  state = await readPanel();
  check('showcase-panel: 全选态点击清空当前分类全部款式（false），摘要按两栏并集仍 4 款', state.sameDialog === true && state.focusOnTab === true && state.allChecked === 'false' && !state.allClasses.includes('is-checked') && !state.allClasses.includes('is-mixed') && state.rows.length === 4 && state.rows.every(item => item.checked === 'false' && item.state === '未展示') && state.columnTexts.new === '新款（0）' && state.columnTexts.hot === '热销（4）' && state.summaryProducts === '4' && state.summaryText === '已选展示 4 款' && state.top === before.top, state);
  // 4. Unchecked → click all selects all current filtered category.
  await click(page, '[data-showcase-all]');
  await page.waitFor("document.querySelector('[data-showcase-all]')?.getAttribute('aria-checked') === 'true'", 5000);
  state = await readPanel();
  check('showcase-panel: 未选态点击重新全选当前分类全部款式（true），不重建 dialog', state.sameDialog === true && state.focusOnTab === true && state.allChecked === 'true' && state.allClasses.includes('is-checked') && state.rows.length === 4 && state.rows.every(item => item.checked === 'true' && item.state === '展示中') && state.columnTexts.new === '新款（4）' && state.summaryProducts === '4' && state.top === before.top, state);
  // 5. Category pill filters rows only, selection untouched.
  await click(page, `[data-showcase-category="${seeded.catTop.id}"]`);
  await page.waitFor(`document.querySelector('[data-showcase-category="${seeded.catTop.id}"]')?.getAttribute('aria-pressed') === 'true' && document.querySelectorAll('[data-showcase-product]').length === 2`, 5000);
  state = await readPanel();
  check('showcase-panel: 分类胶囊筛选仅显示当前分类 2 款且不改变选择/计数/摘要', state.sameDialog === true && state.focusOnTab === true && state.activeColumn === 'new' && JSON.stringify(state.categoryPressed) === JSON.stringify([seeded.catTop.id]) && JSON.stringify(state.rows.map(item => item.key).sort()) === JSON.stringify([`new:${seeded.p1.id}`, `new:${seeded.p2.id}`].sort()) && state.rows.every(item => item.checked === 'true' && item.state === '展示中') && state.allChecked === 'true' && state.columnTexts.new === '新款（4）' && state.summaryProducts === '4' && state.top === before.top, state);
  // 6. Single toggle within category → mixed.
  await click(page, `[data-showcase-product="new:${seeded.p1.id}"]`);
  await page.waitFor(`document.querySelector('[data-showcase-product="new:${seeded.p1.id}"]')?.getAttribute('aria-checked') === 'false'`, 5000);
  state = await readPanel();
  row = state.rows.find(item => item.key === `new:${seeded.p1.id}`);
  check('showcase-panel: 分类内取消单款后全选变半选（mixed），新款计数 3、两栏并集仍 4 款', state.sameDialog === true && state.focusOnTab === true && row?.checked === 'false' && row?.state === '未展示' && state.allChecked === 'mixed' && state.allClasses.includes('is-mixed') && !state.allClasses.includes('is-checked') && state.rows.filter(item => item.checked === 'true').length === 1 && state.columnTexts.new === '新款（3）' && state.columnTexts.hot === '热销（4）' && state.summaryProducts === '4' && state.top === before.top, state);
  // 7. Switch to hot column: independent selection/state.
  await click(page, '[data-showcase-column="hot"]');
  await page.waitFor("document.querySelector('[data-showcase-column=\"hot\"]')?.getAttribute('aria-selected') === 'true' && document.querySelectorAll('[data-showcase-product]').length === 2", 5000);
  state = await readPanel();
  check('showcase-panel: 切到热销栏目局部更新列表/分段样式，新款选择独立保留，不重建 dialog/保持焦点与 scrollTop', state.sameDialog === true && state.focusOnTab === true && state.activeColumn === 'hot' && state.columnSelected.new === 'false' && state.columnSelected.hot === 'true' && JSON.stringify(state.rows.map(item => item.key).sort()) === JSON.stringify([`hot:${seeded.p1.id}`, `hot:${seeded.p2.id}`].sort()) && state.rows.every(item => item.checked === 'true' && item.state === '展示中') && state.allChecked === 'true' && state.columnTexts.new === '新款（3）' && state.columnTexts.hot === '热销（4）' && state.summaryProducts === '4' && state.top === before.top, state);
  await click(page, `[data-showcase-product="hot:${seeded.p2.id}"]`);
  await page.waitFor(`document.querySelector('[data-showcase-product="hot:${seeded.p2.id}"]')?.getAttribute('aria-checked') === 'false'`, 5000);
  state = await readPanel();
  check('showcase-panel: 热销栏取消单款仅影响热销栏（新款保持 3 款），分类内全选变半选', state.sameDialog === true && state.focusOnTab === true && state.activeColumn === 'hot' && state.rows.find(item => item.key === `hot:${seeded.p2.id}`)?.checked === 'false' && state.rows.find(item => item.key === `hot:${seeded.p1.id}`)?.checked === 'true' && state.allChecked === 'mixed' && state.allClasses.includes('is-mixed') && state.columnTexts.new === '新款（3）' && state.columnTexts.hot === '热销（3）' && state.summaryProducts === '4' && state.top === before.top, state);
  await click(page, `[data-showcase-product="hot:${seeded.p1.id}"]`);
  await page.waitFor(`document.querySelector('[data-showcase-product="hot:${seeded.p1.id}"]')?.getAttribute('aria-checked') === 'false'`, 5000);
  state = await readPanel();
  check('showcase-panel: 热销栏取消至 2 款后两栏并集去重统计为 3 款且热销全选为 false', state.sameDialog === true && state.focusOnTab === true && state.activeColumn === 'hot' && state.rows.every(item => item.checked === 'false' && item.state === '未展示') && state.allChecked === 'false' && !state.allClasses.includes('is-checked') && !state.allClasses.includes('is-mixed') && state.columnTexts.new === '新款（3）' && state.columnTexts.hot === '热销（2）' && state.summaryProducts === '3' && state.summaryText === '已选展示 3 款' && state.top === before.top, state);
  // 8. Switch back to new: its own selection persists.
  await click(page, '[data-showcase-column="new"]');
  await page.waitFor("document.querySelector('[data-showcase-column=\"new\"]')?.getAttribute('aria-selected') === 'true' && document.querySelectorAll('[data-showcase-product]').length === 2", 5000);
  state = await readPanel();
  check('showcase-panel: 切回新款栏保持独立选择（p2 展示/p1 未展示，半选，计数 3）', state.sameDialog === true && state.focusOnTab === true && state.activeColumn === 'new' && state.rows.find(item => item.key === `new:${seeded.p2.id}`)?.checked === 'true' && state.rows.find(item => item.key === `new:${seeded.p1.id}`)?.checked === 'false' && state.allChecked === 'mixed' && state.columnTexts.new === '新款（3）' && state.columnTexts.hot === '热销（2）' && state.summaryProducts === '3' && state.top === before.top, state);
  // 9. Back to all categories: 4 rows, 3 checked in new, mixed.
  await click(page, '[data-showcase-category=""]');
  await page.waitFor("document.querySelector('[data-showcase-category=\"\"]')?.getAttribute('aria-pressed') === 'true' && document.querySelectorAll('[data-showcase-product]').length === 4", 5000);
  state = await readPanel();
  const allOrder = state.rows.map(item => item.id);
  check('showcase-panel: 切回全部分类显示 4 款，新款仅 p1 未展示其余 3 款展示且全选半选、并集 3 款', state.sameDialog === true && state.focusOnTab === true && state.activeColumn === 'new' && JSON.stringify(state.categoryPressed) === JSON.stringify(['']) && state.rows.length === 4 && state.rows.filter(item => item.checked === 'true').length === 3 && state.rows.find(item => item.id === seeded.p1.id)?.checked === 'false' && state.rows.find(item => item.id === seeded.p1.id)?.state === '未展示' && state.allChecked === 'mixed' && state.columnTexts.new === '新款（3）' && state.columnTexts.hot === '热销（2）' && state.summaryProducts === '3' && state.top === before.top, state);

  const expectedNewIds = allOrder.filter(id => id !== seeded.p1.id);
  const expectedHotIds = allOrder.filter(id => id === seeded.p3.id || id === seeded.p4.id);
  const expectedShowcase = { version: 2, columns: { new: { mode: 'selected', productIds: expectedNewIds }, hot: { mode: 'selected', productIds: expectedHotIds } } };

  // Save attempt 1 with modified selection: 409 keeps dialog/focus/scroll/selection, payload is v2 selected.
  addHold({ method: 'PUT', path: '/api/mobile/card' });
  await click(page, '[data-showcase-save]');
  const heldSelected = await waitForHeld(entry => entry.label === 'mobile' && entry.method === 'PUT' && entry.path === '/api/mobile/card');
  const busy = await readPanel();
  check('showcase-panel: 修改后保存开始仅局部忙碌态（保存中/禁用），不重建 dialog', busy.sameDialog === true && busy.saveDisabled === true && busy.saveText === '保存中', busy);
  const selectedReq = await page.evaluate("(() => { const requests = window.__apiRequests.filter(r => r.method === 'PUT' && r.url.includes('/api/mobile/card')); return requests[requests.length - 1]?.body || null; })()");
  check('showcase-panel: 保存请求体为 v2 两栏 selected（按展示顺序、去重、无多余键）', JSON.stringify(selectedReq?.showcase) === JSON.stringify(expectedShowcase) && JSON.stringify(Object.keys(selectedReq || {})) === JSON.stringify(['showcase']) && new Set(expectedShowcase.columns.new.productIds).size === expectedShowcase.columns.new.productIds.length && new Set(expectedShowcase.columns.hot.productIds).size === expectedShowcase.columns.hot.productIds.length, { actual: selectedReq, expected: expectedShowcase });
  await fulfillHeld(heldSelected, 409, { error: { code: 'business_source_changed', message: '对外展示保存失败，请重试。' } });
  await page.waitFor("Boolean(document.querySelector('#dialog-root [data-panel-error]:not([hidden])')) && (document.querySelector('#dialog-root [data-panel-error]')?.textContent || '').includes('对外展示保存失败，请重试。')", 10000);
  await settle(page);
  state = await readPanel();
  check('showcase-panel: 保存 409 保留 dialog/焦点/scrollTop/两栏选择与摘要并可重试', state.sameDialog === true && state.focusOnTab === true && state.errorHidden === false && state.errorText.includes('对外展示保存失败，请重试。') && state.summaryProducts === '3' && state.summaryText === '已选展示 3 款' && state.columnTexts.new === '新款（3）' && state.columnTexts.hot === '热销（2）' && state.allChecked === 'mixed' && state.rows.length === 4 && state.rows.find(item => item.id === seeded.p1.id)?.checked === 'false' && state.rows.filter(item => item.checked === 'true').length === 3 && state.top === before.top && state.saveDisabled === false && state.saveText === '保存修改', state);
  performanceMetrics.push({ label: 'showcase-panel', kind: 'panel-no-rebuild', dialogSame: state.sameDialog, scrollTop: state.top, scrollTopMax: before.max, animationStarts: 0, viewportUsed });

  // Retry save → success: closes dialog and updates card rule subtitle immediately.
  await click(page, '[data-showcase-save]');
  await page.waitFor("!document.querySelector('#dialog-root [role=dialog]') && document.querySelector('#toast')?.textContent.includes('对外展示设置已保存')", 15000);
  await settle(page);
  const rule = await page.evaluate("(() => { const row = document.querySelector('.card-rules [data-card-rule=\"showcase\"]'); return { dialogGone: !document.querySelector('#dialog-root [role=dialog]'), small: row?.querySelector('.rule-copy small')?.textContent.trim() || '', right: row?.querySelector('[data-rule-summary]')?.textContent.trim() || '' }; })()");
  eq('showcase-panel: 重试保存成功关闭抽屉并更新名片规则副标题为 2 个栏目 · 共展示 3 款', [rule.dialogGone, rule.small, rule.right], [true, '2 个栏目 · 共展示 3 款', '3 款']);
  const persisted = await pageJson(page, '/api/mobile/card');
  const savedShowcase = persisted.data?.showcase;
  check('showcase-panel: 服务端卡片保存 showcase v2 与请求一致', persisted.status === 200 && savedShowcase?.version === 2 && JSON.stringify(savedShowcase?.columns?.new) === JSON.stringify(expectedShowcase.columns.new) && JSON.stringify(savedShowcase?.columns?.hot) === JSON.stringify(expectedShowcase.columns.hot), { status: persisted.status, showcase: savedShowcase, expected: expectedShowcase });
  if (adjusted) {
    await setViewport(page, viewport.width, viewport.height, true);
    await settle(page);
  }
}

async function checkQuestionnairePanelStability(page) {
  setScreen('17-card-questionnaire-drawer-390');
  await page.waitFor("document.querySelectorAll('[data-questionnaire-row]').length === 3", 5000);
  const setup = await page.evaluate(`(() => {
    const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]');
    if (!dialog) return { ok: false };
    window.__qDialog = dialog;
    return { ok: true, labels: [...dialog.querySelectorAll('[data-q-label]')].map(input => input.value) };
  })()`);
  check('questionnaire-panel: 初始 3 个问题文案', setup.ok === true && JSON.stringify(setup.labels) === JSON.stringify(['您的称呼', '微信号', '采购渠道/店铺名']), setup);
  for (let index = 0; index < 3; index += 1) {
    await click(page, '[data-q-add]');
    await page.waitFor(`document.querySelectorAll('[data-questionnaire-row]').length === ${4 + index}`, 5000);
  }
  await settle(page);
  const qViewport = await page.evaluate('({ width: innerWidth, height: innerHeight })');
  let qAdjusted = false;
  const measureQ = () => page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const body = dialog.querySelector('.dialog-body');
    const max = Math.max(0, body.scrollHeight - body.clientHeight); body.scrollTop = Math.min(48, max);
    const input = dialog.querySelector('[data-q-label="1"]'); input?.focus();
    return { sameDialog: dialog === window.__qDialog, max, top: body.scrollTop, rows: dialog.querySelectorAll('[data-questionnaire-row]').length, value: input?.value || '', focused: document.activeElement === input, required2: dialog.querySelector('[data-q-required="2"]')?.getAttribute('aria-pressed') };
  })()`);
  let geometry = await measureQ();
  if (geometry.max === 0) {
    await page.call('Emulation.setDeviceMetricsOverride', { width: qViewport.width, height: 560, deviceScaleFactor: 1, mobile: true });
    await settle(page);
    qAdjusted = true;
    geometry = await measureQ();
  }
  const qViewportUsed = qAdjusted ? qViewport.width + 'x560' : qViewport.width + 'x' + qViewport.height;
  check(`questionnaire-panel: 添加至 6 项后内容区可滚动并设置 scrollTop/聚焦输入（视口 ${qViewportUsed}）`, geometry.sameDialog === true && geometry.rows === 6 && geometry.max > 0 && geometry.top > 0 && geometry.focused === true && geometry.value === '微信号' && geometry.required2 === 'true', geometry);

  await click(page, '[data-q-required="2"]');
  await page.waitFor("document.querySelector('[data-q-required=\"2\"]')?.getAttribute('aria-pressed') === 'false'", 5000);
  let state = await page.evaluate(`(() => { const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const body = dialog.querySelector('.dialog-body'); const input = dialog.querySelector('[data-q-label="1"]'); return { sameDialog: dialog === window.__qDialog, rows: dialog.querySelectorAll('[data-questionnaire-row]').length, top: body.scrollTop, value: input?.value, focused: document.activeElement === input, required2: dialog.querySelector('[data-q-required="2"]')?.getAttribute('aria-pressed'), requiredText2: dialog.querySelector('[data-q-required="2"]')?.textContent.trim() || '', errorHidden: dialog.querySelector('[data-panel-error]')?.hidden }; })()`);
  check('questionnaire-panel: 切换必填局部更新按钮，不重建 dialog/保持 scrollTop、输入值与焦点', state.sameDialog === true && state.rows === 6 && state.top === geometry.top && state.value === '微信号' && state.focused === true && state.required2 === 'false' && state.requiredText2 === '选填', state);
  await click(page, '[data-q-required="2"]');
  await page.waitFor("document.querySelector('[data-q-required=\"2\"]')?.getAttribute('aria-pressed') === 'true'", 5000);

  const reqMark = await page.evaluate('window.__apiRequests.length');
  await click(page, '[data-questionnaire-save]');
  await page.waitFor("Boolean(document.querySelector('#dialog-root [data-panel-error]:not([hidden])')) && (document.querySelector('#dialog-root [data-panel-error]')?.textContent || '').includes('请填写每个问题的文案。')", 5000);
  await settle(page);
  state = await page.evaluate(`(() => { const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); const body = dialog.querySelector('.dialog-body'); const input = dialog.querySelector('[data-q-label="1"]'); const error = dialog.querySelector('[data-panel-error]'); return { sameDialog: dialog === window.__qDialog, rows: dialog.querySelectorAll('[data-questionnaire-row]').length, top: body.scrollTop, value: input?.value, focused: document.activeElement === input, errorHidden: error?.hidden, errorText: error?.textContent.trim() || '', requestCount: window.__apiRequests.length }; })()`);
  check('questionnaire-panel: 保存校验失败仅局部错误提示，不重建 dialog/不改 scrollTop/保留输入焦点/不发请求', state.sameDialog === true && state.rows === 6 && state.top === geometry.top && state.value === '微信号' && state.focused === true && state.errorHidden === false && state.errorText.includes('请填写每个问题的文案。') && state.requestCount === reqMark, state);

  for (const index of [5, 4, 3]) {
    await click(page, `[data-q-delete="${index}"]`);
    await page.waitFor(`document.querySelectorAll('[data-questionnaire-row]').length === ${index}`, 5000);
  }
  await pending(80);
  state = await page.evaluate(`(() => { const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]'); return { sameDialog: dialog === window.__qDialog, rows: dialog.querySelectorAll('[data-questionnaire-row]').length, labels: [...dialog.querySelectorAll('[data-q-label]')].map(input => input.value), errorHidden: dialog.querySelector('[data-panel-error]')?.hidden }; })()`);
  check('questionnaire-panel: 删除新增行仅局部替换问题列表，不重建 dialog 且原问题恢复', state.sameDialog === true && state.rows === 3 && JSON.stringify(state.labels) === JSON.stringify(['您的称呼', '微信号', '采购渠道/店铺名']), state);
  if (qAdjusted) {
    await setViewport(page, qViewport.width, qViewport.height, true);
    await settle(page);
  }
  performanceMetrics.push({ label: 'questionnaire-panel', kind: 'panel-no-rebuild', dialogSame: state.sameDialog, scrollTop: geometry.top, scrollTopExpected: geometry.top, viewportUsed: qViewportUsed, animationStarts: 0 });
}

async function measurePreviewTrack(page, selector) {
  return page.evaluate(`(() => { ${DOM_HELPERS}
    const el = document.querySelector('#visitor-preview-root ' + ${JSON.stringify(selector)});
    if (!el) return { selector: ${JSON.stringify(selector)}, exists: false };
    const s = getComputedStyle(el); const r = rect(el);
    return { selector: ${JSON.stringify(selector)}, exists: true, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, maxScroll: Math.max(0, el.scrollWidth - el.clientWidth), overflowing: el.scrollWidth > el.clientWidth, overflowX: s.overflowX, overflowY: s.overflowY, touchAction: s.touchAction, webkitOverflowScrolling: s.getPropertyValue('-webkit-overflow-scrolling') || '', scrollbarWidth: s.scrollbarWidth, msOverflowStyle: s.msOverflowStyle, cursor: s.cursor, scrollLeft: el.scrollLeft, rect: r };
  })()`);
}

function assertPreviewTrack(label, metrics, { requireOverflow = true } = {}) {
  check(`${label}: 轨道存在${requireOverflow ? '且可横向溢出' : ''}`, metrics?.exists === true && (!requireOverflow || (metrics.overflowing === true && metrics.scrollWidth > metrics.clientWidth)), metrics);
  check(`${label}: overflow-x auto / overflow-y hidden`, metrics?.overflowX === 'auto' && metrics?.overflowY === 'hidden', { overflowX: metrics?.overflowX, overflowY: metrics?.overflowY });
  check(`${label}: touch-action 含 pan-x`, (metrics?.touchAction || '').includes('pan-x'), metrics?.touchAction);
  check(`${label}: scrollbar-width none`, metrics?.scrollbarWidth === 'none', metrics?.scrollbarWidth);
  check(`${label}: -webkit-overflow-scrolling 计算值实际记录`, metrics?.webkitOverflowScrolling === '' || metrics.webkitOverflowScrolling.includes('touch'), { webkitOverflowScrolling: metrics?.webkitOverflowScrolling });
  check(`${label}: cursor grab`, metrics?.cursor === 'grab', metrics?.cursor);
}

async function scrollPreviewTrack(page, selector, targetLeft) {
  return page.evaluate(`(() => {
    const el = document.querySelector('#visitor-preview-root ' + ${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const maxLeft = Math.max(0, el.scrollWidth - el.clientWidth);
    const wanted = ${JSON.stringify(String(targetLeft))} === 'max' ? maxLeft : ${Number.isFinite(Number(targetLeft)) ? Number(targetLeft) : 'maxLeft'};
    el.scrollLeft = wanted;
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => { const value = el.scrollLeft; el.scrollLeft = 0; requestAnimationFrame(() => resolve({ wanted, set: value, reset: el.scrollLeft, max: maxLeft })); })));
  })()`);
}

async function dragPreviewTrack(page, selector, innerSelector, dx) {
  const point = await page.evaluate(`(() => { ${DOM_HELPERS}
    const el = document.querySelector('#visitor-preview-root ' + ${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    el.scrollLeft = 0;
    const target = el.querySelector(${JSON.stringify(innerSelector)}) || el;
    const r = rect(target);
    return { x: Math.min(r.right - 12, innerWidth - 20), y: Math.min(Math.max(r.top + Math.min(r.height / 2, 90), 70), innerHeight - 60), before: el.scrollLeft, max: Math.max(0, el.scrollWidth - el.clientWidth), targetRect: r };
  })()`);
  if (!point) return null;
  await pending(120);
  const fresh = await page.evaluate(`(() => { ${DOM_HELPERS}
    const el = document.querySelector('#visitor-preview-root ' + ${JSON.stringify(selector)});
    const target = el.querySelector(${JSON.stringify(innerSelector)}) || el;
    const r = rect(target);
    return { x: Math.min(r.right - 12, innerWidth - 20), y: Math.min(Math.max(r.top + Math.min(r.height / 2, 90), 70), innerHeight - 60), before: el.scrollLeft, max: Math.max(0, el.scrollWidth - el.clientWidth) };
  })()`);
  const steps = 8;
  await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fresh.x, y: fresh.y });
  await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: fresh.x, y: fresh.y, button: 'left', clickCount: 1, buttons: 1 });
  let duringMax = 0;
  for (let index = 1; index <= steps; index += 1) {
    await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fresh.x + (dx * index) / steps, y: fresh.y, button: 'left', buttons: 1 });
    await pending(18);
    const value = await page.evaluate(`document.querySelector('#visitor-preview-root ' + ${JSON.stringify(selector)})?.scrollLeft || 0`);
    if (value > duringMax) duringMax = value;
  }
  const held = await page.evaluate(`(() => { const el = document.querySelector('#visitor-preview-root ' + ${JSON.stringify(selector)}); return { scrollLeft: el?.scrollLeft || 0, draggingClass: el?.classList.contains('is-dragging') || false }; })()`);
  await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: fresh.x + dx, y: fresh.y, button: 'left', clickCount: 1, buttons: 0 });
  await pending(180);
  const after = await page.evaluate(`(() => { const el = document.querySelector('#visitor-preview-root ' + ${JSON.stringify(selector)}); return { scrollLeft: el?.scrollLeft || 0, draggingClass: el?.classList.contains('is-dragging') || false }; })()`);
  return { selector, before: fresh.before, max: fresh.max, duringMax, held, after };
}

async function swipePreviewTrack(page, selector, targetSelector, dx) {
  const point = await page.evaluate(`(() => { ${DOM_HELPERS}
    const el = document.querySelector('#visitor-preview-root ' + ${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollLeft = 0;
    const target = el.querySelector(${JSON.stringify(targetSelector)}) || el;
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = rect(target);
    return { x: (r.left + r.right) / 2, y: Math.min(Math.max((r.top + r.bottom) / 2, 80), innerHeight - 70), before: el.scrollLeft, max: Math.max(0, el.scrollWidth - el.clientWidth), targetRect: r };
  })()`);
  if (!point) return null;
  await pending(120);
  const fresh = await page.evaluate(`(() => { ${DOM_HELPERS}
    const el = document.querySelector('#visitor-preview-root ' + ${JSON.stringify(selector)});
    const target = el.querySelector(${JSON.stringify(targetSelector)}) || el;
    const r = rect(target);
    return { x: (r.left + r.right) / 2, y: Math.min(Math.max((r.top + r.bottom) / 2, 80), innerHeight - 70), before: el.scrollLeft, max: Math.max(0, el.scrollWidth - el.clientWidth), width: innerWidth };
  })()`);
  const steps = 8;
  const startX = Math.min(fresh.width - 28, Math.max(28, fresh.x - dx / 2));
  const endX = Math.min(fresh.width - 28, Math.max(28, startX + dx));
  const y = fresh.y;
  await page.call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const touch = (type, points) => page.call('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [{ x: startX, y, id: 1 }]);
  for (let index = 1; index <= steps; index += 1) {
    await touch('touchMove', [{ x: startX + ((endX - startX) * index) / steps, y, id: 1 }]);
    await pending(18);
  }
  await touch('touchEnd', []);
  await pending(900);
  const after = await page.evaluate(`(() => { const el = document.querySelector('#visitor-preview-root ' + ${JSON.stringify(selector)}); return { scrollLeft: el?.scrollLeft || 0, detailVisible: Boolean(document.querySelector('#visitor-preview-root .vp-detail')) }; })()`);
  await page.call('Emulation.setTouchEmulationEnabled', { enabled: false });
  return { selector, before: fresh.before, max: fresh.max, after: after.scrollLeft, detailVisible: after.detailVisible, startX, endX, y };
}

async function previewPointAt(page, selector) {
  return page.evaluate(`(() => { ${DOM_HELPERS}
    const el = document.querySelector('#visitor-preview-root ' + ${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = rect(el);
    return { x: (r.left + r.right) / 2, y: Math.min(Math.max((r.top + r.bottom) / 2, 70), innerHeight - 60), rect: r };
  })()`);
}

async function checkVisitorPreviewHorizontalScroll(page) {
  setScreen('01-home-390');
  const css = await page.evaluate("fetch('/m/visitor-preview.css', { cache: 'no-store' }).then(r => r.text())");
  check('preview-horizontal: CSS 源含 touch 滚动、隐藏滚动条与拖拽样式', css.includes('-webkit-overflow-scrolling:touch') && css.includes('scrollbar-width:none') && /\.vp-gallery::-webkit-scrollbar[^{]*\{[^}]*display:none/.test(css) && css.includes('.vp-featured-strip.is-dragging') && css.includes('scroll-snap-type:none'), { hasTouch: css.includes('-webkit-overflow-scrolling:touch'), hasScrollbarHide: css.includes('scrollbar-width:none'), hasDragging: css.includes('.vp-featured-strip.is-dragging') });

  await click(page, '[data-home-toggle="featured"]');
  await page.waitFor("document.querySelector('[data-home-toggle=\"featured\"]')?.getAttribute('aria-checked') === 'true' && !document.querySelector('[data-home-toggle=\"featured\"]')?.disabled", 10000);
  await settle(page);
  await click(page, '[data-preview-screen="home"]');
  await page.waitFor("Boolean(document.querySelector('#visitor-preview-root .visitor-preview .vp-hero')) && Boolean(document.querySelector('#visitor-preview-root .vp-featured-strip')) && Boolean(document.querySelector('#visitor-preview-root .vp-category-strip')) && !document.querySelector('#visitor-preview-root .vp-status')", 15000);
  await settle(page);

  const featured = await measurePreviewTrack(page, '.vp-featured-strip');
  horizontalMetrics.push({ track: '.vp-featured-strip', context: 'preview-home', ...featured });
  assertPreviewTrack('preview-horizontal-featured', featured);
  const category = await measurePreviewTrack(page, '.vp-category-strip');
  horizontalMetrics.push({ track: '.vp-category-strip', context: 'preview-home', ...category });
  assertPreviewTrack('preview-horizontal-category', category);

  const featuredSet = await scrollPreviewTrack(page, '.vp-featured-strip', 'max');
  horizontalMetrics.push({ track: '.vp-featured-strip', context: 'preview-scrollLeft-set', ...featuredSet });
  const categorySet = await scrollPreviewTrack(page, '.vp-category-strip', 'max');
  horizontalMetrics.push({ track: '.vp-category-strip', context: 'preview-scrollLeft-set', ...categorySet });
  check('preview-horizontal: 设置 scrollLeft 到末端可滚动且可归零', featuredSet && categorySet && featuredSet.set > 0 && featuredSet.reset === 0 && categorySet.set > 0 && categorySet.reset === 0, { featuredSet, categorySet });

  const featuredDrag = await dragPreviewTrack(page, '.vp-featured-strip', '.vp-outline', -260);
  horizontalMetrics.push({ track: '.vp-featured-strip', context: 'preview-mouse-drag', ...featuredDrag });
  check('preview-horizontal-featured: 鼠标按住左拖使 scrollLeft 增大且拖拽中加 is-dragging', featuredDrag && featuredDrag.duringMax > featuredDrag.before && featuredDrag.held.draggingClass === true, featuredDrag);
  check('preview-featured: 主打卡片图片不嵌套横向画廊滚动容器', await page.evaluate("document.querySelector('#visitor-preview-root .vp-featured-strip .vp-gallery') === null && Boolean(document.querySelector('#visitor-preview-root .vp-featured-strip .vp-slide'))"), await page.evaluate("(() => ({ featuredItems: document.querySelectorAll('#visitor-preview-root .vp-featured-item').length, nestedGalleries: document.querySelectorAll('#visitor-preview-root .vp-featured-strip .vp-gallery').length }))()"));
  const featuredTouch = await swipePreviewTrack(page, '.vp-featured-strip', '.vp-featured-item .vp-slide', -220);
  horizontalMetrics.push({ track: '.vp-featured-strip', context: 'preview-touch-swipe', ...featuredTouch });
  check('preview-horizontal-featured: 触摸左滑主打图片使 scrollLeft 增大且不误触详情', featuredTouch && featuredTouch.max > 0 && featuredTouch.after > featuredTouch.before && featuredTouch.detailVisible === false, featuredTouch);
  await page.evaluate("document.querySelector('#visitor-preview-root .vp-featured-strip').scrollLeft = 0");
  check('preview-horizontal-featured: 拖拽不误触详情', await page.evaluate("!document.querySelector('#visitor-preview-root .vp-detail') && Boolean(document.querySelector('#visitor-preview-root .vp-featured-strip'))"), true);
  const featuredButton = await previewPointAt(page, '.vp-featured-strip .vp-outline');
  await clickAt(page, featuredButton.x, featuredButton.y);
  await page.waitFor("Boolean(document.querySelector('#visitor-preview-root .vp-detail'))", 10000);
  await settle(page);
  check('preview-horizontal-featured: 非拖拽点击查看详情正常', await page.evaluate("Boolean(document.querySelector('#visitor-preview-root .vp-detail .vp-detail-copy h2'))"), true);
  await click(page, '#visitor-preview-root [data-vp-back]');
  await page.waitFor("Boolean(document.querySelector('#visitor-preview-root .vp-featured-strip')) && !document.querySelector('#visitor-preview-root .vp-detail')", 10000);
  await settle(page);

  const categoryDrag = await dragPreviewTrack(page, '.vp-category-strip', '.vp-category-card', -150);
  horizontalMetrics.push({ track: '.vp-category-strip', context: 'preview-mouse-drag', ...categoryDrag });
  check('preview-horizontal-category: 鼠标按住左拖使 scrollLeft 增大且拖拽中加 is-dragging', categoryDrag && categoryDrag.duringMax > categoryDrag.before && categoryDrag.held.draggingClass === true, categoryDrag);
  const categoryTouch = await swipePreviewTrack(page, '.vp-category-strip', '.vp-category-card', -160);
  horizontalMetrics.push({ track: '.vp-category-strip', context: 'preview-touch-swipe', ...categoryTouch });
  check('preview-horizontal-category: 触摸左滑分类卡片使 scrollLeft 增大且不误触详情', categoryTouch && categoryTouch.max > 0 && categoryTouch.after > categoryTouch.before && categoryTouch.detailVisible === false, categoryTouch);
  await page.evaluate("document.querySelector('#visitor-preview-root .vp-category-strip').scrollLeft = 0");
  check('preview-horizontal-category: 拖拽不误触详情/分类切换', await page.evaluate("!document.querySelector('#visitor-preview-root .vp-detail') && !document.querySelector('#visitor-preview-root .vp-products') && Boolean(document.querySelector('#visitor-preview-root .vp-category-strip'))"), true);
  const categoryCard = await previewPointAt(page, '.vp-category-strip .vp-category-card');
  await clickAt(page, categoryCard.x, categoryCard.y);
  await page.waitFor("Boolean(document.querySelector('#visitor-preview-root .vp-detail'))", 10000);
  await settle(page);
  check('preview-horizontal-category: 非拖拽点击分类进入详情正常', await page.evaluate("Boolean(document.querySelector('#visitor-preview-root .vp-detail .vp-detail-copy h2'))"), true);
  await click(page, '#visitor-preview-root [data-vp-back]');
  await page.waitFor("Boolean(document.querySelector('#visitor-preview-root .vp-category-strip')) && !document.querySelector('#visitor-preview-root .vp-detail')", 10000);
  await settle(page);

  const wheelPoint = await previewPointAt(page, '.vp-category-strip');
  await page.evaluate("document.querySelector('#visitor-preview-root .vp-scroll').scrollTop = 0");
  await pending(80);
  const wheelBefore = await page.evaluate(`(() => { const scroll = document.querySelector('#visitor-preview-root .vp-scroll'); const track = document.querySelector('#visitor-preview-root .vp-category-strip'); return { scrollTop: scroll.scrollTop, scrollLeft: track.scrollLeft }; })()`);
  await page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: wheelPoint.x, y: wheelPoint.y, deltaX: 0, deltaY: 180 });
  await pending(180);
  const wheelVertical = await page.evaluate(`(() => { const scroll = document.querySelector('#visitor-preview-root .vp-scroll'); const track = document.querySelector('#visitor-preview-root .vp-category-strip'); return { scrollTop: scroll.scrollTop, scrollLeft: track.scrollLeft }; })()`);
  check('preview-horizontal: 普通竖向滚轮不被劫持（.vp-scroll 正常纵向滚动）', wheelVertical.scrollTop > wheelBefore.scrollTop, { before: wheelBefore, after: wheelVertical });
  const wheelPoint2 = await previewPointAt(page, '.vp-category-strip');
  await page.evaluate("document.querySelector('#visitor-preview-root .vp-category-strip').scrollLeft = 0");
  await pending(60);
  const horizontalBefore = await page.evaluate("document.querySelector('#visitor-preview-root .vp-category-strip').scrollLeft");
  await page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: wheelPoint2.x, y: wheelPoint2.y, deltaX: 120, deltaY: 0 });
  await pending(160);
  const horizontalAfter = await page.evaluate("document.querySelector('#visitor-preview-root .vp-category-strip').scrollLeft");
  check('preview-horizontal: 原生横向 deltaX 滚轮驱动轨道 scrollLeft', horizontalAfter > horizontalBefore, { before: horizontalBefore, after: horizontalAfter });
  horizontalMetrics.push({ track: '.vp-category-strip', context: 'preview-wheel', verticalScrollTopBefore: wheelBefore.scrollTop, verticalScrollTopAfter: wheelVertical.scrollTop, horizontalScrollLeftBefore: horizontalBefore, horizontalScrollLeftAfter: horizontalAfter });

  await click(page, '#visitor-preview-root [data-vp-close]');
  await page.waitFor("document.querySelector('#visitor-preview-root').children.length === 0 && !document.querySelector('#app').inert", 10000);
  await settle(page);

  await click(page, '[data-nav="products"]');
  await page.waitFor("document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  const previewCardRequestCount = "window.__apiResponses.filter(r => r.method === 'GET' && (() => { try { return new URL(r.url, location.origin).pathname === '/api/mobile/card'; } catch { return false; } })()).length";
  const previewCardBefore = await page.evaluate(previewCardRequestCount);
  await click(page, '[data-preview-screen="products"]');
  await page.waitFor("Boolean(document.querySelector('#visitor-preview-root .vp-products')) && Boolean(document.querySelector('#visitor-preview-root .vp-filters')) && !document.querySelector('#visitor-preview-root .vp-status')", 15000);
  await settle(page);
  const filtersInfo = await page.evaluate(`(() => {
    const root = document.querySelector('#visitor-preview-root');
    const columns = [...root.querySelectorAll('[data-vp-column]')].map(button => ({ id: button.dataset.vpColumn, text: button.textContent.trim(), pressed: button.getAttribute('aria-pressed') }));
    const products = [...root.querySelectorAll('[data-vp-product]')].map(button => button.dataset.vpProduct);
    return { columns, products, hasOldCategory: Boolean(root.querySelector('[data-vp-category]')), hasOldTag: Boolean(root.querySelector('[data-vp-tag]')) };
  })()`);
  const previewCardAfter = await page.evaluate(previewCardRequestCount);
  eq('preview-products: 2 个展示栏目 tab（新款/热销）替代旧分类筛选', filtersInfo.columns, [{ id: 'new', text: '新款', pressed: 'true' }, { id: 'hot', text: '热销', pressed: 'false' }]);
  check('preview-products: 默认展示 new 栏目全部 4 款且无旧分类/标签筛选', filtersInfo.hasOldCategory === false && filtersInfo.hasOldTag === false && filtersInfo.products.length === 4, filtersInfo);
  eq('preview-products: 打开访客预览 products 并行读取 /card', previewCardAfter - previewCardBefore, 1);
  const filters = await measurePreviewTrack(page, '.vp-filters');
  horizontalMetrics.push({ track: '.vp-filters', context: 'preview-products', ...filters });
  assertPreviewTrack('preview-horizontal-filters', filters, { requireOverflow: false });
  await click(page, '#visitor-preview-root [data-vp-column="hot"]');
  await page.waitFor("document.querySelector('#visitor-preview-root [data-vp-column=\"hot\"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('#visitor-preview-root [data-vp-column=\"new\"]')?.getAttribute('aria-pressed') === 'false' && document.querySelectorAll('#visitor-preview-root [data-vp-product]').length === 4", 10000);
  const hotColumn = await page.evaluate("(() => { const root = document.querySelector('#visitor-preview-root'); return { focused: document.activeElement?.dataset?.vpColumn || '', hasOldCategory: Boolean(root.querySelector('[data-vp-category]')), products: [...root.querySelectorAll('[data-vp-product]')].map(button => button.dataset.vpProduct) }; })()");
  check('preview-products: 切换热销栏目重绘并保持栏目焦点，无旧分类筛选', hotColumn.focused === 'hot' && hotColumn.hasOldCategory === false && hotColumn.products.length === 4, hotColumn);
  await click(page, `#visitor-preview-root [data-vp-product="${seeded.p1.id}"]`);
  await page.waitFor("Boolean(document.querySelector('#visitor-preview-root .vp-detail')) && Boolean(document.querySelector('#visitor-preview-root .vp-gallery'))", 10000);
  await settle(page);
  check('preview-products: 预览详情无旧标签区块', await page.evaluate("!document.querySelector('#visitor-preview-root .detail-tags') && !document.querySelector('#visitor-preview-root [data-vp-tag]')"), true);
  const gallery = await measurePreviewTrack(page, '.vp-gallery');
  horizontalMetrics.push({ track: '.vp-gallery', context: 'preview-detail', ...gallery });
  assertPreviewTrack('preview-horizontal-gallery', gallery);
  const galleryDrag = await dragPreviewTrack(page, '.vp-gallery', '.vp-slide', -300);
  horizontalMetrics.push({ track: '.vp-gallery', context: 'preview-mouse-drag', ...galleryDrag });
  check('preview-horizontal-gallery: 鼠标拖拽使 scrollLeft 增大', galleryDrag && galleryDrag.duringMax > galleryDrag.before && galleryDrag.held.draggingClass === true, galleryDrag);
  await click(page, '#visitor-preview-root [data-vp-back]');
  await page.waitFor("Boolean(document.querySelector('#visitor-preview-root .vp-products')) && !document.querySelector('#visitor-preview-root .vp-detail')", 10000);
  await click(page, '#visitor-preview-root [data-vp-close]');
  await page.waitFor("document.querySelector('#visitor-preview-root').children.length === 0 && !document.querySelector('#app').inert", 10000);
  await settle(page);

  await click(page, '[data-nav="home"]');
  await page.waitFor("document.querySelectorAll('[data-module-card]').length === 6 && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  await click(page, '[data-home-toggle="featured"]');
  await page.waitFor("document.querySelector('[data-home-toggle=\"featured\"]')?.getAttribute('aria-checked') === 'false' && !document.querySelector('[data-home-toggle=\"featured\"]')?.disabled && document.querySelector('#toast')?.textContent.includes('已隐藏')", 10000);
  await settle(page);
}

/* ---------- Contact screen ---------- */
async function checkContactScreen(page, label = '12-contact-390') {
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const q = sel => document.querySelector(sel);
    const header = q('.app-header');
    const heading = header?.querySelector('.merchant-name');
    const pill = q('.preview-pill');
    const card = q('[data-contact-preview]');
    const qrBox = card?.querySelector('.contact-qr-box');
    const qrImg = card?.querySelector('.contact-qr-img');
    const brand = card?.querySelector('.contact-brand h2');
    const english = card?.querySelector('.contact-black-en');
    const person = card?.querySelector('.contact-contact-person');
    const phone = card?.querySelector('.contact-phone');
    const address = card?.querySelector('.contact-address');
    const actions = card?.querySelector('.contact-card-actions');
    const call = card?.querySelector('a.contact-action[href^="tel:"]');
    const copy = card?.querySelector('[data-action="contact-copy-wechat"]');
    const dividerEl = card?.querySelector('.contact-action-divider');
    const entry = q('.contact-edit-entry');
    const rulesEl = q('.contact-rules');
    const rules = [...document.querySelectorAll('.contact-rules > .card-rule')].map(el => {
      const before = getComputedStyle(el, '::before');
      return {
        tag: el.tagName, rule: el.dataset.cardRule || '', rect: rect(el), style: style(el),
        strong: el.querySelector('.rule-copy strong')?.textContent.trim() || '',
        small: el.querySelector('.rule-copy small')?.textContent.trim() || '',
        hasSmall: Boolean(el.querySelector('.rule-copy small')),
        icon: el.querySelector('.entry-icon img')?.getAttribute('src') || '',
        hasEntryIcon: Boolean(el.querySelector('.entry-icon')),
        rightText: el.querySelector('.rule-right')?.innerText.trim() || '',
        chevron: el.querySelector('.rule-right img')?.getAttribute('src') || '',
        hasChevron: Boolean(el.querySelector('.rule-right img')),
        dividerHeight: before.height, dividerBg: before.backgroundColor
      };
    });
    return {
      viewportWidth: innerWidth, viewportCenterX: innerWidth / 2, bodyBg: getComputedStyle(document.body).backgroundColor,
      header: header ? { height: rect(header).height, hasPageTitle: Boolean(header.querySelector('.page-title')), headingText: heading?.textContent.trim() || '', headingRect: rect(heading), headingStyle: style(heading), headingRange: textCenter(heading) } : null,
      pill: pill ? { exists: true, screen: pill.dataset.previewScreen, text: pill.innerText.trim(), icon: pill.querySelector('img')?.getAttribute('src') || '', rect: rect(pill) } : { exists: false },
      card: card ? { rect: rect(card), style: style(card) } : null,
      brand: brand ? { text: brand.textContent, style: style(brand) } : null,
      english: english ? { text: english.textContent, style: style(english) } : null,
      qrBox: qrBox ? { rect: rect(qrBox), style: style(qrBox), hasImg: Boolean(qrImg), imgLoaded: Boolean(qrImg && qrImg.complete && qrImg.naturalWidth > 0), imgSrc: qrImg?.getAttribute('src') || '' } : null,
      person: person ? { text: person.textContent, style: style(person) } : null,
      phone: phone ? { text: phone.textContent, style: style(phone) } : null,
      phoneEmpty: card?.querySelector('.contact-phone-empty')?.textContent || '',
      address: address ? { text: address.textContent, style: style(address), icon: address.querySelector('img')?.getAttribute('src') || '' } : null,
      actions: actions ? { style: style(actions) } : null,
      call: call ? { href: call.getAttribute('href'), text: call.textContent.trim(), icon: call.querySelector('img')?.getAttribute('src') || '', rect: rect(call) } : null,
      copy: copy ? { action: copy.dataset.action, text: copy.textContent.trim(), icon: copy.querySelector('img')?.getAttribute('src') || '', rect: rect(copy) } : null,
      divider: dividerEl ? { rect: rect(dividerEl), style: style(dividerEl) } : null,
      entry: entry ? { action: entry.dataset.action, rect: rect(entry), style: style(entry), strong: entry.querySelector('strong')?.textContent, small: entry.querySelector('small')?.textContent || '', hasSmall: Boolean(entry.querySelector('small')), icons: [...entry.querySelectorAll('img')].map(img => img.getAttribute('src')) } : null,
      rules, rulesStyle: rulesEl ? style(rulesEl) : null, rulesRect: rulesEl ? rect(rulesEl) : null, rulesText: rulesEl?.innerText || '',
      showcaseRules: document.querySelectorAll('#app [data-card-rule="showcase"]').length,
      hasInlineForm: Boolean(q('#contact-form')) || document.querySelectorAll('#app [data-bind]').length > 0,
      oldBlack: /rgb\(24, 24, 27\)/.test(getComputedStyle(card || document.body).backgroundColor),
      navActive: q('.bottom-nav [aria-current="page"]')?.dataset.nav || ''
    };
  })()`);
  eq(`${label}: 页面底色 #F6F7F8`, info.bodyBg, 'rgb(246, 247, 248)');
  check(`${label}: 顶栏高 60px`, Math.abs(info.header?.height - 60) <= 1, info.header?.height);
  check(`${label}: 顶栏无「联系」页面大标题`, info.header?.hasPageTitle === false && !/^联系\s/.test((info.header?.headingText || '') + ' '), info.header);
  eq(`${label}: 顶栏居中显示商家名`, info.header?.headingText, merchantName);
  eq(`${label}: 顶栏商家名 20px/600`, [info.header?.headingStyle?.fontSize, info.header?.headingStyle?.fontWeight], ['20px', '600']);
  nearCheck(`${label}: 顶栏商家名块居中偏差 <=1px`, info.header?.headingRect?.centerX, info.viewportCenterX, 1);
  nearCheck(`${label}: 顶栏商家名文字居中偏差 <=1px`, info.header?.headingRange?.centerX, info.viewportCenterX, 1);
  check(`${label}: 顶栏预览胶囊指向 contact`, info.pill.exists === true && info.pill.screen === 'contact' && info.pill.text.includes('预览') && info.pill.icon.endsWith('/lucide/eye.svg') && info.pill.rect.height >= 43, info.pill);
  check(`${label}: 黑色名片卡存在`, Boolean(info.card), info.card);
  eq(`${label}: 黑色名片卡底色 #161A1F`, info.card?.style?.backgroundColor, 'rgb(22, 26, 31)');
  eq(`${label}: 黑色名片卡圆角 14px`, info.card?.style?.borderTopLeftRadius, '14px');
  eq(`${label}: 黑色名片卡内边距 20px`, info.card?.style?.padding, '20px');
  eq(`${label}: 品牌名`, info.brand?.text, brandName);
  eq(`${label}: 品牌名 20px/600 白色`, [info.brand?.style?.fontSize, info.brand?.style?.fontWeight, info.brand?.style?.color], ['20px', '600', 'rgb(255, 255, 255)']);
  eq(`${label}: 英文名文案`, info.english?.text, 'LIN STUDIO');
  eq(`${label}: 英文名 10px 半透明白`, [info.english?.style?.fontSize, info.english?.style?.color], ['10px', 'rgba(255, 255, 255, 0.7)']);
  eq(`${label}: 英文名字距 1.2px`, info.english?.style?.letterSpacing, '1.2px');
  check(`${label}: 二维码盒 76×76 白底 r8 含已加载图片`, info.qrBox && Math.abs(info.qrBox.rect.width - 76) <= 0.5 && Math.abs(info.qrBox.rect.height - 76) <= 0.5 && info.qrBox.style.backgroundColor === 'rgb(255, 255, 255)' && info.qrBox.style.borderTopLeftRadius === '8px' && info.qrBox.hasImg && info.qrBox.imgLoaded, info.qrBox);
  eq(`${label}: 联系人文案`, info.person?.text, '联系人 · 林然');
  eq(`${label}: 电话文案`, info.phone?.text, '138 0013 8000');
  eq(`${label}: 电话 22px/600 白色`, [info.phone?.style?.fontSize, info.phone?.style?.fontWeight, info.phone?.style?.color], ['22px', '600', 'rgb(255, 255, 255)']);
  check(`${label}: 地址行含文案与 map-pin 图标`, info.address && info.address.text.includes(contactFixture.address) && info.address.icon.endsWith('/lucide/map-pin.svg'), info.address);
  check(`${label}: 动作区顶部分隔线 1px 白 15%`, info.actions && info.actions.style.borderTopWidth === '1px' && info.actions.style.borderTopColor.startsWith('rgba(255, 255, 255, 0.12'), info.actions?.style);
  check(`${label}: 拨打电话为 tel: 链接`, info.call && info.call.href === 'tel:13800138000' && info.call.text.includes('拨打电话') && info.call.icon.endsWith('/lucide/phone.svg') && info.call.rect.height >= 43, info.call);
  check(`${label}: 复制微信号按钮`, info.copy && info.copy.action === 'contact-copy-wechat' && info.copy.text.includes('复制微信号') && info.copy.icon.endsWith('/lucide/copy.svg') && info.copy.rect.height >= 43, info.copy);
  check(`${label}: 动作竖线 1×16`, info.divider && Math.abs(info.divider.rect.width - 1) <= 0.5 && Math.abs(info.divider.rect.height - 16) <= 0.5, info.divider?.rect);
  check(`${label}: 编辑联系方式入口行（无副标题）`, info.entry && info.entry.action === 'edit-contact' && info.entry.strong === '编辑联系方式' && info.entry.hasSmall === false && info.entry.rect.height >= 64 && info.entry.style.backgroundColor === 'rgb(255, 255, 255)' && info.entry.style.borderTopLeftRadius === '14px', info.entry);
  eq(`${label}: 入口行图标 pencil/chevron-right`, (info.entry?.icons || []).map(src => src.replace('/admin/assets/lucide/', '').replace('.svg', '')).sort(), ['chevron-right', 'pencil']);
  eq(`${label}: 联系页访客规则两条入口`, info.rules.map(row => row.rule), ['questionnaire', 'notifications']);
  eq(`${label}: 联系页规则卡白底 r14`, [info.rulesStyle?.backgroundColor, info.rulesStyle?.borderTopLeftRadius], ['rgb(255, 255, 255)', '14px']);
  check(`${label}: 规则卡位于编辑联系方式入口下方`, info.rulesRect && info.entry?.rect && info.rulesRect.top >= info.entry.rect.bottom - 0.5, { rules: info.rulesRect, entry: info.entry?.rect });
  eq(`${label}: 访客问卷设置入口文案（无副标题）`, [info.rules[0]?.strong, info.rules[0]?.hasSmall, info.rules[0]?.rightText], ['访客问卷设置', false, '已开启']);
  eq(`${label}: 留言通知入口文案（无副标题）`, [info.rules[1]?.strong, info.rules[1]?.hasSmall, info.rules[1]?.rightText], ['留言通知', false, '未绑定']);
  eq(`${label}: 访客问卷设置图标 sliders-horizontal`, (info.rules[0]?.icon || '').replace('/admin/assets/lucide/', '').replace('.svg', ''), 'sliders-horizontal');
  eq(`${label}: 留言通知图标 send`, (info.rules[1]?.icon || '').replace('/admin/assets/lucide/', '').replace('.svg', ''), 'send');
  check(`${label}: 规则行均有图标底与 chevron-right`, info.rules.every(row => row.hasEntryIcon && row.icon.endsWith('.svg') && row.hasChevron && row.chevron.endsWith('/lucide/chevron-right.svg')), info.rules.map(row => ({ rule: row.rule, icon: row.icon, entryIcon: row.hasEntryIcon, chevron: row.hasChevron })));
  check(`${label}: 新规则行热区 >= 63px`, info.rules.every(row => row.tag === 'BUTTON' && row.rect.height >= 63), info.rules.map(row => ({ rule: row.rule, height: row.rect.height })));
  check(`${label}: 规则行分隔线 1px #EAECEF`, info.rules.length === 2 && info.rules[1].dividerHeight === '1px' && info.rules[1].dividerBg === 'rgb(234, 236, 239)', info.rules[1]);
  check(`${label}: 联系页不含对外展示设置入口`, info.showcaseRules === 0 && !info.rulesText.includes('对外展示设置'), info.rulesText);
  check(`${label}: 默认不展示内联编辑表单`, info.hasInlineForm === false, info.hasInlineForm);
  check(`${label}: 不再使用旧黑色 #18181b`, info.oldBlack === false);
  eq(`${label}: 底部导航激活联系`, info.navActive, 'contact');
  const cardData = await pageJson(page, '/api/mobile/card');
  if (cardData.status === 200 && cardData.data?.slug) slug = cardData.data.slug;
  check(`${label}: 可读取名片 slug 以验证通知示例`, Boolean(slug), slug);
}

async function checkContactInteractions(page) {
  setScreen('12-contact-390');
  await checkHoverNoGray(page, '.contact-edit-entry', 'contact 编辑联系方式入口');
  await checkHoverNoGray(page, '.contact-rules [data-card-rule="questionnaire"]', 'contact 访客问卷入口');
  await checkHoverNoGray(page, '.contact-rules [data-card-rule="notifications"]', 'contact 留言通知入口');
  await checkFocusVisible(page, 'contact');
  await checkActiveFeedback(page, '.contact-edit-entry', 'contact 编辑联系方式点击反馈');
  check('contact: active 释放空白处不误触编辑抽屉', await page.evaluate("!document.querySelector('.sheet')"), true);
  await checkActiveFeedback(page, '.contact-rules [data-card-rule="questionnaire"]', 'contact 访客问卷入口点击反馈');
  check('contact: active 规则释放空白处不误触抽屉', await page.evaluate("!document.querySelector('#dialog-root .dialog')"), true);
}

/* ---------- Contact edit drawer ---------- */
async function checkContactSheet(page, label = 'contact-edit', viewportWidth = 390) {
  const info = await sheetInfo(page);
  verifySheetCommon(info, { title: '编辑联系方式', bg: 'rgb(246, 247, 248)', allowAdd: false, viewportWidth, labelPrefix: label, type: 'contact' });
  const detail = await page.evaluate(`(() => { ${DOM_HELPERS}
    const sheet = document.querySelector('.sheet');
    if (!sheet) return null;
    const panel = sheet.querySelector('.form-panel');
    const binds = [...sheet.querySelectorAll('#contact-form [data-bind]')].map(el => ({ bind: el.dataset.bind, value: el.value, maxLength: el.getAttribute('maxlength'), required: el.required, type: el.getAttribute('type') || '', tag: el.tagName, rect: rect(el), style: style(el), label: el.closest('.field')?.querySelector('.field-label')?.textContent.trim() || '' }));
    const upload = collectUpload(sheet.querySelector('[data-upload-grid="contact-qr"]'));
    const save = sheet.querySelector('[data-action="save-contact"]');
    return {
      formExists: Boolean(sheet.querySelector('#contact-form')),
      panelStyle: style(panel),
      binds,
      countText: sheet.querySelector('.upload-count')?.textContent.trim() || '',
      uploadLabel: sheet.querySelector('.upload-heading .field-label')?.textContent.trim() || '',
      upload, oldUpload: collectOldUpload(sheet),
      save: save ? { exists: true, action: save.dataset.action, text: save.textContent.trim(), rect: rect(save), style: style(save), disabled: save.disabled } : null
    };
  })()`);
  check(`${label}: 表单 #contact-form 存在`, detail?.formExists === true);
  eq(`${label}: 白色表单面板样式`, [detail?.panelStyle?.backgroundColor, detail?.panelStyle?.borderTopLeftRadius, detail?.panelStyle?.padding, detail?.panelStyle?.gap], ['rgb(255, 255, 255)', '14px', viewportWidth <= 350 ? '16px' : '20px', '22px']);
  eq(`${label}: 字段顺序`, detail?.binds?.map(item => item.bind), ['name', 'phone', 'wechatId', 'address']);
  eq(`${label}: 字段值`, detail?.binds?.map(item => item.value), [contactFixture.name, contactFixture.phone, contactFixture.wechatId, contactFixture.address]);
  eq(`${label}: 字段 label 文案`, detail?.binds?.map(item => item.label), ['联系人', '联系电话 *', '微信号', '联系地址']);
  eq(`${label}: 字段 maxlength`, detail?.binds?.map(item => item.maxLength), ['100', '40', '80', '240']);
  check(`${label}: 联系电话必填且为 tel`, detail?.binds?.[1]?.required === true && detail?.binds?.[1]?.type === 'tel', detail?.binds?.[1]);
  nearCheck(`${label}: 联系地址 textarea 高 72px`, detail?.binds?.[3]?.rect?.height, 72, 1);
  check(`${label}: 所有字段热区高 >= 43px`, (detail?.binds || []).every(item => item.rect?.height >= 43), (detail?.binds || []).map(item => ({ bind: item.bind, height: item.rect?.height })));
  check(`${label}: 字段输入底色 #F6F7F8 r8`, (detail?.binds || []).every(item => item.style?.backgroundColor === 'rgb(246, 247, 248)' && item.style?.borderTopLeftRadius === '8px'), (detail?.binds || []).map(item => ({ bg: item.style?.backgroundColor, radius: item.style?.borderTopLeftRadius })));
  eq(`${label}: 二维码上传标题`, detail?.uploadLabel, '微信二维码');
  eq(`${label}: 二维码计数 1 / 1`, detail?.countText, '1 / 1');
  verifyUploadTiles(label, detail?.upload, { expectAdd: false, expectedTileCount: 1 });
  eq(`${label}: 二维码首图标签`, detail?.upload?.tiles?.[0]?.coverTag, '首图');
  verifyOldUpload(label, detail?.oldUpload || {}, { expectAddInput: true, expectReplaceInput: true });
  check(`${label}: 保存修改按钮铺满且高 48px`, detail?.save?.exists === true && detail.save.action === 'save-contact' && detail.save.text === '保存修改' && detail.save.rect.height === 48 && detail.save.rect.width >= viewportWidth - 40 && detail.save.disabled === false, detail?.save);
  eq(`${label}: 保存按钮样式`, [detail?.save?.style?.backgroundColor, detail?.save?.style?.borderTopLeftRadius], ['rgb(22, 26, 31)', '10px']);
}

/* ---------- Card screen ---------- */
async function checkCardScreen(page, label = '14-card-390') {
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const q = sel => document.querySelector(sel);
    const header = q('.app-header');
    const heading = header?.querySelector('.merchant-name');
    const accountBtn = q('.app-header [data-action="card-account"]');
    const accountInner = accountBtn?.querySelector('.account-entry-inner');
    const accountIcon = accountInner?.querySelector('img');
    const pill = q('.preview-pill');
    const posterCard = q('.card-poster-card');
    const frame = q('.card-poster-frame');
    const preview = q('[data-card-poster-preview]');
    const styles = [...document.querySelectorAll('[data-poster-style]')].map(b => {
      const inner = b.querySelector('.poster-style-inner');
      return { key: b.dataset.posterStyle, text: b.textContent.trim(), pressed: b.getAttribute('aria-pressed'), innerRect: rect(inner), innerStyle: style(inner), rect: rect(b) };
    });
    const link = q('[data-card-link]');
    const copy = q('[data-action="card-copy-link"]');
    const open = q('[data-action="card-poster-open"]');
    const rules = [...document.querySelectorAll('.card-rules > .card-rule')].map((el, index) => {
      const before = getComputedStyle(el, '::before');
      return {
        tag: el.tagName, rule: el.dataset.cardRule || 'access', static: el.classList.contains('card-rule-static'), rect: rect(el),
        strong: el.querySelector('.rule-copy strong')?.textContent.trim() || '',
        small: el.querySelector('.rule-copy small')?.textContent.trim() || '',
        rightText: el.querySelector('.rule-right')?.innerText.trim() || '',
        hasChevron: Boolean(el.querySelector('.rule-right img')),
        dividerHeight: before.height, dividerBg: before.backgroundColor, dividerContent: before.content
      };
    });
    const access = q('[data-card-access]');
    return {
      viewportWidth: innerWidth, viewportCenterX: innerWidth / 2, bodyBg: getComputedStyle(document.body).backgroundColor,
      header: header ? { height: rect(header).height, hasPageTitle: Boolean(header.querySelector('.page-title')), headingText: heading?.textContent.trim() || '', headingRect: rect(heading), headingStyle: style(heading), headingRange: textCenter(heading) } : null,
      pill: pill ? { exists: true, screen: pill.dataset.previewScreen, text: pill.innerText.trim(), icon: pill.querySelector('img')?.getAttribute('src') || '', rect: rect(pill) } : { exists: false },
      previewPillCount: document.querySelectorAll('.preview-pill').length,
      account: accountBtn ? {
        exists: true, action: accountBtn.dataset.action || '', label: accountBtn.getAttribute('aria-label') || '', haspopup: accountBtn.getAttribute('aria-haspopup') || '',
        rect: rect(accountBtn), innerRect: rect(accountInner), innerStyle: style(accountInner),
        icon: accountIcon?.getAttribute('src') || '', iconRect: rect(accountIcon),
      } : { exists: false },
      posterCard: posterCard ? { rect: rect(posterCard), style: style(posterCard) } : null,
      frameStyle: frame ? style(frame) : null,
      preview: preview ? { naturalWidth: preview.naturalWidth, naturalHeight: preview.naturalHeight, complete: preview.complete, srcIsPng: preview.src.startsWith('data:image/png;base64,'), src: preview.src, rect: rect(preview), style: style(preview) } : null,
      styles, link: link ? { text: link.textContent.trim(), rect: rect(link), srOnly: Boolean(link.closest('.sr-only') || link.classList.contains('sr-only')), visible: visible(link) } : null,
      copy: copy ? { text: copy.textContent.trim(), rect: rect(copy), style: style(copy) } : null,
      open: open ? { text: open.textContent.trim(), rect: rect(open), style: style(open), disabled: open.disabled } : null,
      actionsStyle: style(q('.card-actions')),
      rules, rulesStyle: style(q('.card-rules')), rulesText: q('.card-rules')?.innerText || '',
      showcasePayload: [...document.querySelectorAll('#app [data-card-rule]')].map(el => el.dataset.cardRule),
      access: access ? { checked: access.getAttribute('aria-checked'), role: access.getAttribute('role'), rect: rect(access), trackRect: rect(access.querySelector('.switch-track')), knobRect: rect(access.querySelector('.switch-knob')) } : { exists: false },
      removedLogout: {
        accountCount: document.querySelectorAll('.card-account').length,
        accountPhoneCount: document.querySelectorAll('[data-account-phone]').length,
        logoutCount: document.querySelectorAll('[data-action="logout"]').length,
        hasAccountLabel: /当前登录账号/.test(q('#app')?.innerText || ''),
        hasLogoutText: (q('#app')?.innerText || '').includes('退出登录')
      },
      navActive: q('.bottom-nav [aria-current="page"]')?.dataset.nav || '',
      oldRulesDesc: q('.card-rules .card-rule-desc')?.textContent || ''
    };
  })()`);
  const cardData = await pageJson(page, '/api/mobile/card');
  if (cardData.status === 200 && cardData.data?.slug) slug = cardData.data.slug;
  eq(`${label}: 页面底色 #F6F7F8`, info.bodyBg, 'rgb(246, 247, 248)');
  check(`${label}: 顶栏高 60px`, Math.abs(info.header?.height - 60) <= 1, info.header?.height);
  check(`${label}: 顶栏无「名片」页面大标题`, info.header?.hasPageTitle === false, info.header);
  eq(`${label}: 顶栏居中显示商家名`, info.header?.headingText, merchantName);
  eq(`${label}: 顶栏商家名 20px/600`, [info.header?.headingStyle?.fontSize, info.header?.headingStyle?.fontWeight], ['20px', '600']);
  nearCheck(`${label}: 顶栏商家名块居中偏差 <=1px`, info.header?.headingRect?.centerX, info.viewportCenterX, 1);
  nearCheck(`${label}: 顶栏商家名文字居中偏差 <=1px`, info.header?.headingRange?.centerX, info.viewportCenterX, 1);
  check(`${label}: 顶栏仅名片 Tab 使用账号按钮（无预览胶囊）`, info.pill.exists === false && info.previewPillCount === 0 && info.account?.exists === true, { pill: info.pill, previewPillCount: info.previewPillCount, account: info.account?.exists });
  check(`${label}: 账号按钮 aria 与 user 图标`, info.account?.action === 'card-account' && info.account?.label === '当前账号' && info.account?.haspopup === 'dialog' && info.account?.icon.endsWith('/admin/assets/lucide/user.svg'), info.account ? { action: info.account.action, label: info.account.label, haspopup: info.account.haspopup, icon: info.account.icon } : null);
  check(`${label}: 账号按钮 44×44 命中、内 32×32 圆、白底 1px 边框、user 16px、右缘 20 垂直居中`,
    info.account?.exists === true
    && Math.abs(info.account.rect.width - 44) <= 1 && Math.abs(info.account.rect.height - 44) <= 1 && info.account.rect.height >= 43 && info.account.rect.width >= 43
    && Math.abs(info.account.innerRect.width - 32) <= 0.5 && Math.abs(info.account.innerRect.height - 32) <= 0.5
    && info.account.innerStyle?.backgroundColor === 'rgb(255, 255, 255)'
    && info.account.innerStyle?.borderTopWidth === '1px' && info.account.innerStyle?.borderTopColor === 'rgb(221, 225, 230)'
    && info.account.innerStyle?.borderTopLeftRadius === '999px'
    && Math.abs(info.account.iconRect.width - 16) <= 0.5 && Math.abs(info.account.iconRect.height - 16) <= 0.5
    && Math.abs((info.viewportWidth - info.account.rect.right) - 20) <= 2
    && Math.abs(info.account.rect.centerY - 30) <= 1,
    info.account);
  eq(`${label}: 海报白卡样式`, [info.posterCard?.style?.backgroundColor, info.posterCard?.style?.borderTopLeftRadius, info.posterCard?.style?.padding], ['rgb(255, 255, 255)', '14px', '14px']);
  check(`${label}: 竖版海报 750×1200 PNG 自然尺寸`, info.preview && info.preview.complete && info.preview.naturalWidth === 750 && info.preview.naturalHeight === 1200 && info.preview.srcIsPng, info.preview);
  check(`${label}: 海报微缩预览 180×288（5:8）aspect-ratio 5/8 object-fit contain 不裁切`,
    info.preview && Math.abs(info.preview.rect.width - 180) <= 1 && Math.abs(info.preview.rect.height - 288) <= 1
    && Math.abs(info.preview.rect.width / info.preview.rect.height - 0.625) <= 0.01
    && String(info.preview.style?.aspectRatio || '').replace(/\s+/g, '') === '5/8'
    && info.preview.style?.objectFit === 'contain',
    info.preview && { rect: info.preview.rect, style: info.preview.style });
  check(`${label}: 海报微缩预览框最小高 288px`, info.frameStyle?.minHeight === '288px', info.frameStyle);
  const cardCss = await page.evaluate("fetch('/m/styles.css', { cache: 'no-store' }).then(r => r.text())");
  const placeholderRule = (cardCss.match(/\.card-poster-placeholder\s*\{[^}]*\}/) || [''])[0];
  check(`${label}: 海报占位框同步 180×288`, placeholderRule.includes('width: 180px') && placeholderRule.includes('height: 288px'), placeholderRule);
  eq(`${label}: 三种海报样式胶囊`, info.styles.map(item => [item.key, item.text]), [['minimal', '极简封面'], ['gallery', '画册多图'], ['single', '单品推荐']]);
  eq(`${label}: 默认选中极简封面`, info.styles.map(item => item.pressed), ['true', 'false', 'false']);
  check(`${label}: 样式胶囊视觉高 28px 热区高 >= 43px`, info.styles.every(item => Math.abs(item.innerRect.height - 28) <= 0.5 && item.rect.height >= 43), info.styles.map(item => ({ inner: item.innerRect?.height, hit: item.rect?.height })));
  check(`${label}: 选中/未选样式胶囊配色`, info.styles[0].innerStyle.backgroundColor === 'rgb(22, 26, 31)' && info.styles[0].innerStyle.color === 'rgb(255, 255, 255)' && info.styles.slice(1).every(item => item.innerStyle.color === 'rgb(77, 85, 95)'), info.styles.map(item => ({ bg: item.innerStyle.backgroundColor, color: item.innerStyle.color })));
  eq(`${label}: 名片链接文本完整`, info.link?.text, base + '/c/' + slug);
  check(`${label}: 名片链接视觉隐藏 sr-only`, info.link && info.link.srOnly === true && info.link.visible === false && info.link.rect.width <= 1 && info.link.rect.height <= 1, info.link);
  check(`${label}: 复制链接按钮高 44px`, info.copy?.text === '复制链接' && info.copy.rect.height === 44 && info.copy.style.backgroundColor === 'rgb(255, 255, 255)', info.copy);
  check(`${label}: 生成海报按钮高 44px`, info.open?.text === '生成海报' && info.open.rect.height === 44 && info.open.style.backgroundColor === 'rgb(22, 26, 31)' && info.open.disabled === false, info.open);
  eq(`${label}: 双按钮两列等宽`, String(info.actionsStyle?.gridTemplateColumns || '').trim().split(/\s+/).filter(Boolean).length, 2);
  eq(`${label}: 规则卡白底 r14`, [info.rulesStyle?.backgroundColor, info.rulesStyle?.borderTopLeftRadius], ['rgb(255, 255, 255)', '14px']);
  eq(`${label}: 规则卡 2 行（对外展示 + 静态访问开关）`, info.rules.map(row => [row.rule, row.static]), [['showcase', false], ['access', true]]);
  check(`${label}: 名片 Tab 规则不含问卷/通知入口`, info.showcasePayload.join(',') === 'showcase' && !info.rulesText.includes('访客问卷设置') && !info.rulesText.includes('留言通知'), { payload: info.showcasePayload, text: info.rulesText });
  const showcaseRule = info.rules[0];
  eq(`${label}: 对外展示设置文案`, [showcaseRule.strong, showcaseRule.small, showcaseRule.rightText], ['对外展示设置', '2 个栏目 · 共展示 4 款', '4 款']);
  check(`${label}: 规则行高度 >= 63px 且仅可点击行含 chevron`, info.rules.every(row => row.rect.height >= 63) && showcaseRule.hasChevron && info.rules[1].hasChevron === false, info.rules.map(row => ({ height: row.rect?.height, chevron: row.hasChevron })));
  check(`${label}: 规则行分隔线 1px #EAECEF`, info.rules[1].dividerHeight === '1px' && info.rules[1].dividerBg === 'rgb(234, 236, 239)', info.rules[1]);
  check(`${label}: 名片对外访问开关`, info.access && info.access.role === 'switch' && info.access.checked === 'true' && info.access.rect.height >= 43 && Math.abs(info.access.trackRect.width - 40) <= 0.5 && Math.abs(info.access.trackRect.height - 24) <= 0.5, info.access);
  check(`${label}: 名片底部不再提供账号/退出登录入口`, info.removedLogout && info.removedLogout.accountCount === 0 && info.removedLogout.accountPhoneCount === 0 && info.removedLogout.logoutCount === 0 && info.removedLogout.hasAccountLabel === false && info.removedLogout.hasLogoutText === false, info.removedLogout);
  eq(`${label}: 底部导航激活名片`, info.navActive, 'card');
}

async function checkCardInteractions(page) {
  setScreen('14-card-390');
  await checkHoverNoGray(page, '.card-rules [data-card-rule="showcase"]', 'card 对外展示设置规则');
  await checkHoverNoGray(page, '.card-copy', 'card 复制链接按钮');
  await checkHoverNoGray(page, '.card-generate', 'card 生成海报按钮');
  await checkHoverNoGray(page, '[data-action="card-account"]', 'card 顶栏账号入口');
  await checkFocusVisible(page, 'card');
  await checkActiveFeedback(page, '.card-rules [data-card-rule="showcase"]', 'card 展示规则点击反馈');
  await checkActiveFeedback(page, '[data-action="card-account"]', 'card 账号入口点击反馈');
  check('card: active 规则释放空白处不误触抽屉', await page.evaluate("!document.querySelector('#dialog-root .dialog')"), true);
}

async function checkProductStatusConfirmCentered(page, productId) {
  await click(page, `[data-product-menu="${productId}"]`);
  await page.waitFor("Boolean(document.querySelector('.sheet[data-sheet=\"product-menu\"]'))", 10000);
  await settle(page);
  await click(page, `[data-product-menu-status="${productId}"]`);
  await page.waitFor("Boolean(document.querySelector('#dialog-root [role=dialog]')) && document.querySelector('#dialog-title')?.textContent === '下架款式？'", 10000);
  await settle(page);
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('#dialog-root [role="dialog"]');
    if (!dialog) return null;
    const rectBox = rect(dialog);
    return {
      viewportWidth: innerWidth, viewportHeight: innerHeight,
      title: dialog.querySelector('#dialog-title')?.textContent,
      box: rectBox,
      bodyOverflow: dialog.querySelector('.dialog-body') ? dialog.querySelector('.dialog-body').scrollWidth - dialog.querySelector('.dialog-body').clientWidth : 0,
      buttons: [...dialog.querySelectorAll('button')].map(b => ({ text: b.textContent.trim(), rect: rect(b), disabled: b.disabled })),
      appInert: Boolean(document.querySelector('#app')?.inert || document.querySelector('#app')?.hasAttribute('inert'))
    };
  })()`);
  nearCheck('confirm: 居中 dialog 水平居中', info?.box?.centerX, info?.viewportWidth / 2, 1.5);
  nearCheck('confirm: 居中 dialog 垂直居中', info?.box?.centerY, info?.viewportHeight / 2, 1.5);
  check('confirm: dialog 在视口范围内且无内部横向溢出', info?.box?.left >= -1 && info.box.right <= info.viewportWidth + 1 && info.bodyOverflow <= 1, info?.box);
  eq('confirm: 款式下架确认标题', info?.title, '下架款式？');
  check('confirm: dialog 按钮热区高度 >= 43px', info?.buttons?.every(button => button.rect.height >= 43), info?.buttons);
  check('confirm: 打开居中 dialog 时 app 处于 inert', info?.appInert === true, info?.appInert);
  await click(page, '#dialog-root [data-dialog-secondary]');
  await page.waitFor("!document.querySelector('#dialog-root [role=dialog]')", 10000);
  await settle(page);
}

async function checkSessionExpiredFlow(page, label = 'session-expired') {
  const captured = await page.evaluate(`(() => {
    const header = document.querySelector('.products-header') || document.querySelector('.home-header') || document.querySelector('.app-header');
    const search = document.querySelector('#search-form input[name="query"]');
    const nav = document.querySelector('.bottom-nav');
    const shell = document.querySelector('.app-shell');
    const list = document.querySelector('[data-products-list]');
    window.__expiredRefs = { header, search, nav, shell, list };
    if (search) search.focus();
    return { header: Boolean(header), search: Boolean(search), nav: Boolean(nav), shell: Boolean(shell), list: Boolean(list) };
  })()`);
  check(`${label}: 会话过期前已记录页面节点引用`, captured.header && captured.nav && captured.shell, captured);
  const homeSnapshot = await pageJson(page, '/api/mobile/home');
  check(`${label}: 可读取当前首页快照用于迟到响应`, homeSnapshot.status === 200 && Boolean(homeSnapshot.data?.dataVersion), { status: homeSnapshot.status });
  const heldRule = addHold({ method: 'GET', path: '/api/mobile/home' });
  await page.call('Network.clearBrowserCookies');
  await click(page, '[data-nav="home"]');
  const held = await waitForHeld(entry => entry.label === 'mobile' && entry.method === 'GET' && entry.path === '/api/mobile/home');
  clearHold(heldRule);
  await page.waitFor("document.querySelectorAll('[data-module-card]').length === 6 && !document.querySelector('.loading-state')", 5000).catch(() => {});
  const cached = await page.evaluate(`(() => { const app = document.querySelector('#app'); return { cards: document.querySelectorAll('[data-module-card]').length, loading: Boolean(app?.querySelector('.loading-state')) }; })()`);
  check(`${label}: 清除 Cookie 后点击首页先呈现已有缓存内容且无 loading 闪烁`, cached.cards === 6 && cached.loading === false, cached);
  await click(page, '[data-nav="contact"]');
  await page.waitFor("Boolean(document.querySelector('#login-form')) && !document.querySelector('.bottom-nav') && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  const after401 = await page.evaluate(`(() => { ${DOM_HELPERS}
    const app = document.querySelector('#app');
    return {
      login: Boolean(document.querySelector('#login-form')), bottomNav: Boolean(document.querySelector('.bottom-nav')),
      cards: document.querySelectorAll('[data-module-card]').length, homeContent: Boolean(document.querySelector('.home-content')), contactContent: Boolean(document.querySelector('.contact-content')),
      shell: Boolean(document.querySelector('.app-shell')), appChildren: app ? app.children.length : -1,
      localPhone: localStorage.getItem('card-mobile-phone'),
      toast: document.querySelector('#toast')?.textContent || '',
      sheets: document.querySelectorAll('.sheet-layer').length, dialogs: document.querySelectorAll('#dialog-root [role="dialog"]').length,
      loading: Boolean(app?.querySelector('.loading-state'))
    };
  })()`);
  check(`${label}: 401 后 clearPrivate 清空私有界面并回到登录页且无 loading`, after401.login === true && after401.bottomNav === false && after401.cards === 0 && after401.homeContent === false && after401.contactContent === false && after401.shell === false && after401.sheets === 0 && after401.dialogs === 0 && after401.loading === false, after401);
  eq(`${label}: 401 清空本地登录手机号`, after401.localPhone, null);
  check(`${label}: 401 后 toast 提示登录失效`, after401.toast.includes('登录已失效'), after401.toast);
  const sessionStatus = await page.evaluate('fetch("/api/mobile/auth/session", { cache: "no-store" }).then(r => r.status)');
  const homeStatus = await page.evaluate('fetch("/api/mobile/home", { cache: "no-store" }).then(r => r.status)');
  eq(`${label}: 会话失效后受保护接口返回 401`, [sessionStatus, homeStatus], [401, 401]);

  await fulfillHeld(held, 200, homeSnapshot.data);
  await pending(180);
  await settle(page);
  const afterLate = await page.evaluate(`(() => {
    const app = document.querySelector('#app');
    return {
      login: Boolean(document.querySelector('#login-form')), cards: document.querySelectorAll('[data-module-card]').length,
      homeContent: Boolean(document.querySelector('.home-content')), contactContent: Boolean(document.querySelector('.contact-content')),
      shell: Boolean(document.querySelector('.app-shell')), loading: Boolean(app?.querySelector('.loading-state')),
      moduleToggleCount: document.querySelectorAll('[data-home-toggle]').length,
      localPhone: localStorage.getItem('card-mobile-phone')
    };
  })()`);
  check(`${label}: 迟到首页 200 响应不写回 DOM/本地存储`, afterLate.login === true && afterLate.cards === 0 && afterLate.homeContent === false && afterLate.contactContent === false && afterLate.shell === false && afterLate.loading === false && afterLate.moduleToggleCount === 0 && afterLate.localPhone === null, afterLate);
  await page.navigate(base + '/m/');
  await page.waitFor("Boolean(document.querySelector('#login-form')) && !document.querySelector('.bottom-nav')", 15000);
  await settle(page);
  check(`${label}: 过期后刷新 /m/ 仍停留登录页`, await page.evaluate("Boolean(document.querySelector('#login-form')) && !document.querySelector('[data-module-card]') && localStorage.getItem('card-mobile-phone') === null"), true);
  performanceMetrics.push({ label, kind: 'session-expired-late-200', cachedContentVisible: cached.cards === 6, clearedOn401: after401.cards === 0 && after401.homeContent === false, lateResponseWroteDom: afterLate.cards > 0 || afterLate.homeContent === true });
}

/* ---------- Account drawer & logout/switch ---------- */
const CARD_READY_EXPRESSION = "Boolean(document.querySelector('[data-card-poster-preview]')) && document.querySelector('[data-card-poster-preview]').complete && document.querySelector('[data-card-poster-preview]').naturalWidth === 750 && document.querySelector('[data-card-poster-preview]').naturalHeight === 1200 && Boolean(document.querySelector('[data-card-rule=\"showcase\"]')) && !document.querySelector('.loading-state')";

async function loginMobileUi(page, phoneValue, passwordValue, expectedCards) {
  await page.waitFor("Boolean(document.querySelector('#login-form')) && !document.querySelector('.loading-state')", 15000);
  await fill(page, '#login-form [name=phone]', phoneValue);
  await fill(page, '#login-form [name=password]', passwordValue);
  await submit(page, '#login-form');
  await page.waitFor(`Boolean(document.querySelector('.bottom-nav')) && !document.querySelector('#login-form') && !document.querySelector('.loading-state') && document.querySelectorAll('.product-card').length >= ${expectedCards}`, 25000);
  await settle(page);
}

async function accountSessionState(page) {
  return page.evaluate(`(() => ({
    login: Boolean(document.querySelector('#login-form')),
    bottomNav: Boolean(document.querySelector('.bottom-nav')),
    appShell: Boolean(document.querySelector('.app-shell')),
    homeHeader: Boolean(document.querySelector('.home-header')),
    poster: Boolean(document.querySelector('[data-card-poster-preview]')),
    cardContent: Boolean(document.querySelector('.card-content')),
    dialogs: document.querySelectorAll('#dialog-root [role=dialog]').length,
    dialogChildren: document.querySelector('#dialog-root')?.children.length ?? -1,
    sheets: document.querySelectorAll('.sheet-layer').length,
    localPhone: localStorage.getItem('card-mobile-phone'),
    phoneInputValue: document.querySelector('#login-form [name=phone]')?.value ?? null,
    phoneFocused: Boolean(document.querySelector('#login-form [name=phone]')) && document.activeElement === document.querySelector('#login-form [name=phone]'),
    toast: document.querySelector('#toast')?.textContent || '',
    loading: Boolean(document.querySelector('#app .loading-state')),
  }))()`);
}

async function checkAccountDrawer(page, label = 'account-drawer', { expectedPhone = phone, expectedBrand = merchantName } = {}) {
  setScreen('20-card-account-drawer-390');
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]');
    const mask = document.querySelector('#dialog-root .dialog-mask');
    if (!dialog) return null;
    const card = dialog.querySelector('.account-card');
    const switchBtn = dialog.querySelector('[data-account-action="switch"]');
    const logoutBtn = dialog.querySelector('[data-account-action="logout"]');
    const closeBtn = dialog.querySelector('[data-dialog-close]');
    const error = dialog.querySelector('[data-panel-error]');
    const active = document.activeElement;
    const head = dialog.querySelector('.dialog-head');
    const headBefore = head ? getComputedStyle(head, '::before') : null;
    const divider = card?.querySelector('.account-divider');
    return {
      title: dialog.querySelector('#dialog-title')?.textContent.trim() || '',
      titleStyle: style(dialog.querySelector('#dialog-title')),
      dialogClass: dialog.className,
      box: rect(dialog), dialogStyle: style(dialog), maskStyle: style(mask), maskClass: mask?.className || '',
      viewportWidth: innerWidth, viewportHeight: innerHeight,
      appInert: Boolean(document.querySelector('#app')?.inert || document.querySelector('#app')?.hasAttribute('inert')),
      focusInside: Boolean(active && dialog.contains(active)),
      activeTag: active?.tagName || '',
      bodyOverflow: document.body.style.overflow,
      labels: [...dialog.querySelectorAll('.account-label')].map(el => ({ text: el.textContent.trim(), style: style(el) })),
      phone: dialog.querySelector('[data-account-phone]')?.textContent.trim() || '',
      brand: dialog.querySelector('[data-account-brand]')?.textContent.trim() || '',
      valueStyle: style(dialog.querySelector('[data-account-phone]')),
      card: card ? { rect: rect(card), style: style(card) } : null,
      divider: divider ? { rect: rect(divider), style: style(divider) } : null,
      switch: switchBtn ? { text: switchBtn.textContent.trim(), rect: rect(switchBtn), style: style(switchBtn) } : null,
      logout: logoutBtn ? { text: logoutBtn.textContent.trim(), rect: rect(logoutBtn), style: style(logoutBtn) } : null,
      close: closeBtn ? { rect: rect(closeBtn), icon: closeBtn.querySelector('img')?.getAttribute('src') || '' } : null,
      headBefore: headBefore ? { width: headBefore.width, height: headBefore.height, bg: headBefore.backgroundColor } : null,
      errorHidden: error ? error.hidden : null,
      errorText: error?.textContent.trim() || '',
      bodyScrollWidth: dialog.querySelector('.dialog-body')?.scrollWidth ?? 0,
      bodyClientWidth: dialog.querySelector('.dialog-body')?.clientWidth ?? 0,
    };
  })()`);
  check(`${label}: 当前账号抽屉存在`, Boolean(info), info);
  if (!info) return null;
  eq(`${label}: 抽屉标题`, info.title, '当前账号');
  check(`${label}: 使用 dialog-drawer account-drawer 底部抽屉`, info.dialogClass.includes('dialog-drawer') && info.dialogClass.includes('account-drawer') && info.maskClass.includes('drawer-mask'), { dialogClass: info.dialogClass, maskClass: info.maskClass });
  check(`${label}: 抽屉紧凑高度 <= 420 且贴底全宽`, info.box && info.box.height <= 420 && info.box.height > 180 && Math.abs(info.box.bottom - info.viewportHeight) <= 1 && info.box.left >= -1 && info.box.right <= info.viewportWidth + 1 && Math.abs(info.box.width - info.viewportWidth) <= 0.5, info.box);
  eq(`${label}: 抽屉底色 #F6F7F8 与顶部 20px 圆角`, [info.dialogStyle?.backgroundColor, info.dialogStyle?.borderTopLeftRadius, info.dialogStyle?.borderTopRightRadius, info.dialogStyle?.borderBottomLeftRadius, info.dialogStyle?.borderBottomRightRadius], ['rgb(246, 247, 248)', '20px', '20px', '0px', '0px']);
  eq(`${label}: 遮罩底色 #0E111499`, info.maskStyle?.backgroundColor, 'rgba(14, 17, 20, 0.6)');
  check(`${label}: 打开时 app inert、焦点在 dialog 内、body 锁滚动`, info.appInert === true && info.focusInside === true && info.bodyOverflow === 'hidden', { inert: info.appInert, focusInside: info.focusInside, overflow: info.bodyOverflow });
  eq(`${label}: 账号字段标签`, info.labels.map(item => item.text), ['登录手机号', '当前品牌']);
  check(`${label}: 字段标签 12px muted`, info.labels.every(item => item.style?.fontSize === '12px' && item.style?.color === 'rgb(138, 145, 155)'), info.labels);
  eq(`${label}: 显示登录手机号与当前品牌`, [info.phone, info.brand], [expectedPhone, expectedBrand]);
  check(`${label}: 账号值 15px/500`, info.valueStyle?.fontSize === '15px' && info.valueStyle?.fontWeight === '500', info.valueStyle);
  eq(`${label}: 账号信息卡白底 r14 padding16`, [info.card?.style?.backgroundColor, info.card?.style?.borderTopLeftRadius, info.card?.style?.padding], ['rgb(255, 255, 255)', '14px', '16px']);
  check(`${label}: 账号信息卡分隔线 1px #EAECEF`, info.divider && Math.abs(info.divider.rect?.height - 1) <= 0.5 && info.divider.style?.backgroundColor === 'rgb(234, 236, 239)', info.divider);
  check(`${label}: 切换账号按钮 h48 全宽黑底白字 r10 15/500`, info.switch && info.switch.text === '切换账号' && Math.abs(info.switch.rect.height - 48) <= 0.5 && info.switch.rect.width >= info.viewportWidth - 41 && info.switch.style?.backgroundColor === 'rgb(22, 26, 31)' && info.switch.style?.color === 'rgb(255, 255, 255)' && info.switch.style?.borderTopLeftRadius === '10px' && info.switch.style?.fontSize === '15px' && info.switch.style?.fontWeight === '500', info.switch);
  check(`${label}: 退出登录按钮 h48 全宽浅红底红字 r10 15/500`, info.logout && info.logout.text === '退出登录' && Math.abs(info.logout.rect.height - 48) <= 0.5 && info.logout.rect.width >= info.viewportWidth - 41 && info.logout.style?.backgroundColor === 'rgb(251, 239, 237)' && info.logout.style?.color === 'rgb(176, 74, 66)' && info.logout.style?.borderTopLeftRadius === '10px' && info.logout.style?.fontSize === '15px' && info.logout.style?.fontWeight === '500', info.logout);
  check(`${label}: 把手 36×4 #DDE1E6 与关闭按钮`, info.headBefore?.width === '36px' && info.headBefore?.height === '4px' && info.headBefore?.bg === 'rgb(221, 225, 230)' && info.close?.icon.endsWith('/lucide/x.svg'), { head: info.headBefore, close: info.close });
  check(`${label}: 初始无错误提示且 body 无横向溢出`, info.errorHidden === true && info.errorText === '' && info.bodyScrollWidth <= info.bodyClientWidth + 1, { hidden: info.errorHidden, text: info.errorText, overflow: info.bodyScrollWidth - info.bodyClientWidth });
  return info;
}

async function checkAccountFlow(page, { pagePhone, pageMerchantName = '分页测试工作室' } = {}) {
  check('account: 已传入分页测试合成账号', Boolean(pagePhone), { pagePhone, pageMerchantName });
  // The session-expired flow ends on the login page; log in again with the original synthetic account.
  await loginMobileUi(page, phone, password, 4);
  await click(page, '[data-nav="card"]');
  await page.waitFor(CARD_READY_EXPRESSION, 25000);
  await settle(page);
  const cardBefore = await pageJson(page, '/api/mobile/card');
  const currentSlug = cardBefore.data?.slug || '';
  check('account: 退出前名片数据与 slug 可用', cardBefore.status === 200 && Boolean(currentSlug), { status: cardBefore.status, currentSlug });
  const oldPosterSrc = await page.evaluate("document.querySelector('[data-card-poster-preview]').src");
  check('account: 退出前已生成 750×1200 PNG 海报', oldPosterSrc.startsWith('data:image/png;base64,'));

  setScreen('20-card-account-drawer-390');
  await click(page, '[data-action="card-account"]');
  await page.waitFor("Boolean(document.querySelector('#dialog-root .account-drawer[role=dialog]')) && Boolean(document.querySelector('#dialog-root .account-drawer .account-card'))", 10000);
  await settle(page);
  await checkAccountDrawer(page, 'account-drawer-390');
  await inspectLayout(page, 'account-drawer-390');
  await shot(page, '20-card-account-drawer-390');

  // Escape close restores focus.
  await pressEscape(page);
  await page.waitFor("!document.querySelector('#dialog-root [role=dialog]')", 10000);
  await settle(page);
  eq('account: Escape 关闭抽屉后焦点回到账号按钮', await page.evaluate("document.activeElement?.dataset?.action || ''"), 'card-account');
  eq('account: 关闭抽屉不退出登录', (await pageJson(page, '/api/mobile/auth/session')).status, 200);

  // Close button restores focus.
  setScreen('20-card-account-drawer-390');
  await click(page, '[data-action="card-account"]');
  await page.waitFor("Boolean(document.querySelector('#dialog-root .account-drawer[role=dialog]'))", 10000);
  await settle(page);
  await click(page, '#dialog-root .account-drawer [data-dialog-close]');
  await page.waitFor("!document.querySelector('#dialog-root [role=dialog]')", 10000);
  await settle(page);
  eq('account: 关闭按钮关闭抽屉后焦点回到账号按钮', await page.evaluate("document.activeElement?.dataset?.action || ''"), 'card-account');

  // Mask close restores focus.
  await click(page, '[data-action="card-account"]');
  await page.waitFor("Boolean(document.querySelector('#dialog-root .account-drawer[role=dialog]'))", 10000);
  await settle(page);
  await clickAt(page, 4, 4);
  await page.waitFor("!document.querySelector('#dialog-root [role=dialog]')", 10000);
  await settle(page);
  eq('account: 点击遮罩关闭抽屉后焦点回到账号按钮', await page.evaluate("document.activeElement?.dataset?.action || ''"), 'card-account');

  // 500 failure keeps drawer open with retryable error and session intact.
  await click(page, '[data-action="card-account"]');
  await page.waitFor("Boolean(document.querySelector('#dialog-root .account-drawer[role=dialog]'))", 10000);
  await settle(page);
  await page.evaluate("window.__accountDialog = document.querySelector('#dialog-root .account-drawer[role=dialog]')");
  const logMark500 = expectedHttpStatusLogs.length;
  addHold({ method: 'POST', path: '/api/mobile/auth/logout' });
  await click(page, '[data-account-action="logout"]');
  const held500 = await waitForHeld(entry => entry.label === 'mobile' && entry.method === 'POST' && entry.path === '/api/mobile/auth/logout');
  await page.waitFor("document.querySelector('[data-account-action=\"logout\"]')?.disabled === true", 5000);
  const busy500 = await page.evaluate(`(() => { const d = document.querySelector('#dialog-root .account-drawer'); return { same: d === window.__accountDialog, ariaBusy: d?.getAttribute('aria-busy'), buttons: [...(d?.querySelectorAll('button') || [])].map(b => ({ text: (b.textContent.trim() || b.getAttribute('aria-label') || ''), disabled: b.disabled })) }; })()`);
  check('account: 退出请求在途时抽屉保持、按钮禁用且 aria-busy', busy500.same === true && busy500.ariaBusy === 'true' && busy500.buttons.length > 0 && busy500.buttons.every(button => button.disabled === true), busy500);
  await fulfillHeld(held500, 500, { error: { code: 'local_test_failure', message: '服务器暂时不可用，请稍后重试。' } });
  await page.waitFor("Boolean(document.querySelector('#dialog-root [data-panel-error]:not([hidden])')) && (document.querySelector('#dialog-root [data-panel-error]')?.textContent || '').includes('服务器暂时不可用，请稍后重试。')", 10000);
  await settle(page);
  const after500 = await page.evaluate(`(() => { const d = document.querySelector('#dialog-root .account-drawer'); const err = d?.querySelector('[data-panel-error]'); return { same: d === window.__accountDialog, open: Boolean(d), errorHidden: err?.hidden, errorText: err?.textContent.trim() || '', buttons: [...(d?.querySelectorAll('button') || [])].map(b => ({ text: (b.textContent.trim() || b.getAttribute('aria-label') || ''), disabled: b.disabled })), stillCard: Boolean(document.querySelector('[data-card-poster-preview]')), storage: localStorage.getItem('card-mobile-phone') }; })()`);
  check('account: 退出接口 500 时抽屉保持、显示错误且按钮恢复可重试', after500.same === true && after500.open === true && after500.errorHidden === false && after500.errorText.includes('服务器暂时不可用，请稍后重试。') && after500.buttons.filter(button => ['切换账号', '退出登录'].includes(button.text)).length === 2 && after500.buttons.filter(button => ['切换账号', '退出登录'].includes(button.text)).every(button => button.disabled === false) && after500.stillCard === true && after500.storage === phone, after500);
  eq('account: 500 失败后会话仍有效', (await pageJson(page, '/api/mobile/auth/session')).status, 200);
  const log500 = expectedHttpStatusLogs.slice(logMark500).filter(line => /status of 500/.test(line));
  check('account: 故意 500 仅产生一条预期 500 日志', log500.length === 1, { newLogs: expectedHttpStatusLogs.slice(logMark500) });
  expectedServerFailureLogs.push(...log500);

  // Network failure keeps drawer open with retryable error and session intact.
  const netLogMark = expectedHttpStatusLogs.length;
  addHold({ method: 'POST', path: '/api/mobile/auth/logout' });
  await click(page, '[data-account-action="logout"]');
  const heldNet = await waitForHeld(entry => entry.label === 'mobile' && entry.method === 'POST' && entry.path === '/api/mobile/auth/logout');
  await page.call('Fetch.failRequest', { requestId: heldNet.requestId, errorReason: 'Failed' }).catch(() => {});
  await page.waitFor("Boolean(document.querySelector('#dialog-root [data-panel-error]:not([hidden])')) && /重试/.test(document.querySelector('#dialog-root [data-panel-error]')?.textContent || '')", 10000);
  await settle(page);
  const afterNet = await page.evaluate(`(() => { const d = document.querySelector('#dialog-root .account-drawer'); const err = d?.querySelector('[data-panel-error]'); return { same: d === window.__accountDialog, open: Boolean(d), errorHidden: err?.hidden, errorText: err?.textContent.trim() || '', buttons: [...(d?.querySelectorAll('button') || [])].map(b => ({ text: (b.textContent.trim() || b.getAttribute('aria-label') || ''), disabled: b.disabled })), stillCard: Boolean(document.querySelector('[data-card-poster-preview]')), storage: localStorage.getItem('card-mobile-phone') }; })()`);
  check('account: 退出接口网络错误时抽屉保持、显示错误且按钮恢复可重试', afterNet.same === true && afterNet.open === true && afterNet.errorHidden === false && /连接失败|当前离线/.test(afterNet.errorText) && afterNet.buttons.filter(button => ['切换账号', '退出登录'].includes(button.text)).length === 2 && afterNet.buttons.filter(button => ['切换账号', '退出登录'].includes(button.text)).every(button => button.disabled === false) && afterNet.stillCard === true && afterNet.storage === phone, afterNet);
  eq('account: 网络错误失败后会话仍有效', (await pageJson(page, '/api/mobile/auth/session')).status, 200);
  // Record the expected net::ERR_FAILED log lines so wrap-up only tolerates this deliberate probe.
  expectedServerFailureLogs.push(...expectedHttpStatusLogs.slice(netLogMark));

  // Real logout: POST /api/mobile/auth/logout -> 204, back to login, session 401.
  const logoutRespMark = await page.evaluate("window.__apiResponses.filter(r => r.method === 'POST' && /\\/api\\/mobile\\/auth\\/logout$/.test(r.url)).length");
  await click(page, '[data-account-action="logout"]');
  await page.waitFor("Boolean(document.querySelector('#login-form')) && !document.querySelector('.bottom-nav') && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  await pending(120);
  const logoutAfter = await accountSessionState(page);
  const logoutRespNew = await page.evaluate(`window.__apiResponses.filter(r => r.method === 'POST' && /\\/api\\/mobile\\/auth\\/logout$/.test(r.url)).slice(${logoutRespMark})`);
  eq('account: 退出登录新增一次 POST /api/mobile/auth/logout 且返回 204', logoutRespNew.map(item => item.status), [204]);
  check('account: 退出登录后回到登录页并清空私有界面/弹层/loading', logoutAfter.login === true && logoutAfter.bottomNav === false && logoutAfter.appShell === false && logoutAfter.homeHeader === false && logoutAfter.poster === false && logoutAfter.cardContent === false && logoutAfter.dialogs === 0 && logoutAfter.dialogChildren === 0 && logoutAfter.sheets === 0 && logoutAfter.loading === false, logoutAfter);
  eq('account: 退出登录清空本地登录手机号', logoutAfter.localPhone, null);
  check('account: 退出登录 toast 提示已退出登录', logoutAfter.toast.includes('已退出登录'), logoutAfter.toast);
  const [sessionAfterLogout, homeAfterLogout] = await page.evaluate("Promise.all([fetch('/api/mobile/auth/session', { cache: 'no-store' }).then(r => r.status), fetch('/api/mobile/home', { cache: 'no-store' }).then(r => r.status)])");
  eq('account: 退出登录后受保护会话与业务接口 401', [sessionAfterLogout, homeAfterLogout], [401, 401]);
  await page.navigate(base + '/m/');
  await page.waitFor("Boolean(document.querySelector('#login-form')) && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  const afterLogoutReload = await accountSessionState(page);
  check('account: 退出登录后刷新仍停留登录页且无旧海报/手机号', afterLogoutReload.login === true && afterLogoutReload.poster === false && afterLogoutReload.cardContent === false && afterLogoutReload.localPhone === null && afterLogoutReload.dialogs === 0, afterLogoutReload);

  // Switch account: also POST logout, return to login focused on empty phone input.
  await loginMobileUi(page, phone, password, 4);
  await click(page, '[data-nav="card"]');
  await page.waitFor(CARD_READY_EXPRESSION, 25000);
  await settle(page);
  await page.evaluate("document.querySelector('#toast').textContent = ''");
  await click(page, '[data-action="card-account"]');
  await page.waitFor("Boolean(document.querySelector('#dialog-root .account-drawer[role=dialog]'))", 10000);
  await settle(page);
  const switchRespMark = await page.evaluate("window.__apiResponses.filter(r => r.method === 'POST' && /\\/api\\/mobile\\/auth\\/logout$/.test(r.url)).length");
  await click(page, '[data-account-action="switch"]');
  await page.waitFor("Boolean(document.querySelector('#login-form')) && !document.querySelector('.bottom-nav') && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  await pending(120);
  const switchAfter = await accountSessionState(page);
  const switchRespNew = await page.evaluate(`window.__apiResponses.filter(r => r.method === 'POST' && /\\/api\\/mobile\\/auth\\/logout$/.test(r.url)).slice(${switchRespMark})`);
  eq('account: 切换账号调用 POST /api/mobile/auth/logout 返回 204', switchRespNew.map(item => item.status), [204]);
  check('account: 切换账号回到登录页、清空旧状态、不提示已退出登录并聚焦空手机号', switchAfter.login === true && switchAfter.bottomNav === false && switchAfter.poster === false && switchAfter.localPhone === null && switchAfter.dialogs === 0 && !switchAfter.toast.includes('已退出登录') && switchAfter.phoneFocused === true && switchAfter.phoneInputValue === '', switchAfter);
  const [sessionAfterSwitch, homeAfterSwitch] = await page.evaluate("Promise.all([fetch('/api/mobile/auth/session', { cache: 'no-store' }).then(r => r.status), fetch('/api/mobile/home', { cache: 'no-store' }).then(r => r.status)])");
  eq('account: 切换账号后旧会话失效 401', [sessionAfterSwitch, homeAfterSwitch], [401, 401]);

  // Login with another synthetic account and verify no old account cache leaks in.
  await loginMobileUi(page, pagePhone, password, 20);
  eq('account: 另一合成账号登录后 localStorage 手机号为新账号', await page.evaluate("localStorage.getItem('card-mobile-phone')"), pagePhone);
  await click(page, '[data-nav="card"]');
  await page.waitFor(CARD_READY_EXPRESSION, 25000);
  await settle(page);
  const newAccountCard = await page.evaluate(`(() => {
    const link = document.querySelector('[data-card-link]')?.textContent || '';
    const poster = document.querySelector('[data-card-poster-preview]');
    return {
      heading: document.querySelector('.merchant-name')?.textContent.trim() || '',
      link,
      slug: link.split('/').pop(),
      poster: poster?.src || '',
      posterIsPng: Boolean(poster && poster.src.startsWith('data:image/png;base64,')),
      oldSlugPresent: document.documentElement.innerHTML.includes(${JSON.stringify(currentSlug)}),
      oldPosterPresent: [...document.querySelectorAll('img')].some(img => (img.getAttribute('src') || '') === ${JSON.stringify(oldPosterSrc)}),
    };
  })()`);
  eq('account: 新账号名片页顶栏显示新品牌名', newAccountCard.heading, pageMerchantName);
  check('account: 新账号名片 slug 不同且页面无旧 slug/旧海报缓存', Boolean(newAccountCard.slug) && newAccountCard.slug !== currentSlug && newAccountCard.link.endsWith('/c/' + newAccountCard.slug) && newAccountCard.posterIsPng === true && newAccountCard.poster !== oldPosterSrc && newAccountCard.oldSlugPresent === false && newAccountCard.oldPosterPresent === false, newAccountCard);
  await click(page, '[data-action="card-account"]');
  await page.waitFor("Boolean(document.querySelector('#dialog-root .account-drawer[role=dialog]')) && Boolean(document.querySelector('#dialog-root .account-drawer .account-card'))", 10000);
  await settle(page);
  await checkAccountDrawer(page, 'account-drawer-new-account', { expectedPhone: pagePhone, expectedBrand: pageMerchantName });

  // 401 from logout is treated as an already-expired session and clears local state.
  await page.call('Network.clearBrowserCookies');
  addHold({ method: 'POST', path: '/api/mobile/auth/logout' });
  await click(page, '[data-account-action="logout"]');
  const held401 = await waitForHeld(entry => entry.label === 'mobile' && entry.method === 'POST' && entry.path === '/api/mobile/auth/logout');
  await fulfillHeld(held401, 401, { error: { code: 'mobile_session_expired', message: '登录已失效，请重新登录。' } });
  await page.waitFor("Boolean(document.querySelector('#login-form')) && !document.querySelector('.bottom-nav') && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  await pending(120);
  const afterLogout401 = await accountSessionState(page);
  check('account: 退出接口返回 401 时按会话失效清空并回到登录页', afterLogout401.login === true && afterLogout401.bottomNav === false && afterLogout401.poster === false && afterLogout401.cardContent === false && afterLogout401.localPhone === null && afterLogout401.dialogs === 0 && afterLogout401.dialogChildren === 0 && afterLogout401.loading === false, afterLogout401);
  const [sessionAfter401, homeAfter401] = await page.evaluate("Promise.all([fetch('/api/mobile/auth/session', { cache: 'no-store' }).then(r => r.status), fetch('/api/mobile/home', { cache: 'no-store' }).then(r => r.status)])");
  eq('account: 401 清空后受保护接口 401', [sessionAfter401, homeAfter401], [401, 401]);
  await page.navigate(base + '/m/');
  await page.waitFor("Boolean(document.querySelector('#login-form')) && !document.querySelector('.loading-state')", 15000);
  await settle(page);
  const after401Reload = await accountSessionState(page);
  check('account: 401 清空后刷新仍停留登录页且无旧数据', after401Reload.login === true && after401Reload.poster === false && after401Reload.cardContent === false && after401Reload.localPhone === null, after401Reload);
  performanceMetrics.push({ label: 'account-flow', kind: 'drawer-logout-switch', logoutStatus: 204, switchStatus: 204, expiryStatus: 401, expected500Logs: log500.length });
}

/* ---------- Dialog drawers & modals ---------- */
async function dialogInfo(page) {
  return page.evaluate(`(() => { ${DOM_HELPERS}
    const mask = document.querySelector('#dialog-root .dialog-mask');
    const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]');
    if (!dialog) return null;
    const head = dialog.querySelector('.dialog-head');
    const close = dialog.querySelector('[data-dialog-close]');
    const foot = dialog.querySelector('.dialog-foot');
    const body = dialog.querySelector('.dialog-body');
    const headBefore = head ? getComputedStyle(head, '::before') : null;
    const closeBefore = close ? getComputedStyle(close, '::before') : null;
    let bodyScroll = null;
    if (body) {
      const footBefore = foot ? rect(foot) : null;
      const beforeTop = body.scrollTop;
      body.scrollTop = body.scrollHeight;
      const scrolled = body.scrollTop;
      const footAfter = foot ? rect(foot) : null;
      body.scrollTop = beforeTop;
      bodyScroll = {
        scrollable: body.scrollHeight > body.clientHeight + 1,
        moved: scrolled > 0,
        footStable: !footBefore || !footAfter || Math.abs(footBefore.bottom - footAfter.bottom) <= 1
      };
    }
    return {
      viewportWidth: innerWidth, viewportHeight: innerHeight,
      title: dialog.querySelector('#dialog-title')?.textContent || '',
      titleStyle: style(dialog.querySelector('#dialog-title')),
      dialogClass: dialog.className, maskClass: mask?.className || '',
      maskStyle: style(mask), box: rect(dialog), style: style(dialog),
      head: head ? { rect: rect(head), beforeWidth: headBefore.width, beforeHeight: headBefore.height, beforeBg: headBefore.backgroundColor, beforeContent: headBefore.content } : null,
      close: close ? { rect: rect(close), beforeWidth: closeBefore.width, beforeHeight: closeBefore.height, beforeBg: closeBefore.backgroundColor, icon: close.querySelector('img')?.getAttribute('src') || '', text: close.textContent.trim() } : null,
      foot: foot ? { rect: rect(foot), style: style(foot), buttons: [...foot.querySelectorAll('button')].map(b => ({ text: b.textContent.trim(), rect: rect(b), style: style(b), disabled: b.disabled, action: b.dataset.showcaseSave !== undefined ? 'showcase-save' : b.dataset.questionnaireSave !== undefined ? 'questionnaire-save' : b.dataset.notificationSave !== undefined ? 'notification-save' : '' })) } : null,
      body: body ? { rect: rect(body), scrollHeight: body.scrollHeight, clientHeight: body.clientHeight, scrollWidth: body.scrollWidth, clientWidth: body.clientWidth, style: style(body), overflowY: getComputedStyle(body).overflowY, scrollTest: bodyScroll } : null,
      appInert: Boolean(document.querySelector('#app')?.inert || document.querySelector('#app')?.hasAttribute('inert')),
      bodyOverflow: document.body.style.overflow,
      text: dialog.innerText
    };
  })()`);
}

function verifyDrawerCommon(info, { title, labelPrefix = '' }) {
  const prefix = labelPrefix ? `${labelPrefix}: ` : '';
  check(`${prefix}底部抽屉存在`, Boolean(info), info);
  if (!info) return;
  eq(`${prefix}抽屉标题`, info.title, title);
  check(`${prefix}使用 dialog-drawer 底部抽屉`, info.dialogClass.includes('dialog-drawer') && info.maskClass.includes('drawer-mask'), { dialogClass: info.dialogClass, maskClass: info.maskClass });
  eq(`${prefix}遮罩底色 #0E111499`, info.maskStyle?.backgroundColor, 'rgba(14, 17, 20, 0.6)');
  check(`${prefix}遮罩底部对齐`, ['flex-end', 'flow-end'].includes(info.maskStyle?.alignItems), info.maskStyle?.alignItems);
  nearCheck(`${prefix}抽屉贴底`, info.box?.bottom, info.viewportHeight, 1);
  check(`${prefix}抽屉左右不超出视口`, info.box?.left >= -1 && info.box?.right <= info.viewportWidth + 1, info.box);
  nearCheck(`${prefix}抽屉宽度等于视口`, info.box?.width, info.viewportWidth, 0.5);
  eq(`${prefix}抽屉左上/右上圆角 20px`, [info.style?.borderTopLeftRadius, info.style?.borderTopRightRadius], ['20px', '20px']);
  eq(`${prefix}抽屉左下/右下圆角 0px`, [info.style?.borderBottomLeftRadius, info.style?.borderBottomRightRadius], ['0px', '0px']);
  eq(`${prefix}抽屉底色 #F6F7F8`, info.style?.backgroundColor, 'rgb(246, 247, 248)');
  check(`${prefix}抽屉高度 >= 65% 视口`, info.box.height >= info.viewportHeight * 0.65 - 1.5, { height: info.box.height, min: info.viewportHeight * 0.65 });
  check(`${prefix}抽屉高度 <= 88% 视口`, info.box.height <= info.viewportHeight * 0.88 + 1.5, { height: info.box.height, max: info.viewportHeight * 0.88 });
  check(`${prefix}内容区 overflow-y auto`, info.body?.overflowY === 'auto', info.body);
  if (info.body?.scrollTest?.scrollable) {
    check(`${prefix}内容过长时内容区可滚动且底栏固定`, info.body.scrollTest.moved && info.body.scrollTest.footStable, info.body.scrollTest);
  }
  check(`${prefix}底栏固定在抽屉底部`, info.foot && Math.abs(info.foot.rect.bottom - info.box.bottom) <= 1, { foot: info.foot?.rect, box: info.box });
  check(`${prefix}关闭按钮完整位于抽屉内且不贴边`, info.close && info.close.rect.left >= info.box.left - 0.5 && info.close.rect.right <= info.box.right - 8 + 0.5 && info.close.rect.top >= info.box.top - 0.5 && info.close.rect.bottom <= info.box.bottom + 0.5, { close: info.close?.rect, box: info.box });
  eq(`${prefix}抽屉把手 36×4 #DDE1E6`, [info.head?.beforeWidth, info.head?.beforeHeight, info.head?.beforeBg], ['36px', '4px', 'rgb(221, 225, 230)']);
  eq(`${prefix}标题字号 17px`, info.titleStyle?.fontSize, '17px');
  eq(`${prefix}标题字重 600`, info.titleStyle?.fontWeight, '600');
  check(`${prefix}关闭按钮热区 >= 43×43`, info.close && info.close.rect.height >= 43 && info.close.rect.width >= 43, info.close);
  eq(`${prefix}关闭按钮视觉圆 32×32`, [info.close?.beforeWidth, info.close?.beforeHeight], ['32px', '32px']);
  check(`${prefix}打开抽屉时 app 处于 inert`, info.appInert === true, info.appInert);
  eq(`${prefix}打开抽屉时锁定 body 滚动`, info.bodyOverflow, 'hidden');
  check(`${prefix}底栏存在且顶线 #EAECEF`, info.foot && info.foot.style.borderTopWidth === '1px' && info.foot.style.borderTopColor === 'rgb(234, 236, 239)', info.foot);
  check(`${prefix}底栏无取消按钮`, info.foot && !info.foot.buttons.some(button => /取消/.test(button.text)), info.foot?.buttons?.map(button => button.text));
  check(`${prefix}抽屉 body 无横向溢出`, info.body && info.body.scrollWidth <= info.body.clientWidth + 1, info.body);
}

async function checkShowcaseDrawer(page, label = 'showcase', expected = {}) {
  const expect = {
    columnTexts: ['新款（4）', '热销（4）'],
    summary: '4',
    checkedIds: [seeded.p1.id, seeded.p2.id, seeded.p3.id, seeded.p4.id].sort(),
    uncheckedIds: [],
    allChecked: 'true',
    ...expected
  };
  const info = await dialogInfo(page);
  verifyDrawerCommon(info, { title: '对外展示设置', labelPrefix: label });
  const detail = await page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]');
    if (!dialog) return null;
    const cards = [...dialog.querySelectorAll('.panel-card')].map(card => ({ rect: rect(card), style: style(card), title: card.querySelector('.panel-title')?.textContent.trim() || '', hint: card.querySelector('.panel-hint')?.textContent.trim() || '' }));
    const columns = [...dialog.querySelectorAll('[data-showcase-column]')].map(b => ({ id: b.dataset.showcaseColumn, text: b.querySelector('.showcase-column-inner')?.textContent.trim() || b.textContent.trim(), selected: b.getAttribute('aria-selected'), role: b.getAttribute('role'), rect: rect(b), style: style(b) }));
    const categoriesWrap = dialog.querySelector('.showcase-categories');
    const categories = [...dialog.querySelectorAll('[data-showcase-category]')].map(b => ({ id: b.dataset.showcaseCategory, text: b.querySelector('.showcase-category-inner')?.textContent.trim() || b.textContent.trim(), pressed: b.getAttribute('aria-pressed'), rect: rect(b), innerRect: rect(b.querySelector('.showcase-category-inner')), innerStyle: style(b.querySelector('.showcase-category-inner')), style: style(b) }));
    const all = dialog.querySelector('[data-showcase-all]');
    const visual = all?.querySelector('.checkbox-visual');
    const allRow = dialog.querySelector('.showcase-all-row');
    const summary = dialog.querySelector('[data-showcase-summary]');
    const save = dialog.querySelector('[data-showcase-save]');
    const reset = dialog.querySelector('[data-showcase-reset]');
    const rows = [...dialog.querySelectorAll('[data-showcase-product]')].map(b => {
      const value = b.dataset.showcaseProduct || '';
      const index = value.indexOf(':');
      const thumb = b.querySelector('.showcase-thumb');
      const checkbox = b.querySelector('.checkbox-visual');
      const stateEl = b.querySelector('.showcase-row-state');
      return { value, column: value.slice(0, index), id: value.slice(index + 1), checked: b.getAttribute('aria-checked'), role: b.getAttribute('role'), rect: rect(b), name: b.querySelector('.showcase-row-name')?.textContent.trim() || '', state: stateEl?.textContent.trim() || '', stateStyle: style(stateEl), thumbRect: rect(thumb), thumbStyle: style(thumb), checkboxRect: rect(checkbox), checkboxStyle: style(checkbox), checkboxClasses: checkbox ? [...checkbox.classList] : [] };
    });
    return {
      cards, columns, categories, rows,
      categoriesRole: categoriesWrap?.getAttribute('role') || '',
      categoriesLabel: categoriesWrap?.getAttribute('aria-label') || '',
      all: all ? { checked: all.getAttribute('aria-checked'), role: all.getAttribute('role'), text: all.textContent.trim(), rect: rect(all), disabled: all.disabled, checkboxRect: rect(visual), checkboxStyle: style(visual), visualClasses: visual ? [...visual.classList] : [], mixedLine: visual ? getComputedStyle(visual, '::after').content : '', hasCheckIcon: Boolean(visual?.querySelector('.icon')) } : null,
      allRowText: allRow?.textContent.trim() || '',
      summary: summary ? { text: summary.textContent.trim(), columns: summary.dataset.columns, products: summary.dataset.products, rect: rect(summary), style: style(summary) } : null,
      reset: reset ? { text: reset.textContent.trim(), rect: rect(reset) } : null,
      save: save ? { text: save.textContent.trim(), rect: rect(save), style: style(save), disabled: save.disabled } : null,
      footButtons: [...dialog.querySelectorAll('.dialog-foot button')].map(b => b.textContent.trim()),
      hasTagsUi: Boolean(dialog.querySelector('[data-tags-section], [data-product-tag], [data-action="new-tag"], [data-action="reload-tags"], .tag-chip')),
      inputCount: dialog.querySelectorAll('input, textarea, select, [contenteditable="true"]').length
    };
  })()`);
  eq(`${label}: 内容两张白卡`, detail?.cards?.length, 2);
  check(`${label}: 白卡样式 r14 pad16`, (detail?.cards || []).every(card => card.style.backgroundColor === 'rgb(255, 255, 255)' && card.style.borderTopLeftRadius === '14px' && card.style.padding === '16px'), detail?.cards);
  eq(`${label}: 第一卡标题与提示`, [detail?.cards?.[0]?.title, detail?.cards?.[0]?.hint], ['展示栏目', '按栏目勾选对外展示款式']);
  eq(`${label}: 栏目分段数量为 2（商家只读）`, detail?.columns?.map(column => column.id), ['new', 'hot']);
  eq(`${label}: 栏目分段文案与计数`, detail?.columns?.map(column => column.text), expect.columnTexts);
  check(`${label}: 栏目分段 tab 选中态/h44/r10/字号 12/字重 500`, (detail?.columns || []).every((column, index) => column.role === 'tab' && column.selected === (index === 0 ? 'true' : 'false') && Math.abs(column.rect.height - 44) <= 0.5 && column.style.borderTopLeftRadius === '10px' && column.style.fontSize === '12px' && column.style.fontWeight === '500'), detail?.columns);
  const activeColumn = (detail?.columns || [])[0];
  const inactiveColumn = (detail?.columns || [])[1];
  check(`${label}: 选中栏目深色底白字、未选 surface 底 1px #DDE1E6 描边 ink-2`, activeColumn && activeColumn.style.backgroundColor === 'rgb(22, 26, 31)' && activeColumn.style.color === 'rgb(255, 255, 255)' && inactiveColumn && inactiveColumn.style.backgroundColor === 'rgb(255, 255, 255)' && inactiveColumn.style.borderTopWidth === '1px' && inactiveColumn.style.borderTopColor === 'rgb(221, 225, 230)' && inactiveColumn.style.color === 'rgb(77, 85, 95)', { active: activeColumn?.style, inactive: inactiveColumn?.style });
  check(`${label}: 栏目名称只读（无输入/可编辑控件）且无旧标签 UI`, detail && detail.inputCount === 0 && detail.hasTagsUi === false, { inputCount: detail?.inputCount, hasTagsUi: detail?.hasTagsUi });
  check(`${label}: 第二卡分类横滑栏 group 与 全部+3 分类胶囊`, detail && detail.categoriesRole === 'group' && detail.categoriesLabel === '按分类筛选' && JSON.stringify(detail.categories.map(item => item.text)) === JSON.stringify(['全部', ...EXPECTED_CATEGORY_NAMES]), { role: detail?.categoriesRole, label: detail?.categoriesLabel, categories: detail?.categories?.map(item => item.text) });
  check(`${label}: 分类胶囊默认全部选中，视觉 h30 热区 >=43，r14/字号 12，选中深色底白字、未选 page 底 ink-2`, (detail?.categories || []).length === 4 && detail.categories.every((item, index) => item.pressed === (index === 0 ? 'true' : 'false') && Math.abs(item.innerRect.height - 30) <= 0.5 && item.rect.height >= 43 && item.innerStyle.borderTopLeftRadius === '14px' && item.innerStyle.fontSize === '12px') && detail.categories[0].innerStyle.backgroundColor === 'rgb(22, 26, 31)' && detail.categories[0].innerStyle.color === 'rgb(255, 255, 255)' && detail.categories.slice(1).every(item => item.innerStyle.backgroundColor === 'rgb(246, 247, 248)' && item.innerStyle.color === 'rgb(77, 85, 95)'), detail?.categories);
  const all = detail?.all;
  const allStateOk = all && all.role === 'checkbox' && all.checked === expect.allChecked && all.text.includes('全选当前分类款式') && all.rect.height >= 43;
  const allVisualOk = all && (expect.allChecked === 'true'
    ? all.visualClasses.includes('is-checked') && !all.visualClasses.includes('is-mixed') && all.hasCheckIcon === true && all.checkboxStyle.backgroundColor === 'rgb(22, 26, 31)'
    : expect.allChecked === 'mixed'
      ? all.visualClasses.includes('is-mixed') && !all.visualClasses.includes('is-checked') && all.hasCheckIcon === false && all.mixedLine !== 'none' && all.mixedLine !== 'normal' && all.checkboxStyle.borderTopColor === 'rgb(22, 26, 31)' && all.checkboxStyle.backgroundColor === 'rgb(255, 255, 255)'
      : !all.visualClasses.includes('is-checked') && !all.visualClasses.includes('is-mixed') && all.hasCheckIcon === false && all.checkboxStyle.backgroundColor === 'rgb(255, 255, 255)');
  check(`${label}: 全选当前分类复选框三态（${expect.allChecked}）`, allStateOk && allVisualOk, all);
  check(`${label}: 全选行提示「取消勾选可隐藏单款」`, detail?.allRowText?.includes('取消勾选可隐藏单款') === true, detail?.allRowText);
  check(`${label}: 全选复选框 18×18 r5`, all && Math.abs(all.checkboxRect.width - 18) <= 0.5 && Math.abs(all.checkboxRect.height - 18) <= 0.5 && all.checkboxStyle.borderTopLeftRadius === '5px', all);
  eq(`${label}: 款式列表 4 款均为当前栏目`, detail?.rows?.length, 4);
  check(`${label}: 款式行仅属于当前 new 栏目`, (detail?.rows || []).every(row => row.column === 'new'), detail?.rows?.map(row => row.value));
  const expectedNames = EXPECTED_PRODUCTS.map(product => `${product.name} · NO. ${product.sku}`).sort();
  eq(`${label}: 款式行名称与货号集合`, (detail?.rows || []).map(row => row.name).sort(), expectedNames);
  const checkedRows = (detail?.rows || []).filter(row => row.checked === 'true').map(row => row.id).sort();
  const uncheckedRows = (detail?.rows || []).filter(row => row.checked === 'false').map(row => row.id).sort();
  eq(`${label}: 当前栏已展示款集合`, checkedRows, expect.checkedIds.slice().sort());
  eq(`${label}: 当前栏未展示款集合`, uncheckedRows, expect.uncheckedIds.slice().sort());
  for (const [index, row] of (detail?.rows || []).entries()) {
    const isChecked = row.checked === 'true';
    check(`${label}: 款式行#${index + 1} role/状态文案与配色`, row.role === 'checkbox' && row.state === (isChecked ? '展示中' : '未展示') && row.stateStyle.fontSize === '11px' && row.stateStyle.color === (isChecked ? 'rgb(77, 85, 95)' : 'rgb(138, 145, 155)'), row);
    check(`${label}: 款式行#${index + 1} 高 >= 56px`, row.rect.height >= 56 - 0.5, row.rect);
    check(`${label}: 款式行#${index + 1} 缩略图 44×44 r6`, Math.abs(row.thumbRect.width - 44) <= 0.5 && Math.abs(row.thumbRect.height - 44) <= 0.5 && row.thumbStyle.borderTopLeftRadius === '6px', row.thumbRect);
    check(`${label}: 款式行#${index + 1} 复选框 18×18 与选中态`, Math.abs(row.checkboxRect.width - 18) <= 0.5 && Math.abs(row.checkboxRect.height - 18) <= 0.5 && row.checkboxStyle.borderTopLeftRadius === '5px' && row.checkboxClasses.includes('is-checked') === isChecked && row.checkboxStyle.backgroundColor === (isChecked ? 'rgb(22, 26, 31)' : 'rgb(255, 255, 255)'), { classes: row.checkboxClasses, style: row.checkboxStyle });
  }
  eq(`${label}: 底栏统计文案`, detail?.summary?.text, `已选展示 ${expect.summary} 款`);
  check(`${label}: 底栏统计 data-columns=2 与 data-products 并集去重数`, detail?.summary?.columns === '2' && detail?.summary?.products === expect.summary && Math.abs(detail.summary.rect.height - 48) <= 0.5 && detail.summary.style.fontSize === '11px' && detail.summary.style.color === 'rgb(138, 145, 155)', detail?.summary);
  check(`${label}: 底栏无重置按钮（仅保存修改）`, detail?.reset === null && JSON.stringify(detail?.footButtons) === JSON.stringify(['保存修改']), { reset: detail?.reset, buttons: detail?.footButtons });
  eq(`${label}: 保存修改按钮文案`, detail?.save?.text, '保存修改');
  const footPadding = info.viewportWidth <= 350 ? 16 : 20;
  check(`${label}: 保存修改按钮全宽高 48px 深色 r10`, detail?.save && Math.abs(detail.save.rect.height - 48) <= 0.5 && Math.abs(detail.save.rect.width - (info.viewportWidth - footPadding * 2)) <= 2 && detail.save.style.backgroundColor === 'rgb(22, 26, 31)' && detail.save.style.color === 'rgb(255, 255, 255)' && detail.save.style.borderTopLeftRadius === '10px' && detail.save.disabled === false, detail?.save);
}

async function checkQuestionnaireDrawer(page, label = 'questionnaire') {
  const info = await dialogInfo(page);
  verifyDrawerCommon(info, { title: '访客问卷设置', labelPrefix: label });
  const detail = await page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]');
    if (!dialog) return null;
    const switchBtn = dialog.querySelector('[data-questionnaire-enabled]');
    const rows = [...dialog.querySelectorAll('[data-questionnaire-row]')].map(row => {
      const input = row.querySelector('[data-q-label]');
      const required = row.querySelector('[data-q-required]');
      const remove = row.querySelector('[data-q-delete]');
      const badge = required?.querySelector('.q-required-inner');
      return { index: row.dataset.questionnaireRow, value: input?.value, maxLength: input?.getAttribute('maxlength'), inputRect: rect(input), inputStyle: style(input), requiredText: required?.textContent.trim() || '', requiredPressed: required?.getAttribute('aria-pressed'), requiredRect: rect(required), badgeRect: rect(badge), badgeStyle: style(badge), deleteRect: rect(remove), deleteIcon: remove?.querySelector('img')?.getAttribute('src') || '' };
    });
    const add = dialog.querySelector('[data-q-add]');
    const save = dialog.querySelector('[data-questionnaire-save]');
    return {
      viewportWidth: innerWidth,
      text: dialog.innerText,
      switch: switchBtn ? { checked: switchBtn.getAttribute('aria-checked'), role: switchBtn.getAttribute('role'), rect: rect(switchBtn), trackRect: rect(switchBtn.querySelector('.switch-track')), knobRect: rect(switchBtn.querySelector('.switch-knob')) } : null,
      labels: [...dialog.querySelectorAll('.panel-switch-label, .panel-title, .panel-hint, .hint')].map(el => el.textContent.trim()),
      hints: [...dialog.querySelectorAll('.hint')].map(el => el.textContent.trim()),
      rows, add: add ? { text: add.textContent.trim(), rect: rect(add), style: style(add), disabled: add.disabled, icon: add.querySelector('img')?.getAttribute('src') || '' } : null,
      save: save ? { text: save.textContent.trim(), rect: rect(save), style: style(save) } : null,
      hasCancel: [...dialog.querySelectorAll('.dialog-foot button')].some(b => /取消/.test(b.textContent))
    };
  })()`);
  const removedQuestionnaireHints = ['开启后，访客需填写问卷才可查看联系方式。', '访客无需填写，直接查看联系方式。'];
  check(`${label}: 开关文案存在`, detail?.labels?.includes('解锁联系方式前需填写问卷'), detail?.labels);
  check(`${label}: 总开关开启状态`, detail?.switch && detail.switch.role === 'switch' && detail.switch.checked === 'true' && detail.switch.rect.height >= 43, detail?.switch);
  check(`${label}: 总开关轨道 40×24 深色`, detail?.switch && Math.abs(detail.switch.trackRect.width - 40) <= 0.5 && Math.abs(detail.switch.trackRect.height - 24) <= 0.5, detail?.switch);
  check(`${label}: 开启态不显示已删开启/关闭说明`, removedQuestionnaireHints.every(text => !detail?.text?.includes(text)) && (detail?.hints || []).every(text => !removedQuestionnaireHints.includes(text)), { text: detail?.text?.slice(0, 200), hints: detail?.hints });
  check(`${label}: 问题标题与最多 6 项提示`, detail?.labels?.includes('自定义留资问题') && detail?.labels?.includes('最多可添加 6 项'), detail?.labels);
  eq(`${label}: 问题行数量为 3`, detail?.rows?.length, 3);
  eq(`${label}: 问题文案`, detail?.rows?.map(row => row.value), ['您的称呼', '微信号', '采购渠道/店铺名']);
  for (const [index, row] of (detail?.rows || []).entries()) {
    check(`${label}: 问题#${index + 1} 输入框 >= 43px 且 maxlength=40`, row.inputRect?.height >= 43 && row.maxLength === '40' && row.inputStyle.backgroundColor === 'rgb(246, 247, 248)' && row.inputStyle.borderTopLeftRadius === '8px', row);
    check(`${label}: 问题#${index + 1} 必填 pill`, row.requiredText === '必填' && row.requiredPressed === 'true' && row.requiredRect.height >= 43 && Math.abs(row.badgeRect.height - 24) <= 0.5 && row.badgeStyle.backgroundColor === 'rgb(22, 26, 31)', row);
    check(`${label}: 问题#${index + 1} 删除按钮 >= 43×43`, row.deleteRect?.width >= 43 && row.deleteRect?.height >= 43, row.deleteRect);
    matchCheck(`${label}: 问题#${index + 1} 删除图标 trash-2`, row.deleteIcon, /\/admin\/assets\/lucide\/trash-2\.svg$/);
  }
  check(`${label}: 添加自定义问题按钮`, detail?.add && detail.add.text.includes('添加自定义问题') && detail.add.rect.height >= 43 && detail.add.style.backgroundColor === 'rgb(241, 243, 245)' && detail.add.style.borderTopLeftRadius === '10px' && detail.add.disabled === false && detail.add.icon.endsWith('/lucide/plus.svg'), detail?.add);
  check(`${label}: 仅保存按钮无取消`, detail?.hasCancel === false && detail?.save?.text === '保存修改', { hasCancel: detail?.hasCancel, save: detail?.save });
  check(`${label}: 保存按钮铺满高 48px`, detail?.save && detail.save.rect.height === 48 && detail.save.rect.width >= detail.viewportWidth - 40 && detail.save.style.backgroundColor === 'rgb(22, 26, 31)', detail?.save);
  await click(page, '[data-questionnaire-enabled]');
  await page.waitFor("document.querySelector('[data-questionnaire-enabled]')?.getAttribute('aria-checked') === 'false'", 5000);
  await settle(page);
  const offText = await page.evaluate("document.querySelector('#dialog-root .dialog')?.innerText || ''");
  check(`${label}: 关闭态不显示已删开启/关闭说明`, removedQuestionnaireHints.every(text => !offText.includes(text)), offText.slice(0, 240));
  await click(page, '[data-questionnaire-enabled]');
  await page.waitFor("document.querySelector('[data-questionnaire-enabled]')?.getAttribute('aria-checked') === 'true'", 5000);
  await settle(page);
  check(`${label}: 开关恢复开启且仍无已删说明`, await page.evaluate(`(() => { const text = document.querySelector('#dialog-root .dialog')?.innerText || ''; return document.querySelector('[data-questionnaire-enabled]')?.getAttribute('aria-checked') === 'true' && ${JSON.stringify(removedQuestionnaireHints)}.every(item => !text.includes(item)); })()`), true);
}

async function checkNotificationDrawer(page, label = 'notifications') {
  const info = await dialogInfo(page);
  verifyDrawerCommon(info, { title: '留言通知', labelPrefix: label });
  const accordionSnapshot = () => page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]');
    if (!dialog) return null;
    if (!window.__notifyDialog) window.__notifyDialog = dialog;
    const read = key => {
      const trigger = dialog.querySelector('[data-notification-accordion="' + key + '"]');
      const panel = dialog.querySelector('[data-notification-panel="' + key + '"]');
      return { expanded: trigger?.getAttribute('aria-expanded') ?? null, controls: trigger?.getAttribute('aria-controls') ?? '', panelId: panel?.id ?? '', open: panel?.dataset.open ?? '', inert: panel ? panel.hasAttribute('inert') : null, ariaHidden: panel?.getAttribute('aria-hidden') ?? null, height: panel ? rect(panel).height : null, transitionDuration: panel ? getComputedStyle(panel).transitionDuration : '' };
    };
    const chip = dialog.querySelector('[data-notification-status-chip]');
    const body = dialog.querySelector('.dialog-body');
    const group = dialog.querySelector('[data-notification-group]');
    const webhook = dialog.querySelector('[data-notification-webhook]');
    const error = dialog.querySelector('[data-panel-error]');
    const active = document.activeElement;
    return {
      sameDialog: dialog === window.__notifyDialog,
      dialogCount: document.querySelectorAll('#dialog-root .dialog[role="dialog"]').length,
      bind: read('bind'), example: read('example'),
      chip: window.__notifyChip ? chip === window.__notifyChip : Boolean(chip),
      chipText: chip?.textContent.trim() || '',
      chipVisible: Boolean(chip) && rect(chip).width > 1 && rect(chip).height > 1 && !chip.closest('[hidden]'),
      groupValue: group?.value ?? null, webhookValue: webhook?.value ?? null,
      active: active ? (active.dataset?.notificationGroup !== undefined ? 'notification-group' : active.dataset?.notificationWebhook !== undefined ? 'notification-webhook' : active.dataset?.notificationAccordion ? 'notification-accordion-' + active.dataset.notificationAccordion : active.dataset?.notificationEnabled !== undefined ? 'notification-enabled' : active.tagName) : 'none',
      errorHidden: error ? error.hidden : null, errorText: error?.textContent.trim() || '',
      bodyTop: body?.scrollTop ?? 0, bodyMax: body ? Math.max(0, body.scrollHeight - body.clientHeight) : 0
    };
  })()`);

  const collapsed = await page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]');
    if (!dialog) return null;
    window.__notifyDialog = dialog;
    window.__notifyChip = dialog.querySelector('[data-notification-status-chip]');
    const read = key => {
      const trigger = dialog.querySelector('[data-notification-accordion="' + key + '"]');
      const panel = dialog.querySelector('[data-notification-panel="' + key + '"]');
      return { expanded: trigger?.getAttribute('aria-expanded') ?? null, controls: trigger?.getAttribute('aria-controls') ?? '', panelId: panel?.id ?? '', open: panel?.dataset.open ?? '', inert: panel ? panel.hasAttribute('inert') : null, ariaHidden: panel?.getAttribute('aria-hidden') ?? null, height: panel ? rect(panel).height : null, transitionDuration: panel ? getComputedStyle(panel).transitionDuration : '' };
    };
    const pre = dialog.querySelector('[data-notification-example] pre');
    const group = dialog.querySelector('[data-notification-group]');
    const exampleSection = dialog.querySelector('[data-notification-example]');
    const bindSection = dialog.querySelector('[data-notification-bind-section]');
    const clippedByPanel = el => { const panel = el?.closest('[data-notification-panel]'); return Boolean(panel) && rect(panel).height <= 1 && !el.closest('[hidden]'); };
    return {
      bind: read('bind'), example: read('example'),
      preClipped: clippedByPanel(pre), groupClipped: clippedByPanel(group),
      exampleHeight: rect(exampleSection).height, bindHeight: rect(bindSection).height,
      exampleTitle: dialog.querySelector('[data-notification-example] h3')?.textContent.trim() || '',
      bindTitle: dialog.querySelector('[data-notification-bind-section] .panel-title')?.textContent.trim() || '',
      dialogCount: document.querySelectorAll('#dialog-root .dialog[role="dialog"]').length
    };
  })()`);
  eq(`${label}: 手风琴默认折叠 bind`, [collapsed?.bind?.expanded, collapsed?.bind?.open, collapsed?.bind?.inert, collapsed?.bind?.ariaHidden, collapsed?.bind?.controls, collapsed?.bind?.panelId], ['false', 'false', true, 'true', 'notification-bind-panel', 'notification-bind-panel']);
  eq(`${label}: 手风琴默认折叠 example`, [collapsed?.example?.expanded, collapsed?.example?.open, collapsed?.example?.inert, collapsed?.example?.ariaHidden, collapsed?.example?.controls, collapsed?.example?.panelId], ['false', 'false', true, 'true', 'notification-example-panel', 'notification-example-panel']);
  check(`${label}: 默认折叠面板高度为 0 且内容被裁切不可见`, collapsed?.bind?.height <= 1 && collapsed?.example?.height <= 1 && collapsed?.preClipped === true && collapsed?.groupClipped === true, collapsed);
  check(`${label}: 折叠面板过渡 0.22s`, (collapsed?.bind?.transitionDuration || '').includes('0.22s') && (collapsed?.example?.transitionDuration || '').includes('0.22s'), { bind: collapsed?.bind?.transitionDuration, example: collapsed?.example?.transitionDuration });
  check(`${label}: 默认折叠时绑定标题与状态胶囊仍可见`, collapsed?.bindTitle === '绑定企业微信群' && collapsed?.exampleTitle === '通知示例', collapsed);
  eq(`${label}: 默认折叠时的状态胶囊`, (await accordionSnapshot())?.chipText, '未绑定企业微信群');
  check(`${label}: 默认折叠时状态胶囊可见`, (await accordionSnapshot())?.chipVisible === true);

  await click(page, '[data-notification-accordion="bind"]');
  await page.waitFor("document.querySelector('[data-notification-accordion=\"bind\"]')?.getAttribute('aria-expanded') === 'true' && document.querySelector('[data-notification-panel=\"bind\"]')?.getBoundingClientRect().height > 20", 5000);
  await settle(page);
  let snap = await accordionSnapshot();
  eq(`${label}: 点击 bind 标题展开并移除 inert/aria-hidden`, [snap?.sameDialog, snap?.bind?.expanded, snap?.bind?.open, snap?.bind?.inert, snap?.bind?.ariaHidden, snap?.example?.expanded], [true, 'true', 'true', false, null, 'false']);
  check(`${label}: 展开 bind 后面板可见示例仍折叠`, snap?.bind?.height > 30 && snap?.example?.height <= 1, { bind: snap?.bind?.height, example: snap?.example?.height });

  await click(page, '[data-notification-accordion="example"]');
  await page.waitFor("document.querySelector('[data-notification-accordion=\"example\"]')?.getAttribute('aria-expanded') === 'true' && document.querySelector('[data-notification-panel=\"example\"]')?.getBoundingClientRect().height > 20", 5000);
  await settle(page);
  snap = await accordionSnapshot();
  eq(`${label}: 点击 example 标题展开且不重建 dialog`, [snap?.sameDialog, snap?.dialogCount, snap?.example?.expanded, snap?.example?.open, snap?.example?.inert, snap?.example?.ariaHidden], [true, 1, 'true', 'true', false, null]);
  check(`${label}: 展开 example 后面板高度足够显示通知示例`, snap?.example?.height > 30, snap?.example?.height);

  const detail = await page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]');
    if (!dialog) return null;
    const switchBtn = dialog.querySelector('[data-notification-enabled]');
    const chip = dialog.querySelector('[data-notification-status-chip]');
    const group = dialog.querySelector('[data-notification-group]');
    const webhook = dialog.querySelector('[data-notification-webhook]');
    const test = dialog.querySelector('[data-notification-test]');
    const example = dialog.querySelector('[data-notification-example]');
    const guide = dialog.querySelector('.notify-guide');
    const save = dialog.querySelector('[data-notification-save]');
    const notices = dialog.querySelector('[data-notification-notice]');
    const chipHead = chip?.closest('.panel-card-head') || null;
    return {
      viewportWidth: innerWidth,
      text: dialog.innerText,
      switch: switchBtn ? { checked: switchBtn.getAttribute('aria-checked'), role: switchBtn.getAttribute('role'), rect: rect(switchBtn), trackRect: rect(switchBtn.querySelector('.switch-track')) } : null,
      chip: chip ? { text: chip.textContent.trim(), rect: rect(chip), style: style(chip) } : null,
      chipHead: chip && chipHead ? { rect: rect(chipHead), title: chipHead.querySelector('.panel-title')?.textContent.trim() || '', titleRect: rect(chipHead.querySelector('.panel-title')), chipRect: rect(chip), chevronRect: rect(chipHead.querySelector('.accordion-chevron')), hasChevron: Boolean(chipHead.querySelector('.accordion-chevron img')), sameHead: chip.parentElement === chipHead } : null,
      statusLine: dialog.querySelector('.notify-status-line')?.innerText.trim() || '',
      group: group ? { value: group.value, placeholder: group.placeholder, maxLength: group.getAttribute('maxlength'), rect: rect(group), style: style(group) } : null,
      webhook: webhook ? { type: webhook.type, value: webhook.value, placeholder: webhook.placeholder, maxLength: webhook.getAttribute('maxlength'), rect: rect(webhook), style: style(webhook) } : null,
      labels: [...dialog.querySelectorAll('.field-label, .notify-label-row, .panel-title, .panel-switch-label, .status-chip, .hint, .notify-optional')].map(el => el.textContent.trim()),
      test: test ? { text: test.textContent.trim(), rect: rect(test), icon: test.querySelector('img')?.getAttribute('src') || '', visualRect: rect(test.querySelector('.pill-visual')), visualStyle: style(test.querySelector('.pill-visual')) } : null,
      guide: guide ? { summary: guide.querySelector('summary')?.textContent.trim() || '', summaryRect: rect(guide.querySelector('summary')), steps: guide.querySelectorAll('ol li').length, text: guide.textContent } : null,
      example: example ? { tag: example.tagName, rect: rect(example), style: style(example), title: example.querySelector('h3')?.textContent.trim() || '', text: example.querySelector('pre')?.textContent || '', titleStyle: style(example.querySelector('h3')), textStyle: style(example.querySelector('pre')) } : null,
      save: save ? { text: save.textContent.trim(), rect: rect(save), style: style(save), disabled: save.disabled } : null,
      notice: notices?.textContent || '',
      oldEnableAttr: dialog.querySelectorAll('[data-notification-enable]').length,
      hasCancel: [...dialog.querySelectorAll('.dialog-foot button')].some(b => /取消/.test(b.textContent))
    };
  })()`);
  check(`${label}: 开关文案与关闭状态`, detail?.switch && detail.switch.role === 'switch' && detail.switch.checked === 'false' && detail.switch.rect.height >= 43 && detail.text.includes('开启企业微信群通知'), detail?.switch);
  check(`${label}: 开关轨道 40×24`, detail?.switch && Math.abs(detail.switch.trackRect.width - 40) <= 0.5 && Math.abs(detail.switch.trackRect.height - 24) <= 0.5, detail?.switch);
  eq(`${label}: 未绑定状态 chip`, detail?.chip?.text, '未绑定企业微信群');
  check(`${label}: 绑定标题同一 panel-card-head 含标题/状态胶囊/chevron，胶囊在标题右侧、chevron 最右`, detail?.chipHead && detail.chipHead.sameHead === true && detail.chipHead.title === '绑定企业微信群' && detail.chipHead.hasChevron === true && detail.chipHead.chipRect.left >= detail.chipHead.titleRect.right && detail.chipHead.chipRect.right <= detail.chipHead.chevronRect.left + 0.5 && detail.chipHead.chevronRect.right <= detail.chipHead.rect.right + 0.5 && Math.abs(detail.chipHead.chevronRect.right - detail.chipHead.rect.right) <= 1 && detail.chipHead.chipRect.top >= detail.chipHead.rect.top - 0.5 && detail.chipHead.chipRect.bottom <= detail.chipHead.rect.bottom + 0.5 && Math.abs(detail.chipHead.chipRect.centerY - detail.chipHead.titleRect.centerY) <= 2 && detail.chipHead.chevronRect.width >= 12 && detail.chipHead.chevronRect.width <= 24, detail?.chipHead);
  check(`${label}: 已移除推送说明/尚未绑定最近测试/如何获取 guide/首次绑定提示`, detail && !detail.text.includes('访客提交留言后，实时推送到已绑定的企微群') && !detail.text.includes('尚未绑定企业微信群') && !detail.text.includes('最近测试：尚未测试') && !detail.text.includes('如何获取？') && !detail.text.includes('首次绑定需填写群名称与 Webhook 地址。') && detail.guide === null && detail.statusLine === '', { text: detail?.text?.slice(0, 260), guide: detail?.guide, statusLine: detail?.statusLine });
  check(`${label}: 绑定标题仍存在`, detail?.text?.includes('绑定企业微信群'), detail?.text?.slice(0, 160));
  check(`${label}: 群名称与 Webhook 字段标签`, detail?.text?.includes('接收群名称') && detail.text.includes('选填') && detail.text.includes('群机器人 Webhook 地址') && detail.text.includes('必填'), detail?.labels);
  check(`${label}: 群名输入框`, detail?.group && detail.group.placeholder === '例如：女装客服群' && detail.group.maxLength === '80' && detail.group.rect.height >= 43 && detail.group.style.backgroundColor === 'rgb(246, 247, 248)', detail?.group);
  check(`${label}: Webhook 密码输入框不回显`, detail?.webhook && detail.webhook.type === 'password' && detail.webhook.value === '' && detail.webhook.placeholder === '粘贴企业微信群机器人 Webhook 地址' && detail.webhook.maxLength === '512' && detail.webhook.rect.height >= 43, detail?.webhook);
  check(`${label}: 发送测试药丸按钮`, detail?.test && detail.test.text.includes('发送测试') && detail.test.icon.endsWith('/lucide/send.svg') && detail.test.rect.height >= 43 && Math.abs(detail.test.visualRect.height - 32) <= 0.5 && detail.test.visualStyle.borderTopLeftRadius === '999px', detail?.test);
  check(`${label}: 绑定后可点击测试提示`, detail?.text?.includes('绑定后可点击测试验证通道'));
  check(`${label}: 通知示例卡片样式`, detail?.example && detail.example.style.backgroundColor === 'rgb(241, 243, 245)' && detail.example.style.borderTopLeftRadius === '14px' && detail.example.title === '通知示例', detail?.example);
  check(`${label}: 通知示例内容`, detail?.example?.text?.includes('名片工具 · 新留言') && detail.example.text.includes('账号：' + brandName) && detail.example.text.includes('来源：访客名片 ' + slug) && detail.example.text.includes('提交时间：2026-12-15 12:00') && detail.example.text.includes('您的称呼：示例内容') && detail.example.text.includes('微信号：示例内容') && detail.example.text.includes('采购渠道/店铺名：示例内容'), detail?.example?.text);
  check(`${label}: 仅企业微信群/机器人/Webhook 文案，无个人微信或普通微信群支持`, detail?.text?.includes('企业微信群') && detail.text.includes('群机器人') && detail.text.includes('Webhook') && !/个人微信|私人微信|普通微信群|微信推送|模拟通知/.test(detail.text), detail?.text?.match(/个人微信|私人微信|普通微信群|微信推送|模拟通知/)?.[0] || null);
  check(`${label}: 保存修改按钮可用`, detail?.save?.text === '保存修改' && detail.save.disabled === false && detail.save.rect.height === 48 && detail.save.style.backgroundColor === 'rgb(22, 26, 31)' && detail.save.rect.width >= detail.viewportWidth - 40, detail?.save);
  check(`${label}: 无取消按钮/无旧属性`, detail?.hasCancel === false && detail?.oldEnableAttr === 0, { hasCancel: detail?.hasCancel, oldEnableAttr: detail?.oldEnableAttr });

  // 展开/折叠保留输入值、不重建 dialog，且保存/测试校验只局部更新错误与焦点
  await click(page, '[data-notification-accordion="bind"]');
  await page.waitFor("document.querySelector('[data-notification-accordion=\"bind\"]')?.getAttribute('aria-expanded') === 'false' && document.querySelector('[data-notification-panel=\"bind\"]')?.getBoundingClientRect().height <= 1", 5000);
  await settle(page);
  snap = await accordionSnapshot();
  check(`${label}: 再次点击 bind 标题折叠并恢复 inert/aria-hidden`, snap?.sameDialog === true && snap?.bind?.expanded === 'false' && snap?.bind?.open === 'false' && snap?.bind?.inert === true && snap?.bind?.ariaHidden === 'true' && snap?.bind?.height <= 1 && snap?.example?.expanded === 'true' && snap?.chipText === '未绑定企业微信群', snap);
  await click(page, '[data-notification-accordion="bind"]');
  await page.waitFor("document.querySelector('[data-notification-accordion=\"bind\"]')?.getAttribute('aria-expanded') === 'true' && document.querySelector('[data-notification-panel=\"bind\"]')?.getBoundingClientRect().height > 20", 5000);
  await settle(page);

  await fill(page, '[data-notification-group]', '折叠保留检查');
  await page.evaluate("document.querySelector('[data-notification-group]')?.focus()");
  await page.evaluate("document.querySelector('[data-notification-accordion=\"bind\"]')?.focus()");
  await click(page, '[data-notification-accordion="example"]');
  await page.waitFor("document.querySelector('[data-notification-accordion=\"example\"]')?.getAttribute('aria-expanded') === 'false' && document.querySelector('[data-notification-panel=\"example\"]')?.getBoundingClientRect().height <= 1", 5000);
  await settle(page);
  snap = await accordionSnapshot();
  check(`${label}: 折叠 example 保留 bind 输入值与标题焦点、不重建 dialog`, snap?.sameDialog === true && snap?.example?.expanded === 'false' && snap?.example?.inert === true && snap?.groupValue === '折叠保留检查' && snap?.active === 'notification-accordion-bind' && snap?.chip === true, snap);
  await click(page, '[data-notification-accordion="example"]');
  await page.waitFor("document.querySelector('[data-notification-accordion=\"example\"]')?.getAttribute('aria-expanded') === 'true'", 5000);
  await settle(page);
  snap = await accordionSnapshot();
  check(`${label}: 重新展开 example 后输入值与 dialog 节点保持`, snap?.sameDialog === true && snap?.groupValue === '折叠保留检查' && snap?.active === 'notification-accordion-bind' && snap?.chip === true, snap);

  await page.evaluate("document.querySelector('[data-notification-group]')?.focus()");
  const notifyViewport = await page.evaluate('({ width: innerWidth, height: innerHeight })');
  let viewportAdjusted = false;
  const setNotifyScroll = () => page.evaluate("(() => { const group = document.querySelector('[data-notification-group]'); group?.focus(); const body = document.querySelector('#dialog-root .dialog-body'); const max = Math.max(0, body.scrollHeight - body.clientHeight); body.scrollTop = Math.min(40, max); return { set: body.scrollTop, max }; })()");
  let notifyScrollSet = await setNotifyScroll();
  let scrollInfo = await accordionSnapshot();
  if (scrollInfo?.bodyMax === 0) {
    await page.call('Emulation.setDeviceMetricsOverride', { width: notifyViewport.width, height: 560, deviceScaleFactor: 1, mobile: true });
    await settle(page);
    viewportAdjusted = true;
    notifyScrollSet = await setNotifyScroll();
    scrollInfo = await accordionSnapshot();
  }
  const notifyViewportUsed = viewportAdjusted ? notifyViewport.width + 'x560' : notifyViewport.width + 'x' + notifyViewport.height;
  check(`${label}: 双面板展开后 dialog-body 可滚动并设置 scrollTop（视口 ${notifyViewportUsed}）`, scrollInfo?.bodyMax > 0 && scrollInfo?.bodyTop > 0 && notifyScrollSet?.set === scrollInfo?.bodyTop, { max: scrollInfo?.bodyMax, top: scrollInfo?.bodyTop, viewportAdjusted, scrollInfo });
  const notifyReqMark = await page.evaluate('window.__apiRequests.length');
  await click(page, '[data-notification-enabled]');
  await page.waitFor("document.querySelector('[data-notification-enabled]')?.getAttribute('aria-checked') === 'true'", 5000);
  snap = await accordionSnapshot();
  check(`${label}: 切换启用开关只局部更新属性，保留 dialog/胶囊/输入值/焦点/scrollTop`, snap?.sameDialog === true && snap?.chip === true && snap?.groupValue === '折叠保留检查' && snap?.active === 'notification-group' && snap?.bodyTop === scrollInfo?.bodyTop, snap);
  await click(page, '[data-notification-enabled]');
  await page.waitFor("document.querySelector('[data-notification-enabled]')?.getAttribute('aria-checked') === 'false'", 5000);
  snap = await accordionSnapshot();
  check(`${label}: 关闭启用开关仍不重建 dialog 且状态保持`, snap?.sameDialog === true && snap?.chip === true && snap?.groupValue === '折叠保留检查' && snap?.active === 'notification-group' && snap?.bodyTop === scrollInfo?.bodyTop, snap);

  await fill(page, '[data-notification-group]', '');
  await page.evaluate("document.querySelector('[data-notification-group]')?.focus()");
  await click(page, '[data-notification-save]');
  await page.waitFor("!document.querySelector('[data-panel-error]')?.hidden && (document.querySelector('[data-panel-error]')?.textContent || '').includes('请填写接收群名称。')", 5000);
  snap = await accordionSnapshot();
  check(`${label}: 保存校验失败仅局部提示错误并聚焦群名，不重建 dialog/不改 scrollTop/不发请求`, snap?.sameDialog === true && snap?.chip === true && snap?.bind?.expanded === 'true' && snap?.errorHidden === false && snap?.errorText.includes('请填写接收群名称。') && snap?.active === 'notification-group' && snap?.bodyTop === scrollInfo?.bodyTop && (await page.evaluate('window.__apiRequests.length')) === notifyReqMark, { snap, scrollSet: scrollInfo?.bodyTop });
  await fill(page, '[data-notification-group]', '折叠保留检查');
  await page.evaluate("document.querySelector('[data-notification-group]')?.focus()");
  await click(page, '[data-notification-test]');
  await page.waitFor("!document.querySelector('[data-panel-error]')?.hidden && (document.querySelector('[data-panel-error]')?.textContent || '').includes('请先保存企业微信群绑定后再发送测试。')", 5000);
  snap = await accordionSnapshot();
  check(`${label}: 未绑定测试失败仅局部提示错误并聚焦 Webhook，不重建 dialog/保留群名/不发请求`, snap?.sameDialog === true && snap?.chip === true && snap?.bind?.expanded === 'true' && snap?.errorHidden === false && snap?.errorText.includes('请先保存企业微信群绑定后再发送测试。') && snap?.active === 'notification-webhook' && snap?.groupValue === '折叠保留检查' && snap?.bodyTop === scrollInfo?.bodyTop && (await page.evaluate('window.__apiRequests.length')) === notifyReqMark, snap);
  eq(`${label}: 折叠交互未调用真实通知/企微 transport`, [wecomFetchCalls, sendNotificationCalls], [0, 0]);

  if (viewportAdjusted) {
    await setViewport(page, notifyViewport.width, notifyViewport.height, true);
    await settle(page);
  }
  await click(page, '[data-notification-accordion="bind"]');
  await page.waitFor("document.querySelector('[data-notification-accordion=\"bind\"]')?.getAttribute('aria-expanded') === 'false' && document.querySelector('[data-notification-panel=\"bind\"]')?.getBoundingClientRect().height <= 1", 5000);
  await click(page, '[data-notification-accordion="example"]');
  await page.waitFor("document.querySelector('[data-notification-accordion=\"example\"]')?.getAttribute('aria-expanded') === 'false' && document.querySelector('[data-notification-panel=\"example\"]')?.getBoundingClientRect().height <= 1", 5000);
  await settle(page);
  snap = await accordionSnapshot();
  check(`${label}: 返回默认折叠态用于截图与布局检查`, snap?.bind?.expanded === 'false' && snap?.bind?.inert === true && snap?.example?.expanded === 'false' && snap?.example?.inert === true && snap?.sameDialog === true && snap?.chipText === '未绑定企业微信群', snap);
  performanceMetrics.push({ label, kind: 'notification-accordion', dialogRebuilt: false, scrollSet: scrollInfo?.bodyTop ?? 0, bodyMax: scrollInfo?.bodyMax ?? 0, viewportUsed: notifyViewportUsed, requestsAdded: (await page.evaluate('window.__apiRequests.length')) - notifyReqMark });
}

/* ---------- Poster modal ---------- */
async function checkPosterModal(page, label = 'poster-modal', expectedStyle = 'minimal') {
  setScreen(currentScreen);
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const mask = document.querySelector('#dialog-root .dialog-mask');
    const dialog = document.querySelector('#dialog-root .dialog[role="dialog"]');
    const image = document.querySelector('#card-poster-image');
    if (!dialog || !image) return null;
    const preview = document.querySelector('[data-card-poster-preview]');
    const activeStyleBtn = document.querySelector('[data-poster-style][aria-pressed="true"]');
    const hint = dialog.querySelector('.poster-hint');
    const close = dialog.querySelector('[data-dialog-close]');
    const download = document.querySelector('#card-poster-download');
    const actions = dialog.querySelector('.poster-modal-actions');
    const imageStyle = getComputedStyle(image);
    const hintStyle = hint ? getComputedStyle(hint) : null;
    const dialogComputed = getComputedStyle(dialog);
    return {
      viewportWidth: innerWidth, viewportHeight: innerHeight,
      maskClass: mask?.className || '', maskStyle: style(mask),
      dialogClass: dialog.className, dialogStyle: style(dialog), box: rect(dialog),
      hasHead: Boolean(dialog.querySelector('.dialog-head')),
      titleText: dialog.querySelector('#dialog-title')?.textContent || '',
      titleVisible: visible(dialog.querySelector('#dialog-title')),
      allText: dialog.innerText,
      activeStyle: activeStyleBtn?.dataset.posterStyle || '',
      sameAsPreview: Boolean(preview && preview.src === image.src),
      image: { naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight, complete: image.complete, srcIsPng: image.src.startsWith('data:image/png;base64,'), alt: image.alt, rect: rect(image), style: style(image), touchCallout: imageStyle.getPropertyValue('-webkit-touch-callout'), userSelect: imageStyle.userSelect || imageStyle.webkitUserSelect },
      hint: hint ? { text: hint.textContent.trim(), style: style(hint), rect: rect(hint), touchCallout: hintStyle.getPropertyValue('-webkit-touch-callout'), userSelect: hintStyle.userSelect || hintStyle.webkitUserSelect } : null,
      close: close ? { text: close.textContent.trim(), rect: rect(close), style: style(close), icon: close.querySelector('img')?.getAttribute('src') || '' } : null,
      actions: actions ? { rect: rect(actions), buttons: [...actions.querySelectorAll('button')].map(b => ({ text: b.textContent.trim(), rect: rect(b), icon: b.querySelector('img')?.getAttribute('src') || '' })) } : null,
      totalButtons: dialog.querySelectorAll('button').length,
      download: download ? { tag: download.tagName, text: download.textContent.trim(), download: download.getAttribute('download'), rect: rect(download) } : null,
      downloadNodes: dialog.querySelectorAll('[download], #card-poster-download, .poster-download, a[href^="data:image"]').length,
      dialogTouchCallout: dialogComputed.getPropertyValue('-webkit-touch-callout'), dialogUserSelect: dialogComputed.userSelect || dialogComputed.webkitUserSelect,
      appInert: Boolean(document.querySelector('#app')?.inert || document.querySelector('#app')?.hasAttribute('inert'))
    };
  })()`);
  check(`${label}: 海报弹窗存在`, Boolean(info), info);
  if (!info) return;
  rgbaCheck(`${label}: 遮罩底色 #0E1114B8`, info.maskStyle?.backgroundColor, 'rgba(14, 17, 20, 0.72');
  check(`${label}: 全屏海报遮罩`, info.maskClass.includes('poster-mask') && info.maskStyle.display === 'flex', info.maskClass);
  check(`${label}: 无白色 dialog 头部外壳`, info.hasHead === false && info.dialogClass.includes('poster-dialog') && (info.dialogStyle.backgroundColor === 'rgba(0, 0, 0, 0)' || info.dialogStyle.backgroundColor === 'transparent'), { hasHead: info.hasHead, cls: info.dialogClass, bg: info.dialogStyle.backgroundColor });
  check(`${label}: 标题仅 sr-only 不可见`, info.titleText === '名片海报' && info.titleVisible === false, { title: info.titleText, visible: info.titleVisible });
  eq(`${label}: 当前海报样式与预期一致`, info.activeStyle, expectedStyle);
  check(`${label}: 弹窗海报与名片页微缩预览为同一 PNG dataURL`, info.sameAsPreview === true);
  check(`${label}: 海报成品 750×1200 PNG`, info.image.complete && info.image.naturalWidth === 750 && info.image.naturalHeight === 1200 && info.image.srcIsPng, info.image);
  check(`${label}: 海报保持 5:8 且不超出 260×460`, info.image.rect.width <= 260.5 && info.image.rect.height <= 460.5 && Math.abs(info.image.rect.width / info.image.rect.height - 0.625) <= 0.01 && info.image.style.objectFit === 'contain', info.image.rect);
  check(`${label}: 海报替代文本含品牌名`, info.image.alt.includes(brandName), info.image.alt);
  eq(`${label}: 提示文案「长按上方海报保存图片或直接转发」`, info.hint?.text, '长按上方海报保存图片或直接转发');
  eq(`${label}: 提示文字 13px 白色居中`, [info.hint?.style?.fontSize, info.hint?.style?.color, info.hint?.style?.textAlign], ['13px', 'rgb(255, 255, 255)', 'center']);
  check(`${label}: 关闭胶囊按钮`, info.close && info.close.text === '关闭' && info.close.rect.height >= 43 && info.close.rect.width >= 120 && info.close.style.borderTopLeftRadius === '999px' && info.close.style.backgroundColor.startsWith('rgba(255, 255, 255, 0.12') && info.close.icon.endsWith('/lucide/x.svg'), info.close);
  check(`${label}: 底部仅一个居中的关闭按钮`, info.actions && info.actions.buttons.length === 1 && info.actions.buttons[0].text === '关闭' && info.actions.buttons[0].icon.endsWith('/lucide/x.svg') && Math.abs(info.actions.buttons[0].rect.centerX - info.viewportWidth / 2) <= 1 && Math.abs(info.close.rect.centerX - info.viewportWidth / 2) <= 1 && info.totalButtons === 1, { actions: info.actions, totalButtons: info.totalButtons, close: info.close?.rect });
  check(`${label}: 无下载按钮/下载链接/下载文案`, info.download === null && info.downloadNodes === 0 && !/下载/.test(info.allText) && !info.allText.includes('扫码查看名片') && info.totalButtons === 1, { download: info.download, nodes: info.downloadNodes, buttons: info.totalButtons });
  check(`${label}: 不禁止长按保存/选择`, info.image.touchCallout !== 'none' && info.image.userSelect !== 'none' && info.hint?.touchCallout !== 'none' && info.hint?.userSelect !== 'none' && info.dialogTouchCallout !== 'none' && info.dialogUserSelect !== 'none', { image: info.image, hint: info.hint, dialog: [info.dialogTouchCallout, info.dialogUserSelect] });
  check(`${label}: 弹窗打开时 app inert`, info.appInert === true);
  const qr = POSTER_QR_RECTS[expectedStyle];
  const stats = await page.evaluate(`(() => {
    const image = document.querySelector('#card-poster-image');
    if (!image) return null;
    const canvas = document.createElement('canvas'); canvas.width = 750; canvas.height = 1200;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
    const pixels = context.getImageData(${qr.x}, ${qr.y}, ${qr.width}, ${qr.height}).data;
    let dark = 0, light = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      const sum = pixels[index] + pixels[index + 1] + pixels[index + 2];
      if (sum < 180) dark++; else if (sum > 690) light++;
    }
    const pixel = (x, y) => { const data = context.getImageData(x, y, 1, 1).data; return [data[0], data[1], data[2]]; };
    return {
      width: image.naturalWidth, height: image.naturalHeight, isPng: image.src.startsWith('data:image/png;base64,'),
      dark, light, total: pixels.length / 4, qr: ${JSON.stringify(qr)},
      bg: pixel(10, 10),
      divider: ${JSON.stringify(expectedStyle)} === 'gallery' ? pixel(100, 158) : ${JSON.stringify(expectedStyle)} === 'single' ? pixel(100, 100) : null,
      gradientTop: pixel(374, 840), gradientBottom: pixel(374, 1199),
    };
  })()`);
  check(`${label}: QR 区域深浅像素断言（${expectedStyle} ${qr.x},${qr.y},${qr.width},${qr.height}）`, stats && stats.width === 750 && stats.height === 1200 && stats.isPng && stats.dark > 1200 && stats.light > 3000 && stats.dark + stats.light > stats.total * 0.4, stats);
  if (stats) {
    if (expectedStyle === 'gallery') {
      check(`${label}: gallery 背景色 #F7F5F0`, colorNear(stats.bg, [247, 245, 240], 2), stats.bg);
      check(`${label}: gallery 页眉分割线 #DDD9D0`, colorNear(stats.divider, [221, 217, 208], 3), stats.divider);
    } else if (expectedStyle === 'single') {
      check(`${label}: single 背景色 #F9F8F6`, colorNear(stats.bg, [249, 248, 246], 2), stats.bg);
      check(`${label}: single 分割线 #E2DFD9`, colorNear(stats.divider, [226, 223, 217], 3), stats.divider);
    } else {
      const top = stats.gradientTop.reduce((sum, value) => sum + value, 0);
      const bottom = stats.gradientBottom.reduce((sum, value) => sum + value, 0);
      check(`${label}: minimal 底部渐变明显暗于上方`, bottom < top - 80, { top, bottom });
    }
  }
}

async function checkCardPreviewFit(page, label, width) {
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const preview = document.querySelector('[data-card-poster-preview]');
    const account = document.querySelector('[data-action="card-account"]');
    if (!preview || !account) return null;
    return {
      viewportWidth: innerWidth,
      preview: { rect: rect(preview), naturalWidth: preview.naturalWidth, naturalHeight: preview.naturalHeight, complete: preview.complete, srcIsPng: preview.src.startsWith('data:image/png;base64,'), style: style(preview) },
      account: { rect: rect(account) },
      previewPillCount: document.querySelectorAll('.preview-pill').length,
      docScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth,
    };
  })()`);
  check(`${label}: 微缩海报与账号入口存在且名片页无预览胶囊`, Boolean(info) && info.previewPillCount === 0, info);
  if (!info) return;
  check(`${label}: 微缩海报 180×288（±1）比例 0.625 aspect-ratio 5/8 object-fit contain`, Math.abs(info.preview.rect.width - 180) <= 1 && Math.abs(info.preview.rect.height - 288) <= 1 && Math.abs(info.preview.rect.width / info.preview.rect.height - 0.625) <= 0.01 && String(info.preview.style.aspectRatio || '').replace(/\s+/g, '') === '5/8' && info.preview.style.objectFit === 'contain', info.preview);
  check(`${label}: 微缩海报完整 750×1200 PNG`, info.preview.complete && info.preview.naturalWidth === 750 && info.preview.naturalHeight === 1200 && info.preview.srcIsPng, info.preview);
  check(`${label}: 微缩海报与账号入口在 ${width} 视口内且无横向溢出`, info.preview.rect.left >= -1 && info.preview.rect.right <= info.viewportWidth + 1 && info.account.rect.left >= -1 && info.account.rect.right <= info.viewportWidth + 1 && info.account.rect.width >= 43 && info.account.rect.height >= 43 && info.docScrollWidth <= info.viewportWidth + 1 && info.bodyScrollWidth <= info.viewportWidth + 1, { preview: info.preview.rect, account: info.account.rect, scroll: [info.docScrollWidth, info.bodyScrollWidth], viewport: info.viewportWidth });
}

async function checkCardPosterStyles(page) {
  setScreen('16-card-poster-modal-390');
  const hook = `(() => {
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
  await page.evaluate(hook);
  const productsData = await pageJson(page, '/api/mobile/products?archived=0&page=1&limit=100');
  const expectedProductName = productsData.data?.items?.[0]?.name || '';
  check('poster-styles: 已读取首款名称用于单品格校验', productsData.status === 200 && Boolean(expectedProductName), { status: productsData.status, expectedProductName });
  const sources = {};
  for (const style of ['gallery', 'single', 'minimal']) {
    await page.evaluate('window.__posterTextLog = [];');
    const previous = await page.evaluate("document.querySelector('[data-card-poster-preview]').src");
    await click(page, `[data-poster-style="${style}"]`);
    await page.waitFor(`document.querySelector('[data-poster-style="${style}"]')?.getAttribute('aria-pressed') === 'true' && (() => { const image = document.querySelector('[data-card-poster-preview]'); return Boolean(image && image.complete && image.naturalWidth === 750 && image.naturalHeight === 1200 && image.src && image.src !== ${JSON.stringify(previous)}); })()`, 25000);
    await settle(page);
    const src = await page.evaluate("document.querySelector('[data-card-poster-preview]').src");
    sources[style] = src;
    const texts = (await page.evaluate("(window.__posterTextLog || []).join('')")).trim();
    const brandCount = texts.split(brandName).length - 1;
    check(`poster-style ${style}: 画布文本品牌名仅出现一次`, brandCount === 1, { texts, brandCount });
    check(`poster-style ${style}: 无旧文案/电话/微信号/简介/SKU`, !/扫码查看名片|138\s*0013\s*8000|lin_studio|记录剪裁|AC-00|SKU|款号/.test(texts), texts);
    check(`poster-style ${style}: 英文副标大写 LIN STUDIO`, texts.includes('LIN STUDIO'), texts);
    if (style === 'gallery') {
      check('poster-style gallery: 页脚渲染地址且不渲染款式名', texts.includes(contactFixture.address) && !texts.includes(expectedProductName), texts);
    } else if (style === 'single') {
      check('poster-style single: 渲染单品推荐眉标与首款款式名，不渲染地址', texts.includes('单品推荐') && texts.includes(expectedProductName) && !texts.includes('合成路'), texts);
    } else {
      check('poster-style minimal: 仅英文眉标与品牌名，不渲染地址/款式名/单品推荐', !texts.includes('合成路') && !texts.includes(expectedProductName) && !texts.includes('单品推荐'), texts);
    }
    await click(page, '[data-action="card-poster-open"]');
    await page.waitFor("Boolean(document.querySelector('#card-poster-image')) && document.querySelector('#card-poster-image').complete && document.querySelector('#card-poster-image').naturalWidth === 750 && document.querySelector('#card-poster-image').naturalHeight === 1200", 25000);
    await settle(page);
    await checkPosterModal(page, `poster-${style}`, style);
    await click(page, '#dialog-root .poster-dialog [data-dialog-close]');
    await page.waitFor("!document.querySelector('#dialog-root [role=dialog]')", 10000);
    await settle(page);
    eq(`poster-style ${style}: 关闭弹窗后焦点还原到生成海报`, await page.evaluate("document.activeElement?.dataset?.action || ''"), 'card-poster-open');
  }
  check('poster-styles: 三种风格生成 3 张互不相同的 PNG', new Set(Object.values(sources)).size === 3, Object.keys(sources).map(key => ({ style: key, bytes: sources[key].length })));
}

/* ---------- Admin credentials dialog ---------- */
async function checkAdminDialog(page) {
  setScreen('19-admin-credential-dialog-1440');
  const info = await page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('#merchant-login-dialog');
    if (!dialog) return null;
    const heading = document.querySelector('#merchant-login-heading');
    const entry = document.querySelector('#merchant-login-entry');
    const phoneInput = document.querySelector('#merchant-login-phone');
    const password = document.querySelector('#merchant-login-password');
    const random = document.querySelector('#merchant-login-random');
    const row = document.querySelector('.merchant-login-password-row');
    const status = document.querySelector('#merchant-login-status');
    const save = document.querySelector('#merchant-login-save');
    const copy = document.querySelector('#merchant-login-copy');
    const note = dialog.querySelector('p.muted.small');
    return {
      open: dialog.open,
      viewportWidth: innerWidth, viewportHeight: innerHeight,
      box: rect(dialog), scrollWidth: dialog.scrollWidth, clientWidth: dialog.clientWidth,
      heading: heading?.textContent,
      entry: entry ? { value: entry.value, readOnly: entry.readOnly } : null,
      phone: phoneInput ? { value: phoneInput.value, maxLength: phoneInput.getAttribute('maxlength') } : null,
      password: password ? { value: password.value, readOnly: password.readOnly, type: password.type, minLength: password.getAttribute('minlength'), maxLength: password.getAttribute('maxlength'), placeholder: password.placeholder, rect: rect(password), style: style(password) } : null,
      random: random ? { text: random.textContent.trim(), type: random.type, rect: rect(random), style: style(random), disabled: random.disabled } : null,
      row: row ? { style: style(row), rect: rect(row) } : null,
      note: note?.textContent || '',
      status: status ? { text: status.textContent.trim(), tone: status.dataset.tone || '' } : null,
      save: save ? { text: save.textContent.trim(), rect: rect(save), disabled: save.disabled } : null,
      copy: copy ? { text: copy.textContent.trim(), disabled: copy.disabled, rect: rect(copy) } : null,
      listRowAction: [...document.querySelectorAll('#merchant-rows tr')].find(tr => tr.textContent.includes(${JSON.stringify(merchantName)}))?.querySelector('[data-action="mobile-login"]')?.textContent.trim() || ''
    };
  })()`);
  check('admin: 凭证弹窗已打开', info?.open === true, info);
  if (!info) return;
  eq('admin: 弹窗标题', info.heading, '登录凭证');
  eq('admin: 统一登录入口只读', [info.entry?.value, info.entry?.readOnly], [base + '/m', true]);
  eq('admin: 登录手机号回填', info.phone?.value, phone);
  check('admin: 密码输入框可编辑（非 readonly）', info.password && info.password.readOnly === false && info.password.type === 'text' && info.password.value === '', info.password);
  eq('admin: 密码 minlength=6 maxlength=128', [info.password?.minLength, info.password?.maxLength], ['6', '128']);
  eq('admin: 密码 placeholder', info.password?.placeholder, '输入 6–128 位登录密码');
  check('admin: 随机生成按钮存在', info.random && info.random.text === '随机生成' && info.random.type === 'button' && info.random.disabled === false && info.random.rect.height >= 43, info.random);
  check('admin: 密码行 flex 并排', info.row && info.row.style.display === 'flex' && info.row.style.gap === '8px' && info.row.style.alignItems === 'center' && Math.abs(info.password.rect.top - info.random.rect.top) <= 2 && Math.abs(info.password.rect.height - info.random.rect.height) <= 2, { row: info.row?.style, password: info.password?.rect, random: info.random?.rect });
  check('admin: 密码行在弹窗内不溢出', info.password.rect.right <= info.box.right + 1 && info.random.rect.right <= info.box.right + 1 && info.random.rect.left < info.box.right, { box: info.box, password: info.password.rect, random: info.random.rect });
  check('admin: 说明文案含手输/随机/6–128/仅本次显示', info.note.includes('可手动输入或随机生成') && info.note.includes('6–128') && info.note.includes('密码仅本次显示'), info.note);
  eq('admin: 已配置时保存按钮文案', info.save?.text, '保存修改');
  check('admin: 初始复制按钮禁用', info.copy?.disabled === true, info.copy);
  eq('admin: 列表凭证入口文案', info.listRowAction, '登录凭证');
  check('admin: 弹窗在 1440 视口内不溢出', info.box.left >= -1 && info.box.right <= info.viewportWidth + 1 && info.box.top >= -1 && info.box.bottom <= info.viewportHeight + 1 && info.scrollWidth <= info.clientWidth + 1, info.box);
  const putBefore = await page.evaluate("window.__apiRequests.filter(r => r.method === 'PUT' && r.url.includes('/mobile-credentials')).length");
  await click(page, '#merchant-login-random');
  await page.waitFor("document.querySelector('#merchant-login-password').value.length === 16", 10000);
  const generated = await page.evaluate("document.querySelector('#merchant-login-password').value");
  matchCheck('admin: 随机生成 16 位合法字符密码', generated, /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789]{16}$/);
  const afterRandom = await page.evaluate(`(() => ({
    puts: window.__apiRequests.filter(r => r.method === 'PUT' && r.url.includes('/mobile-credentials')).length,
    status: document.querySelector('#merchant-login-status').textContent.trim(),
    copyDisabled: document.querySelector('#merchant-login-copy').disabled,
  }))()`);
  eq('admin: 随机生成不发送保存请求', afterRandom.puts, putBefore);
  eq('admin: 随机生成本地提示文案', afterRandom.status, '已随机生成密码，保存后生效。');
  eq('admin: 随机生成后复制仍禁用', afterRandom.copyDisabled, true);
  await settle(page);
  await shot(page, '19-admin-credential-dialog-1440');
  await setViewport(page, 390, 844, true);
  await settle(page);
  const small = await page.evaluate(`(() => { ${DOM_HELPERS}
    const dialog = document.querySelector('#merchant-login-dialog');
    const body = dialog.querySelector('.merchant-login-body');
    const password = document.querySelector('#merchant-login-password');
    const random = document.querySelector('#merchant-login-random');
    const save = document.querySelector('#merchant-login-save');
    const copy = document.querySelector('#merchant-login-copy');
    const close = document.querySelector('#merchant-login-close');
    const row = dialog.querySelector('.merchant-login-password-row');
    return {
      viewportWidth: innerWidth, viewportHeight: innerHeight,
      dialog: rect(dialog), dialogScrollWidth: dialog.scrollWidth, dialogClientWidth: dialog.clientWidth,
      bodyScrollWidth: body.scrollWidth, bodyClientWidth: body.clientWidth,
      row: rect(row), password: rect(password), random: rect(random), save: rect(save), copy: rect(copy), close: rect(close)
    };
  })()`);
  check('admin: 390 宽度弹窗在视口内', small.dialog.left >= -1 && small.dialog.right <= small.viewportWidth + 1 && small.dialog.top >= -1 && small.dialog.bottom <= small.viewportHeight + 1, small.dialog);
  check('admin: 390 宽度弹窗内部无横向溢出', small.dialogScrollWidth <= small.dialogClientWidth + 1 && small.bodyScrollWidth <= small.bodyClientWidth + 1, { dialog: [small.dialogScrollWidth, small.dialogClientWidth], body: [small.bodyScrollWidth, small.bodyClientWidth] });
  check('admin: 390 宽度密码行/按钮不超出弹窗', small.row.right <= small.dialog.right + 1 && small.password.width >= 80 && small.random.right <= small.row.right + 1 && small.random.right <= small.dialog.right + 1 && small.save.right <= small.dialog.right + 1 && small.copy.right <= small.dialog.right + 1 && small.close.right <= small.dialog.right + 1, { dialog: small.dialog, row: small.row, password: small.password, random: small.random });
  layoutChecks.push({ screen: '19-admin-credential-dialog-1440', label: 'admin-credential-dialog-1440', innerWidth: info.viewportWidth, controls: 6, docScrollWidth: info.box.right - info.box.left, dialogBox: info.box, passed: info.scrollWidth <= info.clientWidth + 1 });
  layoutChecks.push({ screen: '19-admin-credential-dialog-1440', label: 'admin-credential-dialog-390', innerWidth: small.viewportWidth, controls: 6, docScrollWidth: small.dialogScrollWidth, dialogBox: small.dialog, passed: small.dialogScrollWidth <= small.dialogClientWidth + 1 && small.dialog.right <= small.viewportWidth + 1 });
}

async function checkModuleSheet(page, key) {
  if (key === 'business') return checkBusinessSheet(page, 'business', 390);
  if (key === 'categories') return checkCategoriesSheet(page, 'categories', 390);
  if (key === 'hero') return checkHeroSheet(page, 'hero', 390);
  if (key === 'featured') return checkFeaturedSheet(page, 'featured', 390);
  if (key === 'factory') return checkFactorySheet(page, 'factory', 390);
  if (key === 'cooperation') return checkCooperationSheet(page, 'cooperation', 390);
}

async function closeDialogPanel(page) {
  await click(page, '#dialog-root [data-dialog-close]');
  await page.waitFor("!document.querySelector('#dialog-root [role=dialog]')", 10000);
  await settle(page);
}

async function checkLoginInteractions(page) {
  setScreen('00-login-390');
  await fill(page, '#login-form [name=phone]', phone);
  await fill(page, '#login-form [name=password]', 'abc12');
  await click(page, '[data-action="password"]');
  eq('login: 密码眼睛切换为明文 text', await page.evaluate("document.querySelector('#login-form [name=password]').type"), 'text');
  await click(page, '[data-action="password"]');
  eq('login: 密码眼睛再次点击恢复 password', await page.evaluate("document.querySelector('#login-form [name=password]').type"), 'password');
  const before = await page.evaluate("window.__apiRequests.filter(r => r.method === 'POST' && r.url.includes('/api/mobile/auth/login')).length");
  await submit(page, '#login-form');
  await page.waitFor("Boolean(document.querySelector('#login-form .form-error'))", 10000);
  eq('login: 5 位密码客户端错误文案', await page.evaluate("document.querySelector('#login-form .form-error').textContent.trim()"), '密码需要 6–128 个字符。');
  const after = await page.evaluate("window.__apiRequests.filter(r => r.method === 'POST' && r.url.includes('/api/mobile/auth/login')).length");
  eq('login: 5 位密码不发送登录请求', after - before, 0);
  await fill(page, '#login-form [name=phone]', phone);
  await fill(page, '#login-form [name=password]', password);
  await submit(page, '#login-form');
  await page.waitFor("Boolean(document.querySelector('.bottom-nav [data-nav=products]')) && document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.loading-state')", 20000);
  const sessionInfo = await page.evaluate(`(() => ({ storedPhone: localStorage.getItem('card-mobile-phone'), cookie: document.cookie, hasLoginForm: Boolean(document.querySelector('#login-form')) }))()`);
  eq('login: 6 位密码登录成功进入主界面', sessionInfo.hasLoginForm, false);
  eq('login: 登录手机号写入 localStorage', sessionInfo.storedPhone, phone);
  check('login: JS 不可读 HttpOnly 会话 Cookie', !sessionInfo.cookie.includes('card_mobile_session'), sessionInfo.cookie);
  const session = await pageJson(page, '/api/mobile/auth/session');
  check('login: 登录后会话接口 200', session.status === 200 && session.data?.merchant?.name === merchantName, session);
}

let slug = '';

async function gotoContact(page) {
  await click(page, '[data-nav="contact"]');
  await page.waitFor("Boolean(document.querySelector('[data-contact-preview]')) && Boolean(document.querySelector('.contact-rules')) && !document.querySelector('.loading-state')", 15000);
  await page.waitFor("Boolean(document.querySelector('.contact-qr-img')?.complete && document.querySelector('.contact-qr-img')?.naturalWidth > 0)", 10000).catch(() => {});
  await settle(page);
}

async function contactRuleRightText(page, rule) {
  return page.evaluate(`document.querySelector('.contact-rules [data-card-rule="${rule}"] .rule-right')?.innerText.trim() || ''`);
}

async function loginAux(page, phoneValue, passwordValue) {
  await page.navigate(base + '/m/');
  await page.waitFor("Boolean(document.querySelector('#login-form'))", 15000);
  await settle(page);
  await fill(page, '#login-form [name=phone]', phoneValue);
  await fill(page, '#login-form [name=password]', passwordValue);
  await submit(page, '#login-form');
  await page.waitFor("Boolean(document.querySelector('.bottom-nav')) && !document.querySelector('#login-form')", 15000);
  await settle(page);
}

/* ---------- Main flow ---------- */
try {
  tempDir = await mkdtemp(join(tmpdir(), TEMP_PREFIX));
  cropFixturePath = join(tempDir, 'crop-fixture.png');
  await writeFile(cropFixturePath, garmentPng({ variant: 11 }));
  const filename = join(tempDir, 'isolated.sqlite');
  const wecomEncryptionKey = randomBytes(32).toString('base64url');
  const wecomFetch = async (url, init = {}) => {
    wecomFetchCalls += 1;
    wecomFetches.push({ url: String(url), method: init.method || 'GET' });
    return Response.json({ errcode: 0, errmsg: 'ok' });
  };
  service = await startLocalMerchantServer({
    filename, port: 0, authMode: 'development',
    adminConfiguration: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD, sessionFilename: ':memory:' },
    wecomEncryptionKey, wecomFetch,
    sendNotification: async () => { sendNotificationCalls += 1; throw new Error('Simulated notification transport forbidden in pen acceptance'); },
    storeFactory: async ({ filename: databasePath, options }) => {
      raw = openLocalMerchantStore(databasePath, options);
      return createAsyncMerchantStore(raw);
    },
  });
  base = service.url;

  setScreen('setup');
  const merchant = raw.createMerchant(merchantName);
  phone = '138' + String(Date.now()).slice(-8);
  password = 'Card26';
  await raw.setMobileCredentials(merchant.id, { phone, password });
  const upload = variant => raw.uploadMedia(merchant.id, { kind: 'image', bytes: garmentPng({ variant }) });
  const heroMedia = upload(0);
  const categoryMedia = [upload(1), upload(2), upload(3)];
  const productMedia = [upload(4), upload(5), upload(6), upload(7), upload(8)];
  const qrMedia = upload(9);
  const factoryMedia = upload(10);
  const catTop = raw.saveTerm(merchant.id, 'categories', null, '上衣');
  const catCoat = raw.saveTerm(merchant.id, 'categories', null, '外套');
  const catDress = raw.saveTerm(merchant.id, 'categories', null, '连衣裙');
  const tagA = raw.saveTerm(merchant.id, 'tags', null, EXPECTED_TAG_NAMES[0]);
  const tagB = raw.saveTerm(merchant.id, 'tags', null, EXPECTED_TAG_NAMES[1]);
  const tagC = raw.saveTerm(merchant.id, 'tags', null, EXPECTED_TAG_NAMES[2]);
  const p1 = raw.saveProduct(merchant.id, null, { name: '挺括白衬衫', sku: 'AC-001', description: '高支棉质面料，直身廓形。', categoryId: catTop.id, tagIds: [tagA.id, tagC.id], mediaIds: [productMedia[0].id, productMedia[1].id] });
  const p2 = raw.saveProduct(merchant.id, null, { name: '柔和针织衫', sku: 'AC-002', description: '细腻针织，柔和肩线。', categoryId: catTop.id, tagIds: [tagA.id], mediaIds: [productMedia[2].id] });
  const p3 = raw.saveProduct(merchant.id, null, { name: '廓形长风衣', sku: 'AC-003', description: '挺括面料，利落长线条。', categoryId: catCoat.id, tagIds: [tagB.id], mediaIds: [productMedia[3].id] });
  const p4 = raw.saveProduct(merchant.id, null, { name: '轻盈半裙', sku: 'AC-004', description: '轻盈垂坠，通勤日常。', categoryId: catDress.id, tagIds: [tagB.id, tagC.id], mediaIds: [productMedia[4].id] });
  seeded = { merchant, p1, p2, p3, p4, catTop, catCoat, catDress, tagA, tagB, tagC, heroMedia, categoryMedia, productMedia, qrMedia, factoryMedia };
  const emptyMerchant = raw.createMerchant('空款式工作室');
  const emptyPhone = '139' + String(Date.now()).slice(-8);
  await raw.setMobileCredentials(emptyMerchant.id, { phone: emptyPhone, password });
  const pageMerchant = raw.createMerchant('分页测试工作室');
  const pagePhone = '137' + String(Date.now()).slice(-8);
  await raw.setMobileCredentials(pageMerchant.id, { phone: pagePhone, password });
  const pageMedia = raw.uploadMedia(pageMerchant.id, { kind: 'image', bytes: garmentPng({ variant: 12 }) });
  for (let index = 1; index <= 21; index++) {
    raw.saveProduct(pageMerchant.id, null, { name: `分页款 ${String(index).padStart(2, '0')}`, sku: `PG-${String(index).padStart(3, '0')}`, description: '', categoryId: null, tagIds: [], mediaIds: [pageMedia.id] });
  }
  const seedLogin = await raw.mobileLogin({ phone, password });
  raw.mobileSaveProduct(seedLogin.token, p1.id, { name: p1.name, description: p1.description, categoryId: p1.categoryId || null, mediaIds: p1.mediaIds, featured: true, sku: p1.sku, tagIds: p1.tagIds });
  const homeAfterFeatured = raw.getHome(merchant.id);
  const autoFeaturedItem = homeAfterFeatured.home.modules.featured.items.find(item => item.title === p1.name) || homeAfterFeatured.home.modules.featured.items[0];
  const saveModule = (key, module) => {
    const current = raw.getHome(merchant.id);
    return raw.saveHomeModule(merchant.id, key, { expectedDataVersion: current.dataVersion, module });
  };
  saveModule('hero', { enabled: true, name: brandName, englishName: 'LIN STUDIO', slogan: heroSlogan, description: heroDescription, mediaIds: [heroMedia.id] });
  saveModule('business', { enabled: true, items: [
    { id: 'biz-1', title: '女装设计', icon: 'pen-tool' },
    { id: 'biz-2', title: '小批量打样', icon: 'scissors' },
    { id: 'biz-3', title: '面辅料采购', icon: 'swatch-book' },
    { id: 'biz-4', title: '成衣生产', icon: 'factory' },
  ] });
  saveModule('categories', { enabled: true, items: [
    { id: 'cat-1', title: '女装上衣', description: '衬衫与针织', mediaIds: [categoryMedia[0].id] },
    { id: 'cat-2', title: '连衣裙', description: '通勤与日常', mediaIds: [categoryMedia[1].id] },
    { id: 'cat-3', title: '外套', description: '风衣与西装', mediaIds: [categoryMedia[2].id] },
  ] });
  saveModule('featured', { enabled: false, items: [
    autoFeaturedItem,
    { id: 'feat-2', title: '柔和针织衫', description: '柔和线条', mediaIds: [productMedia[2].id] },
  ] });
  saveModule('factory', { enabled: true, title: '自有合作工厂', description: '稳定产能，支持小单快返。', mediaIds: [factoryMedia.id] });
  saveModule('cooperation', { enabled: false, items: [
    { id: 'coop-1', title: '起订量与打样', description: '支持小批量起订，打样周期 5–7 天。' },
    { id: 'coop-2', title: '交付与结算', description: '确认订单后安排生产，交付时间双方确认。' },
  ] });
  raw.saveContact(merchant.id, { schemaVersion: 2, name: contactFixture.name, phone: contactFixture.phone, wechatId: contactFixture.wechatId, address: contactFixture.address, qrMediaId: qrMedia.id });

  const seededHome = raw.getHome(merchant.id);
  const seededProducts = raw.listProducts(merchant.id, { archived: '0', page: '1', limit: '20' });
  const seededCategories = raw.listTerms(merchant.id, 'categories');
  const seededTags = raw.listTerms(merchant.id, 'tags');
  const seededContact = raw.getContactV2(merchant.id);
  const seededCredential = raw.getMobileCredentialSummary(merchant.id);
  check('seed: 移动凭证已设置（6 位合成密码）', seededCredential.configured === true && seededCredential.phone === phone);
  check('seed: 首页 6 模块顺序', JSON.stringify(seededHome.home.moduleOrder) === JSON.stringify(MODULE_ORDER), seededHome.home.moduleOrder);
  check('seed: 6 个模块内容已填充', MODULE_ORDER.every(key => {
    const module = seededHome.home.modules[key];
    if (key === 'hero') return module.name === brandName && module.englishName === 'LIN STUDIO' && module.slogan === heroSlogan && module.mediaIds.length === 1;
    if (key === 'factory') return module.title.length > 0 && module.description.length > 0 && module.mediaIds.length === 1;
    return Array.isArray(module.items) && module.items.length > 0;
  }), seededHome.home.modules);
  check('seed: 首页显隐按 .pen 示例填充', seededHome.home.modules.business.enabled === true && seededHome.home.modules.categories.enabled === true && seededHome.home.modules.featured.enabled === false && seededHome.home.modules.factory.enabled === true && seededHome.home.modules.cooperation.enabled === false, Object.fromEntries(MODULE_ORDER.map(key => [key, seededHome.home.modules[key].enabled])));
  check('seed: 4 款 / 3 分类 / 3 标签', seededProducts.total === 4 && seededCategories.items.length === 3 && seededTags.items.length === 3, { products: seededProducts.total, categories: seededCategories.items.length, tags: seededTags.items.length });
  check('seed: 已生成主打款并同步首页项', Boolean(autoFeaturedItem) && seededHome.home.modules.featured.items.some(item => item.title === p1.name), seededHome.home.modules.featured.items.map(item => item.title));
  check('seed: 品牌门面 description 已设置', seededHome.home.modules.hero.description === heroDescription, seededHome.home.modules.hero.description);
  check('seed: 联系资料与二维码', seededContact.phone === contactFixture.phone && seededContact.wechatId === contactFixture.wechatId && seededContact.address === contactFixture.address && seededContact.qrMediaId === qrMedia.id, seededContact);

  browser = await launchHeadlessBrowser({ width: 390, height: 844 });
  mobilePage = await openPage('mobile', { width: 390, height: 844, mobile: true });
  await mobilePage.navigate(base + '/m/');
  await mobilePage.waitFor("Boolean(document.querySelector('#login-form'))", 15000);
  await settle(mobilePage);

  // 00 login
  await checkLogin390(mobilePage);
  await inspectLayout(mobilePage, 'login-390');
  await shot(mobilePage, '00-login-390');
  for (const width of [320, 430]) {
    setScreen(`login-${width}`);
    await setViewport(mobilePage, width, 844, true);
    await settle(mobilePage);
    await inspectLayout(mobilePage, `login-${width}`);
    await shot(mobilePage, `login-${width}`);
  }
  await setViewport(mobilePage, 390, 844, true);
  await settle(mobilePage);
  await checkLoginInteractions(mobilePage);

  // 01 home
  setScreen('01-home-390');
  await click(mobilePage, '[data-nav="home"]');
  await mobilePage.waitFor("document.querySelectorAll('[data-module-card]').length === 6 && !document.querySelector('.loading-state')", 15000);
  await settle(mobilePage);
  await checkHome390(mobilePage);
  await shot(mobilePage, '01-home-390');
  await checkHomeHoverFocusAndPreview(mobilePage);
  await checkHomeToggleDirect(mobilePage);
  await checkHomeToggleFailureAndConflict(mobilePage);
  await checkVisitorPreviewHorizontalScroll(mobilePage);

  // 02-07 module drawers
  for (const key of SHEET_ORDER) {
    const file = MODULE_SHEET_FILES[key];
    setScreen(file);
    await openModuleSheet(mobilePage, key);
    await checkModuleSheet(mobilePage, key);
    await inspectLayout(mobilePage, file);
    await shot(mobilePage, file);
    if (key === 'hero') await checkHeroSavePreservesDescription(mobilePage);
    else await closeSheet(mobilePage);
  }
  await checkModuleDrawerNoFlicker(mobilePage);

  // 08 products list
  setScreen('08-products-390');
  await click(mobilePage, '[data-nav="products"]');
  await mobilePage.waitFor("document.querySelectorAll('.product-card').length === 4 && Boolean(document.querySelector('[data-action=\"new-product\"]')) && !document.querySelector('.loading-state')", 15000);
  await settle(mobilePage);
  const mobileProducts = await pageJson(mobilePage, '/api/mobile/products?archived=0&page=1&limit=20');
  check('products: 主打款仅 1 款且为挺括白衬衫', mobileProducts.status === 200 && Array.isArray(mobileProducts.data?.items) && mobileProducts.data.items.filter(item => item.featured).length === 1 && mobileProducts.data.items.find(item => item.featured)?.id === seeded.p1.id, { status: mobileProducts.status, featured: (mobileProducts.data?.items || []).filter(item => item.featured).map(item => item.name) });
  await checkProductsScreen(mobilePage, '08-products-390');
  await inspectLayout(mobilePage, 'products-390');
  await shot(mobilePage, '08-products-390');
  await checkProductsInteractions(mobilePage);
  await checkProductsStates(mobilePage, '08-products-390');
  await checkProductsListNoFlicker(mobilePage);

  // 09 product edit drawer
  setScreen('09-product-edit-drawer-390');
  await click(mobilePage, `[data-product-edit="${seeded.p1.id}"]`);
  await mobilePage.waitFor(`Boolean(document.querySelector('.sheet[data-sheet="product"]')) && document.querySelector('#product-form [data-bind="name"]')?.value === ${JSON.stringify(seeded.p1.name)}`, 15000);
  await settle(mobilePage);
  await checkProductEditSheet(mobilePage, 'product-edit', 390);
  await inspectLayout(mobilePage, 'product-edit-390');
  await shot(mobilePage, '09-product-edit-drawer-390');
  setScreen('crop-modal-3-4-390');
  const productTilesBeforeCrop = await mobilePage.evaluate("[...document.querySelectorAll('.sheet[data-sheet=\"product\"] .upload-tile')].map(tile => tile.dataset.uploadTile)");
  await setFiles(mobilePage, 'input[data-file-add="product"]', [cropFixturePath]);
  await checkCropModal(mobilePage, 'crop-modal-3-4-390', '3:4');
  await inspectLayout(mobilePage, 'crop-modal-3-4-390');
  await shot(mobilePage, 'crop-modal-3-4-390');
  await click(mobilePage, '.crop-cancel');
  await mobilePage.waitFor("!document.querySelector('.crop-dialog')", 10000);
  await settle(mobilePage);
  const productTilesAfterCrop = await mobilePage.evaluate("[...document.querySelectorAll('.sheet[data-sheet=\"product\"] .upload-tile')].map(tile => tile.dataset.uploadTile)");
  check('crop 3:4: 取消裁剪后保留原抽屉与原队列瓦片', await mobilePage.evaluate("Boolean(document.querySelector('.sheet[data-sheet=\"product\"]')) && !document.querySelector('.crop-dialog')") && JSON.stringify(productTilesAfterCrop) === JSON.stringify(productTilesBeforeCrop), { before: productTilesBeforeCrop, after: productTilesAfterCrop });
  setScreen('09-product-edit-drawer-390');
  await checkProductTagInteractions(mobilePage);
  await checkProductDrawerNoFlicker(mobilePage);

  // 10 product action menu
  setScreen('10-product-action-menu-390');
  await click(mobilePage, `[data-product-menu="${seeded.p2.id}"]`);
  await mobilePage.waitFor("Boolean(document.querySelector('.sheet[data-sheet=\"product-menu\"]'))", 10000);
  await settle(mobilePage);
  await checkProductMenuSheet(mobilePage, 'product-menu');
  await inspectLayout(mobilePage, 'product-menu-390');
  await shot(mobilePage, '10-product-action-menu-390');
  await closeSheet(mobilePage);
  await checkProductStatusConfirmCentered(mobilePage, seeded.p2.id);

  // 11 categories page
  setScreen('11-categories-page-390');
  await click(mobilePage, '[data-action="manage-categories"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.categories-page')) && document.querySelectorAll('.category-manage-row').length === 3", 10000);
  await settle(mobilePage);
  await checkCategoriesPage(mobilePage, '11-categories-page-390');
  await inspectLayout(mobilePage, 'categories-page-390');
  await shot(mobilePage, '11-categories-page-390');
  await click(mobilePage, '[data-action="categories-back"]');
  await mobilePage.waitFor("Boolean(document.querySelector('[data-action=\"new-product\"]')) && document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.categories-page')", 15000);
  await settle(mobilePage);

  // 12 contact
  setScreen('12-contact-390');
  await gotoContact(mobilePage);
  await checkContactScreen(mobilePage, '12-contact-390');
  await inspectLayout(mobilePage, 'contact-390');
  await shot(mobilePage, '12-contact-390');
  await checkContactInteractions(mobilePage);
  await click(mobilePage, '[data-action="contact-copy-wechat"]');
  await mobilePage.waitFor("Array.isArray(window.__copiedTexts) && window.__copiedTexts.includes('lin_studio') && document.querySelector('#toast')?.textContent.includes('微信号已复制')", 10000);
  eq('contact: 复制微信号写入剪贴板', await mobilePage.evaluate("window.__copiedTexts[window.__copiedTexts.length - 1]"), contactFixture.wechatId);
  check('contact: 复制微信号 toast 提示', (await mobilePage.evaluate("document.querySelector('#toast').textContent")).includes('微信号已复制'));

  // 13 contact edit drawer
  setScreen('13-contact-edit-drawer-390');
  await click(mobilePage, '[data-action="edit-contact"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.sheet[data-sheet=\"contact\"]')) && Boolean(document.querySelector('#contact-form'))", 10000);
  await settle(mobilePage);
  await checkContactSheet(mobilePage, 'contact-edit', 390);
  await inspectLayout(mobilePage, 'contact-edit-390');
  await shot(mobilePage, '13-contact-edit-drawer-390');
  setScreen('crop-modal-1-1-390');
  const contactTileBeforeCrop = await mobilePage.evaluate(`(() => { const tile = document.querySelector('.sheet[data-sheet="contact"] .upload-tile'); return tile ? { key: tile.dataset.uploadTile, state: tile.dataset.state, src: tile.querySelector('.tile-media')?.getAttribute('src') || '' } : null; })()`);
  await click(mobilePage, '.sheet[data-sheet="contact"] .tile-replace');
  await setFiles(mobilePage, 'input[data-file-replace="contact-qr"]', [cropFixturePath]);
  await checkCropModal(mobilePage, 'crop-modal-1-1-390', '1:1');
  await inspectLayout(mobilePage, 'crop-modal-1-1-390');
  await shot(mobilePage, 'crop-modal-1-1-390');
  await click(mobilePage, '.crop-close');
  await mobilePage.waitFor("!document.querySelector('.crop-dialog')", 10000);
  await settle(mobilePage);
  const contactTileAfterCrop = await mobilePage.evaluate(`(() => { const tile = document.querySelector('.sheet[data-sheet="contact"] .upload-tile'); return tile ? { key: tile.dataset.uploadTile, state: tile.dataset.state, src: tile.querySelector('.tile-media')?.getAttribute('src') || '' } : null; })()`);
  check('crop 1:1: 关闭裁剪后保留原二维码瓦片与抽屉', await mobilePage.evaluate("Boolean(document.querySelector('.sheet[data-sheet=\"contact\"]')) && !document.querySelector('.crop-dialog')") && JSON.stringify(contactTileAfterCrop) === JSON.stringify(contactTileBeforeCrop), { before: contactTileBeforeCrop, after: contactTileAfterCrop });
  setScreen('13-contact-edit-drawer-390');
  await closeSheet(mobilePage);

  // 14 card
  setScreen('14-card-390');
  await click(mobilePage, '[data-nav="card"]');
  await mobilePage.waitFor("Boolean(document.querySelector('[data-card-poster-preview]')) && document.querySelector('[data-card-poster-preview]').complete && document.querySelector('[data-card-poster-preview]').naturalWidth === 750 && document.querySelector('[data-card-poster-preview]').naturalHeight === 1200 && Boolean(document.querySelector('[data-card-rule=\"showcase\"]')) && !document.querySelector('.loading-state')", 25000);
  await settle(mobilePage);
  await checkCardScreen(mobilePage, '14-card-390');
  await inspectLayout(mobilePage, 'card-390');
  await shot(mobilePage, '14-card-390');
  await checkCardInteractions(mobilePage);

  // 15 showcase drawer
  setScreen('15-card-showcase-drawer-390');
  await click(mobilePage, '[data-card-rule="showcase"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.dialog.dialog-drawer')) && document.querySelector('#dialog-title')?.textContent === '对外展示设置' && document.querySelectorAll('[data-showcase-column]').length === 2", 10000);
  await settle(mobilePage);
  await checkShowcaseDrawer(mobilePage, 'showcase', { columnTexts: ['新款（4）', '热销（4）'], summary: '4', checkedIds: [seeded.p1.id, seeded.p2.id, seeded.p3.id, seeded.p4.id], uncheckedIds: [], allChecked: 'true' });
  await inspectLayout(mobilePage, 'showcase-390');
  await shot(mobilePage, '15-card-showcase-drawer-390');
  await checkShowcasePanelStability(mobilePage);
  if (await mobilePage.evaluate("Boolean(document.querySelector('#dialog-root [role=dialog]'))")) await closeDialogPanel(mobilePage);

  // 16 poster modal
  setScreen('16-card-poster-modal-390');
  await click(mobilePage, '[data-action="card-poster-open"]');
  await mobilePage.waitFor("Boolean(document.querySelector('#card-poster-image')) && document.querySelector('#card-poster-image').complete && document.querySelector('#card-poster-image').naturalWidth === 750 && document.querySelector('#card-poster-image').naturalHeight === 1200", 25000);
  await settle(mobilePage);
  await checkPosterModal(mobilePage, 'poster-modal');
  await inspectLayout(mobilePage, 'poster-modal-390');
  await shot(mobilePage, '16-card-poster-modal-390');
  await pressEscape(mobilePage);
  await mobilePage.waitFor("!document.querySelector('#dialog-root [role=dialog]')", 10000);
  await settle(mobilePage);
  eq('poster: Escape 关闭后焦点还原到生成海报', await mobilePage.evaluate("document.activeElement?.dataset?.action || ''"), 'card-poster-open');
  await click(mobilePage, '[data-action="card-poster-open"]');
  await mobilePage.waitFor("Boolean(document.querySelector('#card-poster-image')) && document.querySelector('#card-poster-image').complete && document.querySelector('#card-poster-image').naturalWidth === 750", 25000);
  await settle(mobilePage);
  await clickAt(mobilePage, 4, 4);
  await mobilePage.waitFor("!document.querySelector('#dialog-root [role=dialog]')", 10000);
  await settle(mobilePage);
  eq('poster: 点击遮罩关闭后焦点还原到生成海报', await mobilePage.evaluate("document.activeElement?.dataset?.action || ''"), 'card-poster-open');
  await click(mobilePage, '[data-action="card-poster-open"]');
  await mobilePage.waitFor("Boolean(document.querySelector('#card-poster-image')) && document.querySelector('#card-poster-image').complete && document.querySelector('#card-poster-image').naturalWidth === 750", 25000);
  await settle(mobilePage);
  await click(mobilePage, '#dialog-root .poster-dialog [data-dialog-close]');
  await mobilePage.waitFor("!document.querySelector('#dialog-root [role=dialog]')", 10000);
  await settle(mobilePage);
  eq('poster: 点击关闭按钮关闭后焦点还原到生成海报', await mobilePage.evaluate("document.activeElement?.dataset?.action || ''"), 'card-poster-open');

  // 16b poster styles: gallery/single/minimal preview + QR/background/text rules
  await checkCardPosterStyles(mobilePage);

  // 17 questionnaire drawer (moved to contact tab)
  setScreen('17-card-questionnaire-drawer-390');
  await gotoContact(mobilePage);
  await click(mobilePage, '.contact-rules [data-card-rule="questionnaire"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.dialog.dialog-drawer')) && document.querySelector('#dialog-title')?.textContent === '访客问卷设置' && document.querySelectorAll('[data-questionnaire-row]').length === 3", 10000);
  await settle(mobilePage);
  await checkQuestionnaireDrawer(mobilePage, 'questionnaire');
  await inspectLayout(mobilePage, 'questionnaire-390');
  await shot(mobilePage, '17-card-questionnaire-drawer-390');
  await checkQuestionnairePanelStability(mobilePage);
  await click(mobilePage, '[data-questionnaire-enabled]');
  await mobilePage.waitFor("document.querySelector('[data-questionnaire-enabled]')?.getAttribute('aria-checked') === 'false'", 5000);
  await settle(mobilePage);
  await click(mobilePage, '[data-questionnaire-save]');
  await mobilePage.waitFor("!document.querySelector('#dialog-root [role=dialog]') && document.querySelector('#toast')?.textContent.includes('访客问卷已保存')", 15000);
  await settle(mobilePage);
  eq('contact: 问卷保存关闭后状态即时更新为已关闭', await contactRuleRightText(mobilePage, 'questionnaire'), '已关闭');
  await mobilePage.navigate(base + '/m/');
  await mobilePage.waitFor("Boolean(document.querySelector('.bottom-nav')) && !document.querySelector('.loading-state')", 15000);
  await settle(mobilePage);
  await gotoContact(mobilePage);
  eq('contact: 刷新后进入联系页问卷状态仍为已关闭', await contactRuleRightText(mobilePage, 'questionnaire'), '已关闭');
  await click(mobilePage, '.contact-rules [data-card-rule="questionnaire"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.dialog.dialog-drawer')) && document.querySelector('#dialog-title')?.textContent === '访客问卷设置' && document.querySelector('[data-questionnaire-enabled]')?.getAttribute('aria-checked') === 'false'", 10000);
  await settle(mobilePage);
  await click(mobilePage, '[data-questionnaire-enabled]');
  await mobilePage.waitFor("document.querySelector('[data-questionnaire-enabled]')?.getAttribute('aria-checked') === 'true'", 5000);
  await settle(mobilePage);
  await click(mobilePage, '[data-questionnaire-save]');
  await mobilePage.waitFor("!document.querySelector('#dialog-root [role=dialog]') && document.querySelector('#toast')?.textContent.includes('访客问卷已保存')", 15000);
  await settle(mobilePage);
  eq('contact: 问卷再次保存后状态即时恢复为已开启', await contactRuleRightText(mobilePage, 'questionnaire'), '已开启');
  setScreen('12-contact-390');
  await click(mobilePage, '[data-nav="home"]');
  await mobilePage.waitFor("document.querySelectorAll('[data-module-card]').length === 6 && !document.querySelector('.loading-state')", 15000);
  await gotoContact(mobilePage);
  eq('contact: 离开重进联系页问卷状态仍为已开启', await contactRuleRightText(mobilePage, 'questionnaire'), '已开启');

  // 18 notification drawer (moved to contact tab)
  setScreen('18-card-notification-drawer-390');
  await click(mobilePage, '.contact-rules [data-card-rule="notifications"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.dialog.dialog-drawer')) && document.querySelector('#dialog-title')?.textContent === '留言通知' && Boolean(document.querySelector('[data-notification-status-chip]')) && !document.querySelector('[data-notification-save]')?.disabled", 15000);
  await settle(mobilePage);
  await checkNotificationDrawer(mobilePage, 'notifications');
  await inspectLayout(mobilePage, 'notification-390');
  await shot(mobilePage, '18-card-notification-drawer-390');
  await closeDialogPanel(mobilePage);

  // Extra 320 width checks
  await setViewport(mobilePage, 320, 844, true);
  await settle(mobilePage);
  setScreen('home-320');
  await click(mobilePage, '[data-nav="home"]');
  await mobilePage.waitFor("document.querySelectorAll('[data-module-card]').length === 6 && !document.querySelector('.loading-state')", 15000);
  await settle(mobilePage);
  await inspectLayout(mobilePage, 'home-320');
  await shot(mobilePage, 'home-320');
  await checkHomeToggleWidthVariant(mobilePage, 'home-toggle-320');
  setScreen('hero-drawer-320');
  await openModuleSheet(mobilePage, 'hero');
  await checkHeroSheet(mobilePage, 'hero-320', 320);
  await inspectLayout(mobilePage, 'hero-drawer-320');
  await shot(mobilePage, 'hero-drawer-320');
  await closeSheet(mobilePage);
  setScreen('products-320');
  await click(mobilePage, '[data-nav="products"]');
  await mobilePage.waitFor("document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.loading-state')", 15000);
  await settle(mobilePage);
  await checkProductsHeader(mobilePage, 'products-320');
  await inspectLayout(mobilePage, 'products-320');
  await shot(mobilePage, 'products-320');
  setScreen('product-edit-drawer-320');
  await click(mobilePage, `[data-product-edit="${seeded.p1.id}"]`);
  await mobilePage.waitFor(`Boolean(document.querySelector('.sheet[data-sheet="product"]')) && document.querySelector('#product-form [data-bind="name"]')?.value === ${JSON.stringify(seeded.p1.name)}`, 15000);
  await settle(mobilePage);
  await checkProductEditSheet(mobilePage, 'product-edit-320', 320);
  await inspectLayout(mobilePage, 'product-edit-drawer-320');
  await shot(mobilePage, 'product-edit-drawer-320');
  await closeSheet(mobilePage);
  setScreen('categories-page-320');
  await click(mobilePage, '[data-action="manage-categories"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.categories-page')) && document.querySelectorAll('.category-manage-row').length === 3", 10000);
  await settle(mobilePage);
  await inspectLayout(mobilePage, 'categories-page-320');
  await shot(mobilePage, 'categories-page-320');
  await click(mobilePage, '[data-action="categories-back"]');
  await mobilePage.waitFor("Boolean(document.querySelector('[data-action=\"new-product\"]')) && !document.querySelector('.categories-page')", 15000);
  await settle(mobilePage);
  setScreen('contact-320');
  await gotoContact(mobilePage);
  await inspectLayout(mobilePage, 'contact-320');
  await shot(mobilePage, 'contact-320');
  setScreen('contact-edit-drawer-320');
  await click(mobilePage, '[data-action="edit-contact"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.sheet[data-sheet=\"contact\"]')) && Boolean(document.querySelector('#contact-form'))", 10000);
  await settle(mobilePage);
  await checkContactSheet(mobilePage, 'contact-edit-320', 320);
  await inspectLayout(mobilePage, 'contact-edit-drawer-320');
  await closeSheet(mobilePage);
  setScreen('contact-320');
  await click(mobilePage, '.contact-rules [data-card-rule="questionnaire"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.dialog.dialog-drawer')) && document.querySelector('#dialog-title')?.textContent === '访客问卷设置' && document.querySelectorAll('[data-questionnaire-row]').length === 3", 10000);
  await settle(mobilePage);
  await checkQuestionnaireDrawer(mobilePage, 'questionnaire-320');
  await inspectLayout(mobilePage, 'questionnaire-drawer-320');
  await closeDialogPanel(mobilePage);
  setScreen('contact-320');
  await click(mobilePage, '.contact-rules [data-card-rule="notifications"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.dialog.dialog-drawer')) && document.querySelector('#dialog-title')?.textContent === '留言通知' && Boolean(document.querySelector('[data-notification-status-chip]')) && !document.querySelector('[data-notification-save]')?.disabled", 15000);
  await settle(mobilePage);
  await checkNotificationDrawer(mobilePage, 'notifications-320');
  await inspectLayout(mobilePage, 'notification-drawer-320');
  await closeDialogPanel(mobilePage);
  setScreen('card-320');
  await click(mobilePage, '[data-nav="card"]');
  await mobilePage.waitFor("Boolean(document.querySelector('[data-card-poster-preview]')) && document.querySelector('[data-card-poster-preview]').complete && document.querySelector('[data-card-poster-preview]').naturalWidth === 750 && Boolean(document.querySelector('[data-card-rule=\"showcase\"]')) && !document.querySelector('.loading-state')", 25000);
  await settle(mobilePage);
  await checkCardPreviewFit(mobilePage, 'card-320', 320);
  await inspectLayout(mobilePage, 'card-320');
  await shot(mobilePage, 'card-320');
  setScreen('showcase-drawer-320');
  await click(mobilePage, '[data-card-rule="showcase"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.dialog.dialog-drawer')) && document.querySelector('#dialog-title')?.textContent === '对外展示设置' && document.querySelectorAll('[data-showcase-column]').length === 2", 10000);
  await settle(mobilePage);
  await checkShowcaseDrawer(mobilePage, 'showcase-320', { columnTexts: ['新款（3）', '热销（2）'], summary: '3', checkedIds: [seeded.p2.id, seeded.p3.id, seeded.p4.id], uncheckedIds: [seeded.p1.id], allChecked: 'mixed' });
  await inspectLayout(mobilePage, 'showcase-drawer-320');
  await shot(mobilePage, 'showcase-drawer-320');
  await closeDialogPanel(mobilePage);
  setScreen('poster-modal-320');
  await click(mobilePage, '[data-action="card-poster-open"]');
  await mobilePage.waitFor("Boolean(document.querySelector('#card-poster-image')) && document.querySelector('#card-poster-image').complete && document.querySelector('#card-poster-image').naturalWidth === 750", 25000);
  await settle(mobilePage);
  await checkPosterModal(mobilePage, 'poster-modal-320');
  await inspectLayout(mobilePage, 'poster-modal-320');
  await shot(mobilePage, 'poster-modal-320');
  await closeDialogPanel(mobilePage);

  // Extra 430 width checks
  await setViewport(mobilePage, 430, 844, true);
  await settle(mobilePage);
  setScreen('home-430');
  await click(mobilePage, '[data-nav="home"]');
  await mobilePage.waitFor("document.querySelectorAll('[data-module-card]').length === 6 && !document.querySelector('.loading-state')", 15000);
  await settle(mobilePage);
  await inspectLayout(mobilePage, 'home-430');
  await shot(mobilePage, 'home-430');
  await checkHomeToggleWidthVariant(mobilePage, 'home-toggle-430');
  setScreen('hero-drawer-430');
  await openModuleSheet(mobilePage, 'hero');
  await checkHeroSheet(mobilePage, 'hero-430', 430);
  await inspectLayout(mobilePage, 'hero-drawer-430');
  await closeSheet(mobilePage);
  setScreen('products-430');
  await click(mobilePage, '[data-nav="products"]');
  await mobilePage.waitFor("document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.loading-state')", 15000);
  await settle(mobilePage);
  await checkProductsHeader(mobilePage, 'products-430');
  await inspectLayout(mobilePage, 'products-430');
  await shot(mobilePage, 'products-430');
  setScreen('product-edit-drawer-430');
  await click(mobilePage, `[data-product-edit="${seeded.p1.id}"]`);
  await mobilePage.waitFor(`Boolean(document.querySelector('.sheet[data-sheet="product"]')) && document.querySelector('#product-form [data-bind="name"]')?.value === ${JSON.stringify(seeded.p1.name)}`, 15000);
  await settle(mobilePage);
  await checkProductEditSheet(mobilePage, 'product-edit-430', 430);
  await inspectLayout(mobilePage, 'product-edit-drawer-430');
  await shot(mobilePage, 'product-edit-drawer-430');
  await closeSheet(mobilePage);
  setScreen('contact-430');
  await gotoContact(mobilePage);
  await inspectLayout(mobilePage, 'contact-430');
  await shot(mobilePage, 'contact-430');
  setScreen('contact-edit-drawer-430');
  await click(mobilePage, '[data-action="edit-contact"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.sheet[data-sheet=\"contact\"]')) && Boolean(document.querySelector('#contact-form'))", 10000);
  await settle(mobilePage);
  await checkContactSheet(mobilePage, 'contact-edit-430', 430);
  await inspectLayout(mobilePage, 'contact-edit-drawer-430');
  await closeSheet(mobilePage);
  setScreen('contact-430');
  await click(mobilePage, '.contact-rules [data-card-rule="questionnaire"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.dialog.dialog-drawer')) && document.querySelector('#dialog-title')?.textContent === '访客问卷设置' && document.querySelectorAll('[data-questionnaire-row]').length === 3", 10000);
  await settle(mobilePage);
  await checkQuestionnaireDrawer(mobilePage, 'questionnaire-430');
  await inspectLayout(mobilePage, 'questionnaire-drawer-430');
  await closeDialogPanel(mobilePage);
  setScreen('card-430');
  await click(mobilePage, '[data-nav="card"]');
  await mobilePage.waitFor("Boolean(document.querySelector('[data-card-poster-preview]')) && document.querySelector('[data-card-poster-preview]').complete && document.querySelector('[data-card-poster-preview]').naturalWidth === 750 && Boolean(document.querySelector('[data-card-rule=\"showcase\"]')) && !document.querySelector('.loading-state')", 25000);
  await settle(mobilePage);
  await checkCardPreviewFit(mobilePage, 'card-430', 430);
  await inspectLayout(mobilePage, 'card-430');
  await shot(mobilePage, 'card-430');
  setScreen('notification-drawer-430');
  await gotoContact(mobilePage);
  await click(mobilePage, '.contact-rules [data-card-rule="notifications"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.dialog.dialog-drawer')) && document.querySelector('#dialog-title')?.textContent === '留言通知' && Boolean(document.querySelector('[data-notification-status-chip]')) && !document.querySelector('[data-notification-save]')?.disabled", 15000);
  await settle(mobilePage);
  await checkNotificationDrawer(mobilePage, 'notifications-430');
  await inspectLayout(mobilePage, 'notification-drawer-430');
  await shot(mobilePage, 'notification-drawer-430');
  await closeDialogPanel(mobilePage);
  setScreen('categories-page-430');
  await click(mobilePage, '[data-nav="products"]');
  await mobilePage.waitFor("document.querySelectorAll('.product-card').length === 4 && !document.querySelector('.loading-state')", 15000);
  await settle(mobilePage);
  await click(mobilePage, '[data-action="manage-categories"]');
  await mobilePage.waitFor("Boolean(document.querySelector('.categories-page')) && document.querySelectorAll('.category-manage-row').length === 3", 10000);
  await settle(mobilePage);
  await inspectLayout(mobilePage, 'categories-page-430');
  await shot(mobilePage, 'categories-page-430');
  await click(mobilePage, '[data-action="categories-back"]');
  await mobilePage.waitFor("Boolean(document.querySelector('[data-action=\"new-product\"]')) && !document.querySelector('.categories-page')", 15000);
  await settle(mobilePage);

  // Session expiry / 401 clearPrivate flow (replaces old logout UI)
  await checkSessionExpiredFlow(mobilePage);

  // Account drawer: logout/switch/error/401/relogin (ends on login page)
  await checkAccountFlow(mobilePage, { pagePhone, pageMerchantName: '分页测试工作室' });

  // 19 admin credentials dialog (separate 1440 desktop page)
  setScreen('19-admin-credential-dialog-1440');
  adminPage = await openPage('admin', { width: 1440, height: 900, mobile: false });
  await adminPage.navigate(base + '/admin/');
  await adminPage.waitFor("!document.querySelector('#login-view').hidden && !document.querySelector('#login-fields').hidden && !document.querySelector('#login-submit').disabled", 20000);
  await fill(adminPage, '#admin-account', ADMIN_USERNAME);
  await fill(adminPage, '#admin-password', ADMIN_PASSWORD);
  await click(adminPage, '#login-submit');
  await adminPage.waitFor("!document.querySelector('#admin-view').hidden && !document.querySelector('#refresh-merchants').disabled && document.querySelector('#merchant-total').textContent !== '—'", 25000);
  await adminPage.waitFor(`document.querySelector('#merchant-rows')?.textContent.includes(${JSON.stringify(merchantName)})`, 15000);
  await settle(adminPage);
  await adminPage.evaluate(`(() => {
    const row = [...document.querySelectorAll('#merchant-rows tr')].find(item => item.textContent.includes(${JSON.stringify(merchantName)}));
    const button = row?.querySelector('[data-action="mobile-login"]');
    if (!button) throw new Error('Missing mobile credential button in admin list');
    button.click();
  })()`);
  await adminPage.waitFor("Boolean(document.querySelector('#merchant-login-dialog')?.open) && !document.querySelector('#merchant-login-save')?.disabled", 15000);
  await settle(adminPage);
  await checkAdminDialog(adminPage);

  // Auxiliary isolated merchants: empty main state, empty tags state, pagination
  auxPage = await openPage('aux', { width: 390, height: 844, mobile: true });
  await auxPage.call('Network.clearBrowserCookies');
  await loginAux(auxPage, emptyPhone, password);
  await checkEmptyProductsState(auxPage, 'products-empty-390');
  await checkNewProductDrawerNoTags(auxPage, 'product-new-no-tags-390');
  await auxPage.call('Network.clearBrowserCookies');
  await auxPage.evaluate("localStorage.removeItem('card-mobile-phone')").catch(() => {});
  await loginAux(auxPage, pagePhone, password);
  await checkPaginationState(auxPage, 'products-pagination-390');
} catch (error) {
  fatalError = error;
}

/* ---------- Wrap-up, report, cleanup ---------- */
let report = null;
let wrapError = null;
try {
  setScreen('system');
  if (mobilePage) {
    const nativeDialogs = await mobilePage.evaluate("Array.isArray(window.__nativeDialogs) ? window.__nativeDialogs.length : -1").catch(() => -1);
    check('system: 移动端页面未触发原生 alert/confirm/prompt', nativeDialogs === 0, nativeDialogs);
    check('system: 移动端页面 CdpPage 无未捕获异常', (mobilePage.exceptions || []).length === 0, mobilePage.exceptions);
  } else {
    check('system: 移动端页面已创建', false);
  }
  if (adminPage) {
    const nativeDialogs = await adminPage.evaluate("Array.isArray(window.__nativeDialogs) ? window.__nativeDialogs.length : -1").catch(() => -1);
    check('system: 总控页面未触发原生 alert/confirm/prompt', nativeDialogs === 0, nativeDialogs);
    check('system: 总控页面 CdpPage 无未捕获异常', (adminPage.exceptions || []).length === 0, adminPage.exceptions);
  }
  if (auxPage) {
    check('system: 辅助隔离页面 CdpPage 无未捕获异常', (auxPage.exceptions || []).length === 0, auxPage.exceptions);
  }
  check('system: 无非本地 origin 请求被阻断', blocked.length === 0, blocked.slice(0, 10));
  check('system: 无 console.error', consoleErrors.length === 0, consoleErrors.slice(0, 10));
  check('system: 无未捕获异常（Runtime.exceptionThrown）', exceptions.length === 0, exceptions.slice(0, 10));
  const badStatus = expectedHttpStatusLogs.filter(line => !expectedServerFailureLogs.includes(line)).filter(line => /status of 5\d\d|net::ERR_(?!FAILED|ABORTED)/.test(line));
  check('system: 预期网络日志不含 5xx/异常网络错误', badStatus.length === 0, badStatus);
  check('system: 未调用真实企微/通知 transport', wecomFetchCalls === 0 && sendNotificationCalls === 0, { wecomFetchCalls, sendNotificationCalls });
  for (const name of EXPECTED_390) check(`screens: 已将 390 主截图入账 ${name}.png`, screenshots.some(item => item.name === name), screenshots.map(item => item.name));
  for (const name of EXPECTED_EXTRA) check(`screens: 已生成 320/430 截图 ${name}.png`, screenshots.some(item => item.name === name), screenshots.map(item => item.name));
  for (const item of screenshots) check(`screens: ${item.name}.png 尺寸与视口一致`, item.width === item.viewportWidth && item.height === item.viewportHeight, { png: [item.width, item.height], viewport: [item.viewportWidth, item.viewportHeight] });
} catch (error) {
  wrapError = error;
  if (!fatalError) fatalError = error;
}

try {
  const failures = checks.filter(entry => !entry.passed);
  const passed = failures.length === 0 && !fatalError;
  const screenSummaries = screenshots.map(item => {
    const relatedChecks = checks.filter(entry => entry.screen === item.screenAtCapture);
    const relatedLayout = layoutChecks.filter(entry => entry.screen === item.screenAtCapture);
    return {
      file: item.file, pen: item.pen, title: item.title, path: item.path, width: item.width, height: item.height,
      viewport: item.viewportWidth + 'x' + item.viewportHeight, bytes: item.bytes,
      checksTotal: relatedChecks.length,
      checksPassed: relatedChecks.filter(entry => entry.passed).length,
      checksFailed: relatedChecks.filter(entry => !entry.passed).length,
      layout: relatedLayout.map(entry => ({
        label: entry.label, innerWidth: entry.innerWidth, controls: entry.controls,
        minControlHeight: entry.minHeight, minControlWidth: entry.minWidth, controlsBelow44: entry.below44,
        docScrollWidth: entry.docScrollWidth, bodyScrollWidth: entry.bodyScrollWidth,
        overflow: entry.docScrollWidth > entry.innerWidth + 1 || entry.bodyScrollWidth > entry.innerWidth + 1,
        shortControlCount: entry.shortCount || 0, clippedControlCount: entry.clippedCount || 0, passed: entry.passed,
      })),
      blockedAtCapture: item.blockedAtCapture,
      consoleErrorsAtCapture: item.consoleErrorsAtCapture,
      exceptionsAtCapture: item.exceptionsAtCapture,
    };
  });
  report = {
    passed,
    createdAt: new Date().toISOString(),
    method: '隔离临时 SQLite（mkdtemp 系统 tmp，固定前缀，finally 清理并校验路径前缀）+ startLocalMerchantServer 端口 0 + launchHeadlessBrowser 全新临时 profile + CDP Fetch 协议层阻断非本地 origin（BlockedByClient）+ Node offline-network preload；合成 garment PNG 与合成商家资料；未操作现有桌面/浏览器，未联网，未使用真实云端/通知/生产配置。',
    environment: {
      node: process.version, platform: process.platform,
      browser: '本机既有 Chromium（launchHeadlessBrowser，隔离临时 profile）',
      deviceScaleFactor: 1,
      mobileViewport: '390x844', extraWidths: [320, 430], adminViewport: '1440x900',
      methodsUsed: ['Page.captureScreenshot (CDP)', 'Emulation.setDeviceMetricsOverride', 'Fetch.failRequest', 'Fetch.fulfillRequest', 'Input.dispatchMouseEvent', 'Input.dispatchKeyEvent', 'Runtime/Log listeners'],
    },
    scope: {
      includedPenScreens: EXPECTED_390.length - 1,
      adminReference: 'MUcxK / RZgqP（总控凭证弹窗，1440×900，不计入 /m 22 屏）',
      extraWidths: [320, 430],
      excluded: [],
      cropModal: '通用图片裁剪弹层（TA56j）已纳入：3:4（产品抽屉）与 1:1（联系二维码）各一屏；多文件/取消/拖拽/缩放/重置等交互在 browser-redesign-e2e.mjs 专项验证。',
      caveats: [
        '无头网页截图不含真实手机系统状态栏（9:41）、安全区、原生相机/相册选择器，不等于真机验收。',
        '真实云端、真实企微通知、真实手机拍摄/相册、系统分享/长按保存均由 fake/无头替代，未执行。',
        'Docker 构建/真实多连接 PG 未执行（本脚本仅隔离 SQLite）。',
      ],
    },
    syntheticData: {
      merchantName, brandName,
      productCount: 4, categoryCount: 3, tagCount: 3,
      phoneIsSynthetic: true,
      passwordPolicyExercised: '6 位合成密码（验证客户端 minlength=6 与服务端接受）',
      seededModules: MODULE_ORDER,
      seededContact: { name: contactFixture.name, phone: contactFixture.phone, wechatId: contactFixture.wechatId, address: contactFixture.address },
    },
    summary: {
      checksTotal: checks.length,
      checksPassed: checks.length - failures.length,
      checksFailed: failures.length,
      screenshots: screenshots.length,
      mainScreens390: EXPECTED_390.filter(name => screenshots.some(item => item.name === name)).length,
      extraScreens: EXPECTED_EXTRA.filter(name => screenshots.some(item => item.name === name)).length,
      layoutChecks: layoutChecks.length,
      blocked: blocked.length,
      consoleErrors: consoleErrors.length,
      exceptions: exceptions.length,
      expectedHttpStatusLogs: expectedHttpStatusLogs.length,
      wecomFetchCalls, sendNotificationCalls,
      screensPassed: screenSummaries.filter(item => item.checksFailed === 0).length,
      screensFailed: screenSummaries.filter(item => item.checksFailed > 0).length,
    },
    failures,
    checks,
    screenshots,
    screens: screenSummaries,
    layoutChecks,
    uploadTileHits,
    performanceMetrics,
    horizontalMetrics,
    blocked,
    consoleErrors,
    exceptions,
    expectedHttpStatusLogs,
    wecomFetches,
    ...(fatalError ? { fatalError: fatalError.stack || String(fatalError) } : {}),
    ...(wrapError ? { wrapError: wrapError.stack || String(wrapError) } : {}),
  };
  await writeFile(resultsPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    passed, checksTotal: report.summary.checksTotal, checksPassed: report.summary.checksPassed, checksFailed: report.summary.checksFailed,
    screenshots: report.summary.screenshots, layoutChecks: report.summary.layoutChecks,
    blocked: report.summary.blocked, consoleErrors: report.summary.consoleErrors, exceptions: report.summary.exceptions,
    fatalError: fatalError ? (fatalError.message || String(fatalError)) : null,
    firstFailures: failures.slice(0, 25).map(entry => ({ screen: entry.screen, name: entry.name, detail: entry.detail ?? entry.actual ?? null })),
  }, null, 2));
} catch (error) {
  if (!fatalError) fatalError = error;
  console.error('Failed to write pen acceptance report:', error);
}

async function cleanup() {
  for (const target of [mobilePage, adminPage, auxPage]) { try { await target?.close?.(); } catch { /* best effort */ } }
  try { if (browser) await browser.close(); } catch (error) { console.error('Browser cleanup warning:', error.message); }
  try { if (service) await service.close(); } catch (error) { console.error('Service cleanup warning:', error.message); }
  if (tempDir) {
    const absolute = resolve(tempDir);
    const tempRoot = resolve(tmpdir()) + sep;
    if (!absolute.startsWith(tempRoot) || !basename(absolute).startsWith(TEMP_PREFIX)) {
      throw new Error('Refusing temp cleanup outside isolated prefix: ' + absolute);
    }
    await rm(absolute, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}
try { await cleanup(); } catch (error) { console.error('Cleanup error:', error); if (!fatalError) fatalError = error; }

const failedChecks = checks.filter(entry => !entry.passed);
if (!report || !report.passed) {
  console.error(`pen acceptance FAILED: ${failedChecks.length} failed checks, fatalError=${fatalError ? (fatalError.message || fatalError) : 'none'}`);
  for (const entry of failedChecks.slice(0, 50)) console.error(`- [${entry.screen}] ${entry.name}: ${JSON.stringify(entry.detail ?? entry.actual ?? entry.expected ?? null)}`);
  process.exitCode = 1;
  if (fatalError && failedChecks.length === 0) throw fatalError;
  throw new Error(`pen acceptance failed: ${failedChecks.length} failed checks${fatalError ? '; fatal: ' + (fatalError.message || fatalError) : ''}`);
}
console.log(`pen acceptance PASSED: ${checks.length} checks, ${screenshots.length} screenshots`);


