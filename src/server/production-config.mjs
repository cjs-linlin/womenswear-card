import rootConfiguration from '../../project.config.json' with { type: 'json' };
import { parseCloudbasePgConfig } from './storage/cloudbase-pg/config.mjs';
import { readAdminConfiguration, validateAdminConfiguration } from './storage/domain/admin-auth.mjs';
import { configurationRule, markConfigurationRule } from './configuration-diagnostics.mjs';
import { readStudioConfiguration } from './studio-proxy.mjs';

export class ProductionConfigurationError extends Error {
  constructor(rule) {
    super('生产配置无效，请检查部署环境变量。');
    this.name = 'ProductionConfigurationError';
    this.code = 'production_configuration_error';
    markConfigurationRule(this, rule);
  }
}

function integer(value, fallback, minimum, maximum, rule) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) throw new ProductionConfigurationError(rule);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) throw new ProductionConfigurationError(rule);
  return number;
}

function flag(value, rule) {
  if (value === undefined || value === '0') return false;
  if (value === '1') return true;
  throw new ProductionConfigurationError(rule);
}

// Mobile stays on unless explicitly disabled; any other value fails startup.
function defaultOnFlag(value, rule) {
  if (value === undefined || value === '1') return true;
  if (value === '0') return false;
  throw new ProductionConfigurationError(rule);
}

// This function is pure apart from reading the already imported public AppID.
// All credentials and every flag are checked before a provider or factory runs.
export function parseProductionConfig(environment = process.env, { now = Date.now } = {}) {
  let rule = 'ENVIRONMENT_SHAPE';
  try {
    if (!environment || typeof environment !== 'object' || Array.isArray(environment)) {
      throw new ProductionConfigurationError(rule);
    }
    if (environment.NODE_ENV !== 'production') throw new ProductionConfigurationError('NODE_ENV');
    if (environment.CARD_STORAGE_BACKEND !== 'cloudbase-pg') throw new ProductionConfigurationError('CARD_STORAGE_BACKEND');
    if (environment.CARD_CLOUDBASE_PG_ENABLED !== '1') throw new ProductionConfigurationError('CARD_CLOUDBASE_PG_ENABLED');
    if (environment.CARD_CLOUDBASE_STORAGE_BUCKET !== 'card-business-private') throw new ProductionConfigurationError('CARD_CLOUDBASE_STORAGE_BUCKET');
    if (environment.CARD_AUTH_MODE !== undefined && environment.CARD_AUTH_MODE !== 'wechat') throw new ProductionConfigurationError('CARD_AUTH_MODE');
    rule = 'PG_OPTIONS';
    parseCloudbasePgConfig(environment, { now });
    rule = 'ADMIN_CONFIGURATION_SHAPE';
    const administrator = readAdminConfiguration(environment);
    validateAdminConfiguration(administrator, { production: true });
    // PG sessions belong to the shared service; production never opens a file.
    if (administrator.sessionFilename !== undefined) throw new ProductionConfigurationError('ADMIN_SESSION_DB_PATH');
    const appId = environment.CARD_WECHAT_APP_ID;
    const appSecret = environment.CARD_WECHAT_APP_SECRET;
    if (!/^wx[0-9a-fA-F]{16}$/.test(rootConfiguration.appid ?? '')) throw new ProductionConfigurationError('ROOT_APP_ID');
    if (appId !== rootConfiguration.appid) throw new ProductionConfigurationError('CARD_WECHAT_APP_ID');
    if (typeof appSecret !== 'string' || !/^[0-9a-fA-F]{32}$/.test(appSecret)) throw new ProductionConfigurationError('CARD_WECHAT_APP_SECRET');
    rule = 'CARD_WECOM_ENCRYPTION_KEY';
    const wecomEncryptionKey = environment.CARD_WECOM_ENCRYPTION_KEY;
    if (typeof wecomEncryptionKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(wecomEncryptionKey)
      || Buffer.from(wecomEncryptionKey, 'base64url').toString('base64url') !== wecomEncryptionKey) throw new ProductionConfigurationError(rule);
    const workerEnabled = flag(environment.CARD_NOTIFICATION_WORKER_ENABLED, 'CARD_NOTIFICATION_WORKER_ENABLED');
    const notificationSendingEnabled = flag(environment.CARD_NOTIFICATION_SEND_ENABLED, 'CARD_NOTIFICATION_SEND_ENABLED');
    if (workerEnabled !== notificationSendingEnabled) throw new ProductionConfigurationError('NOTIFICATION_FLAG_PAIR');
    const mobileEnabled = defaultOnFlag(environment.CARD_MOBILE_ENABLED, 'CARD_MOBILE_ENABLED');
    // Off by default: only enable after verifying the gateway appends the
    // real client address as the right-most X-Forwarded-For entry.
    const trustProxy = flag(environment.CARD_TRUSTED_PROXY, 'CARD_TRUSTED_PROXY');
    rule = 'STUDIO_CONFIGURATION';
    const studioConfiguration = readStudioConfiguration(environment);
    rule = 'PRODUCTION_CONFIG_BUILD';
    return Object.freeze({
      port: integer(environment.PORT, 8080, 1, 65535, 'PORT'),
      host: '0.0.0.0',
      publicOrigin: administrator.publicOrigin,
      publicHost: new URL(administrator.publicOrigin).host,
      adminConfiguration: Object.freeze(administrator),
      wechatConfiguration: Object.freeze({ appId, appSecret }),
      wecomEncryptionKey,
      workerEnabled,
      notificationSendingEnabled,
      mobileEnabled,
      trustProxy,
      studioConfiguration,
      pipelineWorkerConcurrency: integer(environment.CARD_AI_PIPELINE_WORKER_CONCURRENCY, 3, 1, 32, 'CARD_AI_PIPELINE_WORKER_CONCURRENCY'),
      shutdownTimeoutMs: integer(environment.CARD_SHUTDOWN_TIMEOUT_MS, 20_000, 100, 60_000, 'CARD_SHUTDOWN_TIMEOUT_MS'),
    });
  } catch (error) { throw new ProductionConfigurationError(configurationRule(error) ?? rule); }
}
