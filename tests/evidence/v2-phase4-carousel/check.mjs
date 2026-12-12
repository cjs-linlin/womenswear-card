// Fresh isolated headless browser; WCC mapping is not a native WeChat test.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import vm from 'node:vm';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
const out = dirname(fileURLToPath(import.meta.url)), root = resolve(out, '../../..');
const mini = join(root, 'src/miniprogram');
const context = { window: { __webview_engine_version__: .02 }, console };
vm.createContext(context);
vm.runInContext(await readFile(join(root, '.tmp/v2-phase4-carousel/build/wxml.js'), 'utf8'), context);
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
function render(node) {
  if (node == null) return '';
  if (typeof node !== 'object') return escape(node);
  if (node.tag === 'virtual') return (node.children || []).map(render).join('');
  const name = node.tag.replace(/^wx-/, '');
  const tag = ({ view: 'div', text: 'span', image: 'img', 'scroll-view': 'div' })[name] || name;
  const attrs = Object.entries(node.attr || {}).filter(([key, value]) => ['class', 'src', 'aria-label'].includes(key) && value != null).map(([key, value]) => ` ${key}="${escape(value)}"`).join('');
  const style = name === 'scroll-view' ? ' style="overflow-x:auto;overflow-y:hidden"' : name === 'image' ? ' style="object-fit:cover"' : '';
  return `<${tag}${attrs}${style}>${tag === 'img' ? '' : (node.children || []).map(render).join('') + `</${tag}>`}`;
}
const sourceCss = (await readFile(join(mini, 'lib/ui-foundation.wxss'), 'utf8')) + (await readFile(join(mini, 'components/home-view/index.wxss'), 'utf8')).replace(/@import[^;]+;/g, '');
const photo = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#9CA3AF"/><path d="M60 400V130L150 50L240 130V400" fill="#E5E7EB"/></svg>');
const items = n => Array.from({ length: n }, (_, i) => ({ id: 'c' + i, title: '品类' + (i + 1), description: '轻盈舒适', mediaIds: ['photo'], assets: [{ id: 'photo', src: photo }] }));
const cache = new Map();
for (const width of [320, 375, 390, 430]) for (const count of [0, 1, 2, 3, 6]) {
  const data = { modules: [{ id: 'categories', enabled: true, title: '生产品类', englishTitle: 'CATEGORIES', items: items(count) }], legacySections: [] };
  const tree = context.$gwx('components/home-view/index.wxml')(data, {}, {});
  const css = sourceCss.replace(/:host/g, 'body').replace(/\bimage(?=[\s{>])/g, 'img').replace(/\btext(?=[\s{>])/g, 'span').replace(/(-?[\d.]+)rpx/g, (_, x) => Number(x) * width / 750 + 'px');
  cache.set(`/mini-${width}-${count}`, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0}div{display:block}${css}</style>${render(tree)}`);
}
const web = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/admin/content-builder.css"><style>*{box-sizing:border-box}body{margin:0}#preview{width:310px}h3,p{margin:0}</style><div id="preview"></div><script type="module">import {renderHomePreview} from '/admin/home-preview.js';const photo=${JSON.stringify(photo)};window.show=(n)=>renderHomePreview(document.querySelector('#preview'),{moduleOrder:['categories'],modules:{categories:{enabled:true,items:(${items.toString()})(n)}}},{homeModules:{categories:{titleZh:'生产品类',subtitleEn:'CATEGORIES'}}},()=>${JSON.stringify(photo)});show(6);window.ready=true;</script>`;
const server = createServer(async (req, res) => {
  try {
    if (cache.has(req.url)) return res.end(cache.get(req.url));
    if (req.url === '/web') return res.end(web);
    const file = /^\/admin\/([\w-]+\.(?:css|js))$/.exec(req.url)?.[1];
    if (file) { res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'text/css'); return res.end(await readFile(join(root, 'src/admin-web', file))); }
    res.statusCode = 404; res.end();
  } catch { res.statusCode = 500; res.end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
const results = [];
try {
  browser = await launchHeadlessBrowser(); const page = await browser.newPage();
  for (const width of [320, 375, 390, 430]) for (const count of [0, 1, 2, 3, 6]) {
    await page.setViewport(width, 650); await page.navigate(`${origin}/mini-${width}-${count}`);
    const result = await measure(page, '.category-strip', '.category-card', count);
    results.push({ surface: 'mini-WCC-mapping', width, count, ...result });
    if (width === 390 && [1, 2, 6].includes(count)) await page.screenshot(join(out, `mini-${count}-390.png`));
  }
  for (const width of [1280, 1440]) {
    await page.setViewport(width, 700); await page.navigate(origin + '/web'); await page.waitFor('window.ready');
    for (const count of [0, 1, 2, 3, 6]) {
      await page.evaluate(`show(${count})`);
      results.push({ surface: 'web-preview', width, count, ...await measure(page, '.phone-categories .phone-items', '.phone-categories .phone-item', count) });
    }
    if (width === 1280) await page.screenshot(join(out, 'web-preview-1280.png'));
  }
  assert.deepEqual(page.exceptions, []);
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'results.json'), JSON.stringify({ passed: true, nativeWeChat: false, scenarios: results }, null, 2));
  console.log(JSON.stringify({ passed: true, scenarios: results.length, nativeWeChat: false }));
} finally { await browser?.close(); await new Promise(done => server.close(done)); }
async function measure(page, strip, card, count) {
  const value = await page.evaluate(`(() => {
    const s=document.querySelector(${JSON.stringify(strip)}),cards=[...document.querySelectorAll(${JSON.stringify(card)})];
    if (!cards.length) return {count:0,overflow:document.documentElement.scrollWidth>innerWidth};
    const a=cards.map(c=>c.getBoundingClientRect()),r=s.getBoundingClientRect();
    const gap=a[1]?a[1].left-a[0].right:parseFloat(getComputedStyle(cards[0]).marginRight)||12;
    const visible=(r.width-2*gap)/a[0].width;
    s.scrollLeft=s.scrollWidth;
    const last=cards.at(-1).getBoundingClientRect();
    const reached=last.right<=r.right+1;
    s.scrollLeft=0;
    return {count:cards.length,ratio:a[0].width/a[0].height,visible,singleRow:a.every(x=>Math.abs(x.top-a[0].top)<1),scrollable:s.scrollWidth>s.clientWidth+1,reached,overflow:document.documentElement.scrollWidth>innerWidth};
  })()`);
  assert.equal(value.count, count); assert.equal(value.overflow, false);
  if (count) {
    assert.ok(Math.abs(value.ratio - .75) < .005, JSON.stringify(value));
    assert.ok(value.visible >= 2.15 && value.visible <= 2.25, JSON.stringify(value));
    assert.equal(value.singleRow, true); assert.equal(value.scrollable, count > 2); assert.equal(value.reached, true);
  }
  return value;
}
