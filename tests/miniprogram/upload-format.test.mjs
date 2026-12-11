import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';
import { installWx, until, mountPage, event } from './scene-harness.mjs';
const require = createRequire(import.meta.url);
const { compressImage } = require('../../src/miniprogram/lib/image-compress');
const { createMediaQueue, createMediaControl } = require('../../src/miniprogram/lib/media-upload');
const JPEG = await readFile(new URL('../fixtures/v2/jpeg-72x72.jpg', import.meta.url));
const PNG = await readFile(new URL('../../src/miniprogram/assets/guest-image.png', import.meta.url));
const SMALL_PNG = await readFile(new URL('../fixtures/v2/png-72x72.png', import.meta.url));
const WEBP = await readFile(new URL('../fixtures/v2/webp-72x72.webp', import.meta.url));
const MP4 = await readFile(new URL('../fixtures/v2/video-72x72.mp4', import.meta.url));
const MOV = await readFile(new URL('../fixtures/v2/video-72x72.mov', import.meta.url));

function platform(t, { sourceType = 'png', outputBytes = JPEG, copy, readData } = {}) {
  installWx(t, () => { throw Error('Unexpected JSON network request'); });
  const source = '/original/source.' + sourceType;
  const output = '/temporary/compressed-output.png';
  const files = new Map([[source, { bytes: sourceType === 'png' ? PNG : JPEG, type: sourceType }]]);
  const removed = [], copies = [], reads = [];
  wx.env = { USER_DATA_PATH: '/isolated/user-data' };
  wx.getImageInfo = options => {
    const value = files.get(options.src);
    if (!value) return options.fail({ errMsg: 'missing' });
    options.success({ width: 72, height: 72, type: value.type });
  };
  wx.getFileInfo = options => files.has(options.filePath) ? options.success({ size: files.get(options.filePath).bytes.length }) : options.fail({});
  const encode = options => { files.set(output, { bytes: Buffer.from(outputBytes), type: 'jpeg' }); options.success({ tempFilePath: output }); };
  wx.compressImage = encode;
  wx.createOffscreenCanvas = options => ({ ...options, createImage: () => ({ set src(_value) { queueMicrotask(() => this.onload()); } }), getContext: () => ({ fillRect() {}, drawImage() {} }) });
  wx.canvasToTempFilePath = options => { assert.equal(options.fileType, 'jpg'); encode(options); };
  const manager = {
    readFile(options) {
      reads.push({ path: options.filePath, encoding: options.encoding, length: options.length });
      const value = files.get(options.filePath);
      if (!value) return options.fail({});
      const bytes = value.bytes.subarray(options.position || 0, options.length ? (options.position || 0) + options.length : undefined);
      options.success({ data: options.encoding === 'hex' && readData ? readData({ bytes, options, value }) : options.encoding ? bytes.toString(options.encoding) : Uint8Array.from(bytes).buffer });
    },
    copyFile(options) {
      copies.push(options);
      const opened = { ...files.get(options.srcPath), bytes: Buffer.from(files.get(options.srcPath).bytes) };
      const write = () => files.set(options.destPath, { ...opened, bytes: Buffer.from(opened.bytes) });
      if (copy) return copy(options, write);
      write(); options.success({});
    },
    unlink(options) { removed.push(options.filePath); files.delete(options.filePath); options.success?.({}); },
  };
  wx.getFileSystemManager = () => manager;
  return { files, source, output, copies, reads, removed, manager };
}

test('JPEG bytes under a stale PNG path are verified and copied to an actual .jpg with authoritative metadata', async t => {
  const h = platform(t);
  const result = await compressImage({ tempFilePath: h.source, contentType: 'image/png', mimeType: 'image/png', type: 'png', fileName: 'old.png', name: 'old.png' });
  assert.match(result.tempFilePath, /^\/isolated\/user-data\/processed-image-.*\.jpg$/);
  assert.equal(result.contentType, 'image/jpeg'); assert.equal(result.mimeType, 'image/jpeg'); assert.equal(result.type, 'jpeg');
  assert.match(result.fileName, /\.jpg$/); assert.equal(result.fileName, result.name); assert.equal(result.filename, result.name);
  assert.equal(h.copies[0].srcPath, h.output); assert.notEqual(h.copies[0].srcPath, h.source);
  assert.deepEqual(h.files.get(result.tempFilePath).bytes, JPEG);
  assert.ok(h.files.has(h.source)); assert.ok(h.removed.includes(h.output));
  assert.ok(h.reads.every(read => read.encoding === 'hex' && read.length === 32), 'native verification reads a bounded hex header');
});

test('wrong magic cannot be hidden by JPEG metadata, and copy failures never return or delete the original', async t => {
  const forged = platform(t, { outputBytes: Buffer.from('not a supported encoded image') });
  await assert.rejects(compressImage({ tempFilePath: forged.source }), /实际格式/);
  assert.equal(forged.copies.length, 0); assert.ok(forged.files.has(forged.source)); assert.ok(forged.removed.includes(forged.output));
  const failed = platform(t, { copy(options, write) { write(); options.fail({ errMsg: 'copy failed' }); } });
  await assert.rejects(compressImage({ tempFilePath: failed.source }), /格式规范失败/);
  assert.ok(failed.files.has(failed.source)); assert.ok(!failed.files.has(failed.copies[0].destPath)); assert.ok(!failed.files.has(failed.output));
});

test('cancelling or timing out normalization cleans partial and late-created JPEG copies', async t => {
  let pending, write;
  const h = platform(t, { copy(options, materialize) { pending = options; write = materialize; } });
  const control = createMediaControl(); const work = compressImage({ tempFilePath: h.source }, control);
  await until(() => Boolean(pending)); const target = pending.destPath; control.cancel();
  await assert.rejects(work, error => error.cancelled === true);
  // A real filesystem operation can finish after the cancellation response.
  write(); pending.success({});
  assert.equal(h.files.has(target), false); assert.ok(h.files.has(h.source)); assert.equal(h.files.has(h.output), false);
  pending = null;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const timed = compressImage({ tempFilePath: h.source });
  for (let turn = 0; turn < 15 && !pending; turn++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(pending); const late = pending.destPath; t.mock.timers.tick(15000);
  await assert.rejects(timed, /格式规范失败/);
  write(); pending.success({});
  assert.equal(h.files.has(late), false); assert.ok(h.files.has(h.source)); assert.equal(h.files.has(h.output), false);
});

for (const bytes of [300 * 1024, 300 * 1024 + 1]) test(`PNG output of ${bytes} bytes only needs lossy JPEG conversion above 300 KiB`, async t => {
  const outputBytes = Buffer.alloc(bytes); SMALL_PNG.copy(outputBytes);
  const h = platform(t, { outputBytes });
  const exports = [];
  wx.canvasToTempFilePath = options => {
    exports.push(options.fileType);
    h.files.set(h.output, { bytes: JPEG, type: 'jpeg' });
    options.success({ tempFilePath: h.output });
  };
  const result = await compressImage({ tempFilePath: h.source });
  assert.equal(result.contentType, bytes === 300 * 1024 ? 'image/png' : 'image/jpeg');
  assert.deepEqual(exports, bytes === 300 * 1024 ? [] : ['jpg']);
  assert.ok(result.size <= 300 * 1024);
});

async function serverFixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'upload-format-'));
  const service = await startLocalMerchantServer({ ...adminTestOptions('upload-format-local'), filename: join(directory, 'business.sqlite'), port: 0,
    storageEnvironment: {}, authMode: 'development', sendNotification: async () => { throw Error('No real notification'); } });
  t.after(async () => { await service.close(); const target = resolve(directory); assert.ok(target.startsWith(resolve(tmpdir()) + sep) && target.split(sep).at(-1).startsWith('upload-format-')); await rm(target, { recursive: true, force: true }); });
  async function api(path, token = 'upload-format-local', body) {
    const response = await fetchAsFixtureAdmin(service.url + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const value = await response.json(); assert.ok(response.ok, JSON.stringify(value)); return value;
  }
  const merchant = await api('/api/admin/merchants', undefined, { name: '格式隔离样例' });
  const session = await api('/api/dev/sessions', undefined, { openId: 'synthetic-format-owner' });
  const invite = await api(`/api/admin/merchants/${merchant.id}/invites`, undefined, {});
  await api('/api/dev/invite/redemptions', session.token, { code: invite.code });
  const path = `/api/merchants/${merchant.id}/media`;
  const multipart = (bytes, mime, filename, { kind = 'image', poster } = {}) => { const form = new FormData(); form.append('kind', kind); form.append('file', new Blob([bytes], { type: mime }), filename); if (poster) form.append('poster', poster); return fetch(service.url + path + '/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + session.token }, body: form }); };
  return { url: service.url, path, merchantId: merchant.id, token: session.token, multipart };
}

test('real SQLite multipart and JSON retain strict magic/MIME checks and generic MIME compatibility', async t => {
  const server = await serverFixture(t);
  for (const [bytes, type, name, expected] of [[JPEG, 'image/jpeg', 'processed.jpg', 201], [PNG, 'image/png', 'processed.png', 201], [JPEG, 'image/png', 'forged.png', 415], [PNG, 'image/jpeg', 'forged.jpg', 415], [JPEG, 'application/octet-stream', 'unknown.bin', 201]]) {
    const response = await server.multipart(bytes, type, name); assert.equal(response.status, expected); const result = await response.json();
    if (expected === 415) assert.equal(result.error.code, 'unsupported_media');
  }
  const response = await fetch(server.url + server.path, { method: 'POST', headers: { Authorization: 'Bearer ' + server.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'image', data: JPEG.toString('base64'), contentType: 'image/png' }) });
  assert.equal(response.status, 415);
});

for (const transport of ['native', 'json']) test(`video ${transport} keeps MP4 media while its PNG poster becomes a verified JPEG and is cleaned after upload`, async t => {
  const server = await serverFixture(t), h = platform(t);
  const videoPath = '/original/video.mp4';
  const video = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d646174', 'hex');
  h.files.set(videoPath, { bytes: video, type: 'video' });
  const assets = [], errors = [];
  if (transport === 'native') wx.uploadFile = options => {
    assert.equal(options.filePath, videoPath);
    server.multipart(h.files.get(videoPath).bytes, 'video/mp4', 'video.mp4', options.formData).then(async response => options.success({ statusCode: response.status, data: await response.text() }), options.fail);
    return { onProgressUpdate() {}, abort() {} };
  };
  else {
    delete wx.uploadFile;
    wx.request = options => { fetch(server.url + server.path, { method: 'POST', headers: options.header, body: JSON.stringify(options.data) }).then(async response => options.success({ statusCode: response.status, data: await response.json() }), options.fail); return { abort() {} }; };
  }
  const queue = createMediaQueue({ merchantId: server.merchantId, token: server.token, onChange() {}, onUploaded: asset => assets.push(asset), onError: error => errors.push(error) }); t.after(() => queue.dispose());
  await queue.add('video', { tempFilePath: videoPath, thumbTempFilePath: h.source });
  assert.deepEqual(errors, []); assert.equal(assets[0].kind, 'video'); assert.equal(assets[0].contentType, 'video/mp4'); assert.equal(assets[0].hasPoster, true);
  const poster = await fetch(server.url + server.path + '/' + assets[0].id + '/poster', { headers: { Authorization: 'Bearer ' + server.token } });
  assert.equal(poster.headers.get('content-type'), 'image/jpeg'); assert.deepEqual(Buffer.from(await poster.arrayBuffer()), JPEG);
  assert.ok(h.files.has(videoPath)); assert.ok(h.files.has(h.source)); assert.ok(!h.files.has(h.output)); assert.ok(h.copies.every(copy => !h.files.has(copy.destPath)));
});

for (const sourceType of ['png', 'jpeg']) for (const transport of ['native', 'json']) test(`actual ${sourceType.toUpperCase()} → verified JPEG → ${transport} upload passes real HTTP and preserves exact bytes`, async t => {
  const server = await serverFixture(t), h = platform(t, { sourceType });
  const uploads = [], assets = [], errors = [];
  if (transport === 'native') wx.uploadFile = options => {
    uploads.push(options.filePath);
    assert.equal(new URL(options.url).pathname, server.path + '/upload');
    assert.match(options.filePath, /\.jpg$/);
    const bytes = h.files.get(options.filePath).bytes;
    // Like WeChat, infer part MIME from the actual upload path extension.
    server.multipart(bytes, options.filePath.endsWith('.jpg') ? 'image/jpeg' : 'image/png', options.filePath.split('/').at(-1)).then(async response => options.success({ statusCode: response.status, data: await response.text() }), options.fail);
    return { onProgressUpdate() {}, abort() {} };
  };
  else {
    delete wx.uploadFile;
    wx.request = options => {
      assert.equal(options.data.contentType, 'image/jpeg');
      assert.equal(new URL(options.url).pathname, server.path);
      uploads.push(options.data.data);
      fetch(server.url + server.path, { method: 'POST', headers: options.header, body: JSON.stringify(options.data) }).then(async response => options.success({ statusCode: response.status, data: await response.json() }), options.fail);
      return { abort() {} };
    };
  }
  const queue = createMediaQueue({ merchantId: server.merchantId, token: server.token, onChange() {}, onUploaded: asset => assets.push(asset), onError: error => errors.push(error) }); t.after(() => queue.dispose());
  await queue.add('image', { tempFilePath: h.source, contentType: 'image/png', fileName: 'stale.png' });
  assert.deepEqual(errors, []); assert.equal(assets.length, 1); assert.equal(assets[0].contentType, 'image/jpeg'); assert.equal(uploads.length, 1);
  const stored = await fetch(server.url + server.path + '/' + assets[0].id, { headers: { Authorization: 'Bearer ' + server.token } });
  assert.equal(stored.headers.get('content-type'), 'image/jpeg'); assert.deepEqual(Buffer.from(await stored.arrayBuffer()), JPEG);
  assert.ok(h.files.has(h.source)); assert.ok(!h.files.has(h.output)); assert.ok(h.copies.every(copy => !h.files.has(copy.destPath)), 'normalized persistent paths must be removed after transport');
});

for (const transport of ['native', 'json']) test(`continuous JPEG/PNG/WebP then MOV with a PNG cover succeeds over real ${transport} HTTP without forcing JPEG`, async t => {
  const server = await serverFixture(t), h = platform(t), encoded = [], calls = [], assets = [], errors = [];
  const inputs = [
    { path: '/selected/one.jpg', bytes: JPEG, mime: 'image/jpeg' },
    { path: '/selected/two.jpg', bytes: SMALL_PNG, mime: 'image/png' },
    { path: '/selected/three.jpg', bytes: WEBP, mime: 'image/webp' },
  ];
  for (const input of inputs) h.files.set(input.path, { bytes: input.bytes, type: 'jpeg' });
  h.files.set('/selected/factory.mov', { bytes: MOV, type: 'video' });
  h.files.set('/selected/cover.png', { bytes: SMALL_PNG, type: 'png' });
  wx.compressImage = options => {
    encoded.push(options.src);
    h.files.set(h.output, { ...h.files.get(options.src) }); options.success({ tempFilePath: h.output });
  };
  const infer = path => /\.mov$/i.test(path) ? 'video/quicktime' : /\.webp$/i.test(path) ? 'image/webp' : /\.png$/i.test(path) ? 'image/png' : 'image/jpeg';
  if (transport === 'native') wx.uploadFile = options => {
    const mime = infer(options.filePath); calls.push({ mime, path: options.filePath });
    server.multipart(h.files.get(options.filePath).bytes, mime, options.filePath.split('/').at(-1), options.formData)
      .then(async response => options.success({ statusCode: response.status, data: await response.text() }), options.fail);
    return { onProgressUpdate() {}, abort() {} };
  };
  else {
    delete wx.uploadFile;
    wx.request = options => {
      calls.push({ mime: options.data.contentType });
      fetch(server.url + server.path, { method: 'POST', headers: options.header, body: JSON.stringify(options.data) })
        .then(async response => options.success({ statusCode: response.status, data: await response.json() }), options.fail);
      return { abort() {} };
    };
  }
  const queue = createMediaQueue({ merchantId: server.merchantId, token: server.token, onChange() {}, onUploaded: asset => assets.push(asset), onError: error => errors.push(error) });
  t.after(() => queue.dispose());
  wx.chooseMedia = options => options.success({ tempFiles: inputs.map(input => ({ tempFilePath: input.path })) });
  await queue.choose('image', 3);
  await queue.add('video', { tempFilePath: '/selected/factory.mov', thumbTempFilePath: '/selected/cover.png' });
  assert.deepEqual(errors, []); assert.equal(assets.length, 4);
  assert.deepEqual(calls.map(call => call.mime), [...inputs.map(input => input.mime), 'video/quicktime']);
  assert.deepEqual(encoded, [...inputs.map(input => input.path), '/selected/cover.png'], 'video bytes must never be image-compressed');
  assert.equal(assets[3].hasPoster, true);
  for (const [index, bytes] of [...inputs.map(input => input.bytes), MOV].entries()) {
    const stored = await fetch(server.url + server.path + '/' + assets[index].id, { headers: { Authorization: 'Bearer ' + server.token } });
    assert.deepEqual(Buffer.from(await stored.arrayBuffer()), bytes); assert.equal(stored.headers.get('content-type'), calls[index].mime);
  }
  const poster = await fetch(server.url + server.path + '/' + assets[3].id + '/poster', { headers: { Authorization: 'Bearer ' + server.token } });
  assert.equal(poster.headers.get('content-type'), 'image/png'); assert.deepEqual(Buffer.from(await poster.arrayBuffer()), SMALL_PNG);
  assert.ok(inputs.every(input => h.files.has(input.path))); assert.ok(h.files.has('/selected/factory.mov'));
});

test('valid MP4 without a picker thumbnail or decoder uploads directly; forged MOV MIME remains rejected', async t => {
  const server = await serverFixture(t), h = platform(t), assets = [], errors = [];
  const videoPath = '/selected/no-thumbnail.mp4'; h.files.set(videoPath, { bytes: MP4, type: 'video' });
  wx.compressImage = () => { throw Error('Video must not enter image compression'); };
  wx.createOffscreenCanvas = () => { throw Error('Video must not enter image canvas'); };
  wx.uploadFile = options => {
    assert.equal(options.filePath, videoPath);
    server.multipart(h.files.get(videoPath).bytes, 'video/mp4', 'video.mp4', options.formData)
      .then(async response => options.success({ statusCode: response.status, data: await response.text() }), options.fail);
    return { onProgressUpdate() {}, abort() {} };
  };
  const queue = createMediaQueue({ merchantId: server.merchantId, token: server.token, onChange() {}, onUploaded: asset => assets.push(asset), onError: error => errors.push(error) }); t.after(() => queue.dispose());
  await queue.add('video', { tempFilePath: videoPath });
  assert.deepEqual(errors, []); assert.equal(assets.length, 1); assert.equal(assets[0].hasPoster, false);
  assert.equal((await server.multipart(MOV, 'video/mp4', 'forged.mp4', { kind: 'video' })).status, 415);
  assert.equal((await server.multipart(MP4, 'video/quicktime', 'forged.mov', { kind: 'video' })).status, 415);
});

for (const transport of ['native', 'json']) test(`home Page queue saves three JPG/PNG/JPG images then a factory MP4 with authoritative CAS via ${transport}`, async t => {
  const server = await serverFixture(t), h = platform(t), requests = [], crops = [], pages = [];
  const files = ['/owner/one.jpg', '/owner/two.png', '/owner/three.jpg'];
  files.forEach((path, index) => h.files.set(path, { bytes: index === 1 ? SMALL_PNG : JPEG, type: index === 1 ? 'png' : 'jpeg' }));
  h.files.set('/owner/clip.mp4', { bytes: MP4, type: 'video' }); h.files.set('/owner/poster.png', { bytes: SMALL_PNG, type: 'png' });
  wx.compressImage = options => { assert.notEqual(options.src, '/owner/clip.mp4'); h.files.set(h.output, { ...h.files.get(options.src) }); options.success({ tempFilePath: h.output }); };
  wx.request = options => {
    const path = new URL(options.url).pathname; requests.push({ path, method: options.method, data: options.data });
    fetch(server.url + path, { method: options.method, headers: options.header, body: options.data === undefined ? undefined : JSON.stringify(options.data) })
      .then(async response => options.success({ statusCode: response.status, data: await response.json() }), options.fail);
    return { abort() {} };
  };
  wx.navigateTo = options => options.success({ eventChannel: { emit(_name, payload) {
    crops.push(payload.src); const cropped = payload.src + '.cropped.png'; h.files.set(cropped, { ...h.files.get(payload.src) });
    queueMicrotask(() => options.events.imageCropped({ tempFilePath: cropped }));
  } } });
  if (transport === 'native') wx.uploadFile = options => {
    const type = /\.mp4$/i.test(options.filePath) ? 'video/mp4' : /\.png$/i.test(options.filePath) ? 'image/png' : 'image/jpeg';
    server.multipart(h.files.get(options.filePath).bytes, type, options.filePath.split('/').at(-1), options.formData)
      .then(async response => options.success({ statusCode: response.status, data: await response.text() }), options.fail);
    return { onProgressUpdate() {}, abort() {} };
  }; else delete wx.uploadFile;
  t.after(() => pages.forEach(page => page.onUnload()));
  const hero = mountPage('pages/home/hero.js'); pages.push(hero); hero.active = true; hero.generation = 1;
  await hero.initialize({ merchantId: server.merchantId, sessionToken: server.token }); assert.equal(hero.data.error, '');
  hero.fieldInput(event({ field: 'name' }, '连续上传样例'));
  wx.chooseMedia = options => options.success({ tempFiles: files.map(tempFilePath => ({ tempFilePath })) });
  await hero.addMedia(event({ kind: 'image' })); await hero.mediaVersionRefresh;
  assert.equal(hero.data.uploadJobs.length, 0); assert.equal(hero.data.draft.mediaIds.length, 3); assert.equal(hero.data.error, '');
  await hero.save(); assert.equal(hero.data.error, '');
  const first = await (await fetch(server.url + `/api/merchants/${server.merchantId}/company/home`, { headers: { Authorization: 'Bearer ' + server.token } })).json();
  assert.deepEqual(first.home.modules.hero.mediaIds, hero.data.draft.mediaIds);
  const factory = mountPage('pages/home/factory.js'); pages.push(factory); factory.active = true; factory.generation = 1;
  await factory.initialize({ merchantId: server.merchantId, sessionToken: server.token }); factory.fieldInput(event({ field: 'title' }, '工厂视频'));
  wx.chooseMedia = options => options.success({ tempFiles: [{ tempFilePath: '/owner/clip.mp4', thumbTempFilePath: '/owner/poster.png' }] });
  await factory.addMedia(event({ kind: 'video' })); await factory.mediaVersionRefresh;
  assert.equal(factory.data.error, ''); assert.equal(factory.data.draft.mediaIds.length, 1); assert.equal(factory.data.uploadJobs.length, 0);
  await factory.save(); assert.equal(factory.data.error, '');
  const final = await (await fetch(server.url + `/api/merchants/${server.merchantId}/company/home`, { headers: { Authorization: 'Bearer ' + server.token } })).json();
  assert.deepEqual(final.home.modules.hero.mediaIds, hero.data.draft.mediaIds); assert.deepEqual(final.home.modules.factory.mediaIds, factory.data.draft.mediaIds);
  assert.equal(final.assets.find(asset => asset.id === factory.data.draft.mediaIds[0]).hasPoster, true);
  assert.deepEqual(crops, files, 'video selection must bypass the page crop route');
  const saves = requests.filter(call => call.method === 'PUT' && /\/company\/home\/(?:hero|factory)$/.test(call.path));
  assert.equal(saves.length, 2); assert.ok(saves[1].data.expectedDataVersion > saves[0].data.expectedDataVersion);
});

test('optional decoder binds a real frame and rejected asynchronous cleanup never rejects a valid video', async t => {
  const server = await serverFixture(t), h = platform(t), assets = [], errors = [], unhandled = [];
  const videoPath = '/selected/frame.mp4'; h.files.set(videoPath, { bytes: MP4, type: 'video' });
  const onUnhandled = error => unhandled.push(error); process.on('unhandledRejection', onUnhandled); t.after(() => process.off('unhandledRejection', onUnhandled));
  wx.createVideoDecoder = () => ({ start: async () => {}, getFrameData: () => ({ width: 2, height: 2, data: new Uint8Array(16).buffer }), stop: async () => { throw Error('synthetic stop failure'); }, remove: async () => { throw Error('synthetic remove failure'); } });
  wx.createOffscreenCanvas = options => ({ ...options, getContext: () => ({ createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }), putImageData() {}, drawImage() {} }) });
  wx.canvasToTempFilePath = options => { const path = '/temporary/decoded-frame.jpg'; h.files.set(path, { bytes: JPEG, type: 'jpeg' }); options.success({ tempFilePath: path }); };
  wx.uploadFile = options => { server.multipart(h.files.get(videoPath).bytes, 'video/mp4', 'frame.mp4', options.formData).then(async response => options.success({ statusCode: response.status, data: await response.text() }), options.fail); return { onProgressUpdate() {}, abort() {} }; };
  const queue = createMediaQueue({ merchantId: server.merchantId, token: server.token, onChange() {}, onUploaded: asset => assets.push(asset), onError: error => errors.push(error) }); t.after(() => queue.dispose());
  await queue.add('video', { tempFilePath: videoPath }); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(errors, []); assert.deepEqual(unhandled, []); assert.equal(assets[0].hasPoster, true); assert.ok(h.files.has(videoPath));
  assert.equal(h.files.has('/temporary/decoded-frame.jpg'), false);
});

// Controlled platform boundary plus the actual Page, queue, HTTP server and SQLite.
// vm data is not a capture of the user's WeChat runtime.
for (const transport of ['native', 'json']) for (const scenario of ['foreign', 'failed-retry']) test(`home Page saves and reloads three images with a ${scenario} second binary read over ${transport} HTTP`, async t => {
  const server = await serverFixture(t), headers = [], uploads = [], crops = [], pages = [], requests = [];
  let retryAllowed = scenario !== 'failed-retry';
  const h = platform(t, { readData({ bytes, options, value }) {
    const second = value.ownerIndex === 1;
    headers.push({ ownerIndex: value.ownerIndex, path: options.filePath, copy: options.filePath.startsWith(wx.env.USER_DATA_PATH), foreign: second, blocked: second && !retryAllowed });
    if (second && !retryAllowed) return { [Symbol.toStringTag]: 'ArrayBuffer', byteLength: bytes.length };
    if (!second) return Uint8Array.from(bytes).buffer;
    // Both encoder output and its normalized copy cross a realm boundary.
    return vm.runInNewContext('Uint8Array.from(bytes).buffer', { bytes: [...bytes] });
  } });
  const selected = [
    { path: '/owner/realm-first.jpg', bytes: JPEG, mime: 'image/jpeg', type: 'jpeg' },
    { path: '/owner/realm-second.png', bytes: SMALL_PNG, mime: 'image/png', type: 'png' },
    { path: '/owner/realm-third.webp', bytes: WEBP, mime: 'image/webp', type: 'webp' },
  ];
  selected.forEach((file, ownerIndex) => h.files.set(file.path, { bytes: file.bytes, type: file.type, ownerIndex }));
  const generated = [];
  wx.compressImage = options => {
    const encoded = '/temporary/realm-encoded-' + generated.length + '.stale'; generated.push(encoded);
    h.files.set(encoded, { ...h.files.get(options.src) }); options.success({ tempFilePath: encoded });
  };
  wx.request = options => {
    const path = new URL(options.url).pathname; requests.push({ path, method: options.method, data: options.data });
    if (options.method === 'POST' && path === server.path) {
      const ownerIndex = selected.findIndex(file => file.bytes.toString('base64') === options.data.data);
      assert.ok(ownerIndex >= 0); uploads.push({ ownerIndex, mime: options.data.contentType, path: null });
    }
    fetch(server.url + path, { method: options.method, headers: options.header, body: options.data === undefined ? undefined : JSON.stringify(options.data) })
      .then(async response => options.success({ statusCode: response.status, data: await response.json() }), options.fail);
    return { abort() {} };
  };
  wx.navigateTo = options => options.success({ eventChannel: { emit(_name, payload) {
    crops.push(payload.src); const cropped = payload.src + '.cropped'; h.files.set(cropped, { ...h.files.get(payload.src) });
    queueMicrotask(() => options.events.imageCropped({ tempFilePath: cropped }));
  } } });
  if (transport === 'native') wx.uploadFile = options => {
    const value = h.files.get(options.filePath), ownerIndex = value.ownerIndex;
    const mime = /\.png$/i.test(options.filePath) ? 'image/png' : /\.webp$/i.test(options.filePath) ? 'image/webp' : 'image/jpeg';
    assert.notEqual(options.filePath, selected[ownerIndex].path);
    assert.notEqual(options.filePath, selected[ownerIndex].path + '.cropped');
    uploads.push({ ownerIndex, mime, path: options.filePath });
    server.multipart(value.bytes, mime, options.filePath.split('/').at(-1), options.formData)
      .then(async response => options.success({ statusCode: response.status, data: await response.text() }), options.fail);
    return { onProgressUpdate() {}, abort() {} };
  }; else delete wx.uploadFile;
  t.after(() => pages.forEach(page => page.onUnload()));
  const page = mountPage('pages/home/hero.js'); pages.push(page); page.active = true; page.generation = 1;
  await page.initialize({ merchantId: server.merchantId, sessionToken: server.token }); assert.equal(page.data.error, '');
  page.fieldInput(event({ field: 'name' }, '二进制边界隔离样例'));
  wx.chooseMedia = options => options.success({ tempFiles: selected.map(file => ({ tempFilePath: file.path })) });
  await page.addMedia(event({ kind: 'image' })); await page.mediaVersionRefresh;
  if (scenario === 'failed-retry') {
    assert.equal(page.data.queueFailed, true); assert.equal(page.data.uploadJobs.length, 1);
    const failed = page.data.uploadJobs[0], firstId = page.data.draft.mediaIds[0];
    assert.equal(failed.state, 'failed'); assert.match(failed.error, /文件实际格式无法读取/);
    assert.deepEqual(uploads.map(item => item.ownerIndex), [0, 2], 'unreadable second image must never reach transport');
    assert.equal(page.data.draft.mediaIds.length, 2);
    const beforeSaves = requests.filter(call => call.method === 'PUT').length;
    await page.save(); assert.equal(requests.filter(call => call.method === 'PUT').length, beforeSaves, 'failed upload blocks saving');
    retryAllowed = true;
    await page.retryUpload(event({ id: failed.id })); await page.mediaVersionRefresh;
    assert.equal(page.data.draft.mediaIds[0], firstId, 'a completed first image keeps its persisted identity');
    assert.deepEqual(uploads.map(item => item.ownerIndex), [0, 2, 1], 'only the failed item is retried');
  } else assert.deepEqual(uploads.map(item => item.ownerIndex), [0, 1, 2]);
  assert.equal(page.data.queueFailed, false); assert.equal(page.data.uploadJobs.length, 0); assert.equal(page.data.draft.mediaIds.length, 3); assert.equal(page.data.error, '');
  assert.equal(uploads.filter(item => item.ownerIndex === 0).length, 1);
  assert.ok(headers.some(read => read.ownerIndex === 1 && read.foreign && !read.copy && !read.blocked));
  assert.ok(headers.some(read => read.ownerIndex === 1 && read.foreign && read.copy && !read.blocked), 'copied second image is independently verified across the realm');
  const headerReads = h.reads.filter(read => read.encoding !== 'base64');
  assert.ok(headerReads.length > 0 && headerReads.every(read => read.encoding === 'hex' && read.length === 32));
  assert.ok(h.copies.every(copy => !h.files.has(copy.destPath)), 'transport releases every normalized copy');
  assert.ok(generated.every(path => !h.files.has(path)), 'successful and failed encoder outputs are removed');
  assert.ok(selected.every(file => h.files.has(file.path)), 'all selected originals remain intact');
  // retry() reuses the already-cropped job.file; it only re-encodes/uploads it.
  assert.deepEqual(crops, selected.map(file => file.path));
  assert.equal(generated.length, scenario === 'failed-retry' ? 4 : 3);
  await page.save(); assert.equal(page.data.error, '');
  const readback = await fetch(server.url + `/api/merchants/${server.merchantId}/company/home`, { headers: { Authorization: 'Bearer ' + server.token } });
  assert.equal(readback.status, 200); const saved = await readback.json();
  assert.deepEqual(saved.home.modules.hero.mediaIds, page.data.draft.mediaIds);
  for (const [index, id] of page.data.draft.mediaIds.entries()) {
    const upload = uploads[index], input = selected[upload.ownerIndex];
    const result = await fetch(server.url + server.path + '/' + id, { headers: { Authorization: 'Bearer ' + server.token } });
    assert.equal(result.status, 200); assert.equal(result.headers.get('content-type'), input.mime); assert.deepEqual(Buffer.from(await result.arrayBuffer()), input.bytes);
  }
  const reloaded = mountPage('pages/home/hero.js'); pages.push(reloaded); reloaded.active = true; reloaded.generation = 1;
  await reloaded.initialize({ merchantId: server.merchantId, sessionToken: server.token });
  assert.equal(reloaded.data.error, ''); assert.deepEqual(reloaded.data.draft.mediaIds, page.data.draft.mediaIds); assert.equal(reloaded.data.draft.name, '二进制边界隔离样例');
});
