import { copyBusinessJson } from './business-bus.mjs';
import { isContentProduct } from './content-registry.mjs';
import { validateBusinessMediaRef } from './blob-store.mjs';
import { validateUi2ContentResult } from './ui2-content-adapter.mjs';
import { validateUi2MediaResult } from './ui2-media-adapter.mjs';
import { validateUiConfig } from '../../local-ui-config.mjs';

export const MOBILE_AUTH_OPERATIONS = Object.freeze([
  'credentials.summary', 'credentials.set', 'login.prepare', 'login.commit', 'session.get', 'session.logout',
]);
export const MOBILE_READ_OPERATIONS = Object.freeze([
  'products.list', 'products.get', 'categories.list', 'home.get', 'contact.get', 'media.usage', 'media.ref',
]);
export const MOBILE_COMMAND_OPERATIONS = Object.freeze([
  'products.save', 'products.archive', 'products.delete', 'categories.save', 'categories.delete',
  'home.module.save', 'home.layout.save', 'contact.save',
]);

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const keys = (value, required, optional = []) => object(value)
  && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const count = value => Number.isSafeInteger(value) && value >= 0;
const textId = value => typeof value === 'string' && value.length > 0 && value.length <= 128;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VERIFIER = /^scrypt\$32768\$8\$3\$[A-Za-z0-9_-]{21}[AQgw]\$[A-Za-z0-9_-]{85}[AQgw]$/;
const PHONE = /^1[3-9][0-9]{9}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const iso = value => typeof value === 'string' && ISO.test(value) && Number.isFinite(Date.parse(value));
const uiConfig = value => {
  try { validateUiConfig(value); return object(value); }
  catch { return false; }
};

const summary = value => keys(value, ['configured', 'phone', 'updatedAt'])
  && typeof value.configured === 'boolean' && typeof value.phone === 'string'
  && (value.configured ? PHONE.test(value.phone) && iso(value.updatedAt)
    : value.phone === '' && value.updatedAt === null);

const merchant = value => keys(value, ['id', 'name', 'enabled', 'sceneType', 'expireAt', 'isExpired', 'uiConfig'])
  && textId(value.id) && typeof value.name === 'string' && typeof value.enabled === 'boolean'
  && typeof value.sceneType === 'string' && (value.expireAt === null || iso(value.expireAt))
  && typeof value.isExpired === 'boolean' && uiConfig(value.uiConfig);

const prepared = value => keys(value, ['verifier', 'epoch', 'merchantId'])
  && typeof value.verifier === 'string' && VERIFIER.test(value.verifier)
  && typeof value.epoch === 'string' && UUID.test(value.epoch) && textId(value.merchantId);

const sessionValue = value => keys(value, ['merchant', 'expiresAt'])
  && merchant(value.merchant) && iso(value.expiresAt);

const featuredProduct = value => keys(value, ['featured', 'id', 'name', 'sku', 'description',
  'categoryId', 'tagIds', 'mediaIds', 'archived', 'assets'])
  && typeof value.featured === 'boolean'
  && isContentProduct({
    id: value.id, name: value.name, sku: value.sku, description: value.description,
    categoryId: value.categoryId, tagIds: value.tagIds, mediaIds: value.mediaIds,
    archived: value.archived, assets: value.assets,
  });

const productList = value => keys(value, ['items', 'total', 'page', 'limit', 'dataVersion'])
  && Array.isArray(value.items) && value.items.every(featuredProduct) && count(value.total)
  && Number.isSafeInteger(value.page) && value.page >= 1 && value.page <= 1000000
  && Number.isSafeInteger(value.limit) && value.limit >= 1 && value.limit <= 100
  && value.items.length <= value.limit && count(value.dataVersion);

const productEnvelope = value => keys(value, ['product', 'dataVersion'])
  && featuredProduct(value.product) && count(value.dataVersion);

const term = value => keys(value, ['id', 'name']) && textId(value.id)
  && typeof value.name === 'string' && value.name.length > 0 && value.name.length <= 40;

const mediaRef = value => {
  if (!keys(value, ['ref'])) return false;
  try { validateBusinessMediaRef(value.ref); return true; }
  catch { return false; }
};

const homeResult = value => validateUi2ContentResult('home.get', value) === true;
const contactResult = value => validateUi2ContentResult('contact.get', value) === true;

const authValidators = Object.freeze({
  'credentials.summary': summary,
  'credentials.set': summary,
  'login.prepare': value => value === null || prepared(value),
  'login.commit': sessionValue,
  'session.get': value => value === null || sessionValue(value),
  'session.logout': value => keys(value, ['loggedOut']) && value.loggedOut === true,
});

const readValidators = Object.freeze({
  'products.list': productList,
  'products.get': productEnvelope,
  'categories.list': value => keys(value, ['items']) && Array.isArray(value.items) && value.items.every(term),
  'home.get': homeResult,
  'contact.get': contactResult,
  'media.usage': value => validateUi2MediaResult('media_usage', value) === true,
  'media.ref': mediaRef,
});

const commandValidators = Object.freeze({
  'products.save': productEnvelope,
  'products.archive': productEnvelope,
  'products.delete': value => keys(value, ['id', 'dataVersion']) && textId(value.id) && count(value.dataVersion),
  'categories.save': term,
  'categories.delete': value => keys(value, ['id']) && textId(value.id),
  'home.module.save': homeResult,
  'home.layout.save': homeResult,
  'contact.save': contactResult,
});

function validator(operations, validators) {
  const allowed = new Set(operations);
  return result => {
    try {
      const copy = copyBusinessJson(result);
      if (!keys(copy, ['schemaVersion', 'operation', 'value'])
        || copy.schemaVersion !== 1 || typeof copy.operation !== 'string' || !allowed.has(copy.operation)) return false;
      const check = validators[copy.operation];
      return typeof check === 'function' && check(copy.value) === true;
    } catch { return false; }
  };
}

export const MOBILE_RPC_DESCRIPTORS = Object.freeze([
  Object.freeze({
    name: 'card_mobile_v1_auth', effect: 'write', retry: 'none', maxResponseBytes: 256 * 1024,
    allow204: false, allowNull: false, allowArray: false, allowScalar: false,
    validateResult: validator(MOBILE_AUTH_OPERATIONS, authValidators),
  }),
  Object.freeze({
    name: 'card_mobile_v1_read', effect: 'read', retry: 'safe-read', maxResponseBytes: 8 * 1024 * 1024,
    allow204: false, allowNull: false, allowArray: false, allowScalar: false,
    validateResult: validator(MOBILE_READ_OPERATIONS, readValidators),
  }),
  Object.freeze({
    name: 'card_mobile_v1_command', effect: 'write', retry: 'none', maxResponseBytes: 8 * 1024 * 1024,
    allow204: false, allowNull: false, allowArray: false, allowScalar: false,
    validateResult: validator(MOBILE_COMMAND_OPERATIONS, commandValidators),
  }),
]);
