import { MobileApi, mediaUrl } from './mobile-api.js';
import { UploadQueue } from './upload-queue.js';
import { VisitorPreview } from './visitor-preview.js';

const app = document.querySelector('#app');
const dialogRoot = document.querySelector('#dialog-root');
const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const clone = value => JSON.parse(JSON.stringify(value));
const icon = name => `<img class="icon" src="/admin/assets/lucide/${esc(name)}.svg" alt="" aria-hidden="true">`;
const modules = [
  { key: 'hero', name: '品牌门面', icon: 'shirt' }, { key: 'business', name: '主营业务', icon: 'scissors' },
  { key: 'categories', name: '生产品类', icon: 'layers' }, { key: 'featured', name: '主打款式', icon: 'gem' },
  { key: 'factory', name: '工厂实力', icon: 'factory' }, { key: 'cooperation', name: '合作须知', icon: 'handshake' },
];
const businessIcons = ['scissors','shirt','factory','boxes','truck','package','ruler','gem','warehouse','shopping-bag','palette','pen-tool','swatch-book','tags','pencil-ruler','badge-check','handshake','heart','sparkles'];
const state = {
  merchant: null, screen: 'loading', active: 'products', dirty: false, saving: false, error: '',
  products: [], categories: [], total: 0, page: 1, limit: 20, query: '', categoryId: '', archived: false,
  listLoading: false, listError: '', home: null, contact: null, queues: new Map(), draft: null, homeKey: '', listSequence: 0, navigationSequence: 0,
};
let dialog = null, toastTimer;

function toast(message, tone = '') {
  const element = document.querySelector('#toast'); clearTimeout(toastTimer); element.textContent = message; element.dataset.tone = tone; element.hidden = false;
  toastTimer = setTimeout(() => { element.hidden = true; }, 3200);
}
function closeDialog() {
  if (!dialog) return;
  const previous = dialog.previous; dialog = null; dialogRoot.innerHTML = ''; app.inert = false; document.body.style.overflow = '';
  previous?.isConnected && previous.focus?.();
}
function showDialog({ title, body, primary = '', secondary = '', danger = false, onSubmit, onSecondary, onClose } = {}) {
  closeDialog();
  const previous = document.activeElement;
  dialog = { previous, onSubmit, onSecondary, onClose, busy: false };
  dialogRoot.innerHTML = `<div class="dialog-mask"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabindex="-1"><header class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2><button class="btn btn-icon btn-quiet" type="button" data-dialog-close aria-label="关闭">${icon('x')}</button></header><div class="dialog-body">${body}<p class="error-text" id="dialog-error" role="alert" hidden></p></div>${primary || secondary ? `<footer class="dialog-foot">${secondary ? `<button type="button" class="btn" data-dialog-secondary>${esc(secondary)}</button>` : ''}${primary ? `<button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-dialog-submit>${esc(primary)}</button>` : ''}</footer>` : ''}</section></div>`;
  app.inert = true; document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => dialogRoot.querySelector('input,textarea,.dialog-option,button[data-dialog-submit],.dialog')?.focus());
}
async function dialogSubmit() {
  const current = dialog; if (!current || current.busy) return;
  try {
    current.busy = true; dialogRoot.querySelectorAll('button').forEach(button => { button.disabled = true; });
    const result = await current.onSubmit?.();
    if (dialog === current && result !== false) closeDialog();
  } catch (error) {
    if (error.name === 'AbortError' || dialog !== current) return;
    const target = document.querySelector('#dialog-error'); target.textContent = error.message; target.hidden = false;
  } finally {
    if (dialog === current) { current.busy = false; dialogRoot.querySelectorAll('button').forEach(button => { button.disabled = false; }); }
  }
}
function confirmAction(title, message, action, { primary = '确定', danger = false } = {}) {
  showDialog({ title, body: `<p>${esc(message)}</p>`, primary, secondary: '取消', danger, onSubmit: action });
}
function textDialog(title, value, action, { label = '名称', max = 40 } = {}) {
  showDialog({ title, body: `<label class="field"><span class="field-label">${esc(label)}</span><input id="dialog-text" value="${esc(value)}" maxlength="${max}" autocomplete="off"></label>`, primary: '保存', secondary: '取消', onSubmit: async () => {
    const value = document.querySelector('#dialog-text').value.trim(); if (!value) throw new Error('请输入' + label + '。'); await action(value);
  } });
}

function disposeQueues() { for (const queue of state.queues.values()) queue.dispose(); state.queues.clear(); }
function clearPrivate() {
  visitorPreview.close({ restoreFocus:false }); api.reset(); state.listSequence++; state.navigationSequence++; disposeQueues(); closeDialog();
  Object.assign(state, { merchant: null, screen: 'login', active: 'products', dirty: false, saving: false, error: '', products: [], categories: [], total: 0, page: 1, query: '', categoryId: '', archived: false, home: null, contact: null, draft: null, listError: '' });
}
function unauthorized() { const hadSession = Boolean(state.merchant); clearPrivate(); render(); if (hadSession) toast('登录已失效，请重新登录。', 'error'); }
const api = new MobileApi(unauthorized);
const visitorPreview = new VisitorPreview({ app, onUnauthorized:unauthorized, toast, getIdentity:() => state.merchant });
const lockIcon = '<img class="icon" src="/m/assets/lock.svg" alt="" aria-hidden="true">';
function canonicalHome(value) { if (value?.home?.modules?.hero) value.home.modules.hero.enabled = true; return value; }
function field(label, path, value, { multiline = false, max = 100, required = false, inputmode = '', autocomplete = 'off', type = 'text' } = {}) {
  return `<label class="field"><span class="field-label">${esc(label)}${required ? ' *' : ''}</span>${multiline ? `<textarea data-bind="${esc(path)}" maxlength="${max}" ${state.saving?'disabled':''} ${required ? 'required' : ''}>${esc(value)}</textarea>` : `<input type="${esc(type)}" data-bind="${esc(path)}" value="${esc(value)}" maxlength="${max}" ${state.saving?'disabled':''} ${inputmode ? `inputmode="${esc(inputmode)}"` : ''} autocomplete="${esc(autocomplete)}" ${required ? 'required' : ''}>`}</label>`;
}
function switchControl(label, path, checked) { return `<div class="switch-row"><span>${esc(label)}</span><button type="button" class="switch" role="switch" aria-checked="${Boolean(checked)}" data-switch="${esc(path)}" aria-label="${esc(label)}"><span class="switch-track"></span></button></div>`; }
function errorHtml() { return state.error ? `<div class="form-error" role="alert">${esc(state.error)}</div>` : ''; }
function loadingHtml() { return '<div class="loading-state" role="status"><span class="spinner"></span>正在加载</div>'; }
function fallback(message, { retry = false, iconName = 'shirt' } = {}) { return `<div class="empty-state">${icon(iconName)}<p>${esc(message)}</p>${retry ? '<button class="btn" type="button" data-action="reload">重试</button>' : ''}</div>`; }
function navigation() {
  return `<nav class="bottom-nav" aria-label="主导航">${[['products','shirt','款式'],['home','layers','首页'],['contact','phone','联系']].map(([key, name, text]) => `<button type="button" class="nav-item" data-nav="${key}" ${state.active === key ? 'aria-current="page"' : ''}>${icon(name)}<span>${text}</span></button>`).join('')}</nav>`;
}
function header(title, { close = false } = {}) {
  return `<header class="app-header"><div class="header-title"><span class="merchant-name">${esc(state.merchant?.name || '商家工作台')}</span><h1>${esc(title)}</h1></div>${close ? `<button type="button" class="btn btn-icon btn-quiet" data-action="close-editor" aria-label="关闭编辑">${icon('x')}</button>` : `<div class="header-actions"><button type="button" class="btn preview-trigger" data-action="visitor-preview" aria-label="预览${esc(title)}">${icon('eye')}<span>预览${esc(title)}</span></button><button type="button" class="btn btn-icon btn-quiet menu-trigger" data-action="menu" aria-label="更多操作">${icon('ellipsis')}</button></div>`}</header>`;
}
function footer(label, action = 'save', { disabled = false } = {}) {
  return `<footer class="action-bar"><button type="button" class="btn btn-quiet" data-action="close-editor" ${state.saving ? 'disabled' : ''}>取消</button><button type="button" class="btn btn-primary" data-action="${action}" data-save ${state.saving || disabled ? 'disabled' : ''}>${state.saving ? '<span class="spinner"></span>保存中' : esc(label)}</button></footer>`;
}
function renderLogin() {
  app.innerHTML = `<main class="login-shell"><div class="login-header"><div class="login-mark">${icon('shirt')}</div><h1>商家工作台</h1><p>用管理员设置的手机号和密码登录</p></div><form novalidate id="login-form" class="login-form"><label class="field"><span class="field-label">手机号</span><input name="phone" type="tel" inputmode="tel" autocomplete="username" maxlength="11" required></label><label class="field"><span class="field-label">密码</span><span class="password-row"><input name="password" type="password" autocomplete="current-password" minlength="12" maxlength="128" required><button type="button" class="btn btn-icon btn-quiet" data-action="password" aria-label="显示密码">${icon('eye')}</button></span></label>${errorHtml()}<button class="btn btn-primary btn-block" type="submit" ${state.saving ? 'disabled' : ''}>${state.saving ? '<span class="spinner"></span>登录中' : '登录'}</button></form><p class="login-foot">登录状态保留 30 天。公用手机使用后请退出。</p></main>`;
}
function renderProducts() {
  const category = state.categories.find(item => item.id === state.categoryId)?.name || '全部分类';
  const cards = state.products.map(product => {
    const imageId = product.mediaIds?.[0];
    return `<article class="product-card"><button class="photo-preview-button" data-product-edit="${esc(product.id)}" aria-label="编辑${esc(product.name)}">${imageId ? `<img class="product-thumb" src="${mediaUrl(imageId)}" alt="${esc(product.name)}" loading="lazy">` : `<span class="product-thumb queue-empty">${icon('image')}</span>`}</button><div class="product-summary"><h2 class="product-name">${esc(product.name)}</h2><div class="product-meta">${product.featured ? '<span class="pill">主打</span>' : ''}${product.archived ? '<span class="pill">已下架</span>' : ''}${product.categoryId ? `<span class="pill">${esc(state.categories.find(item => item.id === product.categoryId)?.name || '分类')}</span>` : ''}</div>${product.description ? `<p class="product-description">${esc(product.description)}</p>` : ''}</div><div class="product-actions"><button class="btn" data-product-edit="${esc(product.id)}">${icon('pencil')}编辑</button><button class="btn" data-product-status="${esc(product.id)}">${icon('archive')}${product.archived ? '上架' : '下架'}</button><button class="btn btn-danger" data-product-delete="${esc(product.id)}" aria-label="删除${esc(product.name)}">${icon('trash-2')}</button></div></article>`;
  }).join('');
  app.innerHTML = `<div class="app-shell">${header('款式')}<main class="content"><div class="toolbar"><form novalidate class="search-form" id="search-form">${icon('search')}<input name="query" aria-label="搜索款式" placeholder="搜索款式" value="${esc(state.query)}" maxlength="100"><button type="submit" class="btn btn-icon" aria-label="搜索">${icon('check')}</button></form><button class="btn btn-primary" data-action="new-product">${icon('plus')}新增</button></div><div class="filter-row"><button class="btn" data-action="filter-category" aria-haspopup="dialog"><span class="filter-value">${esc(category)}</span>${icon('layers')}</button><div class="segmented" role="group" aria-label="上下架筛选"><button type="button" data-archived="0" aria-pressed="${!state.archived}">上架</button><button type="button" data-archived="1" aria-pressed="${state.archived}">下架</button></div></div>${state.listLoading ? loadingHtml() : state.listError ? fallback(state.listError, { retry: true }) : cards ? `<div class="product-list">${cards}</div>` : fallback(state.query || state.categoryId ? '没有找到款式' : state.archived ? '暂无下架款式' : '还没有款式，先新增一款')}${state.total > state.limit ? `<div class="pagination"><button class="btn" data-page="${state.page - 1}" ${state.page <= 1 ? 'disabled' : ''}>上一页</button><span>${state.page} / ${Math.ceil(state.total / state.limit)}</span><button class="btn" data-page="${state.page + 1}" ${state.page * state.limit >= state.total ? 'disabled' : ''}>下一页</button></div>` : ''}</main>${navigation()}</div>`;
}
function queueHtml(queue, key) {
  const states = { queued: '等待上传', compressing: '压缩中', uploading: '上传中', done: '已完成', error: '上传失败', cancelled: '已取消' };
  return `<div class="photo-grid">${queue.items.length ? queue.items.map((item, index) => `<div class="photo-card"><button type="button" class="photo-preview-button" data-queue-preview="${esc(key)}" data-item="${esc(item.key)}" aria-label="预览第${index + 1}张${item.kind === 'video' ? '视频' : '图片'}">${item.kind === 'video' ? `<video class="photo-preview" src="${esc(item.url)}" preload="metadata" muted playsinline></video>` : `<img class="photo-preview" src="${esc(item.url)}" alt="第${index + 1}张图片">`}${index === 0 ? '<span class="cover-tag">首图</span>' : ''}</button><div class="photo-state ${item.state === 'error' ? 'error' : ''}" aria-live="polite">${states[item.state]}${item.state === 'uploading' ? ` ${item.percent}%` : ''}</div>${item.state === 'uploading' ? `<div class="photo-progress" role="progressbar" aria-label="图片上传进度" aria-valuenow="${item.percent}" aria-valuemin="0" aria-valuemax="100"><span style="width:${item.percent}%"></span></div>` : ''}${item.error && item.state === 'error' ? `<p class="queue-error">${esc(item.error)}</p>` : ''}<div class="photo-actions">${['error','cancelled'].includes(item.state) ? `<button type="button" data-queue-retry="${esc(key)}" data-item="${esc(item.key)}">重试</button>` : ['queued','compressing','uploading'].includes(item.state) ? `<button type="button" data-queue-cancel="${esc(key)}" data-item="${esc(item.key)}">取消</button>` : index > 0 ? `<button type="button" data-queue-first="${esc(key)}" data-item="${esc(item.key)}">设首图</button>` : ''}<button type="button" data-queue-remove="${esc(key)}" data-item="${esc(item.key)}" aria-label="移除第${index + 1}张图片">${icon('x')}</button></div></div>`).join('') : `<div class="queue-empty">${icon('image')}</div>`}</div><div class="photo-picker"><button class="btn" type="button" data-choose-album="${esc(key)}" ${queue.items.length >= queue.limit || state.saving ? 'disabled' : ''}>${icon('image')}从相册选择</button><button class="btn" type="button" data-choose-camera="${esc(key)}" ${queue.items.length >= queue.limit || state.saving ? 'disabled' : ''}>${icon('plus')}拍照</button></div><input type="file" data-file-album="${esc(key)}" accept="image/*" multiple hidden><input type="file" data-file-camera="${esc(key)}" accept="image/*" capture="environment" hidden>`;
}
function renderQueue(key) {
  const queue = state.queues.get(key), target = app.querySelector(`[data-upload-target="${key}"]`); if (!queue || !target) return;
  target.innerHTML = queueHtml(queue, key);
  app.querySelectorAll('[data-save]').forEach(button => { button.disabled = state.saving || [...state.queues.values()].some(value => !value.ready); });
}
function createQueue(key, mediaIds, assets, limit) {
  if (!state.queues.has(key)) state.queues.set(key, new UploadQueue({ mediaIds: mediaIds || [], assets: assets || [], limit, onChange: () => { state.dirty = true; renderQueue(key); }, onUnauthorized: unauthorized }));
  return state.queues.get(key);
}
function queueSection(key, { note = '', label = '图片' } = {}) { return `<section class="field"><div class="section-heading"><span class="field-label">${esc(label)}</span></div><div data-upload-target="${esc(key)}">${queueHtml(state.queues.get(key), key)}</div>${note ? `<p class="photo-note">${esc(note)}</p>` : ''}</section>`; }
function renderProductEditor() {
  const draft = state.draft, queue = state.queues.get('product');
  const category = state.categories.find(item => item.id === draft.categoryId)?.name || '未分类';
  app.innerHTML = `<div class="app-shell">${header(draft.id ? '编辑款式' : '新增款式', { close: true })}<form novalidate class="content" id="product-form"><div class="form-panel">${queueSection('product', { label: '款式图片 *', note: '最多 9 张，首图用于主打展示；图片自动压缩。' })}${field('款式名称','name',draft.name,{max:100,required:true})}<div class="field"><span class="field-label">分类</span><button type="button" class="btn" data-action="product-category" aria-haspopup="dialog" style="justify-content:space-between"><span>${esc(category)}</span>${icon('layers')}</button></div>${field('款式简介','description',draft.description,{multiline:true,max:1000})}${switchControl('设为主打','featured',draft.featured)}${draft.archived ? '<p class="hint">下架款式上架后可设为主打。</p>' : ''}${errorHtml()}</div></form>${footer('保存款式','save-product',{disabled:!queue.ready})}</div>`;
}
function renderHome() {
  app.innerHTML = `<div class="app-shell">${header('首页')}<main class="content">${state.listLoading ? loadingHtml() : state.listError ? fallback(state.listError, { retry: true, iconName:'layers' }) : `<div class="module-list">${(state.home?.home.moduleOrder || modules.map(item => item.key)).map(key => {
    const definition = modules.find(item => item.key === key), module = state.home.home.modules[key];
    return `<button type="button" class="module-row" data-module="${key}"><span class="module-icon">${icon(definition.icon)}</span><span class="module-row-text"><strong>${definition.name}</strong><small>${key === 'hero' ? '常显' : module.enabled ? '已显示' : '已隐藏'}</small></span>${key === 'hero' ? `<span class="module-locked">${lockIcon}</span>` : ''}${icon('pencil')}</button>`;
  }).join('')}</div>`}</main>${navigation()}</div>`;
}
function moduleItemsHtml(key, draft) {
  return `<div class="field"><div class="section-heading"><span class="field-label">${key === 'business' ? '业务项目' : key === 'cooperation' ? '合作条目' : '展示条目'}</span><button class="btn btn-quiet" type="button" data-action="add-home-item" ${draft.items.length >= (key === 'business' ? 6 : 30) ? 'disabled' : ''}>${icon('plus')}新增</button></div>${draft.items.length ? draft.items.map((item,index) => `<section class="item-editor"><header class="item-header"><span>条目 ${index + 1}</span><button class="btn btn-icon btn-quiet" type="button" data-remove-home-item="${esc(item.id)}" aria-label="移除${esc(item.title || '条目')}">${icon('trash-2')}</button></header><div class="item-fields">${field('名称',`items.${index}.title`,item.title,{max:100,required:true})}${key === 'business' ? `<div class="field"><span class="field-label">图标</span><button class="btn" type="button" data-business-icon="${index}" aria-label="选择业务图标">${icon(businessIcons.includes(item.icon) ? item.icon : 'scissors')}选择图标</button></div>` : field(key === 'cooperation' ? '内容' : '说明',`items.${index}.description`,item.description,{multiline:key === 'cooperation',max:key === 'cooperation'?1000:20})}${key === 'categories' || key === 'featured' ? queueSection('item-' + item.id,{note:'最多 1 张图片'}) : ''}</div></section>`).join('') : '<p class="hint">还没有条目</p>'}</div>`;
}
function renderModuleEditor() {
  const draft = state.draft, key = state.homeKey, definition = modules.find(item => item.key === key);
  let content = '';
  if (key === 'hero') content = `${field('商家名称','name',draft.name,{max:100,required:true})}${field('英文名称','englishName',draft.englishName,{max:100})}${field('简短定位','slogan',draft.slogan,{max:20})}${field('商家简介','description',draft.description,{multiline:true,max:1000})}${queueSection('module-root',{label:'门面图片',note:'最多 3 张图片'})}`;
  else if (key === 'factory') content = `${field('标题','title',draft.title,{max:100})}${field('简述','description',draft.description,{multiline:true,max:60})}${queueSection('module-root',{label:'工厂媒体',note:'最多 3 份媒体；保留原视频，手机仅新增图片。'})}`;
  else content = moduleItemsHtml(key,draft);
  app.innerHTML = `<div class="app-shell">${header(definition.name,{close:true})}<form novalidate class="content" id="module-form">${state.conflict ? '<section class="conflict-panel" role="alert"><p>资料已被其他操作更新，你的草稿已保留。</p><button class="btn" type="button" data-action="resolve-conflict">核对最新资料</button></section>' : ''}<div class="form-panel">${key === 'hero' ? `<div class="hero-lock-row"><span>品牌门面</span><span class="module-locked">${lockIcon}常显</span></div>` : switchControl('显示此模块','enabled',draft.enabled)}${content}${errorHtml()}</div></form>${footer('保存模块','save-module',{disabled:[...state.queues.values()].some(queue => !queue.ready)})}</div>`;
}
function renderContact() {
  const draft = state.draft;
  app.innerHTML = `<div class="app-shell">${header('联系')}<form novalidate class="content" id="contact-form">${state.listLoading ? loadingHtml() : state.listError ? fallback(state.listError,{retry:true,iconName:'phone'}) : `<div class="form-panel">${field('联系人','name',draft.name,{max:100,autocomplete:'name'})}${field('联系电话','phone',draft.phone,{max:40,required:true,type:'tel',inputmode:'tel',autocomplete:'tel'})}${field('微信号','wechatId',draft.wechatId,{max:80})}${field('地址','address',draft.address,{multiline:true,max:240,autocomplete:'street-address'})}${draft.qrMediaId ? `<div class="field"><span class="field-label">已有联系二维码</span><img class="readonly-qr" src="${mediaUrl(draft.qrMediaId)}" alt="联系二维码"></div>` : ''}${errorHtml()}<button class="btn btn-primary btn-block" type="submit" data-save ${state.saving ? 'disabled' : ''}>${state.saving ? '保存中' : '保存联系方式'}</button></div>`}</form>${navigation()}</div>`;
}
function renderCategories() {
  app.innerHTML = `<div class="app-shell">${header('分类管理',{close:true})}<main class="content"><button class="btn btn-primary btn-block" data-action="new-category">${icon('plus')}新增分类</button>${state.categories.length ? `<div class="category-list">${state.categories.map(category => `<div class="category-row"><span>${esc(category.name)}</span><button type="button" class="btn btn-icon btn-quiet" data-category-edit="${esc(category.id)}" aria-label="编辑${esc(category.name)}">${icon('pencil')}</button><button type="button" class="btn btn-icon btn-quiet" data-category-delete="${esc(category.id)}" aria-label="删除${esc(category.name)}">${icon('trash-2')}</button></div>`).join('')}</div>` : fallback('还没有分类',{iconName:'layers'})}</main></div>`;
}
function render() {
  if (state.screen === 'loading') { app.innerHTML = loadingHtml(); return; }
  if (state.screen === 'login') return renderLogin();
  if (state.screen === 'products') return renderProducts();
  if (state.screen === 'product') return renderProductEditor();
  if (state.screen === 'home') return renderHome();
  if (state.screen === 'module') return renderModuleEditor();
  if (state.screen === 'contact') return renderContact();
  if (state.screen === 'categories') return renderCategories();
}
function setPath(object, path, value) { const parts = path.split('.'); let target = object; for (const part of parts.slice(0,-1)) target = target[part]; target[parts.at(-1)] = value; }
function getPath(object,path) { return path.split('.').reduce((value,key) => value?.[key],object); }
function navigate(action) {
  if (state.saving) return;
  if (state.dirty) confirmAction('放弃未保存修改？','本次修改和未关联的上传结果将离开当前编辑。',() => { state.dirty = false; action(); },{primary:'放弃修改'});
  else action();
}
function enter(screen) {
  visitorPreview.close({ restoreFocus:false }); state.navigationSequence++; disposeQueues(); state.error = ''; state.dirty = false; state.screen = screen; state.active = screen; state.draft = null; state.listError = ''; window.scrollTo(0,0);
  if (screen === 'products') loadProducts(); else if (screen === 'home') loadHome(); else if (screen === 'contact') loadContact();
}
async function loadProducts() {
  const sequence = ++state.listSequence; state.listLoading = true; state.listError = ''; render();
  try {
    const params = new URLSearchParams({ q:state.query, categoryId:state.categoryId, archived:state.archived?'1':'0', page:String(state.page), limit:String(state.limit) });
    const [products,categories] = await Promise.all([api.request('/products?' + params), api.request('/categories')]);
    if (sequence !== state.listSequence || state.screen !== 'products') return;
    state.products = products.items; state.total = products.total; state.categories = categories.items;
  } catch (error) { if (sequence !== state.listSequence || error.name === 'AbortError' || !state.merchant) return; state.listError = error.message; }
  finally { if (sequence === state.listSequence && state.screen === 'products') { state.listLoading = false; render(); } }
}
async function loadHome() {
  const sequence = ++state.listSequence; state.listLoading = true; state.listError = ''; render();
  try { const value = await api.request('/home'); if (sequence === state.listSequence && state.screen === 'home') state.home = canonicalHome(value); }
  catch (error) { if (sequence !== state.listSequence || error.name === 'AbortError' || !state.merchant) return; state.listError = error.message; }
  finally { if (sequence === state.listSequence && state.screen === 'home') { state.listLoading = false; render(); } }
}
async function loadContact() {
  const sequence = ++state.listSequence; state.listLoading = true; state.listError = ''; state.draft = {}; render();
  try { const value = await api.request('/contact'); if (sequence === state.listSequence && state.screen === 'contact') { state.contact = value; state.draft = { name:value.name || '',phone:value.phone || '',wechatId:value.wechatId || '',address:value.address || '',qrMediaId:value.qrMediaId || '' }; } }
  catch (error) { if (sequence !== state.listSequence || error.name === 'AbortError' || !state.merchant) return; state.listError = error.message; }
  finally { if (sequence === state.listSequence && state.screen === 'contact') { state.listLoading = false; render(); } }
}
async function editProduct(id) {
  const sequence=++state.navigationSequence,merchant=state.merchant,sourceScreen=state.screen;
  const current=()=>state.navigationSequence===sequence&&state.merchant===merchant&&state.screen===sourceScreen;
  try {
    const [value,categories] = await Promise.all([id ? api.request('/products/' + encodeURIComponent(id)) : Promise.resolve({product:{name:'',description:'',categoryId:null,mediaIds:[],featured:false,sku:'',tagIds:[]}}),api.request('/categories')]);
    if(!current())return;
    disposeQueues(); state.categories = categories.items; state.draft = clone(value.product); state.screen = 'product'; state.error = ''; state.dirty = false;
    createQueue('product',state.draft.mediaIds,state.draft.assets,9); render(); window.scrollTo(0,0);
  } catch (error) { if (error.name !== 'AbortError' && current()) toast(error.message,'error'); }
}
function editModule(key) {
  state.navigationSequence++; disposeQueues(); state.homeKey = key; state.draft = clone(state.home.home.modules[key]); if (key === 'hero') state.draft.enabled = true; state.expectedVersion = state.home.dataVersion; state.screen = 'module'; state.error = ''; state.dirty = false; state.conflict = false;
  if (key === 'hero' || key === 'factory') createQueue('module-root',state.draft.mediaIds,state.home.assets,3);
  if (key === 'categories' || key === 'featured') for (const item of state.draft.items) createQueue('item-' + item.id,item.mediaIds,state.home.assets,1);
  render(); window.scrollTo(0,0);
}
function chooseCategory({ filter = false } = {}) {
  const current = filter ? state.categoryId : state.draft.categoryId;
  showDialog({title:filter?'筛选分类':'选择分类',body:`<div class="option-list" role="listbox" aria-label="分类"><button type="button" class="dialog-option" role="option" aria-selected="${!current}" data-category-choice="">${filter?'全部分类':'未分类'}${!current?icon('check'):''}</button>${state.categories.map(item=>`<button type="button" class="dialog-option" role="option" aria-selected="${item.id===current}" data-category-choice="${esc(item.id)}">${esc(item.name)}${item.id===current?icon('check'):''}</button>`).join('')}</div>`,secondary:filter?'管理分类':'新增分类',onSecondary:()=>{
    closeDialog(); if(filter){state.navigationSequence++;state.screen='categories';render();}else createCategory(true);
  }});
  dialog.filter = filter;
}
function createCategory(selectCreated = false) {
  textDialog('新增分类','',async name=>{const value=await api.request('/categories',{method:'POST',body:{name}});state.categories.push(value);if(selectCreated){state.draft.categoryId=value.id;state.dirty=true;}render();});
}
async function saveProduct() {
  if(state.saving)return;if(!validateForm('#product-form'))return;
  const queue=state.queues.get('product');if(!queue.ready||!queue.mediaIds.length){state.error='请选择 1–9 张图片，并等待全部上传完成。';render();return;}
  const draft=state.draft; const body={name:draft.name,description:draft.description,categoryId:draft.categoryId||null,mediaIds:queue.mediaIds,featured:Boolean(draft.featured),sku:draft.sku||'',tagIds:draft.tagIds||[]};
  state.saving=true;state.error='';render();
  try {await api.request('/products'+(draft.id?'/'+encodeURIComponent(draft.id):''),{method:draft.id?'PUT':'POST',body});state.saving=false;state.dirty=false;enter('products');toast('款式已保存');}
  catch(error){if(error.name!=='AbortError'&&state.merchant){state.saving=false;state.error=error.message;render();}}
}
function modulePayload() {
  const body=clone(state.draft),key=state.homeKey; if(key==='hero')body.enabled=true;
  if(key==='hero'||key==='factory')body.mediaIds=state.queues.get('module-root').mediaIds;
  if(key==='categories'||key==='featured')for(const item of body.items)item.mediaIds=state.queues.get('item-'+item.id).mediaIds;
  return body;
}
function validateForm(selector) {
  const form=app.querySelector(selector), invalid=[...form.elements].find(element=>element.willValidate&&!element.checkValidity());
  if(!invalid)return true;
  const path=invalid.dataset.bind, label=invalid.closest('.field')?.querySelector('.field-label')?.textContent.replace(/\s*\*$/,'')||'内容';
  state.error=invalid.validity.valueMissing?'请填写'+label+'。':'请检查'+label+'的格式。';
  render();if(path)app.querySelector(`[data-bind="${path}"]`)?.focus();return false;
}
async function saveModule() {
  if(state.saving)return;if(!validateForm('#module-form'))return;if([...state.queues.values()].some(queue=>!queue.ready))return;
  const body={expectedDataVersion:state.expectedVersion,module:modulePayload()};state.saving=true;state.error='';render();
  try {const value=await api.request('/home/'+state.homeKey,{method:'PUT',body});state.home=canonicalHome(value);state.saving=false;state.dirty=false;disposeQueues();state.screen='home';render();window.scrollTo(0,0);toast('模块已保存');}
  catch(error){if(error.name!=='AbortError'&&state.merchant){state.saving=false;if(error.status===409){state.conflict=true;state.dirty=true;state.error='';}else state.error=error.message;render();}}
}
function latestModuleText(module) {
  const lines=[];lines.push(module.enabled?'显示中':'已隐藏');for(const key of ['name','englishName','slogan','title','description'])if(module[key])lines.push(module[key]);
  for(const item of module.items||[])lines.push([item.title,item.description].filter(Boolean).join(' · '));
  if(module.mediaIds?.length)lines.push('媒体：'+module.mediaIds.length+' 份');return lines.join('\n');
}
async function resolveConflict() {
  const sequence=state.navigationSequence,draft=state.draft;
  try {const latest=canonicalHome(await api.request('/home'));if(state.screen!=='module'||state.navigationSequence!==sequence||state.draft!==draft)return;
    showDialog({title:'核对最新资料',body:`<p>最新内容如下。继续使用草稿会以你的修改替换此模块。</p><div class="latest-copy">${esc(latestModuleText(latest.home.modules[state.homeKey]))}</div>`,primary:'使用草稿继续保存',secondary:'继续编辑',onSubmit:async()=>{state.expectedVersion=latest.dataVersion;state.conflict=false;closeDialog();await saveModule();}});
  }catch(error){if(error.name!=='AbortError'&&state.merchant)toast(error.message,'error');}
}
async function saveContact() {
  if(state.saving)return;if(!validateForm('#contact-form'))return;
  state.saving=true;state.error='';render();
  try{const value=await api.request('/contact',{method:'PUT',body:{schemaVersion:2,...state.draft}});state.contact=value;state.saving=false;state.dirty=false;render();toast('联系方式已保存');}
  catch(error){if(error.name!=='AbortError'&&state.merchant){state.saving=false;state.error=error.message;render();}}
}
async function login(form) {
  if(state.saving)return; const phone=form.elements.phone.value.trim(),password=form.elements.password.value;
  if(!/^1[3-9][0-9]{9}$/.test(phone)){state.error='请输入有效的 11 位手机号。';render();return;}
  if(password.length<12||password.length>128||!password.trim()||/[\u0000-\u001F\u007F]/.test(password)){state.error='密码需要 12–128 个字符。';render();return;}
  state.saving=true;state.error='';const button=form.querySelector('[type=submit]');button.disabled=true;button.innerHTML='<span class="spinner"></span>登录中';form.elements.password.value='';
  try{const value=await api.request('/auth/login',{method:'POST',body:{phone,password},allowUnauthorized:true});api.reset();state.merchant=value.merchant;state.saving=false;enter('products');}
  catch(error){if(error.name!=='AbortError'){state.saving=false;state.error=error.message;render();const input=app.querySelector('[name=phone]');if(input)input.value=phone;}}
}
async function logout() {
  // Stop any in-flight write/upload before revoking the session, without allowing late UI updates.
  api.reset();disposeQueues();
  try{await api.request('/auth/logout',{method:'POST',allowUnauthorized:true});clearPrivate();render();}
  catch(error){if(error.name!=='AbortError'){closeDialog();state.dirty=false;enter(state.active);toast('退出未完成，请联网后重试。','error');}}
}

app.addEventListener('input',event=>{
  if(state.saving)return;const target=event.target;if(target.dataset.bind&&state.draft){setPath(state.draft,target.dataset.bind,target.value);state.dirty=true;}
});
app.addEventListener('submit',event=>{
  event.preventDefault();if(event.target.id==='login-form')login(event.target);
  else if(event.target.id==='search-form'){state.query=event.target.elements.query.value.trim();state.page=1;loadProducts();}
  else if(event.target.id==='product-form')saveProduct();else if(event.target.id==='module-form')saveModule();else if(event.target.id==='contact-form')saveContact();
});
app.addEventListener('change',event=>{
  const target=event.target,key=target.dataset.fileAlbum??target.dataset.fileCamera;if(key===undefined)return;
  const queue=state.queues.get(key);if(queue){const excess=queue.add(target.files);if(excess)toast(`最多选择 ${queue.limit} 张，请移除后再添加。`,'error');}target.value='';
});
async function handleClick(event) {
  const button=event.target.closest('button');if(!button||button.disabled||state.saving)return;
  const data=button.dataset;
  if(data.nav){navigate(()=>enter(data.nav));return;}
  if(data.switch){if(state.saving)return;if(state.screen==='product'&&state.draft.archived&&data.switch==='featured'){toast('请先上架款式。');return;}const value=!getPath(state.draft,data.switch);setPath(state.draft,data.switch,value);button.setAttribute('aria-checked',String(value));state.dirty=true;return;}
  if(data.productEdit){await editProduct(data.productEdit);return;}
  if(data.productStatus){const product=state.products.find(item=>item.id===data.productStatus);confirmAction(product.archived?'上架款式？':'下架款式？',product.archived?'上架后款式将重新显示。':'下架后将从主打款式中移除。',async()=>{await api.request('/products/'+encodeURIComponent(product.id)+'/status',{method:'PATCH',body:{archived:!product.archived}});closeDialog();await loadProducts();},{primary:product.archived?'上架':'下架'});return;}
  if(data.productDelete){const product=state.products.find(item=>item.id===data.productDelete);confirmAction('删除款式？',`“${product.name}”将从当前款式中移除。`,async()=>{await api.request('/products/'+encodeURIComponent(product.id),{method:'DELETE'});closeDialog();await loadProducts();},{primary:'删除',danger:true});return;}
  if(data.archived!==undefined){state.archived=data.archived==='1';state.page=1;loadProducts();return;}
  if(data.page){state.page=Number(data.page);loadProducts();window.scrollTo(0,0);return;}
  if(data.module){editModule(data.module);return;}
  if(data.categoryEdit){const category=state.categories.find(item=>item.id===data.categoryEdit);textDialog('编辑分类',category.name,async name=>{const value=await api.request('/categories/'+encodeURIComponent(category.id),{method:'PUT',body:{name}});Object.assign(category,value);render();});return;}
  if(data.categoryDelete){const category=state.categories.find(item=>item.id===data.categoryDelete);confirmAction('删除分类？',`“${category.name}”正在使用时无法删除。`,async()=>{await api.request('/categories/'+encodeURIComponent(category.id),{method:'DELETE'});state.categories=state.categories.filter(item=>item.id!==category.id);if(state.categoryId===category.id)state.categoryId='';render();},{primary:'删除',danger:true});return;}
  if(data.removeHomeItem){confirmAction('移除此条目？','保存模块后生效。',()=>{const key='item-'+data.removeHomeItem;state.queues.get(key)?.dispose();state.queues.delete(key);state.draft.items=state.draft.items.filter(item=>item.id!==data.removeHomeItem);state.dirty=true;render();},{primary:'移除',danger:true});return;}
  if(data.businessIcon!==undefined){const index=Number(data.businessIcon);showDialog({title:'选择业务图标',body:`<div class="icon-choices">${businessIcons.map(name=>`<button type="button" data-icon-choice="${name}" aria-label="${name}" aria-pressed="${state.draft.items[index].icon===name}">${icon(name)}</button>`).join('')}</div>`});dialog.iconIndex=index;return;}
  for(const [attr,method]of [['queueRetry','retry'],['queueCancel','cancel'],['queueRemove','remove'],['queueFirst','first']])if(data[attr]!==undefined){state.queues.get(data[attr])?.[method](data.item);return;}
  if(data.queuePreview!==undefined){const item=state.queues.get(data.queuePreview)?.items.find(item=>item.key===data.item);if(item)showDialog({title:'媒体预览',body:item.kind==='video'?`<video class="preview-image" src="${esc(item.url)}" controls playsinline></video>`:`<img class="preview-image" src="${esc(item.url)}" alt="图片预览">`});return;}
  if(data.chooseAlbum!==undefined){app.querySelector(`[data-file-album="${data.chooseAlbum}"]`)?.click();return;}
  if(data.chooseCamera!==undefined){app.querySelector(`[data-file-camera="${data.chooseCamera}"]`)?.click();return;}
  const action=data.action;if(!action)return;
  if(action==='visitor-preview'){await visitorPreview.open(state.active);return;}
  if(action==='password'){const input=app.querySelector('[name=password]');const showing=input.type==='password';input.type=showing?'text':'password';button.setAttribute('aria-label',showing?'隐藏密码':'显示密码');}
  if(action==='menu')showDialog({title:'更多操作',body:'<div class="option-list"><button class="dialog-option" data-menu="categories">分类管理</button><button class="dialog-option" data-menu="logout">退出登录</button></div>'});
  if(action==='new-product')editProduct();
  if(action==='filter-category')chooseCategory({filter:true});
  if(action==='product-category')chooseCategory();
  if(action==='new-category')createCategory();
  if(action==='close-editor')navigate(()=>{state.navigationSequence++;disposeQueues();state.error='';state.dirty=false;state.screen=state.active;state.draft=null;if(state.active==='products')loadProducts();else if(state.active==='home')loadHome();else loadContact();window.scrollTo(0,0);});
  if(action==='save-product')saveProduct();if(action==='save-module')saveModule();if(action==='resolve-conflict')resolveConflict();
  if(action==='reload'){if(state.active==='products')loadProducts();else if(state.active==='home')loadHome();else loadContact();}
  if(action==='add-home-item')textDialog('新增条目','',title=>{const id=globalThis.crypto?.randomUUID?.()||'item-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);const key=state.homeKey;state.draft.items.push(key==='business'?{id,title,icon:'scissors'}:key==='cooperation'?{id,title,description:''}:{id,title,description:'',mediaIds:[]});if(key==='categories'||key==='featured')createQueue('item-'+id,[],[],1);state.dirty=true;render();},{max:100});
}
app.addEventListener('click',event=>{handleClick(event).catch(error=>{if(error.name!=='AbortError'&&state.merchant)toast(error.message,'error');});});
dialogRoot.addEventListener('click',event=>{
  const target=event.target.closest('button');
  if(event.target.classList.contains('dialog-mask')&&!dialog?.busy){const onClose=dialog?.onClose;closeDialog();onClose?.();return;}
  if(!target||target.disabled)return;const data=target.dataset;
  if(data.dialogClose!==undefined&&!dialog?.busy){const onClose=dialog?.onClose;closeDialog();onClose?.();}
  else if(data.dialogSubmit!==undefined)dialogSubmit();
  else if(data.dialogSecondary!==undefined){if(dialog?.onSecondary)dialog.onSecondary();else closeDialog();}
  else if(data.categoryChoice!==undefined){const filter=dialog.filter,id=data.categoryChoice;closeDialog();if(filter){state.categoryId=id;state.page=1;loadProducts();}else{state.draft.categoryId=id||null;state.dirty=true;render();}}
  else if(data.iconChoice){state.draft.items[dialog.iconIndex].icon=data.iconChoice;state.dirty=true;closeDialog();render();}
  else if(data.menu==='categories'){closeDialog();navigate(()=>{state.navigationSequence++;state.screen='categories';render();});}
  else if(data.menu==='logout'){closeDialog();confirmAction('退出登录？','退出后需要重新输入手机号和密码。',logout,{primary:'退出登录'});}
});
document.addEventListener('keydown',event=>{
  if(!dialog)return;
  if(event.key==='Escape'&&!dialog.busy){event.preventDefault();const onClose=dialog.onClose;closeDialog();onClose?.();return;}
  if(event.key==='Enter'&&event.target.id==='dialog-text'){event.preventDefault();dialogSubmit();return;}
  if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)&&event.target.closest('[role=listbox]')){
    const options=[...event.target.closest('[role=listbox]').querySelectorAll('[role=option]:not(:disabled)')],index=options.indexOf(event.target.closest('[role=option]'));
    if(options.length){event.preventDefault();options[event.key==='Home'?0:event.key==='End'?options.length-1:(index+(event.key==='ArrowDown'?1:-1)+options.length)%options.length].focus();}return;
  }
  if(event.key==='Tab'){
    const focusables=[...dialogRoot.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),[tabindex="0"]')];if(!focusables.length){event.preventDefault();return;}
    const first=focusables[0],last=focusables.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
  }
});
let mediaSessionCheck=false;
app.addEventListener('error',event=>{
  const source=event.target?.currentSrc||event.target?.src||'';
  if(mediaSessionCheck||!state.merchant||!source.startsWith(location.origin+'/api/mobile/media/'))return;
  mediaSessionCheck=true;api.request('/auth/session').catch(()=>{}).finally(()=>{mediaSessionCheck=false;});
},true);
function updateOffline(){document.querySelector('#offline-bar').hidden=navigator.onLine!==false;}
window.addEventListener('online',updateOffline);window.addEventListener('offline',updateOffline);updateOffline();
async function start(){
  try{const value=await api.request('/auth/session',{allowUnauthorized:true});state.merchant=value.merchant;enter('products');}
  catch(error){state.screen='login';state.error=error.status===401?'':error.message;render();}
  if('serviceWorker'in navigator)navigator.serviceWorker.register('/m/sw.js',{scope:'/m/'}).catch(()=>{});
}
start();
