// Startup-only metadata. Never retain request arguments, URLs, bodies or errors
// from providers, and never stringify an Error supplied by another layer.
import { configurationRule } from './configuration-diagnostics.mjs';

const metadata = new WeakMap();
const STAGES = new Set([
  'configuration', 'wechat-client', 'storage-factory', 'private-bucket',
  'pg-readiness', 'administrator-bootstrap', 'runtime-contract',
  'http-handler', 'listen', 'notification-worker', 'unclassified',
]);
const CODES = new Set([
  'production_configuration_error', 'storage_configuration_error',
  'storage_backend_unavailable', 'admin_configuration_error', 'admin_store_unavailable',
  'wechat_configuration_error', 'identity_rpc_invalid', 'business_rpc_invalid',
  'idempotency_conflict', 'ERR_MODULE_NOT_FOUND', 'ERR_INVALID_ARG_TYPE',
  'ERR_OUT_OF_RANGE', 'ERR_CRYPTO_INVALID_SCRYPT_PARAMS', 'EADDRINUSE', 'EACCES',
]);
const REASONS = new Set(['timeout', 'network', 'cancelled', 'credentials', 'protocol', 'response_limit']);
const TRANSPORT_CODES = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH',
  'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET', 'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT', 'ERR_TLS_CERT_ALTNAME_INVALID',
]);
const OPERATIONS = Object.freeze([
  ['/v1/storages/bucket/card-business-private', 'bucket-read'],
  ['/v1/rdb/rest/rpc/card_runtime_v2_query', 'pg-readiness'],
  ['/v1/rdb/rest/rpc/card_ui2_v1_read', 'pg-readiness'],
  ['/v1/rdb/rest/rpc/card_identity_v1_admin_credentials_get', 'administrator-read'],
  ['/v1/rdb/rest/rpc/card_identity_v1_admin_credentials_configure', 'administrator-configure'],
]);
const isObject = value => value !== null && (typeof value === 'object' || typeof value === 'function');
function ownValue(value, name) {
  try {
    const property = isObject(value) && Object.getOwnPropertyDescriptor(value, name);
    return property && Object.hasOwn(property, 'value') ? property.value : undefined;
  } catch { return undefined; }
}
function transportCode(error) {
  for (let depth = 0; depth < 4 && isObject(error); depth++) {
    const code = ownValue(error, 'code');
    if (TRANSPORT_CODES.has(code)) return code;
    error = ownValue(error, 'cause');
  }
}
function operationName(target) {
  if (typeof target !== 'string') return 'unclassified';
  try {
    const path = new URL(target).pathname;
    return OPERATIONS.find(([candidate]) => candidate === path)?.[1] ?? 'unclassified';
  } catch { return 'unclassified'; }
}

export function markStartupFailure(error, stage, upstream = {}) {
  if (isObject(error) && !metadata.has(error)) {
    const safe = { stage: STAGES.has(stage) ? stage : 'unclassified' };
    if (OPERATIONS.some(([, name]) => name === upstream.operation)) safe.operation = upstream.operation;
    if (Number.isInteger(upstream.status) && upstream.status >= 200 && upstream.status <= 599) safe.upstreamStatus = upstream.status;
    if (TRANSPORT_CODES.has(upstream.transportCode)) safe.transportCode = upstream.transportCode;
    metadata.set(error, Object.freeze(safe));
  }
  return error;
}

export function describeStartupFailure(error) {
  const detail = { ...(isObject(error) ? metadata.get(error) : undefined) };
  detail.stage ??= 'unclassified';
  const code = ownValue(error, 'code'), reason = ownValue(error, 'reason');
  detail.code = CODES.has(code) ? code : 'unclassified';
  const check = configurationRule(error);
  if (check !== undefined) detail.check = check;
  if (REASONS.has(reason)) detail.reason = reason;
  const transport = transportCode(error);
  if (transport && detail.transportCode === undefined) detail.transportCode = transport;
  return Object.freeze(detail);
}

export function createStartupDiagnostics(initialStage = 'storage-factory') {
  let stage = STAGES.has(initialStage) ? initialStage : 'unclassified', upstream, active = true;
  return Object.freeze({
    enter(value) {
      if (active) { stage = STAGES.has(value) ? value : 'unclassified'; upstream = undefined; }
    },
    wrapFetch(fetchImpl) {
      // Keep constructor validation of invalid injected fetch implementations.
      if (typeof fetchImpl !== 'function') return fetchImpl;
      return async (...args) => {
        if (!active) return fetchImpl(...args);
        const event = { operation: operationName(args[0]) };
        upstream = event;
        try {
          const response = await fetchImpl(...args);
          if (active) {
            try {
              const status = response?.status;
              if (Number.isInteger(status)) event.status = status;
            } catch { /* Diagnostics cannot change the outcome. */ }
          }
          return response;
        } catch (error) {
          if (active) event.transportCode = transportCode(error);
          throw error;
        }
      };
    },
    annotate(error) { return markStartupFailure(error, stage, upstream); },
    stop() { active = false; upstream = undefined; },
  });
}
