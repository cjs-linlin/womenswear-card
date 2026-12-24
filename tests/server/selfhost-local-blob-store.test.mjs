import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createLocalBlobStore } from '../../src/server/storage/cloudbase-pg/local-blob-store.mjs';
import { StorageConfigurationError } from '../../src/server/storage/errors.mjs';
import { sendHttpMedia } from '../../src/server/http-media.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const KEY = 'business/v1/merchant/m-1/asset-1/main';
const refFor = (bytes = PNG, overrides = {}) => ({
  bucket: 'card-business-private', objectKey: KEY, contentType: 'image/png', bytes: bytes.length, sha256: sha(bytes), ...overrides,
});
const unavailable = error => error?.code === 'storage_backend_unavailable';
const MAX_BYTES = 18 * 1024 * 1024;

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'card-local-blob-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const syncCalls = [];
  const store = createLocalBlobStore({ rootDir: root, sync: async args => { syncCalls.push(args); } });
  t.after(() => store.close());
  return { root, store, syncCalls };
}

test('local disk blob store keeps the BlobStore contract: put/get/info/list/hash/remove', async t => {
  const { root, store, syncCalls } = await setup(t);
  assert.equal(store.kind, 'cloudbase-pg-private');
  assert.equal(store.bucket, 'card-business-private');
  assert.equal(store.prefix, 'business/v1/');
  assert.deepEqual(await store.verifyPrivateBucket(), { bucket: 'card-business-private', public: false });
  assert.deepEqual(await store.verifyConfiguration(), { bucket: 'card-business-private', public: false });

  const ref = refFor();
  assert.deepEqual(await store.put(ref, PNG), ref);
  const full = await store.get(ref);
  assert.deepEqual(full.bytes, PNG);
  assert.equal(full.contentType, 'image/png');
  const info = await store.info(ref);
  assert.equal(info.objectKey, KEY); assert.equal(info.bytes, PNG.length); assert.equal(info.contentType, 'image/png');
  assert.ok(Number.isSafeInteger(info.createdAtMs) && info.createdAtMs > 0);

  // Immutable upsert semantics: identical retry is accepted; different bytes fail.
  assert.deepEqual(await store.put(ref, PNG), ref);
  const otherBytes = Buffer.concat([PNG, Buffer.from('x')]);
  await assert.rejects(async () => store.put(refFor(otherBytes), otherBytes), unavailable);

  const listed = await store.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].objectKey, KEY);
  const pages = [];
  for await (const page of store.listPages()) pages.push(page);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].done, true);
  assert.equal(pages[0].cursor, null);

  const orphanMeta = { bucket: 'card-business-private', objectKey: KEY, contentType: 'image/png', bytes: PNG.length, createdAtMs: 1 };
  assert.deepEqual(await store.hashUnknownObject(orphanMeta), ref);

  assert.deepEqual(await store.remove(ref), { deleted: true });
  assert.equal(await store.info(ref), null);
  await assert.rejects(async () => store.get(ref), unavailable);
  assert.deepEqual(await store.list(), []);
  // storage.objects mirror calls: put on each successful put (identical retry included), then delete.
  assert.deepEqual(syncCalls.map(call => [call.action, call.objectKey]), [
    ['put', KEY], ['put', KEY], ['delete', KEY],
  ]);
  const putCall = syncCalls[0];
  assert.equal(putCall.bucket, 'card-business-private');
  assert.equal(putCall.bytes, PNG.length);
  assert.equal(putCall.contentType, 'image/png');
  assert.ok(Number.isSafeInteger(putCall.createdAtMs) && putCall.createdAtMs > 0);
  assert.match(putCall.id, /^[0-9a-f-]{36}$/);
  await store.close();
  await assert.rejects(async () => store.list(), unavailable);
  assert.ok(root.length > 0);
});

test('local disk put removes a newly written file when metadata sync fails; existing objects stay readable', async t => {
  const root = await mkdtemp(join(tmpdir(), 'card-local-blob-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let failSync = true;
  const store = createLocalBlobStore({ rootDir: root, sync: async () => { if (failSync) throw new Error('gateway down'); } });
  t.after(() => store.close());
  const ref = refFor();
  await assert.rejects(async () => store.put(ref, PNG), unavailable);
  assert.equal(await store.info(ref), null, 'failed sync must not leave an unreferenced object behind');
  assert.deepEqual(await store.list(), []);
  failSync = false;
  await store.put(ref, PNG);
  assert.equal((await store.info(ref)).bytes, PNG.length);
});

test('local disk blob store rejects bad refs, the 18 MiB cap, tampered bytes and traversal keys', async t => {
  const { root, store } = await setup(t);
  const ref = refFor();
  await store.put(ref, PNG);

  await assert.rejects(async () => store.put(refFor(PNG, { bytes: MAX_BYTES + 1 }), PNG), unavailable);
  await assert.rejects(async () => store.put(refFor(PNG, { sha256: '0'.repeat(64) }), PNG), unavailable);
  await assert.rejects(async () => store.put(ref, Buffer.concat([PNG, Buffer.from('!')])), unavailable);
  await assert.rejects(async () => store.put(refFor(PNG, { contentType: 'text/html' }), PNG), unavailable);
  await assert.rejects(async () => store.get(refFor(PNG, { sha256: 'f'.repeat(64) })), unavailable);
  await assert.rejects(async () => store.get(refFor(PNG, { bytes: PNG.length + 1 })), unavailable);
  await assert.rejects(async () => store.hashUnknownObject({ bucket: 'card-business-private', objectKey: KEY, contentType: 'image/png', bytes: PNG.length + 1, createdAtMs: 1 }), unavailable);

  const traversalKeys = [
    'business/v1/merchant/../asset-1/main',
    'business/v1/merchant/m-1/../../etc/main',
    'business/v1/merchant/m-1/asset-1/../../../main',
    '../business/v1/merchant/m-1/asset-1/main',
    'business\\v1\\merchant\\m-1\\asset-1\\main',
    'business/v1/merchant/m-1/asset-1/main\u0000.png',
  ];
  for (const objectKey of traversalKeys) {
    const bad = refFor(PNG, { objectKey });
    await assert.rejects(async () => store.put(bad, PNG), unavailable, `put must reject ${JSON.stringify(objectKey)}`);
    await assert.rejects(async () => store.get(bad), unavailable, `get must reject ${JSON.stringify(objectKey)}`);
    await assert.rejects(async () => store.info(bad), unavailable, `info must reject ${JSON.stringify(objectKey)}`);
    await assert.rejects(async () => store.remove(bad), unavailable, `remove must reject ${JSON.stringify(objectKey)}`);
  }
  assert.equal((await store.list()).length, 1, 'traversal attempts must not create or delete anything');

  // Symlinks inside the media root are never followed (skipped where the OS forbids creating them).
  const outside = join(tmpdir(), `card-outside-${process.pid}-${Date.now()}.png`);
  await writeFile(outside, PNG);
  t.after(() => rm(outside, { force: true }));
  const linkKey = 'business/v1/merchant/m-2/asset-2/main';
  const linkPath = join(root, 'business', 'v1', 'merchant', 'm-2', 'asset-2', 'main');
  await mkdir(join(root, 'business', 'v1', 'merchant', 'm-2', 'asset-2'), { recursive: true });
  let symlinkCreated = false;
  try { await symlink(outside, linkPath, 'file'); symlinkCreated = true; } catch (error) { if (!['EPERM', 'EACCES', 'UNKNOWN'].includes(error?.code)) throw error; }
  if (symlinkCreated) {
    const linked = refFor(PNG, { objectKey: linkKey });
    await assert.rejects(async () => store.get(linked), unavailable, 'symlinked object must not be served');
    await assert.rejects(async () => store.info(linked), unavailable, 'symlinked object must not be reported');
    assert.equal((await store.list()).length, 1, 'symlinked objects are excluded from listing');
  }
});

test('local disk getRange returns exact slices and http-media serves 206/416/HEAD', async t => {
  const { store } = await setup(t);
  const bytes = Buffer.from('0123456789abcdefghij');
  const ref = refFor(bytes, { contentType: 'video/mp4' });
  await store.put(ref, bytes);

  const slice = await store.getRange(ref, { start: 2, end: 5 });
  assert.deepEqual(slice, { bytes: Buffer.from('2345'), contentType: 'video/mp4', totalBytes: bytes.length, start: 2, end: 5 });
  for (const range of [{ start: -1, end: 1 }, { start: 5, end: 2 }, { start: 0, end: bytes.length }, { start: 0 }, null]) {
    await assert.rejects(async () => store.getRange(ref, range), unavailable);
  }

  let status, headers, body;
  const response = { writeHead(code, value) { status = code; headers = value; }, end(value) { body = value; } };
  const controls = {
    async resolveMedia() { return { bytes: ref.bytes, contentType: ref.contentType, sha256: ref.sha256 }; },
    async readRange({ range }) {
      const value = await store.getRange(ref, { start: range.start, end: range.end });
      return { contentType: value.contentType, bytes: value.bytes.length, content: value.bytes,
        range: { start: value.start, end: value.end, size: value.totalBytes } };
    },
  };
  const common = { store: { getMedia: async () => ({}) }, mediaControls: controls, method: 'getMedia', args: [] };
  await sendHttpMedia({ method: 'GET', headers: { range: 'bytes=3-7' } }, response, common);
  assert.equal(status, 206);
  assert.equal(headers['Content-Range'], `bytes 3-7/${bytes.length}`);
  assert.equal(headers['Content-Length'], 5);
  assert.deepEqual(body, bytes.subarray(3, 8));

  await sendHttpMedia({ method: 'HEAD', headers: { range: 'bytes=-4' } }, response, common);
  assert.equal(status, 206);
  assert.equal(headers['Content-Range'], `bytes ${bytes.length - 4}-${bytes.length - 1}/${bytes.length}`);
  assert.equal(body, undefined);

  await sendHttpMedia({ method: 'GET', headers: { range: 'bytes=999-' } }, response, common);
  assert.equal(status, 416);
  assert.equal(headers['Content-Range'], `bytes */${bytes.length}`);
});

test('local blob store configuration is fail-closed', () => {
  for (const options of [{ rootDir: '' }, { rootDir: 'relative/path' }, { rootDir: '/' }, { rootDir: 42 },
    { environment: {} }, { rootDir: 'a'.repeat(5000) }, { rootDir: '/tmp/card-media' },
    { rootDir: '/tmp/card-media', sync: 'not-a-function' }, { rootDir: '/tmp/card-media', environment: {} }]) {
    assert.throws(() => createLocalBlobStore(options), StorageConfigurationError);
  }
});
