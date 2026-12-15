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
export const DEFAULT_VISITOR_SHOWCASE = Object.freeze({ mode: 'all', tabs: Object.freeze([]) });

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
  return { mode: DEFAULT_VISITOR_SHOWCASE.mode, tabs: [] };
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

export function normalizeVisitorShowcase(input, { checkTag } = {}) {
  if (!plain(input) || Object.keys(input).some(key => !['mode', 'tabs'].includes(key))
    || !Object.hasOwn(input, 'mode') || !Object.hasOwn(input, 'tabs')
    || !['all', 'selected'].includes(input.mode) || !Array.isArray(input.tabs) || input.tabs.length > 200) {
    throw invalidVisitorInput();
  }
  const seenTags = new Set();
  const tabs = [];
  for (const tab of input.tabs) {
    if (!plain(tab) || Object.keys(tab).some(key => !['tagId', 'hiddenProductIds'].includes(key))
      || !Object.hasOwn(tab, 'tagId') || !Object.hasOwn(tab, 'hiddenProductIds')
      || typeof tab.tagId !== 'string' || !VISITOR_RESOURCE_ID_PATTERN.test(tab.tagId)
      || !Array.isArray(tab.hiddenProductIds)) {
      throw invalidVisitorInput();
    }
    if (typeof checkTag === 'function') checkTag(tab.tagId);
    if (seenTags.has(tab.tagId)) continue;
    seenTags.add(tab.tagId);
    const seenProducts = new Set();
    const hiddenProductIds = [];
    for (const productId of tab.hiddenProductIds) {
      if (typeof productId !== 'string' || !VISITOR_RESOURCE_ID_PATTERN.test(productId)) throw invalidVisitorInput();
      if (seenProducts.has(productId)) continue;
      seenProducts.add(productId);
      hiddenProductIds.push(productId);
    }
    tabs.push({ tagId: tab.tagId, hiddenProductIds });
  }
  return { mode: input.mode, tabs };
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

export function normalizeVisitorProductQuery(query) {
  if (query === undefined || query === null) query = {};
  if (!plain(query)) throw invalidVisitorInput();
  if (Object.keys(query).some(key => !['tagId', 'page', 'limit'].includes(key))) throw invalidVisitorInput();
  let tagId = null;
  if (Object.hasOwn(query, 'tagId') && query.tagId !== undefined && query.tagId !== null) {
    if (typeof query.tagId !== 'string' || !VISITOR_RESOURCE_ID_PATTERN.test(query.tagId)) throw invalidVisitorInput();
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

function readShowcase(value) {
  try { return normalizeVisitorShowcase(value); }
  catch { return cloneDefaultShowcase(); }
}

function showcaseHiddenMap(showcase) {
  const map = new Map();
  for (const tab of showcase.tabs) map.set(tab.tagId, tab.hiddenProductIds);
  return map;
}

export function visitorVisibleTags({ tags, products, showcase }) {
  const normalized = readShowcase(showcase);
  const hiddenMap = showcaseHiddenMap(normalized);
  let ordered;
  if (normalized.mode === 'selected') {
    const byId = new Map(tags.map(tag => [tag.id, tag]));
    ordered = [];
    for (const tab of normalized.tabs) {
      const tag = byId.get(tab.tagId);
      if (tag) ordered.push(tag);
    }
  } else {
    ordered = [...tags].sort((left, right) =>
      compareText(asciiLower(left.name), asciiLower(right.name)) || compareText(left.id, right.id));
  }
  return ordered.map(tag => {
    const hiddenProductIds = hiddenMap.get(tag.id) ?? [];
    const hidden = new Set(hiddenProductIds);
    const count = products.filter(product => product.tagIds.includes(tag.id) && !hidden.has(product.id)).length;
    return { id: tag.id, name: tag.name, count, hiddenProductIds };
  });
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

export function visibleProductMediaIds({ products, visibleTags }) {
  const ids = new Set();
  for (const tag of visibleTags) {
    for (const product of visitorProductsForTag(products, tag.id, tag.hiddenProductIds)) {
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

export function visitorNotificationPayload({ card, merchantName, submittedAt, questionnaire, answers }) {
  const name = utf16Prefix(typeof merchantName === 'string' ? merchantName : '', 100);
  return {
    card, revision: card, cardName: name, merchantName: name, submittedAt,
    questions: questionnaire.fields.map(field => ({
      id: field.id, title: field.label, type: 'text', required: field.required, placeholder: '', options: [],
    })),
    answers,
  };
}
