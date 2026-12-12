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

export class UiConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UiConfigError';
    this.code = 'invalid_input';
    this.status = 400;
  }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

export function validateSceneType(value = 'merchant') {
  if (value !== 'merchant' && value !== 'personal') throw new UiConfigError('场景必须为 merchant 或 personal。');
  return value;
}

function fieldValue(value, rule, label) {
  if (rule === 'boolean') {
    if (typeof value !== 'boolean') throw new UiConfigError(`${label}必须为布尔值。`);
    return value;
  }
  if (Array.isArray(rule)) {
    if (!rule.includes(value)) throw new UiConfigError(`${label}选项无效。`);
    return value;
  }
  if (typeof value !== 'string' || !value.trim() || Array.from(value.trim()).length > rule) {
    throw new UiConfigError(`${label}需要为 1 至 ${rule} 字的文字。`);
  }
  return value.trim();
}

// Writes accept sparse overrides only. Unknown keys (including prototype keys) are rejected.
export function validateUiConfig(value) {
  if (value === undefined || value === null) return null;
  if (!isObject(value)) throw new UiConfigError('界面配置必须为对象或 null。');
  const normalized = {};
  for (const section of Object.keys(value)) {
    if (!Object.hasOwn(FIELDS, section) || !isObject(value[section])) throw new UiConfigError('界面配置分组无效。');
    normalized[section] = {};
    for (const key of Object.keys(value[section])) {
      if (!Object.hasOwn(FIELDS[section], key)) throw new UiConfigError('界面配置字段无效。');
      normalized[section][key] = fieldValue(value[section][key], FIELDS[section][key], `${section}.${key}`);
    }
  }
  return normalized;
}

// Reads tolerate legacy/invalid persisted values without mutating the presets.
export function resolveUiConfig(sceneType, rawUiConfig) {
  const preset = PRESETS[sceneType === 'personal' ? 'personal' : 'merchant'];
  let raw = rawUiConfig;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { raw = null; }
  }
  const result = {};
  for (const [section, defaults] of Object.entries(preset)) {
    result[section] = { ...defaults };
    if (!isObject(raw) || !Object.hasOwn(raw, section) || !isObject(raw[section])) continue;
    for (const key of Object.keys(defaults)) {
      if (!Object.hasOwn(raw[section], key)) continue;
      try { result[section][key] = fieldValue(raw[section][key], FIELDS[section][key], key); } catch { /* use preset */ }
    }
  }
  return result;
}

export function validateExpireAt(value) {
  if (value === null || value === undefined) return null;
  const input = typeof value === 'string' ? value.trim() : '';
  const iso = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
  const time = Date.parse(input);
  const day = input.slice(0, 10);
  if (!iso.test(input) || !Number.isFinite(time)
    || new Date(`${day}T00:00:00.000Z`).toISOString().slice(0, 10) !== day) {
    throw new UiConfigError('到期时间需要为有效且带时区的 ISO 日期时间，永久有效请传 null。');
  }
  return new Date(time).toISOString();
}

export function isMerchantExpired(expireAt, time = Date.now()) {
  if (expireAt === null || expireAt === undefined || expireAt === '') return false;
  const expiry = Date.parse(expireAt);
  return !Number.isFinite(expiry) || expiry <= time;
}

export function isMerchantAvailable({ enabled, expireAt }, time = Date.now()) {
  return (enabled === true || enabled === 1) && !isMerchantExpired(expireAt, time);
}

export const UI2_HOME_MODULE_IDS = Object.freeze(['hero','business','categories','featured','factory','cooperation']);
const HOME_TITLES = ['品牌门面','主营业务','生产品类','主打款式','工厂实力','合作须知'];
const HOME_ENGLISH = ['BRAND','BUSINESS','CATEGORIES','FEATURED','FACTORY','COOPERATION'];
export function validateUiConfigV2(value) {
  if (!isObject(value)) throw new UiConfigError('界面配置必须为对象。');
  const legacy = Object.fromEntries(Object.entries(value).filter(([key])=>!['homeModules','catalogPublicGroups','navBrandTitle'].includes(key)));
  const result = validateUiConfig(legacy) || {};
  if(Object.hasOwn(value,'navBrandTitle')) {
    if(typeof value.navBrandTitle!=='string'||Array.from(value.navBrandTitle.trim()).length>80)throw new UiConfigError('顶部品牌抬头最多80字。');
    result.navBrandTitle=value.navBrandTitle.trim();
  }
  if(Object.hasOwn(value,'homeModules')) {
    if(!isObject(value.homeModules)||Object.keys(value.homeModules).some(key=>!UI2_HOME_MODULE_IDS.includes(key)))throw new UiConfigError('首页配置无效。');
    result.homeModules={};
    for(const [key,row] of Object.entries(value.homeModules)) {
      if(!isObject(row)||Object.keys(row).some(field=>!['titleZh','subtitleEn','defaultVisible'].includes(field)))throw new UiConfigError('首页配置字段无效。');
      result.homeModules[key]={};
      if(Object.hasOwn(row,'titleZh'))result.homeModules[key].titleZh=fieldValue(row.titleZh,20,'中文标题');
      if(Object.hasOwn(row,'subtitleEn')) {if(typeof row.subtitleEn!=='string'||row.subtitleEn.trim().length>80)throw new UiConfigError('英文副标无效。');result.homeModules[key].subtitleEn=row.subtitleEn.trim();}
      if(Object.hasOwn(row,'defaultVisible'))result.homeModules[key].defaultVisible=fieldValue(row.defaultVisible,'boolean','默认显隐');
      if(key==='hero'&&row.defaultVisible===false)throw new UiConfigError('品牌门面必须显示。');
    }
  }
  if(Object.hasOwn(value,'catalogPublicGroups')) {
    const groups=value.catalogPublicGroups;
    if(!Array.isArray(groups)||groups.length>3)throw new UiConfigError('对外分组最多三项。');
    result.catalogPublicGroups=groups.map(row=>{
      if(!isObject(row)||Object.keys(row).sort().join(',')!=='enabled,id,name,order'||typeof row.id!=='string'||!/^[-\w]{1,128}$/.test(row.id)||!Number.isSafeInteger(row.order)||row.order<0||row.order>2)throw new UiConfigError('对外分组无效。');
      return {id:row.id,name:fieldValue(row.name,40,'分组名称'),enabled:fieldValue(row.enabled,'boolean','分组显隐'),order:row.order};
    });
    if(new Set(groups.map(row=>row.id)).size!==groups.length||new Set(groups.map(row=>row.order)).size!==groups.length)throw new UiConfigError('分组ID或排序重复。');
  }
  return result;
}
export function resolveUiConfigV2(sceneType, rawUiConfig) {
  let raw=rawUiConfig;if(typeof raw==='string') {try{raw=JSON.parse(raw);}catch{raw={};}}
  const result=resolveUiConfig(sceneType,raw);result.homeModules={};
  if(typeof raw?.navBrandTitle==='string'&&Array.from(raw.navBrandTitle.trim()).length<=80)result.navBrandTitle=raw.navBrandTitle.trim();
  for(const [index,key] of UI2_HOME_MODULE_IDS.entries()) {
    const defaults={titleZh:HOME_TITLES[index],subtitleEn:HOME_ENGLISH[index],defaultVisible:!['factory','cooperation'].includes(key)};
    try{result.homeModules[key]={...defaults,...validateUiConfigV2({homeModules:{[key]:raw?.homeModules?.[key]||{}}}).homeModules[key]};}catch{result.homeModules[key]=defaults;}
  }
  try{result.catalogPublicGroups=validateUiConfigV2({catalogPublicGroups:raw?.catalogPublicGroups||[]}).catalogPublicGroups;}catch{result.catalogPublicGroups=[];}
  return result;
}
