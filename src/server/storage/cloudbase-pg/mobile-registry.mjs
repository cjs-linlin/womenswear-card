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
  'products.list', 'products.get', 'categories.list', 'home.get', 'contact.get', 'media.usage', 'media.ref', 'tags.list',
]);
export const MOBILE_COMMAND_OPERATIONS = Object.freeze([
  'products.save', 'products.archive', 'products.delete', 'categories.save', 'categories.delete',
  'home.module.save', 'home.layout.save', 'contact.save',
  'visitor.settings.get', 'visitor.settings.save', 'visitor.questionnaire.save', 'tags.save',
]);
export const MOBILE_AI_OPERATIONS = Object.freeze([
  'quota.get', 'job.reserve', 'job.attach', 'job.release', 'job.get', 'job.refund',
]);
export const MOBILE_PIPELINE_OPERATIONS = Object.freeze([
  'pipeline.create', 'pipeline.list', 'pipeline.get', 'pipeline.redraw', 'pipeline.retry',
  'internal.claim', 'internal.heartbeat', 'internal.update', 'internal.release', 'internal.attachJob',
  'internal.refundReservation', 'internal.createDraftProduct', 'internal.updateDraftProduct', 'internal.mediaRef',
  'internal.categories',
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

const merchant = value => keys(value, ['id', 'name', 'enabled', 'sceneType', 'expireAt', 'isExpired', 'uiConfig'], ['aiFlatDailyLimit'])
  && textId(value.id) && typeof value.name === 'string' && typeof value.enabled === 'boolean'
  && typeof value.sceneType === 'string' && (value.expireAt === null || iso(value.expireAt))
  && typeof value.isExpired === 'boolean' && uiConfig(value.uiConfig)
  && (value.aiFlatDailyLimit === undefined
    || Number.isSafeInteger(value.aiFlatDailyLimit) && value.aiFlatDailyLimit >= 0 && value.aiFlatDailyLimit <= 999);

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

const RESOURCE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const VISITOR_SLUG = /^[A-Za-z0-9_-]{8,32}$/;
const FIELD_ID = /^[A-Za-z0-9_-]{1,64}$/;
const asciiLower = value => value.replace(/[A-Z]/g, character => String.fromCharCode(character.charCodeAt(0) + 32));

const visitorTag = value => keys(value, ['id', 'name', 'count']) && textId(value.id)
  && typeof value.name === 'string' && value.name.length > 0 && value.name.length <= 40 && count(value.count);

const visitorField = value => keys(value, ['id', 'label', 'required'])
  && typeof value.id === 'string' && FIELD_ID.test(value.id)
  && typeof value.label === 'string' && value.label.length >= 1 && value.label.length <= 40
  && typeof value.required === 'boolean';

const visitorQuestionnaire = value => {
  if (!keys(value, ['enabled', 'fields']) || typeof value.enabled !== 'boolean'
    || !Array.isArray(value.fields) || value.fields.length > 6 || !value.fields.every(visitorField)) return false;
  const ids = new Set(), labels = new Set();
  for (const item of value.fields) {
    const labelKey = asciiLower(item.label);
    if (ids.has(item.id) || labels.has(labelKey)) return false;
    ids.add(item.id); labels.add(labelKey);
  }
  return true;
};

const visitorShowcaseColumn = column => keys(column, ['mode', 'productIds'])
  && ['all', 'selected'].includes(column.mode)
  && Array.isArray(column.productIds) && column.productIds.length <= 2000
  && column.productIds.every(id => typeof id === 'string' && RESOURCE_ID.test(id))
  && (column.mode === 'selected' || column.productIds.length === 0);

const visitorShowcase = value => keys(value, ['version', 'columns']) && value.version === 2
  && keys(value.columns, ['new', 'hot'])
  && visitorShowcaseColumn(value.columns.new) && visitorShowcaseColumn(value.columns.hot);

const visitorSettings = value => keys(value, ['slug', 'accessEnabled', 'posterStyle', 'showcase', 'questionnaire', 'tags'])
  && typeof value.slug === 'string' && VISITOR_SLUG.test(value.slug)
  && typeof value.accessEnabled === 'boolean'
  && ['minimal', 'gallery', 'single'].includes(value.posterStyle)
  && visitorShowcase(value.showcase) && visitorQuestionnaire(value.questionnaire)
  && Array.isArray(value.tags) && value.tags.every(visitorTag);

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
  'tags.list': value => keys(value, ['items']) && Array.isArray(value.items) && value.items.every(visitorTag),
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
  'visitor.settings.get': visitorSettings,
  'visitor.settings.save': visitorSettings,
  'visitor.questionnaire.save': visitorSettings,
  'tags.save': term,
});

const QUOTA_DATE = /^\d{4}-\d{2}-\d{2}$/;
const aiQuota = value => keys(value, ['enabled', 'dailyLimit', 'usedToday', 'remainingToday'])
  && typeof value.enabled === 'boolean'
  && Number.isSafeInteger(value.dailyLimit) && value.dailyLimit >= 0 && value.dailyLimit <= 999
  && count(value.usedToday) && count(value.remainingToday)
  && value.enabled === (value.dailyLimit > 0)
  && value.remainingToday === Math.max(0, value.dailyLimit - value.usedToday);

const aiValidators = Object.freeze({
  'quota.get': aiQuota,
  'job.reserve': value => keys(value, ['reservationId', 'quotaDate', 'quota'])
    && typeof value.reservationId === 'string' && UUID.test(value.reservationId)
    && typeof value.quotaDate === 'string' && QUOTA_DATE.test(value.quotaDate) && aiQuota(value.quota),
  'job.attach': value => keys(value, ['reservationId', 'jobId', 'quotaDate', 'state', 'quota'])
    && typeof value.reservationId === 'string' && UUID.test(value.reservationId)
    && textId(value.jobId) && typeof value.quotaDate === 'string' && QUOTA_DATE.test(value.quotaDate)
    && value.state === 'reserved' && aiQuota(value.quota),
  'job.release': value => keys(value, ['refunded', 'quota'])
    && typeof value.refunded === 'boolean' && aiQuota(value.quota),
  'job.get': value => keys(value, ['jobId', 'reservationId', 'quotaDate', 'state'])
    && textId(value.jobId) && typeof value.reservationId === 'string' && UUID.test(value.reservationId)
    && typeof value.quotaDate === 'string' && QUOTA_DATE.test(value.quotaDate)
    && ['reserved', 'refunded'].includes(value.state),
  'job.refund': value => keys(value, ['reservationId', 'quotaDate', 'refunded', 'quota'])
    && typeof value.reservationId === 'string' && UUID.test(value.reservationId)
    && typeof value.quotaDate === 'string' && QUOTA_DATE.test(value.quotaDate)
    && typeof value.refunded === 'boolean' && aiQuota(value.quota),
});

const PIPELINE_PUBLIC_KEYS = ['id', 'merchantId', 'status', 'sourceVideoMediaId', 'keyframeMediaIds',
  'draftProductId', 'modelId', 'sceneId', 'poseId', 'flatMediaId', 'modelMediaId', 'generatedName', 'generatedDescription',
  'generatedTags', 'categoryId', 'categoryConfidence', 'failedStep', 'errorCode', 'errorMessage',
  'activeOp', 'activeOpStatus', 'activeModelId', 'activeSceneId', 'activePoseId', 'activeError', 'awaitingConfirm',
  'createdAt', 'updatedAt', 'finishedAt', 'product'];
const PIPELINE_INTERNAL_KEYS = ['flatReservationId', 'modelReservationId', 'flatStudioJobId', 'modelStudioJobId',
  'activeReservationId', 'activeStudioJobId', 'leaseOwner', 'leaseExpiresAt', 'attemptCount'];
const PIPELINE_STATUSES = ['queued', 'extracting', 'flat_running', 'copy_running', 'model_running',
  'pending_confirm', 'partial_failed', 'failed'];
const PIPELINE_WORKER = /^[A-Za-z0-9_.:-]{1,128}$/;
const nullableTextId = value => value === null || textId(value);
const nullablePoseId = value => value === null || typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
const nullableText = maximum => value => value === null || typeof value === 'string' && value.length <= maximum;
const contentProduct = value => keys(value, ['id', 'name', 'sku', 'description', 'categoryId', 'tagIds', 'mediaIds', 'archived', 'assets'])
  && isContentProduct(value);

function pipelineFields(value) {
  return textId(value.id) && textId(value.merchantId) && PIPELINE_STATUSES.includes(value.status)
    && nullableTextId(value.sourceVideoMediaId)
    && Array.isArray(value.keyframeMediaIds) && value.keyframeMediaIds.length <= 5
    && value.keyframeMediaIds.every(id => typeof id === 'string' && RESOURCE_ID.test(id))
    && nullableTextId(value.draftProductId) && textId(value.modelId) && textId(value.sceneId)
    && nullablePoseId(value.poseId)
    && nullableTextId(value.flatMediaId) && nullableTextId(value.modelMediaId)
    && nullableText(100)(value.generatedName) && nullableText(1000)(value.generatedDescription)
    && Array.isArray(value.generatedTags) && value.generatedTags.length <= 10
    && value.generatedTags.every(tag => typeof tag === 'string' && tag.length <= 30)
    && nullableTextId(value.categoryId)
    && (value.categoryConfidence === null || typeof value.categoryConfidence === 'number'
      && Number.isFinite(value.categoryConfidence) && value.categoryConfidence >= 0 && value.categoryConfidence <= 1)
    && (value.failedStep === null || ['extract', 'flat', 'model'].includes(value.failedStep))
    && nullableText(100)(value.errorCode) && nullableText(500)(value.errorMessage)
    && (value.activeOp === null || ['flat', 'model'].includes(value.activeOp))
    && (value.activeOpStatus === null || ['running', 'failed'].includes(value.activeOpStatus))
    && (value.activeModelId === null || textId(value.activeModelId))
    && (value.activeSceneId === null || textId(value.activeSceneId))
    && nullablePoseId(value.activePoseId)
    && nullableText(500)(value.activeError)
    && typeof value.awaitingConfirm === 'boolean'
    && iso(value.createdAt) && iso(value.updatedAt) && (value.finishedAt === null || iso(value.finishedAt))
    && (value.product === null || contentProduct(value.product));
}
const pipelinePublic = value => keys(value, PIPELINE_PUBLIC_KEYS) && pipelineFields(value);
const pipelineInternal = value => keys(value, [...PIPELINE_PUBLIC_KEYS, ...PIPELINE_INTERNAL_KEYS])
  && pipelineFields(value)
  && typeof value.flatReservationId === 'string' && UUID.test(value.flatReservationId)
  && typeof value.modelReservationId === 'string' && UUID.test(value.modelReservationId)
  && (value.flatStudioJobId === null || textId(value.flatStudioJobId))
  && (value.modelStudioJobId === null || textId(value.modelStudioJobId))
  && (value.activeReservationId === null || typeof value.activeReservationId === 'string' && UUID.test(value.activeReservationId))
  && (value.activeStudioJobId === null || textId(value.activeStudioJobId))
  && (value.leaseOwner === null || typeof value.leaseOwner === 'string' && PIPELINE_WORKER.test(value.leaseOwner))
  && (value.leaseExpiresAt === null || iso(value.leaseExpiresAt))
  && count(value.attemptCount);
const pipelineEnvelope = value => keys(value, ['pipeline', 'quota']) && pipelinePublic(value.pipeline) && aiQuota(value.quota);
const pipelineList = value => keys(value, ['items', 'quota']) && Array.isArray(value.items)
  && value.items.length <= 100 && value.items.every(pipelinePublic) && aiQuota(value.quota);
const pipelineOne = value => keys(value, ['pipeline']) && pipelineInternal(value.pipeline);
const pipelineValidators = Object.freeze({
  'pipeline.create': pipelineEnvelope,
  'pipeline.list': pipelineList,
  'pipeline.get': pipelineEnvelope,
  'pipeline.redraw': pipelineEnvelope,
  'pipeline.retry': pipelineEnvelope,
  'internal.claim': value => keys(value, ['claimed', 'pipeline']) && typeof value.claimed === 'boolean'
    && (value.claimed ? pipelineInternal(value.pipeline) : value.pipeline === null),
  'internal.heartbeat': value => keys(value, ['alive', 'leaseExpiresAt']) && typeof value.alive === 'boolean'
    && (value.alive ? iso(value.leaseExpiresAt) : value.leaseExpiresAt === null),
  'internal.update': pipelineOne,
  'internal.release': value => keys(value, ['released', 'pipeline']) && typeof value.released === 'boolean'
    && pipelineInternal(value.pipeline),
  'internal.attachJob': pipelineOne,
  'internal.refundReservation': value => keys(value, ['refunded', 'quota', 'pipeline']) && typeof value.refunded === 'boolean'
    && aiQuota(value.quota) && pipelineInternal(value.pipeline),
  'internal.createDraftProduct': pipelineOne,
  'internal.updateDraftProduct': pipelineOne,
  'internal.mediaRef': mediaRef,
  'internal.categories': value => keys(value, ['items']) && Array.isArray(value.items)
    && value.items.length <= 500 && value.items.every(term),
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
  Object.freeze({
    name: 'card_mobile_v1_ai', effect: 'write', retry: 'none', maxResponseBytes: 256 * 1024,
    allow204: false, allowNull: false, allowArray: false, allowScalar: false,
    validateResult: validator(MOBILE_AI_OPERATIONS, aiValidators),
  }),
  Object.freeze({
    name: 'card_mobile_v1_pipeline', effect: 'write', retry: 'none', maxResponseBytes: 1024 * 1024,
    allow204: false, allowNull: false, allowArray: false, allowScalar: false,
    validateResult: validator(MOBILE_PIPELINE_OPERATIONS, pipelineValidators),
  }),
]);
