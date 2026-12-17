import { createHash, randomBytes } from 'node:crypto';
import { MerchantStoreError } from '../errors.mjs';

export const VISITOR_POSTER_STYLES = Object.freeze(['minimal', 'gallery', 'single']);
export const VISITOR_UNLOCK_LIFETIME_MS = 7 * 24 * 3600 * 1000;
export const DEFAULT_VISITOR_QUESTIONNAIRE = Object.freeze({
  enabled: true,
  fields: Object.freeze([
    Object.freeze({ id: 'name', label: '您的称呼', required: true }),
    Object.freeze({ id: 'wechat', label: '微信号', required: true }),
    Object.freeze({ id: 'channel', label: '采购渠道/店铺名', required: true }),
  ]),
});
export const VISITOR_COLUMN_IDS = Object.freeze(['new', 'hot']);
export const DEFAULT_VISITOR_COLUMNS = Object.freeze([
  Object.freeze({ id: 'new', name: '新款' }),
  Object.freeze({ id: 'hot', name: '热销' }),
]);
export const VISITOR_SHOWCASE_MAX_PRODUCTS = 2000;
export const VISITOR_COLUMN_NAME_MAX = 20;
export const DEFAULT_VISITOR_SHOWCASE = Object.freeze({
  version: 2,
  columns: Object.freeze({
    new: Object.freeze({ mode: 'all', productIds: Object.freeze([]) }),
    hot: Object.freeze({ mode: 'all', productIds: Object.freeze([]) }),
  }),
});

export const VISITOR_SLUG_PATTERN = /^[A-Za-z0-9_-]{8,32}$/;
export const VISITOR_RESOURCE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const VISITOR_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const VISITOR_DIGEST_PATTERN = /^[0-9a-f]{64}$/;
export const VISITOR_FIELD_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const VISITOR_ERROR_TUPLES = Object.freeze([
  Object.freeze({ code: 'visitor_card_not_found', messageKey: 'default', status: 404,
    message: '这张名片不存在或已停用。' }),
  Object.freeze({ code: 'visitor_questionnaire_invalid', messageKey: 'default', status: 400,
    message: '请检查问卷内容。' }),
  Object.freeze({ code: 'visitor_media_not_found', messageKey: 'default', status: 404,
    message: '媒体文件不存在。' }),
  Object.freeze({ code: 'visitor_rate_limited', messageKey: 'default', status: 429,
    message: '访问过于频繁，请稍后重试。' }),
  Object.freeze({ code: 'invalid_input', messageKey: 'default', status: 400,
    message: '请检查填写内容。' }),
  Object.freeze({ code: 'duplicate_term', messageKey: 'default', status: 409,
    message: '已有同名标签。' }),
  Object.freeze({ code: 'term_not_found', messageKey: 'default', status: 404,
    message: '标签不存在。' }),
  Object.freeze({ code: 'invalid_visitor_showcase', messageKey: 'default', status: 400,
    message: '展示栏目设置格式不正确。' }),
  Object.freeze({ code: 'visitor_showcase_name_invalid', messageKey: 'default', status: 400,
    message: '栏目名称需为 1 到 20 个字符，且不能包含控制字符。' }),
  Object.freeze({ code: 'visitor_showcase_name_duplicate', messageKey: 'default', status: 400,
    message: '两个栏目名称不能相同。' }),
  Object.freeze({ code: 'tag_write_disabled', messageKey: 'default', status: 403,
    message: '展示标签已停用，不能再新建、修改或删除。' }),
]);

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

const asciiLower = value => value.replace(/[A-Z]/g, character => String.fromCharCode(character.charCodeAt(0) + 32));
const compareText = (left, right) => left < right ? -1 : left > right ? 1 : 0;

export const visitorCardNotFound = () => new MerchantStoreError('visitor_card_not_found', 404, '这张名片不存在或已停用。');
export const visitorQuestionnaireInvalid = () => new MerchantStoreError('visitor_questionnaire_invalid', 400, '请检查问卷内容。');
export const visitorMediaNotFound = () => new MerchantStoreError('visitor_media_not_found', 404, '媒体文件不存在。');
export const visitorRateLimited = () => new MerchantStoreError('visitor_rate_limited', 429, '访问过于频繁，请稍后重试。');
export const invalidVisitorInput = () => new MerchantStoreError('invalid_input', 400, '请检查填写内容。');
export const invalidVisitorShowcase = () => new MerchantStoreError('invalid_visitor_showcase', 400, '展示栏目设置格式不正确。');
export const visitorShowcaseNameInvalid = () => new MerchantStoreError('visitor_showcase_name_invalid', 400, '栏目名称需为 1 到 20 个字符，且不能包含控制字符。');
export const visitorShowcaseNameDuplicate = () => new MerchantStoreError('visitor_showcase_name_duplicate', 400, '两个栏目名称不能相同。');
export const tagWriteDisabled = () => new MerchantStoreError('tag_write_disabled', 403, '展示标签已停用，不能再新建、修改或删除。');

export const isValidVisitorSlug = value => typeof value === 'string' && VISITOR_SLUG_PATTERN.test(value);
export const isValidVisitorToken = value => typeof value === 'string' && VISITOR_TOKEN_PATTERN.test(value);
export const isValidVisitorDigest = value => typeof value === 'string' && VISITOR_DIGEST_PATTERN.test(value);
export const visitorDigest = token => createHash('sha256').update(token).digest('hex');
export const visitorPasswordDigest = visitorDigest;

export function generateVisitorSlug(bytes = randomBytes(16)) {
  const slug = bytes.toString('base64url').slice(0, 12);
  if (!isValidVisitorSlug(slug)) throw new Error('Visitor slug generator failed.');
  return slug;
}

export function generateVisitorToken(bytes = randomBytes(32)) {
  const token = bytes.toString('base64url');
  if (!isValidVisitorToken(token)) throw new Error('Visitor token generator failed.');
  return token;
}

export function cloneDefaultQuestionnaire() {
  return { enabled: DEFAULT_VISITOR_QUESTIONNAIRE.enabled,
    fields: DEFAULT_VISITOR_QUESTIONNAIRE.fields.map(field => ({ ...field })) };
}

export function cloneDefaultShowcase() {
  return {
    version: 2,
    columns: {
      new: { mode: 'all', productIds: [] },
      hot: { mode: 'all', productIds: [] },
    },
  };
}

export function cloneDefaultVisitorColumns() {
  return DEFAULT_VISITOR_COLUMNS.map(column => ({ id: column.id, name: column.name }));
}

function normalizeLabel(value) {
  if (typeof value !== 'string') throw visitorQuestionnaireInvalid();
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (cleaned.length < 1 || cleaned.length > 40) throw visitorQuestionnaireInvalid();
  return cleaned;
}

export function normalizeVisitorQuestionnaire(input) {
  if (!plain(input) || Object.keys(input).some(key => !['enabled', 'fields'].includes(key))
    || !Object.hasOwn(input, 'enabled') || !Object.hasOwn(input, 'fields')
    || typeof input.enabled !== 'boolean' || !Array.isArray(input.fields) || input.fields.length > 6) {
    throw visitorQuestionnaireInvalid();
  }
  const ids = new Set();
  const labels = new Set();
  const fields = input.fields.map(field => {
    if (!plain(field) || Object.keys(field).some(key => !['id', 'label', 'required'].includes(key))
      || !Object.hasOwn(field, 'id') || !Object.hasOwn(field, 'label') || !Object.hasOwn(field, 'required')
      || typeof field.id !== 'string' || !VISITOR_FIELD_ID_PATTERN.test(field.id)
      || typeof field.required !== 'boolean') {
      throw visitorQuestionnaireInvalid();
    }
    const label = normalizeLabel(field.label);
    const labelKey = asciiLower(label);
    if (ids.has(field.id) || labels.has(labelKey)) throw visitorQuestionnaireInvalid();
    ids.add(field.id);
    labels.add(labelKey);
    return { id: field.id, label, required: field.required };
  });
  return { enabled: input.enabled, fields };
}

function storedShowcaseV2(value) {
  if (!plain(value) || Object.keys(value).length !== 2
    || !Object.hasOwn(value, 'version') || !Object.hasOwn(value, 'columns')
    || Object.keys(value).some(key => key !== 'version' && key !== 'columns')) return null;
  try { return normalizeVisitorShowcase(value); }
  catch { return null; }
}

function legacyShowcaseShape(value) {
  if (!plain(value) || Object.keys(value).length !== 2
    || !Object.hasOwn(value, 'mode') || !Object.hasOwn(value, 'tabs')
    || Object.keys(value).some(key => key !== 'mode' && key !== 'tabs')
    || !['all', 'selected'].includes(value.mode)
    || !Array.isArray(value.tabs) || value.tabs.length > 200) return null;
  const seenTags = new Set();
  const tabs = [];
  for (const tab of value.tabs) {
    if (!plain(tab) || Object.keys(tab).length !== 2
      || !Object.hasOwn(tab, 'tagId') || !Object.hasOwn(tab, 'hiddenProductIds')
      || Object.keys(tab).some(key => key !== 'tagId' && key !== 'hiddenProductIds')
      || typeof tab.tagId !== 'string' || !VISITOR_RESOURCE_ID_PATTERN.test(tab.tagId)
      || !Array.isArray(tab.hiddenProductIds)) return null;
    const seenProducts = new Set();
    const hiddenProductIds = [];
    for (const productId of tab.hiddenProductIds) {
      if (typeof productId !== 'string' || !VISITOR_RESOURCE_ID_PATTERN.test(productId)) return null;
      if (seenProducts.has(productId)) continue;
      seenProducts.add(productId);
      hiddenProductIds.push(productId);
    }
    if (seenTags.has(tab.tagId)) continue;
    seenTags.add(tab.tagId);
    tabs.push({ tagId: tab.tagId, hiddenProductIds });
  }
  return { mode: value.mode, tabs };
}

export function normalizeVisitorShowcase(input) {
  if (!plain(input) || Object.keys(input).length !== 2
    || !Object.hasOwn(input, 'version') || !Object.hasOwn(input, 'columns')
    || Object.keys(input).some(key => key !== 'version' && key !== 'columns')
    || typeof input.version !== 'number' || input.version !== 2) {
    throw invalidVisitorInput();
  }
  const columns = input.columns;
  const columnKeys = plain(columns) ? Object.keys(columns) : [];
  if (!plain(columns) || columnKeys.length !== 2
    || columnKeys[0] !== 'new' || columnKeys[1] !== 'hot'
    || !Object.hasOwn(columns, 'new') || !Object.hasOwn(columns, 'hot')) {
    throw invalidVisitorInput();
  }
  const normalized = {};
  for (const columnId of VISITOR_COLUMN_IDS) {
    const column = columns[columnId];
    if (!plain(column) || Object.keys(column).length !== 2
      || !Object.hasOwn(column, 'mode') || !Object.hasOwn(column, 'productIds')
      || Object.keys(column).some(key => key !== 'mode' && key !== 'productIds')
      || !['all', 'selected'].includes(column.mode)
      || !Array.isArray(column.productIds)) {
      throw invalidVisitorInput();
    }
    const productIds = [];
    if (column.mode === 'all') {
      if (column.productIds.length !== 0) throw invalidVisitorInput();
    } else {
      if (column.productIds.length > VISITOR_SHOWCASE_MAX_PRODUCTS) throw invalidVisitorInput();
      const seen = new Set();
      for (const productId of column.productIds) {
        if (typeof productId !== 'string' || !VISITOR_RESOURCE_ID_PATTERN.test(productId)) throw invalidVisitorInput();
        if (seen.has(productId)) continue;
        seen.add(productId);
        productIds.push(productId);
      }
    }
    normalized[columnId] = { mode: column.mode, productIds };
  }
  return { version: 2, columns: normalized };
}

export function normalizeVisitorShowcaseColumns(input) {
  if (!plain(input) || Object.keys(input).length !== 1 || !Object.hasOwn(input, 'columns')
    || Object.keys(input).some(key => key !== 'columns')) throw invalidVisitorShowcase();
  const columns = input.columns;
  if (!Array.isArray(columns) || columns.length !== VISITOR_COLUMN_IDS.length) throw invalidVisitorShowcase();
  const names = [];
  const result = [];
  for (let index = 0; index < VISITOR_COLUMN_IDS.length; index += 1) {
    const column = columns[index];
    const id = VISITOR_COLUMN_IDS[index];
    if (!plain(column) || Object.keys(column).length !== 2
      || !Object.hasOwn(column, 'id') || !Object.hasOwn(column, 'name')
      || Object.keys(column).some(key => key !== 'id' && key !== 'name')
      || column.id !== id || typeof column.name !== 'string') {
      throw invalidVisitorShowcase();
    }
    const trimmed = column.name.trim();
    const length = Array.from(trimmed).length;
    if (length < 1 || length > VISITOR_COLUMN_NAME_MAX || /[\x00-\x1f\x7f]/.test(trimmed)) {
      throw visitorShowcaseNameInvalid();
    }
    names.push(trimmed);
    result.push({ id, name: trimmed });
  }
  if (asciiLower(names[0]) === asciiLower(names[1])) throw visitorShowcaseNameDuplicate();
  return { columns: result };
}

export function resolveVisitorShowcase(value, { products = [], knownTagIds = [] } = {}) {
  const stored = storedShowcaseV2(value);
  if (stored) return stored;
  const legacy = legacyShowcaseShape(value);
  if (!legacy) return cloneDefaultShowcase();
  if (legacy.mode === 'all') return cloneDefaultShowcase();
  const known = knownTagIds instanceof Set ? knownTagIds : new Set(Array.isArray(knownTagIds) ? knownTagIds : []);
  const validTabs = legacy.tabs.filter(tab => known.has(tab.tagId));
  const hiddenByTag = new Map(validTabs.map(tab => [tab.tagId, new Set(tab.hiddenProductIds)]));
  const visibleProducts = Array.isArray(products) ? products : [];
  const productIds = [];
  const seenProducts = new Set();
  for (const product of visibleProducts) {
    if (!plain(product) || typeof product.id !== 'string' || !VISITOR_RESOURCE_ID_PATTERN.test(product.id)) continue;
    if (seenProducts.has(product.id)) continue;
    const tagIds = Array.isArray(product.tagIds) ? product.tagIds : [];
    const visible = validTabs.some(tab => tagIds.includes(tab.tagId) && !hiddenByTag.get(tab.tagId).has(product.id));
    if (!visible) continue;
    seenProducts.add(product.id);
    productIds.push(product.id);
  }
  return {
    version: 2,
    columns: {
      new: { mode: 'selected', productIds },
      hot: { mode: 'selected', productIds: [] },
    },
  };
}

export function normalizeVisitorCardInput(input) {
  const allowed = ['accessEnabled', 'posterStyle', 'showcase'];
  if (!plain(input)) throw invalidVisitorInput();
  const keys = Object.keys(input);
  if (!keys.length || keys.some(key => !allowed.includes(key))) throw invalidVisitorInput();
  const normalized = {};
  if (Object.hasOwn(input, 'accessEnabled')) {
    if (typeof input.accessEnabled !== 'boolean') throw invalidVisitorInput();
    normalized.accessEnabled = input.accessEnabled;
  }
  if (Object.hasOwn(input, 'posterStyle')) {
    if (!VISITOR_POSTER_STYLES.includes(input.posterStyle)) throw invalidVisitorInput();
    normalized.posterStyle = input.posterStyle;
  }
  if (Object.hasOwn(input, 'showcase')) {
    normalized.showcase = normalizeVisitorShowcase(input.showcase);
  }
  return normalized;
}

export function normalizeVisitorAnswers(questionnaire, answers) {
  if (!plain(answers) || !plain(questionnaire) || !Array.isArray(questionnaire.fields)) throw visitorQuestionnaireInvalid();
  const ids = new Set(questionnaire.fields.map(field => field.id));
  if (Object.keys(answers).some(key => !ids.has(key))) throw visitorQuestionnaireInvalid();
  const normalized = {};
  for (const field of questionnaire.fields) {
    if (!Object.hasOwn(answers, field.id)) {
      if (field.required) throw visitorQuestionnaireInvalid();
      normalized[field.id] = '';
      continue;
    }
    const value = answers[field.id];
    if (typeof value !== 'string') throw visitorQuestionnaireInvalid();
    const trimmed = value.trim();
    if (trimmed.length > 300) throw visitorQuestionnaireInvalid();
    if (field.required && !trimmed) throw visitorQuestionnaireInvalid();
    normalized[field.id] = trimmed;
  }
  return normalized;
}

export function normalizeVisitorFavoriteProductIds(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw invalidVisitorInput();
  const ids = [];
  const seen = new Set();
  for (const raw of value) {
    if (typeof raw !== 'string' || !VISITOR_RESOURCE_ID_PATTERN.test(raw) || seen.has(raw)) continue;
    seen.add(raw);
    ids.push(raw);
    if (ids.length >= 200) break;
  }
  return ids;
}

export function resolveVisitorIntentProducts(products, ids) {
  const byId = new Map();
  for (const product of Array.isArray(products) ? products : []) {
    if (plain(product) && typeof product.id === 'string' && !byId.has(product.id)) byId.set(product.id, product);
  }
  const result = [];
  const seen = new Set();
  for (const id of Array.isArray(ids) ? ids : []) {
    if (seen.has(id)) continue;
    const product = byId.get(id);
    if (!product) continue;
    seen.add(id);
    result.push({
      id: product.id,
      name: utf16Prefix(typeof product.name === 'string' ? product.name : '', 100),
      sku: utf16Prefix(typeof product.sku === 'string' ? product.sku : '', 80),
    });
  }
  return result;
}

export function normalizeVisitorProductQuery(query) {
  if (query === undefined || query === null) query = {};
  if (!plain(query)) throw invalidVisitorInput();
  if (Object.keys(query).some(key => !['tagId', 'page', 'limit'].includes(key))) throw invalidVisitorInput();
  let tagId = null;
  if (Object.hasOwn(query, 'tagId') && query.tagId !== undefined && query.tagId !== null) {
    if (typeof query.tagId !== 'string' || !VISITOR_COLUMN_IDS.includes(query.tagId)) throw invalidVisitorInput();
    tagId = query.tagId;
  }
  const numberField = (value, fallback, maximum) => {
    if (value === undefined || value === null || value === '') return fallback;
    if (typeof value === 'number') {
      if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw invalidVisitorInput();
      return value;
    }
    if (typeof value !== 'string' || !/^\d+$/.test(value)) throw invalidVisitorInput();
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 1 || number > maximum) throw invalidVisitorInput();
    return number;
  };
  return {
    tagId,
    page: numberField(query.page, 1, 1000000),
    limit: numberField(query.limit, 100, 200),
  };
}

export function visitorContactView(raw) {
  const contact = plain(raw) ? raw : {};
  const text = key => typeof contact[key] === 'string' ? contact[key] : '';
  return { name: text('name'), phone: text('phone'), address: text('address'),
    wechatId: text('wechatId'), qrMediaId: text('qrMediaId') };
}

function normalizedColumnList(columns) {
  if (!Array.isArray(columns) || columns.length !== VISITOR_COLUMN_IDS.length) return cloneDefaultVisitorColumns();
  const result = [];
  for (let index = 0; index < VISITOR_COLUMN_IDS.length; index += 1) {
    const column = columns[index];
    if (!plain(column) || column.id !== VISITOR_COLUMN_IDS[index] || typeof column.name !== 'string') {
      return cloneDefaultVisitorColumns();
    }
    result.push({ id: column.id, name: column.name });
  }
  return result;
}

export function visitorVisibleTags({ columns, products, showcase }) {
  const list = normalizedColumnList(columns);
  const resolved = storedShowcaseV2(showcase) ?? cloneDefaultShowcase();
  const visibleProducts = Array.isArray(products) ? products : [];
  return list.map(column => ({
    id: column.id,
    name: column.name,
    count: visitorProductsForColumn(visibleProducts, resolved, column.id).length,
  }));
}

export function visitorProductsForColumn(products, showcase, columnId) {
  if (!VISITOR_COLUMN_IDS.includes(columnId)) return [];
  const list = Array.isArray(products) ? products : [];
  const resolved = storedShowcaseV2(showcase) ?? cloneDefaultShowcase();
  const column = resolved.columns[columnId];
  if (column.mode === 'all') return [...list];
  const selected = new Set(column.productIds);
  return list.filter(product => product && typeof product.id === 'string' && selected.has(product.id));
}

export function showcaseSummaryForProducts({ columns, showcase, products } = {}) {
  const list = normalizedColumnList(columns);
  const visible = new Set();
  for (const column of list) {
    for (const product of visitorProductsForColumn(products, showcase, column.id)) visible.add(product.id);
  }
  return { columns: VISITOR_COLUMN_IDS.length, products: visible.size };
}

export function visitorProductsForTag(products, tagId, hiddenProductIds) {
  const hidden = new Set(hiddenProductIds ?? []);
  return products.filter(product => product.tagIds.includes(tagId) && !hidden.has(product.id));
}

export function visitorProductDto(product) {
  return {
    id: product.id, name: product.name, sku: product.sku, description: product.description,
    tagIds: [...product.tagIds], mediaIds: [...product.mediaIds],
  };
}

export function enabledHomeMediaIds(home) {
  const ids = new Set();
  const modules = plain(home) && plain(home.modules) ? home.modules : {};
  for (const module of Object.values(modules)) {
    if (!plain(module) || module.enabled !== true) continue;
    if (Array.isArray(module.mediaIds)) for (const id of module.mediaIds) if (typeof id === 'string') ids.add(id);
    if (Array.isArray(module.items)) {
      for (const item of module.items) {
        if (!plain(item) || !Array.isArray(item.mediaIds)) continue;
        for (const id of item.mediaIds) if (typeof id === 'string') ids.add(id);
      }
    }
  }
  return ids;
}

export function visibleProductMediaIds({ products, showcase }) {
  const ids = new Set();
  const seen = new Set();
  for (const columnId of VISITOR_COLUMN_IDS) {
    for (const product of visitorProductsForColumn(products, showcase, columnId)) {
      if (seen.has(product.id)) continue;
      seen.add(product.id);
      if (!Array.isArray(product.mediaIds)) continue;
      for (const mediaId of product.mediaIds) if (typeof mediaId === 'string') ids.add(mediaId);
    }
  }
  return ids;
}

function utf16Prefix(value, limit) {
  if (value.length <= limit) return value;
  let result = '', width = 0;
  for (const character of value) {
    const unitWidth = character.length > 1 ? 2 : 1;
    if (width + unitWidth > limit) break;
    result += character;
    width += unitWidth;
  }
  return result;
}

export function visitorNotificationPayload({ card, merchantName, submittedAt, questionnaire, answers, intentProducts = [] }) {
  const name = utf16Prefix(typeof merchantName === 'string' ? merchantName : '', 100);
  const payload = {
    card, revision: card, cardName: name, merchantName: name, submittedAt,
    questions: questionnaire.fields.map(field => ({
      id: field.id, title: field.label, type: 'text', required: field.required, placeholder: '', options: [],
    })),
    answers,
  };
  if (Array.isArray(intentProducts) && intentProducts.length) payload.intentProducts = intentProducts;
  return payload;
}
