import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { actualFileFormat } = require('../../src/miniprogram/lib/image-compress');
const JPEG = await readFile(new URL('../fixtures/v2/jpeg-72x72.jpg', import.meta.url));
const formats = [
  { name: 'jpeg', fixture: 'jpeg-72x72.jpg', kind: 'image', contentType: 'image/jpeg', extension: 'jpg' },
  { name: 'png', fixture: 'png-72x72.png', kind: 'image', contentType: 'image/png', extension: 'png' },
  { name: 'webp', fixture: 'webp-72x72.webp', kind: 'image', contentType: 'image/webp', extension: 'webp' },
  { name: 'mp4', fixture: 'video-72x72.mp4', kind: 'video', contentType: 'video/mp4', extension: 'mp4' },
  { name: 'mov', fixture: 'video-72x72.mov', kind: 'video', contentType: 'video/quicktime', extension: 'mov' },
];

function installRead(t, data) {
  const original = globalThis.wx, reads = [];
  globalThis.wx = { getFileSystemManager: () => ({ readFile(options) {
    reads.push(options);
    options.success({ data });
  } }) };
  t.after(() => { globalThis.wx = original; });
  return reads;
}

// Node vm creates a controlled realm boundary. It is not a native WeChat capture.
function foreignBuffer(bytes) {
  return vm.runInNewContext('Uint8Array.from(bytes).buffer', { bytes: [...bytes] });
}

function paddedView(bytes, foreign, dataView = false) {
  const offset = 7, padded = new Uint8Array(bytes.length + offset + 9);
  padded.fill(0x21); padded.set(bytes, offset);
  const buffer = foreign ? foreignBuffer(padded) : padded.buffer;
  if (foreign) return vm.runInNewContext(dataView ? 'new DataView(buffer, offset, length)' : 'new Uint8Array(buffer, offset, length)', { buffer, offset, length: bytes.length });
  return dataView ? new DataView(buffer, offset, bytes.length) : new Uint8Array(buffer, offset, bytes.length);
}

test('public actualFileFormat requests a 32-byte hex header and tolerates a foreign binary response', async t => {
  const data = foreignBuffer(JPEG.subarray(0, 32));
  assert.equal(data instanceof ArrayBuffer, false);
  const reads = installRead(t, data);
  assert.deepEqual(await actualFileFormat('/synthetic/header', 'image'), { type: 'jpeg', contentType: 'image/jpeg', extension: 'jpg' });
  assert.equal(reads.length, 1);
  assert.equal(reads[0].position, 0); assert.equal(reads[0].length, 32);
  assert.equal(reads[0].encoding, 'hex');
});

test('successive image and video reads accept hex data from foreign callback envelopes', async t => {
  const original = globalThis.wx;
  let nextHex, calls = 0;
  t.after(() => { globalThis.wx = original; });
  globalThis.wx = { getFileSystemManager: () => ({ readFile(options) {
    assert.equal(options.encoding, 'hex');
    assert.equal(options.position, 0); assert.equal(options.length, 32);
    calls++;
    options.success(vm.runInNewContext('({ data: hex })', { hex: nextHex }));
  } }) };
  for (const format of formats) {
    nextHex = (await readFile(new URL('../fixtures/v2/' + format.fixture, import.meta.url))).subarray(0, 32).toString('hex');
    assert.equal((await actualFileFormat('/synthetic/header', format.kind)).contentType, format.contentType);
  }
  assert.equal(calls, formats.length);
});

for (const format of formats) {
  const bytes = (await readFile(new URL('../fixtures/v2/' + format.fixture, import.meta.url))).subarray(0, 32);
  const representations = {
    'hex string': () => bytes.toString('hex'),
    'uppercase hex string': () => bytes.toString('hex').toUpperCase(),
    'local ArrayBuffer': () => Uint8Array.from(bytes).buffer,
    'foreign ArrayBuffer': () => foreignBuffer(bytes),
    'local Uint8Array offset': () => paddedView(bytes, false),
    'foreign Uint8Array offset': () => paddedView(bytes, true),
    'local DataView offset': () => paddedView(bytes, false, true),
    'foreign DataView offset': () => paddedView(bytes, true, true),
    'Buffer offset': () => Buffer.from([0, 0, ...bytes, 1, 1]).subarray(2, 2 + bytes.length),
  };
  for (const [representation, make] of Object.entries(representations)) test(`public ${format.name} header accepts ${representation} and preserves exact format`, async t => {
    installRead(t, make());
    assert.deepEqual(await actualFileFormat('/synthetic/header', format.kind), { type: format.name, contentType: format.contentType, extension: format.extension });
  });
}

for (const foreign of [false, true]) for (const dataView of [false, true]) test(`a ${foreign ? 'foreign' : 'local'} ${dataView ? 'DataView' : 'typed view'} cannot read a JPEG signature outside its own range`, async t => {
  const padded = Uint8Array.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0xff, 0xd8, 0xff]);
  const buffer = foreign ? foreignBuffer(padded) : padded.buffer;
  const data = foreign ? vm.runInNewContext(dataView ? 'new DataView(buffer, 3, 5)' : 'new Uint8Array(buffer, 3, 5)', { buffer })
    : dataView ? new DataView(buffer, 3, 5) : new Uint8Array(buffer, 3, 5);
  installRead(t, data);
  await assert.rejects(actualFileFormat('/synthetic/header', 'image'), /图片实际格式不支持/);
});

const invalidData = {
  undefined: () => undefined,
  null: () => null,
  string: () => '\xff\xd8\xff',
  'odd-length hex': () => 'ffd8fff',
  'non-hex suffix': () => 'ffd8ffzz',
  'oversize hex': () => 'ffd8ff' + '00'.repeat(30),
  'numeric array': () => [255, 216, 255],
  'array-like object': () => ({ 0: 255, 1: 216, 2: 255, length: 3, byteLength: 3 }),
  'forged ArrayBuffer tag': () => ({ [Symbol.toStringTag]: 'ArrayBuffer', byteLength: 32 }),
  'forged Uint8Array tag': () => ({ [Symbol.toStringTag]: 'Uint8Array', buffer: JPEG.buffer, byteOffset: JPEG.byteOffset, byteLength: 32 }),
  'forged ArrayBuffer prototype': () => Object.create(ArrayBuffer.prototype),
  'proxy around a real ArrayBuffer': () => new Proxy(Uint8Array.from(JPEG).buffer, {}),
  'proxy around a real Uint8Array': () => new Proxy(Uint8Array.from(JPEG), {}),
  'revoked proxy': () => { const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); return proxy; },
  'throwing tag getter': () => Object.defineProperty({}, Symbol.toStringTag, { get() { throw Error('synthetic tag read failure'); } }),
  'throwing byteLength getter': () => Object.defineProperty({}, 'byteLength', { get() { throw Error('synthetic length read failure'); } }),
  'detached ArrayBuffer': () => { const buffer = Uint8Array.from(JPEG).buffer; structuredClone(buffer, { transfer: [buffer] }); return buffer; },
  'detached Uint8Array': () => { const view = Uint8Array.from(JPEG); structuredClone(view.buffer, { transfer: [view.buffer] }); return view; },
  'detached DataView': () => { const view = new DataView(Uint8Array.from(JPEG).buffer); structuredClone(view.buffer, { transfer: [view.buffer] }); return view; },
  SharedArrayBuffer: () => { const buffer = new SharedArrayBuffer(32); new Uint8Array(buffer).set(JPEG.subarray(0, 32)); return buffer; },
};
for (const [name, make] of Object.entries(invalidData)) test(`public header safely rejects ${name}`, async t => {
  installRead(t, make());
  await assert.rejects(actualFileFormat('/synthetic/header', 'image'), error => error instanceof Error && !(error instanceof TypeError) && /文件实际格式无法读取|图片实际格式读取失败/.test(error.message));
});

for (const [name, bytes, kind] of [
  ['empty image', [], 'image'], ['short JPEG', [255, 216], 'image'], ['wrong image magic', Array(32).fill(0), 'image'],
  ['empty video', [], 'video'], ['short ftyp', [0, 0, 0, 16, 102, 116, 121, 112], 'video'], ['wrong video magic', Array(32).fill(0), 'video'],
]) test(`valid binary with ${name} remains rejected by magic checks`, async t => {
  installRead(t, foreignBuffer(bytes));
  await assert.rejects(actualFileFormat('/synthetic/header', kind), kind === 'image' ? /图片实际格式不支持/ : /视频格式不支持/);
});

test('a genuine three-byte JPEG header remains accepted without requiring 32 returned bytes', async t => {
  installRead(t, foreignBuffer([255, 216, 255]));
  assert.equal((await actualFileFormat('/synthetic/header', 'image')).contentType, 'image/jpeg');
});

test('untrusted diagnostic fields never leak input text or replace the application error', async t => {
  const originalWx = globalThis.wx, originalWarn = Object.getOwnPropertyDescriptor(console, 'warn');
  const warnings = [], sentinel = 'HEADER_PRIVATE_SENTINEL_path_token_bytes';
  t.after(() => { globalThis.wx = originalWx; Object.defineProperty(console, 'warn', originalWarn); });
  Object.defineProperty(console, 'warn', { configurable: true, writable: true, value: (...args) => warnings.push(args) });
  for (const data of [{ [Symbol.toStringTag]: sentinel, byteLength: 32 }, Object.defineProperty({}, Symbol.toStringTag, { get() { throw Error(sentinel); } })]) {
    globalThis.wx = { getFileSystemManager: () => ({ readFile: options => options.success({ data }) }) };
    await assert.rejects(actualFileFormat('/' + sentinel, 'image'), /文件实际格式无法读取|图片实际格式读取失败/);
  }
  globalThis.wx = { getFileSystemManager: () => ({ readFile: options => options.success(Object.defineProperty({}, 'data', { get() { throw Error(sentinel); } })) }) };
  await assert.rejects(actualFileFormat('/' + sentinel, 'image'), /文件实际格式无法读取|图片实际格式读取失败/);
  assert.equal(JSON.stringify(warnings).includes(sentinel), false);
  assert.ok(warnings.every(args => args.every(value => typeof value !== 'object' || value === null || Object.getPrototypeOf(value) === Object.prototype)), 'diagnostics must not include foreign or original input objects');
  for (const descriptor of [
    { configurable: true, writable: true, value() { throw Error(sentinel); } },
    { configurable: true, get() { throw Error(sentinel); } },
  ]) {
    Object.defineProperty(console, 'warn', descriptor);
    globalThis.wx = { getFileSystemManager: () => ({ readFile: options => options.success({ data: null }) }) };
    await assert.rejects(actualFileFormat('/' + sentinel, 'image'), /文件实际格式无法读取|图片实际格式读取失败/);
  }
});
