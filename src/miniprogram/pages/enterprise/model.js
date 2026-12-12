const { configFor, moduleTitle } = require('../../lib/ui-config');

const modules = ['intro', 'services', 'series', 'cases', 'qualifications'].map(key => ({key}));
function configuredModules(company, uiConfig = configFor(company)) {
  return modules.map(row => ({...row, title: moduleTitle(company, row.key, uiConfig)}));
}

function makeDraft(company = {}) {
  const { name, englishName = '', slogan = '', description = '' } = company;
  const draft = { name, englishName, slogan, description };
  modules.forEach(({ key }) => {
    const section = company[key];
    const enabled = section?.enabled ?? true;
    draft[key] = key === 'intro'
      ? { enabled, mediaIds: [...(section?.mediaIds || [])] }
      : { enabled, items: (section?.items || []).map(item => ({ ...item, mediaIds: [...(item.mediaIds || [])] })) };
    // 保存整个 profile 时必须透传自定义标题，包括用户明确保存的空字符串。
    if (section && Object.prototype.hasOwnProperty.call(section, 'title')) draft[key].title = section.title;
  });
  return draft;
}

function mediaList(ids, assets) {
  return ids.map(id => assets[id]).filter(Boolean);
}

function makeCompanyView(company, assets = {}, uiConfig = configFor(company)) {
  const draft = makeDraft(company);
  const { name, englishName, slogan } = draft;
  const intro = draft.intro.enabled ? mediaList(draft.intro.mediaIds, assets) : [];
  const introMedia = [...intro.filter(asset => asset.kind !== 'video'), ...intro.filter(asset => asset.kind === 'video')];
  const titles = Object.fromEntries(configuredModules(company, uiConfig).map(({ key, title }) => [key, title]));
  const view = { name, englishName, slogan, introMedia, titles, description: draft.intro.enabled ? draft.description : '' };
  modules.slice(1).forEach(({ key }) => {
    const section = draft[key];
    view[key] = section.enabled ? section.items.filter(item => item.title.trim() && (key !== 'qualifications' || item.mediaIds.length)).map(item => {
      const media = mediaList(item.mediaIds, assets);
      return { ...item, media, cover: media[0] || null };
    }) : [];
  });
  view.groups = modules.slice(2).map(({ key }) => ({ key, title: titles[key], items: view[key] }));
  view.hasContent = Boolean(view.description || view.introMedia.length || view.services.length || view.groups.some(group => group.items.length));
  return view;
}

module.exports = { makeCompanyView, mediaList };
