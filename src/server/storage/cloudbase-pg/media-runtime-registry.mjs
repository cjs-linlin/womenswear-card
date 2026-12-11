import { createHash } from 'node:crypto';
import { copyBusinessJson } from './business-bus.mjs';
import { isBusinessMediaKey, BUSINESS_MEDIA_BUCKET } from './blob-store.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const keys = (value, required, optional = []) => object(value) && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const time = value => Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
const id = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const ref = value => keys(value, ['bucket', 'objectKey', 'contentType', 'bytes', 'sha256']) && value.bucket === BUSINESS_MEDIA_BUCKET
  && isBusinessMediaKey(value.objectKey) && ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime'].includes(value.contentType)
  && Number.isSafeInteger(value.bytes) && value.bytes > 0 && value.bytes <= 16 * 1024 * 1024 && hash(value.sha256);
const objects = (value, empty = false) => keys(value, empty ? [] : ['main'], empty ? ['main', 'poster'] : ['poster'])
  && Object.values(value).every(ref) && (Object.keys(value).length !== 2 || value.main.objectKey !== value.poster.objectKey);
const scan = value => keys(value, ['cursor','afterKey','version']) && Number.isSafeInteger(value.version) && value.version >= 0
  && (value.cursor === null || typeof value.cursor === 'string' && Buffer.byteLength(value.cursor) >= 1 && Buffer.byteLength(value.cursor) <= 8192 && !/[\x00-\x1f\x7f]/u.test(value.cursor) && !/^https?:/i.test(value.cursor))
  && (value.afterKey === null || isBusinessMediaKey(value.afterKey));
const asset = value => keys(value, ['id', 'kind', 'contentType', 'bytes', 'hasPoster'], ['sourceMediaId']) && id(value.id)
  && ['image', 'video'].includes(value.kind) && typeof value.contentType === 'string' && Number.isSafeInteger(value.bytes)
  && value.bytes > 0 && value.bytes <= 16 * 1024 * 1024 && typeof value.hasPoster === 'boolean'
  && (!Object.hasOwn(value, 'sourceMediaId') || id(value.sourceMediaId));
const platform = value => keys(value, ['id', 'kind', 'contentType', 'bytes', 'previewUrl']) && id(value.id) && value.kind === 'image'
  && ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(value.contentType) && Number.isSafeInteger(value.bytes)
  && value.bytes > 0 && value.bytes <= 5 * 1024 * 1024 && value.previewUrl === `/api/admin/platform-contact/media/${value.id}`;
const stage = value => keys(value, ['state', 'operationId', 'issuedAtMs', 'stageHash', 'leaseUntilMs', 'mediaId', 'objects'], ['result'])
  && ['uploading', 'committed', 'sealed', 'deleting', 'deleted'].includes(value.state) && uuid(value.operationId)
  && time(value.issuedAtMs) && hash(value.stageHash) && time(value.leaseUntilMs) && id(value.mediaId) && objects(value.objects)
  && (value.state === 'committed' ? Object.hasOwn(value, 'result') && (asset(value.result) || platform(value.result)) : !Object.hasOwn(value, 'result'));
const specs = [
  ['stage', 'write', stage],
  ['commit', 'write', value => asset(value) || platform(value)],
  ['reconcile', 'read', stage],
  ['gc_page', 'read', value => keys(value, ['items', 'after', 'done', 'scan']) && scan(value.scan) && Array.isArray(value.items) && value.items.length <= 100
    && value.items.every(stage) && (value.after === null || uuid(value.after)) && typeof value.done === 'boolean'
    && (value.done ? value.after === null : value.after !== null && value.items.length > 0)],
  ['gc_claim', 'write', value => keys(value, ['state', 'claimId', 'operationId', 'stageHash', 'objects'])
    && ['keep', 'pending', 'delete_claimed'].includes(value.state) && uuid(value.operationId) && hash(value.stageHash)
    && (value.state === 'delete_claimed' ? hash(value.claimId) : value.claimId === null) && objects(value.objects, true)],
  ['gc_finish', 'write', value => keys(value, ['scan','updated']) && scan(value.scan) && typeof value.updated === 'boolean'
    || keys(value, ['state', 'remaining']) && ['deleting', 'deleted'].includes(value.state)
      && objects(value.remaining, true) && (value.state === 'deleted') === (Object.keys(value.remaining).length === 0)],
];
export const MEDIA_RUNTIME_OPERATIONS = Object.freeze(Object.fromEntries(specs.map(([operation, effect]) =>
  [operation, Object.freeze({ name: `card_media_v2_${operation}`, effect })])));
export const MEDIA_RUNTIME_RPC_DESCRIPTORS = Object.freeze(specs.map(([operation, effect, validator]) => Object.freeze({
  name: MEDIA_RUNTIME_OPERATIONS[operation].name, effect, retry: 'none', maxResponseBytes: 256 * 1024,
  allow204: false, allowNull: false, allowArray: false, allowScalar: false,
  validateResult(value) { try { return validator(copyBusinessJson(value)) === true; } catch { return false; } },
})));
export const mediaRuntimeDigest = value => createHash('sha256').update(JSON.stringify(copyBusinessJson(value))).digest('hex');
