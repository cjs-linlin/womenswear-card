import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { markConfigurationRule } from '../../configuration-diagnostics.mjs';

const deriveKey = promisify(scrypt);
const SCRYPT_OPTIONS = Object.freeze({ N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
const HASH_PREFIX = 'scrypt$32768$8$3$';
export const COOKIE_NAME = 'card_admin_session';
const DEFAULT_TTL_MS = 60 * 60 * 1000;
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export class AdminAuthError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'AdminAuthError';
    this.status = status;
    this.code = code;
  }
}

export const configurationError = rule => markConfigurationRule(new AdminAuthError(503, 'admin_configuration_error',
  '管理员登录未正确配置，请设置 ADMIN_USERNAME 和 ADMIN_PASSWORD 或 ADMIN_PASSWORD_HASH。'), rule);
export const sessionRequired = () => new AdminAuthError(401, 'admin_session_required', '登录已过期，请重新登录。');
export const storeUnavailable = () => new AdminAuthError(503, 'admin_store_unavailable', '管理员会话存储暂不可用，请稍后重试。');
export const rateLimited = () => new AdminAuthError(429, 'admin_rate_limited', '登录尝试过于频繁，请稍后重试。');
export const digest = value => createHash('sha256').update(value).digest('hex');

export function parsePasswordHash(value) {
  if (typeof value !== 'string') throw configurationError('ADMIN_PASSWORD_HASH');
  const match = /^scrypt\$32768\$8\$3\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{86})$/.exec(value);
  if (!match) throw configurationError('ADMIN_PASSWORD_HASH');
  const salt = Buffer.from(match[1], 'base64url');
  const key = Buffer.from(match[2], 'base64url');
  if (salt.length !== 16 || key.length !== 64 || salt.toString('base64url') !== match[1]
    || key.toString('base64url') !== match[2]) throw configurationError('ADMIN_PASSWORD_HASH');
  return { salt, key };
}

function validConfiguredPassword(password, minLength = 12) {
  return typeof password === 'string' && password.length >= minLength && password.length <= 128
    && password.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(password);
}

export async function hashAdminPassword(password) {
  return hashPasswordVerifier(password);
}

export async function hashPasswordVerifier(password, { minLength = 12 } = {}) {
  if (!validConfiguredPassword(password, minLength)) throw configurationError();
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, 64, SCRYPT_OPTIONS);
  return `${HASH_PREFIX}${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password, verifier) {
  const { salt, key } = parsePasswordHash(verifier);
  const supplied = await deriveKey(password, salt, key.length, SCRYPT_OPTIONS);
  return timingSafeEqual(supplied, key);
}

export function validateAdminConfiguration(input = {}, {
  production = process.env.NODE_ENV === 'production', businessFilename,
} = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw configurationError('ADMIN_CONFIGURATION_SHAPE');
  const allowed = new Set(['username', 'password', 'passwordHash', 'sessionFilename', 'publicOrigin', 'sessionTtlMs']);
  if (Object.keys(input).some(key => !allowed.has(key))) throw configurationError('ADMIN_CONFIGURATION_SHAPE');
  if (Object.keys(input).length === 0) {
    if (production) throw configurationError('ADMIN_USERNAME');
    return { enabled: false };
  }
  const { username, password, passwordHash, sessionFilename, publicOrigin } = input;
  if (typeof username !== 'string' || !username.trim() || username.trim().length > 100
    || /[\x00-\x1f\x7f]/.test(username)) throw configurationError('ADMIN_USERNAME');
  if ((password !== undefined) === (passwordHash !== undefined)) throw configurationError('ADMIN_PASSWORD_MODE');
  if (password !== undefined && !validConfiguredPassword(password)) throw configurationError('ADMIN_PASSWORD');
  if (passwordHash !== undefined) parsePasswordHash(passwordHash);
  if (sessionFilename !== undefined && (typeof sessionFilename !== 'string' || !sessionFilename.trim()
    || sessionFilename.includes('\0') || (production && sessionFilename === ':memory:'))) throw configurationError('ADMIN_SESSION_DB_PATH');
  if (sessionFilename !== undefined && sessionFilename !== ':memory:' && typeof businessFilename === 'string') {
    const pathKey = value => process.platform === 'win32' ? value.toLowerCase() : value;
    if (pathKey(resolve(sessionFilename)) === pathKey(resolve(businessFilename))) throw configurationError('ADMIN_SESSION_DB_PATH');
  }
  const sessionTtlMs = input.sessionTtlMs ?? DEFAULT_TTL_MS;
  if (!Number.isSafeInteger(sessionTtlMs) || sessionTtlMs < 1 || sessionTtlMs > 86_400_000) throw configurationError('ADMIN_SESSION_TTL_SECONDS');
  if (publicOrigin !== undefined) {
    if (typeof publicOrigin !== 'string') throw configurationError('ADMIN_PUBLIC_ORIGIN');
    let origin;
    try { origin = new URL(publicOrigin); } catch { throw configurationError('ADMIN_PUBLIC_ORIGIN'); }
    if (origin.origin !== publicOrigin || origin.username || origin.password
      || !['http:', 'https:'].includes(origin.protocol)
      || (origin.protocol === 'http:' && (production || !['127.0.0.1', 'localhost'].includes(origin.hostname)))) {
      throw configurationError('ADMIN_PUBLIC_ORIGIN');
    }
  } else if (production) {
    throw configurationError('ADMIN_PUBLIC_ORIGIN');
  }
  return { enabled: true, username: username.trim(), password, passwordHash, sessionFilename, publicOrigin, sessionTtlMs };
}

export function readAdminConfiguration(environment = process.env) {
  const mapping = {
    ADMIN_USERNAME: 'username', ADMIN_PASSWORD: 'password', ADMIN_PASSWORD_HASH: 'passwordHash',
    ADMIN_SESSION_DB_PATH: 'sessionFilename', ADMIN_PUBLIC_ORIGIN: 'publicOrigin',
  };
  const configuration = {};
  for (const [name, key] of Object.entries(mapping)) {
    if (environment[name] !== undefined) configuration[key] = environment[name];
  }
  if (environment.ADMIN_SESSION_TTL_SECONDS !== undefined) {
    const seconds = environment.ADMIN_SESSION_TTL_SECONDS;
    if (typeof seconds !== 'string' || !/^[1-9]\d{0,4}$/.test(seconds)) throw configurationError('ADMIN_SESSION_TTL_SECONDS');
    configuration.sessionTtlMs = Number(seconds) * 1000;
  }
  validateAdminConfiguration(configuration);
  return configuration;
}

export function readToken(request) {
  const cookie = request.headers.cookie;
  if (typeof cookie !== 'string') return '';
  let token = '', found = false;
  for (const part of cookie.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== COOKIE_NAME) continue;
    if (found) return '';
    found = true;
    token = part.slice(separator + 1).trim();
  }
  return TOKEN_PATTERN.test(token) ? token : '';
}

export function cookieAttributes(configuration, request) {
  const secure = request.socket.encrypted === true || configuration.publicOrigin?.startsWith('https://');
  return `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function checkOrigin(configuration, request) {
  const expected = configuration.publicOrigin
    ?? `${request.socket.encrypted === true ? 'https' : 'http'}://${request.headers.host}`;
  const supplied = request.headers.origin;
  if ((!SAFE_METHODS.has(request.method) && supplied === undefined)
    || (supplied !== undefined && supplied !== expected)
    || ['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])) {
    throw new AdminAuthError(403, 'admin_origin_denied', '请从管理后台页面执行此操作。');
  }
}

export function disabledAuth() {
  return {
    enabled: false,
    checkOrigin: () => {},
    checkLoginAttempt: () => { throw configurationError(); },
    login: async () => { throw configurationError(); },
    requireSession: () => { throw sessionRequired(); },
    readToken,
    revoke: () => {},
    clearCookie: request => `${COOKIE_NAME}=; ${cookieAttributes({}, request)}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`,
    close: () => {},
  };
}

// These checks remain synchronous because callers apply them before reading a
// login body. The limits intentionally match the existing per-process policy.
export function createAdminLoginGuards(settings, now = Date.now) {
  const windows = new Map();
  let activeKdfs = 0;
  function limit(key, maximum) {
    const time = now();
    for (const [id, window] of windows) if (window.until <= time) windows.delete(id);
    const window = windows.get(key) ?? { until: time + 60_000, count: 0 };
    if (window.count >= maximum) throw rateLimited();
    window.count++;
    windows.set(key, window);
  }
  return Object.freeze({
    checkLoginAttempt(request) {
      checkOrigin(settings, request);
      limit('global', 30);
      limit(`ip:${request.socket.remoteAddress ?? 'unknown'}`, 10);
    },
    async derive(operation) {
      if (activeKdfs >= 2) throw rateLimited();
      activeKdfs++;
      try { return await operation(); }
      finally { activeKdfs--; }
    },
    close() { windows.clear(); },
  });
}

export function validateAdminLogin(input) {
  const invalid = () => new AdminAuthError(400, 'invalid_admin_login', '请输入有效的管理员账号和密码。');
  const allowed = new Set(['username', 'account', 'password']);
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.has(key))
    || (input.username !== undefined && typeof input.username !== 'string')
    || (input.account !== undefined && typeof input.account !== 'string')
    || (input.username !== undefined && input.account !== undefined && input.username.trim() !== input.account.trim())
    || typeof input.password !== 'string' || !input.password || input.password.length > 128
    || /[\x00-\x1f\x7f]/.test(input.password)) throw invalid();
  const username = (input.username ?? input.account ?? '').trim();
  if (!username || username.length > 100 || /[\x00-\x1f\x7f]/.test(username)) throw invalid();
  return { username, password: input.password };
}
