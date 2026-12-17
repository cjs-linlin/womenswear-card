import { videoPlayerHtml } from './mag-video.js';
// Pure HTML renderers for the public visitor H5. No DOM access, no data fetching.
export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

export const icon = name => `<img class="v-icon" src="/admin/assets/lucide/${esc(name)}.svg" alt="" aria-hidden="true" decoding="async">`;
export const lockIcon = () => '<img class="v-icon" src="/m/assets/lock.svg" alt="" aria-hidden="true" decoding="async">';

const HOME_KEYS = ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'];
const HEADINGS = {
  business: ['主营业务', 'OUR BUSINESS'],
  categories: ['生产品类', 'PRODUCT CATEGORIES'],
  featured: ['主打款式', 'FEATURED STYLES'],
  factory: ['工厂实力', 'FACTORY'],
  cooperation: ['合作须知', 'COOPERATION'],
};
const BUSINESS_ICONS = new Set([
  'pen-tool', 'scissors', 'factory', 'truck', 'badge-check', 'sliders-horizontal', 'boxes', 'shirt', 'ruler',
  'package', 'gem', 'swatch-book', 'handshake', 'warehouse', 'shopping-bag', 'tags', 'palette', 'layers',
  'pencil-ruler', 'sparkles', 'check', 'image', 'heart',
]);

const safeTag = value => String(value ?? '').trim();
const list = value => Array.isArray(value) ? value : [];
const mediaIdOf = value => typeof value === 'string' && value ? value : '';

export function homeModules(home) {
  const source = home && typeof home === 'object' ? home : {};
  const declared = Array.isArray(source.moduleOrder) ? source.moduleOrder : [];
  const order = [...new Set([...declared, ...HOME_KEYS])].filter(key => HOME_KEYS.includes(key));
  const modules = source.modules && typeof source.modules === 'object' ? source.modules : {};
  return order.map(key => ({ key, module: modules[key] && typeof modules[key] === 'object' ? modules[key] : {} }));
}

export function createVisitorView({ mediaUrl, mediaPosterUrl = id => mediaUrl(id) + '/poster' }) {
  const media = id => mediaUrl(id);

  function heading(key, module) {
    const defaults = HEADINGS[key] || ['', ''];
    const title = safeTag(module.title) || defaults[0];
    const english = safeTag(module.englishTitle) || defaults[1];
    return `<div class="section-head"><h2>${esc(title)}</h2><p>${esc(english)}</p></div>`;
  }

  function mediaImage(id, { alt = '', className = 'media-img', lazy = true, index = 0 } = {}) {
    const mediaId = mediaIdOf(id);
    if (!mediaId) return `<span class="media-placeholder">${icon('image')}</span>`;
    const eager = lazy === false;
    const loading = eager ? `loading="eager"${index === 0 ? ' fetchpriority="high"' : ''}` : 'loading="lazy"';
    return `<img class="${esc(className)}" data-media-id="${esc(mediaId)}" src="${esc(media(mediaId))}" alt="${esc(alt)}" decoding="async" ${loading}>`;
  }

  function hero(module) {
    const name = safeTag(module.name);
    const englishName = safeTag(module.englishName);
    const slogan = safeTag(module.slogan);
    const mediaIds = list(module.mediaIds).map(mediaIdOf).filter(Boolean);
    const cover = !mediaIds.length
      ? '<span class="hero-fallback" aria-hidden="true"></span>'
      : mediaIds.length === 1
        ? `<img class="media-img hero-img" data-media-id="${esc(mediaIds[0])}" src="${esc(media(mediaIds[0]))}" alt="${esc(name || '品牌封面')}" decoding="async" loading="eager" fetchpriority="high">`
        : `<div class="hero-media hero-carousel" data-autoplay="4000">
        <div class="hero-strip" tabindex="0" aria-label="${esc(name || '品牌门面')}，可左右滑动">
          ${mediaIds.map((mediaId, index) => `<img class="media-img hero-img hero-slide" data-slide data-media-id="${esc(mediaId)}" src="${esc(media(mediaId))}" alt="${esc(name || '品牌封面')} ${index + 1}" decoding="async" ${index === 0 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"'}>`).join('')}
        </div>
        <div class="hero-dots" aria-label="切换品牌门面">${mediaIds.map((_, index) => `<button type="button" class="dot" data-action="scroll-slide" data-slide="${index}" aria-label="第${index + 1}张封面" aria-pressed="${index === 0}"></button>`).join('')}</div>
      </div>`;
    const mediaBlock = mediaIds.length > 1 ? cover : `<div class="hero-media">${cover}</div>`;
    return `<section class="hero" data-module="hero">
      ${mediaBlock}
      <div class="hero-shade" aria-hidden="true"></div>
      <div class="hero-copy">
        ${englishName ? `<p class="hero-english">${esc(englishName)}</p>` : ''}
        <h1 class="hero-name">${esc(name || '名片')}</h1>
        <span class="hero-rule" aria-hidden="true"></span>
        ${slogan ? `<p class="hero-slogan">${esc(slogan)}</p>` : ''}
      </div>
    </section>`;
  }

  function business(module) {
    const items = list(module.items).filter(item => item && typeof item === 'object');
    if (!items.length) return '';
    return `<section class="home-section home-business" data-module="business">
      ${heading('business', module)}
      <ul class="business-grid">${items.map(item => {
        const iconName = BUSINESS_ICONS.has(item.icon) ? item.icon : 'scissors';
        return `<li class="business-item">${icon(iconName)}<span>${esc(item.title)}</span></li>`;
      }).join('')}</ul>
    </section>`;
  }

  function categories(module) {
    const items = list(module.items).filter(item => item && typeof item === 'object');
    if (!items.length) return '';
    return `<section class="home-section home-categories" data-module="categories">
      ${heading('categories', module)}
      <div class="category-strip" data-autoplay="4000" tabindex="0" aria-label="生产品类，可左右滑动">
        ${items.map((item, index) => `<button type="button" class="category-card" data-slide data-action="open-category" data-title="${esc(item.title)}">
          <span class="category-media">${mediaIdOf(list(item.mediaIds)[0]) ? mediaImage(list(item.mediaIds)[0], { alt: item.title, index, lazy: index >= 2 }) : `<span class="media-placeholder">${icon('image')}</span>`}</span>
          <span class="category-shade" aria-hidden="true"></span>
          <span class="category-copy"><strong>${esc(item.title)}</strong>${item.description ? `<small>${esc(item.description)}</small>` : ''}</span>
        </button>`).join('')}
      </div>
    </section>`;
  }

  function featured(module) {
    const items = list(module.items).filter(item => item && typeof item === 'object');
    if (!items.length) return '';
    return `<section class="home-section home-featured" data-module="featured">
      ${heading('featured', module)}
      <div class="featured-carousel" data-autoplay="4000">
        <div class="featured-strip" tabindex="0" aria-label="主打款式，可左右滑动">
          ${items.map((item, index) => `<article class="featured-card" data-slide>
            <div class="featured-media">${mediaIdOf(list(item.mediaIds)[0]) ? mediaImage(list(item.mediaIds)[0], { alt: item.title, index, lazy: index >= 2 }) : `<span class="media-placeholder">${icon('image')}</span>`}</div>
            <h3 class="featured-title">${esc(item.title)}</h3>
            ${item.description ? `<p class="featured-desc">${esc(item.description)}</p>` : ''}
            <button type="button" class="ghost-button featured-more" data-action="open-featured" data-index="${index}">查看详情</button>
          </article>`).join('')}
        </div>
        ${items.length > 1 ? `<div class="featured-dots" aria-label="切换主打款式">${items.map((_, index) => `<button type="button" class="dot" data-action="scroll-slide" data-slide="${index}" aria-label="第${index + 1}款" aria-pressed="${index === 0}"></button>`).join('')}</div>` : ''}
      </div>
    </section>`;
  }

  function cooperation(module) {
    const items = list(module.items).filter(item => item && typeof item === 'object');
    if (!items.length) return '';
    return `<section class="home-section home-cooperation" data-module="cooperation">
      ${heading('cooperation', module)}
      <dl class="cooperation-rows">${items.map(item => `<div class="cooperation-row">
        <dt>${esc(item.title)}</dt>
        <dd>${esc(item.description)}</dd>
      </div>`).join('')}</dl>
    </section>`;
  }

  function factory(module, assets = []) {
    const mediaIds = list(module.mediaIds).map(mediaIdOf).filter(Boolean);
    const title = safeTag(module.title);
    const description = safeTag(module.description);
    if (!mediaIds.length && !title && !description) return '';
    const slides = mediaIds.map((id, index) => {
      const asset = assets.find(value => value.id === id);
      if (asset?.kind === 'video') {
        return `<div class="factory-slide" data-slide>${videoPlayerHtml({ src: media(id), poster: asset.hasPoster ? mediaPosterUrl(id) : '', label: title || '工厂视频' })}</div>`;
      }
      return `<img class="factory-slide media-img" data-slide data-media-id="${esc(id)}" src="${esc(media(id))}" alt="${esc(title || '工厂媒体')}" decoding="async" ${index === 0 ? 'loading="eager"' : 'loading="lazy"'}>`;
    }).join('');
    const carousel = mediaIds.length > 1
      ? `<div class="factory-carousel" data-autoplay="4000"><div class="factory-strip" tabindex="0" aria-label="${esc(title || '工厂实力')}，可左右滑动">${slides}</div><div class="factory-dots" aria-label="切换工厂媒体">${mediaIds.map((_, index) => `<button type="button" class="dot" data-action="scroll-slide" data-slide="${index}" aria-label="第${index + 1}项" aria-pressed="${index === 0}"></button>`).join('')}</div></div>`
      : `<div class="factory-carousel">${slides}</div>`;
    return `<section class="home-section home-factory" data-module="factory">
      <div class="section-head section-head-dark"><h2>${esc(title || HEADINGS.factory[0])}</h2><p>${esc(safeTag(module.englishTitle) || HEADINGS.factory[1])}</p></div>
      ${mediaIds.length ? carousel : ''}
      ${description ? `<p class="factory-desc">${esc(description)}</p>` : ''}
    </section>`;
  }

  function home({ overview }) {
    const homeData = overview?.home || {};
    const sections = [];
    for (const { key, module } of homeModules(homeData)) {
      if (key === 'hero') {
        sections.push(hero(module));
        continue;
      }
      if (module.enabled !== true) continue;
      const html = key === 'business' ? business(module)
        : key === 'categories' ? categories(module)
          : key === 'featured' ? featured(module)
            : key === 'cooperation' ? cooperation(module)
              : key === 'factory' ? factory(module, overview?.assets || []) : '';
      if (html) sections.push(html);
    }
    return `<div class="home-view" data-view="home">${sections.join('')}</div>`;
  }

  function skeletonCards(count = 4) {
    return `<div class="product-grid" aria-hidden="true">${Array.from({ length: count }, () => `<div class="product-card skeleton-card"><span class="skeleton-photo"></span><span class="skeleton-line"></span><span class="skeleton-line short"></span></div>`).join('')}</div>`;
  }

  function products({ tags, tagId, items, loading, error }) {
    const tagList = list(tags);
    const productList = list(items);
    const tabs = tagList.length ? `<div class="tag-tabs" role="tablist" aria-label="展示栏目">${tagList.map(tag =>
      `<button type="button" class="tag-tab" role="tab" data-action="select-tag" data-tag-id="${esc(tag.id)}" aria-selected="${tag.id === tagId ? 'true' : 'false'}">
        <span class="tag-name">${esc(tag.name)}</span><span class="tag-count">${esc(tag.count)}</span>
      </button>`).join('')}</div>` : '';
    let body;
    if (loading) {
      body = `<div class="products-loading" role="status"><div class="state-line"><span class="spinner" aria-hidden="true"></span>正在加载款式</div>${skeletonCards(4)}</div>`;
    } else if (error) {
      body = `<div class="state-inline" role="alert"><p>${esc(error)}</p><button type="button" class="ghost-button" data-action="retry-products">重试</button></div>`;
    } else if (productList.length) {
      body = `<div class="product-grid">${productList.map((item, index) => {
        const mediaId = mediaIdOf(list(item.mediaIds)[0]);
        const sku = safeTag(item.sku);
        return `<article class="product-card">
          <button type="button" class="product-card-button" data-action="open-product" data-product-id="${esc(item.id)}">
            <span class="product-photo">${mediaId ? mediaImage(mediaId, { alt: item.name, index, lazy: index >= 4 }) : `<span class="photo-placeholder">${icon('image')}</span>`}</span>
            <span class="product-meta"><span class="product-name">${esc(item.name)}</span>${sku ? `<span class="product-sku">${esc(sku)}</span>` : ''}</span>
          </button>
        </article>`;
      }).join('')}</div>`;
    } else {
      body = `<div class="empty-state"><p>${tagList.length ? '该系列暂无款式' : '暂无可展示款式'}</p><p class="empty-hint">联系获取完整图册与报价。</p></div>`;
    }
    return `<div class="products-view" data-view="products">
      ${tabs}
      <div class="products-body">${body}</div>
      <div class="products-foot">
        <p>仅展示部分当季精选 · 联系获取完整图册与报价</p>
        <button type="button" class="ghost-button contact-link" data-action="go-contact">联系我们</button>
      </div>
    </div>`;
  }

  function detail({ detail: detailState, favorites }) {
    const item = detailState.item || {};
    const kind = detailState.kind === 'featured' ? 'featured' : 'product';
    const name = safeTag(item.name) || safeTag(item.title) || '款式';
    const sku = safeTag(item.sku);
    const description = safeTag(item.description);
    const mediaIds = list(item.mediaIds).map(mediaIdOf).filter(Boolean);
    const favorited = kind === 'product' && Array.isArray(favorites) && favorites.includes(item.id);
    const gallery = mediaIds.length
      ? `<div class="gallery-wrap">
          <div class="gallery" data-gallery tabindex="0" aria-label="${esc(name)}，可左右滑动">
            ${mediaIds.map((id, index) => `<button type="button" class="gallery-slide" data-action="open-lightbox" data-index="${index}" aria-label="放大查看第${index + 1}张">
              <img class="media-img" data-media-id="${esc(id)}" src="${esc(media(id))}" alt="${esc(name)} ${index + 1}" decoding="async" ${index === 0 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"'}>
            </button>`).join('')}
          </div>
          ${mediaIds.length > 1 ? `<div class="gallery-dots" data-dots aria-label="切换图片">${mediaIds.map((_, index) =>
            `<button type="button" class="dot" data-dot="${index}" data-action="gallery-dot" aria-label="第${index + 1}张" aria-pressed="${index === 0 ? 'true' : 'false'}"></button>`).join('')}</div>` : ''}
        </div>`
      : `<div class="gallery-empty">${icon('image')}<span>暂无图片</span></div>`;
    return `<article class="detail-view" data-view="detail" data-detail-kind="${kind}">
      <div class="detail-top">
        <button type="button" class="back-button" data-action="close-detail">${icon('chevron-left')}<span>收起详情</span></button>
      </div>
      ${gallery}
      <div class="detail-copy">
        <h1 class="detail-name">${esc(name)}</h1>
        ${sku ? `<p class="detail-sku">款号 · ${esc(sku)}</p>` : ''}
        ${description ? `<p class="detail-desc">${esc(description)}</p>` : ''}
      </div>
      <div class="detail-actions">
        ${kind === 'product' ? `<button type="button" class="action-button" data-action="favorite" aria-pressed="${favorited ? 'true' : 'false'}">${icon('heart')}<span>${favorited ? '已收藏' : '收藏'}</span></button>` : ''}
        <button type="button" class="action-button" data-action="share">${icon('send')}<span>转发好友</span></button>
        <button type="button" class="action-button primary" data-action="view-contact">${icon('phone')}<span>查看联系方式</span></button>
      </div>
    </article>`;
  }

  function favoritesSection(items) {
    const favorites = list(items);
    return `<section class="favorites-section" aria-labelledby="favorites-title">
      <div class="favorites-head">
        <h2 id="favorites-title">已收藏款式清单</h2>
        ${favorites.length ? `<button type="button" class="ghost-button copy-favorites" data-action="copy-favorites">${icon('copy')}<span>复制全部款号</span></button>` : ''}
      </div>
      ${favorites.length ? `<ul class="favorites-list" aria-labelledby="favorites-title">${favorites.map(item => {
        const mediaId = mediaIdOf(list(item.mediaIds)[0]);
        const sku = safeTag(item.sku);
        return `<li class="favorite-item" data-product-id="${esc(item.id)}">
          <button type="button" class="favorite-main" data-action="open-favorite" data-product-id="${esc(item.id)}">
            <span class="favorite-thumb">${mediaId ? mediaImage(mediaId, { alt: item.name }) : icon('image')}</span>
            <span class="favorite-copy"><strong>${esc(item.name)}</strong>${sku ? `<small>${esc(sku)}</small>` : ''}</span>
          </button>
          <button type="button" class="favorite-remove" data-action="remove-favorite" data-product-id="${esc(item.id)}" aria-label="取消收藏 ${esc(item.name)}">${icon('x')}<span>取消</span></button>
        </li>`;
      }).join('')}</ul>` : '<div class="favorites-empty"><p>暂无收藏，在款式详情中点击收藏。</p></div>'}
    </section>`;
  }

  function contact({ overview, state }) {
    const heroModule = overview?.home?.modules?.hero || {};
    const locked = state.loading !== true && state.locked !== false;
    const contactValue = state.contact || {};
    const tel = String(contactValue.phone || '').replace(/[^\d+]/g, '');
    const qrMediaId = mediaIdOf(contactValue.qrMediaId);
    const qrUrl = state.qrUrl || '';
    const qrReady = Boolean(qrMediaId && qrUrl);
    if (state.loading) {
      return `<div class="contact-view" data-view="contact">
        <div class="contact-loading" role="status"><span class="spinner" aria-hidden="true"></span><span>正在读取联系方式</span></div>
      </div>`;
    }
    if (state.error) {
      return `<div class="contact-view" data-view="contact">
        <div class="state-inline" role="alert"><p>${esc(state.error)}</p><button type="button" class="ghost-button" data-action="retry-contact">重试</button></div>
      </div>`;
    }
    const cardHtml = locked
      ? `<section class="contact-card is-locked" aria-label="电子名片">
          <header class="contact-head">
            <p class="contact-english">${esc(heroModule.englishName || '')}</p>
            <h2 class="contact-brand">${esc(heroModule.name || overview?.merchantName || '名片')}</h2>
            ${heroModule.slogan ? `<p class="contact-slogan">${esc(heroModule.slogan)}</p>` : ''}
          </header>
          <div class="locked-panel">
            <span class="locked-lock">${lockIcon()}</span>
            <button type="button" class="primary-button open-questionnaire" data-action="open-questionnaire">填写问卷查看联系方式</button>
          </div>
        </section>`
      : `<section class="contact-card is-unlocked${qrReady ? ' has-qr' : ''}" aria-label="电子名片">
          <header class="contact-head">
            <p class="contact-english">${esc(heroModule.englishName || '')}</p>
            <h2 class="contact-brand">${esc(heroModule.name || overview?.merchantName || '名片')}</h2>
            ${heroModule.slogan ? `<p class="contact-slogan">${esc(heroModule.slogan)}</p>` : ''}
          </header>
          ${qrReady ? `<img class="contact-qr" data-qr-media-id="${esc(qrMediaId)}" alt="联系二维码" decoding="async" loading="eager" fetchpriority="high" src="${esc(qrUrl)}">` : ''}
          <dl class="contact-info">
            ${contactValue.name ? `<div class="contact-row"><dt>联系人</dt><dd class="contact-name">${esc(contactValue.name)}</dd></div>` : ''}
            ${contactValue.phone ? `<div class="contact-row contact-row-phone"><dt>电话</dt><dd class="contact-phone-cell">${tel ? `<a class="contact-phone" data-inline-link href="tel:${esc(tel)}">${esc(contactValue.phone)}</a>` : `<span class="contact-phone">${esc(contactValue.phone)}</span>`}${tel ? `<button type="button" class="contact-copy-phone" data-action="copy-phone" aria-label="复制电话号码">${icon('copy')}</button>` : ''}</dd></div>` : ''}
            ${contactValue.wechatId ? `<div class="contact-row"><dt>微信</dt><dd class="contact-wechat">${esc(contactValue.wechatId)}</dd></div>` : ''}
            ${contactValue.address ? `<div class="contact-row"><dt>地址</dt><dd class="contact-address">${esc(contactValue.address)}</dd></div>` : ''}
          </dl>
          <div class="contact-actions">
            ${tel ? `<a class="contact-action" data-action="call-phone" href="tel:${esc(tel)}">${icon('phone')}<span>拨打电话</span></a>` : ''}
            ${contactValue.wechatId ? `<button type="button" class="contact-action" data-action="copy-wechat">${icon('copy')}<span>复制微信号</span></button>` : ''}
            <button type="button" class="contact-action" data-action="share-card">${icon('send')}<span>转发名片</span></button>
          </div>
        </section>`;
    return `<div class="contact-view" data-view="contact">
      ${cardHtml}
      ${favoritesSection(state.favoritesItems)}
    </div>`;
  }

  function questionnaire(questionnaire) {
    const fields = list(questionnaire?.fields).filter(field => field && typeof field === 'object');
    return `<div class="overlay" data-mask data-dialog="questionnaire">
      <form class="dialog-panel questionnaire" role="dialog" aria-modal="true" aria-labelledby="questionnaire-title" novalidate>
        <header class="dialog-head">
          <h2 id="questionnaire-title">查看联系方式</h2>
          <button type="button" class="icon-button" data-action="close-questionnaire" aria-label="关闭">${icon('x')}</button>
        </header>
        <div class="dialog-body">
          <p class="dialog-lead">提交后即可查看联系方式。</p>
          ${fields.map(field => `<label class="field">
            <span class="field-label">${esc(field.label)}${field.required ? ' <span class="required-mark" aria-hidden="true">*</span>' : ''}</span>
            <textarea class="field-input" name="${esc(field.id)}" data-field-id="${esc(field.id)}" maxlength="300" rows="2" placeholder="请输入${esc(field.label)}"${field.required ? ' required aria-required="true"' : ''}></textarea>
          </label>`).join('')}
          <p class="form-error" role="alert" hidden></p>
        </div>
        <footer class="dialog-foot">
          <button type="submit" class="primary-button submit-questionnaire" data-action="submit-questionnaire">提交并查看</button>
        </footer>
      </form>
    </div>`;
  }

  function lightbox({ name, src }) {
    return `<div class="overlay lightbox" data-mask data-dialog="lightbox" role="dialog" aria-modal="true" aria-label="查看大图">
      <button type="button" class="icon-button lightbox-close" data-action="close-lightbox" aria-label="关闭大图">${icon('x')}</button>
      <img class="lightbox-image" src="${esc(src)}" alt="${esc(name)}" decoding="async" loading="eager">
    </div>`;
  }

  function posterLoading() {
    return `<div class="overlay poster-overlay" data-mask data-dialog="poster">
      <div class="poster-loading" role="status"><span class="spinner" aria-hidden="true"></span><span>正在生成海报</span></div>
    </div>`;
  }

  function posterResult({ dataUrl, style, brandName }) {
    return `<div class="overlay poster-overlay" data-mask data-dialog="poster">
      <section class="poster-panel" role="dialog" aria-modal="true" aria-labelledby="poster-title">
        <header class="poster-head">
          <h2 id="poster-title">名片海报</h2>
        </header>
        <img class="poster-image" data-poster-style="${esc(style)}" alt="名片海报：${esc(brandName)}" src="${dataUrl}" decoding="async" loading="eager">
        <p class="poster-tip">长按上方海报保存图片或直接转发</p>
        <div class="poster-actions">
          <button type="button" class="ghost-button poster-close" data-action="close-poster">${icon('x')}<span>关闭</span></button>
        </div>
      </section>
    </div>`;
  }

  function posterError(message) {
    return `<div class="overlay poster-overlay" data-mask data-dialog="poster">
      <section class="poster-panel poster-panel-error" role="dialog" aria-modal="true" aria-labelledby="poster-error-title">
        <h2 id="poster-error-title" class="sr-only">名片海报</h2>
        <p class="form-error" role="alert">${esc(message || '海报生成失败，请重试。')}</p>
        <div class="poster-actions">
          <button type="button" class="primary-button" data-action="close-poster">关闭</button>
        </div>
      </section>
    </div>`;
  }

  const loading = () => `<div class="loading-screen" role="status">
    <div class="skeleton-hero" aria-hidden="true"></div>
    <div class="loading-line"><span class="spinner" aria-hidden="true"></span><span>正在加载名片</span></div>
  </div>`;

  const error = message => `<div class="state-screen" role="alert">
    <p class="state-title">${esc(message || '这张名片不存在或已停用。')}</p>
    <button type="button" class="ghost-button" data-action="retry-load">重试</button>
  </div>`;

  return { home, products, detail, contact, questionnaire, lightbox, posterLoading, posterResult, posterError, loading, error };
}
