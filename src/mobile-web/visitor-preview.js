import { MobileApi, mediaUrl } from './mobile-api.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
const icon = name => `<img class="icon" src="/admin/assets/lucide/${esc(name)}.svg" alt="" aria-hidden="true" decoding="async">`;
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
    this.root.addEventListener('click', event => this.click(event));
    this.root.addEventListener('scroll', event => {
      const gallery = event.target.closest?.('.vp-gallery');
      if (!gallery || !gallery.clientWidth) return;
      const index = Math.round(gallery.scrollLeft / gallery.clientWidth);
      gallery.parentElement.querySelectorAll('.vp-dots button').forEach((button, n) => button.setAttribute('aria-pressed', String(n === index)));
    }, true);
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
  close({ restoreFocus = true } = {}) {
    this.sequence++; this.api.reset(); this.opened = false; this.mediaChecking = false;
    if (this.feedbackActive) { const toast = document.querySelector('#toast'); if (toast) toast.hidden = true; this.feedbackActive = false; }
    this.root.innerHTML = ''; this.app.inert = false;
    document.body.style.overflow = this.previousOverflow || ''; document.documentElement.style.overflow = this.previousHtmlOverflow || '';
    if (restoreFocus && this.previous?.isConnected) this.previous.focus();
    this.data = null; this.detail = null;
  }
  async open(screen) {
    const previous = this.opened ? this.previous : document.activeElement;
    if (this.opened) this.close({ restoreFocus:false });
    this.previous = previous; this.previousOverflow = document.body.style.overflow; this.previousHtmlOverflow = document.documentElement.style.overflow;
    this.opened = true; this.screen = screen; this.column = 'new'; this.detail = null; this.data = null; this.error = '';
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
  featuredMedia(ids = [], assets = [], { name = '', index = 0 } = {}) {
    const id = Array.isArray(ids) ? ids[0] : '';
    if (!id) return `<div class="vp-media-empty">${icon('image')}</div>`;
    const asset = assets.find(value => value.id === id), video = asset?.kind === 'video';
    const loading = index === 0 ? 'loading="eager" fetchpriority="high"' : index === 1 ? 'loading="eager"' : 'loading="lazy"';
    return video ? `<video class="vp-slide" src="${mediaUrl(id)}" controls playsinline preload="metadata" aria-label="${esc(name || '款式视频')}"></video>` : `<img class="vp-slide" src="${mediaUrl(id)}" alt="${esc(name)}" decoding="async" ${loading}>`;
  }
  media(ids = [], assets = [], { gallery = false, name = '', kind = '' } = {}) {
    if (!ids.length) return `<div class="vp-media-empty">${icon('image')}</div>`;
    const images = ids.map((id, index) => {
      const asset = assets.find(value => value.id === id), video = asset?.kind === 'video';
      const loading = index === 0 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
      return video ? `<video class="vp-slide" src="${mediaUrl(id)}" controls playsinline preload="metadata" aria-label="${esc(name || '工厂视频')}"></video>` : `<img class="vp-slide" src="${mediaUrl(id)}" alt="${esc(name)}${gallery ? ` ${index + 1}` : ''}" decoding="async" ${loading}>`;
    }).join('');
    return `<div class="vp-gallery-wrap ${kind}"><div class="vp-gallery" ${gallery ? 'tabindex="0"' : ''} aria-label="${esc(name || '展示图片')}，可左右滑动">${images}</div>${ids.length > 1 ? `<div class="vp-dots" aria-label="切换图片">${ids.map((_, index) => `<button type="button" data-vp-slide="${index}" aria-label="第${index + 1}张" aria-pressed="${index === 0}"></button>`).join('')}</div>` : ''}</div>`;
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
      if (key === 'hero') return `<section class="vp-hero" data-vp-module="hero">${this.media(module.mediaIds, assets,{kind:'vp-hero-media',name:module.name})}<div class="vp-hero-shade"></div><div class="vp-hero-copy">${module.englishName ? `<p>${esc(module.englishName)}</p>` : ''}<h2>${esc(module.name)}</h2><span></span>${module.slogan ? `<p>${esc(module.slogan)}</p>` : ''}</div></section>`;
      if (key === 'factory') return module.mediaIds?.length || module.title || module.description ? `<section class="vp-factory" data-vp-module="factory">${this.media(module.mediaIds,assets,{gallery:true,kind:'vp-factory-media',name:module.title})}<div class="vp-factory-copy"><h2>${esc(module.title || '工厂实力')}</h2><p>${esc(module.description)}</p></div></section>` : '';
      if (!items.length) return '';
      let content = '';
      if (key === 'business') content = `<div class="vp-business-grid ${items.length > 4 ? 'vp-business-many' : ''}">${items.map(item => `<div>${icon(businessIcons.has(item.icon) ? item.icon : 'scissors')}<p>${esc(item.title)}</p></div>`).join('')}</div>`;
      if (key === 'categories') content = `<div class="vp-category-strip" tabindex="0" aria-label="生产品类，可左右滑动">${items.map((item,index) => `<button type="button" class="vp-category-card" data-vp-item="${index}" data-vp-key="categories">${item.mediaIds?.[0] ? `<img src="${mediaUrl(item.mediaIds[0])}" alt="${esc(item.title)}" decoding="async" loading="lazy">` : ''}<span class="vp-category-shade"></span><span class="vp-category-copy"><strong>${esc(item.title)}</strong><small>${esc(item.description)}</small></span></button>`).join('')}</div>`;
      if (key === 'featured') content = `<div class="vp-featured-strip" tabindex="0" aria-label="主打款式，可左右滑动">${items.map((item,index) => `<div class="vp-featured-item">${this.featuredMedia(item.mediaIds,assets,{name:item.title,index})}<h3>${esc(item.title)}</h3><p>${esc(item.description)}</p><button type="button" class="vp-outline" data-vp-key="featured" data-vp-item="${index}">查看详情</button></div>`).join('')}</div>`;
      if (key === 'cooperation') content = `<div class="vp-cooperation-rows">${items.map(item => `<div><span>${esc(item.title)}</span><p>${esc(item.description)}</p></div>`).join('')}</div><button type="button" class="vp-outline" data-vp-contact>联系合作</button>`;
      return `<section class="vp-section vp-${key}" data-vp-module="${key}">${sectionHeading(key,module)}${content}</section>`;
    }).join('');
  }
  contact() {
    const contact = this.data.contact, hero = this.data.home.home.modules.hero;
    return `<div class="vp-contact-page"><section class="vp-contact-card"><header><h2>${esc(hero.name)}</h2>${hero.englishName ? `<p>${esc(hero.englishName)}</p>` : ''}</header>${contact.qrMediaId ? `<img class="vp-qr" src="${mediaUrl(contact.qrMediaId)}" alt="联系二维码" decoding="async" loading="eager" fetchpriority="high">` : ''}<div class="vp-contact-info">${contact.name ? `<p>联系人 ${esc(contact.name)}</p>` : ''}${contact.phone ? `<p class="vp-contact-phone">${esc(contact.phone)}</p>` : ''}${contact.wechatId ? `<p>微信号 ${esc(contact.wechatId)}</p>` : ''}${contact.address ? `<p class="vp-contact-address">${esc(contact.address)}</p>` : ''}</div><div class="vp-contact-actions">${contact.phone ? `<button type="button" data-vp-passive="拨打电话">${icon('phone')}拨打电话</button>` : ''}${contact.wechatId ? `<button type="button" data-vp-passive="复制微信号">${icon('copy')}复制微信号</button>` : ''}</div></section></div>`;
  }
  detailHtml() {
    const item = this.detail;
    return `<article class="vp-detail"><button type="button" class="vp-detail-back" data-vp-back>${icon('chevron-left')}收起详情</button>${this.media(item.mediaIds,item.assets || this.data.home.assets,{gallery:true,name:item.name || item.title,kind:'vp-detail-media'})}<div class="vp-detail-copy"><h2>${esc(item.name || item.title)}</h2>${item.description ? `<p>${esc(item.description)}</p>` : ''}</div></article>`;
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
    this.root.querySelector('.vp-scroll').scrollTop = scroll;
    if (this.opened && !this.root.contains(document.activeElement)) (this.root.querySelector(focusKey || '[data-vp-close]') || this.root.querySelector('[data-vp-close]'))?.focus({ preventScroll: true });
  }
  async click(event) {
    const button = event.target.closest('button'); if (!button || !this.opened) return;
    const data = button.dataset;
    if (data.vpClose !== undefined) return this.close();
    if (data.vpRetry !== undefined) return this.open(this.screen);
    if (data.vpColumn !== undefined) { this.column = data.vpColumn; this.render(); this.root.querySelector(`[data-vp-column="${CSS.escape(this.column)}"]`)?.focus(); }
    if (data.vpProduct) { this.listScroll = this.root.querySelector('.vp-scroll').scrollTop; this.detail = this.data.products.find(item => item.id === data.vpProduct); this.render(); this.root.querySelector('.vp-scroll').scrollTop = 0; this.root.querySelector('[data-vp-back]')?.focus(); }
    if (data.vpItem !== undefined) { this.listScroll = this.root.querySelector('.vp-scroll').scrollTop; this.detail = this.data.home.home.modules[data.vpKey]?.items[Number(data.vpItem)]; this.render(); this.root.querySelector('.vp-scroll').scrollTop = 0; this.root.querySelector('[data-vp-back]')?.focus(); }
    if (data.vpBack !== undefined) { this.detail = null; this.render(); this.root.querySelector('.vp-scroll').scrollTop = this.listScroll || 0; this.root.querySelector('.vp-scroll')?.focus(); }
    if (data.vpSlide !== undefined) { const gallery = button.closest('.vp-gallery-wrap').querySelector('.vp-gallery'); gallery.scrollTo({left:Number(data.vpSlide)*gallery.clientWidth,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'}); }
    if (data.vpPassive !== undefined) { this.feedbackActive = true; this.toast('预览模式，' + data.vpPassive + '仅展示样式'); }
    if (data.vpContact !== undefined) await this.open('contact');
  }
}
