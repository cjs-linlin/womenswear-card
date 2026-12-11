// Read-only application investigation. All generated files stay beside this script.
// This exercises the original application modules; the native platform is simulated.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, copyFileSync, mkdirSync, statSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const evidenceRoot = dirname(fileURLToPath(import.meta.url));
const project = resolve(evidenceRoot, '../../../..');
const { actualFileFormat, headerFormat } = require(join(project, 'src/miniprogram/lib/image-compress.js'));
const { createMediaQueue } = require(join(project, 'src/miniprogram/lib/media-upload.js'));
const jpeg = readFileSync(join(project, 'tests/fixtures/v2/jpeg-72x72.jpg'));
const header = Uint8Array.from(jpeg.subarray(0, 32));
const foreignContext = vm.createContext({ numbers: Array.from(header) });
const foreignBuffer = () => vm.runInContext('Uint8Array.from(numbers).buffer', foreignContext);
const foreignView = () => vm.runInContext('Uint8Array.from(numbers)', foreignContext);
const brandLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;
function inspect(value) {
  let brandedArrayBufferLength = null;
  try { brandedArrayBufferLength = brandLength.call(value); } catch {}
  return { type: typeof value, tag: Object.prototype.toString.call(value),
    instanceofLocalArrayBuffer: value instanceof ArrayBuffer, isView: ArrayBuffer.isView(value),
    brandedArrayBufferLength };
}
const before = new Map([
  'src/miniprogram/lib/image-compress.js', 'src/miniprogram/lib/media-upload.js',
  'src/miniprogram/pages/home/editor.js', 'src/miniprogram/pages/media/crop.js',
  'tests/miniprogram/upload-format.test.mjs', 'tests/miniprogram/scene-harness.mjs',
].map(path => [path, createHash('sha256').update(readFileSync(join(project, path))).digest('hex')]));
const report = { platform: process.version, scope: 'Node isolation only; not native WeChat evidence',
  sourceHashes: Object.fromEntries(before), headerByteLength: header.length, matrix: [] };
const samples = [
  ['same-realm ArrayBuffer', () => ({ data: header.slice().buffer })],
  ['same-realm Uint8Array', () => ({ data: header.slice() })],
  ['same-realm Buffer', () => ({ data: Buffer.from(header) })],
  ['foreign-realm ArrayBuffer', () => ({ data: foreignBuffer() })],
  ['foreign-realm Uint8Array', () => ({ data: foreignView() })],
  ['same-realm DataView with offset', () => { const bytes = new Uint8Array(40); bytes.set(header, 4); return { data: new DataView(bytes.buffer, 4, 32) }; }],
  ['binary string (undocumented for unencoded read)', () => ({ data: String.fromCharCode(...header) })],
  ['base64 string (undocumented for unencoded read)', () => ({ data: Buffer.from(header).toString('base64') })],
  ['plain array (not supported native contract)', () => ({ data: Array.from(header) })],
  ['missing data', () => ({})],
  ['raw ArrayBuffer without envelope', () => header.slice().buffer],
];
for (const [name, make] of samples) {
  const result = make();
  globalThis.wx = { getFileSystemManager: () => ({ readFile: options => options.success(result) }) };
  let outcome;
  try { outcome = { format: (await actualFileFormat('/synthetic/valid.jpg', 'image')).contentType }; }
  catch (error) { outcome = { error: error.message }; }
  report.matrix.push({ name, ...inspect(result.data), ...outcome });
}
globalThis.wx = { getFileSystemManager: () => ({ readFile: options => options.fail({ errMsg: 'synthetic native failure' }) }) };
try { await actualFileFormat('/synthetic/valid.jpg', 'image'); assert.fail(); }
catch (error) { report.nativeFailControl = error.message; }
globalThis.wx = { getFileSystemManager: () => ({ readFile: options => options.success({ data: new ArrayBuffer(0) }) }) };
try { await actualFileFormat('/synthetic/empty.jpg', 'image'); assert.fail(); }
catch (error) { report.emptyHeaderControl = error.message; }

// A safe candidate conversion, evaluated only inside this investigation script.
// The intrinsic getter checks the internal ArrayBuffer brand across realms;
// unlike toString or byteLength duck typing, a plain object cannot imitate it.
function candidateBytes(data) {
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  try { brandLength.call(data); return new Uint8Array(data); } catch { return null; }
}
const foreign = foreignBuffer();
assert.equal(foreign instanceof ArrayBuffer, false);
assert.equal(ArrayBuffer.isView(foreign), false);
assert.deepEqual(Array.from(new Uint8Array(foreign)), Array.from(header));
assert.equal(headerFormat(candidateBytes(foreign)).contentType, 'image/jpeg');
assert.equal(candidateBytes({ byteLength: 32, [Symbol.toStringTag]: 'ArrayBuffer' }), null);
report.candidateConversion = { foreignBufferFormat: headerFormat(candidateBytes(foreign)).contentType,
  spoofedObjectRejected: candidateBytes({ byteLength: 32, [Symbol.toStringTag]: 'ArrayBuffer' }) === null };

const runRoot = join(evidenceRoot, 'local-files');
mkdirSync(runRoot, { recursive: true });
const inputs = [join(runRoot, 'first-input.jpg'), join(runRoot, 'second-input.jpg')];
inputs.forEach(path => writeFileSync(path, jpeg));
let compressionCount = 0, readCount = 0, failSecond = true, state;
const reads = [], transports = [], uploaded = [], errors = [], removed = [], crops = [];
const within = path => { const rel = relative(runRoot, resolve(path)); assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel)); };
const manager = {
  readFile(options) {
    assert.equal(options.encoding, undefined); assert.equal(options.position, 0); assert.equal(options.length, 32);
    const actualHeader = Uint8Array.from(readFileSync(options.filePath).subarray(options.position, options.position + options.length));
    readCount++;
    const foreignType = failSecond && /second-input/.test(options.filePath);
    const data = foreignType ? vm.runInNewContext('Uint8Array.from(numbers).buffer', { numbers: Array.from(actualHeader) }) : actualHeader.buffer;
    reads.push({ read: readCount, path: relative(runRoot, options.filePath), ...inspect(data) });
    queueMicrotask(() => options.success({ data }));
  },
  unlink(options) { within(options.filePath); if (existsSync(options.filePath)) unlinkSync(options.filePath); removed.push(relative(runRoot, options.filePath)); options.success?.({}); },
};
globalThis.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getDeviceInfo: () => ({ platform: 'devtools' }),
  chooseMedia: options => options.success({ tempFiles: inputs.map(tempFilePath => ({ tempFilePath })) }),
  getImageInfo: options => options.success({ width: 72, height: 72, type: 'jpeg' }),
  getFileInfo: options => options.success({ size: statSync(options.filePath).size }),
  compressImage(options) {
    const tempFilePath = options.src.replace(/\.jpg$/, '-compressed-' + (++compressionCount) + '.jpg');
    within(tempFilePath); copyFileSync(options.src, tempFilePath); queueMicrotask(() => options.success({ tempFilePath }));
  },
  getFileSystemManager: () => manager,
  uploadFile(options) {
    transports.push({ path: relative(runRoot, options.filePath), formData: options.formData });
    assert.equal(headerFormat(Uint8Array.from(readFileSync(options.filePath).subarray(0, 32))).contentType, 'image/jpeg');
    queueMicrotask(() => options.success({ statusCode: 201, data: { id: 'synthetic-asset-' + transports.length, kind: 'image' } }));
    return { onProgressUpdate() {}, abort() {} };
  },
};
const queue = createMediaQueue({ merchantId: 'synthetic-merchant', token: 'synthetic-token',
  onChange: value => { state = value; }, onUploaded: value => uploaded.push(value), onError: error => errors.push(error.message),
  async prepareFile(file) {
    const tempFilePath = file.tempFilePath.replace(/\.jpg$/, '-cropped.jpg');
    within(tempFilePath); copyFileSync(file.tempFilePath, tempFilePath); crops.push(relative(runRoot, tempFilePath));
    return { ...file, tempFilePath };
  },
});
await queue.choose('image', 2);
assert.equal(uploaded.length, 1);
assert.equal(state.jobs.length, 1);
assert.equal(state.jobs[0].state, 'failed');
assert.equal(state.jobs[0].error, '文件实际格式无法读取，请重新选择。');
assert.equal(transports.length, 1);
assert.equal(state.uploading, false);
report.queueBeforeRetry = { uploadedCount: uploaded.length, transportCount: transports.length,
  state: { ...state, jobs: state.jobs.map(job => ({ ...job, src: relative(runRoot, job.src) })) } };
failSecond = false;
await queue.retry(state.jobs[0].id);
assert.equal(uploaded.length, 2); assert.deepEqual(state.jobs, []);
assert.equal(transports.length, 2); assert.equal(errors.length, 1);
assert.ok(inputs.every(path => existsSync(path)));
report.queueAfterRetry = { uploadedCount: uploaded.length, transportCount: transports.length, state, errors,
  reads, crops, removed, originalFilesPreserved: inputs.every(path => existsSync(path)) };
queue.dispose();
for (const [path, hash] of before) assert.equal(createHash('sha256').update(readFileSync(join(project, path))).digest('hex'), hash);
report.formalFilesUnchanged = true;
writeFileSync(join(evidenceRoot, 'results.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ matrix: report.matrix, nativeFailControl: report.nativeFailControl,
  emptyHeaderControl: report.emptyHeaderControl, candidateConversion: report.candidateConversion,
  queueBeforeRetry: report.queueBeforeRetry, queueAfterRetry: { uploadedCount: uploaded.length,
    transportCount: transports.length, jobs: state.jobs.length }, formalFilesUnchanged: true }, null, 2));
delete globalThis.wx;
