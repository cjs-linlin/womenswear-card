import { createHash } from 'node:crypto';
import { MerchantStoreError } from '../errors.mjs';

export const MOBILE_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MOBILE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const MOBILE_PHONE_PATTERN = /^1[3-9][0-9]{9}$/;
export const MOBILE_COOKIE_NAME = 'card_mobile_session';

export const mobileDigest = value => createHash('sha256').update(value).digest('hex');
export const mobileError = (code, status, message) => new MerchantStoreError(code, status, message);
export const invalidMobileInput = () => mobileError('invalid_mobile_input', 400, '请检查填写内容。');
export const mobileSessionRequired = () => mobileError('mobile_session_required', 401, '登录已过期，请重新登录。');
export const mobileLoginFailed = () => mobileError('mobile_login_failed', 401, '手机号或密码不正确。');
export const mobileFeaturedUnavailable = () => mobileError('mobile_featured_unavailable', 409, '请先上架款式。');
export const mobileFeaturedFull = () => mobileError('mobile_featured_full', 409, '主打款式已满，请先移除一项。');
export const mobileRateLimitedForKdf = () => mobileError('mobile_rate_limited', 429, '操作频繁，请稍后重试。');
export const mobileStoreUnavailable = () => mobileError('mobile_store_unavailable', 503, '登录服务暂不可用，请稍后重试。');

// Fixed verifier used so unknown phones perform the same scrypt work as wrong passwords.
export const dummyMobileVerifier = `scrypt$32768$8$3$${Buffer.alloc(16).toString('base64url')}$${Buffer.alloc(64).toString('base64url')}`;

let activeKdfs = 0;

export function mobileShape(value, required, optional = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || required.some(key => !Object.hasOwn(value, key))
    || Object.keys(value).some(key => ![...required, ...optional].includes(key))) throw invalidMobileInput();
  return value;
}

export function mobileLoginInput(value) {
  mobileShape(value, ['phone', 'password']);
  if (typeof value.phone !== 'string' || !MOBILE_PHONE_PATTERN.test(value.phone.trim())
    || typeof value.password !== 'string' || value.password.length < 12 || value.password.length > 128 || !value.password.trim()
    || /[\x00-\x1f\x7f]/.test(value.password)) throw invalidMobileInput();
  return { phone: value.phone.trim(), password: value.password };
}

export async function deriveMobileKdf(operation) {
  if (activeKdfs >= 4) throw mobileRateLimitedForKdf();
  activeKdfs++;
  try { return await operation(); }
  catch (error) {
    if (error instanceof MerchantStoreError) throw error;
    throw mobileStoreUnavailable();
  }
  finally { activeKdfs--; }
}

export function readMobileToken(request) {
  if (typeof request?.headers?.cookie !== 'string') return '';
  let token = '', found = false;
  for (const part of request.headers.cookie.split(';')) {
    const at = part.indexOf('=');
    if (at < 0 || part.slice(0, at).trim() !== MOBILE_COOKIE_NAME) continue;
    if (found) return '';
    found = true;
    token = part.slice(at + 1).trim();
  }
  return MOBILE_TOKEN_PATTERN.test(token) ? token : '';
}
