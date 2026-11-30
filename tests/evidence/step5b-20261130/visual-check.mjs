// WCC节点/WXSS网页映射，仅合成Page状态；不是微信原生或真机截图。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
import { mountPage } from '../../miniprogram/scene-harness.mjs';

const project = fileURLToPath(new URL('../../../', import.meta.url));
const mini = join(project, 'src/miniprogram');
const output = fileURLToPath(new URL('./', import.meta.url));
const context = { window: { __webview_engine_version__: 0.02 }, console };
vm.createContext(context);
vm.runInContext(await readFile(join(project, '.tmp/step5b-20261130/build/wxml.js'), 'utf8'), context);
globalThis.wx = { showShareMenu() {}, hideShareMenu() {} };
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const rpx = (text, width) => text.replace(/(-?[\d.]+)rpx/g, (_, value) => Number(value) * width / 750 + 'px');
async function stylesheet(filename, seen = new Set()) {
  if (seen.has(filename)) return '';
  seen.add(filename);
  let css = await readFile(filename, 'utf8');
  for (const match of [...css.matchAll(/@import\s+['"]([^'"]+)['"];?/g)]) css = css.replace(match[0], await stylesheet(resolve(dirname(filename), match[1]), seen));
  return css;
}
function html(node, width) {
  if (node == null) return '';
  if (typeof node !== 'object') return escape(node);
  if (node.tag === 'virtual') return (node.children || []).map(child => html(child, width)).join('');
  const name = node.tag?.replace(/^wx-/, '') || 'view';
  const tag = name === 'page' ? 'div' : name === 'image' ? 'img' : name === 'text' ? 'span' : name;
  let attributes = '';
  for (let [key, value] of Object.entries(node.attr || {})) {
    if (/^(bind|catch|session|merchant)/i.test(key) || value == null || value === false || typeof value === 'object') continue;
    key = key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
    if (key === 'style') value = rpx(String(value), width);
    attributes += ` ${key}="${escape(value)}"`;
  }
  const children = (node.children || []).map(child => html(child, width)).join('');
  return ['img', 'input'].includes(tag) ? `<${tag}${attributes}>` : `<${tag}${attributes}>${children}</${tag}>`;
}
function state(scene) {
  if (scene === 'whole-card') {
    const page = mountPage('pages/card/index.js');
    page.live = true;
    page.setData({ mode: 'preview', previewName: '', canShare: true, statusBarHeight: 28, navigationHeight: 44, navigationPadding: 70 });
    page.applyProjection({ previewName: '', revision: 'synthetic-preview', sceneType: 'merchant', assets: [], products: [],
      company: { name: '合成名片展示', englishName: 'SAMPLE', slogan: '合成预览资料', description: '这是一张整张名片的合成预览。',
        intro: { enabled: true, mediaIds: [] }, services: { enabled: false, items: [] }, series: { enabled: false, items: [] },
        cases: { enabled: false, items: [] }, qualifications: { enabled: false, items: [] } },
      contact: { locked: true, maskedPhone: '' }, productCount: 0 });
    return { path: 'pages/card/index', page, expected: '预览名片' };
  }
  const page = mountPage('pages/catalog/product.js');
  const name = scene === 'long-detail' ? '这是一个名称很长的个人作品用于检查标题省略与返回按钮位置'.repeat(2)
    : scene === 'empty-detail' ? '   ' : '个人作品展示';
  page.setData({ statusBarHeight: 28, navigationHeight: 44, navigationPadding: 70, loading: false,
    draft: { ...page.data.draft, name, description: '合成内容，仅用于检查本轮标题。', sku: 'KEEP-01' } });
  page.switchMode('view');
  return { path: 'pages/catalog/product', page, expected: name.trim() || '内容详情' };
}
const styles = {};
for (const path of ['pages/catalog/product', 'pages/card/index']) {
  styles[path] = (await stylesheet(join(mini, 'app.wxss')) + await stylesheet(join(mini, path + '.wxss')))
    .replace(/(^|[\s,}])page(?=[\s,{:.>\[])/g, '$1.mini-page')
    .replace(/(^|[\s,}])text(?=[\s,{:.>\[])/g, '$1span')
    .replace(/(^|[\s,}])image(?=[\s,{:.>\[])/g, '$1img');
}
let browser, tab;
const results = [];
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/favicon.ico') { response.writeHead(204); return response.end(); }
    if (url.pathname.startsWith('/scene/')) {
      const { path, page } = state(url.pathname.slice(7));
      const width = Number(url.searchParams.get('width'));
      const tree = context.$gwx(path + '.wxml')(page.data, {}, {});
      response.setHeader('Content-Type', 'text/html;charset=utf-8');
      return response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>网页映射 · 非微信原生</title><style>html,body{margin:0;height:100%}view,scroll-view,root-portal{display:block}img{display:inline-block;object-fit:cover}button,input,textarea{font:inherit}input,textarea{padding:0}swiper{display:block;overflow:hidden}swiper-item{display:block;width:100%;height:100%}swiper-item:not(:first-child){display:none}${rpx(styles[path], width)}</style><body class="mini-page">${html(tree, width)}<div style="position:fixed;right:4px;bottom:4px;font:10px sans-serif;color:#777;pointer-events:none">网页映射 · 非微信原生</div></body></html>`);
    }
    const filename = resolve(mini, '.' + url.pathname);
    if (!filename.startsWith(resolve(mini) + sep) || !filename.endsWith('.png')) { response.writeHead(403); return response.end(); }
    response.setHeader('Content-Type', 'image/png'); response.end(await readFile(filename));
  } catch (error) { response.writeHead(500); response.end(String(error)); }
});
try {
  await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes); });
  browser = await launchHeadlessBrowser({ width: 390, height: 844 });
  tab = await browser.newPage();
  for (const width of [320, 390]) for (const scene of ['detail', 'long-detail', 'empty-detail', 'whole-card']) {
    await tab.setViewport(width, 844);
    await tab.navigate(`http://127.0.0.1:${server.address().port}/scene/${scene}?width=${width}`);
    await tab.waitFor('document.querySelector(".topbar-title") !== null');
    const observation = await tab.evaluate(() => {
      const title = document.querySelector('.topbar-title'), rect = title.getBoundingClientRect();
      return { title: title.textContent, left: rect.left, right: rect.right,
        overflow: document.documentElement.scrollWidth > innerWidth,
        ellipsis: getComputedStyle(title).textOverflow, font: getComputedStyle(title).fontFamily };
    });
    assert.equal(observation.title, state(scene).expected);
    assert.equal(observation.overflow, false);
    assert.ok(observation.left >= 0 && observation.right <= width + 1);
    assert.equal(observation.ellipsis, 'ellipsis');
    assert.match(observation.font, /system-ui/);
    const screenshot = `${scene}-${width}-web-map.png`;
    await tab.screenshot(join(output, screenshot));
    results.push({ scene, width, screenshot, ...observation });
  }
  assert.deepEqual(tab.exceptions, []);
} finally {
  await browser?.close();
  await new Promise(yes => server.close(yes));
  delete globalThis.Page;
  delete globalThis.wx;
  await writeFile(join(output, 'visual-results.json'), JSON.stringify({
    method: 'Current official WCC nodes/WXSS, synthetic Page states, new temporary headless Chromium profile; NOT native WeChat',
    results, runtimeExceptions: tab?.exceptions || [], browserClosed: true, serverClosed: true,
  }, null, 2));
}
console.log({ screenshots: results.length, runtimeExceptions: tab.exceptions.length, horizontalOverflow: results.filter(item => item.overflow).length });
