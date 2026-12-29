import assert from 'node:assert/strict';
import { test } from 'node:test';
import rootConfiguration from '../../project.config.json' with { type: 'json' };
import { configurationRule, markConfigurationRule } from '../../src/server/configuration-diagnostics.mjs';
import { describeStartupFailure } from '../../src/server/startup-diagnostics.mjs';
import { parseProductionConfig, ProductionConfigurationError } from '../../src/server/production-config.mjs';
import { parseCloudbasePgConfig } from '../../src/server/storage/cloudbase-pg/config.mjs';
import { parsePasswordHash, validateAdminConfiguration, readAdminConfiguration, hashAdminPassword } from '../../src/server/storage/domain/admin-auth.mjs';

const CANARY = 'synthetic-credential-must-not-be-logged';
const jwt = payload => [Buffer.from('{"alg":"HS256"}').toString('base64url'), Buffer.from(JSON.stringify(payload)).toString('base64url'), Buffer.from('synthetic-signature').toString('base64url')].join('.');
function environment() {
  return {
    NODE_ENV: 'production', PORT: '8080', CARD_STORAGE_BACKEND: 'cloudbase-pg', CARD_CLOUDBASE_PG_ENABLED: '1',
    CARD_CLOUDBASE_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438', CARD_CLOUDBASE_REGION: 'ap-shanghai',
    CARD_CLOUDBASE_BASE_URL: 'https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com',
    CARD_CLOUDBASE_STORAGE_BUCKET: 'card-business-private', CLOUDBASE_APIKEY: jwt({ role: 'service_role' }),
    CARD_AUTH_MODE: 'wechat', CARD_WECHAT_APP_ID: rootConfiguration.appid, CARD_WECHAT_APP_SECRET: 'a'.repeat(32),
    ADMIN_USERNAME: 'synthetic-operator', ADMIN_PASSWORD: 'Synthetic-password-123', ADMIN_PUBLIC_ORIGIN: 'https://admin.production.invalid',
    CARD_WECOM_ENCRYPTION_KEY: Buffer.alloc(32, 23).toString('base64url'),
    CARD_NOTIFICATION_WORKER_ENABLED: '0', CARD_NOTIFICATION_SEND_ENABLED: '0',
    ADMIN_SESSION_TTL_SECONDS: '3600', CARD_SHUTDOWN_TIMEOUT_MS: '20000',
  };
}

test('fixed configuration rules survive production wrapping without changing public Error properties', () => {
  const cases = [
    ['NODE_ENV', undefined, 'NODE_ENV'], ['CARD_STORAGE_BACKEND', 'sqlite', 'CARD_STORAGE_BACKEND'],
    ['CARD_CLOUDBASE_PG_ENABLED', 'true', 'CARD_CLOUDBASE_PG_ENABLED'],
    ['CARD_CLOUDBASE_STORAGE_BUCKET', 'other', 'CARD_CLOUDBASE_STORAGE_BUCKET'],
    ['CARD_AUTH_MODE', 'development', 'CARD_AUTH_MODE'],
    ['CARD_CLOUDBASE_ENV_ID', 'other', 'CARD_CLOUDBASE_ENV_ID'],
    ['CARD_CLOUDBASE_REGION', 'other', 'CARD_CLOUDBASE_REGION'],
    ['CARD_CLOUDBASE_BASE_URL', CANARY, 'CARD_CLOUDBASE_BASE_URL'],
    ['CLOUDBASE_APIKEY', '', 'CLOUDBASE_APIKEY_FORMAT'],
    ['CLOUDBASE_APIKEY', CANARY, 'CLOUDBASE_APIKEY_FORMAT'],
    ['CLOUDBASE_APIKEY', jwt({ role: 'anon' }), 'CLOUDBASE_APIKEY_ROLE'],
    ['CLOUDBASE_APIKEY', jwt({ role: 'service_role', exp: 1 }), 'CLOUDBASE_APIKEY_EXPIRY'],
    ['ADMIN_USERNAME', undefined, 'ADMIN_USERNAME'],
    ['ADMIN_PASSWORD', undefined, 'ADMIN_PASSWORD_MODE'],
    ['ADMIN_PASSWORD_HASH', CANARY, 'ADMIN_PASSWORD_MODE'],
    ['ADMIN_PASSWORD', 'short', 'ADMIN_PASSWORD'],
    ['ADMIN_PUBLIC_ORIGIN', undefined, 'ADMIN_PUBLIC_ORIGIN'],
    ['ADMIN_PUBLIC_ORIGIN', CANARY, 'ADMIN_PUBLIC_ORIGIN'],
    ['ADMIN_PUBLIC_ORIGIN', 'http://admin.production.invalid', 'ADMIN_PUBLIC_ORIGIN'],
    ['ADMIN_PUBLIC_ORIGIN', 'https://admin.production.invalid/', 'ADMIN_PUBLIC_ORIGIN'],
    ['ADMIN_SESSION_TTL_SECONDS', '0', 'ADMIN_SESSION_TTL_SECONDS'],
    ['ADMIN_SESSION_TTL_SECONDS', '86401', 'ADMIN_SESSION_TTL_SECONDS'],
    ['ADMIN_SESSION_DB_PATH', ':memory:', 'ADMIN_SESSION_DB_PATH'],
    ['ADMIN_SESSION_DB_PATH', 'synthetic.sqlite', 'ADMIN_SESSION_DB_PATH'],
    ['CARD_WECHAT_APP_ID', 'wx0000000000000000', 'CARD_WECHAT_APP_ID'],
    ['CARD_WECHAT_APP_SECRET', CANARY, 'CARD_WECHAT_APP_SECRET'],
    ['CARD_WECOM_ENCRYPTION_KEY', CANARY, 'CARD_WECOM_ENCRYPTION_KEY'],
    ['CARD_WECOM_ENCRYPTION_KEY', 'a'.repeat(43), 'CARD_WECOM_ENCRYPTION_KEY'],
    ['CARD_NOTIFICATION_WORKER_ENABLED', 'true', 'CARD_NOTIFICATION_WORKER_ENABLED'],
    ['CARD_NOTIFICATION_SEND_ENABLED', 'yes', 'CARD_NOTIFICATION_SEND_ENABLED'],
    ['CARD_NOTIFICATION_WORKER_ENABLED', '1', 'NOTIFICATION_FLAG_PAIR'],
    ['CARD_MOBILE_ENABLED', 'true', 'CARD_MOBILE_ENABLED'],
    ['CARD_MOBILE_ENABLED', 'yes', 'CARD_MOBILE_ENABLED'],
    ['PORT', '08080', 'PORT'], ['PORT', '65536', 'PORT'],
    ['CARD_AI_PIPELINE_WORKER_CONCURRENCY', '0', 'CARD_AI_PIPELINE_WORKER_CONCURRENCY'],
    ['CARD_AI_PIPELINE_WORKER_CONCURRENCY', '33', 'CARD_AI_PIPELINE_WORKER_CONCURRENCY'],
    ['CARD_AI_PIPELINE_WORKER_CONCURRENCY', '02', 'CARD_AI_PIPELINE_WORKER_CONCURRENCY'],
    ['CARD_SHUTDOWN_TIMEOUT_MS', '99', 'CARD_SHUTDOWN_TIMEOUT_MS'],
    ['CARD_SHUTDOWN_TIMEOUT_MS', '60001', 'CARD_SHUTDOWN_TIMEOUT_MS'],
  ];
  for (const [name, value, check] of cases) {
    assert.throws(() => parseProductionConfig({ ...environment(), [name]: value }), error => {
      assert.ok(error instanceof ProductionConfigurationError, check);
      assert.equal(error.code, 'production_configuration_error');
      assert.equal(error.message, '生产配置无效，请检查部署环境变量。');
      assert.deepEqual(Object.keys(error), ['name', 'code']);
      assert.equal(configurationRule(error), check);
      assert.equal(describeStartupFailure(error).check, check);
      assert.equal(JSON.stringify(describeStartupFailure(error)).includes(CANARY), false);
      return true;
    }, check);
  }
});

test('hash-only admin configuration distinguishes a missing hash, malformed hash, and extra plaintext variable', async () => {
  const passwordHash = await hashAdminPassword('Synthetic-password-123');
  const base = { ...environment(), ADMIN_PASSWORD: undefined, ADMIN_PASSWORD_HASH: passwordHash };
  assert.equal(parseProductionConfig(base).adminConfiguration.passwordHash, passwordHash);
  for (const [patch, check] of [
    [{ ADMIN_PASSWORD_HASH: CANARY }, 'ADMIN_PASSWORD_HASH'],
    [{ ADMIN_PASSWORD_HASH: undefined }, 'ADMIN_PASSWORD_MODE'],
    [{ ADMIN_PASSWORD: '' }, 'ADMIN_PASSWORD_MODE'],
    [{ ADMIN_PASSWORD: CANARY }, 'ADMIN_PASSWORD_MODE'],
  ]) assert.throws(() => parseProductionConfig({ ...base, ...patch }), error => configurationRule(error) === check);
});

test('metadata is invisible to enumeration and rejects arbitrary rules, getters and values', () => {
  const error = new Error(CANARY);
  const before = Reflect.ownKeys(error);
  const malicious = { toString() { throw Error(CANARY); }, toJSON() { throw Error(CANARY); } };
  assert.equal(markConfigurationRule(error, CANARY), error);
  assert.equal(markConfigurationRule(error, malicious), error);
  assert.equal(configurationRule(error), undefined);
  assert.equal(describeStartupFailure(error).check, undefined);
  markConfigurationRule(error, 'ADMIN_PASSWORD_HASH');
  markConfigurationRule(error, 'PORT');
  assert.equal(configurationRule(error), 'ADMIN_PASSWORD_HASH');
  assert.deepEqual(Reflect.ownKeys(error), before);
  Object.defineProperty(error, 'configurationRule', { get() { throw Error(CANARY); } });
  assert.equal(describeStartupFailure(error).check, 'ADMIN_PASSWORD_HASH');
  assert.equal(configurationRule(CANARY), undefined);
  assert.equal(JSON.stringify(describeStartupFailure(error)).includes(CANARY), false);
});

test('underlying PG and admin validators keep their original error contracts with private rule metadata', () => {
  assert.throws(() => parseCloudbasePgConfig({ ...environment(), CLOUDBASE_APIKEY: '' }), error => {
    assert.equal(error.code, 'storage_configuration_error');
    assert.equal(error.status, 503);
    assert.equal(configurationRule(error), 'CLOUDBASE_APIKEY_FORMAT');
    return true;
  });
  assert.throws(() => parsePasswordHash(CANARY), error => error.code === 'admin_configuration_error' && configurationRule(error) === 'ADMIN_PASSWORD_HASH');
  assert.throws(() => validateAdminConfiguration({ unexpected: CANARY }), error => configurationRule(error) === 'ADMIN_CONFIGURATION_SHAPE');
  assert.throws(() => readAdminConfiguration({ ...environment(), ADMIN_SESSION_TTL_SECONDS: '3600 ' }), error => configurationRule(error) === 'ADMIN_SESSION_TTL_SECONDS');
});

test('shape and clock validation failures are bounded rules and valid optional defaults remain unchanged', () => {
  for (const bad of [null, [], 1]) assert.throws(() => parseProductionConfig(bad), error => configurationRule(error) === 'ENVIRONMENT_SHAPE');
  assert.throws(() => parseProductionConfig({ ...environment(), CLOUDBASE_APIKEY: jwt({ role: 'service_role', exp: 100 }) }, { now: () => Infinity }), error => configurationRule(error) === 'CLOUDBASE_APIKEY_EXPIRY');
  const env = environment();
  delete env.PORT;
  delete env.CARD_SHUTDOWN_TIMEOUT_MS;
  delete env.CARD_NOTIFICATION_WORKER_ENABLED;
  delete env.CARD_NOTIFICATION_SEND_ENABLED;
  delete env.CARD_MOBILE_ENABLED;
  const result = parseProductionConfig(env);
  assert.equal(result.port, 8080);
  assert.equal(result.shutdownTimeoutMs, 20000);
  assert.equal(result.workerEnabled, false);
  assert.equal(result.notificationSendingEnabled, false);
  assert.equal(result.mobileEnabled, true);
  assert.equal(parseProductionConfig({ ...env, CARD_MOBILE_ENABLED: '0' }).mobileEnabled, false);
});
