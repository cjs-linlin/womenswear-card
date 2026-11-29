import { createHash, randomBytes } from 'node:crypto';

const digest = value => createHash('sha256').update(value).digest('hex');
const validToken = token => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);

export function assertLocalAuthenticationMode(database, authMode) {
  if (authMode !== 'development') return;
  const hasTable = name => Boolean(database.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name));
  const sealed = hasTable('local_authentication_policy')
    && database.prepare("SELECT 1 FROM local_authentication_policy WHERE auth_kind='wechat'").get();
  const hasRealIdentity = hasTable('wechat_identities') && database.prepare('SELECT 1 FROM wechat_identities LIMIT 1').get();
  const hasRealSession = hasTable('wechat_sessions') && database.prepare('SELECT 1 FROM wechat_sessions LIMIT 1').get();
  const inviteColumns = hasTable('activation_invites') ? database.prepare('PRAGMA table_info(activation_invites)').all() : [];
  const hasRealInvite = inviteColumns.some(column => column.name === 'auth_kind')
    && database.prepare("SELECT 1 FROM activation_invites WHERE auth_kind='wechat' LIMIT 1").get();
  if (sealed || hasRealIdentity || hasRealSession || hasRealInvite) {
    throw new Error('真实微信数据库不能用于开发认证，请使用独立测试数据库。');
  }
}

export function initializeLocalWechatAuth(database, authMode) {
  database.exec('BEGIN IMMEDIATE');
  try {
    assertLocalAuthenticationMode(database, authMode);
    const columns = database.prepare('PRAGMA table_info(activation_invites)').all();
    if (!columns.some(column => column.name === 'auth_kind')) {
      database.exec("ALTER TABLE activation_invites ADD COLUMN auth_kind TEXT NOT NULL DEFAULT 'dev'");
    }
    if (!columns.some(column => column.name === 'app_id')) {
      database.exec('ALTER TABLE activation_invites ADD COLUMN app_id TEXT');
    }
    database.exec(`
      CREATE TABLE IF NOT EXISTS local_authentication_policy (
        id INTEGER PRIMARY KEY CHECK (id=1),
        auth_kind TEXT NOT NULL CHECK (auth_kind IN ('development','wechat'))
      );
      CREATE TABLE IF NOT EXISTS wechat_identities (
        app_id TEXT NOT NULL,
        open_id TEXT NOT NULL,
        merchant_id TEXT REFERENCES merchants(id),
        PRIMARY KEY (app_id, open_id)
      );
      CREATE INDEX IF NOT EXISTS wechat_identities_merchant ON wechat_identities(merchant_id, app_id);
      CREATE TABLE IF NOT EXISTS wechat_sessions (
        token_digest TEXT PRIMARY KEY NOT NULL,
        app_id TEXT NOT NULL,
        open_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        revoked_at INTEGER,
        FOREIGN KEY (app_id, open_id) REFERENCES wechat_identities(app_id, open_id)
      );
      CREATE INDEX IF NOT EXISTS wechat_sessions_owner ON wechat_sessions(app_id, open_id);
      CREATE INDEX IF NOT EXISTS wechat_sessions_expiry ON wechat_sessions(expires_at);
    `);
    if (authMode === 'wechat') {
      database.prepare("INSERT INTO local_authentication_policy(id,auth_kind) VALUES(1,'wechat') ON CONFLICT(id) DO UPDATE SET auth_kind='wechat'").run();
    } else {
      database.prepare("INSERT OR IGNORE INTO local_authentication_policy(id,auth_kind) VALUES(1,'development')").run();
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

export function localWechatAuth(database, { transaction, now, StoreError, projectMerchant, requireEnabled }) {
  const denied = () => new StoreError('merchant_session_required', 401, '登录已过期，请重新登录。');
  const merchantQuery = database.prepare(`
    SELECT m.* FROM wechat_identities w
    JOIN merchants m ON m.id=w.merchant_id WHERE w.app_id=? AND w.open_id=?
  `);

  function merchantFor(appId, openId) {
    const row = merchantQuery.get(appId, openId);
    if (!row) return null;
    const merchant = projectMerchant(row);
    requireEnabled(merchant);
    return merchant;
  }

  function getWechatSession(appId, token) {
    if (!validToken(token)) return null;
    const row = database.prepare(`SELECT app_id,open_id,expires_at FROM wechat_sessions
      WHERE token_digest=? AND app_id=? AND expires_at>? AND revoked_at IS NULL`).get(digest(token), appId, now());
    if (!row) return null;
    return { appId: row.app_id, openId: row.open_id, expiresAt: row.expires_at,
      merchant: merchantFor(row.app_id, row.open_id) };
  }

  return {
    getWechatSession,

    createWechatSession(appId, openId, ttlMs) {
      if (!/^wx[0-9a-f]{16}$/.test(appId) || typeof openId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(openId)
        || !Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 86_400_000) {
        throw new StoreError('wechat_configuration_error', 503, '登录服务暂不可用，请稍后重试。');
      }
      return transaction(() => {
        const merchant = merchantFor(appId, openId);
        const time = now();
        database.prepare('DELETE FROM wechat_sessions WHERE expires_at<=? OR revoked_at IS NOT NULL').run(time);
        database.prepare('INSERT OR IGNORE INTO wechat_identities(app_id,open_id) VALUES(?,?)').run(appId, openId);
        const token = randomBytes(32).toString('base64url');
        const expiresAt = time + ttlMs;
        database.prepare('INSERT INTO wechat_sessions(token_digest,app_id,open_id,created_at,expires_at) VALUES(?,?,?,?,?)')
          .run(digest(token), appId, openId, time, expiresAt);
        return { token, expiresAt: new Date(expiresAt).toISOString(), merchant };
      });
    },

    redeemWechatInvite(appId, token, code) {
      if (typeof code !== 'string' || !code.trim() || code.trim().length > 128) {
        throw new StoreError('invalid_invite', 400, '请输入有效开通码。');
      }
      return transaction(() => {
        const session = getWechatSession(appId, token);
        if (!session) throw denied();
        if (session.merchant) throw new StoreError('identity_already_bound', 409, '该微信已绑定账号，请重新登录。');
        const codeDigest = digest(code.trim());
        const invite = database.prepare(`SELECT merchant_id,expires_at,used_at FROM activation_invites
          WHERE code_digest=? AND auth_kind='wechat' AND app_id=?`).get(codeDigest, appId);
        const time = now();
        if (!invite || invite.used_at !== null || invite.expires_at <= time) {
          throw new StoreError('invalid_invite', 400, '开通码无效、已使用或已过期。');
        }
        const merchant = projectMerchant(database.prepare('SELECT * FROM merchants WHERE id=?').get(invite.merchant_id));
        requireEnabled(merchant);
        const changed = database.prepare(`UPDATE wechat_identities SET merchant_id=?
          WHERE app_id=? AND open_id=? AND merchant_id IS NULL`).run(invite.merchant_id, appId, session.openId).changes;
        if (changed !== 1) throw new StoreError('identity_already_bound', 409, '账号信息已更新，请重新登录。');
        database.prepare('UPDATE activation_invites SET used_at=? WHERE code_digest=? AND used_at IS NULL').run(time, codeDigest);
        return { merchantId: invite.merchant_id };
      });
    },

    revokeWechatSession(appId, token) {
      if (!validToken(token)) throw denied();
      database.prepare('UPDATE wechat_sessions SET revoked_at=? WHERE token_digest=? AND app_id=?')
        .run(now(), digest(token), appId);
    },

    revokeMerchantWechatSessions(merchantId) {
      database.prepare(`UPDATE wechat_sessions SET revoked_at=? WHERE EXISTS (
        SELECT 1 FROM wechat_identities w WHERE w.app_id=wechat_sessions.app_id
        AND w.open_id=wechat_sessions.open_id AND w.merchant_id=?)`).run(now(), merchantId);
    },

    listWechatMerchants(appId) {
      return database.prepare(`SELECT m.*,EXISTS (
        SELECT 1 FROM wechat_identities w WHERE w.merchant_id=m.id AND w.app_id=?
      ) AS bound FROM merchants m ORDER BY m.name,m.id`).all(appId)
        .map(row => ({ ...projectMerchant(row), bound: row.bound === 1 }));
    },
  };
}
