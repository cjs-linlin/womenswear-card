// Official WCC trees mapped to a fresh isolated headless browser; not native WeChat.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve,dirname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import vm from 'node:vm';
import {launchHeadlessBrowser} from '../plain-card-20261128/visual-headless-helper.mjs';
const root=fileURLToPath(new URL('../../../',import.meta.url)),mini=join(root,'src/miniprogram'),out=join(root,'tests/evidence/v2-pure-showcase/visual');
await mkdir(out,{recursive:true});
const context={window:{__webview_engine_version__:0.02},console};vm.createContext(context);vm.runInContext(await readFile(join(root,'.tmp/v2-pure-showcase/build/wxml.js'),'utf8'),context);
const requireMini=createRequire(join(mini,'app.js'));
globalThis.wx={getDeviceInfo:()=>({platform:'devtools'}),getAccountInfoSync:()=>({miniProgram:{envVersion:'develop'}}),getWindowInfo:()=>({statusBarHeight:44,windowWidth:390}),getMenuButtonBoundingClientRect:()=>({top:48,bottom:80,left:280,right:367,height:32}),getStorageSync:()=>'',hideShareMenu(){},showShareMenu(){},showToast(){},previewImage(){}};
const rootDef=await definition('pages/index/index.js');
const page={...rootDef,data:structuredClone(rootDef.data),setData(value){Object.assign(this.data,value);},selectComponent(){return null;}};
await page.onLoad({});
await new Promise(resolve=>setTimeout(resolve,10));
const sample=structuredClone(page.data),uiConfig=sample.uiConfig,homeView=sample.homeView,media=sample.homeMedia,products=sample.card.products;
const scenes=[];function add(id,data,components={},expected=[]){scenes.push({id,path:'pages/index/index',data:{...structuredClone(sample),...data},components,expected});}
add('home',{}, {},['官方示例展厅','生产品类']);
add('album',{selectedTab:'products'}, {},['棉质衬衫']);
add('contact',{selectedTab:'contact'}, {},['联系方式尚未公开']);
add('merchant-login',{selectedTab:'cards'}, {},['微信登录']);
add('invite',{selectedTab:'cards',loggedIn:true,activeSessionToken:'synthetic-only'}, {},['开通码']);
add('merchant-cards',{selectedTab:'cards',loggedIn:true,activeMerchantId:'synthetic',activeSessionToken:'synthetic-only'}, {'merchant-cards':{loading:false,items:[{id:'template-a',name:'春夏精选',summary:'含3款',cover:sample.card.assets[0].src}]}},['转发','海报']);
const detail=sample.card.products[0];add('product-detail',{detailKind:'product',detail,detailTitle:detail.name,photos:detail.mediaIds.map(id=>sample.card.assets.find(a=>a.id===id)),activePhoto:0}, {},[detail.name]);
add('locked-contact',{selectedTab:'contact',contactCardView:{locked:true,companyName:'合成品牌'},contact:{locked:true}}, {},['联系方式尚未公开']);
const widths=[320,390,430];
async function definition(path) {
  let result; const file = join(mini, path), module = { exports: {} };
  vm.runInNewContext(await readFile(file, 'utf8'), { require: createRequire(file), module, exports: module.exports, Page(value) { result = value; }, Component(value) { result = value; }, console, wx: {}, setTimeout, clearTimeout }, { filename: file });
  return Object.assign(result || {}, module.exports);
}
function renderWcc(path, data) { context.__sceneData = JSON.stringify(data); const local = vm.runInContext('JSON.parse(__sceneData)', context); return context.$gwx(path)(local, {}, {}); }
const componentDefinitions = new Map(), cssCache = new Map();
async function instance(path, override, parent) {
  let def = componentDefinitions.get(path); if (!def) { def = await definition(path + '.js'); componentDefinitions.set(path, def); }
  const defaults = Object.fromEntries(Object.entries(def.properties || {}).map(([key, value]) => { const type = (value?.type || value)?.name; return [key, typeof value === 'object' && 'value' in value ? value.value : type === 'Array' ? [] : type === 'Boolean' ? false : type === 'String' ? '' : type === 'Number' ? 0 : {}]; }));
  const data = { ...JSON.parse(JSON.stringify(defaults)), ...JSON.parse(JSON.stringify(def.data || {})), ...override };
  const object = { data, setData(value) { Object.assign(this.data, value); }, triggerEvent() {} };
  for (const [key, value] of Object.entries(def.methods || {})) object[key] = value.bind(object);
  for (const [key, value] of Object.entries(def.properties || {})) if (typeof value.observer === 'function') value.observer.call(object, data[key]);
  for (const [keys, value] of Object.entries(def.observers || {})) if (!keys.includes('merchantId') && keys.split(',').every(key => Object.hasOwn(data, key.trim()))) value.call(object, ...keys.split(',').map(key => data[key.trim()]));
  return object.data;
}
const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const rpx = (text, width) => text.replace(/(-?[\d.]+)rpx/g, (_, number) => Number(number) * width / 750 + 'px');
async function stylesheet(path) {
  if (cssCache.has(path)) return cssCache.get(path);
  let source = await readFile(join(mini,path), 'utf8');
  const imports = [...source.matchAll(/@import\s+["']([^"']+)["'];?/g)];
  for (const match of imports) {
    const target=join(dirname(path),match[1]);
    // Identical foundation resets are local first-in-scope in native components.
    // Flattening each import repeatedly would let a child's reset incorrectly
    // override its parent's own classes. Place the common source base once first.
    source = source.replace(match[0], target.replaceAll('\\','/')==='lib/ui-foundation.wxss'?'':await stylesheet(target));
  }
  source = source.replace(/:host\b/g,'.mapped-host').replace(/(^|[\s,}])page(?=[\s,{:.>\[])/g,'$1.mini-page')
    .replace(/(^|[\s,>+~])image(?=[\s,{:.#>+~\[])/g,'$1img').replace(/(^|[\s,>+~])view(?=[\s,{:.#>+~\[])/g,'$1div').replace(/(^|[\s,>+~])text(?=[\s,{:.#>+~\[])/g,'$1span');
  cssCache.set(path, source); return source;
}
async function renderTree(node, scene, width, owner, used) {
  if (node == null) return ''; if (typeof node !== 'object') return escape(node);
  if (node.tag === 'virtual') return (await Promise.all((node.children || []).map(child => renderTree(child,scene,width,owner,used)))).join('');
  const name = node.tag?.replace(/^wx-/,'') || 'view';
  const map = { 'merchant-contact': 'components/merchant-contact/index', 'merchant-catalog': 'components/merchant-catalog/index', 'merchant-cards': 'components/merchant-cards/index', 'merchant-notification': 'components/merchant-notification/index', 'home-manager': 'components/home-manager/index', 'home-view': 'components/home-view/index', 'showcase-view': 'components/showcase-view/index', 'contact-card': 'components/contact-card/index', 'ui-modal': 'components/ui-modal/index', 'ui-sheet': 'components/ui-sheet/index', 'ui-empty': 'components/ui-empty/index', 'media-uploads': 'components/media-uploads/index', 'business-icon-picker': 'components/business-icon-picker/index' };
  if (map[name]) {
    const override = { ...(node.attr || {}), ...(scene.components[name] || {}) };
    if (name === 'home-view') Object.assign(override, { view: owner.homeView || homeView, media: owner.homeMedia || media });
    if (name === 'contact-card') override.view = owner.contactCardView || scene.data.contactCardView;
    if (name === 'showcase-view') Object.assign(override,{ products: owner.albumProducts || products, groups: owner.card.publicGroups, showTabs: owner.card.showTabs, groupId: owner.publicGroupId, query: owner.query, limit: owner.limit, likes: owner.likes, showCode: owner.uiConfig.showcase.showCode });
    if (name === 'ui-modal') override.dialog = owner.uiDialog;
    if (name === 'ui-sheet') override.dialog = node.attr?.dialog || owner.productMenu || owner.uiDialog;
    if (name === 'media-uploads') override.jobs = owner.mediaJobs || owner.uploadJobs || [];
    if (name === 'business-icon-picker') Object.assign(override, { open: owner.iconPickerOpen, selectedKey: owner.iconPickerKey });
    if (name.startsWith('merchant-') || name === 'home-manager') override.uiConfig = uiConfig;
    const state = await instance(map[name], override, owner); used.add(map[name] + '.wxss');
    return `<div class="mapped-host" data-component="${name}">${await renderTree(renderWcc(map[name] + '.wxml', state), scene, width, state, used)}</div>`;
  }
  const tags = { view:'div',page:'div','root-portal':'div','scroll-view':'div',slot:'div',image:'img',text:'span',swiper:'div','swiper-item':'div' };
  const tag = tags[name] || name, attrs = { ...(node.attr || {}) }; let attributes = '', inline = [];
  if (name === 'scroll-view') inline.push(attrs.scrollX || attrs['scroll-x'] ? 'overflow-x:auto;overflow-y:hidden' : 'overflow-y:auto;overscroll-behavior:contain');
  let swiperMargins;
  if (name === 'swiper') {
    attrs.class = (attrs.class || '') + ' mapped-swiper';
    const pixels = value => /rpx$/.test(String(value)) ? parseFloat(value)*width/750 : parseFloat(value)||0;
    swiperMargins = { previous:pixels(attrs.previousMargin || attrs['previous-margin']), next:pixels(attrs.nextMargin || attrs['next-margin']) };
    if (swiperMargins.previous || swiperMargins.next) inline.push(`position:relative;padding-left:${swiperMargins.previous}px;padding-right:${swiperMargins.next}px;box-sizing:border-box`);
  }
  if (name === 'swiper-item') attrs.class = (attrs.class || '') + ' mapped-swiper-item';
  for (let [key,value] of Object.entries(attrs)) {
    if (/^(bind|catch)/i.test(key)) { attributes += ` data-${key.toLowerCase().replace(':','-')}="${escape(value)}"`; continue; }
    if (value == null || typeof value === 'object' || value === false && !key.startsWith('aria')) continue;
    if (['disabled','checked','multiple','readonly'].includes(key) && !value) continue;
    key = key === 'ariaRole' ? 'role' : key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
    if (key === 'style') { inline.push(rpx(String(value),width)); continue; }
    if (key === 'mode') { inline.push('object-fit:' + (value === 'aspectFit' ? 'contain' : 'cover')); continue; }
    if (value === true && ['disabled','checked'].includes(key)) attributes += ' ' + key;
    else attributes += ` ${key}="${escape(value)}"`;
  }
  if (inline.length) attributes += ` style="${escape(inline.join(';'))}"`;
  let children = name === 'textarea' && attrs.value != null ? escape(attrs.value) : (await Promise.all((node.children || []).map(child => renderTree(child,scene,width,owner,used)))).join('');
  // Model native swiper's visible neighbor slots using real WCC item trees,
  // rather than silently ignoring previous-margin/next-margin as earlier runs did.
  const swiperItems = children => (children || []).flatMap(child => child?.tag === 'virtual' ? swiperItems(child.children) : [child]);
  const itemNodes = name === 'swiper' ? swiperItems(node.children) : [];
  if (name==='swiper' && swiperMargins?.previous && itemNodes.length>1 && (attrs.circular===true || attrs.circular==='true')) {
    const itemWidth=width-swiperMargins.previous-swiperMargins.next;
    for(const [child,left] of [[itemNodes.at(-1),swiperMargins.previous-itemWidth],[itemNodes[1],swiperMargins.previous+itemWidth]]) {
      const clone={...child,attr:{...child.attr,class:(child.attr?.class||'')+' mapped-neighbor',style:`position:absolute;top:0;left:${left}px;width:${itemWidth}px;height:100%;`}};
      children += await renderTree(clone,scene,width,owner,used);
    }
  }
  return ['img','input'].includes(tag) ? `<${tag}${attributes}>` : `<${tag}${attributes}>${children}</${tag}>`;
}
// These deliberately hostile defaults reproduce the defaults missed by Phase 3.
// Author source CSS must override them; the mapper never resets native buttons.
const nativeDefaults = 'button{display:block;width:184px;min-width:184px;margin:0 auto;padding:8px 24px;line-height:1.4;font-weight:700;background:#f8f8f8;border:1px solid #aaa;position:relative}button::after{content:"";position:absolute;inset:0;border:1px solid #aaa;border-radius:8px}';
const reset = 'html,body{margin:0;height:100%;overflow:hidden}*{box-sizing:border-box}::-webkit-scrollbar{width:0;height:0}div{display:block}input,textarea{font:inherit;border:0;outline:none;background:transparent;min-width:0;color:inherit}textarea{resize:none}img{display:inline-block}span{box-sizing:border-box}.mapped-swiper{display:flex;overflow:hidden}.mapped-swiper-item{width:100%;height:100%;flex:none}.mapped-swiper-item:not(:first-child):not(.mapped-neighbor){visibility:hidden}'+nativeDefaults;

const cache=new Map();
for(const width of widths)for(const scene of scenes){
 const used=new Set([scene.path+'.wxss']);const tree=renderWcc(scene.path+'.wxml', scene.data);const body=await renderTree(tree,scene,width,scene.data,used);
 const css=rpx(await stylesheet('lib/ui-foundation.wxss')+await stylesheet('app.wxss')+(await Promise.all([...used].map(stylesheet))).join('\n'),width);
 cache.set(scene.id+'-'+width,`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${reset}${css}</style><body class="mini-page">${body}</body></html>`);
}
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://127.0.0.1');if(url.pathname.startsWith('/scene/')){res.setHeader('Content-Type','text/html;charset=utf-8');return res.end(cache.get(url.pathname.slice(7)));}if(url.pathname==='/favicon.ico'){res.writeHead(204);return res.end();}const file=resolve(mini,'.'+url.pathname);assert.ok(file.startsWith(resolve(mini)+sep));res.setHeader('Content-Type',file.endsWith('.svg')?'image/svg+xml':file.endsWith('.woff2')?'font/woff2':'image/png');res.end(await readFile(file));}catch(e){res.writeHead(404);res.end('Not found');}});
let browser,tab;const results=[];
try{
 await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});browser=await launchHeadlessBrowser({width:390,height:900});tab=await browser.newPage();
 for(const width of widths)for(const scene of scenes){await tab.setViewport(width,900);await tab.navigate(`http://127.0.0.1:${server.address().port}/scene/${scene.id}-${width}`);await tab.evaluate(()=>document.fonts.ready);const observed=await tab.evaluate(()=>({text:document.body.innerText,overflow:document.documentElement.scrollWidth>innerWidth+1,missingImages:[...document.images].filter(i=>i.complete&&!i.naturalWidth).map(i=>i.getAttribute('src')),unsafeInputs:[...document.querySelectorAll('textarea,form,web-view,input[type=file]')].map(n=>n.tagName),categoryCards:[...document.querySelectorAll('.category-card')].map(n=>({width:n.getBoundingClientRect().width,height:n.getBoundingClientRect().height})),buttons:[...document.querySelectorAll('button')].map(n=>({text:n.innerText,width:n.getBoundingClientRect().width}))}));
 observed.expectedMissing=scene.expected.filter(t=>!observed.text.includes(t));results.push({scene:scene.id,width,...observed});if(width===390)await tab.screenshot(join(out,scene.id+'-390.png'));
 }
 await writeFile(join(out,'results.json'),JSON.stringify({passed:results.every(r=>!r.overflow&&!r.expectedMissing.length&&!r.unsafeInputs.length&&!r.missingImages.length),method:'official WCC tree + repository WXSS, fresh isolated headless profile; not native WeChat',results},null,2));console.log(JSON.stringify({scenes:scenes.length,widths:widths.length,failures:results.filter(r=>r.overflow||r.expectedMissing.length||r.unsafeInputs.length||r.missingImages.length)}));if(results.some(r=>r.overflow||r.expectedMissing.length||r.unsafeInputs.length||r.missingImages.length))process.exitCode=1;
}finally{await tab?.close();await browser?.close();await new Promise(resolve=>server.close(resolve));}
