import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compressImage, encodeCanvasBlob, fitUploadSize, shouldSkipUploadCompression, uploadFileName,
  UploadQueue, UPLOAD_MAX_BYTES, MAX_UPLOAD_CONCURRENCY,
} from '../../../src/mobile-web/upload-queue.js';

const flush = () => new Promise(resolve => setImmediate(resolve));

function imageFile(bytes, name = 'photo.jpg', type = 'image/jpeg') {
  return new File([Buffer.alloc(bytes)], name, { type, lastModified: 123 });
}

function installCanvasEnv(t, { width = 4000, height = 3000, encode } = {}) {
  const encodeCalls = [];
  let closed = 0;
  const canvas = {
    width: 0, height: 0,
    getContext() { return { fillStyle: '', fillRect() {}, drawImage() {} }; },
    toBlob(callback, type, quality) {
      const call = { type, quality, width: canvas.width, height: canvas.height };
      encodeCalls.push(call);
      let blob = null;
      try { blob = encode ? encode(call) : new Blob([Buffer.alloc(120 * 1024)], { type }); }
      catch { blob = null; }
      queueMicrotask(() => callback(blob));
    },
  };
  const bitmapOptions = [];
  const previous = {
    createImageBitmap: globalThis.createImageBitmap,
    document: globalThis.document,
  };
  globalThis.createImageBitmap = async (file, options) => {
    bitmapOptions.push({ file, options });
    return { width, height, close() { closed++; } };
  };
  globalThis.document = {
    createElement(tag) { assert.equal(tag, 'canvas'); return canvas; },
  };
  t.after(() => {
    if (previous.createImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = previous.createImageBitmap;
    if (previous.document === undefined) delete globalThis.document;
    else globalThis.document = previous.document;
  });
  return { canvas, encodeCalls, bitmapOptions, get closed() { return closed; } };
}

test('upload compression helpers use a 1600px max side and skip small compliant images', () => {
  assert.deepEqual(fitUploadSize(4000, 3000), { width: 1600, height: 1200, resized: true });
  assert.deepEqual(fitUploadSize(3000, 4000), { width: 1200, height: 1600, resized: true });
  assert.deepEqual(fitUploadSize(800, 600), { width: 800, height: 600, resized: false });
  assert.equal(shouldSkipUploadCompression(800, 600, 120 * 1024), true);
  assert.equal(shouldSkipUploadCompression(1601, 600, 120 * 1024), false);
  assert.equal(shouldSkipUploadCompression(800, 600, 301 * 1024), false);
  assert.equal(uploadFileName('photo.jpeg', 'image/webp'), 'photo.webp');
  assert.equal(uploadFileName('photo.png', 'image/jpeg'), 'photo.jpg');
});

test('compressImage resizes and encodes a large image as WebP at quality 0.84', async t => {
  const env = installCanvasEnv(t, { width: 4000, height: 3000 });
  const original = imageFile(5 * 1024 * 1024, 'big.jpg', 'image/jpeg');
  const result = await compressImage(original);
  assert.notEqual(result, original);
  assert.equal(result.type, 'image/webp');
  assert.equal(result.name, 'big.webp');
  assert.equal(result.size, 120 * 1024);
  assert.deepEqual(env.encodeCalls, [{ type: 'image/webp', quality: 0.84, width: 1600, height: 1200 }]);
  assert.equal(env.bitmapOptions[0].options.imageOrientation, 'from-image');
  assert.equal(env.closed, 1);
});

test('compressImage skips small images with compliant dimensions', async t => {
  const env = installCanvasEnv(t, { width: 800, height: 600 });
  const original = imageFile(120 * 1024, 'small.jpg', 'image/jpeg');
  const result = await compressImage(original);
  assert.equal(result, original);
  assert.equal(env.encodeCalls.length, 0);
  assert.equal(env.closed, 1);
});

test('compressImage returns the original file when compression makes the file larger', async t => {
  installCanvasEnv(t, {
    width: 1000, height: 800,
    encode: () => new Blob([Buffer.alloc(500 * 1024)], { type: 'image/webp' }),
  });
  const original = imageFile(400 * 1024, 'larger.jpg', 'image/jpeg');
  const result = await compressImage(original);
  assert.equal(result, original);
});

test('compressImage falls back to the original file on encoder failure', async t => {
  installCanvasEnv(t, { width: 3000, height: 2000, encode: () => null });
  const original = imageFile(1024 * 1024, 'broken.jpg', 'image/jpeg');
  const result = await compressImage(original);
  assert.equal(result, original);
});

test('compressImage falls back to JPEG quality 0.84 when WebP encoding is unsupported', async t => {
  const env = installCanvasEnv(t, {
    width: 2000, height: 1500,
    encode: ({ type }) => new Blob([Buffer.alloc(type === 'image/jpeg' ? 130 * 1024 : 160 * 1024)],
      { type: type === 'image/webp' ? 'image/png' : type }),
  });
  const original = imageFile(2 * 1024 * 1024, 'photo.png', 'image/png');
  const result = await compressImage(original);
  assert.equal(result.type, 'image/jpeg');
  assert.equal(result.name, 'photo.jpg');
  assert.deepEqual(env.encodeCalls.map(call => [call.type, call.quality, call.width, call.height]), [
    ['image/webp', 0.84, 1600, 1200],
    ['image/jpeg', 0.84, 1600, 1200],
  ]);
});

test('compressImage lowers quality only when the first WebP result exceeds 300 KiB', async t => {
  const env = installCanvasEnv(t, {
    width: 3000, height: 2000,
    encode: ({ quality }) => new Blob([Buffer.alloc(quality === 0.84 ? 320 * 1024 : 220 * 1024)], { type: 'image/webp' }),
  });
  const original = imageFile(5 * 1024 * 1024, 'detail.jpg', 'image/jpeg');
  const result = await compressImage(original);
  assert.equal(result.size, 220 * 1024);
  assert.ok(result.size <= UPLOAD_MAX_BYTES);
  assert.deepEqual(env.encodeCalls.map(call => call.quality), [0.84, 0.72]);
});

test('compressImage respects aborts and encodeCanvasBlob handles null encoders', async t => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => compressImage(imageFile(1024, 'abort.jpg'), { signal: controller.signal }),
    error => error.name === 'AbortError');
  installCanvasEnv(t, { width: 100, height: 100 });
  const canvas = document.createElement('canvas');
  await assert.rejects(() => encodeCanvasBlob(canvas, { type: 'image/webp', signal: controller.signal }),
    error => error.name === 'AbortError');
});

test('UploadQueue uploads binary FormData with at most 3 concurrent requests and swaps previews on success', async t => {
  const previous = {
    createImageBitmap: globalThis.createImageBitmap,
    document: globalThis.document,
    xhr: globalThis.XMLHttpRequest,
    create: URL.createObjectURL,
    revoke: URL.revokeObjectURL,
  };
  globalThis.createImageBitmap = async () => ({ width: 500, height: 400, close() {} });
  const created = [], revoked = [];
  URL.createObjectURL = () => 'blob:preview-' + (created.length + 1);
  URL.revokeObjectURL = url => { revoked.push(url); };
  const instances = [];
  let active = 0, peak = 0;
  class FakeXHR {
    constructor() { this.upload = {}; this.sent = false; instances.push(this); }
    open(method, url) { this.method = method; this.url = url; }
    send(body) {
      this.body = body; this.sent = true; active++; peak = Math.max(peak, active);
    }
    respond(status, value) { if (this.done) return; this.done = true; active--; this.status = status; this.responseText = JSON.stringify(value); this.onload?.(); }
    abort() { if (this.done) return; this.done = true; active--; this.onabort?.(); }
  }
  globalThis.XMLHttpRequest = FakeXHR;
  t.after(() => {
    for (const [key, value] of [['createImageBitmap', previous.createImageBitmap], ['document', previous.document], ['XMLHttpRequest', previous.xhr]]) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
    URL.createObjectURL = previous.create; URL.revokeObjectURL = previous.revoke;
  });
  const changes = [];
  const queue = new UploadQueue({ onChange: () => changes.push(queue.items.map(item => item.state)), limit: 9 });
  const files = [1, 2, 3, 4].map(index => imageFile(90 * 1024, `p${index}.jpg`));
  queue.add(files);
  await flush(); await flush();
  assert.equal(MAX_UPLOAD_CONCURRENCY, 3);
  assert.equal(queue.active, 3);
  assert.equal(peak, 3);
  assert.equal(instances.length, 3);
  for (const xhr of instances) {
    assert.equal(xhr.method, 'POST');
    assert.equal(xhr.url, '/api/mobile/media/upload');
    assert.ok(xhr.body instanceof FormData);
    assert.equal(xhr.body.get('kind'), 'image');
    assert.equal(xhr.body.get('file').size, 90 * 1024);
  }
  instances[0].respond(201, { id: 'media-1', kind: 'image' });
  await flush(); await flush();
  assert.equal(queue.items[0].state, 'done');
  assert.equal(queue.items[0].url, '/api/mobile/media/media-1');
  assert.ok(revoked.includes('blob:preview-1'));
  assert.equal(instances.length, 4);
  assert.equal(peak, 3, 'queued fourth upload starts only after one completes');
  instances[1].respond(503, { error: { message: '上传中断，请重试。' } });
  await flush(); await flush();
  assert.equal(queue.items[1].state, 'error');
  assert.equal(queue.items[1].file, files[1]);
  assert.ok(queue.items[1].url.startsWith('blob:'));
  queue.retry(queue.items[1].key);
  await flush(); await flush();
  const retried = instances.at(-1);
  retried.respond(201, { id: 'media-2', kind: 'image' });
  await flush(); await flush();
  assert.equal(queue.items[1].state, 'done');
  assert.equal(queue.items[1].url, '/api/mobile/media/media-2');
  queue.dispose();
});
