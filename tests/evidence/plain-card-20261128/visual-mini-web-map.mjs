// Visual fixtures from current official WCC nodes and current WXSS.
// This is a webpage mapping, not WeChat/native or real authentication testing.
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { dirname, join, resolve, sep } from 'node:path';
import vm from 'node:vm';
import { launchHeadlessBrowser } from './visual-headless-helper.mjs';

const project = 'D:/AI-Workspace/Projects/服装平台';
const mini = join(project, 'src/miniprogram');
const output = join(project, 'tests/evidence/plain-card-20261128');
const compiled = 'D:/AI-Workspace/.archive/plain-card-20261128/build/visual-wxml.js';
const context = { window: { __webview_engine_version__: 0.02 }, console };
vm.createContext(context);
vm.runInContext(await readFile(compiled, 'utf8'), context);
const require = createRequire(import.meta.url);
const clone = value => JSON.parse(JSON.stringify(value));
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
let rootDefinition, captured;
globalThis.Page = value => { rootDefinition = value; };
require(join(mini, 'pages/index/index.js'));
const components = {};
for (const name of ['merchant-catalog', 'merchant-contact', 'merchant-cards', 'merchant-notification', 'media-uploads']) {
  globalThis.Component = value => { captured = value; };
  require(join(mini, `components/${name}/index.js`));
  components['wx-' + name] = { definition: captured, path: `components/${name}/index.wxml`, key: name };
}
const { makeCompanyView, makeDraft, modules } = require(join(mini, 'pages/enterprise/model.js'));
const company = {
  name: '示例账号', englishName: 'EXAMPLE', slogan: '记录生活 · 分享作品', description: '这里用于介绍自己和分享相关信息。所有内容均为独立视觉核验的合成示例。',
  intro: { enabled: true, mediaIds: [] },
  services: { enabled: true, items: [{ id: 'example-topic', title: '个人介绍', description: '记录与分享日常的想法。', mediaIds: [] }] },
  series: { enabled: true, items: [] }, cases: { enabled: true, items: [] }, qualifications: { enabled: true, items: [] },
};
async function stylesheet(filename, seen = new Set()) {
  const absolute = resolve(filename); if (seen.has(absolute)) return ''; seen.add(absolute);
  let css = await readFile(absolute, 'utf8');
  for (const match of [...css.matchAll(/@import\s+['"]([^'"]+)['"];?/g)]) css = css.replace(match[0], await stylesheet(join(dirname(absolute), match[1]), seen));
  return css;
}
const css = (await Promise.all(['app.wxss', 'pages/index/index.wxss', ...Object.values(components).map(component => component.path.replace('.wxml', '.wxss'))].map(file => stylesheet(join(mini, file))))).join('\n')
  .replace(/(^|[\s,}])page(?=[\s,{:.>\[])/g, '$1.mini-page')
  .replace(/(^|[\s,}])text(?=[\s,{:.>\[])/g, '$1span')
  .replace(/(^|[\s,}])image(?=[\s,{:.>\[])/g, '$1img');
function rpx(text, width) { return text.replace(/(-?[\d.]+)rpx/g, (_, value) => (Number(value) * width / 750) + 'px'); }
function vnodeHtml(node, data, width) {
  if (node === undefined || node === null) return '';
  if (typeof node !== 'object') return escape(node);
  if (node.tag === 'virtual') return (node.children || []).map(child => vnodeHtml(child, data, width)).join('');
  const component = components[node.tag];
  if (component) {
    const componentData = clone(data[component.key]);
    for (const [key, value] of Object.entries(node.attr || {})) {
      const camelKey = key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      // WCC keeps custom-component object properties in runtime bindings and
      // emits null placeholders here. Use the explicit synthetic component data.
      if (component.definition.properties?.[camelKey] && value !== undefined && value !== null) componentData[camelKey] = value;
    }
    const tree = context.$gwx(component.path)(componentData, {}, {});
    return tree.children.map(child => vnodeHtml(child, data, width)).join('');
  }
  const name = node.tag?.replace(/^wx-/, '') || 'view';
  const tag = name === 'page' ? 'div' : name === 'image' ? 'img' : name === 'text' ? 'span' : name;
  const attrs = { ...node.attr }; if (name === 'page') attrs.class = 'mini-page';
  let attributes = ''; const styles = [];
  if (name === 'scroll-view') styles.push(attrs['scroll-x'] || attrs.scrollX ? 'overflow-x:auto;overflow-y:hidden' : 'overflow-y:auto;overflow-x:hidden');
  for (let [key, value] of Object.entries(attrs)) {
    if (/^(bind|catch|session|merchant)/i.test(key) || value === undefined || value === null || value === false) continue;
    if (key === 'ariaRole') key = 'role'; else key = key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
    if (key === 'style') { styles.push(rpx(String(value), width)); continue; }
    if (key === 'mode') { if (value === 'aspectFit') styles.push('object-fit:contain'); continue; }
    if (name === 'textarea' && key === 'value') continue;
    if (value === true && ['disabled', 'checked', 'hidden'].includes(key)) attributes += ' ' + key;
    else if (typeof value !== 'object') attributes += ` ${key}="${escape(value)}"`;
  }
  if (styles.length) attributes += ` style="${escape(styles.join(';'))}"`;
  let children = (node.children || []).map(child => vnodeHtml(child, data, width)).join('');
  if (name === 'textarea') children = escape(attrs.value || '');
  return ['img', 'input'].includes(tag) ? `<${tag}${attributes}>` : `<${tag}${attributes}>${children}</${tag}>`;
}
async function scene(name, width) {
  const data = Object.fromEntries(Object.values(components).map(component => [component.key, clone(component.definition.data || {})]));
  globalThis.wx = {
    getDeviceInfo: () => ({ platform: 'devtools' }), getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getWindowInfo: () => ({ statusBarHeight: 44, windowWidth: width }),
    getMenuButtonBoundingClientRect: () => ({ left: width - 92, top: 50, height: 32 }),
    getStorageSync: () => null,
  };
  const page = { ...rootDefinition, data: clone(rootDefinition.data), setData(changes) { Object.assign(this.data, changes); } };
  await page.onLoad(); data.root = page.data;
  if (name === 'opening-code') data.root.inviteOpen = true;
  if (!['login', 'opening-code'].includes(name)) Object.assign(data.root, { workspace: true, company: clone(company), companyView: makeCompanyView(company, {}), companyLoading: false });
  if (name === 'intro-editor') Object.assign(data.root, { editing: true, editorMode: 'overview', companyDraft: makeDraft(company), editorRows: modules.map(item => ({ ...item, enabled: true })), enabledModuleCount: 6 });
  if (name.startsWith('showcase')) {
    data.root.selectedTab = 'products';
    Object.assign(data['merchant-catalog'], { listState: 'ready', taxonomyLoading: false,
      categories: [{ id: 'example-category', name: '日常记录' }], tags: [{ id: 'example-tag', name: '精选' }] });
    if (name === 'showcase-items') Object.assign(data['merchant-catalog'], { total: 2, products: [
      { id: 'example-item-1', name: '示例内容', sku: 'EX-001', labels: '精选', cover: '/assets/media-image.png' },
      { id: 'example-item-2', name: '用于检查名称换行与省略的较长示例内容名称', sku: 'EX-002', labels: '日常记录', cover: '/assets/media-image.png' },
    ] });
  }
  if (name === 'contact') {
    data.root.selectedTab = 'contact';
    Object.assign(data['merchant-contact'], { loading: false, company: clone(company), contact: { name: '示例联系人', phone: '13800000000', address: '示例地址，仅用于视觉核验', qrMediaId: '' } });
  }
  if (name.startsWith('cards')) {
    data.root.selectedTab = 'cards'; data['merchant-cards'].loading = false;
    if (name === 'cards-items') data['merchant-cards'].items = [{ id: 'example-template', companyName: '示例账号', name: '默认名片' }];
  }
  if (name.startsWith('notification')) {
    Object.assign(data.root, { selectedTab: 'contact', contactEditing: true, contactTitle: '留言通知' });
    Object.assign(data['merchant-contact'], { loading: false, mode: 'notification' });
    const active = name !== 'notification-unbound';
    Object.assign(data['merchant-notification'], { config: { mode: active ? 'wecom' : 'simulated', enabled: active, groupName: active ? '示例留言接收群' : '', status: active ? 'verified' : 'unconfigured', lastTestResult: active ? 'succeeded' : null, delivery: { pending: 0, delivered: active ? 6 : 0, failed: 0, unknown: 0 } },
      stage: active ? 'active' : 'unbound', statusLabel: active ? '已开启' : '未绑定', canBind: true, hasDeliveryStats: active, exampleOpen: active });
  }
  const tree = context.$gwx('pages/index/index.wxml')(data.root, {}, {});
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>当前源码 WCC 网页映射</title><style>
  html,body{margin:0;height:100%;}view,scroll-view,root-portal{display:block;}img{display:inline-block;object-fit:cover;}button,input,textarea{font:inherit;}input,textarea{border:0;background:transparent;padding:0;}swiper{display:block;overflow:hidden;position:relative;}swiper-item{display:block;width:100%;height:100%;}swiper-item:not(:first-child){display:none;}
  ${rpx(css, width)}
  </style><body>${vnodeHtml(tree, data, width)}</body></html>`;
}
let browser, page, resultMetadata;
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/favicon.ico') { response.writeHead(204); response.end(); return; }
    if (url.pathname.startsWith('/scene/')) { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(await scene(url.pathname.slice(7), Number(url.searchParams.get('width') || 390))); return; }
    const filename = resolve(mini, '.' + url.pathname);
    if (!filename.startsWith(resolve(mini) + sep)) { response.writeHead(403); response.end(); return; }
    response.setHeader('Content-Type', filename.endsWith('.png') ? 'image/png' : 'application/octet-stream');
    response.end(await readFile(filename));
  } catch (error) { console.error(error); response.writeHead(500); response.end('Visual fixture failed'); }
});
const results = [];
try {
  await new Promise((resolveListen, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolveListen); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await launchHeadlessBrowser({ width: 390, height: 844 });
  page = await browser.newPage();
  await page.call('DOM.enable'); await page.call('CSS.enable');
  for (const width of [390, 430]) for (const name of ['login', 'opening-code', 'intro', 'intro-editor', 'showcase-empty', 'showcase-items', 'contact', 'cards-empty', 'cards-items', 'notification-unbound', 'notification-active']) {
    await page.setViewport(width, 844); await page.navigate(origin + '/scene/' + name + '?width=' + width);
    await page.waitFor('Array.from(document.images).every(image => image.complete)');
    const observation = await page.evaluate(() => {
      const visible = element => { const box = element.getBoundingClientRect(); return box.height > 0 && box.width > 0; };
      return { text: document.body.innerText, overflow: document.documentElement.scrollWidth > innerWidth,
        fonts: [...new Set(Array.from(document.querySelectorAll('span,button,input,textarea')).filter(visible).map(element => getComputedStyle(element).fontFamily))],
        clippedText: Array.from(document.querySelectorAll('span,button,input')).filter(visible).filter(element => element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 2).map(element => ({ text: element.innerText || element.value, class: element.className, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, overflow: getComputedStyle(element).overflow, textOverflow: getComputedStyle(element).textOverflow })),
        icons: Array.from(document.images).map(element => ({ src: new URL(element.src).pathname, loaded: element.naturalWidth > 0, width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height })),
        controls: Array.from(document.querySelectorAll('button')).filter(visible).map(element => { const box = element.getBoundingClientRect(); return { text: element.innerText, left: box.left, right: box.right, top: box.top, bottom: box.bottom, height: box.height }; }),
      };
    });
    const expected = { login: '名片工具', 'opening-code': '账号尚未开通', intro: '示例账号', 'intro-editor': '编辑介绍页', 'showcase-empty': '暂无内容', 'showcase-items': '示例内容', contact: '示例联系人', 'cards-empty': '还没有名片模板', 'cards-items': '默认名片', 'notification-unbound': '绑定接收群', 'notification-active': '名片工具 · 新留言' }[name];
    if (!observation.text.includes(expected)) throw new Error('Mapped source state not rendered: ' + name + ': ' + observation.text);
    if (observation.overflow || observation.icons.some(icon => !icon.loaded)) throw new Error('Mapping overflow or missing current icon: ' + name);
    const { root } = await page.call('DOM.getDocument');
    const { nodeId } = await page.call('DOM.querySelector', { nodeId: root.nodeId, selector: '.topbar-title' });
    observation.platformTopbarFonts = await page.call('CSS.getPlatformFontsForNode', { nodeId });
    const screenshot = `visual-mini-${name}-${width}-web-map.png`;
    await page.screenshot(join(output, screenshot)); results.push({ scene: name, width, height: 844, screenshot, ...observation });
  }
  resultMetadata = { timestamp: new Date().toISOString(), method: 'Current official WCC virtual nodes + actual current WXSS mapped into new temporary-profile headless Chromium; synthetic state data; not native WeChat', scenes: results, runtimeExceptions: page.exceptions };
  console.log({ mappedScenes: results.length, screenshots: results.length, runtimeExceptions: page.exceptions.length, horizontalOverflow: results.filter(result => result.overflow).length, missingIcons: results.flatMap(result => result.icons.filter(icon => !icon.loaded)).length });
} finally {
  delete globalThis.Page; delete globalThis.Component; delete globalThis.wx;
  const cleanup = { browser: false, server: false };
  try { await browser?.close(); cleanup.browser = true; } finally {
    await new Promise(resolveClose => server.close(resolveClose)); cleanup.server = true;
  }
  if (resultMetadata) await writeFile(join(output, 'visual-mini-results.json'), JSON.stringify({ ...resultMetadata, cleanup }, null, 2));
}
