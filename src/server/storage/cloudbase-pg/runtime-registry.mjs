import { canonicalJson, createCardRules, DETAIL_SECTIONS } from '../domain/cards.mjs';
import { MerchantStoreError } from '../errors.mjs';
import { isContentAsset, isContentProduct, CONTENT_RPC_DESCRIPTORS } from './content-registry.mjs';
import { CARD_RPC_DESCRIPTORS, isCardBlobRef } from './card-registry.mjs';
import { resolveUiConfig } from '../../local-ui-config.mjs';

export const RUNTIME_PAGE_BYTES = 4 * 1024 * 1024;
export const RUNTIME_PAGE_ITEMS = 16384;
export const RUNTIME_CANONICAL_BYTES = 384 * 1024 * 1024;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
export function isRuntimeJson(value, ancestors = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return true;
  if (typeof value === 'number') return Number.isSafeInteger(value);
  if (!value || typeof value !== 'object' || ancestors.has(value) || Object.getOwnPropertySymbols(value).length) return false;
  if (Array.isArray(value) ? Object.getPrototypeOf(value) !== Array.prototype : !object(value)) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Array.isArray(value) && Object.keys(descriptors).length !== value.length + 1) return false;
  ancestors.add(value);
  try { return Object.entries(descriptors).every(([key, field]) => Array.isArray(value) && key === 'length'
    || field.enumerable && Object.hasOwn(field, 'value') && isRuntimeJson(field.value, ancestors)); }
  finally { ancestors.delete(value); }
}
const keys = (v, required, optional = []) => object(v) && required.every(key => Object.hasOwn(v, key))
  && Object.keys(v).every(key => required.includes(key) || optional.includes(key));
const text = (v, max = 128) => typeof v === 'string' && v.length <= max;
const id = v => text(v) && v.length > 0;
const count = v => Number.isSafeInteger(v) && v >= 0;
const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const hash = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const rules = createCardRules(MerchantStoreError);
const oldCard = operation => CARD_RPC_DESCRIPTORS.find(d => d.name === `card_cards_v1_${operation}`).validateResult;
const oldContent = operation => CONTENT_RPC_DESCRIPTORS.find(d => d.name === `card_content_v1_${operation}`).validateResult;
const contact = v => keys(v, ['name', 'phone', 'address', 'qrMediaId']) && text(v.name, 100) && text(v.phone, 40) && text(v.address, 240) && text(v.qrMediaId);
const sections = (value, name = '') => {
  try { return same(rules.normalizeTemplate({ name, sections: value, categories: [] }, { draft: true }).sections, value); }
  catch { return false; }
};
const merchant = v => keys(v, ['id', 'sceneType', 'uiConfig', 'dataVersion']) && id(v.id) && count(v.dataVersion)
  && ['merchant', 'personal'].includes(v.sceneType) && same(resolveUiConfig(v.sceneType, v.uiConfig), v.uiConfig);
const rootProfile = v => keys(v, ['merchantId', 'name', 'description', 'englishName', 'slogan', 'intro', ...DETAIL_SECTIONS, 'uiConfig'])
  && id(v.merchantId) && text(v.name, 100) && text(v.description, 1000) && text(v.englishName, 100) && text(v.slogan, 160)
  && keys(v.intro, ['enabled', 'mediaIds'], ['title']) && typeof v.intro.enabled === 'boolean' && Array.isArray(v.intro.mediaIds)
  && v.intro.mediaIds.length <= 20 && v.intro.mediaIds.every(id) && (!Object.hasOwn(v.intro, 'title') || typeof v.intro.title === 'string' && Array.from(v.intro.title).length <= 20)
  && DETAIL_SECTIONS.every(section => keys(v[section], ['enabled', 'items'], ['title']) && typeof v[section].enabled === 'boolean'
    && Array.isArray(v[section].items) && v[section].items.length === 0 && (!Object.hasOwn(v[section], 'title') || typeof v[section].title === 'string' && Array.from(v[section].title).length <= 20));
const sectionItem = v => oldCard('public_view')({ kind: 'section', value: v });
const publishedProduct = v => oldCard('public_view')({ kind: 'product', value: v });
const term = v => oldContent('terms_list')({ items: [v] });
const manifest = v => keys(v, ['id', 'name', 'sections', 'templateVersion', 'dataVersion', 'sentCount', 'merchant', 'profileRoot', 'contact', 'questions'])
  && text(v.id) && text(v.name, 100) && sections(v.sections, v.name) && count(v.templateVersion) && count(v.dataVersion) && count(v.sentCount)
  && merchant(v.merchant) && v.merchant.dataVersion === v.dataVersion
  && (v.sentCount === 0 && v.profileRoot === null && v.contact === null && v.questions === null
    || rootProfile(v.profileRoot) && contact(v.contact) && oldContent('questionnaire_get')({ questions: v.questions }));
const publicRoot = v => {
  if (!object(v) || !count(v.productCount) || !count(v.moduleCount) || Object.hasOwn(v, 'products') || Object.hasOwn(v, 'assets')) return false;
  // Reuse the complete frozen DTO after supplying empty transported arrays.
  return oldCard('public_view')({ kind: 'card', value: { ...v, productCount: 0, products: [], assets: [] } });
};
const rows = Object.freeze({
  owner_templates: v => keys(v, ['id', 'name', 'sections', 'templateVersion', 'sentCount']) && id(v.id) && text(v.name, 100) && sections(v.sections, v.name) && count(v.templateVersion) && count(v.sentCount),
  owner_manifest: manifest,
  owner_groups: v => keys(v, ['ordinal', 'categoryId', 'limit']) && count(v.ordinal) && v.ordinal > 0 && text(v.categoryId) && (v.limit === null || count(v.limit) && v.limit > 0),
  owner_group_products: v => keys(v, ['groupOrdinal', 'ordinal', 'productId']) && count(v.groupOrdinal) && v.groupOrdinal > 0 && count(v.ordinal) && v.ordinal > 0 && id(v.productId),
  owner_profile_items: v => keys(v, ['section', 'ordinal', 'item']) && DETAIL_SECTIONS.includes(v.section) && count(v.ordinal) && v.ordinal > 0 && sectionItem(v.item),
  owner_profile_assets: isContentAsset, owner_categories: v => keys(v, ['id', 'name']) && text(v.id) && text(v.name, 40), owner_products: isContentProduct, owner_tags: term,
  public_manifest: v => publicRoot(v) || publishedProduct(v) || sectionItem(v),
  public_section_items: v => keys(v, ['section', 'ordinal', 'item']) && DETAIL_SECTIONS.includes(v.section) && count(v.ordinal) && v.ordinal > 0 && sectionItem(v.item),
  public_products: publishedProduct, public_assets: v => isContentAsset(v) && !Object.hasOwn(v, 'sourceMediaId'),
  content_terms: term, content_product_ids: v => keys(v, ['id']) && id(v.id), content_selected_products: isContentProduct,
  content_category_counts: v => oldContent('category_counts')([v]),
  readiness: v => keys(v, ['ready', 'migrations', 'rpcCount']) && v.ready === true && v.rpcCount === 76
    && (same(v.migrations, ['20261130093226','20261130113000','20261130120000','20261130121000','20261130122000','20261130123000','20261130124000','20261201090000','20261201091000'])
      || same(v.migrations, ['20261130093226','20261130113000','20261130120000','20261130121000','20261130122000','20261130123000','20261130124000','20261201090000','20261201091000','20261201093000'])),
  media_inspect: v => keys(v, ['state', 'ref', 'handle']) && (['retained', 'untracked'].includes(v.state) && v.ref === null && v.handle === null
    || v.state === 'staged' && isCardBlobRef(v.ref) && keys(v.handle, ['operationId', 'issuedAtMs', 'stageHash'])
      && uuid(v.handle.operationId) && count(v.handle.issuedAtMs) && hash(v.handle.stageHash)),
});
export const RUNTIME_DATASETS = Object.freeze(Object.keys(rows));
export function isRuntimeCursor(dataset, value) {
  if (value === null) return true;
  if (!Array.isArray(value)) return false;
  if (dataset === 'owner_templates' || ['content_selected_products', 'content_product_ids'].includes(dataset)) return value.length === 2 && text(value[0], 64) && Number.isFinite(Date.parse(value[0])) && id(value[1]);
  if (dataset === 'owner_products') return value.length === 3 && count(value[0]) && value[0] > 0 && text(value[1], 64) && Number.isFinite(Date.parse(value[1])) && id(value[2]);
  if (['owner_categories', 'owner_tags', 'content_terms', 'content_category_counts'].includes(dataset)) return value.length === 2 && (value[0] === null && dataset === 'owner_categories' || text(value[0], 40)) && text(value[1]);
  const length = ['owner_group_products', 'owner_profile_items', 'public_section_items'].includes(dataset) ? 2 : 1;
  return value.length === length && value.every(value => count(value) && value > 0);
}
export function isRuntimeVersion(v) {
  if (['readiness', 'media_inspect'].includes(v?.kind)) return keys(v, ['kind']);
  if (v?.kind === 'owner') return keys(v, ['kind', 'merchantId', 'dataVersion', 'templateId', 'templateVersion'], ['visibility']) && id(v.merchantId) && count(v.dataVersion)
    && (v.templateId === null || id(v.templateId)) && (v.templateVersion === null || count(v.templateVersion))
    && (!Object.hasOwn(v, 'visibility') || typeof v.visibility === 'string' && (/^\d+:\d+:[\d,]*$/.test(v.visibility)
      || v.templateId === null && v.templateVersion === null && v.visibility.length === 78 && /^owner-list-v1:[0-9a-f]{64}$/.test(v.visibility)));
  if (v?.kind === 'content') return keys(v, ['kind', 'merchantId', 'dataVersion']) && id(v.merchantId) && count(v.dataVersion);
  return v?.kind === 'public' && keys(v, ['kind', 'card', 'revision']) && id(v.card) && id(v.revision);
}
export function isRuntimePage(value) {
  if (!isRuntimeJson(value) || !keys(value, ['v', 'dataset', 'version', 'items', 'after', 'done']) || value.v !== 1
    || !Object.hasOwn(rows, value.dataset) || !isRuntimeVersion(value.version) || !Array.isArray(value.items) || value.items.length > RUNTIME_PAGE_ITEMS
    || !value.items.every(rows[value.dataset]) || typeof value.done !== 'boolean' || value.done !== (value.after === null)
    || !isRuntimeCursor(value.dataset, value.after) || !value.done && value.items.length === 0) return false;
  return Buffer.byteLength(JSON.stringify(value)) <= RUNTIME_PAGE_BYTES;
}
export function isRuntimeOperation(value) {
  if (!isRuntimeJson(value)) return false;
  if (keys(value, ['state']) && value.state === 'unresolved') return true;
  return keys(value, ['state', 'operationId', 'issuedAtMs', 'expiresAtMs', 'intentHash'], ['result'])
    && ['prepared', 'committed', 'aborted'].includes(value.state) && uuid(value.operationId) && count(value.issuedAtMs) && count(value.expiresAtMs)
    && value.expiresAtMs === value.issuedAtMs + 86400000 && hash(value.intentHash)
    && (value.state === 'committed' ? Object.hasOwn(value, 'result') && (oldCard('publish')(value.result) || oldCard('sync')(value.result)) : !Object.hasOwn(value, 'result'));
}
const definitions = [
  ['card_runtime_v1_query', 'read', isRuntimePage],
  ['card_runtime_v1_sweep', 'write', v => keys(v, ['sealed', 'removed']) && count(v.sealed) && count(v.removed) && v.sealed + v.removed <= 100],
  ['card_cards_v2_prepare', 'write', v => isRuntimeOperation(v) && v.state !== 'unresolved'],
  ['card_cards_v2_commit', 'write', v => oldCard('publish')(v) || oldCard('sync')(v)],
  ['card_cards_v2_recover', 'read', isRuntimeOperation], ['card_cards_v2_abort', 'write', isRuntimeOperation],
  ['card_cards_v2_template_write', 'write', v => keys(v, ['id', 'templateVersion', 'dataVersion']) && id(v.id) && count(v.templateVersion) && count(v.dataVersion)],
];
export const RUNTIME_RPC_DESCRIPTORS = Object.freeze(definitions.map(([name, effect, validate]) => Object.freeze({ name, effect, retry: effect === 'read' ? 'safe-read' : 'none',
  maxResponseBytes: name === 'card_runtime_v1_query' ? 8 * 1024 * 1024 : 1024 * 1024, allow204: false, allowNull: false, allowArray: false, allowScalar: false,
  validateResult: value => isRuntimeJson(value) && validate(value) })));
