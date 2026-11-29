import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { createMediaQueue } = require('../../src/miniprogram/lib/media-upload.js');
const turn = () => new Promise(resolve => setImmediate(resolve));

function harness(t, files, options = {}) {
  const calls = [];
  const assets = [];
  const errors = [];
  let state;
  let picker;
  let selections = 0;
  globalThis.wx = {
    getDeviceInfo: () => ({ platform: 'devtools' }),
    chooseMedia(options) { selections++; picker = options; if (files) options.success({ tempFiles: files }); },
    uploadFile(options) {
      const call = { options, aborts: 0 };
      calls.push(call);
      return { onProgressUpdate(fn) { call.progress = fn; }, abort() { call.aborts++; options.fail({ errMsg: 'abort' }); } };
    },
    getFileSystemManager() { throw new Error('Native uploads must not read the whole file as Base64'); },
  };
  t.after(() => { queue.dispose(); delete globalThis.wx; });
  const queue = createMediaQueue({
    merchantId: 'merchant', token: 'test-token',
    onChange: value => { state = value; },
    onUploaded: value => assets.push(value),
    onError: error => errors.push(error),
    ...options,
  });
  return { queue, calls, assets, errors, get state() { return state; }, get picker() { return picker; }, get selections() { return selections; } };
}
const photo = name => ({ tempFilePath: name, size: 123 });
const succeed = (call, id) => call.options.success({ statusCode: 201, data: JSON.stringify({ id, kind: 'image' }) });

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
  assert.equal(h.calls[2].options.filePath, 'two.png');
  assert.equal(h.selections, 1);
  succeed(h.calls[2], 'second-asset');
  await retry;
  assert.deepEqual(h.assets.map(asset => asset.id), ['first-asset', 'second-asset']);
  assert.deepEqual(h.state.jobs, []);
});

test('video upload carries its thumbnail and returns a poster for immediate display', async t => {
  const h = harness(t, [{ tempFilePath: 'clip.mp4', thumbTempFilePath: 'clip.jpg', size: 1024 }]);
  wx.getFileSystemManager = () => ({ readFile(options) {
    assert.equal(options.filePath, 'clip.jpg');
    options.success({ data: 'aW1hZ2U=' });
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
  assert.equal(h.calls[0].options.filePath, 'cropped.jpg');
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
