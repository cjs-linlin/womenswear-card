import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const policy = require('../../src/miniprogram/lib/media-policy');
const { compressImage } = require('../../src/miniprogram/lib/image-compress');
const { createMediaControl } = require('../../src/miniprogram/lib/media-upload');

function platform(t, { width = 2400, height = 3200, sizes = [100000] } = {}) {
  const calls = [], measured = [], removed = [];
  const files = new Map([['source.png', { width, height, size: 9000000 }]]);
  globalThis.wx = {
    getImageInfo(options) { const info = files.get(options.src); if (info) options.success(info); else options.fail(); },
    compressImage(options) {
      calls.push(options);
      const path = 'compressed-' + calls.length + '.jpg';
      files.set(path, { width: options.compressedWidth, height: options.compressedHeight, size: sizes[calls.length - 1] ?? sizes.at(-1) });
      options.success({ tempFilePath: path });
    },
    createOffscreenCanvas: options => ({ ...options, createImage: () => ({ set src(path) { this.path = path; queueMicrotask(() => this.onload()); } }), getContext() { const canvas = this; return { fillRect() {}, drawImage(image) { canvas.sourcePath = image.path; } }; } }),
    canvasToTempFilePath(options) {
      const entry = { src: options.canvas.sourcePath, compressedWidth: options.canvas.width, compressedHeight: options.canvas.height, quality: options.quality * 100, canvasType: options.fileType };
      calls.push(entry);
      const path = 'compressed-' + calls.length + '.jpg';
      files.set(path, { width: entry.compressedWidth, height: entry.compressedHeight, size: sizes[calls.length - 1] ?? sizes.at(-1) });
      options.success({ tempFilePath: path });
    },
    getFileInfo(options) { measured.push(options.filePath); options.success({ size: files.get(options.filePath)?.size }); },
    getFileSystemManager: () => ({
      readFile(options) { options.success({ data: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]).buffer }); },
      unlink(options) { removed.push(options.filePath); },
    }),
  };
  t.after(() => { delete globalThis.wx; });
  return { calls, measured, removed, files };
}

test('one pure policy runs in CommonJS and a browser global without platform objects', () => {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(new URL('../../src/miniprogram/lib/media-policy.js', import.meta.url), 'utf8'), context);
  const browser = context.CardMediaPolicy;
  assert.equal(browser.IMAGE_POLICY.maxBytes, 307200);
  assert.equal(browser.VIDEO_MAX_BYTES, 16777216);
  assert.equal(browser.DEFAULT_ACCOUNT_LIMIT_BYTES, 524288000);
  assert.equal(browser.normalizeCropRatio('3:4'), .75);
  assert.equal(browser.normalizeCropRatio('16:9'), 16 / 9);
  assert.equal(browser.normalizeCropRatio(1.5), 1.5, 'old explicit ratios remain readable');
  assert.throws(() => browser.normalizeCropRatio(0), /比例/);
  assert.throws(() => policy.compressionAttempts(NaN, 1200), /尺寸/);
  for (const bytes of [0, -1, NaN, undefined, '1024']) assert.throws(() => policy.assertFileSize('image', bytes), /大小/);
  assert.equal(policy.assertFileSize('image', 307200), 307200);
  assert.throws(() => policy.assertFileSize('image', 307201), /300 KB/);
  assert.equal(policy.assertFileSize('video', 16777216), 16777216);
  assert.throws(() => policy.assertFileSize('video', 16777217), /16 MiB/);
});

test('compression starts at 1200/80 and uses measured bytes through the bounded 1080/75 retry', async t => {
  const h = platform(t, { sizes: [400000, 310000, 307200] });
  const result = await compressImage({ tempFilePath: 'source.png', size: 0, sourceMediaId: 'old' });
  assert.deepEqual(h.calls.map(value => [value.src, value.compressedWidth, value.compressedHeight, value.quality]), [
    ['source.png', 1200, 1600, 80], ['source.png', 1200, 1600, 75], ['source.png', 1080, 1440, 75],
  ]);
  assert.deepEqual(h.measured, ['compressed-1.jpg', 'compressed-2.jpg', 'compressed-3.jpg']);
  assert.deepEqual(h.removed, ['compressed-1.jpg', 'compressed-2.jpg']);
  assert.equal(result.size, 307200);
  assert.equal(result.sourceMediaId, 'old');
  assert.equal(result.tempFilePath, 'compressed-3.jpg');
});

test('small inputs are still compressed, never enlarged, padded or needlessly retried below 150 KiB', async t => {
  const h = platform(t, { width: 320, height: 480, sizes: [5000] });
  const result = await compressImage({ tempFilePath: 'source.png', size: 5000 });
  assert.deepEqual(h.calls.map(value => [value.compressedWidth, value.compressedHeight, value.quality]), [[320, 480, 80]]);
  assert.equal(result.size, 5000);
  assert.equal(result.width, 320);
});

test('over-limit results stop after bounded attempts and delete generated files without returning the source', async t => {
  const h = platform(t, { sizes: [400000] });
  await assert.rejects(compressImage({ tempFilePath: 'source.png', size: 1 }), /300 KB/);
  assert.equal(h.calls.length, 3);
  assert.deepEqual(h.removed, ['compressed-1.jpg', 'compressed-2.jpg', 'compressed-3.jpg']);
});

test('unsupported compression, unverifiable dimensions and unreadable file sizes all fail closed', async t => {
  const h = platform(t);
  const original = wx.compressImage;
  wx.compressImage = options => options.fail();
  await assert.rejects(compressImage({ tempFilePath: 'source.png' }), /压缩失败/);
  wx.compressImage = options => options.success({ tempFilePath: 'source.png' });
  await assert.rejects(compressImage({ tempFilePath: 'source.png' }), /未生成新文件/);
  wx.compressImage = options => { original(options); h.files.set('compressed-' + h.calls.length + '.jpg', { width: 2400, height: 3200, size: 100 }); };
  await assert.rejects(compressImage({ tempFilePath: 'source.png' }), /尺寸/);
  wx.compressImage = original;
  wx.getFileInfo = options => options.success({ size: 0 });
  await assert.rejects(compressImage({ tempFilePath: 'source.png' }), /大小/);
});

test('cancelled and timed-out compression never returns late output, and cleans up that output', async t => {
  const h = platform(t);
  let pending;
  wx.compressImage = options => { pending = options; };
  const control = createMediaControl();
  const operation = compressImage({ tempFilePath: 'source.png' }, control);
  await new Promise(resolve => setImmediate(resolve));
  control.cancel();
  await assert.rejects(operation, error => error.cancelled === true);
  pending.success({ tempFilePath: 'late-cancelled.jpg' });
  assert.ok(h.removed.includes('late-cancelled.jpg'));

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const timeout = compressImage({ tempFilePath: 'source.png' });
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(15000);
  await assert.rejects(timeout, /压缩失败/);
  pending.success({ tempFilePath: 'late-timeout.jpg' });
  assert.ok(h.removed.includes('late-timeout.jpg'));
});

test('PNG and QR inputs use offscreen JPEG encoding, measured bytes and the same bounded retries', async t => {
  const h = platform(t, { sizes: [400000, 10000] });
  h.files.get('source.png').type = 'png';
  let exports = 0;
  const draws = [], outputs = [];
  wx.createOffscreenCanvas = options => {
    const canvas = { ...options,
      createImage: () => ({ set src(value) { assert.equal(value, 'source.png'); queueMicrotask(() => this.onload()); } }),
      getContext: () => ({ fillStyle: '', fillRect() {}, drawImage(...args) { draws.push(args.slice(1)); } }),
    };
    outputs.push(canvas);
    return canvas;
  };
  wx.canvasToTempFilePath = options => {
    exports++;
    assert.equal(options.fileType, 'jpg');
    assert.equal(options.quality, exports === 1 ? .8 : .75);
    const path = 'jpeg-' + exports + '.jpg';
    h.files.set(path, { width: options.canvas.width, height: options.canvas.height, type: 'jpeg', size: exports === 1 ? 400000 : 10000 });
    options.success({ tempFilePath: path });
  };
  wx.compressImage = () => { throw new Error('iOS does not accept PNG here'); };
  const result = await compressImage({ tempFilePath: 'source.png', size: 0 });
  assert.equal(result.tempFilePath, 'jpeg-2.jpg');
  assert.equal(result.size, 10000);
  assert.deepEqual(h.measured, ['source.png', 'jpeg-1.jpg', 'jpeg-2.jpg']);
  assert.deepEqual(h.removed, ['jpeg-1.jpg']);
  assert.deepEqual(draws, [[0, 0, 1200, 1600], [0, 0, 1200, 1600]]);
  assert.ok(outputs.every(canvas => canvas.width === 1 && canvas.height === 1));
});

test('non-JPEG conversion has no original-file fallback if offscreen support is absent or export fails', async t => {
  const h = platform(t);
  h.files.get('source.png').type = 'png';
  wx.compressImage = options => options.fail();
  delete wx.createOffscreenCanvas;
  await assert.rejects(compressImage({ tempFilePath: 'source.png' }), /无法转换/);
  wx.createOffscreenCanvas = options => ({ ...options,
    createImage: () => ({ set src(_value) { queueMicrotask(() => this.onload()); } }),
    getContext: () => ({ fillRect() {}, drawImage() {} }),
  });
  wx.canvasToTempFilePath = options => options.fail();
  await assert.rejects(compressImage({ tempFilePath: 'source.png' }), /转换压缩失败/);
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.measured, ['source.png', 'source.png']);
});
