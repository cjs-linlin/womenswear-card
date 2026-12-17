import { createContentRules, CONTENT_MODULES } from '../domain/content.mjs';
import { resolveUiConfig } from '../../local-ui-config.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, required, optional = []) => object(value) && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const text = (value, max = 128) => typeof value === 'string' && value.length <= max;
const id = value => text(value) && value.length > 0;
const count = value => Number.isSafeInteger(value) && value >= 0;
const strings = value => Array.isArray(value) && value.every(id);
const equal = (a, b) => JSON.stringify(sort(a)) === JSON.stringify(sort(b));
const sort = value => Array.isArray(value) ? value.map(sort) : object(value)
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sort(value[key])])) : value;
const rules = createContentRules();
export const isContentAsset = value => keys(value, ['id', 'kind', 'contentType', 'bytes', 'hasPoster'], ['sourceMediaId'])
  && id(value.id) && (value.kind === 'image' ? ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(value.contentType) : value.kind === 'video' && ['video/mp4', 'video/quicktime'].includes(value.contentType))
  && count(value.bytes) && value.bytes > 0 && value.bytes <= (value.kind === 'image' ? 5 : 18) * 1024 * 1024 && typeof value.hasPoster === 'boolean'
  && (!Object.hasOwn(value, 'sourceMediaId') || id(value.sourceMediaId));
const assets = value => Array.isArray(value) && value.every(isContentAsset) && new Set(value.map(row => row.id)).size === value.length;
const company = value => keys(value, ['merchantId', 'name', 'description']) && id(value.merchantId)
  && text(value.name, 100) && value.name.length > 0 && text(value.description, 1000);
const profile = value => {
  if (!keys(value, ['merchantId', 'name', 'description', 'englishName', 'slogan', 'intro', ...Object.keys(CONTENT_MODULES), 'assets', 'uiConfig'])
    || !company({ merchantId: value.merchantId, name: value.name, description: value.description }) || !assets(value.assets)) return false;
  try {
    const { merchantId, assets: ignoredAssets, uiConfig, ...body } = value;
    const mediaIds = [...new Set([...body.intro.mediaIds, ...Object.keys(CONTENT_MODULES).flatMap(section => body[section].items.flatMap(item => item.mediaIds))])];
    return equal(value.assets.map(asset => asset.id), mediaIds)
      && equal(rules.profile({ ...body, description: '' }), { ...body, description: '' })
      && (equal(resolveUiConfig('merchant', uiConfig), uiConfig) || equal(resolveUiConfig('personal', uiConfig), uiConfig));
  } catch { return false; }
};
const contact = value => {
  if (!keys(value, ['name', 'phone', 'address', 'qrMediaId', 'assets']) || !assets(value.assets)
    || !text(value.name, 100) || !text(value.phone, 40) || !text(value.address, 240) || !text(value.qrMediaId)) return false;
  try {
    const { assets: ignoredAssets, ...fields } = value;
    return equal(value.assets.map(asset => asset.id), value.qrMediaId ? [value.qrMediaId] : [])
      && value.assets.every(asset => asset.kind === 'image')
      && (value.phone ? equal(rules.contact(fields), fields)
        : equal(fields, { name: '', phone: '', address: '', qrMediaId: '' }));
  } catch { return false; }
};
const questionnaire = value => { try { return equal(rules.questionnaire(value), value); } catch { return false; } };
const term = value => keys(value, ['id', 'name']) && id(value.id) && text(value.name, 40) && value.name.length > 0;
export const isContentProduct = value => {
  if (!keys(value, ['id', 'name', 'sku', 'description', 'categoryId', 'tagIds', 'mediaIds', 'archived', 'assets'])
    || !id(value.id) || !text(value.categoryId) || typeof value.archived !== 'boolean' || !assets(value.assets)) return false;
  try {
    const fields = { name: value.name, sku: value.sku, description: value.description, categoryId: value.categoryId || null, tagIds: value.tagIds, mediaIds: value.mediaIds };
    return equal(rules.product(fields), fields) && equal(value.assets.map(asset => asset.id), value.mediaIds)
      && value.assets.every(asset => asset.kind === 'image');
  } catch { return false; }
};
const page = value => keys(value, ['items', 'total', 'page', 'limit']) && Array.isArray(value.items) && value.items.every(isContentProduct)
  && count(value.total) && Number.isSafeInteger(value.page) && value.page >= 1 && value.page <= 1000000
  && Number.isSafeInteger(value.limit) && value.limit >= 1 && value.limit <= 100 && value.items.length <= value.limit;
const specifications = [
  ['company_get', 'read', company], ['company_save', 'write', company],
  ['profile_get', 'read', profile], ['profile_save', 'write', profile],
  ['contact_get', 'read', contact], ['contact_save', 'write', contact],
  ['questionnaire_get', 'read', questionnaire], ['questionnaire_save', 'write', questionnaire],
  ['terms_list', 'read', value => keys(value, ['items']) && Array.isArray(value.items) && value.items.every(term)],
  ['term_save', 'write', term], ['term_delete', 'write', value => keys(value, ['id']) && id(value.id)],
  ['products_list', 'read', page], ['product_get', 'read', isContentProduct], ['product_save', 'write', isContentProduct],
  ['product_archive', 'write', isContentProduct], ['product_ids', 'read', strings],
  ['selected_products', 'read', value => Array.isArray(value) && value.every(isContentProduct)],
  ['category_counts', 'read', value => Array.isArray(value) && value.every(row => keys(row, ['id', 'name', 'total']) && id(row.id) && text(row.name, 40) && count(row.total))],
  ['uncategorized_count', 'read', count],
];
export const CONTENT_OPERATIONS = Object.freeze(Object.fromEntries(specifications.map(([operation, effect]) => [operation,
  Object.freeze({ name: `card_content_v1_${operation}`, effect })])));
export const CONTENT_RPC_DESCRIPTORS = Object.freeze(specifications.map(([operation, effect, validateResult]) => Object.freeze({
  name: CONTENT_OPERATIONS[operation].name, effect, retry: 'none', maxResponseBytes: operation === 'selected_products' ? 256 * 1024 * 1024 : 8 * 1024 * 1024,
  allow204: false, allowNull: false, allowArray: ['product_ids', 'selected_products', 'category_counts'].includes(operation),
  allowScalar: operation === 'uncategorized_count', validateResult,
})));
