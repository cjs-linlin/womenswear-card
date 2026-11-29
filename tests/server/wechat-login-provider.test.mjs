import assert from 'node:assert/strict';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { createWechatCodeExchange, readWechatConfiguration, WechatLoginError } from '../../src/server/wechat-login.mjs';

const appId = 'wx0123456789abcdef';
const appSecret = '0123456789abcdef0123456789abcdef';
const openId = 'synthetic-open-id-0000000001';
const loginCode = 'fixture-login-code';
const upstreamPrivate = 'fixture-upstream-private';
const createExchange = fetchImpl => createWechatCodeExchange({ appId, appSecret, fetchImpl });

async function rejectsSafely(operation, status = 503, code = 'wechat_unavailable') {
  await assert.rejects(operation, error => {
    assert.ok(error instanceof WechatLoginError);
    assert.equal(error.status, status);
    assert.equal(error.code, code);
    assert.equal(Object.hasOwn(error, 'cause'), false);
    const visible = [String(error), error.stack, JSON.stringify(error), inspect(error)].join('\n');
    for (const privateValue of [appSecret, loginCode, upstreamPrivate, 'jscode2session', 'session_key']) {
      assert.ok(!visible.includes(privateValue), 'login error must not contain upstream or credential details');
    }
    return true;
  });
}

test('code exchange uses only the fixed official endpoint and returns only the validated openId', async () => {
  const calls = [];
  const exchange = createExchange(async (address, init) => {
    calls.push({ address, init });
    return Response.json({ openid: openId, session_key: upstreamPrivate, unionid: 'unused-fixture', errmsg: upstreamPrivate });
  });
  assert.equal(exchange.appId, appId);
  assert.throws(() => { exchange.appId = 'wx1111111111111111'; }, TypeError);
  assert.deepEqual(await exchange(loginCode), { openId });
  assert.equal(calls.length, 1);
  const { address, init } = calls[0];
  const url = new URL(address);
  assert.equal(url.origin, 'https://api.weixin.qq.com');
  assert.equal(url.pathname, '/sns/jscode2session');
  assert.equal(url.username + url.password + url.hash, '');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    appid: appId, secret: appSecret, js_code: loginCode, grant_type: 'authorization_code',
  });
  assert.equal(url.searchParams.size, 4);
  assert.equal(init.method, 'GET');
  assert.equal(init.redirect, 'error');
  assert.ok(init.signal instanceof AbortSignal);
});

test('code is encoded as one query value and untrusted endpoint options cannot change the destination', async () => {
  const maliciousCode = 'code&appid=attacker#https://example.invalid/?secret=bad';
  const exchange = createWechatCodeExchange({
    appId, appSecret, endpoint: 'https://example.invalid',
    fetchImpl: async address => {
      const url = new URL(address);
      assert.equal(url.origin + url.pathname, 'https://api.weixin.qq.com/sns/jscode2session');
      assert.equal(url.searchParams.size, 4);
      assert.equal(url.searchParams.get('js_code'), maliciousCode);
      assert.equal(url.searchParams.get('appid'), appId);
      assert.equal(url.hash, '');
      return Response.json({ errcode: 0, openid: openId });
    },
  });
  assert.deepEqual(await exchange(maliciousCode), { openId });
});

test('invalid code types, whitespace, controls and overlong values are refused before fetching', async () => {
  let calls = 0;
  const exchange = createExchange(async () => { calls += 1; return Response.json({ openid: openId }); });
  for (const code of [undefined, null, 42, {}, [], new String('fixture'), '', 'x'.repeat(513),
    ' leading', 'trailing ', 'a\tb', 'a\nb', 'a\rb', 'a\0b', 'a\x7fb', 'a\u0085b', 'a\u00a0b', 'a\u200bb', 'a\u202eb', '\ud800']) {
    await rejectsSafely(() => exchange(code), 400, 'invalid_wechat_code');
  }
  assert.equal(calls, 0);
  assert.deepEqual(await exchange('x'.repeat(512)), { openId });
  assert.equal(calls, 1);
});

test('provider business errors use controlled authentication, configuration, rate and unavailable mappings', async () => {
  for (const [errcode, status, code] of [
    [40029, 401, 'wechat_code_expired'], [40163, 401, 'wechat_code_expired'],
    [40001, 503, 'wechat_configuration_error'], [40013, 503, 'wechat_configuration_error'],
    [40125, 503, 'wechat_configuration_error'], [40164, 503, 'wechat_configuration_error'],
    [41002, 503, 'wechat_configuration_error'], [41004, 503, 'wechat_configuration_error'],
    [45009, 429, 'wechat_rate_limited'], [45011, 429, 'wechat_rate_limited'],
    [-1, 503, 'wechat_unavailable'], [99999, 503, 'wechat_unavailable'],
  ]) {
    let calls = 0;
    const exchange = createExchange(async () => {
      calls += 1;
      return Response.json({ errcode, errmsg: appSecret + upstreamPrivate + loginCode, openid: openId });
    });
    await rejectsSafely(() => exchange(loginCode), status, code);
    assert.equal(calls, 1, 'failed code exchanges are never retried');
  }
});

test('HTTP failures and redirect responses are rejected before trusting any response identity', async () => {
  for (const status of [301, 302, 400, 401, 403, 429, 500, 503]) {
    let canceled = false;
    const exchange = createExchange(async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(Buffer.from(JSON.stringify({ openid: openId, errmsg: upstreamPrivate }))); },
      cancel() { canceled = true; },
    }), { status }));
    await rejectsSafely(() => exchange(loginCode), status === 429 ? 429 : 503,
      status === 429 ? 'wechat_rate_limited' : 'wechat_unavailable');
    assert.ok(canceled, 'rejected response bodies are canceled');
  }
  const redirected = Response.json({ openid: openId });
  Object.defineProperty(redirected, 'redirected', { value: true });
  await rejectsSafely(() => createExchange(async () => redirected)(loginCode));
});

test('malformed JSON, error codes, missing or malformed openIds and empty response bodies fail closed', async () => {
  for (const body of ['{invalid:' + upstreamPrivate, 'null', '[]', 'true', '"string"', '{}',
    JSON.stringify({ errcode: '0', openid: openId }), JSON.stringify({ errcode: null, openid: openId }),
    ...[null, 42, {}, '', 'x y', 'x\ny', 'x/y', 'x'.repeat(129)].map(openid => JSON.stringify({ openid }))]) {
    await rejectsSafely(() => createExchange(async () => new Response(body))(loginCode));
  }
  await rejectsSafely(() => createExchange(async () => new Response(null, { status: 204 }))(loginCode));
});

test('fetch and body read failures cannot disclose exception messages, request URL or provider payload', async () => {
  await rejectsSafely(() => createExchange(async address => { throw new Error(address + upstreamPrivate); })(loginCode));
  await rejectsSafely(() => createExchange(async () => new Response(new ReadableStream({
    start(controller) { controller.error(new Error(appSecret + upstreamPrivate + loginCode)); },
  })))(loginCode));
  const untrusted = new WechatLoginError(appSecret, 418, upstreamPrivate);
  await rejectsSafely(async () => { throw untrusted; });
});

test('response size is checked from declared length and actual streamed bytes', async () => {
  let canceled = false;
  const declared = createExchange(async () => new Response(new ReadableStream({
    cancel() { canceled = true; },
  }), { headers: { 'Content-Length': String(32 * 1024 + 1) } }));
  await rejectsSafely(() => declared(loginCode));
  assert.ok(canceled);
  const excessive = JSON.stringify({ openid: openId, padding: 'x'.repeat(32 * 1024) });
  await rejectsSafely(() => createExchange(async () => new Response(excessive, { headers: { 'Content-Length': '1' } }))(loginCode));
  const value = JSON.stringify({ openid: openId });
  const boundary = value + ' '.repeat(32 * 1024 - Buffer.byteLength(value));
  assert.deepEqual(await createExchange(async () => new Response(boundary))(loginCode), { openId });
});

test('one bounded deadline also rejects fetch implementations that ignore abort without retries', async () => {
  let signal;
  let calls = 0;
  let finishFetch;
  const exchange = createWechatCodeExchange({ appId, appSecret, timeoutMs: 25, fetchImpl: async (_address, init) => {
    calls += 1;
    signal = init.signal;
    return new Promise(resolve => { finishFetch = resolve; });
  } });
  const started = performance.now();
  await rejectsSafely(() => exchange(loginCode));
  assert.ok(performance.now() - started < 1000, 'timeout bounds the entire exchange');
  assert.ok(signal.aborted);
  assert.equal(calls, 1);
  let canceled = false;
  finishFetch(new Response(new ReadableStream({ cancel() { canceled = true; } })));
  await delay(0);
  assert.ok(canceled, 'a response arriving after the deadline is canceled');
});

test('the same deadline covers the whole body and cancels a stalled response stream', async () => {
  let canceled = false;
  const exchange = createWechatCodeExchange({ appId, appSecret, timeoutMs: 35, fetchImpl: async () => {
    await delay(20);
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(Buffer.from('{"openid":')); },
      cancel() { canceled = true; },
    }));
  } });
  await rejectsSafely(() => exchange(loginCode));
  assert.ok(canceled);
});

test('fetch and body do not receive separate timeout windows', async () => {
  let bodyTimer;
  const exchange = createWechatCodeExchange({ appId, appSecret, timeoutMs: 60, fetchImpl: async () => {
    await delay(35);
    return new Response(new ReadableStream({
      start(controller) {
        bodyTimer = setTimeout(() => {
          controller.enqueue(Buffer.from(JSON.stringify({ openid: openId })));
          controller.close();
        }, 40);
      },
      cancel() { clearTimeout(bodyTimer); },
    }));
  } });
  await rejectsSafely(() => exchange(loginCode));
});

test('configuration and deadline validation errors expose only controlled service errors', async () => {
  await rejectsSafely(async () => createWechatCodeExchange(), 503, 'wechat_configuration_error');
  await rejectsSafely(async () => createWechatCodeExchange(null), 503, 'wechat_configuration_error');
  for (const options of [
    { appId: 'invalid' }, { appId: 'wx0123456789abcde' }, { appId: 'wx0123456789abcdegg' },
    { appSecret: 'short' }, { appSecret: appSecret + '0' }, { appSecret: 'g'.repeat(32) },
    { fetchImpl: null }, { timeoutMs: 0 }, { timeoutMs: 5001 }, { timeoutMs: NaN }, { timeoutMs: 1.5 },
  ]) {
    await rejectsSafely(async () => createWechatCodeExchange({ appId, appSecret, ...options }), 503, 'wechat_configuration_error');
  }
});

test('private JSON configuration is read with exact AppID matching and never leaks missing, malformed or invalid content', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-wechat-config-'));
  const files = [];
  t.after(async () => {
    for (const filename of files) await rm(filename, { force: true });
    await rmdir(directory);
  });
  async function fixture(content) {
    const filename = join(directory, 'configuration-' + files.length + '.json');
    files.push(filename);
    await writeFile(filename, content, { encoding: 'utf8', mode: 0o600 });
    return filename;
  }
  const valid = await fixture(JSON.stringify({ appId, appSecret }));
  assert.deepEqual(await readWechatConfiguration(valid), { appId, appSecret });
  assert.deepEqual(await readWechatConfiguration(valid, { expectedAppId: appId }), { appId, appSecret });
  await rejectsSafely(() => readWechatConfiguration(valid, null), 503, 'wechat_configuration_error');
  await rejectsSafely(() => readWechatConfiguration(valid, { expectedAppId: 'wx1111111111111111' }), 503, 'wechat_configuration_error');
  await rejectsSafely(() => readWechatConfiguration(valid, { expectedAppId: null }), 503, 'wechat_configuration_error');
  await rejectsSafely(() => readWechatConfiguration(join(directory, upstreamPrivate + '.json')), 503, 'wechat_configuration_error');
  for (const content of ['{"appSecret":"' + appSecret, 'null', '[]', 'true', '"' + upstreamPrivate + '"',
    JSON.stringify({ appId }), JSON.stringify({ appId: 'bad', appSecret }), JSON.stringify({ appId, appSecret: 123 }),
    JSON.stringify({ appId, appSecret: appSecret + '\n' }), JSON.stringify({ appId, appSecret: 'g'.repeat(32) }),
    JSON.stringify({ appId, appSecret, padding: upstreamPrivate.repeat(2000) })]) {
    const filename = await fixture(content);
    await rejectsSafely(() => readWechatConfiguration(filename), 503, 'wechat_configuration_error');
  }
});
