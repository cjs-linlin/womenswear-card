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
