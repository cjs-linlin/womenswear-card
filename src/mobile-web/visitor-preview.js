import { MobileApi, mediaUrl } from './mobile-api.js';
import { createVisitorView, previewHomeModules, esc, icon } from './visitor-view.js';

export { previewHomeModules };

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

export class VisitorPreview {
  constructor({ app, onUnauthorized, toast, getIdentity }) {
    this.app = app; this.toast = toast; this.getIdentity = getIdentity;
    this.api = new MobileApi(onUnauthorized); this.sequence = 0;
    this.view = createVisitorView({ mediaUrl });
    this.root = document.createElement('div'); this.root.id = 'visitor-preview-root'; document.body.append(this.root);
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
    this.opened = true; this.screen = screen; this.category = ''; this.detail = null; this.data = null; this.error = '';
    const sequence = ++this.sequence, identity = this.getIdentity();
    this.app.inert = true; document.body.style.overflow = 'hidden'; document.documentElement.style.overflow = 'hidden'; this.render();
    this.root.querySelector('[data-vp-close]')?.focus();
    try {
      const request = path => this.api.request(path);
      const [home, extra] = await Promise.all([request('/home'), screen === 'products' ? Promise.all([readPreviewProducts(request),request('/categories')]) : screen === 'contact' ? request('/contact') : Promise.resolve(null)]);
      if (!this.opened || sequence !== this.sequence || identity !== this.getIdentity()) return;
      this.data = { home, ...(screen === 'products' ? { products:extra[0], categories:extra[1].items } : screen === 'contact' ? { contact:extra } : {}) };
    } catch (error) {
      if (!this.opened || sequence !== this.sequence || identity !== this.getIdentity() || error.name === 'AbortError') return;
      this.error = error.message;
    }
    if (this.opened && sequence === this.sequence && identity === this.getIdentity()) this.render();
  }
  media(ids = [], assets = [], { gallery = false, name = '', kind = '' } = {}) {
    return this.view.media(ids, assets, { gallery, name, kind });
  }
  products() {
    return this.view.products({ products: this.data.products, categories: this.data.categories, category: this.category });
  }
  home() {
    return this.view.home(this.data.home);
  }
  contact() {
    return this.view.contact({ contact: this.data.contact, hero: this.data.home.home.modules.hero });
  }
  detailHtml() {
    return this.view.detail({ item: this.detail, assets: this.data.home.assets });
  }
  render() {
    const scroll = this.root.querySelector('.vp-scroll')?.scrollTop || 0;
    const active = document.activeElement;
    const focusKey = this.opened && this.root.contains(active) ? (
      active.hasAttribute('data-vp-close') ? '[data-vp-close]'
      : active.hasAttribute('data-vp-category') ? `[data-vp-category="${CSS.escape(active.dataset.vpCategory)}"]`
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
    if (data.vpCategory !== undefined) { this.category = data.vpCategory; this.render(); this.root.querySelector(`[data-vp-category="${CSS.escape(this.category)}"]`)?.focus(); }
    if (data.vpProduct) { this.listScroll = this.root.querySelector('.vp-scroll').scrollTop; this.detail = this.data.products.find(item => item.id === data.vpProduct); this.render(); this.root.querySelector('.vp-scroll').scrollTop = 0; this.root.querySelector('[data-vp-back]')?.focus(); }
    if (data.vpItem !== undefined) { this.listScroll = this.root.querySelector('.vp-scroll').scrollTop; this.detail = this.data.home.home.modules[data.vpKey]?.items[Number(data.vpItem)]; this.render(); this.root.querySelector('.vp-scroll').scrollTop = 0; this.root.querySelector('[data-vp-back]')?.focus(); }
    if (data.vpBack !== undefined) { this.detail = null; this.render(); this.root.querySelector('.vp-scroll').scrollTop = this.listScroll || 0; this.root.querySelector('.vp-scroll')?.focus(); }
    if (data.vpSlide !== undefined) { const gallery = button.closest('.vp-gallery-wrap').querySelector('.vp-gallery'); gallery.scrollTo({left:Number(data.vpSlide)*gallery.clientWidth,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'}); }
    if (data.vpPassive !== undefined) { this.feedbackActive = true; this.toast('预览模式，' + data.vpPassive + '仅展示样式'); }
    if (data.vpContact !== undefined) await this.open('contact');
  }
}
