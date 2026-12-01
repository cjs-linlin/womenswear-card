import rootConfiguration from '../../project.config.json' with { type: 'json' };
import { parseCloudbasePgConfig } from './storage/cloudbase-pg/config.mjs';
import { readAdminConfiguration, validateAdminConfiguration } from './storage/domain/admin-auth.mjs';

export class ProductionConfigurationError extends Error {
  constructor() {
    super('生产配置无效，请检查部署环境变量。');
    this.name = 'ProductionConfigurationError';
    this.code = 'production_configuration_error';
  }
}

function integer(value, fallback, minimum, maximum) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) throw new ProductionConfigurationError();
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) throw new ProductionConfigurationError();
  return number;
}

function flag(value) {
  if (value === undefined || value === '0') return false;
  if (value === '1') return true;
  throw new ProductionConfigurationError();
}

// This function is pure apart from reading the already imported public AppID.
// All credentials and every flag are checked before a provider or factory runs.
export function parseProductionConfig(environment = process.env, { now = Date.now } = {}) {
  try {
    if (!environment || typeof environment !== 'object' || Array.isArray(environment)
      || environment.NODE_ENV !== 'production' || environment.CARD_STORAGE_BACKEND !== 'cloudbase-pg'
      || environment.CARD_CLOUDBASE_PG_ENABLED !== '1'
      || environment.CARD_CLOUDBASE_STORAGE_BUCKET !== 'card-business-private'
      || environment.CARD_AUTH_MODE !== undefined && environment.CARD_AUTH_MODE !== 'wechat') {
      throw new ProductionConfigurationError();
    }
    parseCloudbasePgConfig(environment, { now });
    const administrator = readAdminConfiguration(environment);
    validateAdminConfiguration(administrator, { production: true });
    // PG sessions belong to the shared service; production never opens a file.
    if (administrator.sessionFilename !== undefined) throw new ProductionConfigurationError();
    const appId = environment.CARD_WECHAT_APP_ID;
    const appSecret = environment.CARD_WECHAT_APP_SECRET;
    if (!/^wx[0-9a-fA-F]{16}$/.test(rootConfiguration.appid ?? '') || appId !== rootConfiguration.appid
      || typeof appSecret !== 'string' || !/^[0-9a-fA-F]{32}$/.test(appSecret)) throw new ProductionConfigurationError();
    const wecomEncryptionKey = environment.CARD_WECOM_ENCRYPTION_KEY;
    if (typeof wecomEncryptionKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(wecomEncryptionKey)
      || Buffer.from(wecomEncryptionKey, 'base64url').toString('base64url') !== wecomEncryptionKey) throw new ProductionConfigurationError();
    const workerEnabled = flag(environment.CARD_NOTIFICATION_WORKER_ENABLED);
    const notificationSendingEnabled = flag(environment.CARD_NOTIFICATION_SEND_ENABLED);
    if (workerEnabled !== notificationSendingEnabled) throw new ProductionConfigurationError();
    return Object.freeze({
      port: integer(environment.PORT, 8080, 1, 65535),
      host: '0.0.0.0',
      publicOrigin: administrator.publicOrigin,
      publicHost: new URL(administrator.publicOrigin).host,
      adminConfiguration: Object.freeze(administrator),
      wechatConfiguration: Object.freeze({ appId, appSecret }),
      wecomEncryptionKey,
      workerEnabled,
      notificationSendingEnabled,
      shutdownTimeoutMs: integer(environment.CARD_SHUTDOWN_TIMEOUT_MS, 20_000, 100, 60_000),
    });
  } catch { throw new ProductionConfigurationError(); }
}
