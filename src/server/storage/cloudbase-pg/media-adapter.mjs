import { detectMedia, IMAGE_BYTES } from '../../local-merchant-content.mjs';
import { MerchantStoreError } from '../errors.mjs';
import { createBackendUnavailableError } from './error-protocol.mjs';
import { businessError } from './business-errors.mjs';
import { MEDIA_OPERATIONS } from './media-registry.mjs';
import { businessDigest } from './business-bus.mjs';

const VIDEO_BYTES = 16 * 1024 * 1024;
const invalid = message => { throw new MerchantStoreError('invalid_input', 400, message); };
const platformInvalid = message => { throw new MerchantStoreError('invalid_platform_contact', 400, message); };
const conflict = () => new MerchantStoreError('idempotency_conflict', 409, '当前操作标识已用于其他请求，请重新发起操作。');

function sourceId(value) {
  if (value === undefined) return null;
  if (value === null) value = '';
  if (typeof value !== 'string') invalid('原始图片需要是文字。');
  value = value.trim();
  if (!value) invalid('请输入原始图片。');
  if (value.length > 128) invalid('原始图片不能超过 128 字。');
  if (!/^[\w-]+$/.test(value)) invalid('原始图片不正确。');
  return value;
}

function normalizeMedia({ data, bytes, kind, contentType, posterBytes, posterData, sourceMediaId }) {
  const maximum = kind === 'image' ? IMAGE_BYTES : VIDEO_BYTES;
  if (!['image', 'video', undefined].includes(kind)) invalid('请选择有效的图片或视频。');
  let raw;
  if (Buffer.isBuffer(bytes)) raw = Buffer.from(bytes);
  else {
    if (typeof data !== 'string' || !data) invalid('请选择有效的图片或视频。');
    if (data.length > Math.ceil(maximum / 3) * 4) throw new MerchantStoreError('media_too_large', 413, `文件大小不能超过 ${maximum / 1024 / 1024} MB。`);
    if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) invalid('文件数据格式不正确。');
    raw = Buffer.from(data, 'base64');
    if (raw.toString('base64') !== data) invalid('文件数据格式不正确。');
  }
  const detected = detectMedia(raw);
  if (!detected || (kind && !detected.startsWith(`${kind}/`)) || (contentType && detected !== contentType)) {
    throw new MerchantStoreError('unsupported_media', 415, '请上传 JPEG、PNG、WebP、GIF 图片或 MP4 视频。');
  }
  const [actualKind] = detected.split('/');
  if (posterData !== undefined) {
    if (typeof posterData !== 'string' || posterData.length > 2 * 1024 * 1024 || posterData.length % 4 !== 0
      || !/^[A-Za-z0-9+/]+={0,2}$/.test(posterData)) invalid('视频封面无效。');
    posterBytes = Buffer.from(posterData, 'base64');
    if (posterBytes.toString('base64') !== posterData) invalid('视频封面无效。');
  }
  const posterType = posterBytes && detectMedia(posterBytes);
  if (posterBytes && (actualKind !== 'video' || !Buffer.isBuffer(posterBytes) || !posterType?.startsWith('image/') || posterBytes.length > IMAGE_BYTES)) invalid('视频封面无效，请重新选择视频。');
  const actualMaximum = actualKind === 'image' ? IMAGE_BYTES : VIDEO_BYTES;
  if (raw.length > actualMaximum) throw new MerchantStoreError('media_too_large', 413, `文件大小不能超过 ${actualMaximum / 1024 / 1024} MB。`);
  return { bytes: raw, kind: actualKind, contentType: detected, poster: posterBytes ? { bytes: Buffer.from(posterBytes), contentType: posterType } : null, sourceMediaId };
}

function normalizePlatform({ kind, bytes, data, contentType, posterBytes, sourceMediaId }) {
  if (kind !== 'image' || posterBytes !== undefined || sourceMediaId !== undefined) platformInvalid('请选择二维码图片。');
  let raw = bytes;
  if (!Buffer.isBuffer(raw)) {
    if (typeof data !== 'string' || !data || data.length > Math.ceil(IMAGE_BYTES / 3) * 4) platformInvalid('请选择不超过 5 MB 的二维码图片。');
    if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) platformInvalid('图片数据格式不正确。');
    raw = Buffer.from(data, 'base64');
    if (raw.toString('base64') !== data) platformInvalid('图片数据格式不正确。');
  }
  if (!raw.length || raw.length > IMAGE_BYTES) throw new MerchantStoreError('media_too_large', 413, '二维码图片不能超过 5 MB。');
  const type = detectMedia(raw);
  if (!type?.startsWith('image/') || (contentType && contentType !== type)) throw new MerchantStoreError('unsupported_media', 415, '请上传 JPEG、PNG、WebP 或 GIF 图片。');
  return { bytes: Buffer.from(raw), contentType: type, kind: 'image', poster: null };
}

export function createMediaExtension(bus, { blobStore } = {}) {
  const name = op => MEDIA_OPERATIONS[op].name;
  const checkStore = () => {
    if (!blobStore || typeof blobStore.put !== 'function' || typeof blobStore.get !== 'function'
      || typeof blobStore.remove !== 'function' || typeof blobStore.bucket !== 'string' || !blobStore.bucket) throw businessError('blob_store_unavailable');
  };
  const rawResult = async ref => {
    const { bytes, contentType } = await bus.readBlob(ref);
    return { contentType, bytes: bytes.length, content: bytes };
  };
  async function uploadObjects(e, namespace, id, normalized) {
    checkStore();
    return bus.memo(e, 'media-objects', async () => {
      const uploaded = [];
      const put = async (part, data) => {
        const ref = { bucket: blobStore.bucket, objectKey: `${blobStore.prefix ?? ''}${namespace}/${id}/${part}`,
          contentType: data.contentType, bytes: data.bytes.length, sha256: bus.digest(data.bytes) };
        uploaded.push(ref);
        await blobStore.put(ref, Buffer.from(data.bytes));
        const verified = await bus.readBlob(ref);
        if (verified.bytes.length !== ref.bytes) throw createBackendUnavailableError('protocol');
        return ref;
      };
      try {
        const result = { main: await put('main', normalized) };
        if (normalized.poster) result.poster = await put('poster', normalized.poster);
        return result;
      } catch {
        await Promise.allSettled(uploaded.map(ref => blobStore.remove(ref)));
        throw createBackendUnavailableError('protocol');
      }
    });
  }
  function rememberInput(e, signature) {
    const fingerprint = bus.digest(JSON.stringify(signature));
    if (bus.memo(e, 'media-input', () => fingerprint) !== fingerprint) throw conflict();
  }
  async function finalize(op, args, e, objects) {
    await Promise.all(Object.values(objects).map(ref => bus.readBlob(ref)));
    // Even a definitive 4xx only proves this attempt rolled back. A previous
    // same-envelope attempt may already have committed and lost its response.
    // After dispatch, retain objects for authoritative reconciliation in 8C.
    return bus.write(name(op), args, { envelope: e });
  }
  const methods = {
    async uploadMedia(merchantId, input) {
      const normalized = normalizeMedia(input);
      await bus.read(name('owner_authorize'), { merchantId });
      const sourceMediaId = sourceId(normalized.sourceMediaId);
      const e = bus.newEnvelope(), id = bus.id(e, 'merchant-media');
      rememberInput(e, [merchantId, normalized.kind, normalized.contentType, bus.digest(normalized.bytes), normalized.poster ? bus.digest(normalized.poster.bytes) : null, sourceMediaId]);
      const objects = await uploadObjects(e, `merchant/${merchantId}`, id, normalized);
      return finalize('finalize', { merchantId, id, kind: normalized.kind, contentType: normalized.contentType,
        bytes: normalized.bytes.length, sourceMediaId, objects }, e, objects);
    },
    async getMedia(merchantId, mediaId) { return rawResult((await bus.read(name('owner_ref'), { merchantId, mediaId, poster: false })).ref); },
    async getMediaPoster(merchantId, mediaId) { return rawResult((await bus.read(name('owner_ref'), { merchantId, mediaId, poster: true })).ref); },
    async uploadPlatformContactQr(input) {
      const normalized = normalizePlatform(input);
      await bus.read(name('platform_authorize'), {});
      const e = bus.newEnvelope(), id = bus.id(e, 'platform-media');
      rememberInput(e, ['platform', normalized.contentType, bus.digest(normalized.bytes)]);
      const objects = await uploadObjects(e, 'platform', id, normalized);
      return finalize('platform_finalize', { id, contentType: normalized.contentType, bytes: normalized.bytes.length, objects }, e, objects);
    },
    async getPlatformContactQr(id, { publicOnly = false } = {}) {
      return rawResult((await bus.read(name('platform_ref'), { id, publicOnly })).ref);
    },
  };
  return Object.freeze({ methods: Object.freeze(methods) });
}

// No CloudBase bucket/API is created or accessed here. This provider owns real
// bytes only for the explicitly injected, isolated fixture lifetime.
export function createMemoryBlobStore({ bucket = 'fixture-memory', prefix = '' } = {}) {
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(bucket) || typeof prefix !== 'string') throw businessError('business_rpc_invalid');
  const objects = new Map();
  const key = ref => `${ref.bucket}\0${ref.objectKey}`;
  return Object.freeze({
    kind: 'memory-fixture', bucket, prefix,
    async put(ref, bytes) {
      if (ref.bucket !== bucket || !Buffer.isBuffer(bytes) || bytes.length !== ref.bytes
        || businessDigest(bytes) !== ref.sha256) throw businessError('business_rpc_invalid');
      const existing = objects.get(key(ref));
      if (existing && (existing.ref.sha256 !== ref.sha256 || existing.ref.contentType !== ref.contentType)) throw conflict();
      objects.set(key(ref), { ref: { ...ref }, bytes: Buffer.from(bytes) });
    },
    async get(ref) {
      const value = objects.get(key(ref));
      if (!value) throw createBackendUnavailableError('protocol');
      return { bytes: Buffer.from(value.bytes), contentType: value.ref.contentType };
    },
    async remove(ref) {
      const value = objects.get(key(ref));
      if (value && value.ref.sha256 === ref.sha256) objects.delete(key(ref));
    },
    references: () => [...objects.values()].map(value => ({ ...value.ref })),
    clear: () => objects.clear(),
  });
}
