const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (v, required, optional = []) => object(v) && required.every(k => Object.hasOwn(v, k))
  && Object.keys(v).every(k => required.includes(k) || optional.includes(k));
const textId = v => typeof v === 'string' && v.length > 0 && v.length <= 128;
const ref = v => keys(v, ['bucket', 'objectKey', 'contentType', 'bytes', 'sha256'])
  && typeof v.bucket === 'string' && v.bucket.length > 0 && typeof v.objectKey === 'string' && v.objectKey.length > 0
  && ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'video/quicktime'].includes(v.contentType)
  && Number.isSafeInteger(v.bytes) && v.bytes > 0 && v.bytes <= 18 * 1024 * 1024
  && typeof v.sha256 === 'string' && /^[0-9a-f]{64}$/.test(v.sha256);
const specifications = [
  ['owner_authorize', 'read', v => keys(v, ['merchantId']) && textId(v.merchantId)],
  ['finalize', 'write', v => keys(v, ['id', 'kind', 'contentType', 'bytes', 'hasPoster'], ['sourceMediaId'])
    && textId(v.id) && ['image', 'video'].includes(v.kind) && typeof v.hasPoster === 'boolean'
    && Number.isSafeInteger(v.bytes) && v.bytes > 0 && typeof v.contentType === 'string'
    && (!Object.hasOwn(v, 'sourceMediaId') || textId(v.sourceMediaId))],
  ['owner_ref', 'read', v => keys(v, ['ref']) && ref(v.ref)],
  ['platform_authorize', 'read', v => keys(v, ['allowed']) && v.allowed === true],
  ['platform_finalize', 'write', v => keys(v, ['id', 'kind', 'contentType', 'bytes', 'previewUrl'])
    && textId(v.id) && v.kind === 'image' && typeof v.contentType === 'string'
    && Number.isSafeInteger(v.bytes) && v.bytes > 0 && v.previewUrl === `/api/admin/platform-contact/media/${v.id}`],
  ['platform_ref', 'read', v => keys(v, ['ref']) && ref(v.ref)],
];
export const MEDIA_OPERATIONS = Object.freeze(Object.fromEntries(specifications.map(([op, effect]) => [op, Object.freeze({ name: `card_media_v1_${op}`, effect })])));
export const MEDIA_RPC_DESCRIPTORS = Object.freeze(specifications.map(([op, effect, validateResult]) => Object.freeze({
  name: MEDIA_OPERATIONS[op].name, effect, retry: 'none', maxResponseBytes: 32 * 1024,
  allow204: false, allowNull: false, allowArray: false, allowScalar: false, validateResult,
})));
