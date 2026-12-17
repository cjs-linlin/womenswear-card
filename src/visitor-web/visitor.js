// Entry point for the public visitor H5: state, API, routing and interactions.
import { createVisitorView } from '/c/visitor-view.js';
import { buildVisitorPoster } from '/c/visitor-poster.js';
import { bindMagVideos } from '/c/mag-video.js';

const TOKEN_PREFIX = 'visitor-h5-unlock:';
const FAVORITES_PREFIX = 'visitor-h5-favorites:';
const SLUG_PATTERN = /^[A-Za-z0-9_-]{8,32}$/;
const TABS = ['home', 'products', 'contact'];

const slugMatch = /^\/c\/([^/]+)$/.exec(location.pathname);
const slug = slugMatch && SLUG_PATTERN.test(slugMatch[1]) ? slugMatch[1] : '';
const TOKEN_KEY = TOKEN_PREFIX + slug;
const FAVORITES_KEY = FAVORITES_PREFIX + slug;

const app = document.getElementById('visitor-app');
const viewRoot = document.getElementById('visitor-view');
const tabsNav = document.getElementById('visitor-tabs');
const dialogRoot = document.getElementById('dialog-root');
const posterRoot = document.getElementById('poster-root');
const toastElement = document.getElementById('toast');

const mediaUrl = id => '/api/visitor/cards/' + encodeURIComponent(slug) + '/media/' + encodeURIComponent(id);
const view = createVisitorView({ mediaUrl, mediaPosterUrl: id => mediaUrl(id) + '/poster' });
bindMagVideos(viewRoot);

const HORIZONTAL_TRACKS = '.featured-strip, .category-strip, .tag-tabs, .gallery';
const horizontalDragRoots = new WeakSet();

function horizontalTrack(target, selector) {
  let node = target;
  while (node && typeof node.closest === 'function') {
    const track = node.closest(selector);
    if (!track) return null;
    if (track.scrollWidth === undefined || track.clientWidth === undefined || track.scrollWidth > track.clientWidth) return track;
    node = track.parentElement;
  }
  return null;
}

// Desktop mouse/pen drag-to-scroll and horizontal wheel support; touch stays native (overflow-x + touch-action).
function attachHorizontalDrag(root, selector = HORIZONTAL_TRACKS) {
  if (!root || typeof root.addEventListener !== 'function' || horizontalDragRoots.has(root)) return false;
  horizontalDragRoots.add(root);
  let drag = null;
  let suppressClick = false;
  const clearDrag = ({ keepClick = false } = {}) => {
    if (!drag) return;
    const current = drag;
    drag = null;
    if (current.captured) {
      try { current.track.releasePointerCapture?.(current.pointerId); } catch { /* capture already released */ }
    }
    current.track.classList?.remove('is-dragging');
    if (current.dragging && !keepClick) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
    }
  };
  root.addEventListener('click', event => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  root.addEventListener('dragstart', event => {
    if (horizontalTrack(event.target, selector)) event.preventDefault();
  });
  root.addEventListener('pointerdown', event => {
    if ((event.pointerType !== 'mouse' && event.pointerType !== 'pen') || event.button !== 0) return;
    const track = horizontalTrack(event.target, selector);
    if (!track) return;
    clearDrag({ keepClick: true });
    drag = { track, pointerId: event.pointerId, startX: event.clientX, startLeft: track.scrollLeft || 0, dragging: false, captured: false };
  });
  root.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (event.buttons === 0) { clearDrag({ keepClick: true }); return; }
    if (!drag.dragging) {
      if (Math.abs(event.clientX - drag.startX) <= 4) return;
      drag.dragging = true;
      drag.track.classList?.add('is-dragging');
      try {
        if (typeof drag.track.setPointerCapture === 'function') {
          drag.track.setPointerCapture(event.pointerId);
          drag.captured = true;
        }
      } catch { /* pointer capture unavailable */ }
    }
    if (event.cancelable) event.preventDefault();
    drag.track.scrollLeft = drag.startLeft - (event.clientX - drag.startX);
  });
  const finish = event => {
    if (!drag || (event.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
    clearDrag();
  };
  root.addEventListener('pointerup', finish);
  root.addEventListener('pointercancel', finish);
  root.addEventListener('lostpointercapture', finish);
  root.addEventListener('wheel', event => {
    if (event.ctrlKey) return;
    const dx = event.deltaX || 0, dy = event.deltaY || 0;
    let horizontal = 0;
    if (dx !== 0 && Math.abs(dx) > Math.abs(dy)) horizontal = dx;
    else if (event.shiftKey && dy !== 0) horizontal = dy;
    if (!horizontal) return;
    const track = horizontalTrack(event.target, selector);
    if (!track) return;
    track.scrollLeft += horizontal;
    event.preventDefault();
  }, { passive: false });
  return true;
}

const state = {
  slug,
  tab: 'home',
  loading: true,
  error: '',
  overview: null,
  tags: [],
  tagId: 'new',
  productsByTag: new Map(),
  productsLoading: false,
  productsError: '',
  detail: null,
  favorites: readFavorites(),
  scrollByTab: { home: 0, products: 0, contact: 0 },
  contact: {
    loading: false,
    error: '',
    locked: true,
    contact: null,
    questionnaire: null,
    token: '',
    qrUrl: '',
    qrMediaId: '',
  },
  dialogReturnFocus: null,
  posterBusy: false,
  posterReturnFocus: null,
};

let toastTimer = null;
let contactSequence = 0;
let posterSequence = 0;

function readToken() {
  try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}
function saveToken(token) {
  try { sessionStorage.setItem(TOKEN_KEY, token); } catch { /* storage unavailable */ }
}
function clearToken() {
  try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable */ }
}
function readFavorites() {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    const value = raw === null ? [] : JSON.parse(raw);
    return Array.isArray(value) ? value.filter(id => typeof id === 'string') : [];
  } catch { return []; }
}
function saveFavorites() {
  try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(state.favorites)); } catch { /* storage unavailable */ }
}

function toast(message) {
  if (!toastElement) return;
  toastElement.textContent = message;
  toastElement.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastElement.hidden = true; }, 2400);
}

async function copyText(value) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try { await navigator.clipboard.writeText(value); return true; } catch { /* fall back below */ }
  }
  try {
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', '');
    area.className = 'clipboard-proxy';
    document.body.append(area);
    area.select();
    try { area.setSelectionRange(0, area.value.length); } catch { /* ignore */ }
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    area.remove();
    return Boolean(ok);
  } catch { return false; }
}

async function api(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['X-Visitor-Unlock'] = token;
  let response;
  try {
    response = await fetch('/api/visitor/cards/' + encodeURIComponent(slug) + path, {
      method,
      headers,
      credentials: 'omit',
      cache: 'no-store',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error('网络连接失败，请检查网络后重试。');
  }
  let value = null;
  try { if (response.status !== 204) value = await response.json(); } catch { /* empty or non-json */ }
  if (!response.ok) {
    const error = new Error(value?.error?.message || '操作失败，请重试。');
    error.status = response.status;
    error.code = value?.error?.code || '';
    throw error;
  }
  return value;
}

async function fetchAllProducts(tagId) {
  const items = [];
  const ids = new Set();
  let page = 1;
  let total = Infinity;
  let tags = [];
  let responseTagId = tagId ?? null;
  while (items.length < total) {
    if (page > 1000) throw new Error('款式资料已变化，请重新加载。');
    const params = new URLSearchParams({ page: String(page), limit: '100' });
    if (tagId) params.set('tagId', tagId);
    const value = await api('/products?' + params.toString());
    if (!value || !Array.isArray(value.items) || !Number.isSafeInteger(value.total) || value.total < 0) {
      throw new Error('款式读取异常，请重试。');
    }
    total = value.total;
    if (Array.isArray(value.tags)) tags = value.tags;
    responseTagId = value.tagId ?? tagId ?? null;
    if (!value.items.length && items.length < total) throw new Error('款式资料已变化，请重新加载。');
    let added = 0;
    for (const item of value.items) {
      if (!item || typeof item.id !== 'string' || ids.has(item.id)) continue;
      ids.add(item.id);
      items.push(item);
      added++;
    }
    if (!added && items.length < total) throw new Error('款式资料已变化，请重新加载。');
    page++;
  }
  return { items, total, tags, tagId: responseTagId };
}

const carouselState = new WeakMap(), carouselPauseUntil = new WeakMap();
function carouselTrack(wrapper) { if (!wrapper?.querySelector) return null; return wrapper.matches?.('.hero-strip, .category-strip') ? wrapper : wrapper.querySelector('.featured-strip, .factory-strip, .hero-strip, .category-strip') || null; }
function syncHomeCarousel(wrapper, forcedIndex) {
  const track = carouselTrack(wrapper); if (!track) return;
  const slides = [...track.querySelectorAll('[data-slide]')]; if (!slides.length) return;
  let index = forcedIndex;
  if (index === undefined) {
    const bounds = track.getBoundingClientRect(), center = bounds.left + bounds.width / 2;
    let best = 0, distance = Infinity;
    slides.forEach((slide, i) => { const rect = slide.getBoundingClientRect(); const d = Math.abs(rect.left + rect.width / 2 - center); if (d < distance) { distance = d; best = i; } });
    index = best;
  }
  wrapper.dataset.activeIndex = String(index);
  wrapper.querySelectorAll('.hero-dots button, .featured-dots button, .factory-dots button').forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
}
function scrollHomeCarousel(wrapper, index, { smooth = true } = {}) {
  const track = carouselTrack(wrapper); if (!track) return;
  const slides = [...track.querySelectorAll('[data-slide]')], slide = slides[index]; if (!slide) return;
  const bounds = track.getBoundingClientRect(), rect = slide.getBoundingClientRect();
  const left = Math.max(0, Math.min(track.scrollWidth - track.clientWidth, track.scrollLeft + rect.left + rect.width / 2 - (bounds.left + bounds.width / 2)));
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (typeof track.scrollTo === 'function') track.scrollTo({ left, behavior: smooth && !reduce ? 'smooth' : 'auto' });
  else track.scrollLeft = left;
  syncHomeCarousel(wrapper, index);
}
function tickCarousels() {
  if (state.tab !== 'home' || state.detail || state.loading || state.error || document.visibilityState === 'hidden' || !viewRoot) return;
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const now = Date.now();
  for (const wrapper of viewRoot.querySelectorAll('[data-autoplay="4000"]')) {
    let stateEntry = carouselState.get(wrapper);
    if (!stateEntry) { stateEntry = { nextAt: now + 4000 }; carouselState.set(wrapper, stateEntry); }
    const pauseUntil = carouselPauseUntil.get(wrapper) || 0;
    if (now < pauseUntil) { if (Number.isFinite(pauseUntil)) stateEntry.nextAt = Math.max(stateEntry.nextAt, pauseUntil); continue; }
    if (now < stateEntry.nextAt) continue;
    const rect = wrapper.getBoundingClientRect();
    if (rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth) { stateEntry.nextAt = now + 800; continue; }
    if ([...wrapper.querySelectorAll('video')].some(video => !video.paused && !video.ended)) { stateEntry.nextAt = now + 800; continue; }
    const track = carouselTrack(wrapper), slides = track ? [...track.querySelectorAll('[data-slide]')] : [];
    if (slides.length < 2) { stateEntry.nextAt = now + 4000; continue; }
    if (track.matches?.('.category-strip') && track.scrollWidth <= track.clientWidth + 1) { stateEntry.nextAt = now + 4000; continue; }
    const current = Number(wrapper.dataset.activeIndex || 0);
    scrollHomeCarousel(wrapper, (current + 1) % slides.length, { smooth: true });
    stateEntry.nextAt = now + 4000;
  }
}

function brandName() {
  return state.overview?.home?.modules?.hero?.name || state.overview?.merchantName || '名片';
}

function updateTitle() {
  let title = brandName();
  if (state.error) title = '名片不存在或已停用';
  else if (state.detail) {
    const item = state.detail.item || {};
    title = (item.name || item.title || '款式') + ' · ' + brandName();
  } else if (state.tab === 'products') title = '款式 · ' + brandName();
  else if (state.tab === 'contact') title = '联系 · ' + brandName();
  document.title = title;
}

function updateTabs() {
  if (!tabsNav) return;
  for (const button of tabsNav.querySelectorAll('[data-tab]')) {
    if (button.dataset.tab === state.tab && !state.detail) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

function showChrome(visible) {
  if (tabsNav) tabsNav.hidden = !visible;
}

function findProduct(id) {
  for (const entry of state.productsByTag.values()) {
    const found = entry.items.find(item => item.id === id);
    if (found) return found;
  }
  return null;
}

function sortedFavorites() {
  return state.favorites.map(id => findProduct(id)).filter(Boolean);
}

function contactViewModel() {
  return {
    loading: state.contact.loading,
    error: state.contact.error,
    locked: state.contact.locked,
    contact: state.contact.contact,
    questionnaire: state.contact.questionnaire,
    qrUrl: state.contact.qrUrl,
    favoritesItems: sortedFavorites(),
  };
}

function paint({ scroll = null } = {}) {
  if (!viewRoot) return;
  const previousScroll = window.scrollY;
  let html;
  if (state.loading) html = view.loading();
  else if (state.error) html = view.error(state.error);
  else if (state.detail) {
    html = view.detail({ detail: state.detail, favorites: state.favorites });
  } else if (state.tab === 'home') html = view.home({ overview: state.overview });
  else if (state.tab === 'products') {
    const entry = state.productsByTag.get(state.tagId);
    html = view.products({
      tags: state.tags,
      tagId: state.tagId,
      items: entry ? entry.items : [],
      loading: state.productsLoading,
      error: state.productsError,
    });
  } else html = view.contact({ overview: state.overview, state: contactViewModel() });
  viewRoot.innerHTML = html;
  viewRoot.classList.toggle('is-detail', Boolean(state.detail));
  app.classList.toggle('is-detail', Boolean(state.detail));
  document.documentElement.classList.toggle('home-snap', state.tab === 'home' && !state.detail && !state.loading && !state.error);
  for (const wrapper of viewRoot.querySelectorAll('[data-autoplay="4000"]')) syncHomeCarousel(wrapper, 0);
  updateTabs();
  updateTitle();
  window.scrollTo(0, scroll === null ? previousScroll : scroll);
}

function syncModalState() {
  const open = Boolean(dialogRoot?.firstChild || posterRoot?.firstChild);
  document.body.classList.toggle('has-modal', open);
}

async function loadInitial() {
  state.loading = true;
  state.error = '';
  state.detail = null;
  state.contact.loading = false;
  state.contact.error = '';
  state.contact.locked = true;
  state.contact.contact = null;
  state.contact.questionnaire = null;
  state.contact.qrUrl = '';
  state.contact.qrMediaId = '';
  state.productsByTag = new Map();
  state.productsLoading = false;
  state.productsError = '';
  state.tags = [];
  state.tagId = 'new';
  showChrome(false);
  if (!slug) {
    state.loading = false;
    state.error = '这张名片不存在或已停用。';
    paint({ scroll: 0 });
    return;
  }
  paint({ scroll: 0 });
  try {
    const [overview, firstProducts] = await Promise.all([api('/overview'), fetchAllProducts(null)]);
    state.overview = overview;
    state.tags = Array.isArray(overview.tags) ? overview.tags : [];
    if (Array.isArray(firstProducts.tags) && firstProducts.tags.length) state.tags = firstProducts.tags;
    state.tagId = firstProducts.tagId ?? state.tags[0]?.id ?? 'new';
    state.productsByTag.set(state.tagId, firstProducts);
    state.favorites = readFavorites();
    state.loading = false;
    state.error = '';
    showChrome(true);
    paint({ scroll: 0 });
  } catch (error) {
    state.loading = false;
    state.error = error?.message || '名片加载失败，请重试。';
    showChrome(false);
    paint({ scroll: 0 });
  }
}

async function loadTagProducts(tagId) {
  state.productsLoading = true;
  state.productsError = '';
  if (state.tab === 'products' && !state.detail) paint();
  try {
    const result = await fetchAllProducts(tagId);
    if (Array.isArray(result.tags) && result.tags.length) state.tags = result.tags;
    const key = result.tagId ?? tagId ?? null;
    state.productsByTag.set(key, result);
    if (state.tab === 'products' && state.tagId === tagId) state.tagId = key;
    state.productsLoading = false;
  } catch (error) {
    state.productsLoading = false;
    state.productsError = error?.message || '款式加载失败，请重试。';
  }
  if (state.tab === 'products' && !state.detail) paint();
  else updateTabs();
}

async function selectTag(tagId) {
  if (!['new', 'hot'].includes(tagId) || state.tab !== 'products') return;
  state.tagId = tagId;
  state.productsError = '';
  const cached = state.productsByTag.get(tagId);
  if (cached) {
    state.productsLoading = false;
    paint();
    return;
  }
  await loadTagProducts(tagId);
}

async function retryProducts() {
  if (state.tab !== 'products') return;
  await loadTagProducts(state.tagId);
}

async function switchTab(tab) {
  if (!TABS.includes(tab) || state.loading || state.error) return;
  if (state.tab === tab && !state.detail) {
    paint({ scroll: 0 });
    if (tab === 'contact') await loadContact();
    return;
  }
  const previousTab = state.tab;
  const wasDetail = Boolean(state.detail);
  if (!wasDetail) state.scrollByTab[previousTab] = window.scrollY;
  state.detail = null;
  state.tab = tab;
  closeDialog({ restoreFocus: false });
  if (tab === 'products' && !state.productsByTag.has(state.tagId)) state.productsLoading = true;
  if (tab === 'contact') {
    state.contact.loading = true;
    state.contact.error = '';
  }
  paint({ scroll: state.scrollByTab[tab] || 0 });
  if (tab === 'products' && !state.productsByTag.has(state.tagId)) await loadTagProducts(state.tagId);
  if (tab === 'contact') await loadContact();
}

async function openCategory() {
  if (!state.overview) return;
  state.scrollByTab.home = window.scrollY;
  state.tagId = state.tags[0]?.id || 'new';
  state.tab = 'products';
  state.detail = null;
  state.productsError = '';
  const cached = state.productsByTag.has(state.tagId);
  state.productsLoading = !cached;
  paint({ scroll: 0 });
  if (!cached) await loadTagProducts(state.tagId);
}

function openProduct(productId, { from = state.tab } = {}) {
  const product = findProduct(productId);
  if (!product) return;
  closeDialog({ restoreFocus: false });
  if (!state.detail) state.scrollByTab[state.tab] = window.scrollY;
  state.detail = { kind: 'product', item: product, returnTab: from, returnScroll: window.scrollY };
  paint({ scroll: 0 });
  viewRoot.querySelector('[data-action="close-detail"]')?.focus({ preventScroll: true });
}

async function openFeatured(index) {
  const items = state.overview?.home?.modules?.featured?.items;
  const item = Array.isArray(items) ? items[index] : null;
  if (!item) return;
  const mappedId = state.overview?.featuredProductIds?.[item.id];
  if (mappedId) {
    let product = findProduct(mappedId);
    if (!product) {
      for (const tag of state.tags) {
        const tagId = tag?.id;
        if (!tagId || state.productsByTag.has(tagId)) continue;
        try {
          const result = await fetchAllProducts(tagId);
          state.productsByTag.set(result.tagId ?? tagId, result);
        } catch { /* keep trying other tags */ }
        product = findProduct(mappedId);
        if (product) break;
      }
    }
    if (product) { openProduct(mappedId, { from: state.tab }); return; }
  }
  closeDialog({ restoreFocus: false });
  if (!state.detail) state.scrollByTab[state.tab] = window.scrollY;
  state.detail = { kind: 'featured', item, returnTab: state.tab, returnScroll: window.scrollY };
  paint({ scroll: 0 });
  viewRoot.querySelector('[data-action="close-detail"]')?.focus({ preventScroll: true });
}

function closeDetail() {
  if (!state.detail) return;
  const returnScroll = state.detail.returnScroll;
  const returnTab = state.detail.returnTab;
  state.detail = null;
  if (TABS.includes(returnTab)) state.tab = returnTab;
  paint({ scroll: returnScroll ?? state.scrollByTab[state.tab] ?? 0 });
  viewRoot.focus({ preventScroll: true });
}

function toggleDetailFavorite() {
  if (!state.detail || state.detail.kind !== 'product') return;
  const id = state.detail.item.id;
  if (!id) return;
  const currently = state.favorites.includes(id);
  if (currently) state.favorites = state.favorites.filter(item => item !== id);
  else state.favorites = [...state.favorites, id];
  saveFavorites();
  const button = viewRoot.querySelector('[data-action="favorite"]');
  if (button) {
    button.setAttribute('aria-pressed', String(!currently));
    const label = button.querySelector('span');
    if (label) label.textContent = currently ? '收藏' : '已收藏';
  }
  toast(currently ? '已取消收藏' : '已收藏');
}

async function shareContent(title, url) {
  if (typeof navigator.share === 'function') {
    try { await navigator.share({ title, url }); return; } catch (error) { if (error?.name === 'AbortError') return; }
  }
  const ok = await copyText(url);
  toast(ok ? '链接已复制，可发送给好友' : url);
}

function shareCurrent() {
  if (state.detail) {
    const item = state.detail.item || {};
    return shareContent((item.name || item.title || brandName()) + ' · ' + brandName(), location.href);
  }
  return shareContent(brandName(), location.href);
}

function openLightbox(index, trigger) {
  const item = state.detail?.item;
  const mediaIds = Array.isArray(item?.mediaIds) ? item.mediaIds : [];
  const mediaId = mediaIds[index];
  if (!mediaId) return;
  const fallback = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
    ? document.activeElement
    : viewRoot?.querySelector('[data-index="' + index + '"]') || null;
  state.dialogReturnFocus = trigger instanceof HTMLElement ? trigger : fallback;
  dialogRoot.innerHTML = view.lightbox({ name: item.name || item.title || '款式', src: mediaUrl(mediaId) });
  syncModalState();
  dialogRoot.querySelector('[data-action="close-lightbox"]')?.focus({ preventScroll: true });
}

function closeDialog({ restoreFocus = true } = {}) {
  if (!dialogRoot?.firstChild) return;
  dialogRoot.innerHTML = '';
  syncModalState();
  if (restoreFocus) {
    const target = state.dialogReturnFocus;
    if (target && target.isConnected) target.focus({ preventScroll: true });
  }
  state.dialogReturnFocus = null;
}

function openQuestionnaire(trigger) {
  if (!dialogRoot || dialogRoot.firstChild) return;
  const contactQuestionnaire = state.contact.questionnaire;
  const questionnaire = contactQuestionnaire && Array.isArray(contactQuestionnaire.fields)
    ? contactQuestionnaire
    : (state.overview?.questionnaire || { enabled: true, fields: [] });
  const fallback = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
    ? document.activeElement
    : viewRoot?.querySelector('[data-action="open-questionnaire"]') || null;
  state.dialogReturnFocus = trigger instanceof HTMLElement ? trigger : fallback;
  dialogRoot.innerHTML = view.questionnaire(questionnaire);
  syncModalState();
  const dialog = dialogRoot.querySelector('[role="dialog"]');
  const firstField = dialog?.querySelector('.field-input');
  (firstField || dialog?.querySelector('[data-action="close-questionnaire"]'))?.focus({ preventScroll: true });
}

function formErrorMessage(form, message) {
  const errorElement = form.querySelector('.form-error');
  if (!errorElement) return;
  errorElement.textContent = message;
  errorElement.hidden = false;
}

async function submitQuestionnaire(form) {
  if (!form || form.dataset.submitting === '1') return;
  const errorElement = form.querySelector('.form-error');
  if (errorElement) { errorElement.hidden = true; errorElement.textContent = ''; }
  const inputs = [...form.querySelectorAll('.field-input')];
  const answers = {};
  let firstInvalid = null;
  let firstMessage = '';
  for (const input of inputs) {
    const fieldId = input.dataset.fieldId || input.name;
    const value = String(input.value ?? '').trim();
    const labelElement = input.closest('.field')?.querySelector('.field-label');
    const label = (labelElement ? labelElement.textContent : '必填项').replace('*', '').trim();
    if (input.hasAttribute('required') && !value && !firstInvalid) {
      firstInvalid = input;
      firstMessage = `请填写「${label}」。`;
    }
    if (value.length > 300 && !firstInvalid) {
      firstInvalid = input;
      firstMessage = `「${label}」不能超过 300 字。`;
    }
    answers[fieldId] = value;
  }
  if (firstInvalid) {
    formErrorMessage(form, firstMessage);
    firstInvalid.focus({ preventScroll: true });
    return;
  }
  const button = form.querySelector('[data-action="submit-questionnaire"]');
  const originalLabel = button ? button.textContent : '';
  form.dataset.submitting = '1';
  if (button) { button.disabled = true; button.textContent = '正在提交…'; }
  try {
    const result = await api('/contact-unlock', { method: 'POST', body: { answers, favoriteProductIds: state.favorites.slice(0, 100) } });
    const token = typeof result?.token === 'string' ? result.token : '';
    if (token) { saveToken(token); state.contact.token = token; }
    else { clearToken(); state.contact.token = ''; }
    if (state.contact.qrUrl) {
      try { URL.revokeObjectURL(state.contact.qrUrl); } catch { /* ignore */ }
    }
    state.contact.locked = false;
    state.contact.contact = result?.contact || {};
    state.contact.questionnaire = null;
    state.contact.error = '';
    state.contact.qrUrl = '';
    state.contact.qrMediaId = '';
    const sequence = ++contactSequence;
    dialogRoot.innerHTML = '';
    syncModalState();
    state.dialogReturnFocus = null;
    if (state.tab === 'contact' && !state.detail) paint();
    viewRoot?.focus({ preventScroll: true });
    toast('已解锁联系方式');
    const qrId = state.contact.contact?.qrMediaId || '';
    if (qrId) await loadQrMedia(qrId, state.contact.token, sequence);
  } catch (error) {
    formErrorMessage(form, error?.message || '提交失败，请稍后重试。');
    form.dataset.submitting = '';
    if (button) { button.disabled = false; button.textContent = originalLabel || '提交并查看'; }
  }
}

async function fetchBlobUrl(mediaId, token) {
  const headers = {};
  if (token) headers['X-Visitor-Unlock'] = token;
  let response;
  try {
    response = await fetch(mediaUrl(mediaId), { headers, credentials: 'omit', cache: 'no-store' });
  } catch {
    throw new Error('二维码加载失败');
  }
  if (!response.ok) throw new Error('二维码加载失败');
  return URL.createObjectURL(await response.blob());
}

async function loadQrMedia(mediaId, token, sequence) {
  if (!mediaId) return;
  try {
    const blobUrl = await fetchBlobUrl(mediaId, token);
    if (sequence !== contactSequence || state.tab !== 'contact' || state.detail || state.contact.locked) {
      URL.revokeObjectURL(blobUrl);
      return;
    }
    if (state.contact.qrUrl) {
      try { URL.revokeObjectURL(state.contact.qrUrl); } catch { /* ignore */ }
    }
    state.contact.qrUrl = blobUrl;
    state.contact.qrMediaId = mediaId;
    const image = viewRoot.querySelector('img.contact-qr[data-qr-media-id="' + CSS.escape(mediaId) + '"]');
    if (image) image.src = blobUrl;
    else if (state.tab === 'contact' && !state.detail) paint();
  } catch {
    /* Keep the white QR placeholder; contact details stay readable. */
  }
}

async function reconcileFavorites() {
  if (!state.favorites.length) return false;
  const known = new Map();
  let failed = false;
  for (const tag of state.tags) {
    let entry = state.productsByTag.get(tag.id);
    if (!entry) {
      try {
        const result = await fetchAllProducts(tag.id);
        state.productsByTag.set(result.tagId ?? tag.id, result);
        entry = result;
      } catch { failed = true; continue; }
    }
    for (const item of entry.items) if (!known.has(item.id)) known.set(item.id, item);
  }
  if (failed) return false;
  const filtered = state.favorites.filter(id => known.has(id));
  const changed = filtered.length !== state.favorites.length;
  if (changed) {
    state.favorites = filtered;
    saveFavorites();
  }
  return changed;
}

async function loadContact() {
  if (!state.overview) return;
  const sequence = ++contactSequence;
  if (state.contact.qrUrl) {
    try { URL.revokeObjectURL(state.contact.qrUrl); } catch { /* ignore */ }
  }
  state.contact.qrUrl = '';
  state.contact.qrMediaId = '';
  state.contact.loading = true;
  state.contact.error = '';
  if (state.tab === 'contact' && !state.detail) paint();
  const token = readToken();
  let response;
  try {
    response = await api('/contact', { token: token || undefined });
  } catch (error) {
    if (sequence !== contactSequence) return;
    state.contact.loading = false;
    state.contact.error = error?.message || '联系方式加载失败，请重试。';
    if (state.tab === 'contact' && !state.detail) paint();
    return;
  }
  if (sequence !== contactSequence) return;
  state.contact.loading = false;
  state.contact.error = '';
  if (response?.locked) {
    if (token) clearToken();
    state.contact.token = '';
    state.contact.locked = true;
    state.contact.contact = null;
    state.contact.questionnaire = response.questionnaire && typeof response.questionnaire === 'object'
      ? response.questionnaire
      : (state.overview.questionnaire || { enabled: true, fields: [] });
  } else {
    state.contact.token = token;
    state.contact.locked = false;
    state.contact.contact = response?.contact || {};
    state.contact.questionnaire = null;
    if (state.favorites.length) {
      try { await reconcileFavorites(); } catch { /* keep favorites on transient failure */ }
    }
    if (sequence !== contactSequence) return;
  }
  if (state.tab === 'contact' && !state.detail) paint();
  if (!state.contact.locked) {
    const qrId = state.contact.contact?.qrMediaId || '';
    if (qrId) await loadQrMedia(qrId, state.contact.token, sequence);
  }
}

function removeFavorite(productId) {
  if (typeof productId !== 'string') return;
  if (!state.favorites.includes(productId)) return;
  state.favorites = state.favorites.filter(id => id !== productId);
  saveFavorites();
  toast('已取消收藏');
  if (state.tab === 'contact' && !state.detail) paint();
}

async function copyFavorites() {
  const items = sortedFavorites();
  if (!items.length) return;
  const value = items.map((item, index) => `${index + 1}. ${item.sku || item.name}`).join('\n');
  const ok = await copyText(value);
  toast(ok ? '已复制全部款号' : value);
}

async function copyWechat() {
  const wechatId = state.contact.contact?.wechatId;
  if (!wechatId) return;
  const ok = await copyText(wechatId);
  toast(ok ? '已复制微信号' : '微信号：' + wechatId);
}

async function copyPhone() {
  const phone = String(state.contact.contact?.phone || '').replace(/[^\d+]/g, '');
  if (!phone) return;
  const ok = await copyText(phone);
  toast(ok ? '已复制电话号码' : phone);
}

function updateGalleryDots(gallery) {
  const width = gallery.clientWidth;
  if (!width) return;
  const count = gallery.children.length;
  if (!count) return;
  const index = Math.max(0, Math.min(count - 1, Math.round(gallery.scrollLeft / width)));
  const wrap = gallery.closest('.gallery-wrap');
  wrap?.querySelectorAll('[data-dot]').forEach((dot, dotIndex) => {
    dot.setAttribute('aria-pressed', String(dotIndex === index));
  });
}

function scrollGallery(index) {
  const gallery = viewRoot?.querySelector('[data-gallery]');
  if (!gallery) return;
  const width = gallery.clientWidth;
  const dots = gallery.closest('.gallery-wrap')?.querySelectorAll('[data-dot]') || [];
  dots.forEach((dot, dotIndex) => dot.setAttribute('aria-pressed', String(dotIndex === index)));
  gallery.scrollTo({ left: width * index, behavior: 'auto' });
}

async function posterAddress(run) {
  try {
    const token = readToken();
    const response = await api('/contact', { token: token || undefined });
    if (run !== posterSequence) return '';
    return response?.locked === false ? String(response?.contact?.address || '').trim() : '';
  } catch {
    return '';
  }
}

async function openPoster() {
  if (!state.overview || state.posterBusy) return;
  const run = ++posterSequence;
  state.posterBusy = true;
  state.posterReturnFocus = null;
  posterRoot.innerHTML = view.posterLoading();
  syncModalState();
  try {
    const addressLookup = posterAddress(run);
    const defaultTagId = state.tags[0]?.id ?? null;
    let products = state.productsByTag.get(defaultTagId)?.items;
    if (!products && state.tags.length) {
      try {
        const result = await fetchAllProducts(defaultTagId);
        state.productsByTag.set(result.tagId ?? defaultTagId, result);
        products = result.items;
      } catch { products = []; }
    }
    if (!products) products = state.productsByTag.get(state.tagId)?.items || [];
    const address = await addressLookup;
    if (run !== posterSequence) return;
    const style = ['minimal', 'gallery', 'single'].includes(state.overview.posterStyle)
      ? state.overview.posterStyle : 'minimal';
    const url = location.origin + '/c/' + slug;
    const dataUrl = await buildVisitorPoster({ style, slug, url, overview: state.overview, products, address });
    if (run !== posterSequence) return;
    posterRoot.innerHTML = view.posterResult({ dataUrl, style, brandName: brandName() });
    syncModalState();
    posterRoot.querySelector('[data-action="close-poster"]')?.focus({ preventScroll: true });
  } catch (error) {
    if (run !== posterSequence) return;
    posterRoot.innerHTML = view.posterError(error?.message || '海报生成失败，请重试。');
    syncModalState();
    posterRoot.querySelector('[data-action="close-poster"]')?.focus({ preventScroll: true });
  } finally {
    if (run === posterSequence) state.posterBusy = false;
  }
}

function closePoster({ restoreFocus = true } = {}) {
  if (!posterRoot?.firstChild) return;
  posterSequence++;
  state.posterBusy = false;
  posterRoot.innerHTML = '';
  syncModalState();
  if (restoreFocus) {
    const target = state.posterReturnFocus;
    if (target && target.isConnected) target.focus({ preventScroll: true });
  }
  state.posterReturnFocus = null;
}

async function handleViewAction(action, element) {
  switch (action) {
    case 'retry-load': return loadInitial();
    case 'select-tag': return selectTag(element.dataset.tagId);
    case 'retry-products': return retryProducts();
    case 'open-category': return openCategory();
    case 'open-product': return openProduct(element.dataset.productId);
    case 'open-featured': return openFeatured(Number(element.dataset.index));
    case 'close-detail': return closeDetail();
    case 'gallery-dot': return scrollGallery(Number(element.dataset.dot));
    case 'scroll-slide': {
      const wrapper = element.closest('[data-autoplay]');
      if (wrapper) { carouselPauseUntil.set(wrapper, Date.now() + 4500); scrollHomeCarousel(wrapper, Number(element.dataset.slide)); }
      return;
    }
    case 'open-lightbox': return openLightbox(Number(element.dataset.index), element);
    case 'favorite': return toggleDetailFavorite();
    case 'share': return shareCurrent();
    case 'view-contact':
    case 'go-contact': return switchTab('contact');
    case 'open-questionnaire': return openQuestionnaire(element);
    case 'retry-contact': return loadContact();
    case 'copy-wechat': return copyWechat();
    case 'copy-phone': return copyPhone();
    case 'share-card': return shareContent(brandName(), location.href);
    case 'open-favorite': return openProduct(element.dataset.productId, { from: 'contact' });
    case 'remove-favorite': return removeFavorite(element.dataset.productId);
    case 'copy-favorites': return copyFavorites();
    default: return undefined;
  }
}

attachHorizontalDrag(viewRoot);

// Soft settle only when scrolling stops within a narrow band of the hero/first-section boundary.
let heroSnapTimer = null;
let heroSnapBusyUntil = 0;
function settleHeroBoundary() {
  if (!viewRoot || state.tab !== 'home' || state.detail || state.loading || state.error) return;
  const hero = viewRoot.querySelector('.home-view > .hero');
  const next = hero?.nextElementSibling;
  if (!hero || !next) return;
  const scrollY = window.scrollY;
  const boundary = next.getBoundingClientRect().top + scrollY;
  const distance = Math.abs(scrollY - boundary);
  if (distance <= 1 || distance > Math.min(56, window.innerHeight * 0.1)) return;
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  heroSnapBusyUntil = Date.now() + 700;
  if (typeof window.scrollTo === 'function') window.scrollTo({ top: boundary, behavior: reduce ? 'auto' : 'smooth' });
  else document.documentElement.scrollTop = boundary;
}
window.addEventListener('scroll', () => {
  if (Date.now() < heroSnapBusyUntil) return;
  clearTimeout(heroSnapTimer);
  heroSnapTimer = setTimeout(settleHeroBoundary, 140);
}, { passive: true });

viewRoot?.addEventListener('error', event => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.classList.contains('contact-qr')) return;
  if (state.contact.qrUrl) {
    try { URL.revokeObjectURL(state.contact.qrUrl); } catch { /* ignore */ }
  }
  state.contact.qrUrl = '';
  image.closest?.('.contact-card')?.classList.remove('has-qr');
  image.remove();
}, true);

viewRoot?.addEventListener('click', event => {
  const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
  if (!target || !viewRoot.contains(target)) return;
  const action = target.dataset.action;
  if (action === 'call-phone') return; // Native tel: navigation.
  handleViewAction(action, target);
});

viewRoot?.addEventListener('scroll', event => {
  const gallery = event.target;
  if (!(gallery instanceof Element)) return;
  if (gallery.matches?.('[data-gallery]')) updateGalleryDots(gallery);
  const track = gallery.closest?.('.hero-strip, .featured-strip, .factory-strip, .category-strip');
  if (track) {
    const wrapper = track.closest('[data-autoplay]');
    if (wrapper) syncHomeCarousel(wrapper);
  }
}, true);

const pauseHomeCarousel = (event, start) => {
  const wrapper = event.target instanceof Element ? event.target.closest('[data-autoplay="4000"]') : null;
  if (!wrapper) return;
  if (start) carouselPauseUntil.set(wrapper, Infinity);
  else if (carouselPauseUntil.get(wrapper) === Infinity) carouselPauseUntil.set(wrapper, Date.now() + 4500);
};
for (const [name, start] of [['pointerdown', true], ['touchstart', true], ['pointerup', false], ['pointercancel', false], ['touchend', false], ['touchcancel', false]]) {
  viewRoot?.addEventListener(name, event => pauseHomeCarousel(event, start), { capture: true, passive: true });
}

tabsNav?.addEventListener('click', event => {
  const button = event.target instanceof Element ? event.target.closest('[data-tab]') : null;
  if (!button) return;
  switchTab(button.dataset.tab);
});

dialogRoot?.addEventListener('click', event => {
  const actionElement = event.target instanceof Element ? event.target.closest('[data-action]') : null;
  if (actionElement) {
    const action = actionElement.dataset.action;
    if (action === 'close-questionnaire' || action === 'close-lightbox') {
      event.preventDefault();
      closeDialog();
      return;
    }
  }
  if (event.target instanceof Element && event.target.matches('[data-mask]')) closeDialog();
});

dialogRoot?.addEventListener('submit', event => {
  if (!(event.target instanceof HTMLFormElement) || !event.target.classList.contains('questionnaire')) return;
  event.preventDefault();
  submitQuestionnaire(event.target);
});

posterRoot?.addEventListener('click', event => {
  const actionElement = event.target instanceof Element ? event.target.closest('[data-action]') : null;
  if (actionElement?.dataset.action === 'close-poster') {
    event.preventDefault();
    closePoster();
    return;
  }
  if (event.target instanceof Element && event.target.matches('[data-mask]')) closePoster();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (posterRoot?.firstChild) { event.preventDefault(); closePoster(); return; }
    if (dialogRoot?.firstChild) { event.preventDefault(); closeDialog(); return; }
    return;
  }
  if (event.key !== 'Tab') return;
  const container = posterRoot?.querySelector('[role="dialog"]') || dialogRoot?.querySelector('[role="dialog"]');
  if (!container) return;
  const focusable = [...container.querySelectorAll('button:not(:disabled), a[href], textarea:not(:disabled), input:not(:disabled), [tabindex="0"]')]
    .filter(element => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !container.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !container.contains(active))) {
    event.preventDefault();
    first.focus();
  }
});

loadInitial();

setInterval(tickCarousels, 800);
