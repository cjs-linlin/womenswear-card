import { randomBytes, randomUUID } from 'node:crypto';
import { MerchantStoreError } from './storage/errors.mjs';
import {
  VISITOR_UNLOCK_LIFETIME_MS, VISITOR_RESOURCE_ID_PATTERN, VISITOR_COLUMN_IDS,
  visitorDigest, generateVisitorSlug, generateVisitorToken,
  visitorCardNotFound, visitorMediaNotFound,
  invalidVisitorInput, cloneDefaultQuestionnaire, cloneDefaultShowcase, cloneDefaultVisitorColumns,
  normalizeVisitorCardInput, normalizeVisitorQuestionnaire, normalizeVisitorShowcaseColumns,
  resolveVisitorShowcase, normalizeVisitorAnswers, normalizeVisitorProductQuery,
  normalizeVisitorFavoriteProductIds, resolveVisitorIntentProducts,
  visitorContactView, visitorVisibleTags, visitorProductsForColumn, visitorProductDto,
  enabledHomeMediaIds, visibleProductMediaIds, visitorNotificationPayload,
  isValidVisitorSlug, isValidVisitorToken, isValidVisitorDigest, tagWriteDisabled,
} from './storage/domain/visitor-h5.mjs';

const SETTINGS_SELECT = `SELECT s.*, m.name AS merchant_name, m.enabled AS merchant_enabled,
  m.expire_at AS merchant_expire_at, m.data_version AS merchant_data_version
  FROM visitor_card_settings s JOIN merchants m ON m.id = s.merchant_id`;
const SETTINGS_DEFAULT_QUESTIONNAIRE = JSON.stringify(cloneDefaultQuestionnaire());
const SETTINGS_DEFAULT_SHOWCASE = JSON.stringify(cloneDefaultShowcase());
const DEFAULT_COLUMNS_JSON = JSON.stringify(cloneDefaultVisitorColumns());

export function initializeLocalVisitorH5(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS visitor_card_settings (
      merchant_id TEXT PRIMARY KEY NOT NULL REFERENCES merchants(id),
      slug TEXT NOT NULL UNIQUE CHECK (slug GLOB '[A-Za-z0-9_-]*' AND length(slug) BETWEEN 8 AND 32),
      access_enabled INTEGER NOT NULL DEFAULT 1 CHECK (access_enabled IN (0, 1)),
      poster_style TEXT NOT NULL DEFAULT 'minimal' CHECK (poster_style IN ('minimal', 'gallery', 'single')),
      showcase TEXT NOT NULL DEFAULT '{"mode":"all","tabs":[]}',
      questionnaire TEXT NOT NULL,
      column_names TEXT NOT NULL DEFAULT '${DEFAULT_COLUMNS_JSON}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS visitor_h5_leads (
      id TEXT PRIMARY KEY NOT NULL,
      merchant_id TEXT NOT NULL REFERENCES merchants(id),
      slug TEXT NOT NULL,
      answers TEXT NOT NULL,
      fields TEXT NOT NULL,
      submitted_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS visitor_h5_leads_merchant ON visitor_h5_leads (merchant_id, submitted_at DESC, id);
    CREATE TABLE IF NOT EXISTS visitor_h5_unlocks (
      token_digest TEXT PRIMARY KEY NOT NULL CHECK (length(token_digest) = 64),
      merchant_id TEXT NOT NULL REFERENCES merchants(id),
      slug TEXT NOT NULL,
      lead_id TEXT NOT NULL REFERENCES visitor_h5_leads(id),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      CHECK (expires_at > created_at)
    );
    CREATE INDEX IF NOT EXISTS visitor_h5_unlocks_scope ON visitor_h5_unlocks (slug, token_digest, expires_at);
    CREATE TABLE IF NOT EXISTS visitor_showcase_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      columns TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  database.prepare('INSERT OR IGNORE INTO visitor_showcase_settings (id, columns, updated_at) VALUES (1, ?, ?)')
    .run(DEFAULT_COLUMNS_JSON, Date.now());
  database.exec('BEGIN IMMEDIATE');
  try {
    const columns = new Set(database.prepare('PRAGMA table_info(notification_outbox)').all().map(column => column.name));
    if (!columns.has('visitor_lead_id')) database.exec('ALTER TABLE notification_outbox ADD COLUMN visitor_lead_id TEXT');
    const settingColumns = new Set(database.prepare('PRAGMA table_info(visitor_card_settings)').all().map(column => column.name));
    if (!settingColumns.has('column_names')) {
      database.exec(`ALTER TABLE visitor_card_settings ADD COLUMN column_names TEXT NOT NULL DEFAULT '${DEFAULT_COLUMNS_JSON.replace(/'/g, "''")}'`);
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

export function localVisitorH5(database, { transaction, now = Date.now, store, notifications, mobileGetSession }) {
  const settingsByMerchant = database.prepare('SELECT * FROM visitor_card_settings WHERE merchant_id = ?');
  const settingsBySlug = database.prepare(`${SETTINGS_SELECT} WHERE s.slug = ?`);
  const merchantRow = database.prepare('SELECT * FROM merchants WHERE id = ?');
  const productExists = database.prepare('SELECT 1 FROM catalog_products WHERE merchant_id = ? AND id = ?');
  const unlockLookup = database.prepare(
    'SELECT 1 FROM visitor_h5_unlocks WHERE token_digest = ? AND merchant_id = ? AND slug = ? AND expires_at > ?');
  const featuredLinks = database.prepare('SELECT item_id, product_id FROM mobile_featured_links WHERE merchant_id = ?');

  const parseJson = (value, fallback) => {
    try { const parsed = JSON.parse(value); return parsed ?? fallback; }
    catch { return fallback; }
  };

  function requireMerchant(merchantId) {
    if (!merchantRow.get(merchantId)) {
      throw new MerchantStoreError('merchant_not_found', 404, '账号不存在。');
    }
  }

  function readColumns(merchantId) {
    const row = settingsByMerchant.get(merchantId);
    let parsed = null;
    try { parsed = JSON.parse(row?.column_names ?? ''); } catch { parsed = null; }
    try { return normalizeVisitorShowcaseColumns({ columns: parsed }); }
    catch { return { columns: cloneDefaultVisitorColumns() }; }
  }

  function currentTagIds(merchantId) {
    return new Set(store.listTerms(merchantId, 'tags').items.map(row => row.id));
  }

  function resolveShowcaseFor(merchantId, value, products = visibleProducts(merchantId)) {
    return resolveVisitorShowcase(parseJson(value, null), {
      products,
      knownTagIds: currentTagIds(merchantId),
    });
  }

  function currentTags(merchantId) {
    const rows = store.listTerms(merchantId, 'tags').items;
    const count = database.prepare(`SELECT COUNT(*) AS n FROM catalog_product_tags l
      JOIN catalog_products p ON p.merchant_id = l.merchant_id AND p.id = l.product_id
      WHERE l.merchant_id = ? AND l.tag_id = ? AND p.archived = 0 AND p.deleted_at IS NULL`);
    return rows.map(row => ({ id: row.id, name: row.name, count: Number(count.get(merchantId, row.id).n) }));
  }

  function visibleProducts(merchantId) {
    const rows = database.prepare(`SELECT id, name, sku, description, media_ids, created_at
      FROM catalog_products WHERE merchant_id = ? AND archived = 0 AND deleted_at IS NULL
      ORDER BY created_at DESC, id DESC`).all(merchantId);
    const tags = database.prepare(`SELECT catalog_tags.id FROM catalog_product_tags
      JOIN catalog_tags ON catalog_tags.id = catalog_product_tags.tag_id
      WHERE catalog_product_tags.merchant_id = ? AND product_id = ?
      ORDER BY catalog_tags.name, catalog_tags.id`);
    return rows.map(row => ({
      id: row.id, name: row.name, sku: row.sku, description: row.description,
      tagIds: tags.all(merchantId, row.id).map(tag => tag.id),
      mediaIds: parseJson(row.media_ids, []),
    }));
  }

  function settingsRow(merchantId) {
    const row = settingsByMerchant.get(merchantId);
    if (!row) return null;
    return row;
  }

  function ensureSettings(merchantId, time) {
    let row = settingsRow(merchantId);
    if (row) return row;
    const merchant = merchantRow.get(merchantId);
    if (!merchant) throw new MerchantStoreError('merchant_not_found', 404, '账号不存在。');
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const slug = generateVisitorSlug(randomBytes(16));
      if (database.prepare('SELECT 1 FROM visitor_card_settings WHERE slug = ?').get(slug)) continue;
      database.prepare(`INSERT INTO visitor_card_settings
        (merchant_id, slug, access_enabled, poster_style, showcase, questionnaire, column_names, created_at, updated_at)
        VALUES (?, ?, 1, 'minimal', ?, ?, ?, ?, ?)`)
        .run(merchantId, slug, SETTINGS_DEFAULT_SHOWCASE, SETTINGS_DEFAULT_QUESTIONNAIRE, DEFAULT_COLUMNS_JSON, time, time);
      return settingsRow(merchantId);
    }
    throw new MerchantStoreError('storage_backend_unavailable', 503, '所选存储后端暂不可用。');
  }

  function settingsDto(merchantId, row) {
    const products = visibleProducts(merchantId);
    const showcase = resolveShowcaseFor(merchantId, row.showcase, products);
    return {
      slug: row.slug,
      accessEnabled: row.access_enabled === 1,
      posterStyle: row.poster_style,
      showcase,
      questionnaire: parseJson(row.questionnaire, cloneDefaultQuestionnaire()),
      tags: visitorVisibleTags({ columns: readColumns(merchantId).columns, products, showcase }),
    };
  }

  function sessionMerchant(token) {
    const session = mobileGetSession(token);
    return session.merchant.id;
  }

  function validateShowcaseProducts(merchantId, showcase) {
    for (const columnId of VISITOR_COLUMN_IDS) {
      const column = showcase.columns[columnId];
      if (column.mode !== 'selected') continue;
      for (const productId of column.productIds) {
        if (!productExists.get(merchantId, productId)) throw invalidVisitorInput();
      }
    }
    return showcase;
  }

  function findCard(slug, time) {
    if (!isValidVisitorSlug(slug)) throw visitorCardNotFound();
    const row = settingsBySlug.get(slug);
    if (!row) throw visitorCardNotFound();
    if (row.access_enabled !== 1 || row.merchant_enabled !== 1) throw visitorCardNotFound();
    if (row.merchant_expire_at && Date.parse(row.merchant_expire_at) <= time) throw visitorCardNotFound();
    const merchant = {
      id: row.merchant_id, name: row.merchant_name,
      companyName: store.getCompany(row.merchant_id).name,
      dataVersion: Number(row.merchant_data_version),
    };
    const contact = visitorContactView(store.getContactV2(row.merchant_id));
    return {
      slug: row.slug,
      accessEnabled: row.access_enabled === 1,
      posterStyle: row.poster_style,
      showcase: resolveShowcaseFor(row.merchant_id, row.showcase),
      questionnaire: parseJson(row.questionnaire, cloneDefaultQuestionnaire()),
      merchant, contact, time,
    };
  }

  function unlocked(card, digest, time) {
    if (!isValidVisitorDigest(digest)) return false;
    return Boolean(unlockLookup.get(digest, card.merchant.id, card.slug, time));
  }

  function unlockDigestFor(token) {
    return isValidVisitorToken(token) ? visitorDigest(token) : null;
  }

  function visitorMedia(slug, mediaId, unlockToken, poster = false) {
    const time = now();
    const card = findCard(slug, time);
    if (typeof mediaId !== 'string' || !VISITOR_RESOURCE_ID_PATTERN.test(mediaId)) throw visitorMediaNotFound();
    const home = store.getHome(card.merchant.id).home;
    const homeIds = enabledHomeMediaIds(home);
    let allowed = homeIds.has(mediaId);
    if (!allowed) {
      const products = visibleProducts(card.merchant.id);
      allowed = visibleProductMediaIds({ products, showcase: card.showcase }).has(mediaId);
    }
    if (!allowed) {
      const digest = unlockDigestFor(unlockToken);
      const qrMediaId = card.contact.qrMediaId;
      allowed = qrMediaId === mediaId && (card.questionnaire.enabled !== true || unlocked(card, digest, time));
    }
    if (!allowed) throw visitorMediaNotFound();
    let media;
    try { media = poster ? store.getMediaPoster(card.merchant.id, mediaId) : store.getMedia(card.merchant.id, mediaId); }
    catch (error) {
      if (error?.code === 'media_not_found') throw visitorMediaNotFound();
      throw error;
    }
    return { contentType: media.contentType, bytes: media.bytes, content: media.content };
  }

  return {
    mobileGetVisitorCard(token) {
      const merchantId = sessionMerchant(token);
      return transaction(() => {
        const row = ensureSettings(merchantId, now());
        return settingsDto(merchantId, row);
      });
    },

    mobileSaveVisitorCard(token, input) {
      const normalized = normalizeVisitorCardInput(input);
      const merchantId = sessionMerchant(token);
      return transaction(() => {
        const row = ensureSettings(merchantId, now());
        if (normalized.showcase) validateShowcaseProducts(merchantId, normalized.showcase);
        const time = now();
        const accessEnabled = Object.hasOwn(normalized, 'accessEnabled') ? normalized.accessEnabled : row.access_enabled === 1;
        const posterStyle = Object.hasOwn(normalized, 'posterStyle') ? normalized.posterStyle : row.poster_style;
        const showcase = Object.hasOwn(normalized, 'showcase')
          ? normalized.showcase
          : resolveShowcaseFor(merchantId, row.showcase);
        database.prepare(`UPDATE visitor_card_settings SET access_enabled = ?, poster_style = ?, showcase = ?, updated_at = ?
          WHERE merchant_id = ?`)
          .run(Number(accessEnabled), posterStyle, JSON.stringify(showcase), time, merchantId);
        return settingsDto(merchantId, settingsRow(merchantId));
      });
    },

    mobileSaveVisitorQuestionnaire(token, input) {
      const questionnaire = normalizeVisitorQuestionnaire(input);
      const merchantId = sessionMerchant(token);
      return transaction(() => {
        ensureSettings(merchantId, now());
        database.prepare('UPDATE visitor_card_settings SET questionnaire = ?, updated_at = ? WHERE merchant_id = ?')
          .run(JSON.stringify(questionnaire), now(), merchantId);
        return settingsDto(merchantId, settingsRow(merchantId));
      });
    },

    mobileListTags(token) {
      const merchantId = sessionMerchant(token);
      return { items: currentTags(merchantId) };
    },

    mobileSaveTag(token, tagId, name) {
      sessionMerchant(token);
      throw tagWriteDisabled();
    },

    getVisitorShowcase(merchantId) {
      requireMerchant(merchantId);
      return readColumns(merchantId);
    },

    saveVisitorShowcase(merchantId, input) {
      requireMerchant(merchantId);
      const normalized = normalizeVisitorShowcaseColumns(input);
      return transaction(() => {
        ensureSettings(merchantId, now());
        database.prepare('UPDATE visitor_card_settings SET column_names = ?, updated_at = ? WHERE merchant_id = ?')
          .run(JSON.stringify(normalized.columns), now(), merchantId);
        return readColumns(merchantId);
      });
    },

    mobileGetNotificationSettings(token) {
      const merchantId = sessionMerchant(token);
      return notifications.getNotificationSettings(merchantId);
    },

    mobileSaveNotificationSettings(token, input) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || input.mode !== 'wecom') {
        throw new MerchantStoreError('invalid_notification_settings', 400, '保存接收群后，请先测试再开启通知。');
      }
      const merchantId = sessionMerchant(token);
      return notifications.saveNotificationSettings(merchantId, input);
    },

    mobileTestNotification(token, revision) {
      const merchantId = sessionMerchant(token);
      return notifications.testNotification(merchantId, revision);
    },

    getVisitorOverview(slug) {
      const time = now();
      const card = findCard(slug, time);
      const homeData = store.getHome(card.merchant.id);
      const home = homeData.home;
      const enabled = enabledHomeMediaIds(home);
      const assets = (homeData.assets || []).filter(asset => enabled.has(asset.id));
      const products = visibleProducts(card.merchant.id);
      const tags = visitorVisibleTags({ columns: readColumns(card.merchant.id).columns, products, showcase: card.showcase });
      return {
        slug: card.slug,
        posterStyle: card.posterStyle,
        merchantName: card.merchant.companyName,
        home,
        assets,
        tags,
        questionnaire: card.questionnaire,
        contactLocked: card.questionnaire.enabled === true,
        dataVersion: card.merchant.dataVersion,
        featuredProductIds: Object.fromEntries(featuredLinks.all(card.merchant.id).map(row => [row.item_id, row.product_id])),
      };
    },

    listVisitorProducts(slug, query = {}) {
      const normalized = normalizeVisitorProductQuery(query);
      const time = now();
      const card = findCard(slug, time);
      const products = visibleProducts(card.merchant.id);
      const columns = readColumns(card.merchant.id).columns;
      const tags = visitorVisibleTags({ columns, products, showcase: card.showcase });
      const tagId = normalized.tagId ?? VISITOR_COLUMN_IDS[0];
      if (!VISITOR_COLUMN_IDS.includes(tagId)) throw invalidVisitorInput();
      const chosen = columns.find(column => column.id === tagId);
      if (!chosen) throw invalidVisitorInput();
      const filtered = visitorProductsForColumn(products, card.showcase, chosen.id);
      const offset = (normalized.page - 1) * normalized.limit;
      const items = filtered.slice(offset, offset + normalized.limit).map(visitorProductDto);
      return { slug: card.slug, tags, tagId: chosen.id, items, total: filtered.length,
        page: normalized.page, limit: normalized.limit, dataVersion: card.merchant.dataVersion };
    },

    getVisitorContact(slug, unlockToken) {
      const time = now();
      const card = findCard(slug, time);
      const questionnaire = card.questionnaire;
      if (questionnaire.enabled !== true) return { locked: false, contact: card.contact };
      const digest = unlockDigestFor(unlockToken);
      if (unlocked(card, digest, time)) return { locked: false, contact: card.contact };
      return { locked: true, questionnaire: { enabled: true, fields: questionnaire.fields } };
    },

    submitVisitorQuestionnaire(slug, input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)
        || Object.keys(input).some(key => key !== 'answers' && key !== 'favoriteProductIds')) throw invalidVisitorInput();
      const favoriteProductIds = normalizeVisitorFavoriteProductIds(input.favoriteProductIds);
      const time = now();
      const card = findCard(slug, time);
      const questionnaire = card.questionnaire;
      if (questionnaire.enabled !== true) {
        return { unlocked: true, token: null, expiresAt: null, contact: card.contact };
      }
      const answers = normalizeVisitorAnswers(questionnaire, input.answers);
      const intentProducts = resolveVisitorIntentProducts(visibleProducts(card.merchant.id), favoriteProductIds);
      const token = generateVisitorToken(randomBytes(32));
      const digest = visitorDigest(token);
      const leadId = randomUUID();
      const expiresAt = time + VISITOR_UNLOCK_LIFETIME_MS;
      transaction(() => {
        database.prepare(`INSERT INTO visitor_h5_leads (id, merchant_id, slug, answers, fields, submitted_at)
          VALUES (?, ?, ?, ?, ?, ?)`)
          .run(leadId, card.merchant.id, card.slug, JSON.stringify(answers), JSON.stringify(questionnaire.fields), time);
        database.prepare(`INSERT INTO visitor_h5_unlocks
          (token_digest, merchant_id, slug, lead_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`)
          .run(digest, card.merchant.id, card.slug, leadId, time, expiresAt);
        notifications.enqueueLeadNotification(card.merchant.id, {
          id: leadId, ...visitorNotificationPayload({ card: card.slug, merchantName: card.merchant.companyName,
            submittedAt: time, questionnaire, answers, intentProducts }),
        });
        database.prepare('UPDATE notification_outbox SET visitor_lead_id = ? WHERE id = ?')
          .run(leadId, 'lead:' + leadId);
      });
      return { unlocked: true, token, expiresAt: new Date(expiresAt).toISOString(), contact: card.contact };
    },

    getVisitorMedia(slug, mediaId, unlockToken) {
      return visitorMedia(slug, mediaId, unlockToken, false);
    },

    getVisitorMediaPoster(slug, mediaId, unlockToken) {
      return visitorMedia(slug, mediaId, unlockToken, true);
    },
  };
}
