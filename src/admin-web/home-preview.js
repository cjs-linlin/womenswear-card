import { element, homeIds, homeLabels } from './admin-api.js';
import { businessIcons } from './icon-catalog.js';

export function brandHeaderText(config, home) {
  const hero = home?.modules?.hero || {};
  return [config?.navBrandTitle, hero.englishName, hero.name].find(value => typeof value === 'string' && value.trim())?.trim() || '';
}

export function renderHomePreview(container, home, config, mediaUrl, assets = []) {
  const root = element('div', { className: 'phone-page' });
  const brand = brandHeaderText(config, home);
  root.append(element('div', { className: 'phone-brand' }, brand ? `— ${brand} —` : ''));
  const order = home.moduleOrder || homeIds;
  for (const id of order) {
    const data = home.modules?.[id];
    if (!data || (id !== 'hero' && data.enabled === false)) continue;
    const section = element('section', { className: 'phone-module phone-' + id });
    const heading = element('header'); heading.append(element('small', {}, config.homeModules?.[id]?.subtitleEn || ''), element('h3', {}, config.homeModules?.[id]?.titleZh || homeLabels[homeIds.indexOf(id)]));
    const image = (ids, parent, alt) => { if (ids?.length) { const asset = assets.find(asset => asset.id === ids[0]); parent.append(asset?.kind === 'video' ? element('video', { src: mediaUrl(ids[0]), controls: true, preload: 'metadata', poster: asset.hasPoster ? mediaUrl(ids[0], true) : undefined }) : element('img', { src: mediaUrl(ids[0]), alt, loading: 'lazy' })); } };
    if (id === 'hero') {
      image(data.mediaIds, section, data.name || '品牌门面'); const copy = element('div', { className: 'phone-hero-copy' });
      copy.append(element('small', {}, data.englishName || ''), element('h2', {}, data.name || '品牌名称'), element('p', {}, data.slogan || ''), element('p', {}, data.description || '')); section.append(copy);
    } else if (id === 'factory') {
      const title = data.title || config.homeModules?.factory?.titleZh || homeLabels[homeIds.indexOf(id)] || '工厂实力';
      const english = data.englishTitle || config.homeModules?.factory?.subtitleEn || 'FACTORY';
      const factoryHeading = element('header');
      factoryHeading.append(element('h3', {}, title), element('small', {}, english));
      section.append(factoryHeading);
      image(data.mediaIds, section, title);
      if (data.description) section.append(element('p', { className: 'phone-factory-desc' }, data.description));
    } else {
      section.append(heading);
      const grid = element('div', { className: 'phone-items', ...(id === 'categories' ? { tabindex: 0, 'aria-label': '生产品类，可左右滑动' } : {}) });
      for (const item of data.items || []) {
        const card = element('div', { className: 'phone-item' });
        if (id === 'business') { const icon = businessIcons.find(icon => icon.key === item.icon); if (icon) card.append(element('img', { src: icon.src, alt: '', className: 'business-icon' })); }
        else image(item.mediaIds, card, item.title);
        const copy = id === 'categories' ? element('div', { className: 'phone-category-copy' }) : card;
        copy.append(element('strong', {}, item.title), element('p', {}, item.description || '')); if (copy !== card) card.append(copy); grid.append(card);
      }
      section.append(grid);
    }
    root.append(section);
  }
  const nav = element('nav', { className: 'phone-nav', 'aria-label': '预览导航' });
  for (const [key, label] of Object.entries(config.tabs || { company: '介绍', products: '展示', contact: '联系' })) nav.append(element('span', { 'data-nav': key }, label));
  root.append(nav); container.replaceChildren(root);
}
