import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { createStore } from '../../src/server/storage/create-store.mjs';
import { launchHeadlessBrowser } from '../evidence/plain-card-20261128/visual-headless-helper.mjs';
import { FIXTURE_ADMIN_USERNAME, FIXTURE_ADMIN_PASSWORD, adminTestOptions } from '../support/admin-fixture.mjs';

const STUDIO_TOKEN = 'synthetic-browser-studio-token';
const OUTPUTS = [
  {
    id: 'gen-001', kind: 'generated', presetId: 'p-flat', presetName: '平拍图', prompt: '电商产品平拍图，产品居中摆放在干净的浅灰背景上',
    size: '4:3', width: 1200, height: 900, createdAt: '2026-12-25T01:30:00.000Z', mediaType: 'image/jpeg',
    thumbUrl: '/admin/studio/api/internal/outputs/gen-001/image?variant=thumb', imageUrl: '/admin/studio/api/internal/outputs/gen-001/image',
  },
  {
    id: 'gen-002', kind: 'generated', presetId: 'p-model', presetName: '模特上身图', prompt: '真实模特上身展示，自然站姿',
    size: '3:4', width: 900, height: 1200, createdAt: '2026-12-24T10:05:00.000Z', mediaType: 'image/jpeg',
    thumbUrl: '/admin/studio/api/internal/outputs/gen-002/image?variant=thumb', imageUrl: '/admin/studio/api/internal/outputs/gen-002/image',
  },
];

async function startStudioUpstream(t, photoBytes) {
  const requests = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      const body = Buffer.concat(chunks);
      requests.push({ method: request.method, url: request.url, headers: request.headers, body });
      if (request.headers['x-studio-internal-token'] !== STUDIO_TOKEN) {
        response.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: '内部令牌无效或缺失' } }));
        return;
      }
      const path = request.url.split('?')[0];
      if (path === '/admin/studio/') {
        response.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "frame-ancestors 'self'",
        });
        response.end('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>body{margin:0;font-family:sans-serif;background:#f5f6f8;padding:32px}h1{font-size:20px}</style></head><body><h1 id="studio-embed-ok">生图工作台</h1><p>合成上游子模块（仅测试）</p></body></html>');
        return;
      }
      if (path === '/admin/studio/api/internal/outputs') {
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ ok: true, items: OUTPUTS, total: OUTPUTS.length, offset: 0, limit: 40, kind: 'generated' }));
        return;
      }
      const image = /^\/admin\/studio\/api\/internal\/outputs\/(gen-\d+)\/image$/.exec(path);
      if (image) {
        response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' });
        response.end(photoBytes);
        return;
      }
      if (path === '/admin/studio/api/ai/garment-name') {
        const type = request.headers['content-type'] || '';
        if (type.startsWith('application/json')) {
          const payload = JSON.parse(body.toString('utf8') || '{}');
          if (!payload.historyId) {
            response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ error: { code: 'INVALID_ARGUMENT', message: '缺少 historyId' } }));
            return;
          }
        } else if (!type.startsWith('multipart/form-data') || !body.includes(Buffer.from('name="file"'))) {
          response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ error: { code: 'INVALID_IMAGE', message: '请上传图片文件' } }));
          return;
        }
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ ok: true, name: '生图AI款', sellingPoint: '柔软针织简约百搭', elapsedMs: 15 }));
        return;
      }
      response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'not found' } }));
    });
  });
  await new Promise((resolveListen, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolveListen); });
  t.after(() => new Promise(resolveClose => { server.closeAllConnections(); server.close(() => resolveClose()); }));
  return { origin: `http://127.0.0.1:${server.address().port}`, requests };
}

test('admin studio iframe, library picker, AI naming and go-studio work through the authenticated proxy', { timeout: 150000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'card-studio-embed-ui-'));
  const output = fileURLToPath(new URL('../evidence/admin-studio-embed/', import.meta.url));
  await mkdir(output, { recursive: true });
  const photoBytes = await readFile(new URL('../fixtures/v2/jpeg-72x72.jpg', import.meta.url));
  const upstream = await startStudioUpstream(t, photoBytes);
  let store, browser, page, realMessages = 0;
  const service = await startLocalMerchantServer({
    ...adminTestOptions('studio-embed-ui'),
    filename: join(directory, 'business.sqlite'), port: 0, storageEnvironment: {},
    storeFactory: async options => (store = await createStore(options)),
    studioConfiguration: { enabled: true, upstreamUrl: upstream.origin, internalToken: STUDIO_TOKEN },
    wechatConfiguration: { appId: 'wx1234567890abcdef', appSecret: 'a'.repeat(32) },
    wechatFetch: async () => Response.json({ openid: 'synthetic-studio-owner' }),
    sendNotification: async () => ({ delivered: true }),
    wecomFetch: async () => { realMessages++; throw new Error('No real notifications'); },
  });
  t.after(async () => {
    await browser?.close(); await service.close();
    const absolute = resolve(directory);
    assert.ok(absolute.startsWith(resolve(tmpdir())) && absolute.includes('card-studio-embed-ui-'));
    await rm(absolute, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const merchant = await store.createMerchant('生图嵌入验收');

  browser = await launchHeadlessBrowser({ width: 1440, height: 960 });
  page = await browser.newPage();
  const checks = [];
  const fill = async (selector, value) => page.evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node) throw new Error('missing field ${selector}');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, ${JSON.stringify(value)});
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const click = async selector => {
    await page.call('Page.bringToFront');
    await page.waitFor(`!!document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`);
    const point = await page.evaluate(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = node.getBoundingClientRect();
      if (!r.width || !r.height) throw Error('hidden control ${selector}');
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      if (hit !== node && !node.contains(hit)) throw Error('covered control ${selector}');
      return { x, y };
    })()`);
    await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
    await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
  };
  const select = async (selector, value) => page.evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node) throw new Error('missing select');
    node.value = ${JSON.stringify(value)};
    node.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const screenshot = async name => {
    await page.call('Page.bringToFront');
    await page.waitFor("document.visibilityState === 'visible' && document.getAnimations().every(animation => animation.playState !== 'running')");
    await page.screenshot(join(output, name + '.png'));
  };

  await page.navigate(service.url + '/admin/');
  await page.waitFor("!document.querySelector('#login-fields').hidden && !document.querySelector('#login-submit').disabled");
  await fill('#admin-account', FIXTURE_ADMIN_USERNAME);
  await fill('#admin-password', FIXTURE_ADMIN_PASSWORD);
  await click('#login-submit');
  await page.waitFor("!document.querySelector('#admin-view').hidden && document.querySelector('#merchant-rows tr') && !document.querySelector('#refresh-merchants').disabled");

  const nav = await page.evaluate(`(() => {
    const merchants = document.querySelector('#toggle-merchants'), studio = document.querySelector('#toggle-studio');
    return {
      studioText: studio?.textContent.trim(), studioNavItem: studio?.classList.contains('nav-item'),
      sameParent: studio?.parentElement === merchants?.parentElement, studioControls: studio?.getAttribute('aria-controls'),
      beforeOperations: !!(studio && merchants && studio.compareDocumentPosition(merchants) & Node.DOCUMENT_POSITION_PRECEDING),
    };
  })()`);
  assert.deepEqual(nav, { studioText: '生图工作台', studioNavItem: true, sameParent: true, studioControls: 'studio', beforeOperations: true });
  checks.push('top navigation exposes 生图工作台 beside 账号管理');

  await click('#toggle-studio');
  await page.waitFor("!document.querySelector('#studio').hidden && document.querySelector('#studio-frame').getAttribute('src') === '/admin/studio/' && document.querySelector('#studio-frame').contentDocument?.querySelector('#studio-embed-ok')?.textContent === '生图工作台'", 15000);
  const iframeUrlRequest = upstream.requests.find(request => request.url === '/admin/studio/');
  assert.ok(iframeUrlRequest, 'iframe page request reached the upstream');
  assert.equal(iframeUrlRequest.headers['x-studio-internal-token'], STUDIO_TOKEN);
  assert.equal(iframeUrlRequest.headers.cookie, undefined, 'admin cookie remains at proxy');

  await page.setViewport(1680, 960);
  const layout = await page.evaluate(`(() => {
    const frame = document.querySelector('#studio-frame').getBoundingClientRect(), main = document.querySelector('#admin-view'), topbar = document.querySelector('.topbar').getBoundingClientRect();
    return { width: frame.width, height: frame.height, left: frame.left, top: frame.top, bottom: frame.bottom,
      innerWidth, innerHeight, topbarBottom: topbar.bottom, maxWidth: getComputedStyle(main).maxWidth,
      paddingLeft: getComputedStyle(main).paddingLeft, horizontal: document.documentElement.scrollWidth > innerWidth,
      active: document.querySelector('#toggle-studio').getAttribute('aria-current') };
  })()`);
  assert.equal(layout.maxWidth, 'none');
  assert.equal(layout.paddingLeft, '0px');
  assert.equal(layout.horizontal, false);
  assert.equal(layout.left, 0);
  assert.ok(Math.abs(layout.width - layout.innerWidth) <= 1, 'iframe fills full viewport width');
  assert.ok(Math.abs(layout.top - layout.topbarBottom) <= 1, 'iframe starts below admin topbar');
  assert.ok(Math.abs(layout.bottom - layout.innerHeight) <= 1, 'iframe fills remaining viewport height');
  assert.equal(layout.active, 'page');
  await screenshot('01-studio-embed-1680');
  checks.push('same-origin iframe loads without second login and fills the admin frame');

  await page.setViewport(1440, 960);
  await click('#toggle-merchants');
  await page.waitFor("document.querySelector('#studio').hidden && !document.querySelector('#admin-view').classList.contains('workspace--studio')");
  await click('[data-action="build"]');
  await page.waitFor("!document.querySelector('#content-builder').hidden && document.querySelector('#builder-status').hidden && document.querySelector('#content-builder').getAttribute('aria-busy') === 'false'");
  assert.equal(await page.evaluate("document.querySelector('#builder-go-studio')?.textContent.trim()"), '去生图');
  await click('[data-builder-mode="batch"]');
  await page.waitFor("!document.querySelector('#builder-batch').hidden && !!document.querySelector('#batch-studio-pick') && !document.querySelector('#batch-studio-pick').disabled");

  await click('#batch-studio-pick');
  await page.waitFor("!!document.querySelector('.studio-picker-dialog[open]') && document.querySelectorAll('.studio-pick-card').length === 2", 10000);
  const picker = await page.evaluate(`(() => ({
    presets: [...document.querySelectorAll('.studio-pick-card .studio-pick-preset')].map(node => node.textContent),
    times: [...document.querySelectorAll('.studio-pick-card time')].map(node => node.textContent),
    thumbs: [...document.querySelectorAll('.studio-pick-card img')].map(node => node.getAttribute('src')),
    options: [...document.querySelectorAll('.studio-picker-filter option')].map(node => node.textContent),
    confirmDisabled: document.querySelector('.studio-picker-confirm').disabled,
  }))()`);
  assert.deepEqual(picker.presets, ['平拍图', '模特上身图']);
  assert.ok(picker.times.every(value => /2026/.test(value)));
  assert.ok(picker.thumbs.every(value => value.startsWith('/admin/studio/api/internal/outputs/') && value.includes('variant=thumb')));
  assert.deepEqual(picker.options, ['全部预设', '平拍图', '模特上身图']);
  assert.equal(picker.confirmDisabled, true);
  await select('.studio-picker-filter', '模特上身图');
  await page.waitFor("document.querySelectorAll('.studio-pick-card').length === 1 && document.querySelector('.studio-pick-preset').textContent === '模特上身图'");
  await select('.studio-picker-filter', 'all');
  await page.waitFor("document.querySelectorAll('.studio-pick-card').length === 2");
  await click('.studio-pick-card:nth-child(1) input[type="checkbox"]');
  await click('.studio-pick-card:nth-child(2) input[type="checkbox"]');
  await page.waitFor("document.querySelector('.studio-picker-confirm').textContent.includes('2') && !document.querySelector('.studio-picker-confirm').disabled");
  await screenshot('02-library-picker-1440');
  await click('.studio-picker-confirm');
  await page.waitFor("!document.querySelector('.studio-picker-dialog') && document.querySelectorAll('[data-batch-id]').length === 2 && !document.querySelector('#batch-studio-pick').disabled", 20000);
  const rows = await page.evaluate(`[...document.querySelectorAll('[data-batch-id]')].map(row => ({
    count: row.querySelector('td:first-child small')?.textContent, hasImage: !!row.querySelector('.batch-thumbnails img'),
    aiDisabled: row.querySelector('.batch-ai-name')?.disabled,
  }))`);
  assert.deepEqual(rows.map(row => row.count), ['1 张', '1 张']);
  assert.equal(rows.every(row => row.hasImage && row.aiDisabled === false), true);
  const feedRequest = upstream.requests.find(request => request.url.startsWith('/admin/studio/api/internal/outputs?'));
  assert.ok(feedRequest, 'picker requested the generated feed');
  assert.equal(feedRequest.url, '/admin/studio/api/internal/outputs?kind=generated&limit=40');
  assert.equal(feedRequest.headers['x-studio-internal-token'], STUDIO_TOKEN);
  assert.equal(upstream.requests.filter(request => /\/api\/internal\/outputs\/gen-\d+\/image$/.test(request.url)).length, 2, 'selected originals were downloaded through the proxy');
  checks.push('library picker loads feed, filters presets, multi-selects and imports compressed images into rows');

  await click('[data-batch-id]:nth-child(1) .batch-ai-name');
  await page.waitFor("document.querySelector('[data-batch-id]:nth-child(1) input[aria-label=\"款式名称\"]').value === '生图AI款' && document.querySelector('[data-batch-id]:nth-child(1) input[aria-label=\"简短卖点\"]').value === '柔软针织简约百搭'", 10000);
  const aiRequest = upstream.requests.filter(request => request.url === '/admin/studio/api/ai/garment-name').at(-1);
  assert.equal(aiRequest.method, 'POST');
  assert.equal(aiRequest.headers['x-studio-internal-token'], STUDIO_TOKEN);
  assert.equal(aiRequest.headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(aiRequest.body.toString('utf8')), { historyId: 'gen-001' });
  await fill('[data-batch-id]:nth-child(2) input[aria-label="款式名称"]', '第二款');
  await screenshot('03-batch-ai-name-1440');
  checks.push('AI 写名称 fills garment name and selling point using the studio history id');

  await click('#builder-save');
  await page.waitFor("[...document.querySelectorAll('.batch-row-result')].length === 2 && [...document.querySelectorAll('.batch-row-result')].every(node => node.textContent === '已完成')", 20000);
  const catalog = await page.evaluate(`(async () => {
    const response = await fetch('/api/admin/merchants/${encodeURIComponent(merchant.id)}/content/catalog/products');
    if (!response.ok) throw new Error('catalog read failed ' + response.status);
    return response.json();
  })()`);
  const byName = Object.fromEntries((catalog.items || []).map(item => [item.name, item]));
  assert.ok(byName['生图AI款'], 'AI named product was saved');
  assert.equal(byName['生图AI款'].description, '柔软针织简约百搭');
  assert.equal(byName['生图AI款'].mediaIds?.length, 1);
  assert.ok(byName['第二款'], 'second library product was saved');
  checks.push('saved products keep the AI selling point and uploaded media');

  await click('#batch-go-studio');
  await page.waitFor("document.querySelector('#content-builder').hidden && !document.querySelector('#studio').hidden && document.querySelector('#studio-frame').contentDocument?.querySelector('#studio-embed-ok')", 15000);
  assert.equal(await page.evaluate("document.querySelector('#admin-view').classList.contains('workspace--studio')"), true);
  await screenshot('04-go-studio-1440');
  checks.push('去生图 closes the builder and switches to the embedded studio');

  await click('#toggle-merchants');
  await page.waitFor("!document.querySelector('#merchants').hidden && !document.querySelector('#refresh-merchants').disabled");
  await click('[data-action="build"]');
  await page.waitFor("!document.querySelector('#content-builder').hidden && document.querySelector('#builder-status').hidden && document.querySelector('#content-builder').getAttribute('aria-busy') === 'false'");
  await click('.studio-pick-button');
  await page.waitFor("!!document.querySelector('.studio-picker-dialog[open]') && document.querySelectorAll('.studio-pick-card').length === 2", 10000);
  await click('.studio-pick-card:nth-child(1) input[type="checkbox"]');
  await click('.studio-picker-confirm');
  await page.waitFor("document.querySelectorAll('.builder-media-tile').length === 1 && document.querySelector('#content-builder').getAttribute('aria-busy') === 'false' && !document.querySelector('.studio-picker-dialog')", 20000);
  assert.ok(await page.evaluate("!!document.querySelector('.builder-media-tile img')"));
  checks.push('home module media editor can pick from the studio library and upload the compressed image');
  await click('#builder-exit');
  await page.waitFor("!!document.querySelector('.business-dialog[open] .primary')");
  await click('.business-dialog[open] .primary');
  await page.waitFor("document.querySelector('#content-builder').hidden && document.querySelector('#admin-view').inert === false");
  assert.equal(await page.evaluate("document.querySelector('#admin-view').inert"), false);
  assert.equal(realMessages, 0);
  assert.deepEqual(page.exceptions, []);
  await import('node:fs/promises').then(fs => fs.writeFile(join(output, 'results.json'), JSON.stringify({
    passed: true, checks, method: 'fresh temporary SQLite, synthetic local studio upstream and fresh headless profile; real DOM controls and card admin APIs',
    screenshots: ['01-studio-embed-1680', '02-library-picker-1440', '03-batch-ai-name-1440', '04-go-studio-1440'],
  }, null, 2)));
});
