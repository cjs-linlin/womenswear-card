// SPIKE ONLY: public visitor H5. Reuses the merchant visitor preview renderer
// and CSS, adds three tabs, questionnaire unlock and a canvas poster with QR.
import { createVisitorView, esc, icon } from '/c/visitor-view.js';
import { qrSvg } from '/admin/qr-code.js';

const slugMatch = /^\/c\/([A-Za-z0-9_-]{8,32})\/?$/.exec(location.pathname);
const slug = slugMatch?.[1] || '';
const main = document.getElementById('vh-main');
const titleElement = document.getElementById('vh-title');
const dialogRoot = document.getElementById('vh-dialog-root');
const posterRoot = document.getElementById('vh-poster-root');
const toastElement = document.getElementById('vh-toast');
const PURPOSES = ['了解资料', '交流沟通', '分享建议', '其他'];
const TOKEN_KEY = 'visitor-h5-unlock:' + slug;
const FAVORITES_KEY = 'visitor-h5-favorites:' + slug;
const publicMediaUrl = id => '/api/visitor/cards/' + encodeURIComponent(slug) + '/media/' + encodeURIComponent(id);
const view = createVisitorView({ mediaUrl: publicMediaUrl, variant: 'h5' });

const state = {
  tab: 'home', category: '', detail: null, products: [], categories: [], overview: null,
  contact: null, unlocked: false, token: '', loading: true, error: '', listScroll: 0, purpose: '',
  favorites: [],
};
let dialogElement = null;
let toastTimer = null;

function readToken() { try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } }
function saveToken(value) { try { sessionStorage.setItem(TOKEN_KEY, value); } catch {} }
function clearToken() { try { sessionStorage.removeItem(TOKEN_KEY); } catch {} }
function readFavorites() { try { const value = JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]'); return Array.isArray(value) ? value.filter(id => typeof id === 'string') : []; } catch { return []; } }
function saveFavorites() { try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(state.favorites)); } catch {} }

async function copyText(value) {
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
    else {
      const input = document.createElement('textarea');
      input.value = value; input.setAttribute('readonly', ''); input.style.position = 'fixed'; input.style.opacity = '0';
      document.body.append(input); input.select();
      if (!document.execCommand('copy')) throw new Error('copy unavailable');
      input.remove();
    }
    return true;
  } catch { return false; }
}

function toast(message) {
  toastElement.textContent = message;
  toastElement.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastElement.hidden = true; }, 2400);
}

async function api(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  let response;
  try {
    response = await fetch('/api/visitor/cards/' + encodeURIComponent(slug) + path, {
      method, headers, credentials: 'omit', cache: 'no-store',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch { throw new Error('网络连接失败，请检查网络后重试。'); }
  let value = null;
  if (response.status !== 204) { try { value = await response.json(); } catch {} }
  if (!response.ok) {
    const error = new Error(value?.error?.message || '操作失败，请重试。');
    error.status = response.status; error.code = value?.error?.code || '';
    throw error;
  }
  return value;
}

async function loadAllProducts() {
  const items = [], ids = new Set();
  let page = 1, total = Infinity;
  while (items.length < total) {
    const value = await api('/products?' + new URLSearchParams({ page: String(page), limit: '100' }));
    if (!Array.isArray(value.items) || !Number.isSafeInteger(value.total) || value.total < 0) throw new Error('款式读取异常，请重试。');
    total = value.total;
    if (!value.items.length && items.length < total) throw new Error('款式资料已变化，请重新打开。');
    let added = 0;
    for (const item of value.items) if (!ids.has(item.id)) { ids.add(item.id); items.push(item); added++; }
    if (!added && items.length < total) throw new Error('款式资料已变化，请重新打开。');
    page++;
  }
  return items;
}

async function load() {
  state.loading = true; state.error = ''; state.detail = null; renderTabs(); renderMain();
  try {
    const [overview, products] = await Promise.all([api('/overview'), loadAllProducts()]);
    state.overview = overview;
    state.categories = overview.categories?.items || [];
    state.products = products;
    state.favorites = readFavorites().filter(id => products.some(item => item.id === id));
    updateTitle();
    state.token = readToken();
    if (state.token) {
      try {
        state.contact = await api('/contact', { token: state.token });
        state.unlocked = true;
      } catch (error) {
        if (error.status === 401 || error.status === 403) { clearToken(); state.token = ''; }
      }
    }
  } catch (error) {
    state.error = error.message || '加载失败，请重试。';
  }
  state.loading = false;
  renderMain();
}

function lockedHtml() {
  const hero = state.overview.home.home.modules.hero;
  return `<div class="vp-contact-page"><section class="vp-contact-card vh-locked-card"><header><h2>${esc(hero.name)}</h2>${hero.englishName ? `<p>${esc(hero.englishName)}</p>` : ''}</header><div class="vh-lock-copy"><span class="vh-lock-badge"><img class="icon" src="/m/assets/lock.svg" alt="">联系方式已保护</span><p>填写问卷后即可查看联系人、电话与微信号。</p></div><div class="vp-contact-actions"><button type="button" data-vh-unlock>填写问卷查看联系方式</button></div></section></div>`;
}

function updateTitle() {
  const heroName = state.overview?.home?.home?.modules?.hero?.name || '名片';
  const label = state.tab === 'products' ? '款式' : state.tab === 'contact' ? '联系' : heroName;
  titleElement.textContent = label;
  document.title = label;
}

function renderTabs() {
  document.querySelectorAll('[data-vh-tab]').forEach(button => {
    if (button.dataset.vhTab === state.tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  updateTitle();
}

function favoritesHtml() {
  const items = state.favorites.map(id => state.products.find(item => item.id === id)).filter(Boolean);
  return `<section class="vh-favorites" aria-label="已收藏款式清单"><header><h2>已收藏款式清单</h2>${items.length ? '<button type="button" data-vh-copy-favorites>一键复制清单</button>' : ''}</header>${items.length ? `<ul>${items.map(item => `<li>${item.mediaIds?.[0] ? `<img src="${publicMediaUrl(item.mediaIds[0])}" alt="${esc(item.name)}" loading="lazy">` : ''}<button type="button" data-vp-product="${esc(item.id)}">${esc(item.name)}</button></li>`).join('')}</ul>` : '<p class="vh-favorites-empty">暂无收藏，在款式详情中点击收藏。</p>'}</section>`;
}

function detailActionsHtml() {
  const favorited = state.favorites.includes(state.detail?.id);
  return `<div class="vh-detail-actions"><button type="button" data-vh-favorite aria-pressed="${favorited}">${icon('heart')}<span>${favorited ? '已收藏' : '收藏'}</span></button><button type="button" data-vp-passive="转发好友">${icon('send')}转发好友</button><button type="button" class="vh-detail-primary" data-vh-open-contact>${icon('phone')}查看联系方式</button></div>`;
}

function renderMain({ focusSelector = '', scrollTop = null } = {}) {
  const previousScroll = scrollTop === null ? main.scrollTop : scrollTop;
  let html;
  if (state.loading) html = '<div class="vp-status" role="status"><span class="spinner"></span>正在加载</div>';
  else if (state.error) html = `<div class="vp-status"><p role="alert">${esc(state.error)}</p><button type="button" class="vp-outline" data-vh-retry>重试</button></div>`;
  else if (state.detail) {
    const category = state.categories.find(item => item.id === state.detail.categoryId);
    html = view.detail({ item: state.detail, assets: state.overview.home.assets, categoryName: category?.name || '' }) + detailActionsHtml();
  }
  else if (state.tab === 'home') html = view.home(state.overview.home);
  else if (state.tab === 'products') html = view.products({ products: state.products, categories: state.categories, category: state.category });
  else html = (state.unlocked && state.contact ? view.contact({ contact: state.contact, hero: state.overview.home.home.modules.hero }) : lockedHtml()) + favoritesHtml();
  main.innerHTML = html;
  main.scrollTop = previousScroll;
  const focusTarget = focusSelector ? main.querySelector(focusSelector) : null;
  if (focusTarget) focusTarget.focus({ preventScroll: true });
}

function switchTab(tab) {
  if (!['home', 'products', 'contact'].includes(tab)) return;
  state.tab = tab; state.detail = null;
  renderTabs();
  renderMain({ scrollTop: 0 });
}

async function handlePassive(action) {
  if (action === '拨打电话' && state.contact?.phone) { location.href = 'tel:' + state.contact.phone.replace(/[^\d+]/g, ''); return; }
  if (action === '复制微信号' && state.contact?.wechatId) {
    const value = state.contact.wechatId;
    toast(await copyText(value) ? '已复制微信号' : '微信号：' + value);
    return;
  }
  if (action === '转发好友' || action === '转发名片') {
    const url = location.href;
    if (navigator.share) {
      try { await navigator.share({ title: document.title, url }); return; }
      catch (error) { if (error?.name === 'AbortError') return; }
    }
    toast(await copyText(url) ? '链接已复制，可发送给好友' : url);
  }
}

async function copyFavorites() {
  const items = state.favorites.map(id => state.products.find(item => item.id === id)).filter(Boolean);
  if (!items.length) return;
  const text = '已收藏款式清单\n' + items.map((item, index) => `${index + 1}. ${item.name}`).join('\n');
  toast(await copyText(text) ? '已复制收藏清单' : text);
}

main.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const data = button.dataset;
  if (data.vhRetry !== undefined) { load(); return; }
  if (data.vhUnlock !== undefined) { openQuestionnaire(); return; }
  if (data.vpAllProducts !== undefined) { switchTab('products'); return; }
  if (data.vhOpenContact !== undefined) { switchTab('contact'); return; }
  if (data.vhCopyFavorites !== undefined) { copyFavorites(); return; }
  if (data.vhFavorite !== undefined) {
    const id = state.detail?.id;
    if (!id || !state.products.some(item => item.id === id)) return;
    const index = state.favorites.indexOf(id);
    if (index >= 0) { state.favorites.splice(index, 1); toast('已取消收藏'); }
    else { state.favorites.push(id); toast('已收藏'); }
    saveFavorites();
    renderMain({ focusSelector: '[data-vh-favorite]' });
    return;
  }
  if (data.vpContact !== undefined) { switchTab('contact'); return; }
  if (data.vpCategory !== undefined) {
    state.category = data.vpCategory;
    renderMain({ focusSelector: `[data-vp-category="${CSS.escape(state.category)}"]` });
    return;
  }
  if (data.vpProduct) {
    state.listScroll = main.scrollTop;
    state.detail = state.products.find(item => item.id === data.vpProduct) || null;
    renderMain({ scrollTop: 0, focusSelector: '[data-vp-back]' });
    return;
  }
  if (data.vpItem !== undefined) {
    state.listScroll = main.scrollTop;
    const moduleItem = state.overview.home.home.modules[data.vpKey]?.items?.[Number(data.vpItem)] || null;
    const product = data.vpKey === 'featured' && moduleItem ? state.products.find(item => item.name === moduleItem.title) : null;
    state.detail = product || moduleItem;
    renderMain({ scrollTop: 0, focusSelector: '[data-vp-back]' });
    return;
  }
  if (data.vpBack !== undefined) {
    state.detail = null;
    renderMain({ scrollTop: state.listScroll || 0 });
    main.focus({ preventScroll: true });
    return;
  }
  if (data.vpSlide !== undefined) {
    const gallery = button.closest('.vp-gallery-wrap')?.querySelector('.vp-gallery');
    gallery?.scrollTo({ left: Number(data.vpSlide) * gallery.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    return;
  }
  if (data.vpPassive !== undefined) handlePassive(data.vpPassive);
});

document.querySelectorAll('[data-vh-tab]').forEach(button => button.addEventListener('click', () => switchTab(button.dataset.vhTab)));

function showFormError(form, message) {
  let element = form.querySelector('.form-error');
  if (!element) { element = document.createElement('p'); element.className = 'form-error'; element.setAttribute('role', 'alert'); form.querySelector('.dialog-body').append(element); }
  element.textContent = message;
}

function closeQuestionnaire({ restoreFocus = true } = {}) {
  dialogRoot.innerHTML = ''; dialogElement = null;
  if (restoreFocus) (main.querySelector('[data-vh-unlock]') || main.querySelector('.vh-tab[aria-current=page]'))?.focus({ preventScroll: true });
}

function openQuestionnaire() {
  if (dialogElement) return;
  state.purpose = '';
  dialogRoot.innerHTML = `<div class="dialog-mask vh-mask" data-vh-dialog-mask><form class="dialog vh-questionnaire" role="dialog" aria-modal="true" aria-labelledby="vh-q-title" novalidate><div class="dialog-head"><h2 id="vh-q-title">查看联系方式</h2><button type="button" class="btn btn-icon btn-quiet" data-vh-close-dialog aria-label="关闭">${icon('x')}</button></div><div class="dialog-body"><p>提交后即可查看联系方式。</p><div class="field"><span class="field-label" id="vh-purpose-label">来访目的 <span aria-hidden="true">*</span></span><div class="vh-options" role="group" aria-labelledby="vh-purpose-label">${PURPOSES.map(option => `<button type="button" class="vh-option" data-vh-purpose="${option}" aria-pressed="false">${option}</button>`).join('')}</div></div><label class="field"><span class="field-label">留言内容 <span aria-hidden="true">*</span></span><textarea name="message" maxlength="1000" required placeholder="想了解什么？"></textarea></label><label class="field"><span class="field-label">补充信息</span><input name="extra" maxlength="1000" placeholder="选填"></label><label class="field"><span class="field-label">联系方式</span><input name="contact" maxlength="200" placeholder="选填，便于商家回复"></label></div><div class="dialog-foot"><button type="submit" class="btn btn-primary">提交并查看</button></div></form></div>`;
  dialogElement = dialogRoot.querySelector('.vh-questionnaire');
  const form = dialogElement;
  form.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) { if (event.target.matches('[data-vh-dialog-mask]')) closeQuestionnaire(); return; }
    if (target.hasAttribute('data-vh-close-dialog')) { closeQuestionnaire(); return; }
    if (target.dataset.vhPurpose) {
      state.purpose = target.dataset.vhPurpose;
      form.querySelectorAll('[data-vh-purpose]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.vhPurpose === state.purpose)));
    }
  });
  form.addEventListener('submit', event => { event.preventDefault(); submitQuestionnaire(form); });
  form.querySelector('[data-vh-close-dialog]')?.focus();
}

async function submitQuestionnaire(form) {
  if (form.dataset.submitting === '1') return;
  const message = form.elements.message.value.trim();
  const extra = form.elements.extra.value.trim();
  const contact = form.elements.contact.value.trim();
  if (!state.purpose) return showFormError(form, '请选择来访目的。');
  if (!message) return showFormError(form, '请填写留言内容。');
  const button = form.querySelector('[type=submit]');
  form.dataset.submitting = '1'; button.disabled = true; button.textContent = '正在提交…';
  try {
    const result = await api('/contact-unlock', { method: 'POST', body: { purpose: state.purpose, message, extra, contact } });
    state.contact = result.contact; state.unlocked = true; state.token = result.unlockToken; saveToken(result.unlockToken);
    closeQuestionnaire({ restoreFocus: false });
    renderMain();
    toast('已解锁联系方式');
  } catch (error) {
    showFormError(form, error.message || '提交失败，请稍后重试。');
    form.dataset.submitting = ''; button.disabled = false; button.textContent = '提交并查看';
  }
}

function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片加载失败'));
    image.src = source;
  });
}

function fitText(context, value, maxWidth) {
  let text = String(value || '');
  if (context.measureText(text).width <= maxWidth) return text;
  while (text.length > 1 && context.measureText(text + '…').width > maxWidth) text = text.slice(0, -1);
  return text + '…';
}

async function buildPoster({ hero, mediaId, url }) {
  const width = 750, height = 1200, coverHeight = 900;
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('当前设备不支持生成海报。');
  const gradient = context.createLinearGradient(0, 0, 0, coverHeight);
  gradient.addColorStop(0, '#2c313a'); gradient.addColorStop(1, '#18181b');
  context.fillStyle = gradient; context.fillRect(0, 0, width, coverHeight);
  if (mediaId) {
    try {
      const image = await loadImage(publicMediaUrl(mediaId));
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        const scale = Math.max(width / image.naturalWidth, coverHeight / image.naturalHeight);
        const drawWidth = image.naturalWidth * scale, drawHeight = image.naturalHeight * scale;
        context.drawImage(image, (width - drawWidth) / 2, (coverHeight - drawHeight) / 2, drawWidth, drawHeight);
      }
    } catch {}
  }
  context.fillStyle = '#ffffff'; context.fillRect(0, coverHeight, width, height - coverHeight);
  const qrSize = 190, qrX = width - 48 - qrSize, qrY = 942;
  const svg = qrSvg(url).replace('<svg ', `<svg width="${qrSize}" height="${qrSize}" `);
  const qrImage = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
  context.imageSmoothingEnabled = false;
  context.drawImage(qrImage, qrX, qrY, qrSize, qrSize);
  context.textAlign = 'left'; context.textBaseline = 'alphabetic';
  const textWidth = qrX - 48 - 24;
  context.fillStyle = '#18181b';
  context.font = '500 44px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
  context.fillText(fitText(context, hero.name || '名片', textWidth), 48, 990);
  let baseline = 1032;
  if (hero.englishName) {
    context.fillStyle = '#71717a'; context.font = '400 18px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    context.fillText(fitText(context, hero.englishName, textWidth), 49, baseline);
    baseline += 40;
  }
  if (hero.slogan) {
    context.fillStyle = '#52525b'; context.font = '400 22px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    context.fillText(fitText(context, hero.slogan, textWidth), 48, baseline);
  }
  context.fillStyle = '#71717a'; context.font = '400 18px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
  context.textAlign = 'center';
  context.fillText('扫码查看名片', qrX + qrSize / 2, 1168);
  context.textAlign = 'left';
  return canvas.toDataURL('image/png');
}

async function openPoster() {
  if (!state.overview || posterRoot.firstChild) return;
  posterRoot.innerHTML = '<div class="dialog-mask vh-mask vh-poster-mask"><div class="vh-poster-loading" role="status"><span class="spinner"></span>正在生成海报</div></div>';
  try {
    const hero = state.overview.home.home.modules.hero;
    const dataUrl = await buildPoster({ hero, mediaId: hero.mediaIds?.[0], url: location.origin + '/c/' + slug });
    posterRoot.innerHTML = `<div class="dialog-mask vh-mask vh-poster-mask" data-vh-poster-mask><section class="vh-poster-panel" role="dialog" aria-modal="true" aria-labelledby="vh-poster-title"><h2 id="vh-poster-title" class="vh-poster-title">名片海报</h2><img class="vh-poster-image" alt="名片海报：${esc(hero.name || '名片')}" src="${dataUrl}"><p class="vh-poster-tip">长按图片保存到相册</p><div class="vh-poster-actions"><button type="button" class="btn" data-vh-close-poster>关闭</button><a class="btn btn-primary" download="card-poster.png" href="${dataUrl}">下载图片</a></div></section></div>`;
    posterRoot.querySelector('[data-vh-close-poster]')?.focus();
  } catch (error) {
    posterRoot.innerHTML = `<div class="dialog-mask vh-mask vh-poster-mask" data-vh-poster-mask><div class="vh-poster-panel"><p class="form-error" role="alert">${esc(error.message || '海报生成失败，请重试。')}</p><div class="vh-poster-actions"><button type="button" class="btn btn-primary" data-vh-close-poster>关闭</button></div></div></div>`;
    posterRoot.querySelector('[data-vh-close-poster]')?.focus();
  }
}

function closePoster() {
  posterRoot.innerHTML = '';
  document.querySelector('[data-vh-poster]')?.focus({ preventScroll: true });
}

posterRoot.addEventListener('click', event => {
  if (event.target.closest('[data-vh-close-poster]')) { closePoster(); return; }
  if (event.target.matches('[data-vh-poster-mask]')) closePoster();
});
document.querySelector('[data-vh-poster]')?.addEventListener('click', openPoster);

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (posterRoot.firstChild) { event.preventDefault(); closePoster(); return; }
    if (dialogElement) { event.preventDefault(); closeQuestionnaire(); return; }
  }
  if (event.key === 'Tab' && (dialogElement || posterRoot.firstChild)) {
    const container = dialogElement || posterRoot.querySelector('[role=dialog]');
    if (!container) return;
    const focusable = [...container.querySelectorAll('button:not(:disabled),a[href],input,textarea,select,[tabindex="0"]')];
    if (!focusable.length) return;
    const first = focusable[0], last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});

if (!slug) {
  main.innerHTML = '<div class="vp-status"><p role="alert">名片链接无效。</p></div>';
  state.loading = false;
} else {
  load();
}
