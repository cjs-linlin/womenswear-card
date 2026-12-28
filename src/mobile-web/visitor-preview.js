import { MobileApi, mediaUrl } from './mobile-api.js';
import { videoPlayerHtml, bindMagVideos } from './mag-video.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
const icon = name => `<img class="icon" src="/admin/assets/lucide/${esc(name)}.svg" alt="" aria-hidden="true" decoding="async">`;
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
const keys = ['hero','business','categories','featured','factory','cooperation'];
const headings = { business:['主营业务','OUR BUSINESS'], categories:['生产品类','PRODUCT CATEGORIES'], featured:['主打款式','FEATURED STYLES'], cooperation:['合作须知','COOPERATION'] };
const businessIcons = new Set(['scissors','shirt','factory','boxes','truck','package','ruler','gem','warehouse','shopping-bag','palette','pen-tool','swatch-book','tags','pencil-ruler','badge-check','handshake','heart','sparkles']);
const empty = message => `<p class="vp-empty" role="status">${esc(message)}</p>`;
const sectionHeading = (key, module) => `<div class="vp-section-heading"><h2>${esc(module.title || headings[key][0])}</h2><p>${esc(module.englishTitle || headings[key][1])}</p></div>`;
export const PREVIEW_TRACKS = '.vp-featured-strip, .vp-category-strip, .vp-gallery, .vp-filters';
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

// Desktop-only drag-to-scroll and horizontal wheel support; touch stays with the browser (overflow-x + touch-action).
export function attachHorizontalDrag(root, selector = PREVIEW_TRACKS) {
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

// Read every public-facing (non-archived) item; editor pagination/filter is intentionally independent.
export async function readPreviewProducts(request) {
  const items = [], ids = new Set();
  let page = 1, total = Infinity;
  while (items.length < total) {
    const value = await request('/products?' + new URLSearchParams({ archived:'0', page:String(page), limit:'100' }));
    if (!Array.isArray(value.items) || !Number.isSafeInteger(value.total) || value.total < 0) throw new Error('款式读取异常，请重试。');
    total = value.total;
    if (!value.items.length && items.length < total) throw new Error('款式资料已变化，请重新预览。');
    let added = 0;
    for (const item of value.items) if (!ids.has(item.id)) { ids.add(item.id); items.push(item); added++; }
    if (!added && items.length < total) throw new Error('款式资料已变化，请重新预览。');
    page++;
  }
  return items.filter(item => !item.archived);
}

export function previewHomeModules(value) {
  const home = value?.home || {};
  const order = [...new Set([...(home.moduleOrder || []), ...keys])].filter(key => keys.includes(key));
  return order.map(key => ({ ...home.modules?.[key], key, enabled:key === 'hero' || home.modules?.[key]?.enabled === true }));
}

export class VisitorPreview {
  constructor({ app, onUnauthorized, toast, getIdentity }) {
    this.app = app; this.toast = toast; this.getIdentity = getIdentity;
    this.api = new MobileApi(onUnauthorized); this.sequence = 0;
    this.root = document.createElement('div'); this.root.id = 'visitor-preview-root'; document.body.append(this.root);
    attachHorizontalDrag(this.root);
    bindMagVideos(this.root);
    this.carouselState = new WeakMap(); this.carouselPauseUntil = new WeakMap(); this.carouselInterval = null; this.favorites = new Set();
    this.root.addEventListener('click', event => this.click(event));
    this.root.addEventListener('error', event => {
      const image = event.target;
      if (image?.classList?.contains('vp-qr')) { image.hidden = true; image.removeAttribute('src'); }
    }, true);
    this.root.addEventListener('scroll', event => {
      if (event.target?.classList?.contains('vp-scroll')) { this.scheduleHeroSnap(); return; }
      const track = event.target?.closest?.('.vp-gallery, .vp-featured-strip, .vp-category-strip');
      if (!track) return;
      const wrapper = track.closest('[data-autoplay], .vp-gallery-wrap');
      if (wrapper) this.syncCarousel(wrapper);
    }, true);
    const pause = (event, start) => {
      const wrapper = event.target?.closest?.('[data-autoplay="4000"]');
      if (!wrapper) return;
      if (start) this.carouselPauseUntil.set(wrapper, Infinity);
      else if (this.carouselPauseUntil.get(wrapper) === Infinity) this.carouselPauseUntil.set(wrapper, Date.now() + 4500);
    };
    for (const [name, start] of [['pointerdown', true], ['touchstart', true], ['pointerup', false], ['pointercancel', false], ['touchend', false], ['touchcancel', false]]) {
      this.root.addEventListener(name, event => pause(event, start), { capture: true, passive: true });
    }
    this.root.addEventListener('error', event => {
      const source = event.target?.currentSrc || event.target?.src || '';
      if (!this.opened || this.mediaChecking || !source.startsWith(location.origin + '/api/mobile/media/')) return;
      const sequence = this.sequence; this.mediaChecking = true;
      this.api.request('/auth/session').catch(() => {}).finally(() => { if (sequence === this.sequence) this.mediaChecking = false; });
    }, true);
    document.addEventListener('keydown', event => {
      if (!this.opened) return;
      if (event.key === 'Escape') { event.preventDefault(); this.close(); }
      if (event.key === 'Tab') {
        const buttons = [...this.root.querySelectorAll('button:not(:disabled),[tabindex="0"]')];
        const first = buttons[0], last = buttons.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    });
  }
  scheduleHeroSnap() {
    if (!this.opened || this.screen !== 'home' || this.detail || this.error || !this.data) return;
    if (Date.now() < (this.heroSnapBusyUntil || 0)) return;
    clearTimeout(this.heroSnapTimer);
    this.heroSnapTimer = setTimeout(() => this.settleHeroSnap(), 140);
  }
  settleHeroSnap() {
    if (!this.opened || this.screen !== 'home' || this.detail || this.error || !this.data) return;
    const scroll = this.root.querySelector('.vp-scroll');
    const hero = scroll?.querySelector('.vp-hero');
    const next = hero?.nextElementSibling;
    if (!scroll || !hero || !next) return;
    const boundary = next.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop;
    const distance = Math.abs(scroll.scrollTop - boundary);
    if (distance <= 1 || distance > Math.min(56, scroll.clientHeight * 0.1)) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.heroSnapBusyUntil = Date.now() + 700;
    if (typeof scroll.scrollTo === 'function') scroll.scrollTo({ top: boundary, behavior: reduce ? 'auto' : 'smooth' });
    else scroll.scrollTop = boundary;
  }
  close({ restoreFocus = true } = {}) {
    this.sequence++; this.api.reset(); this.opened = false; this.mediaChecking = false;
    clearTimeout(this.heroSnapTimer); this.heroSnapTimer = null; this.heroSnapBusyUntil = 0;
    if (this.carouselInterval) { clearInterval(this.carouselInterval); this.carouselInterval = null; }
    if (this.feedbackActive) { const toast = document.querySelector('#toast'); if (toast) toast.hidden = true; this.feedbackActive = false; }
    this.root.innerHTML = ''; this.app.inert = false;
    document.body.style.overflow = this.previousOverflow || ''; document.documentElement.style.overflow = this.previousHtmlOverflow || '';
    if (restoreFocus && this.previous?.isConnected) this.previous.focus();
    this.data = null; this.detail = null;
  }
  scrollTrackFor(wrapper) {
    if (!wrapper) return null;
    const selector = '.vp-gallery, .vp-featured-strip, .vp-category-strip';
    return wrapper.matches?.(selector) ? wrapper : wrapper.querySelector?.(selector);
  }
  syncCarousel(wrapper, forcedIndex) {
    const track = this.scrollTrackFor(wrapper); if (!track) return;
    const slides = [...track.querySelectorAll('[data-slide]')]; if (!slides.length) return;
    let index = forcedIndex;
    if (index === undefined) {
      const bounds = track.getBoundingClientRect(), center = bounds.left + bounds.width / 2;
      let best = 0, distance = Infinity;
      slides.forEach((slide, i) => { const rect = slide.getBoundingClientRect(); const d = Math.abs(rect.left + rect.width / 2 - center); if (d < distance) { distance = d; best = i; } });
      index = best;
    }
    wrapper.dataset.activeIndex = String(index);
    wrapper.querySelectorAll('.vp-dots button').forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
  }
  scrollToSlide(wrapper, index, { smooth = true } = {}) {
    const track = this.scrollTrackFor(wrapper); if (!track) return;
    const slides = [...track.querySelectorAll('[data-slide]')]; const slide = slides[index]; if (!slide) return;
    const bounds = track.getBoundingClientRect(), rect = slide.getBoundingClientRect();
    const left = Math.max(0, Math.min(track.scrollWidth - track.clientWidth, track.scrollLeft + rect.left + rect.width / 2 - (bounds.left + bounds.width / 2)));
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof track.scrollTo === 'function') track.scrollTo({ left, behavior: smooth && !reduce ? 'smooth' : 'auto' });
    else track.scrollLeft = left;
    this.syncCarousel(wrapper, index);
  }
  startCarousels() {
    if (this.carouselInterval) return;
    this.carouselInterval = setInterval(() => this.tickCarousels(), 800);
  }
  tickCarousels() {
    if (!this.opened || !this.data || document.visibilityState === 'hidden') return;
    const now = Date.now(), reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;
    for (const wrapper of this.root.querySelectorAll('[data-autoplay="4000"]')) {
      let state = this.carouselState.get(wrapper);
      if (!state) { state = { nextAt: now + 4000 }; this.carouselState.set(wrapper, state); }
      const pauseUntil = this.carouselPauseUntil.get(wrapper) || 0;
      if (now < pauseUntil) { if (Number.isFinite(pauseUntil)) state.nextAt = Math.max(state.nextAt, pauseUntil); continue; }
      if (now < state.nextAt) continue;
      const rect = wrapper.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth) { state.nextAt = now + 800; continue; }
      if ([...wrapper.querySelectorAll('video')].some(video => !video.paused && !video.ended)) { state.nextAt = now + 800; continue; }
      const track = this.scrollTrackFor(wrapper), slides = track ? [...track.querySelectorAll('[data-slide]')] : [];
      if (slides.length < 2) { state.nextAt = now + 4000; continue; }
      if (track.matches?.('.vp-category-strip') && track.scrollWidth <= track.clientWidth + 1) { state.nextAt = now + 4000; continue; }
      const current = Number(wrapper.dataset.activeIndex || 0);
      this.scrollToSlide(wrapper, (current + 1) % slides.length, { smooth: true });
      state.nextAt = now + 4000;
    }
  }
  async open(screen) {
    const previous = this.opened ? this.previous : document.activeElement;
    if (this.opened) this.close({ restoreFocus:false });
    this.previous = previous; this.previousOverflow = document.body.style.overflow; this.previousHtmlOverflow = document.documentElement.style.overflow;
    this.opened = true; this.screen = screen; this.column = 'new'; this.detail = null; this.detailKind = ''; this.data = null; this.error = '';
    const sequence = ++this.sequence, identity = this.getIdentity();
    this.app.inert = true; document.body.style.overflow = 'hidden'; document.documentElement.style.overflow = 'hidden'; this.render();
    this.root.querySelector('[data-vp-close]')?.focus();
    try {
      const request = path => this.api.request(path);
      const [home, extra] = await Promise.all([request('/home'), screen === 'products' ? Promise.all([readPreviewProducts(request),request('/categories'),request('/card')]) : screen === 'contact' ? request('/contact') : Promise.resolve(null)]);
      if (!this.opened || sequence !== this.sequence || identity !== this.getIdentity()) return;
      this.data = { home, ...(screen === 'products' ? { products:extra[0], categories:extra[1].items, card:extra[2] } : screen === 'contact' ? { contact:extra } : {}) };
    } catch (error) {
      if (!this.opened || sequence !== this.sequence || identity !== this.getIdentity() || error.name === 'AbortError') return;
      this.error = error.message;
    }
    if (this.opened && sequence === this.sequence && identity === this.getIdentity()) this.render();
  }
  videoSlide(asset, id, { name = '', label = '视频', className = '', slide = true } = {}) {
    return `<div class="vp-slide vp-video-slide ${className}"${slide ? ' data-slide' : ''}>${videoPlayerHtml({ src: mediaUrl(id), poster: asset?.hasPoster ? mediaUrl(id, true) : '', label: name || label })}</div>`;
  }
  featuredMedia(ids = [], assets = [], { name = '', index = 0 } = {}) {
    const id = Array.isArray(ids) ? ids[0] : '';
    if (!id) return `<div class="vp-media-empty">${icon('image')}</div>`;
    const asset = assets.find(value => value.id === id), video = asset?.kind === 'video';
    const loading = index === 0 ? 'loading="eager" fetchpriority="high"' : index === 1 ? 'loading="eager"' : 'loading="lazy"';
    return video ? this.videoSlide(asset, id, { name, label: '款式视频', slide: false }) : `<img class="vp-slide" src="${mediaUrl(id)}" alt="${esc(name)}" decoding="async" ${loading}>`;
  }
  media(ids = [], assets = [], { gallery = false, name = '', kind = '', autoplay = false } = {}) {
    if (!ids.length) return `<div class="vp-media-empty">${icon('image')}</div>`;
    const images = ids.map((id, index) => {
      const asset = assets.find(value => value.id === id), video = asset?.kind === 'video';
      const loading = index === 0 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
      if (video) return this.videoSlide(asset, id, { name, label: '工厂视频' });
      return `<img class="vp-slide" data-slide src="${mediaUrl(id)}" alt="${esc(name)}${gallery ? ` ${index + 1}` : ''}" decoding="async" ${loading}>`;
    }).join('');
    return `<div class="vp-gallery-wrap ${kind}"${autoplay ? ' data-autoplay="4000"' : ''}><div class="vp-gallery" ${gallery ? 'tabindex="0"' : ''} aria-label="${esc(name || '展示图片')}，可左右滑动">${images}</div>${ids.length > 1 ? `<div class="vp-dots" aria-label="切换${name || '展示'}">${ids.map((_, index) => `<button type="button" data-vp-slide="${index}" aria-label="第${index + 1}项" aria-pressed="${index === 0}"></button>`).join('')}</div>` : ''}</div>`;
  }
  columns() {
    const tags = Array.isArray(this.data?.card?.tags) ? this.data.card.tags : [];
    return [{ id:'new', name:'新款' }, { id:'hot', name:'热销' }].map(fallback => {
      const tag = tags.find(row => row?.id === fallback.id);
      return { id:fallback.id, name:typeof tag?.name === 'string' && tag.name ? tag.name : fallback.name };
    });
  }
  columnProducts(columnId) {
    const products = this.data.products || [];
    const column = this.data.card?.showcase?.columns?.[columnId];
    if (column?.mode !== 'selected') return products;
    const ids = new Set(Array.isArray(column.productIds) ? column.productIds : []);
    return products.filter(item => ids.has(item.id));
  }
  products() {
    const { categories } = this.data;
    const columns = this.columns();
    const active = columns.some(item => item.id === this.column) ? this.column : 'new';
    const selected = this.columnProducts(active);
    return `<div class="vp-filters" role="group" aria-label="展示栏目">${columns.map(item => `<button type="button" data-vp-column="${esc(item.id)}" aria-pressed="${item.id === active}">${esc(item.name)}</button>`).join('')}</div><div class="vp-products">${selected.map((item, index) => `<button type="button" class="vp-product" data-vp-product="${esc(item.id)}"><div class="vp-product-photo">${item.mediaIds?.length ? `<img src="${mediaUrl(item.mediaIds[0])}" alt="${esc(item.name)}" decoding="async" ${index < 4 ? `loading="eager"${index === 0 ? ' fetchpriority="high"' : ''}` : 'loading="lazy"'}>` : icon('image')}</div><div class="vp-product-copy"><h2>${esc(item.name)}</h2>${categories.find(row => row.id === item.categoryId)?.name ? `<p>${esc(categories.find(row => row.id === item.categoryId).name)}</p>` : ''}</div></button>`).join('')}</div>${!selected.length ? empty('该系列暂无款式') : ''}`;
  }
  home() {
    return previewHomeModules(this.data.home).filter(module => module.enabled).map(module => {
      const { key } = module, items = module.items || [], assets = this.data.home.assets || [];
      if (key === 'hero') { const heroIds = Array.isArray(module.mediaIds) ? module.mediaIds : []; return `<section class="vp-hero" data-vp-module="hero">${this.media(heroIds, assets,{kind:'vp-hero-media',name:module.name,gallery:heroIds.length > 1,autoplay:heroIds.length > 1})}<div class="vp-hero-shade"></div><div class="vp-hero-copy">${module.englishName ? `<p>${esc(module.englishName)}</p>` : ''}<h2>${esc(module.name)}</h2><span></span>${module.slogan ? `<p>${esc(module.slogan)}</p>` : ''}</div></section>`; }
      if (key === 'factory') {
        if (!(module.mediaIds?.length || module.title || module.description)) return '';
        const title = module.title || '工厂实力';
        const media = module.mediaIds?.length ? this.media(module.mediaIds,assets,{gallery:true,kind:'vp-factory-media',name:title,autoplay:true}) : '';
        return `<section class="vp-factory" data-vp-module="factory"><div class="vp-factory-heading"><h2>${esc(title)}</h2><p>${esc(module.englishTitle || 'FACTORY')}</p></div>${media}${module.description ? `<p class="vp-factory-desc">${esc(module.description)}</p>` : ''}</section>`;
      }
      if (!items.length) return '';
      let content = '';
      if (key === 'business') content = `<div class="vp-business-grid ${items.length > 4 ? 'vp-business-many' : ''}">${items.map(item => `<div>${icon(businessIcons.has(item.icon) ? item.icon : 'scissors')}<p>${esc(item.title)}</p></div>`).join('')}</div>`;
      if (key === 'categories') content = `<div class="vp-category-strip" data-autoplay="4000" tabindex="0" aria-label="生产品类，可左右滑动">${items.map((item,index) => `<button type="button" class="vp-category-card" data-slide data-vp-item="${index}" data-vp-key="categories">${item.mediaIds?.[0] ? `<img src="${mediaUrl(item.mediaIds[0])}" alt="${esc(item.title)}" decoding="async" loading="lazy">` : ''}<span class="vp-category-shade"></span><span class="vp-category-copy"><strong>${esc(item.title)}</strong><small>${esc(item.description)}</small></span></button>`).join('')}</div>`;
      if (key === 'featured') content = `<div class="vp-featured-carousel" data-autoplay="4000"><div class="vp-featured-strip" tabindex="0" aria-label="主打款式，可左右滑动">${items.map((item,index) => `<div class="vp-featured-item" data-slide>${this.featuredMedia(item.mediaIds,assets,{name:item.title,index})}<h3>${esc(item.title)}</h3><p>${esc(item.description)}</p><button type="button" class="vp-outline" data-vp-key="featured" data-vp-item="${index}">查看详情</button></div>`).join('')}</div>${items.length > 1 ? `<div class="vp-dots vp-featured-dots" aria-label="切换主打款式">${items.map((_, index) => `<button type="button" data-vp-slide="${index}" aria-label="第${index + 1}款" aria-pressed="${index === 0}"></button>`).join('')}</div>` : ''}</div>`;
      if (key === 'cooperation') content = `<div class="vp-cooperation-rows">${items.map(item => `<div><span>${esc(item.title)}</span><p>${esc(item.description)}</p></div>`).join('')}</div><button type="button" class="vp-outline" data-vp-contact>联系合作</button>`;
      return `<section class="vp-section vp-${key}" data-vp-module="${key}">${sectionHeading(key,module)}${content}</section>`;
    }).join('');
  }
  contact() {
    const payload = this.data.contact || {}, hero = this.data.home.home.modules.hero || {};
    const header = `<header><h2>${esc(hero.name)}</h2>${hero.englishName ? `<p>${esc(hero.englishName)}</p>` : ''}</header>`;
    if (payload.locked === true) {
      return `<div class="vp-contact-page"><section class="vp-contact-card is-locked">${header}<div class="vp-locked-panel"><span class="vp-locked-lock">${icon('lock')}</span><button type="button" class="vp-outline" data-vp-passive="填写问卷查看联系方式">填写问卷查看联系方式</button></div></section></div>`;
    }
    const contact = payload.contact && typeof payload.contact === 'object' ? payload.contact : payload;
    const qrMediaId = typeof contact.qrMediaId === 'string' ? contact.qrMediaId : '';
    const qrAssets = Array.isArray(contact.assets) ? contact.assets : null;
    const qrReady = Boolean(qrMediaId && (!qrAssets || qrAssets.some(asset => asset?.id === qrMediaId)));
    const phone = typeof contact.phone === 'string' ? contact.phone : '';
    return `<div class="vp-contact-page"><section class="vp-contact-card${qrReady ? ' has-qr' : ''}">${header}${qrReady ? `<img class="vp-qr" src="${mediaUrl(qrMediaId)}" alt="联系二维码" decoding="async" loading="eager" fetchpriority="high">` : ''}<div class="vp-contact-info">${contact.name ? `<p>联系人 ${esc(contact.name)}</p>` : ''}${phone ? `<p class="vp-contact-phone-row"><span class="vp-contact-phone">${esc(phone)}</span><button type="button" class="vp-copy-phone" data-vp-copy-phone aria-label="复制电话号码">${icon('copy')}</button></p>` : ''}${contact.wechatId ? `<p>微信号 ${esc(contact.wechatId)}</p>` : ''}${contact.address ? `<p class="vp-contact-address">${esc(contact.address)}</p>` : ''}</div><div class="vp-contact-actions">${contact.phone ? `<button type="button" data-vp-passive="拨打电话">${icon('phone')}拨打电话</button>` : ''}${contact.wechatId ? `<button type="button" data-vp-passive="复制微信号">${icon('copy')}复制微信号</button>` : ''}</div></section></div>`;
  }
  detailHtml() {
    const item = this.detail, kind = this.detailKind || 'product';
    const name = item.name || item.title || '款式';
    const favorite = Boolean(item.id) && Boolean(this.favorites?.has(item.id));
    return `<article class="vp-detail" data-vp-detail-kind="${esc(kind)}"><button type="button" class="vp-detail-back" data-vp-back>${icon('chevron-left')}收起详情</button>${this.media(item.mediaIds,item.assets || this.data.home.assets,{gallery:true,name,kind:'vp-detail-media'})}<div class="vp-detail-copy"><h2>${esc(name)}</h2>${item.sku ? `<p class="vp-detail-sku">款号 · ${esc(item.sku)}</p>` : ''}${item.description ? `<p>${esc(item.description)}</p>` : ''}</div><div class="vp-detail-actions"><button type="button" class="vp-action" data-vp-favorite="${esc(item.id || '')}" aria-pressed="${favorite ? 'true' : 'false'}">${icon('heart')}<span>${favorite ? '已收藏' : '收藏'}</span></button><button type="button" class="vp-action" data-vp-passive="转发好友">${icon('send')}<span>转发好友</span></button><button type="button" class="vp-action vp-primary" data-vp-contact>${icon('phone')}<span>查看联系方式</span></button></div></article>`;
  }
  render() {
    const scroll = this.root.querySelector('.vp-scroll')?.scrollTop || 0;
    const active = document.activeElement;
    const focusKey = this.opened && this.root.contains(active) ? (
      active.hasAttribute('data-vp-close') ? '[data-vp-close]'
      : active.hasAttribute('data-vp-column') ? `[data-vp-column="${CSS.escape(active.dataset.vpColumn)}"]`
      : active.hasAttribute('data-vp-product') ? `[data-vp-product="${CSS.escape(active.dataset.vpProduct)}"]`
      : active.hasAttribute('data-vp-back') ? '[data-vp-back]'
      : active.hasAttribute('data-vp-retry') ? '[data-vp-retry]'
      : active.classList.contains('vp-scroll') ? '.vp-scroll' : null
    ) : null;
    this.root.innerHTML = `<section class="visitor-preview" role="dialog" aria-modal="true" aria-labelledby="vp-title"><header class="vp-header"><span id="vp-title">访客视角预览</span><button type="button" class="btn btn-icon btn-quiet" data-vp-close aria-label="关闭预览">${icon('x')}</button></header><main class="vp-scroll" tabindex="0">${this.error ? `<div class="vp-status"><p role="alert">${esc(this.error)}</p><button type="button" class="vp-outline" data-vp-retry>重试</button></div>` : !this.data ? '<div class="vp-status" role="status"><span class="spinner"></span>正在加载</div>' : this.detail ? this.detailHtml() : this.screen === 'products' ? this.products() : this.screen === 'home' ? this.home() : this.contact()}</main></section>`;
    const scrollNode = this.root.querySelector('.vp-scroll');
    scrollNode.scrollTop = scroll;
    scrollNode.toggleAttribute('data-hero-snap', this.screen === 'home' && !this.detail && !this.error && Boolean(this.data));
    for (const wrapper of this.root.querySelectorAll('[data-autoplay="4000"]')) this.syncCarousel(wrapper, 0);
    if (this.opened && this.data) this.startCarousels();
    if (this.opened && !this.root.contains(document.activeElement)) (this.root.querySelector(focusKey || '[data-vp-close]') || this.root.querySelector('[data-vp-close]'))?.focus({ preventScroll: true });
  }
  async click(event) {
    const button = event.target.closest('button'); if (!button || !this.opened) return;
    const data = button.dataset;
    if (data.vpClose !== undefined) return this.close();
    if (data.vpRetry !== undefined) return this.open(this.screen);
    if (data.vpColumn !== undefined) { this.column = data.vpColumn; this.render(); this.root.querySelector(`[data-vp-column="${CSS.escape(this.column)}"]`)?.focus(); }
    if (data.vpProduct) { this.listScroll = this.root.querySelector('.vp-scroll').scrollTop; this.detail = this.data.products.find(item => item.id === data.vpProduct); this.detailKind = 'product'; this.render(); this.root.querySelector('.vp-scroll').scrollTop = 0; this.root.querySelector('[data-vp-back]')?.focus(); }
    if (data.vpItem !== undefined) {
      const item = this.data.home.home.modules[data.vpKey]?.items[Number(data.vpItem)];
      if (!item) return;
      this.listScroll = this.root.querySelector('.vp-scroll').scrollTop;
      let product = null;
      if (data.vpKey === 'featured') {
        const productId = this.data.home.featuredProductIds?.[item.id];
        if (productId) {
          try { const result = await this.api.request('/products/' + encodeURIComponent(productId)); product = result?.product || null; }
          catch (error) { if (error?.name === 'AbortError') return; }
        }
      }
      this.detail = product || item; this.detailKind = product ? 'product' : 'featured';
      this.render(); this.root.querySelector('.vp-scroll').scrollTop = 0; this.root.querySelector('[data-vp-back]')?.focus();
    }
    if (data.vpBack !== undefined) { this.detail = null; this.detailKind = ''; this.render(); this.root.querySelector('.vp-scroll').scrollTop = this.listScroll || 0; this.root.querySelector('.vp-scroll')?.focus(); }
    if (data.vpFavorite !== undefined) {
      const id = data.vpFavorite;
      if (!id) return;
      this.favorites ??= new Set();
      const next = !this.favorites.has(id);
      if (next) this.favorites.add(id); else this.favorites.delete(id);
      button.setAttribute('aria-pressed', String(next));
      const label = button.querySelector('span');
      if (label) label.textContent = next ? '已收藏' : '收藏';
      this.toast(next ? '已收藏' : '已取消收藏');
    }
    if (data.vpSlide !== undefined) {
      const wrapper = button.closest('[data-autoplay], .vp-gallery-wrap');
      if (wrapper) { this.carouselPauseUntil.set(wrapper, Date.now() + 4500); this.scrollToSlide(wrapper, Number(data.vpSlide)); }
    }
    if (data.vpPassive !== undefined) { this.feedbackActive = true; this.toast('预览模式，' + data.vpPassive + '仅展示样式'); }
    if (data.vpCopyPhone !== undefined) {
      const phone = String((this.data.contact?.contact || this.data.contact)?.phone || '').replace(/[^\d+]/g, '');
      if (!phone) return;
      const ok = await copyText(phone);
      this.toast(ok ? '已复制电话号码' : phone);
    }
    if (data.vpContact !== undefined) await this.open('contact');
  }
}
