import { MobileApi, mediaUrl } from './mobile-api.js';
import { UploadQueue, openImageCrop, isVideoFile, videoFileError, compressImage } from './upload-queue.js';
import { videoPlayerHtml, bindMagVideos } from './mag-video.js';
import { buildMobileCardPoster } from './card-poster.js';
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
const MODULE_TITLES = { hero: '品牌门面', business: '编辑主营业务', categories: '编辑生产品类', featured: '主打款式', factory: '工厂实力', cooperation: '合作须知' };
const businessIcons = ['scissors','shirt','factory','boxes','truck','package','ruler','gem','warehouse','shopping-bag','palette','pen-tool','swatch-book','tags','pencil-ruler','badge-check','handshake','heart','sparkles'];
const POSTER_STYLE_LABELS = [['minimal', '极简封面'], ['gallery', '画册多图'], ['single', '单品推荐']];
const PHONE_STORAGE_KEY = 'card-mobile-phone';
const UPLOAD_STATES = { queued: '等待上传', preparing: '处理中', compressing: '压缩中', uploading: '上传中', done: '已完成', error: '上传失败', cancelled: '已取消' };
const AI_JOB_STORAGE_KEY = 'card-mobile-ai-job';
const AI_PIPELINE_SELECTION_KEY = 'card-mobile-ai-pipeline-selection';
const AI_PIPELINE_ACTIVE_STATUSES = ['queued', 'extracting', 'flat_running', 'copy_running', 'model_running'];
const AI_JOB_ID = /^mj-[0-9a-f]{32}$/;
const AI_MAX_REFS = 3;
const AI_MAX_FRAME_REFS = 5;
const emptyPipelineOptions = () => ({ status: 'idle', error: '', models: [], scenes: [], defaultModelId: '', defaultSceneId: '' });
const state = {
  merchant: null, phone: '', loginPhone: null, screen: 'loading', active: 'products', dirty: false, saving: false, error: '',
  products: [], categories: [], total: 0, page: 1, limit: 20, query: '', categoryId: '', archived: false,
  listLoading: false, listError: '', home: null, contact: null, contactHome: null, queues: new Map(), draft: null, homeKey: '', listSequence: 0, navigationSequence: 0,
  expectedVersion: undefined, conflict: false, moduleBaseline: '', moduleUploaded: false,
  sheet: '', productMenuId: '', sheetReturnFocus: '', homeToggleBusy: '',
  categoryDraft: null, categoryDirty: false, categorySaving: false, categoryError: '',
  cardSequence: 0, cardData: null, cardHome: null, cardContact: null, cardProducts: [], cardCategories: [], cardLoading: false, cardError: '',
  cardNotification: null,
  cardPoster: '', cardPosterLoading: false, cardPosterError: '', cardPosterSeq: 0, cardAccessBusy: false, cardStyleBusy: false,
  homeSignature: '', productsLoaded: false, productsKey: '', productsSignature: '', categoriesSignature: '',
  contactSignature: '', cardSignature: '', cardPosterInputSignature: '',
  aiQuota: null, ai: null, aiCopy: null, aiResumeDismissed: false,
  aiPipelines: [], aiPipelinesLoaded: false, pipelineSequence: 0,
  aiPipeline: null, aiPipelineDetailId: '', aiPipelineDetail: null,
  pipelineOptions: emptyPipelineOptions(), pipelinePollTimer: null, pipelinePolling: false,
};
let dialog = null, toastTimer, visitorPreview = null, cropAbort = null, panelFocusBeforeBusy = null;

const newId = () => globalThis.crypto?.randomUUID?.() || 'item-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
const categoryItems = () => (Array.isArray(state.categories) ? state.categories : (state.categories?.items || []));
const setCategories = items => { state.categories = Array.isArray(items) ? items : []; return state.categories; };
const anyQueueNotReady = () => [...state.queues.values()].some(queue => !queue.ready);

function toast(message, tone = '') {
  const element = document.querySelector('#toast'); clearTimeout(toastTimer); element.textContent = message;
  if (element.dataset) element.dataset.tone = tone;
  element.hidden = false;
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
  const { previous, returnFocus, onClose } = dialog; dialog = null; dialogRoot.innerHTML = ''; app.inert = false; panelFocusBeforeBusy = null;
  document.body.style.overflow = state.sheet && state.screen !== 'categories' ? 'hidden' : '';
  const target = returnFocus ? document.querySelector(returnFocus) : (previous?.isConnected && previous !== document.body ? previous : null);
  target?.focus?.();
  onClose?.();
}
function showDialog({ title, body, primary = '', secondary = '', danger = false, onSubmit, onSecondary, onClose, returnFocus = null, variant = '' } = {}) {
  closeDialog();
  const previous = document.activeElement;
  dialog = { previous, returnFocus, onSubmit, onSecondary, onClose, busy: false, variant };
  if (variant === 'poster') {
    dialogRoot.innerHTML = `<div class="dialog-mask poster-mask"><section class="dialog poster-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabindex="-1"><div class="dialog-body"><h2 id="dialog-title" class="sr-only">${esc(title)}</h2>${body}</div></section></div>`;
  } else if (variant === 'crop') {
    dialogRoot.innerHTML = `<div class="dialog-mask crop-mask"><section class="dialog crop-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabindex="-1">${body}</section></div>`;
  } else {
    dialogRoot.innerHTML = `<div class="dialog-mask"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabindex="-1"><header class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2><button class="dialog-close round-hit" type="button" data-dialog-close aria-label="关闭">${icon('x')}</button></header><div class="dialog-body">${body}<p class="error-text" id="dialog-error" role="alert" hidden></p></div>${primary || secondary ? `<footer class="dialog-foot">${secondary ? `<button type="button" class="btn" data-dialog-secondary>${esc(secondary)}</button>` : ''}${primary ? `<button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-dialog-submit>${esc(primary)}</button>` : ''}</footer>` : ''}</section></div>`;
  }
  app.inert = true; document.body.style.overflow = 'hidden';
  const focusSelector = variant === 'poster' ? '.dialog [data-dialog-close],.dialog' : variant === 'crop' ? '.crop-dialog [data-dialog-close]' : 'input,textarea,.dialog-option,button[data-dialog-submit],.dialog';
  requestAnimationFrame(() => (dialogRoot.querySelector(focusSelector) || (variant === 'crop' ? dialogRoot.querySelector('.crop-dialog') : null))?.focus());
}
function openPanel({ title, className = '', body, footer = null, onClick, onInput, onClose, returnFocus = null } = {}) {
  closeDialog();
  const previous = document.activeElement;
  const drawer = className.includes('dialog-drawer');
  dialog = { previous, returnFocus, panel: true, busy: false, error: '', title, className, body, footer, onClick, onInput, onClose };
  dialogRoot.innerHTML = `<div class="dialog-mask ${drawer ? 'drawer-mask' : ''}"><section class="dialog ${esc(className)}" role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabindex="-1"><header class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2><button class="dialog-close round-hit" type="button" data-dialog-close aria-label="关闭">${icon('x')}</button></header><div class="dialog-body">${body(dialog)}<p class="error-text" data-panel-error role="alert" hidden></p></div>${footer ? `<footer class="dialog-foot">${footer(dialog)}</footer>` : ''}</section></div>`;
  app.inert = true; document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => dialogRoot.querySelector('.dialog input:not([disabled]),.dialog textarea:not([disabled]),.dialog button:not([disabled]),.dialog')?.focus());
}
function refreshPanel(focusSelector) {
  if (!dialog?.panel) return;
  const body = dialogRoot.querySelector('.dialog-body');
  const scrollTop = body?.scrollTop || 0;
  if (body) body.innerHTML = dialog.body(dialog) + `<p class="error-text" data-panel-error role="alert" ${dialog.error ? '' : 'hidden'}>${esc(dialog.error || '')}</p>`;
  if (body) body.scrollTop = scrollTop;
  const foot = dialogRoot.querySelector('.dialog-foot');
  if (foot && dialog.footer) foot.innerHTML = dialog.footer(dialog);
  const section = dialogRoot.querySelector('.dialog');
  if (section) section.setAttribute('aria-busy', String(Boolean(dialog.busy)));
  if (focusSelector) dialogRoot.querySelector(focusSelector)?.focus?.();
}
function setPanelBusy(value) {
  if (!dialog) return;
  if (value) panelFocusBeforeBusy = document.activeElement;
  dialog.busy = Boolean(value);
  for (const node of [...(dialogRoot.querySelectorAll?.('button,input,textarea') || [])]) {
    if (node.hasAttribute?.('data-notification-accordion')) { node.disabled = false; continue; }
    node.disabled = Boolean(value);
  }
  const section = dialogRoot.querySelector?.('.dialog');
  if (section) section.setAttribute?.('aria-busy', String(Boolean(value)));
  if (!value) {
    const target = panelFocusBeforeBusy || document.activeElement;
    panelFocusBeforeBusy = null;
    if (target && target !== document.body && target.isConnected !== false) target.focus?.({ preventScroll: true });
  }
}
function patchPanelError() {
  const node = dialogRoot.querySelector?.('[data-panel-error]');
  if (!node) return;
  node.textContent = dialog?.error || '';
  node.hidden = !dialog?.error;
}
function panelFailed(dialogRef, message) {
  if (dialog !== dialogRef) return;
  dialogRef.busy = false; dialogRef.error = message || '操作失败，请重试。';
  setPanelBusy(false);
  patchPanelError();
}
function panelStarted(dialogRef, clearError = true) {
  if (dialog !== dialogRef) return false;
  if (clearError) { dialogRef.error = ''; patchPanelError(); }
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
    const target = document.querySelector('#dialog-error'); if (target) { target.textContent = error.message; target.hidden = false; }
  } finally {
    if (dialog === current) { current.busy = false; dialogRoot.querySelectorAll('button').forEach(button => { button.disabled = false; }); }
  }
}
function confirmAction(title, message, action, { primary = '确定', danger = false } = {}) {
  showDialog({ title, body: `<p>${esc(message)}</p>`, primary, secondary: '取消', danger, onSubmit: action });
}
function textDialog(title, value, action, { label = '名称', max = 40 } = {}) {
  showDialog({ title, body: `<label class="field"><span class="field-label">${esc(label)}</span><input id="dialog-text" class="field-input" value="${esc(value)}" maxlength="${max}" autocomplete="off"></label>`, primary: '保存', secondary: '取消', onSubmit: async () => {
    const value = document.querySelector('#dialog-text').value.trim(); if (!value) throw new Error('请输入' + label + '。'); await action(value);
  } });
}

function disposeQueues() { for (const queue of state.queues.values()) queue.dispose(); state.queues.clear(); }
function clearPrivate() {
  api.reset(); state.listSequence++; state.navigationSequence++; state.cardSequence++; state.cardPosterSeq++; abortCrop(); disposeQueues(); closeDialog();
  stopPipelinePolling();
  if (visitorPreview) { try { visitorPreview.close?.(); } catch { /* preview may already be closed */ } visitorPreview = null; }
  clearStoredPhone();
  const layer = app.querySelector?.('.sheet-layer');
  if (layer) layer.remove?.();
  app.querySelector?.('.app-shell')?.removeAttribute?.('inert');
  app.inert = false;
  if (app) app.innerHTML = '';
  document.body.style.overflow = '';
  Object.assign(state, {
    merchant: null, phone: '', loginPhone: null, screen: 'login', active: 'products', dirty: false, saving: false, error: '',
    products: [], categories: [], total: 0, page: 1, limit: 20, query: '', categoryId: '', archived: false,
    listLoading: false, listError: '', home: null, contact: null, contactHome: null, draft: null,
    homeKey: '', expectedVersion: undefined, conflict: false, moduleBaseline: '', moduleUploaded: false,
    sheet: '', productMenuId: '', sheetReturnFocus: '', homeToggleBusy: '',
    categoryDraft: null, categoryDirty: false, categorySaving: false, categoryError: '',
    cardData: null, cardHome: null, cardContact: null, cardProducts: [], cardCategories: [], cardLoading: false, cardError: '',
    cardNotification: null,
    cardPoster: '', cardPosterLoading: false, cardPosterError: '', cardAccessBusy: false, cardStyleBusy: false,
    homeSignature: '', productsLoaded: false, productsKey: '', productsSignature: '', categoriesSignature: '',
    contactSignature: '', cardSignature: '', cardPosterInputSignature: '',
    aiQuota: null, ai: null, aiCopy: null, aiResumeDismissed: false,
    aiPipelines: [], aiPipelinesLoaded: false, pipelineSequence: state.pipelineSequence + 1,
    aiPipeline: null, aiPipelineDetailId: '', aiPipelineDetail: null,
    pipelineOptions: emptyPipelineOptions(), pipelinePollTimer: null, pipelinePolling: false,
  });
  resetAiWizard();
  clearAiPending();
}
function unauthorized() { const hadSession = Boolean(state.merchant); clearPrivate(); render(); if (hadSession) toast('登录已失效，请重新登录。', 'error'); }
const api = new MobileApi(unauthorized);
function canonicalHome(value) { if (value?.home?.modules?.hero) value.home.modules.hero.enabled = true; return value; }
function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === 'object') {
    const result = {};
    for (const key of Object.keys(value).sort()) {
      const item = canonicalValue(value[key]);
      if (item !== undefined) result[key] = item;
    }
    return result;
  }
  return value;
}
function canonicalModuleSnapshot(key, module) {
  const copy = canonicalValue(module && typeof module === 'object' ? module : {});
  if (key === 'hero') copy.enabled = true;
  return JSON.stringify(copy);
}
function withoutVersionFields(value) {
  if (Array.isArray(value)) return value.map(withoutVersionFields);
  if (value && typeof value === 'object') {
    const result = {};
    for (const key of Object.keys(value).sort()) {
      if (key === 'dataVersion' || key === 'updatedAt' || key === 'createdAt') continue;
      const item = withoutVersionFields(value[key]);
      if (item !== undefined) result[key] = item;
    }
    return result;
  }
  return value;
}
function contentSignature(value) { return JSON.stringify(canonicalValue(value)); }
function homeContentSignature(value) { return value?.home ? contentSignature({ modules: value.home.modules }) : ''; }
function productsQueryKey() {
  return [state.query || '', state.categoryId || '', state.archived ? '1' : '0', state.page, state.limit].join('|');
}
function productsListSignatureOf(items, total, categories) {
  return contentSignature({ items: items || [], total: total || 0, categories: categories || [] });
}
function contactContentSignature(value, home, card, notifications) {
  return contentSignature({
    contact: value || null,
    hero: home?.home?.modules?.hero || null,
    questionnaire: card?.questionnaire || null,
    notification: notifications ? {
      mode: notifications.mode, revision: notifications.revision, status: notifications.status,
      enabled: notifications.enabled, groupName: notifications.groupName,
    } : null,
  });
}
function cardContentSignature(card, home, contact, products) {
  return contentSignature({
    card: withoutVersionFields(card || null),
    home: home?.home?.modules || null,
    contact: contact || null,
    products: products || [],
  });
}
function cardPosterInputSignatureOf() {
  return contentSignature({
    style: state.cardData?.posterStyle || 'minimal',
    slug: state.cardData?.slug || '',
    url: cardLink(),
    home: state.cardHome?.home || {},
    contact: state.cardContact || {},
    merchantName: state.merchant?.name || '',
    products: state.cardProducts || [],
  });
}
function errorHtml() { return state.error ? `<div class="form-error" data-sheet-error role="alert">${esc(state.error)}</div>` : ''; }

function field(label, path, value, { multiline = false, max = 100, required = false, inputmode = '', autocomplete = 'off', type = 'text', placeholder = '', className = '' } = {}) {
  const disabled = state.saving ? 'disabled' : '';
  const attrs = `data-bind="${esc(path)}" maxlength="${max}" ${disabled} ${required ? 'required' : ''}`;
  const ph = placeholder ? `placeholder="${esc(placeholder)}"` : '';
  const control = multiline
    ? `<textarea class="field-input field-textarea ${esc(className)}" ${attrs} ${ph}>${esc(value ?? '')}</textarea>`
    : `<input class="field-input ${esc(className)}" type="${esc(type)}" value="${esc(value ?? '')}" ${attrs} ${inputmode ? `inputmode="${esc(inputmode)}"` : ''} autocomplete="${esc(autocomplete)}" ${ph}>`;
  return `<label class="field"><span class="field-label">${esc(label)}${required ? ' *' : ''}</span>${control}</label>`;
}
function switchControl(label, path, checked, { className = '' } = {}) {
  return `<button type="button" class="switch-btn ${esc(className)}" role="switch" aria-checked="${Boolean(checked)}" data-switch="${esc(path)}" aria-label="${esc(label)}"><span class="switch-track"><span class="switch-knob"></span></span></button>`;
}
function loadingHtml() { return '<div class="loading-state" role="status"><span class="spinner"></span>正在加载</div>'; }
function fallback(message, { retry = false, iconName = 'shirt', action = '', className = '' } = {}) {
  return `<div class="empty-state${className ? ' ' + esc(className) : ''}">${icon(iconName)}<p>${esc(message)}</p>${action}${retry ? '<button class="btn" type="button" data-action="reload">重试</button>' : ''}</div>`;
}

function navigation() {
  const tabs = [['home', 'house', '首页'], ['products', 'shirt', '款式'], ['contact', 'phone', '联系'], ['card', 'id-card', '名片']];
  return `<nav class="bottom-nav" aria-label="主导航">${tabs.map(([key, name, text]) => `<button type="button" class="nav-item" data-nav="${key}" ${state.active === key ? 'aria-current="page"' : ''}>${icon(name)}<span>${text}</span></button>`).join('')}</nav>`;
}
function previewPill(screen, label) {
  return `<button type="button" class="preview-pill" data-action="visitor-preview" data-preview-screen="${esc(screen)}" aria-label="${esc(label)}"><span class="preview-pill-inner">${icon('eye')}<span>预览</span></span></button>`;
}
function accountEntry() {
  return `<button type="button" class="account-entry" data-action="card-account" aria-label="当前账号" aria-haspopup="dialog"><span class="account-entry-inner">${icon('user')}</span></button>`;
}
function brandHeader(screen, label) {
  const name = state.merchant?.name || '商家工作台';
  const action = screen === 'card' ? accountEntry() : previewPill(screen, label);
  return `<header class="app-header home-header"><span class="header-spacer" aria-hidden="true"></span><h1 class="header-center merchant-name" title="${esc(name)}">${esc(name)}</h1><div class="header-right">${action}</div></header>`;
}
function homeHeader() { return brandHeader('home', '预览访客名片（首页）'); }
function productsHeader() {
  return `<header class="app-header products-header"><span class="header-spacer" aria-hidden="true"></span><div class="status-switch" role="group" aria-label="款式状态"><button type="button" class="status-option" data-archived="0" aria-pressed="${!state.archived}">上架</button><span class="status-divider" aria-hidden="true"></span><button type="button" class="status-option" data-archived="1" aria-pressed="${state.archived}">下架</button></div><div class="header-right">${previewPill('products', '预览访客款式')}</div></header>`;
}
function shell(headerHtml, contentHtml, extraClass = '') {
  return `<div class="app-shell">${headerHtml}<main class="content ${esc(extraClass)}">${contentHtml}</main>${navigation()}</div>`;
}

/* ---------- Upload component ---------- */
function queueHtml(queue, key) {
  if (!queue) return '';
  const limit = Number.isFinite(queue.limit) ? queue.limit : 9;
  const items = Array.isArray(queue.items) ? queue.items : [];
  const tiles = items.map((item, index) => {
    const video = item.kind === 'video';
    const done = item.state === 'done';
    const pending = ['queued', 'preparing', 'compressing', 'uploading'].includes(item.state);
    const failed = item.state === 'error' || item.state === 'cancelled';
    const percent = Math.max(0, Math.min(100, Number(item.percent) || 0));
    const poster = video && item.posterUrl ? ` poster="${esc(item.posterUrl)}"` : '';
    const preview = video
      ? `<video class="tile-media" src="${esc(item.url)}"${poster} muted playsinline webkit-playsinline x5-video-player-type="h5" preload="metadata"></video>`
      : `<img class="tile-media" src="${esc(item.url)}" alt="第${index + 1}张图片" loading="lazy" decoding="async">`;
    const statusText = item.state === 'uploading' ? percent + '%' : '处理中';
    return `<div class="upload-tile" data-upload-tile="${esc(item.key)}" data-item="${esc(item.key)}" data-kind="${esc(item.kind || 'image')}" data-state="${esc(item.state)}">
      <button type="button" class="upload-preview" data-queue-preview="${esc(key)}" data-item="${esc(item.key)}" aria-label="预览第${index + 1}${video ? '个视频' : '张图片'}">${preview}</button>
      ${index === 0 ? `<span class="cover-tag">${video ? '视频' : '首图'}</span>` : ''}
      ${done && index > 0 ? `<button type="button" class="tile-action tile-first" data-queue-first="${esc(key)}" data-item="${esc(item.key)}" aria-label="设为首图"><span>首图</span></button>` : ''}
      <button type="button" class="tile-action tile-remove" data-queue-remove="${esc(key)}" data-item="${esc(item.key)}" aria-label="${done ? '删除' : '移除'}第${index + 1}${video ? '个视频' : '张图片'}">${icon('x')}</button>
      ${done && !video ? `<button type="button" class="tile-action tile-replace" data-queue-replace="${esc(key)}" data-item="${esc(item.key)}" aria-label="更换第${index + 1}张图片">${icon('pencil')}</button>` : ''}
      ${failed ? `<span class="tile-failed" aria-hidden="true">${item.state === 'cancelled' ? '已取消' : '上传失败'}</span><button type="button" class="tile-retry" data-queue-retry="${esc(key)}" data-item="${esc(item.key)}">重试</button>` : ''}
      ${pending ? `<span class="tile-status" role="status"><span class="spinner"></span>${esc(statusText)}</span>` : ''}
      ${item.state === 'uploading' ? `<div class="tile-progress" role="progressbar" aria-label="${video ? '视频' : '图片'}上传进度" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100"><span style="width:${percent}%"></span></div>` : ''}
      ${failed && item.error ? `<span class="sr-only" role="alert">${esc(item.error)}</span>` : ''}
      <span class="sr-only" data-upload-state="${esc(item.state)}">${esc(UPLOAD_STATES[item.state] || '')}</span>
    </div>`;
  }).join('');
  const canAdd = items.length < limit && !state.saving;
  const pipelineVideo = key === 'pipeline';
  const addLabel = pipelineVideo ? '上传视频' : queue.allowVideo ? '添加图片或视频' : '添加图片';
  const add = canAdd ? `<button type="button" class="upload-add" data-queue-add="${esc(key)}" aria-label="${addLabel}">${icon('plus')}<span>${addLabel}</span></button>` : '';
  const accept = pipelineVideo ? 'video/mp4,video/quicktime' : queue.allowVideo ? 'image/*,video/mp4,video/quicktime' : 'image/*';
  return `<div class="upload-tiles" data-upload-grid="${esc(key)}">${tiles}${add}</div><input type="file" data-file-add="${esc(key)}" accept="${accept}" multiple hidden><input type="file" data-file-replace="${esc(key)}" accept="image/*" hidden>`;
}
function syncSheetSaveButtons() {
  const ready = !anyQueueNotReady();
  for (const button of [...(app.querySelectorAll?.('[data-save]') || [])]) button.disabled = Boolean(state.saving || !ready);
}
function patchSheetSavingState() {
  for (const button of [...(app.querySelectorAll?.('[data-save]') || [])]) {
    if (state.saving) {
      if (button.dataset?.busy !== '1') {
        if (button.dataset) button.dataset.busy = '1';
        button.innerHTML = '<span class="spinner"></span>保存中';
      }
    } else if (button.dataset?.busy === '1') {
      if (button.dataset) button.dataset.busy = '';
      button.innerHTML = button.dataset?.idleText || '保存修改';
    }
  }
  syncSheetSaveButtons();
}
function patchSheetError() {
  const form = app.querySelector?.('.sheet-form');
  if (!form) return;
  let node = form.querySelector?.('[data-sheet-error]');
  if (!state.error) { if (node) node.remove?.(); return; }
  if (!node) {
    if (!document.createElement) return;
    node = document.createElement('div');
    node.className = 'form-error';
    node.setAttribute('data-sheet-error', '');
    node.setAttribute('role', 'alert');
    form.appendChild?.(node);
  }
  node.textContent = state.error;
}
function conflictPanelHtml() {
  return '<section class="conflict-panel" role="alert"><p>资料已被其他操作更新，你的草稿已保留。</p><button type="button" class="conflict-action" data-action="resolve-conflict">核对最新资料</button></section>';
}
function patchModuleConflict() {
  const form = app.querySelector?.('#module-form');
  if (!form) return;
  const existing = form.querySelector?.('.conflict-panel');
  if (!state.conflict) { if (existing) existing.remove?.(); return; }
  if (existing) return;
  if (typeof form.insertAdjacentHTML === 'function') {
    const body = form.closest?.('.sheet-body');
    const scrollTop = body?.scrollTop || 0;
    form.insertAdjacentHTML('afterbegin', conflictPanelHtml());
    if (body) body.scrollTop = scrollTop;
  }
}
function renderQueue(key) {
  const queue = state.queues.get(key);
  const target = app.querySelector(`[data-upload-target="${key}"]`);
  if (!queue || !target) {
    if (key === 'product') patchProductAiControls();
    if (key === 'pipeline' || key === 'pipeline-images') patchAiPipelineSheetControls();
    syncSheetSaveButtons();
    return;
  }
  target.innerHTML = queueHtml(queue, key);
  const counter = app.querySelector(`[data-upload-count="${key}"]`);
  if (counter) counter.textContent = `${queue.items.length} / ${queue.limit}`;
  if (key === 'product') patchProductAiControls();
  if (key === 'pipeline' || key === 'pipeline-images') patchAiPipelineSheetControls();
  syncSheetSaveButtons();
}
function createQueue(key, mediaIds, assets, limit, { allowVideo = key === 'module-root' && state.homeKey === 'factory', markDirty = true } = {}) {
  if (!state.queues.has(key)) state.queues.set(key, new UploadQueue({ mediaIds: mediaIds || [], assets: assets || [], limit, allowVideo, onChange: () => { if (markDirty && !state.saving) state.dirty = true; if (state.sheet === 'module') state.moduleUploaded = true; renderQueue(key); }, onUnauthorized: unauthorized }));
  return state.queues.get(key);
}
function queueSection(key, { label = '图片', required = false, action = '' } = {}) {
  const queue = state.queues.get(key);
  const count = queue ? queue.items.length : 0;
  const limit = queue?.limit ?? 9;
  return `<section class="field upload-field">
    <div class="upload-heading"><span class="field-label">${esc(label)}${required ? ' *' : ''}</span>${action ? `<span class="upload-heading-action">${action}</span>` : ''}<span class="upload-count" data-upload-count="${esc(key)}">${count} / ${limit}</span></div>
    <div data-upload-target="${esc(key)}">${queueHtml(queue, key)}</div>
  </section>`;
}

/* ---------- Sheet frame ---------- */
function sheetFrame({ type, title, subtitle = '', body, foot = '', className = '' }) {
  return `<div class="sheet-layer" data-sheet-layer data-sheet-key="${esc(sheetKey())}">
    <button type="button" class="sheet-mask" data-sheet-dismiss aria-label="关闭"></button>
    <section class="sheet sheet-${esc(type)} ${esc(className)} ${foot ? 'sheet-has-foot' : 'sheet-no-foot'}" data-sheet="${esc(type)}" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1">
      <div class="sheet-grip" aria-hidden="true"></div>
      <header class="sheet-head">
        <div class="sheet-title-col"><h2 id="sheet-title">${esc(title)}</h2>${subtitle ? `<p class="sheet-subtitle">${esc(subtitle)}</p>` : ''}</div>
        <button class="sheet-close round-hit" type="button" data-sheet-close aria-label="关闭">${icon('x')}</button>
      </header>
      <div class="sheet-body">${body}</div>
      ${foot ? `<footer class="sheet-foot">${foot}</footer>` : ''}
    </section>
  </div>`;
}
function sheetKey() {
  if (state.screen === 'categories' || !state.sheet) return '';
  if (state.sheet === 'module') return 'module:' + state.homeKey;
  if (state.sheet === 'product') return 'product:' + (state.draft?.id || 'new');
  if (state.sheet === 'product-menu') return 'product-menu:' + state.productMenuId;
  if (state.sheet === 'ai-flat') return 'ai-flat';
  if (state.sheet === 'ai-pipeline-detail') return 'ai-pipeline-detail:' + state.aiPipelineDetailId;
  if (state.sheet === 'contact') return 'contact';
  return '';
}
function sheetHtml() {
  if (!state.sheet || state.screen === 'categories') return '';
  if (state.sheet === 'module') return moduleSheet();
  if (state.sheet === 'product') return productSheet();
  if (state.sheet === 'product-menu') return productMenuSheet();
  if (state.sheet === 'ai-flat') return aiFlatSheet();
  if (state.sheet === 'ai-pipeline-detail') return aiPipelineDetailSheet();
  if (state.sheet === 'contact') return contactSheet();
  return '';
}
function sheetLayerHtml() { return sheetHtml(); }
function mountApp(shellHtml) {
  const oldLayer = app.querySelector?.('.sheet-layer') || null;
  app.innerHTML = shellHtml;
  const appShell = app.querySelector?.('.app-shell');
  if (state.sheet && state.screen !== 'categories') {
    let layer = app.querySelector?.('.sheet-layer') || null;
    if (oldLayer && oldLayer.dataset?.sheetKey === sheetKey()) {
      if (!layer) app.appendChild?.(oldLayer);
      layer = oldLayer;
    } else if (!layer) {
      syncSheet({ focus: false });
      layer = app.querySelector?.('.sheet-layer') || null;
    }
    appShell?.setAttribute?.('inert', '');
    document.body.style.overflow = 'hidden';
    if (!layer) syncSheet({ focus: false });
  } else {
    appShell?.removeAttribute?.('inert');
    if (!dialog) document.body.style.overflow = '';
  }
}
function focusSheet() {
  requestAnimationFrame(() => {
    const sheet = app.querySelector?.('.sheet');
    if (!sheet) return;
    if (!document.activeElement || document.activeElement === document.body || !sheet.contains(document.activeElement)) sheet.focus?.({ preventScroll: true });
  });
}
function syncSheet({ focus = true } = {}) {
  const layer = app.querySelector?.('.sheet-layer') || null;
  if (state.screen === 'categories' || !state.sheet) {
    if (layer) layer.remove?.();
    app.querySelector?.('.app-shell')?.removeAttribute?.('inert');
    document.body.style.overflow = dialog ? 'hidden' : '';
    return;
  }
  const key = sheetKey();
  if (layer && layer.dataset?.sheetKey === key) {
    app.querySelector?.('.app-shell')?.setAttribute?.('inert', '');
    document.body.style.overflow = 'hidden';
    if (focus) focusSheet();
    return;
  }
  if (layer) layer.remove?.();
  if (typeof app.insertAdjacentHTML === 'function') app.insertAdjacentHTML('beforeend', sheetLayerHtml());
  app.querySelector?.('.app-shell')?.setAttribute?.('inert', '');
  document.body.style.overflow = 'hidden';
  if (focus) focusSheet();
}
function initialAppShellInert() {
  app.querySelector?.('.app-shell')?.removeAttribute?.('inert');
  if (!dialog) document.body.style.overflow = '';
}
function closeSheet({ dispose = true, patch = true, restoreFocus = true } = {}) {
  const returnSelector = state.sheetReturnFocus;
  cleanupAiOnSheetClose();
  if (dispose) disposeQueues();
  state.sheet = ''; state.draft = null; state.homeKey = ''; state.conflict = false;
  state.expectedVersion = undefined; state.error = ''; state.dirty = false; state.saving = false;
  state.moduleBaseline = ''; state.moduleUploaded = false;
  state.productMenuId = ''; state.sheetReturnFocus = ''; state.aiCopy = null;
  state.aiPipeline = null; state.aiPipelineDetailId = ''; state.aiPipelineDetail = null;
  const layer = app.querySelector?.('.sheet-layer');
  if (layer) layer.remove?.();
  initialAppShellInert();
  if (patch) patchCurrentScreenAfterSheetClosed();
  if (restoreFocus && returnSelector) {
    requestAnimationFrame(() => {
      if (state.sheet) return;
      app.querySelector?.(returnSelector)?.focus?.({ preventScroll: true });
    });
  }
}
function forceCloseSheet({ skipRender = false, restoreFocus = true } = {}) {
  closeSheet({ patch: !skipRender, restoreFocus });
}
function patchCurrentScreenAfterSheetClosed() {
  if (state.screen === 'home') {
    if (state.home) reconcileHomeCards();
  } else if (state.screen === 'products') {
    const catSig = contentSignature(categoryItems());
    const categoriesChanged = catSig !== state.categoriesSignature;
    if (categoriesChanged) state.categoriesSignature = catSig;
    patchProductsChrome({ categoriesChanged });
    if (state.productsLoaded || state.products.length) {
      const signature = productsListSignatureOf(state.products, state.total, categoryItems());
      if (signature !== state.productsSignature) { state.productsSignature = signature; patchProductsList(); }
    }
  } else if (state.screen === 'contact') {
    reconcileContactRules();
  } else if (state.screen === 'card') {
    reconcileCardRules();
  }
}
function requestCloseSheet() {
  if (state.saving || state.aiPipeline?.submitting) return;
  if (state.sheet === 'ai-flat' && state.draft) { closeAiSubsheet(); return; }
  if (state.dirty) {
    confirmAction('放弃未保存修改？', '本次修改和未关联的上传结果将离开当前编辑。', () => { forceCloseSheet(); }, { primary: '放弃修改' });
  } else {
    forceCloseSheet();
  }
}

/* ---------- Login ---------- */
function renderLogin() {
  const phoneValue = state.loginPhone ?? readStoredPhone();
  app.innerHTML = `<main class="login-shell">
    <div class="login-main">
      <div class="login-brand">
        <div class="login-mark">${icon('shirt')}</div>
        <h1 class="login-title">商家工作台</h1>
        <p class="login-subtitle">用管理员设置的手机号和登录密码登录</p>
      </div>
      <form novalidate id="login-form" class="login-form">
        <div class="field login-field">
          <label class="field-label" for="login-phone">手机号</label>
          <div class="login-input-shell">${icon('user')}<input id="login-phone" name="phone" type="tel" inputmode="tel" autocomplete="username" maxlength="11" placeholder="请输入手机号" value="${esc(phoneValue)}" required></div>
        </div>
        <div class="field login-field">
          <label class="field-label" for="login-password">登录密码</label>
          <div class="login-input-shell password-shell">${icon('lock')}<input id="login-password" name="password" type="password" autocomplete="current-password" minlength="6" maxlength="128" placeholder="请输入密码" required><button type="button" class="login-eye" data-action="password" aria-label="显示密码">${icon('eye')}</button></div>
        </div>
        <div class="login-aux"><span>30 天内免重复登录</span><span class="login-aux-strong">忘记密码请联系客服重置</span></div>
        ${errorHtml()}
        <button class="login-submit" type="submit" ${state.saving ? 'disabled' : ''}>${state.saving ? '<span class="spinner"></span>登录中' : '登录'}</button>
      </form>
    </div>
    <footer class="login-foot"><p>登录状态保留 30 天。公用手机使用后请退出。</p><p>仅限受邀合作商家登录，忘记密码请联系客服重置</p><a class="login-icp" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">粤ICP备2026173420号-3</a></footer>
  </main>`;
}

/* ---------- Home ---------- */
function moduleCard(key) {
  const definition = modules.find(item => item.key === key) || { key, name: key, icon: 'shirt' };
  const module = state.home?.home?.modules?.[key] || {};
  const isHero = key === 'hero';
  const enabled = isHero ? true : Boolean(module.enabled);
  const status = isHero ? '常显' : enabled ? '已显示' : '已隐藏';
  const busy = state.homeToggleBusy === key;
  const toggle = isHero
    ? `<span class="module-lock" aria-label="品牌门面常显">${icon('lock')}</span>`
    : `<button type="button" class="toggle-hit" role="switch" aria-checked="${enabled}" data-home-toggle="${esc(key)}" aria-label="${enabled ? '隐藏' : '显示'}${esc(definition.name)}" ${busy ? 'disabled aria-busy="true"' : ''}><span class="switch-track"><span class="switch-knob"></span></span></button>`;
  return `<article class="module-card" data-module-card="${esc(key)}">
    <button type="button" class="module-open" data-module="${esc(key)}" aria-label="编辑${esc(definition.name)}">
      <span class="module-grip" aria-hidden="true">${icon('grip-vertical')}</span>
      <span class="module-icon">${icon(definition.icon)}</span>
      <span class="module-copy"><strong>${esc(definition.name)}</strong><small>${status}</small></span>
    </button>
    ${toggle}
    <span class="module-chevron" aria-hidden="true">${icon('chevron-right')}</span>
  </article>`;
}
function homeContentHtml() {
  if (!state.home) {
    if (state.listLoading || !state.listError) return loadingHtml();
    return fallback(state.listError, { retry: true, iconName: 'layers' });
  }
  const order = state.home.home?.moduleOrder || modules.map(item => item.key);
  const errorPanel = state.listError ? `<div class="form-error" role="alert">${esc(state.listError)}<button type="button" class="btn" data-action="reload">重试</button></div>` : '';
  return `${errorPanel}<div class="module-list">${order.map(moduleCard).join('')}</div>`;
}
function renderHome() {
  if (state.home) state.homeSignature = state.homeSignature || homeContentSignature(state.home);
  mountApp(shell(homeHeader(), homeContentHtml(), 'home-content'));
}
function patchHomeModuleCard(key) {
  const card = app.querySelector?.(`[data-module-card="${key}"]`);
  if (!card) return;
  const definition = modules.find(item => item.key === key) || { key, name: key, icon: 'shirt' };
  const module = state.home?.home?.modules?.[key] || {};
  const isHero = key === 'hero';
  const enabled = isHero ? true : Boolean(module.enabled);
  const status = isHero ? '常显' : enabled ? '已显示' : '已隐藏';
  const busy = state.homeToggleBusy === key;
  const small = card.querySelector?.('.module-copy small');
  if (small) small.textContent = status;
  if (isHero) return;
  const toggle = card.querySelector?.('[data-home-toggle]');
  if (!toggle) return;
  toggle.setAttribute?.('aria-checked', String(enabled));
  toggle.setAttribute?.('aria-label', `${enabled ? '隐藏' : '显示'}${definition.name}`);
  if (busy) {
    toggle.disabled = true;
    toggle.setAttribute?.('aria-busy', 'true');
  } else {
    toggle.disabled = false;
    toggle.removeAttribute?.('aria-busy');
  }
}
function reconcileHomeCards() {
  if (!state.home) return;
  const order = state.home.home?.moduleOrder || modules.map(item => item.key);
  for (const key of order) patchHomeModuleCard(key);
}
function patchHomeContent() {
  const content = app.querySelector?.('.home-content');
  if (!content) return;
  if (!state.home) { content.innerHTML = homeContentHtml(); return; }
  const order = state.home.home?.moduleOrder || modules.map(item => item.key);
  const list = content.querySelector?.('.module-list');
  const existingKeys = list ? [...(list.querySelectorAll?.('[data-module-card]') || [])].map(node => node.dataset?.moduleCard) : [];
  if (!list || existingKeys.length !== order.length || existingKeys.some((key, index) => key !== order[index])) {
    content.innerHTML = homeContentHtml();
    return;
  }
  let errorPanel = content.querySelector?.('.form-error');
  if (state.listError) {
    if (errorPanel) {
      const textNode = errorPanel.firstChild;
      if (textNode && textNode.nodeType === 3) textNode.textContent = state.listError;
    } else if (content.firstChild && content.insertAdjacentHTML) {
      content.insertAdjacentHTML('afterbegin', `<div class="form-error" role="alert">${esc(state.listError)}<button type="button" class="btn" data-action="reload">重试</button></div>`);
    }

  } else if (errorPanel) {
    errorPanel.remove?.();
  }
  reconcileHomeCards();
}
async function toggleHomeModule(key) {
  if (state.saving || state.homeToggleBusy || !state.home || key === 'hero') return;
  const module = state.home.home.modules?.[key]; if (!module) return;
  const merchant = state.merchant;
  const previous = Boolean(module.enabled);
  const next = !previous;
  const moduleOrder = [...(state.home.home.moduleOrder || modules.map(item => item.key))];
  const visibility = Object.fromEntries(modules.map(({ key: itemKey }) => [itemKey, itemKey === 'hero' ? true : itemKey === key ? next : Boolean(state.home.home.modules?.[itemKey]?.enabled)]));
  state.homeToggleBusy = key;
  module.enabled = next;
  patchHomeModuleCard(key);
  try {
    const value = await api.request('/home/layout', { method: 'PUT', body: { expectedDataVersion: state.home.dataVersion, moduleOrder, visibility } });
    if (state.merchant !== merchant) return;
    state.home = canonicalHome(value);
    state.homeSignature = homeContentSignature(state.home);
    state.homeToggleBusy = '';
    if (state.screen === 'home') reconcileHomeCards();
    toast(next ? '已显示' : '已隐藏');
  } catch (error) {
    if (error.name === 'AbortError' || state.merchant !== merchant) return;
    if (error.status === 401) return;
    const current = state.home?.home?.modules?.[key];
    if (current) current.enabled = previous;
    if (state.home) state.homeSignature = homeContentSignature(state.home);
    state.homeToggleBusy = '';
    if (error.status === 409) {
      if (state.screen === 'home') patchHomeModuleCard(key);
      toast('资料已被其他操作更新，已刷新最新状态', 'error');
      if (state.screen === 'home' && state.merchant === merchant) await loadHome();
      return;
    }
    if (state.screen === 'home') patchHomeModuleCard(key);
    toast(error.message || '保存失败，请重试。', 'error');
  }
}
function businessRow(item, index) {
  const iconName = businessIcons.includes(item.icon) ? item.icon : 'scissors';
  return `<div class="field biz-row" data-home-item="${esc(item.id)}">
      <span class="sr-only field-label">业务名称</span>
      <button type="button" class="biz-icon-btn" data-business-icon="${index}" aria-label="选择业务图标" ${state.saving ? 'disabled' : ''}>${icon(iconName)}<span class="biz-icon-marker" aria-hidden="true">${icon('chevron-down')}</span></button>
      <input class="field-input biz-input" type="text" data-bind="items.${index}.title" value="${esc(item.title ?? '')}" maxlength="100" required aria-label="业务名称" placeholder="业务名称" ${state.saving ? 'disabled' : ''}>
      <button type="button" class="biz-remove" data-remove-home-item="${esc(item.id)}" aria-label="删除${esc(item.title || '业务')}" ${state.saving ? 'disabled' : ''}>${icon('trash-2')}</button>
    </div>`;
}
function businessRows(draft) { return (draft.items || []).map(businessRow).join(''); }
function mediaItemRow(item, index, variant) {
  const cardClass = variant === 'featured' ? 'item-card item-card-featured' : variant === 'categories' ? 'item-card item-card-categories' : 'item-card';
  const queueKey = 'item-' + item.id;
  return `<div class="${cardClass}" data-home-item="${esc(item.id)}">
      <div class="item-media" data-upload-target="${esc(queueKey)}">${queueHtml(state.queues.get(queueKey), queueKey)}</div>
      <div class="item-fields">
        <label class="field field-compact"><span class="sr-only field-label">${variant === 'featured' ? '款式名称' : '名称'}</span><input class="field-input item-title-input" type="text" data-bind="items.${index}.title" value="${esc(item.title ?? '')}" maxlength="100" required aria-label="${variant === 'featured' ? '款式名称' : '名称'}" placeholder="${variant === 'featured' ? '款式名称' : '名称'}" ${state.saving ? 'disabled' : ''}></label>
        <label class="field field-compact"><span class="sr-only field-label">说明</span><input class="field-input item-desc-input" type="text" data-bind="items.${index}.description" value="${esc(item.description ?? '')}" maxlength="20" aria-label="说明" placeholder="说明" ${state.saving ? 'disabled' : ''}></label>
      </div>
      <button type="button" class="item-remove" data-remove-home-item="${esc(item.id)}" aria-label="删除${esc(item.title || '条目')}" ${state.saving ? 'disabled' : ''}>${icon('trash-2')}</button>
    </div>`;
}
function mediaItemRows(draft, variant) { return (draft.items || []).map((item, index) => mediaItemRow(item, index, variant)).join(''); }
function cooperationRow(item, index) {
  return `<div class="coop-card" data-home-item="${esc(item.id)}">
    <div class="coop-head"><span class="field-label" aria-hidden="true">标题 *</span><button type="button" class="coop-remove" data-remove-home-item="${esc(item.id)}" aria-label="移除${esc(item.title || '条目')}" ${state.saving ? 'disabled' : ''}>${icon('trash-2')}</button></div>
    <label class="field coop-field"><span class="sr-only field-label">标题</span><input class="field-input coop-title" type="text" data-bind="items.${index}.title" value="${esc(item.title ?? '')}" maxlength="100" required aria-label="标题" placeholder="标题" ${state.saving ? 'disabled' : ''}></label>
    <label class="field coop-field"><span class="field-label">内容</span><textarea class="field-input coop-textarea" data-bind="items.${index}.description" maxlength="1000" aria-label="内容" placeholder="内容" ${state.saving ? 'disabled' : ''}>${esc(item.description ?? '')}</textarea></label>
  </div>`;
}
function cooperationRows(draft) { return (draft.items || []).map(cooperationRow).join(''); }
function moduleItemsHtml(key, draft) {
  if (key === 'business') return businessRows(draft);
  if (key === 'categories') return mediaItemRows(draft, 'categories');
  if (key === 'featured') return mediaItemRows(draft, 'featured');
  if (key === 'cooperation') return cooperationRows(draft);
  return '';
}
function moduleRowHtml(key, item, index) {
  if (key === 'business') return businessRow(item, index);
  if (key === 'categories') return mediaItemRow(item, index, 'categories');
  if (key === 'featured') return mediaItemRow(item, index, 'featured');
  if (key === 'cooperation') return cooperationRow(item, index);
  return '';
}
function patchModuleItems() {
  const key = state.homeKey;
  const container = app.querySelector?.('[data-home-items]');
  if (container) container.innerHTML = moduleItemsHtml(key, state.draft || {});
  patchModuleAddButton();
}
function patchModuleAddButton() {
  const key = state.homeKey;
  const button = app.querySelector?.('[data-action="add-home-item"]');
  if (!button) return;
  const items = Array.isArray(state.draft?.items) ? state.draft.items : [];
  const addDisabled = (key === 'business' && items.length >= 6) || (key === 'cooperation' && items.length >= 30) || state.saving;
  button.disabled = Boolean(addDisabled);
}
function reindexModuleRows() {
  const items = Array.isArray(state.draft?.items) ? state.draft.items : [];
  for (const node of [...(app.querySelectorAll?.('[data-home-item]') || [])]) {
    const index = items.findIndex(item => item.id === node.dataset?.homeItem);
    if (index < 0) continue;
    for (const input of [...(node.querySelectorAll?.('[data-bind]') || [])]) {
      const suffix = String(input.dataset?.bind || '').split('.').pop();
      if (suffix) input.setAttribute?.('data-bind', `items.${index}.${suffix}`);
    }
    const iconButton = node.querySelector?.('[data-business-icon]');
    if (iconButton) iconButton.setAttribute?.('data-business-icon', String(index));
  }
}
function patchBusinessIcon(index) {
  const item = state.draft?.items?.[index];
  if (!item) return;
  const button = app.querySelector?.(`[data-business-icon="${index}"]`);
  const image = button?.querySelector?.('img');
  const iconName = businessIcons.includes(item.icon) ? item.icon : 'scissors';
  if (image) image.setAttribute?.('src', `/admin/assets/lucide/${iconName}.svg`);
}
function moduleSheet() {
  const key = state.homeKey, draft = state.draft;
  if (!draft) return '';
  let fields = '';
  if (key === 'hero') {
    fields = `${field('商家名称', 'name', draft.name, { max: 100, required: true })}${field('英文名称', 'englishName', draft.englishName, { max: 100 })}${field('简短定位', 'slogan', draft.slogan, { max: 20 })}${queueSection('module-root', { label: '门面图片' })}`;
  } else if (key === 'factory') {
    fields = `${field('标题', 'title', draft.title, { max: 100 })}${field('简述', 'description', draft.description, { multiline: true, max: 60 })}${queueSection('module-root', { label: '工厂媒体' })}`;
  } else if (key === 'business') {
    fields = `<div class="compact-list" data-home-items>${businessRows(draft)}</div>`;
  } else if (key === 'categories') {
    fields = `<div class="item-list" data-home-items>${mediaItemRows(draft, 'categories')}</div>`;
  } else if (key === 'featured') {
    fields = `<div class="item-list" data-home-items>${mediaItemRows(draft, 'featured')}</div>`;
  } else if (key === 'cooperation') {
    fields = `<div class="coop-list" data-home-items>${cooperationRows(draft)}</div>`;
  }
  const conflict = state.conflict ? conflictPanelHtml() : '';
  const body = `<form novalidate id="module-form" class="sheet-form">${conflict}${fields}${errorHtml()}</form>`;
  const hasAdd = ['business', 'categories', 'featured', 'cooperation'].includes(key);
  const items = Array.isArray(draft.items) ? draft.items : [];
  const addDisabled = (key === 'business' && items.length >= 6) || (key === 'cooperation' && items.length >= 30) || state.saving;
  const foot = `${hasAdd ? `<button type="button" class="sheet-add" data-action="add-home-item" ${addDisabled ? 'disabled' : ''}>${icon('plus')}<span>添加</span></button>` : ''}<button type="button" class="sheet-save" data-action="save-module" data-save ${state.saving || anyQueueNotReady() ? 'disabled' : ''}>${state.saving ? '<span class="spinner"></span>保存中' : '保存修改'}</button>`;
  return sheetFrame({ type: 'module', title: MODULE_TITLES[key] || '编辑模块', className: `sheet-key-${key}`, body, foot });
}
function editModule(key) {
  if (state.saving || state.sheet || !state.home) return;
  state.navigationSequence++; disposeQueues();
  state.homeKey = key;
  state.draft = clone(state.home.home.modules[key] || {});
  if (key === 'hero') state.draft.enabled = true;
  if (['business', 'categories', 'featured', 'cooperation'].includes(key) && !Array.isArray(state.draft.items)) state.draft.items = [];
  if (key === 'hero' || key === 'factory') state.draft.mediaIds = Array.isArray(state.draft.mediaIds) ? state.draft.mediaIds : [];
  state.expectedVersion = state.home.dataVersion;
  state.moduleBaseline = canonicalModuleSnapshot(key, state.home.home.modules?.[key]);
  state.moduleUploaded = false;
  state.sheet = 'module';
  state.sheetReturnFocus = `[data-module="${key}"]`;
  state.error = ''; state.dirty = false; state.conflict = false; state.saving = false;
  if (key === 'hero' || key === 'factory') createQueue('module-root', state.draft.mediaIds, state.home.assets || [], 3);
  if (key === 'categories' || key === 'featured') for (const item of state.draft.items) createQueue('item-' + item.id, item.mediaIds || [], state.home.assets || [], 1);
  syncSheet();
}
function modulePayload() {
  const body = clone(state.draft), key = state.homeKey;
  if (key === 'hero') { body.enabled = true; body.mediaIds = [...(state.queues.get('module-root')?.mediaIds || [])]; }
  else if (key === 'factory') { body.mediaIds = [...(state.queues.get('module-root')?.mediaIds || [])]; }
  else if ((key === 'categories' || key === 'featured') && Array.isArray(body.items)) {
    body.items = body.items.map(item => ({ ...item, mediaIds: [...(state.queues.get('item-' + item.id)?.mediaIds || item.mediaIds || [])] }));
  }
  return body;
}
async function saveModule() {
  if (state.saving) return;
  if (!validateForm('#module-form')) return;
  if (anyQueueNotReady()) return;
  const merchant = state.merchant, homeKey = state.homeKey, draft = state.draft;
  state.saving = true; state.error = '';
  patchModuleConflict(); patchSheetError(); patchSheetSavingState();
  try {
    if (state.moduleUploaded) {
      let latest = null;
      try {
        latest = canonicalHome(await api.request('/home'));
      } catch (error) {
        if (error.name === 'AbortError' || error.status === 401) throw error;
        latest = null;
      }
      if (state.merchant !== merchant || state.sheet !== 'module' || state.homeKey !== homeKey || state.draft !== draft) return;
      if (latest) {
        const latestModule = latest?.home?.modules?.[homeKey];
        if (latestModule && canonicalModuleSnapshot(homeKey, latestModule) === state.moduleBaseline) {
          state.expectedVersion = latest.dataVersion;
        }
      }
    }
    const body = { expectedDataVersion: state.expectedVersion, module: modulePayload() };
    const value = await api.request('/home/' + state.homeKey, { method: 'PUT', body });
    if (!state.merchant) return;
    state.home = canonicalHome(value);
    state.homeSignature = homeContentSignature(state.home);
    state.saving = false; state.dirty = false; state.error = '';
    disposeQueues();
    closeSheet({ dispose: false, patch: false, restoreFocus: false });
    state.screen = 'home'; state.active = 'home';
    patchHomeContent();
    window.scrollTo(0, 0); toast('模块已保存');
  } catch (error) {
    if (error.name === 'AbortError' || !state.merchant) return;
    state.saving = false;
    if (error.status === 409) { state.conflict = true; state.dirty = true; state.error = ''; }
    else if (error.status !== 401) state.error = error.message;
    patchSheetError(); patchSheetSavingState(); patchModuleConflict();
  }
}
function latestModuleText(module) {
  const lines = [];
  lines.push(module.enabled ? '显示中' : '已隐藏');
  for (const key of ['name', 'englishName', 'slogan', 'title', 'description']) if (module[key]) lines.push(module[key]);
  for (const item of module.items || []) lines.push([item.title, item.description].filter(Boolean).join(' · '));
  if (module.mediaIds?.length) lines.push('媒体：' + module.mediaIds.length + ' 份');
  return lines.join('\n');
}
async function resolveConflict() {
  const sequence = state.navigationSequence, draft = state.draft;
  try {
    const latest = canonicalHome(await api.request('/home'));
    if (state.sheet !== 'module' || state.navigationSequence !== sequence || state.draft !== draft) return;
    showDialog({
      title: '核对最新资料',
      body: `<p>最新内容如下。继续使用草稿会以你的修改替换此模块。</p><div class="latest-copy">${esc(latestModuleText(latest.home.modules[state.homeKey]))}</div>`,
      primary: '使用草稿继续保存', secondary: '继续编辑',
      onSubmit: async () => { state.expectedVersion = latest.dataVersion; state.conflict = false; closeDialog(); await saveModule(); },
    });
  } catch (error) { if (error.name !== 'AbortError' && state.merchant) toast(error.message, 'error'); }
}

/* ---------- AI generation wizard ---------- */
function readAiPending() {
  try {
    const raw = sessionStorage.getItem(AI_JOB_STORAGE_KEY); if (!raw) return null;
    const value = JSON.parse(raw);
    if (!value || typeof value.jobId !== 'string' || !AI_JOB_ID.test(value.jobId) || typeof value.merchantId !== 'string') return null;
    return { jobId: value.jobId, merchantId: value.merchantId, type: value.type === 'model' ? 'model' : 'flat' };
  } catch { return null; }
}
function storeAiPending(jobId, merchantId, type = 'flat') {
  try { sessionStorage.setItem(AI_JOB_STORAGE_KEY, JSON.stringify({ jobId, merchantId, type: type === 'model' ? 'model' : 'flat' })); } catch { /* storage can be unavailable */ }
}
function clearAiPending() { try { sessionStorage.removeItem(AI_JOB_STORAGE_KEY); } catch { /* storage can be unavailable */ } }
function newAiMaterialState() {
  return { mode: 'images', files: [], session: null, picked: [], videoBusy: false, videoError: '', prefilled: false };
}
function newAiWizardState() {
  return {
    step: 1, type: 'flat',
    materials: { flat: newAiMaterialState(), model: newAiMaterialState() },
    options: { status: 'idle', error: '', models: [], scenes: [], defaultModelId: '', defaultSceneId: '' },
    modelId: '', sceneId: '',
    submitting: false, jobId: '', jobStatus: 'queued', jobError: '', pollError: '', pollTimer: null, polling: false,
    resultUrl: '', resultMediaId: '', adding: false, addingError: '',
  };
}
function aiMaterial(ai = state.ai) { return ai?.materials?.[ai.type === 'model' ? 'model' : 'flat'] || newAiMaterialState(); }
function aiTypeNoun(ai = state.ai) { return ai?.type === 'model' ? '模特图' : ai?.type === 'set' ? '套图' : '平拍图'; }
function stopAiPolling() {
  if (!state.ai) return;
  if (state.ai.pollTimer) { clearTimeout(state.ai.pollTimer); state.ai.pollTimer = null; }
}
function revokeAiMaterials(ai) {
  for (const material of Object.values(ai?.materials || {})) {
    for (const item of material?.files || []) if (String(item?.url || '').startsWith('blob:')) URL.revokeObjectURL(item.url);
  }
}
function resetAiWizard() { stopAiPolling(); revokeAiMaterials(state.ai); state.ai = null; resetAiPipelineDraft(); }
function aiQuotaEnabled() { return Boolean(state.aiQuota?.enabled && state.aiQuota.dailyLimit > 0); }
function aiRemainingText() {
  const quota = state.aiQuota;
  return quota ? `今日剩余 ${quota.remainingToday}/${quota.dailyLimit} 次` : '';
}
function aiFlatButtonHtml() {
  if (!aiQuotaEnabled()) return '';
  const queue = state.queues.get('product');
  const full = Boolean(queue && queue.items.length >= queue.limit);
  return `<button type="button" class="ai-inline-entry" data-action="ai-flat-open" ${full ? 'disabled' : ''} aria-label="AI 生图，今日剩余 ${state.aiQuota.remainingToday}/${state.aiQuota.dailyLimit} 次">${icon('sparkles')}<span>AI 生图（剩 ${state.aiQuota.remainingToday}/${state.aiQuota.dailyLimit}）</span></button>`;
}
function firstProductImageMediaId(queue) {
  return queue?.items?.find(item => item.state === 'done' && item.kind !== 'video' && item.mediaId)?.mediaId || '';
}
function aiCopyButtonHtml() {
  if (!aiQuotaEnabled()) return '';
  const hasImage = Boolean(firstProductImageMediaId(state.queues.get('product')));
  const busy = Boolean(state.aiCopy?.busy);
  return `<button type="button" class="ai-inline-entry ai-copy-btn" data-action="ai-copy-write" ${(!hasImage || busy || state.saving) ? 'disabled' : ''}>${icon('sparkles')}<span>${busy ? 'AI 写文案中…' : 'AI 写文案'}</span></button>`;
}
function aiCopyTagsHtml() {
  const tags = Array.isArray(state.aiCopy?.tags) ? state.aiCopy.tags : [];
  if (!tags.length) return '';
  return `<div class="ai-copy-tags" data-ai-copy-tags><span class="field-label">AI 推荐标签</span><div class="ai-tag-list">${tags.map(tag => `<span class="ai-tag">${esc(tag)}</span>`).join('')}</div><span class="ai-hint">仅供参考展示，不会自动写入标签。</span></div>`;
}
function patchAiEntryButton(slot, selector, html) {
  if (!slot) return;
  const existing = slot.querySelector?.(selector);
  if (!existing || typeof document?.createElement !== 'function') { slot.innerHTML = html; return; }
  const holder = document.createElement('span');
  holder.innerHTML = html;
  const next = holder.firstElementChild;
  if (!next) { slot.innerHTML = html; return; }
  existing.disabled = Boolean(next.disabled);
  existing.className = next.className;
  const ariaLabel = next.getAttribute('aria-label');
  if (ariaLabel === null) existing.removeAttribute('aria-label'); else existing.setAttribute('aria-label', ariaLabel);
  const label = existing.querySelector('span');
  const nextLabel = next.querySelector('span');
  if (label && nextLabel) label.textContent = nextLabel.textContent;
}
function patchProductAiControls() {
  if (state.sheet !== 'product') return;
  const flatSlot = app.querySelector?.('[data-ai-flat-slot]');
  if (flatSlot) patchAiEntryButton(flatSlot, '[data-action="ai-flat-open"]', aiFlatButtonHtml());
  const copySlot = app.querySelector?.('[data-ai-copy-slot]');
  if (copySlot) patchAiEntryButton(copySlot, '[data-action="ai-copy-write"]', aiCopyButtonHtml());
  const tagsSlot = app.querySelector?.('[data-ai-copy-tags-slot]');
  if (tagsSlot) tagsSlot.innerHTML = aiCopyTagsHtml();
  const errorSlot = app.querySelector?.('[data-ai-copy-error]');
  if (errorSlot) { errorSlot.textContent = state.aiCopy?.error || ''; errorSlot.hidden = !state.aiCopy?.error; }
}
function applyAiQuota(quota) {
  if (!quota || typeof quota !== 'object' || !Number.isInteger(quota.dailyLimit)) return;
  state.aiQuota = { enabled: Boolean(quota.enabled), dailyLimit: quota.dailyLimit, usedToday: Number(quota.usedToday) || 0, remainingToday: Number(quota.remainingToday) || 0 };
  patchProductAiControls();
  patchAiPipelineSheetControls();
  redrawAiPipelineDetail();
}
function applyAiRemaining(remaining) {
  if (!state.aiQuota || !Number.isFinite(Number(remaining))) return;
  const left = Math.max(0, Math.min(state.aiQuota.dailyLimit, Number(remaining)));
  state.aiQuota = { ...state.aiQuota, remainingToday: left, usedToday: Math.max(0, state.aiQuota.dailyLimit - left) };
  patchProductAiControls();
}
async function loadAiQuota() {
  if (!state.merchant) return;
  const merchant = state.merchant;
  try {
    const quota = await api.requestAi('/quota');
    if (state.merchant !== merchant) return;
    applyAiQuota(quota);
    maybeResumeAiPending();
  } catch (error) {
    if (error.name === 'AbortError' || state.merchant !== merchant) return;
    state.aiQuota = null; patchProductAiControls();
  }
}
function maybeResumeAiPending() {
  if (state.ai || state.aiResumeDismissed || !aiQuotaEnabled() || state.sheet !== 'product' || !state.draft || state.saving) return;
  const pending = readAiPending();
  if (!pending || pending.merchantId !== state.merchant?.id) return;
  openAiFlatWizard();
}
function redrawAiSheet({ focus = false } = {}) {
  if (state.screen === 'categories' || state.sheet !== 'ai-flat' || !state.ai) return;
  const layer = app.querySelector?.('.sheet-layer');
  const sheet = layer?.querySelector?.('.sheet-ai-flat');
  if (!layer || !sheet || layer.dataset?.sheetKey !== sheetKey()) {
    if (layer) layer.remove?.();
    syncSheet({ focus: false });
    if (focus) app.querySelector?.('.sheet-layer .sheet')?.focus?.({ preventScroll: true });
    return;
  }
  // 原地更新内容与底栏，不重建 .sheet-layer，也不重播抽屉入场动画。
  const { subtitle, body, foot } = aiFlatSheetParts(state.ai);
  const subtitleEl = sheet.querySelector?.('.sheet-subtitle');
  if (subtitleEl) subtitleEl.textContent = subtitle;
  const bodyEl = sheet.querySelector?.('.sheet-body');
  const scrollTop = bodyEl?.scrollTop || 0;
  if (bodyEl) { bodyEl.innerHTML = `<div class="ai-wizard">${body}</div>`; bodyEl.scrollTop = scrollTop; }
  const footEl = sheet.querySelector?.('.sheet-foot');
  if (footEl) footEl.innerHTML = foot;
  if (focus) sheet.focus?.({ preventScroll: true });
}
function aiModelOptionsReady(ai) {
  const options = ai?.options;
  return options?.status === 'ready'
    && options.models.some(item => item.id === ai.modelId)
    && options.scenes.some(item => item.id === ai.sceneId);
}
function aiStep1Ready(ai) {
  if (ai.type === 'model' && !aiModelOptionsReady(ai)) return false;
  const material = aiMaterial(ai);
  if (material.mode === 'images') {
    const processing = material.files.some(item => item.processing);
    return material.files.length >= 1 && material.files.length <= AI_MAX_REFS && !processing;
  }
  return Boolean(material.session) && material.picked.length >= 1 && material.picked.length <= AI_MAX_FRAME_REFS && !material.videoBusy;
}
function aiGenerateLabel(ai) {
  return `${ai.type === 'model' ? '生成模特图' : '生成平拍图'}（消耗 1 次）`;
}
function prepareAiModelMaterials(ai) {
  const material = ai?.materials?.model;
  if (!material || material.prefilled) return;
  material.prefilled = true;
  const queue = state.queues.get('product');
  const mediaIds = (queue?.items || [])
    .filter(item => item.state === 'done' && item.kind !== 'video' && item.mediaId)
    .slice(0, AI_MAX_REFS)
    .map(item => item.mediaId);
  material.files = mediaIds.map(mediaId => ({
    key: 'media-' + newId(), kind: 'media', mediaId, url: mediaUrl(mediaId), processing: false,
  }));
}
async function ensureAiModelOptions({ force = false } = {}) {
  const ai = state.ai;
  if (!ai || ai.step !== 1) return;
  if (!force && ['loading', 'ready'].includes(ai.options.status)) return;
  ai.options = { ...ai.options, status: 'loading', error: '' };
  if (ai.type === 'model') patchAiModelPicker();
  try {
    const value = await api.requestAi('/model-options');
    if (state.ai !== ai) return;
    const models = (Array.isArray(value?.models) ? value.models : [])
      .filter(item => item && typeof item.id === 'string' && item.id && typeof item.name === 'string' && item.name.trim())
      .map(item => ({ id: item.id, name: item.name.trim().slice(0, 20), imageUrl: typeof item.imageUrl === 'string' ? item.imageUrl : '' }))
      .filter(item => item.imageUrl.startsWith('/api/m/ai/model-options/models/'));
    const scenes = (Array.isArray(value?.scenes) ? value.scenes : [])
      .filter(item => item && typeof item.id === 'string' && item.id && typeof item.name === 'string' && item.name.trim())
      .map(item => ({ id: item.id, name: item.name.trim().slice(0, 20) }));
    if (!models.length || !scenes.length) throw new Error('模特选项暂不可用，请稍后再试。');
    const defaultModelId = models.some(item => item.id === value.defaultModelId) ? value.defaultModelId : models[0].id;
    const defaultSceneId = scenes.some(item => item.id === value.defaultSceneId) ? value.defaultSceneId : scenes[0].id;
    ai.options = { status: 'ready', error: '', models, scenes, defaultModelId, defaultSceneId };
    if (!models.some(item => item.id === ai.modelId)) ai.modelId = defaultModelId;
    if (!scenes.some(item => item.id === ai.sceneId)) ai.sceneId = defaultSceneId;
    if (ai.type === 'model') patchAiModelPicker();
  } catch (error) {
    if (error.name === 'AbortError' || state.ai !== ai) return;
    ai.options = { ...ai.options, status: 'error', error: error.message || '模特选项加载失败，请稍后再试。' };
    if (ai.type === 'model') patchAiModelPicker();
  }
}
function patchAiTypeCards() {
  const ai = state.ai;
  const sheet = app.querySelector?.('.sheet-ai-flat');
  if (!ai || !sheet) return;
  const busy = Boolean(aiMaterial(ai).videoBusy);
  const existing = Boolean(state.draft?.id);
  for (const card of [...(sheet.querySelectorAll?.('.ai-type-card') || [])]) {
    const type = card.dataset?.aiType;
    if (!['flat', 'model', 'set'].includes(type)) continue;
    const selected = ai.type === type;
    card.classList?.toggle?.('is-selected', selected);
    card.setAttribute('aria-pressed', String(selected));
    if (type === 'set') {
      const hint = card.querySelector?.('small');
      if (hint) hint.textContent = existing ? '仅新建款式可用' : '图片/视频一键上新';
      card.disabled = existing || busy;
      if (existing) card.setAttribute('aria-disabled', 'true');
      else card.removeAttribute?.('aria-disabled');
    } else {
      card.disabled = busy;
    }
  }
}
function patchAiStep1Controls() {
  const ai = state.ai;
  const sheet = app.querySelector?.('.sheet-ai-flat');
  if (!ai || !sheet || ai.step !== 1) return;
  const material = aiMaterial(ai);
  for (const btn of [...(sheet.querySelectorAll?.('[data-ai-mode]') || [])]) {
    btn.setAttribute('aria-pressed', String(btn.dataset.aiMode === material.mode));
  }
  const imagesPanel = sheet.querySelector?.('[data-ai-panel="images"]');
  const videoPanel = sheet.querySelector?.('[data-ai-panel="video"]');
  if (imagesPanel) imagesPanel.hidden = material.mode !== 'images';
  if (videoPanel) videoPanel.hidden = material.mode !== 'video';
  const modelSection = sheet.querySelector?.('[data-ai-model-section]');
  if (modelSection) modelSection.hidden = ai.type !== 'model';
  patchAiTypeCards();
  const generate = sheet.querySelector?.('[data-ai-generate]');
  if (generate) { generate.disabled = !aiStep1Ready(ai); generate.textContent = aiGenerateLabel(ai); }
}
function patchAiModelPicker() {
  const ai = state.ai;
  const section = app.querySelector?.('.sheet-ai-flat [data-ai-model-section]');
  if (!ai || !section) return;
  section.innerHTML = aiModelPickerHtml(ai);
  patchAiStep1Controls();
}
function patchAiModelSelection() {
  const ai = state.ai;
  const sheet = app.querySelector?.('.sheet-ai-flat');
  if (!ai || !sheet) return;
  for (const card of [...(sheet.querySelectorAll?.('[data-ai-model]') || [])]) {
    card.setAttribute('aria-pressed', String(card.dataset.aiModel === ai.modelId));
  }
  for (const pill of [...(sheet.querySelectorAll?.('[data-ai-scene]') || [])]) {
    pill.setAttribute('aria-pressed', String(pill.dataset.aiScene === ai.sceneId));
  }
  patchAiStep1Controls();
}
function setAiType(type) {
  const ai = state.ai;
  if (!ai || ai.step !== 1 || !['flat', 'model', 'set'].includes(type)) return;
  if (type === 'set' && state.draft?.id) return;
  if (aiMaterial(ai).videoBusy) return;
  if (ai.type === type) return;
  const previous = ai.type;
  ai.type = type;
  if (type === 'set') initAiPipelineDraft();
  if (type === 'set' || previous === 'set') {
    redrawAiSheet();
    patchAiStep1Controls();
    if (type === 'set') ensurePipelineOptions();
    if (type === 'model' && ['idle', 'error'].includes(ai.options.status)) ensureAiModelOptions({ force: true });
    return;
  }
  if (type === 'model') prepareAiModelMaterials(ai);
  const sheet = app.querySelector?.('.sheet-ai-flat');
  if (!sheet) return;
  const imagesPanel = sheet.querySelector?.('[data-ai-panel="images"]');
  const videoPanel = sheet.querySelector?.('[data-ai-panel="video"]');
  if (imagesPanel) imagesPanel.innerHTML = aiImagesPanelBody(ai);
  if (videoPanel) videoPanel.innerHTML = aiVideoPanelBody(ai);
  const modelSection = sheet.querySelector?.('[data-ai-model-section]');
  if (modelSection) { modelSection.hidden = ai.type !== 'model'; modelSection.innerHTML = aiModelPickerHtml(ai); }
  patchAiStep1Controls();
  if (type === 'model' && ['idle', 'error'].includes(ai.options.status)) ensureAiModelOptions({ force: true });
}
function patchAiPanel(mode) {
  const ai = state.ai;
  const sheet = app.querySelector?.('.sheet-ai-flat');
  if (!ai || !sheet || ai.step !== 1) return;
  const panel = sheet.querySelector?.(`[data-ai-panel="${mode}"]`);
  if (panel) panel.innerHTML = mode === 'images' ? aiImagesPanelBody(ai) : aiVideoPanelBody(ai);
  patchAiStep1Controls();
}
function patchAiFrameSelection() {
  const ai = state.ai;
  const sheet = app.querySelector?.('.sheet-ai-flat');
  if (!ai || !sheet) return;
  const material = aiMaterial(ai);
  const picked = new Set(material.picked);
  for (const tile of [...(sheet.querySelectorAll?.('[data-ai-frame]') || [])]) {
    const index = Number(tile.dataset.aiFrame);
    const selected = picked.has(index);
    tile.setAttribute('aria-pressed', String(selected));
    const check = tile.querySelector?.('.ai-frame-check');
    if (selected && !check) tile.insertAdjacentHTML?.('beforeend', `<span class="ai-frame-check">${icon('check')}</span>`);
    if (!selected && check) check.remove?.();
  }
  const count = sheet.querySelector?.('[data-ai-picked-count]');
  if (count) count.textContent = `已选 ${material.picked.length} / ${AI_MAX_FRAME_REFS} 张`;
  const generate = sheet.querySelector?.('[data-ai-generate]');
  if (generate) generate.disabled = !aiStep1Ready(ai);
  patchAiTypeCards();
}
function openAiFlatWizard() {
  if (state.saving || state.sheet !== 'product' || !state.draft) return;
  if (!aiQuotaEnabled()) { toast('当前账号尚未开通 AI 平拍额度', 'error'); return; }
  const productQueue = state.queues.get('product');
  if (productQueue && productQueue.items.length >= productQueue.limit) { toast('款式图片已满 9 张，请先移除一张再使用 AI 生图', 'error'); return; }
  resetAiWizard();
  aiJobResumeDismissed(false);
  const pending = readAiPending();
  state.ai = newAiWizardState();
  state.sheet = 'ai-flat';
  if (pending && pending.merchantId === state.merchant?.id) {
    state.ai.step = 2; state.ai.type = pending.type; state.ai.jobId = pending.jobId; state.ai.jobStatus = 'running';
    syncSheet();
    pollAiJob(0);
  } else {
    syncSheet();
  }
  ensureAiModelOptions();
  loadAiQuota();
}
function aiJobResumeDismissed(value) { state.aiResumeDismissed = Boolean(value); }
function closeAiSubsheet() {
  if (state.sheet !== 'ai-flat') return;
  resetAiWizard();
  state.aiResumeDismissed = true;
  state.sheet = state.draft ? 'product' : '';
  const layer = app.querySelector?.('.sheet-layer');
  if (layer) layer.remove?.();
  if (!state.sheet) { initialAppShellInert(); return; }
  syncSheet({ focus: true });
}
function aiStepsHtml(step) {
  const label = step === 1 ? '选择素材' : '生成并预览';
  return `<div class="ai-steps" aria-label="AI 生图步骤">${[1, 2].map(index => `<span class="ai-step${index === step ? ' is-active' : ''}${index < step ? ' is-done' : ''}">${index}</span>`).join('')}<span class="ai-step-label">${label}</span></div>`;
}
function aiTypeCardsHtml(ai) {
  const busy = Boolean(aiMaterial(ai).videoBusy);
  const existing = Boolean(state.draft?.id);
  const busyAttr = busy ? ' disabled' : '';
  const flatSelected = ai.type === 'flat', modelSelected = ai.type === 'model', setSelected = ai.type === 'set';
  const setDisabled = existing || busy;
  return `<div class="ai-type-section" role="group" aria-label="生成类型">
    <button type="button" class="ai-type-card${flatSelected ? ' is-selected' : ''}" data-ai-type="flat" aria-pressed="${flatSelected}"${busyAttr}>${icon('sparkles')}<span>平拍图</span><small>当前可用</small></button>
    <button type="button" class="ai-type-card${modelSelected ? ' is-selected' : ''}" data-ai-type="model" aria-pressed="${modelSelected}"${busyAttr}>${icon('user')}<span>模特图</span><small>当前可用</small></button>
    <button type="button" class="ai-type-card${setSelected ? ' is-selected' : ''}" data-ai-type="set" aria-pressed="${setSelected}"${setDisabled ? ' disabled' : ''}${existing ? ' aria-disabled="true"' : ''}>${icon('layers')}<span>套图</span><small>${existing ? '仅新建款式可用' : '图片/视频一键上新'}</small></button>
  </div>`;
}
function aiImagesPanelBody(ai) {
  const material = aiMaterial(ai);
  const processing = material.files.some(item => item.processing);
  const hint = ai.type === 'model'
    ? (material.files.length ? '已带入当前款式图片，可删除或继续添加，合计 1–3 张服装参考图，AI 会生成模特上身图。' : '上传 1–3 张服装参考图，AI 会生成模特上身图。')
    : '上传 1–3 张清晰平铺图或挂拍图，AI 会生成平拍上新主图。';
  return `<p class="ai-hint">${hint}</p>
      <div class="ai-ref-grid">
        ${material.files.map((item, index) => `<div class="ai-ref-tile">
          <img src="${esc(item.url)}" alt="参考图 ${index + 1}" loading="lazy" decoding="async">
          <button type="button" class="ai-ref-remove round-hit" data-ai-remove-image="${esc(item.key)}" aria-label="移除第${index + 1}张参考图">${icon('x')}</button>
          ${item.processing ? '<span class="ai-ref-status" role="status"><span class="spinner"></span></span>' : ''}
        </div>`).join('')}
        ${material.files.length < AI_MAX_REFS ? `<button type="button" class="ai-ref-add" data-ai-open-images ${processing ? 'disabled' : ''}>${icon('plus')}<span>添加图片</span></button>` : ''}
      </div>
      <input type="file" data-ai-files accept="image/*" multiple hidden>
      ${processing ? '<p class="ai-status" role="status"><span class="spinner"></span>正在处理参考图…</p>' : ''}`;
}
function aiModelPickerHtml(ai) {
  const options = ai.options;
  if (!options || options.status !== 'ready') {
    if (options?.status === 'error') {
      return `<div class="ai-model-block">
        <span class="field-label">选择模特与场景</span>
        <p class="error-text" role="alert">${esc(options.error || '模特选项加载失败，请稍后再试。')}</p>
        <button type="button" class="ai-video-reselect" data-ai-options-retry>重新加载</button>
      </div>`;
    }
    return `<div class="ai-model-block">
      <span class="field-label">选择模特与场景</span>
      <p class="ai-status" role="status"><span class="spinner"></span>正在加载模特与场景…</p>
    </div>`;
  }
  return `<div class="ai-model-block">
      <span class="field-label">选择模特</span>
      <div class="ai-model-list" role="group" aria-label="选择模特">
        ${options.models.map(model => `<button type="button" class="ai-model-card" data-ai-model="${esc(model.id)}" aria-pressed="${ai.modelId === model.id}" aria-label="${esc(model.name)}">
          <span class="ai-model-thumb"><img src="${esc(model.imageUrl)}" alt="${esc(model.name)}" loading="lazy" decoding="async"><span class="ai-model-check">${icon('check')}</span></span>
          <span class="ai-model-name">${esc(model.name)}</span>
        </button>`).join('')}
      </div>
    </div>
    <div class="ai-model-block">
      <span class="field-label">场景</span>
      <div class="ai-scene-list" role="group" aria-label="选择场景">
        ${options.scenes.map(scene => `<button type="button" class="choice-pill ai-scene-pill" data-ai-scene="${esc(scene.id)}" aria-pressed="${ai.sceneId === scene.id}"><span class="choice-pill-inner">${esc(scene.name)}</span></button>`).join('')}
      </div>
    </div>`;
}
function defaultAiFrameSelection(session) {
  const frames = Array.isArray(session?.frames) ? session.frames : [];
  if (!frames.length) return [];
  const valid = new Set(frames.map(frame => frame.index).filter(index => Number.isInteger(index)));
  const recommended = new Set();
  for (const pick of Array.isArray(session?.aiPick?.picks) ? session.aiPick.picks : []) {
    const index = Number(pick?.index);
    if (Number.isInteger(index) && valid.has(index)) recommended.add(index);
  }
  const selected = frames.map(frame => frame.index).filter(index => recommended.has(index)).slice(0, AI_MAX_FRAME_REFS);
  return selected.length ? selected : [frames[0].index];
}
function aiVideoPanelBody(ai) {
  const material = aiMaterial(ai);
  const pickReasons = new Map((material.session?.aiPick?.picks || []).map(pick => [pick.index, pick.reason || pick.category || '推荐']));
  const videoInput = '<input type="file" data-ai-video accept="video/mp4,video/quicktime" hidden>';
  if (!material.session) {
    const cardBody = material.videoBusy
      ? '<span class="spinner"></span><span class="ai-video-upload-title">正在抽帧并挑选…</span>'
      : `${icon('video')}<span class="ai-video-upload-title">上传短视频自动抽帧</span><span class="ai-video-upload-sub">支持 MP4 / MOV，不超过 18 MB</span>`;
    return `<p class="ai-hint">选择不超过 18 MB 的 MP4 / MOV 短视频，AI 抽取画面并推荐，请勾选 1–${AI_MAX_FRAME_REFS} 张。</p>
      <button type="button" class="ai-video-upload" data-ai-open-video ${material.videoBusy ? 'disabled' : ''}>${cardBody}</button>
      ${videoInput}
      ${material.videoError ? `<p class="error-text" role="alert">${esc(material.videoError)}</p>` : ''}`;
  }
  const reasonText = [...pickReasons.entries()].map(([index, reason]) => `第${index + 1}帧（${esc(reason)}）`).join('，');
  return `<div class="ai-video-toolbar">
      <span class="ai-video-count" data-ai-picked-count>已选 ${material.picked.length} / ${AI_MAX_FRAME_REFS} 张</span>
      <button type="button" class="ai-video-reselect" data-ai-open-video ${material.videoBusy ? 'disabled' : ''}>${material.videoBusy ? '<span class="spinner"></span>正在抽帧并挑选…' : '重新选择视频'}</button>
    </div>
    ${videoInput}
    ${material.videoError ? `<p class="error-text" role="alert">${esc(material.videoError)}</p>` : ''}
    <div class="ai-frame-grid">${material.session.frames.map(frame => {
      const selected = material.picked.includes(frame.index);
      const reason = pickReasons.get(frame.index);
      return `<button type="button" class="ai-frame-tile" data-ai-frame="${frame.index}" aria-pressed="${selected}" aria-label="选择第${frame.index + 1}帧${reason ? '，AI推荐：' + esc(reason) : ''}">
        <img src="${esc(frame.thumbUrl)}" alt="第${frame.index + 1}帧" loading="lazy" decoding="async">
        ${reason ? '<span class="ai-frame-badge">AI 推荐</span>' : ''}
        ${selected ? `<span class="ai-frame-check">${icon('check')}</span>` : ''}
      </button>`;
    }).join('')}</div>
    <p class="ai-hint">${reasonText ? `AI 推荐：${reasonText} · ` : ''}可自由取消或增选 1–${AI_MAX_FRAME_REFS} 张画面。</p>`;
}
function aiFlatSheetParts(ai) {
  const quotaText = aiQuotaEnabled() ? ` · ${aiRemainingText()}` : '';
  const subtitle = `第 ${ai.step} 步 / 共 2 步${quotaText}`;
  const material = aiMaterial(ai);
  const noun = aiTypeNoun(ai);
  let body = aiStepsHtml(ai.step), foot = '';
  if (ai.step === 1) {
    body += aiTypeCardsHtml(ai);
    if (ai.type === 'set') {
      const parts = aiSetPipelineParts();
      body += `<div class="ai-pipeline-wizard" data-ai-pipeline-panel>${parts.body}</div>`;
      foot = parts.foot;
    } else {
      body += `<div class="ai-mode-switch" role="group" aria-label="素材类型">
        <button type="button" class="choice-pill" data-ai-mode="images" aria-pressed="${material.mode === 'images'}"><span class="choice-pill-inner">图片（1–3 张）</span></button>
        <button type="button" class="choice-pill" data-ai-mode="video" aria-pressed="${material.mode === 'video'}"><span class="choice-pill-inner">视频抽帧</span></button>
      </div>
      <div data-ai-panel="images"${material.mode === 'images' ? '' : ' hidden'}>${aiImagesPanelBody(ai)}</div>
      <div data-ai-panel="video"${material.mode === 'video' ? '' : ' hidden'}>${aiVideoPanelBody(ai)}</div>
      <div class="ai-model-section" data-ai-model-section${ai.type === 'model' ? '' : ' hidden'}>${aiModelPickerHtml(ai)}</div>`;
      foot = `<button type="button" class="sheet-save" data-ai-generate ${aiStep1Ready(ai) ? '' : 'disabled'}>${aiGenerateLabel(ai)}</button>`;
    }
  } else {
    if (ai.submitting) {
      body += '<div class="ai-generating" role="status"><span class="spinner"></span><p>正在提交生成任务…</p></div>';
    } else if (ai.jobStatus === 'failed') {
      body += `<div class="ai-result"><p class="error-text" role="alert">${esc(ai.jobError || '生成失败，请重新生成。')}</p><p class="ai-hint">本次未消耗额度，已自动退回。</p></div>`;
    } else if (ai.jobStatus === 'succeeded') {
      body += `<div class="ai-result"><img class="ai-result-image" src="${esc(ai.resultUrl)}" alt="AI 生成的${noun}" loading="eager" decoding="async"><p class="ai-hint">${ai.adding ? '正在压缩并上传成片，完成后会添加到款式图片…' : `${noun}已生成，添加到款式图片后会直接追加到表单，不覆盖已有图片。`}</p>${ai.addingError ? `<p class="error-text" role="alert">${esc(ai.addingError)}</p>` : ''}</div>`;
    } else {
      body += `<div class="ai-generating" role="status"><span class="spinner"></span><p>AI 正在生成${noun}…</p><p class="ai-hint">可以切到后台，回来会自动继续检查进度。</p>${ai.pollError ? `<p class="error-text">${esc(ai.pollError)}</p>` : ''}</div>`;
    }
    const running = ai.submitting || ai.jobStatus === 'queued' || ai.jobStatus === 'running';
    const busy = running || ai.adding;
    if (ai.jobStatus === 'failed') {
      foot = `<button type="button" class="sheet-save" data-ai-regenerate ${busy ? 'disabled' : ''}>重新生成</button>`;
    } else if (ai.jobStatus === 'succeeded') {
      foot = `<button type="button" class="btn" data-ai-regenerate ${busy ? 'disabled' : ''}>重新生成</button><button type="button" class="sheet-save" data-ai-add ${busy ? 'disabled' : ''}>${ai.adding ? '<span class="spinner"></span>正在添加…' : '添加到款式图片'}</button>`;
    } else {
      foot = `<button type="button" class="sheet-save" data-ai-regenerate disabled>${ai.submitting ? '<span class="spinner"></span>提交中' : '<span class="spinner"></span>生成中'}</button>`;
    }
  }
  return { subtitle, body, foot };
}
function aiFlatSheet() {
  const ai = state.ai;
  if (!ai) return '';
  const { subtitle, body, foot } = aiFlatSheetParts(ai);
  return sheetFrame({ type: 'ai-flat', title: 'AI 生图', subtitle, body: `<div class="ai-wizard">${body}</div>`, foot });
}
async function handleAiFiles(files) {
  const ai = state.ai;
  const material = aiMaterial(ai);
  if (!ai || material.mode !== 'images' || ai.step !== 1) return;
  const list = Array.from(files || []);
  const available = Math.max(0, AI_MAX_REFS - material.files.length);
  if (available <= 0) { toast('最多选择 3 张参考图', 'error'); return; }
  if (list.length > available) toast('最多选择 3 张参考图', 'error');
  for (const file of list.slice(0, available)) {
    if (!String(file?.type || '').startsWith('image/')) { toast('仅支持图片文件', 'error'); continue; }
    const item = { key: newId(), kind: 'file', file, name: file.name || 'image.jpg', url: URL.createObjectURL(file), processing: true };
    material.files.push(item);
    if (state.ai === ai && aiMaterial(ai) === material) patchAiPanel('images');
    try {
      const compressed = await compressImage(file);
      if (state.ai !== ai || !material.files.includes(item)) { URL.revokeObjectURL(item.url); continue; }
      const previous = item.url;
      item.file = compressed; item.name = compressed.name || item.name;
      item.url = URL.createObjectURL(compressed); item.processing = false;
      if (previous.startsWith('blob:')) URL.revokeObjectURL(previous);
    } catch (error) {
      if (state.ai !== ai) return;
      material.files = material.files.filter(entry => entry !== item);
      URL.revokeObjectURL(item.url);
      toast(error.message || '图片处理失败，请换一张。', 'error');
    }
    if (state.ai === ai && aiMaterial(ai) === material) patchAiPanel('images');
  }
}
async function handleAiVideo(file) {
  const ai = state.ai;
  const material = aiMaterial(ai);
  if (!ai || material.mode !== 'video' || ai.step !== 1 || material.videoBusy || !file) return;
  const type = String(file.type || '').toLowerCase();
  const name = file.name || 'video.mp4';
  if (!['video/mp4', 'video/quicktime'].includes(type) && !/\.(mp4|mov)$/i.test(name)) { toast('请选择 MP4 或 MOV 视频', 'error'); return; }
  if (file.size > 18 * 1024 * 1024) { toast('视频不能超过 18 MB，请更换视频。', 'error'); return; }
  material.videoBusy = true; material.videoError = ''; material.session = null; material.picked = [];
  patchAiPanel('video');
  try {
    const query = new URLSearchParams({ targetFrames: '20', filename: name }).toString();
    const extracted = await api.requestAi('/video-frames/extract?' + query, { method: 'POST', body: file, headers: { 'Content-Type': type || 'video/mp4' } });
    if (state.ai !== ai) return;
    if (!extracted?.session?.id) throw new Error('抽帧失败，请重试。');
    material.session = extracted.session;
    try {
      const picked = await api.requestAi('/video-frames/ai-pick', { method: 'POST', body: { sessionId: material.session.id } });
      if (state.ai === ai && picked?.session?.id) material.session = picked.session;
    } catch (error) {
      if (error.name === 'AbortError' || state.ai !== ai) return;
      if (!material.session.aiPick) material.videoError = `AI 推荐暂不可用，请手动勾选 1–${AI_MAX_FRAME_REFS} 张画面。`;
    }
    if (state.ai !== ai) return;
    material.picked = defaultAiFrameSelection(material.session);
    material.videoBusy = false; patchAiPanel('video');
  } catch (error) {
    if (error.name === 'AbortError' || state.ai !== ai) return;
    material.videoBusy = false; material.videoError = error.message || '视频抽帧失败，请重试。';
    patchAiPanel('video');
  }
}
function toggleAiFrame(value) {
  const ai = state.ai;
  const material = aiMaterial(ai);
  if (!ai || !material.session) return;
  const index = Number(value);
  if (!Number.isInteger(index)) return;
  if (material.picked.includes(index)) material.picked = material.picked.filter(item => item !== index);
  else if (material.picked.length >= AI_MAX_FRAME_REFS) { toast(`最多选择 ${AI_MAX_FRAME_REFS} 张抽帧`, 'error'); return; }
  else material.picked.push(index);
  patchAiFrameSelection();
}
async function submitAiFlatLay() {
  const ai = state.ai;
  const material = aiMaterial(ai);
  if (!ai || !['images', 'video'].includes(material.mode) || ai.submitting) return;
  if (!aiQuotaEnabled()) { toast('当前账号尚未开通 AI 平拍额度', 'error'); return; }
  if (ai.type === 'model' && !aiModelOptionsReady(ai)) { toast('模特选项尚未加载完成，请稍候。', 'error'); return; }
  if (material.mode === 'images') {
    if (material.files.some(item => item.processing)) { toast('参考图正在处理，请稍候。'); return; }
    if (!material.files.length || material.files.length > AI_MAX_REFS) { toast('请选择 1–3 张参考图', 'error'); return; }
  } else if (!material.session || !material.picked.length || material.picked.length > AI_MAX_FRAME_REFS) { toast(`请选择 1–${AI_MAX_FRAME_REFS} 张抽帧`, 'error'); return; }
  ai.step = 2; ai.submitting = true; ai.jobId = ''; ai.jobStatus = 'queued'; ai.jobError = ''; ai.pollError = '';
  ai.resultUrl = ''; ai.resultMediaId = ''; ai.adding = false; ai.addingError = '';
  stopAiPolling();
  redrawAiSheet();
  try {
    let result;
    if (ai.type === 'model') {
      if (material.mode === 'video') {
        result = await api.requestAi('/model-shot', {
          method: 'POST',
          body: { sessionId: material.session.id, frameIndices: [...material.picked], modelId: ai.modelId, sceneId: ai.sceneId },
        });
      } else {
        const form = new FormData();
        const mediaIds = material.files.filter(item => item.kind === 'media' && item.mediaId).map(item => item.mediaId);
        const files = material.files.filter(item => item.kind !== 'media');
        if (mediaIds.length) form.append('mediaIds', JSON.stringify(mediaIds.slice(0, AI_MAX_REFS)));
        form.append('modelId', ai.modelId);
        form.append('sceneId', ai.sceneId);
        for (const item of files.slice(0, Math.max(0, AI_MAX_REFS - mediaIds.length))) form.append('files', item.file, item.name || 'image.jpg');
        result = await api.requestAi('/model-shot', { method: 'POST', body: form });
      }
    } else if (material.mode === 'video') {
      result = await api.requestAi('/flat-lay', { method: 'POST', body: { sessionId: material.session.id, frameIndices: [...material.picked] } });
    } else {
      const form = new FormData();
      for (const item of material.files.slice(0, AI_MAX_REFS)) form.append('files', item.file, item.name || 'image.jpg');
      result = await api.requestAi('/flat-lay', { method: 'POST', body: form });
    }
    if (state.ai !== ai) return;
    if (!AI_JOB_ID.test(result?.jobId || '')) throw new Error('生成任务响应异常，请重试。');
    ai.submitting = false; ai.jobId = result.jobId; ai.jobStatus = 'queued';
    if (typeof result.remainingToday === 'number') applyAiRemaining(result.remainingToday);
    if (state.merchant?.id) storeAiPending(ai.jobId, state.merchant.id, ai.type);
    redrawAiSheet();
    pollAiJob(0);
  } catch (error) {
    if (error.name === 'AbortError' || state.ai !== ai) return;
    ai.submitting = false; ai.jobStatus = 'failed'; ai.jobError = error.message || '生成失败，请重试。';
    clearAiPending(); redrawAiSheet(); loadAiQuota();
  }
}
async function pollAiJob(delay = 0) {
  const ai = state.ai;
  if (!ai || ai.step !== 2 || !ai.jobId || !['queued', 'running'].includes(ai.jobStatus)) return;
  if (delay > 0) {
    if (!ai.pollTimer) ai.pollTimer = setTimeout(() => { ai.pollTimer = null; pollAiJob(0); }, delay);
    return;
  }
  if (ai.polling) return;
  stopAiPolling(); ai.polling = true;
  try {
    const value = await api.requestAi('/jobs/' + encodeURIComponent(ai.jobId));
    if (state.ai !== ai) return;
    ai.pollError = '';
    if (typeof value?.remainingToday === 'number') applyAiRemaining(value.remainingToday);
    const status = value?.status;
    if (status === 'succeeded') {
      ai.jobStatus = 'succeeded'; ai.resultUrl = '/api/m/ai/jobs/' + encodeURIComponent(ai.jobId) + '/image?variant=original';
      clearAiPending(); redrawAiSheet(); await loadAiQuota(); return;
    }
    if (status === 'failed') {
      ai.jobStatus = 'failed'; ai.jobError = typeof value?.error === 'string' && value.error.trim() ? value.error.trim() : '生成失败，请重新生成。';
      clearAiPending(); redrawAiSheet(); loadAiQuota(); return;
    }
    const next = status === 'queued' ? 'queued' : 'running';
    const changed = next !== ai.jobStatus;
    ai.jobStatus = next;
    if (changed) redrawAiSheet();
    ai.pollTimer = setTimeout(() => { ai.pollTimer = null; pollAiJob(0); }, 1500);
  } catch (error) {
    if (error.name === 'AbortError' || state.ai !== ai) return;
    if (error.status === 401) return;
    if (error.status === 404) {
      ai.jobStatus = 'failed'; ai.jobError = error.message || '生成任务已失效，请重新生成。';
      clearAiPending(); redrawAiSheet(); loadAiQuota(); return;
    }
    ai.pollError = '网络波动，正在重试…';
    if (ai.jobStatus === 'running' || ai.jobStatus === 'queued') redrawAiSheet();
    ai.pollTimer = setTimeout(() => { ai.pollTimer = null; pollAiJob(0); }, 3000);
  } finally { ai.polling = false; }
}
function regenerateAi() {
  const ai = state.ai;
  if (!ai || ai.step !== 2 || ai.submitting || ['queued', 'running'].includes(ai.jobStatus)) return;
  confirmAction('重新生成？', '重新生成会再消耗 1 次今日额度，确定继续？', async () => {
    if (state.ai !== ai) return;
    stopAiPolling(); clearAiPending();
    ai.jobId = ''; ai.jobStatus = 'queued'; ai.jobError = ''; ai.resultUrl = '';
    await submitAiFlatLay();
  }, { primary: '重新生成' });
}
function waitForQueueItem(queue, item, timeout = 120000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      if (queue.disposed || !queue.items.includes(item)) { reject(new Error('图片上传已取消，请重试。')); return; }
      if (item.state === 'done' && item.mediaId) { resolve(item.mediaId); return; }
      if (item.state === 'error' || item.state === 'cancelled') { reject(new Error(item.error || '成片上传失败，请重试。')); return; }
      if (Date.now() - started > timeout) { reject(new Error('成片上传超时，请重试。')); return; }
      setTimeout(check, 100);
    };
    check();
  });
}
async function addAiResultToProduct() {
  const ai = state.ai;
  if (!ai || ai.step !== 2 || ai.jobStatus !== 'succeeded' || ai.adding) return;
  if (state.sheet !== 'ai-flat' || !state.draft) return;
  const queue = state.queues.get('product');
  if (!queue || queue.disposed) { toast('款式表单已关闭，请重新打开', 'error'); return; }
  if (queue.items.length >= queue.limit) { toast('款式图片已满 9 张，请先移除一张', 'error'); return; }
  ai.adding = true; ai.addingError = '';
  redrawAiSheet();
  try {
    const response = await fetch(ai.resultUrl, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error('成片读取失败，请重试。');
    const blob = await response.blob();
    const file = new File([blob], ai.type === 'model' ? 'ai-model.png' : 'ai-flat-lay.png', { type: blob.type || 'image/png' });
    if (state.ai !== ai || state.sheet !== 'ai-flat' || state.queues.get('product') !== queue) return;
    if (queue.items.length >= queue.limit) throw new Error('款式图片已满 9 张，请先移除一张');
    const before = new Set(queue.items.map(entry => entry.key));
    queue.add([file]);
    const item = queue.items.find(entry => !before.has(entry.key));
    if (!item) throw new Error('成片添加到图片列表失败，请重试。');
    const mediaId = await waitForQueueItem(queue, item);
    if (state.ai !== ai) return;
    ai.resultMediaId = mediaId; ai.adding = false;
    closeAiSubsheet();
    toast('已添加到款式图片');
  } catch (error) {
    if (error.name === 'AbortError' || state.ai !== ai) return;
    ai.adding = false; ai.addingError = error.message || '成片添加失败，请重试。'; redrawAiSheet();
  }
}
async function writeProductCopy() {
  if (state.saving || !state.draft || state.aiCopy?.busy) return;
  if (!aiQuotaEnabled()) { toast('当前账号尚未开通 AI 额度', 'error'); return; }
  const mediaId = firstProductImageMediaId(state.queues.get('product'));
  if (!mediaId) { toast('请先上传至少 1 张款式图片', 'error'); return; }
  state.aiCopy = { busy: true, error: '', tags: [] };
  patchProductAiControls();
  try {
    const value = await api.requestAi('/garment-name', { method: 'POST', body: { mediaId } });
    if (!state.draft || !state.merchant) return;
    const name = typeof value?.name === 'string' ? value.name.trim().slice(0, 100) : '';
    const sellingPoint = typeof value?.sellingPoint === 'string' ? value.sellingPoint.trim().slice(0, 1000) : '';
    const tags = Array.isArray(value?.tags) ? value.tags.filter(tag => typeof tag === 'string' && tag.trim()).map(tag => tag.trim().slice(0, 20)).slice(0, 4) : [];
    if (name) state.draft.name = name;
    if (sellingPoint) state.draft.description = sellingPoint;
    state.aiCopy = { busy: false, error: '', tags };
    state.dirty = true;
    const nameInput = app.querySelector?.('[data-bind="name"]'); if (nameInput) nameInput.value = state.draft.name || '';
    const descriptionInput = app.querySelector?.('[data-bind="description"]'); if (descriptionInput) descriptionInput.value = state.draft.description || '';
    patchProductAiControls();
    toast('AI 文案已填入，可手动修改');
  } catch (error) {
    if (error.name === 'AbortError' || !state.draft) return;
    state.aiCopy = { busy: false, error: error.message || 'AI 写文案失败，可手动填写。', tags: [] };
    patchProductAiControls();
  }
}
function cleanupAiOnSheetClose() {
  if (state.sheet !== 'ai-flat') return;
  state.aiResumeDismissed = true;
  resetAiWizard();
}

/* ---------- AI one-click pipeline ---------- */
function resetAiPipelineDraft() {
  for (const key of ['pipeline', 'pipeline-images']) {
    state.queues.get(key)?.dispose();
    state.queues.delete(key);
  }
  state.aiPipeline = null;
  state.pipelineOptions = emptyPipelineOptions();
}
function initAiPipelineDraft() {
  if (state.aiPipeline && state.queues.has('pipeline') && state.queues.has('pipeline-images')) return;
  const saved = readPipelineSelection();
  state.aiPipeline = { mode: 'video', modelId: saved.modelId || '', sceneId: saved.sceneId || '', submitting: false, error: '' };
  state.pipelineOptions = emptyPipelineOptions();
  for (const key of ['pipeline', 'pipeline-images']) {
    state.queues.get(key)?.dispose(); state.queues.delete(key);
  }
  createQueue('pipeline', [], [], 1, { allowVideo: true, markDirty: false });
  createQueue('pipeline-images', [], [], 3, { markDirty: false });
}
function readPipelineSelection() {
  try {
    const raw = localStorage.getItem(AI_PIPELINE_SELECTION_KEY);
    const value = raw ? JSON.parse(raw) : null;
    return {
      modelId: typeof value?.modelId === 'string' ? value.modelId : '',
      sceneId: typeof value?.sceneId === 'string' ? value.sceneId : '',
    };
  } catch { return { modelId: '', sceneId: '' }; }
}
function storePipelineSelection(modelId, sceneId) {
  try {
    if (typeof modelId === 'string' && modelId && typeof sceneId === 'string' && sceneId) {
      localStorage.setItem(AI_PIPELINE_SELECTION_KEY, JSON.stringify({ modelId, sceneId }));
    }
  } catch { /* storage can be unavailable */ }
}
function stopPipelinePolling() {
  if (state.pipelinePollTimer != null) { clearTimeout(state.pipelinePollTimer); state.pipelinePollTimer = null; }
}
function pipelineNeedsPolling() {
  return state.aiPipelines.some(pipeline => AI_PIPELINE_ACTIVE_STATUSES.includes(pipeline?.status) || pipeline?.activeOpStatus === 'running');
}
async function pollAiPipelinesNow() {
  if (state.pipelinePolling) return;
  state.pipelinePolling = true;
  try { await loadAiPipelines(); }
  finally { state.pipelinePolling = false; }
}
function schedulePipelinePolling(delay = 1500) {
  stopPipelinePolling();
  if (!state.merchant || !pipelineNeedsPolling()) return;
  state.pipelinePollTimer = setTimeout(() => {
    state.pipelinePollTimer = null;
    void pollAiPipelinesNow();
  }, delay);
}
function pipelineDetailPipeline() {
  return state.aiPipelines.find(pipeline => pipeline.id === state.aiPipelineDetailId) || null;
}
function categoryLabel(id) {
  if (!id) return '未分类';
  return categoryItems().find(item => item.id === id)?.name || '未分类';
}
function pipelineOptionsReady() {
  const options = state.pipelineOptions;
  return options?.status === 'ready' && options.models.length > 0 && options.scenes.length > 0;
}
function pipelineQuotaText(required) {
  if (!state.aiQuota) return '';
  if (!state.aiQuota.enabled) return '当前账号尚未开通 AI 额度。';
  if (state.aiQuota.remainingToday < required) return `今日剩余 ${state.aiQuota.remainingToday}/${state.aiQuota.dailyLimit} 次，额度不足（需要 ${required} 次）。`;
  return `今日剩余 ${state.aiQuota.remainingToday}/${state.aiQuota.dailyLimit} 次。`;
}
function pipelineStatusLabel(pipeline) {
  if (pipeline.activeOpStatus === 'running') return '重绘中';
  if (pipeline.activeOpStatus === 'failed') return '重绘失败';
  if (pipeline.status === 'queued') return '排队中';
  if (pipeline.status === 'extracting') return '抽帧中';
  if (pipeline.status === 'flat_running') return '生成平拍图';
  if (pipeline.status === 'copy_running') return '生成文案';
  if (pipeline.status === 'model_running') return '生成模特图';
  if (pipeline.status === 'pending_confirm') return '待确认上架';
  if (pipeline.status === 'partial_failed') return '模特图待重绘';
  if (pipeline.status === 'failed') return '生成失败';
  return 'AI 上新';
}
function pipelineStatusMessage(pipeline) {
  if (pipeline.activeOpStatus === 'running') return `正在重绘${pipeline.activeOp === 'flat' ? '平拍图' : '模特图'}…`;
  if (pipeline.activeOpStatus === 'failed') return pipeline.activeError || '重绘失败，已保留原图并退还 1 次额度。';
  if (pipeline.status === 'queued') return '排队中，即将开始抽取关键帧。';
  if (pipeline.status === 'extracting') return '正在抽取并挑选关键帧…';
  if (pipeline.status === 'flat_running') return '正在生成平拍图…';
  if (pipeline.status === 'copy_running') return '正在生成文案并创建草稿…';
  if (pipeline.status === 'model_running') return '正在生成模特图…';
  if (pipeline.status === 'pending_confirm') return '平拍图与模特图已生成，请确认后上架。';
  if (pipeline.status === 'partial_failed') return pipeline.errorMessage || '模特图生成失败，已退还 1 次额度，可重绘模特图。';
  if (pipeline.status === 'failed') return pipeline.errorMessage || 'AI 上新失败，已退还额度，请重试。';
  return '';
}
function pipelineIsErrorState(pipeline) {
  return pipeline.status === 'failed' || pipeline.status === 'partial_failed' || pipeline.activeOpStatus === 'failed';
}
function pipelineStepText(pipeline) {
  if (pipeline.activeOpStatus === 'running') return '重绘中…';
  if (pipeline.status === 'queued') return '排队中…';
  if (pipeline.status === 'extracting') return '抽帧中…';
  if (pipeline.status === 'flat_running') return '生成平拍图中…';
  if (pipeline.status === 'copy_running') return '生成文案中…';
  if (pipeline.status === 'model_running') return '生成模特图中…';
  return pipelineStatusLabel(pipeline);
}
function pipelineCardState(pipeline, variant) {
  if (pipeline.activeOpStatus === 'running') return 'redrawing';
  if (pipeline.activeOpStatus === 'failed') return 'redraw-failed';
  if (pipeline.status === 'failed') return 'failed';
  if (pipeline.status === 'partial_failed') return 'partial-failed';
  if (variant === 'awaiting' || pipeline.awaitingConfirm) return 'awaiting';
  return 'running';
}
function pipelineTopSectionsHtml() {
  if (state.archived) return '';
  const visible = state.aiPipelines.filter(pipeline => pipeline && (
    pipeline.awaitingConfirm || AI_PIPELINE_ACTIVE_STATUSES.includes(pipeline.status) || pipeline.status === 'failed'));
  const active = visible.filter(pipeline => !pipeline.awaitingConfirm);
  const awaiting = visible.filter(pipeline => pipeline.awaitingConfirm);
  let html = '';
  if (active.length) {
    html += `<section class="ai-pipeline-section" data-ai-pipeline-section="active" aria-label="AI 上新任务">
      <div class="ai-pipeline-section-head"><h2>AI 上新任务</h2><span>${active.length} 项</span></div>
      <div class="ai-pipeline-cards product-grid">${active.map(pipeline => aiPipelineCardHtml(pipeline, 'active')).join('')}</div>
    </section>`;
  }
  if (awaiting.length) {
    html += `<section class="ai-pipeline-section ai-pipeline-awaiting" data-ai-pipeline-section="awaiting" aria-label="待确认上架">
      <div class="ai-pipeline-section-head"><h2>待确认上架</h2><span>${awaiting.length} 项</span></div>
      <div class="ai-pipeline-cards product-grid">${awaiting.map(pipeline => aiPipelineCardHtml(pipeline, 'awaiting')).join('')}</div>
    </section>`;
  }
  return html;
}
function aiPipelineCardHtml(pipeline, variant) {
  const product = pipeline.product || {};
  const cardState = pipelineCardState(pipeline, variant);
  const awaitingLike = ['awaiting', 'redrawing', 'redraw-failed', 'partial-failed'].includes(cardState);
  const running = cardState === 'running';
  const rawName = String(product.name || pipeline.generatedName || '').trim();
  const displayName = running
    ? String(pipeline.generatedName || '').trim()
    : rawName || (cardState === 'failed' ? 'AI 上新' : 'AI 上新款');
  const categoryId = product.categoryId || pipeline.categoryId || '';
  const errorMessage = pipelineStatusMessage(pipeline);
  const image = id => `<img class="product-image" src="${mediaUrl(id)}" alt="${esc(displayName || 'AI 上新')}" loading="lazy" decoding="async">`;
  const placeholder = `<span class="product-image product-image-empty ai-pipeline-cover-placeholder">${icon('image')}</span>`;
  let badge = '';
  if (cardState === 'awaiting' || cardState === 'redrawing') {
    badge = '<span class="featured-badge">待确认</span>';
  } else if (cardState === 'partial-failed') {
    badge = '<span class="featured-badge ai-pipeline-badge-error">模特图失败</span>';
  } else if (cardState === 'redraw-failed') {
    badge = '<span class="featured-badge ai-pipeline-badge-error">重绘失败</span>';
  } else if (cardState === 'failed') {
    badge = '<span class="featured-badge ai-pipeline-badge-error">生成失败</span>';
  }
  let coverInner = '';
  let hasProgressiveImage = false;
  if (running) {
    const imageSource = pipeline.sourceVideoMediaId == null || pipeline.sourceVideoMediaId === '';
    const progressiveId = pipeline.modelMediaId || pipeline.flatMediaId
      || (imageSource && Array.isArray(pipeline.keyframeMediaIds) ? pipeline.keyframeMediaIds[0] || '' : '');
    if (progressiveId) {
      hasProgressiveImage = true;
      coverInner = `${image(progressiveId)}<span class="ai-pipeline-cover-scan" aria-hidden="true"></span><span class="ai-pipeline-cover-status" role="status"><span class="spinner"></span><span>${esc(pipelineStepText(pipeline))}</span></span>`;
    } else {
      coverInner = `<span class="ai-pipeline-skeleton" aria-hidden="true"></span><span class="ai-pipeline-cover-status" role="status"><span class="spinner"></span><span>${esc(pipelineStepText(pipeline))}</span></span>`;
    }
  } else if (cardState === 'redrawing') {
    const currentId = product.mediaIds?.[0] || pipeline.modelMediaId || pipeline.flatMediaId || '';
    coverInner = `${currentId ? image(currentId) : placeholder}${badge}<span class="ai-pipeline-redraw-mask" role="status"><span class="spinner"></span><span>重绘中…</span></span>`;
  } else if (cardState === 'failed') {
    const coverId = pipeline.flatMediaId || '';
    coverInner = `${coverId ? image(coverId) : placeholder}${badge}`;
  } else if (cardState === 'partial-failed') {
    const coverId = pipeline.flatMediaId || product.mediaIds?.[0] || '';
    coverInner = `${coverId ? image(coverId) : placeholder}${badge}`;
  } else {
    const coverId = product.mediaIds?.[0] || pipeline.modelMediaId || pipeline.flatMediaId || '';
    coverInner = `${coverId ? image(coverId) : placeholder}${badge}`;
  }
  const clickableCover = ['awaiting', 'redrawing', 'redraw-failed', 'partial-failed'].includes(cardState);
  const coverClass = `product-cover ai-pipeline-cover${running && !hasProgressiveImage ? ' is-skeleton' : ''}`;
  const cover = clickableCover
    ? `<button type="button" class="${coverClass}" data-pipeline-open="${esc(pipeline.id)}" aria-label="查看${esc(displayName || 'AI 上新')}">${coverInner}</button>`
    : `<div class="${coverClass}">${coverInner}</div>`;
  const title = displayName
    ? `<h2 class="product-name">${esc(displayName)}</h2>`
    : `<h2 class="product-name ai-pipeline-name-placeholder" aria-label="AI 上新"><span class="ai-pipeline-placeholder-line ai-pipeline-title-placeholder" aria-hidden="true"></span><span class="sr-only">AI 上新</span></h2>`;
  const more = awaitingLike && cardState !== 'failed'
    ? `<button type="button" class="product-more" data-pipeline-open="${esc(pipeline.id)}" aria-label="查看${esc(displayName || 'AI 上新')}操作">${icon('ellipsis')}</button>`
    : '';
  let subline;
  if (cardState === 'failed') {
    subline = `<div class="product-category ai-pipeline-category-action"><button type="button" class="ai-pipeline-retry-hint" data-pipeline-retry="${esc(pipeline.id)}" aria-label="点击重试：${esc(errorMessage)}"><span aria-hidden="true">点击重试</span><span class="sr-only">${esc(errorMessage)}</span></button></div>`;
  } else if (cardState === 'partial-failed' || cardState === 'redraw-failed') {
    subline = `<div class="product-category ai-pipeline-category-action"><button type="button" class="ai-pipeline-retry-hint" data-pipeline-open="${esc(pipeline.id)}" aria-label="点击重试：${esc(errorMessage)}"><span aria-hidden="true">点击重试</span><span class="sr-only">${esc(errorMessage)}</span></button></div>`;
  } else if (displayName || cardState !== 'running') {
    subline = `<p class="product-category">${esc(categoryLabel(categoryId))}</p>`;
  } else {
    subline = `<p class="product-category ai-pipeline-category-placeholder" aria-hidden="true"><span class="ai-pipeline-placeholder-line is-short"></span></p>`;
  }
  return `<article class="product-card product-grid-card ai-pipeline-card" data-ai-pipeline-card="${esc(pipeline.id)}" data-status="${esc(pipeline.status)}" data-awaiting="${Boolean(pipeline.awaitingConfirm)}" data-pipeline-state="${esc(cardState)}">
    ${cover}
    <div class="product-info">
      <div class="product-name-row">${title}${more}</div>
      ${subline}
    </div>
  </article>`;
}
function patchAiPipelineTop() {
  const top = app.querySelector?.('[data-ai-pipeline-top]');
  if (top) top.innerHTML = pipelineTopSectionsHtml();
}
function pipelineModelPickerHtml(kind, selection) {
  const options = state.pipelineOptions;
  const modelAttr = kind === 'detail' ? 'data-pipeline-detail-model' : 'data-ai-pipeline-model';
  const sceneAttr = kind === 'detail' ? 'data-pipeline-detail-scene' : 'data-ai-pipeline-scene';
  if (!options || options.status !== 'ready') {
    if (options?.status === 'error') {
      return `<div class="ai-model-block">
        <span class="field-label">选择模特与场景</span>
        <p class="error-text" role="alert">${esc(options.error || '模特选项加载失败，请稍后再试。')}</p>
        <button type="button" class="ai-video-reselect" data-pipeline-options-retry>重新加载</button>
      </div>`;
    }
    return `<div class="ai-model-block">
      <span class="field-label">选择模特与场景</span>
      <p class="ai-status" role="status"><span class="spinner"></span>正在加载模特与场景…</p>
    </div>`;
  }
  const modelId = selection?.modelId || '';
  const sceneId = selection?.sceneId || '';
  return `<div class="ai-model-block">
      <span class="field-label">选择模特</span>
      <div class="ai-model-list" role="group" aria-label="选择模特">
        ${options.models.map(model => `<button type="button" class="ai-model-card" ${modelAttr}="${esc(model.id)}" aria-pressed="${modelId === model.id}" aria-label="${esc(model.name)}">
          <span class="ai-model-thumb"><img src="${esc(model.imageUrl)}" alt="${esc(model.name)}" loading="lazy" decoding="async"><span class="ai-model-check">${icon('check')}</span></span>
          <span class="ai-model-name">${esc(model.name)}</span>
        </button>`).join('')}
      </div>
    </div>
    <div class="ai-model-block">
      <span class="field-label">场景</span>
      <div class="ai-scene-list" role="group" aria-label="选择场景">
        ${options.scenes.map(scene => `<button type="button" class="choice-pill ai-scene-pill" ${sceneAttr}="${esc(scene.id)}" aria-pressed="${sceneId === scene.id}"><span class="choice-pill-inner">${esc(scene.name)}</span></button>`).join('')}
      </div>
    </div>`;
}
async function ensurePipelineOptions({ force = false } = {}) {
  if (!state.merchant || typeof api.requestAi !== 'function') return;
  if (!force && ['loading', 'ready'].includes(state.pipelineOptions.status)) return;
  state.pipelineOptions = { ...state.pipelineOptions, status: 'loading', error: '' };
  patchAiPipelinePicker();
  patchAiPipelineSheetControls();
  const merchant = state.merchant;
  try {
    const value = await api.requestAi('/model-options');
    if (state.merchant !== merchant) return;
    const models = (Array.isArray(value?.models) ? value.models : [])
      .filter(item => item && typeof item.id === 'string' && item.id && typeof item.name === 'string' && item.name.trim())
      .map(item => ({ id: item.id, name: item.name.trim().slice(0, 20), imageUrl: typeof item.imageUrl === 'string' ? item.imageUrl : '' }))
      .filter(item => item.imageUrl.startsWith('/api/m/ai/model-options/models/'));
    const scenes = (Array.isArray(value?.scenes) ? value.scenes : [])
      .filter(item => item && typeof item.id === 'string' && item.id && typeof item.name === 'string' && item.name.trim())
      .map(item => ({ id: item.id, name: item.name.trim().slice(0, 20) }));
    if (!models.length || !scenes.length) throw new Error('模特选项暂不可用，请稍后再试。');
    const defaultModelId = models.some(item => item.id === value.defaultModelId) ? value.defaultModelId : models[0].id;
    const defaultSceneId = scenes.some(item => item.id === value.defaultSceneId) ? value.defaultSceneId : scenes[0].id;
    state.pipelineOptions = { status: 'ready', error: '', models, scenes, defaultModelId, defaultSceneId };
    const saved = readPipelineSelection();
    const validModel = id => models.some(item => item.id === id);
    const validScene = id => scenes.some(item => item.id === id);
    const preferredModel = validModel(saved.modelId) ? saved.modelId : defaultModelId;
    const preferredScene = validScene(saved.sceneId) ? saved.sceneId : defaultSceneId;
    if (state.aiPipeline) {
      if (!validModel(state.aiPipeline.modelId)) state.aiPipeline.modelId = preferredModel;
      if (!validScene(state.aiPipeline.sceneId)) state.aiPipeline.sceneId = preferredScene;
    }
    if (state.aiPipelineDetail) {
      if (!validModel(state.aiPipelineDetail.modelId)) state.aiPipelineDetail.modelId = preferredModel;
      if (!validScene(state.aiPipelineDetail.sceneId)) state.aiPipelineDetail.sceneId = preferredScene;
    }
    patchAiPipelinePicker();
    patchAiPipelineSheetControls();
  } catch (error) {
    if (error.name === 'AbortError' || state.merchant !== merchant) return;
    state.pipelineOptions = { ...state.pipelineOptions, status: 'error', error: error.message || '模特选项加载失败，请稍后再试。' };
    patchAiPipelinePicker();
    patchAiPipelineSheetControls();
  }
}
function patchAiPipelinePicker() {
  const createPicker = app.querySelector?.('[data-ai-pipeline-model-picker]');
  if (createPicker && state.aiPipeline) createPicker.innerHTML = pipelineModelPickerHtml('create', state.aiPipeline);
  const detailPicker = app.querySelector?.('[data-pipeline-detail-picker]');
  if (detailPicker && state.aiPipelineDetail) detailPicker.innerHTML = pipelineModelPickerHtml('detail', state.aiPipelineDetail);
}
function patchAiPipelineSelection(kind) {
  const selection = kind === 'detail' ? state.aiPipelineDetail : state.aiPipeline;
  if (!selection) return;
  const root = app.querySelector?.(kind === 'detail' ? '.sheet-ai-pipeline-detail' : '.sheet-ai-flat');
  if (!root) return;
  const modelAttr = kind === 'detail' ? '[data-pipeline-detail-model]' : '[data-ai-pipeline-model]';
  const sceneAttr = kind === 'detail' ? '[data-pipeline-detail-scene]' : '[data-ai-pipeline-scene]';
  for (const card of [...(root.querySelectorAll?.(modelAttr) || [])]) {
    const id = kind === 'detail' ? card.dataset?.pipelineDetailModel : card.dataset?.aiPipelineModel;
    card.setAttribute?.('aria-pressed', String(id === selection.modelId));
  }
  for (const pill of [...(root.querySelectorAll?.(sceneAttr) || [])]) {
    const id = kind === 'detail' ? pill.dataset?.pipelineDetailScene : pill.dataset?.aiPipelineScene;
    pill.setAttribute?.('aria-pressed', String(id === selection.sceneId));
  }
}
function aiPipelineFormReady() {
  const pipeline = state.aiPipeline;
  if (!pipeline || pipeline.submitting) return false;
  if (pipelineOptionsReady() === false) return false;
  if (state.aiQuota && (!state.aiQuota.enabled || state.aiQuota.remainingToday < 2)) return false;
  if (pipeline.mode === 'images') {
    const queue = state.queues.get('pipeline-images');
    if (!queue || !queue.ready || queue.items.length < 1 || queue.items.length > 3) return false;
    return queue.items.every(item => item.kind === 'image' && item.state === 'done' && item.mediaId);
  }
  const queue = state.queues.get('pipeline');
  const video = queue?.items?.find(item => item.kind === 'video' && item.state === 'done' && item.mediaId);
  return Boolean(queue && queue.ready && video);
}
function patchAiPipelineMode() {
  const pipeline = state.aiPipeline;
  const sheet = app.querySelector?.('.sheet-ai-flat');
  if (!pipeline || !sheet) return;
  const mode = pipeline.mode === 'images' ? 'images' : 'video';
  for (const button of [...(sheet.querySelectorAll?.('[data-ai-pipeline-mode]') || [])]) {
    button.setAttribute?.('aria-pressed', String(button.dataset?.aiPipelineMode === mode));
  }
  for (const panel of [...(sheet.querySelectorAll?.('[data-ai-pipeline-panel-mode]') || [])]) {
    panel.hidden = panel.dataset?.aiPipelinePanelMode !== mode;
  }
  patchAiPipelineSheetControls();
}
function patchAiPipelineSheetControls() {
  if (state.sheet !== 'ai-flat' || state.ai?.type !== 'set' || !state.aiPipeline) return;
  const sheet = app.querySelector?.('.sheet-ai-flat');
  if (!sheet) return;
  const submit = sheet.querySelector?.('[data-ai-pipeline-submit]');
  if (submit) {
    submit.disabled = !aiPipelineFormReady();
    submit.innerHTML = state.aiPipeline.submitting ? '<span class="spinner"></span>提交中' : '开始后台生成（消耗 2 次）';
  }
  const quota = sheet.querySelector?.('[data-ai-pipeline-quota-text]');
  if (quota) {
    const text = pipelineQuotaText(2);
    quota.textContent = text;
    quota.hidden = !text;
    quota.classList?.toggle?.('is-warn', Boolean(state.aiQuota && (!state.aiQuota.enabled || state.aiQuota.remainingToday < 2)));
  }
}
function patchAiPipelineSheetError() {
  const node = app.querySelector?.('[data-ai-pipeline-error]');
  if (!node) return;
  const message = state.aiPipeline?.error || '';
  node.textContent = message;
  node.hidden = !message;
}
function aiSetPipelineParts() {
  const pipeline = state.aiPipeline;
  if (!pipeline) return { body: '', foot: '' };
  const mode = pipeline.mode === 'images' ? 'images' : 'video';
  const imageQueue = state.queues.get('pipeline-images');
  const videoQueue = state.queues.get('pipeline');
  const quota = pipelineQuotaText(2);
  const warn = Boolean(state.aiQuota && (!state.aiQuota.enabled || state.aiQuota.remainingToday < 2));
  const body = `<div class="ai-mode-switch" role="group" aria-label="素材类型">
      <button type="button" class="choice-pill" data-ai-pipeline-mode="images" aria-pressed="${mode === 'images'}"><span class="choice-pill-inner">图片（1–3 张）</span></button>
      <button type="button" class="choice-pill" data-ai-pipeline-mode="video" aria-pressed="${mode === 'video'}"><span class="choice-pill-inner">视频</span></button>
    </div>
    <div data-ai-pipeline-panel-mode="images"${mode === 'images' ? '' : ' hidden'}>
      <section class="ai-pipeline-form-section">
        <div class="upload-heading"><span class="field-label">服装图片 *</span><span class="upload-count" data-upload-count="pipeline-images">${imageQueue?.items?.length || 0} / 3</span></div>
        <div data-upload-target="pipeline-images">${queueHtml(imageQueue, 'pipeline-images')}</div>
      </section>
      <p class="ai-hint">支持 JPG / PNG / WebP，上传 1–3 张服装图片；第一张会作为生成中的底图。</p>
    </div>
    <div data-ai-pipeline-panel-mode="video"${mode === 'video' ? '' : ' hidden'}>
      <section class="ai-pipeline-form-section">
        <div class="upload-heading"><span class="field-label">服装视频 *</span><span class="upload-count" data-upload-count="pipeline">${videoQueue?.items?.length || 0} / 1</span></div>
        <div data-upload-target="pipeline">${queueHtml(videoQueue, 'pipeline')}</div>
      </section>
      <p class="ai-hint">支持 MP4 / MOV，不超过 18 MB。AI 会自动抽取并挑选 3–5 张关键帧。</p>
    </div>
    <div class="ai-pipeline-picker" data-ai-pipeline-model-picker>${pipelineModelPickerHtml('create', pipeline)}</div>
    <p class="ai-hint">整套生成消耗 2 次额度（平拍图 + 模特图），任一步失败会自动退还对应额度。</p>
    <p class="ai-hint ai-pipeline-quota${warn ? ' is-warn' : ''}" data-ai-pipeline-quota-text ${quota ? '' : 'hidden'}>${esc(quota)}</p>
    <p class="error-text" data-ai-pipeline-error role="alert" ${pipeline.error ? '' : 'hidden'}>${esc(pipeline.error || '')}</p>`;
  const foot = `<button type="button" class="sheet-save" data-ai-pipeline-submit ${aiPipelineFormReady() ? '' : 'disabled'}>${pipeline.submitting ? '<span class="spinner"></span>提交中' : '开始后台生成（消耗 2 次）'}</button>`;
  return { body, foot };
}
async function submitAiPipeline() {
  const pipeline = state.aiPipeline;
  if (!pipeline || pipeline.submitting) return;
  if (state.sheet !== 'ai-flat' || state.ai?.type !== 'set') return;
  const imageMode = pipeline.mode === 'images';
  const queue = state.queues.get(imageMode ? 'pipeline-images' : 'pipeline');
  let requestBody;
  if (imageMode) {
    const items = queue?.items || [];
    const mediaIds = items.filter(item => item.kind === 'image' && item.state === 'done' && item.mediaId).map(item => item.mediaId);
    if (!queue || !queue.ready || items.length < 1 || items.length > 3 || mediaIds.length !== items.length) {
      toast('请先上传 1–3 张服装图片', 'error'); return;
    }
    requestBody = { imageMediaIds: mediaIds, modelId: pipeline.modelId, sceneId: pipeline.sceneId };
  } else {
    const video = queue?.items?.find(item => item.kind === 'video' && item.state === 'done' && item.mediaId);
    if (!queue || !queue.ready || !video) { toast('请先上传服装视频', 'error'); return; }
    requestBody = { videoMediaId: video.mediaId, modelId: pipeline.modelId, sceneId: pipeline.sceneId };
  }
  if (!pipelineOptionsReady()) { toast('模特选项尚未加载完成，请稍候。', 'error'); return; }
  if (state.aiQuota && (!state.aiQuota.enabled || state.aiQuota.remainingToday < 2)) {
    toast(!state.aiQuota.enabled ? '当前账号尚未开通 AI 额度' : '今日剩余额度不足 2 次，无法开始。', 'error');
    return;
  }
  const merchant = state.merchant;
  pipeline.submitting = true; pipeline.error = '';
  patchAiPipelineSheetControls(); patchAiPipelineSheetError();
  try {
    const value = await api.requestAi('/pipelines', {
      method: 'POST',
      body: requestBody,
    });
    if (state.merchant !== merchant || state.aiPipeline !== pipeline) return;
    if (!value?.pipeline?.id) throw new Error('提交失败，请重试。');
    if (value.quota) applyAiQuota(value.quota);
    storePipelineSelection(pipeline.modelId, pipeline.sceneId);
    pipeline.submitting = false;
    updatePipelineLocal(value.pipeline);
    closeSheet({ dispose: true, patch: true, restoreFocus: true });
    patchAiPipelineTop();
    toast('已提交，AI 正在后台生成');
    schedulePipelinePolling(0);
  } catch (error) {
    if (error.name === 'AbortError' || state.merchant !== merchant || state.aiPipeline !== pipeline) return;
    pipeline.submitting = false;
    pipeline.error = error.message || '提交失败，请重试。';
    patchAiPipelineSheetControls(); patchAiPipelineSheetError();
    loadAiQuota();
  }
}
function updatePipelineLocal(pipeline) {
  if (!pipeline || typeof pipeline.id !== 'string') return;
  const exists = state.aiPipelines.some(item => item.id === pipeline.id);
  state.aiPipelines = exists
    ? state.aiPipelines.map(item => item.id === pipeline.id ? pipeline : item)
    : [pipeline, ...state.aiPipelines];
  state.aiPipelinesLoaded = true;
  patchAiPipelineTop();
  redrawAiPipelineDetail();
  schedulePipelinePolling();
}
async function loadAiPipelines() {
  if (!state.merchant || typeof api.requestAi !== 'function') return;
  const merchant = state.merchant;
  const sequence = ++state.pipelineSequence;
  try {
    const value = await api.requestAi('/pipelines');
    if (sequence !== state.pipelineSequence || state.merchant !== merchant) return;
    const items = Array.isArray(value?.items) ? value.items.filter(item => item && typeof item.id === 'string') : [];
    state.aiPipelines = items;
    state.aiPipelinesLoaded = true;
    if (value.quota) applyAiQuota(value.quota);
    patchAiPipelineTop();
    redrawAiPipelineDetail();
    schedulePipelinePolling();
  } catch (error) {
    if (error.name === 'AbortError' || state.merchant !== merchant) return;
    if (error.status === 401) return;
    schedulePipelinePolling();
  }
}
function openAiPipelineDetail(id) {
  const pipeline = state.aiPipelines.find(item => item.id === id);
  if (!pipeline) { toast('AI 上新任务不存在。', 'error'); return; }
  if (state.saving) return;
  state.aiPipelineDetailId = id;
  state.aiPipelineDetail = { modelId: pipeline.activeModelId || pipeline.modelId || '', sceneId: pipeline.activeSceneId || pipeline.sceneId || '', busyOp: '', error: '' };
  state.sheet = 'ai-pipeline-detail';
  state.sheetReturnFocus = `[data-pipeline-open="${id}"]`;
  state.dirty = false; state.error = '';
  syncSheet();
  ensurePipelineOptions();
  loadAiPipelines();
}
function aiPipelineDetailParts(pipeline, detail) {
  const product = pipeline.product || {};
  const name = String(product.name || pipeline.generatedName || 'AI 上新款').trim() || 'AI 上新款';
  const category = categoryLabel(product.categoryId || pipeline.categoryId);
  const description = String(product.description ?? pipeline.generatedDescription ?? '').trim();
  const awaiting = Boolean(pipeline.awaitingConfirm);
  const redrawing = pipeline.activeOpStatus === 'running';
  const busy = Boolean(detail?.busyOp);
  const quotaOk = !state.aiQuota || (state.aiQuota.enabled && state.aiQuota.remainingToday >= 1);
  const canRedrawFlat = awaiting && !redrawing && !busy && quotaOk && Array.isArray(pipeline.keyframeMediaIds) && pipeline.keyframeMediaIds.length > 0;
  const canRedrawModel = awaiting && !redrawing && !busy && quotaOk && Boolean(pipeline.flatMediaId);
  const subtitle = `${pipelineStatusLabel(pipeline)}${state.aiQuota && state.aiQuota.enabled ? ` · 今日剩余 ${state.aiQuota.remainingToday}/${state.aiQuota.dailyLimit} 次` : ''}`;
  let banner = '';
  if (redrawing) {
    banner = `<div class="ai-pipeline-banner is-running" role="status"><span class="spinner"></span><span>正在重绘${pipeline.activeOp === 'flat' ? '平拍图' : '模特图'}…可以关闭页面，后台会继续完成。</span></div>`;
  } else if (pipeline.activeOpStatus === 'failed') {
    banner = `<div class="ai-pipeline-banner is-error" role="alert">${esc(pipeline.activeError || '重绘失败，已保留原图并退还 1 次额度。')}</div>`;
  } else if (pipeline.status === 'partial_failed') {
    banner = `<div class="ai-pipeline-banner is-error" role="alert">${esc(pipeline.errorMessage || '模特图生成失败，已退还 1 次额度，可重绘模特图。')}</div>`;
  } else if (awaiting) {
    banner = `<div class="ai-pipeline-banner is-success">${icon('check')}<span>草稿已生成并保持下架，请确认后上架。</span></div>`;
  } else {
    banner = `<div class="ai-pipeline-banner"><span>${esc(pipelineStatusMessage(pipeline))}</span></div>`;
  }
  const previews = [
    pipeline.modelMediaId ? { id: pipeline.modelMediaId, label: '模特图（封面）', alt: `${name} 模特图` } : null,
    pipeline.flatMediaId ? { id: pipeline.flatMediaId, label: '平拍图', alt: `${name} 平拍图` } : null,
  ].filter(Boolean);
  const previewsHtml = previews.length
    ? `<div class="ai-pipeline-previews">${previews.map(item => `<figure class="ai-pipeline-preview"><img src="${mediaUrl(item.id)}" alt="${esc(item.alt)}" loading="eager" decoding="async"><figcaption>${esc(item.label)}</figcaption></figure>`).join('')}</div>`
    : `<div class="ai-pipeline-preview-empty">${icon('image')}<span>图片生成后会显示在这里</span></div>`;
  const productHtml = `<section class="ai-pipeline-product-card">
    <div class="ai-pipeline-detail-row"><span class="field-label">款式名称</span><p class="ai-pipeline-detail-value">${esc(name)}</p></div>
    <div class="ai-pipeline-detail-row"><span class="field-label">分类</span><p class="ai-pipeline-detail-value">${esc(category)}</p></div>
    <div class="ai-pipeline-detail-row"><span class="field-label">款式简介</span><p class="ai-pipeline-detail-description">${esc(description || '暂无描述')}</p></div>
  </section>`;
  const redrawHtml = awaiting ? `<section class="ai-pipeline-redraw">
    <div class="ai-pipeline-detail-head"><span class="field-label">重绘图片</span><span class="ai-hint">每次消耗 1 次额度</span></div>
    <div class="ai-pipeline-redraw-block">
      <button type="button" class="btn ai-pipeline-redraw-btn" data-pipeline-redraw="flat" data-pipeline-id="${esc(pipeline.id)}" ${canRedrawFlat ? '' : 'disabled'}>重绘平拍图</button>
      <p class="ai-hint">只替换平拍图，保留现有模特图；失败会保留旧图并退还 1 次额度。</p>
    </div>
    <div class="ai-pipeline-redraw-block">
      <div class="ai-pipeline-picker" data-pipeline-detail-picker>${pipelineModelPickerHtml('detail', detail)}</div>
      <button type="button" class="btn ai-pipeline-redraw-btn" data-pipeline-redraw="model" data-pipeline-id="${esc(pipeline.id)}" ${canRedrawModel ? '' : 'disabled'}>重绘模特图</button>
      <p class="ai-hint">可切换模特或场景；失败会保留旧图并退还 1 次额度。</p>
    </div>
    <p class="error-text" data-pipeline-detail-error role="alert" ${detail?.error ? '' : 'hidden'}>${esc(detail?.error || '')}</p>
    ${!quotaOk ? '<p class="ai-hint is-warn">今日剩余额度不足 1 次，暂无法重绘。</p>' : ''}
  </section>` : '';
  const foot = awaiting
    ? `<button type="button" class="btn" data-pipeline-edit-product="${esc(pipeline.id)}" ${redrawing || busy ? 'disabled' : ''}>${icon('pencil')}<span>编辑款式</span></button><button type="button" class="sheet-save" data-pipeline-publish="${esc(pipeline.id)}" ${redrawing || busy ? 'disabled' : ''}>确认上架</button>`
    : '';
  return { subtitle, body: `${banner}${previewsHtml}${productHtml}${redrawHtml}`, foot };
}
function aiPipelineDetailSheet() {
  const pipeline = pipelineDetailPipeline();
  if (!pipeline) {
    return sheetFrame({ type: 'ai-pipeline-detail', title: 'AI 上新草稿', body: `<div class="ai-wizard ai-pipeline-detail">${fallback('AI 上新任务不存在或已更新', { iconName: 'sparkles' })}</div>` });
  }
  const detail = state.aiPipelineDetail || { modelId: pipeline.modelId, sceneId: pipeline.sceneId, busyOp: '', error: '' };
  const { subtitle, body, foot } = aiPipelineDetailParts(pipeline, detail);
  return sheetFrame({ type: 'ai-pipeline-detail', title: 'AI 上新草稿', subtitle, body: `<div class="ai-wizard ai-pipeline-detail">${body}</div>`, foot });
}
function redrawAiPipelineDetail({ focus = false } = {}) {
  if (state.screen === 'categories' || state.sheet !== 'ai-pipeline-detail') return;
  const layer = app.querySelector?.('.sheet-layer');
  const sheet = layer?.querySelector?.('.sheet-ai-pipeline-detail');
  if (!layer || !sheet || layer.dataset?.sheetKey !== sheetKey()) {
    if (layer) layer.remove?.();
    syncSheet({ focus: false });
    if (focus) app.querySelector?.('.sheet-layer .sheet')?.focus?.({ preventScroll: true });
    return;
  }
  const pipeline = pipelineDetailPipeline();
  const detail = state.aiPipelineDetail || { modelId: pipeline?.modelId || '', sceneId: pipeline?.sceneId || '', busyOp: '', error: '' };
  if (!pipeline) {
    const bodyEl = sheet.querySelector?.('.sheet-body');
    if (bodyEl) bodyEl.innerHTML = `<div class="ai-wizard ai-pipeline-detail">${fallback('AI 上新任务不存在或已更新', { iconName: 'sparkles' })}</div>`;
    return;
  }
  const { subtitle, body, foot } = aiPipelineDetailParts(pipeline, detail);
  const subtitleEl = sheet.querySelector?.('.sheet-subtitle');
  if (subtitleEl) subtitleEl.textContent = subtitle;
  const bodyEl = sheet.querySelector?.('.sheet-body');
  const scrollTop = bodyEl?.scrollTop || 0;
  if (bodyEl) { bodyEl.innerHTML = `<div class="ai-wizard ai-pipeline-detail">${body}</div>`; bodyEl.scrollTop = scrollTop; }
  const footEl = sheet.querySelector?.('.sheet-foot');
  if (footEl) footEl.innerHTML = foot;
  if (focus) sheet.focus?.({ preventScroll: true });
}
async function retryAiPipeline(id) {
  if (state.saving) return;
  const pipeline = state.aiPipelines.find(item => item.id === id);
  if (!pipeline) return;
  if (state.aiQuota && (!state.aiQuota.enabled || state.aiQuota.remainingToday < 2)) {
    toast(!state.aiQuota.enabled ? '当前账号尚未开通 AI 额度' : '今日剩余额度不足 2 次，无法重试。', 'error');
    return;
  }
  confirmAction('重试 AI 上新？', '重试会重新消耗 2 次今日额度，确定继续？', async () => {
    const merchant = state.merchant;
    const value = await api.requestAi('/pipelines/' + encodeURIComponent(id) + '/retry', { method: 'POST' });
    if (state.merchant !== merchant) return;
    if (!value?.pipeline?.id) throw new Error('重试失败，请稍后再试。');
    if (value.quota) applyAiQuota(value.quota);
    updatePipelineLocal(value.pipeline);
    schedulePipelinePolling(0);
    toast('已重新提交 AI 上新');
  }, { primary: '重试' });
}
function redrawAiPipeline(id, op) {
  const pipeline = state.aiPipelines.find(item => item.id === id);
  const detail = state.aiPipelineDetail;
  if (!pipeline || !detail || detail.busyOp) return;
  if (pipeline.activeOpStatus === 'running') return;
  if (op === 'flat' && !(Array.isArray(pipeline.keyframeMediaIds) && pipeline.keyframeMediaIds.length)) {
    toast('缺少关键帧，无法重绘平拍图', 'error'); return;
  }
  if (state.aiQuota && (!state.aiQuota.enabled || state.aiQuota.remainingToday < 1)) {
    toast(!state.aiQuota.enabled ? '当前账号尚未开通 AI 额度' : '今日剩余额度不足 1 次，无法重绘。', 'error'); return;
  }
  const label = op === 'flat' ? '平拍图' : '模特图';
  confirmAction(`重绘${label}？`, `重绘会消耗 1 次今日额度，旧的${label}会被替换${op === 'model' ? '，可使用当前选择的模特和场景' : ''}。`, async () => {
    const merchant = state.merchant;
    detail.busyOp = op; detail.error = '';
    redrawAiPipelineDetail();
    try {
      const body = op === 'flat' ? { op: 'flat' } : { op: 'model', modelId: detail.modelId, sceneId: detail.sceneId };
      const value = await api.requestAi('/pipelines/' + encodeURIComponent(id) + '/redraw', { method: 'POST', body });
      if (state.merchant !== merchant) return;
      if (!value?.pipeline?.id) throw new Error('重绘提交失败，请稍后再试。');
      if (value.quota) applyAiQuota(value.quota);
      if (op === 'model') storePipelineSelection(detail.modelId, detail.sceneId);
      detail.busyOp = ''; detail.error = '';
      updatePipelineLocal(value.pipeline);
      schedulePipelinePolling(0);
      toast(`已提交重绘${label}`);
    } catch (error) {
      detail.busyOp = '';
      detail.error = error.message || '重绘失败，请稍后再试。';
      redrawAiPipelineDetail();
      if (error.status === 409) void loadAiPipelines();
      throw error;
    }
  }, { primary: `重绘${label}` });
}
async function editPipelineProduct(id) {
  const pipeline = state.aiPipelines.find(item => item.id === id);
  const productId = pipeline?.draftProductId || pipeline?.product?.id;
  if (!productId) { toast('草稿商品尚未生成。', 'error'); return; }
  if (state.saving) return;
  await editProduct(productId);
}
async function publishAiPipeline(id) {
  const pipeline = state.aiPipelines.find(item => item.id === id);
  if (!pipeline) return;
  const productId = pipeline.draftProductId || pipeline.product?.id;
  if (!productId) { toast('草稿商品尚未生成。', 'error'); return; }
  if (pipeline.activeOpStatus === 'running') return;
  confirmAction('上架款式？', '上架后款式将显示在款式列表和访客端。', async () => {
    const merchant = state.merchant;
    await api.request('/products/' + encodeURIComponent(productId) + '/status', { method: 'PATCH', body: { archived: false } });
    if (state.merchant !== merchant) return;
    if (state.sheet === 'ai-pipeline-detail') closeSheet({ dispose: true, patch: false, restoreFocus: false });
    await Promise.all([loadAiPipelines(), loadProducts()]);
    toast('款式已上架');
  }, { primary: '上架' });
}

/* ---------- Products ---------- */
function categoryPillsHtml() {
  const cats = categoryItems();
  return `<button type="button" class="category-pill" data-category-pill="" aria-pressed="${!state.categoryId}"><span class="category-pill-inner">全部</span></button>
        ${cats.map(cat => `<button type="button" class="category-pill" data-category-pill="${esc(cat.id)}" aria-pressed="${state.categoryId === cat.id}"><span class="category-pill-inner">${esc(cat.name)}</span></button>`).join('')}`;
}
function productsToolbarHtml() {
  return `<div class="products-toolbar">
    <div class="search-row">
      <form novalidate class="search-form" id="search-form" role="search"><span class="search-icon" aria-hidden="true">${icon('search')}</span><input name="query" type="text" inputmode="search" aria-label="搜索款式" placeholder="搜索款式" value="${esc(state.query)}" maxlength="100" autocomplete="off"></form>
      <button type="button" class="new-product-btn" data-action="new-product"><span class="btn-dark-visual">${icon('plus')}<span>新增</span></span></button>
    </div>
    <div class="category-pills-row">
      <div class="category-pills" role="group" aria-label="款式分类" data-pill-signature="${esc(state.categoriesSignature)}">${categoryPillsHtml()}</div>
      <button type="button" class="icon-box-btn manage-categories-btn" data-action="manage-categories" aria-label="管理分类"><span class="icon-box-visual">${icon('tags')}</span></button>
    </div>
  </div>`;
}
function productsListBodyHtml() {
  const cats = categoryItems();
  const categoryName = id => cats.find(item => item.id === id)?.name || '未分类';
  if (state.listLoading) return loadingHtml();
  if (state.listError) return fallback(state.listError, { retry: true, iconName: 'shirt' });
  if (!state.products.length) {
    const filtering = Boolean(state.query || state.categoryId);
    const message = filtering ? '没有找到款式' : state.archived ? '暂无下架款式' : '还没有款式，先新增一款';
    const action = filtering ? '<button type="button" class="btn" data-action="clear-product-filter">清除筛选</button>' : '';
    const className = !filtering && !state.archived ? 'products-empty-fill' : '';
    return fallback(message, { iconName: 'shirt', action, className });
  }
  const cards = state.products.map((product, index) => {
    const imageId = product.mediaIds?.[0];
    const eager = index < 4;
    const priority = index === 0 ? ' fetchpriority="high"' : '';
    const image = imageId
      ? `<img class="product-image" src="${mediaUrl(imageId)}" alt="${esc(product.name)}" loading="${eager ? 'eager' : 'lazy'}"${priority} decoding="async">`
      : `<span class="product-image product-image-empty">${icon('image')}</span>`;
    return `<article class="product-card product-grid-card" data-product-id="${esc(product.id)}">
        <button type="button" class="product-cover" data-product-edit="${esc(product.id)}" aria-label="编辑${esc(product.name)}">${image}${product.featured ? '<span class="featured-badge">主打</span>' : ''}</button>
        <div class="product-info">
          <div class="product-name-row"><h2 class="product-name">${esc(product.name)}</h2><button type="button" class="product-more" data-product-menu="${esc(product.id)}" aria-label="更多操作">${icon('ellipsis')}</button></div>
          <p class="product-category">${esc(product.categoryId ? categoryName(product.categoryId) : '未分类')}</p>
        </div>
      </article>`;
  }).join('');
  const pages = Math.max(1, Math.ceil(state.total / state.limit));
  const pagination = state.total > state.limit
    ? `<div class="pagination"><button class="btn" type="button" data-page="${state.page - 1}" ${state.page <= 1 ? 'disabled' : ''}>上一页</button><span>${state.page} / ${pages}</span><button class="btn" type="button" data-page="${state.page + 1}" ${state.page >= pages ? 'disabled' : ''}>下一页</button></div>`
    : '';
  return `<div class="product-grid">${cards}</div>${pagination}`;
}
function productsListHtml() {
  return `<div class="products-list" data-products-list>${productsListBodyHtml()}</div>`;
}
function syncRenderedProductsSignatures() {
  if (!state.productsLoaded) return;
  state.productsSignature = productsListSignatureOf(state.products, state.total, categoryItems());
  state.categoriesSignature = contentSignature(categoryItems());
}
function renderProducts() {
  syncRenderedProductsSignatures();
  mountApp(shell(productsHeader(), `${productsToolbarHtml()}<div data-ai-pipeline-top>${pipelineTopSectionsHtml()}</div>${productsListHtml()}`, 'products-content'));
}
function patchProductsList() {
  const list = app.querySelector?.('[data-products-list]');
  if (!list) return;
  list.innerHTML = productsListBodyHtml();
}
function patchProductsChrome({ categoriesChanged = false } = {}) {
  for (const button of [...(app.querySelectorAll?.('[data-archived]') || [])]) {
    const archived = button.dataset?.archived === '1';
    button.setAttribute?.('aria-pressed', String(archived === Boolean(state.archived)));
  }
  const pills = app.querySelector?.('.category-pills');
  if (!pills) return;
  const signature = contentSignature(categoryItems());
  if (categoriesChanged || pills.dataset?.pillSignature !== signature) {
    pills.innerHTML = categoryPillsHtml();
    if (pills.dataset) pills.dataset.pillSignature = signature;
    return;
  }
  for (const button of [...(pills.querySelectorAll?.('[data-category-pill]') || [])]) {
    const id = button.dataset?.categoryPill || '';
    button.setAttribute?.('aria-pressed', String(id === (state.categoryId || '')));
  }
}
async function loadProducts() {
  const merchant = state.merchant;
  const sequence = ++state.listSequence;
  const key = productsQueryKey();
  const cached = Boolean(state.productsLoaded && state.productsKey === key);
  if (!cached) {
    state.listLoading = true; state.listError = '';
    if (state.screen === 'products') {
      if (app.querySelector?.('[data-products-list]')) patchProductsList();
      else render();
    }
  } else {
    state.listLoading = false;
    if (state.screen === 'products' && !app.querySelector?.('[data-products-list]')) render();
  }
  try {
    const params = new URLSearchParams({ q: state.query, categoryId: state.categoryId, archived: state.archived ? '1' : '0', page: String(state.page), limit: String(state.limit) });
    const [products, categories] = await Promise.all([api.request('/products?' + params), api.request('/categories')]);
    if (sequence !== state.listSequence || state.merchant !== merchant || state.screen !== 'products') return;
    state.listLoading = false;
    const items = Array.isArray(products?.items) ? products.items : [];
    const total = Number.isFinite(Number(products?.total)) ? Number(products.total) : 0;
    const categoryList = Array.isArray(categories?.items) ? categories.items : [];
    const nextListSignature = productsListSignatureOf(items, total, categoryList);
    const nextCategorySignature = contentSignature(categoryList);
    state.listError = '';
    if (cached && nextListSignature === state.productsSignature && nextCategorySignature === state.categoriesSignature) return;
    const previousCategorySignature = state.categoriesSignature;
    state.products = items; state.total = total; setCategories(categoryList);
    state.productsLoaded = true; state.productsKey = key;
    state.productsSignature = nextListSignature; state.categoriesSignature = nextCategorySignature;
    patchProductsList();
    patchProductsChrome({ categoriesChanged: nextCategorySignature !== previousCategorySignature });
  } catch (error) {
    if (sequence !== state.listSequence || error.name === 'AbortError' || !state.merchant || state.merchant !== merchant) return;
    if (error.status === 401 || cached) return;
    state.listLoading = false; state.listError = error.message || '加载失败，请重试。';
    if (state.screen === 'products') patchProductsList();
  } finally {
    if (sequence === state.listSequence) state.listLoading = false;
  }
}
async function editProduct(id) {
  const sequence = ++state.navigationSequence, merchant = state.merchant, sourceScreen = state.screen;
  const current = () => state.navigationSequence === sequence && state.merchant === merchant && state.screen === sourceScreen;
  try {
    const [value, categories] = await Promise.all([
      id ? api.request('/products/' + encodeURIComponent(id)) : Promise.resolve({ product: { name: '', description: '', categoryId: null, mediaIds: [], featured: false, sku: '', tagIds: [] } }),
      api.request('/categories'),
    ]);
    if (!current()) return;
    setCategories(categories.items);
    disposeQueues();
    state.draft = clone(value.product);
    state.draft.tagIds = [...new Set((state.draft.tagIds || []).filter(tagId => typeof tagId === 'string'))];
    state.sheet = 'product';
    state.sheetReturnFocus = id ? `[data-product-edit="${id}"]` : '[data-action="new-product"]';
    state.productMenuId = '';
    state.error = ''; state.dirty = false; state.conflict = false; state.saving = false;
    state.aiCopy = { busy: false, error: '', tags: [] };
    createQueue('product', state.draft.mediaIds || [], state.draft.assets || [], 9);
    syncSheet();
    loadAiQuota();
  } catch (error) { if (error.name !== 'AbortError' && current()) toast(error.message, 'error'); }
}
function productNameFieldHtml(draft) {
  const disabled = state.saving ? 'disabled' : '';
  const error = state.aiCopy?.error || '';
  return `<div class="field ai-name-field">
    <div class="field-head">
      <label class="field-label" for="product-name">款式名称 *</label>
      <span data-ai-copy-slot>${aiCopyButtonHtml()}</span>
    </div>
    <input id="product-name" class="field-input" type="text" data-bind="name" maxlength="100" ${disabled} required autocomplete="off" value="${esc(draft.name ?? '')}">
    <p class="error-text" data-ai-copy-error role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p>
  </div>`;
}
function productSheet() {
  const draft = state.draft, queue = state.queues.get('product');
  if (!draft) return '';
  const cats = categoryItems();
  const choices = `<div class="field category-field">
    <div class="field-head"><span class="field-label">分类</span><button type="button" class="icon-box-btn" data-action="manage-categories" aria-label="管理分类"><span class="icon-box-visual">${icon('tags')}</span></button></div>
    <div class="category-choices" role="group" aria-label="选择分类">
      <button type="button" class="choice-pill" data-product-category-choice="" aria-pressed="${!draft.categoryId}"><span class="choice-pill-inner">未分类</span></button>
      ${cats.map(cat => `<button type="button" class="choice-pill" data-product-category-choice="${esc(cat.id)}" aria-pressed="${draft.categoryId === cat.id}"><span class="choice-pill-inner">${esc(cat.name)}</span></button>`).join('')}
    </div>
  </div>`;
  const featuredRow = `<div class="featured-section">
    <span class="featured-divider" aria-hidden="true"></span>
    <div class="switch-row featured-row"><span>设为主打</span>${switchControl('设为主打', 'featured', draft.featured)}</div>
    ${draft.archived ? '<p class="hint">下架款式上架后可设为主打。</p>' : ''}
  </div>`;
  const panel = `<form novalidate id="product-form" class="sheet-form"><div class="form-panel">
    ${queueSection('product', { label: '款式图片', required: true, action: `<span data-ai-flat-slot>${aiFlatButtonHtml()}</span>` })}
    ${productNameFieldHtml(draft)}
    ${field('款号', 'sku', draft.sku, { max: 80, placeholder: '选填，例如 C123' })}
    ${choices}
    ${field('款式简介', 'description', draft.description, { multiline: true, max: 1000 })}
    <div data-ai-copy-tags-slot>${aiCopyTagsHtml()}</div>
    ${featuredRow}
    ${errorHtml()}
  </div></form>`;
  const foot = `<button type="button" class="sheet-save" data-action="save-product" data-save ${state.saving || !queue?.ready ? 'disabled' : ''}>${state.saving ? '<span class="spinner"></span>保存中' : '保存修改'}</button>`;
  return sheetFrame({ type: 'product', title: draft.id ? '编辑款式' : '新增款式', body: panel, foot });
}
async function saveProduct() {
  if (state.saving) return;
  if (!validateForm('#product-form')) return;
  const queue = state.queues.get('product');
  if (!queue || !queue.ready || !queue.mediaIds.length) { state.error = '请选择 1–9 张图片，并等待全部上传完成。'; patchSheetError(); return; }
  const draft = state.draft;
  const body = { name: draft.name, description: draft.description || '', categoryId: draft.categoryId || null, mediaIds: queue.mediaIds, featured: Boolean(draft.featured), sku: draft.sku || '' };
  state.saving = true; state.error = '';
  patchSheetError(); patchSheetSavingState();
  try {
    await api.request('/products' + (draft.id ? '/' + encodeURIComponent(draft.id) : ''), { method: draft.id ? 'PUT' : 'POST', body });
    if (!state.merchant) return;
    state.saving = false; state.dirty = false;
    disposeQueues();
    closeSheet({ dispose: false, patch: false, restoreFocus: false });
    await loadProducts();
    await loadAiPipelines();
    toast('款式已保存');
  } catch (error) {
    if (error.name === 'AbortError' || !state.merchant) return;
    state.saving = false; state.error = error.message;
    patchSheetError(); patchSheetSavingState();
  }
}
function productMenuSheet() {
  const product = state.products.find(item => item.id === state.productMenuId);
  if (!product) return '';
  const featured = Boolean(product.featured), archived = Boolean(product.archived);
  const body = `<div class="menu-list">
    <button type="button" class="menu-item" data-product-menu-edit="${esc(product.id)}" ${state.saving ? 'disabled' : ''}>${icon('pencil')}<span>编辑款式</span></button>
    <button type="button" class="menu-item" data-product-menu-featured="${esc(product.id)}" ${featured || state.saving ? 'disabled' : ''} ${archived ? 'aria-disabled="true"' : ''}>${icon('gem')}<span>${featured ? '已为主打' : '设为主打'}</span></button>
    <button type="button" class="menu-item" data-product-menu-status="${esc(product.id)}" ${state.saving ? 'disabled' : ''}>${icon('archive')}<span>${archived ? '上架' : '下架'}</span></button>
    <button type="button" class="menu-item menu-item-danger" data-product-menu-delete="${esc(product.id)}" ${state.saving ? 'disabled' : ''}>${icon('trash-2')}<span>删除</span></button>
  </div>`;
  return sheetFrame({ type: 'product-menu', title: '款式操作', subtitle: product.name || '', body });
}
function patchProductMenuBusy() {
  const product = state.products.find(item => item.id === state.productMenuId);
  for (const button of [...(app.querySelectorAll?.('[data-product-menu-edit],[data-product-menu-featured],[data-product-menu-status],[data-product-menu-delete]') || [])]) {
    const data = button.dataset || {};
    let disabled = Boolean(state.saving);
    if (product && data.productMenuFeatured !== undefined) disabled = disabled || Boolean(product.featured) || Boolean(product.archived);
    button.disabled = Boolean(disabled);
  }
}
function openProductMenu(id) {
  if (state.saving) return;
  const product = state.products.find(item => item.id === id);
  if (!product) return;
  state.sheet = 'product-menu';
  state.productMenuId = id;
  state.sheetReturnFocus = `[data-product-menu="${id}"]`;
  state.dirty = false; state.error = ''; state.conflict = false;
  syncSheet();
}
async function productMenuFeatured(id) {
  if (state.saving) return;
  const product = state.products.find(item => item.id === id);
  if (!product) return;
  if (product.archived) { toast('请先上架款式。'); return; }
  if (product.featured) return;
  state.saving = true; patchProductMenuBusy();
  try {
    const detail = await api.request('/products/' + encodeURIComponent(id));
    if (!state.merchant) return;
    const item = detail?.product || {};
    const body = {
      name: item.name ?? product.name ?? '', description: item.description ?? product.description ?? '',
      categoryId: item.categoryId || null, mediaIds: item.mediaIds || product.mediaIds || [],
      featured: true, sku: item.sku || '',
    };
    await api.request('/products/' + encodeURIComponent(id), { method: 'PUT', body });
    if (!state.merchant) return;
    state.saving = false;
    closeSheet({ dispose: true, patch: false, restoreFocus: false });
    await loadProducts();
    toast('已设为主打');
  } catch (error) {
    if (error.name === 'AbortError' || !state.merchant || error.status === 401) return;
    state.saving = false;
    patchProductMenuBusy();
    if (error.code === 'mobile_featured_full') toast('主打款式已满，请先移除一项。', 'error');
    else if (error.code === 'mobile_featured_unavailable') toast('请先上架款式。', 'error');
    else toast(error.message || '保存失败，请重试。', 'error');
  }
}
function productMenuStatus(id) {
  const product = state.products.find(item => item.id === id);
  if (!product) return;
  const nextArchived = !product.archived;
  forceCloseSheet({ restoreFocus: false });
  confirmAction(product.archived ? '上架款式？' : '下架款式？', product.archived ? '上架后款式将重新显示。' : '下架后将从主打款式中移除。', async () => {
    await api.request('/products/' + encodeURIComponent(product.id) + '/status', { method: 'PATCH', body: { archived: nextArchived } });
    closeDialog();
    await Promise.all([loadProducts(), loadAiPipelines()]);
  }, { primary: product.archived ? '上架' : '下架' });
}
function productMenuDelete(id) {
  const product = state.products.find(item => item.id === id);
  if (!product) return;
  forceCloseSheet({ restoreFocus: false });
  confirmAction('删除款式？', `“${product.name}”将从当前款式中移除。`, async () => {
    await api.request('/products/' + encodeURIComponent(product.id), { method: 'DELETE' });
    closeDialog();
    await Promise.all([loadProducts(), loadAiPipelines()]);
  }, { primary: '删除', danger: true });
}

/* ---------- Categories page ---------- */
function openCategoriesPage() {
  if (state.saving) return;
  state.categoryDraft = clone(categoryItems().map(item => ({ id: item.id, name: item.name })));
  state.categoryDirty = false; state.categoryError = ''; state.categorySaving = false;
  state.screen = 'categories';
  window.scrollTo(0, 0);
  render();
}
function resetCategoryDraft() {
  state.categoryDraft = null; state.categoryDirty = false; state.categorySaving = false; state.categoryError = '';
}
function leaveCategoriesPage() {
  if (state.categorySaving) return;
  const goBack = () => { resetCategoryDraft(); state.screen = state.active || 'products'; render(); window.scrollTo(0, 0); };
  if (state.categoryDirty) confirmAction('放弃未保存修改？', '分类修改尚未保存。', goBack, { primary: '放弃修改' });
  else goBack();
}
function categoriesListHtml() {
  const draft = Array.isArray(state.categoryDraft) ? state.categoryDraft : [];
  return draft.length
    ? `<div class="category-manage-list">${draft.map(item => `<div class="category-manage-row" data-category-row="${esc(item.id)}">
        <span class="category-manage-name">${esc(item.name)}</span>
        <button type="button" class="cat-icon-btn" data-category-edit="${esc(item.id)}" aria-label="编辑${esc(item.name)}" ${state.categorySaving ? 'disabled' : ''}>${icon('pencil')}</button>
        <button type="button" class="cat-icon-btn" data-category-delete="${esc(item.id)}" aria-label="删除${esc(item.name)}" ${state.categorySaving ? 'disabled' : ''}>${icon('trash-2')}</button>
      </div>`).join('')}</div>`
    : fallback('还没有分类', { iconName: 'layers' });
}
function categoriesContentHtml() {
  const error = state.categoryError ? `<div class="form-error" data-category-error role="alert">${esc(state.categoryError)}</div>` : '';
  return `${error}${categoriesListHtml()}`;
}
function patchCategoriesPage() {
  const content = app.querySelector?.('.categories-content');
  if (content) content.innerHTML = categoriesContentHtml();
  const back = app.querySelector?.('[data-action="categories-back"]');
  if (back) back.disabled = Boolean(state.categorySaving);
  const add = app.querySelector?.('[data-action="categories-add"]');
  if (add) add.disabled = Boolean(state.categorySaving);
  const save = app.querySelector?.('[data-action="categories-save"]');
  if (!save) return;
  save.disabled = Boolean(state.categorySaving);
  if (state.categorySaving) {
    if (save.dataset?.busy !== '1') {
      if (save.dataset) save.dataset.busy = '1';
      save.innerHTML = '<span class="spinner"></span>保存中';
    }
  } else if (save.dataset?.busy === '1') {
    if (save.dataset) save.dataset.busy = '';
    save.innerHTML = '保存修改';
  }
}
function renderCategories() {
  const html = `<div class="app-shell categories-page">
    <header class="app-header categories-header">
      <div class="header-left"><button type="button" class="back-btn" data-action="categories-back" aria-label="返回" ${state.categorySaving ? 'disabled' : ''}>${icon('chevron-left')}</button></div>
      <h1 class="page-title header-center">分类管理</h1>
      <span class="header-spacer" aria-hidden="true"></span>
    </header>
    <main class="content categories-content">${categoriesContentHtml()}</main>
    <footer class="page-foot">
      <button type="button" class="sheet-add" data-action="categories-add" ${state.categorySaving ? 'disabled' : ''}>${icon('plus')}<span>添加</span></button>
      <button type="button" class="sheet-save" data-action="categories-save" ${state.categorySaving ? 'disabled' : ''}>${state.categorySaving ? '<span class="spinner"></span>保存中' : '保存修改'}</button>
    </footer>
  </div>`;
  app.innerHTML = html;
  document.body.style.overflow = '';
}
function addCategoryDraft() {
  if (state.categorySaving || !Array.isArray(state.categoryDraft)) return;
  textDialog('新增分类', '', name => {
    const value = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (!value) throw new Error('请输入分类名称。');
    if (Array.from(value).length > 40) throw new Error('分类名称最多 40 个字。');
    if (state.categoryDraft.some(item => String(item.name).trim().toLocaleLowerCase() === value.toLocaleLowerCase())) throw new Error('分类名称不能重复。');
    state.categoryDraft.push({ id: 'new-' + newId(), name: value });
    state.categoryDirty = true;
    patchCategoriesPage();
  }, { label: '分类名称', max: 40 });
}
function editCategoryDraft(id) {
  if (state.categorySaving || !Array.isArray(state.categoryDraft)) return;
  const item = state.categoryDraft.find(entry => entry.id === id);
  if (!item) return;
  textDialog('编辑分类', item.name, name => {
    const value = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (!value) throw new Error('请输入分类名称。');
    if (Array.from(value).length > 40) throw new Error('分类名称最多 40 个字。');
    if (state.categoryDraft.some(entry => entry.id !== id && String(entry.name).trim().toLocaleLowerCase() === value.toLocaleLowerCase())) throw new Error('分类名称不能重复。');
    item.name = value;
    state.categoryDirty = true;
    patchCategoriesPage();
  }, { label: '分类名称', max: 40 });
}
function deleteCategoryDraft(id) {
  if (state.categorySaving || !Array.isArray(state.categoryDraft)) return;
  state.categoryDraft = state.categoryDraft.filter(item => item.id !== id);
  state.categoryDirty = true;
  patchCategoriesPage();
}
async function saveCategories() {
  if (state.categorySaving || !Array.isArray(state.categoryDraft)) return;
  const draft = state.categoryDraft;
  const names = draft.map(item => String(item.name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim());
  if (names.some(name => !name)) { state.categoryError = '请填写分类名称。'; patchCategoriesPage(); return; }
  if (names.some(name => Array.from(name).length > 40)) { state.categoryError = '分类名称最多 40 个字。'; patchCategoriesPage(); return; }
  const seen = new Set();
  for (const name of names) {
    const key = name.toLocaleLowerCase();
    if (seen.has(key)) { state.categoryError = '分类名称不能重复。'; patchCategoriesPage(); return; }
    seen.add(key);
  }
  draft.forEach((item, index) => { item.name = names[index]; });
  const baseline = categoryItems();
  const originalIds = new Set(baseline.map(item => item.id));
  const draftIds = new Set(draft.map(item => item.id));
  const removed = baseline.filter(item => !draftIds.has(item.id));
  const updated = draft.filter(item => originalIds.has(item.id) && baseline.find(entry => entry.id === item.id)?.name !== item.name);
  const added = draft.filter(item => !originalIds.has(item.id));
  state.categorySaving = true; state.categoryError = ''; patchCategoriesPage();
  let attempted = false;
  try {
    for (const item of removed) {
      attempted = true;
      await api.request('/categories/' + encodeURIComponent(item.id), { method: 'DELETE' });
      setCategories(categoryItems().filter(entry => entry.id !== item.id));
    }
    for (const item of updated) {
      attempted = true;
      const value = await api.request('/categories/' + encodeURIComponent(item.id), { method: 'PUT', body: { name: item.name } });
      setCategories(categoryItems().map(entry => entry.id === item.id ? { ...entry, ...(value?.id ? value : { name: item.name }) } : entry));
    }
    for (const item of added) {
      attempted = true;
      const value = await api.request('/categories', { method: 'POST', body: { name: item.name } });
      if (value?.id) {
        item.id = value.id;
        setCategories([...categoryItems(), { id: value.id, name: value.name || item.name }]);
      }
    }
    let fresh = null;
    try { const result = await api.request('/categories'); fresh = Array.isArray(result?.items) ? result.items : null; } catch (error) { if (error.status === 401 || error.name === 'AbortError') throw error; fresh = null; }
    if (fresh) setCategories(fresh);
    state.categorySaving = false;
    state.categoryDraft = null; state.categoryDirty = false; state.categoryError = '';
    if (state.draft && state.sheet === 'product' && state.draft.categoryId && !categoryItems().some(item => item.id === state.draft.categoryId)) {
      state.draft.categoryId = null; state.dirty = true;
    }
    state.screen = state.active || 'products';
    render(); loadProducts(); window.scrollTo(0, 0); toast('分类已保存');
  } catch (error) {
    if (error.name === 'AbortError' || !state.merchant) return;
    if (error.status === 401) return;
    state.categorySaving = false;
    state.categoryError = error.message || '保存失败，请重试。';
    if (attempted) {
      try {
        const latest = await api.request('/categories');
        if (Array.isArray(latest?.items)) setCategories(latest.items);
      } catch (refreshError) { /* keep the local draft and let the user retry */ }
    }
    if (state.screen === 'categories') patchCategoriesPage();
  }
}

/* ---------- Contact ---------- */
function normalizeTel(value) { return String(value || '').replace(/[^\d+]/g, ''); }
function patchRuleRow(rule, { rightText, smallText } = {}) {
  const row = app.querySelector?.(`[data-card-rule="${rule}"]`);
  if (!row) return;
  if (rightText !== undefined) {
    const right = row.querySelector?.('.rule-right');
    if (right) {
      let label = right.querySelector?.('[data-rule-summary]');
      if (!label) label = [...(right.querySelectorAll?.('span') || [])].find(node => !node.querySelector?.('img')) || null;
      if (label) {
        label.textContent = rightText;
        if (rightText) label.removeAttribute?.('hidden'); else label.setAttribute?.('hidden', '');
      }
    }
  }
  if (smallText !== undefined) {
    const small = row.querySelector?.('.rule-copy small');
    if (small) small.textContent = smallText;
  }
}
function contactContentHtml() {
  if (!state.contact) {
    if (state.listLoading || !state.listError) return loadingHtml();
    return fallback(state.listError, { retry: true, iconName: 'phone' });
  }
  const stored = state.contact;
  const hero = state.contactHome?.home?.modules?.hero || {};
  const brandName = hero.name || state.merchant?.name || '名片';
  const qr = stored.qrMediaId
    ? `<img class="contact-qr-img" src="${mediaUrl(stored.qrMediaId)}" alt="联系二维码" loading="eager" fetchpriority="high" decoding="async">`
    : `<span class="contact-qr-icon">${icon('qr-code')}</span>`;
  const actions = `${stored.phone ? `<a class="contact-action" href="tel:${esc(normalizeTel(stored.phone))}">${icon('phone')}<span>拨打电话</span></a>` : ''}${stored.phone && stored.wechatId ? '<span class="contact-action-divider" aria-hidden="true"></span>' : ''}${stored.wechatId ? `<button type="button" class="contact-action" data-action="contact-copy-wechat">${icon('copy')}<span>复制微信号</span></button>` : ''}`;
  const card = `<section class="contact-black-card" data-contact-preview>
    <div class="contact-card-top">
      <div class="contact-brand"><h2>${esc(brandName)}</h2>${hero.englishName ? `<p class="contact-black-en">${esc(hero.englishName)}</p>` : ''}</div>
      <div class="contact-qr-box">${qr}</div>
    </div>
    <div class="contact-info">
      ${stored.name ? `<p class="contact-contact-person">联系人 · ${esc(stored.name)}</p>` : ''}
      ${stored.phone ? `<p class="contact-phone">${esc(stored.phone)}</p>` : '<p class="contact-phone-empty">尚未填写联系电话</p>'}
      ${stored.address ? `<p class="contact-address">${icon('map-pin')}<span>${esc(stored.address)}</span></p>` : ''}
    </div>
    ${actions ? `<div class="contact-card-actions">${actions}</div>` : ''}
  </section>`;
  const entry = `<button type="button" class="contact-edit-entry" data-action="edit-contact"><span class="entry-icon">${icon('pencil')}</span><span class="entry-copy"><strong>编辑联系方式</strong></span><span class="entry-chevron" aria-hidden="true">${icon('chevron-right')}</span></button>`;
  const questionnaire = state.cardData?.questionnaire || { enabled: false, fields: [] };
  const notificationText = notificationRuleLabel();
  const rules = `<section class="card-rules contact-rules" aria-label="访客设置">
    <button type="button" class="card-rule" data-card-rule="questionnaire"><span class="entry-icon" aria-hidden="true">${icon('sliders-horizontal')}</span><span class="rule-copy"><strong>访客问卷设置</strong></span><span class="rule-right"><span data-rule-summary>${questionnaire.enabled ? '已开启' : '已关闭'}</span>${icon('chevron-right')}</span></button>
    <button type="button" class="card-rule" data-card-rule="notifications"><span class="entry-icon" aria-hidden="true">${icon('send')}</span><span class="rule-copy"><strong>留言通知</strong></span><span class="rule-right"><span data-rule-summary ${notificationText ? '' : 'hidden'}>${esc(notificationText)}</span>${icon('chevron-right')}</span></button>
  </section>`;
  return `${card}${entry}${rules}`;
}
function renderContact() {
  mountApp(shell(brandHeader('contact', '预览访客联系方式'), contactContentHtml(), 'contact-content'));
}
function patchContactContent() {
  const content = app.querySelector?.('.contact-content');
  if (!content) return;
  content.innerHTML = contactContentHtml();
}
function reconcileContactRules() {
  if (!state.contact) return;
  patchRuleRow('questionnaire', { rightText: state.cardData?.questionnaire?.enabled ? '已开启' : '已关闭' });
  patchRuleRow('notifications', { rightText: notificationRuleLabel() });
}
function refreshContactSignature() {
  if (!state.contact) return;
  state.contactSignature = contactContentSignature(state.contact, state.contactHome, state.cardData, state.cardNotification);
}
async function loadContact() {
  const merchant = state.merchant;
  const sequence = ++state.listSequence;
  const cached = Boolean(state.contact);
  if (!cached) {
    state.listLoading = true; state.listError = '';
    if (!state.draft) state.draft = {};
    if (state.screen === 'contact') {
      if (app.querySelector?.('.contact-content')) patchContactContent();
      else render();
    }
  } else {
    state.listLoading = false;
    if (state.screen === 'contact' && !app.querySelector?.('.contact-content')) render();
  }
  try {
    const [value, home, card, notifications] = await Promise.all([
      api.request('/contact'),
      api.request('/home').catch(error => { if (error.status === 401) throw error; return null; }),
      api.request('/card').catch(error => { if (error.status === 401) throw error; return null; }),
      api.request('/notifications').catch(error => { if (error.status === 401) throw error; return null; }),
    ]);
    if (sequence !== state.listSequence || state.merchant !== merchant || state.screen !== 'contact') return;
    state.listLoading = false;
    const nextHome = home || state.contactHome;
    const nextCard = card || state.cardData;
    const nextNotifications = notifications || state.cardNotification;
    const nextSignature = contactContentSignature(value, nextHome, nextCard, nextNotifications);
    state.listError = '';
    if (cached && nextSignature === state.contactSignature) return;
    state.contact = value;
    state.contactHome = nextHome;
    if (home) state.cardHome = home;
    if (card) state.cardData = card;
    if (notifications) state.cardNotification = notifications;
    state.contactSignature = nextSignature;
    const editing = state.sheet === 'contact' || state.dirty;
    if (!editing) {
      state.draft = { name: value.name || '', phone: value.phone || '', wechatId: value.wechatId || '', address: value.address || '', qrMediaId: value.qrMediaId || '' };
      const existing = state.queues.get('contact-qr');
      if (existing) { existing.dispose(); state.queues.delete('contact-qr'); }
      createQueue('contact-qr', state.draft.qrMediaId ? [state.draft.qrMediaId] : [], value.assets || [], 1);
    }
    if (state.screen === 'contact') patchContactContent();
  } catch (error) {
    if (sequence !== state.listSequence || error.name === 'AbortError' || !state.merchant || state.merchant !== merchant) return;
    if (error.status === 401 || cached) return;
    state.listLoading = false; state.listError = error.message || '加载失败，请重试。';
    if (state.screen === 'contact') patchContactContent();
  } finally {
    if (sequence === state.listSequence) state.listLoading = false;
  }
}
function openContactSheet() {
  if (state.saving || !state.contact) return;
  if (!state.draft) state.draft = { name: state.contact.name || '', phone: state.contact.phone || '', wechatId: state.contact.wechatId || '', address: state.contact.address || '', qrMediaId: state.contact.qrMediaId || '' };
  if (!state.queues.has('contact-qr')) createQueue('contact-qr', state.draft.qrMediaId ? [state.draft.qrMediaId] : [], state.contact.assets || [], 1);
  state.sheet = 'contact';
  state.sheetReturnFocus = '[data-action="edit-contact"]';
  state.error = ''; state.dirty = false; state.conflict = false;
  syncSheet();
}
function contactSheet() {
  const draft = state.draft; if (!draft) return '';
  const queue = state.queues.get('contact-qr');
  const panel = `<form novalidate id="contact-form" class="sheet-form"><div class="form-panel">
    ${field('联系人', 'name', draft.name, { max: 100, autocomplete: 'name' })}
    ${field('联系电话', 'phone', draft.phone, { max: 40, required: true, type: 'tel', inputmode: 'tel', autocomplete: 'tel' })}
    ${field('微信号', 'wechatId', draft.wechatId, { max: 80 })}
    ${field('联系地址', 'address', draft.address, { multiline: true, max: 240, autocomplete: 'street-address' })}
    ${queueSection('contact-qr', { label: '微信二维码' })}
    ${errorHtml()}
  </div></form>`;
  const foot = `<button type="button" class="sheet-save" data-action="save-contact" data-save ${state.saving || !queue?.ready ? 'disabled' : ''}>${state.saving ? '<span class="spinner"></span>保存中' : '保存修改'}</button>`;
  return sheetFrame({ type: 'contact', title: '编辑联系方式', body: panel, foot });
}
async function saveContact() {
  if (state.saving) return;
  if (!validateForm('#contact-form')) return;
  const queue = state.queues.get('contact-qr');
  if (queue && !queue.ready) { state.error = '请等待二维码上传完成。'; patchSheetError(); return; }
  state.saving = true; state.error = '';
  patchSheetError(); patchSheetSavingState();
  try {
    const draft = state.draft || {};
    const qrMediaId = queue ? (queue.mediaIds[0] || '') : (draft.qrMediaId || '');
    const value = await api.request('/contact', { method: 'PUT', body: { schemaVersion: 2, name: draft.name || '', phone: draft.phone || '', wechatId: draft.wechatId || '', address: draft.address || '', qrMediaId } });
    if (!state.merchant) return;
    state.contact = value; state.saving = false; state.dirty = false;
    refreshContactSignature();
    disposeQueues();
    closeSheet({ dispose: false, patch: false });
    state.draft = { ...draft, qrMediaId: value.qrMediaId || '' };
    patchContactContent();
    toast('联系方式已保存');
  } catch (error) {
    if (error.name === 'AbortError' || !state.merchant) return;
    if (error.status === 401) return;
    state.saving = false; state.error = error.message || '保存失败，请重试。';
    patchSheetError(); patchSheetSavingState();
  }
}

/* ---------- Card ---------- */
function cardLink() { return location.origin + '/c/' + encodeURIComponent(state.cardData?.slug || ''); }
const SHOWCASE_COLUMNS = [['new', '新款'], ['hot', '热销']];
function showcaseColumnMeta(card) {
  const tags = Array.isArray(card?.tags) ? card.tags : [];
  return SHOWCASE_COLUMNS.map(([id, fallback]) => ({ id, name: tags.find(tag => tag && tag.id === id)?.name || fallback }));
}
function showcaseSummary(card, products) {
  const columns = card?.showcase?.columns || {};
  const active = (products || []).filter(product => product && !product.archived);
  const visible = new Set();
  for (const [id] of SHOWCASE_COLUMNS) {
    const column = columns[id] || {};
    if (column.mode === 'selected') {
      const selected = new Set(Array.isArray(column.productIds) ? column.productIds : []);
      for (const product of active) if (selected.has(product.id)) visible.add(product.id);
    } else {
      for (const product of active) visible.add(product.id);
    }
  }
  return { columns: SHOWCASE_COLUMNS.length, products: visible.size };
}
function notificationRuleLabel() {
  const value = state.cardNotification;
  if (!value) return '';
  return value.mode === 'wecom' && value.revision ? '已绑定' : '未绑定';
}
function cardPosterFrameHtml() {
  if (state.cardPoster) {
    const brand = state.cardHome?.home?.modules?.hero?.name || state.merchant?.name || '名片';
    return `<img class="card-poster-preview" data-card-poster-preview src="${esc(state.cardPoster)}" alt="${esc(brand)} 名片海报" width="750" height="1200" loading="eager" fetchpriority="high" decoding="async">`;
  }
  return `<div class="card-poster-placeholder" role="status">${state.cardPosterLoading ? '<span class="spinner"></span>' : ''}<span>${esc(state.cardPosterError || '正在生成海报预览…')}</span></div>`;
}
function cardRulesHtml() {
  const card = state.cardData || {};
  const summary = showcaseSummary(card, state.cardProducts || []);
  return `<section class="card-rules" aria-label="名片规则">
      <button type="button" class="card-rule" data-card-rule="showcase"><span class="rule-copy"><strong>对外展示设置</strong><small>${summary.columns} 个栏目 · 共展示 ${summary.products} 款</small></span><span class="rule-right"><span data-rule-summary>${summary.products} 款</span>${icon('chevron-right')}</span></button>
      <div class="card-rule card-rule-static"><span class="rule-copy"><strong>名片对外访问</strong><small>开启后访客可正常访问名片链接</small></span><button type="button" class="switch-btn card-access-switch" role="switch" aria-checked="${Boolean(card.accessEnabled)}" data-card-access aria-label="名片对外访问" ${state.cardAccessBusy ? 'disabled aria-busy="true"' : ''}><span class="switch-track"><span class="switch-knob"></span></span></button></div>
    </section>`;
}
function cardContentHtml() {
  const card = state.cardData;
  if (!card) {
    if (state.cardLoading || !state.cardError) return loadingHtml();
    return fallback(state.cardError, { retry: true, iconName: 'heart' });
  }
  return `<section class="card-poster-card">
      <div class="card-poster-frame">${cardPosterFrameHtml()}</div>
      <div class="poster-styles" role="group" aria-label="海报样式">${POSTER_STYLE_LABELS.map(([key, label]) => `<button type="button" class="poster-style-btn" data-poster-style="${key}" aria-pressed="${card.posterStyle === key}" ${state.cardStyleBusy ? 'disabled' : ''}><span class="poster-style-inner">${esc(label)}</span></button>`).join('')}</div>
      <p class="card-link-text sr-only" data-card-link>${esc(cardLink())}</p>
      <div class="card-actions">
        <button type="button" class="card-action-btn card-copy" data-action="card-copy-link">复制链接</button>
        <button type="button" class="card-action-btn card-generate" data-action="card-poster-open" ${state.cardPosterLoading ? 'disabled' : ''}>${state.cardPosterLoading ? '生成中' : '生成海报'}</button>
      </div>
    </section>${cardRulesHtml()}`;
}
function renderCard() {
  mountApp(shell(brandHeader('card', ''), cardContentHtml(), 'card-content'));
}
function patchCardContent() {
  const content = app.querySelector?.('.card-content');
  if (!content) return;
  content.innerHTML = cardContentHtml();
}
function patchCardPosterFrame() {
  const frame = app.querySelector?.('.card-poster-frame');
  if (frame) frame.innerHTML = cardPosterFrameHtml();
}
function patchCardPosterButton() {
  const button = app.querySelector?.('[data-action="card-poster-open"]');
  if (!button) return;
  button.disabled = Boolean(state.cardPosterLoading);
  button.textContent = state.cardPosterLoading ? '生成中' : '生成海报';
}
function patchPosterStyleButtons() {
  for (const button of [...(app.querySelectorAll?.('[data-poster-style]') || [])]) {
    button.setAttribute?.('aria-pressed', String(state.cardData?.posterStyle === button.dataset?.posterStyle));
    button.disabled = Boolean(state.cardStyleBusy);
  }
}
function patchCardAccessButton() {
  const button = app.querySelector?.('[data-card-access]');
  if (!button) return;
  button.setAttribute?.('aria-checked', String(Boolean(state.cardData?.accessEnabled)));
  if (state.cardAccessBusy) {
    button.disabled = true;
    button.setAttribute?.('aria-busy', 'true');
  } else {
    button.disabled = false;
    button.removeAttribute?.('aria-busy');
  }
}
function patchCardShowcaseRule() {
  if (!state.cardData) return;
  const summary = showcaseSummary(state.cardData, state.cardProducts || []);
  patchRuleRow('showcase', { smallText: `${summary.columns} 个栏目 · 共展示 ${summary.products} 款`, rightText: `${summary.products} 款` });
}
function reconcileCardRules() {
  if (!state.cardData) return;
  patchCardShowcaseRule();
  patchCardAccessButton();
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
function posterImageHtml(dataUrl, brand) {
  return `<img class="card-poster-image" id="card-poster-image" src="${esc(dataUrl)}" alt="${esc(brand)} 名片海报" loading="eager" fetchpriority="high" decoding="async">`;
}
function patchPosterModalContent(dataUrl) {
  const slot = dialogRoot.querySelector?.('[data-poster-modal-slot]');
  if (!slot) return;
  const brand = state.cardHome?.home?.modules?.hero?.name || state.merchant?.name || '名片';
  slot.innerHTML = posterImageHtml(dataUrl, brand);
}
async function ensureCardPoster() {
  if (!state.cardData || state.screen !== 'card') return '';
  const sequence = ++state.cardPosterSeq;
  state.cardPosterLoading = true; state.cardPosterError = '';
  patchCardPosterFrame(); patchCardPosterButton();
  try {
    const dataUrl = await buildMobileCardPoster({
      style: state.cardData.posterStyle || 'minimal', slug: state.cardData.slug, url: cardLink(),
      home: state.cardHome?.home || {}, contact: state.cardContact || {},
      merchantName: state.merchant?.name || '', products: state.cardProducts || [],
    });
    if (sequence !== state.cardPosterSeq) return '';
    state.cardPoster = dataUrl; state.cardPosterLoading = false; state.cardPosterError = '';
    patchCardPosterFrame(); patchCardPosterButton(); patchPosterModalContent(dataUrl);
    return dataUrl;
  } catch (error) {
    if (sequence !== state.cardPosterSeq) return '';
    state.cardPosterLoading = false; state.cardPosterError = error.message || '海报预览生成失败。';
    patchCardPosterFrame(); patchCardPosterButton();
    return '';
  }
}
async function loadCard() {
  const merchant = state.merchant;
  const sequence = ++state.cardSequence;
  const cached = Boolean(state.cardData);
  if (!cached) {
    state.cardPosterSeq++;
    state.cardLoading = true; state.cardError = ''; state.cardPoster = ''; state.cardPosterError = ''; state.cardPosterLoading = false;
    state.cardData = null; state.cardHome = null; state.cardContact = null; state.cardProducts = []; state.cardCategories = []; state.cardNotification = null;
    state.cardAccessBusy = false; state.cardStyleBusy = false;
    state.cardSignature = ''; state.cardPosterInputSignature = '';
    if (state.screen === 'card') {
      if (app.querySelector?.('.card-content')) patchCardContent();
      else render();
    }
  } else {
    state.cardLoading = false;
    if (state.screen === 'card' && !app.querySelector?.('.card-content')) render();
  }
  try {
    const categoriesPromise = api.request('/categories')
      .then(value => ({ items: Array.isArray(value?.items) ? value.items : null }))
      .catch(error => { if (error.status === 401) throw error; return { items: null }; });
    const [card, home, contact, products, categoriesResult] = await Promise.all([
      api.request('/card'), api.request('/home'), api.request('/contact'), readAllCardProducts(), categoriesPromise,
    ]);
    if (sequence !== state.cardSequence || state.merchant !== merchant || state.screen !== 'card') return;
    state.cardLoading = false; state.cardError = '';
    state.cardCategories = Array.isArray(categoriesResult?.items) ? categoriesResult.items : null;
    const nextSignature = cardContentSignature(card, home, contact, products);
    if (cached && nextSignature === state.cardSignature) {
      if (!state.cardPoster && state.screen === 'card') {
        state.cardPosterInputSignature = cardPosterInputSignatureOf();
        state.cardPosterError = '';
        state.cardPosterLoading = true;
        patchCardPosterFrame(); patchCardPosterButton();
        await ensureCardPoster();
        if (sequence !== state.cardSequence || state.screen !== 'card') return;
        state.cardPosterLoading = false;
        patchCardPosterFrame(); patchCardPosterButton();
      }
      return;
    }
    state.cardData = card; state.cardHome = home; state.cardContact = contact; state.cardProducts = products;
    state.cardSignature = nextSignature;
    const posterInput = cardPosterInputSignatureOf();
    const posterChanged = posterInput !== state.cardPosterInputSignature;
    if (posterChanged) state.cardPoster = '';
    state.cardPosterInputSignature = posterInput;
    const needsPoster = !state.cardPoster;
    if (posterChanged) state.cardPosterError = '';
    state.cardPosterLoading = needsPoster;
    patchCardContent();
    if (needsPoster) {
      await ensureCardPoster();
      if (sequence !== state.cardSequence || state.screen !== 'card') return;
      state.cardPosterLoading = false;
      patchCardPosterFrame(); patchCardPosterButton();
    }
  } catch (error) {
    if (sequence !== state.cardSequence || error.name === 'AbortError' || !state.merchant || state.merchant !== merchant) return;
    if (error.status === 401 || cached) return;
    state.cardLoading = false; state.cardError = error.message || '加载失败，请重试。';
    if (state.screen === 'card') patchCardContent();
  } finally {
    if (sequence === state.cardSequence) state.cardLoading = false;
  }
}
async function setPosterStyle(style) {
  if (state.cardStyleBusy || !state.cardData || state.cardData.posterStyle === style) return;
  state.cardStyleBusy = true; patchPosterStyleButtons();
  try {
    const value = await api.request('/card', { method: 'PUT', body: { posterStyle: style } });
    if (!state.merchant) return;
    state.cardData = value; state.cardPoster = ''; state.cardStyleBusy = false; state.cardPosterError = '';
    state.cardSignature = cardContentSignature(state.cardData, state.cardHome, state.cardContact, state.cardProducts);
    state.cardPosterInputSignature = cardPosterInputSignatureOf();
    if (state.screen !== 'card') return;
    state.cardPosterLoading = true;
    patchPosterStyleButtons(); patchCardPosterFrame(); patchCardPosterButton();
    await ensureCardPoster();
    if (state.screen !== 'card') { state.cardPosterLoading = false; return; }
    state.cardPosterLoading = false;
    patchCardPosterFrame(); patchCardPosterButton();
    toast('海报样式已保存');
  } catch (error) {
    if (error.name === 'AbortError' || !state.merchant) return;
    if (error.status === 401) return;
    state.cardStyleBusy = false;
    if (state.screen === 'card') patchPosterStyleButtons();
    toast(error.message || '保存失败，请重试。', 'error');
  }
}
async function toggleCardAccess() {
  if (state.cardAccessBusy || !state.cardData) return;
  const previous = Boolean(state.cardData.accessEnabled);
  const next = !previous;
  state.cardAccessBusy = true;
  state.cardData = { ...state.cardData, accessEnabled: next };
  patchCardAccessButton();
  try {
    const value = await api.request('/card', { method: 'PUT', body: { accessEnabled: next } });
    if (!state.merchant) return;
    state.cardData = value; state.cardAccessBusy = false;
    state.cardSignature = cardContentSignature(state.cardData, state.cardHome, state.cardContact, state.cardProducts);
    if (state.screen === 'card') patchCardAccessButton();
    toast(next ? '已恢复访客访问' : '已暂停访客访问');
  } catch (error) {
    if (error.name === 'AbortError' || !state.merchant) return;
    if (error.status === 401) return;
    state.cardAccessBusy = false;
    state.cardData = { ...state.cardData, accessEnabled: previous };
    if (state.screen === 'card') patchCardAccessButton();
    toast(error.message || '保存失败，请重试。', 'error');
  }
}
async function openCardPosterModal() {
  if (!state.cardData) return;
  let dataUrl = state.cardPoster;
  if (!dataUrl) {
    state.cardPosterLoading = true; state.cardPosterError = '';
    state.cardPosterInputSignature = cardPosterInputSignatureOf();
    patchCardPosterFrame(); patchCardPosterButton();
  }
  const brand = state.cardHome?.home?.modules?.hero?.name || state.merchant?.name || '名片';
  const slot = dataUrl
    ? posterImageHtml(dataUrl, brand)
    : '<div class="card-poster-placeholder" role="status"><span class="spinner"></span><span>正在生成海报…</span></div>';
  showDialog({
    title: '名片海报', variant: 'poster', returnFocus: '[data-action="card-poster-open"]',
    body: `<div data-poster-modal-slot>${slot}</div><p class="poster-hint">长按上方海报保存图片或直接转发</p><div class="poster-modal-actions"><button type="button" class="poster-close-btn" data-dialog-close>${icon('x')}<span>关闭</span></button></div>`,
  });
  if (dataUrl) return;
  dataUrl = await ensureCardPoster();
  if (state.screen !== 'card') return;
  state.cardPosterLoading = false;
  patchCardPosterFrame(); patchCardPosterButton();
  if (!dataUrl) {
    if (dialog) closeDialog();
    toast(state.cardPosterError || '海报生成失败，请重试。', 'error');
  }
}

/* ---------- Card panels ---------- */
function openAccountPanel() {
  if (!state.merchant) return;
  const bodyHtml = () => `<div class="panel-stack account-stack">
      <section class="panel-card account-card">
        <div class="account-row"><span class="account-label">登录手机号</span><span class="account-value" data-account-phone>${esc(state.phone || '已登录')}</span></div>
        <div class="account-divider" aria-hidden="true"></div>
        <div class="account-row"><span class="account-label">当前品牌</span><span class="account-value" data-account-brand>${esc(state.merchant?.name || '商家工作台')}</span></div>
      </section>
      <div class="account-actions">
        <button type="button" class="account-action account-switch" data-account-action="switch">切换账号</button>
        <button type="button" class="account-action account-logout" data-account-action="logout">退出登录</button>
      </div>
    </div>`;
  function complete(mode) {
    clearPrivate();
    render();
    if (mode === 'logout') toast('已退出登录');
    else app.querySelector?.('#login-form [name=phone]')?.focus?.();
  }
  async function perform(mode, dialogRef) {
    if (!state.merchant || !panelStarted(dialogRef)) return;
    try {
      await api.request('/auth/logout', { method: 'POST', allowUnauthorized: true });
      if (!state.merchant || dialog !== dialogRef) return;
      complete(mode);
    } catch (error) {
      if (error.name === 'AbortError' || !state.merchant) return;
      if (error.status === 401) { complete(mode); return; }
      panelFailed(dialogRef, error.message || '操作失败，请重试。');
    }
  }
  openPanel({
    title: '当前账号',
    className: 'dialog-drawer account-drawer',
    body: bodyHtml,
    returnFocus: '[data-action="card-account"]',
    onClick(button, dialogRef) {
      if (dialogRef.busy) return true;
      const mode = button.dataset.accountAction;
      if (mode === 'switch' || mode === 'logout') { void perform(mode, dialogRef); return true; }
      return false;
    },
  });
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
  if (!Array.isArray(state.cardCategories)) { toast('分类读取失败，请重试。', 'error'); return; }
  const columnMeta = showcaseColumnMeta(card);
  const activeProducts = (state.cardProducts || []).filter(product => product && !product.archived);
  const activeIds = new Set(activeProducts.map(product => product.id));
  const categories = state.cardCategories.filter(category => category && category.id);
  const savedColumns = card.showcase?.columns || {};
  const columns = {};
  for (const { id } of columnMeta) {
    const saved = savedColumns[id] || {};
    const mode = saved.mode === 'selected' ? 'selected' : 'all';
    const ids = mode === 'selected' && Array.isArray(saved.productIds) ? saved.productIds.filter(productId => typeof productId === 'string') : [];
    columns[id] = {
      mode,
      selected: new Set(mode === 'selected' ? ids.filter(productId => activeIds.has(productId)) : []),
      retained: mode === 'selected' ? ids.filter(productId => !activeIds.has(productId)) : [],
    };
  }
  let activeColumn = columnMeta[0]?.id || 'new';
  let activeCategory = '';

  function isSelected(columnId, productId) {
    const column = columns[columnId];
    return column.mode === 'all' || column.selected.has(productId);
  }
  function ensureSelected(columnId) {
    const column = columns[columnId];
    if (column.mode !== 'all') return column;
    column.mode = 'selected';
    column.selected = new Set(activeProducts.map(product => product.id));
    column.retained = [];
    return column;
  }
  function filteredProducts() {
    return activeProducts.filter(product => !activeCategory || product.categoryId === activeCategory);
  }
  function visibleCount(columnId) {
    const column = columns[columnId];
    if (column.mode === 'all') return activeProducts.length;
    return activeProducts.filter(product => column.selected.has(product.id)).length;
  }
  function columnCounts() {
    const ids = new Set();
    for (const { id } of columnMeta) {
      const column = columns[id];
      if (column.mode === 'all') for (const product of activeProducts) ids.add(product.id);
      else for (const product of activeProducts) if (column.selected.has(product.id)) ids.add(product.id);
    }
    return { columns: columnMeta.length, products: ids.size };
  }
  function allState() {
    const items = filteredProducts();
    const column = columns[activeColumn];
    const checked = items.filter(product => column.mode === 'all' || column.selected.has(product.id)).length;
    const all = items.length > 0 && checked === items.length;
    const mixed = checked > 0 && checked < items.length;
    return { items, checked, all, mixed };
  }
  function columnButtonHtml(item) {
    return `<button type="button" class="showcase-column-btn" data-showcase-column="${esc(item.id)}" role="tab" aria-selected="${item.id === activeColumn}"><span class="showcase-column-inner">${esc(item.name)}（${visibleCount(item.id)}）</span></button>`;
  }
  function categoryButtonHtml(id, label) {
    return `<button type="button" class="showcase-category-pill" data-showcase-category="${esc(id)}" aria-pressed="${(activeCategory || '') === (id || '')}"><span class="showcase-category-inner">${esc(label)}</span></button>`;
  }
  function allRowHtml() {
    const { items, all, mixed } = allState();
    const visual = `${all ? ' is-checked' : ''}${mixed ? ' is-mixed' : ''}`;
    return `<div class="showcase-all-row">
        <button type="button" class="showcase-all-btn" data-showcase-all="" role="checkbox" aria-checked="${all ? 'true' : mixed ? 'mixed' : 'false'}"${items.length === 0 ? ' disabled' : ''}><span class="checkbox-visual${visual}" aria-hidden="true">${all ? icon('check') : ''}</span><span>全选当前分类款式</span></button>
        <span class="hint">取消勾选可隐藏单款</span>
      </div>`;
  }
  function rowHtml(product) {
    const checked = isSelected(activeColumn, product.id);
    const value = activeColumn + ':' + product.id;
    const imageId = product.mediaIds?.[0];
    const thumb = imageId ? `<img class="showcase-thumb" src="${mediaUrl(imageId)}" alt="" loading="lazy" decoding="async">` : `<span class="showcase-thumb showcase-thumb-empty">${icon('image')}</span>`;
    return `<button type="button" class="showcase-row" data-showcase-product="${esc(value)}" role="checkbox" aria-checked="${checked}">
          <span class="checkbox-visual${checked ? ' is-checked' : ''}" aria-hidden="true">${checked ? icon('check') : ''}</span>
          ${thumb}
          <span class="showcase-row-name">${esc(product.name || '')}${product.sku ? ` · NO. ${esc(product.sku)}` : ''}</span>
          <span class="showcase-row-state${checked ? ' is-shown' : ''}">${checked ? '展示中' : '未展示'}</span>
        </button>`;
  }
  function listHtml() {
    const items = filteredProducts();
    if (!items.length) return activeCategory ? '<p class="hint">该分类暂无上架款式</p>' : '<p class="hint">暂无上架款式</p>';
    return `<div class="showcase-list">${items.map(rowHtml).join('')}</div>`;
  }
  function bodyHtml() {
    const categoryPills = categoryButtonHtml('', '全部') + categories.map(category => categoryButtonHtml(category.id, category.name || '')).join('');
    return `<div class="panel-stack">
      <section class="panel-card showcase-columns-card">
        <div class="panel-card-head"><span class="panel-title">展示栏目</span><span class="panel-hint">按栏目勾选对外展示款式</span></div>
        <div class="showcase-columns" role="tablist" aria-label="展示栏目">${columnMeta.map(columnButtonHtml).join('')}</div>
      </section>
      <section class="panel-card showcase-picker-card">
        <div class="showcase-categories" role="group" aria-label="按分类筛选">${categoryPills}</div>
        <div class="showcase-all-slot" data-showcase-all-slot>${allRowHtml()}</div>
        <div class="showcase-list-slot" data-showcase-list>${listHtml()}</div>
      </section>
    </div>`;
  }
  function footerHtml() {
    const summary = columnCounts();
    return `<div class="showcase-foot"><span class="showcase-summary" data-showcase-summary data-columns="${summary.columns}" data-products="${summary.products}">已选展示 ${summary.products} 款</span><button type="button" class="sheet-save" data-showcase-save="">保存修改</button></div>`;
  }
  function patchDialog(patch) {
    const body = dialogRoot.querySelector?.('.dialog-body');
    const scrollTop = body?.scrollTop || 0;
    patch();
    if (body) body.scrollTop = scrollTop;
  }
  function patchColumns(clicked) {
    for (const item of columnMeta) {
      const nodes = [dialogRoot.querySelector?.(`[data-showcase-column="${item.id}"]`)];
      if (clicked && clicked.dataset?.showcaseColumn === item.id && clicked !== nodes[0]) nodes.push(clicked);
      for (const button of nodes) {
        if (!button) continue;
        button.setAttribute?.('aria-selected', String(item.id === activeColumn));
        const text = `${item.name}（${visibleCount(item.id)}）`;
        const label = button.querySelector?.('.showcase-column-inner');
        if (label) label.textContent = text; else button.textContent = text;
      }
    }
  }
  function patchCategories(clicked) {
    for (const id of ['', ...categories.map(category => category.id)]) {
      const nodes = [dialogRoot.querySelector?.(`[data-showcase-category="${id}"]`)];
      if (clicked && (clicked.dataset?.showcaseCategory || '') === id && clicked !== nodes[0]) nodes.push(clicked);
      for (const button of nodes) if (button) button.setAttribute?.('aria-pressed', String(id === activeCategory));
    }
  }
  function applyAllState(button) {
    if (!button) return;
    const { items, all, mixed } = allState();
    button.setAttribute?.('aria-checked', all ? 'true' : mixed ? 'mixed' : 'false');
    button.disabled = items.length === 0;
    const visual = button.querySelector?.('.checkbox-visual');
    if (visual) {
      if (visual.classList) {
        visual.classList.toggle?.('is-checked', all);
        visual.classList.toggle?.('is-mixed', mixed);
      }
      visual.innerHTML = all ? icon('check') : '';
    }
  }
  function patchAllRow(clicked) {
    const node = dialogRoot.querySelector?.('[data-showcase-all]');
    applyAllState(node);
    if (clicked && clicked !== node) applyAllState(clicked);
  }
  function patchList() {
    const slot = dialogRoot.querySelector?.('[data-showcase-list]');
    if (slot) slot.innerHTML = listHtml();
  }
  function patchSummary() {
    const summary = columnCounts();
    const node = dialogRoot.querySelector?.('[data-showcase-summary]');
    if (!node) return;
    node.textContent = `已选展示 ${summary.products} 款`;
    if (node.dataset) { node.dataset.columns = String(summary.columns); node.dataset.products = String(summary.products); }
  }
  function applyRowVisual(row, checked) {
    if (!row) return;
    row.setAttribute?.('aria-checked', String(checked));
    const visual = row.querySelector?.('.checkbox-visual');
    if (visual) {
      if (visual.classList) {
        visual.classList.toggle?.('is-checked', checked);
        visual.classList.toggle?.('is-mixed', false);
      }
      visual.innerHTML = checked ? icon('check') : '';
    }
    const stateNode = row.querySelector?.('.showcase-row-state');
    if (stateNode) {
      stateNode.textContent = checked ? '展示中' : '未展示';
      if (stateNode.classList) stateNode.classList.toggle?.('is-shown', checked);
    }
  }
  async function save(dialogRef, saveButton) {
    if (!panelStarted(dialogRef)) return;
    const previousLabel = saveButton?.innerHTML;
    if (saveButton) { saveButton.disabled = true; saveButton.innerHTML = '<span class="spinner"></span>保存中'; }
    const payloadColumns = {};
    for (const { id } of columnMeta) {
      const column = columns[id];
      if (column.mode === 'all') {
        payloadColumns[id] = { mode: 'all', productIds: [] };
      } else {
        const ids = activeProducts.filter(product => column.selected.has(product.id)).map(product => product.id);
        const seen = new Set(ids);
        for (const retainedId of column.retained) if (!seen.has(retainedId)) { seen.add(retainedId); ids.push(retainedId); }
        payloadColumns[id] = { mode: 'selected', productIds: ids };
      }
    }
    const showcase = { version: 2, columns: payloadColumns };
    try {
      const value = await api.request('/card', { method: 'PUT', body: { showcase } });
      if (dialog !== dialogRef) return;
      state.cardData = value;
      state.cardSignature = cardContentSignature(state.cardData, state.cardHome, state.cardContact, state.cardProducts);
      closeDialog();
      if (state.screen === 'card') patchCardShowcaseRule();
      else if (state.screen === 'contact') refreshContactSignature();
      toast('对外展示设置已保存');
    } catch (error) {
      if (error.name === 'AbortError' || error.status === 401) return;
      if (dialog !== dialogRef) return;
      panelFailed(dialogRef, error.message || '保存失败，请重试。');
      if (saveButton) { saveButton.innerHTML = previousLabel || '保存修改'; saveButton.disabled = false; }
      patchAllRow();
      patchColumns();
      patchSummary();
    }
  }
  openPanel({
    title: '对外展示设置', className: 'dialog-drawer', body: bodyHtml, footer: footerHtml, returnFocus: '[data-card-rule="showcase"]',
    onClick(button, dialogRef) {
      if (dialogRef.busy) return true;
      const data = button.dataset;
      if (data.showcaseColumn !== undefined) {
        const id = data.showcaseColumn;
        if (!columns[id]) return true;
        if (id === activeColumn) { return true; }
        activeColumn = id;
        patchDialog(() => { patchColumns(button); patchList(); patchAllRow(); });
        return true;
      }
      if (data.showcaseCategory !== undefined) {
        const value = data.showcaseCategory || '';
        if (value === activeCategory) { patchCategories(button); return true; }
        activeCategory = value;
        patchDialog(() => { patchCategories(button); patchList(); patchAllRow(); });
        return true;
      }
      if (data.showcaseAll !== undefined) {
        const { items, all, mixed } = allState();
        if (!items.length) { patchAllRow(button); return true; }
        const column = ensureSelected(activeColumn);
        if (all || mixed) for (const product of items) column.selected.delete(product.id);
        else for (const product of items) column.selected.add(product.id);
        patchDialog(() => { patchList(); patchAllRow(button); patchColumns(); patchSummary(); });
        return true;
      }
      if (data.showcaseProduct !== undefined) {
        const separator = data.showcaseProduct.indexOf(':');
        if (separator <= 0) return true;
        const columnId = data.showcaseProduct.slice(0, separator);
        const productId = data.showcaseProduct.slice(separator + 1);
        if (!columns[columnId]) return true;
        const column = ensureSelected(columnId);
        if (column.selected.has(productId)) column.selected.delete(productId); else column.selected.add(productId);
        const checked = column.selected.has(productId);
        applyRowVisual(button, checked);
        patchAllRow();
        patchColumns();
        patchSummary();
        return true;
      }
      if (data.showcaseSave !== undefined) { void save(dialogRef, button); return true; }
      return false;
    },
  });
}

function newQuestionnaireFieldId() {
  const random = globalThis.crypto?.randomUUID?.()?.replaceAll('-', '').slice(0, 10) || Math.random().toString(36).slice(2, 12);
  return 'field-' + random;
}
function openQuestionnairePanel() {
  const card = state.cardData;
  if (!card) { toast('资料读取失败，请重试。', 'error'); return; }
  const draft = clone(card.questionnaire || { enabled: true, fields: [] });
  if (!Array.isArray(draft.fields)) draft.fields = [];
  draft.enabled = draft.enabled === true;
  draft.fields = draft.fields.map(field => ({ id: String(field.id || newQuestionnaireFieldId()), label: String(field.label || ''), required: field.required === true }));
  function fieldsHtml() {
    return draft.fields.map((field, index) => `<div class="q-row" data-questionnaire-row="${index}">
      <input class="field-input q-label" data-q-label="${index}" value="${esc(field.label)}" maxlength="40" autocomplete="off" placeholder="问题 ${index + 1}" aria-label="问题 ${index + 1}">
      <button type="button" class="q-required" data-q-required="${index}" aria-pressed="${field.required}"><span class="q-required-inner ${field.required ? 'is-required' : ''}">${field.required ? '必填' : '选填'}</span></button>
      <button type="button" class="q-delete" data-q-delete="${index}" aria-label="删除问题 ${index + 1}">${icon('trash-2')}</button>
    </div>`).join('');
  }
  function bodyHtml() {
    return `<div class="panel-stack">
      <section class="panel-card">
        <div class="panel-switch-row"><span class="panel-switch-label">解锁联系方式前需填写问卷</span>${switchControl('解锁联系方式前需填写问卷', 'questionnaire-enabled', draft.enabled, { className: 'panel-switch' }).replace('data-switch="questionnaire-enabled"', 'data-questionnaire-enabled')}</div>
      </section>
      <section class="panel-card">
        <div class="panel-card-head"><span class="panel-title">自定义留资问题</span><span class="panel-hint">最多可添加 6 项</span></div>
        <div class="q-list" data-questionnaire-fields>${fieldsHtml()}</div>
        <button type="button" class="panel-add-btn" data-q-add ${draft.fields.length >= 6 ? 'disabled' : ''}>${icon('plus')}<span>添加自定义问题</span></button>
      </section>
    </div>`;
  }
  function patchFields(focusSelector) {
    const container = dialogRoot.querySelector?.('[data-questionnaire-fields]');
    const body = dialogRoot.querySelector?.('.dialog-body');
    const scrollTop = body?.scrollTop || 0;
    if (container) container.innerHTML = fieldsHtml();
    const addButton = dialogRoot.querySelector?.('[data-q-add]');
    if (addButton) addButton.disabled = draft.fields.length >= 6;
    if (body) body.scrollTop = scrollTop;
    if (focusSelector) dialogRoot.querySelector?.(focusSelector)?.focus?.();
  }
  function patchRequired(index) {
    const field = draft.fields[index]; if (!field) return;
    const button = dialogRoot.querySelector?.(`[data-q-required="${index}"]`);
    if (!button) return;
    button.setAttribute?.('aria-pressed', String(field.required));
    const inner = button.querySelector?.('.q-required-inner');
    if (!inner) return;
    inner.textContent = field.required ? '必填' : '选填';
    if (inner.classList) { if (field.required) inner.classList.add('is-required'); else inner.classList.remove('is-required'); }
  }
  function patchEnabledSwitch() {
    const button = dialogRoot.querySelector?.('[data-questionnaire-enabled]');
    if (button) button.setAttribute?.('aria-checked', String(draft.enabled));
  }
  function footerHtml() { return `<button type="button" class="sheet-save" data-questionnaire-save>保存修改</button>`; }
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
    if (validation) { if (dialog === dialogRef) { dialogRef.error = validation; patchPanelError(); } return; }
    if (!panelStarted(dialogRef)) return;
    const fields = draft.fields.map((field, index) => ({ id: field.id, label: labels[index], required: Boolean(field.required) }));
    try {
      const value = await api.request('/card/questionnaire', { method: 'PUT', body: { enabled: draft.enabled, fields } });
      if (dialog !== dialogRef) return;
      state.cardData = value;
      state.cardSignature = cardContentSignature(state.cardData, state.cardHome, state.cardContact, state.cardProducts);
      closeDialog();
      if (state.screen === 'contact') {
        refreshContactSignature();
        patchRuleRow('questionnaire', { rightText: state.cardData?.questionnaire?.enabled ? '已开启' : '已关闭' });
      } else if (state.screen === 'card') {
        patchCardShowcaseRule();
      }
      toast('访客问卷已保存');
    } catch (error) {
      if (error.name === 'AbortError' || error.status === 401) return;
      panelFailed(dialogRef, error.code === 'visitor_questionnaire_invalid' ? '请检查问卷内容后重试。' : (error.message || '保存失败，请重试。'));
    }
  }
  openPanel({
    title: '访客问卷设置', className: 'dialog-drawer', body: bodyHtml, footer: footerHtml, returnFocus: '[data-card-rule="questionnaire"]',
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
        patchEnabledSwitch(); return true;
      }
      if (data.qRequired !== undefined) {
        const index = Number(data.qRequired);
        const field = draft.fields[index];
        if (field) { field.required = !field.required; patchRequired(index); }
        return true;
      }
      if (data.qDelete !== undefined) {
        const index = Number(data.qDelete);
        draft.fields.splice(index, 1);
        patchFields(draft.fields.length ? `[data-q-label="${Math.min(index, draft.fields.length - 1)}"]` : '[data-q-add]');
        return true;
      }
      if (data.qAdd !== undefined) {
        if (draft.fields.length >= 6) return true;
        draft.fields.push({ id: newQuestionnaireFieldId(), label: '', required: false });
        patchFields(`[data-q-label="${draft.fields.length - 1}"]`);
        return true;
      }
      if (data.questionnaireSave !== undefined) { void save(dialogRef); return true; }
      return false;
    },
  });
}
function openNotificationPanel() {
  const card = state.cardData;
  if (!card) { toast('资料读取失败，请重试。', 'error'); return; }
  const view = { loading: true, error: '', settings: null, groupName: '', webhookUrl: '', enabled: false, notice: '', noticeTone: '', bindOpen: false, exampleOpen: false };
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
  function bindFieldsHtml() {
    const settings = view.settings;
    const isBound = bound();
    return `<label class="field notify-field"><span class="notify-label-row"><span class="field-label">接收群名称</span><span class="notify-optional">选填</span></span><input class="field-input" data-notification-group value="${esc(view.groupName)}" maxlength="80" autocomplete="off" placeholder="例如：女装客服群"></label>
      <label class="field notify-field"><span class="notify-label-row"><span class="field-label">群机器人 Webhook 地址</span><span class="notify-optional">必填</span></span><input class="field-input" data-notification-webhook type="password" value="${esc(view.webhookUrl)}" maxlength="512" autocomplete="off" placeholder="${isBound ? '已绑定，如需更换请粘贴新的 Webhook 地址' : '粘贴企业微信群机器人 Webhook 地址'}"></label>
      <p class="hint" data-notification-bound-hint ${isBound ? '' : 'hidden'}>已绑定，如需更换请粘贴新的 Webhook 地址；原地址不会回显。</p>
      <div class="notify-test-row"><span class="hint">绑定后可点击测试验证通道</span><button type="button" class="pill-hit" data-notification-test ${view.loading || view.error ? 'disabled' : ''}><span class="pill-visual">${icon('send')}<span>发送测试</span></span></button></div>
      <p class="hint" data-notification-test-status ${isBound ? '' : 'hidden'}>最近测试：${esc(testLabel(settings?.lastTestResult || ''))}</p>`;
  }
  function bodyHtml() {
    if (view.loading) return loadingHtml();
    if (view.error) return `<div class="panel-stack"><p class="field-error" role="alert">${esc(view.error)}</p><button type="button" class="btn" data-notification-retry>重试</button></div>`;
    const settings = view.settings;
    return `<div class="panel-stack">
      <section class="panel-card">
        <div class="panel-switch-row"><span class="panel-switch-label">开启企业微信群通知</span>${switchControl('开启企业微信群通知', 'notification-enabled', view.enabled, { className: 'panel-switch' }).replace('data-switch="notification-enabled"', 'data-notification-enabled')}</div>
      </section>
      <section class="panel-card notification-accordion" data-notification-bind-section>
        <button type="button" class="panel-card-head accordion-trigger" data-notification-accordion="bind" aria-expanded="${view.bindOpen}" aria-controls="notification-bind-panel">
          <span class="panel-title">绑定企业微信群</span>
          <span class="status-chip" data-notification-status-chip>${esc(statusLabel(settings))}</span>
          <span class="accordion-chevron" aria-hidden="true">${icon('chevron-down')}</span>
        </button>
        <div class="accordion-panel" id="notification-bind-panel" data-notification-panel="bind" data-open="${view.bindOpen}" ${view.bindOpen ? '' : 'inert aria-hidden="true"'}>
          <div class="accordion-inner"><div class="accordion-content">${bindFieldsHtml()}</div></div>
        </div>
        <p class="status-text ${view.noticeTone === 'error' ? 'field-error' : ''}" data-notification-notice role="status" ${view.notice ? '' : 'hidden'}>${esc(view.notice)}</p>
      </section>
      <section class="notification-example" data-notification-example>
        <button type="button" class="notification-example-head accordion-trigger" data-notification-accordion="example" aria-expanded="${view.exampleOpen}" aria-controls="notification-example-panel">
          <h3>通知示例</h3><span class="accordion-chevron" aria-hidden="true">${icon('chevron-down')}</span>
        </button>
        <div class="accordion-panel" id="notification-example-panel" data-notification-panel="example" data-open="${view.exampleOpen}" ${view.exampleOpen ? '' : 'inert aria-hidden="true"'}>
          <div class="accordion-inner"><div class="accordion-content"><pre>${esc(notificationExampleText(card.questionnaire))}</pre></div></div>
        </div>
      </section>
    </div>`;
  }
  function footerHtml() { return `<button type="button" class="sheet-save" data-notification-save ${view.loading || view.error ? 'disabled' : ''}>保存修改</button>`; }
  function patchNotificationAccordion(root, key) {
    const open = key === 'bind' ? view.bindOpen : view.exampleOpen;
    const trigger = root.querySelector?.(`[data-notification-accordion="${key}"]`);
    if (trigger) trigger.setAttribute?.('aria-expanded', String(open));
    const panel = root.querySelector?.(`[data-notification-panel="${key}"]`);
    if (!panel) return;
    if (panel.dataset) panel.dataset.open = String(open);
    if (open) {
      panel.removeAttribute?.('inert');
      panel.removeAttribute?.('aria-hidden');
    } else {
      panel.setAttribute?.('inert', '');
      panel.setAttribute?.('aria-hidden', 'true');
    }
  }
  function patchEnabled() {
    const button = dialogRoot.querySelector?.('[data-notification-enabled]');
    if (button) button.setAttribute?.('aria-checked', String(Boolean(view.enabled)));
  }
  function patchStatusChip() {
    const chip = dialogRoot.querySelector?.('[data-notification-status-chip]');
    if (chip) chip.textContent = statusLabel(view.settings);
  }
  function patchNotice() {
    const node = dialogRoot.querySelector?.('[data-notification-notice]');
    if (!node) return;
    node.hidden = !view.notice;
    node.textContent = view.notice || '';
    node.className = `status-text ${view.noticeTone === 'error' ? 'field-error' : ''}`;
  }
  function patchTestStatus() {
    const node = dialogRoot.querySelector?.('[data-notification-test-status]');
    if (!node) return;
    const isBound = bound();
    node.hidden = !isBound;
    node.textContent = `最近测试：${testLabel(isBound ? view.settings?.lastTestResult : '')}`;
    const hint = dialogRoot.querySelector?.('[data-notification-bound-hint]');
    if (hint) hint.hidden = !isBound;
  }
  function patchFields() {
    const group = dialogRoot.querySelector?.('[data-notification-group]');
    if (group) group.value = view.groupName;
    const webhook = dialogRoot.querySelector?.('[data-notification-webhook]');
    if (!webhook) return;
    webhook.value = view.webhookUrl;
    webhook.placeholder = bound() ? '已绑定，如需更换请粘贴新的 Webhook 地址' : '粘贴企业微信群机器人 Webhook 地址';
  }
  function showBindError(dialogRef, message, fieldSelector) {
    if (dialog !== dialogRef) return;
    dialogRef.error = message;
    view.bindOpen = true;
    patchNotificationAccordion(dialogRoot, 'bind');
    patchPanelError();
    dialogRoot.querySelector?.(fieldSelector)?.focus?.();
  }
  async function loadSettings(dialogRef) {
    const initialLoading = view.loading && !view.error && !view.settings;
    view.loading = true; view.error = '';
    if (!initialLoading) refreshPanel();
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
    if (!groupName) { showBindError(dialogRef, '请填写接收群名称。', '[data-notification-group]'); return; }
    if (groupName.length > 80) { showBindError(dialogRef, '接收群名称最多 80 个字符。', '[data-notification-group]'); return; }
    const isBound = settings?.mode === 'wecom' && Boolean(settings?.revision);
    let body;
    if (webhookUrl) {
      body = { mode: 'wecom', revision: settings?.revision ?? null, enabled: false, groupName, webhookUrl };
    } else {
      if (!isBound) { showBindError(dialogRef, '首次绑定需填写群名称与企业微信群 Webhook 地址。', '[data-notification-webhook]'); return; }
      if (groupName !== settings.groupName) { showBindError(dialogRef, '修改群名称需粘贴新的 Webhook 地址一同保存。', '[data-notification-group]'); return; }
      body = { mode: 'wecom', revision: settings.revision, enabled: Boolean(view.enabled), groupName: settings.groupName };
    }
    if (!panelStarted(dialogRef)) return;
    view.notice = ''; view.noticeTone = '';
    patchNotice();
    try {
      const value = await api.request('/notifications', { method: 'PUT', body });
      if (dialog !== dialogRef) return;
      view.settings = value; state.cardNotification = value;
      view.groupName = value.groupName || groupName;
      view.webhookUrl = '';
      view.enabled = value.mode === 'wecom' && value.enabled === true;
      view.notice = value.enabled ? '已开启留言通知。' : (value.mode === 'wecom' ? '企业微信群已绑定，请发送测试确认后再开启通知。' : '通知设置已保存。');
      view.noticeTone = '';
      setPanelBusy(false);
      patchStatusChip(); patchEnabled(); patchFields(); patchTestStatus(); patchNotice();
      if (state.screen === 'contact') {
        refreshContactSignature();
        patchRuleRow('notifications', { rightText: notificationRuleLabel() });
      } else if (state.screen === 'card') {
        state.cardSignature = cardContentSignature(state.cardData, state.cardHome, state.cardContact, state.cardProducts);
      }
    } catch (error) {
      if (error.name === 'AbortError' || error.status === 401) return;
      if (error.code === 'notification_test_required') { view.enabled = false; patchEnabled(); }
      view.bindOpen = true;
      patchNotificationAccordion(dialogRoot, 'bind');
      panelFailed(dialogRef, notificationErrorText(error));
      dialogRoot.querySelector?.('[data-notification-webhook]')?.focus?.();
    }
  }
  async function test(dialogRef) {
    if (dialogRef.busy) return;
    const settings = view.settings;
    if (!settings || settings.mode !== 'wecom' || !settings.revision) {
      showBindError(dialogRef, '请先保存企业微信群绑定后再发送测试。', '[data-notification-webhook]');
      return;
    }
    if (!panelStarted(dialogRef)) return;
    view.notice = ''; view.noticeTone = '';
    patchNotice();
    try {
      const value = await api.request('/notifications/test', { method: 'POST', body: { revision: settings.revision } });
      if (dialog !== dialogRef) return;
      view.settings = value; state.cardNotification = value;
      view.enabled = value.mode === 'wecom' && value.enabled === true;
      view.notice = value.lastTestResult === 'succeeded' || value.status === 'verified'
        ? '测试消息已发送，请确认企业微信群已收到。'
        : `测试未完成：${testLabel(value.lastTestResult)}`;
      view.noticeTone = value.lastTestResult === 'succeeded' || value.status === 'verified' ? '' : 'error';
      setPanelBusy(false);
      patchStatusChip(); patchEnabled(); patchTestStatus(); patchNotice();
      if (state.screen === 'contact') {
        refreshContactSignature();
        patchRuleRow('notifications', { rightText: notificationRuleLabel() });
      }
    } catch (error) {
      if (error.name === 'AbortError' || error.status === 401) return;
      view.bindOpen = true;
      patchNotificationAccordion(dialogRoot, 'bind');
      panelFailed(dialogRef, notificationErrorText(error));
      dialogRoot.querySelector?.('[data-notification-webhook]')?.focus?.();
    }
  }
  openPanel({
    title: '留言通知', className: 'dialog-drawer', body: bodyHtml, footer: footerHtml, returnFocus: '[data-card-rule="notifications"]',
    onInput(event) {
      const target = event.target;
      if (target.dataset.notificationGroup !== undefined) view.groupName = target.value;
      else if (target.dataset.notificationWebhook !== undefined) view.webhookUrl = target.value;
    },
    onClick(button, dialogRef) {
      if (!dialogRef || dialog !== dialogRef) return false;
      const data = button.dataset;
      if (data.notificationRetry !== undefined) { void loadSettings(dialogRef); return true; }
      if (data.notificationAccordion === 'bind' || data.notificationAccordion === 'example') {
        const key = data.notificationAccordion;
        if (key === 'bind') view.bindOpen = !view.bindOpen; else view.exampleOpen = !view.exampleOpen;
        patchNotificationAccordion(dialogRoot, key);
        return true;
      }
      if (dialogRef.busy) return true;
      if (data.notificationEnabled !== undefined) {
        view.enabled = !view.enabled;
        patchEnabled(); return true;
      }
      if (data.notificationSave !== undefined) { void save(dialogRef); return true; }
      if (data.notificationTest !== undefined) { void test(dialogRef); return true; }
      return false;
    },
  });
  const dialogRef = dialog;
  void loadSettings(dialogRef);
}

/* ---------- Visitor preview ---------- */
async function openVisitorPreview(screen) {
  if (state.saving || state.sheet) return;
  const target = screen === 'products' ? 'products' : screen === 'contact' ? 'contact' : 'home';
  try {
    if (!visitorPreview) visitorPreview = new VisitorPreview({ app, onUnauthorized: unauthorized, toast, getIdentity: () => state.merchant?.id || '' });
    await visitorPreview.open(target);
  } catch (error) {
    if (error?.name !== 'AbortError' && state.merchant) toast(error?.message || '预览打开失败，请重试。', 'error');
  }
}

/* ---------- Form validation & navigation ---------- */
function validateForm(selector) {
  const form = app.querySelector(selector);
  if (!form) return true;
  const invalid = [...(form.elements || [])].find(element => element.willValidate && !element.checkValidity());
  if (!invalid) return true;
  const path = invalid.dataset.bind;
  const label = invalid.closest('.field')?.querySelector('.field-label')?.textContent.replace(/\s*\*$/, '') || '内容';
  state.error = invalid.validity.valueMissing ? '请填写' + label + '。' : '请检查' + label + '的格式。';
  patchSheetError();
  if (path) app.querySelector?.(`[data-bind="${path}"]`)?.focus?.();
  return false;
}
function render() {
  if (state.screen === 'loading') { app.innerHTML = loadingHtml(); return; }
  if (state.screen === 'login') return renderLogin();
  if (state.screen === 'categories') return renderCategories();
  if (state.screen === 'home') renderHome();
  else if (state.screen === 'products') renderProducts();
  else if (state.screen === 'contact') renderContact();
  else if (state.screen === 'card') renderCard();
  else { app.innerHTML = loadingHtml(); return; }
}
function setPath(object, path, value) { const parts = path.split('.'); let target = object; for (const part of parts.slice(0, -1)) target = target[part]; target[parts.at(-1)] = value; }
function getPath(object, path) { return path.split('.').reduce((value, key) => value?.[key], object); }
function navigate(action) {
  if (state.saving) return;
  if (state.dirty) {
    confirmAction('放弃未保存修改？', '本次修改和未关联的上传结果将离开当前编辑。', () => { state.dirty = false; action(); }, { primary: '放弃修改' });
  } else action();
}
function enter(screen) {
  state.navigationSequence++; state.cardSequence++; state.cardPosterSeq++;
  resetAiWizard();
  disposeQueues();
  state.error = ''; state.dirty = false; state.saving = false; state.listError = '';
  state.sheet = ''; state.productMenuId = ''; state.sheetReturnFocus = ''; state.homeToggleBusy = '';
  state.homeKey = ''; state.expectedVersion = undefined; state.conflict = false;
  state.moduleBaseline = ''; state.moduleUploaded = false;
  resetCategoryDraft();
  const layer = app.querySelector?.('.sheet-layer');
  if (layer) layer.remove?.();
  initialAppShellInert();
  state.screen = screen; state.active = screen; state.draft = null; state.aiCopy = null;
  state.aiPipeline = null; state.aiPipelineDetailId = ''; state.aiPipelineDetail = null;
  window.scrollTo(0, 0);
  if (screen === 'products') { loadProducts(); loadAiQuota(); loadAiPipelines(); }
  else if (screen === 'home') loadHome();
  else if (screen === 'contact') loadContact();
  else if (screen === 'card') loadCard();
}
async function loadHome() {
  const merchant = state.merchant;
  const sequence = ++state.listSequence;
  const cached = Boolean(state.home);
  if (!cached) {
    state.listLoading = true; state.listError = '';
    if (state.screen === 'home') {
      if (app.querySelector?.('.home-content')) patchHomeContent();
      else render();
    }
  } else {
    state.listLoading = false;
    if (state.screen === 'home' && !app.querySelector?.('.home-content')) render();
  }
  try {
    const value = await api.request('/home');
    if (sequence !== state.listSequence || state.merchant !== merchant || state.screen !== 'home') return;
    const next = canonicalHome(value);
    const nextSignature = homeContentSignature(next);
    state.listError = '';
    if (cached && nextSignature === state.homeSignature) {
      if (next?.dataVersion !== undefined && state.home) state.home.dataVersion = next.dataVersion;
      return;
    }
    state.home = next;
    state.homeSignature = nextSignature;
    patchHomeContent();
  } catch (error) {
    if (sequence !== state.listSequence || error.name === 'AbortError' || !state.merchant || state.merchant !== merchant) return;
    if (error.status === 401 || cached) return;
    state.listLoading = false; state.listError = error.message || '加载失败，请重试。';
    if (state.screen === 'home') patchHomeContent();
  } finally {
    if (sequence === state.listSequence) state.listLoading = false;
  }
}

/* ---------- Auth ---------- */
async function login(form) {
  if (state.saving) return;
  const phone = form.elements.phone.value.trim(), password = form.elements.password.value;
  state.loginPhone = phone;
  if (!/^1[3-9][0-9]{9}$/.test(phone)) { state.error = '请输入有效的 11 位手机号。'; render(); return; }
  if (password.length < 6 || password.length > 128 || !password.trim() || /[\u0000-\u001F\u007F]/.test(password)) { state.error = '密码需要 6–128 个字符。'; render(); return; }
  state.saving = true; state.error = ''; const button = form.querySelector('[type=submit]'); button.disabled = true; button.innerHTML = '<span class="spinner"></span>登录中'; form.elements.password.value = '';
  try {
    const value = await api.request('/auth/login', { method: 'POST', body: { phone, password }, allowUnauthorized: true });
    api.reset(); state.merchant = value.merchant; state.phone = phone; storePhone(phone); state.saving = false; state.loginPhone = null; enter('products');
  } catch (error) {
    if (error.name !== 'AbortError') { state.saving = false; state.error = error.message; render(); const input = app.querySelector('[name=phone]'); if (input) input.value = phone; }
  }
}
/* ---------- Events ---------- */
app.addEventListener('input', event => {
  if (state.saving) return;
  const target = event.target;
  if (target.dataset.bind && state.draft) { setPath(state.draft, target.dataset.bind, target.value); state.dirty = true; }
});
app.addEventListener('submit', event => {
  event.preventDefault();
  if (event.target.id === 'login-form') login(event.target);
  else if (event.target.id === 'search-form') { state.query = event.target.elements.query.value.trim(); state.page = 1; loadProducts(); }
  else if (event.target.id === 'product-form') saveProduct();
  else if (event.target.id === 'module-form') saveModule();
  else if (event.target.id === 'contact-form') saveContact();
});
let cropInFlight = false;
function abortCrop() { const controller = cropAbort; cropAbort = null; if (controller) controller.abort(); }
function cropRatioForQueue(key) {
  if (key === 'product') return '3:4';
  if (key === 'contact-qr') return '1:1';
  if (key === 'module-root') return state.homeKey === 'factory' ? '16:9' : '3:4';
  if (typeof key === 'string' && key.startsWith('item-')) {
    if (state.homeKey === 'categories') return '3:4';
    if (state.homeKey === 'featured') return '3:4';
    return '3:4';
  }
  return '3:4';
}
function shouldCropFile(file) { return typeof file?.type === 'string' && file.type.startsWith('image/'); }
async function confirmCropFiles(files, ratio) {
  const controller = new AbortController();
  cropAbort = controller;
  const { signal } = controller;
  const active = () => !signal.aborted && Boolean(state.merchant);
  const confirmed = [];
  let cancelled = false;
  try {
    for (const file of files) {
      if (!active()) { cancelled = true; break; }
      if (!shouldCropFile(file)) { confirmed.push(file); continue; }
      try {
        const cropped = await openImageCrop(file, { ratio, showDialog, closeDialog, signal });
        if (!active()) { cancelled = true; break; }
        if (cropped) confirmed.push(cropped);
      } catch (error) {
        if (error.name === 'AbortError' || !active()) { cancelled = true; break; }
        toast(error.message || '图片处理失败，请重试。', 'error');
      }
    }
    return cancelled ? [] : confirmed;
  } finally {
    if (cropAbort === controller) cropAbort = null;
  }
}
async function handleFileChange(event) {
  const target = event.target;
  if (!target || !target.dataset) return;
  if (target.dataset.aiFiles !== undefined) {
    const files = Array.from(target.files || []);
    target.value = '';
    await handleAiFiles(files);
    return;
  }
  if (target.dataset.aiVideo !== undefined) {
    const file = target.files?.[0];
    target.value = '';
    await handleAiVideo(file);
    return;
  }
  if (target.dataset.fileAdd !== undefined) {
    const key = target.dataset.fileAdd;
    const files = Array.from(target.files || []);
    target.value = '';
    const queue = state.queues.get(key);
    if (!queue || !files.length || cropInFlight) return;
    if (key === 'pipeline') {
      const file = files[0];
      if (!isVideoFile(file)) { toast('请选择 MP4 或 MOV 视频', 'error'); return; }
      const problem = videoFileError(file);
      if (problem) { toast(problem, 'error'); return; }
      for (const item of [...queue.items]) queue.remove(item.key);
      queue.add([file]);
      return;
    }
    const limitText = queue.allowVideo ? `最多选择 ${queue.limit} 项媒体，请移除后再添加。` : `最多选择 ${queue.limit} 张，请移除后再添加。`;
    const available = Math.max(0, queue.limit - queue.items.length);
    if (available <= 0) { toast(limitText, 'error'); return; }
    let videoRejected = false, videoProblem = '';
    const hasVideo = queue.items.some(item => item.kind === 'video');
    let pickedVideo = false;
    const usable = [];
    for (const file of files) {
      if (!isVideoFile(file)) { usable.push(file); continue; }
      if (!queue.allowVideo) { videoRejected = true; continue; }
      const problem = videoFileError(file);
      if (problem) { videoProblem = problem; continue; }
      if (hasVideo || pickedVideo) { videoRejected = true; continue; }
      pickedVideo = true; usable.push(file);
    }
    if (videoProblem) toast(videoProblem, 'error');
    if (videoRejected) toast(queue.allowVideo ? '最多添加 1 个视频，图片与视频合计不超过 3 项。' : '仅支持添加图片。', 'error');
    if (!usable.length) return;
    if (usable.length > available) toast(limitText, 'error');
    const selected = usable.slice(0, available);
    cropInFlight = true;
    try {
      const confirmed = await confirmCropFiles(selected, cropRatioForQueue(key));
      const current = state.queues.get(key);
      if (current === queue && !queue.disposed && confirmed.length) {
        const remaining = Math.max(0, queue.limit - queue.items.length);
        const result = queue.add(confirmed.slice(0, remaining));
        if (result?.excess) toast(limitText, 'error');
        if (result?.rejectedVideo) toast('最多添加 1 个视频，图片与视频合计不超过 3 项。', 'error');
      }
    } finally { cropInFlight = false; }
    return;
  }
  if (target.dataset.fileReplace !== undefined) {
    const key = target.dataset.fileReplace;
    const queue = state.queues.get(key);
    const itemKey = target.dataset.item;
    const file = target.files?.[0];
    target.value = '';
    delete target.dataset.item;
    if (!queue || !itemKey || !file || cropInFlight) return;
    const item = queue.items.find(entry => entry.key === itemKey);
    if (!item || item.kind === 'video') return;
    cropInFlight = true;
    try {
      const confirmed = await confirmCropFiles([file], cropRatioForQueue(key));
      const cropped = confirmed[0];
      if (!cropped) return;
      const current = state.queues.get(key);
      if (current === queue && !queue.disposed && queue.items.some(entry => entry.key === itemKey)) queue.replace(itemKey, cropped);
    } finally { cropInFlight = false; }
  }
}
app.addEventListener('change', event => {
  handleFileChange(event).catch(error => { if (error.name !== 'AbortError' && state.merchant) toast(error.message || '图片处理失败，请重试。', 'error'); });
});
async function handleClick(event) {
  const target = event.target;
  if (!target || typeof target.closest !== 'function') return;
  if (target.closest('[data-sheet-dismiss]') || target.closest('[data-sheet-close]')) { requestCloseSheet(); return; }
  if (state.saving || state.aiPipeline?.submitting) return;
  const toggle = target.closest('[data-home-toggle]');
  if (toggle) { if (!toggle.disabled) await toggleHomeModule(toggle.dataset.homeToggle); return; }
  const moduleCard = target.closest('[data-module-card]');
  if (moduleCard) { editModule(moduleCard.dataset.moduleCard); return; }
  if (target.closest('a[href]')) return;
  const button = target.closest('button');
  if (!button || button.disabled) return;
  const data = button.dataset;
  if (data.aiPipelineSubmit !== undefined) { await submitAiPipeline(); return; }
  if (data.pipelineOptionsRetry !== undefined) { ensurePipelineOptions({ force: true }); return; }
  if (data.aiPipelineModel !== undefined) {
    const pipeline = state.aiPipeline;
    if (pipeline && pipelineOptionsReady() && state.pipelineOptions.models.some(item => item.id === data.aiPipelineModel)) {
      pipeline.modelId = data.aiPipelineModel;
      patchAiPipelineSelection('create');
      patchAiPipelineSheetControls();
    }
    return;
  }
  if (data.aiPipelineScene !== undefined) {
    const pipeline = state.aiPipeline;
    if (pipeline && pipelineOptionsReady() && state.pipelineOptions.scenes.some(item => item.id === data.aiPipelineScene)) {
      pipeline.sceneId = data.aiPipelineScene;
      patchAiPipelineSelection('create');
      patchAiPipelineSheetControls();
    }
    return;
  }
  if (data.pipelineDetailModel !== undefined) {
    const detail = state.aiPipelineDetail;
    if (detail && pipelineOptionsReady() && state.pipelineOptions.models.some(item => item.id === data.pipelineDetailModel)) {
      detail.modelId = data.pipelineDetailModel;
      patchAiPipelineSelection('detail');
    }
    return;
  }
  if (data.pipelineDetailScene !== undefined) {
    const detail = state.aiPipelineDetail;
    if (detail && pipelineOptionsReady() && state.pipelineOptions.scenes.some(item => item.id === data.pipelineDetailScene)) {
      detail.sceneId = data.pipelineDetailScene;
      patchAiPipelineSelection('detail');
    }
    return;
  }
  if (data.pipelineOpen !== undefined) { openAiPipelineDetail(data.pipelineOpen); return; }
  if (data.pipelineEditProduct !== undefined) { await editPipelineProduct(data.pipelineEditProduct); return; }
  if (data.pipelinePublish !== undefined) { publishAiPipeline(data.pipelinePublish); return; }
  if (data.pipelineRedraw !== undefined) { redrawAiPipeline(data.pipelineId || '', data.pipelineRedraw); return; }
  if (data.pipelineRetry !== undefined) { retryAiPipeline(data.pipelineRetry); return; }
  if (data.aiType) { setAiType(data.aiType); return; }
  if (data.aiMode) {
    const ai = state.ai;
    const material = aiMaterial(ai);
    if (ai && ai.step === 1 && !material.videoBusy) {
      const next = data.aiMode === 'video' ? 'video' : 'images';
      if (material.mode !== next) { material.mode = next; patchAiStep1Controls(); }
    }
    return;
  }
  if (data.aiPipelineMode) {
    const pipeline = state.aiPipeline;
    if (pipeline && !pipeline.submitting && state.ai?.type === 'set' && state.ai.step === 1) {
      const next = data.aiPipelineMode === 'images' ? 'images' : 'video';
      if (pipeline.mode !== next) { pipeline.mode = next; patchAiPipelineMode(); }
    }
    return;
  }
  if (data.aiOpenImages !== undefined) { app.querySelector?.('[data-ai-files]')?.click(); return; }
  if (data.aiOpenVideo !== undefined) { app.querySelector?.('[data-ai-video]')?.click(); return; }
  if (data.aiOptionsRetry !== undefined) { ensureAiModelOptions({ force: true }); return; }
  if (data.aiModel !== undefined) {
    const ai = state.ai;
    if (ai && ai.type === 'model' && aiModelOptionsReady(ai) && ai.options.models.some(item => item.id === data.aiModel)) {
      ai.modelId = data.aiModel;
      patchAiModelSelection();
    }
    return;
  }
  if (data.aiScene !== undefined) {
    const ai = state.ai;
    if (ai && ai.type === 'model' && aiModelOptionsReady(ai) && ai.options.scenes.some(item => item.id === data.aiScene)) {
      ai.sceneId = data.aiScene;
      patchAiModelSelection();
    }
    return;
  }
  if (data.aiRemoveImage !== undefined) {
    const ai = state.ai;
    const material = aiMaterial(ai);
    if (ai) {
      const item = material.files.find(entry => entry.key === data.aiRemoveImage);
      if (item) { material.files = material.files.filter(entry => entry !== item); if (item.url?.startsWith('blob:')) URL.revokeObjectURL(item.url); patchAiPanel('images'); }
    }
    return;
  }
  if (data.aiFrame !== undefined) { toggleAiFrame(data.aiFrame); return; }
  if (data.aiGenerate !== undefined) { await submitAiFlatLay(); return; }
  if (data.aiRegenerate !== undefined) { regenerateAi(); return; }
  if (data.aiAdd !== undefined) { await addAiResultToProduct(); return; }
  if (data.nav) { navigate(() => enter(data.nav)); return; }
  if (data.previewScreen !== undefined || data.action === 'visitor-preview') { await openVisitorPreview(data.previewScreen || 'home'); return; }
  if (data.switch) {
    if (!state.draft) return;
    if (state.sheet === 'product' && state.draft.archived && data.switch === 'featured') { toast('请先上架款式。'); return; }
    const value = !getPath(state.draft, data.switch);
    setPath(state.draft, data.switch, value);
    button.setAttribute('aria-checked', String(value));
    state.dirty = true;
    return;
  }
  if (data.posterStyle) { await setPosterStyle(data.posterStyle); return; }
  if (data.cardRule) {
    if (data.cardRule === 'showcase') openShowcasePanel();
    else if (data.cardRule === 'questionnaire') openQuestionnairePanel();
    else if (data.cardRule === 'notifications') openNotificationPanel();
    return;
  }
  if (data.cardAccess !== undefined) { await toggleCardAccess(); return; }
  if (data.productEdit) { await editProduct(data.productEdit); return; }
  if (data.productMenu) { openProductMenu(data.productMenu); return; }
  if (data.productMenuEdit) {
    const id = data.productMenuEdit;
    forceCloseSheet({ restoreFocus: false });
    await editProduct(id);
    return;
  }
  if (data.productMenuFeatured) { await productMenuFeatured(data.productMenuFeatured); return; }
  if (data.productMenuStatus) { productMenuStatus(data.productMenuStatus); return; }
  if (data.productMenuDelete) { productMenuDelete(data.productMenuDelete); return; }
  if (data.archived !== undefined) { state.archived = data.archived === '1'; state.page = 1; patchProductsChrome(); patchAiPipelineTop(); loadProducts(); return; }
  if (data.page) {
    const nextPage = Number(data.page), pages = Math.max(1, Math.ceil(state.total / state.limit));
    if (!Number.isFinite(nextPage) || nextPage < 1 || nextPage > pages) return;
    state.page = nextPage; loadProducts(); window.scrollTo(0, 0); return;
  }
  if (data.categoryPill !== undefined) { state.categoryId = data.categoryPill || ''; state.page = 1; patchProductsChrome(); loadProducts(); return; }
  if (data.productCategoryChoice !== undefined) {
    if (!state.draft) return;
    state.draft.categoryId = data.productCategoryChoice || null;
    state.dirty = true;
    for (const pill of [...(app.querySelectorAll?.('[data-product-category-choice]') || [])]) {
      pill.setAttribute?.('aria-pressed', String((pill.dataset?.productCategoryChoice || '') === (state.draft.categoryId || '')));
    }
    return;
  }
  if (data.categoryEdit) { editCategoryDraft(data.categoryEdit); return; }
  if (data.categoryDelete) { deleteCategoryDraft(data.categoryDelete); return; }
  if (data.removeHomeItem) {
    if (!state.draft || !Array.isArray(state.draft.items)) return;
    const id = data.removeHomeItem;
    const queueKey = 'item-' + id;
    if (state.queues.has(queueKey)) { state.queues.get(queueKey).dispose(); state.queues.delete(queueKey); }
    state.draft.items = state.draft.items.filter(item => item.id !== id);
    state.dirty = true;
    const row = [...(app.querySelectorAll?.('[data-home-item]') || [])].find(node => node.dataset?.homeItem === id);
    if (row) row.remove?.(); else patchModuleItems();
    reindexModuleRows();
    patchModuleAddButton();
    return;
  }
  if (data.businessIcon !== undefined) {
    if (!state.draft) return;
    const index = Number(data.businessIcon);
    const item = state.draft.items?.[index];
    if (!item) return;
    showDialog({ title: '选择业务图标', body: `<div class="icon-choices">${businessIcons.map(name => `<button type="button" data-icon-choice="${name}" aria-label="${name}" aria-pressed="${item.icon === name}">${icon(name)}</button>`).join('')}</div>` });
    dialog.iconIndex = index;
    return;
  }
  for (const [attr, method] of [['queueRetry', 'retry'], ['queueCancel', 'cancel'], ['queueRemove', 'remove'], ['queueFirst', 'first']]) {
    if (data[attr] !== undefined) { state.queues.get(data[attr])?.[method](data.item); return; }
  }
  if (data.queueReplace !== undefined) {
    const input = app.querySelector(`[data-file-replace="${data.queueReplace}"]`);
    if (input) { input.dataset.item = data.item; input.value = ''; input.click(); }
    return;
  }
  if (data.queueAdd !== undefined) {
    app.querySelector(`[data-file-add="${data.queueAdd}"]`)?.click();
    return;
  }
  if (data.queuePreview !== undefined) {
    const item = state.queues.get(data.queuePreview)?.items.find(entry => entry.key === data.item);
    if (item) showDialog({ title: '媒体预览', body: item.kind === 'video'
      ? `<div class="preview-video">${videoPlayerHtml({ src: item.url, poster: item.posterUrl || '', label: '媒体预览' })}</div>`
      : `<img class="preview-image" src="${esc(item.url)}" alt="图片预览" loading="eager" decoding="async">` });
    return;
  }
  const action = data.action;
  if (!action) return;
  if (action === 'new-product') { await editProduct(); return; }
  if (action === 'ai-flat-open') { openAiFlatWizard(); return; }
  if (action === 'ai-copy-write') { await writeProductCopy(); return; }
  if (action === 'card-account') { openAccountPanel(); return; }
  if (action === 'password') {
    const input = app.querySelector('[name=password]'); if (!input) return;
    const showing = input.type === 'password';
    input.type = showing ? 'text' : 'password';
    button.setAttribute('aria-label', showing ? '隐藏密码' : '显示密码');
    return;
  }
  if (action === 'add-home-item') {
    if (!state.draft) return;
    const key = state.homeKey;
    if (!Array.isArray(state.draft.items)) state.draft.items = [];
    const max = key === 'business' ? 6 : key === 'cooperation' ? 30 : 0;
    if (max && state.draft.items.length >= max) return;
    const id = newId();
    let item;
    if (key === 'business') item = { id, title: '', icon: 'scissors' };
    else if (key === 'cooperation') item = { id, title: '', description: '' };
    else item = { id, title: '', description: '', mediaIds: [] };
    state.draft.items.push(item);
    if (key === 'categories' || key === 'featured') createQueue('item-' + id, [], [], 1);
    state.dirty = true;
    const container = app.querySelector?.('[data-home-items]');
    if (container && typeof container.insertAdjacentHTML === 'function') {
      container.insertAdjacentHTML('beforeend', moduleRowHtml(key, item, state.draft.items.length - 1));
    } else {
      patchModuleItems();
    }
    patchModuleAddButton();
    app.querySelector?.(`[data-bind="items.${state.draft.items.length - 1}.title"]`)?.focus?.();
    return;
  }
  if (action === 'save-product') { await saveProduct(); return; }
  if (action === 'save-module') { await saveModule(); return; }
  if (action === 'resolve-conflict') { await resolveConflict(); return; }
  if (action === 'save-contact') { await saveContact(); return; }
  if (action === 'edit-contact') { openContactSheet(); return; }
  if (action === 'contact-copy-wechat') {
    const wechatId = state.contact?.wechatId || '';
    if (!wechatId) return;
    const copied = await copyText(wechatId);
    toast(copied ? '微信号已复制' : '复制失败，请手动复制微信号', copied ? '' : 'error');
    return;
  }
  if (action === 'card-copy-link') {
    const copied = await copyText(cardLink());
    toast(copied ? '已复制名片链接' : '复制失败，请手动复制链接', copied ? '' : 'error');
    return;
  }
  if (action === 'card-poster-open') { await openCardPosterModal(); return; }
  if (action === 'manage-categories') { openCategoriesPage(); return; }
  if (action === 'categories-add') { addCategoryDraft(); return; }
  if (action === 'categories-save') { await saveCategories(); return; }
  if (action === 'categories-back') { leaveCategoriesPage(); return; }
  if (action === 'clear-product-filter') {
    state.query = ''; state.categoryId = ''; state.page = 1;
    const input = app.querySelector?.('#search-form input') || app.querySelector?.('.search-form input');
    if (input) input.value = '';
    patchProductsChrome();
    loadProducts();
    return;
  }
  if (action === 'reload') {
    if (state.active === 'products') loadProducts();
    else if (state.active === 'home') loadHome();
    else if (state.active === 'contact') loadContact();
    else if (state.active === 'card') loadCard();
    else if (state.screen === 'categories') render();
  }
}
app.addEventListener('click', event => { handleClick(event).catch(error => { if (error.name !== 'AbortError' && state.merchant) toast(error.message, 'error'); }); });
dialogRoot.addEventListener('input', event => { if (dialog?.panel && dialog.onInput) dialog.onInput(event); });
dialogRoot.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (event.target.classList.contains('dialog-mask') && !dialog?.busy) { closeDialog(); return; }
  if (!target || target.disabled) return;
  if (dialog?.panel && typeof dialog.onClick === 'function' && dialog.onClick(target, dialog)) return;
  const data = target.dataset;
  if (data.dialogClose !== undefined && !dialog?.busy) closeDialog();
  else if (data.dialogSubmit !== undefined) dialogSubmit();
  else if (data.dialogSecondary !== undefined) { if (dialog?.onSecondary) dialog.onSecondary(); else closeDialog(); }
  else if (data.iconChoice) {
    const iconIndex = dialog?.iconIndex;
    if (state.draft?.items?.[iconIndex]) { state.draft.items[iconIndex].icon = data.iconChoice; state.dirty = true; }
    closeDialog();
    if (iconIndex !== undefined) patchBusinessIcon(iconIndex);
  }
});
document.addEventListener('keydown', event => {
  if (!dialog) {
    if (state.screen === 'categories') {
      if (event.key === 'Escape') { event.preventDefault(); leaveCategoriesPage(); return; }
      return;
    }
    if (!state.sheet) return;
    if (event.key === 'Escape') { event.preventDefault(); requestCloseSheet(); return; }
    if (event.key === 'Tab') {
      const sheet = app.querySelector('.sheet');
      if (!sheet) return;
      const focusables = [...sheet.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),a[href],[tabindex="0"]')];
      if (!focusables.length) { event.preventDefault(); return; }
      const first = focusables[0], last = focusables.at(-1);
      if (!sheet.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    return;
  }
  if (event.key === 'Escape' && !dialog.busy) { event.preventDefault(); closeDialog(); return; }
  if (event.key === 'Enter' && event.target.id === 'dialog-text') { event.preventDefault(); dialogSubmit(); return; }
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && event.target.closest?.('[role=listbox]')) {
    const options = [...event.target.closest('[role=listbox]').querySelectorAll('[role=option]:not(:disabled)')], index = options.indexOf(event.target.closest('[role=option]'));
    if (options.length) { event.preventDefault(); options[event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length].focus(); }
    return;
  }
  if (event.key === 'Tab') {
    const focusables = [...dialogRoot.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),[tabindex="0"]')];
    if (!focusables.length) { event.preventDefault(); return; }
    const first = focusables[0], last = focusables.at(-1);
    const active = document.activeElement;
    const dialogEl = dialogRoot.querySelector('[role="dialog"]');
    if (!dialogRoot.contains(active) || active === dialogEl) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
    else if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
  }
});
let mediaSessionCheck = false;
app.addEventListener('error', event => {
  const source = event.target?.currentSrc || event.target?.src || '';
  if (mediaSessionCheck || !state.merchant || !source.startsWith(location.origin + '/api/mobile/media/')) return;
  mediaSessionCheck = true; api.request('/auth/session').catch(() => {}).finally(() => { mediaSessionCheck = false; });
}, true);
function updateOffline() { document.querySelector('#offline-bar').hidden = navigator.onLine !== false; }
window.addEventListener('online', updateOffline); window.addEventListener('offline', updateOffline); updateOffline();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (state.merchant && pipelineNeedsPolling()) {
    stopPipelinePolling();
    void pollAiPipelinesNow();
  }
  const ai = state.ai;
  if (!ai || ai.step !== 2 || !ai.jobId || !['queued', 'running'].includes(ai.jobStatus)) return;
  stopAiPolling();
  pollAiJob(0);
});
async function start() {
  try { const value = await api.request('/auth/session', { allowUnauthorized: true }); state.merchant = value.merchant; state.phone = readStoredPhone(); enter('products'); }
  catch (error) { state.screen = 'login'; state.error = error.status === 401 ? '' : error.message; render(); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/m/sw.js', { scope: '/m/' }).catch(() => {});
}
bindMagVideos(document);
start();
