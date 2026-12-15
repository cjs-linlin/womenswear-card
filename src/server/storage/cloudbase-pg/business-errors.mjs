import { MerchantStoreError } from '../errors.mjs';
import { ERROR_PROTOCOL_PREFIX, controlledRequestId } from './error-protocol.mjs';
import { decodeIdentityError } from './identity-errors.mjs';
import { decodeMobileError } from './mobile-errors.mjs';
import { VISITOR_ERROR_TUPLES } from '../domain/visitor-h5.mjs';

export const BUSINESS_EXTENSION_ERROR_TUPLES = Object.freeze([
  ['business_rpc_invalid', 400, '业务存储请求格式不正确。'],
  ['business_source_changed', 409, '资料已更新，请重试当前操作。'],
  ['development_auth_disabled', 403, '当前存储后端不支持开发身份。'],
  ['blob_store_unavailable', 503, '私有文件存储暂不可用。'],
].map(([code, status, message]) => Object.freeze({ code, messageKey: 'default', status, message }))
  .concat(VISITOR_ERROR_TUPLES.map(({ code, messageKey, status, message }) =>
    Object.freeze({ code, messageKey, status, message }))));

const tuples = new Map(BUSINESS_EXTENSION_ERROR_TUPLES.map(tuple => [tuple.code, tuple]));
const JSON_STRING = '"(?:[^"\\\\\\u0000-\\u001f]|\\\\(?:["\\\\/bfnrt]|u[0-9a-fA-F]{4}))*"';
const TWO_FIELDS = new RegExp('^\\s*\\{\\s*' + JSON_STRING + '\\s*:\\s*' + JSON_STRING
  + '\\s*,\\s*' + JSON_STRING + '\\s*:\\s*' + JSON_STRING + '\\s*\\}\\s*$');

export function businessError(code) {
  const tuple = tuples.get(code) ?? tuples.get('business_rpc_invalid');
  return new MerchantStoreError(tuple.code, tuple.status, tuple.message);
}

// Only finite tuples are added. Legacy 201 entries and administrator identity
// stay in their original decoders; DETAIL/HINT and raw database text stay out.
export function decodeApplicationError(input = {}) {
  try {
    const original = decodeIdentityError(input);
    if (original) return original;
    const mobile = decodeMobileError(input);
    if (mobile) return mobile;
    const { status, payload } = input;
    if (!Number.isInteger(status) || !payload || typeof payload !== 'object' || Array.isArray(payload)
      || ![`DATABASE_PT${status}`, `PT${status}`].includes(payload.code)
      || typeof payload.message !== 'string' || !payload.message.startsWith(ERROR_PROTOCOL_PREFIX)) return null;
    const suffix = payload.message.slice(ERROR_PROTOCOL_PREFIX.length);
    if (Buffer.byteLength(suffix, 'utf8') > 2048 || !TWO_FIELDS.test(suffix)) return null;
    const decoded = JSON.parse(suffix);
    if (Object.keys(decoded).length !== 2 || !Object.hasOwn(decoded, 'code') || !Object.hasOwn(decoded, 'messageKey')
      || typeof decoded.code !== 'string' || typeof decoded.messageKey !== 'string') return null;
    const tuple = tuples.get(decoded.code);
    if (!tuple || tuple.messageKey !== decoded.messageKey || tuple.status !== status) return null;
    const result = businessError(tuple.code);
    const requestId = controlledRequestId(payload.requestId);
    if (requestId !== undefined) result.requestId = requestId;
    return result;
  } catch { return null; }
}
