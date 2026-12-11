import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { createMediaQueue, chooseAndUpload } = require('../../src/miniprogram/lib/media-upload.js');
const { downloadMedia } = require('../../src/miniprogram/lib/media.js');
const turn = () => new Promise(resolve => setImmediate(resolve));
const MP4 = readFileSync(new URL('../fixtures/v2/video-72x72.mp4', import.meta.url));
const binaryHeader = path => /\.mp4$/i.test(path) ? Uint8Array.from(MP4.subarray(0, 32)).buffer : Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]).buffer;
const headerData = options => options.encoding === 'hex' ? Buffer.from(binaryHeader(options.filePath)).toString('hex') : binaryHeader(options.filePath);

function harness(t, files, options = {}) {
  const calls = [];
  const assets = [];
  const errors = [];
  const compressions = [];
  const measurements = [];
  const removed = [];
  const generated = new Map();
  let state;
  let picker;
  let selections = 0;
  globalThis.wx = {
    getDeviceInfo: () => ({ platform: 'devtools' }),
    getAccountInfoSync: () => ({ miniProgram: { envVersion: options.envVersion ?? 'develop' } }),
    chooseMedia(options) { selections++; picker = options; if (files) options.success({ tempFiles: files }); },
    getImageInfo(value) { value.success(generated.get(value.src) || { width: 2400, height: 3200 }); },
    getFileInfo(value) {
      measurements.push(value.filePath);
      value.success({ size: generated.get(value.filePath)?.size ?? options.actualSize ?? 1024 });
    },
    compressImage(value) {
      compressions.push(value);
      const tempFilePath = value.src + '.compressed-' + compressions.length + '.jpg';
      generated.set(tempFilePath, { width: value.compressedWidth, height: value.compressedHeight, size: 123 });
      value.success({ tempFilePath });
    },
    uploadFile(options) {
      const call = { options, aborts: 0 };
      calls.push(call);
      return { onProgressUpdate(fn) { call.progress = fn; }, abort() { call.aborts++; options.fail({ errMsg: 'abort' }); } };
    },
    getFileSystemManager() { return {
      readFile(value) { assert.equal(value.encoding, 'hex', 'native preparation reads a hex header only'); assert.equal(value.length, 32); value.success({ data: headerData(value) }); },
      unlink(value) { removed.push(value.filePath); },
    }; },
  };
  t.after(() => { queue.dispose(); delete globalThis.wx; });
  const queue = createMediaQueue({
    merchantId: 'merchant', token: 'test-token',
    onChange: value => { state = value; },
    onUploaded: value => assets.push(value),
    onError: error => errors.push(error),
    ...options,
  });
  return { queue, calls, assets, errors, compressions, measurements, removed,
    get state() { return state; }, get picker() { return picker; }, get selections() { return selections; } };
}
const photo = name => ({ tempFilePath: name, size: 123 });
const succeed = (call, id) => call.options.success({ statusCode: 201, data: JSON.stringify({ id, kind: 'image' }) });

test('release native media upload and download use the formal origin with authorization', async t => {
  const h = harness(t, [photo('release.png')], { envVersion: 'release' });
  let download;
  wx.downloadFile = options => {
    download = options;
    options.success({ statusCode: 200, tempFilePath: '/isolated/release-asset.png' });
  };
  const selected = h.queue.choose('image');
  await turn();
  assert.equal(h.calls[0]?.options.url, 'https://card.zisen.work/api/merchants/merchant/media/upload');
  assert.equal(h.calls[0].options.header.Authorization, 'Bearer test-token');
  succeed(h.calls[0], 'release-asset');
  await selected;
  assert.equal(h.assets[0].id, 'release-asset');
  assert.equal(await downloadMedia('merchant', 'test-token', 'release-asset'), '/isolated/release-asset.png');
  assert.equal(download.url, 'https://card.zisen.work/api/merchants/merchant/media/release-asset');
  assert.equal(download.header.Authorization, 'Bearer test-token');
});

test('native uploads show local previews and real progress, retain successes and retry only the failed file', async t => {
  const h = harness(t, [photo('one.png'), photo('two.png')]);
  const selected = h.queue.choose('image', 2);
  await turn();
  assert.equal(h.state.jobs.length, 2);
  assert.equal(h.state.jobs[0].src, 'one.png');
  assert.equal(h.assets.length, 0);
  assert.equal(h.calls[0].options.name, 'file');
  assert.match(h.calls[0].options.url, /\/media\/upload$/);
  h.calls[0].progress({ progress: 37 });
  assert.equal(h.state.jobs[0].progress, 37);
  succeed(h.calls[0], 'first-asset');
  await turn();
  assert.equal(h.assets[0].id, 'first-asset');
  assert.equal(h.state.jobs.length, 1);
  h.calls[1].options.fail({ errMsg: 'timeout' });
  await selected;
  assert.equal(h.state.uploading, false);
  assert.equal(h.state.jobs[0].state, 'failed');
  assert.match(h.state.jobs[0].error, /超时/);
  const retry = h.queue.retry(h.state.jobs[0].id);
  await turn();
  assert.match(h.calls[2].options.filePath, /^two\.png\.compressed-/);
  assert.deepEqual(h.compressions.map(value => value.src), ['one.png', 'two.png', 'two.png']);
  assert.equal(h.selections, 1);
  succeed(h.calls[2], 'second-asset');
  await retry;
  assert.deepEqual(h.assets.map(asset => asset.id), ['first-asset', 'second-asset']);
  assert.deepEqual(h.state.jobs, []);
});

test('video upload carries its thumbnail and returns a poster for immediate display', async t => {
  const h = harness(t, [{ tempFilePath: 'clip.mp4', thumbTempFilePath: 'clip.jpg', size: 1024 }]);
  wx.getFileSystemManager = () => ({ readFile(options) {
    if (!/\.mp4$/i.test(options.filePath)) assert.match(options.filePath, /^clip\.jpg\.compressed-/);
    options.success({ data: options.encoding === 'base64' ? 'aW1hZ2U=' : headerData(options) });
  } });
  const selected = h.queue.choose('video');
  await turn();
  assert.equal(h.state.jobs[0].src, 'clip.jpg');
  assert.equal(h.calls[0].options.formData.poster, 'aW1hZ2U=');
  h.calls[0].options.success({ statusCode: 201, data: JSON.stringify({ id: 'clip', kind: 'video', hasPoster: true }) });
  await selected;
  assert.equal(h.assets[0].src, 'clip.mp4');
  assert.equal(h.assets[0].posterSrc, 'clip.jpg');
  assert.equal(h.assets[0].hasPoster, true);
});

test('cropping cancellation uploads nothing and a confirmed crop uploads the resulting file', async t => {
  let confirmed = false;
  const h = harness(t, [photo('original.png')], {
    prepareFile: async file => confirmed ? { ...file, tempFilePath: 'cropped.jpg' } : null,
  });
  await h.queue.choose('image');
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.state.jobs, []);
  confirmed = true;
  const selected = h.queue.choose('image');
  await turn();
  assert.match(h.calls[0].options.filePath, /^cropped\.jpg\.compressed-/);
  succeed(h.calls[0], 'cropped-asset');
  await selected;
  assert.equal(h.assets[0].src, 'cropped.jpg');
});

test('explicit image editing carries the original image and replacement identity through the queue', async t => {
  let result;
  const h = harness(t, undefined, { onUploaded: (asset, job) => { result = { asset, job }; } });
  const pending = h.queue.add('image', { tempFilePath: 'crop.jpg', sourceMediaId: 'original' }, { replaceId: 'old-display' });
  await turn();
  assert.equal(h.calls[0].options.formData.sourceMediaId, 'original');
  succeed(h.calls[0], 'new-display');
  await pending;
  assert.equal(result.asset.id, 'new-display');
  assert.equal(result.job.replaceId, 'old-display');
  assert.equal(h.selections, 0);
});

test('cancelling an active or queued file releases busy state and late responses cannot add media', async t => {
  const h = harness(t, [photo('active.png'), photo('queued.png')]);
  const selected = h.queue.choose('image', 2);
  await turn();
  const [first, second] = h.state.jobs;
  h.queue.cancel(second.id);
  h.queue.cancel(first.id);
  await selected;
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].aborts, 1);
  assert.equal(h.state.uploading, false);
  assert.ok(h.state.jobs.every(job => job.state === 'failed'));
  succeed(h.calls[0], 'late-asset');
  await turn();
  assert.deepEqual(h.assets, []);
  h.queue.remove(first.id);
  h.queue.remove(second.id);
  assert.deepEqual(h.state.jobs, []);
});

test('upload timeout aborts the native task and permits retry or removal', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(t, [photo('timeout.png')]);
  const selected = h.queue.choose('image');
  await turn();
  t.mock.timers.tick(46000);
  await selected;
  assert.equal(h.calls[0].aborts, 1);
  assert.equal(h.state.uploading, false);
  assert.equal(h.state.jobs[0].state, 'failed');
  h.queue.remove(h.state.jobs[0].id);
  assert.deepEqual(h.state.jobs, []);
});

test('cancelled selection cannot interfere with the next picker or upload a late selected file', async t => {
  const h = harness(t);
  const old = h.queue.choose('image');
  const oldPicker = h.picker;
  h.queue.cancelSelection();
  const current = h.queue.choose('image');
  await old;
  assert.equal(h.state.choosing, true);
  oldPicker.success({ tempFiles: [photo('late.png')] });
  assert.equal(h.calls.length, 0);
  h.picker.fail({ errMsg: 'cancel' });
  await current;
  assert.equal(h.state.choosing, false);
  assert.deepEqual(h.state.jobs, []);
});

test('all native image entry points upload a newly compressed, measured file and delete it after transport', async t => {
  const h = harness(t, [{ tempFilePath: 'large.png', size: 90 * 1024 * 1024 }]);
  const selection = h.queue.choose('image');
  await turn();
  const uploadedPath = h.calls[0].options.filePath;
  assert.notEqual(uploadedPath, 'large.png');
  assert.equal(h.compressions[0].quality, 80);
  assert.equal(h.compressions[0].compressedWidth, 1200);
  assert.ok(h.measurements.includes(uploadedPath));
  assert.equal(h.removed.length, 0, 'the file must remain until transport has finished');
  succeed(h.calls[0], 'large');
  await selection;
  assert.ok(h.removed.includes(uploadedPath));

  const direct = chooseAndUpload('merchant', 'test-token', 'image');
  await turn();
  assert.match(h.calls[1].options.filePath, /^large\.png\.compressed-/);
  succeed(h.calls[1], 'direct');
  assert.equal((await direct)[0].id, 'direct');
});

test('JSON fallback reads only the processed image bytes and preserves authorization', async t => {
  const h = harness(t, [photo('compat.png')]);
  delete wx.uploadFile;
  let readPath, requested;
  wx.getFileSystemManager = () => ({
    readFile(options) { readPath = options.filePath; options.success({ data: options.encoding === 'base64' ? 'cHJvY2Vzc2Vk' : headerData(options) }); },
    unlink() {},
  });
  wx.request = options => {
    requested = options;
    options.success({ statusCode: 201, data: { id: 'json-image', kind: 'image' } });
    return { abort() {} };
  };
  await h.queue.choose('image');
  assert.match(readPath, /^compat\.png\.compressed-/);
  assert.ok(h.measurements.includes(readPath));
  assert.equal(requested.header.Authorization, 'Bearer test-token');
  assert.equal(requested.data.data, 'cHJvY2Vzc2Vk');
  assert.equal(h.assets[0].id, 'json-image');
});

test('video limit uses actual bytes for both transports rather than picker size', async t => {
  const h = harness(t, [{ tempFilePath: 'clip.mp4', size: 0 }], { actualSize: 16 * 1024 * 1024 + 1 });
  await h.queue.choose('video');
  assert.equal(h.calls.length, 0);
  assert.match(h.errors[0].message, /16 MiB/);
  delete wx.uploadFile;
  let jsonCalls = 0;
  wx.request = () => { jsonCalls++; };
  await h.queue.retry(h.state.jobs[0].id);
  assert.equal(jsonCalls, 0);
  assert.deepEqual(h.measurements, ['clip.mp4', 'clip.mp4']);
  wx.getFileInfo = options => options.success({ size: 16 * 1024 * 1024 });
  wx.uploadFile = options => { options.success({ statusCode: 201, data: { id: 'boundary-video' } }); };
  await h.queue.retry(h.state.jobs[0].id);
  assert.equal(h.assets[0].id, 'boundary-video');
});

test('compression failure closes native and JSON uploads and retry reprocesses only the failed file', async t => {
  const h = harness(t, [photo('broken.png')]);
  const compress = wx.compressImage;
  wx.compressImage = options => options.fail();
  await h.queue.choose('image');
  assert.equal(h.calls.length, 0);
  assert.match(h.state.jobs[0].error, /压缩失败/);
  delete wx.uploadFile;
  let jsonCalls = 0;
  wx.request = () => { jsonCalls++; };
  await h.queue.retry(h.state.jobs[0].id);
  assert.equal(jsonCalls, 0);
  wx.compressImage = compress;
  wx.getFileSystemManager = () => ({ readFile(options) { options.success({ data: options.encoding === 'base64' ? 'bmV3' : headerData(options) }); }, unlink() {} });
  wx.request = options => { jsonCalls++; options.success({ statusCode: 201, data: { id: 'recovered' } }); };
  await h.queue.retry(h.state.jobs[0].id);
  assert.equal(jsonCalls, 1);
  assert.equal(h.assets[0].id, 'recovered');
  assert.equal(h.selections, 1);
});

test('posterData cannot bypass image processing on native video uploads', async t => {
  const h = harness(t, [{ tempFilePath: 'clip.mp4', posterData: 'b3JpZ2luYWw=' }]);
  wx.env = { USER_DATA_PATH: '/isolated' };
  let written, readPath;
  wx.getFileSystemManager = () => ({
    writeFile(options) { written = options; options.success(); },
    readFile(options) { readPath = options.filePath; options.success({ data: options.encoding === 'base64' ? 'cHJvY2Vzc2Vk' : headerData(options) }); },
    unlink() {},
  });
  const selected = h.queue.choose('video');
  await turn();
  assert.equal(written.data, 'b3JpZ2luYWw=');
  assert.equal(h.compressions[0].src, written.filePath);
  assert.notEqual(readPath, written.filePath);
  assert.ok(h.measurements.includes(readPath));
  assert.equal(h.calls[0].options.formData.poster, 'cHJvY2Vzc2Vk');
  h.calls[0].options.success({ statusCode: 201, data: { id: 'processed-poster' } });
  await selected;
});

test('duplicate selections are uploaded once and cancellation during compression uploads nothing', async t => {
  const h = harness(t, [photo('same.png'), photo('same.png')]);
  const selected = h.queue.choose('image', 2);
  await turn();
  assert.equal(h.state.jobs.length, 1);
  succeed(h.calls[0], 'once');
  await selected;
  assert.equal(h.compressions.length, 1);
  let pending;
  wx.compressImage = options => { pending = options; };
  const added = h.queue.add('image', photo('cancelled.png'));
  await turn();
  h.queue.cancel(h.state.jobs[0].id);
  await added;
  pending.success({ tempFilePath: 'late-generated.jpg' });
  await turn();
  assert.equal(h.calls.length, 1);
  assert.equal(h.assets.length, 1);
  assert.ok(h.removed.includes('late-generated.jpg'));
});
