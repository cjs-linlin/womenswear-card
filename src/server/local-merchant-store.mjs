import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { initializeLocalMerchantContent, localMerchantContent } from './local-merchant-content.mjs';
import { initializeLocalPlatformContact, localPlatformContact } from './local-platform-contact.mjs';
import { initializeLocalCards, localCards } from './local-cards.mjs';
import { initializeLocalLeads, localLeads } from './local-leads.mjs';
import { initializeLocalNotifications, localNotifications } from './local-notifications.mjs';
import { initializeLocalOperations, localOperations } from './local-ops.mjs';
import { createWeComCredentials } from './wecom-webhook.mjs';
import { assertLocalAuthenticationMode, initializeLocalWechatAuth, localWechatAuth } from './local-wechat-auth.mjs';
import { isMerchantExpired, resolveUiConfig, UiConfigError, validateExpireAt, validateSceneType, validateUiConfig } from './local-ui-config.mjs';
import { MerchantStoreError } from './storage/errors.mjs';
import { createContentRules } from './storage/domain/content.mjs';
import { initializeLocalAdminContent, localAdminContent } from './local-admin-content.mjs';
import { installLocalMediaQuota } from './local-media-quota.mjs';
import { localContactMode } from './local-contact-mode.mjs';
import { initializeLocalMobileMerchant, localMobileMerchant, revokeMerchantMobileSessions, revokeUnavailableMobileSessions } from './local-mobile-merchant.mjs';
import { initializeLocalVisitorH5, localVisitorH5 } from './local-visitor-h5.mjs';
import { validateAiFlatDailyLimit } from './storage/domain/mobile-ai.mjs';

export { MerchantStoreError } from './storage/errors.mjs';

const INVITE_LIFETIME_MS = 24 * 60 * 60 * 1000;

function requiredText(value, maximumLength, label) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (normalized.length === 0 || normalized.length > maximumLength) {
    throw new MerchantStoreError('invalid_input', 400, `${label}不能为空，且不能超过 ${maximumLength} 个字符。`);
  }
  return normalized;
}

function inviteDigest(code) {
  return createHash('sha256').update(code).digest('hex');
}

function requireMerchant(merchant, time) {
  if (!merchant) {
    throw new MerchantStoreError('merchant_not_found', 404, '账号不存在。');
  }
  const sceneType = merchant.scene_type === 'personal' ? 'personal' : 'merchant';
  const expireAt = merchant.expire_at ?? null;
  return {
    id: merchant.id, name: merchant.name, enabled: merchant.enabled === 1,
    sceneType, expireAt, isExpired: isMerchantExpired(expireAt, time),
    aiFlatDailyLimit: Number(merchant.ai_flat_daily_limit ?? 0),
    uiConfig: resolveUiConfig(sceneType, merchant.ui_config),
  };
}

function requireEnabled(merchant) {
  if (!merchant.enabled) {
    throw new MerchantStoreError('merchant_disabled', 403, '账号工作台已停用。');
  }
  if (merchant.isExpired) throw new MerchantStoreError('merchant_expired', 403, '账号已到期，请联系管理员。');
}

function initializeMerchantConfiguration(database) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const columns = new Set(database.prepare('PRAGMA table_info(merchants)').all().map(column => column.name));
    for (const [name, definition] of [
      ['scene_type', "TEXT NOT NULL DEFAULT 'merchant'"], ['expire_at', 'TEXT'], ['ui_config', 'TEXT'],
      ['ai_flat_daily_limit', 'INTEGER NOT NULL DEFAULT 0'],
    ]) {
      if (!columns.has(name)) database.exec(`ALTER TABLE merchants ADD COLUMN ${name} ${definition}`);
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

// Local development and test persistence. The cloud runtime will use a separate adapter.
export function openLocalMerchantStore(filename, { now = Date.now, sendNotification, wecomEncryptionKey, wecomFetch, authMode = 'development', platformContactDefaults } = {}) {
  const credentials = createWeComCredentials(wecomEncryptionKey);
  const database = new DatabaseSync(filename);
  try {
    assertLocalAuthenticationMode(database, authMode);
    database.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS merchants (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        scene_type TEXT NOT NULL DEFAULT 'merchant',
        expire_at TEXT,
        ui_config TEXT,
        ai_flat_daily_limit INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS company_profiles (
        merchant_id TEXT PRIMARY KEY NOT NULL REFERENCES merchants(id),
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS merchant_users (
        open_id TEXT PRIMARY KEY NOT NULL,
        merchant_id TEXT NOT NULL REFERENCES merchants(id)
      );

      CREATE INDEX IF NOT EXISTS merchant_users_merchant_id ON merchant_users (merchant_id);

      CREATE TABLE IF NOT EXISTS activation_invites (
        code_digest TEXT PRIMARY KEY NOT NULL,
        merchant_id TEXT NOT NULL REFERENCES merchants(id),
        expires_at INTEGER NOT NULL,
        used_at INTEGER
      );
    `);
    initializeMerchantConfiguration(database);
    initializeLocalMerchantContent(database);
    initializeLocalPlatformContact(database);
    initializeLocalCards(database);
    initializeLocalLeads(database);
    initializeLocalNotifications(database);
    initializeLocalOperations(database);
    initializeLocalWechatAuth(database, authMode);
    initializeLocalAdminContent(database);
    initializeLocalMobileMerchant(database);
    initializeLocalVisitorH5(database);
  } catch (error) {
    database.close();
    throw error;
  }

  const merchantById = database.prepare('SELECT * FROM merchants WHERE id = ?');
  const merchantByIdentity = database.prepare(`
    SELECT merchants.*
    FROM merchant_users
    JOIN merchants ON merchants.id = merchant_users.merchant_id
    WHERE merchant_users.open_id = ?
  `);

  let transactionDepth = 0;
  function transaction(operation) {
    const savepoint = transactionDepth ? `ui2_nested_${transactionDepth}` : null;
    database.exec(savepoint ? `SAVEPOINT ${savepoint}` : 'BEGIN IMMEDIATE');
    transactionDepth++;
    try {
      const result = operation();
      database.exec(savepoint ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT');
      return result;
    } catch (error) {
      database.exec(savepoint ? `ROLLBACK TO SAVEPOINT ${savepoint}` : 'ROLLBACK');
      if (savepoint) database.exec(`RELEASE SAVEPOINT ${savepoint}`);
      throw error;
    } finally { transactionDepth--; }
  }

  const operations = localOperations(database, now);
  const projectMerchant = row => requireMerchant(row, now());
  const wechatAuth = localWechatAuth(database, { transaction, now, StoreError: MerchantStoreError, projectMerchant, requireEnabled });
  const store = {
    getMerchant(merchantId) {
      return projectMerchant(merchantById.get(requiredText(merchantId, 128, '账号 ID')));
    },

    getMerchantDetails(merchantId, { appId } = {}) {
      const merchant = store.getMerchant(merchantId);
      const bound = appId
        ? database.prepare('SELECT 1 FROM wechat_identities WHERE merchant_id = ? AND app_id = ? LIMIT 1').get(merchant.id, appId)
        : database.prepare('SELECT 1 FROM merchant_users WHERE merchant_id = ? LIMIT 1').get(merchant.id);
      return { ...merchant, bound: Boolean(bound) };
    },

    listMerchants() {
      return database.prepare(`
        SELECT merchants.*, EXISTS (
          SELECT 1 FROM merchant_users WHERE merchant_users.merchant_id = merchants.id
        ) AS bound
        FROM merchants
        ORDER BY name, id
      `).all().map((merchant) => ({ ...projectMerchant(merchant), bound: merchant.bound === 1 }));
    },

    createMerchant(name, { sceneType = 'merchant', expireAt = null, uiConfig = null } = {}) {
      const merchantName = requiredText(name, 100, '账号名称');
      const scene = validateSceneType(sceneType);
      const expiry = validateExpireAt(expireAt);
      const config = validateUiConfig(uiConfig);
      const id = randomUUID();
      return transaction(() => {
        database.prepare('INSERT INTO merchants (id, name, scene_type, expire_at, ui_config) VALUES (?, ?, ?, ?, ?)')
          .run(id, merchantName, scene, expiry, config === null ? null : JSON.stringify(config));
        database.prepare('INSERT INTO company_profiles (merchant_id, name) VALUES (?, ?)').run(id, merchantName);
        operations.recordAdminOperation('merchant_created', id);
        return store.getMerchant(id);
      });
    },

    // PATCH: omitted fields stay unchanged; uiConfig replaces overrides, null resets the preset.
    updateMerchantConfig(merchantId, input) {
      const id = requiredText(merchantId, 128, '账号 ID');
      const allowed = ['sceneType', 'expireAt', 'uiConfig', 'aiFlatDailyLimit', 'name'];
      if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length
        || Object.keys(input).some(key => !allowed.includes(key))) throw new UiConfigError('请提供有效的账号配置字段。');
      const merchantName = Object.hasOwn(input, 'name') ? requiredText(input.name, 100, '账号名称') : undefined;
      return transaction(() => {
        const current = merchantById.get(id);
        projectMerchant(current);
        if (merchantName !== undefined && Object.keys(input).length === 1) {
          database.prepare('UPDATE merchants SET name = ? WHERE id = ?').run(merchantName, id);
          return store.getMerchant(id);
        }
        revokeUnavailableMobileSessions(database, id, now());
        const scene = Object.hasOwn(input, 'sceneType') ? validateSceneType(input.sceneType) : current.scene_type;
        const expiry = Object.hasOwn(input, 'expireAt') ? validateExpireAt(input.expireAt) : current.expire_at;
        const dailyLimit = Object.hasOwn(input, 'aiFlatDailyLimit')
          ? validateAiFlatDailyLimit(input.aiFlatDailyLimit) : Number(current.ai_flat_daily_limit ?? 0);
        let config = Object.hasOwn(input, 'uiConfig') ? validateUiConfig(input.uiConfig) : undefined;
        if (config !== undefined && current.ui_config) {
          const previousConfig = JSON.parse(current.ui_config);
          const retained = Object.fromEntries(['homeModules', 'catalogPublicGroups', 'navBrandTitle'].filter(key => Object.hasOwn(previousConfig, key)).map(key => [key, previousConfig[key]]));
          if (Object.keys(retained).length) config = { ...(config ?? {}), ...retained };
        }
        database.prepare('UPDATE merchants SET name = ?, scene_type = ?, expire_at = ?, ui_config = ?, ai_flat_daily_limit = ? WHERE id = ?')
          .run(merchantName ?? current.name, scene, expiry, config === undefined ? current.ui_config : config === null ? null : JSON.stringify(config), dailyLimit, id);
        revokeUnavailableMobileSessions(database, id, now());
          operations.recordAdminOperation('content_saved', id);
        return store.getMerchant(id);
      });
    },

    setMerchantEnabled(merchantId, enabled) {
      const id = requiredText(merchantId, 128, '账号 ID');
      if (typeof enabled !== 'boolean') {
        throw new MerchantStoreError('invalid_input', 400, '开通状态必须为布尔值。');
      }
      return transaction(() => {
        const merchant = projectMerchant(merchantById.get(id));
        revokeUnavailableMobileSessions(database, id, now());
        if (merchant.enabled !== enabled) {
          database.prepare('UPDATE merchants SET enabled = ? WHERE id = ?').run(Number(enabled), id);
          operations.recordAdminOperation(enabled ? 'merchant_reactivated' : 'merchant_disabled', id);
        }
        if (!enabled) wechatAuth.revokeMerchantWechatSessions(id);
        if (!enabled) revokeMerchantMobileSessions(database, id, now());
        return { ...merchant, enabled };
      });
    },

    issueInvite(merchantId, { appId } = {}) {
      const id = requiredText(merchantId, 128, '账号 ID');
      if (appId !== undefined && (typeof appId !== 'string' || !/^wx[0-9a-f]{16}$/.test(appId))) {
        throw new MerchantStoreError('invalid_input', 400, '小程序账号配置无效。');
      }
      return transaction(() => {
        requireEnabled(projectMerchant(merchantById.get(id)));
        const code = randomBytes(16).toString('base64url');
        const expiresAt = now() + INVITE_LIFETIME_MS;
        database.prepare(`
          INSERT INTO activation_invites (code_digest, merchant_id, expires_at, auth_kind, app_id) VALUES (?, ?, ?, ?, ?)
        `).run(inviteDigest(code), id, expiresAt, appId ? 'wechat' : 'dev', appId ?? null);
        operations.recordAdminOperation('invite_issued', id);
        return { code, expiresAt: new Date(expiresAt).toISOString() };
      });
    },

    redeemInvite(openId, code) {
      const identity = requiredText(openId, 128, '测试身份');
      const digest = inviteDigest(requiredText(code, 128, '开通码'));
      return transaction(() => {
        const redeemedAt = now();
        const invite = database.prepare(`
          SELECT merchant_id, expires_at, used_at FROM activation_invites WHERE code_digest = ? AND auth_kind = 'dev'
        `).get(digest);
        if (!invite || invite.used_at !== null || invite.expires_at <= redeemedAt) {
          throw new MerchantStoreError('invalid_invite', 400, '开通码无效、已使用或已过期。');
        }
        requireEnabled(projectMerchant(merchantById.get(invite.merchant_id)));
        if (merchantByIdentity.get(identity)) {
          throw new MerchantStoreError('identity_already_bound', 409, '该身份已绑定账号。');
        }
        database.prepare('INSERT INTO merchant_users (open_id, merchant_id) VALUES (?, ?)').run(identity, invite.merchant_id);
        database.prepare('UPDATE activation_invites SET used_at = ? WHERE code_digest = ?').run(redeemedAt, digest);
        return { merchantId: invite.merchant_id, openId: identity };
      });
    },

    findMerchantForIdentity(openId) {
      const identity = requiredText(openId, 128, '测试身份');
      const merchant = merchantByIdentity.get(identity);
      return merchant ? projectMerchant(merchant) : null;
    },

    getCompany(merchantId) {
      const id = requiredText(merchantId, 128, '账号 ID');
      const company = database.prepare(`
        SELECT company_profiles.name, company_profiles.description, merchants.enabled
        FROM company_profiles
        JOIN merchants ON merchants.id = company_profiles.merchant_id
        WHERE merchants.id = ?
      `).get(id);
      if (!company) {
        throw new MerchantStoreError('merchant_not_found', 404, '账号不存在。');
      }
      requireEnabled(store.getMerchant(id));
      return { merchantId: id, name: company.name, description: company.description };
    },

    saveCompany(merchantId, company) {
      const id = requiredText(merchantId, 128, '账号 ID');
      const { name, description } = createContentRules().company(company);
      return transaction(() => {
        requireEnabled(projectMerchant(merchantById.get(id)));
        database.prepare('UPDATE company_profiles SET name = ?, description = ? WHERE merchant_id = ?').run(name, description, id);
        return { merchantId: id, name, description };
      });
    },

    close() {
      database.close();
    },
  };
  const content = localMerchantContent(database, { transaction, getCompany: store.getCompany, getMerchant: store.getMerchant, StoreError: MerchantStoreError, now });
  try {
    const cards = localCards(database, { transaction, content, getMerchant: store.getMerchant, StoreError: MerchantStoreError, now });
    const platform = localPlatformContact(database, { transaction, StoreError: MerchantStoreError, defaults: platformContactDefaults });
    const notifications = localNotifications(database, {
      transaction, StoreError: MerchantStoreError, now, sendNotification, credentials, wecomFetch,
    });
    const leads = localLeads(database, {
      transaction, cards, content, enqueueLeadNotification: notifications.enqueueLeadNotification, StoreError: MerchantStoreError, now,
    });
    const composed = { ...store, ...wechatAuth, ...content, ...cards, ...leads, ...notifications, ...platform,
      getAdminOperations: operations.getAdminOperations };
    const quota = installLocalMediaQuota(database, { StoreError: MerchantStoreError, getMerchant: store.getMerchant });
    composed.uploadMedia = quota.wrapUploadMedia(content.uploadMedia);
    composed.getMediaUsage = quota.getMediaUsage;
    const mobile = localMobileMerchant(database, { transaction, now, store: composed });
    const visitor = localVisitorH5(database, { transaction, now, store: composed, notifications, mobileGetSession: mobile.mobileGetSession });
    return { ...composed, ...mobile, ...visitor, ...localAdminContent(database, { transaction, now, store: composed, operations, quota }),
      ...localContactMode(database, { transaction, getCompany: store.getCompany, getUiConfigV2: content.getUiConfigV2 }) };
  } catch (error) {
    // A failed startup backfill must not leave an open database or a partially usable store.
    database.close();
    throw error;
  }
}
