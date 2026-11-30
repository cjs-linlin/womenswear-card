import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { lstat, mkdir, realpath, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const SCRYPT_OPTIONS = Object.freeze({ N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
const HASH_PREFIX = 'scrypt$32768$8$3$';
const COOKIE_NAME = 'card_admin_session';
const DEFAULT_TTL_MS = 60 * 60 * 1000;
const APPLICATION_ID = 0x4341444d;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export class AdminAuthError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'AdminAuthError';
    this.status = status;
    this.code = code;
  }
}

const configurationError = () => new AdminAuthError(503, 'admin_configuration_error',
  '管理员登录未正确配置，请设置 ADMIN_USERNAME 和 ADMIN_PASSWORD 或 ADMIN_PASSWORD_HASH。');
const sessionRequired = () => new AdminAuthError(401, 'admin_session_required', '登录已过期，请重新登录。');
const storeUnavailable = () => new AdminAuthError(503, 'admin_store_unavailable', '管理员会话存储暂不可用，请稍后重试。');
const rateLimited = () => new AdminAuthError(429, 'admin_rate_limited', '登录尝试过于频繁，请稍后重试。');
const digest = value => createHash('sha256').update(value).digest('hex');

function parsePasswordHash(value) {
  if (typeof value !== 'string') throw configurationError();
  const match = /^scrypt\$32768\$8\$3\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{86})$/.exec(value);
  if (!match) throw configurationError();
  const salt = Buffer.from(match[1], 'base64url');
  const key = Buffer.from(match[2], 'base64url');
  if (salt.length !== 16 || key.length !== 64 || salt.toString('base64url') !== match[1]
    || key.toString('base64url') !== match[2]) throw configurationError();
  return { salt, key };
}

function validConfiguredPassword(password) {
  return typeof password === 'string' && password.length >= 12 && password.length <= 128
    && password.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(password);
}

export async function hashAdminPassword(password) {
  if (!validConfiguredPassword(password)) throw configurationError();
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, 64, SCRYPT_OPTIONS);
  return `${HASH_PREFIX}${salt.toString('base64url')}$${key.toString('base64url')}`;
}

async function verifyPassword(password, verifier) {
  const { salt, key } = parsePasswordHash(verifier);
  const supplied = await deriveKey(password, salt, key.length, SCRYPT_OPTIONS);
  return timingSafeEqual(supplied, key);
}

export function validateAdminConfiguration(input = {}, {
  production = process.env.NODE_ENV === 'production', businessFilename,
} = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw configurationError();
  const allowed = new Set(['username', 'password', 'passwordHash', 'sessionFilename', 'publicOrigin', 'sessionTtlMs']);
  if (Object.keys(input).some(key => !allowed.has(key))) throw configurationError();
  if (Object.keys(input).length === 0) {
    if (production) throw configurationError();
    return { enabled: false };
  }
  const { username, password, passwordHash, sessionFilename, publicOrigin } = input;
  if (typeof username !== 'string' || !username.trim() || username.trim().length > 100
    || /[\x00-\x1f\x7f]/.test(username)) throw configurationError();
  if ((password !== undefined) === (passwordHash !== undefined)) throw configurationError();
  if (password !== undefined && !validConfiguredPassword(password)) throw configurationError();
  if (passwordHash !== undefined) parsePasswordHash(passwordHash);
  if (sessionFilename !== undefined && (typeof sessionFilename !== 'string' || !sessionFilename.trim()
    || sessionFilename.includes('\0') || (production && sessionFilename === ':memory:'))) throw configurationError();
  if (sessionFilename !== undefined && sessionFilename !== ':memory:' && typeof businessFilename === 'string') {
    const pathKey = value => process.platform === 'win32' ? value.toLowerCase() : value;
    if (pathKey(resolve(sessionFilename)) === pathKey(resolve(businessFilename))) throw configurationError();
  }
  const sessionTtlMs = input.sessionTtlMs ?? DEFAULT_TTL_MS;
  if (!Number.isSafeInteger(sessionTtlMs) || sessionTtlMs < 1 || sessionTtlMs > 86_400_000) throw configurationError();
  if (publicOrigin !== undefined) {
    if (typeof publicOrigin !== 'string') throw configurationError();
    let origin;
    try { origin = new URL(publicOrigin); } catch { throw configurationError(); }
    if (origin.origin !== publicOrigin || origin.username || origin.password
      || !['http:', 'https:'].includes(origin.protocol)
      || (origin.protocol === 'http:' && (production || !['127.0.0.1', 'localhost'].includes(origin.hostname)))) {
      throw configurationError();
    }
  } else if (production) {
    throw configurationError();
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
    if (typeof seconds !== 'string' || !/^[1-9]\d{0,4}$/.test(seconds)) throw configurationError();
    configuration.sessionTtlMs = Number(seconds) * 1000;
  }
  validateAdminConfiguration(configuration);
  return configuration;
}

async function optionalFileInformation(filename) {
  try {
    const [canonical, information, link] = await Promise.all([realpath(filename), stat(filename, { bigint: true }), lstat(filename)]);
    return { canonical, information, link };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function resolveSessionFilename(configuration, businessFilename) {
  if (configuration.sessionFilename === ':memory:') return ':memory:';
  const businessPath = resolve(businessFilename);
  const sessionPath = resolve(configuration.sessionFilename ?? `${businessPath}.admin-auth.sqlite`);
  const pathKey = value => process.platform === 'win32' ? value.toLowerCase() : value;
  if (pathKey(sessionPath) === pathKey(businessPath)) throw configurationError();
  const [business, session] = await Promise.all([optionalFileInformation(businessPath), optionalFileInformation(sessionPath)]);
  if (session && (!session.information.isFile() || session.link.isSymbolicLink())) throw configurationError();
  if (business && session && (pathKey(business.canonical) === pathKey(session.canonical)
    || (business.information.dev === session.information.dev && business.information.ino === session.information.ino))) {
    throw configurationError();
  }
  await mkdir(dirname(sessionPath), { recursive: true });
  return sessionPath;
}

function readToken(request) {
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

function cookieAttributes(configuration, request) {
  const secure = request.socket.encrypted === true || configuration.publicOrigin?.startsWith('https://');
  return `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

function checkOrigin(configuration, request) {
  const expected = configuration.publicOrigin
    ?? `${request.socket.encrypted === true ? 'https' : 'http'}://${request.headers.host}`;
  const supplied = request.headers.origin;
  if ((!SAFE_METHODS.has(request.method) && supplied === undefined)
    || (supplied !== undefined && supplied !== expected)
    || ['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])) {
    throw new AdminAuthError(403, 'admin_origin_denied', '请从管理后台页面执行此操作。');
  }
}

function disabledAuth() {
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

export async function openLocalAdminAuth({ configuration = {}, businessFilename, now = Date.now } = {}) {
  const settings = validateAdminConfiguration(configuration, { businessFilename });
  if (!settings.enabled) return disabledAuth();
  if (typeof businessFilename !== 'string' || !businessFilename.trim()) throw configurationError();
  let database;
  try {
    const filename = await resolveSessionFilename(settings, businessFilename);
    database = new DatabaseSync(filename);
    const applicationId = database.prepare('PRAGMA application_id').get().application_id;
    const objects = database.prepare('SELECT name FROM sqlite_schema').all();
    if ((applicationId !== 0 && applicationId !== APPLICATION_ID) || (applicationId === 0 && objects.length > 0)) {
      throw configurationError();
    }
    database.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA application_id = ${APPLICATION_ID};
      CREATE TABLE IF NOT EXISTS admin_credentials (
        id INTEGER PRIMARY KEY CHECK (id=1),
        username TEXT NOT NULL,
        password_verifier TEXT NOT NULL,
        credential_source TEXT NOT NULL,
        credential_epoch TEXT NOT NULL,
        session_policy TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS admin_sessions (
        token_digest TEXT PRIMARY KEY NOT NULL,
        credential_epoch TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS admin_sessions_expiry ON admin_sessions(expires_at);
    `);
    const existing = database.prepare('SELECT * FROM admin_credentials WHERE id=1').get();
    const source = settings.password === undefined ? 'hash' : 'password';
    const policy = JSON.stringify([settings.publicOrigin ?? null, settings.sessionTtlMs]);
    let unchanged = false;
    if (existing) {
      parsePasswordHash(existing.password_verifier);
      unchanged = existing.username === settings.username && existing.credential_source === source && existing.session_policy === policy;
      if (unchanged) unchanged = source === 'hash' ? existing.password_verifier === settings.passwordHash
        : await verifyPassword(settings.password, existing.password_verifier);
    }
    const verifier = unchanged ? existing.password_verifier : settings.passwordHash ?? await hashAdminPassword(settings.password);
    const epoch = unchanged ? existing.credential_epoch : randomBytes(32).toString('base64url');
    if (!unchanged) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const current = database.prepare('SELECT credential_epoch FROM admin_credentials WHERE id=1').get();
        if (current?.credential_epoch !== existing?.credential_epoch) throw storeUnavailable();
        database.prepare(`INSERT INTO admin_credentials(id,username,password_verifier,credential_source,credential_epoch,session_policy)
          VALUES(1,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET username=excluded.username,
          password_verifier=excluded.password_verifier,credential_source=excluded.credential_source,
          credential_epoch=excluded.credential_epoch,session_policy=excluded.session_policy`)
          .run(settings.username, verifier, source, epoch, policy);
        database.exec('DELETE FROM admin_sessions; COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    }

    const admin = Object.freeze({ id: settings.username, displayName: settings.username });
    const windows = new Map();
    let activeKdfs = 0, closed = false;
    function limit(key, maximum) {
      const time = now();
      for (const [id, window] of windows) if (window.until <= time) windows.delete(id);
      const window = windows.get(key) ?? { until: time + 60_000, count: 0 };
      if (window.count >= maximum) throw rateLimited();
      window.count++;
      windows.set(key, window);
    }

    return {
      enabled: true,
      readToken,
      checkOrigin: request => checkOrigin(settings, request),
      checkLoginAttempt(request) {
        checkOrigin(settings, request);
        limit('global', 30);
        limit(`ip:${request.socket.remoteAddress ?? 'unknown'}`, 10);
      },
      async login(input, previousToken = '') {
        const allowed = new Set(['username', 'account', 'password']);
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.has(key))
          || (input.username !== undefined && typeof input.username !== 'string')
          || (input.account !== undefined && typeof input.account !== 'string')
          || (input.username !== undefined && input.account !== undefined && input.username.trim() !== input.account.trim())
          || typeof input.password !== 'string' || !input.password || input.password.length > 128
          || /[\x00-\x1f\x7f]/.test(input.password)) {
          throw new AdminAuthError(400, 'invalid_admin_login', '请输入有效的管理员账号和密码。');
        }
        const username = (input.username ?? input.account ?? '').trim();
        if (!username || username.length > 100 || /[\x00-\x1f\x7f]/.test(username)) {
          throw new AdminAuthError(400, 'invalid_admin_login', '请输入有效的管理员账号和密码。');
        }
        if (activeKdfs >= 2) throw rateLimited();
        activeKdfs++;
        let passwordMatches;
        try {
          passwordMatches = await verifyPassword(input.password, verifier);
        } catch {
          throw storeUnavailable();
        } finally {
          activeKdfs--;
        }
        const accountMatches = timingSafeEqual(Buffer.from(digest(username), 'hex'), Buffer.from(digest(settings.username), 'hex'));
        if (!accountMatches || !passwordMatches) {
          throw new AdminAuthError(401, 'invalid_admin_credentials', '账号或密码不正确。');
        }
        const token = randomBytes(32).toString('base64url');
        const time = now(), expiresAt = time + settings.sessionTtlMs;
        database.exec('BEGIN IMMEDIATE');
        try {
          const current = database.prepare('SELECT credential_epoch FROM admin_credentials WHERE id=1').get();
          if (current?.credential_epoch !== epoch) throw storeUnavailable();
          database.prepare('DELETE FROM admin_sessions WHERE expires_at<=?').run(time);
          if (TOKEN_PATTERN.test(previousToken)) database.prepare('DELETE FROM admin_sessions WHERE token_digest=?').run(digest(previousToken));
          database.prepare('INSERT INTO admin_sessions(token_digest,credential_epoch,created_at,expires_at) VALUES(?,?,?,?)')
            .run(digest(token), epoch, time, expiresAt);
          database.exec('COMMIT');
        } catch (error) {
          database.exec('ROLLBACK');
          if (error instanceof AdminAuthError) throw error;
          throw storeUnavailable();
        }
        return { token, expiresAt, admin };
      },
      requireSession(request) {
        const token = readToken(request);
        if (!token) throw sessionRequired();
        const session = database.prepare(`SELECT expires_at FROM admin_sessions WHERE token_digest=?
          AND credential_epoch=? AND expires_at>? AND EXISTS (
            SELECT 1 FROM admin_credentials WHERE id=1 AND credential_epoch=?)`).get(digest(token), epoch, now(), epoch);
        if (!session) throw sessionRequired();
        return { admin, expiresAt: new Date(session.expires_at).toISOString() };
      },
      revoke(token) {
        if (TOKEN_PATTERN.test(token)) database.prepare('DELETE FROM admin_sessions WHERE token_digest=?').run(digest(token));
      },
      setCookie(token, expiresAt, request) {
        return `${COOKIE_NAME}=${token}; ${cookieAttributes(settings, request)}; Max-Age=${Math.max(0, Math.ceil((expiresAt - now()) / 1000))}`;
      },
      clearCookie(request) {
        return `${COOKIE_NAME}=; ${cookieAttributes(settings, request)}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
      },
      close() {
        if (!closed) { database.close(); closed = true; }
      },
    };
  } catch (error) {
    database?.close();
    if (error instanceof AdminAuthError) throw error;
    throw storeUnavailable();
  }
}
