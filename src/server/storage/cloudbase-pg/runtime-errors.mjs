import { MerchantStoreError } from '../errors.mjs';
import { ERROR_PROTOCOL_PREFIX, controlledRequestId } from './error-protocol.mjs';
import { decodeApplicationError } from './business-errors.mjs';

export const RUNTIME_ERROR_TUPLES = Object.freeze([
  ['runtime_operation_expired', '当前操作已过期，请重新发起。'],
  ['runtime_operation_sealed', '当前操作已封存，请重新发起。'],
  ['runtime_page_changed', '资料已更新，请重新读取。'],
  ['quota_exceeded', '媒体空间不足，请清理后重试。', 413],
  ['media_usage_unavailable', '暂时无法核实媒体用量，请稍后重试。', 503],
  ['preview_not_found', '预览已失效。', 404],
].map(([code, message, status = 409]) => Object.freeze({ code, messageKey: 'default', status, message })));

export function runtimeError(code) {
  const value = RUNTIME_ERROR_TUPLES.find(value => value.code === code);
  if (!value) return new MerchantStoreError('business_rpc_invalid', 400, '业务存储请求格式不正确。');
  return new MerchantStoreError(value.code, value.status, value.message);
}

export function decodeRuntimeError(input = {}) {
  const previous = decodeApplicationError(input);
  if (previous) return previous;
  try {
    const { status, payload } = input;
    if (!RUNTIME_ERROR_TUPLES.some(tuple => tuple.status === status) || !payload || typeof payload !== 'object' || Array.isArray(payload)
      || ![`DATABASE_PT${status}`, `PT${status}`].includes(payload.code) || typeof payload.message !== 'string'
      || !payload.message.startsWith(ERROR_PROTOCOL_PREFIX)) return null;
    const suffix = payload.message.slice(ERROR_PROTOCOL_PREFIX.length);
    if (Buffer.byteLength(suffix) > 2048) return null;
    // Count source keys as well as parsed keys: JSON.parse alone hides duplicates.
    const fields = [...suffix.matchAll(/"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"\s*:/g)];
    const value = JSON.parse(suffix);
    if (fields.length !== 2 || !value || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'code,messageKey'
      || value.messageKey !== 'default' || !RUNTIME_ERROR_TUPLES.some(tuple => tuple.code === value.code && tuple.status === status)) return null;
    const error = runtimeError(value.code), requestId = controlledRequestId(payload.requestId);
    if (requestId !== undefined) error.requestId = requestId;
    return error;
  } catch { return null; }
}
