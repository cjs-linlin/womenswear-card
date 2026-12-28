import { MerchantStoreError } from '../errors.mjs';
import { ERROR_PROTOCOL_PREFIX, controlledRequestId } from './error-protocol.mjs';

export const MOBILE_ERROR_TUPLES = Object.freeze([
  Object.freeze({ code: 'mobile_rpc_invalid', messageKey: 'default', status: 400,
    message: '手机存储请求格式不正确。' }),
  Object.freeze({ code: 'invalid_mobile_input', messageKey: 'default', status: 400,
    message: '请检查填写内容。' }),
  Object.freeze({ code: 'mobile_session_required', messageKey: 'default', status: 401,
    message: '登录已过期，请重新登录。' }),
  Object.freeze({ code: 'mobile_login_failed', messageKey: 'default', status: 401,
    message: '手机号或密码不正确。' }),
  Object.freeze({ code: 'mobile_phone_in_use', messageKey: 'default', status: 409,
    message: '该手机号已用于其他账号。' }),
  Object.freeze({ code: 'mobile_featured_unavailable', messageKey: 'default', status: 409,
    message: '请先上架款式。' }),
  Object.freeze({ code: 'mobile_featured_full', messageKey: 'default', status: 409,
    message: '主打款式已满，请先移除一项。' }),
  Object.freeze({ code: 'ai_quota_not_enabled', messageKey: 'default', status: 403,
    message: '当前账号尚未开通 AI 平拍额度。' }),
  Object.freeze({ code: 'ai_quota_exhausted', messageKey: 'default', status: 429,
    message: '今日 AI 平拍额度已用完，请明天再试。' }),
  Object.freeze({ code: 'ai_job_not_found', messageKey: 'default', status: 404,
    message: 'AI 平拍任务不存在。' }),
  Object.freeze({ code: 'ai_reservation_not_found', messageKey: 'default', status: 404,
    message: 'AI 平拍预留不存在。' }),
  Object.freeze({ code: 'ai_job_conflict', messageKey: 'default', status: 409,
    message: 'AI 平拍任务状态已变化，请刷新后重试。' }),
  Object.freeze({ code: 'ai_pipeline_not_found', messageKey: 'default', status: 404,
    message: 'AI 上新任务不存在。' }),
  Object.freeze({ code: 'ai_pipeline_conflict', messageKey: 'default', status: 409,
    message: 'AI 上新任务状态已变化，请刷新后重试。' }),
  Object.freeze({ code: 'ai_pipeline_queue_full', messageKey: 'default', status: 429,
    message: 'AI 上新排队任务已达上限，请稍后再试。' }),
]);

const byCode = new Map(MOBILE_ERROR_TUPLES.map(tuple => [tuple.code, tuple]));
const JSON_STRING = '"(?:[^"\\\\\\u0000-\\u001f]|\\\\(?:["\\\\/bfnrt]|u[0-9a-fA-F]{4}))*"';
const TWO_STRING_FIELDS = new RegExp('^\\s*\\{\\s*' + JSON_STRING + '\\s*:\\s*' + JSON_STRING
  + '\\s*,\\s*' + JSON_STRING + '\\s*:\\s*' + JSON_STRING + '\\s*\\}\\s*$');

export function decodeMobileError(input = {}) {
  try {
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
    const error = new MerchantStoreError(tuple.code, tuple.status, tuple.message);
    const requestId = controlledRequestId(payload.requestId);
    if (requestId !== undefined) error.requestId = requestId;
    return error;
  } catch { return null; }
}
