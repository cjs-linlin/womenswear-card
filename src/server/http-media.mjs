import { createHash } from 'node:crypto';
import { MerchantStoreError } from './storage/errors.mjs';

const common = Object.freeze({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes' });
const SHA256_HEX = /^[0-9a-fA-F]{64}$/;
const negotiatedHeaders = (vary, etag, maxAge) => ({
  'Cache-Control': Number.isSafeInteger(maxAge) && maxAge >= 0 ? `private, max-age=${maxAge}` : 'private, no-cache',
  Vary: vary,
  ETag: etag,
  'X-Content-Type-Options': 'nosniff',
  'Accept-Ranges': 'bytes',
});

// Weak comparison per RFC 9110 for GET/HEAD: W/ prefixes are ignored, comma
// separated lists and * are supported. Only called after authorization.
export function ifNoneMatchMatches(header, etag) {
  if (typeof etag !== 'string' || !etag) return false;
  const values = Array.isArray(header) ? header : [header];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    for (const part of value.split(',')) {
      const token = part.trim();
      if (!token) continue;
      if (token === '*') return true;
      const opaque = /^[Ww]\//.test(token) ? token.slice(2).trim() : token;
      if (opaque === etag) return true;
    }
  }
  return false;
}

function mediaDigest(metadata, complete) {
  if (typeof metadata.sha256 === 'string' && SHA256_HEX.test(metadata.sha256)) return metadata.sha256.toLowerCase();
  if (Buffer.isBuffer(complete?.content)) return createHash('sha256').update(complete.content).digest('hex');
  return null;
}

// Called only after the original read authorization has resolved the object's
// size. Malformed/multiple ranges cannot be used as an existence oracle.
export function parseMediaRange(header, size) {
  if (header === undefined) return null;
  if (typeof header !== 'string' || !Number.isSafeInteger(size) || size < 1) return false;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || !match[1] && !match[2]) return false;
  const a = match[1] ? Number(match[1]) : null, b = match[2] ? Number(match[2]) : null;
  if (a !== null && !Number.isSafeInteger(a) || b !== null && !Number.isSafeInteger(b)) return false;
  if (a === null) return b > 0 ? { start: Math.max(0, size - b), end: size - 1 } : false;
  if (a >= size || b !== null && b < a) return false;
  return { start: a, end: b === null ? size - 1 : Math.min(b, size - 1) };
}

export async function sendHttpMedia(request, response, { store, mediaControls, method, args, cache }) {
  let metadata, complete;
  if (mediaControls) metadata = await mediaControls.resolveMedia({ method, args });
  else {
    complete = await store[method](...args);
    // The original published-media fixture returns contentType/content only.
    // Its Buffer is the authoritative length for the local fallback.
    if (complete?.content instanceof Uint8Array) complete = { ...complete, content: Buffer.from(complete.content), bytes: complete.content.byteLength };
    metadata = complete;
  }
  if (!metadata || !Number.isSafeInteger(metadata.bytes) || metadata.bytes < 1 || typeof metadata.contentType !== 'string') {
    throw new MerchantStoreError('storage_backend_unavailable', 503, '所选存储后端暂不可用。');
  }
  const vary = cache?.mode === 'negotiated' && typeof cache.vary === 'string' ? cache.vary.trim() : '';
  // Optional short private max-age for public visitor media; absent or invalid
  // keeps the conservative no-cache revalidation contract.
  const maxAge = cache?.mode === 'negotiated' && Number.isSafeInteger(cache.maxAge) && cache.maxAge >= 0
    ? cache.maxAge : null;
  const digest = vary ? mediaDigest(metadata, complete) : null;
  const etag = digest ? `"${digest}"` : null;
  // Authorization and metadata resolution have already succeeded. A matching
  // validator wins over Range and never reads media bytes.
  if (etag && ifNoneMatchMatches(request.headers?.['if-none-match'], etag)) {
    response.writeHead(304, negotiatedHeaders(vary, etag, maxAge));
    response.end();
    return true;
  }
  const range = parseMediaRange(request.headers.range, metadata.bytes);
  if (range === false) {
    response.writeHead(416, { ...common, 'Content-Range': `bytes */${metadata.bytes}`, 'Content-Length': 0 });
    response.end();
    return true;
  }
  const status = range === null ? 200 : 206, length = range === null ? metadata.bytes : range.end - range.start + 1;
  const headers = { ...(etag ? negotiatedHeaders(vary, etag, maxAge) : common), 'Content-Type': metadata.contentType, 'Content-Length': length,
    ...(range === null ? {} : { 'Content-Range': `bytes ${range.start}-${range.end}/${metadata.bytes}` }) };
  if (request.method === 'HEAD') { response.writeHead(status, headers); response.end(); return true; }
  let media;
  if (mediaControls) media = range === null ? await store[method](...args) : await mediaControls.readRange({ method, args, range });
  else media = range === null ? complete : { contentType: complete.contentType, bytes: length, content: complete.content.subarray(range.start, range.end + 1) };
  if (!media || !Buffer.isBuffer(media.content) || media.content.length !== length || media.bytes !== length || media.contentType !== metadata.contentType
    || range !== null && mediaControls && (media.range?.start !== range.start || media.range?.end !== range.end || media.range?.size !== metadata.bytes)) {
    throw new MerchantStoreError('storage_backend_unavailable', 503, '所选存储后端暂不可用。');
  }
  response.writeHead(status, headers);
  response.end(media.content);
  return true;
}
