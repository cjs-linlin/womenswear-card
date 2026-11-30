import { createCardRules, canonicalJson, DETAIL_SECTIONS, MAX_PRODUCT_SELECTION } from '../domain/cards.mjs';
import { CONTENT_MODULES } from '../domain/content.mjs';
import { isContentAsset, isContentProduct } from './content-registry.mjs';
import { CONTENT_RPC_DESCRIPTORS } from './content-registry.mjs';
import { resolveUiConfig } from '../../local-ui-config.mjs';
import { MerchantStoreError } from '../errors.mjs';

const object = v => v !== null && typeof v === 'object' && !Array.isArray(v)
  && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const keys = (v, required, optional = []) => object(v) && required.every(k => Object.hasOwn(v, k))
  && Object.keys(v).every(k => required.includes(k) || optional.includes(k));
const text = (v, n = 128) => typeof v === 'string' && v.length <= n;
const id = v => text(v) && v.length > 0;
const count = v => Number.isSafeInteger(v) && v >= 0;
const arr = (v, test, n = 20000) => Array.isArray(v) && v.length <= n && v.every(test);
const strings = (v, n = 20000) => arr(v, id, n);
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const ui = v => object(v) && (same(resolveUiConfig('merchant', v), v) || same(resolveUiConfig('personal', v), v));
const rules = createCardRules(MerchantStoreError);
const profileCheck = CONTENT_RPC_DESCRIPTORS.find(d => d.name === 'card_content_v1_profile_get').validateResult;
const questionsCheck = CONTENT_RPC_DESCRIPTORS.find(d => d.name === 'card_content_v1_questionnaire_get').validateResult;
const contact = v => keys(v, ['name', 'phone', 'address', 'qrMediaId']) && text(v.name, 100)
  && text(v.phone, 40) && text(v.address, 240) && text(v.qrMediaId);
const questions = v => questionsCheck({ questions: v });
const asset = v => isContentAsset(v) && !Object.hasOwn(v, 'sourceMediaId');
const MAX_INTRO_MEDIA = 20;
const MAX_MODULE_ITEMS = 30;
const MAX_PRODUCT_MEDIA = 9;
const MAX_SECTION_MEDIA = Math.max(...Object.values(CONTENT_MODULES));
const MAX_PROFILE_ASSETS = MAX_INTRO_MEDIA + MAX_MODULE_ITEMS * Object.values(CONTENT_MODULES).reduce((sum, cap) => sum + cap, 0);
const MAX_PUBLIC_ASSETS = MAX_PROFILE_ASSETS + MAX_PRODUCT_SELECTION * MAX_PRODUCT_MEDIA;
// A standalone section result has no section discriminator in its frozen DTO;
// it uses the largest finite section bound. Nested modules know their section.
const item = (v, maximumMedia = MAX_SECTION_MEDIA) => keys(v, ['id', 'title', 'description', 'mediaIds']) && id(v.id)
  && text(v.title, 100) && text(v.description, 1000) && strings(v.mediaIds, maximumMedia);
const intro = v => keys(v, ['enabled', 'mediaIds'], ['title']) && typeof v.enabled === 'boolean' && strings(v.mediaIds, MAX_INTRO_MEDIA)
  && (!Object.hasOwn(v, 'title') || typeof v.title === 'string' && Array.from(v.title).length <= 20);
const module = (v, section) => keys(v, ['enabled', 'items'], ['title']) && typeof v.enabled === 'boolean'
  && arr(v.items, entry => item(entry, CONTENT_MODULES[section]), MAX_MODULE_ITEMS)
  && (!Object.hasOwn(v, 'title') || typeof v.title === 'string' && Array.from(v.title).length <= 20);
const company = v => keys(v, ['name', 'englishName', 'slogan', 'description', 'intro', ...DETAIL_SECTIONS])
  && text(v.name, 100) && text(v.englishName, 100) && text(v.slogan, 160) && text(v.description, 1000)
  && intro(v.intro) && DETAIL_SECTIONS.every(k => module(v[k], k));
const product = v => keys(v, ['id', 'name', 'sku', 'description', 'categoryId', 'categoryName', 'mediaIds', 'tagNames'])
  && id(v.id) && text(v.name, 100) && text(v.sku, 80) && text(v.description, 1000)
  && text(v.categoryId) && text(v.categoryName, 40) && strings(v.mediaIds, MAX_PRODUCT_MEDIA) && arr(v.tagNames, x => text(x, 40), 30);
const lockedContact = v => keys(v, ['maskedPhone', 'locked']) && text(v.maskedPhone, 11) && v.locked === true;
const publicContact = v => lockedContact(v) || keys(v, ['name', 'phone', 'address', 'qrMediaId', 'maskedPhone', 'locked'])
  && contact(Object.fromEntries(['name', 'phone', 'address', 'qrMediaId'].map(k => [k, v[k]])))
  && text(v.maskedPhone, 11) && v.locked === false;
export const isCardSnapshot = (v, unlocked = false) => keys(v, ['company', 'products', 'contact', 'assets', 'productCount', 'moduleCount', 'sceneType', 'uiConfig'])
  && company(v.company) && arr(v.products, product, MAX_PRODUCT_SELECTION) && arr(v.assets, asset, MAX_PUBLIC_ASSETS)
  && (unlocked ? publicContact(v.contact) : lockedContact(v.contact)) && count(v.productCount)
  && v.productCount === v.products.length && count(v.moduleCount) && v.moduleCount <= 7
  && ['merchant', 'personal'].includes(v.sceneType) && ui(v.uiConfig);
const template = v => {
  if (!keys(v, ['id', 'name', 'sections', 'categories']) || !text(v.id)) return false;
  try { const { id: ignored, ...body } = v; return same(rules.normalizeTemplate(body, { draft: true }), body); }
  catch { return false; }
};
const term = v => keys(v, ['id', 'name']) && text(v.id) && text(v.name, 40);
const source = v => keys(v, ['merchant', 'profile', 'contact', 'questions', 'categories', 'tags', 'products'])
  && keys(v.merchant, ['id', 'sceneType', 'uiConfig', 'dataVersion']) && id(v.merchant.id)
  && ['merchant', 'personal'].includes(v.merchant.sceneType) && ui(v.merchant.uiConfig) && count(v.merchant.dataVersion)
  && profileCheck(v.profile) && contact(v.contact) && questions(v.questions)
  && arr(v.categories, term, Infinity) && arr(v.tags, term, Infinity) && arr(v.products, isContentProduct);
const publication = v => keys(v, ['snapshot', 'contact', 'questions', 'cardName', 'dataVersion'])
  && isCardSnapshot(v.snapshot) && contact(v.contact) && questions(v.questions) && text(v.cardName, 100) && count(v.dataVersion);
const ownerInput = v => keys(v, ['template', 'templateVersion', 'dataVersion', 'sentCount', 'source', 'publication'])
  && template(v.template) && count(v.templateVersion) && count(v.dataVersion) && count(v.sentCount)
  && (v.sentCount === 0 && v.source === null && v.publication === null
    || source(v.source) && publication(v.publication) && v.dataVersion === v.publication.dataVersion);
const summary = v => keys(v, ['id', 'name', 'companyName', 'productCount', 'moduleCount', 'coverMediaId', 'sentCount'], ['sections', 'categories'])
  && id(v.id) && text(v.name, 100) && text(v.companyName, 100) && count(v.productCount) && count(v.moduleCount)
  && v.moduleCount <= 7 && text(v.coverMediaId) && count(v.sentCount);
const detail = v => summary(v) && Object.hasOwn(v, 'sections') && Object.hasOwn(v, 'categories')
  && template({ id: v.id, name: v.name, sections: v.sections, categories: v.categories });
const publishedCard = v => {
  if (!object(v) || !id(v.card) || !id(v.revision)) return false;
  const { card: ignoredCard, revision: ignoredRevision, ...snapshot } = v;
  return isCardSnapshot(snapshot, true);
};
export const isCardBlobRef = v => keys(v, ['bucket', 'objectKey', 'contentType', 'bytes', 'sha256'])
  && text(v.bucket, 256) && v.bucket.length > 0 && text(v.objectKey, 2048) && v.objectKey.length > 0
  && text(v.contentType, 100) && v.contentType.length > 0 && count(v.bytes) && v.bytes > 0
  && typeof v.sha256 === 'string' && /^[0-9a-f]{64}$/.test(v.sha256);
const specifications = [
  ['owner_inputs', 'read', v => keys(v, ['items']) && Array.isArray(v.items) && v.items.every(ownerInput)],
  ['template_save', 'write', detail], ['template_refresh', 'write', detail],
  ['publish', 'write', v => keys(v, ['card', 'revision', 'path', 'title']) && id(v.card) && id(v.revision)
    && v.path === '/pages/card/index?card=' + v.card && text(v.title, 100)],
  ['sync', 'write', v => keys(v, ['updated', 'revision']) && count(v.updated) && (v.revision === null || id(v.revision))],
  ['public_view', 'read', v => keys(v, ['kind', 'value']) && (v.kind === 'card' ? publishedCard(v.value)
    : v.kind === 'product' ? product(v.value) : v.kind === 'section' && item(v.value))],
  ['media_ref', 'read', v => keys(v, ['ref']) && isCardBlobRef(v.ref)],
  ['lead_context', 'read', v => keys(v, ['merchantId', 'revision', 'contact', 'questions', 'uiConfig', 'maskedPhone', 'cardName', 'merchantName'])
    && id(v.merchantId) && id(v.revision) && contact(v.contact) && questions(v.questions) && ui(v.uiConfig)
    && text(v.maskedPhone, 11) && text(v.cardName, 100) && text(v.merchantName, 100)],
];
export const CARD_OPERATIONS = Object.freeze(Object.fromEntries(specifications.map(([operation, effect]) => [operation,
  Object.freeze({ name: `card_cards_v1_${operation}`, effect })])));
export const CARD_RPC_DESCRIPTORS = Object.freeze(specifications.map(([operation, effect, validateResult]) => Object.freeze({
  name: CARD_OPERATIONS[operation].name, effect, retry: 'none',
  maxResponseBytes: ['owner_inputs', 'public_view'].includes(operation) ? 256 * 1024 * 1024 : 8 * 1024 * 1024,
  allow204: false, allowNull: false, allowArray: false, allowScalar: false, validateResult,
})));
