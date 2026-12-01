import { MerchantStoreError } from '../errors.mjs';
import { ERROR_PROTOCOL_PREFIX, controlledRequestId } from './error-protocol.mjs';
import { decodeApplicationError } from './business-errors.mjs';

export const RUNTIME_ERROR_TUPLES = Object.freeze([
  ['runtime_operation_expired', '当前操作已过期，请重新发起。'],
  ['runtime_operation_sealed', '当前操作已封存，请重新发起。'],
  ['runtime_page_changed', '资料已更新，请重新读取。'],
].map(([code, message]) => Object.freeze({ code, messageKey: 'default', status: 409, message })));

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
    if (status !== 409 || !payload || typeof payload !== 'object' || Array.isArray(payload)
      || !['DATABASE_PT409', 'PT409'].includes(payload.code) || typeof payload.message !== 'string'
      || !payload.message.startsWith(ERROR_PROTOCOL_PREFIX)) return null;
    const suffix = payload.message.slice(ERROR_PROTOCOL_PREFIX.length);
    if (Buffer.byteLength(suffix) > 2048) return null;
    // Count source keys as well as parsed keys: JSON.parse alone hides duplicates.
    const fields = [...suffix.matchAll(/"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"\s*:/g)];
    const value = JSON.parse(suffix);
    if (fields.length !== 2 || !value || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'code,messageKey'
      || value.messageKey !== 'default' || !RUNTIME_ERROR_TUPLES.some(tuple => tuple.code === value.code)) return null;
    const error = runtimeError(value.code), requestId = controlledRequestId(payload.requestId);
    if (requestId !== undefined) error.requestId = requestId;
    return error;
  } catch { return null; }
}
