const { configFor, moduleTitle } = require('../../lib/ui-config');

const modules = [
  { key: 'intro', mediaLimit: 20 },
  {
    key: 'services', noun: '内容', unit: '项内容',
    mediaLabel: '展示图片', mediaLimit: 9, titlePlaceholder: '请输入内容名称',
    descriptionLabel: '内容说明（选填）', descriptionPlaceholder: '填写具体内容或补充说明。',
  },
  {
    key: 'series', noun: '作品', unit: '个作品',
    mediaLabel: '封面与作品图片', mediaLimit: 20, titlePlaceholder: '请输入作品名称',
    descriptionLabel: '作品说明（选填）', descriptionPlaceholder: '介绍作品内容、背景或特点。',
  },
  {
    key: 'cases', noun: '项目', unit: '个项目',
    mediaLabel: '项目图片', mediaLimit: 20, titlePlaceholder: '请输入项目名称',
    descriptionLabel: '项目说明（选填）', descriptionPlaceholder: '介绍项目内容、过程或成果。',
  },
  {
    key: 'qualifications', noun: '资料', unit: '份资料',
    mediaLabel: '资料图片', mediaLimit: 1, titlePlaceholder: '请输入资料名称',
    editorHint: '仅上传适合向访客展示的真实材料。',
    editorNote: '上传前请确认资料真实，并遮挡不宜对外公开的信息。',
  },
];

function configuredModules(company, uiConfig = configFor(company)) {
  return modules.map(module => {
    const title = moduleTitle(company, module.key, uiConfig);
    return { ...module, title, editorHeading: title };
  });
}

function makeDraft(company = {}) {
  const { name, englishName = '', slogan = '', description = '' } = company;
  const draft = { name, englishName, slogan, description };
  modules.forEach(({ key }) => {
    const section = company[key];
    const enabled = section?.enabled ?? true;
    draft[key] = key === 'intro'
      ? { enabled, mediaIds: [...(section?.mediaIds || [])] }
      : { enabled, items: (section?.items || []).map(item => ({ ...item, mediaIds: [...item.mediaIds] })) };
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

module.exports = { makeCompanyView, makeDraft, mediaList, modules, configuredModules };
