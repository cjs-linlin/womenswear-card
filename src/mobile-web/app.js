import { MobileApi, mediaUrl } from './mobile-api.js';
import { UploadQueue } from './upload-queue.js';
import { buildMobileCardPoster } from './card-poster.js';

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
const POSTER_STYLE_LABELS = [['minimal', '极简封面'], ['gallery', '画册多图'], ['single', '单品推荐']];
const PHONE_STORAGE_KEY = 'card-mobile-phone';
const state = {
  merchant: null, phone: '', screen: 'loading', active: 'products', dirty: false, saving: false, error: '',
  products: [], categories: [], total: 0, page: 1, limit: 20, query: '', categoryId: '', archived: false,
  listLoading: false, listError: '', home: null, contact: null, contactHome: null, queues: new Map(), draft: null, homeKey: '', listSequence: 0, navigationSequence: 0,
  tags: [], tagsLoaded: false, tagsLoading: false, tagsError: '',
  cardSequence: 0, cardData: null, cardHome: null, cardContact: null, cardProducts: [], cardLoading: false, cardError: '',
  cardPoster: '', cardPosterLoading: false, cardPosterError: '', cardPosterSeq: 0, cardAccessBusy: false, cardStyleBusy: false,
};
let dialog = null, toastTimer;

function toast(message, tone = '') {
  const element = document.querySelector('#toast'); clearTimeout(toastTimer); element.textContent = message; element.dataset.tone = tone; element.hidden = false;
  toastTimer = setTimeout(() => { element.hidden = true; }, 3200);
}
function readStoredPhone() { try { return localStorage.getItem(PHONE_STORAGE_KEY) || ''; } catch { return ''; } }
function storePhone(phone) { try { if (phone) localStorage.setItem(PHONE_STORAGE_KEY, phone); } catch { /* storage can be unavailable */ } }
function clearStoredPhone() { try { localStorage.removeItem(PHONE_STORAGE_KEY); } catch { /* storage can be unavailable */ } }
async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back below */ }
  }
  const proxy = document.createElement('textarea');
  proxy.value = text; proxy.setAttribute('readonly', ''); proxy.style.position = 'fixed'; proxy.style.opacity = '0';
  document.body.append(proxy); proxy.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch { copied = false; }
  proxy.remove();
  return copied;
}

function closeDialog() {
  if (!dialog) return;
  const { previous, returnFocus } = dialog; dialog = null; dialogRoot.innerHTML = ''; app.inert = false; document.body.style.overflow = '';
  const target = previous?.isConnected && previous !== document.body ? previous : (returnFocus ? document.querySelector(returnFocus) : null);
  target?.focus?.();
}
function showDialog({ title, body, primary = '', secondary = '', danger = false, onSubmit, onSecondary, onClose, returnFocus = null } = {}) {
  closeDialog();
  const previous = document.activeElement;
  dialog = { previous, returnFocus, onSubmit, onSecondary, onClose, busy: false };
  dialogRoot.innerHTML = `<div class="dialog-mask"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabindex="-1"><header class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2><button class="btn btn-icon btn-quiet" type="button" data-dialog-close aria-label="关闭">${icon('x')}</button></header><div class="dialog-body">${body}<p class="error-text" id="dialog-error" role="alert" hidden></p></div>${primary || secondary ? `<footer class="dialog-foot">${secondary ? `<button type="button" class="btn" data-dialog-secondary>${esc(secondary)}</button>` : ''}${primary ? `<button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-dialog-submit>${esc(primary)}</button>` : ''}</footer>` : ''}</section></div>`;
  app.inert = true; document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => dialogRoot.querySelector('input,textarea,.dialog-option,button[data-dialog-submit],.dialog')?.focus());
}
function openPanel({ title, className = '', body, footer = null, onClick, onInput, onClose } = {}) {
  closeDialog();
  const previous = document.activeElement;
  dialog = { previous, panel: true, busy: false, error: '', title, className, body, footer, onClick, onInput, onClose };
  dialogRoot.innerHTML = `<div class="dialog-mask"><section class="dialog ${esc(className)}" role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabindex="-1"><header class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2><button class="btn btn-icon btn-quiet" type="button" data-dialog-close aria-label="关闭">${icon('x')}</button></header><div class="dialog-body">${body(dialog)}<p class="error-text" data-panel-error role="alert" hidden></p></div>${footer ? `<footer class="dialog-foot">${footer(dialog)}</footer>` : ''}</section></div>`;
  app.inert = true; document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => dialogRoot.querySelector('.dialog input:not([disabled]),.dialog textarea:not([disabled]),.dialog button:not([disabled]),.dialog')?.focus());
}
function refreshPanel(focusSelector) {
  if (!dialog?.panel) return;
  const body = dialogRoot.querySelector('.dialog-body');
  if (body) body.innerHTML = dialog.body(dialog) + `<p class="error-text" data-panel-error role="alert" ${dialog.error ? '' : 'hidden'}>${esc(dialog.error || '')}</p>`;
  const foot = dialogRoot.querySelector('.dialog-foot');
  if (foot && dialog.footer) foot.innerHTML = dialog.footer(dialog);
  const section = dialogRoot.querySelector('.dialog');
  if (section) section.setAttribute('aria-busy', String(Boolean(dialog.busy)));
  if (focusSelector) dialogRoot.querySelector(focusSelector)?.focus();
}
function setPanelBusy(value) {
  if (!dialog) return;
  dialog.busy = Boolean(value);
  dialogRoot.querySelectorAll('button,input,textarea').forEach(node => { node.disabled = Boolean(value); });
  dialogRoot.querySelector('.dialog')?.setAttribute('aria-busy', String(Boolean(value)));
}
function panelFailed(dialogRef, message) {
  if (dialog !== dialogRef) return;
  dialogRef.busy = false; dialogRef.error = message || '操作失败，请重试。';
  setPanelBusy(false);
  refreshPanel();
}
function panelStarted(dialogRef, clearError = true) {
  if (dialog !== dialogRef) return false;
  if (clearError) { dialogRef.error = ''; const errorNode = dialogRoot.querySelector('[data-panel-error]'); if (errorNode) { errorNode.hidden = true; errorNode.textContent = ''; } }
  setPanelBusy(true);
  return true;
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
  api.reset(); state.listSequence++; state.navigationSequence++; state.cardSequence++; state.cardPosterSeq++; disposeQueues(); closeDialog();
  clearStoredPhone();
  Object.assign(state, {
    merchant: null, phone: '', screen: 'login', active: 'products', dirty: false, saving: false, error: '',
    products: [], categories: [], total: 0, page: 1, query: '', categoryId: '', archived: false,
    home: null, contact: null, contactHome: null, draft: null, listError: '',
    tags: [], tagsLoaded: false, tagsLoading: false, tagsError: '',
    cardData: null, cardHome: null, cardContact: null, cardProducts: [], cardLoading: false, cardError: '',
    cardPoster: '', cardPosterLoading: false, cardPosterError: '', cardAccessBusy: false, cardStyleBusy: false,
  });
}
function unauthorized() { const hadSession = Boolean(state.merchant); clearPrivate(); render(); if (hadSession) toast('登录已失效，请重新登录。', 'error'); }
const api = new MobileApi(unauthorized);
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
  return `<nav class="bottom-nav" aria-label="主导航">${[['home','layers','首页'],['products','shirt','款式'],['contact','phone','联系'],['card','heart','名片']].map(([key, name, text]) => `<button type="button" class="nav-item" data-nav="${key}" ${state.active === key ? 'aria-current="page"' : ''}>${icon(name)}<span>${text}</span></button>`).join('')}</nav>`;
}
function header(title, { close = false } = {}) {
  return `<header class="app-header"><div class="header-title"><span class="merchant-name">${esc(state.merchant?.name || '商家工作台')}</span><h1>${esc(title)}</h1></div>${close ? `<button type="button" class="btn btn-icon btn-quiet" data-action="close-editor" aria-label="关闭编辑">${icon('x')}</button>` : `<div class="header-actions"><button type="button" class="btn btn-icon btn-quiet menu-trigger" data-action="menu" aria-label="更多操作">${icon('ellipsis')}</button></div>`}</header>`;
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
function tagsEditorHtml(draft) {
  const selected = new Set(draft.tagIds || []);
  let content;
  if (state.tagsLoading) content = '<div class="loading-inline" role="status"><span class="spinner"></span>正在加载标签</div>';
  else if (state.tagsError) content = `<p class="field-error" role="alert">${esc(state.tagsError)}</p><button type="button" class="btn btn-small" data-action="reload-tags">重试标签</button>`;
  else if (state.tagsLoaded && state.tags.length) content = `<div class="tag-choices" role="group" aria-label="展示标签">${state.tags.map(tag => {
    const active = selected.has(tag.id);
    return `<button type="button" class="tag-chip" data-product-tag="${esc(tag.id)}" role="checkbox" aria-checked="${active}" aria-pressed="${active}">${active ? icon('check') : ''}<span>${esc(tag.name)}</span></button>`;
  }).join('')}</div>`;
  else content = '<p class="hint">还没有标签，可新建后用于访客展示分类。</p>';
  return `<div class="field" data-tags-section><div class="section-heading"><span class="field-label">展示标签</span><button type="button" class="btn btn-small" data-action="new-tag">${icon('plus')}新建标签</button></div>${content}<p class="hint">保存后，访客名片可按这些标签展示款式；不设款数上限。</p></div>`;
}
function renderProductEditor() {
  const draft = state.draft, queue = state.queues.get('product');
  const category = state.categories.find(item => item.id === draft.categoryId)?.name || '未分类';
  app.innerHTML = `<div class="app-shell">${header(draft.id ? '编辑款式' : '新增款式', { close: true })}<form novalidate class="content" id="product-form"><div class="form-panel">${queueSection('product', { label: '款式图片 *', note: '最多 9 张，首图用于主打展示；图片自动压缩。' })}${field('款式名称','name',draft.name,{max:100,required:true})}<div class="field"><span class="field-label">分类</span><button type="button" class="btn" data-action="product-category" aria-haspopup="dialog" style="justify-content:space-between"><span>${esc(category)}</span>${icon('layers')}</button></div>${tagsEditorHtml(draft)}${field('款式简介','description',draft.description,{multiline:true,max:1000})}${switchControl('设为主打','featured',draft.featured)}${draft.archived ? '<p class="hint">下架款式上架后可设为主打。</p>' : ''}${errorHtml()}</div></form>${footer('保存款式','save-product',{disabled:!queue.ready})}</div>`;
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
  if (state.listLoading) { app.innerHTML = `<div class="app-shell">${header('联系')}<main class="content">${loadingHtml()}</main>${navigation()}</div>`; return; }
  if (state.listError) { app.innerHTML = `<div class="app-shell">${header('联系')}<main class="content">${fallback(state.listError,{retry:true,iconName:'phone'})}</main>${navigation()}</div>`; return; }
  const draft = state.draft || {};
  const stored = state.contact || {};
  const hero = state.contactHome?.home?.modules?.hero || {};
  const brandName = hero.name || state.merchant?.name || '名片';
  const preview = `<section class="contact-black-card" data-contact-preview><p class="contact-black-en">${esc(hero.englishName || '')}</p><h2>${esc(brandName)}</h2>${hero.slogan ? `<p class="contact-black-slogan">${esc(hero.slogan)}</p>` : ''}<span class="contact-black-line"></span><div class="contact-black-info">${stored.name ? `<p>联系人 ${esc(stored.name)}</p>` : ''}${stored.phone ? `<p class="contact-black-phone">${esc(stored.phone)}</p>` : '<p class="contact-black-placeholder">尚未填写联系电话</p>'}${stored.wechatId ? `<p>微信号 ${esc(stored.wechatId)}</p>` : ''}${stored.address ? `<p class="contact-black-address">${esc(stored.address)}</p>` : ''}</div>${stored.qrMediaId ? `<img class="contact-black-qr" src="${mediaUrl(stored.qrMediaId)}" alt="联系二维码">` : ''}</section>`;
  const form = `<form novalidate class="content" id="contact-form"><div class="form-panel"><div class="section-heading"><h2 class="field-label">编辑联系方式</h2></div>${field('联系人','name',draft.name,{max:100,autocomplete:'name'})}${field('联系电话','phone',draft.phone,{max:40,required:true,type:'tel',inputmode:'tel',autocomplete:'tel'})}${field('微信号','wechatId',draft.wechatId,{max:80})}${field('地址','address',draft.address,{multiline:true,max:240,autocomplete:'street-address'})}${queueSection('contact-qr',{label:'联系二维码',note:'可选；访客解锁联系方式后可查看。'})}${errorHtml()}<button class="btn btn-primary btn-block" type="submit" data-save ${state.saving ? 'disabled' : ''}>${state.saving ? '<span class="spinner"></span>保存中' : '保存联系方式'}</button></div></form>`;
  app.innerHTML = `<div class="app-shell">${header('联系')}<main class="content contact-content">${preview}${form}</main>${navigation()}</div>`;
}
function cardLink() { return location.origin + '/c/' + encodeURIComponent(state.cardData?.slug || ''); }
function showcaseSummary(card, products) {
  const tags = card?.tags || [];
  const showcase = card?.showcase || { mode: 'all', tabs: [] };
  const hiddenMap = new Map((showcase.tabs || []).map(tab => [tab.tagId, new Set(tab.hiddenProductIds || [])]));
  let selected = tags;
  if (showcase.mode === 'selected') {
    const byId = new Map(tags.map(tag => [tag.id, tag]));
    selected = (showcase.tabs || []).map(tab => byId.get(tab.tagId)).filter(Boolean);
  }
  let productCount = 0;
  for (const tag of selected) {
    const hidden = hiddenMap.get(tag.id) || new Set();
    productCount += products.filter(product => (product.tagIds || []).includes(tag.id) && !hidden.has(product.id)).length;
  }
  return { tags: selected.length, products: productCount };
}
function accountLabel() { return state.phone || state.merchant?.name || '当前账号'; }
function renderCard() {
  const card = state.cardData;
  let content;
  if (state.cardLoading && !card) content = loadingHtml();
  else if (state.cardError && !card) content = fallback(state.cardError, { retry: true, iconName: 'heart' });
  else if (!card) content = loadingHtml();
  else {
    const summary = showcaseSummary(card, state.cardProducts || []);
    const questionnaire = card.questionnaire || { enabled: false, fields: [] };
    const brand = state.cardHome?.home?.modules?.hero?.name || state.merchant?.name || '名片';
    const preview = state.cardPoster
      ? `<img class="card-preview-image" data-card-poster-preview src="${esc(state.cardPoster)}" alt="${esc(brand)} 名片海报" width="750" height="1200">`
      : `<div class="card-preview-placeholder" role="status"><span class="spinner"></span>${state.cardPosterError ? esc(state.cardPosterError) : '正在生成海报预览…'}</div>`;
    content = `<section class="card-hero-panel"><div class="card-preview-frame">${preview}</div><div class="poster-styles" role="group" aria-label="海报样式">${POSTER_STYLE_LABELS.map(([key, label]) => `<button type="button" class="style-option" data-poster-style="${key}" aria-pressed="${card.posterStyle === key}" ${state.cardStyleBusy ? 'disabled' : ''}>${label}</button>`).join('')}</div><p class="card-link-text" data-card-link>${esc(cardLink())}</p><div class="card-actions"><button type="button" class="btn" data-action="card-copy-link">${icon('copy')}复制链接</button><button type="button" class="btn btn-primary" data-action="card-poster-open" ${state.cardPosterLoading ? 'disabled' : ''}>${icon('image')}${state.cardPosterLoading ? '生成中' : '生成海报'}</button></div></section><section class="card-rules" aria-label="名片规则"><button type="button" class="rule-row" data-card-rule="showcase"><span class="rule-icon">${icon('sliders-horizontal')}</span><span class="rule-copy"><strong>对外展示设置</strong><small>${summary.tags} 个标签 / ${summary.products} 款</small></span><span class="rule-chevron" aria-hidden="true">›</span></button><button type="button" class="rule-row" data-card-rule="questionnaire"><span class="rule-icon">${icon('tags')}</span><span class="rule-copy"><strong>访客问卷设置</strong><small>${questionnaire.enabled ? `已开启 · ${questionnaire.fields?.length || 0} 项问题` : '已关闭 · 访客直接查看联系方式'}</small></span><span class="rule-chevron" aria-hidden="true">›</span></button><button type="button" class="rule-row" data-card-rule="notifications"><span class="rule-icon">${icon('send')}</span><span class="rule-copy"><strong>留言通知</strong><small>企业微信群机器人</small></span><span class="rule-chevron" aria-hidden="true">›</span></button><div class="rule-row rule-row-static"><span class="rule-icon">${icon('eye')}</span><span class="rule-copy"><strong>名片对外访问</strong><small>${card.accessEnabled ? '已开启，访客可打开名片' : '已暂停，访客打开链接将不可用'}。暂停后访客打开链接将不可用。</small></span><button type="button" class="switch" role="switch" aria-checked="${Boolean(card.accessEnabled)}" data-card-access aria-label="名片对外访问" ${state.cardAccessBusy ? 'disabled' : ''}><span class="switch-track"></span></button></div></section><section class="card-account"><div class="account-info"><span class="field-label">当前登录账号</span><strong data-account-phone>${esc(accountLabel())}</strong></div><button type="button" class="btn btn-danger" data-action="logout">退出登录</button></section>`;
  }
  app.innerHTML = `<div class="app-shell">${header('名片')}<main class="content card-content">${content}</main>${navigation()}</div>`;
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
  if (state.screen === 'card') return renderCard();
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
  state.navigationSequence++; state.cardSequence++; state.cardPosterSeq++; disposeQueues(); state.error = ''; state.dirty = false; state.screen = screen; state.active = screen; state.draft = null; state.listError = ''; state.tagsError = ''; window.scrollTo(0,0);
  if (screen === 'products') loadProducts(); else if (screen === 'home') loadHome(); else if (screen === 'contact') loadContact(); else if (screen === 'card') loadCard();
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
  try {
    const [value, home] = await Promise.all([
      api.request('/contact'),
      api.request('/home').catch(error => { if (error.status === 401) throw error; return null; }),
    ]);
    if (sequence !== state.listSequence || state.screen !== 'contact') return;
    state.contact = value; state.contactHome = home;
    state.draft = { name:value.name || '', phone:value.phone || '', wechatId:value.wechatId || '', address:value.address || '', qrMediaId:value.qrMediaId || '' };
    const existing = state.queues.get('contact-qr');
    if (existing) { existing.dispose(); state.queues.delete('contact-qr'); }
    createQueue('contact-qr', state.draft.qrMediaId ? [state.draft.qrMediaId] : [], value.assets || [], 1);
  } catch (error) { if (sequence !== state.listSequence || error.name === 'AbortError' || !state.merchant) return; state.listError = error.message; }
  finally { if (sequence === state.listSequence && state.screen === 'contact') { state.listLoading = false; render(); } }
}
async function editProduct(id) {
  const sequence=++state.navigationSequence,merchant=state.merchant,sourceScreen=state.screen;
  const current=()=>state.navigationSequence===sequence&&state.merchant===merchant&&state.screen===sourceScreen;
  try {
    const tagsPromise = api.request('/tags').then(value => ({ items: Array.isArray(value?.items) ? value.items : null })).catch(error => ({ error }));
    const [value,categories,tagsResult] = await Promise.all([
      id ? api.request('/products/' + encodeURIComponent(id)) : Promise.resolve({product:{name:'',description:'',categoryId:null,mediaIds:[],featured:false,sku:'',tagIds:[]}}),
      api.request('/categories'),
      tagsPromise,
    ]);
    if(!current())return;
    state.categories = categories.items;
    if (tagsResult.error) {
      if (tagsResult.error.status === 401) return;
      state.tags = []; state.tagsError = tagsResult.error.message || '标签读取失败。'; state.tagsLoaded = false; state.tagsLoading = false;
    } else if (Array.isArray(tagsResult.items)) {
      state.tags = tagsResult.items; state.tagsError = ''; state.tagsLoaded = true; state.tagsLoading = false;
    } else {
      state.tags = []; state.tagsError = '标签读取异常，请重试。'; state.tagsLoaded = false; state.tagsLoading = false;
    }
    disposeQueues(); state.draft = clone(value.product);
    state.draft.tagIds = [...new Set((state.draft.tagIds || []).filter(tagId => typeof tagId === 'string'))];
    state.screen = 'product'; state.error = ''; state.dirty = false;
    createQueue('product',state.draft.mediaIds,state.draft.assets,9); render(); window.scrollTo(0,0);
  } catch (error) { if (error.name !== 'AbortError' && current()) toast(error.message,'error'); }
}
async function reloadProductTags() {
  if (state.screen !== 'product') return;
  state.tagsLoading = true; state.tagsError = ''; render();
  try {
    const value = await api.request('/tags');
    if (state.screen !== 'product') return;
    state.tags = Array.isArray(value?.items) ? value.items : [];
    state.tagsLoaded = true; state.tagsLoading = false; state.tagsError = ''; render();
  } catch (error) {
    if (error.name === 'AbortError' || !state.merchant || state.screen !== 'product') return;
    state.tagsLoading = false; state.tagsLoaded = false; state.tagsError = error.message || '标签读取失败。'; render();
  }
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
  const draft=state.draft;
  const tagIds = state.tagsLoaded ? (draft.tagIds || []).filter(tagId => state.tags.some(tag => tag.id === tagId)) : (draft.tagIds || []);
  const body={name:draft.name,description:draft.description,categoryId:draft.categoryId||null,mediaIds:queue.mediaIds,featured:Boolean(draft.featured),sku:draft.sku||'',tagIds};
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
  const queue=state.queues.get('contact-qr');
  if(queue && !queue.ready){state.error='请等待二维码上传完成。';render();return;}
  state.saving=true;state.error='';render();
  try{
    const draft=state.draft||{};
    const qrMediaId=queue ? (queue.mediaIds[0] || '') : (draft.qrMediaId || '');
    const value=await api.request('/contact',{method:'PUT',body:{schemaVersion:2,name:draft.name||'',phone:draft.phone||'',wechatId:draft.wechatId||'',address:draft.address||'',qrMediaId}});
    if(!state.merchant)return;
    state.contact=value;state.saving=false;state.dirty=false;state.draft={...draft,qrMediaId:value.qrMediaId||''};render();toast('联系方式已保存');
  }
  catch(error){if(error.name!=='AbortError'&&state.merchant){state.saving=false;state.error=error.message;render();}}
}
function notificationErrorText(error) {
  const messages = {
    invalid_wecom_address: '请粘贴企业微信群机器人生成的完整 Webhook 地址。',
    invalid_notification_settings: '请检查接收群名称与设置后重试。',
    notification_changed: '通知设置已更新，请重新打开后再操作。',
    notification_not_bound: '请先绑定企业微信群。',
    notification_test_required: '请先发送测试消息并确认群内收到，再开启通知。',
    notification_not_enabled: '请先保存企业微信群绑定。',
    notification_test_running: '测试通知正在发送，请稍后查看结果。',
    notification_rate_limited: '这一分钟内通知任务已满，请稍后再测试。',
    wecom_unavailable: 'WeCom 通道暂不可用，请联系平台管理员。',
  };
  return messages[error?.code] || error?.message || '操作失败，请重试。';
}
function notificationExampleText(questionnaire) {
  const fields = Array.isArray(questionnaire?.fields) ? questionnaire.fields : [];
  const brand = state.cardHome?.home?.modules?.hero?.name || state.merchant?.name || '名片';
  const lines = ['名片工具 · 新留言', `账号：${brand}`, `来源：访客名片 ${state.cardData?.slug || ''}`, '提交时间：2026-12-15 12:00'];
  for (const field of fields) lines.push(`${field.label}：示例内容`);
  if (!fields.length) lines.push('（当前问卷没有问题字段）');
  return lines.join('\n');
}
function openShowcasePanel() {
  const card = state.cardData; if (!card) return;
  const tagList = Array.isArray(card.tags) ? card.tags : [];
  const products = state.cardProducts || [];
  const saved = card.showcase || { mode: 'all', tabs: [] };
  const savedHidden = new Map((saved.tabs || []).map(tab => [tab.tagId, new Set(tab.hiddenProductIds || [])]));
  const selected = new Set(saved.mode === 'selected'
    ? (saved.tabs || []).map(tab => tab.tagId).filter(id => tagList.some(tag => tag.id === id))
    : tagList.map(tag => tag.id));
  const hidden = new Map();
  for (const tag of tagList) hidden.set(tag.id, new Set(savedHidden.get(tag.id) || []));
  const productsFor = tagId => products.filter(product => (product.tagIds || []).includes(tagId));
  function counts() {
    const selectedTags = tagList.filter(tag => selected.has(tag.id));
    let productCount = 0;
    for (const tag of selectedTags) {
      const hiddenSet = hidden.get(tag.id) || new Set();
      productCount += productsFor(tag.id).filter(product => !hiddenSet.has(product.id)).length;
    }
    return { tags: selectedTags.length, products: productCount };
  }
  function bodyHtml() {
    const summary = counts();
    return `<p class="panel-desc">选择展示标签，可隐藏单个款式；不设款数上限。</p><div class="showcase-summary" data-showcase-summary>当前展示 ${summary.tags} 个标签 / ${summary.products} 款</div>${selected.size === 0 ? '<p class="field-error">未选择任何标签，访客前端将不显示款式。</p>' : ''}${tagList.length ? tagList.map(tag => {
      const isSelected = selected.has(tag.id);
      const hiddenSet = hidden.get(tag.id) || new Set();
      const items = productsFor(tag.id);
      return `<section class="showcase-tag"><div class="showcase-tag-head"><button type="button" class="check-chip" role="checkbox" aria-checked="${isSelected}" data-showcase-tag="${esc(tag.id)}">${isSelected ? icon('check') : ''}<span>${esc(tag.name)}</span></button><span class="hint">${items.filter(product => !hiddenSet.has(product.id)).length} 款</span></div>${isSelected ? `<div class="showcase-products">${items.length ? items.map(product => {
        const isHidden = hiddenSet.has(product.id);
        const value = tag.id + ':' + product.id;
        return `<div class="showcase-product"><span class="showcase-product-name">${esc(product.name)}</span><button type="button" class="btn btn-small ${isHidden ? 'is-hidden' : ''}" data-showcase-product="${esc(value)}" aria-pressed="${isHidden}">${isHidden ? '隐藏中 · 点击展示' : '展示中 · 点击隐藏'}</button></div>`;
      }).join('') : '<p class="hint">该标签下暂无款式</p>'}</div><button type="button" class="btn btn-small" data-showcase-all="${esc(tag.id)}" ${hiddenSet.size ? '' : 'disabled'}>全部展示</button>` : ''}</section>`;
    }).join('') : '<p class="hint">还没有展示标签，请先在款式编辑中新建标签。</p>'}`;
  }
  function footerHtml() { return `<button type="button" class="btn" data-dialog-close>取消</button><button type="button" class="btn" data-showcase-reset>重置为全部展示</button><button type="button" class="btn btn-primary" data-showcase-save>保存设置</button>`; }
  async function save(dialogRef) {
    if (!panelStarted(dialogRef)) return;
    const showcase = {
      mode: 'selected',
      tabs: tagList.filter(tag => selected.has(tag.id)).map(tag => ({ tagId: tag.id, hiddenProductIds: [...(hidden.get(tag.id) || [])] })),
    };
    try {
      const value = await api.request('/card', { method: 'PUT', body: { showcase } });
      if (dialog !== dialogRef) return;
      state.cardData = value; closeDialog(); toast('对外展示设置已保存'); render();
    } catch (error) {
      if (error.name === 'AbortError' || error.status === 401) return;
      panelFailed(dialogRef, error.message || '保存失败，请重试。');
    }
  }
  openPanel({
    title: '对外展示设置', className: 'dialog-drawer', body: bodyHtml, footer: footerHtml,
    onClick(button, dialogRef) {
      if (dialogRef.busy) return true;
      const data = button.dataset;
      if (data.showcaseTag !== undefined) {
        const id = data.showcaseTag;
        if (selected.has(id)) selected.delete(id); else selected.add(id);
        refreshPanel(`[data-showcase-tag="${id}"]`); return true;
      }
      if (data.showcaseProduct !== undefined) {
        const separator = data.showcaseProduct.indexOf(':');
        const tagId = data.showcaseProduct.slice(0, separator);
        const productId = data.showcaseProduct.slice(separator + 1);
        const hiddenSet = hidden.get(tagId) || new Set(); hidden.set(tagId, hiddenSet);
        if (hiddenSet.has(productId)) hiddenSet.delete(productId); else hiddenSet.add(productId);
        refreshPanel(`[data-showcase-product="${data.showcaseProduct}"]`); return true;
      }
      if (data.showcaseAll !== undefined) {
        hidden.get(data.showcaseAll)?.clear();
        refreshPanel(`[data-showcase-all="${data.showcaseAll}"]`); return true;
      }
      if (data.showcaseReset !== undefined) {
        for (const tag of tagList) { selected.add(tag.id); hidden.get(tag.id)?.clear(); }
        refreshPanel('[data-showcase-summary]'); return true;
      }
      if (data.showcaseSave !== undefined) { void save(dialogRef); return true; }
      return false;
    },
  });
}
function newQuestionnaireFieldId() {
  const random = globalThis.crypto?.randomUUID?.()?.replaceAll('-', '').slice(0, 10) || Math.random().toString(36).slice(2, 12);
  return 'field-' + random;
}
function openQuestionnairePanel() {
  const card = state.cardData; if (!card) return;
  const draft = clone(card.questionnaire || { enabled: true, fields: [] });
  if (!Array.isArray(draft.fields)) draft.fields = [];
  draft.enabled = draft.enabled === true;
  draft.fields = draft.fields.map(field => ({ id: String(field.id || newQuestionnaireFieldId()), label: String(field.label || ''), required: field.required === true }));
  function bodyHtml() {
    return `<div class="switch-row"><span>启用访客问卷</span><button type="button" class="switch" role="switch" aria-checked="${draft.enabled}" data-questionnaire-enabled aria-label="启用访客问卷"><span class="switch-track"></span></button></div>${draft.enabled ? '<p class="hint">访客填写问卷后解锁联系方式；可按需设置必填或选填。</p>' : '<p class="hint">访客无需填写，直接查看联系方式。</p>'}<div class="questionnaire-fields">${draft.fields.map((field, index) => `<div class="questionnaire-row" data-questionnaire-row="${index}"><label class="field"><span class="field-label">问题 ${index + 1}</span><input data-q-label="${index}" value="${esc(field.label)}" maxlength="40" autocomplete="off" placeholder="例如：您的称呼"></label><div class="questionnaire-row-actions"><button type="button" class="btn btn-small ${field.required ? 'btn-active' : ''}" data-q-required="${index}" aria-pressed="${field.required}">${field.required ? '必填' : '选填'}</button><button type="button" class="btn btn-icon btn-quiet" data-q-delete="${index}" aria-label="删除问题 ${index + 1}">${icon('trash-2')}</button></div></div>`).join('')}</div><button type="button" class="btn btn-block" data-q-add ${draft.fields.length >= 6 ? 'disabled' : ''}>${icon('plus')}新增问题</button>${draft.fields.length >= 6 ? '<p class="hint">最多 6 项问题，已达到上限。</p>' : ''}`;
  }
  function footerHtml() { return `<button type="button" class="btn" data-dialog-close>取消</button><button type="button" class="btn btn-primary" data-questionnaire-save>保存问卷</button>`; }
  async function save(dialogRef) {
    const labels = draft.fields.map(field => field.label.replace(/[\u0000-\u001f\u007f]/g, '').trim());
    let validation = '';
    if (draft.fields.length > 6) validation = '最多只能设置 6 项问题。';
    else if (labels.some(label => !label)) validation = '请填写每个问题的文案。';
    else if (labels.some(label => Array.from(label).length > 40)) validation = '问题文案最多 40 字。';
    else {
      const seen = new Set();
      for (const label of labels) {
        const key = label.toLocaleLowerCase();
        if (seen.has(key)) { validation = '问题文案不能重复。'; break; }
        seen.add(key);
      }
    }
    if (validation) { if (dialog === dialogRef) { dialogRef.error = validation; refreshPanel(); } return; }
    if (!panelStarted(dialogRef)) return;
    const fields = draft.fields.map((field, index) => ({ id: field.id, label: labels[index], required: Boolean(field.required) }));
    try {
      const value = await api.request('/card/questionnaire', { method: 'PUT', body: { enabled: draft.enabled, fields } });
      if (dialog !== dialogRef) return;
      state.cardData = value; closeDialog(); toast('访客问卷已保存'); render();
    } catch (error) {
      if (error.name === 'AbortError' || error.status === 401) return;
      panelFailed(dialogRef, error.code === 'visitor_questionnaire_invalid' ? '请检查问卷内容后重试。' : (error.message || '保存失败，请重试。'));
    }
  }
  openPanel({
    title: '访客问卷设置', className: 'dialog-drawer', body: bodyHtml, footer: footerHtml,
    onInput(event) {
      const target = event.target;
      if (target.dataset.qLabel !== undefined) {
        const field = draft.fields[Number(target.dataset.qLabel)];
        if (field) field.label = target.value;
      }
    },
    onClick(button, dialogRef) {
      if (dialogRef.busy) return true;
      const data = button.dataset;
      if (data.questionnaireEnabled !== undefined) {
        draft.enabled = !draft.enabled;
        refreshPanel('[data-questionnaire-enabled]'); return true;
      }
      if (data.qRequired !== undefined) {
        const field = draft.fields[Number(data.qRequired)];
        if (field) field.required = !field.required;
        refreshPanel(`[data-q-required="${Number(data.qRequired)}"]`); return true;
      }
      if (data.qDelete !== undefined) {
        const index = Number(data.qDelete);
        draft.fields.splice(index, 1);
        refreshPanel(draft.fields.length ? `[data-q-label="${Math.min(index, draft.fields.length - 1)}"]` : '[data-q-add]'); return true;
      }
      if (data.qAdd !== undefined) {
        if (draft.fields.length >= 6) return true;
        draft.fields.push({ id: newQuestionnaireFieldId(), label: '', required: false });
        refreshPanel(`[data-q-label="${draft.fields.length - 1}"]`); return true;
      }
      if (data.questionnaireSave !== undefined) { void save(dialogRef); return true; }
      return false;
    },
  });
}
function openNotificationPanel() {
  const card = state.cardData; if (!card) return;
  const view = { loading: true, error: '', settings: null, groupName: '', webhookUrl: '', enabled: false, notice: '', noticeTone: '' };
  const bound = () => view.settings?.mode === 'wecom' && Boolean(view.settings?.revision);
  function statusLabel(settings) {
    if (!settings) return '—';
    if (settings.mode !== 'wecom') return '未绑定企业微信群';
    if (settings.status === 'verified') return '已验证';
    if (settings.status === 'failed') return '测试失败';
    if (settings.status === 'unavailable') return '通道不可用';
    if (settings.status === 'unverified') return '待测试';
    return '已绑定';
  }
  function testLabel(result) {
    return { succeeded: '已送达', failed: '发送失败', unknown: '结果未知' }[result] || '尚未测试';
  }
  function bodyHtml() {
    if (view.loading) return loadingHtml();
    if (view.error) return `<p class="field-error" role="alert">${esc(view.error)}</p><button type="button" class="btn" data-notification-retry>重试</button>`;
    const settings = view.settings;
    const isBound = bound();
    return `<p class="panel-desc">留言通知仅支持企业微信群机器人。访客提交问卷后，系统会把留言发送到绑定的企业微信群。</p><div class="notification-status-line"><span class="pill" data-notification-status-chip>${esc(statusLabel(settings))}</span><span class="hint">${isBound ? '已绑定：' + esc(settings.groupName) : '尚未绑定企业微信群'}</span><span class="hint">最近测试：${esc(testLabel(settings.lastTestResult))}</span></div><div class="switch-row"><span>开启留言通知</span><button type="button" class="switch" role="switch" aria-checked="${view.enabled}" data-notification-enabled aria-label="开启留言通知"><span class="switch-track"></span></button></div><label class="field"><span class="field-label">接收群名称备注</span><input data-notification-group value="${esc(view.groupName)}" maxlength="80" autocomplete="off" placeholder="例如：女装客服群"></label><label class="field"><span class="field-label">群机器人 Webhook 地址</span><input data-notification-webhook type="password" value="${esc(view.webhookUrl)}" maxlength="512" autocomplete="off" placeholder="${isBound ? '已绑定，如需更换请粘贴新的 Webhook 地址' : '粘贴企业微信群机器人 Webhook 地址'}"><span class="hint">${isBound ? '已绑定，如需更换请粘贴新的 Webhook 地址；原地址不会回显。' : '首次绑定需填写群名称与 Webhook 地址。'}</span></label><details class="notification-guide"><summary>如何获取企业微信群 Webhook？</summary><ol><li>在企业微信群中打开「群机器人」。</li><li>点击「添加机器人」，选择自定义机器人。</li><li>复制机器人 Webhook 地址并粘贴到上方。</li></ol><p class="hint">本项目仅支持企业微信群机器人。</p></details>${view.notice ? `<p class="status-text ${view.noticeTone === 'error' ? 'field-error' : ''}" data-notification-notice role="status">${esc(view.notice)}</p>` : ''}<section class="notification-example" data-notification-example><h3>通知示例</h3><pre>${esc(notificationExampleText(card.questionnaire))}</pre></section>`;
  }
  function footerHtml() { return `<button type="button" class="btn" data-dialog-close>关闭</button><button type="button" class="btn" data-notification-test ${view.loading || view.error ? 'disabled' : ''}>发送测试</button><button type="button" class="btn btn-primary" data-notification-save ${view.loading || view.error ? 'disabled' : ''}>${bound() ? '保存设置' : '保存绑定'}</button>`; }
  async function loadSettings(dialogRef) {
    view.loading = true; view.error = ''; refreshPanel();
    try {
      const settings = await api.request('/notifications');
      if (dialog !== dialogRef) return;
      view.settings = settings;
      view.groupName = settings.groupName || '';
      view.webhookUrl = '';
      view.enabled = settings.mode === 'wecom' && settings.enabled === true;
      view.notice = ''; view.noticeTone = ''; view.loading = false;
      refreshPanel();
    } catch (error) {
      if (dialog !== dialogRef || error.name === 'AbortError') return;
      if (error.status === 401) return;
      view.loading = false; view.error = error.message || '通知设置读取失败。';
      refreshPanel();
    }
  }
  async function save(dialogRef) {
    if (dialogRef.busy) return;
    const settings = view.settings;
    const groupName = view.groupName.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    const webhookUrl = view.webhookUrl.trim();
    if (!groupName) { if (dialog === dialogRef) { dialogRef.error = '请填写接收群名称。'; refreshPanel('[data-notification-group]'); } return; }
    if (groupName.length > 80) { if (dialog === dialogRef) { dialogRef.error = '接收群名称最多 80 个字符。'; refreshPanel('[data-notification-group]'); } return; }
    const isBound = settings?.mode === 'wecom' && Boolean(settings?.revision);
    let body;
    if (webhookUrl) {
      body = { mode: 'wecom', revision: settings?.revision ?? null, enabled: false, groupName, webhookUrl };
    } else {
      if (!isBound) { if (dialog === dialogRef) { dialogRef.error = '首次绑定需填写群名称与企业微信群 Webhook 地址。'; refreshPanel('[data-notification-webhook]'); } return; }
      if (groupName !== settings.groupName) { if (dialog === dialogRef) { dialogRef.error = '修改群名称需粘贴新的 Webhook 地址一同保存。'; refreshPanel('[data-notification-group]'); } return; }
      body = { mode: 'wecom', revision: settings.revision, enabled: Boolean(view.enabled), groupName: settings.groupName };
    }
    if (!panelStarted(dialogRef)) return;
    view.notice = ''; view.noticeTone = '';
    try {
      const value = await api.request('/notifications', { method: 'PUT', body });
      if (dialog !== dialogRef) return;
      view.settings = value;
      view.groupName = value.groupName || groupName;
      view.webhookUrl = '';
      view.enabled = value.mode === 'wecom' && value.enabled === true;
      view.notice = value.enabled ? '已开启留言通知。' : (value.mode === 'wecom' ? '企业微信群已绑定，请发送测试确认后再开启通知。' : '通知设置已保存。');
      view.noticeTone = '';
      setPanelBusy(false);
      refreshPanel();
    } catch (error) {
      if (error.name === 'AbortError' || error.status === 401) return;
      if (error.code === 'notification_test_required') view.enabled = false;
      panelFailed(dialogRef, notificationErrorText(error));
    }
  }
  async function test(dialogRef) {
    if (dialogRef.busy) return;
    const settings = view.settings;
    if (!settings || settings.mode !== 'wecom' || !settings.revision) {
      if (dialog === dialogRef) { dialogRef.error = '请先保存企业微信群绑定后再发送测试。'; refreshPanel('[data-notification-webhook]'); }
      return;
    }
    if (!panelStarted(dialogRef)) return;
    view.notice = ''; view.noticeTone = '';
    try {
      const value = await api.request('/notifications/test', { method: 'POST', body: { revision: settings.revision } });
      if (dialog !== dialogRef) return;
      view.settings = value;
      view.enabled = value.mode === 'wecom' && value.enabled === true;
      view.notice = value.lastTestResult === 'succeeded' || value.status === 'verified'
        ? '测试消息已发送，请确认企业微信群已收到。'
        : `测试未完成：${testLabel(value.lastTestResult)}`;
      view.noticeTone = value.lastTestResult === 'succeeded' || value.status === 'verified' ? '' : 'error';
      setPanelBusy(false);
      refreshPanel();
    } catch (error) {
      if (error.name === 'AbortError' || error.status === 401) return;
      panelFailed(dialogRef, notificationErrorText(error));
    }
  }
  openPanel({
    title: '留言通知', className: 'dialog-drawer', body: bodyHtml, footer: footerHtml,
    onInput(event) {
      const target = event.target;
      if (target.dataset.notificationGroup !== undefined) view.groupName = target.value;
      else if (target.dataset.notificationWebhook !== undefined) view.webhookUrl = target.value;
    },
    onClick(button, dialogRef) {
      if (!dialogRef || dialog !== dialogRef) return false;
      const data = button.dataset;
      if (data.notificationRetry !== undefined) { void loadSettings(dialogRef); return true; }
      if (dialogRef.busy) return true;
      if (data.notificationEnabled !== undefined) {
        view.enabled = !view.enabled;
        refreshPanel('[data-notification-enabled]'); return true;
      }
      if (data.notificationSave !== undefined) { void save(dialogRef); return true; }
      if (data.notificationTest !== undefined) { void test(dialogRef); return true; }
      return false;
    },
  });
  const dialogRef = dialog;
  void loadSettings(dialogRef);
}
async function readAllCardProducts() {
  const items = [], ids = new Set();
  let page = 1, total = Infinity;
  while (items.length < total) {
    const value = await api.request('/products?' + new URLSearchParams({ archived: '0', page: String(page), limit: '100' }));
    if (!Array.isArray(value?.items) || !Number.isSafeInteger(value?.total) || value.total < 0) throw new Error('款式读取异常，请重试。');
    total = value.total;
    if (!value.items.length && items.length < total) throw new Error('款式资料已变化，请重新打开名片页。');
    let added = 0;
    for (const item of value.items) if (!ids.has(item.id)) { ids.add(item.id); items.push(item); added++; }
    if (!added && items.length < total) throw new Error('款式资料已变化，请重新打开名片页。');
    page++;
  }
  return items.filter(item => !item.archived);
}
async function ensureCardPoster() {
  if (!state.cardData || state.screen !== 'card') return '';
  const sequence = ++state.cardPosterSeq;
  state.cardPosterLoading = true; state.cardPosterError = '';
  try {
    const dataUrl = await buildMobileCardPoster({
      style: state.cardData.posterStyle || 'minimal', slug: state.cardData.slug, url: cardLink(),
      home: state.cardHome?.home || {}, contact: state.cardContact || {},
      merchantName: state.merchant?.name || '', products: state.cardProducts || [],
    });
    if (sequence !== state.cardPosterSeq) return '';
    state.cardPoster = dataUrl; state.cardPosterLoading = false; state.cardPosterError = '';
    return dataUrl;
  } catch (error) {
    if (sequence !== state.cardPosterSeq) return '';
    state.cardPosterLoading = false; state.cardPosterError = error.message || '海报预览生成失败。';
    return '';
  }
}
async function loadCard() {
  const sequence = ++state.cardSequence;
  state.cardPosterSeq++;
  state.cardLoading = true; state.cardError = ''; state.cardPoster = ''; state.cardPosterError = ''; state.cardPosterLoading = false;
  state.cardData = null; state.cardHome = null; state.cardContact = null; state.cardProducts = [];
  state.cardAccessBusy = false; state.cardStyleBusy = false;
  render();
  try {
    const [card, home, contact, products] = await Promise.all([
      api.request('/card'), api.request('/home'), api.request('/contact'), readAllCardProducts(),
    ]);
    if (sequence !== state.cardSequence || state.screen !== 'card') return;
    state.cardData = card; state.cardHome = home; state.cardContact = contact; state.cardProducts = products;
    state.cardLoading = false; state.cardPosterLoading = true; render();
    await ensureCardPoster();
    if (sequence === state.cardSequence && state.screen === 'card') render();
  } catch (error) {
    if (sequence !== state.cardSequence || error.name === 'AbortError' || !state.merchant) return;
    state.cardLoading = false; state.cardError = error.message; render();
  }
}
async function setPosterStyle(style) {
  if (state.cardStyleBusy || !state.cardData || state.cardData.posterStyle === style) return;
  state.cardStyleBusy = true; render();
  try {
    const value = await api.request('/card', { method: 'PUT', body: { posterStyle: style } });
    if (!state.merchant || state.screen !== 'card') return;
    state.cardData = value; state.cardPoster = ''; state.cardStyleBusy = false; state.cardPosterLoading = true; render();
    await ensureCardPoster();
    if (state.screen !== 'card') return;
    state.cardPosterLoading = false; render(); toast('海报样式已保存');
  } catch (error) {
    if (error.name === 'AbortError' || !state.merchant) return;
    state.cardStyleBusy = false; render(); toast(error.message || '保存失败，请重试。', 'error');
  }
}
async function toggleCardAccess() {
  if (state.cardAccessBusy || !state.cardData) return;
  const previous = state.cardData.accessEnabled;
  const next = !previous;
  state.cardAccessBusy = true; state.cardData = { ...state.cardData, accessEnabled: next }; render();
  try {
    const value = await api.request('/card', { method: 'PUT', body: { accessEnabled: next } });
    if (!state.merchant || state.screen !== 'card') return;
    state.cardData = value; state.cardAccessBusy = false; render();
    toast(next ? '已恢复访客访问' : '已暂停访客访问');
  } catch (error) {
    if (error.name === 'AbortError' || !state.merchant) return;
    state.cardAccessBusy = false; state.cardData = { ...state.cardData, accessEnabled: previous }; render();
    toast(error.message || '保存失败，请重试。', 'error');
  }
}
async function openCardPosterModal() {
  if (!state.cardData) return;
  state.cardPosterLoading = true; render();
  let dataUrl = state.cardPoster;
  if (!dataUrl) dataUrl = await ensureCardPoster();
  if (state.screen !== 'card') return;
  state.cardPosterLoading = false; render();
  if (!dataUrl) { toast(state.cardPosterError || '海报生成失败，请重试。', 'error'); return; }
  const brand = state.cardHome?.home?.modules?.hero?.name || state.merchant?.name || '名片';
  showDialog({
    title: '名片海报', returnFocus: '[data-action="card-poster-open"]',
    body: `<img class="card-poster-image" id="card-poster-image" src="${esc(dataUrl)}" alt="${esc(brand)} 名片海报"><p class="poster-hint">长按图片保存到相册</p><a class="btn btn-primary btn-block" id="card-poster-download" download="card-poster.png" href="${esc(dataUrl)}">下载图片</a>`,
  });
}
async function login(form) {
  if(state.saving)return; const phone=form.elements.phone.value.trim(),password=form.elements.password.value;
  if(!/^1[3-9][0-9]{9}$/.test(phone)){state.error='请输入有效的 11 位手机号。';render();return;}
  if(password.length<12||password.length>128||!password.trim()||/[\u0000-\u001F\u007F]/.test(password)){state.error='密码需要 12–128 个字符。';render();return;}
  state.saving=true;state.error='';const button=form.querySelector('[type=submit]');button.disabled=true;button.innerHTML='<span class="spinner"></span>登录中';form.elements.password.value='';
  try{const value=await api.request('/auth/login',{method:'POST',body:{phone,password},allowUnauthorized:true});api.reset();state.merchant=value.merchant;state.phone=phone;storePhone(phone);state.saving=false;enter('products');}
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
  if(data.posterStyle){await setPosterStyle(data.posterStyle);return;}
  if(data.cardRule){if(data.cardRule==='showcase')openShowcasePanel();else if(data.cardRule==='questionnaire')openQuestionnairePanel();else if(data.cardRule==='notifications')openNotificationPanel();return;}
  if(data.cardAccess!==undefined){await toggleCardAccess();return;}
  if(data.productTag){if(!state.draft)return;const id=data.productTag;const selected=state.draft.tagIds||[];const exists=selected.includes(id);state.draft.tagIds=exists?selected.filter(tagId=>tagId!==id):[...selected,id];const active=!exists;button.setAttribute('aria-pressed',String(active));button.setAttribute('aria-checked',String(active));button.innerHTML=(active?icon('check'):'')+`<span>${esc(state.tags.find(tag=>tag.id===id)?.name||'')}</span>`;state.dirty=true;return;}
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
  if(action==='password'){const input=app.querySelector('[name=password]');const showing=input.type==='password';input.type=showing?'text':'password';button.setAttribute('aria-label',showing?'隐藏密码':'显示密码');}
  if(action==='menu')showDialog({title:'更多操作',body:'<div class="option-list"><button class="dialog-option" data-menu="categories">分类管理</button><button class="dialog-option" data-menu="logout">退出登录</button></div>'});
  if(action==='logout'){confirmAction('退出登录？','退出后需要重新输入手机号和密码。',logout,{primary:'退出登录'});return;}
  if(action==='new-product')editProduct();
  if(action==='new-tag'){textDialog('新建标签','',async name=>{const value=await api.request('/tags',{method:'POST',body:{name}});let items=null;try{const result=await api.request('/tags');items=Array.isArray(result?.items)?result.items:null;}catch(error){if(error.status===401)throw error;}if(items){state.tags=items;state.tagsLoaded=true;}else{state.tags=[...state.tags.filter(tag=>tag.id!==value.id),{id:value.id,name:value.name,count:0}];state.tagsLoaded=true;}state.tagsError='';if(state.draft){state.draft.tagIds=[...new Set([...(state.draft.tagIds||[]),value.id])];state.dirty=true;}if(state.screen==='product')render();},{label:'标签名称',max:40});return;}
  if(action==='reload-tags'){await reloadProductTags();return;}
  if(action==='filter-category')chooseCategory({filter:true});
  if(action==='product-category')chooseCategory();
  if(action==='new-category')createCategory();
  if(action==='close-editor')navigate(()=>{state.navigationSequence++;disposeQueues();state.error='';state.dirty=false;state.screen=state.active;state.draft=null;if(state.active==='products')loadProducts();else if(state.active==='home')loadHome();else if(state.active==='contact')loadContact();else if(state.active==='card')loadCard();window.scrollTo(0,0);});
  if(action==='save-product')saveProduct();if(action==='save-module')saveModule();if(action==='resolve-conflict')resolveConflict();
  if(action==='card-copy-link'){const url=cardLink();const copied=await copyText(url);toast(copied?'已复制名片链接':'复制失败，请手动复制链接',copied?'':'error');return;}
  if(action==='card-poster-open'){await openCardPosterModal();return;}
  if(action==='reload'){if(state.active==='products')loadProducts();else if(state.active==='home')loadHome();else if(state.active==='contact')loadContact();else if(state.active==='card')loadCard();}
  if(action==='add-home-item')textDialog('新增条目','',title=>{const id=globalThis.crypto?.randomUUID?.()||'item-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);const key=state.homeKey;state.draft.items.push(key==='business'?{id,title,icon:'scissors'}:key==='cooperation'?{id,title,description:''}:{id,title,description:'',mediaIds:[]});if(key==='categories'||key==='featured')createQueue('item-'+id,[],[],1);state.dirty=true;render();},{max:100});
}
app.addEventListener('click',event=>{handleClick(event).catch(error=>{if(error.name!=='AbortError'&&state.merchant)toast(error.message,'error');});});
dialogRoot.addEventListener('input',event=>{if(dialog?.panel&&dialog.onInput)dialog.onInput(event);});
dialogRoot.addEventListener('click',event=>{
  const target=event.target.closest('button');
  if(event.target.classList.contains('dialog-mask')&&!dialog?.busy){const onClose=dialog?.onClose;closeDialog();onClose?.();return;}
  if(!target||target.disabled)return;
  if(dialog?.panel&&typeof dialog.onClick==='function'&&dialog.onClick(target,dialog))return;
  const data=target.dataset;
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
  try{const value=await api.request('/auth/session',{allowUnauthorized:true});state.merchant=value.merchant;state.phone=readStoredPhone();enter('products');}
  catch(error){state.screen='login';state.error=error.status===401?'':error.message;render();}
  if('serviceWorker'in navigator)navigator.serviceWorker.register('/m/sw.js',{scope:'/m/'}).catch(()=>{});
}
start();
