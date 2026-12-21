import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { ifNoneMatchMatches, parseMediaRange, sendHttpMedia } from '../../src/server/http-media.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';

const CONTENT = Buffer.from('synthetic-media-bytes-for-cache-tests');
const CONTENT_TYPE = 'image/png';
const SHA = createHash('sha256').update(CONTENT).digest('hex');
const ETAG = `"${SHA}"`;

function recorder() {
  return {
    wrote: false, ended: undefined, status: null, headers: null, body: undefined,
    writeHead(status, headers) { this.wrote = true; this.status = status; this.headers = headers; },
    end(value) { this.ended = true; this.body = value; },
  };
}

function dependencies({ metadata, fail } = {}) {
  const calls = { resolve: 0, readRange: 0, store: 0 };
  const mediaControls = {
    async resolveMedia() {
      calls.resolve++;
      if (fail) throw fail;
      return metadata === undefined ? { bytes: CONTENT.length, contentType: CONTENT_TYPE, sha256: SHA } : metadata;
    },
    async readRange({ range }) {
      calls.readRange++;
      return { contentType: CONTENT_TYPE, bytes: range.end - range.start + 1,
        content: CONTENT.subarray(range.start, range.end + 1),
        range: { start: range.start, end: range.end, size: CONTENT.length } };
    },
  };
  const store = {
    async getMedia() {
      calls.store++;
      return { contentType: CONTENT_TYPE, bytes: CONTENT.length, content: Buffer.from(CONTENT) };
    },
  };
  return { calls, mediaControls, store };
}

test('ifNoneMatchMatches handles strong, weak, list, wildcard and malformed headers', () => {
  assert.equal(ifNoneMatchMatches(ETAG, ETAG), true);
  assert.equal(ifNoneMatchMatches(`W/${ETAG}`, ETAG), true);
  assert.equal(ifNoneMatchMatches(`w/${ETAG}`, ETAG), true);
  assert.equal(ifNoneMatchMatches(`"other", ${ETAG}`, ETAG), true);
  assert.equal(ifNoneMatchMatches(`"a", W/${ETAG}, "b"`, ETAG), true);
  assert.equal(ifNoneMatchMatches('*', ETAG), true);
  assert.equal(ifNoneMatchMatches(['"a"', ETAG], ETAG), true);
  assert.equal(ifNoneMatchMatches('"other"', ETAG), false);
  assert.equal(ifNoneMatchMatches('W/"other"', ETAG), false);
  assert.equal(ifNoneMatchMatches('', ETAG), false);
  assert.equal(ifNoneMatchMatches(undefined, ETAG), false);
  assert.equal(ifNoneMatchMatches(SHA, ETAG), false);
  assert.equal(ifNoneMatchMatches('*', ''), false);
  assert.equal(ifNoneMatchMatches([], ETAG), false);
});

test('default and explicit no-store modes keep the legacy no-store headers', async () => {
  for (const cache of [undefined, { mode: 'no-store' }]) {
    const { calls, mediaControls, store } = dependencies();
    const response = recorder();
    const handled = await sendHttpMedia({ method: 'GET', headers: {} }, response,
      { store, mediaControls, method: 'getMedia', args: [], cache });
    assert.equal(handled, true);
    assert.equal(response.status, 200);
    assert.equal(response.headers['Cache-Control'], 'no-store');
    assert.equal(response.headers.ETag, undefined);
    assert.equal(response.headers.Vary, undefined);
    assert.equal(response.headers['Content-Type'], CONTENT_TYPE);
    assert.equal(response.headers['Content-Length'], CONTENT.length);
    assert.equal(response.headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(response.headers['Accept-Ranges'], 'bytes');
    assert.equal(response.body.toString('binary'), CONTENT.toString('binary'));
    assert.deepEqual(calls, { resolve: 1, readRange: 0, store: 1 });
  }
});

test('negotiated mode serves private no-cache headers and strong ETag for GET, HEAD and 206 Range', async () => {
  const cache = { mode: 'negotiated', vary: 'Cookie' };
  const { calls, mediaControls, store } = dependencies();
  const get = recorder();
  await sendHttpMedia({ method: 'GET', headers: {} }, get, { store, mediaControls, method: 'getMedia', args: [], cache });
  assert.equal(get.status, 200);
  assert.equal(get.headers['Cache-Control'], 'private, no-cache');
  assert.equal(get.headers.Vary, 'Cookie');
  assert.equal(get.headers.ETag, ETAG);
  assert.equal(get.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(get.headers['Accept-Ranges'], 'bytes');
  assert.equal(get.headers['Content-Type'], CONTENT_TYPE);
  assert.equal(get.headers['Content-Length'], CONTENT.length);
  assert.equal(get.body.toString('binary'), CONTENT.toString('binary'));

  const head = recorder();
  const beforeHead = { ...calls };
  await sendHttpMedia({ method: 'HEAD', headers: {} }, head, { store, mediaControls, method: 'getMedia', args: [], cache });
  assert.equal(head.status, 200);
  assert.equal(head.ended, true);
  assert.equal(head.body, undefined);
  assert.equal(head.headers['Cache-Control'], 'private, no-cache');
  assert.equal(head.headers.Vary, 'Cookie');
  assert.equal(head.headers.ETag, ETAG);
  assert.equal(head.headers['Content-Length'], CONTENT.length);
  assert.deepEqual(calls, { ...beforeHead, resolve: beforeHead.resolve + 1 });

  const range = recorder();
  await sendHttpMedia({ method: 'GET', headers: { range: 'bytes=0-4' } }, range,
    { store, mediaControls, method: 'getMedia', args: [], cache: { mode: 'negotiated', vary: 'X-Visitor-Unlock' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers['Content-Range'], `bytes 0-4/${CONTENT.length}`);
  assert.equal(range.headers['Content-Length'], 5);
  assert.equal(range.headers['Cache-Control'], 'private, no-cache');
  assert.equal(range.headers.Vary, 'X-Visitor-Unlock');
  assert.equal(range.headers.ETag, ETAG);
  assert.equal(range.body.toString('binary'), CONTENT.subarray(0, 5).toString('binary'));

  const headRange = recorder();
  const beforeHeadRange = { ...calls };
  await sendHttpMedia({ method: 'HEAD', headers: { range: 'bytes=0-4' } }, headRange,
    { store, mediaControls, method: 'getMedia', args: [], cache });
  assert.equal(headRange.status, 206);
  assert.equal(headRange.body, undefined);
  assert.equal(headRange.headers['Content-Range'], `bytes 0-4/${CONTENT.length}`);
  assert.equal(headRange.headers.ETag, ETAG);
  assert.deepEqual(calls, { ...beforeHeadRange, resolve: beforeHeadRange.resolve + 1 });
});

test('negotiated mode with maxAge serves a short private max-age and keeps ETag for 200, HEAD, 206 and 304', async () => {
  const cache = { mode: 'negotiated', vary: 'X-Visitor-Unlock', maxAge: 300 };
  const { mediaControls, store } = dependencies();
  const get = recorder();
  await sendHttpMedia({ method: 'GET', headers: {} }, get, { store, mediaControls, method: 'getMedia', args: [], cache });
  assert.equal(get.status, 200);
  assert.equal(get.headers['Cache-Control'], 'private, max-age=300');
  assert.equal(get.headers.Vary, 'X-Visitor-Unlock');
  assert.equal(get.headers.ETag, ETAG);
  assert.equal(get.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(get.headers['Accept-Ranges'], 'bytes');

  const cached = recorder();
  await sendHttpMedia({ method: 'GET', headers: { 'if-none-match': ETAG } }, cached,
    { store, mediaControls, method: 'getMedia', args: [], cache });
  assert.equal(cached.status, 304);
  assert.equal(cached.headers['Cache-Control'], 'private, max-age=300');
  assert.equal(cached.headers.ETag, ETAG);
  assert.equal(cached.headers.Vary, 'X-Visitor-Unlock');

  const range = recorder();
  await sendHttpMedia({ method: 'GET', headers: { range: 'bytes=0-4' } }, range,
    { store, mediaControls, method: 'getMedia', args: [], cache });
  assert.equal(range.status, 206);
  assert.equal(range.headers['Cache-Control'], 'private, max-age=300');
  assert.equal(range.headers.ETag, ETAG);

  // Invalid maxAge falls back to the conservative no-cache contract; missing
  // ETag still falls back to no-store.
  for (const invalid of [-1, '300', 1.5, null, undefined, Number.NaN]) {
    const response = recorder();
    await sendHttpMedia({ method: 'GET', headers: {} }, response,
      { store, mediaControls, method: 'getMedia', args: [], cache: { ...cache, maxAge: invalid } });
    assert.equal(response.headers['Cache-Control'], 'private, no-cache', String(invalid));
  }
  const missing = dependencies({ metadata: { bytes: CONTENT.length, contentType: CONTENT_TYPE } });
  const fallback = recorder();
  await sendHttpMedia({ method: 'GET', headers: {} }, fallback,
    { store: missing.store, mediaControls: missing.mediaControls, method: 'getMedia', args: [], cache });
  assert.equal(fallback.headers['Cache-Control'], 'no-store');
  assert.equal(fallback.headers.ETag, undefined);
});

test('If-None-Match match validates before Range and returns an empty 304 without reading content', async () => {
  const cache = { mode: 'negotiated', vary: 'Cookie' };
  const { calls, mediaControls, store } = dependencies();
  for (const method of ['GET', 'HEAD']) {
    for (const header of [ETAG, `W/${ETAG}`, `"other", ${ETAG}`, '*']) {
      const response = recorder();
      const before = { ...calls };
      await sendHttpMedia({ method, headers: { 'if-none-match': header } }, response,
        { store, mediaControls, method: 'getMedia', args: [], cache });
      assert.equal(response.status, 304, `${method} ${header}`);
      assert.equal(response.ended, true);
      assert.equal(response.body, undefined);
      assert.equal(response.headers.ETag, ETAG);
      assert.equal(response.headers['Cache-Control'], 'private, no-cache');
      assert.equal(response.headers.Vary, 'Cookie');
      assert.equal(response.headers['X-Content-Type-Options'], 'nosniff');
      assert.equal(response.headers['Content-Length'], undefined);
      assert.equal(response.headers['Content-Range'], undefined);
      assert.equal(calls.resolve, before.resolve + 1);
      assert.equal(calls.store, before.store);
      assert.equal(calls.readRange, before.readRange);
    }
  }
  const ranged = recorder();
  const before = { ...calls };
  await sendHttpMedia({ method: 'GET', headers: { range: 'bytes=0-4', 'if-none-match': ETAG } }, ranged,
    { store, mediaControls, method: 'getMedia', args: [], cache });
  assert.equal(ranged.status, 304);
  assert.equal(ranged.body, undefined);
  assert.equal(ranged.headers['Content-Range'], undefined);
  assert.equal(ranged.headers.ETag, ETAG);
  assert.equal(calls.resolve, before.resolve + 1);
  assert.equal(calls.store, before.store);
  assert.equal(calls.readRange, before.readRange);

  const mismatched = recorder();
  await sendHttpMedia({ method: 'GET', headers: { range: 'bytes=0-4', 'if-none-match': '"wrong"' } }, mismatched,
    { store, mediaControls, method: 'getMedia', args: [], cache });
  assert.equal(mismatched.status, 206);
  assert.equal(mismatched.headers['Content-Range'], `bytes 0-4/${CONTENT.length}`);
  assert.equal(mismatched.headers.ETag, ETAG);
  assert.equal(mismatched.body.toString('binary'), CONTENT.subarray(0, 5).toString('binary'));
});

test('416 responses always stay no-store without ETag or Vary', async () => {
  const cache = { mode: 'negotiated', vary: 'Cookie' };
  const { mediaControls, store } = dependencies();
  for (const headers of [{ range: 'bytes=999-' }, { range: 'bytes=0-1,3-4', 'if-none-match': '"wrong"' }]) {
    const response = recorder();
    await sendHttpMedia({ method: 'GET', headers }, response, { store, mediaControls, method: 'getMedia', args: [], cache });
    assert.equal(response.status, 416);
    assert.equal(response.headers['Cache-Control'], 'no-store');
    assert.equal(response.headers.ETag, undefined);
    assert.equal(response.headers.Vary, undefined);
    assert.equal(response.headers['Content-Range'], `bytes */${CONTENT.length}`);
    assert.equal(response.headers['Content-Length'], 0);
    assert.equal(response.body, undefined);
  }
  assert.equal(parseMediaRange('bytes=0-4', CONTENT.length).start, 0);
});

test('ETag uses metadata sha256, falls back to buffered content, else keeps no-store', async () => {
  const cache = { mode: 'negotiated', vary: 'Cookie' };
  const customSha = 'b'.repeat(64);
  const custom = dependencies({ metadata: { bytes: CONTENT.length, contentType: CONTENT_TYPE, sha256: customSha } });
  const customResponse = recorder();
  await sendHttpMedia({ method: 'GET', headers: {} }, customResponse,
    { store: custom.store, mediaControls: custom.mediaControls, method: 'getMedia', args: [], cache });
  assert.equal(customResponse.headers.ETag, `"${customSha}"`);
  assert.equal(customResponse.headers['Cache-Control'], 'private, no-cache');

  for (const metadata of [
    { bytes: CONTENT.length, contentType: CONTENT_TYPE },
    { bytes: CONTENT.length, contentType: CONTENT_TYPE, sha256: 'not-hex' },
    { bytes: CONTENT.length, contentType: CONTENT_TYPE, sha256: 'a'.repeat(63) },
  ]) {
    const missing = dependencies({ metadata });
    const response = recorder();
    await sendHttpMedia({ method: 'GET', headers: { 'if-none-match': '*' } }, response,
      { store: missing.store, mediaControls: missing.mediaControls, method: 'getMedia', args: [], cache });
    assert.equal(response.status, 200);
    assert.equal(response.headers['Cache-Control'], 'no-store');
    assert.equal(response.headers.ETag, undefined);
    assert.equal(response.headers.Vary, undefined);
    assert.equal(response.body.toString('binary'), CONTENT.toString('binary'));
  }

  const stores = [
    { value: { sha256: undefined } },
    { value: { sha256: 'not-hex' } },
  ];
  for (const option of stores) {
    let reads = 0;
    const store = { async getMedia() {
      reads++;
      const value = { contentType: CONTENT_TYPE, bytes: CONTENT.length, content: Buffer.from(CONTENT) };
      if (option.value.sha256 !== undefined) value.sha256 = option.value.sha256;
      return value;
    } };
    const response = recorder();
    await sendHttpMedia({ method: 'GET', headers: {} }, response,
      { store, method: 'getMedia', args: [], cache });
    assert.equal(response.status, 200);
    assert.equal(response.headers.ETag, ETAG);
    assert.equal(response.headers['Cache-Control'], 'private, no-cache');
    assert.equal(response.headers.Vary, 'Cookie');
    assert.equal(reads, 1);
  }
  let explicitReads = 0;
  const explicitStore = { async getMedia() {
    explicitReads++;
    return { contentType: CONTENT_TYPE, bytes: CONTENT.length, content: Buffer.from(CONTENT), sha256: customSha };
  } };
  const explicitResponse = recorder();
  await sendHttpMedia({ method: 'GET', headers: {} }, explicitResponse,
    { store: explicitStore, method: 'getMedia', args: [], cache });
  assert.equal(explicitResponse.headers.ETag, `"${customSha}"`);
  assert.equal(explicitReads, 1);
});

test('authorization and metadata failures reject before any cache header or 304', async () => {
  const error = new MerchantStoreError('media_not_found', 404, '媒体文件不存在。');
  const denied = dependencies({ fail: error });
  const request = { method: 'GET', headers: { 'if-none-match': '*', range: 'bytes=0-1' } };
  const cache = { mode: 'negotiated', vary: 'Cookie' };
  const deniedResponse = recorder();
  await assert.rejects(() => sendHttpMedia(request, deniedResponse,
    { store: denied.store, mediaControls: denied.mediaControls, method: 'getMedia', args: [], cache }), thrown => thrown === error);
  assert.equal(deniedResponse.wrote, false);
  assert.equal(deniedResponse.ended, undefined);
  assert.equal(denied.calls.store, 0);
  assert.equal(denied.calls.readRange, 0);

  const invalid = dependencies({ metadata: { bytes: 0, contentType: CONTENT_TYPE, sha256: SHA } });
  const invalidResponse = recorder();
  await assert.rejects(() => sendHttpMedia(request, invalidResponse,
    { store: invalid.store, mediaControls: invalid.mediaControls, method: 'getMedia', args: [], cache }),
  thrown => thrown instanceof MerchantStoreError && thrown.status === 503);
  assert.equal(invalidResponse.wrote, false);
  assert.equal(invalidResponse.ended, undefined);
});
