// Independent arbitration evidence only. Does not change business/test source.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const projectFile = path => new URL('../../../' + path, import.meta.url);
const source = projectFile('src/miniprogram/lib/image-compress.js');
const hash = url => createHash('sha256').update(readFileSync(url)).digest('hex');
const sourceBefore = hash(source);
const { actualFileFormat, headerFormat } = require(fileURLToPath(source));
const intrinsicByteLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;
function bytesOnly(value) {
  try {
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    intrinsicByteLength.call(value);
    return new Uint8Array(value);
  } catch { return null; }
}
const foreignBuffer = bytes => vm.runInNewContext('Uint8Array.from(bytes).buffer', { bytes: [...bytes] });
const jpegHeader = Uint8Array.from(readFileSync(projectFile('tests/fixtures/v2/jpeg-72x72.jpg')).subarray(0, 32));
const records = { scope: 'Node vm only; no native WeChat, network, source or formal test mutation', node: process.version, sourceSha256: sourceBefore, direct: [], candidate: [], rejected: [] };
const exactError = '文件实际格式无法读取，请重新选择。';
for (const [label, data, expected] of [
  ['local AB', jpegHeader.slice().buffer, 'image/jpeg'],
  ['foreign AB', foreignBuffer(jpegHeader), exactError],
]) {
  globalThis.wx = { getFileSystemManager: () => ({ readFile(options) {
    assert.equal(options.encoding, undefined);
    assert.equal(options.position, 0);
    assert.equal(options.length, 32);
    options.success({ data });
  } }) };
  let outcome;
  try { outcome = (await actualFileFormat('/synthetic/processed.jpg', 'image')).contentType; }
  catch (error) { outcome = error.message; }
  assert.equal(outcome, expected);
  records.direct.push({ label, outcome });
}
delete globalThis.wx;
for (const [file, kind, expected] of [
  ['jpeg-72x72.jpg', 'image', 'image/jpeg'], ['png-72x72.png', 'image', 'image/png'],
  ['webp-72x72.webp', 'image', 'image/webp'], ['video-72x72.mp4', 'video', 'video/mp4'],
  ['video-72x72.mov', 'video', 'video/quicktime'],
]) {
  const head = Uint8Array.from(readFileSync(projectFile('tests/fixtures/v2/' + file)).subarray(0, 32));
  const foreign = foreignBuffer(head);
  assert.equal(foreign instanceof ArrayBuffer, false);
  const bytes = bytesOnly(foreign);
  assert.deepEqual([...bytes], [...head]);
  assert.equal(headerFormat(bytes, kind).contentType, expected);
  records.candidate.push({ label: 'foreign AB ' + expected, byteLength: bytes.byteLength, outcome: expected });
}
const storage = new Uint8Array(40);
storage.set(jpegHeader, 4);
const foreignStorage = { bytes: [...storage] };
for (const [label, view] of [
  ['local Uint8Array offset', new Uint8Array(storage.buffer, 4, 32)],
  ['local DataView offset', new DataView(storage.buffer, 4, 32)],
  ['foreign Uint8Array offset', vm.runInNewContext('new Uint8Array(Uint8Array.from(bytes).buffer,4,32)', foreignStorage)],
  ['foreign DataView offset', vm.runInNewContext('new DataView(Uint8Array.from(bytes).buffer,4,32)', foreignStorage)],
  ['Node Buffer', Buffer.from(jpegHeader)],
]) {
  const bytes = bytesOnly(view);
  assert.equal(bytes.byteLength, 32);
  assert.deepEqual([...bytes], [...jpegHeader]);
  assert.equal(headerFormat(bytes).contentType, 'image/jpeg');
  records.candidate.push({ label, byteLength: bytes.byteLength, outcome: 'image/jpeg' });
}
const revoked = Proxy.revocable({}, {}); revoked.revoke();
const detachedAB = new ArrayBuffer(32);
const detachedView = new DataView(detachedAB);
structuredClone(detachedAB, { transfer: [detachedAB] });
for (const [label, data] of [
  ['undefined', undefined], ['null', null], ['hex string', Buffer.from(jpegHeader).toString('hex')],
  ['base64 string', Buffer.from(jpegHeader).toString('base64')], ['numeric array', [...jpegHeader]],
  ['tag spoof', { [Symbol.toStringTag]: 'ArrayBuffer', byteLength: 32 }],
  ['prototype spoof', Object.create(ArrayBuffer.prototype)], ['proxy of AB', new Proxy(new ArrayBuffer(32), {})],
  ['revoked proxy', revoked.proxy], ['detached AB', detachedAB], ['detached DataView', detachedView],
]) {
  assert.equal(bytesOnly(data), null, label);
  records.rejected.push(label);
}
assert.equal(bytesOnly(new ArrayBuffer(0)).byteLength, 0);
assert.throws(() => headerFormat(bytesOnly(new ArrayBuffer(0))), /图片实际格式不支持/);
assert.throws(() => headerFormat(bytesOnly(new Uint8Array(32).buffer)), /图片实际格式不支持/);
assert.equal(hash(source), sourceBefore);
records.emptyAndWrongMagicStillRejected = true;
records.formalSourceUnchanged = true;
records.acceptanceSourceSha256 = hash(projectFile('.tmp/v2-phase3/acceptance/miniprogram/lib/image-compress.js'));
writeFileSync(new URL('arbiter-results.json', import.meta.url), JSON.stringify(records, null, 2) + '\n');
console.log(JSON.stringify(records, null, 2));
