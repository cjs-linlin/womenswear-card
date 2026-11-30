import { AdminAuthError } from '../domain/admin-auth.mjs';
import { MerchantStoreError } from '../errors.mjs';
import { ERROR_PROTOCOL_PREFIX, controlledRequestId, decodeBusinessError } from './error-protocol.mjs';

export const ADMIN_ERROR_TUPLES = Object.freeze([
  ['invalid_admin_login', 400, '请输入有效的管理员账号和密码。'],
  ['invalid_admin_credentials', 401, '账号或密码不正确。'],
  ['admin_session_required', 401, '登录已过期，请重新登录。'],
  ['admin_origin_denied', 403, '请从管理后台页面执行此操作。'],
  ['admin_rate_limited', 429, '登录尝试过于频繁，请稍后重试。'],
  ['admin_configuration_error', 503, '管理员登录未正确配置，请设置 ADMIN_USERNAME 和 ADMIN_PASSWORD 或 ADMIN_PASSWORD_HASH。'],
  ['admin_store_unavailable', 503, '管理员会话存储暂不可用，请稍后重试。'],
].map(([code, status, message]) => Object.freeze({ code, messageKey: 'default', status, message })));

export const IDENTITY_ERROR_TUPLES = Object.freeze([
  Object.freeze({ code: 'idempotency_conflict', messageKey: 'default', status: 409,
    message: '当前操作标识已用于其他请求，请重新发起操作。' }),
  Object.freeze({ code: 'identity_rpc_invalid', messageKey: 'default', status: 400,
    message: '身份存储请求格式不正确。' }),
  Object.freeze({ code: 'storage_capability_unimplemented', messageKey: 'default', status: 503,
    message: '该存储能力尚未实现。' }),
]);

const byCode = new Map([...ADMIN_ERROR_TUPLES, ...IDENTITY_ERROR_TUPLES].map(tuple => [tuple.code, tuple]));
const adminCodes = new Set(ADMIN_ERROR_TUPLES.map(tuple => tuple.code));
const JSON_STRING = '"(?:[^"\\\\\\u0000-\\u001f]|\\\\(?:["\\\\/bfnrt]|u[0-9a-fA-F]{4}))*"';
const TWO_STRING_FIELDS = new RegExp('^\\s*\\{\\s*' + JSON_STRING + '\\s*:\\s*' + JSON_STRING
  + '\\s*,\\s*' + JSON_STRING + '\\s*:\\s*' + JSON_STRING + '\\s*\\}\\s*$');

// The extension is opt-in for the B4 fixture. The original 201-tuple decoder
// remains the default for the production transport and every existing caller.
export function decodeIdentityError(input = {}) {
  try {
    const legacy = decodeBusinessError(input);
    if (legacy) return legacy;
    const { status, payload } = input;
    if (!Number.isInteger(status) || status < 400 || status > 599
      || !payload || typeof payload !== 'object' || Array.isArray(payload)
      || ![`DATABASE_PT${status}`, `PT${status}`].includes(payload.code)
      || typeof payload.message !== 'string' || !payload.message.startsWith(ERROR_PROTOCOL_PREFIX)) return null;
    const suffix = payload.message.slice(ERROR_PROTOCOL_PREFIX.length);
    if (Buffer.byteLength(suffix, 'utf8') > 2048 || !TWO_STRING_FIELDS.test(suffix)) return null;
    const envelope = JSON.parse(suffix);
    if (Object.keys(envelope).length !== 2 || !Object.hasOwn(envelope, 'code')
      || !Object.hasOwn(envelope, 'messageKey') || typeof envelope.code !== 'string'
      || typeof envelope.messageKey !== 'string') return null;
    const tuple = byCode.get(envelope.code);
    if (!tuple || tuple.messageKey !== envelope.messageKey || tuple.status !== status) return null;
    const error = adminCodes.has(tuple.code)
      ? new AdminAuthError(tuple.status, tuple.code, tuple.message)
      : new MerchantStoreError(tuple.code, tuple.status, tuple.message);
    const requestId = controlledRequestId(payload.requestId);
    if (requestId !== undefined) error.requestId = requestId;
    return error;
  } catch { return null; }
}
