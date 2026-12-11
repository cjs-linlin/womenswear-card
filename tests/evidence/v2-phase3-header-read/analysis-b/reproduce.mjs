import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

// Analysis-only: no source/test changes, no browser, no HTTP, no native runtime.
const require = createRequire(import.meta.url);
const sourcePath = fileURLToPath(new URL('../../../../src/miniprogram/lib/image-compress.js', import.meta.url));
const { actualFileFormat, headerFormat } = require(sourcePath);
const { createMediaQueue } = require('../../../../src/miniprogram/lib/media-upload.js');
const { requestImageCrop } = require('../../../../src/miniprogram/lib/image-crop.js');
const fixture = name => readFileSync(new URL('../../../fixtures/v2/' + name, import.meta.url));
const jpeg = fixture('jpeg-72x72.jpg');
const first32 = Uint8Array.from(jpeg.subarray(0, 32));
const foreignArrayBuffer = bytes => vm.runInNewContext('Uint8Array.from(bytes).buffer', { bytes: Array.from(bytes) });
const localArrayBuffer = bytes => Uint8Array.from(bytes).buffer;
const exactError = '文件实际格式无法读取，请重新选择。';
const records = { scope: 'Local Node vm and application callbacks only; NOT a WeChat/native root-cause reproduction', sourceSha256: createHash('sha256').update(readFileSync(sourcePath)).digest('hex'), direct: [], portable: [], queues: [] };

function describe(data) {
  return { typeof: typeof data, tag: Object.prototype.toString.call(data), instanceofArrayBuffer: data instanceof ArrayBuffer, isView: ArrayBuffer.isView(data), byteLength: data?.byteLength ?? null };
}

const forms = [
  ['local ArrayBuffer', localArrayBuffer(first32), true],
  ['foreign ArrayBuffer', foreignArrayBuffer(first32), false],
  ['local Uint8Array', Uint8Array.from(first32), true],
  ['foreign Uint8Array', vm.runInNewContext('Uint8Array.from(bytes)', { bytes: Array.from(first32) }), true],
  ['local Buffer', Buffer.from(first32), true],
  ['undefined data', undefined, false],
  ['base64 string', Buffer.from(first32).toString('base64'), false],
  ['plain numeric array', Array.from(first32), false],
  ['JSON serialized Buffer', { type: 'Buffer', data: Array.from(first32) }, false],
];
for (const [name, data, succeeds] of forms) {
  globalThis.wx = { getFileSystemManager: () => ({ readFile(options) { queueMicrotask(() => options.success({ data })); } }) };
  let value, error;
  try { value = await actualFileFormat('/synthetic/processed.jpg', 'image'); } catch (e) { error = e.message; }
  if (succeeds) assert.equal(value.contentType, 'image/jpeg', name); else assert.equal(error, exactError, name);
  records.direct.push({ name, ...describe(data), value, error });
}

for (const [name, invoke, expected] of [
  ['readFile fail', options => options.fail({ errMsg: 'synthetic failure' }), '图片实际格式读取失败，请重新选择。'],
  ['readFile throws', () => { throw Error('synthetic throw'); }, '图片实际格式读取失败，请重新选择。'],
  ['empty real ArrayBuffer', options => options.success({ data: new ArrayBuffer(0) }), '图片实际格式不支持，请选择 JPG、PNG 或 WebP 图片。'],
  ['wrong magic real ArrayBuffer', options => options.success({ data: new Uint8Array(32).buffer }), '图片实际格式不支持，请选择 JPG、PNG 或 WebP 图片。'],
]) {
  globalThis.wx = { getFileSystemManager: () => ({ readFile: invoke }) };
  await assert.rejects(actualFileFormat('/synthetic/processed.jpg', 'image'), e => e.message === expected);
  records.direct.push({ name, error: expected });
}

// Minimal proposal proof only. Intrinsic byteLength getter validates the actual
// ArrayBuffer internal slot across realms, instead of trusting toStringTag.
function portableBytes(data) {
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  try {
    Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get.call(data);
    return new Uint8Array(data);
  } catch { return null; }
}
for (const [name, file, kind, mime] of [
  ['JPEG', 'jpeg-72x72.jpg', 'image', 'image/jpeg'],
  ['PNG', 'png-72x72.png', 'image', 'image/png'],
  ['WebP', 'webp-72x72.webp', 'image', 'image/webp'],
  ['MP4', 'video-72x72.mp4', 'video', 'video/mp4'],
  ['MOV', 'video-72x72.mov', 'video', 'video/quicktime'],
]) {
  const data = foreignArrayBuffer(fixture(file).subarray(0, 32));
  const result = headerFormat(portableBytes(data), kind);
  assert.equal(result.contentType, mime);
  records.portable.push({ name, ...describe(data), result });
}
for (const data of [undefined, null, [], 'binary string', { byteLength: 32, 0: 255 }, { [Symbol.toStringTag]: 'ArrayBuffer', byteLength: 32 }]) assert.equal(portableBytes(data), null);
const viewStorage = Uint8Array.from([0, 0, ...first32, 0, 0]);
assert.equal(headerFormat(portableBytes(viewStorage.subarray(2, 34))).contentType, 'image/jpeg');
assert.equal(portableBytes(viewStorage.subarray(2, 34)).byteLength, 32);

async function queueScenario(name, foreignJob, retry = false) {
  let pick = 0, crop = 0, encode = 0, uploads = 0, foreignEnabled = true;
  const fileBytes = new Map([['/synthetic/source-1.jpg', jpeg], ['/synthetic/source-2.jpg', jpeg]]);
  const events = [], assets = [], errors = [], headers = [], removed = [];
  let latest;
  globalThis.getCurrentPages = () => [];
  globalThis.wx = {
    getDeviceInfo: () => ({ platform: 'devtools' }),
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    chooseMedia(options) { options.success({ tempFiles: [{ tempFilePath: '/synthetic/source-' + (++pick) + '.jpg' }] }); },
    navigateTo(options) {
      options.success({ eventChannel: { emit(event, payload) {
        assert.equal(event, 'cropSource');
        const cropped = '/synthetic/crop-' + (++crop) + '.jpg';
        fileBytes.set(cropped, Buffer.from(fileBytes.get(payload.src)));
        queueMicrotask(() => options.events.imageCropped({ tempFilePath: cropped, size: jpeg.length }));
      } } });
    },
    getImageInfo(options) { assert.ok(fileBytes.has(options.src)); options.success({ width: 72, height: 72, type: 'jpeg' }); },
    getFileInfo(options) { assert.ok(fileBytes.has(options.filePath)); options.success({ size: fileBytes.get(options.filePath).length }); },
    compressImage(options) {
      const output = '/synthetic/compressed-' + (++encode) + '.jpg';
      fileBytes.set(output, Buffer.from(fileBytes.get(options.src)));
      options.success({ tempFilePath: output });
    },
    getFileSystemManager: () => ({
      readFile(options) {
        assert.equal(options.encoding, undefined); assert.equal(options.position, 0); assert.equal(options.length, 32);
        const bytes = fileBytes.get(options.filePath).subarray(0, 32);
        const useForeign = foreignEnabled && encode === foreignJob;
        const data = useForeign ? foreignArrayBuffer(bytes) : localArrayBuffer(bytes);
        headers.push({ path: options.filePath, ...describe(data) });
        queueMicrotask(() => options.success({ data }));
      },
      unlink(options) { removed.push(options.filePath); fileBytes.delete(options.filePath); },
    }),
    uploadFile(options) {
      assert.ok(fileBytes.has(options.filePath));
      // No network occurs; only the application transport callback is exercised.
      options.success({ statusCode: 201, data: JSON.stringify({ id: 'synthetic-asset-' + (++uploads), kind: 'image' }) });
      return { onProgressUpdate() {}, abort() {} };
    },
  };
  const queue = createMediaQueue({ merchantId: 'synthetic-owner', token: 'synthetic-token',
    prepareFile: (file, kind, control) => requestImageCrop(file, control, { ratio: 3 / 4, title: '调整展示区域' }),
    onChange(state) { latest = state; events.push({ choosing: state.choosing, uploading: state.uploading, jobs: state.jobs.map(j => ({ state: j.state, error: j.error })) }); },
    onUploaded(asset) { assets.push(asset.id); }, onError(error) { errors.push(error.message); },
  });
  await queue.choose('image', 1);
  await queue.choose('image', 1);
  if (foreignJob === 0) { assert.equal(assets.length, 2); assert.deepEqual(errors, []); }
  else { assert.equal(assets.length, 1); assert.deepEqual(errors, [exactError]); assert.equal(latest.jobs[0].state, 'failed'); }
  if (retry) { foreignEnabled = false; await queue.retry(latest.jobs[0].id); assert.equal(assets.length, 2); assert.equal(latest.jobs.length, 0); }
  records.queues.push({ name, foreignJob, cropCalls: crop, compressCalls: encode, uploadCalls: uploads, assets, errors, headers, final: latest, removed, events });
  queue.dispose();
}
await queueScenario('two identical JPEGs, both local ArrayBuffer', 0);
await queueScenario('second header is foreign ArrayBuffer; exact screenshot error; retry local succeeds', 2, true);
await queueScenario('first header foreign ArrayBuffer; proves failure is representation-dependent, not second-job-dependent', 1);

assert.equal(createHash('sha256').update(readFileSync(sourcePath)).digest('hex'), records.sourceSha256);
writeFileSync(new URL('reproduction-results.json', import.meta.url), JSON.stringify(records, null, 2) + '\n');
console.log(JSON.stringify({ directCases: records.direct.length, portableFormatCases: records.portable.length, queueCases: records.queues.length, exactErrorReproduced: true, sourceSha256: records.sourceSha256, nativeRootCauseProven: false }, null, 2));
