import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { getEventListeners, once } from 'node:events';
import { inspect } from 'node:util';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { createCloudbasePgClient } from '../../src/server/storage/cloudbase-pg/client.mjs';
import { parseCloudbasePgConfig } from '../../src/server/storage/cloudbase-pg/config.mjs';
import { RPC_DESCRIPTORS, createRpcRegistry } from '../../src/server/storage/cloudbase-pg/rpc-registry.mjs';
import { MerchantStoreError, StorageConfigurationError } from '../../src/server/storage/errors.mjs';

const ENV_ID = 'ethnic-takin-d0ggi8k3n6caca438';
const BASE_URL = `https://${ENV_ID}.api.tcloudbasegateway.com`;
const SECRET = 'SYNTHETIC-SECRET-DO-NOT-ECHO';
const UUID = '774e1234-ecb8-4eda-9876-1234567890ab';
const token = (payload = { role: 'service_role' }) => [Buffer.from('{}'), Buffer.from(JSON.stringify(payload)), Buffer.from('synthetic-signature')].map(value => value.toString('base64url')).join('.');
const environment = (overrides = {}) => ({ CARD_CLOUDBASE_ENV_ID: ENV_ID, CARD_CLOUDBASE_REGION: 'ap-shanghai', CARD_CLOUDBASE_BASE_URL: BASE_URL, CLOUDBASE_APIKEY: token(), ...overrides });
const descriptor = (overrides = {}) => ({ name: 'synthetic_read', effect: 'read', retry: 'none', maxResponseBytes: 2048,
  allow204: false, allowNull: false, allowArray: false, allowScalar: false,
  validateResult: value => value?.ok === true, ...overrides });
const client = (fetchImpl, overrides = {}) => createCloudbasePgClient({ environment: environment(), fetchImpl, rpcDescriptors: [descriptor()], ...overrides });
const json = (value, status = 200, headers = {}) => Response.json(value, { status, headers });
const backendError = (reason) => error => error instanceof StorageConfigurationError && error.code === 'storage_backend_unavailable'
  && error.status === 503 && error.message === '所选存储后端暂不可用。' && (!reason || error.reason === reason);
const configurationError = error => error instanceof StorageConfigurationError && error.code === 'storage_configuration_error' && error.status === 503;
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const turn = () => new Promise(setImmediate);

async function caught(operation) {
  try { await operation(); } catch (error) { return error; }
  assert.fail('expected a controlled rejection');
}

function assertSecretAbsent(error) {
  for (const rendered of [String(error), JSON.stringify(error), inspect(error, { showHidden: true }), error.stack]) assert.equal(rendered.includes(SECRET), false);
  assert.equal(error.cause, undefined);
}

test('configuration has no requests or side effects and accepts a synthetic server JWT', () => {
  let requests = 0;
  const source = environment();
  const parsed = parseCloudbasePgConfig(source);
  assert.deepEqual(parsed, { envId: ENV_ID, region: 'ap-shanghai', baseUrl: BASE_URL, apiKey: source.CLOUDBASE_APIKEY });
  assert.ok(Object.isFrozen(parsed));
  createCloudbasePgClient({ environment: source, fetchImpl: () => { requests += 1; } });
  assert.equal(requests, 0);
  assert.ok(Object.isFrozen(RPC_DESCRIPTORS));
  assert.deepEqual(RPC_DESCRIPTORS, []);
});

test('invalid construction options and throwing getters produce the existing safe configuration error', () => {
  for (const options of [null, [], 'bad', { get environment() { throw new Error(SECRET); } }]) {
    const error = (() => { try { createCloudbasePgClient(options); } catch (value) { return value; } })();
    assert.ok(configurationError(error)); assertSecretAbsent(error);
  }
  assert.throws(() => parseCloudbasePgConfig(environment(), null), configurationError);
  assert.throws(() => parseCloudbasePgConfig({ get CARD_CLOUDBASE_ENV_ID() { throw new Error(SECRET); } }), configurationError);
});

test('target URL, region and environment values are exact without trimming or URL normalization', () => {
  const invalidUrls = [BASE_URL + '/', BASE_URL + ':443', BASE_URL + '/rpc', BASE_URL + '?x=1', BASE_URL + '#x',
    BASE_URL.replace('https:', 'http:'), BASE_URL.replace('https://', 'https://user:pass@'), BASE_URL + '.evil.example',
    ' ' + BASE_URL, BASE_URL + '\n', BASE_URL.replace('ethnic', 'ETHNIC')];
  let requests = 0;
  for (const value of invalidUrls) assert.throws(() => client(() => { requests += 1; }, { environment: environment({ CARD_CLOUDBASE_BASE_URL: value }) }), configurationError);
  for (const overrides of [{ CARD_CLOUDBASE_ENV_ID: ENV_ID + 'x' }, { CARD_CLOUDBASE_REGION: 'ap-beijing' }, { CARD_CLOUDBASE_ENV_ID: undefined }]) {
    assert.throws(() => client(() => { requests += 1; }, { environment: environment(overrides) }), configurationError);
  }
  assert.equal(requests, 0);
});

test('Key validation rejects bad JWT syntax, payload, role, expiry and excess bytes without echoing', () => {
  const invalidKeys = [undefined, '', 5, SECRET, token() + '\n', ' ' + token(), token({ role: 'anon' }), token({ role: 'authenticated' }),
    token({}), token(null), token([]), 'e30.e30.', 'a.a.a', token({ role: 'service_role', exp: 1 }),
    token({ role: 'service_role', exp: '9000000000' }), token({ role: 'service_role', exp: 1.5 }),
    token({ role: 'service_role', exp: 9007199254740992 }), token() + '.extra', 'x'.repeat(8193),
    'e30.' + Buffer.from('{bad:' + SECRET + '}').toString('base64url') + '.e30',
    'e30.' + Buffer.from([0xff]).toString('base64url') + '.e30'];
  for (const key of invalidKeys) {
    const error = (() => { try { parseCloudbasePgConfig(environment({ CLOUDBASE_APIKEY: key })); } catch (value) { return value; } })();
    assert.ok(configurationError(error));
    assertSecretAbsent(error);
  }
  assert.throws(() => parseCloudbasePgConfig(environment({ CLOUDBASE_APIKEY: token({ role: 'service_role', exp: 100 }) }), { now: () => 100000 }), configurationError);
  assert.equal(parseCloudbasePgConfig(environment({ CLOUDBASE_APIKEY: token({ role: 'service_role', exp: 101 }) }), { now: () => 100000 }).apiKey.includes('.'), true);
});

test('registry validates trusted descriptors and copies/freeze-protects every callable capability', async () => {
  const source = descriptor();
  const registry = createRpcRegistry([source]);
  assert.ok(Object.isFrozen(registry));
  assert.ok(Object.isFrozen(registry.synthetic_read));
  source.retry = 'safe-read';
  assert.equal(registry.synthetic_read.retry, 'none');
  for (const override of [{ name: '../x' }, { name: 'x.y' }, { name: 'X' }, { name: 'a'.repeat(64) }, { retry: 'idempotent-write' },
    { effect: 'write', retry: 'safe-read' }, { maxResponseBytes: 0 }, { maxResponseBytes: Infinity }, { validateResult: undefined }, { allow204: undefined }]) {
    assert.throws(() => createRpcRegistry([descriptor(override)]), configurationError);
  }
  assert.throws(() => createRpcRegistry([source, source]), configurationError);
  let count = 0;
  const instance = client(() => { count += 1; });
  for (const name of ['../x', '%2f', 'x.y', 'synthetic_read;drop', 'unregistered', 'Synthetic_read', 'a'.repeat(64)]) {
    await assert.rejects(instance.rpc(name, {}), configurationError);
  }
  const production = createCloudbasePgClient({ environment: environment(), fetchImpl: () => { count += 1; } });
  await assert.rejects(production.rpc('synthetic_read', {}), configurationError);
  assert.equal(count, 0);
});

test('RPC fixes method, URL, credentials, redirect policy and a single serialized JSON body', async () => {
  const calls = [];
  const args = { text: '中文😀\n', number: 1.25, nested: { enabled: true, absent: null }, array: [1, false] };
  const instance = client(async (...values) => { calls.push(values); return json({ ok: true, value: '已接收' }); });
  assert.deepEqual(await instance.rpc('synthetic_read', args), { ok: true, value: '已接收' });
  assert.equal(calls.length, 1);
  const [url, options] = calls[0];
  assert.equal(url, BASE_URL + '/v1/rdb/rest/rpc/synthetic_read');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.deepEqual(options.headers, { Authorization: 'Bearer ' + environment().CLOUDBASE_APIKEY, 'Content-Type': 'application/json', Accept: 'application/json' });
  assert.equal(options.body, JSON.stringify(args));
  assert.ok(options.signal instanceof AbortSignal);
  await assert.rejects(instance.rpc('synthetic_read', {}, { headers: { Authorization: SECRET } }), configurationError);
});

test('arguments reject values that JSON would lose, invoke, coerce, or ambiguously serialize before fetch', async () => {
  let count = 0;
  let getterCalls = 0;
  const circular = {}; circular.self = circular;
  const accessor = { get property() { getterCalls += 1; throw new Error(SECRET); } };
  const hidden = {}; Object.defineProperty(hidden, 'hidden', { value: 1 });
  const symbolKey = { [Symbol('private')]: 1 };
  const customArray = [1]; customArray.extra = 2;
  class CustomArray extends Array { toJSON() { throw new Error(SECRET); } }
  const instance = client(() => { count += 1; });
  const invalid = [null, [], undefined, 'text', circular, { value: undefined }, { value: 1n }, { value: () => SECRET }, { value: Symbol('x') },
    { value: NaN }, { value: Infinity }, { value: 9007199254740992 }, { value: new Date() }, { value: new Map() },
    { value: new Uint8Array([1]) }, { value: [, 1] }, accessor, hidden, symbolKey, { value: customArray }, { value: new CustomArray(1) }, { toJSON: () => ({ ok: true }) }];
  for (const args of invalid) assert.ok(configurationError(await caught(() => instance.rpc('synthetic_read', args))));
  assert.equal(count, 0);
  assert.equal(getterCalls, 0);
  const plain = Object.assign(Object.create(null), { safe: 'value' });
  assert.deepEqual(await client(async () => json({ ok: true })).rpc('synthetic_read', plain), { ok: true });
});

test('response shape flags and result validator control null, arrays, scalars and 204 explicitly', async () => {
  for (const [value, flag] of [[null, 'allowNull'], [[1, 2], 'allowArray'], [7, 'allowScalar']]) {
    await assert.rejects(client(async () => json(value)).rpc('synthetic_read', {}), backendError('protocol'));
    const accepted = client(async () => json(value), { rpcDescriptors: [descriptor({ [flag]: true, validateResult: () => true })] });
    assert.deepEqual(await accepted.rpc('synthetic_read', {}), value);
  }
  await assert.rejects(client(async () => new Response(null, { status: 204 })).rpc('synthetic_read', {}), backendError('protocol'));
  const empty = client(async () => new Response(null, { status: 204 }), { rpcDescriptors: [descriptor({ allow204: true, validateResult: value => value === undefined })] });
  assert.equal(await empty.rpc('synthetic_read', {}), undefined);
  for (const validateResult of [() => false, () => 'truthy', () => { throw new Error(SECRET); }]) {
    const error = await caught(() => client(async () => json({ ok: true }), { rpcDescriptors: [descriptor({ validateResult })] }).rpc('synthetic_read', {}));
    assert.ok(backendError('protocol')(error)); assertSecretAbsent(error);
  }
});

test('empty, malformed, unsafe numeric, partial and unknown content responses are protocol failures', async () => {
  const responses = [
    () => new Response('', { headers: { 'content-type': 'application/json' } }),
    () => new Response('{bad:' + SECRET, { headers: { 'content-type': 'application/json' } }),
    () => new Response('{"ok":true,"large":9007199254740992}', { headers: { 'content-type': 'application/json' } }),
    () => new Response('{"ok":true,"large":1e999}', { headers: { 'content-type': 'application/json' } }),
    () => new Response('{"ok":true}', { status: 206, headers: { 'content-type': 'application/json' } }),
    () => new Response('{"ok":true}', { headers: { 'content-type': 'text/plain' } }),
    () => new Response(new Uint8Array([0xff]), { headers: { 'content-type': 'application/json' } }),
    () => json({ wrong: true }),
  ];
  for (const response of responses) {
    let count = 0;
    const error = await caught(() => client(async () => { count += 1; return response(); }, { rpcDescriptors: [descriptor({ retry: 'safe-read' })] }).rpc('synthetic_read', {}));
    assert.ok(backendError('protocol')(error)); assertSecretAbsent(error); assert.equal(count, 1);
  }
});

test('write and retry:none attempts never repeat on network, rate limit, or service failure', async () => {
  for (const overrides of [{ effect: 'write', retry: 'none' }, { effect: 'read', retry: 'none' }]) {
    for (const behavior of [() => { throw new Error(SECRET); }, () => json({ code: 'GATEWAY_ERROR', message: SECRET }, 503), () => json({ message: SECRET }, 429)]) {
      let calls = 0;
      const error = await caught(() => client(async () => { calls += 1; return behavior(); }, { rpcDescriptors: [descriptor(overrides)] }).rpc('synthetic_read', { request_id: 'fixed-synthetic-id' }));
      assert.ok(backendError()(error)); assertSecretAbsent(error); assert.equal(calls, 1);
    }
  }
});

test('safe-read retries at most once, reuses identical bytes and obeys legal Retry-After', async () => {
  for (const status of [408, 429, 502, 503, 504, 'network']) {
    const calls = [];
    const sleeps = [];
    const args = { nested: { id: 'initial' } };
    const instance = client(async (url, options) => {
      calls.push(options.body); args.nested.id = 'mutated';
      if (calls.length === 1) { if (status === 'network') throw new Error(SECRET); return json({ code: 'GATEWAY_BUSY', message: SECRET }, status, { 'retry-after': '0.25' }); }
      return json({ ok: true });
    }, { rpcDescriptors: [descriptor({ retry: 'safe-read' })], sleep: async (milliseconds, { signal }) => { assert.ok(signal instanceof AbortSignal); sleeps.push(milliseconds); } });
    assert.deepEqual(await instance.rpc('synthetic_read', args), { ok: true });
    assert.deepEqual(calls, ['{"nested":{"id":"initial"}}', '{"nested":{"id":"initial"}}']);
    assert.deepEqual(sleeps, [status === 'network' ? 100 : 250]);
  }
  let calls = 0;
  await assert.rejects(client(async () => { calls += 1; return json({ message: SECRET }, 503); }, {
    rpcDescriptors: [descriptor({ retry: 'safe-read' })], sleep: async () => {},
  }).rpc('synthetic_read', {}), backendError());
  assert.equal(calls, 2);
});

test('business errors, metadata 404, constraints, credentials and malformed protocols never retry', async () => {
  const cases = [
    [503, { code: 'DATABASE_PT503', message: 'CARD_ERROR_V1:{"code":"storage_closed","messageKey":"default"}', requestId: UUID }],
    [503, { code: 'DATABASE_PT503', message: 'CARD_ERROR_V1:{"code":"unknown","messageKey":"default"}' }],
    [404, { code: 'DATABASE_PGRST202', message: SECRET }],
    [503, { code: 'DATABASE_23505', message: SECRET }],
    [503, { code: 'DATABASE_DATABASE_PT503', message: SECRET }],
    [401, { code: 'MISSING_CREDENTIALS', message: SECRET }],
    [401, { code: 'INVALID_CREDENTIALS', message: SECRET }],
    ...[400, 401, 403, 404, 409].map(status => [status, { code: 'GATEWAY_ERROR', message: SECRET }]),
  ];
  for (const [status, payload] of cases) {
    let calls = 0;
    const error = await caught(() => client(async () => { calls += 1; return json(payload, status); }, { rpcDescriptors: [descriptor({ retry: 'safe-read' })] }).rpc('synthetic_read', {}));
    assert.ok(error instanceof MerchantStoreError);
    if (payload.code === 'DATABASE_PT503' && payload.message.includes('storage_closed')) {
      assert.strictEqual(error.constructor, MerchantStoreError); assert.equal(error.code, 'storage_closed'); assert.equal(error.requestId, UUID);
    } else assert.ok(backendError()(error));
    assertSecretAbsent(error); assert.equal(calls, 1);
  }
});

test('Retry-After above the cap or remaining budget is not shortened or attempted', async () => {
  for (const [retryAfter, timeoutMs] of [['2', 5000], ['1', 500], ['99999999999999999999999999999999999999999999999', 5000]]) {
    let calls = 0; let sleeps = 0;
    await assert.rejects(client(async () => { calls += 1; return json({ message: SECRET }, 503, { 'retry-after': retryAfter }); }, {
      rpcDescriptors: [descriptor({ retry: 'safe-read' })], timeoutMs, sleep: async () => { sleeps += 1; },
    }).rpc('synthetic_read', {}), backendError());
    assert.equal(calls, 1); assert.equal(sleeps, 0);
  }
});

test('success and error limits count streamed UTF-8 bytes and cancel early declared oversize bodies', async () => {
  const value = { ok: true, text: '中😀' };
  const bytes = Buffer.from(JSON.stringify(value));
  const streamed = () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(bytes.subarray(0, bytes.length - 2)); controller.enqueue(bytes.subarray(bytes.length - 2)); controller.close(); },
  }), { headers: { 'content-type': 'application/json' } });
  assert.deepEqual(await client(async () => streamed(), { rpcDescriptors: [descriptor({ maxResponseBytes: bytes.length })] }).rpc('synthetic_read', {}), value);
  await assert.rejects(client(async () => streamed(), { rpcDescriptors: [descriptor({ maxResponseBytes: bytes.length - 1 })] }).rpc('synthetic_read', {}), backendError('response_limit'));
  for (const declared of [false, true]) {
    let cancelled = 0; let reads = 0; let calls = 0;
    const stream = new ReadableStream({
      pull(controller) { reads += 1; controller.enqueue(Buffer.from('中'.repeat(6000))); },
      cancel() { cancelled += 1; },
    });
    const response = new Response(stream, { status: 503, headers: { 'content-type': 'application/json', ...(declared ? { 'content-length': '20000' } : {}) } });
    await assert.rejects(client(async () => { calls += 1; return response; }, {
      rpcDescriptors: [descriptor({ retry: 'safe-read' })],
    }).rpc('synthetic_read', {}), backendError('response_limit'));
    await turn();
    assert.equal(calls, 1); assert.equal(cancelled, 1);
    assert.ok(reads <= 2);
  }
});

test('pre-cancel starts no request and in-flight cancel drops the caller reason and listeners', async () => {
  const pre = new AbortController(); pre.abort(new Error(SECRET));
  let calls = 0;
  const instance = client(async () => { calls += 1; return json({ ok: true }); });
  const error = await caught(() => instance.rpc('synthetic_read', {}, { signal: pre.signal }));
  assert.ok(backendError('cancelled')(error)); assertSecretAbsent(error); assert.equal(calls, 0);

  const controller = new AbortController();
  let added = 0; let removed = 0; let fetchSignal;
  const originalAdd = controller.signal.addEventListener.bind(controller.signal);
  const originalRemove = controller.signal.removeEventListener.bind(controller.signal);
  controller.signal.addEventListener = (...args) => { added += 1; return originalAdd(...args); };
  controller.signal.removeEventListener = (...args) => { removed += 1; return originalRemove(...args); };
  const pending = client(async (url, { signal }) => { calls += 1; fetchSignal = signal; return new Promise(() => {}); }, {
    timeoutMs: 1000, rpcDescriptors: [descriptor({ retry: 'safe-read' })],
  }).rpc('synthetic_read', {}, { signal: controller.signal });
  await turn(); controller.abort({ secret: SECRET });
  const inFlight = await caught(() => pending);
  assert.ok(backendError('cancelled')(inFlight)); assertSecretAbsent(inFlight);
  assert.equal(fetchSignal.aborted, true); assert.equal(added, 1); assert.equal(removed, 1); assert.equal(calls, 1);
});

test('a throwing cleanup override cannot replace success and the abort listener is still removed', async () => {
  for (const getter of [false, true]) {
    const controller = new AbortController();
    let cleanupCalls = 0;
    const fail = () => { cleanupCalls += 1; throw new Error(SECRET); };
    Object.defineProperty(controller.signal, 'removeEventListener', getter ? { get: fail } : { value: fail });
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    const value = await client(async () => json({ ok: true, text: '清理后保留结果' })).rpc('synthetic_read', {}, { signal: controller.signal });
    assert.deepEqual(value, { ok: true, text: '清理后保留结果' });
    assert.equal(cleanupCalls, 1);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  }
});

test('a throwing cleanup override cannot replace the original business error or leak its text', async () => {
  for (const getter of [false, true]) {
    const controller = new AbortController();
    let cleanupCalls = 0;
    const fail = () => { cleanupCalls += 1; throw new Error(SECRET); };
    Object.defineProperty(controller.signal, 'removeEventListener', getter ? { get: fail } : { value: fail });
    const instance = client(async () => json({ code: 'DATABASE_PT409',
      message: 'CARD_ERROR_V1:{"code":"card_revision_changed","messageKey":"card_changed"}', requestId: UUID }, 409));
    const error = await caught(() => instance.rpc('synthetic_read', {}, { signal: controller.signal }));
    assert.strictEqual(error.constructor, MerchantStoreError);
    assert.equal(error.name, 'MerchantStoreError');
    assert.equal(error.code, 'card_revision_changed');
    assert.equal(error.status, 409);
    assert.equal(error.message, '名片已更新，请核对后再继续。');
    assert.equal(error.requestId, UUID);
    assertSecretAbsent(error);
    assert.equal(cleanupCalls, 1);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  }
});

test('external cancellation stops an active body or the default retry wait without another attempt', async () => {
  for (const stage of ['body', 'backoff']) {
    const controller = new AbortController();
    let calls = 0; let bodyCancelled = 0;
    const instance = client(async () => {
      calls += 1;
      if (stage === 'backoff') return json({ message: SECRET }, 503);
      return { status: 200, headers: new Headers({ 'content-type': 'application/json' }), body: {
        getReader: () => ({ read: () => new Promise(() => {}), cancel: async () => { bodyCancelled += 1; }, releaseLock() {} }), cancel: async () => {},
      } };
    }, { rpcDescriptors: [descriptor({ retry: 'safe-read' })] });
    const pending = instance.rpc('synthetic_read', {}, { signal: controller.signal });
    await delay(10); controller.abort(new Error(SECRET));
    const error = await caught(() => pending);
    assert.ok(backendError('cancelled')(error)); assertSecretAbsent(error);
    assert.equal(calls, 1); assert.equal(bodyCancelled, stage === 'body' ? 1 : 0);
  }
});

test('one total deadline bounds hung fetch, hung body and retry backoff even when they ignore abort', { timeout: 4000 }, async () => {
  for (const stage of ['fetch', 'body', 'backoff']) {
    let fetchSignal; let calls = 0; let readerCancelled = 0; let sleeps = 0;
    const fetchImpl = async (url, { signal }) => {
      calls += 1; fetchSignal = signal;
      if (stage === 'fetch') return new Promise(() => {});
      if (stage === 'backoff') return json({ message: SECRET }, 503, { 'retry-after': '0' });
      return { status: 200, headers: new Headers({ 'content-type': 'application/json' }), body: {
        getReader: () => ({ read: () => new Promise(() => {}), cancel: () => { readerCancelled += 1; return Promise.resolve(); }, releaseLock() {} }),
        cancel: () => Promise.resolve(),
      } };
    };
    const start = performance.now();
    const error = await caught(() => client(fetchImpl, {
      timeoutMs: 60, rpcDescriptors: [descriptor({ retry: 'safe-read' })],
      sleep: () => { sleeps += 1; return new Promise(() => {}); },
    }).rpc('synthetic_read', {}));
    assert.ok(backendError('timeout')(error)); assertSecretAbsent(error);
    assert.ok(performance.now() - start < 1000);
    assert.equal(fetchSignal.aborted, true); assert.equal(calls, 1);
    assert.equal(readerCancelled, stage === 'body' ? 1 : 0);
    assert.equal(sleeps, stage === 'backoff' ? 1 : 0);
  }
});

test('body disconnect is a bounded network failure and only safe reads can retry', async () => {
  for (const retry of ['none', 'safe-read']) {
    let calls = 0; let cancelled = 0;
    const instance = client(async () => {
      calls += 1;
      if (calls === 2) return json({ ok: true });
      return { status: 200, headers: new Headers({ 'content-type': 'application/json' }), body: {
        getReader: () => ({ read: async () => { throw new Error(SECRET); }, cancel: async () => { cancelled += 1; }, releaseLock() {} }),
        cancel: async () => {},
      } };
    }, { rpcDescriptors: [descriptor({ retry })], sleep: async () => {} });
    if (retry === 'safe-read') assert.deepEqual(await instance.rpc('synthetic_read', {}), { ok: true });
    else { const error = await caught(() => instance.rpc('synthetic_read', {})); assert.ok(backendError('network')(error)); assertSecretAbsent(error); }
    assert.equal(calls, retry === 'safe-read' ? 2 : 1); assert.equal(cancelled, 1);
  }
});

test('late fetch and body success or rejection are observed and discarded without unhandled rejection', { timeout: 4000 }, async t => {
  const unhandled = [];
  const onUnhandled = error => unhandled.push(error);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.removeListener('unhandledRejection', onUnhandled));
  for (const stage of ['fetch', 'body']) {
    for (const succeeds of [true, false]) {
      let settle; let cancelCalls = 0;
      const late = new Promise((resolve, reject) => { settle = () => succeeds ? resolve(stage === 'fetch'
        ? new Response(new ReadableStream({ cancel() { cancelCalls += 1; } }), { headers: { 'content-type': 'application/json' } })
        : { done: false, value: Buffer.from('{"ok":true}') }) : reject(new Error(SECRET)); });
      const fetchImpl = () => stage === 'fetch' ? late : Promise.resolve({ status: 200, headers: new Headers({ 'content-type': 'application/json' }), body: {
        getReader: () => ({ read: () => late, cancel: async () => { cancelCalls += 1; }, releaseLock() {} }), cancel: async () => {},
      } });
      const error = await caught(() => client(fetchImpl, { timeoutMs: 25 }).rpc('synthetic_read', {}));
      assert.ok(backendError('timeout')(error)); assertSecretAbsent(error);
      settle(); await turn(); await turn();
      assert.equal(cancelCalls, stage === 'body' || succeeds ? 1 : 0);
    }
  }
  assert.deepEqual(unhandled, []);
});

test('parse and result validation stay inside the deadline and dispose the success timer', async () => {
  let current = 0;
  const expired = client(async () => json({ ok: true }), {
    timeoutMs: 50, clock: () => current,
    rpcDescriptors: [descriptor({ validateResult: () => { current = 51; return true; } })],
  });
  await assert.rejects(expired.rpc('synthetic_read', {}), backendError('timeout'));
  const hungValidator = client(async () => json({ ok: true }), {
    timeoutMs: 25, rpcDescriptors: [descriptor({ validateResult: () => new Promise(() => {}) })],
  });
  await assert.rejects(hungValidator.rpc('synthetic_read', {}), backendError('timeout'));
  let signal;
  assert.deepEqual(await client(async (url, options) => { signal = options.signal; return json({ ok: true }); }, { timeoutMs: 30 }).rpc('synthetic_read', {}), { ok: true });
  await delay(50);
  assert.equal(signal.aborted, false);
});

test('all attempts share the initial deadline instead of refreshing it after backoff', async () => {
  let current = 0; let calls = 0; const waits = [];
  const instance = client(async () => { calls += 1; current += 50; return json({ message: SECRET }, 503); }, {
    timeoutMs: 200, clock: () => current, rpcDescriptors: [descriptor({ retry: 'safe-read' })],
    sleep: async milliseconds => { waits.push(milliseconds); current += milliseconds; },
  });
  await assert.rejects(instance.rpc('synthetic_read', {}), backendError('timeout'));
  assert.equal(calls, 2); assert.deepEqual(waits, [100]); assert.equal(current, 200);
});

test('a write that commits before losing its response is sent once with the original request ID', async () => {
  const writes = [];
  const instance = client(async (url, { body }) => { writes.push(JSON.parse(body)); throw new Error(SECRET); }, {
    rpcDescriptors: [descriptor({ effect: 'write', retry: 'none' })],
  });
  await assert.rejects(instance.rpc('synthetic_read', { request_id: 'fixed-request-id', request_hash: 'a'.repeat(64) }), backendError('network'));
  assert.deepEqual(writes, [{ request_id: 'fixed-request-id', request_hash: 'a'.repeat(64) }]);
});

async function loopback(t, handler) {
  const server = createServer(handler);
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

test('real fetch on loopback receives exact JSON and aborts before headers and during a slow body', { timeout: 6000 }, async t => {
  const closed = [];
  const received = [];
  const origin = await loopback(t, async (request, response) => {
    response.on('close', () => { if (!response.writableFinished) closed.push(request.url); });
    if (request.url.endsWith('/before_headers')) return;
    if (request.url.endsWith('/slow_body')) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.flushHeaders(); response.write('{"ok":'); return;
    }
    const parts = [];
    for await (const part of request) parts.push(part);
    received.push({ body: Buffer.concat(parts).toString(), authorization: request.headers.authorization, method: request.method });
    response.writeHead(200, { 'content-type': 'application/json' }); response.end('{"ok":true,"text":"中文😀"}');
  });
  const forward = (url, options) => {
    assert.ok(url.startsWith(BASE_URL + '/v1/rdb/rest/rpc/'));
    return globalThis.fetch(origin + new URL(url).pathname, options);
  };
  const success = client(forward, { timeoutMs: 1000 });
  assert.deepEqual(await success.rpc('synthetic_read', { text: '请求中文😀' }), { ok: true, text: '中文😀' });
  assert.deepEqual(received, [{ body: '{"text":"请求中文😀"}', authorization: 'Bearer ' + environment().CLOUDBASE_APIKEY, method: 'POST' }]);
  for (const name of ['before_headers', 'slow_body']) {
    const instance = client(forward, { timeoutMs: 100, rpcDescriptors: [descriptor({ name })] });
    const start = performance.now();
    const error = await caught(() => instance.rpc(name, {}));
    assert.ok(backendError('timeout')(error)); assertSecretAbsent(error);
    assert.ok(performance.now() - start < 1000);
  }
  await delay(50);
  assert.ok(closed.some(value => value.endsWith('/before_headers')));
  assert.ok(closed.some(value => value.endsWith('/slow_body')));
});

test('real fetch redirect:error never follows a Location to another endpoint', { timeout: 4000 }, async t => {
  let targets = 0; let calls = 0;
  const origin = await loopback(t, (request, response) => {
    if (request.url === '/target') { targets += 1; response.writeHead(200, { 'content-type': 'application/json' }); response.end('{"ok":true}'); return; }
    calls += 1; response.writeHead(302, { Location: '/target' }); response.end();
  });
  const forward = (url, options) => globalThis.fetch(origin + new URL(url).pathname, options);
  await assert.rejects(client(forward).rpc('synthetic_read', {}), backendError('network'));
  assert.equal(calls, 1); assert.equal(targets, 0);
});
