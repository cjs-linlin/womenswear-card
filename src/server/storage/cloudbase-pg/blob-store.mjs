import { createHash } from 'node:crypto';
import { parseCloudbasePgConfig } from './config.mjs';
import { StorageConfigurationError } from '../errors.mjs';
import { createBackendUnavailableError } from './error-protocol.mjs';
import { copyBusinessJson } from './business-bus.mjs';

export const BUSINESS_MEDIA_BUCKET = 'card-business-private';
export const BUSINESS_MEDIA_PREFIX = 'business/v1/';
const MAX_BYTES = 18 * 1024 * 1024;
const TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime']);
const REQUIRED_BUCKET_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = () => createBackendUnavailableError('protocol');
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export function isBusinessMediaKey(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\\\x00-\x20\x7f%?#:]/u.test(value)) return false;
  const parts = value.split('/');
  return parts[0] === 'business' && parts[1] === 'v1'
    && (parts[2] === 'merchant' && parts.length === 6 && /^[\w-]{1,128}$/.test(parts[3])
      || parts[2] === 'platform' && parts.length === 5)
    && /^[\w-]{1,128}$/.test(parts.at(-2)) && ['main', 'poster'].includes(parts.at(-1))
    && !(parts[2] === 'platform' && parts.at(-1) !== 'main');
}

export function validateBusinessMediaRef(input) {
  let value;
  try { value = copyBusinessJson(input); } catch { throw fail(); }
  if (!object(value) || Object.keys(value).sort().join(',') !== 'bucket,bytes,contentType,objectKey,sha256'
    || value.bucket !== BUSINESS_MEDIA_BUCKET || !isBusinessMediaKey(value.objectKey)
    || !TYPES.has(value.contentType) || !Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > MAX_BYTES
    || typeof value.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(value.sha256)) throw fail();
  return Object.freeze(value);
}

// Every public operation has one wall-clock budget covering fetch and streamed
// response bodies. Redirects, provider error bodies and credentials never cross
// this boundary. PUT/upsert and signed/public URL APIs are deliberately absent.
export function createCloudbasePgBlobStore({ environment = process.env, fetchImpl = globalThis.fetch, timeoutMs = 60_000 } = {}) {
  const config = parseCloudbasePgConfig(environment);
  if (environment.CARD_CLOUDBASE_STORAGE_BUCKET !== undefined && environment.CARD_CLOUDBASE_STORAGE_BUCKET !== BUSINESS_MEDIA_BUCKET
    || typeof fetchImpl !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw new StorageConfigurationError();
  const pending = new Set();
  let closing = false, closePromise;
  const auth = { Authorization: `Bearer ${config.apiKey}`, 'Accept-Encoding': 'identity' };
  const url = (key, info = false) => `${config.baseUrl}/v1/storages/object/${info ? 'info/' : ''}${BUSINESS_MEDIA_BUCKET}/${key.split('/').map(encodeURIComponent).join('/')}`;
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
  const cancel = response => { try { Promise.resolve(response?.body?.cancel()).catch(() => {}); } catch {} };
  async function request(budget, target, options = {}) {
    let response;
    const receive = Promise.resolve().then(() => fetchImpl(target, { ...options, headers: { ...auth, ...options.headers }, redirect: 'error', signal: budget.signal }));
    // A fetch implementation which ignores AbortSignal may return late.
    receive.then(value => { if (budget.signal.aborted) cancel(value); }, () => {});
    response = await budget.race(receive);
    if (!response || !Number.isInteger(response.status) || response.status < 200 || response.status > 599 || response.redirected) { cancel(response); throw fail(); }
    return response;
  }
  async function body(budget, response, maximum) {
    const declared = response.headers.get('content-length');
    if (declared !== null && (!/^\d+$/.test(declared) || !Number.isSafeInteger(Number(declared)) || Number(declared) > maximum)) { cancel(response); throw fail(); }
    if (!response.body) return Buffer.alloc(0);
    const reader = response.body.getReader();
    let length = 0, complete = false;
    const chunks = [];
    try {
      for (;;) {
        const next = await budget.race(reader.read());
        if (next.done) { complete = true; break; }
        if (!(next.value instanceof Uint8Array)) throw fail();
        length += next.value.byteLength;
        if (length > maximum) throw fail();
        chunks.push(Buffer.from(next.value));
      }
      if (declared !== null && length !== Number(declared)) throw fail();
      return Buffer.concat(chunks, length);
    } finally {
      if (!complete) { try { Promise.resolve(reader.cancel()).catch(() => {}); } catch {} }
      try { reader.releaseLock(); } catch {}
    }
  }
  async function json(budget, response, maximum = 64 * 1024) {
    if (response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') { cancel(response); throw fail(); }
    const bytes = await body(budget, response, maximum);
    try { return copyBusinessJson(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))); } catch { throw fail(); }
  }
  async function privateBucket(budget) {
    const response = await request(budget, `${config.baseUrl}/v1/storages/bucket/${BUSINESS_MEDIA_BUCKET}`);
    if (response.status !== 200) { cancel(response); throw fail(); }
    const value = await json(budget, response);
    if (!object(value) || value.id !== BUSINESS_MEDIA_BUCKET || value.public !== false
      || !Number.isSafeInteger(value.file_size_limit) || value.file_size_limit < MAX_BYTES
      || !Array.isArray(value.allowed_mime_types) || REQUIRED_BUCKET_TYPES.some(type => !value.allowed_mime_types.includes(type))) throw fail();
    return { bucket: BUSINESS_MEDIA_BUCKET, public: false };
  }
  async function info(budget, ref) {
    const response = await request(budget, url(ref.objectKey, true));
    if (response.status === 404) { cancel(response); return null; }
    if (response.status !== 200) { cancel(response); throw fail(); }
    const value = await json(budget, response);
    if (!object(value) || value.bucket_id !== BUSINESS_MEDIA_BUCKET || value.name !== ref.objectKey
      || value.size !== ref.bytes || value.content_type !== ref.contentType) throw fail();
    const createdAtMs = Date.parse(value.created_at);
    return { bucket: BUSINESS_MEDIA_BUCKET, objectKey: ref.objectKey, bytes: value.size, contentType: value.content_type,
      createdAtMs: Number.isFinite(createdAtMs) ? createdAtMs : null };
  }
  async function get(budget, ref) {
    const response = await request(budget, url(ref.objectKey));
    if (response.status !== 200 || response.headers.get('content-type') !== ref.contentType) { cancel(response); throw fail(); }
    const bytes = await body(budget, response, ref.bytes);
    if (bytes.length !== ref.bytes || digest(bytes) !== ref.sha256) throw fail();
    return { bytes, contentType: ref.contentType };
  }
  function metadata(input) {
    let value;
    try { value = copyBusinessJson(input); } catch { throw fail(); }
    if (!object(value) || Object.keys(value).sort().join(',') !== 'bucket,bytes,contentType,createdAtMs,objectKey'
      || value.bucket !== BUSINESS_MEDIA_BUCKET || !isBusinessMediaKey(value.objectKey) || !TYPES.has(value.contentType)
      || !Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > MAX_BYTES
      || value.createdAtMs !== null && (!Number.isSafeInteger(value.createdAtMs) || value.createdAtMs < 0)) throw fail();
    return value;
  }
  const cursorValue = cursor => cursor === null || typeof cursor === 'string' && cursor.length > 0
    && Buffer.byteLength(cursor) <= 8192 && !/[\x00-\x1f\x7f]/u.test(cursor) && !/^https?:/i.test(cursor);
  function listPage({ signal, cursor = null } = {}) {
    if (!cursorValue(cursor)) return Promise.reject(fail());
    return operation(async budget => {
      const response = await request(budget, `${config.baseUrl}/v1/storages/object/list/${BUSINESS_MEDIA_BUCKET}`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: BUSINESS_MEDIA_PREFIX, limit: 100,
          with_delimiter: false, sortBy: { column: 'name', order: 'asc' }, ...(cursor === null ? {} : { cursor }) }) });
      if (response.status !== 200) { cancel(response); throw fail(); }
      const page = await json(budget, response, 1024 * 1024);
      if (!object(page) || !Array.isArray(page.objects) || page.objects.length > 100 || typeof page.hasNext !== 'boolean'
        || page.folders?.length || page.hasNext && (!cursorValue(page.nextCursor) || page.nextCursor === null || page.nextCursor === cursor || page.objects.length === 0)) throw fail();
      const items = [];
      for (const entry of page.objects) {
        if (!object(entry) || !object(entry.metadata)) throw fail();
        const key = entry.key ?? entry.name, created = Date.parse(entry.created_at);
        const value = metadata({ bucket: BUSINESS_MEDIA_BUCKET, objectKey: key, bytes: entry.metadata.size,
          contentType: entry.metadata.mimetype, createdAtMs: Number.isSafeInteger(created) && created >= 0 ? created : null });
        if (items.length && value.objectKey <= items.at(-1).objectKey) throw fail();
        items.push(value);
      }
      // Metadata pages never fetch object bytes. The GC consults authoritative
      // PG references before requesting a hash for a completely unknown orphan.
      return { items, cursor: page.hasNext ? page.nextCursor : null, done: !page.hasNext };
    }, signal);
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
    kind: 'cloudbase-pg-private', bucket: BUSINESS_MEDIA_BUCKET, prefix: BUSINESS_MEDIA_PREFIX,
    putVerified: true,
    verifyPrivateBucket: ({ signal } = {}) => operation(privateBucket, signal),
    verifyConfiguration: ({ signal } = {}) => operation(privateBucket, signal),
    put(input, inputBytes, { signal } = {}) {
      const ref = validateBusinessMediaRef(input);
      if (!Buffer.isBuffer(inputBytes)) return Promise.reject(fail());
      const bytes = Buffer.from(inputBytes);
      if (bytes.length !== ref.bytes || digest(bytes) !== ref.sha256) return Promise.reject(fail());
      return operation(async budget => {
        await privateBucket(budget);
        let uncertain = false, response;
        try {
          response = await request(budget, url(ref.objectKey), { method: 'POST',
            headers: { 'Content-Type': ref.contentType, 'Content-Length': String(ref.bytes), 'x-upsert': 'false' }, body: bytes });
        } catch { uncertain = true; }
        if (response) {
          if (response.status === 409 || response.status >= 500) { cancel(response); uncertain = true; }
          else {
            if (response.status !== 200) { cancel(response); throw fail(); }
            const value = await json(budget, response);
            if (!object(value) || typeof value.Id !== 'string' || !value.Id || value.Key !== `${BUSINESS_MEDIA_BUCKET}/${ref.objectKey}`) throw fail();
          }
        }
        // A conflict or lost upload response proves nothing by itself. Only an
        // exact metadata match plus a full SHA check can recover this PUT.
        if (uncertain && !(await info(budget, ref))) throw fail();
        await get(budget, ref);
        return ref;
      }, signal);
    },
    get: (input, { signal } = {}) => { const ref = validateBusinessMediaRef(input); return operation(budget => get(budget, ref), signal); },
    getRange(input, range, { signal } = {}) {
      const ref = validateBusinessMediaRef(input);
      try { range = copyBusinessJson(range); } catch { return Promise.reject(fail()); }
      if (!range || Object.keys(range).sort().join(',') !== 'end,start' || !Number.isSafeInteger(range.start)
        || !Number.isSafeInteger(range.end) || range.start < 0 || range.end < range.start || range.end >= ref.bytes) return Promise.reject(fail());
      return operation(async budget => {
        const response = await request(budget, url(ref.objectKey), { headers: { Range: `bytes=${range.start}-${range.end}` } });
        const length = range.end - range.start + 1;
        if (response.status !== 206 || response.headers.get('content-type') !== ref.contentType
          || response.headers.get('content-range') !== `bytes ${range.start}-${range.end}/${ref.bytes}`
          || response.headers.get('content-length') !== String(length)) { cancel(response); throw fail(); }
        const bytes = await body(budget, response, length);
        if (bytes.length !== length) throw fail();
        return { bytes, contentType: ref.contentType, totalBytes: ref.bytes, start: range.start, end: range.end };
      }, signal);
    },
    info: (input, { signal } = {}) => { const ref = validateBusinessMediaRef(input); return operation(budget => info(budget, ref), signal); },
    listPage, listPages,
    list({ signal } = {}) {
      return operation(async budget => {
        const result = [];
        for await (const page of listPages({ signal: budget.signal })) result.push(...page.items);
        return result;
      }, signal);
    },
    hashUnknownObject(input, { signal } = {}) {
      const value = metadata(input);
      return operation(async budget => {
        const response = await request(budget, url(value.objectKey));
        if (response.status !== 200 || response.headers.get('content-type') !== value.contentType) { cancel(response); throw fail(); }
        const bytes = await body(budget, response, value.bytes);
        if (bytes.length !== value.bytes) throw fail();
        return validateBusinessMediaRef({ bucket: value.bucket, objectKey: value.objectKey, contentType: value.contentType,
          bytes: value.bytes, sha256: digest(bytes) });
      }, signal);
    },
    remove(input, { signal } = {}) {
      const ref = validateBusinessMediaRef(input);
      return operation(async budget => {
        // Only callers with a durable PG deletion claim invoke this operation.
        const response = await request(budget, url(ref.objectKey), { method: 'DELETE' });
        if (![200, 404].includes(response.status)) { cancel(response); throw fail(); }
        cancel(response);
        if (await info(budget, ref) !== null) throw fail();
        return { deleted: true };
      }, signal);
    },
    close() { return closePromise ??= (async () => { closing = true; await Promise.allSettled([...pending]); })(); },
  });
}
