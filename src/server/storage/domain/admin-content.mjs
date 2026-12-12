import { createHash } from 'node:crypto';
import { MerchantStoreError } from '../errors.mjs';

export const ADMIN_CONTENT_RESOURCES = Object.freeze(['company', 'profile', 'contact', 'questionnaire',
  'home.module', 'home.layout', 'product', 'uiConfig', 'internalNote', 'mediaLimit']);
export function adminCatalogInput(input) {
  const kind = input?.kind;
  if (kind === 'tags' || kind === 'settings') { shape(input, ['kind']); return input; }
  if (kind === 'tag.save') {
    shape(input, ['kind', 'name']); if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 40) invalid('标签名称需为1至40字。');
    return { kind, name: input.name.trim() };
  }
  if (kind === 'media') {
    shape(input, ['kind', 'mediaId', 'poster']); if (typeof input.mediaId !== 'string' || !/^[\w-]{1,128}$/.test(input.mediaId) || typeof input.poster !== 'boolean') invalid(); return input;
  }
  if (kind === 'products') {
    shape(input, ['kind'], ['page','limit','q','archived']); const page = Number(input.page || 1), limit = Number(input.limit || 20), q = input.q || '';
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || typeof q !== 'string' || q.length > 100 || input.archived !== undefined && !['0','1'].includes(input.archived)) invalid();
    return { kind, page, limit, q, archived: input.archived === '1' };
  }
  invalid();
}
export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
export function shape(value, fields, optional = []) {
  if (!object(value) || fields.some(key => !Object.hasOwn(value, key))
    || Object.keys(value).some(key => !fields.includes(key) && !optional.includes(key))) invalid();
  return value;
}
export function invalid(message = '请提供有效的代建资料。') { throw new MerchantStoreError('invalid_input', 400, message); }
export function version(value) { if (!Number.isSafeInteger(value) || value < 0) invalid('资料版本无效。'); return value; }
export function requestKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(value)) invalid('请求标识无效。');
  return value;
}
export function adminWrite(value) {
  shape(value, ['requestKey', 'expectedDataVersion', 'resource', 'payload'], ['clientItemId']);
  requestKey(value.requestKey); version(value.expectedDataVersion);
  if (!ADMIN_CONTENT_RESOURCES.includes(value.resource) || !object(value.payload)) invalid();
  if (value.clientItemId !== undefined && (typeof value.clientItemId !== 'string'
    || !/^[A-Za-z0-9_-]{1,128}$/.test(value.clientItemId))) invalid();
  // Copy JSON before hashing; rejects cycles, accessors and non-JSON values.
  const walk = (item, ancestors = new Set()) => {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number' && Number.isFinite(item) && (!Number.isInteger(item) || Number.isSafeInteger(item))) return item;
    if ((!object(item) && !Array.isArray(item)) || ancestors.has(item)) invalid();
    ancestors.add(item);
    const result = Array.isArray(item) ? [] : {};
    for (const key of Object.keys(item).sort()) {
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (!Object.hasOwn(descriptor, 'value') || key === '__proto__') invalid();
      result[key] = walk(descriptor.value, ancestors);
    }
    ancestors.delete(item);
    return result;
  };
  const result = walk(value);
  if (Buffer.byteLength(JSON.stringify(result)) > 2 * 1024 * 1024) invalid('单条资料过大。');
  return result;
}
export const writeDigest = value => createHash('sha256').update(JSON.stringify(adminWrite(value))).digest('hex');
export function stableProductId(merchantId, key) {
  const digest = createHash('sha256').update(`ui2-product\0${merchantId}\0${key}`).digest('hex');
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}
export function batchInput(value) {
  shape(value, ['items']);
  if (!Array.isArray(value.items) || value.items.length < 1 || value.items.length > 50) invalid('每批需为1至50条。');
  const items = value.items.map(adminWrite);
  if (new Set(items.map(item => item.requestKey)).size !== items.length
    || items.some(item => !item.clientItemId) || new Set(items.map(item => item.clientItemId)).size !== items.length) invalid('批内标识不能重复。');
  return items;
}
export function pagination(value = {}) {
  shape(value, [], ['merchantId', 'before', 'limit']);
  const limit = value.limit === undefined ? 20 : Number(value.limit);
  const before = value.before === undefined || value.before === null ? null : Number(value.before);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100
    || before !== null && (!Number.isSafeInteger(before) || before < 1)
    || value.merchantId !== undefined && (typeof value.merchantId !== 'string' || !value.merchantId)) invalid();
  return { merchantId: value.merchantId ?? null, before, limit };
}
export function previewInput(value) {
  shape(value, ['expectedDataVersion', 'template'], ['ttlSeconds']); version(value.expectedDataVersion);
  if (!object(value.template)) invalid();
  const ttlSeconds = value.ttlSeconds ?? 900;
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > 3600) invalid('预览有效期需为1至60分钟。');
  return { ...value, ttlSeconds };
}
export const previewDigest = token => {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new MerchantStoreError('preview_not_found', 404, '预览已失效。');
  return createHash('sha256').update(token).digest('hex');
};

// Preview snapshots never contain private contact or questionnaire answers.
export function readonlyPreview(value) {
  if (!object(value)) invalid();
  const source = object(value.snapshot) ? value.snapshot : value;
  const allowed = ['schemaVersion', 'sceneType', 'uiConfig', 'company', 'home', 'products', 'categories',
    'publicGroups', 'groups', 'showGroupTabs', 'showTabs', 'productCount', 'moduleCount', 'assets', 'name', 'sections'];
  return Object.fromEntries(allowed.filter(key => Object.hasOwn(source, key)).map(key => [key, structuredClone(source[key])]));
}
