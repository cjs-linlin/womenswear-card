import { detectMedia, IMAGE_BYTES } from '../../local-merchant-content.mjs';
import { MerchantStoreError } from '../errors.mjs';
import { MOBILE_TOKEN_PATTERN, mobileDigest, mobileSessionRequired } from '../domain/mobile-auth.mjs';
import { performance } from 'node:perf_hooks';
import { createBackendUnavailableError } from './error-protocol.mjs';
import { MEDIA_OPERATIONS } from './media-registry.mjs';
import { CARD_OPERATIONS } from './card-registry.mjs';
import { ENGAGEMENT_OPERATIONS } from './engagement-registry.mjs';
import { MEDIA_RUNTIME_OPERATIONS, mediaRuntimeDigest } from './media-runtime-registry.mjs';
import { BUSINESS_MEDIA_BUCKET, BUSINESS_MEDIA_PREFIX, validateBusinessMediaRef } from './blob-store.mjs';
import { validateUi2MediaUpload } from './ui2-media-policy.mjs';

const VIDEO_BYTES = 16 * 1024 * 1024;
const MOBILE_READ_RPC = 'card_mobile_v1_read';
const MOBILE_AUTH_RPC = 'card_mobile_v1_auth';
const unavailable = () => createBackendUnavailableError('protocol');
const invalid = message => { throw new MerchantStoreError('invalid_input', 400, message); };
const platformInvalid = message => { throw new MerchantStoreError('invalid_platform_contact', 400, message); };
const mobileNotFound = () => new MerchantStoreError('media_not_found', 404, '媒体文件不存在。');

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

export function createProductionMediaExtension(bus, { blobStore, client, runMaintenance } = {}) {
  if (!bus || typeof bus.callRuntime !== 'function' || !blobStore || blobStore.kind !== 'cloudbase-pg-private'
    || blobStore.bucket !== BUSINESS_MEDIA_BUCKET || blobStore.prefix !== BUSINESS_MEDIA_PREFIX
    || !['put', 'get', 'getRange', 'info', 'listPages', 'hashUnknownObject', 'remove'].every(name => typeof blobStore[name] === 'function') || !client) throw unavailable();
  const runtime = (operation, args) => bus.callRuntime(MEDIA_RUNTIME_OPERATIONS[operation].name, args);
  const blobOptions = () => ({ signal: bus.currentSignal?.() });
  const requireMobileMediaToken = token => {
    const actor = bus.currentActor();
    if (typeof token !== 'string' || !MOBILE_TOKEN_PATTERN.test(token)
      || actor === null || typeof actor !== 'object' || Array.isArray(actor)
      || Object.keys(actor).sort().join(',') !== 'kind,tokenDigest'
      || actor.kind !== 'mobile' || actor.tokenDigest !== mobileDigest(token)) throw mobileSessionRequired();
  };
  const requireCurrentMobileSession = async () => {
    const result = await bus.read(MOBILE_AUTH_RPC, { operation: 'session.get', input: {} });
    if (result?.schemaVersion !== 1 || result.operation !== 'session.get') throw unavailable();
    if (result.value === null) throw mobileSessionRequired();
    return result.value;
  };
  const resolveMobileMedia = async (mediaId, poster = false) => {
    if (typeof mediaId !== 'string' || !/^[\w-]{1,128}$/.test(mediaId)) throw mobileNotFound();
    const result = await bus.read(MOBILE_READ_RPC, { operation: 'media.ref', input: { mediaId, ...(poster ? { poster: true } : {}) } });
    if (result?.schemaVersion !== 1 || result.operation !== 'media.ref') throw unavailable();
    return validateBusinessMediaRef(result.value?.ref);
  };
  const handle = value => ({ operationId: value.operationId, issuedAtMs: value.issuedAtMs, stageHash: value.stageHash });
  async function upload(kind, merchantId, input) {
    if (kind !== 'platform') validateUi2MediaUpload(input);
    const normalized = kind === 'platform' ? normalizePlatform(input) : normalizeMedia(input);
    if (kind === 'platform') validateUi2MediaUpload({ schemaVersion: 2, kind: 'image', bytes: normalized.bytes, contentType: normalized.contentType });
    normalized.sourceMediaId = kind === 'platform' ? null : sourceId(normalized.sourceMediaId);
    // Recheck the existing principal before creating a persistent stage. The
    // stage RPC itself checks it again after obtaining the business lock.
    await bus.read(MEDIA_OPERATIONS[kind === 'owner' ? 'owner_authorize' : 'platform_authorize'].name, kind === 'owner' ? { merchantId } : {});
    const envelope = bus.newEnvelope(), mediaId = bus.id(envelope, kind === 'owner' ? 'merchant-media' : 'platform-media');
    const makeRef = (part, material) => ({ bucket: BUSINESS_MEDIA_BUCKET,
      objectKey: `${BUSINESS_MEDIA_PREFIX}${kind === 'owner' ? `merchant/${merchantId}` : 'platform'}/${mediaId}/${part}`,
      contentType: material.contentType, bytes: material.bytes.length, sha256: bus.digest(material.bytes) });
    const objects = { main: makeRef('main', normalized), ...(normalized.poster ? { poster: makeRef('poster', normalized.poster) } : {}) };
    const args = { operationId: envelope.requestId, issuedAtMs: envelope.issuedAtMs, kind, merchantId,
      mediaId, mediaKind: normalized.kind, contentType: normalized.contentType, bytes: normalized.bytes.length,
      sourceMediaId: normalized.sourceMediaId, objects };
    // Stable IDs and content must survive explicit same-envelope retries.
    const fingerprint = mediaRuntimeDigest(args);
    if (bus.memo(envelope, 'media-runtime-input', () => fingerprint) !== fingerprint) {
      throw new MerchantStoreError('idempotency_conflict', 409, '当前操作标识已用于其他请求，请重新发起操作。');
    }
    let staged;
    try { staged = await runtime('stage', args); }
    catch {
      // A lost stage response is recovered by the same immutable manifest;
      // there are still no Storage objects and no new random operation ID.
      staged = await runtime('stage', args);
    }
    if (staged.state === 'committed') return staged.result;
    if (staged.state !== 'uploading' || staged.leaseUntilMs < bus.now()) throw unavailable();
    try {
      await blobStore.put(objects.main, normalized.bytes, blobOptions());
      if (normalized.poster) await blobStore.put(objects.poster, normalized.poster.bytes, blobOptions());
      // Keep the complete-read SHA contract even when a provider was injected.
      for (const ref of Object.values(objects)) await bus.readBlob(ref);
    } catch (error) {
      // The journal owns partial objects. A service GC first claims/seals it
      // under the same lock; the uploader never deletes an unsealed object.
      if (typeof runMaintenance === 'function') {
        try { await runMaintenance(() => removeClaim({ ...handle(staged), objects })); } catch {}
      } else { try { await runtime('reconcile', handle(staged)); } catch {} }
      throw error instanceof MerchantStoreError ? error : unavailable();
    }
    try { return await runtime('commit', handle(staged)); }
    catch (error) {
      // Once commit was dispatched, every failure is potentially an earlier
      // success. Reconcile without changing IDs, and never compensate here.
      try {
        const result = await runtime('reconcile', handle(staged));
        if (result.state === 'committed') return result.result;
      } catch {}
      throw error;
    }
  }
  async function removeClaim(args, maintenance) {
    maintenance?.check();
    const claim = await (maintenance ? maintenance.race(runtime('gc_claim', args)) : runtime('gc_claim', args));
    if (claim.state !== 'delete_claimed') return { claimed: 0, deleted: 0 };
    const removed = [];
    for (const ref of Object.values(claim.objects)) {
      maintenance?.check();
      try {
        await blobStore.remove(ref, maintenance?.options ?? blobOptions());
        if (await blobStore.info(ref, maintenance?.options ?? blobOptions()) === null) removed.push(ref);
      } catch {
        // A lost DELETE response is reconciled with info. Unconfirmed parts
        // remain in the durable claim for the next process.
        try { if (await blobStore.info(ref, maintenance?.options ?? blobOptions()) === null) removed.push(ref); } catch {}
      }
    }
    maintenance?.check();
    const finish = runtime('gc_finish', { operationId: claim.operationId, claimId: claim.claimId,
      stageHash: claim.stageHash, deleted: removed });
    await (maintenance ? maintenance.race(finish) : finish);
    return { claimed: 1, deleted: removed.length };
  }
  async function resolveMedia({ method, args }) {
    if (!Array.isArray(args)) throw unavailable();
    if (method === 'mobileGetMedia' || method === 'mobileGetMediaPoster') {
      if (args.length !== 2) throw unavailable();
      const [token, mediaId] = args;
      requireMobileMediaToken(token);
      const ref = await resolveMobileMedia(mediaId, method === 'mobileGetMediaPoster');
      return { mediaId, contentType: ref.contentType, bytes: ref.bytes, sha256: ref.sha256, ref };
    }
    if (method === 'getVisitorMedia' || method === 'getVisitorMediaPoster') {
      if (args.length !== 3) throw unavailable();
      const [slug, mediaId, token] = args;
      const unlockDigest = typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) ? bus.digest(token) : null;
      const result = await bus.read('card_visitor_v1_read', {
        operation: 'media.ref', input: { slug, mediaId, unlockDigest, ...(method === 'getVisitorMediaPoster' ? { poster: true } : {}) },
      });
      if (!result || result.schemaVersion !== 1 || result.operation !== 'media.ref') throw unavailable();
      const ref = validateBusinessMediaRef(result.value?.ref);
      return { mediaId, contentType: ref.contentType, bytes: ref.bytes, sha256: ref.sha256, ref };
    }
    let result, mediaId;
    if (method === 'getMedia' || method === 'getMediaPoster') {
      if (args.length !== 2) throw unavailable();
      mediaId = args[1];
      result = await bus.read(MEDIA_OPERATIONS.owner_ref.name, { merchantId: args[0], mediaId, poster: method === 'getMediaPoster' });
    } else if (method === 'getPlatformContactQr') {
      if (args.length < 1 || args.length > 2) throw unavailable();
      mediaId = args[0];
      result = await bus.read(MEDIA_OPERATIONS.platform_ref.name, { id: mediaId, publicOnly: args[1]?.publicOnly === true });
    } else if (method === 'readPublishedMedia') {
      if (args.length < 2 || args.length > 4) throw unavailable();
      mediaId = args[1];
      result = await bus.read(CARD_OPERATIONS.media_ref.name, { card: args[0], mediaId, version: args[2] ?? null, poster: args[3] === true });
    } else if (method === 'readCardContactQr') {
      if (args.length < 1 || args.length > 3) throw unavailable();
      result = await bus.read(ENGAGEMENT_OPERATIONS.contact_qr_ref.name, { card: args[0], visitor: { present: args[1] !== undefined,
        digest: typeof args[1] === 'string' && /^[\w-]{43}$/.test(args[1]) ? bus.digest(args[1]) : null }, expectedRevision: args[2] ?? null });
      mediaId = result.ref.objectKey.split('/').at(-2);
    } else throw unavailable();
    const ref = validateBusinessMediaRef(result.ref);
    return { mediaId, contentType: ref.contentType, bytes: ref.bytes, sha256: ref.sha256, ref };
  }
  async function readRange({ method, args, range = null }) {
    if (method === 'mobileGetMedia' || method === 'mobileGetMediaPoster') {
      const value = await resolveMedia({ method, args });
      if (!range || Object.keys(range).sort().join(',') !== 'end,start' || !Number.isSafeInteger(range.start)
        || !Number.isSafeInteger(range.end) || range.start < 0 || range.start > range.end || range.end >= value.bytes) throw unavailable();
      const result = await bus.readBlobRange(value.ref, range);
      await requireCurrentMobileSession();
      return { contentType: result.contentType, bytes: result.bytes.length, content: result.bytes,
        range: { start: result.start, end: result.end, size: result.totalBytes } };
    }
    const value = await resolveMedia({ method, args });
    if (range === null) {
      const result = await bus.readBlob(value.ref);
      return { contentType: result.contentType, bytes: result.bytes.length, content: result.bytes, range: null };
    }
    if (!range || Object.keys(range).sort().join(',') !== 'end,start' || !Number.isSafeInteger(range.start)
      || !Number.isSafeInteger(range.end) || range.start < 0 || range.start > range.end || range.end >= value.bytes) throw unavailable();
    const result = await bus.readBlobRange(value.ref, range);
    return { contentType: result.contentType, bytes: result.bytes.length, content: result.bytes,
      range: { start: result.start, end: result.end, size: result.totalBytes } };
  }
  let sweeping;
  async function sweepMedia({ limit = 100 } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw unavailable();
    if (sweeping) return sweeping;
    sweeping = (async () => {
      // This bounds the entire sweep, independently of each RPC/provider's
      // own deadline. A timed-out claim remains durable for the next worker.
      const deadline = performance.now() + 60_000, controller = new AbortController();
      const signal = bus.currentSignal?.();
      let rejectStopped;
      const stopped = new Promise((_, reject) => { rejectStopped = reject; });
      stopped.catch(() => {});
      const stop = () => { controller.abort(); rejectStopped(unavailable()); };
      const timer = setTimeout(stop, 60_000);
      if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
      const maintenance = { options: { signal: controller.signal }, check() {
        if (controller.signal.aborted || performance.now() >= deadline) throw unavailable();
      }, race: pending => Promise.race([pending, stopped]) };
      try {
      let claimed = 0, deleted = 0, after = null, remaining = limit, scan;
      const processClaim = async args => {
        const result = await removeClaim(args, maintenance);
        claimed += result.claimed;
        deleted += result.deleted;
        remaining -= result.claimed;
      };
      do {
        maintenance.check();
        const page = await maintenance.race(runtime('gc_page', { after, limit: remaining }));
        scan ??= page.scan;
        for (const item of page.items) { await processClaim({ ...handle(item), objects: null }); if (remaining === 0) break; }
        if (page.done || remaining === 0) break;
        if (page.after === null || page.after === after) throw unavailable();
        after = page.after;
      } while (remaining > 0);
      const checkpoint = async next => {
        maintenance.check();
        const result = await maintenance.race(runtime('gc_finish', { scan, next }));
        if (!result.updated) throw unavailable();
        scan = result.scan;
      };
      if (remaining > 0) {
        const processedStages = new Set();
        let pageCursor = scan.cursor;
        // A resumed round can finish before a newly inserted, lower key. After
        // its reset is acknowledged, use the remaining budget for one origin
        // round. Keep the same deadline, claim fences and durable CAS stream.
        let mayWrap = scan.cursor !== null || scan.afterKey !== null;
        storage: while (remaining > 0) {
        let startOriginRound = false;
        for await (const page of blobStore.listPages({ ...maintenance.options, cursor: pageCursor })) {
          for (const value of page.items) {
            maintenance.check();
            if (scan.afterKey !== null && value.objectKey <= scan.afterKey) continue;
            if (value.createdAtMs !== null && value.createdAtMs <= bus.now() - 30 * 60_000) {
              const response = await maintenance.race(bus.callRuntime('card_runtime_v1_query', {
                dataset: 'media_inspect', selector: { bucket: value.bucket, objectKey: value.objectKey }, version: null, after: null,
              }));
              const inspected = response.items[0];
              if (inspected.state === 'staged') {
                const ref = validateBusinessMediaRef(inspected.ref);
                const id = inspected.handle.operationId;
                if (ref.bucket === value.bucket && ref.objectKey === value.objectKey && ref.bytes === value.bytes
                  && ref.contentType === value.contentType && !processedStages.has(id)) {
                  processedStages.add(id);
                  await processClaim({ ...inspected.handle, objects: null });
                }
              } else if (inspected.state === 'untracked') {
                const ref = validateBusinessMediaRef(await blobStore.hashUnknownObject(value, maintenance.options));
                const keyHash = mediaRuntimeDigest([ref.bucket, ref.objectKey]);
                const operationId = `${keyHash.slice(0, 8)}-${keyHash.slice(8, 12)}-${keyHash.slice(12, 16)}-${keyHash.slice(16, 20)}-${keyHash.slice(20, 32)}`;
                const objects = { main: ref };
                await processClaim({ operationId, issuedAtMs: value.createdAtMs, stageHash: mediaRuntimeDigest(objects), objects });
              } else if (inspected.state !== 'retained') throw unavailable();
            }
            // This is a small service-only CAS checkpoint, not deletion
            // authority. Claim fences are still mandatory before any DELETE.
            await checkpoint({ cursor: pageCursor, afterKey: value.objectKey });
            if (remaining === 0) break storage;
          }
          // Reset is the explicit completed-round state. A restart reuses the
          // last durable page/key even when the previous worker hit its budget.
          await checkpoint({ cursor: page.cursor, afterKey: null });
          pageCursor = page.cursor;
          if (page.done) {
            startOriginRound = mayWrap;
            mayWrap = false;
            break;
          }
        }
        if (!startOriginRound) break;
        }
      }
      return { claimed, deleted };
      } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
    })().finally(() => { sweeping = undefined; });
    return sweeping;
  }
  const raw = async (method, args) => {
    const { range, ...value } = await readRange({ method, args });
    return value;
  };
  const methods = {
    uploadMedia: (merchantId, input) => upload('owner', merchantId, input),
    uploadPlatformContactQr: input => upload('platform', null, input),
    getMedia: (...args) => raw('getMedia', args), getMediaPoster: (...args) => raw('getMediaPoster', args),
    getPlatformContactQr: (...args) => raw('getPlatformContactQr', args),
    readPublishedMedia: (...args) => raw('readPublishedMedia', args), readCardContactQr: (...args) => raw('readCardContactQr', args),
  };
  return Object.freeze({ methods: Object.freeze(methods), controls: Object.freeze({ resolveMedia, readRange, sweepMedia }) });
}
