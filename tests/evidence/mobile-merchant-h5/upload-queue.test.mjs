import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compressImage, encodeCanvasBlob, fitUploadSize, shouldSkipUploadCompression, uploadFileName,
  UploadQueue, UPLOAD_MAX_BYTES, MAX_UPLOAD_CONCURRENCY, UPLOAD_VIDEO_MAX_BYTES,
  UPLOAD_VIDEO_TIMEOUT_MS, UPLOAD_IMAGE_TIMEOUT_MS, MAX_VIDEO_UPLOAD_CONCURRENCY,
  isVideoFile, videoFileError, captureVideoPoster,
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

test('video validation enforces MP4/MOV, 15 MB and helper constants', () => {
  assert.equal(isVideoFile(new File([Buffer.alloc(4)], 'clip.mp4', { type: 'video/mp4' })), true);
  assert.equal(isVideoFile(new File([Buffer.alloc(4)], 'clip.mov', { type: '' })), true);
  assert.equal(isVideoFile(imageFile(4)), false);
  assert.equal(UPLOAD_VIDEO_MAX_BYTES, 15 * 1024 * 1024);
  assert.equal(MAX_VIDEO_UPLOAD_CONCURRENCY, 1);
  assert.equal(UPLOAD_VIDEO_TIMEOUT_MS, 180000);
  assert.equal(UPLOAD_IMAGE_TIMEOUT_MS, 120000);
  assert.equal(videoFileError(new File([Buffer.alloc(4)], 'clip.webm', { type: 'video/webm' })), '请选择 MP4 或 MOV 视频。');
  assert.equal(videoFileError(new File([Buffer.alloc(15 * 1024 * 1024 + 1)], 'big.mp4', { type: 'video/mp4' })), '视频不能超过 15 MB，请更换视频。');
  assert.equal(videoFileError(new File([Buffer.alloc(15 * 1024 * 1024)], 'max.mp4', { type: 'video/mp4' })), '');
  assert.equal(videoFileError(new File([], 'empty.mp4', { type: 'video/mp4' })), '请选择有效的视频文件。');
});

function installVideoEnv(t, { fail = false, posterBytes = 8 * 1024 } = {}) {
  const created = [], revoked = [];
  const previous = {
    document: globalThis.document,
    create: URL.createObjectURL,
    revoke: URL.revokeObjectURL,
  };
  let lastVideo = null;
  const canvas = {
    width: 0, height: 0,
    getContext() { return { fillStyle: '', fillRect() {}, drawImage() {} }; },
    toBlob(callback, type) {
      queueMicrotask(() => callback(type === 'image/webp' ? new Blob([Buffer.alloc(posterBytes)], { type }) : null));
    },
  };
  documentStub: {
    globalThis.document = {
      createElement(tag) {
        if (tag === 'canvas') return canvas;
        assert.equal(tag, 'video');
        const listeners = new Map();
        lastVideo = {
          style: {}, muted: false, playsInline: false, preload: '', duration: 2, videoWidth: 1280, videoHeight: 720,
          _currentTime: 0,
          set currentTime(value) { this._currentTime = value; queueMicrotask(() => this.emit('seeked')); },
          get currentTime() { return this._currentTime; },
          set src(value) { this._src = value; },
          get src() { return this._src; },
          addEventListener(event, listener) { listeners.set(event, listener); },
          removeEventListener(event) { listeners.delete(event); },
          emit(event) { const listener = listeners.get(event); if (listener) { listeners.delete(event); listener(); } },
          remove() { this.removed = true; },
          removeAttribute(name) { if (name === 'src') this._src = ''; },
          getAttribute(name) { return name === 'src' ? this._src : null; },
        };
        return lastVideo;
      },
      body: {
        append(video) { queueMicrotask(() => video.emit(fail ? 'error' : 'loadeddata')); },
      },
    };
  }
  URL.createObjectURL = blob => { const url = 'blob:' + (blob?.type || 'video') + '-' + (created.length + 1); created.push(url); return url; };
  URL.revokeObjectURL = url => { revoked.push(url); };
  t.after(() => {
    if (previous.document === undefined) delete globalThis.document; else globalThis.document = previous.document;
    URL.createObjectURL = previous.create; URL.revokeObjectURL = previous.revoke;
  });
  return { created, revoked, get video() { return lastVideo; }, canvas };
}

test('captureVideoPoster draws the first frame into a lightweight WebP poster and cleans up', async t => {
  const env = installVideoEnv(t);
  const file = new File([Buffer.alloc(2048)], 'clip.mp4', { type: 'video/mp4', lastModified: 77 });
  const poster = await captureVideoPoster(file);
  assert.ok(poster instanceof File);
  assert.equal(poster.type, 'image/webp');
  assert.equal(poster.name, 'poster.webp');
  assert.ok(poster.size <= UPLOAD_MAX_BYTES);
  assert.equal(env.video.removed, true);
  assert.deepEqual(env.revoked, env.created);
  assert.equal(env.canvas.width, 1280);
  assert.equal(env.canvas.height, 720);
});

test('captureVideoPoster returns null on decoder failure so playback falls back to #t=0.001', async t => {
  const env = installVideoEnv(t, { fail: true });
  const file = new File([Buffer.alloc(2048)], 'clip.mp4', { type: 'video/mp4' });
  assert.equal(await captureVideoPoster(file), null);
  assert.equal(env.video.removed, true);
  assert.deepEqual(env.revoked, env.created);
});

test('UploadQueue uploads video with poster metadata, 180s timeout, single-video rule and seeds saved posters', async t => {
  const env = installVideoEnv(t);
  const previousXhr = globalThis.XMLHttpRequest, previousBitmap = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async () => ({ width: 500, height: 400, close() {} });
  const instances = [];
  class FakeXHR {
    constructor() { this.upload = {}; instances.push(this); }
    open(method, url) { this.method = method; this.url = url; }
    send(body) { this.body = body; }
    respond(status, value) { this.done = true; this.status = status; this.responseText = JSON.stringify(value); this.onload?.(); }
    abort() { this.done = true; this.onabort?.(); }
  }
  globalThis.XMLHttpRequest = FakeXHR;
  t.after(() => {
    if (previousXhr === undefined) delete globalThis.XMLHttpRequest; else globalThis.XMLHttpRequest = previousXhr;
    if (previousBitmap === undefined) delete globalThis.createImageBitmap; else globalThis.createImageBitmap = previousBitmap;
  });
  const saved = new UploadQueue({ mediaIds: ['v-saved'], assets: [{ id: 'v-saved', kind: 'video', hasPoster: true }], allowVideo: true });
  assert.equal(saved.items[0].kind, 'video');
  assert.equal(saved.items[0].posterUrl, '/api/mobile/media/v-saved/poster');
  assert.equal(saved.videoCount, 1);

  const queue = new UploadQueue({ allowVideo: true, limit: 3 });
  const video = new File([Buffer.alloc(2048)], 'clip.mp4', { type: 'video/mp4' });
  const secondVideo = new File([Buffer.alloc(2048)], 'clip2.mov', { type: 'video/quicktime' });
  const image = imageFile(90 * 1024, 'photo.jpg');
  const result = queue.add([video, image, secondVideo]);
  assert.deepEqual(result, { excess: 0, rejectedVideo: 1 });
  assert.deepEqual(queue.items.map(item => item.kind), ['video', 'image']);
  await flush(); await flush();
  const videoXhr = instances.find(xhr => xhr.body?.get('kind') === 'video');
  assert.ok(videoXhr);
  assert.equal(videoXhr.timeout, UPLOAD_VIDEO_TIMEOUT_MS);
  assert.ok(videoXhr.body.get('file') instanceof File);
  assert.equal(videoXhr.body.get('file').name, 'clip.mp4');
  assert.ok(videoXhr.body.get('poster') instanceof File);
  assert.equal(videoXhr.body.get('poster').type, 'image/webp');
  videoXhr.respond(201, { id: 'vid-1', kind: 'video', contentType: 'video/mp4', bytes: 2048, hasPoster: true });
  await flush(); await flush();
  const videoItem = queue.items.find(item => item.kind === 'video');
  assert.equal(videoItem.state, 'done');
  assert.equal(videoItem.url, '/api/mobile/media/vid-1');
  assert.equal(videoItem.posterUrl, '/api/mobile/media/vid-1/poster');
  assert.ok(env.revoked.some(url => url.startsWith('blob:image/webp')));
  queue.dispose();

  const imagesOnly = new UploadQueue({ allowVideo: false });
  const rejected = imagesOnly.add([new File([Buffer.alloc(2048)], 'x.mp4', { type: 'video/mp4' })]);
  assert.deepEqual(rejected, { excess: 0, rejectedVideo: 1 });
  assert.equal(imagesOnly.items.length, 0);
  imagesOnly.dispose();
});
