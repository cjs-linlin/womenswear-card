import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { StorageConfigurationError } from '../errors.mjs';
import { createBackendUnavailableError } from './error-protocol.mjs';
import { copyBusinessJson } from './business-bus.mjs';
import { parseCloudbasePgConfig } from './config.mjs';
import { BUSINESS_MEDIA_BUCKET, BUSINESS_MEDIA_PREFIX, isBusinessMediaKey, validateBusinessMediaRef } from './blob-store.mjs';

const MAX_BYTES = 18 * 1024 * 1024;
const TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime']);
const PAGE_SIZE = 100;
const META_SUFFIX = '.meta.json';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = () => createBackendUnavailableError('protocol');
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// Self-hosted replacement for the CloudBase private bucket: the same BlobStore
// contract (put/get/getRange/info/listPages/list/hashUnknownObject/remove) over
// a single persistent host directory. Keys are validated by isBusinessMediaKey
// and every resolved path is additionally confined to the configured root.
// Upload/delete metadata is mirrored into the platform-compatible
// storage.objects registry through the pg-gateway RPC card_storage_v1_sync,
// because the versioned media RPCs corroborate uploads and quota against it.
export function createLocalBlobStore({ environment = process.env, rootDir, timeoutMs = 60_000, sync, fetchImpl = globalThis.fetch } = {}) {
  const configured = rootDir ?? environment?.CARD_SELFHOST_MEDIA_DIR;
  if (typeof configured !== 'string' || !configured || configured.length > 4096 || /[\x00-\x1f\x7f]/u.test(configured)
    || !isAbsolute(configured) || configured === '/' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) {
    throw new StorageConfigurationError();
  }
  let syncCall;
  if (sync !== undefined) {
    if (typeof sync !== 'function') throw new StorageConfigurationError();
    syncCall = sync;
  } else {
    // Only explicit self-host configuration may drive the local media store.
    const config = parseCloudbasePgConfig(environment);
    if (config.selfhost !== true || typeof fetchImpl !== 'function') throw new StorageConfigurationError();
    syncCall = createStorageSync({ config, fetchImpl, timeoutMs });
  }
  const root = resolve(configured);
  const rootPrefix = root.endsWith(sep) ? root : root + sep;
  const pending = new Set();
  let closing = false, closePromise;

  function operation(work, signal) {
    if (closing) return Promise.reject(fail());
    if (signal !== undefined && !(signal instanceof AbortSignal)) return Promise.reject(fail());
    const controller = new AbortController();
    let rejectStop;
    const stopped = new Promise((_, reject) => { rejectStop = reject; });
    stopped.catch(() => {});
    const stop = () => { controller.abort(); rejectStop(fail()); };
    const timer = setTimeout(stop, timeoutMs);
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
    const task = Promise.race([Promise.resolve().then(() => work({ signal: controller.signal,
      race: p => Promise.race([Promise.resolve(p), stopped]) })), stopped]).catch(() => { throw fail(); }).finally(() => {
      clearTimeout(timer); signal?.removeEventListener('abort', stop); pending.delete(task);
    });
    pending.add(task);
    return task;
  }

  function contained(key) {
    const parts = key.split('/');
    if (parts.some(part => !part || part === '.' || part === '..' || part.includes('\\') || part.includes('\0'))) throw fail();
    const target = resolve(root, ...parts);
    if (!target.startsWith(rootPrefix)) throw fail();
    return target;
  }
  async function assertRoot({ create }) {
    let info;
    try { info = await lstat(root); }
    catch (error) {
      if (error?.code !== 'ENOENT' || !create) throw fail();
      await mkdir(root, { recursive: true, mode: 0o700 });
      info = await lstat(root);
    }
    if (info.isSymbolicLink() || !info.isDirectory()) throw fail();
  }
  async function regularFile(path) {
    let info;
    try { info = await lstat(path); } catch (error) { if (error?.code === 'ENOENT') return null; throw error; }
    if (info.isSymbolicLink() || !info.isFile()) throw fail();
    return info;
  }
  const metaPathFor = target => target + META_SUFFIX;
  function metadataValue(input) {
    let value;
    try { value = copyBusinessJson(input); } catch { throw fail(); }
    if (!object(value) || Object.keys(value).sort().join(',') !== 'bucket,bytes,contentType,createdAtMs,objectKey'
      || value.bucket !== BUSINESS_MEDIA_BUCKET || !isBusinessMediaKey(value.objectKey)
      || !TYPES.has(value.contentType) || !Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > MAX_BYTES
      || value.createdAtMs !== null && (!Number.isSafeInteger(value.createdAtMs) || value.createdAtMs < 0)) throw fail();
    return value;
  }
  function metaValue(value) {
    if (!object(value) || Object.keys(value).sort().join(',') !== 'bytes,contentType,createdAtMs,sha256'
      || !Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > MAX_BYTES
      || !TYPES.has(value.contentType) || typeof value.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(value.sha256)
      || !Number.isSafeInteger(value.createdAtMs) || value.createdAtMs < 0) throw fail();
    return value;
  }
  async function readMeta(target) {
    let text;
    try { text = await readFile(metaPathFor(target), 'utf8'); }
    catch (error) { if (error?.code === 'ENOENT') return null; throw error; }
    let value;
    try { value = JSON.parse(text); } catch { throw fail(); }
    return metaValue(value);
  }
  async function infoFor(ref) {
    await assertRoot({ create: false });
    const target = contained(ref.objectKey);
    const fileInfo = await regularFile(target);
    if (fileInfo === null) return null;
    const meta = await readMeta(target);
    if (!meta || fileInfo.size !== ref.bytes || meta.bytes !== ref.bytes || meta.contentType !== ref.contentType) throw fail();
    return { bucket: BUSINESS_MEDIA_BUCKET, objectKey: ref.objectKey, bytes: meta.bytes, contentType: meta.contentType, createdAtMs: meta.createdAtMs };
  }
  async function readAll(ref) {
    const target = contained(ref.objectKey);
    const fileInfo = await regularFile(target);
    if (fileInfo === null || fileInfo.size !== ref.bytes) throw fail();
    const meta = await readMeta(target);
    if (!meta || meta.bytes !== ref.bytes || meta.contentType !== ref.contentType) throw fail();
    const bytes = await readFile(target);
    if (bytes.length !== ref.bytes || digest(bytes) !== ref.sha256) throw fail();
    return { bytes, contentType: ref.contentType };
  }
  async function writeExclusive(path, data) {
    const handle = await open(path, 'wx', 0o600);
    try { await handle.writeFile(data); } finally { await handle.close(); }
  }
  async function walkObjectKeys(directory, relative, found) {
    const entries = await readdir(directory, { withFileTypes: true }).catch(error => { if (error?.code === 'ENOENT') return []; throw error; });
    for (const entry of entries) {
      const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
      const childPath = resolve(directory, entry.name);
      if (!childPath.startsWith(rootPrefix)) throw fail();
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { await walkObjectKeys(childPath, childRelative, found); continue; }
      if (entry.isFile() && childRelative.startsWith(BUSINESS_MEDIA_PREFIX) && isBusinessMediaKey(childRelative)) found.push(childRelative);
    }
  }
  const cursorValue = cursor => cursor === null || typeof cursor === 'string' && cursor.length > 0
    && Buffer.byteLength(cursor) <= 8192 && !/[\x00-\x1f\x7f]/u.test(cursor) && !/^https?:/i.test(cursor);

  async function listPage({ signal, cursor = null } = {}) {
    if (!cursorValue(cursor)) throw fail();
    await assertRoot({ create: false });
    const keys = [];
    await walkObjectKeys(root, '', keys);
    keys.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    const remaining = cursor === null ? keys : keys.filter(key => key > cursor);
    const pageKeys = remaining.slice(0, PAGE_SIZE);
    const items = [];
    for (const key of pageKeys) {
      if (signal?.aborted) throw fail();
      const target = contained(key);
      const fileInfo = await regularFile(target);
      const meta = await readMeta(target);
      if (!fileInfo || !meta || fileInfo.size !== meta.bytes) throw fail();
      items.push({ bucket: BUSINESS_MEDIA_BUCKET, objectKey: key, bytes: meta.bytes, contentType: meta.contentType, createdAtMs: meta.createdAtMs });
    }
    const hasMore = remaining.length > PAGE_SIZE;
    return { items, cursor: hasMore ? pageKeys.at(-1) : null, done: !hasMore };
  }
  async function* listPages({ signal, cursor = null } = {}) {
    const seen = new Set();
    let previousKey;
    for (;;) {
      const page = await listPage({ signal, cursor });
      if (page.items.length && previousKey !== undefined && page.items[0].objectKey <= previousKey) throw fail();
      if (page.items.length) previousKey = page.items.at(-1).objectKey;
      yield page;
      if (page.done) return;
      if (seen.has(page.cursor)) throw fail();
      seen.add(page.cursor); cursor = page.cursor;
    }
  }
  return Object.freeze({
    kind: 'cloudbase-pg-private', bucket: BUSINESS_MEDIA_BUCKET, prefix: BUSINESS_MEDIA_PREFIX, putVerified: true,
    verifyPrivateBucket: ({ signal } = {}) => operation(async () => {
      await assertRoot({ create: true }); return { bucket: BUSINESS_MEDIA_BUCKET, public: false };
    }, signal),
    verifyConfiguration: ({ signal } = {}) => operation(async () => {
      await assertRoot({ create: true }); return { bucket: BUSINESS_MEDIA_BUCKET, public: false };
    }, signal),
    put(input, inputBytes, { signal } = {}) {
      const ref = validateBusinessMediaRef(input);
      if (!Buffer.isBuffer(inputBytes)) return Promise.reject(fail());
      const bytes = Buffer.from(inputBytes);
      if (bytes.length !== ref.bytes || digest(bytes) !== ref.sha256) return Promise.reject(fail());
      return operation(async () => {
        await assertRoot({ create: true });
        const target = contained(ref.objectKey);
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        const token = randomBytes(8).toString('hex');
        const tmpObject = `${target}.tmp-${token}`, tmpMeta = `${metaPathFor(target)}.tmp-${token}`;
        const meta = { bytes: ref.bytes, contentType: ref.contentType, createdAtMs: Date.now(), sha256: ref.sha256 };
        let linked = false;
        try {
          await writeExclusive(tmpObject, bytes);
          await writeExclusive(tmpMeta, JSON.stringify(meta));
          try { await link(tmpObject, target); linked = true; }
          catch (error) { if (error?.code !== 'EEXIST') throw error; }
          if (linked) {
            await rename(tmpMeta, metaPathFor(target));
          } else {
            // Immutable POST semantics: an existing key is only acceptable when
            // its metadata and full SHA-256 match this exact reference.
            const fileInfo = await regularFile(target);
            if (fileInfo === null || fileInfo.size !== ref.bytes) throw fail();
            const existingMeta = await readMeta(target);
            if (existingMeta === null) {
              // Recover an object left behind by an interrupted first write.
              const existing = await readFile(target);
              if (existing.length !== ref.bytes || digest(existing) !== ref.sha256) throw fail();
              await rename(tmpMeta, metaPathFor(target));
            } else if (existingMeta.bytes !== ref.bytes || existingMeta.contentType !== ref.contentType || existingMeta.sha256 !== ref.sha256) {
              throw fail();
            }
            const check = await readAll(ref);
            if (check.bytes.length !== ref.bytes) throw fail();
          }
        } finally {
          await unlink(tmpObject).catch(() => {});
          await unlink(tmpMeta).catch(() => {});
        }
        try {
          await readAll(ref);
          const finalMeta = await readMeta(target);
          if (!finalMeta) throw fail();
          // Mirror the upload into storage.objects so the media RPCs can
          // corroborate size/MIME and compute quota.
          await syncCall({ action: 'put', bucket: ref.bucket, objectKey: ref.objectKey, bytes: ref.bytes,
            contentType: ref.contentType, createdAtMs: finalMeta.createdAtMs, id: randomUUID() });
        } catch (error) {
          if (linked) {
            await unlink(target).catch(() => {});
            await unlink(metaPathFor(target)).catch(() => {});
          }
          throw error;
        }
        return ref;
      }, signal);
    },
    get: (input, { signal } = {}) => {
      const ref = validateBusinessMediaRef(input);
      return operation(async () => { await assertRoot({ create: false }); return readAll(ref); }, signal);
    },
    getRange(input, range, { signal } = {}) {
      const ref = validateBusinessMediaRef(input);
      try { range = copyBusinessJson(range); } catch { return Promise.reject(fail()); }
      if (!range || Object.keys(range).sort().join(',') !== 'end,start' || !Number.isSafeInteger(range.start)
        || !Number.isSafeInteger(range.end) || range.start < 0 || range.end < range.start || range.end >= ref.bytes) return Promise.reject(fail());
      return operation(async () => {
        await assertRoot({ create: false });
        const target = contained(ref.objectKey);
        const fileInfo = await regularFile(target);
        if (fileInfo === null || fileInfo.size !== ref.bytes) throw fail();
        const meta = await readMeta(target);
        if (!meta || meta.bytes !== ref.bytes || meta.contentType !== ref.contentType) throw fail();
        const length = range.end - range.start + 1;
        const bytes = Buffer.alloc(length);
        const handle = await open(target, 'r');
        try {
          let offset = 0;
          while (offset < length) {
            const { bytesRead } = await handle.read(bytes, offset, length - offset, range.start + offset);
            if (bytesRead <= 0) throw fail();
            offset += bytesRead;
          }
        } finally { await handle.close(); }
        return { bytes, contentType: ref.contentType, totalBytes: ref.bytes, start: range.start, end: range.end };
      }, signal);
    },
    info: (input, { signal } = {}) => {
      const ref = validateBusinessMediaRef(input);
      return operation(async () => {
        await assertRoot({ create: false });
        const target = contained(ref.objectKey);
        const fileInfo = await regularFile(target);
        if (fileInfo === null) return null;
        const meta = await readMeta(target);
        if (!meta || fileInfo.size !== ref.bytes || meta.bytes !== ref.bytes || meta.contentType !== ref.contentType) throw fail();
        return { bucket: BUSINESS_MEDIA_BUCKET, objectKey: ref.objectKey, bytes: meta.bytes, contentType: meta.contentType, createdAtMs: meta.createdAtMs };
      }, signal);
    },
    listPage: (options) => operation(() => listPage(options ?? {}), options?.signal),
    listPages: ({ signal, cursor = null } = {}) => listPages({ signal, cursor }),
    list({ signal } = {}) {
      return operation(async () => {
        const result = [];
        for await (const page of listPages({ signal })) result.push(...page.items);
        return result;
      }, signal);
    },
    hashUnknownObject(input, { signal } = {}) {
      const value = metadataValue(input);
      return operation(async () => {
        await assertRoot({ create: false });
        const target = contained(value.objectKey);
        const fileInfo = await regularFile(target);
        if (fileInfo === null || fileInfo.size !== value.bytes) throw fail();
        const meta = await readMeta(target);
        if (!meta || meta.contentType !== value.contentType || meta.bytes !== value.bytes) throw fail();
        const bytes = await readFile(target);
        if (bytes.length !== value.bytes) throw fail();
        return validateBusinessMediaRef({ bucket: value.bucket, objectKey: value.objectKey, contentType: value.contentType,
          bytes: value.bytes, sha256: digest(bytes) });
      }, signal);
    },
    remove(input, { signal } = {}) {
      const ref = validateBusinessMediaRef(input);
      return operation(async () => {
        await assertRoot({ create: false });
        const target = contained(ref.objectKey);
        await regularFile(target);
        await unlink(target).catch(error => { if (error?.code !== 'ENOENT') throw error; });
        await unlink(metaPathFor(target)).catch(error => { if (error?.code !== 'ENOENT') throw error; });
        await syncCall({ action: 'delete', bucket: ref.bucket, objectKey: ref.objectKey });
        if (await infoFor(ref) !== null) throw fail();
        return { deleted: true };
      }, signal);
    },
    close() { return closePromise ??= (async () => { closing = true; await Promise.allSettled([...pending]); })(); },
  });
}

// Posts the storage.objects metadata sync through the gateway's token-protected
// internal route (same bearer token as the RPC route).
function createStorageSync({ config, fetchImpl, timeoutMs }) {
  const url = `${config.baseUrl}/internal/storage-sync`;
  return async args => {
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
        headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(args),
      });
    } catch { throw fail(); }
    if (!response || response.status !== 200) {
      try { Promise.resolve(response?.body?.cancel?.()).catch(() => {}); } catch { /* ignore */ }
      throw fail();
    }
    let value;
    try { value = await response.json(); } catch { throw fail(); }
    if (!object(value) || value.ok !== true) throw fail();
  };
}
