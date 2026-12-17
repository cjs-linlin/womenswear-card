import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createCloudbasePgBlobStore, isBusinessMediaKey } from '../../src/server/storage/cloudbase-pg/blob-store.mjs';

const environment = { CARD_CLOUDBASE_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438', CARD_CLOUDBASE_REGION: 'ap-shanghai',
  CARD_CLOUDBASE_BASE_URL: 'https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com',
  CLOUDBASE_APIKEY: ['{}', JSON.stringify({ role: 'service_role' }), 'synthetic-blob-only'].map(v => Buffer.from(v).toString('base64url')).join('.') };
const bucket = 'card-business-private', prefix = 'business/v1/', sha = v => createHash('sha256').update(v).digest('hex');
const unavailable = e => e.code === 'storage_backend_unavailable' && e.status === 503 && !e.message.includes('synthetic-blob-only');
const bytes = Buffer.from('synthetic-private-video-bytes');
const ref = { bucket, objectKey: `${prefix}merchant/merchant-one/media-one/main`, contentType: 'video/mp4', bytes: bytes.length, sha256: sha(bytes) };
function fixture(overrides = {}) {
  const objects = new Map(), requests = [];
  let fault;
  const fetchImpl = async (url, options = {}) => {
    requests.push({ url, method: options.method ?? 'GET', headers: options.headers, body: options.body });
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.headers.Authorization, `Bearer ${environment.CLOUDBASE_APIKEY}`);
    if (fault) { const result = await fault(url, options); if (result !== undefined) return result; }
    const root = `${environment.CARD_CLOUDBASE_BASE_URL}/v1/storages/`;
    if (url === `${root}bucket/${bucket}`) return Response.json({ id: bucket, public: false, file_size_limit: 18874368,
      allowed_mime_types: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime'], ...overrides.bucket });
    if (url === `${root}object/list/${bucket}`) {
      const { prefix: selected, cursor } = JSON.parse(options.body);
      assert.equal(selected, prefix);
      const entries = [...objects].filter(([key]) => key.startsWith(prefix));
      const index = cursor ? Number(cursor) : 0;
      return Response.json({ folders: [], objects: entries.slice(index, index + 1).map(([key, v]) => ({ key, name: key,
        created_at: new Date(0).toISOString(), metadata: { mimetype: v.contentType, size: v.bytes.length } })),
      hasNext: index + 1 < entries.length, nextCursor: String(index + 1) });
    }
    const info = url.startsWith(`${root}object/info/`), key = decodeURIComponent(url.slice(`${root}object/${info ? 'info/' : ''}${bucket}/`.length));
    if (options.method === 'POST') {
      assert.equal(options.headers['x-upsert'], 'false');
      assert.equal(options.headers['Content-Length'], String(options.body.length));
      if (objects.has(key)) return Response.json({ error: 'exists' }, { status: 409 });
      objects.set(key, { bytes: Buffer.from(options.body), contentType: options.headers['Content-Type'] });
      return Response.json({ Id: 'synthetic-object-id', Key: `${bucket}/${key}` });
    }
    const object = objects.get(key);
    if (options.method === 'DELETE') { objects.delete(key); return Response.json({ message: 'deleted' }); }
    if (!object) return Response.json({ error: 'missing' }, { status: 404 });
    if (info) return Response.json({ name: key, bucket_id: bucket, size: object.bytes.length, content_type: object.contentType, created_at: new Date(0).toISOString() });
    const range = /^bytes=(\d+)-(\d+)$/.exec(options.headers.Range ?? '');
    const content = range ? object.bytes.subarray(Number(range[1]), Number(range[2]) + 1) : object.bytes;
    return new Response(content, { status: range ? 206 : 200, headers: { 'Content-Type': object.contentType, 'Content-Length': String(content.length),
      ...(range ? { 'Content-Range': `bytes ${range[1]}-${range[2]}/${object.bytes.length}` } : {}) } });
  };
  const blob = createCloudbasePgBlobStore({ environment, fetchImpl, timeoutMs: 2000 });
  return { blob, objects, requests, setFault: v => { fault = v; }, fetchImpl };
}

test('private provider uses immutable binary POST and genuine upstream 206; full reads verify SHA', async t => {
  const f = fixture(); t.after(() => f.blob.close());
  assert.deepEqual(await f.blob.verifyPrivateBucket(), { bucket, public: false });
  assert.equal(f.blob.putVerified, true);
  await f.blob.put(ref, bytes);
  assert.deepEqual((await f.blob.get(ref)).bytes, bytes);
  const start = f.requests.length;
  assert.deepEqual(await f.blob.getRange(ref, { start: 3, end: 8 }), { bytes: bytes.subarray(3, 9), contentType: ref.contentType, totalBytes: bytes.length, start: 3, end: 8 });
  assert.equal(f.requests.length, start + 1, 'Range performs one authenticated Range GET, never a complete GET/slice');
  assert.equal(f.requests.at(-1).headers.Range, 'bytes=3-8');
  f.objects.get(ref.objectKey).bytes[0] ^= 1;
  await assert.rejects(f.blob.get(ref), unavailable);
});

test('409 or a lost upload response recovers only matching metadata plus the complete SHA', async t => {
  const f = fixture(); t.after(() => f.blob.close());
  await f.blob.put(ref, bytes);
  const before = f.requests.length;
  await f.blob.put(ref, bytes);
  assert.equal(f.requests.slice(before).filter(r => r.method === 'GET').length, 3, 'bucket, object info and complete body');
  const next = { ...ref, objectKey: ref.objectKey.replace('media-one', 'media-two') };
  f.setFault(async (url, options) => {
    if (options.method === 'POST' && !url.includes('/list/')) {
      f.objects.set(next.objectKey, { bytes: Buffer.from(bytes), contentType: ref.contentType });
      throw new Error('lost response containing a provider secret');
    }
  });
  await f.blob.put(next, bytes);
  f.objects.get(next.objectKey).bytes[0] ^= 1;
  f.setFault();
  await assert.rejects(f.blob.put(next, bytes), unavailable);
});

test('private bucket and paths fail closed before exposing bytes or accepting external keys', async t => {
  for (const invalid of ['https://example.test/main', 'business/v1/merchant/a/../main', 'business/v1/merchant/a/%2e/main',
    'business/v1/merchant/a/b\\c/main', 'business/v1/merchant//b/main', 'business/v2/merchant/a/b/main', 'business/v1/platform/a/poster']) {
    assert.equal(isBusinessMediaKey(invalid), false);
    const f = fixture(); t.after(() => f.blob.close());
    assert.throws(() => f.blob.get({ ...ref, objectKey: invalid }), unavailable);
    assert.equal(f.requests.length, 0);
  }
  for (const bucketOverride of [{ public: true }, { file_size_limit: 5242880 }, { allowed_mime_types: ['image/png'] }]) {
    const f = fixture({ bucket: bucketOverride }); t.after(() => f.blob.close());
    await assert.rejects(f.blob.put(ref, bytes), unavailable);
    assert.equal(f.requests.some(r => r.method === 'POST'), false);
  }
});

test('Range validates upstream status, exact interval, MIME, length and actual body bytes', async t => {
  const f = fixture(); t.after(() => f.blob.close()); await f.blob.put(ref, bytes);
  for (const change of [ { status: 200 }, { headers: { 'Content-Range': `bytes 1-2/${bytes.length}` } },
    { headers: { 'Content-Type': 'image/png' } }, { headers: { 'Content-Length': '3' } }, { body: Buffer.from('x') } ]) {
    f.setFault(async (url, options) => {
      if (options.headers.Range) return new Response(change.body ?? bytes.subarray(0, 2), { status: change.status ?? 206,
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': '2', 'Content-Range': `bytes 0-1/${bytes.length}`, ...change.headers } });
    });
    await assert.rejects(f.blob.getRange(ref, { start: 0, end: 1 }), unavailable);
  }
  f.setFault(async () => ({ status: 302, redirected: true, body: { cancel: async () => {} } }));
  await assert.rejects(f.blob.get(ref), unavailable);
});

test('listing consumes metadata cursors without downloading objects; only an explicitly unknown object is hashed', async t => {
  const f = fixture(); t.after(() => f.blob.close());
  await f.blob.put(ref, bytes);
  const second = { ...ref, objectKey: ref.objectKey.replace('media-one', 'media-two') };
  await f.blob.put(second, bytes);
  const before = f.requests.length, listed = await f.blob.list();
  assert.equal(listed.length, 2); assert.equal(Object.hasOwn(listed[0], 'sha256'), false);
  assert.deepEqual(listed.map(v => v.objectKey), [ref.objectKey, second.objectKey]);
  assert.ok(f.requests.filter(r => r.url.includes('/list/')).length >= 2);
  assert.equal(f.requests.slice(before).filter(r => r.method === 'GET').length, 0);
  assert.deepEqual(await f.blob.hashUnknownObject(listed[0]), ref);
  assert.equal(f.requests.slice(before).filter(r => r.method === 'GET').length, 1);
  await f.blob.remove(ref); assert.equal(await f.blob.info(ref), null);
  assert.ok(f.objects.has(second.objectKey));
  await f.blob.close(); await assert.rejects(f.blob.get(second), unavailable);
});

test('one total deadline and byte budget cover delayed fetch and streaming bodies', async () => {
  const blob = createCloudbasePgBlobStore({ environment, timeoutMs: 25,
    fetchImpl: async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1])); } }),
      { headers: { 'Content-Type': 'video/mp4' } }) });
  const started = Date.now();
  await assert.rejects(blob.get(ref), unavailable);
  assert.ok(Date.now() - started < 1000);
  await blob.close();
  const over = createCloudbasePgBlobStore({ environment, fetchImpl: async () => new Response(Buffer.alloc(bytes.length + 1),
    { headers: { 'Content-Type': 'video/mp4' } }) });
  await assert.rejects(over.get(ref), unavailable); await over.close();
  const controller = new AbortController(); controller.abort();
  const cancelled = createCloudbasePgBlobStore({ environment, fetchImpl: async () => { throw new Error('never'); } });
  await assert.rejects(cancelled.get(ref, { signal: controller.signal }), unavailable); await cancelled.close();
});
