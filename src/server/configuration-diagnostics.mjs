// Pure, private metadata for failed validation rules. Values are never retained.
// Keep the existing Error classes, enumerable properties and public DTOs intact.
const rules = new WeakMap();
const ALLOWED = new Set([
  'ENVIRONMENT_SHAPE', 'PG_OPTIONS', 'NODE_ENV', 'CARD_STORAGE_BACKEND',
  'CARD_CLOUDBASE_PG_ENABLED', 'CARD_CLOUDBASE_ENV_ID', 'CARD_CLOUDBASE_REGION',
  'CARD_CLOUDBASE_BASE_URL', 'CARD_CLOUDBASE_STORAGE_BUCKET', 'CARD_AUTH_MODE',
  'CLOUDBASE_APIKEY_FORMAT', 'CLOUDBASE_APIKEY_ROLE', 'CLOUDBASE_APIKEY_EXPIRY',
  'ADMIN_CONFIGURATION_SHAPE', 'ADMIN_USERNAME', 'ADMIN_PASSWORD_MODE',
  'ADMIN_PASSWORD', 'ADMIN_PASSWORD_HASH', 'ADMIN_SESSION_DB_PATH',
  'ADMIN_PUBLIC_ORIGIN', 'ADMIN_SESSION_TTL_SECONDS', 'ROOT_APP_ID',
  'CARD_WECHAT_APP_ID', 'CARD_WECHAT_APP_SECRET', 'CARD_WECOM_ENCRYPTION_KEY',
  'CARD_NOTIFICATION_WORKER_ENABLED', 'CARD_NOTIFICATION_SEND_ENABLED',
  'NOTIFICATION_FLAG_PAIR', 'CARD_MOBILE_ENABLED', 'CARD_TRUSTED_PROXY',
  'CARD_AI_PIPELINE_WORKER_CONCURRENCY', 'PORT', 'CARD_SHUTDOWN_TIMEOUT_MS',
  'PRODUCTION_CONFIG_BUILD',
]);
const object = value => value !== null && (typeof value === 'object' || typeof value === 'function');

export function markConfigurationRule(error, rule) {
  if (object(error) && ALLOWED.has(rule) && !rules.has(error)) rules.set(error, rule);
  return error;
}

export function configurationRule(error) {
  return object(error) ? rules.get(error) : undefined;
}
