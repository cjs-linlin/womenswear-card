// Official WCC node trees + repository WXSS, in a new isolated headless profile.
// Synthetic data/media, with adversarial WeChat v2 native button defaults.
// These are web mappings, NOT native WeChat screenshots.
import '../../../scripts/check-mini-nine-fixes.mjs';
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
const mini = join(root, 'src/miniprogram'), out = join(root, 'tests/evidence/v2-phase3-nine-fixes/visual');
await mkdir(out, { recursive: true });
const context = { window: { __webview_engine_version__: 0.02 }, console };
vm.createContext(context); vm.runInContext(await readFile(join(root, '.tmp/v2-phase3-nine-fixes/build/wxml.js'), 'utf8'), context);
const requireMini = createRequire(join(mini, 'app.js'));
const { makeHomeView, moduleMeta, moduleDraft } = requireMini('./lib/home-model');
const { resolveUiConfigV2, navigationTabsV2 } = requireMini('./lib/ui-config');
const { iconSource } = requireMini('./lib/icons');
const { contactCardView } = await definition('components/contact-card/index.js');
const uiConfig = resolveUiConfigV2('enterprise', {});
// Realistic WeChat metric tuple: status44, capsule top48/h32 => center64,
// navigation content height40. Its center must be shared by title and arrow.
const nav = { statusBarHeight: 44, navigationHeight: 40, navigationPadding: 115 };
const widths = [320, 390, 420, 430];
const media = Object.fromEntries(Array.from({ length: 9 }, (_, index) => ['m' + index, { id: 'm' + index, kind: 'image', src: '/synthetic-media.svg?i=' + index }]));
media.m5 = { ...media.m5, kind: 'video', posterSrc: '/synthetic-media.svg?i=5' };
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
const questions = [{ id: 'businessType', title: '来访目的', type: 'select', required: false, visible: true, options: ['选款合作', '来样定制', '其他'], placeholder: '请选择' }, { id: 'customerName', title: '客户称呼', type: 'text', required: false, visible: true, placeholder: '怎么称呼您', options: [] }, { id: 'contact', title: '联系方式', type: 'text', required: true, visible: true, placeholder: '电话或微信号', options: [] }, { id: 'company', title: '公司 / 店铺名', type: 'text', required: false, visible: true, placeholder: '公司或店铺名称', options: [] }, { id: 'requirement', title: '留言内容', type: 'textarea', required: false, visible: true, placeholder: '您希望了解的内容', options: [] }, { id: 'quantity', title: '补充信息', type: 'text', required: false, visible: true, placeholder: '补充说明', options: [] }];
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
const filterOwner={...catalogDef.methods,data:{...catalogState},setData(value){Object.assign(this.data,value);}};
filterOwner.openStatusFilter();
add('note-status-filter', 'pages/index/index', { ...ownerState, selectedTab: 'products' }, { 'merchant-catalog': filterOwner.data }, ['展示中', '已归档']);
const menuOwner={...catalogDef.methods,data:{...catalogState},setData(value){Object.assign(this.data,value);}};
menuOwner.openProductMenu({currentTarget:{dataset:{id:'p0'}}});
add('note-product-menu', 'pages/index/index', { ...ownerState, selectedTab: 'products' }, { 'merchant-catalog': { ...catalogState, productMenu: menuOwner.data.productMenu } }, ['归档', '删除']);
const modal = { id: 1, kind: 'modal', title: '保存修改', content: '用于核对原生默认样式与组件隔离。', showCancel: true, cancelText: '取消', confirmText: '保存', busy: false };
add('isolated-modal', 'components/ui-modal/index', { dialog: modal }, {}, ['保存修改', '取消']);
add('isolated-modal-busy', 'components/ui-modal/index', { dialog: { ...modal, busy: true } }, {}, ['保存修改']);
add('isolated-sheet', 'components/ui-sheet/index', { dialog: { ...modal, kind: 'sheet', title: '更新同步', items: [{index:0,label:'更新已发名片'},{index:1,label:'仅更新当前模板'}] } }, {}, ['更新已发名片']);
add('isolated-contact', 'components/contact-card/index', { cardView:contactCardView(contactView) }, {}, ['复制微信号']);
add('isolated-manager', 'components/home-manager/index', { loading:false,rows:home.moduleOrder.map(id=>({...moduleMeta(id,uiConfig),enabled:true,locked:id==='hero'})) }, {}, ['首页内容','品牌门面']);
add('isolated-cards', 'components/merchant-cards/index', { loading:false,items:[{id:'t1',name:'长名称验收模板',summary:'含6款',cover:media.m1.src}] }, {}, ['长名称验收模板','转发']);
add('06-empty', 'pages/index/index', { ...ownerState, selectedTab: 'cards' }, { 'merchant-cards': { loading: false, items: [] } }, ['还没有名片模板']);
add('04-empty', 'pages/index/index', { ...ownerState, selectedTab: 'products' }, { 'merchant-catalog': { ...catalogState, products: [], total: 0 } }, ['暂无款式']);
add('02-empty', 'pages/card/index', { ...publicState, selectedTab: 'products', products: [], albumProducts: [], card: { ...card, products: [], productCount: 0, publicGroups: [], showTabs: false } }, {}, ['暂无款式']);
const factoryScene = scenes.find(scene => scene.id === '08-E');
add('08-E-upload-error', factoryScene.path, { ...factoryScene.data, draft: { ...factoryScene.data.draft, mediaIds: [] }, mediaTiles: [], error: '', queueFailed: true,
  uploadJobs: [{ id: 'failed-upload', kind: 'image', state: 'failed', busy: false, src: '/synthetic-media.svg', label: '文件实际格式与声明不一致', error: '文件实际格式与声明不一致' }] }, {}, ['文件实际格式与声明不一致']);
const cooperationScene = scenes.find(scene => scene.id === '08-F');
const longDescription = '此处保留完整合作要求与全部原始文字。'.repeat(45);
add('08-F-long', cooperationScene.path, { ...cooperationScene.data, rows: [{ id: 'long-cooperation', title: '合作说明', description: longDescription }], draft: { ...cooperationScene.data.draft, items: [{ id: 'long-cooperation', title: '合作说明', description: longDescription }] } }, {}, ['编辑合作须知']);
const heroScene = scenes.find(scene => scene.id === '08-A');
add('08-A-capsule-gap8', heroScene.path, { ...heroScene.data, statusBarHeight: 20, navigationHeight: 48, navigationPadding: 115 }, {}, ['编辑品牌门面']);
const businessScene = scenes.find(scene => scene.id === '08-B');
add('09-B', businessScene.path, { ...businessScene.data, iconPickerOpen: true, iconPickerKey: 'pen-tool' }, {}, ['选择业务图标', '确认选择']);
add('isolated-icon-picker', 'components/business-icon-picker/index', { open: true, selectedKey: 'factory', draftKey: 'factory', icons: requireMini('./lib/icons').businessIcons }, {}, ['选择业务图标', '确认选择']);
add('isolated-picker-empty', 'components/business-icon-picker/index', { open: true, query: '不存在的合成图标', selectedKey: '', draftKey: '', icons: [] }, {}, ['没有找到对应图标']);
const cropDef = await definition('pages/media/crop.js');
add('crop-navigation', 'pages/media/crop', { ...cropDef.data, ...nav, ready: true, src: '/synthetic-media.svg', frame: { width: 240, height: 320, displayWidth: 240, displayHeight: 320, x: 0, y: 0 } }, {}, ['裁剪展示图', '完成裁剪']);
for(const count of [1,2,3,5,6]){
  const entries=Array.from({length:count},(_,index)=>({...home.modules.business.items[index%4],id:'business-'+index,title:['原创设计','来样定制','柔性生产','品质交付','面料开发','工艺支持'][index]}));
  add('01-business-'+count,'pages/card/index',{...publicState,homeView:makeHomeView({...home,moduleOrder:['business'],modules:{business:{enabled:true,items:entries}}},company,uiConfig)}, {}, ['主营业务']);
}
const notificationPage={...ownerState,selectedTab:'contact',contactEditing:true,contactTitle:'留言通知'};
add('05-B-unbound','pages/index/index',notificationPage,{'merchant-contact':{...contactState,mode:'notification'},'merchant-notification':{config:{mode:'none',enabled:false,groupName:'',delivery:{}},canBind:true,busy:'',stage:'unbound',statusLabel:'未绑定'}},['绑定接收群']);
add('05-B-readonly','pages/index/index',notificationPage,{'merchant-contact':{...contactState,mode:'notification'},'merchant-notification':{config:{mode:'wecom',enabled:false,groupName:'合成接收群',delivery:{}},canBind:false,busy:'',stage:'ready',statusLabel:'通知已关闭'}},['当前仅可查看。']);
const templateScene=scenes.find(scene=>scene.id==='06-A');
add('06-A-single-group',templateScene.path,{...templateScene.data,draft:{...templateScene.data.draft,name:'',displayLimit:null},v2Groups:[{...groups[0],name:'未分组',count:1}],v2LimitText:''}, {}, ['最多展示条数']);
add('05-A-tags','pages/index/index',{...ownerState,selectedTab:'contact',contactEditing:true,contactTitle:'编辑联系问卷'},{'merchant-contact':{...contactState,mode:'editQuestions',purposeTagsOpen:true,tagOptions:['选款合作','来样定制','品牌联名','其他'],tagDraft:'',tagError:''}},['编辑标签','添加','完成']);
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
    return `<div class="mapped-host" data-component="${name}">${await renderTree(context.$gwx(map[name] + '.wxml')(state, {}, {}), scene, width, state, used)}</div>`;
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
const cache = new Map();
for (const width of widths) for (const scene of scenes) {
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
  for (const width of widths) for (const scene of scenes) {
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
        backArrows:[...document.querySelectorAll('.back,.editor-back,.product-back,.template-back,.crop-back')].filter(visible).map(node=>({ ...describe(node),image:node.querySelector('img,.crop-back-mark')?describe(node.querySelector('img,.crop-back-mark')):null })),
        mediaGrid:document.querySelector('.media-grid')?{grid:describe(document.querySelector('.media-grid')),first:document.querySelector('.media-grid > .media-tile')?describe(document.querySelector('.media-grid > .media-tile')):null}:null,
        rowWidths:[...document.querySelectorAll('.settings-row,.unlock-choice,.catalog-name,.catalog-menu,.preview-pill,.catalog-new')].filter(visible).map(describe),
        statusOptions:[...document.querySelectorAll('.status-option')].filter(visible).map(describe),
        segmentActions:[...document.querySelectorAll('.template-card .template-footer > .ui-action,.v2-preview-capsule > .ui-action')].filter(visible).map(node=>({...describe(node),parent:describe(node.parentElement)})),
        editChevrons:[...document.querySelectorAll('.module-row .edit-chevron')].filter(visible).map(node=>({image:node.querySelector('img')?describe(node.querySelector('img')):null,row:describe(node.closest('.module-row'))})),
        horizontalOutliers: [...document.querySelectorAll('button,.ui-action,input,textarea')].filter(visible).filter(node=>{const r=node.getBoundingClientRect();return r.left < -2 || r.right > innerWidth + 2;}).map(node=>({tag:node.tagName,id:node.id,class:node.className,left:node.getBoundingClientRect().left,right:node.getBoundingClientRect().right})) };
    });
    observed.header = await tab.evaluate(() => { const element = document.querySelector('.topbar-title'); if (!element) return null; const rect = element.getBoundingClientRect(); const style = getComputedStyle(element); const hit = document.elementFromPoint(rect.x + rect.width/2, rect.y + rect.height/2); return { text:element.textContent,class:element.className,clientWidth:element.clientWidth,scrollWidth:element.scrollWidth,rect:rect.toJSON(),fontSize:style.fontSize,letterSpacing:style.letterSpacing,color:style.color,visibility:style.visibility,display:style.display,hit:hit?.className }; });
    observed.calibration = await tab.evaluate(() => {
      const rect = element => element?.getBoundingClientRect().toJSON();
      const view = element => { if(!element)return null;const s=getComputedStyle(element);return {class:element.className,rect:rect(element),fontSize:s.fontSize,lineHeight:s.lineHeight,letterSpacing:s.letterSpacing,textAlign:s.textAlign,display:s.display,visibility:s.visibility,flexDirection:s.flexDirection,paddingTop:s.paddingTop,paddingBottom:s.paddingBottom,background:s.backgroundColor}; };
      const home=document.querySelector('.home-view');
      const title=document.querySelector('.editor-nav > span,.topbar-title,.crop-header > span');
      const back=[...document.querySelectorAll('.editor-back,.back,.crop-back')].find(element=>element.id!=='preview-exit'&&element.getBoundingClientRect().width>0);
      const grid=document.querySelector('.home-categories .category-grid,.home-categories .category-strip');
      const sections=[...document.querySelectorAll('.home-view .home-section')].map(section=>({section:view(section),heading:view(section.querySelector('.section-heading')),title:view(section.querySelector('.section-title')),english:view(section.querySelector('.section-en'))}));
      const cooperation=document.querySelector('.home-cooperation');const factory=document.querySelector('.home-factory');const featured=document.querySelector('.home-featured');
      return {
        sections, home:view(home), categoryGrid:grid?{...view(grid),columns:getComputedStyle(grid).gridTemplateColumns,cards:[...grid.querySelectorAll('.category-card')].map(view)}:null,
        featured:featured?{section:view(featured),swiper:view(featured.querySelector('.featured-swiper')),cards:[...featured.querySelectorAll('.featured-card')].map(card=>({...view(card),image:view(card.querySelector('img'))})),dots:view(featured.querySelector('.featured-dots')),title:view(featured.querySelector('.featured-title')),button:view(featured.querySelector('.outline-button'))}:null,
        factory:factory?{section:view(factory),shade:{...view(factory.querySelector('.factory-shade')),image:getComputedStyle(factory.querySelector('.factory-shade')).backgroundImage},play:view(factory.querySelector('.factory-play')),title:view(factory.querySelector('.section-title')),description:view(factory.querySelector('.factory-copy > span + span'))}:null,
        cooperation:cooperation?{section:view(cooperation),rows:[...cooperation.querySelectorAll('.cooperation-row')].map(row=>({row:view(row),label:view(row.querySelector('.cooperation-label')),value:view(row.querySelector('.cooperation-value'))})),link:view(cooperation.querySelector('.outline-button'))}:null,
        navigation:{title:view(title),back:view(back),image:view(back?.querySelector('img,.crop-back-mark')),bar:view(title?.closest('.editor-nav,.topbar,.crop-header'))},
        cooperationFields:[...document.querySelectorAll('.cooperation-fields')].map(row=>({row:view(row),controls:[...row.querySelectorAll('input,textarea')].map(element=>({...view(element),value:element.value,scrollHeight:element.scrollHeight}))})),
        factoryErrorCount:document.body.innerText.split('文件实际格式与声明不一致').length-1,
        counters:[...document.querySelectorAll('.field-note,.media-count,.character-count')].map(view),
        emptyComponents:document.querySelectorAll('[data-component="ui-empty"]').length,
        nonLucideEmptyImages:[...document.querySelectorAll('.ui-empty img,.list-empty img,.company-center-art')].map(image=>image.getAttribute('src')).filter(src=>!src?.startsWith('/assets/lucide/')),
        iconPicker:document.querySelector('.icon-grid')?{grid:{...view(document.querySelector('.icon-grid')),columns:getComputedStyle(document.querySelector('.icon-grid')).gridTemplateColumns},options:[...document.querySelectorAll('.icon-option')].map(option=>({option:view(option),image:view(option.querySelector('img')),label:view(option.querySelector('span')),labelText:option.innerText,key:option.getAttribute('data-key'),selected:option.getAttribute('aria-checked')}))}:null,
        nine:{
          business:document.querySelector('.business-grid')?{grid:{...view(document.querySelector('.business-grid')),columns:getComputedStyle(document.querySelector('.business-grid')).gridTemplateColumns,justifyContent:getComputedStyle(document.querySelector('.business-grid')).justifyContent},cells:[...document.querySelectorAll('.business-cell')].map(view)}:null,
          removedHomeElements:document.querySelectorAll('.hero-search,.home-categories .catalog-link').length,
          questionConfig:[...document.querySelectorAll('.question-config-heading')].map(node=>node.innerText),guestQuestions:[...document.querySelectorAll('.guest-question-label')].map(node=>node.innerText),
          tagModal:document.querySelector('.tag-modal')?{modal:view(document.querySelector('.tag-modal')),pills:[...document.querySelectorAll('.tag-pill')].map(view),textareas:document.querySelectorAll('.tag-modal textarea').length,input:view(document.querySelector('.tag-modal input'))}:null,
          filterLabels:[...document.querySelectorAll('.taxonomy-sheet .filter-label')].map(node=>({text:node.innerText,...view(node)})),filterInputs:[...document.querySelectorAll('.taxonomy-sheet input')].map(view),
          notificationMessages:[...document.querySelectorAll('.notification-message')].map(node=>({text:node.innerText,...view(node),paddingLeft:getComputedStyle(node).paddingLeft,parent:view(node.parentElement)})),
          menuOptions:[...document.querySelectorAll('.ui-sheet-option')].map(node=>({text:node.innerText,...view(node),color:getComputedStyle(node).color,border:getComputedStyle(node).borderWidth})),menuCancel:document.querySelector('.ui-sheet-cancel')?{...view(document.querySelector('.ui-sheet-cancel')),borderTopWidth:getComputedStyle(document.querySelector('.ui-sheet-cancel')).borderTopWidth,borderTopColor:getComputedStyle(document.querySelector('.ui-sheet-cancel')).borderTopColor}:null,
          lock:view(document.querySelector('.locked-slot')),switches:[...document.querySelectorAll('.module-row .visibility')].map(view),
        },
      };
    });
    const issues = [];
    if(observed.header?.text.includes('DAYOU')&&observed.header.scrollWidth>observed.header.clientWidth+1)issues.push('DAYOU heading is clipped despite complete textContent');
    if (observed.overflow) issues.push('horizontal document overflow');
    if (observed.missingImages.length) issues.push('missing image');
    if (observed.darkButtons.length > 1) issues.push('multiple visible solid-black primary buttons');
    if (observed.serifLeaks.length) issues.push('serif font leaked to regular UI');
    for(const input of observed.inputStyles) if(parseFloat(input.paddingTop)!==0 || parseFloat(input.paddingBottom)!==0 || Math.abs(parseFloat(input.height)-parseFloat(input.lineHeight))>2.5) issues.push('input vertical alignment: '+input.id+' '+input.class);
    for(const control of observed.switches) if(Math.abs(control.rect.width-88*width/750)>1 || Math.abs(control.rect.height-48*width/750)>1) issues.push('switch dimension: '+control.class);
    for(const control of observed.switches) if(control.label && control.label.rect.width<36) issues.push('switch squeezed label: '+control.class);
    for(const native of observed.nativeButtons) if(native.openType!=='share' || native.minWidth!=='0px' || native.marginLeft!=='0px' || native.marginRight!=='0px' || parseFloat(native.afterBorder)!==0) issues.push('native button defaults remained: '+native.id);
    for(const arrow of observed.backArrows) if(arrow.id!=='preview-exit' && (!arrow.image || arrow.image.rect.width<(arrow.id==='crop-back'?8:12) || arrow.image.rect.height<(arrow.id==='crop-back'?8:12) || Number(arrow.image.opacity)===0 || arrow.image.visibility==='hidden' || /opacity\(0(?:\)|%)/.test(arrow.image.filter)))issues.push('back arrow missing/invisible: '+arrow.class);
    for(const row of observed.rowWidths){if(/settings-row|unlock-choice/.test(row.class)&&row.rect.width<width*.65)issues.push('full row unexpectedly narrow: '+row.class);if(/catalog-name/.test(row.class)&&row.rect.width<40)issues.push('catalog name squeezed');if(/catalog-menu/.test(row.class)&&row.rect.width>64*width/750)issues.push('catalog menu unexpectedly wide');}
    for(const option of observed.statusOptions)if(option.rect.height<80*width/750-1)issues.push('status option lost explicit touch height');
    for(const action of observed.segmentActions)if(action.rect.height<action.parent.rect.height-2)issues.push('segmented footer/capsule action does not fill parent height: '+action.class);
    for(const arrow of observed.editChevrons)if(!arrow.image||Math.abs(arrow.image.rect.top+arrow.image.rect.height/2-arrow.row.rect.top-arrow.row.rect.height/2)>1)issues.push('home edit chevron is not vertically centered');
    if(scene.id==='08-A' && observed.mediaGrid?.first && Math.abs(observed.mediaGrid.grid.rect.left-observed.mediaGrid.first.rect.left)>1)issues.push('hero upload grid is not left aligned');
    const close=(value,expected,tolerance=1.2)=>Math.abs(value-expected)<=tolerance;
    const scale=width/420, geometry=observed.calibration;
    for(const section of geometry.sections) {
      if(!section.heading||!section.title)continue;
      if(section.heading.display==='flex'&&section.heading.flexDirection!=='column')issues.push('bilingual heading must stack vertically');
      if(!close(section.title.rect.left+section.title.rect.width/2,section.section.rect.left+section.section.rect.width/2))issues.push('Chinese module heading not centered');
      if(section.english&&!close(section.english.rect.left+section.english.rect.width/2,section.section.rect.left+section.section.rect.width/2))issues.push('English subtitle not centered');
      if(!/home-cooperation/.test(section.section.class)) {
        if(!close(section.title.rect.height,35*scale)||!close(parseFloat(section.title.fontSize),24*scale))issues.push('Chinese module title differs from Pen24/35');
        if(section.english&&(!close(section.english.rect.top-section.title.rect.top,46*scale)||!close(parseFloat(section.english.fontSize),10*scale)||!close(parseFloat(section.english.letterSpacing),1.5*scale)))issues.push('English subtitle spacing differs from Pen46/10/1.5');
      }
    }
    if(geometry.categoryGrid?.cards.length>=2){const [left,right]=geometry.categoryGrid.cards;
      if(geometry.categoryGrid.display!=='grid'||geometry.categoryGrid.columns.split(' ').length!==2)issues.push('categories require two grid columns');
      if(!close(left.rect.left,20*scale)||!close(width-right.rect.right,20*scale)||!close(left.rect.width,right.rect.width)||!close(left.rect.top,right.rect.top))issues.push('category outer margins/columns not symmetric');
    }
    if(geometry.featured?.cards.length){const featured=geometry.featured;const card=featured.cards.find(card=>!card.class.includes('is-side'))||featured.cards[0];const center=card.image||card;
      if(!close(center.rect.left,54*scale)||!close(center.rect.width,312*scale)||!close(center.rect.height,416*scale))issues.push('featured main card differs from Pen centered312x416/left54');
      const sides=featured.cards.filter(card=>card.class.includes('is-side')&&card.visibility!=='hidden'&&card.rect.right>0&&card.rect.left<width);
      if(sides.length!==2||sides.some(card=>!close(card.rect.height,388*scale)))issues.push('featured neighbor peeks differ from Pen388px height');
      if(sides.length===2&&(!close(center.rect.left-sides[0].rect.right,12*scale)||!close(sides[1].rect.left-center.rect.right,12*scale)))issues.push('featured neighbor gaps differ from Pen12px');
    }
    if(geometry.factory){const factory=geometry.factory;
      if(!close(factory.section.rect.width,width)||!close(factory.section.rect.height,315*scale))issues.push('public factory cover must remain420x315');
      const shadeAlphas=[...String(factory.shade?.image).matchAll(/rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/g)].map(match=>Number(match[1]));
      if(!factory.shade?.image.includes('gradient')||!shadeAlphas.length||Math.max(...shadeAlphas)>.5)issues.push('factory needs a quieter bottom gradient, not the previous full opaque shade');
      if(!factory.play||!close(factory.play.rect.left,192*scale)||!close(factory.play.rect.top-factory.section.rect.top,119*scale)||!close(factory.play.rect.width,36*scale)||!close(factory.play.rect.height,36*scale))issues.push('factory play icon differs from Pen36/x192/y119');
      if(factory.title&&(factory.title.textAlign!=='left'||parseFloat(factory.title.letterSpacing)>0))issues.push('factory title must preserve Pen default left alignment and normal tracking');
      if(factory.description?.textAlign!=='left')issues.push('factory description must preserve Pen default left alignment');
      if(factory.title&&(parseFloat(factory.title.fontSize)>20*scale+1||factory.title.rect.top-factory.section.rect.top<150*scale))issues.push('factory title must be smaller and stay in lower-left area');
      if(factory.description&&(parseFloat(factory.description.fontSize)>11*scale+1||factory.description.rect.bottom>factory.section.rect.bottom-10*scale))issues.push('factory description must be quiet and stay inside cover');
    }
    if(geometry.cooperation){const cooperation=geometry.cooperation;
      const heading=geometry.sections.find(section=>section.section.class.includes('home-cooperation'));
      if(heading?.title&&(heading.title.rect.top-cooperation.section.rect.top>42*scale+1||!close(parseFloat(heading.title.fontSize),20*scale)))issues.push('cooperation title must retain its type scale without expanding vertical whitespace');
      for(const item of cooperation.rows){if(!close(item.label.rect.left,26*scale)||!close(item.label.rect.width,104*scale)||item.value.textAlign!=='right'||!close(item.value.rect.right,width-26*scale))issues.push('cooperation label/value columns differ from Pen');}
      for(let i=1;i<cooperation.rows.length;i++){const step=cooperation.rows[i].label.rect.top-cooperation.rows[i-1].label.rect.top;if(step<49*scale-1||step>54*scale+1)issues.push('cooperation rows must retain the tightened approximately50px rhythm');}
    }
    if(geometry.navigation.back&&geometry.navigation.title){const expected=scene.id==='08-A-capsule-gap8'?44:64;
      for(const node of [geometry.navigation.title,geometry.navigation.image||geometry.navigation.back])if(!close(node.rect.top+node.rect.height/2,expected))issues.push('secondary navigation title/arrow not on real capsule center');
    }
    for(const row of geometry.cooperationFields){const [first,second]=row.controls;if(first&&second){if(!close(first.rect.top,second.rect.top)||scene.id!=='08-F-long'&&!close(first.rect.height,second.rect.height)||parseFloat(first.paddingTop)!==parseFloat(second.paddingTop)||parseFloat(first.paddingBottom)!==parseFloat(second.paddingBottom))issues.push('08-F item/content controls not aligned');if(scene.id==='08-F-long'&&second.value!==longDescription)issues.push('08-F long content was truncated');}}
    if(scene.id==='08-E-upload-error'&&geometry.factoryErrorCount!==1)issues.push('factory upload error must render exactly once');
    if(scene.id.startsWith('08-'))for(const count of geometry.counters)if(count.rect.right>width-12*scale||count.rect.left<12*scale)issues.push('factory/editor counters overflow inner screen');
    if(/^(06-empty|04-empty|02-empty|isolated-picker-empty)$/.test(scene.id)&&geometry.emptyComponents<1)issues.push('empty state must use shared ui-empty');
    if(geometry.nonLucideEmptyImages.length)issues.push('non-Lucide empty-state illustration remained');
    if(/^(09-B|isolated-icon-picker)$/.test(scene.id)){
      const picker=geometry.iconPicker;
      if(!picker||picker.grid.display!=='grid'||picker.grid.columns.split(' ').length!==4)issues.push('business icon picker must have four grid columns');
      if(picker?.options.length!==20)issues.push('business icon picker lost built-in options');
      for(const option of picker?.options||[])if(!option.image||option.image.rect.width<16||option.image.rect.height<16||!option.labelText.trim()||!option.label||option.label.rect.top<option.image.rect.bottom-1||option.label.textAlign!=='center')issues.push('business icon grid needs visible icon above centered Chinese label');
      if(picker?.options.filter(option=>option.selected==='true').length!==1)issues.push('business icon picker must highlight current selection');
    }
    const nine=geometry.nine;
    if(nine.removedHomeElements)issues.push('removed hero search or category all-products link is still mounted');
    if(nine.business){const {grid,cells}=nine.business,count=cells.length;
      const center=cell=>cell.rect.left+cell.rect.width/2;
      if(count<=4){if(grid.display!=='flex'||grid.justifyContent!=='space-around')issues.push('1-4 business items must use evenly spaced single-row layout');
        for(let index=0;index<count;index++)if(!close(center(cells[index]),grid.rect.left+(index+.5)*grid.rect.width/count,2))issues.push('business single-row centers are not evenly distributed');
      }else{if(!['grid','flex'].includes(grid.display)||cells.slice(0,3).some(cell=>!close(cell.rect.width,grid.rect.width/3)))issues.push('5-6 business items must use three equal columns');
        if(!close(cells[0].rect.top,cells[2].rect.top)||!close(cells[3].rect.top,cells.at(-1).rect.top)||cells[3].rect.top<=cells[0].rect.top||!close((center(cells[3])+center(cells.at(-1)))/2,grid.rect.left+grid.rect.width/2,2))issues.push('business 5-6 items must wrap into centered two rows');}
    }
    if(geometry.featured?.title&&geometry.featured.dots&&geometry.featured.title.rect.top-geometry.featured.dots.rect.bottom>=40*scale-1)issues.push('featured title gap was not tightened');
    if(nine.lock&&nine.switches.length&&!close(nine.lock.rect.left+nine.lock.rect.width/2,nine.switches[0].rect.left+nine.switches[0].rect.width/2))issues.push('locked hero slot must share switch center');
    if(/^(07|07-long|isolated-manager)$/.test(scene.id)&&observed.text.includes('必显'))issues.push('hero still renders redundant always-visible label');
    if(scene.id==='05-A-tags'&&(!nine.tagModal||nine.tagModal.textareas||nine.tagModal.pills.length!==4||!nine.tagModal.input))issues.push('tag editor must show pill list and a single-line add input');
    if(scene.id==='note-status-filter'){
      const labels=nine.filterLabels,tag=labels.find(row=>row.text.includes('标签')),status=labels.find(row=>row.text.includes('状态'));
      if(!tag||!status||tag.rect.top>=status.rect.top||!nine.filterInputs.length)issues.push('tag filtering and inline management must be expanded above status');
    }
    if(scene.id==='05-B-unbound'&&((observed.text.match(/(?:尚)?未绑定/g)||[]).length!==1||observed.text.includes('关闭通知仅暂停发送')))issues.push('unbound group renders duplicate or contradictory copy');
    if(scene.id==='05-B-readonly'){const note=nine.notificationMessages.find(row=>row.text==='当前仅可查看。');if(!note||note.rect.left-note.parent.rect.left+parseFloat(note.paddingLeft)<12*scale||note.parent.rect.bottom-note.rect.bottom+parseFloat(note.paddingBottom)<10*scale)issues.push('readonly notice needs inset padding inside white card');}
    if(scene.id==='note-product-menu'){
      const danger=nine.menuOptions.find(row=>row.text==='删除');if(!danger||danger.color!=='rgb(220, 38, 38)')issues.push('delete menu item must be restrained warning red');
      for(const option of nine.menuOptions)if(parseFloat(option.border)>1)issues.push('product menu should use fine dividers rather than framed buttons');
      if(!nine.menuCancel||parseFloat(nine.menuCancel.borderTopWidth)<6*scale)issues.push('cancel needs a separate light-gray divider strip');
    }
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
    if (scene.id === '09-B') {
      const check = await tab.evaluate(() => { const scroller = document.querySelector('.icon-scroll'); scroller.scrollTop = scroller.scrollHeight; const last = document.querySelector('.icon-option:last-child'); const rect = last.getBoundingClientRect(), bounds = scroller.getBoundingClientRect(); return { section: 'business-icon-picker-bottom', text: last.innerText, top: rect.top, bottom: rect.bottom, scrollerTop: bounds.top, scrollerBottom: bounds.bottom }; });
      assert.ok(check.top >= check.scrollerTop - 1 && check.bottom <= check.scrollerBottom + 1, 'last icon row must scroll into the picker viewport above its footer');
      await screenshot(join(out,`09-B-bottom-${width}.png`)); scrollChecks.push({viewportWidth:width,...check});
    }
  }
  const compileReport = JSON.parse(await readFile(join(root,'tests/evidence/v2-phase3-nine-fixes/compile/checks.json'),'utf8'));
  const changedDuringRun = [];
  for (const [path,digest] of Object.entries(compileReport.sourceDigests)) if (createHash('sha256').update(await readFile(join(mini,path))).digest('hex') !== digest) changedDuringRun.push(path);
  const report = { passed: results.every(row=>row.issues.length===0) && tab.exceptions.length===0 && changedDuringRun.length===0, createdAt:new Date().toISOString(), compileCreatedAt:compileReport.createdAt, changedDuringRun, scenes:scenes.length,widths,screenshots:results.length+scrollChecks.length,scrollChecks,nativeDefaults,method:'official WCC trees + source WXSS, compared with fresh Pen geometry; real capsule metrics, modeled native swiper margins, adversarial WeChat v2 button defaults and isolated component scopes; synthetic fixtures/new headless profile, not native WeChat',exceptions:tab.exceptions,results };
  await writeFile(join(out,'results.json'),JSON.stringify(report,null,2));
  await writeFile(join(out,'index.html'), '<!doctype html><meta charset="utf-8"><title>阶段3设计校准映射</title><style>body{font:14px sans-serif;background:#f5f6f8}figure{display:inline-block;width:390px;vertical-align:top}img{width:100%;border:1px solid #e5e7eb}</style>'+scenes.map(scene=>`<figure><figcaption>${escape(scene.id)}</figcaption><img src="${scene.id}-390.png"></figure>`).join(''));
  console.log(JSON.stringify({ passed:report.passed,scenes:report.scenes,screenshots:report.screenshots,changedDuringRun,exceptions:report.exceptions,issues:results.filter(row=>row.issues.length).map(({id,width,issues,darkButtons,horizontalOutliers})=>({id,width,issues,darkButtons,horizontalOutliers})) },null,2));
  if (!report.passed) process.exitCode = 1;
} finally { if(browser) await browser.close(); await new Promise(resolveClose=>server.close(resolveClose)); }

