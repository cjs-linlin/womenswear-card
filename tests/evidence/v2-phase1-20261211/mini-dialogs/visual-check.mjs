// Current official WCC nodes and component WXSS mapped into an isolated browser.
// Synthetic states only; these are NOT WeChat native/runtime screenshots.
import assert from 'node:assert/strict';
import { readdir, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import vm from 'node:vm';
import { launchHeadlessBrowser } from '../../plain-card-20261128/visual-headless-helper.mjs';

const project = fileURLToPath(new URL('../../../../', import.meta.url));
const mini = join(project, 'src/miniprogram');
const output = fileURLToPath(new URL('./', import.meta.url));
const build = join(project, '.tmp/phase1-mini-dialogs-build');
const binaries = 'D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec';
await mkdir(build, { recursive: true });
async function files(directory) {
  return (await Promise.all((await readdir(directory, { withFileTypes: true })).map(entry =>
    entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)]))).flat();
}
const source = await files(mini), compilation = [];
for (const [extension, binary, flags, destination] of [
  ['.wxml', 'wcc.exe', ['-d'], 'wxml.js'], ['.wxss', 'wcsc.exe', ['-pc', '20'], 'wxss.js'],
]) {
  const inputs = source.filter(path => path.endsWith(extension)).map(path => relative(mini, path).replaceAll('\\', '/')).sort();
  const result = spawnSync(join(binaries, binary), [...flags, '-o', join(build, destination), ...inputs], { cwd: mini, windowsHide: true, encoding: 'utf8' });
  compilation.push({ binary, count: inputs.length, exitCode: result.status, error: result.error?.message, stderr: result.stderr });
  assert.equal(result.status, 0, result.stderr);
}
const context = { window: { __webview_engine_version__: 0.02 }, console };
vm.createContext(context);
vm.runInContext(await readFile(join(build, 'wxml.js'), 'utf8'), context);
const componentPaths = Object.fromEntries(['ui-modal', 'ui-sheet', 'ui-empty'].map(name => ['wx-' + name, `components/${name}/index.wxml`]));
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const rpx = (text, width) => text.replace(/(-?[\d.]+)rpx/g, (_, value) => Number(value) * width / 750 + 'px');
function html(node, width, data) {
  if (node === undefined || node === null) return '';
  if (typeof node !== 'object') return escape(node);
  if (node.tag === 'virtual') return (node.children || []).map(child => html(child, width, data)).join('');
  // Debug WCC trees omit object props for custom components outside the native
  // component runtime. Supply the same owning state, as the existing mapper does.
  if (componentPaths[node.tag]) {
    const properties = { ...data, ...node.attr, dialog: node.attr.dialog || data.dialog };
    return html(context.$gwx(componentPaths[node.tag])(properties, {}, {}), width, properties);
  }
  const name = node.tag?.replace(/^wx-/, '') || 'view';
  const tag = ['view', 'page', 'root-portal', 'scroll-view', 'slot'].includes(name) ? 'div' : name === 'image' ? 'img' : name === 'text' ? 'span' : name;
  const attrs = { ...node.attr };
  let attributes = '', inline = [];
  if (name === 'scroll-view') inline.push('overflow-y:auto;overscroll-behavior:contain');
  for (let [key, value] of Object.entries(attrs)) {
    if (/^(bind|catch)/i.test(key)) { attributes += ` data-${key.toLowerCase().replace(':', '-')}="${escape(value)}"`; continue; }
    if (value == null || typeof value === 'object' || (value === false && !key.startsWith('aria'))) continue;
    if (key === 'ariaRole') key = 'role'; else key = key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
    if (key === 'style') { inline.push(rpx(String(value), width)); continue; }
    if (key === 'mode') { inline.push('object-fit:' + (value === 'aspectFit' ? 'contain' : 'cover')); continue; }
    if (value === true && ['disabled', 'checked'].includes(key)) attributes += ' ' + key;
    else attributes += ` ${key}="${escape(value)}"`;
  }
  if (inline.length) attributes += ` style="${escape(inline.join(';'))}"`;
  const children = (node.children || []).map(child => html(child, width, data)).join('');
  return ['img', 'input'].includes(tag) ? `<${tag}${attributes}>` : `<${tag}${attributes}>${children}</${tag}>`;
}
const shared = (await readFile(join(mini, 'app.wxss'), 'utf8')).replace(/(^|[\s,}])page(?=[\s,{:.>\[])/g, '$1.mini-page');
const componentCss = (await Promise.all(Object.values(componentPaths).map(path => readFile(join(mini, path.replace('.wxml', '.wxss')), 'utf8')))).join('\n')
  .replace(/:host\s*\{[^}]*\}/g, '');
const dialog = { id: 1, kind: 'modal', title: '删除此内容？', content: '保存后将从本页移除此项。', confirmText: '删除', cancelText: '保留', showCancel: true, maskClosable: true, busy: false, error: '' };
const states = {
  modal: { dialog },
  'modal-long': { dialog: { ...dialog, title: '较长标题'.repeat(12), content: ('这是用于检查换行、滚动和边界的合成长文本。\n').repeat(80) } },
  'modal-busy': { dialog: { ...dialog, title: '保存修改', confirmText: '保存', busy: true } },
  'modal-error': { dialog: { ...dialog, title: '保存修改', confirmText: '重试', error: '合成网络失败，请重试。' } },
  sheet: { dialog: { ...dialog, kind: 'sheet', title: '更新同步', cancelText: '取消', items: [
    { index: 0, label: '更新已发名片', description: '已转发给客户的旧链接将同步显示最新内容' },
    { index: 1, label: '仅更新当前模板', description: '仅刷新待发模板范围，不影响已发出的旧名片' },
  ] } },
  'sheet-long': { dialog: { ...dialog, kind: 'sheet', title: '选择操作', cancelText: '取消', items: Array.from({ length: 20 }, (_, index) => ({ index, label: '合成选项 ' + (index + 1), description: '较长描述'.repeat(8) })) } },
  empty: { title: '暂无内容', description: '点击右上角＋新增内容', image: '/assets/lucide/image.svg' },
};
let browser, tab;
const results = [];
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/favicon.ico') { response.writeHead(204); return response.end(); }
    if (url.pathname.startsWith('/scene/')) {
      const name = url.pathname.slice(7), width = Number(url.searchParams.get('width') || 390);
      const data = states[name];
      assert.ok(data, name);
      const path = name === 'empty' ? componentPaths['wx-ui-empty'] : componentPaths['wx-ui-modal'];
      const tree = context.$gwx(path)(data, {}, {});
      const mapped = html(tree, width, data);
      response.setHeader('Content-Type', 'text/html;charset=utf-8');
      return response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>小程序公共层网页映射</title><style>html,body{margin:0;height:100%;overflow:hidden}*{box-sizing:border-box}div{display:block}button,input{font:inherit}button{cursor:pointer}img{display:inline-block}span{box-sizing:border-box}${rpx(shared + componentCss, width)}.background{padding:70px 20px}.background button{height:44px}.empty-preview{margin:20px;max-width:380px}</style><body class="mini-page"><div class="background"><button id="background-action">背景操作</button></div><div class="${name === 'empty' ? 'empty-preview' : ''}">${mapped}</div><script>window.backgroundClicks=0;document.querySelector('#background-action').addEventListener('click',()=>window.backgroundClicks++);for(const n of document.querySelectorAll('[data-catchtap]'))n.addEventListener('click',e=>e.stopPropagation());for(const n of document.querySelectorAll('[data-catchtouchmove]'))n.addEventListener('touchmove',e=>e.preventDefault(),{passive:false});</script></body></html>`);
    }
    const filename = resolve(mini, '.' + url.pathname);
    assert.ok(filename.startsWith(resolve(mini) + sep));
    response.setHeader('Content-Type', filename.endsWith('.svg') ? 'image/svg+xml' : 'image/png');
    response.end(await readFile(filename));
  } catch (error) { response.writeHead(500); response.end(String(error)); }
});
try {
  await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes); });
  browser = await launchHeadlessBrowser({ width: 390, height: 844 });
  tab = await browser.newPage();
  for (const width of [320, 390, 430]) for (const name of Object.keys(states)) {
    await tab.setViewport(width, 844);
    await tab.navigate(`http://127.0.0.1:${server.address().port}/scene/${name}?width=${width}`);
    await tab.waitFor('Array.from(document.images).every(image=>image.complete)');
    const observed = await tab.evaluate(() => {
      const panel = document.querySelector('.ui-modal,.ui-sheet,.ui-empty');
      const rect = panel.getBoundingClientRect();
      const buttons = [...panel.querySelectorAll('button')];
      const background = document.querySelector('#background-action').getBoundingClientRect();
      const hit = document.elementFromPoint(background.x + background.width / 2, background.y + background.height / 2);
      const last = buttons.at(-1)?.getBoundingClientRect();
      const scroller = panel.querySelector('.ui-modal-content,.ui-sheet-options');
      return { rect: rect.toJSON(), overflow: document.documentElement.scrollWidth > innerWidth, font: getComputedStyle(panel).fontFamily,
        darkButtons: buttons.filter(button=>getComputedStyle(button).backgroundColor === 'rgb(24, 24, 27)').length,
        buttonColors: buttons.map(button=>getComputedStyle(button).backgroundColor),
        disabled: buttons.every(button=>button.disabled), backgroundHit: hit.className, backgroundX: background.x + background.width / 2, backgroundY: background.y + background.height / 2,
        lastButtonBottom: last?.bottom, scrollable: scroller ? scroller.scrollHeight > scroller.clientHeight : false,
        missingImages: [...document.images].filter(image=>!image.naturalWidth).map(image=>image.src) };
    });
    assert.equal(observed.overflow, false, name);
    assert.equal(observed.missingImages.length, 0, name);
    assert.ok(observed.rect.x >= -1 && observed.rect.right <= width + 1, name + ' horizontal panel bounds');
    assert.ok(observed.rect.y >= -1 && observed.rect.bottom <= 845, name + ' vertical panel bounds');
    if (name !== 'empty') {
      assert.match(observed.backgroundHit, /ui-(?:modal|sheet)-mask/, name + ' must block the background');
      await tab.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: observed.backgroundX, y: observed.backgroundY, button: 'left', clickCount: 1 });
      await tab.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: observed.backgroundX, y: observed.backgroundY, button: 'left', clickCount: 1 });
      assert.equal(await tab.evaluate('window.backgroundClicks'), 0, name + ' background click');
      assert.ok(observed.lastButtonBottom <= 845, name + ' action must remain in viewport');
    }
    if (name.startsWith('modal')) assert.equal(observed.darkButtons, name === 'modal-busy' ? 0 : 1, name + ' ' + JSON.stringify(observed));
    if (name === 'modal-busy') assert.equal(observed.disabled, true);
    if (name.endsWith('long')) assert.equal(observed.scrollable, true, name + ' long content scrolls');
    await tab.screenshot(join(output, `${name}-${width}.png`));
    results.push({ name, width, ...observed });
  }
  assert.deepEqual(tab.exceptions, []);
  console.log(JSON.stringify({ compilation, scenes: results.length, screenshots: results.length, result: 'passed' }, null, 2));
} finally {
  await browser?.close();
  await new Promise(resolveClose => server.close(resolveClose));
  await writeFile(join(output, 'visual-results.json'), JSON.stringify({ method: 'Current official WCC nodes and component WXSS; synthetic data and fresh headless profile; NOT native WeChat', compilation, scenes: results, runtimeExceptions: tab?.exceptions || [], browserClosed: true, serverClosed: true }, null, 2));
}
