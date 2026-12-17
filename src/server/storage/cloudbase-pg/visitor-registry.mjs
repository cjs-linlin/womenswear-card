import { copyBusinessJson } from './business-bus.mjs';
import { validateBusinessMediaRef } from './blob-store.mjs';
import { isContentAsset } from './content-registry.mjs';
import { VISITOR_POSTER_STYLES } from '../domain/visitor-h5.mjs';

export const VISITOR_READ_RPC = 'card_visitor_v1_read';
export const VISITOR_COMMAND_RPC = 'card_visitor_v1_command';
export const VISITOR_ADMIN_GET_RPC = 'card_visitor_v1_admin_get';
export const VISITOR_ADMIN_SAVE_RPC = 'card_visitor_v1_admin_save';
export const VISITOR_READ_OPERATIONS = Object.freeze(['overview', 'products', 'contact', 'media.ref']);
export const VISITOR_COMMAND_OPERATIONS = Object.freeze(['lead.submit']);
export const VISITOR_ADMIN_GET_OPERATIONS = Object.freeze(['showcase.get']);
export const VISITOR_ADMIN_SAVE_OPERATIONS = Object.freeze(['showcase.save']);

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const keys = (value, required, optional = []) => object(value)
  && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const count = value => Number.isSafeInteger(value) && value >= 0;
const textId = value => typeof value === 'string' && value.length > 0 && value.length <= 128;
const RESOURCE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const SLUG = /^[A-Za-z0-9_-]{8,32}$/;
const FIELD_ID = /^[A-Za-z0-9_-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const iso = value => typeof value === 'string' && ISO.test(value) && Number.isFinite(Date.parse(value));
const asciiLower = value => value.replace(/[A-Z]/g, character => String.fromCharCode(character.charCodeAt(0) + 32));

const tag = value => keys(value, ['id', 'name', 'count']) && textId(value.id)
  && typeof value.name === 'string' && value.name.length > 0 && value.name.length <= 40 && count(value.count);

const field = value => keys(value, ['id', 'label', 'required'])
  && typeof value.id === 'string' && FIELD_ID.test(value.id)
  && typeof value.label === 'string' && value.label.length >= 1 && value.label.length <= 40
  && typeof value.required === 'boolean';

const questionnaire = value => {
  if (!keys(value, ['enabled', 'fields']) || typeof value.enabled !== 'boolean'
    || !Array.isArray(value.fields) || value.fields.length > 6 || !value.fields.every(field)) return false;
  const ids = new Set(), labels = new Set();
  for (const item of value.fields) {
    const labelKey = asciiLower(item.label);
    if (ids.has(item.id) || labels.has(labelKey)) return false;
    ids.add(item.id); labels.add(labelKey);
  }
  return true;
};

const showcaseColumn = column => keys(column, ['mode', 'productIds'])
  && ['all', 'selected'].includes(column.mode)
  && Array.isArray(column.productIds) && column.productIds.length <= 2000
  && column.productIds.every(id => typeof id === 'string' && RESOURCE_ID.test(id))
  && (column.mode === 'selected' || column.productIds.length === 0);

const showcase = value => keys(value, ['version', 'columns']) && value.version === 2
  && keys(value.columns, ['new', 'hot'])
  && showcaseColumn(value.columns.new) && showcaseColumn(value.columns.hot);

const visitorColumn = value => keys(value, ['id', 'name'])
  && (value.id === 'new' || value.id === 'hot')
  && typeof value.name === 'string' && Array.from(value.name).length >= 1 && Array.from(value.name).length <= 20
  && !/[\x00-\x1f\x7f]/.test(value.name);

const visitorColumns = value => keys(value, ['columns'])
  && Array.isArray(value.columns) && value.columns.length === 2
  && value.columns.every(visitorColumn)
  && value.columns[0].id === 'new' && value.columns[1].id === 'hot'
  && asciiLower(value.columns[0].name) !== asciiLower(value.columns[1].name);

const productItem = value => keys(value, ['id', 'name', 'sku', 'description', 'tagIds', 'mediaIds'])
  && textId(value.id) && typeof value.name === 'string' && typeof value.sku === 'string'
  && typeof value.description === 'string'
  && Array.isArray(value.tagIds) && value.tagIds.every(id => typeof id === 'string' && RESOURCE_ID.test(id))
  && Array.isArray(value.mediaIds) && value.mediaIds.every(id => typeof id === 'string' && RESOURCE_ID.test(id));

const contact = value => keys(value, ['name', 'phone', 'address', 'wechatId', 'qrMediaId'])
  && Object.values(value).every(item => typeof item === 'string');

const resourceMap = value => object(value)
  && Object.entries(value).every(([key, id]) => RESOURCE_ID.test(key) && typeof id === 'string' && RESOURCE_ID.test(id));

const overviewValue = value => keys(value, ['slug', 'posterStyle', 'merchantName', 'home', 'assets', 'tags',
  'questionnaire', 'contactLocked', 'dataVersion'], ['featuredProductIds'])
  && typeof value.slug === 'string' && SLUG.test(value.slug)
  && VISITOR_POSTER_STYLES.includes(value.posterStyle)
  && typeof value.merchantName === 'string' && value.merchantName.length <= 100
  && object(value.home)
  && Array.isArray(value.assets) && value.assets.every(isContentAsset)
  && Array.isArray(value.tags) && value.tags.every(tag)
  && questionnaire(value.questionnaire)
  && typeof value.contactLocked === 'boolean'
  && count(value.dataVersion)
  && (!Object.hasOwn(value, 'featuredProductIds') || resourceMap(value.featuredProductIds));

const productsValue = value => keys(value, ['slug', 'tags', 'tagId', 'items', 'total', 'page', 'limit', 'dataVersion'])
  && typeof value.slug === 'string' && SLUG.test(value.slug)
  && Array.isArray(value.tags) && value.tags.every(tag)
  && (value.tagId === null || typeof value.tagId === 'string' && RESOURCE_ID.test(value.tagId))
  && Array.isArray(value.items) && value.items.every(productItem)
  && count(value.total) && Number.isSafeInteger(value.page) && value.page >= 1 && value.page <= 1000000
  && Number.isSafeInteger(value.limit) && value.limit >= 1 && value.limit <= 200
  && value.items.length <= value.limit && count(value.dataVersion);

const contactValue = value => {
  if (keys(value, ['locked', 'contact']) && value.locked === false) return contact(value.contact);
  if (keys(value, ['locked', 'questionnaire']) && value.locked === true) {
    const lockedQuestionnaire = value.questionnaire;
    if (!keys(lockedQuestionnaire, ['enabled', 'fields']) || lockedQuestionnaire.enabled !== true) return false;
    return questionnaire({ enabled: true, fields: lockedQuestionnaire.fields });
  }
  return false;
};

const mediaRefValue = value => {
  if (!keys(value, ['ref'])) return false;
  try { validateBusinessMediaRef(value.ref); return true; }
  catch { return false; }
};

const leadSubmitValue = value => keys(value, ['leadId', 'expiresAt', 'contact'])
  && typeof value.leadId === 'string' && UUID.test(value.leadId)
  && iso(value.expiresAt) && contact(value.contact);

const validators = Object.freeze({
  overview: overviewValue,
  products: productsValue,
  contact: contactValue,
  'media.ref': mediaRefValue,
  'lead.submit': leadSubmitValue,
  'showcase.get': visitorColumns,
  'showcase.save': visitorColumns,
});

function validator(operations) {
  const allowed = new Set(operations);
  return result => {
    try {
      const copy = copyBusinessJson(result);
      if (!keys(copy, ['schemaVersion', 'operation', 'value'])
        || copy.schemaVersion !== 1 || typeof copy.operation !== 'string' || !allowed.has(copy.operation)) return false;
      return validators[copy.operation](copy.value) === true;
    } catch { return false; }
  };
}

export const VISITOR_RPC_DESCRIPTORS = Object.freeze([
  Object.freeze({
    name: VISITOR_READ_RPC, effect: 'read', retry: 'safe-read', maxResponseBytes: 8 * 1024 * 1024,
    allow204: false, allowNull: false, allowArray: false, allowScalar: false,
    validateResult: validator(VISITOR_READ_OPERATIONS),
  }),
  Object.freeze({
    name: VISITOR_COMMAND_RPC, effect: 'write', retry: 'none', maxResponseBytes: 2 * 1024 * 1024,
    allow204: false, allowNull: false, allowArray: false, allowScalar: false,
    validateResult: validator(VISITOR_COMMAND_OPERATIONS),
  }),
  Object.freeze({
    name: VISITOR_ADMIN_GET_RPC, effect: 'read', retry: 'safe-read', maxResponseBytes: 2 * 1024 * 1024,
    allow204: false, allowNull: false, allowArray: false, allowScalar: false,
    validateResult: validator(VISITOR_ADMIN_GET_OPERATIONS),
  }),
  Object.freeze({
    name: VISITOR_ADMIN_SAVE_RPC, effect: 'write', retry: 'none', maxResponseBytes: 2 * 1024 * 1024,
    allow204: false, allowNull: false, allowArray: false, allowScalar: false,
    validateResult: validator(VISITOR_ADMIN_SAVE_OPERATIONS),
  }),
]);
