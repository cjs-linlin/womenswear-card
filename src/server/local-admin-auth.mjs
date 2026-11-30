import { randomBytes, timingSafeEqual } from 'node:crypto';
import { lstat, mkdir, realpath, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  AdminAuthError, COOKIE_NAME, TOKEN_PATTERN, configurationError, sessionRequired, storeUnavailable, rateLimited, digest,
  parsePasswordHash, verifyPassword, validateAdminConfiguration, hashAdminPassword,
  readToken, cookieAttributes, checkOrigin, disabledAuth,
} from './storage/domain/admin-auth.mjs';

export { AdminAuthError, hashAdminPassword, validateAdminConfiguration, readAdminConfiguration } from './storage/domain/admin-auth.mjs';

const APPLICATION_ID = 0x4341444d;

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
