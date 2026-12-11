// Official WCC node trees + repository WXSS, in a new isolated headless profile.
// Synthetic data/media, with adversarial WeChat v2 native button defaults.
// These are web mappings, NOT native WeChat screenshots.
import '../../../scripts/check-mini-style-fix.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const mini = join(root, 'src/miniprogram'), out = join(root, 'tests/evidence/v2-phase3-style-fix/visual');
await mkdir(out, { recursive: true });
const context = { window: { __webview_engine_version__: 0.02 }, console };
vm.createContext(context); vm.runInContext(await readFile(join(root, '.tmp/v2-phase3-style-fix/build/wxml.js'), 'utf8'), context);
const requireMini = createRequire(join(mini, 'app.js'));
const { makeHomeView, moduleMeta, moduleDraft } = requireMini('./lib/home-model');
const { resolveUiConfigV2, navigationTabsV2 } = requireMini('./lib/ui-config');
const { iconSource } = requireMini('./lib/icons');
const { contactCardView } = await definition('components/contact-card/index.js');
const uiConfig = resolveUiConfigV2('enterprise', {});
const nav = { statusBarHeight: 24, navigationHeight: 48, navigationPadding: 90 };
const media = Object.fromEntries(Array.from({ length: 9 }, (_, index) => ['m' + index, { id: 'm' + index, kind: 'image', src: '/synthetic-media.svg?i=' + index }]));
const home = { schemaVersion: 2, moduleOrder: ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'], modules: {
  hero: { enabled: true, name: '大有服饰', englishName: 'DAYOU', slogan: '原创设计 · 精工制造', description: '专注成衣设计与制造', mediaIds: ['m0'] },
  business: { enabled: true, items: [{ id: 'b1', title: '原创设计', icon: 'pen-tool' }, { id: 'b2', title: '来样定制', icon: 'scissors' }, { id: 'b3', title: '柔性生产', icon: 'factory' }, { id: 'b4', title: '品质交付', icon: 'package' }] },
  categories: { enabled: true, items: [{ id: 'c1', title: '春夏系列', description: '简约日常', mediaIds: ['m1'] }, { id: 'c2', title: '通勤系列', description: '细节与质感', mediaIds: ['m2'] }] },
  featured: { enabled: true, items: [{ id: 'f1', title: '极简廓形外套', description: '春夏主打款', mediaIds: ['m3'] }, { id: 'f2', title: '棉麻长裙', description: '自然舒适', mediaIds: ['m4'] }] },
  factory: { enabled: true, title: '从设计到交付', description: '看见每一道工序', mediaIds: ['m5'] },
  cooperation: { enabled: true, items: [{ id: 'o1', title: '起订与交期', description: '按款式与工艺沟通安排' }, { id: 'o2', title: '打样与合作', description: '欢迎联系了解合作方式' }] },
} };
const products = Array.from({ length: 6 }, (_, index) => ({ id: 'p' + index, name: ['极简廓形外套', '自然棉麻长裙', '细褶短袖衬衫'][index % 3], sku: 'C12' + index, description: '舒适面料，保留自然质感。', tagNames: ['春夏', '通勤'], tagIds: ['t1'], mediaIds: ['m' + (index + 1)], cover: media['m' + (index + 1)].src, assets: [media['m' + (index + 1)]] }));
const groups = [{ id: 'g1', name: '春夏系列', productIds: products.slice(0, 4).map(row => row.id) }, { id: 'g2', name: '通勤精选', productIds: products.slice(3).map(row => row.id) }];
const company = { name: '大有服饰', englishName: 'DAYOU', slogan: '原创设计 · 精工制造', home };
const homeView = makeHomeView(home, company, uiConfig);
const contactView = { locked: false, companyName: company.name, englishName: company.englishName, name: '林经理', phone: '13800000000', address: '合成测试地址 · 不含真实个人信息', wechatId: 'dayou-demo', qrSrc: '/synthetic-qr.png' };
const questions = [{ id: 'businessType', title: '合作意向', type: 'select', required: false, visible: true, options: ['选款合作', '来样定制', '其他'], placeholder: '请选择' }, { id: 'customerName', title: '您的称呼', type: 'text', required: false, visible: true, placeholder: '怎么称呼您', options: [] }, { id: 'contact', title: '联系方式', type: 'text', required: true, visible: true, placeholder: '电话或微信号', options: [] }, { id: 'message', title: '补充说明', type: 'textarea', required: false, visible: true, placeholder: '您希望了解的内容', options: [] }];
const card = { schemaVersion: 2, revision: 'synthetic-v2', company, uiConfig, assets: Object.values(media), products, publicGroups: groups, showTabs: true, contact: { locked: true }, productCount: products.length };
const rootCard = await definition('pages/card/index.js');
const rootIndex = await definition('pages/index/index.js');
const publicState = { ...rootCard.data, ...nav, mode: 'guest', loading: false, card, uiConfig, tabs: navigationTabsV2(uiConfig), homeView, homeMedia: media, albumProducts: products, products, filterCount: 6, limit: 12, publicGroupId: 'g1', contactCardView: { locked: true, companyName: company.name, englishName: company.englishName }, favoriteProducts: [products[0], products[1]], favoriteCodes: ['C120', 'C121'], likes: { p0: true, p1: true } };
const ownerState = { ...rootIndex.data, ...nav, workspace: true, editing: false, uiConfig, company, activeMerchantId: 'synthetic-owner', activeSessionToken: 'synthetic-session', tabs: navigationTabsV2(uiConfig, true), selectedTab: 'company' };
const contactDef = await definition('components/merchant-contact/index.js');
const contactState = { ...contactDef.data, loading: false, company, resolvedUiConfig: uiConfig, contactCardView: contactView, draftMode: 'required', savedMode: 'required', contact: { name: contactView.name, phone: contactView.phone, wechatId: contactView.wechatId, address: contactView.address, qrMediaId: 'qr' }, qrSrc: contactView.qrSrc, draft: { name: contactView.name, phone: contactView.phone, wechatId: contactView.wechatId, address: contactView.address }, draftQrSrc: contactView.qrSrc, questions, draftQuestions: questions };
const catalogDef = await definition('components/merchant-catalog/index.js');
const catalogState = { ...catalogDef.data, products, total: 6, page: 1, listState: 'ready', taxonomyLoading: false, tags: [{ id: 't1', name: '春夏' }, { id: 't2', name: '通勤' }], resolvedUiConfig: uiConfig };
const scenes = [];
const add = (id, path, data, components = {}, expected = []) => scenes.push({ id, path, data, components, expected });
add('01', 'pages/card/index', { ...publicState, selectedTab: 'company' }, {}, ['大有服饰', '主营业务', '合作须知']);
add('07', 'pages/index/index', ownerState, { 'home-manager': { loading: false, rows: home.moduleOrder.map(id => ({ ...moduleMeta(id, uiConfig), enabled: true, locked: id === 'hero' })) } }, ['首页内容', '品牌门面', '合作须知']);
for (const [id, key] of [['08-A','hero'],['08-B','business'],['08-C','categories'],['08-D','featured'],['08-D2','item'],['08-E','factory'],['08-F','cooperation']]) {
  const def = await definition('pages/home/' + key + '.js'); const moduleId = key === 'item' ? 'featured' : key; const draft = key === 'item' ? home.modules.featured.items[0] : moduleDraft(home, key);
  const data = { ...def.data, ...nav, loading: false, moduleId, itemPage: key === 'item', title: key === 'item' ? '编辑单条图文项' : '编辑' + moduleMeta(moduleId).title, draft, media,
    rows: (draft.items || []).map(row => ({ ...row, iconSrc: iconSource(row.icon), cover: media[row.mediaIds?.[0]]?.src || '' })), mediaTiles: (draft.mediaIds || []).map((id, index) => ({ ...media[id], index, isCover: index === 0 })) };
  add(id, 'pages/home/' + key, data, {}, [data.title]);
}
add('02', 'pages/card/index', { ...publicState, selectedTab: 'products' }, {}, ['春夏系列', '通勤精选', '极简廓形外套']);
add('03', 'pages/card/index', { ...publicState, selectedTab: 'products', detailKind: 'product', detail: products[0], detailTitle: products[0].name, photos: [media.m1, media.m2] }, {}, ['咨询这款', '保存图片']);
add('04', 'pages/index/index', { ...ownerState, selectedTab: 'products' }, { 'merchant-catalog': catalogState }, ['极简廓形外套']);
const productDef = await definition('pages/catalog/product.js');
add('04-A', 'pages/catalog/product', { ...productDef.data, ...nav, loading: false, pageTitle: '编辑款式', uiConfig, draft: products[0], photos: [media.m1, media.m2], tags: catalogState.tags, selectedTags: { t1: true } }, { 'merchant-catalog': { ...catalogState, taxonomiesOnly: true } }, ['基础信息', '标签', '保存']);
add('05-V', 'pages/card/index', { ...publicState, selectedTab: 'contact' }, {}, ['填写需求', '收藏款式']);
add('05-V-unlocked', 'pages/card/index', { ...publicState, selectedTab: 'contact', contactCardView: contactView }, {}, ['复制微信号', '13800000000']);
for (const [id, mode, title] of [['05','browse',''],['05-C','editContact','编辑联系方式'],['05-A','editQuestions','编辑联系问卷'],['05-B','notification','留言通知']]) {
  const data = { ...ownerState, selectedTab: 'contact', contactEditing: mode !== 'browse', contactTitle: title };
  add(id, 'pages/index/index', data, { 'merchant-contact': { ...contactState, mode }, 'merchant-notification': { config: { mode: 'wecom', enabled: true, groupName: '合成接收群', lastTestResult: 'succeeded', delivery: {} }, canBind: true, busy: '', stage: 'ready', statusLabel: '通知已开启' } }, [mode === 'browse' ? '联系前问卷' : mode === 'notification' ? '通知示例' : mode === 'editQuestions' ? '联系方式固定必填' : '微信号']);
}
add('09', 'pages/card/index', { ...publicState, selectedTab: 'contact', questionnaireOpen: true, questions, questionnaireSchemaVersion: 2, answers: { businessType: '选款合作' }, intentProducts: [{ id: 'p0', sku: 'C120', title: products[0].name }] }, {}, ['合作需求', '联系方式', '提交并查看联系方式']);
add('06', 'pages/index/index', { ...ownerState, selectedTab: 'cards' }, { 'merchant-cards': { loading: false, items: [{ id: 't1', name: '春夏精选名片', summary: '含 6 款 · 春夏系列 / 通勤精选', cover: media.m1.src }, { id: 't2', name: '日常展示', summary: '含 3 款 · 春夏系列', cover: media.m2.src }] } }, ['新建', '春夏精选名片', '更新同步']);
const templateDef = await definition('pages/templates/editor.js');
add('06-A', 'pages/templates/editor', { ...templateDef.data, ...nav, loading: false, v2: true, uiConfig, draft: { schemaVersion: 2, name: '春夏精选名片', sections: { hero: { selected: true } }, publicGroupSelections: [{ groupId: 'g1', productIds: ['p0','p1'] }], displayLimit: 4 }, v2Groups: groups.map(row => ({ ...row, count: 2 })), activeGroupId: 'g1', v2Products: products.map((row,index) => ({ ...row, selected: index < 2 })), v2Tags: catalogState.tags, v2Total: 6, v2LimitText: '4', selectionCount: 2, displayCount: 2 }, {}, ['最多展示条数', '全选当前', '春夏系列']);
add('legacy-template-form','pages/templates/editor',{...templateDef.data,...nav,loading:false,v2:false,uiConfig,draft:{name:'旧版兼容模板',sections:{intro:{selected:true}},categories:[]}}, {}, ['编辑名片模板']);
add('owner-questionnaire-preview','pages/index/index',{...ownerState,selectedTab:'contact',contactEditing:true,contactTitle:'编辑联系问卷'},{'merchant-contact':{...contactState,mode:'editQuestions',previewOpen:true,previewQuestionsList:questions.map(question=>({...question,checkboxOptions:requireMini('./lib/questionnaire').checkboxOptions(question.options,[])})),previewValues:{}}},['合作需求','联系方式']);
add('07-long','pages/index/index',ownerState,{'home-manager':{loading:false,rows:home.moduleOrder.map(id=>({...moduleMeta(id,uiConfig),title:moduleMeta(id,uiConfig).title+'很长的模块名称用于验证文字不被开关挤没',enabled:true,locked:id==='hero'}))}},['很长的模块名称']);
add('06-P', 'pages/card/index', { ...publicState, mode: 'preview', selectedTab: 'company', canShare: true, previewName: '春夏精选名片' }, {}, ['编辑', '删除', '转发']);
// The four Pen annotation nodes are behavioral rules; map them to actual states.
add('note-groups-single', 'pages/card/index', { ...publicState, selectedTab: 'products', card: { ...card, publicGroups: [groups[0]], showTabs: false } }, {}, ['极简廓形外套']);
add('note-detail-favorite', 'pages/card/index', { ...publicState, detailKind: 'product', detail: products[0], detailTitle: products[0].name, photos: [media.m1], likes: { p0: true } }, {}, ['已收藏', '咨询这款']);
add('note-status-filter', 'pages/index/index', { ...ownerState, selectedTab: 'products' }, { 'merchant-catalog': { ...catalogState, statusFilter: true } }, ['展示中', '已归档']);
add('note-product-menu', 'pages/index/index', { ...ownerState, selectedTab: 'products' }, { 'merchant-catalog': { ...catalogState, productMenu: { id: 'p0', title: products[0].name, items: [{ id: 'edit', label: '编辑' }, { id: 'archive', label: '归档' }, { id: 'delete', label: '删除' }] } } }, ['归档', '删除']);
const modal = { id: 1, kind: 'modal', title: '保存修改', content: '用于核对原生默认样式与组件隔离。', showCancel: true, cancelText: '取消', confirmText: '保存', busy: false };
add('isolated-modal', 'components/ui-modal/index', { dialog: modal }, {}, ['保存修改', '取消']);
add('isolated-modal-busy', 'components/ui-modal/index', { dialog: { ...modal, busy: true } }, {}, ['保存修改']);
add('isolated-sheet', 'components/ui-sheet/index', { dialog: { ...modal, kind: 'sheet', title: '更新同步', items: [{index:0,label:'更新已发名片'},{index:1,label:'仅更新当前模板'}] } }, {}, ['更新已发名片']);
add('isolated-contact', 'components/contact-card/index', { cardView:contactCardView(contactView) }, {}, ['复制微信号']);
add('isolated-manager', 'components/home-manager/index', { loading:false,rows:home.moduleOrder.map(id=>({...moduleMeta(id,uiConfig),enabled:true,locked:id==='hero'})) }, {}, ['首页内容','品牌门面']);
add('isolated-cards', 'components/merchant-cards/index', { loading:false,items:[{id:'t1',name:'长名称验收模板',summary:'含6款',cover:media.m1.src}] }, {}, ['长名称验收模板','转发']);
for (const scene of scenes) scene.isolated = scene.id.startsWith('isolated-');

async function definition(path) {
  let result; const file = join(mini, path), module = { exports: {} };
  vm.runInNewContext(await readFile(file, 'utf8'), { require: createRequire(file), module, exports: module.exports, Page(value) { result = value; }, Component(value) { result = value; }, console, wx: {}, setTimeout, clearTimeout }, { filename: file });
  return Object.assign(result || {}, module.exports);
}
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
  const map = { 'merchant-contact': 'components/merchant-contact/index', 'merchant-catalog': 'components/merchant-catalog/index', 'merchant-cards': 'components/merchant-cards/index', 'merchant-notification': 'components/merchant-notification/index', 'home-manager': 'components/home-manager/index', 'home-view': 'components/home-view/index', 'showcase-view': 'components/showcase-view/index', 'contact-card': 'components/contact-card/index', 'ui-modal': 'components/ui-modal/index', 'ui-sheet': 'components/ui-sheet/index', 'ui-empty': 'components/ui-empty/index', 'media-uploads': 'components/media-uploads/index' };
  if (map[name]) {
    const override = { ...(node.attr || {}), ...(scene.components[name] || {}) };
    if (name === 'home-view') Object.assign(override, { view: owner.homeView || homeView, media: owner.homeMedia || media });
    if (name === 'contact-card') override.view = owner.contactCardView || scene.data.contactCardView;
    if (name === 'showcase-view') Object.assign(override,{ products: owner.albumProducts || products, groups: owner.card.publicGroups, showTabs: owner.card.showTabs, groupId: owner.publicGroupId, query: owner.query, limit: owner.limit, likes: owner.likes, showCode: owner.uiConfig.showcase.showCode });
    if (name === 'ui-modal') override.dialog = owner.uiDialog;
    if (name === 'ui-sheet') override.dialog = node.attr?.dialog || owner.productMenu || owner.uiDialog;
    if (name === 'media-uploads') override.jobs = owner.mediaJobs || owner.uploadJobs || [];
    if (name.startsWith('merchant-') || name === 'home-manager') override.uiConfig = uiConfig;
    const state = await instance(map[name], override, owner); used.add(map[name] + '.wxss');
    return `<div class="mapped-host" data-component="${name}">${await renderTree(context.$gwx(map[name] + '.wxml')(state, {}, {}), scene, width, state, used)}</div>`;
  }
  const tags = { view:'div',page:'div','root-portal':'div','scroll-view':'div',slot:'div',image:'img',text:'span',swiper:'div','swiper-item':'div' };
  const tag = tags[name] || name, attrs = { ...(node.attr || {}) }; let attributes = '', inline = [];
  if (name === 'scroll-view') inline.push(attrs.scrollX || attrs['scroll-x'] ? 'overflow-x:auto;overflow-y:hidden' : 'overflow-y:auto;overscroll-behavior:contain');
  if (name === 'swiper') attrs.class = (attrs.class || '') + ' mapped-swiper';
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
  const children = name === 'textarea' && attrs.value != null ? escape(attrs.value) : (await Promise.all((node.children || []).map(child => renderTree(child,scene,width,owner,used)))).join('');
  return ['img','input'].includes(tag) ? `<${tag}${attributes}>` : `<${tag}${attributes}>${children}</${tag}>`;
}
// These deliberately hostile defaults reproduce the defaults missed by Phase 3.
// Author source CSS must override them; the mapper never resets native buttons.
const nativeDefaults = 'button{display:block;width:184px;min-width:184px;margin:0 auto;padding:8px 24px;line-height:1.4;font-weight:700;background:#f8f8f8;border:1px solid #aaa;position:relative}button::after{content:"";position:absolute;inset:0;border:1px solid #aaa;border-radius:8px}';
const reset = 'html,body{margin:0;height:100%;overflow:hidden}*{box-sizing:border-box}::-webkit-scrollbar{width:0;height:0}div{display:block}input,textarea{font:inherit;border:0;outline:none;background:transparent;min-width:0;color:inherit}textarea{resize:none}img{display:inline-block}span{box-sizing:border-box}.mapped-swiper{display:flex;overflow:hidden}.mapped-swiper-item{width:100%;height:100%;flex:none}.mapped-swiper-item:not(:first-child){visibility:hidden}'+nativeDefaults;
const cache = new Map();
for (const width of [320,390,430]) for (const scene of scenes) {
  const used = new Set([scene.path + '.wxss']);
  const tree = context.$gwx(scene.path + '.wxml')(scene.data, {}, {});
  const body = await renderTree(tree,scene,width,scene.data,used);
  const css = rpx(await stylesheet('lib/ui-foundation.wxss')+(scene.isolated ? '' : await stylesheet('app.wxss')) + (await Promise.all([...used].map(stylesheet))).join('\n'),width);
  const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(scene.id)} WCC网页映射</title><style>${reset}${css}</style><body class="${scene.isolated?'mapped-host':'mini-page'}">${body}</body></html>`;
  cache.set(`${scene.id}-${width}`,page);
  if (width === 390) await writeFile(join(out,`${scene.id}-390.html`),page);
}
let browser, tab; const results = [], scrollChecks = [];
async function screenshot(path) { await tab.screenshot(path); }
const server = createServer(async (request,response) => {
  try {
    const url = new URL(request.url,'http://127.0.0.1');
    if (url.pathname === '/favicon.ico') { response.writeHead(204); return response.end(); }
    if (url.pathname === '/synthetic-media.svg') { response.setHeader('Content-Type','image/svg+xml'); return response.end('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#b4b9be"/><stop offset="1" stop-color="#e0e3e5"/></linearGradient></defs><rect width="900" height="1200" fill="url(#g)"/><text x="450" y="600" font-size="40" fill="#71717A" text-anchor="middle">SYNTHETIC MEDIA</text></svg>'); }
    if (url.pathname === '/synthetic-qr.png') { response.setHeader('Content-Type','image/png'); return response.end(await readFile(join(root,'tests/fixtures/v2/qr-source.png'))); }
    if (url.pathname.startsWith('/scene/')) { response.setHeader('Content-Type','text/html;charset=utf-8'); return response.end(cache.get(url.pathname.slice(7)) || 'missing scene'); }
    const file = resolve(mini,'.' + url.pathname); assert.ok(file.startsWith(resolve(mini) + sep));
    response.setHeader('Content-Type',file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.woff2') ? 'font/woff2' : 'image/png'); response.end(await readFile(file));
  } catch(error) { response.writeHead(500); response.end(String(error)); }
});
try {
  await new Promise((yes,no) => { server.once('error',no); server.listen(0,'127.0.0.1',yes); });
  browser = await launchHeadlessBrowser({ width:390,height:900 }); tab = await browser.newPage();
  for (const width of [320,390,430]) for (const scene of scenes) {
    await tab.setViewport(width,900); await tab.navigate(`http://127.0.0.1:${server.address().port}/scene/${scene.id}-${width}`); await tab.waitFor('Array.from(document.images).every(image=>image.complete)');
    await tab.evaluate(() => document.fonts.ready.then(() => new Promise(resolveFrame => requestAnimationFrame(() => requestAnimationFrame(resolveFrame)))));
    await new Promise(resolvePaint => setTimeout(resolvePaint,150));
    const observed = await tab.evaluate(() => {
      const visible = element => { const rect = element.getBoundingClientRect(), style = getComputedStyle(element); return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight && style.visibility !== 'hidden' && style.display !== 'none'; };
      const layers = [...document.querySelectorAll('[role="dialog"]')].filter(visible); const active = layers.at(-1) || document;
      const actionNodes=[...active.querySelectorAll('button,.ui-action')];
      const describe = node => ({id:node.id,class:node.className,rect:node.getBoundingClientRect().toJSON(),font:getComputedStyle(node).fontFamily,opacity:getComputedStyle(node).opacity,visibility:getComputedStyle(node).visibility,filter:getComputedStyle(node).filter});
      const inputStyle = node => {const s=getComputedStyle(node);return {...describe(node),height:s.height,lineHeight:s.lineHeight,paddingTop:s.paddingTop,paddingBottom:s.paddingBottom};};
      const serifLeaks=[...document.querySelectorAll('span,input,textarea,.ui-action')].filter(visible).filter(node=>!node.closest('.brand-serif') && /Cormorant|Songti|Noto Serif/i.test(getComputedStyle(node).fontFamily)).map(describe);
      const switches=[...document.querySelectorAll('.visibility,.toggle')].filter(visible).map(node=>({...describe(node),label:node.parentElement.querySelector('.module-name,.question-config-heading > span,.notification-copy')?describe(node.parentElement.querySelector('.module-name,.question-config-heading > span,.notification-copy')):null}));
      return { text: document.body.innerText, overflow: document.documentElement.scrollWidth > innerWidth + 1, darkButtons: actionNodes.filter(visible).filter(button=>button.getAttribute('aria-disabled')!=='true' && !button.disabled && button.innerText.trim() && getComputedStyle(button).backgroundColor === 'rgb(24, 24, 27)').map(button=>button.innerText), missingImages: [...document.images].filter(image=>!image.naturalWidth).map(image=>image.getAttribute('src')), title: document.querySelector('.topbar-title')?.textContent, rootScrollHeight: document.documentElement.scrollHeight, inputCount: document.querySelectorAll('input,textarea').length, bodyWidth: document.body.getBoundingClientRect().width,
        serifLeaks,switches,inputStyles:[...document.querySelectorAll('input')].filter(visible).map(inputStyle),
        nativeButtons:[...document.querySelectorAll('button')].filter(visible).map(node=>{const s=getComputedStyle(node);return {...describe(node),openType:node.getAttribute('open-type'),minWidth:s.minWidth,marginLeft:s.marginLeft,marginRight:s.marginRight,afterBorder:getComputedStyle(node,'::after').borderWidth};}),
        backArrows:[...document.querySelectorAll('.back,.editor-back,.product-back,.template-back,.crop-back')].filter(visible).map(node=>({ ...describe(node),image:node.querySelector('img')?describe(node.querySelector('img')):null })),
        mediaGrid:document.querySelector('.media-grid')?{grid:describe(document.querySelector('.media-grid')),first:document.querySelector('.media-grid > .media-tile')?describe(document.querySelector('.media-grid > .media-tile')):null}:null,
        rowWidths:[...document.querySelectorAll('.settings-row,.unlock-choice,.catalog-name,.catalog-menu,.preview-pill,.catalog-new')].filter(visible).map(describe),
        statusOptions:[...document.querySelectorAll('.status-option')].filter(visible).map(describe),
        segmentActions:[...document.querySelectorAll('.template-card .template-footer > .ui-action,.v2-preview-capsule > .ui-action')].filter(visible).map(node=>({...describe(node),parent:describe(node.parentElement)})),
        editChevrons:[...document.querySelectorAll('.module-row .edit-chevron')].filter(visible).map(node=>({image:node.querySelector('img')?describe(node.querySelector('img')):null,row:describe(node.closest('.module-row'))})),
        horizontalOutliers: [...document.querySelectorAll('button,.ui-action,input,textarea')].filter(visible).filter(node=>{const r=node.getBoundingClientRect();return r.left < -2 || r.right > innerWidth + 2;}).map(node=>({tag:node.tagName,id:node.id,class:node.className,left:node.getBoundingClientRect().left,right:node.getBoundingClientRect().right})) };
    });
    observed.header = await tab.evaluate(() => { const element = document.querySelector('.topbar-title'); if (!element) return null; const rect = element.getBoundingClientRect(); const style = getComputedStyle(element); const hit = document.elementFromPoint(rect.x + rect.width/2, rect.y + rect.height/2); return { rect:rect.toJSON(),color:style.color,visibility:style.visibility,display:style.display,hit:hit?.className }; });
    const issues = [];
    if (observed.overflow) issues.push('horizontal document overflow');
    if (observed.missingImages.length) issues.push('missing image');
    if (observed.darkButtons.length > 1) issues.push('multiple visible solid-black primary buttons');
    if (observed.serifLeaks.length) issues.push('serif font leaked to regular UI');
    for(const input of observed.inputStyles) if(parseFloat(input.paddingTop)!==0 || parseFloat(input.paddingBottom)!==0 || Math.abs(parseFloat(input.height)-parseFloat(input.lineHeight))>2.5) issues.push('input vertical alignment: '+input.id+' '+input.class);
    for(const control of observed.switches) if(Math.abs(control.rect.width-88*width/750)>1 || Math.abs(control.rect.height-48*width/750)>1) issues.push('switch dimension: '+control.class);
    for(const control of observed.switches) if(control.label && control.label.rect.width<36) issues.push('switch squeezed label: '+control.class);
    for(const native of observed.nativeButtons) if(native.openType!=='share' || native.minWidth!=='0px' || native.marginLeft!=='0px' || native.marginRight!=='0px' || parseFloat(native.afterBorder)!==0) issues.push('native button defaults remained: '+native.id);
    for(const arrow of observed.backArrows) if(arrow.id!=='preview-exit' && (!arrow.image || arrow.image.rect.width<12 || arrow.image.rect.height<12 || Number(arrow.image.opacity)===0 || arrow.image.visibility==='hidden' || /opacity\(0(?:\)|%)/.test(arrow.image.filter)))issues.push('back arrow missing/invisible: '+arrow.class);
    for(const row of observed.rowWidths){if(/settings-row|unlock-choice/.test(row.class)&&row.rect.width<width*.65)issues.push('full row unexpectedly narrow: '+row.class);if(/catalog-name/.test(row.class)&&row.rect.width<40)issues.push('catalog name squeezed');if(/catalog-menu/.test(row.class)&&row.rect.width>64*width/750)issues.push('catalog menu unexpectedly wide');}
    for(const option of observed.statusOptions)if(option.rect.height<80*width/750-1)issues.push('status option lost explicit touch height');
    for(const action of observed.segmentActions)if(action.rect.height<action.parent.rect.height-2)issues.push('segmented footer/capsule action does not fill parent height: '+action.class);
    for(const arrow of observed.editChevrons)if(!arrow.image||Math.abs(arrow.image.rect.top+arrow.image.rect.height/2-arrow.row.rect.top-arrow.row.rect.height/2)>1)issues.push('home edit chevron is not vertically centered');
    if(scene.id==='08-A' && observed.mediaGrid?.first && Math.abs(observed.mediaGrid.grid.rect.left-observed.mediaGrid.first.rect.left)>1)issues.push('hero upload grid is not left aligned');
    for (const expected of scene.expected) if (!observed.text.includes(expected)) issues.push('missing text: ' + expected);
    await screenshot(join(out,`${scene.id}-${width}.png`));
    results.push({ id:scene.id,width,issues,...observed });
    if (scene.id === '01') for (const section of ['business','featured','cooperation']) {
      await tab.evaluate(`(()=>{const scroller=document.querySelector('.content'),section=document.querySelector('.home-${section}');scroller.scrollTop += section.getBoundingClientRect().top-scroller.getBoundingClientRect().top;return new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));})()`);
      await new Promise(resolvePaint => setTimeout(resolvePaint,150));
      const check = await tab.evaluate(`(()=>{const e=document.querySelector('.home-${section}'),r=e.getBoundingClientRect();return {text:e.innerText,top:r.top,bottom:r.bottom,width:r.width};})()`);
      assert.ok(check.top >= 60 && check.top < 820,'scrolled home section must be in viewport');
      if (section === 'cooperation') assert.equal(await tab.evaluate(() => getComputedStyle(document.querySelector('.home-factory .section-title')).color),'rgb(255, 255, 255)','factory title must contrast with its dark media area');
      await screenshot(join(out,`01-${section}-${width}.png`)); scrollChecks.push({viewportWidth:width,section,...check});
    }
  }
  const compileReport = JSON.parse(await readFile(join(root,'tests/evidence/v2-phase3-style-fix/compile/checks.json'),'utf8'));
  const changedDuringRun = [];
  for (const [path,digest] of Object.entries(compileReport.sourceDigests)) if (createHash('sha256').update(await readFile(join(mini,path))).digest('hex') !== digest) changedDuringRun.push(path);
  const report = { passed: results.every(row=>row.issues.length===0) && tab.exceptions.length===0 && changedDuringRun.length===0, createdAt:new Date().toISOString(), compileCreatedAt:compileReport.createdAt, changedDuringRun, scenes:scenes.length,widths:[320,390,430],screenshots:results.length+scrollChecks.length,scrollChecks,nativeDefaults,method:'official WCC trees + source WXSS; adversarial WeChat v2 button defaults and isolated component scopes; synthetic fixtures/new headless profile, not native WeChat',exceptions:tab.exceptions,results };
  await writeFile(join(out,'results.json'),JSON.stringify(report,null,2));
  await writeFile(join(out,'index.html'), '<!doctype html><meta charset="utf-8"><title>阶段3样式修复映射</title><style>body{font:14px sans-serif;background:#f5f6f8}figure{display:inline-block;width:390px;vertical-align:top}img{width:100%;border:1px solid #e5e7eb}</style>'+scenes.map(scene=>`<figure><figcaption>${escape(scene.id)}</figcaption><img src="${scene.id}-390.png"></figure>`).join(''));
  console.log(JSON.stringify({ passed:report.passed,scenes:report.scenes,screenshots:report.screenshots,changedDuringRun,exceptions:report.exceptions,issues:results.filter(row=>row.issues.length).map(({id,width,issues,darkButtons,horizontalOutliers})=>({id,width,issues,darkButtons,horizontalOutliers})) },null,2));
  if (!report.passed) process.exitCode = 1;
} finally { if(browser) await browser.close(); await new Promise(resolveClose=>server.close(resolveClose)); }
