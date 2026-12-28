// Isolated headless Chromium acceptance for /c/:slug (320/390/430).
// Uses a temporary SQLite database, fake WeCom transport and a fresh browser profile.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
import { garmentPng } from '../mobile-merchant-h5/fixture-image.mjs';
import { openLocalMerchantStore } from '../../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { createAsyncMerchantStore } from '../../../src/server/storage/contracts.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const output = resolve(root, 'tests/evidence/visitor-h5');
const visual = join(output, 'visual');
const reportPath = join(output, 'browser-results.json');
await mkdir(visual, { recursive: true });

const checks = [];
const screenshots = [];
const layoutChecks = [];
const blocked = [];
const consoleErrors = [];
const exceptions = [];
const pageInstances = [];
const allRequests = [];
const outbound = [];
const posterRuns = [];
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rel = path => path.replaceAll('\\', '/');

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(kind, data) {
  const type = Buffer.from(kind), size = Buffer.alloc(4), crc = Buffer.alloc(4);
  size.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([type, data])));
  return Buffer.concat([size, type, data, crc]);
}
function qrFixturePng(size = 360) {
  const modules = 25, cell = Math.floor(size / (modules + 4)), offset = Math.floor((size - cell * modules) / 2);
  const rowLength = size * 3 + 1, pixels = Buffer.alloc(rowLength * size, 255);
  for (let y = 0; y < size; y++) pixels[y * rowLength] = 0;
  const finder = (mx, my) => {
    const on = mx >= 0 && mx < 7 && my >= 0 && my < 7 &&
      (mx === 0 || mx === 6 || my === 0 || my === 6 || (mx >= 2 && mx <= 4 && my >= 2 && my <= 4));
    return { inside: mx >= 0 && mx < 7 && my >= 0 && my < 7 || mx >= modules - 7 && mx < modules && my >= 0 && my < 7 || mx >= 0 && mx < 7 && my >= modules - 7 && my < modules, on };
  };
  const dark = [];
  for (let my = 0; my < modules; my++) for (let mx = 0; mx < modules; mx++) {
    let on;
    const corner = finder(mx, my);
    if (corner.inside) on = corner.on;
    else if ((mx < 8 && my < 8) || (mx >= modules - 8 && my < 8) || (mx < 8 && my >= modules - 8)) on = false;
    else on = ((mx * 37 + my * 17 + mx * my * 3) % 7) < 3;
    if (on) dark.push([mx, my]);
  }
  for (const [mx, my] of dark) {
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const px = offset + mx * cell + x, py = offset + my * cell + y, index = py * rowLength + 1 + px * 3;
      pixels[index] = 24; pixels[index + 1] = 24; pixels[index + 2] = 24;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(pixels)), pngChunk('IEND', Buffer.alloc(0))]);
}

let browser = null;
let service = null;
let tempDir = '';
let activePage = null;

async function openPage(width, height, label) {
  const page = await browser.newPage();
  pageInstances.push(page);
  page.socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data));
    if (message.method === 'Fetch.requestPaused') {
      const { requestId, request } = message.params;
      let origin = '';
      try { origin = new URL(request.url).origin; } catch { origin = ''; }
      if (origin !== base) {
        blocked.push({ label, url: request.url });
        void page.call('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      } else {
        void page.call('Fetch.continueRequest', { requestId }).catch(() => {});
      }
    } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      consoleErrors.push(label + ': ' + message.params.args.map(item => item.value || item.description || '').join(' '));
    } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      const entry = message.params.entry;
      consoleErrors.push(label + ': log ' + entry.text + (entry.url ? ' (' + entry.url + ')' : ''));
    } else if (message.method === 'Runtime.exceptionThrown') {
      const detail = message.params.exceptionDetails;
      exceptions.push(label + ': ' + (detail.exception?.description || detail.text || 'exception'));
    } else if (message.method === 'Network.requestWillBeSent') {
      const request = message.params.request;
      allRequests.push({ label, url: request.url, method: request.method });
    }
  });
  await page.call('Log.enable');
  await page.call('Fetch.enable', { patterns: [{ urlPattern: 'http*', requestStage: 'Request' }] });
  await page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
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
  return { page, width, label };
}

async function reloadPage(page) {
  await page.evaluate('window.__visitorReloadSentinel = true');
  await page.call('Page.reload', { ignoreCache: true });
  await page.waitFor('document.readyState === "complete" && window.__visitorReloadSentinel === undefined', 15000);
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

async function swipeTrack(page, selector, targetSelector, dx) {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const info = await page.evaluate(`(() => {
    const track = document.querySelector(${JSON.stringify(selector)});
    if (!track) return null;
    track.scrollLeft = 0;
    const target = track.querySelector(${JSON.stringify(targetSelector)}) || track;
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    const rect = target.getBoundingClientRect();
    return { x: (rect.left + rect.right) / 2, y: Math.min(Math.max((rect.top + rect.bottom) / 2, 80), innerHeight - 70), before: track.scrollLeft, max: Math.max(0, track.scrollWidth - track.clientWidth), targetRect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } };
  })()`);
  if (!info) return null;
  await wait(120);
  const fresh = await page.evaluate(`(() => {
    const track = document.querySelector(${JSON.stringify(selector)});
    const target = track.querySelector(${JSON.stringify(targetSelector)}) || track;
    const rect = target.getBoundingClientRect();
    return { x: (rect.left + rect.right) / 2, y: Math.min(Math.max((rect.top + rect.bottom) / 2, 80), innerHeight - 70), before: track.scrollLeft, max: Math.max(0, track.scrollWidth - track.clientWidth), width: innerWidth };
  })()`);
  const steps = 8;
  const startX = Math.min(fresh.width - 28, Math.max(28, fresh.x - dx / 2));
  const endX = Math.min(fresh.width - 28, Math.max(28, startX + dx));
  await page.call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const touch = (type, points) => page.call('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [{ x: startX, y: fresh.y, id: 1 }]);
  for (let index = 1; index <= steps; index += 1) {
    await touch('touchMove', [{ x: startX + ((endX - startX) * index) / steps, y: fresh.y, id: 1 }]);
    await wait(18);
  }
  await touch('touchEnd', []);
  await wait(900);
  const after = await page.evaluate(`(() => { const track = document.querySelector(${JSON.stringify(selector)}); return { scrollLeft: track?.scrollLeft || 0, detail: Boolean(document.querySelector('.detail-view')), products: Boolean(document.querySelector('.products-view')) }; })()`);
  await page.call('Emulation.setTouchEmulationEnabled', { enabled: false });
  return { selector, before: fresh.before, max: fresh.max, after: after.scrollLeft, detail: after.detail, products: after.products, startX, endX, y: fresh.y };
}

async function pressEscape(page) {
  await page.call('Input.dispatchKeyEvent', {
    type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27,
  });
  await page.call('Input.dispatchKeyEvent', {
    type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27,
  });
}

async function shot(page, name) {
  const file = join(visual, name + '.png');
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try { await page.screenshot(file); lastError = null; break; } catch (error) { lastError = error; await new Promise(resolve => setTimeout(resolve, 300)); }
  }
  if (lastError) throw new Error('shot ' + name + ': ' + lastError.message);
  screenshots.push(rel(file));
}

async function waitHome(page) {
  await page.waitFor('Boolean(document.querySelector(".home-view .hero"))', 15000);
  await page.waitFor('Boolean(document.querySelector(".hero-img") && document.querySelector(".hero-img").complete && document.querySelector(".hero-img").naturalWidth > 0)', 15000);
  await page.waitFor('!document.querySelector("#visitor-tabs").hidden', 10000);
}

async function loadLazyImages(page, rootSelector) {
  await page.evaluate(`(async () => {
    const root = document.querySelector(${JSON.stringify(rootSelector)});
    if (!root) return;
    const images = [...root.querySelectorAll('img[loading="lazy"]')];
    for (const image of images) {
      image.scrollIntoView({ block: 'center' });
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    await Promise.all(images.map(image => image.complete ? Promise.resolve() : new Promise(resolve => {
      image.addEventListener('load', resolve, { once: true });
      image.addEventListener('error', resolve, { once: true });
      setTimeout(resolve, 5000);
    })));
  })()`);
}

async function checkLayout(page, label, width) {
  const layout = await page.evaluate(`(() => {
    const visible = element => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && !element.closest('[hidden]');
    };
    const controls = [...document.querySelectorAll('button, a[href], textarea, input')].filter(element => {
      if (!visible(element)) return false;
      if (element.matches('[data-dot], [data-inline-link], [data-action="scroll-slide"], .clipboard-proxy')) return false;
      return true;
    }).map(element => {
      const rect = element.getBoundingClientRect();
      return {
        tag: element.tagName,
        action: element.dataset.action || element.dataset.tab || '',
        text: (element.textContent || element.getAttribute('aria-label') || '').trim().slice(0, 18),
        height: Math.round(rect.height * 10) / 10,
        width: Math.round(rect.width * 10) / 10,
      };
    });
    const short = controls.filter(control => control.height < 43);
    return {
      innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      controls: controls.length,
      minHeight: controls.length ? Math.min(...controls.map(control => control.height)) : null,
      short,
    };
  })()`);
  assert.ok(layout.scrollWidth <= layout.innerWidth + 1, `${label}: horizontal overflow ${JSON.stringify(layout)}`);
  assert.ok(layout.bodyScrollWidth <= layout.innerWidth + 1, `${label}: body horizontal overflow ${JSON.stringify(layout)}`);
  assert.equal(layout.short.length, 0, `${label}: short touch controls ${JSON.stringify(layout.short)}`);
  layoutChecks.push({
    width, label, innerWidth: layout.innerWidth, scrollWidth: layout.scrollWidth,
    bodyScrollWidth: layout.bodyScrollWidth, controls: layout.controls, minHeight: layout.minHeight,
  });
}

async function assertImagesLoaded(page, selector, label) {
  const result = await page.evaluate(`(() => {
    const selector = ${JSON.stringify(selector)};
    const images = [...document.querySelectorAll(selector)];
    return { count: images.length, broken: images.filter(image => !image.complete || !image.naturalWidth).map(image => image.getAttribute('src')) };
  })()`);
  assert.ok(result.count > 0, `${label}: no images matched ${selector}`);
  assert.deepEqual(result.broken, [], `${label}: broken images`);
  return result.count;
}

let base = '';
let slug = '';
let cookie = '';

async function nodeSend(path, { method = 'GET', body, useCookie = cookie } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(useCookie ? { Cookie: useCookie } : {}),
      Origin: base,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  let data = null;
  try { data = JSON.parse(bytes.toString('utf8')); } catch { /* non-json */ }
  return { status: response.status, data, headers: response.headers, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

async function updateContact(patch) {
  const current = await nodeSend('/api/mobile/contact');
  assert.equal(current.status, 200, JSON.stringify(current.data));
  const data = current.data || {};
  const body = {
    schemaVersion: 2,
    name: data.name || '',
    phone: data.phone || '',
    wechatId: data.wechatId || '',
    address: data.address || '',
    qrMediaId: data.qrMediaId || null,
    ...patch,
  };
  const saved = await nodeSend('/api/mobile/contact', { method: 'PUT', body });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  return saved.data;
}

async function updateHero(patch) {
  const current = await nodeSend('/api/mobile/home');
  assert.equal(current.status, 200, JSON.stringify(current.data));
  const hero = current.data.home.modules.hero;
  const saved = await nodeSend('/api/mobile/home/hero', {
    method: 'PUT',
    body: { expectedDataVersion: current.data.dataVersion, module: { ...hero, ...patch } },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  return saved.data;
}

function assertColorNear(actual, expected, tolerance, message) {
  assert.ok(
    Array.isArray(actual) && expected.every((value, index) => Math.abs(actual[index] - value) <= tolerance),
    `${message}: expected ${JSON.stringify(expected)}±${tolerance}, got ${JSON.stringify(actual)}`,
  );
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

function posterStatsScript(expectedStyle) {
  const qr = POSTER_QR_RECTS[expectedStyle];
  return `(() => {
    const image = document.querySelector('.poster-image');
    const canvas = document.createElement('canvas');
    canvas.width = 750;
    canvas.height = 1200;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const qr = ${JSON.stringify(qr)};
    const pixels = context.getImageData(qr.x, qr.y, qr.width, qr.height).data;
    let dark = 0, light = 0, mid = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      const sum = pixels[index] + pixels[index + 1] + pixels[index + 2];
      if (sum < 180) dark++;
      else if (sum > 690) light++;
      else mid++;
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
    const panel = document.querySelector('.poster-panel');
    const download = document.querySelector('[data-action="download-poster"], .poster-panel [download], .poster-panel a[href^="data:image"]');
    return {
      style: image.dataset.posterStyle,
      width: image.naturalWidth,
      height: image.naturalHeight,
      isPng: image.src.startsWith('data:image/png;base64,'),
      src: image.src,
      alt: image.alt,
      tip: document.querySelector('.poster-tip')?.textContent || '',
      panelText: panel?.innerText || '',
      hasDownloadButton: Boolean(download),
      hasDownloadText: /下载/.test(panel?.innerText || ''),
      hasOldCopy: /扫码查看名片|长按图片保存到相册/.test(panel?.innerText || ''),
      hasClose: Boolean(document.querySelector('.poster-panel [data-action="close-poster"]')),
      bg: pixel(10, 10),
      divider: ${JSON.stringify(expectedStyle)} === 'gallery' ? pixel(100, 158) : ${JSON.stringify(expectedStyle)} === 'single' ? pixel(100, 100) : null,
      gradientTop: pixel(374, 840),
      gradientBottom: pixel(374, 1199),
      addressInk,
      englishInk,
      dark, light, mid,
      total: pixels.length / 4,
      qr,
    };
  })()`;
}

async function openPosterAndCheck(page, expectedStyle, name, { expectAddress = expectedStyle === 'gallery', expectEnglish = true, expectProduct = expectedStyle === 'single' } = {}) {
  await page.evaluate('window.__posterTextLog = []');
  await click(page, '[data-action="open-poster"]');
  await page.waitFor('Boolean(document.querySelector(".poster-image"))', 20000);
  await page.waitFor('(() => { const image = document.querySelector(".poster-image"); return Boolean(image && image.complete && image.naturalWidth === 750 && image.naturalHeight === 1200); })()', 20000);
  const stats = await page.evaluate(posterStatsScript(expectedStyle));
  const texts = (await page.evaluate('(window.__posterTextLog || []).join("")')).trim();
  assert.equal(stats.style, expectedStyle);
  assert.equal(stats.width, 750);
  assert.equal(stats.height, 1200);
  assert.equal(stats.isPng, true);
  assert.match(stats.alt, /名片海报/);
  assert.ok(stats.alt.includes('翎间工作室'), 'poster alt should include brand');
  assert.equal(stats.tip, '长按上方海报保存图片或直接转发');
  assert.equal(stats.hasDownloadButton, false, 'poster must not expose a download button or link');
  assert.equal(stats.hasDownloadText, false, 'poster panel must not mention download');
  assert.equal(stats.hasOldCopy, false, 'poster panel must not show legacy copy');
  assert.equal(stats.hasClose, true);
  assert.ok(stats.dark > 1200, 'poster QR area should contain dark modules: ' + JSON.stringify(stats));
  assert.ok(stats.light > 3000, 'poster QR area should contain white background: ' + JSON.stringify(stats));
  assert.ok(stats.dark + stats.light > stats.total * 0.4, 'poster QR area should not be blank');
  if (expectedStyle === 'gallery') {
    assertColorNear(stats.bg, [247, 245, 240], 2, 'gallery background should be #F7F5F0');
    assertColorNear(stats.divider, [221, 217, 208], 3, 'gallery header divider should be #DDD9D0');
    if (expectAddress) assert.ok(stats.addressInk > 80, 'gallery poster should render address text: ' + JSON.stringify(stats));
    else assert.ok(stats.addressInk < 10, 'gallery poster without address should leave footer blank: ' + JSON.stringify(stats));
  } else if (expectedStyle === 'single') {
    assertColorNear(stats.bg, [249, 248, 246], 2, 'single background should be #F9F8F6');
    assertColorNear(stats.divider, [226, 223, 217], 3, 'single divider should be #E2DFD9');
  } else {
    const top = stats.gradientTop.reduce((sum, value) => sum + value, 0);
    const bottom = stats.gradientBottom.reduce((sum, value) => sum + value, 0);
    assert.ok(bottom < top - 80, `minimal bottom gradient should be darker than top: top=${top} bottom=${bottom}`);
  }
  if (expectedStyle !== 'minimal') {
    if (expectEnglish) assert.ok(stats.englishInk > 40, 'poster should render the english eyebrow: ' + JSON.stringify(stats));
    else assert.ok(stats.englishInk < 5, 'poster without english must leave the eyebrow blank: ' + JSON.stringify(stats));
  }
  const brandCount = texts.split('翎间工作室').length - 1;
  assert.equal(brandCount, 1, `brand name should appear exactly once on ${expectedStyle} poster: ${texts}`);
  assert.ok(!texts.includes('扫码查看名片'), 'poster must not render the removed scan caption');
  assert.ok(!/138\s*0013\s*8000|lin_studio/.test(texts), 'poster must not render phone/wechat: ' + texts);
  assert.ok(!texts.includes('实时更新的品牌简介。') && !texts.includes('记录剪裁、面料与日常穿着的女装作品。'), 'poster must not render hero description: ' + texts);
  assert.ok(!texts.includes('实时更新的品牌定位') && !texts.includes('独立女装'), 'poster must not render hero slogan: ' + texts);
  assert.ok(!/AC-00|SKU|款号/.test(texts), 'poster must not render SKU: ' + texts);
  if (expectEnglish) assert.ok(texts.includes('LIN STUDIO'), 'poster should render uppercase english name: ' + texts);
  else {
    assert.ok(!texts.toUpperCase().includes('LIN STUDIO'), 'poster without english must not synthesize an english label: ' + texts);
    assert.ok(texts.includes('翎间工作室'), 'poster without english must still render the chinese brand once: ' + texts);
  }
  if (expectedStyle === 'gallery') {
    if (expectAddress) assert.ok(texts.includes('杭州市余杭区合成路 88 号'), 'gallery poster should render address: ' + texts);
    else assert.ok(!texts.includes('合成路'), 'gallery poster without address must not render address text: ' + texts);
  } else {
    assert.ok(!texts.includes('合成路'), `${expectedStyle} poster must not render street address: ${texts}`);
  }
  if (expectedStyle === 'minimal') assert.ok(!texts.includes('挺括白衬衫'), 'minimal poster must not render product names: ' + texts);
  if (expectedStyle === 'single') {
    assert.ok(texts.includes('单品推荐'), 'single poster should render the 单品推荐 eyebrow: ' + texts);
    if (expectProduct) assert.ok(texts.includes('挺括白衬衫'), 'single poster should render the first product name: ' + texts);
  }
  await shot(page, name);
  posterRuns.push({ style: expectedStyle, stats, texts, brandOccurrences: brandCount });
  return { ...stats, texts, brandOccurrences: brandCount };
}

async function cleanup() {
  try { if (browser) await browser.close(); } catch { /* best effort */ }
  try { if (service) await service.close(); } catch { /* best effort */ }
  if (tempDir) await rm(tempDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 });
}

try {
  tempDir = await mkdtemp(join(tmpdir(), 'visitor-h5-browser-'));
  const filename = join(tempDir, 'isolated.sqlite');
  const wecomEncryptionKey = randomBytes(32).toString('base64url');
  const wecomFetch = async (url, init = {}) => {
    outbound.push({ url: String(url), method: init.method });
    return Response.json({ errcode: 0, errmsg: 'ok' });
  };
  let raw;
  let clock = Date.parse('2026-12-15T04:00:00.000Z');
  service = await startLocalMerchantServer({
    filename,
    port: 0,
    now: () => clock,
    authMode: 'development',
    adminConfiguration: { username: 'synthetic-visitor-browser-admin', password: 'Synthetic-visitor-browser-admin-2026!', sessionFilename: ':memory:' },
    wecomEncryptionKey,
    wecomFetch,
    storeFactory: async ({ filename: databasePath, options }) => {
      raw = openLocalMerchantStore(databasePath, options);
      return createAsyncMerchantStore(raw);
    },
  });
  base = service.url;

  // --- Seed isolated merchant data (synthetic garments only) ---
  const brandName = '翎间工作室';
  const phone = '13800138000';
  const password = 'SyntheticBrowser@2026!';
  const merchant = raw.createMerchant('合成女装工作室');
  await raw.setMobileCredentials(merchant.id, { phone, password });
  const upload = (variant, extra = {}) => raw.uploadMedia(merchant.id, { kind: 'image', bytes: garmentPng({ variant, ...extra }) });
  const heroMedia = [upload(0), upload(1), upload(2)];
  const categoryMedia = [upload(1), upload(2), upload(3)];
  const featuredMedia = [upload(3), upload(4)];
  const factoryMedia = [upload(2), upload(4)];
  const productMedia = [upload(0), upload(1), upload(2), upload(3), upload(4), upload(5), upload(0), upload(1)].map(item => item.id);
  const qrMedia = raw.uploadMedia(merchant.id, { kind: 'image', bytes: qrFixturePng(360) });
  // Legacy merchant tags stay only as old data (read-only compatibility); visitor columns default to 新款/热销.
  const tagA = raw.saveTerm(merchant.id, 'tags', null, '当季新款');
  const tagB = raw.saveTerm(merchant.id, 'tags', null, '经典常青');
  const makeProduct = body => {
    clock += 1000;
    return raw.saveProduct(merchant.id, null, body);
  };
  const p5 = makeProduct({ name: '垂感针织开衫', sku: 'LIN-005', description: '柔软垂坠，适合日常叠穿。', tagIds: [tagB.id], mediaIds: [productMedia[7]] });
  const p4 = makeProduct({ name: '廓形长风衣', sku: 'LIN-004', description: '挺括面料，利落长线条。', tagIds: [tagB.id], mediaIds: [productMedia[6]] });
  const p3 = makeProduct({ name: '轻量百褶半裙', sku: 'LIN-003', description: '轻盈百褶，中长版型。', tagIds: [tagA.id], mediaIds: [productMedia[5]] });
  const p2 = makeProduct({ name: '柔和针织衫', sku: 'LIN-002', description: '细腻针织，柔和肩线。', tagIds: [tagA.id], mediaIds: [productMedia[3], productMedia[4]] });
  const p1 = makeProduct({ name: '挺括白衬衫', sku: 'LIN-001', description: '高支棉质面料，直身廓形，适合日常与通勤。', tagIds: [tagA.id], mediaIds: [productMedia[0], productMedia[1], productMedia[2]] });

  raw.saveProfile(merchant.id, {
    name: brandName,
    description: '记录剪裁、面料与日常穿着的女装作品。',
    englishName: 'LIN STUDIO',
    slogan: '独立女装 · 极简日常',
    intro: { enabled: true, mediaIds: [heroMedia[0].id] },
  });
  const saveModule = (moduleId, module) => raw.saveHomeModule(merchant.id, moduleId, {
    expectedDataVersion: raw.getHome(merchant.id).dataVersion,
    module,
  });
  saveModule('hero', {
    enabled: true, name: brandName, englishName: 'LIN STUDIO', slogan: '独立女装 · 极简日常',
    description: '记录剪裁、面料与日常穿着的女装作品。', mediaIds: heroMedia.map(item => item.id),
  });
  saveModule('business', {
    enabled: true,
    items: [
      { id: 'biz-1', title: '极简剪裁', icon: 'scissors' },
      { id: 'biz-2', title: '天然面料', icon: 'shirt' },
      { id: 'biz-3', title: '小批量生产', icon: 'factory' },
    ],
  });
  saveModule('categories', {
    enabled: true,
    items: [
      { id: 'cat-1', title: '外套', description: '廓形与垂感', mediaIds: [categoryMedia[0].id] },
      { id: 'cat-2', title: '衬衫', description: '干净线条', mediaIds: [categoryMedia[1].id] },
      { id: 'cat-3', title: '针织', description: '柔软日常', mediaIds: [categoryMedia[2].id] },
    ],
  });
  saveModule('featured', {
    enabled: true,
    items: [
      { id: 'feat-1', title: '挺括白衬衫', description: '挺括廓形', mediaIds: [featuredMedia[0].id] },
      { id: 'feat-2', title: '柔和针织衫', description: '柔和线条', mediaIds: [featuredMedia[1].id] },
    ],
  });
  saveModule('factory', {
    enabled: true,
    title: '广州源头柔性产线·严控版型与成衣品控',
    description: '专注女装打版与成衣品控\n支持小单快反与稳定交付',
    mediaIds: factoryMedia.map(item => item.id),
  });
  saveModule('cooperation', {
    enabled: true,
    items: [
      { id: 'coo-1', title: '合作方式', description: '支持来图定制与混批选款。' },
      { id: 'coo-2', title: '起订说明', description: '单款 10 件起订，7–15 天出货。' },
    ],
  });
  raw.saveContact(merchant.id, {
    schemaVersion: 2, name: '林然', phone: '138 0013 8000', address: '杭州市余杭区合成路 88 号',
    wechatId: 'lin_studio', qrMediaId: qrMedia.id,
  });

  const login = await nodeSend('/api/mobile/auth/login', { method: 'POST', body: { phone, password }, useCookie: '' });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  cookie = login.cookie;
  const cardResponse = await nodeSend('/api/mobile/card');
  assert.equal(cardResponse.status, 200, JSON.stringify(cardResponse.data));
  slug = cardResponse.data.slug;
  assert.match(slug, /^[A-Za-z0-9_-]{8,32}$/);
  assert.equal(cardResponse.data?.showcase?.version, 2, 'new merchant default showcase is v2');
  assert.deepEqual(cardResponse.data?.showcase?.columns, {
    new: { mode: 'all', productIds: [] },
    hot: { mode: 'all', productIds: [] },
  });
  assert.deepEqual(cardResponse.data?.tags, [
    { id: 'new', name: '新款', count: 5 },
    { id: 'hot', name: '热销', count: 5 },
  ]);
  const legacyTagsRead = await nodeSend('/api/mobile/tags');
  assert.equal(legacyTagsRead.status, 200, JSON.stringify(legacyTagsRead.data));
  assert.deepEqual(legacyTagsRead.data?.items?.map(tag => tag.name).sort(), ['当季新款', '经典常青'].sort());
  const tagWriteDenied = await nodeSend('/api/mobile/tags', { method: 'POST', body: { name: '冻结新标签' } });
  assert.equal(tagWriteDenied.status, 403);
  assert.equal(tagWriteDenied.data?.error?.code, 'tag_write_disabled');
  checks.push('新商家名片默认展示 v2 两栏目 all（新款/热销各 5 款）；旧标签只读保留、写接口 403 tag_write_disabled');
  const customFields = [
    { id: 'name', label: '您的称呼', required: true },
    { id: 'wechat', label: '微信号', required: false },
    { id: 'channel', label: '采购渠道/店铺名', required: true },
    { id: 'company', label: '公司名称', required: false },
  ];
  const savedQuestionnaire = await nodeSend('/api/mobile/card/questionnaire', { method: 'PUT', body: { enabled: true, fields: customFields } });
  assert.equal(savedQuestionnaire.status, 200, JSON.stringify(savedQuestionnaire.data));
  const visitorUrl = base + '/c/' + slug;
  checks.push('隔离本地服务与合成种子数据入库（商家/旧标签/5 款式/多图/联系二维码/首页模块/自定义问卷）');

  browser = await launchHeadlessBrowser({ width: 390, height: 844 });

  // --- 390: full acceptance flow ---
  const mainCtx = await openPage(390, 844, '390-full');
  const page = mainCtx.page;
  activePage = page;
  // Track full request urls for this page directly.
  const mainRequests = [];
  page.socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data));
    if (message.method === 'Network.requestWillBeSent') mainRequests.push({ url: message.params.request.url, method: message.params.request.method, postData: message.params.request.postData || '' });
  });

  await page.navigate(visitorUrl);
  await waitHome(page);
  await page.waitFor('document.querySelectorAll(".visitor-tab").length === 3', 10000);
  assert.equal(await page.evaluate('document.title'), brandName, 'home tab title is the brand name');

  const chrome = await page.evaluate(`(() => {
    const hero = document.querySelector('.hero').getBoundingClientRect();
    const tabs = [...document.querySelectorAll('.visitor-tab')].map(button => button.textContent.trim());
    const whiteTopBar = [...document.querySelectorAll('body *')].some(element => {
      if (element.matches('.visitor-app, .visitor-view')) return false;
      const box = element.getBoundingClientRect();
      if (box.top > 4 || box.bottom < 4 || box.width < innerWidth * 0.8) return false;
      const background = getComputedStyle(element).backgroundColor;
      const match = /rgba?\\(([^)]+)\\)/.exec(background);
      if (!match) return false;
      const parts = match[1].split(',').map(Number);
      const alpha = parts.length > 3 ? parts[3] : 1;
      return alpha > 0.6 && parts[0] >= 250 && parts[1] >= 250 && parts[2] >= 250;
    });
    return {
      posterTrigger: Boolean(document.querySelector('[data-action="open-poster"], #poster-trigger, .poster-trigger')),
      heroTop: hero.top, heroWidth: hero.width, heroHeight: hero.height,
      tabs,
      headerCount: document.querySelectorAll('header').length,
      whiteTopBar,
    };
  })()`);
  assert.equal(chrome.posterTrigger, false, 'floating poster button removed');
  assert.ok(chrome.heroTop <= 0.5, 'hero must reach the top edge');
  assert.ok(Math.abs(chrome.heroWidth - 390) <= 1, 'hero full width');
  assert.ok(chrome.heroHeight >= 700, 'hero fills first screen');
  assert.deepEqual(chrome.tabs, ['首页', '款式', '联系']);
  assert.equal(chrome.headerCount, 0, 'no top header bar');
  assert.equal(chrome.whiteTopBar, false, 'no white top bar');
  checks.push('首页：hero 通顶无白色顶栏；无右上悬浮「名片海报」按钮；底部 3 Tab=首页/款式/联系');

  const homeText = await page.evaluate('document.querySelector(".home-view").innerText');
  for (const expected of [
    brandName, 'LIN STUDIO', '独立女装 · 极简日常',
    '主营业务', '极简剪裁', '天然面料', '小批量生产',
    '生产品类', '外套', '衬衫', '主打款式', '挺括白衬衫', '挺括廓形',
    '广州源头柔性产线·严控版型与成衣品控', 'FACTORY', '专注女装打版与成衣品控', '支持小单快反与稳定交付',
    '合作须知', '合作方式', '支持来图定制与混批选款。', '起订说明',
  ]) assert.ok(homeText.includes(expected), 'home missing text: ' + expected);
  for (const stale of ['风格方向', '作品分类', '精选主打', '作品说明', 'COLLECTIONS']) assert.ok(!homeText.includes(stale), 'stale home heading: ' + stale);
  assert.ok(!homeText.includes('记录剪裁、面料与日常穿着的女装作品。'), 'home must not render hero description (current spec)');
  assert.equal(await page.evaluate('document.querySelectorAll(".hero-description, .hero-desc, .hero-intro").length'), 0, 'home must not render a hero description node');
  const moduleOrder = await page.evaluate('[...document.querySelectorAll(".home-view [data-module]")].map(node => node.dataset.module)');
  assert.deepEqual(moduleOrder, ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation']);
  const factoryStyle = await page.evaluate(`(() => {
    const section = document.querySelector('.home-factory');
    if (!section) return null;
    const box = section.getBoundingClientRect(), style = getComputedStyle(section);
    const heading = section.querySelector('.section-head');
    const title = section.querySelector('.section-head h2');
    const sub = section.querySelector('.section-head p');
    const slide = section.querySelector('.factory-slide');
    const desc = section.querySelector('.factory-desc');
    const slideBox = slide.getBoundingClientRect();
    return {
      background: style.backgroundColor, color: style.color,
      paddingTop: parseFloat(style.paddingTop), paddingLeft: parseFloat(style.paddingLeft), paddingBottom: parseFloat(style.paddingBottom),
      headingAlign: getComputedStyle(heading).textAlign, titleColor: getComputedStyle(title).color, titleWeight: getComputedStyle(title).fontWeight,
      subText: sub.textContent.trim(), subColor: getComputedStyle(sub).color,
      subTransform: getComputedStyle(sub).textTransform, subSpacing: parseFloat(getComputedStyle(sub).letterSpacing),
      slideLeftInset: slideBox.left - box.left, slideRightInset: box.right - slideBox.right,
      slideWidth: slideBox.width, slideRadius: getComputedStyle(slide).borderRadius, slideRatio: slideBox.width / slideBox.height,
      descAlign: getComputedStyle(desc).textAlign, descColor: getComputedStyle(desc).color,
      dotsCount: section.querySelectorAll('.factory-dots .dot').length,
    };
  })()`);
  assert.ok(factoryStyle, 'factory module rendered');
  assert.equal(factoryStyle.background, 'rgb(22, 22, 22)');
  assert.equal(factoryStyle.color, 'rgb(245, 244, 241)');
  assert.ok(factoryStyle.paddingTop >= 42 && factoryStyle.paddingLeft >= 18 && factoryStyle.paddingBottom >= 32, 'factory dark container padding: ' + JSON.stringify(factoryStyle));
  assert.equal(factoryStyle.headingAlign, 'center');
  assert.equal(factoryStyle.titleColor, 'rgb(245, 244, 241)');
  assert.equal(factoryStyle.titleWeight, '400');
  assert.equal(factoryStyle.subText, 'FACTORY');
  assert.equal(factoryStyle.subColor, 'rgba(255, 255, 255, 0.55)');
  assert.equal(factoryStyle.subTransform, 'uppercase');
  assert.ok(factoryStyle.subSpacing >= 2, 'FACTORY letter spacing: ' + factoryStyle.subSpacing);
  assert.ok(factoryStyle.slideLeftInset >= 18 && factoryStyle.slideRightInset >= 18 && factoryStyle.slideWidth < 390 - 30, 'factory image is inset and not full bleed: ' + JSON.stringify(factoryStyle));
  assert.equal(factoryStyle.slideRadius, '12px');
  assert.ok(Math.abs(factoryStyle.slideRatio - 16 / 9) < 0.06, 'factory image 16:9: ' + factoryStyle.slideRatio);
  assert.equal(factoryStyle.descAlign, 'center');
  assert.equal(factoryStyle.descColor, 'rgba(255, 255, 255, 0.78)');
  assert.equal(factoryStyle.dotsCount, 2);
  checks.push('首页工厂模块：深色容器内边距、居中白色主标题、浅灰大写 FACTORY 副标、内缩 16:9 圆角 12px 轮播图、居中浅灰简介');
  await loadLazyImages(page, '.home-view');
  await page.evaluate('window.scrollTo(0, 0)');
  await page.evaluate('document.querySelector(".home-factory").scrollIntoView({ block: "start" })');
  await shot(page, 'home-factory-390');
  await page.evaluate('window.scrollTo(0, 0)');
  const homeImages = await assertImagesLoaded(page, '.home-view .media-img', 'home');
  assert.ok(homeImages >= 5, 'home images loaded');
  await checkLayout(page, 'home-390', 390);
  await shot(page, 'home-390');
  await page.evaluate('document.querySelector(".home-business").scrollIntoView()');
  await shot(page, 'home-modules-390');
  await page.evaluate('window.scrollTo(0, 0)');
  checks.push('首页按实时数据渲染模块并使用与 /m 预览一致的默认标题（主营业务/生产品类/主打款式/合作须知），图片加载成功');

  const heroMarkup = await page.evaluate(`(() => {
    const hero = document.querySelector('.hero');
    const carousel = hero?.querySelector('.hero-media.hero-carousel');
    const strip = hero?.querySelector('.hero-strip');
    const copy = hero?.querySelector('.hero-copy');
    const shade = hero?.querySelector('.hero-shade');
    const category = document.querySelector('.category-strip');
    return {
      slides: strip?.querySelectorAll('.hero-slide[data-slide]').length || 0,
      dots: carousel?.querySelectorAll('.hero-dots .dot').length || 0,
      autoplay: carousel?.getAttribute('data-autoplay') || '',
      copyOutside: Boolean(strip && copy && !strip.contains(copy)),
      shadeOutside: Boolean(strip && shade && !strip.contains(shade)),
      categoryAutoplay: category?.getAttribute('data-autoplay') || '',
      categorySlides: category?.querySelectorAll('.category-card[data-slide]').length || 0,
      categoryOverflow: Boolean(category && category.scrollWidth > category.clientWidth + 1),
    };
  })()`);
  assert.deepEqual(heroMarkup, {
    slides: 3, dots: 3, autoplay: '4000', copyOutside: true, shadeOutside: true,
    categoryAutoplay: '4000', categorySlides: 3, categoryOverflow: true,
  }, 'hero multi-image carousel and category strip markup');
  const heroIndexBefore = await page.evaluate('Number(document.querySelector(".hero-carousel")?.dataset.activeIndex || 0)');
  await page.waitFor(`Number(document.querySelector(".hero-carousel")?.dataset.activeIndex || 0) !== ${heroIndexBefore}`, 8000);
  const heroTouch = await swipeTrack(page, '.hero-strip', '.hero-img', -220);
  assert.ok(heroTouch && heroTouch.max > 0 && heroTouch.after > heroTouch.before, 'hero touch swipe: ' + JSON.stringify(heroTouch));
  assert.equal(heroTouch.detail, false, 'hero touch swipe must not open detail');
  await page.evaluate('document.querySelector(".hero-strip").scrollLeft = 0');
  await page.evaluate('document.querySelector(".category-strip").scrollIntoView({ block: "center" })');
  const categoryIndexBefore = await page.evaluate('Number(document.querySelector(".category-strip")?.dataset.activeIndex || 0)');
  await page.waitFor(`Number(document.querySelector(".category-strip")?.dataset.activeIndex || 0) !== ${categoryIndexBefore}`, 8000);
  await page.evaluate('window.scrollTo(0, 0)');
  checks.push('首页品牌门面 3 图渲染、胶囊圆点、文字叠层独立、4000ms 自动轮播与触摸滑动；生产品类溢出时 4000ms 自动轮播');

  const featuredTouch = await swipeTrack(page, '.featured-strip', '.featured-card .featured-media', -220);
  assert.ok(featuredTouch && featuredTouch.max > 0 && featuredTouch.after > featuredTouch.before, 'featured touch swipe: ' + JSON.stringify(featuredTouch));
  assert.equal(featuredTouch.detail, false, 'featured touch swipe must not open detail');
  assert.equal(await page.evaluate('document.querySelectorAll(".featured-strip .gallery").length'), 0, 'featured card must not nest a gallery');
  await page.evaluate('document.querySelector(".featured-strip").scrollLeft = 0');
  const categoryTouch = await swipeTrack(page, '.category-strip', '.category-card', -160);
  assert.ok(categoryTouch && categoryTouch.max > 0 && categoryTouch.after > categoryTouch.before, 'category touch swipe: ' + JSON.stringify(categoryTouch));
  assert.equal(categoryTouch.detail, false, 'category touch swipe must not open detail');
  await page.evaluate('document.querySelector(".category-strip").scrollLeft = 0');
  await page.evaluate('window.scrollTo(0, 0)');
  checks.push('首页横向轨道：触摸左滑主打与分类卡片均产生真实 scrollLeft 位移且不误触进入详情');

  // Products tab
  await click(page, '.visitor-tab[data-tab="products"]');
  await page.waitFor('Boolean(document.querySelector(".products-view")) && !document.querySelector(".products-loading") && document.querySelectorAll(".product-card").length === 5', 15000);
  assert.equal(await page.evaluate('document.title'), brandName, 'products tab title drops the 款式 prefix');
  const tagInfo = await page.evaluate(`(() => {
    const grid = getComputedStyle(document.querySelector('.product-grid'));
    const photo = document.querySelector('.product-photo').getBoundingClientRect();
    return {
      ariaLabel: document.querySelector('.tag-tabs')?.getAttribute('aria-label') || '',
      ids: [...document.querySelectorAll('.tag-tab')].map(node => node.dataset.tagId),
      names: [...document.querySelectorAll('.tag-tab .tag-name')].map(node => node.textContent.trim()),
      counts: [...document.querySelectorAll('.tag-tab .tag-count')].map(node => node.textContent.trim()),
      selected: [...document.querySelectorAll('.tag-tab')].map(node => node.getAttribute('aria-selected')),
      products: [...document.querySelectorAll('.product-name')].map(node => node.textContent.trim()),
      skus: [...document.querySelectorAll('.product-sku')].map(node => node.textContent.trim()),
      columns: grid.gridTemplateColumns.split(' ').filter(Boolean).length,
      photoRatio: photo.width / photo.height,
      footer: document.querySelector('.products-foot p')?.textContent.trim(),
      contactButton: document.querySelector('.contact-link')?.textContent.trim(),
      hasPageTitle: Boolean(document.querySelector('.view-header, .view-title')),
      titleText: document.querySelector('.view-title')?.textContent.trim() || '',
      tabsCentered: (() => { const tabs = [...document.querySelectorAll('.tag-tab')]; const bar = document.querySelector('.tag-tabs')?.getBoundingClientRect(); const first = tabs[0]?.getBoundingClientRect(), last = tabs[tabs.length - 1]?.getBoundingClientRect(); return Boolean(bar && first && last) && Math.abs(((first.left + last.right) / 2) - (bar.left + bar.width / 2)) <= 2; })(),
      justify: getComputedStyle(document.querySelector('.tag-tabs')).justifyContent,
      topPadding: parseFloat(getComputedStyle(document.querySelector('.products-view')).paddingTop) || 0,
    };
  })()`);
  assert.equal(tagInfo.ariaLabel, '展示栏目');
  assert.deepEqual(tagInfo.ids, ['new', 'hot']);
  assert.deepEqual(tagInfo.names, ['新款', '热销']);
  assert.deepEqual(tagInfo.counts, ['5', '5']);
  assert.deepEqual(tagInfo.selected, ['true', 'false']);
  assert.deepEqual(tagInfo.products, ['挺括白衬衫', '柔和针织衫', '轻量百褶半裙', '廓形长风衣', '垂感针织开衫']);
  assert.deepEqual(tagInfo.skus, ['LIN-001', 'LIN-002', 'LIN-003', 'LIN-004', 'LIN-005']);
  assert.equal(tagInfo.columns, 2);
  assert.ok(Math.abs(tagInfo.photoRatio - 0.75) < 0.03, 'product photo 3:4 ratio: ' + tagInfo.photoRatio);
  assert.equal(tagInfo.footer, '仅展示部分当季精选 · 联系获取完整图册与报价');
  assert.equal(tagInfo.contactButton, '联系我们');
  assert.equal(tagInfo.hasPageTitle, false, 'products page drops 款式画册 title');
  assert.equal(tagInfo.tabsCentered, true, 'products tabs horizontally centered: ' + JSON.stringify({ justify: tagInfo.justify, topPadding: tagInfo.topPadding }));
  assert.ok(tagInfo.topPadding > 0, 'products page keeps clean top spacing');
  await loadLazyImages(page, '.products-view');
  await page.evaluate('window.scrollTo(0, 0)');
  await assertImagesLoaded(page, '.products-view .media-img', 'products');
  await checkLayout(page, 'products-390', 390);
  await shot(page, 'products-390');
  checks.push('款式：2 个展示栏目（新款/热销）含款数、默认新款、双列 3:4 画册网格、款名/款号、底部私域说明与联系我们入口');

  await click(page, '.tag-tab[data-tag-id="hot"]');
  await page.waitFor('Boolean(document.querySelector(".products-view")) && !document.querySelector(".products-loading") && document.querySelectorAll(".product-card").length === 5 && document.querySelector(".tag-tab[data-tag-id=hot]")?.getAttribute("aria-selected") === "true"', 15000);
  assert.ok(mainRequests.some(request => request.url.includes('/api/visitor/cards/' + slug + '/products?') && request.url.includes('tagId=hot')), 'column switch requests tagId=hot');
  await loadLazyImages(page, '.products-view');
  await page.evaluate('window.scrollTo(0, 0)');
  await checkLayout(page, 'products-tag2-390', 390);
  await shot(page, 'products-tag2-390');
  const legacyTagQuery = await nodeSend('/api/visitor/cards/' + slug + '/products?tagId=' + encodeURIComponent(tagA.id));
  assert.equal(legacyTagQuery.status, 400);
  assert.equal(legacyTagQuery.data?.error?.code, 'invalid_input');
  await click(page, '.tag-tab[data-tag-id="new"]');
  await page.waitFor('Boolean(document.querySelector(".products-view")) && !document.querySelector(".products-loading") && document.querySelectorAll(".product-card").length === 5 && document.querySelector(".tag-tab[data-tag-id=new]")?.getAttribute("aria-selected") === "true"', 15000);
  checks.push('款式栏目切换真实请求 tagId=hot/new 并按栏目刷新列表（旧 tagId 请求 400）');

  // Detail
  await click(page, `[data-action="open-product"][data-product-id="${p1.id}"]`);
  await page.waitFor('Boolean(document.querySelector(".detail-view"))', 10000);
  await page.waitFor('document.querySelector(".detail-view .gallery-slide img")?.complete && document.querySelector(".detail-view .gallery-slide img")?.naturalWidth > 0', 15000);
  assert.equal(await page.evaluate('document.title'), '挺括白衬衫', 'product detail title is the concise product name');
  const detailInfo = await page.evaluate(`(() => ({
    name: document.querySelector('.detail-name')?.textContent.trim(),
    sku: document.querySelector('.detail-sku')?.textContent.trim(),
    desc: document.querySelector('.detail-desc')?.textContent.trim(),
    tagNodes: document.querySelectorAll('.detail-tag, .detail-tags').length,
    tags: [...document.querySelectorAll('.detail-tag')].map(node => node.textContent.trim()),
    slides: document.querySelectorAll('.gallery-slide').length,
    dots: document.querySelectorAll('[data-dot]').length,
    dotsPressed: [...document.querySelectorAll('[data-dot]')].map(node => node.getAttribute('aria-pressed')),
    tabsHidden: getComputedStyle(document.querySelector('.visitor-tabs')).display === 'none',
    favoritePressed: document.querySelector('[data-action="favorite"]')?.getAttribute('aria-pressed'),
    actions: [...document.querySelectorAll('.detail-actions [data-action]')].map(node => node.dataset.action),
  }))()`);
  assert.equal(detailInfo.name, '挺括白衬衫');
  assert.ok(detailInfo.sku.includes('LIN-001'));
  assert.ok(detailInfo.desc.includes('高支棉质面料'));
  assert.equal(detailInfo.tagNodes, 0, 'detail must not render legacy tag chips');
  assert.deepEqual(detailInfo.tags, []);
  assert.equal(detailInfo.slides, 3);
  assert.equal(detailInfo.dots, 3);
  assert.deepEqual(detailInfo.dotsPressed, ['true', 'false', 'false']);
  assert.equal(detailInfo.tabsHidden, true);
  assert.equal(detailInfo.favoritePressed, 'false');
  assert.deepEqual(detailInfo.actions, ['favorite', 'share', 'view-contact']);

  await click(page, '[data-dot="1"]');
  await page.waitFor('document.querySelector("[data-dot=\\"1\\"]").getAttribute("aria-pressed") === "true"', 5000);
  await page.waitFor('Math.abs(document.querySelector(".gallery").scrollLeft - document.querySelector(".gallery").clientWidth) <= 2', 5000);
  await page.waitFor('(() => { const image = document.querySelectorAll(".gallery-slide img")[1]; return image && image.complete && image.naturalWidth > 0; })()', 10000);
  assert.equal(await page.evaluate('document.querySelector("[data-dot=\\"0\\"]").getAttribute("aria-pressed")'), 'false');
  checks.push('详情：多图 scroll-snap 轮播与 dots 同步，3:4 图片真实加载');

  await click(page, '.gallery-slide[data-index="0"]');
  await page.waitFor('Boolean(document.querySelector(".lightbox"))', 10000);
  await page.waitFor('Boolean(document.querySelector(".lightbox-image") && document.querySelector(".lightbox-image").complete && document.querySelector(".lightbox-image").naturalWidth > 0)', 15000);
  await pressEscape(page);
  await page.waitFor('!document.querySelector(".lightbox")', 10000);
  const lightboxFocus = await page.evaluate('document.activeElement?.matches(".gallery-slide[data-index=\\"0\\"]")');
  const lightboxFocusInfo = await page.evaluate(`(() => ({ tag: document.activeElement?.tagName, cls: document.activeElement?.className, action: document.activeElement?.dataset?.action, index: document.activeElement?.dataset?.index, id: document.activeElement?.id }))()`);
  assert.equal(lightboxFocus, true, 'lightbox close restores focus to slide: ' + JSON.stringify(lightboxFocusInfo));
  checks.push('详情：点击图片全屏放大，ESC 关闭并恢复焦点');

  await click(page, '[data-action="favorite"]');
  await page.waitFor('document.querySelector("[data-action=\\"favorite\\"]").getAttribute("aria-pressed") === "true"', 5000);
  const favoriteStored = await page.evaluate(`(() => ({ stored: JSON.parse(localStorage.getItem(${JSON.stringify('visitor-h5-favorites:' + slug)}) || '[]'), toast: document.querySelector('#toast').textContent }))()`);
  assert.deepEqual(favoriteStored.stored, [p1.id]);
  assert.equal(favoriteStored.toast, '已收藏');
  await click(page, '[data-action="favorite"]');
  await page.waitFor('document.querySelector("[data-action=\\"favorite\\"]").getAttribute("aria-pressed") === "false"', 5000);
  assert.equal(await page.evaluate('document.querySelector("#toast").textContent'), '已取消收藏');
  await click(page, '[data-action="favorite"]');
  await page.waitFor('document.querySelector("[data-action=\\"favorite\\"]").getAttribute("aria-pressed") === "true"', 5000);
  await click(page, '[data-action="share"]');
  await page.waitFor(`Array.isArray(window.__copiedTexts) && window.__copiedTexts.includes(location.href)`, 5000);
  assert.match(await page.evaluate('document.querySelector("#toast").textContent'), /已复制|链接/);
  await checkLayout(page, 'detail-390', 390);
  await shot(page, 'detail-390');
  checks.push('详情：收藏/取消收藏写 localStorage（按 slug 隔离）并有 toast；转发好友降级复制链接');

  await click(page, '[data-action="view-contact"]');
  await page.waitFor('Boolean(document.querySelector(".contact-view"))', 10000);
  await page.waitFor('Boolean(document.querySelector(".contact-card.is-locked"))', 15000);
  assert.equal(await page.evaluate('document.title'), brandName, 'contact tab title drops the 联系 prefix');

  // Contact locked + questionnaire
  const lockedInfo = await page.evaluate(`(() => {
    const card = document.querySelector('.contact-card.is-locked');
    const style = getComputedStyle(card);
    const text = document.querySelector('.contact-view').innerText;
    return {
      backgroundImage: style.backgroundImage,
      text,
      hasBadge: Boolean(document.querySelector('.locked-badge')),
      hasPageTitle: Boolean(document.querySelector('.view-header, .view-title')),
      hasLockIcon: Boolean(document.querySelector('.locked-lock img')),
      lockTop: document.querySelector('.locked-lock')?.getBoundingClientRect().top || 0,
      hasOldCopy: text.includes('联系方式已保护') || text.includes('填写问卷后即可查看联系人、电话与微信号。'),
      buttonText: document.querySelector('[data-action="open-questionnaire"]')?.textContent.trim(),
      favoritesHeading: document.querySelector('#favorites-title')?.textContent.trim(),
      favoriteNames: [...document.querySelectorAll('.favorite-copy strong')].map(node => node.textContent.trim()),
      favoriteSkus: [...document.querySelectorAll('.favorite-copy small')].map(node => node.textContent.trim()),
      copiedCount: Array.isArray(window.__copiedTexts) ? window.__copiedTexts.length : 0,
    };
  })()`);
  assert.ok(lockedInfo.backgroundImage.includes('rgb(18, 18, 18)') || lockedInfo.backgroundImage.includes('rgb(28, 28, 27)'), 'dark contact card: ' + lockedInfo.backgroundImage);
  assert.ok(!lockedInfo.text.includes('138 0013 8000'));
  assert.equal(lockedInfo.hasBadge, false);
  assert.equal(lockedInfo.hasPageTitle, false, 'contact page drops 联系 title');
  assert.equal(lockedInfo.hasOldCopy, false);
  assert.equal(lockedInfo.hasLockIcon, true);
  assert.ok(lockedInfo.lockTop > 0);
  assert.equal(lockedInfo.buttonText, '填写问卷查看联系方式');
  assert.equal(lockedInfo.favoritesHeading, '已收藏款式清单');
  assert.deepEqual(lockedInfo.favoriteNames, ['挺括白衬衫']);
  assert.deepEqual(lockedInfo.favoriteSkus, ['LIN-001']);
  await loadLazyImages(page, '.contact-view');
  await page.evaluate('window.scrollTo(0, 0)');
  await checkLayout(page, 'contact-locked-390', 390);
  await shot(page, 'contact-locked-390');
  checks.push('联系：未解锁炭黑名片仅保留居中锁图标与主按钮，无保护徽标/说明，已收藏清单展示收藏款');

  await click(page, '[data-action="open-questionnaire"]');
  await page.waitFor('Boolean(document.querySelector("#dialog-root [role=\\"dialog\\"]"))', 10000);
  const dialogInfo = await page.evaluate(`(() => {
    const dialog = document.querySelector('#dialog-root [role="dialog"]');
    const rect = dialog.getBoundingClientRect();
    const body = dialog.querySelector('.dialog-body');
    return {
      labels: [...dialog.querySelectorAll('.field-label')].map(node => node.textContent.replace(/\\s+/g, ' ').trim()),
      required: [...dialog.querySelectorAll('.required-mark')].length,
      fields: [...dialog.querySelectorAll('.field-input')].map(node => ({ id: node.dataset.fieldId, tag: node.tagName, maxLength: node.maxLength, required: node.hasAttribute('required') })),
      top: rect.top, bottom: rect.bottom, width: rect.width, innerWidth, innerHeight,
      panelMaxHeight: getComputedStyle(dialog).maxHeight,
      bodyOverflow: getComputedStyle(body).overflowY,
    };
  })()`);
  assert.deepEqual(dialogInfo.labels, ['您的称呼 *', '微信号', '采购渠道/店铺名 *', '公司名称']);
  assert.equal(dialogInfo.required, 2);
  assert.equal(dialogInfo.fields.length, 4);
  assert.ok(dialogInfo.fields.every(field => field.tag === 'TEXTAREA' && field.maxLength === 300));
  assert.deepEqual(dialogInfo.fields.map(field => field.required), [true, false, true, false]);
  assert.ok(dialogInfo.top >= 0 && dialogInfo.bottom <= dialogInfo.innerHeight + 1, 'dialog fits viewport');
  assert.ok(dialogInfo.width <= dialogInfo.innerWidth - 30);
  assert.equal(dialogInfo.bodyOverflow, 'auto');
  await checkLayout(page, 'questionnaire-390', 390);
  await shot(page, 'questionnaire-390');
  checks.push('问卷弹窗：按后端动态字段渲染 4 题（2 必填带星标、2 选填），单文本 300 字上限，适配视口滚动');

  await pressEscape(page);
  await page.waitFor('!document.querySelector("#dialog-root [role=\\"dialog\\"]")', 10000);
  assert.equal(await page.evaluate('document.activeElement?.dataset?.action'), 'open-questionnaire', 'ESC restores focus to unlock trigger');
  checks.push('问卷弹窗：ESC 关闭并恢复触发按钮焦点');

  await click(page, '[data-action="open-questionnaire"]');
  await page.waitFor('Boolean(document.querySelector("#dialog-root [role=\\"dialog\\"]"))', 10000);
  await page.evaluate('document.querySelector("#dialog-root [data-mask]").click()');
  await page.waitFor('!document.querySelector("#dialog-root [role=\\"dialog\\"]")', 10000);
  checks.push('问卷弹窗：遮罩点击关闭');

  await click(page, '[data-action="open-questionnaire"]');
  await page.waitFor('Boolean(document.querySelector("#dialog-root [role=\\"dialog\\"]"))', 10000);
  const unlockPostsBefore = mainRequests.filter(request => request.method === 'POST' && request.url.includes('/contact-unlock')).length;
  await click(page, '[data-action="submit-questionnaire"]');
  await page.waitFor('Boolean(document.querySelector("#dialog-root .form-error:not([hidden])"))', 5000);
  assert.ok((await page.evaluate('document.querySelector("#dialog-root .form-error").textContent')).includes('您的称呼'));
  assert.equal(await page.evaluate('Boolean(document.querySelector("#dialog-root [role=\\"dialog\\"]"))'), true);
  assert.equal(mainRequests.filter(request => request.method === 'POST' && request.url.includes('/contact-unlock')).length, unlockPostsBefore, 'invalid submit must not hit network');
  checks.push('问卷必填校验：空提交出现 role=alert 错误、弹窗保持打开且不发请求');

  await fill(page, '[data-field-id="name"]', '王五');
  await fill(page, '[data-field-id="channel"]', '合作门店');
  await fill(page, '[data-field-id="company"]', '合成公司');
  await click(page, '[data-action="submit-questionnaire"]');
  await page.waitFor('Boolean(document.querySelector(".contact-card.is-unlocked"))', 15000);
  await page.waitFor('document.querySelector("img.contact-qr") && document.querySelector("img.contact-qr").complete && document.querySelector("img.contact-qr").naturalWidth > 0', 15000);
  const unlockedInfo = await page.evaluate(`(() => {
    const qr = document.querySelector('img.contact-qr');
    return {
      name: document.querySelector('.contact-name')?.textContent.trim(),
      phone: document.querySelector('.contact-phone')?.textContent.trim(),
      wechat: document.querySelector('.contact-wechat')?.textContent.trim(),
      address: document.querySelector('.contact-address')?.textContent.trim(),
      qrSrc: qr?.getAttribute('src') || '',
      qrWidth: qr?.naturalWidth || 0,
      callHref: document.querySelector('[data-action="call-phone"]')?.getAttribute('href') || '',
      copyWechat: Boolean(document.querySelector('[data-action="copy-wechat"]')),
      copyPhone: Boolean(document.querySelector('[data-action="copy-phone"]')),
      phoneFontSize: getComputedStyle(document.querySelector('.contact-phone')).fontSize,
      phoneFontWeight: getComputedStyle(document.querySelector('.contact-phone')).fontWeight,
      shareCard: Boolean(document.querySelector('[data-action="share-card"]')),
      toast: document.querySelector('#toast').textContent,
      token: sessionStorage.getItem(${JSON.stringify('visitor-h5-unlock:' + slug)}) || '',
      unlockPosts: performance.getEntriesByType('resource').filter(entry => entry.name.includes('/contact-unlock')).length,
    };
  })()`);
  assert.equal(unlockedInfo.name, '林然');
  assert.equal(unlockedInfo.phone, '138 0013 8000');
  assert.equal(unlockedInfo.wechat, 'lin_studio');
  assert.equal(unlockedInfo.address, '杭州市余杭区合成路 88 号');
  assert.match(unlockedInfo.token, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(unlockedInfo.qrSrc.startsWith('blob:'), 'QR loaded via authenticated blob fetch');
  assert.ok(unlockedInfo.qrWidth > 0);
  assert.equal(unlockedInfo.callHref, 'tel:13800138000');
  assert.equal(unlockedInfo.copyWechat, true);
  assert.equal(unlockedInfo.copyPhone, true);
  assert.equal(unlockedInfo.phoneFontSize, '15px');
  assert.equal(unlockedInfo.phoneFontWeight, '500');
  assert.equal(unlockedInfo.shareCard, true);
  const unlockBody = (() => { try { return JSON.parse([...mainRequests].reverse().find(request => request.method === 'POST' && request.url.includes('/contact-unlock'))?.postData || '{}'); } catch { return {}; } })();
  assert.ok(Array.isArray(unlockBody.favoriteProductIds) && unlockBody.favoriteProductIds.includes(p1.id), 'contact-unlock sends current favorite product ids');
  assert.equal(unlockedInfo.toast, '已解锁联系方式');
  assert.equal(await page.evaluate('Boolean(document.querySelector("[data-action=\\"open-questionnaire\\"]"))'), false);
  await checkLayout(page, 'contact-unlocked-390', 390);
  await shot(page, 'contact-unlocked-390');
  checks.push('问卷提交成功：解锁联系方式与令牌头加载二维码（blob），token 仅存 sessionStorage，换显已解锁态');

  await click(page, '[data-action="copy-wechat"]');
  await page.waitFor('Array.isArray(window.__copiedTexts) && window.__copiedTexts.includes("lin_studio")', 5000);
  assert.equal(await page.evaluate('document.querySelector("#toast").textContent'), '已复制微信号');
  await click(page, '[data-action="copy-phone"]');
  await page.waitFor('Array.isArray(window.__copiedTexts) && window.__copiedTexts.includes("13800138000")', 5000);
  assert.equal(await page.evaluate('document.querySelector("#toast").textContent'), '已复制电话号码');
  await click(page, '[data-action="copy-favorites"]');
  await page.waitFor('Array.isArray(window.__copiedTexts) && window.__copiedTexts[window.__copiedTexts.length - 1] === "1. LIN-001"', 5000);
  assert.equal(await page.evaluate('document.querySelector("#toast").textContent'), '已复制全部款号');
  checks.push('联系：电话 15px/500 + 复制电话写入纯号码、复制微信号、复制全部款号按「1. SKU」写入剪贴板并 toast');

  await click(page, '.favorite-main');
  await page.waitFor('Boolean(document.querySelector(".detail-view"))', 10000);
  assert.equal(await page.evaluate('document.querySelector(".detail-name")?.textContent.trim()'), '挺括白衬衫');
  await click(page, '[data-action="close-detail"]');
  await page.waitFor('Boolean(document.querySelector(".contact-card.is-unlocked")) && Boolean(document.querySelector(".contact-phone"))', 10000);
  await page.waitFor('Boolean(document.querySelector("img.contact-qr") && document.querySelector("img.contact-qr").complete && document.querySelector("img.contact-qr").naturalWidth > 0)', 10000);
  checks.push('收藏清单条目可进入详情并返回已解锁联系页');

  await reloadPage(page);
  await waitHome(page);
  assert.equal(await page.evaluate('document.title'), brandName, 'reloaded home title is the brand name');
  await click(page, '.visitor-tab[data-tab="contact"]');
  await page.waitFor('Boolean(document.querySelector(".contact-card.is-unlocked"))', 15000);
  assert.equal(await page.evaluate('document.title'), brandName, 'contact tab title after reload is the brand name');
  await page.waitFor('Boolean(document.querySelector("img.contact-qr") && document.querySelector("img.contact-qr").complete && document.querySelector("img.contact-qr").naturalWidth > 0)', 15000);
  await page.waitFor('Boolean(document.querySelector(".favorite-item"))', 10000);
  assert.equal(await page.evaluate('document.querySelector(".contact-phone")?.textContent.trim()'), '138 0013 8000');
  assert.equal(await page.evaluate('document.querySelector(".favorite-copy strong")?.textContent.trim()'), '挺括白衬衫');
  await checkLayout(page, 'contact-unlocked-reload-390', 390);
  await shot(page, 'contact-unlocked-reload-390');
  checks.push('刷新保持：sessionStorage 解锁态、二维码与 localStorage 收藏清单在重载后恢复');

  await click(page, '[data-action="remove-favorite"]');
  await page.waitFor('Boolean(document.querySelector(".favorites-empty"))', 5000);
  assert.deepEqual(await page.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify('visitor-h5-favorites:' + slug)}) || '[]')`), []);
  assert.equal(await page.evaluate('document.querySelector("#toast").textContent'), '已取消收藏');
  await page.waitFor('Boolean(document.querySelector("img.contact-qr") && document.querySelector("img.contact-qr").complete && document.querySelector("img.contact-qr").naturalWidth > 0)', 10000);
  checks.push('收藏清单：取消收藏后空态、localStorage 同步，二维码保持加载');

  // Realtime changes through mobile API
  const renamed = await nodeSend(`/api/mobile/products/${p2.id}`, {
    method: 'PUT', body: { name: '实时改名款', description: p2.description, categoryId: '', mediaIds: p2.mediaIds, sku: p2.sku },
  });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
  assert.deepEqual(renamed.data?.product?.tagIds, [tagA.id], 'omitting tagIds keeps legacy tag relation');
  const legacyShowcasePut = await nodeSend('/api/mobile/card', {
    method: 'PUT', body: { showcase: { mode: 'all', tabs: [{ tagId: tagA.id, hiddenProductIds: [p3.id] }] } },
  });
  assert.equal(legacyShowcasePut.status, 400);
  assert.equal(legacyShowcasePut.data?.error?.code, 'invalid_input');
  const visibleBeforeHide = await nodeSend('/api/visitor/cards/' + slug + '/products?tagId=new');
  assert.equal(visibleBeforeHide.status, 200, JSON.stringify(visibleBeforeHide.data));
  assert.equal(visibleBeforeHide.data?.tagId, 'new');
  assert.equal(visibleBeforeHide.data?.total, 5);
  const idsWithoutP3 = visibleBeforeHide.data.items.map(item => item.id).filter(id => id !== p3.id);
  assert.equal(idsWithoutP3.length, 4);
  const hiddenCard = await nodeSend('/api/mobile/card', {
    method: 'PUT',
    body: { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: idsWithoutP3 }, hot: { mode: 'selected', productIds: idsWithoutP3 } } } },
  });
  assert.equal(hiddenCard.status, 200, JSON.stringify(hiddenCard.data));
  assert.equal(hiddenCard.data?.showcase?.version, 2);
  assert.deepEqual(hiddenCard.data?.showcase?.columns?.new, { mode: 'selected', productIds: idsWithoutP3 });
  assert.deepEqual(hiddenCard.data?.showcase?.columns?.hot, { mode: 'selected', productIds: idsWithoutP3 });
  assert.deepEqual(hiddenCard.data?.tags, [
    { id: 'new', name: '新款', count: 4 },
    { id: 'hot', name: '热销', count: 4 },
  ]);
  const homeBefore = await nodeSend('/api/mobile/home');
  assert.equal(homeBefore.status, 200, JSON.stringify(homeBefore.data));
  const heroUpdate = await nodeSend('/api/mobile/home/hero', {
    method: 'PUT',
    body: {
      expectedDataVersion: homeBefore.data.dataVersion,
      module: { ...homeBefore.data.home.modules.hero, slogan: '实时更新的品牌定位', description: '实时更新的品牌简介。' },
    },
  });
  assert.equal(heroUpdate.status, 200, JSON.stringify(heroUpdate.data));

  await reloadPage(page);
  await waitHome(page);
  const realtimeHomeText = await page.evaluate('document.querySelector(".home-view").innerText');
  assert.ok(realtimeHomeText.includes('实时更新的品牌定位'));
  assert.ok(!realtimeHomeText.includes('实时更新的品牌简介。'), 'home must not render hero description after realtime update (current spec)');
  const homeAfterHeroUpdate = await nodeSend('/api/mobile/home');
  assert.equal(homeAfterHeroUpdate.status, 200, JSON.stringify(homeAfterHeroUpdate.data));
  assert.equal(homeAfterHeroUpdate.data?.home?.modules?.hero?.description, '实时更新的品牌简介。', 'hero description is still persisted but intentionally not rendered on the home view');
  await click(page, '.visitor-tab[data-tab="products"]');
  await page.waitFor('Boolean(document.querySelector(".products-view")) && !document.querySelector(".products-loading") && document.querySelectorAll(".product-card").length === 4', 15000);
  const realtimeProducts = await page.evaluate(`(() => ({
    names: [...document.querySelectorAll('.product-name')].map(node => node.textContent.trim()),
    counts: [...document.querySelectorAll('.tag-tab .tag-count')].map(node => node.textContent.trim()),
  }))()`);
  assert.deepEqual(realtimeProducts.names, ['挺括白衬衫', '实时改名款', '廓形长风衣', '垂感针织开衫']);
  assert.deepEqual(realtimeProducts.counts, ['4', '4']);
  const hiddenMedia = await fetch(base + '/api/visitor/cards/' + encodeURIComponent(slug) + '/media/' + encodeURIComponent(p3.mediaIds[0]), { cache: 'no-store' });
  assert.equal(hiddenMedia.status, 404);
  const visibleMedia = await fetch(base + '/api/visitor/cards/' + encodeURIComponent(slug) + '/media/' + encodeURIComponent(p1.mediaIds[0]), { cache: 'no-store' });
  await visibleMedia.arrayBuffer();
  assert.equal(visibleMedia.status, 200);
  checks.push('实时性：手机 API 改款名（省略 tagIds 保留旧关系）/v2 选款隐藏 p3/改首页文案后访客刷新立即生效，隐藏款媒体 404、选中款媒体 200；旧 v1 showcase 写入被拒 400');

  // Legacy v1 showcase row compatibility: read-time mapping to v2 (new = union visible products, hot empty).
  const legacyShowcase = {
    mode: 'selected',
    tabs: [{ tagId: tagA.id, hiddenProductIds: [p3.id] }, { tagId: tagB.id, hiddenProductIds: [] }],
  };
  {
    const handle = new DatabaseSync(filename);
    try {
      handle.exec('PRAGMA busy_timeout = 5000');
      handle.prepare('UPDATE visitor_card_settings SET showcase = ? WHERE merchant_id = ?').run(JSON.stringify(legacyShowcase), merchant.id);
      const stored = handle.prepare('SELECT showcase FROM visitor_card_settings WHERE merchant_id = ?').get(merchant.id);
      assert.equal(stored?.showcase, JSON.stringify(legacyShowcase), 'legacy v1 showcase fixture written');
    } finally {
      handle.close();
    }
  }
  const legacyCard = await nodeSend('/api/mobile/card');
  assert.equal(legacyCard.status, 200, JSON.stringify(legacyCard.data));
  assert.deepEqual(legacyCard.data?.showcase, {
    version: 2,
    columns: {
      new: { mode: 'selected', productIds: [p1.id, p2.id, p4.id, p5.id] },
      hot: { mode: 'selected', productIds: [] },
    },
  }, 'legacy v1 selected maps to new union and empty hot');
  assert.deepEqual(legacyCard.data?.tags, [
    { id: 'new', name: '新款', count: 4 },
    { id: 'hot', name: '热销', count: 0 },
  ]);

  await reloadPage(page);
  await waitHome(page);
  await click(page, '.visitor-tab[data-tab="products"]');
  await page.waitFor('Boolean(document.querySelector(".products-view")) && !document.querySelector(".products-loading") && document.querySelectorAll(".product-card").length === 4', 15000);
  const legacyColumnInfo = await page.evaluate(`(() => ({
    names: [...document.querySelectorAll('.tag-tab .tag-name')].map(node => node.textContent.trim()),
    counts: [...document.querySelectorAll('.tag-tab .tag-count')].map(node => node.textContent.trim()),
    selected: [...document.querySelectorAll('.tag-tab')].map(node => node.getAttribute('aria-selected')),
    products: [...document.querySelectorAll('.product-name')].map(node => node.textContent.trim()),
  }))()`);
  assert.deepEqual(legacyColumnInfo.names, ['新款', '热销']);
  assert.deepEqual(legacyColumnInfo.counts, ['4', '0']);
  assert.deepEqual(legacyColumnInfo.selected, ['true', 'false']);
  assert.deepEqual(legacyColumnInfo.products, ['挺括白衬衫', '实时改名款', '廓形长风衣', '垂感针织开衫']);
  const hiddenLegacyMedia = await fetch(base + '/api/visitor/cards/' + encodeURIComponent(slug) + '/media/' + encodeURIComponent(p3.mediaIds[0]), { cache: 'no-store' });
  assert.equal(hiddenLegacyMedia.status, 404);
  const shownLegacyMedia = await fetch(base + '/api/visitor/cards/' + encodeURIComponent(slug) + '/media/' + encodeURIComponent(p1.mediaIds[0]), { cache: 'no-store' });
  await shownLegacyMedia.arrayBuffer();
  assert.equal(shownLegacyMedia.status, 200);
  checks.push('旧 v1 展示数据兼容：读时映射为新款 4 款并集/热销空栏，隐藏款媒体 404、选款媒体 200');

  await click(page, '.tag-tab[data-tag-id="hot"]');
  await page.waitFor('Boolean(document.querySelector(".products-view")) && !document.querySelector(".products-loading") && Boolean(document.querySelector(".empty-state"))', 15000);
  const emptyColumnInfo = await page.evaluate(`(() => ({
    cards: document.querySelectorAll('.product-card').length,
    text: document.querySelector('.empty-state')?.innerText || '',
    selected: [...document.querySelectorAll('.tag-tab')].map(node => node.getAttribute('aria-selected')),
    counts: [...document.querySelectorAll('.tag-tab .tag-count')].map(node => node.textContent.trim()),
  }))()`);
  assert.equal(emptyColumnInfo.cards, 0);
  assert.ok(emptyColumnInfo.text.includes('该系列暂无款式'), 'empty column copy: ' + emptyColumnInfo.text);
  assert.ok(emptyColumnInfo.text.includes('联系获取完整图册与报价'), 'empty column hint copy: ' + emptyColumnInfo.text);
  assert.deepEqual(emptyColumnInfo.selected, ['false', 'true']);
  assert.deepEqual(emptyColumnInfo.counts, ['4', '0']);
  assert.ok(mainRequests.some(request => request.url.includes('/api/visitor/cards/' + slug + '/products?') && request.url.includes('tagId=hot')), 'empty column requests tagId=hot');
  await checkLayout(page, 'products-empty-390', 390);
  await shot(page, 'products-empty-390');
  checks.push('空栏目：显示「该系列暂无款式」空态与联系提示，无款式卡片');
  assert.equal(raw.listTerms(merchant.id, 'tags').items.length, 2, 'legacy tags remain stored');

  // Restore canonical v2 all/all so later layout sweep and admin rename checks see 5 products.
  const restoredCard = await nodeSend('/api/mobile/card', {
    method: 'PUT',
    body: { showcase: { version: 2, columns: { new: { mode: 'all', productIds: [] }, hot: { mode: 'all', productIds: [] } } } },
  });
  assert.equal(restoredCard.status, 200, JSON.stringify(restoredCard.data));
  assert.deepEqual(restoredCard.data?.showcase, {
    version: 2,
    columns: {
      new: { mode: 'all', productIds: [] },
      hot: { mode: 'all', productIds: [] },
    },
  });
  const restoredMedia = await fetch(base + '/api/visitor/cards/' + encodeURIComponent(slug) + '/media/' + encodeURIComponent(p3.mediaIds[0]), { cache: 'no-store' });
  await restoredMedia.arrayBuffer();
  assert.equal(restoredMedia.status, 200);
  const restoredProducts = await nodeSend('/api/visitor/cards/' + slug + '/products?tagId=hot');
  assert.equal(restoredProducts.status, 200, JSON.stringify(restoredProducts.data));
  assert.equal(restoredProducts.data?.tagId, 'hot');
  assert.equal(restoredProducts.data?.total, 5);
  assert.ok(restoredProducts.data?.items?.some(item => item.id === p3.id), 'restored p3 visible');
  checks.push('恢复 v2 all/all 后隐藏款媒体恢复 200 且两栏恢复 5 款');

  const posterReport = { selectedDefault: 'minimal', uniqueOutputs: 0, styles: [] };

  // 320 / 430 layout sweep (questionnaire still enabled -> contact locked without token)
  for (const width of [320, 430]) {
    const ctx = await openPage(width, 844, 'sweep-' + width);
    const sweep = ctx.page;
    await sweep.navigate(visitorUrl);
    await waitHome(sweep);
    await sweep.evaluate('sessionStorage.clear()');
    await checkLayout(sweep, 'home-' + width, width);
    await shot(sweep, 'home-' + width);
    await click(sweep, '.visitor-tab[data-tab="products"]');
    await sweep.waitFor('Boolean(document.querySelector(".products-view")) && !document.querySelector(".products-loading") && document.querySelectorAll(".product-card").length === 5', 15000);
    await loadLazyImages(sweep, '.products-view');
    await sweep.evaluate('window.scrollTo(0, 0)');
    await assertImagesLoaded(sweep, '.products-view .media-img', 'products-' + width);
    await checkLayout(sweep, 'products-' + width, width);
    await shot(sweep, 'products-' + width);
    await click(sweep, `[data-action="open-product"][data-product-id="${p1.id}"]`);
    await sweep.waitFor('Boolean(document.querySelector(".detail-view"))', 10000);
    await sweep.waitFor('Boolean(document.querySelector(".gallery-slide img") && document.querySelector(".gallery-slide img").complete && document.querySelector(".gallery-slide img").naturalWidth > 0)', 15000);
    await checkLayout(sweep, 'detail-' + width, width);
    await shot(sweep, 'detail-' + width);
    await click(sweep, '[data-action="close-detail"]');
    await sweep.waitFor('Boolean(document.querySelector(".products-view"))', 10000);
    await click(sweep, '.visitor-tab[data-tab="contact"]');
    await sweep.waitFor('Boolean(document.querySelector(".contact-card.is-locked"))', 15000);
    await checkLayout(sweep, 'contact-' + width, width);
    await shot(sweep, 'contact-' + width);
    checks.push(`${width} 宽：首页/款式/详情/联系四屏无横向溢出、触控尺寸合格、截图完成`);
  }

  // Questionnaire disabled => contact open without token
  const closedQuestionnaire = await nodeSend('/api/mobile/card/questionnaire', { method: 'PUT', body: { enabled: false, fields: customFields } });
  assert.equal(closedQuestionnaire.status, 200, JSON.stringify(closedQuestionnaire.data));
  await page.evaluate('sessionStorage.clear()');
  await reloadPage(page);
  await waitHome(page);
  await click(page, '.visitor-tab[data-tab="contact"]');
  await page.waitFor('Boolean(document.querySelector(".contact-card.is-unlocked"))', 15000);
  await page.waitFor('Boolean(document.querySelector("img.contact-qr") && document.querySelector("img.contact-qr").complete && document.querySelector("img.contact-qr").naturalWidth > 0)', 15000);
  const openInfo = await page.evaluate(`(() => ({
    phone: document.querySelector('.contact-phone')?.textContent.trim(),
    unlockButton: Boolean(document.querySelector('[data-action="open-questionnaire"]')),
    token: sessionStorage.getItem(${JSON.stringify('visitor-h5-unlock:' + slug)}) || '',
    qrLoaded: Boolean(document.querySelector("img.contact-qr")?.naturalWidth),
    qrSrc: document.querySelector("img.contact-qr")?.getAttribute('src') || '',
  }))()`);
  assert.equal(openInfo.phone, '138 0013 8000');
  assert.equal(openInfo.unlockButton, false);
  assert.equal(openInfo.token, '');
  assert.equal(openInfo.qrLoaded, true);
  assert.ok(openInfo.qrSrc.startsWith('blob:'));
  await checkLayout(page, 'contact-open-390', 390);
  await shot(page, 'contact-open-390');
  checks.push('关闭问卷：无 token 刷新联系页直接显示联系方式与二维码，不弹问卷');

  // Admin per-account column rename applies immediately to /c and /m; invalid/duplicate names keep precise error copy.
  const showcaseAdminLogin = await nodeSend('/api/admin/auth/login', {
    method: 'POST',
    body: { username: 'synthetic-visitor-browser-admin', password: 'Synthetic-visitor-browser-admin-2026!' },
    useCookie: '',
  });
  assert.equal(showcaseAdminLogin.status, 200, JSON.stringify(showcaseAdminLogin.data));
  const showcaseAdminCookie = showcaseAdminLogin.cookie;
  assert.ok(showcaseAdminCookie && showcaseAdminCookie.length > 0, 'admin session cookie issued');
  const showcaseGet = await nodeSend(`/api/admin/merchants/${merchant.id}/visitor-showcase`, { useCookie: showcaseAdminCookie });
  assert.equal(showcaseGet.status, 200, JSON.stringify(showcaseGet.data));
  assert.deepEqual(showcaseGet.data, { columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }] });
  const duplicateNames = await nodeSend(`/api/admin/merchants/${merchant.id}/visitor-showcase`, {
    method: 'PUT',
    useCookie: showcaseAdminCookie,
    body: { columns: [{ id: 'new', name: 'New' }, { id: 'hot', name: 'new' }] },
  });
  assert.equal(duplicateNames.status, 400);
  assert.equal(duplicateNames.data?.error?.code, 'visitor_showcase_name_duplicate');
  assert.equal(duplicateNames.data?.error?.message, '两个栏目名称不能相同。');
  const emptyName = await nodeSend(`/api/admin/merchants/${merchant.id}/visitor-showcase`, {
    method: 'PUT',
    useCookie: showcaseAdminCookie,
    body: { columns: [{ id: 'new', name: '  ' }, { id: 'hot', name: '热销' }] },
  });
  assert.equal(emptyName.status, 400);
  assert.equal(emptyName.data?.error?.code, 'visitor_showcase_name_invalid');
  assert.equal(emptyName.data?.error?.message, '栏目名称需为 1 到 20 个字符，且不能包含控制字符。');
  const badShape = await nodeSend(`/api/admin/merchants/${merchant.id}/visitor-showcase`, {
    method: 'PUT',
    useCookie: showcaseAdminCookie,
    body: { columns: [{ id: 'new', name: '新款' }] },
  });
  assert.equal(badShape.status, 400);
  assert.equal(badShape.data?.error?.code, 'invalid_visitor_showcase');
  assert.equal(badShape.data?.error?.message, '展示栏目设置格式不正确。');
  const renamedColumns = await nodeSend(`/api/admin/merchants/${merchant.id}/visitor-showcase`, {
    method: 'PUT',
    useCookie: showcaseAdminCookie,
    body: { columns: [{ id: 'new', name: ' 上新 ' }, { id: 'hot', name: '热卖' }] },
  });
  assert.equal(renamedColumns.status, 200, JSON.stringify(renamedColumns.data));
  assert.deepEqual(renamedColumns.data, { columns: [{ id: 'new', name: '上新' }, { id: 'hot', name: '热卖' }] });
  const overviewRenamed = await nodeSend('/api/visitor/cards/' + slug + '/overview');
  assert.equal(overviewRenamed.status, 200, JSON.stringify(overviewRenamed.data));
  assert.deepEqual(overviewRenamed.data?.tags?.map(tag => ({ id: tag.id, name: tag.name, count: tag.count })), [
    { id: 'new', name: '上新', count: 5 },
    { id: 'hot', name: '热卖', count: 5 },
  ]);
  const mobileCardRenamed = await nodeSend('/api/mobile/card');
  assert.equal(mobileCardRenamed.status, 200, JSON.stringify(mobileCardRenamed.data));
  assert.deepEqual(mobileCardRenamed.data?.tags?.map(tag => ({ id: tag.id, name: tag.name })), [
    { id: 'new', name: '上新' },
    { id: 'hot', name: '热卖' },
  ]);
  await reloadPage(page);
  await waitHome(page);
  await click(page, '.visitor-tab[data-tab="products"]');
  await page.waitFor('Boolean(document.querySelector(".products-view")) && !document.querySelector(".products-loading") && document.querySelectorAll(".product-card").length === 5', 15000);
  const renamedUi = await page.evaluate(`(() => ({
    ariaLabel: document.querySelector('.tag-tabs')?.getAttribute('aria-label') || '',
    names: [...document.querySelectorAll('.tag-tab .tag-name')].map(node => node.textContent.trim()),
    counts: [...document.querySelectorAll('.tag-tab .tag-count')].map(node => node.textContent.trim()),
    selected: [...document.querySelectorAll('.tag-tab')].map(node => node.getAttribute('aria-selected')),
  }))()`);
  assert.equal(renamedUi.ariaLabel, '展示栏目');
  assert.deepEqual(renamedUi.names, ['上新', '热卖']);
  assert.deepEqual(renamedUi.counts, ['5', '5']);
  assert.deepEqual(renamedUi.selected, ['true', 'false']);
  await checkLayout(page, 'products-renamed-390', 390);
  await shot(page, 'products-renamed-390');
  checks.push('管理端账号栏目改名即时生效：/c 栏目显示上新/热卖，/m 名片同步；非法/重名返回明确错误文案');
  const restoredColumns = await nodeSend(`/api/admin/merchants/${merchant.id}/visitor-showcase`, {
    method: 'PUT',
    useCookie: showcaseAdminCookie,
    body: { columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }] },
  });
  assert.equal(restoredColumns.status, 200, JSON.stringify(restoredColumns.data));
  const restoredOverview = await nodeSend('/api/visitor/cards/' + slug + '/overview');
  assert.equal(restoredOverview.status, 200, JSON.stringify(restoredOverview.data));
  assert.deepEqual(restoredOverview.data?.tags?.map(tag => ({ id: tag.id, name: tag.name, count: tag.count })), [
    { id: 'new', name: '新款', count: 5 },
    { id: 'hot', name: '热销', count: 5 },
  ]);

  // --- Global assertions ---
  assert.equal(consoleErrors.length, 0, 'console errors: ' + JSON.stringify(consoleErrors));
  for (const instance of pageInstances) {
    assert.equal(instance.exceptions.length, 0, 'page exceptions: ' + instance.exceptions.join('\n'));
  }
  assert.equal(exceptions.length, 0, 'exceptions: ' + JSON.stringify(exceptions));
  assert.equal(blocked.length, 0, 'blocked external requests: ' + JSON.stringify(blocked));
  assert.equal(outbound.length, 0, 'real WeCom outbound calls forbidden: ' + JSON.stringify(outbound));

  const externalRequests = allRequests.filter(request => {
    try { return new URL(request.url).origin !== base && !request.url.startsWith('data:') && !request.url.startsWith('blob:'); } catch { return true; }
  });
  assert.deepEqual(externalRequests, [], 'non-local requests');

  const report = {
    passed: true,
    createdAt: new Date().toISOString(),
    method: 'isolated temp SQLite + fake WeCom fetch + fresh headless Chromium profile; real DOM/CDP/HTTP; non-local requests blocked',
    baseUrl: base,
    slug,
    widths: [320, 390, 430],
    checks,
    screenshots,
    layoutChecks,
    poster: posterReport,
    requests: {
      total: allRequests.length,
      visitorApi: allRequests.filter(request => request.url.includes('/api/visitor/')).length,
      visitorMedia: allRequests.filter(request => request.url.includes('/api/visitor/cards/') && request.url.includes('/media/')).length,
      mobileApi: allRequests.filter(request => request.url.includes('/api/mobile/')).length,
    },
    outboundWecom: outbound.length,
    blocked,
    consoleErrors,
    exceptions,
    merchant: {
      name: brandName,
      phone,
      slug,
      legacyTags: [tagA.name, tagB.name],
      showcaseColumns: ['新款', '热销'],
      products: [p1.name, p2.name, p3.name, p4.name, p5.name],
    },
    cleanup: true,
  };
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    passed: true,
    checks: checks.length,
    screenshots: screenshots.length,
    layoutChecks: layoutChecks.length,
    poster: { styles: posterReport.styles.map(style => ({ style: style.style, dark: style.qrDarkPixels, light: style.qrLightPixels, bytes: style.dataUrlBytes })), unique: posterReport.uniqueOutputs },
    requests: report.requests,
    consoleErrors: consoleErrors.length,
    exceptions: exceptions.length,
    blocked: blocked.length,
    outboundWecom: outbound.length,
  }, null, 2));
} catch (error) {
  if (activePage) {
    try { await shot(activePage, 'failure'); } catch { /* ignore */ }
  }
  try {
    await writeFile(reportPath, JSON.stringify({
      passed: false, createdAt: new Date().toISOString(), checks, screenshots, layoutChecks,
      error: error?.stack || String(error), blocked, consoleErrors, exceptions,
      outboundWecom: outbound.length,
    }, null, 2));
  } catch { /* ignore */ }
  throw error;
} finally {
  await cleanup();
}
