const { iconSource, businessIcons } = require('./icons');

const HOME_MODULE_IDS = Object.freeze(['hero', 'business', 'categories', 'featured', 'factory', 'cooperation']);
const TITLES = ['品牌门面', '主营业务', '生产品类', '主打款式', '工厂实力', '合作须知'];
const ENGLISH = ['BRAND', 'BUSINESS', 'CATEGORIES', 'FEATURED', 'FACTORY', 'COOPERATION'];
const copy = value => value == null ? value : JSON.parse(JSON.stringify(value));
const text = value => typeof value === 'string' ? value : '';
const ids = value => Array.isArray(value) ? value.filter(id => typeof id === 'string' && id) : [];

function moduleOrder(home) {
  const result = [...new Set((home?.moduleOrder || []).filter(id => HOME_MODULE_IDS.includes(id)))];
  return [...result, ...HOME_MODULE_IDS.filter(id => !result.includes(id))];
}
function moduleMeta(id, config = {}) {
  const index = HOME_MODULE_IDS.indexOf(id);
  const row = config.homeModules?.[id] || {};
  return { id, title: text(row.titleZh) || TITLES[index], englishTitle: typeof row.subtitleEn === 'string' ? row.subtitleEn : ENGLISH[index] };
}
function moduleDraft(home, key) {
  const raw = home?.modules?.[key] || {};
  const enabled = key === 'hero' || (typeof raw.enabled === 'boolean' ? raw.enabled : !['factory', 'cooperation'].includes(key));
  if (key === 'hero') return { enabled: true, name: text(raw.name), englishName: text(raw.englishName), slogan: text(raw.slogan), description: text(raw.description), mediaIds: ids(raw.mediaIds) };
  if (key === 'factory') return { enabled, title: text(raw.title), description: text(raw.description), mediaIds: ids(raw.mediaIds) };
  return { enabled, items: (raw.items || []).map(item => ({ id: text(item.id), title: text(item.title), ...(key === 'business' ? { icon: text(item.icon) } : key === 'cooperation' ? { description: text(item.description) } : { description: text(item.description), mediaIds: ids(item.mediaIds) }) })) };
}
function layoutDraft(home) { return { moduleOrder: moduleOrder(home), visibility: Object.fromEntries(HOME_MODULE_IDS.map(id => [id, id === 'hero' || home?.modules?.[id]?.enabled !== false])) }; }
function withLayout(home, layout) {
  const result = copy(home);
  result.moduleOrder = [...layout.moduleOrder];
  result.modules = { ...result.modules };
  HOME_MODULE_IDS.forEach(id => { result.modules[id] = { ...result.modules[id], enabled: id === 'hero' || layout.visibility[id] }; });
  return result;
}
function moveItem(items, from, to) {
  const result = [...items];
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= result.length || to >= result.length) return result;
  const [item] = result.splice(from, 1); result.splice(to, 0, item); return result;
}
function newItemId() { return 'home-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }
function copyProduct(product) {
  return { id: newItemId(), title: text(product.name || product.title), description: '', mediaIds: ids(product.mediaIds).slice(0, 1) };
}
function assertModule(key, value, media = {}) {
  if (!HOME_MODULE_IDS.includes(key)) throw new Error('首页模块不存在。');
  if (typeof value?.enabled !== 'boolean') throw new Error('模块状态不正确。');
  const check = (value, limit, label, required) => {
    if (typeof value !== 'string' || value.trim().length > limit || (required && !value.trim())) throw new Error(label + (required && !value?.trim() ? '不能为空。' : '超出长度限制。'));
  };
  const mediaCheck = (value, max) => { if (!Array.isArray(value) || value.length > max || new Set(value).size !== value.length || value.some(id => typeof id !== 'string' || !/^[-\w]{1,128}$/.test(id))) throw new Error('媒体数量或内容不正确。'); };
  if (key === 'hero') {
    if (value.enabled !== true) throw new Error('品牌门面必须显示。');
    check(value.name, 100, '品牌名称', true); check(value.englishName, 100, '英文名称'); check(value.slogan, 20, '一句话简介'); check(value.description, 1000, '简介'); mediaCheck(value.mediaIds, 3);
    if (value.mediaIds.some(id => media[id]?.kind === 'video')) throw new Error('品牌门面仅支持图片。');
  } else if (key === 'factory') {
    check(value.title, 100, '实力标题'); check(value.description, 60, '补充简述'); mediaCheck(value.mediaIds, 3);
    if (value.mediaIds.some(id => media[id]?.kind === 'video') && value.mediaIds.length !== 1) throw new Error('工厂素材支持一个视频或一至三张图片。');
  } else {
    if (!Array.isArray(value.items) || value.items.length > (key === 'business' ? 6 : 30)) throw new Error('条目数量已达上限。');
    if (new Set(value.items.map(row => row.id)).size !== value.items.length) throw new Error('条目重复，请重新添加。');
    value.items.forEach(row => {
      if (!/^[-\w]{1,128}$/.test(row.id)) throw new Error('条目标识不正确。');
      check(row.title, 100, '名称', true);
      if (key === 'business') { check(row.icon, 80, '图标'); if (row.icon && !businessIcons.some(icon => icon.key === row.icon)) throw new Error('请选择内置图标。'); }
      else { check(row.description, key === 'cooperation' ? 1000 : 20, '说明'); if (key !== 'cooperation') mediaCheck(row.mediaIds, 1); }
    });
  }
  return copy(value);
}

// Legacy material is a read-only projection. Every item/media remains visible;
// none of these values enters moduleDraft or any save payload.
function legacySections(legacy) {
  if (!legacy || typeof legacy !== 'object') return [];
  const result = ['intro', 'services', 'series', 'cases', 'qualifications'].map(key => {
    const raw = legacy[key];
    if (!raw || raw.enabled === false) return null;
    const items = (Array.isArray(raw.items) ? raw.items : []).map((item, index) => ({
      id: text(item.id) || key + '-' + index, title: text(item.title || item.name), description: text(item.description || item.content), mediaIds: ids(item.mediaIds),
    }));
    return { id: key, title: text(raw.title), description: text(raw.description) || (key === 'intro' ? text(legacy.description) : ''), mediaIds: ids(raw.mediaIds), items };
  }).filter(row => row && (row.description || row.mediaIds.length || row.items.length));
  if (!legacy.intro && text(legacy.description)) result.unshift({ id: 'intro', title: '', description: text(legacy.description), mediaIds: [], items: [] });
  return result;
}
function makeHomeView(home, company = {}, uiConfig = {}) {
  const source = home?.home || home || {};
  // Published snapshots contain only selected modules. The management helper
  // above completes six slots; a display projection must never widen its input.
  const available = HOME_MODULE_IDS.filter(id => source.modules?.[id] && typeof source.modules[id] === 'object');
  const order = Array.isArray(source.moduleOrder)
    ? [...new Set(source.moduleOrder.filter(id => available.includes(id)))] : available;
  const modules = order.map(id => {
    const draft = moduleDraft(source, id);
    const meta = moduleMeta(id, uiConfig);
    return { ...meta, ...draft, title: id === 'factory' ? draft.title || meta.title : meta.title, hasContent: id === 'hero' || (id === 'factory' ? Boolean(draft.title || draft.description || draft.mediaIds.length) : draft.items.length > 0), ...(draft.items ? { items: draft.items.map(row => ({ ...row, iconSrc: id === 'business' ? iconSource(row.icon) : '' })) } : {}) };
  });
  const hero = modules.find(row => row.id === 'hero') || null;
  const legacy = legacySections(source.legacy);
  if (hero) {
    hero.name = hero.name || text(company.name);
    hero.englishName = hero.englishName || text(company.englishName);
    hero.slogan = hero.slogan || text(company.slogan);
    hero.description = hero.description || text(company.description);
    if (!hero.mediaIds.length && source.legacy?.intro?.enabled !== false) hero.mediaIds = ids(source.legacy?.intro?.mediaIds);
    hero.showDescription = Boolean(hero.description) && !legacy.some(row => row.description === hero.description);
  }
  return { schemaVersion: 2, moduleOrder: order, hero, modules, legacySections: legacy };
}
module.exports = { HOME_MODULE_IDS, moduleOrder, moduleMeta, moduleDraft, layoutDraft, withLayout, moveItem, newItemId, copyProduct, assertModule, makeHomeView, copy };
