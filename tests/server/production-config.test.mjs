import assert from 'node:assert/strict';
import { test } from 'node:test';
import rootConfiguration from '../../project.config.json' with { type: 'json' };
import { parseProductionConfig, ProductionConfigurationError } from '../../src/server/production-config.mjs';
import { startProductionMerchantServer } from '../../src/server/production-server.mjs';

function environment() {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  return {
    NODE_ENV: 'production', PORT: '8080', CARD_STORAGE_BACKEND: 'cloudbase-pg', CARD_CLOUDBASE_PG_ENABLED: '1',
    CARD_CLOUDBASE_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438', CARD_CLOUDBASE_REGION: 'ap-shanghai',
    CARD_CLOUDBASE_BASE_URL: 'https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com',
    CARD_CLOUDBASE_STORAGE_BUCKET: 'card-business-private',
    CLOUDBASE_APIKEY: `${encode({ alg: 'HS256' })}.${encode({ role: 'service_role' })}.${Buffer.from('synthetic-signature').toString('base64url')}`,
    CARD_WECHAT_APP_ID: rootConfiguration.appid, CARD_WECHAT_APP_SECRET: 'a'.repeat(32),
    ADMIN_USERNAME: 'synthetic-operator', ADMIN_PASSWORD: 'Synthetic-password-123',
    ADMIN_PUBLIC_ORIGIN: 'https://admin.production.invalid',
    CARD_WECOM_ENCRYPTION_KEY: Buffer.alloc(32, 23).toString('base64url'),
  };
}

test('production configuration validates the exact root AppID and keeps all notification work off by default', () => {
  const config = parseProductionConfig(environment());
  assert.equal(config.host, '0.0.0.0');
  assert.equal(config.port, 8080);
  assert.equal(config.wechatConfiguration.appId, rootConfiguration.appid);
  assert.equal(config.workerEnabled, false);
  assert.equal(config.notificationSendingEnabled, false);
  assert.equal(config.mobileEnabled, true);
  assert.equal(config.trustProxy, false);
  assert.equal(config.pipelineWorkerConcurrency, 3);
  assert.equal(config.shutdownTimeoutMs, 20_000);
  assert.ok(Object.isFrozen(config));
});

test('production configuration rejects incomplete, mismatched and malformed credentials without echoing values', () => {
  const cases = [
    ['NODE_ENV', undefined], ['NODE_ENV', 'development'], ['CARD_STORAGE_BACKEND', undefined],
    ['CARD_STORAGE_BACKEND', 'sqlite'], ['CARD_CLOUDBASE_PG_ENABLED', undefined], ['CARD_CLOUDBASE_PG_ENABLED', 'true'],
    ['CARD_CLOUDBASE_ENV_ID', 'other-target'], ['CARD_CLOUDBASE_REGION', 'ap-guangzhou'],
    ['CARD_CLOUDBASE_BASE_URL', 'https://attacker.invalid'], ['CLOUDBASE_APIKEY', 'synthetic-secret-bad-key'],
    ['CARD_CLOUDBASE_STORAGE_BUCKET', undefined], ['CARD_CLOUDBASE_STORAGE_BUCKET', 'other-bucket'],
    ['CARD_WECHAT_APP_ID', 'wx0000000000000000'], ['CARD_WECHAT_APP_SECRET', undefined],
    ['CARD_WECHAT_APP_SECRET', 'synthetic-secret-bad-key'], ['CARD_AUTH_MODE', 'development'],
    ['ADMIN_USERNAME', undefined], ['ADMIN_PASSWORD', undefined], ['ADMIN_PASSWORD', 'short'],
    ['ADMIN_PUBLIC_ORIGIN', undefined], ['ADMIN_PUBLIC_ORIGIN', 'http://admin.production.invalid'],
    ['ADMIN_PUBLIC_ORIGIN', 'https://admin.production.invalid/'],
    ['ADMIN_SESSION_DB_PATH', 'synthetic.sqlite'], ['ADMIN_SESSION_DB_PATH', ':memory:'],
    ['CARD_WECOM_ENCRYPTION_KEY', undefined], ['CARD_WECOM_ENCRYPTION_KEY', 'synthetic-secret-bad-key'],
    ['CARD_WECOM_ENCRYPTION_KEY', 'a'.repeat(43)],
    ['CARD_NOTIFICATION_WORKER_ENABLED', 'true'], ['CARD_NOTIFICATION_SEND_ENABLED', 'yes'],
    ['CARD_NOTIFICATION_WORKER_ENABLED', '1'], ['CARD_NOTIFICATION_SEND_ENABLED', '1'],
    ['CARD_MOBILE_ENABLED', 'true'], ['CARD_MOBILE_ENABLED', 'yes'], ['CARD_MOBILE_ENABLED', ''],
    ['CARD_TRUSTED_PROXY', 'true'], ['CARD_TRUSTED_PROXY', 'yes'], ['CARD_TRUSTED_PROXY', ''],
    ['PORT', '0'], ['PORT', '65536'], ['PORT', '08080'], ['PORT', '1e3'],
    ['CARD_AI_PIPELINE_WORKER_CONCURRENCY', '0'], ['CARD_AI_PIPELINE_WORKER_CONCURRENCY', '33'],
    ['CARD_AI_PIPELINE_WORKER_CONCURRENCY', '02'], ['CARD_AI_PIPELINE_WORKER_CONCURRENCY', 'many'],
    ['CARD_SHUTDOWN_TIMEOUT_MS', '99'], ['CARD_SHUTDOWN_TIMEOUT_MS', '60001'],
  ];
  for (const [name, value] of cases) {
    assert.throws(() => parseProductionConfig({ ...environment(), [name]: value }), error => {
      assert.ok(error instanceof ProductionConfigurationError, name);
      assert.equal(error.code, 'production_configuration_error');
      assert.equal(error.message.includes('synthetic-secret'), false);
      assert.equal(error.message.includes('attacker'), false);
      return true;
    }, name);
  }
  assert.throws(() => parseProductionConfig({ ...environment(), ADMIN_PASSWORD_HASH: 'bad' }), ProductionConfigurationError);
});

test('only an explicit pair of 1 flags enables the inline notification worker', () => {
  const config = parseProductionConfig({ ...environment(), CARD_NOTIFICATION_WORKER_ENABLED: '1', CARD_NOTIFICATION_SEND_ENABLED: '1' });
  assert.equal(config.workerEnabled, true);
  assert.equal(config.notificationSendingEnabled, true);
  const defaults = parseProductionConfig({ ...environment(), CARD_NOTIFICATION_WORKER_ENABLED: '0', CARD_NOTIFICATION_SEND_ENABLED: '0' });
  assert.equal(defaults.workerEnabled, false);
});

test('CARD_MOBILE_ENABLED defaults on and only an explicit 0 closes the mobile surface', () => {
  const defaults = parseProductionConfig(environment());
  assert.equal(defaults.mobileEnabled, true);
  assert.equal(parseProductionConfig({ ...environment(), CARD_MOBILE_ENABLED: '1' }).mobileEnabled, true);
  assert.equal(parseProductionConfig({ ...environment(), CARD_MOBILE_ENABLED: '0' }).mobileEnabled, false);
});

test('CARD_TRUSTED_PROXY stays off by default and only an explicit 1 enables forwarded client addresses', () => {
  assert.equal(parseProductionConfig(environment()).trustProxy, false);
  assert.equal(parseProductionConfig({ ...environment(), CARD_TRUSTED_PROXY: '0' }).trustProxy, false);
  assert.equal(parseProductionConfig({ ...environment(), CARD_TRUSTED_PROXY: '1' }).trustProxy, true);
});

test('CARD_AI_PIPELINE_WORKER_CONCURRENCY defaults to three and accepts bounded integers', () => {
  assert.equal(parseProductionConfig(environment()).pipelineWorkerConcurrency, 3);
  assert.equal(parseProductionConfig({ ...environment(), CARD_AI_PIPELINE_WORKER_CONCURRENCY: '1' }).pipelineWorkerConcurrency, 1);
  assert.equal(parseProductionConfig({ ...environment(), CARD_AI_PIPELINE_WORKER_CONCURRENCY: '5' }).pipelineWorkerConcurrency, 5);
  assert.equal(parseProductionConfig({ ...environment(), CARD_AI_PIPELINE_WORKER_CONCURRENCY: '32' }).pipelineWorkerConcurrency, 32);
});

test('invalid production configuration is rejected before any storage-factory side effect', async () => {
  let calls = 0;
  for (const patch of [{ ADMIN_PASSWORD: undefined }, { CARD_WECOM_ENCRYPTION_KEY: undefined },
    { CARD_WECHAT_APP_ID: 'wx0000000000000000' }, { CLOUDBASE_APIKEY: 'invalid' },
    { CARD_CLOUDBASE_PG_ENABLED: undefined }, { NODE_ENV: 'development' },
    { CARD_MOBILE_ENABLED: 'true' }]) {
    await assert.rejects(startProductionMerchantServer({ environment: { ...environment(), ...patch },
      storageServicesFactory: () => { calls++; throw new Error('must never run'); } }), ProductionConfigurationError);
  }
  assert.equal(calls, 0);
});
