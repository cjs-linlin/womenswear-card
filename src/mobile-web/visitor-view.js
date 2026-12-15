// Shared pure HTML renderers for the merchant visitor preview and the public
// visitor H5 page. Markup and classes match the existing visitor preview.
export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export const icon = name => `<img class="icon" src="/admin/assets/lucide/${esc(name)}.svg" alt="" aria-hidden="true">`;
const keys = ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'];
const headings = { business: ['主营业务', 'OUR BUSINESS'], categories: ['生产品类', 'PRODUCT CATEGORIES'], featured: ['主打款式', 'FEATURED STYLES'], cooperation: ['合作须知', 'COOPERATION'] };
const h5Headings = { business: ['风格方向', 'STYLE'], categories: ['作品分类', 'COLLECTIONS'], featured: ['精选主打', 'FEATURED'], cooperation: ['作品说明', 'NOTES'] };
const businessIcons = new Set(['scissors', 'shirt', 'factory', 'boxes', 'truck', 'package', 'ruler', 'gem', 'warehouse', 'shopping-bag', 'palette', 'pen-tool', 'swatch-book', 'tags', 'pencil-ruler', 'badge-check', 'handshake', 'heart', 'sparkles']);
const empty = message => `<p class="vp-empty" role="status">${esc(message)}</p>`;

export function previewHomeModules(value) {
  const home = value?.home || {};
  const order = [...new Set([...(home.moduleOrder || []), ...keys])].filter(key => keys.includes(key));
  return order.map(key => ({ ...home.modules?.[key], key, enabled: key === 'hero' || home.modules?.[key]?.enabled === true }));
}

export function createVisitorView({ mediaUrl, variant = 'preview' }) {
  const isH5 = variant === 'h5';
  const headingMap = isH5 ? { ...headings, ...h5Headings } : headings;
  const sectionHeading = (key, module) => `<div class="vp-section-heading"><h2>${esc(module.title || headingMap[key][0])}</h2><p>${esc(module.englishTitle || headingMap[key][1])}</p></div>`;
  function media(ids = [], assets = [], { gallery = false, name = '', kind = '' } = {}) {
    if (!ids.length) return `<div class="vp-media-empty">${icon('image')}</div>`;
    const images = ids.map((id, index) => {
      const asset = assets.find(value => value.id === id), video = asset?.kind === 'video';
      return video ? `<video class="vp-slide" src="${mediaUrl(id)}" controls playsinline preload="metadata" aria-label="${esc(name || '工厂视频')}"></video>` : `<img class="vp-slide" src="${mediaUrl(id)}" alt="${esc(name)}${gallery ? ` ${index + 1}` : ''}" ${index ? 'loading="lazy"' : ''}>`;
    }).join('');
    return `<div class="vp-gallery-wrap ${kind}"><div class="vp-gallery" ${gallery ? 'tabindex="0"' : ''} aria-label="${esc(name || '展示图片')}，可左右滑动">${images}</div>${ids.length > 1 ? `<div class="vp-dots" aria-label="切换图片">${ids.map((_, index) => `<button type="button" data-vp-slide="${index}" aria-label="第${index + 1}张" aria-pressed="${index === 0}"></button>`).join('')}</div>` : ''}</div>`;
  }

  function products({ products: items, categories, category }) {
    const selected = items.filter(item => !category || item.categoryId === category);
    return `<div class="vp-filters" role="group" aria-label="款式分类">${[{ id: '', name: '全部' }, ...categories].map(item => `<button type="button" data-vp-category="${esc(item.id)}" aria-pressed="${item.id === category}">${esc(item.name)}</button>`).join('')}</div><div class="vp-products">${selected.map(item => `<button type="button" class="vp-product" data-vp-product="${esc(item.id)}"><div class="vp-product-photo">${item.mediaIds?.length ? `<img src="${mediaUrl(item.mediaIds[0])}" alt="${esc(item.name)}" loading="lazy">` : icon('image')}</div><div class="vp-product-copy"><h2>${esc(item.name)}</h2>${categories.find(row => row.id === item.categoryId)?.name ? `<p>${esc(categories.find(row => row.id === item.categoryId).name)}</p>` : ''}</div></button>`).join('')}</div>${!selected.length ? empty('暂无款式') : ''}`;
  }

  function home(data) {
    return previewHomeModules(data).filter(module => module.enabled).map(module => {
      const { key } = module, items = module.items || [], assets = data.assets || [];
      if (key === 'hero') {
        const subline = isH5 ? (module.description || module.slogan) : module.slogan;
        const below = isH5 ? '' : (module.description ? `<p class="vp-hero-description">${esc(module.description)}</p>` : '');
        return `<section class="vp-hero" data-vp-module="hero">${media(module.mediaIds, assets, { kind: 'vp-hero-media', name: module.name })}<div class="vp-hero-shade"></div><div class="vp-hero-copy">${module.englishName ? `<p>${esc(module.englishName)}</p>` : ''}<h2>${esc(module.name)}</h2><span></span>${subline ? `<p>${esc(subline)}</p>` : ''}</div></section>${below}`;
      }
      if (key === 'factory') return module.mediaIds?.length || module.title || module.description ? `<section class="vp-factory" data-vp-module="factory">${media(module.mediaIds, assets, { gallery: true, kind: 'vp-factory-media', name: module.title })}<div class="vp-factory-copy"><h2>${esc(module.title || '工厂实力')}</h2><p>${esc(module.description)}</p></div></section>` : '';
      if (!items.length) return '';
      let content = '';
      if (key === 'business') content = `<div class="vp-business-grid ${items.length > 4 ? 'vp-business-many' : ''}">${items.map(item => `<div>${icon(businessIcons.has(item.icon) ? item.icon : 'scissors')}<p>${esc(item.title)}</p></div>`).join('')}</div>`;
      if (key === 'categories') content = `<div class="vp-category-strip" tabindex="0" aria-label="生产品类，可左右滑动">${items.map((item, index) => `<button type="button" class="vp-category-card" data-vp-item="${index}" data-vp-key="categories">${item.mediaIds?.[0] ? `<img src="${mediaUrl(item.mediaIds[0])}" alt="${esc(item.title)}" loading="lazy">` : ''}<span class="vp-category-shade"></span><span class="vp-category-copy"><strong>${esc(item.title)}</strong><small>${esc(item.description)}</small></span></button>`).join('')}</div>${isH5 ? '<button type="button" class="vp-outline" data-vp-all-products>查看全部作品</button>' : ''}`;
      if (key === 'featured') content = `<div class="vp-featured-strip" tabindex="0" aria-label="主打款式，可左右滑动">${items.map((item, index) => `<div class="vp-featured-item">${media(item.mediaIds, assets, { name: item.title })}<h3>${esc(item.title)}</h3><p>${esc(item.description)}</p><button type="button" class="vp-outline" data-vp-key="featured" data-vp-item="${index}">查看详情</button></div>`).join('')}</div>`;
      if (key === 'cooperation') content = `<div class="vp-cooperation-rows">${items.map(item => `<div><span>${esc(item.title)}</span><p>${esc(item.description)}</p></div>`).join('')}</div>${isH5 ? '' : '<button type="button" class="vp-outline" data-vp-contact>联系合作</button>'}`;
      return `<section class="vp-section vp-${key}" data-vp-module="${key}">${sectionHeading(key, module)}${content}</section>`;
    }).join('');
  }

  function contact({ contact: value, hero }) {
    if (isH5) return `<div class="vp-contact-page"><section class="vp-contact-card vh-contact-card"><header><h2>${esc(value.name || hero.name)}</h2>${hero.englishName ? `<p>${esc(hero.englishName)}</p>` : ''}${hero.slogan ? `<small>${esc(hero.slogan)}</small>` : ''}</header>${value.qrMediaId ? `<img class="vp-qr" src="${mediaUrl(value.qrMediaId)}" alt="联系二维码">` : ''}<div class="vp-contact-info">${value.phone ? `<p class="vp-contact-phone">${esc(value.phone)}</p>` : ''}${value.wechatId ? `<p>微信号 · ${esc(value.wechatId)}</p>` : ''}${value.address ? `<p class="vp-contact-address">${esc(value.address)}</p>` : ''}</div><div class="vp-contact-actions">${value.phone ? `<button type="button" data-vp-passive="拨打电话">${icon('phone')}拨打电话</button>` : ''}${value.wechatId ? `<button type="button" data-vp-passive="复制微信号">${icon('copy')}复制微信号</button>` : ''}<button type="button" data-vp-passive="转发名片">${icon('send')}转发名片</button></div></section></div>`;
    return `<div class="vp-contact-page"><section class="vp-contact-card"><header><h2>${esc(hero.name)}</h2>${hero.englishName ? `<p>${esc(hero.englishName)}</p>` : ''}</header>${value.qrMediaId ? `<img class="vp-qr" src="${mediaUrl(value.qrMediaId)}" alt="联系二维码">` : ''}<div class="vp-contact-info">${value.name ? `<p>联系人 ${esc(value.name)}</p>` : ''}${value.phone ? `<p class="vp-contact-phone">${esc(value.phone)}</p>` : ''}${value.wechatId ? `<p>微信号 ${esc(value.wechatId)}</p>` : ''}${value.address ? `<p class="vp-contact-address">${esc(value.address)}</p>` : ''}</div><div class="vp-contact-actions">${value.phone ? `<button type="button" data-vp-passive="拨打电话">${icon('phone')}拨打电话</button>` : ''}${value.wechatId ? `<button type="button" data-vp-passive="复制微信号">${icon('copy')}复制微信号</button>` : ''}</div></section></div>`;
  }

  function detail({ item, assets, categoryName = '' }) {
    const tag = isH5 && categoryName ? `<p class="vp-detail-tag">${esc(categoryName)}</p>` : '';
    return `<article class="vp-detail"><button type="button" class="vp-detail-back" data-vp-back>${icon('chevron-left')}收起详情</button>${media(item.mediaIds, item.assets || assets, { gallery: true, name: item.name || item.title, kind: 'vp-detail-media' })}<div class="vp-detail-copy"><h2>${esc(item.name || item.title)}</h2>${tag}${item.description ? `<p>${esc(item.description)}</p>` : ''}</div></article>`;
  }

  return { media, products, home, contact, detail };
}
