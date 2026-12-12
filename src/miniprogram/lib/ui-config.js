// 与服务端 local-ui-config.mjs 保持一致；只解析当前账号或当前名片的响应，不缓存配置。
const PRESETS = {
  merchant: {
    tabs: { company: '介绍', products: '展示', contact: '联系' },
    introModules: { intro: '关于我们', services: '主营业务', series: '主打款式', cases: '工厂实力', qualifications: '合作须知' },
    showcase: { showCode: true, codeLabel: '款号', codePlaceholder: '例如：C123', searchPlaceholder: '搜索款式名称或款号' },
    contact: { cardStyle: 'company', questionnaireMode: 'required' },
  },
  personal: {
    tabs: { company: '首页', products: '作品集', contact: '联系' },
    introModules: { intro: '关于我', services: '擅长领域', series: '精选作品', cases: '项目经历', qualifications: '合作流程' },
    showcase: { showCode: false, codeLabel: '编号', codePlaceholder: '选填', searchPlaceholder: '搜索作品名称或标签' },
    contact: { cardStyle: 'personal', questionnaireMode: 'off' },
  },
};
const FIELDS = {
  tabs: { company: 20, products: 20, contact: 20 },
  introModules: { intro: 20, services: 20, series: 20, cases: 20, qualifications: 20 },
  showcase: { showCode: 'boolean', codeLabel: 20, codePlaceholder: 100, searchPlaceholder: 100 },
  contact: { cardStyle: ['company', 'personal'], questionnaireMode: ['required', 'optional', 'off'] },
};
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

function resolveUiConfig(sceneType, rawUiConfig) {
  const preset = PRESETS[sceneType === 'personal' ? 'personal' : 'merchant'];
  let raw = rawUiConfig;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { raw = null; }
  }
  const result = {};
  Object.keys(preset).forEach(section => {
    result[section] = { ...preset[section] };
    if (!isObject(raw) || !own(raw, section) || !isObject(raw[section])) return;
    Object.keys(preset[section]).forEach(key => {
      if (!own(raw[section], key)) return;
      const input = raw[section][key];
      const value = section === 'contact' && key === 'questionnaireMode' && input === 'direct' ? 'off' : input;
      const rule = FIELDS[section][key];
      if (rule === 'boolean') {
        if (typeof value === 'boolean') result[section][key] = value;
      } else if (Array.isArray(rule)) {
        if (rule.includes(value)) result[section][key] = value;
      } else if (typeof value === 'string' && value.trim() && Array.from(value.trim()).length <= rule) {
        result[section][key] = value.trim();
      }
    });
  });
  return result;
}

function configFor(source, fallbackScene) {
  return resolveUiConfig(source?.sceneType || fallbackScene, source?.uiConfig);
}

function moduleTitle(company, key, uiConfig) {
  const title = company?.[key]?.title;
  return typeof title === 'string' && title.trim() && Array.from(title.trim()).length <= 20
    ? title.trim() : resolveUiConfig(undefined, uiConfig).introModules[key];
}

function navigationTabs(uiConfig, owner = false) {
  const { tabs } = resolveUiConfig(undefined, uiConfig);
  const result = [
    { id: 'company', label: tabs.company, icon: 'guest-copy', staticIcon: true },
    { id: 'products', label: tabs.products, icon: 'guest-image', staticIcon: true, message: '暂无内容。' },
    { id: 'contact', label: tabs.contact, icon: 'phone', message: '暂无联系方式。' },
  ];
  if (owner) result.push({ id: 'cards', label: '名片', icon: 'card' });
  return result;
}

const HOME_MODULE_IDS = ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'];
const HOME_TITLES = ['品牌门面', '主营业务', '生产品类', '主打款式', '工厂实力', '合作须知'];
const HOME_SUBTITLES = ['BRAND', 'WHAT WE DO', 'COLLECTIONS', 'FEATURED STYLES', 'FACTORY', 'COOPERATION'];
function resolveUiConfigV2(sceneType, input) {
  let raw = input;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = {}; } }
  const result = resolveUiConfig(sceneType, raw);
  if (typeof raw?.navBrandTitle === 'string' && Array.from(raw.navBrandTitle.trim()).length <= 80) result.navBrandTitle = raw.navBrandTitle.trim();
  result.homeModules = {};
  HOME_MODULE_IDS.forEach((id, index) => {
    const row = isObject(raw?.homeModules?.[id]) ? raw.homeModules[id] : {};
    result.homeModules[id] = {
      titleZh: typeof row.titleZh === 'string' && row.titleZh.trim() ? row.titleZh.trim() : HOME_TITLES[index],
      subtitleEn: typeof row.subtitleEn === 'string' ? row.subtitleEn.trim() : HOME_SUBTITLES[index],
      defaultVisible: id === 'hero' || (typeof row.defaultVisible === 'boolean' ? row.defaultVisible : !['factory', 'cooperation'].includes(id)),
    };
  });
  result.catalogPublicGroups = Array.isArray(raw?.catalogPublicGroups) ? raw.catalogPublicGroups.filter(row => isObject(row)
    && typeof row.id === 'string' && /^[\w-]{1,128}$/.test(row.id) && typeof row.name === 'string'
    && typeof row.enabled === 'boolean' && Number.isSafeInteger(row.order)).map(row => ({ id: row.id, name: row.name, enabled: row.enabled, order: row.order })).sort((a, b) => a.order - b.order) : [];
  return result;
}
function configForV2(source, fallbackScene) { return resolveUiConfigV2(source?.sceneType || fallbackScene, source?.uiConfig || source?.config); }
function navigationTabsV2(uiConfig, owner = false) {
  const tabs = navigationTabs(uiConfig, owner);
  if (!owner && tabs[1].label === PRESETS.merchant.tabs.products) tabs[1] = { ...tabs[1], label: '画册' };
  return tabs;
}
function brandHeaderText(config, company) {
  const hero = company?.home?.modules?.hero || company?.modules?.hero || company || {};
  return [config?.navBrandTitle, hero.englishName, hero.name].find(value => typeof value === 'string' && value.trim())?.trim() || '';
}
module.exports = { brandHeaderText, resolveUiConfig, configFor, moduleTitle, navigationTabs, resolveUiConfigV2, configForV2, navigationTabsV2, HOME_MODULE_IDS };
