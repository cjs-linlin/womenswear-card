import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { test } from 'node:test';
import root from '../../project.config.json' with { type: 'json' };
import { parseCloudbasePgConfig } from '../../src/server/storage/cloudbase-pg/config.mjs';
import { parseProductionConfig } from '../../src/server/production-config.mjs';
import { configurationRule } from '../../src/server/configuration-diagnostics.mjs';
import { createStorageServices } from '../../src/server/storage/create-store.mjs';
import { createCloudbasePgClient } from '../../src/server/storage/cloudbase-pg/client.mjs';
import { createCloudbasePgBlobStore } from '../../src/server/storage/cloudbase-pg/blob-store.mjs';
import { startProductionMerchantServer } from '../../src/server/production-server.mjs';
import { createProductionHarness } from '../support/cloudbase-pg-production-harness.mjs';

const jwt = (payload = { role: 'service_role' }) => ['{}', JSON.stringify(payload), 'synthetic-signature']
  .map(value => Buffer.from(value).toString('base64url')).join('.');
const key = jwt();
const environment = (patch = {}) => ({
  NODE_ENV: 'production', PORT: '8080', CARD_STORAGE_BACKEND: 'cloudbase-pg', CARD_CLOUDBASE_PG_ENABLED: '1',
  CARD_CLOUDBASE_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438', CARD_CLOUDBASE_REGION: 'ap-shanghai',
  CARD_CLOUDBASE_BASE_URL: 'https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com',
  CARD_CLOUDBASE_STORAGE_BUCKET: 'card-business-private', CLOUDBASE_APIKEY: '', CARD_CLOUDBASE_APIKEY: key,
  CARD_WECHAT_APP_ID: root.appid, CARD_WECHAT_APP_SECRET: 'b'.repeat(32),
  ADMIN_USERNAME: 'synthetic-operator', ADMIN_PASSWORD: 'Synthetic-password-123',
  ADMIN_PUBLIC_ORIGIN: 'https://production.invalid', CARD_WECOM_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64url'),
  CARD_NOTIFICATION_WORKER_ENABLED: '0', CARD_NOTIFICATION_SEND_ENABLED: '0', ...patch,
});

test('an empty legacy version field reproduces FORMAT; the app field passes the unchanged production checks', () => {
  assert.throws(() => parseProductionConfig(environment({ CARD_CLOUDBASE_APIKEY: undefined })),
    error => configurationRule(error) === 'CLOUDBASE_APIKEY_FORMAT');
  assert.equal(parseCloudbasePgConfig(environment()).apiKey, key);
  assert.equal(parseProductionConfig(environment()).workerEnabled, false);
});

test('the explicit app field wins without reading the legacy getter; only undefined falls back', () => {
  const selected = environment();
  Object.defineProperty(selected, 'CLOUDBASE_APIKEY', { get() { throw Error('legacy getter must not run'); } });
  assert.equal(parseCloudbasePgConfig(selected).apiKey, key);
  let reads = 0;
  Object.defineProperty(selected, 'CARD_CLOUDBASE_APIKEY', { get() { reads++; return key; } });
  assert.equal(parseCloudbasePgConfig(selected).apiKey, key);
  assert.equal(reads, 1);
  assert.equal(parseCloudbasePgConfig(environment({ CARD_CLOUDBASE_APIKEY: undefined, CLOUDBASE_APIKEY: key })).apiKey, key);
  const oldOnly = environment({ CLOUDBASE_APIKEY: key });
  delete oldOnly.CARD_CLOUDBASE_APIKEY;
  assert.equal(parseCloudbasePgConfig(oldOnly).apiKey, key);
});

test('explicit invalid app values never use a valid legacy key or alter format/role/expiry rules', () => {
  const cases = [
    ...['', null, 1, false, 'synthetic-canary', key + '\n', ' ' + key, key + '.extra', 'x'.repeat(8193),
      'a.a.a', 'e30._w.e30', 'e30.e30=.e30', jwt(null), jwt([])].map(value => [value, 'CLOUDBASE_APIKEY_FORMAT']),
    [jwt({ role: 'anon' }), 'CLOUDBASE_APIKEY_ROLE'],
    [jwt({ role: 'service_role', exp: 1 }), 'CLOUDBASE_APIKEY_EXPIRY'],
    [jwt({ role: 'service_role', exp: '9999999999' }), 'CLOUDBASE_APIKEY_EXPIRY'],
  ];
  for (const [value, rule] of cases) {
    const source = environment({ CARD_CLOUDBASE_APIKEY: value });
    Object.defineProperty(source, 'CLOUDBASE_APIKEY', { get() { throw Error('legacy getter must not run'); } });
    assert.throws(() => parseProductionConfig(source), error => {
      assert.equal(configurationRule(error), rule);
      assert.equal(error.code, 'production_configuration_error');
      assert.deepEqual(Object.keys(error), ['name', 'code']);
      assert.equal(String(error).includes('synthetic-canary'), false);
      return true;
    });
  }
});

test('the storage gate stays closed before credential getters when PG is disabled or target fields are missing', async () => {
  for (const patch of [{ CARD_CLOUDBASE_PG_ENABLED: '0' }, { CARD_CLOUDBASE_ENV_ID: '' }, { CARD_CLOUDBASE_BASE_URL: '' }]) {
    const source = environment(patch);
    Object.defineProperty(source, 'CARD_CLOUDBASE_APIKEY', { get() { assert.fail('early gate read the key'); } });
    await assert.rejects(createStorageServices({ environment: source, options: {
      get wecomEncryptionKey() { assert.fail('closed gate reached runtime options'); },
      fetchImpl: async () => { assert.fail('closed gate reached provider'); },
    } }), error => error.code === 'storage_backend_unavailable');
  }
  for (const value of ['', null, 1, false]) {
    const source = environment({ CARD_CLOUDBASE_APIKEY: value, CLOUDBASE_APIKEY: key });
    await assert.rejects(createStorageServices({ environment: source, options: {
      get wecomEncryptionKey() { assert.fail('invalid app key reached runtime options'); },
      fetchImpl: async () => { assert.fail('invalid app key reached provider'); },
    } }), error => error.code === 'storage_backend_unavailable');
  }
});

test('RPC and private bucket providers send the app credential through the existing Authorization header', async () => {
  const headers = [];
  const fetchImpl = async (url, init) => {
    headers.push(init.headers.Authorization);
    if (url.endsWith('/bucket/card-business-private')) return Response.json({ id: 'card-business-private', public: false,
      file_size_limit: 18874368, allowed_mime_types: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime'] });
    return Response.json({ ok: true });
  };
  const client = createCloudbasePgClient({ environment: environment(), fetchImpl, rpcDescriptors: [{
    name: 'synthetic_read', effect: 'read', retry: 'none', maxResponseBytes: 2048, allow204: false,
    allowNull: false, allowArray: false, allowScalar: false, validateResult: value => value?.ok === true,
  }] });
  const blob = createCloudbasePgBlobStore({ environment: environment(), fetchImpl });
  try {
    assert.deepEqual(await client.rpc('synthetic_read', {}), { ok: true });
    assert.deepEqual(await blob.verifyPrivateBucket(), { bucket: 'card-business-private', public: false });
    assert.deepEqual(headers, [`Bearer ${key}`, `Bearer ${key}`]);
  } finally { await Promise.allSettled([client.close?.(), blob.close()]); }
});

test('a child process reads an app-only process.env while a legacy empty value remains rejected', () => {
  const code = "import {parseProductionConfig} from './src/server/production-config.mjs'; try { parseProductionConfig(); process.stdout.write('passed'); } catch { process.stdout.write('rejected'); process.exitCode=1; }";
  const input = environment();
  const child = spawnSync(process.execPath, ['--import', './tests/support/offline-network.mjs', '--input-type=module', '-e', code],
    { cwd: new URL('../../', import.meta.url), env: { SystemRoot: process.env.SystemRoot, ...input }, encoding: 'utf8', timeout: 10000 });
  assert.equal(child.status, 0);
  assert.equal(child.stdout, 'passed');
  delete input.CARD_CLOUDBASE_APIKEY;
  const empty = spawnSync(process.execPath, ['--import', './tests/support/offline-network.mjs', '--input-type=module', '-e', code],
    { cwd: new URL('../../', import.meta.url), env: { SystemRoot: process.env.SystemRoot, ...input }, encoding: 'utf8', timeout: 10000 });
  assert.equal(empty.status, 1);
  assert.equal(empty.stdout, 'rejected');
});

test('app-only credentials pass official factories, isolated PG bootstrap, and HTTP readiness', async t => {
  const h = await createProductionHarness(t);
  const source = { ...h.environment, NODE_ENV: 'production', CARD_WECHAT_APP_ID: root.appid,
    CARD_WECHAT_APP_SECRET: 'b'.repeat(32), CARD_CLOUDBASE_APIKEY: h.environment.CLOUDBASE_APIKEY, CLOUDBASE_APIKEY: '' };
  Object.defineProperty(source, 'CLOUDBASE_APIKEY', { get() { assert.fail('legacy field read by app-only factory'); } });
  let bundle;
  const service = await startProductionMerchantServer({ environment: source, port: 0,
    wechatFetch: async () => { assert.fail('WeChat request during isolated startup'); },
    storageServicesFactory: async args => bundle = await createStorageServices({ ...args, options: { ...args.options, fetchImpl: h.fetchImpl } }),
  });
  try {
    const response = await new Promise((resolve, reject) => {
      const pending = httpRequest({ hostname: '127.0.0.1', port: service.port, path: '/readyz',
        headers: { Host: 'production.invalid' }, agent: false }, incoming => {
        const chunks = [];
        incoming.on('data', chunk => chunks.push(chunk));
        incoming.on('end', () => resolve({ status: incoming.statusCode, body: JSON.parse(Buffer.concat(chunks)) }));
      });
      pending.on('error', reject);
      pending.end();
    });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { status: 'ok' });
    assert.equal(bundle.ready, true);
    assert.equal(h.requests.some(r => r.path.endsWith('/card_identity_v1_admin_credentials_configure')), true);
    assert.equal(h.requests.some(r => r.path.endsWith('/notification_claim')), false);
  } finally { await service.close(); }
});
