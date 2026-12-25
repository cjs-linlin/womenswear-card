import { parsePasswordHash } from '../domain/admin-auth.mjs';
import { validateUiConfig } from '../../local-ui-config.mjs';
import { createRpcRegistry } from './rpc-registry.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const keys = (value, required, optional = []) => object(value)
  && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const time = value => Number.isSafeInteger(value) && Math.abs(value) <= 8_640_000_000_000_000;
const count = value => Number.isSafeInteger(value) && value >= 0;
const identityId = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 128;
const appId = value => typeof value === 'string' && /^wx[0-9a-f]{16}$/.test(value);
const epoch = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const empty = value => keys(value, []);
const text = (value, maximum) => typeof value === 'string' && value.length <= maximum;
const admin = value => keys(value, ['id', 'displayName']) && text(value.id, 100) && value.id.length > 0
  && value.displayName === value.id;
const ui = value => {
  try { validateUiConfig(value); return value === null || object(value); }
  catch { return false; }
};

export function isIdentityMerchantResult(value, withBound = false) {
  return keys(value, ['id', 'name', 'enabled', 'sceneType', 'expireAtMs', 'uiConfig'],
    ['aiFlatDailyLimit', ...(withBound ? ['bound'] : [])])
    && identityId(value.id) && text(value.name, 100) && value.name.length > 0 && typeof value.enabled === 'boolean'
    && ['merchant', 'personal'].includes(value.sceneType)
    && (value.expireAtMs === null || time(value.expireAtMs)) && ui(value.uiConfig)
    && (!Object.hasOwn(value, 'aiFlatDailyLimit')
      || Number.isSafeInteger(value.aiFlatDailyLimit) && value.aiFlatDailyLimit >= 0 && value.aiFlatDailyLimit <= 999)
    && (!withBound || typeof value.bound === 'boolean');
}

function contact(value) {
  return keys(value, ['saved', 'contact']) && typeof value.saved === 'boolean'
    && (!value.saved ? value.contact === null
      : keys(value.contact, ['wechatId', 'phone', 'note', 'qrAssetId'])
        && text(value.contact.wechatId, 64) && text(value.contact.phone, 30)
        && typeof value.contact.note === 'string' && Array.from(value.contact.note).length <= 100
        && (value.contact.qrAssetId === null || typeof value.contact.qrAssetId === 'string' && Array.from(value.contact.qrAssetId).length <= 128));
}

function queue(value) {
  const counts = ['pending', 'retrying', 'sending', 'delivered', 'failed', 'unknown', 'cancelled'];
  return keys(value, [...counts, 'nextAttemptAt']) && counts.every(key => count(value[key]))
    && (value.nextAttemptAt === null || time(value.nextAttemptAt));
}

function operations(value) {
  const storage = ['databaseBytes', 'mediaCount', 'mediaBytes', 'imageCount', 'videoCount'];
  return keys(value, ['storage', 'notifications', 'notificationChannels', 'audit'])
    && keys(value.storage, storage) && storage.every(key => count(value.storage[key]))
    && queue(value.notifications) && keys(value.notificationChannels, ['simulated'], ['wecom'])
    && queue(value.notificationChannels.simulated)
    && (!Object.hasOwn(value.notificationChannels, 'wecom') || queue(value.notificationChannels.wecom))
    && Array.isArray(value.audit) && value.audit.length <= 20
    && value.audit.every(row => keys(row, ['action', 'merchantId', 'at']) && identityId(row.merchantId) && time(row.at)
      && ['merchant_created', 'invite_issued', 'merchant_disabled', 'merchant_reactivated'].includes(row.action));
}

function credentials(value) {
  if (value === null) return true;
  if (!keys(value, ['username', 'verifier', 'source', 'epoch', 'policy']) || !text(value.username, 100)
    || !value.username || !['hash', 'password'].includes(value.source) || !epoch(value.epoch)
    || !Array.isArray(value.policy) || value.policy.length !== 2
    || (value.policy[0] !== null && typeof value.policy[0] !== 'string')
    || !Number.isSafeInteger(value.policy[1]) || value.policy[1] < 1 || value.policy[1] > 86_400_000) return false;
  try { parsePasswordHash(value.verifier); return true; } catch { return false; }
}

const merchant = value => isIdentityMerchantResult(value);
const optionalMerchant = value => value === null || merchant(value);
const session = value => keys(value, ['expiresAtMs', 'admin']) && time(value.expiresAtMs) && admin(value.admin);
const expiring = value => keys(value, ['expiresAtMs']) && time(value.expiresAtMs);
const specifications = [
  ['merchant_get', 'read', value => merchant(value) || isIdentityMerchantResult(value, true)],
  ['merchant_list', 'read', value => Array.isArray(value) && value.every(row => isIdentityMerchantResult(row, true))],
  ['merchant_create', 'write', merchant],
  ['merchant_configure', 'write', merchant],
  ['merchant_set_enabled', 'write', merchant],
  ['invite_issue', 'write', expiring],
  ['owner_session_create', 'write', value => keys(value, ['expiresAtMs', 'merchant'])
    && time(value.expiresAtMs) && optionalMerchant(value.merchant)],
  ['owner_session_get', 'read', value => value === null || keys(value, ['appId', 'openId', 'expiresAtMs', 'merchant'])
    && appId(value.appId) && typeof value.openId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value.openId)
    && time(value.expiresAtMs) && optionalMerchant(value.merchant)],
  ['invite_redeem', 'write', value => keys(value, ['merchantId']) && identityId(value.merchantId)],
  ['owner_session_revoke', 'write', empty],
  ['owner_sessions_revoke', 'write', empty],
  ['platform_contact_get', 'read', contact],
  ['platform_contact_save', 'write', value => contact(value) && value.saved],
  ['admin_operations_get', 'read', operations],
  ['admin_credentials_get', 'read', credentials],
  ['admin_credentials_configure', 'write', value => keys(value, ['epoch']) && epoch(value.epoch)],
  ['admin_session_create', 'write', session],
  ['admin_session_get', 'read', value => value === null || session(value)],
  ['admin_session_revoke', 'write', empty],
];

export const IDENTITY_OPERATIONS = Object.freeze(Object.fromEntries(specifications
  .map(([operation, effect]) => [operation, Object.freeze({ name: `card_identity_v1_${operation}`, effect })])));

export const IDENTITY_RPC_DESCRIPTORS = Object.freeze(specifications.map(([operation, effect, validateResult]) => Object.freeze({
  name: IDENTITY_OPERATIONS[operation].name, effect,
  // Each read remains single-attempt until its SQL authorization/projection
  // has independent single-snapshot proof. No write is retried here.
  retry: 'none',
  maxResponseBytes: operation === 'merchant_list' ? 8 * 1024 * 1024 : 256 * 1024,
  allow204: false, allowNull: ['owner_session_get', 'admin_credentials_get', 'admin_session_get'].includes(operation),
  allowArray: operation === 'merchant_list', allowScalar: false, validateResult,
})));

export function createIdentityRpcRegistry() { return createRpcRegistry(IDENTITY_RPC_DESCRIPTORS); }
