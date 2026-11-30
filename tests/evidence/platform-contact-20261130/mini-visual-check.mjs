// 当前 WCC 节点和 WXSS 的网页映射；合成状态，非微信原生运行截图。
// 仅复用项目已有的全新临时 profile 无头浏览器，不连接用户浏览器或 IDE。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
import { mountPage, mountComponent, event } from '../../miniprogram/scene-harness.mjs';

const project = fileURLToPath(new URL('../../../', import.meta.url));
const mini = join(project, 'src/miniprogram');
const output = fileURLToPath(new URL('./', import.meta.url));
const context = { window: { __webview_engine_version__: 0.02 }, console };
vm.createContext(context);
vm.runInContext(await readFile(join(project, '.tmp/platform-contact-20261130/build/wxml.js'), 'utf8'), context);
const require = createRequire(import.meta.url);
const { resolveUiConfig, navigationTabs } = require(join(mini, 'lib/ui-config.js'));
const { makeCompanyView } = require(join(mini, 'pages/enterprise/model.js'));
globalThis.wx = { showShareMenu() {}, hideShareMenu() {}, getWindowInfo: () => ({ windowWidth: 390 }) };
const clone = value => structuredClone(value);
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const rpx = (text, width) => text.replace(/(-?[\d.]+)rpx/g, (_, value) => Number(value) * width / 750 + 'px');
const components = Object.fromEntries(['platform-contact', 'merchant-catalog', 'merchant-contact', 'merchant-cards', 'merchant-notification', 'media-uploads'].map(key =>
  ['wx-' + key, { key, path: `components/${key}/index.wxml`, instance: mountComponent(`components/${key}/index.js`) }]));

async function stylesheet(filename, seen = new Set()) {
  const absolute = resolve(filename);
  if (seen.has(absolute)) return '';
  seen.add(absolute);
  let css = await readFile(absolute, 'utf8');
  for (const match of [...css.matchAll(/@import\s+['"]([^'"]+)['"];?/g)]) css = css.replace(match[0], await stylesheet(join(dirname(absolute), match[1]), seen));
  return css;
}
const styles = {};
function componentStyles(css, key) {
  const scope = '.mapped-' + key;
  return css.replace(/(^|[{}])\s*([^{}@]+)\{/g, (_, before, selectors) => before + selectors.split(',').map(selector => {
    selector = selector.trim();
    return selector.startsWith(':host') ? selector.replace(':host', scope) : scope + ' ' + selector;
  }).join(',') + '{');
}
for (const page of ['pages/index/index', 'pages/card/index', 'pages/templates/editor', 'pages/catalog/product', 'pages/templates/picker', 'pages/media/crop']) {
  const sheets = await Promise.all(['app.wxss', page + '.wxss'].map(file => stylesheet(join(mini, file))));
  for (const component of Object.values(components)) sheets.push(componentStyles(await stylesheet(join(mini, component.path.replace('.wxml', '.wxss'))), component.key));
  styles[page] = sheets.join('\n')
    .replace(/(^|[\s,}])page(?=[\s,{:.>\[])/g, '$1.mini-page')
    .replace(/(^|[\s,}])text(?=[\s,{:.>\[])/g, '$1span')
    .replace(/(^|[\s,}])image(?=[\s,{:.>\[])/g, '$1img');
}
function html(node, data, width) {
  if (node === undefined || node === null) return '';
  if (typeof node !== 'object') return escape(node);
  if (node.tag === 'virtual') return (node.children || []).map(child => html(child, data, width)).join('');
  const component = components[node.tag];
  if (component) return `<view class="mapped-component mapped-${component.key}">` + context.$gwx(component.path)({ ...data[component.key], ...node.attr }, {}, {}).children.map(child => html(child, data, width)).join('') + '</view>';
  const name = node.tag?.replace(/^wx-/, '') || 'view';
  const tag = name === 'page' ? 'div' : name === 'image' ? 'img' : name === 'text' ? 'span' : name;
  const attrs = { ...node.attr };
  if (name === 'page') attrs.class = 'mini-page';
  let attributes = '';
  if (name === 'input' && attrs.password) attributes += ' type="password"';
  const inline = [];
  if (name === 'swiper') inline.push('--next-margin:' + rpx(attrs.nextMargin || attrs['next-margin'] || '0rpx', width));
  if (name === 'scroll-view') inline.push(attrs['scroll-x'] || attrs.scrollX ? 'overflow-x:auto;overflow-y:hidden' : 'overflow-y:auto;overflow-x:hidden');
  for (let [key, value] of Object.entries(attrs)) {
    if (/^(bind|catch|session|merchant|uiConfig)/i.test(key) || value == null || (value === false && !key.startsWith('aria'))) continue;
    if (key === 'ariaRole') key = 'role'; else key = key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
    if (key === 'style') { inline.push(rpx(String(value), width)); continue; }
    if (key === 'mode') { if (value === 'aspectFit') inline.push('object-fit:contain'); continue; }
    if (name === 'textarea' && key === 'value') continue;
    if (value === true && ['disabled', 'checked', 'hidden'].includes(key)) attributes += ' ' + key;
    else if (typeof value !== 'object') attributes += ` ${key}="${escape(value)}"`;
  }
  if (inline.length) attributes += ` style="${escape(inline.join(';'))}"`;
  let children = (node.children || []).map(child => html(child, data, width)).join('');
  if (name === 'textarea') children = escape(attrs.value || '');
  return ['img', 'input'].includes(tag) ? `<${tag}${attributes}>` : `<${tag}${attributes}>${children}</${tag}>`;
}
function state(scene) {
  const data=Object.fromEntries(Object.values(components).map(item=>[item.key,clone(item.instance.data)]));
  const page=mountPage('pages/index/index.js');page.live=true;page.setData({statusBarHeight:34,navigationHeight:44,navigationPadding:80,workspace:false,adminContactOpen:true,inviteOpen:scene==='invite',inviteCode:'synthetic-code'});
  const contact={wechatId:'sample_admin',phone:'13800000000',qrUrl:'/sample.svg',note:'添加微信获取开通码'};
  if(scene==='empty')Object.assign(contact,{wechatId:'',phone:'',qrUrl:''});
  if(scene==='phone')Object.assign(contact,{wechatId:'',qrUrl:''});
  if(scene==='wechat')Object.assign(contact,{phone:'',qrUrl:''});
  if(scene==='long')Object.assign(contact,{wechatId:'sample_admin_'.repeat(5),phone:'+86 (020) 12345678',note:'请添加微信并说明需要开通名片工具。'.repeat(5)});
  data['platform-contact']={...data['platform-contact'],loading:scene==='loading',error:scene==='error'?'暂时无法读取联系方式，请稍后重试。':'',qrError:scene==='qr-error',contact,hasContact:scene!=='empty'};
  return {data:{...data,root:page.data},pagePath:'pages/index/index'};
}
const scenes=['full','empty','phone','wechat','long','loading','error','qr-error','invite'];
let browser,tab;const results=[];
const server=createServer(async(request,response)=>{try{
  const url=new URL(request.url,'http://localhost');
  if(url.pathname==='/favicon.ico'){response.writeHead(204);return response.end();}
  if(url.pathname==='/sample.svg'){response.setHeader('Content-Type','image/svg+xml');return response.end('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="white"/><rect x="25" y="25" width="190" height="160" rx="10" fill="#eeece6"/><text x="120" y="110" text-anchor="middle" font-size="20" fill="#555">合成示意图</text><text x="120" y="213" text-anchor="middle" font-size="14" fill="#888">不可扫码</text></svg>');}
  if(url.pathname.startsWith('/scene/')){
    const scene=url.pathname.slice(7),width=Number(url.searchParams.get('width'));const {data,pagePath}=state(scene),tree=context.$gwx(pagePath+'.wxml')(data.root,{},{});
    response.setHeader('Content-Type','text/html;charset=utf-8');return response.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>html,body{margin:0;height:100%}view,scroll-view,root-portal{display:block}scroll-view{scrollbar-width:none}img{object-fit:cover}button,input,textarea{font:inherit}input{border:0}'+rpx(styles[pagePath],width)+'</style><body class="mini-page">'+html(tree,data,width)+'<div style="position:fixed;top:4px;right:4px;font:10px sans-serif;color:#777;pointer-events:none">网页映射 · 非微信原生</div></body></html>');
  }
  const file=resolve(mini,'.'+url.pathname);if(!file.startsWith(resolve(mini)+sep)){response.writeHead(403);return response.end();}response.setHeader('Content-Type','image/png');response.end(await readFile(file));
}catch(error){response.writeHead(500);response.end(String(error));}});
try{
  await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});browser=await launchHeadlessBrowser({width:390,height:844});tab=await browser.newPage();
  for(const width of [320,390,430])for(const scene of scenes){
    await tab.setViewport(width,844);await tab.navigate('http://127.0.0.1:'+server.address().port+'/scene/'+scene+'?width='+width);await tab.waitFor('Array.from(document.images).every(image=>image.complete)');
    const observation=await tab.evaluate(()=>({text:document.body.innerText,overflow:document.documentElement.scrollWidth>innerWidth,missing:Array.from(document.images).filter(img=>!img.naturalWidth).map(img=>img.src),
      sheet:document.querySelector('#platform-contact-sheet').getBoundingClientRect().toJSON(),wechat:!!document.querySelector('#platform-contact-copy-wechat'),phone:!!document.querySelector('#platform-contact-call'),qr:!!document.querySelector('#platform-contact-qr'),
      qrLongpress:document.querySelector('#platform-contact-qr')?.getAttribute('show-menu-by-longpress'),invite:document.querySelector('#invite-code')?.value}));
    assert.equal(observation.overflow,false,scene+'/'+width);assert.deepEqual(observation.missing,[]);assert.ok(observation.text.includes('联系管理员开通'));assert.ok(Math.abs(observation.sheet.bottom-844)<1);assert.ok(observation.sheet.width<=width);
    if(!['loading','error','empty'].includes(scene)){assert.equal(observation.wechat,scene!=='phone');assert.equal(observation.phone,scene!=='wechat');}
    if(scene==='empty'){assert.equal(observation.wechat,false);assert.equal(observation.phone,false);assert.equal(observation.qr,false);assert.match(observation.text,/暂未填写/);}
    if(observation.qr)assert.equal(observation.qrLongpress,'true');if(scene==='invite')assert.equal(observation.invite,'synthetic-code');
    const screenshot='mini-'+scene+'-'+width+'-web-map.png';await tab.screenshot(join(output,screenshot));results.push({scene,width,screenshot,...observation});
  }
  assert.deepEqual(tab.exceptions,[]);
}finally{
  await browser?.close();await new Promise(yes=>server.close(yes));delete globalThis.wx;delete globalThis.Page;delete globalThis.Component;
  await writeFile(join(output,'mini-visual-results.json'),JSON.stringify({method:'Official WCC and current WXSS; synthetic data, fresh headless browser; NOT native WeChat',scenes:results,exceptions:tab?.exceptions||[]},null,2));
}
console.log({scenarios:results.length,mappedScreenshots:results.length,exceptions:tab.exceptions.length});
