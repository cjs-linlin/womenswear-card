import { randomBytes, randomUUID } from 'node:crypto';
import { hashPasswordVerifier, verifyPassword } from './storage/domain/admin-auth.mjs';
import {
  MOBILE_SESSION_TTL_MS, MOBILE_TOKEN_PATTERN, mobileDigest as digest,
  mobileShape, mobileLoginInput, dummyMobileVerifier as dummyVerifier,
  deriveMobileKdf as derive, mobileError, invalidMobileInput as invalid,
  mobileSessionRequired as sessionRequired, mobileLoginFailed as loginFailed,
  mobileFeaturedUnavailable, mobileFeaturedFull,
} from './storage/domain/mobile-auth.mjs';
import {
  aiQuotaDate, aiQuotaSummary, aiQuotaNotEnabled, aiQuotaExhausted, aiJobNotFound,
  aiReservationNotFound, aiJobConflict,
} from './storage/domain/mobile-ai.mjs';
import { initializeLocalAiPipeline, localAiPipeline } from './local-ai-pipeline.mjs';

export { MOBILE_SESSION_TTL_MS, MOBILE_TOKEN_PATTERN, mobileShape, mobileLoginInput };

export function initializeLocalMobileMerchant(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS merchant_mobile_credentials (
      merchant_id TEXT PRIMARY KEY NOT NULL REFERENCES merchants(id),
      phone TEXT NOT NULL UNIQUE,
      password_verifier TEXT NOT NULL,
      credential_epoch TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS merchant_mobile_sessions (
      token_digest TEXT PRIMARY KEY NOT NULL,
      merchant_id TEXT NOT NULL REFERENCES merchants(id),
      credential_epoch TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS mobile_sessions_merchant ON merchant_mobile_sessions(merchant_id);
    CREATE INDEX IF NOT EXISTS mobile_sessions_expiry ON merchant_mobile_sessions(expires_at);
    CREATE TABLE IF NOT EXISTS mobile_featured_links (
      merchant_id TEXT NOT NULL REFERENCES merchants(id),
      product_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      PRIMARY KEY(merchant_id,product_id),
      UNIQUE(merchant_id,item_id),
      FOREIGN KEY(merchant_id,product_id) REFERENCES catalog_products(merchant_id,id)
    );
    CREATE TABLE IF NOT EXISTS merchant_ai_flat_jobs (
      reservation_id TEXT PRIMARY KEY NOT NULL,
      merchant_id TEXT NOT NULL REFERENCES merchants(id),
      quota_date TEXT NOT NULL,
      studio_job_id TEXT,
      state TEXT NOT NULL CHECK (state IN ('reserved', 'refunded')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(merchant_id, studio_job_id)
    );
    CREATE INDEX IF NOT EXISTS mobile_ai_jobs_quota_date ON merchant_ai_flat_jobs(merchant_id, quota_date, state);
  `);
  initializeLocalAiPipeline(database);
}

export function revokeMerchantMobileSessions(database, merchantId, time) {
  database.prepare(`UPDATE merchant_mobile_sessions SET revoked_at=coalesce(revoked_at,?) WHERE merchant_id=?`).run(time, merchantId);
}

// Call before renewal/reactivation as well as after configuration changes. An
// unobserved expiry must not let an old token return when the account is renewed.
export function revokeUnavailableMobileSessions(database, merchantId, time) {
  const merchant = database.prepare('SELECT enabled,expire_at FROM merchants WHERE id=?').get(merchantId);
  if (merchant && (!merchant.enabled || merchant.expire_at && Date.parse(merchant.expire_at) <= time)) {
    revokeMerchantMobileSessions(database, merchantId, time);
  }
  database.prepare(`UPDATE merchant_mobile_sessions SET revoked_at=coalesce(revoked_at,?)
    WHERE merchant_id=? AND expires_at<=?`).run(time, merchantId, time);
}

export function localMobileMerchant(database, { store, transaction, now = Date.now }) {
  const credential = merchantId => database.prepare('SELECT * FROM merchant_mobile_credentials WHERE merchant_id=?').get(merchantId);
  const currentVersion = merchantId => Number(database.prepare('SELECT data_version FROM merchants WHERE id=?').get(merchantId).data_version);
  const link = (merchantId, productId) => database.prepare('SELECT item_id FROM mobile_featured_links WHERE merchant_id=? AND product_id=?').get(merchantId, productId);
  const featuredProductMap = merchantId => Object.fromEntries(database.prepare('SELECT item_id, product_id FROM mobile_featured_links WHERE merchant_id=?').all(merchantId).map(row => [row.item_id, row.product_id]));
  const summary = merchantId => {
    store.getMerchant(merchantId);
    const row = credential(merchantId);
    return { configured: !!row, phone: row?.phone ?? '', updatedAt: row ? new Date(row.updated_at).toISOString() : null };
  };
  const productView = (merchantId, product) => ({ ...product, featured: !!link(merchantId, product.id) });
  const envelope = (merchantId, product) => ({ product: productView(merchantId, product), dataVersion: currentVersion(merchantId) });

  function checkSession(token) {
    if (typeof token !== 'string' || !MOBILE_TOKEN_PATTERN.test(token)) return { error: sessionRequired() };
    const row = database.prepare(`SELECT s.*,c.credential_epoch AS current_epoch FROM merchant_mobile_sessions s
      LEFT JOIN merchant_mobile_credentials c ON c.merchant_id=s.merchant_id WHERE s.token_digest=?`).get(digest(token));
    if (!row) return { error: sessionRequired() };
    revokeUnavailableMobileSessions(database, row.merchant_id, now());
    const revoked = database.prepare('SELECT revoked_at FROM merchant_mobile_sessions WHERE token_digest=?').get(digest(token)).revoked_at;
    if (revoked !== null || row.expires_at <= now() || row.credential_epoch !== row.current_epoch) {
      database.prepare('UPDATE merchant_mobile_sessions SET revoked_at=coalesce(revoked_at,?) WHERE token_digest=?').run(now(), digest(token));
      return { error: sessionRequired() };
    }
    return { session: { merchant: store.getMerchant(row.merchant_id), expiresAt: new Date(row.expires_at).toISOString() } };
  }

  // Return authentication failures through the transaction, then throw after
  // commit, so observed expiry/revocation is durable even on a rejected request.
  function withSession(token, operation) {
    const result = transaction(() => {
      const checked = checkSession(token);
      if (checked.error) return checked;
      return { value: operation(checked.session.merchant.id, checked.session) };
    });
    if (result.error) throw result.error;
    return result.value;
  }

  const aiJobIdPattern = /^[\w-]{1,128}$/;
  const aiReservationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  function aiQuotaFor(merchantId, timeMs = now()) {
    const merchant = store.getMerchant(merchantId);
    const dailyLimit = Number(merchant.aiFlatDailyLimit ?? 0);
    const quotaDate = aiQuotaDate(timeMs);
    const usedToday = Number(database.prepare(
      `SELECT count(*) AS total FROM merchant_ai_flat_jobs WHERE merchant_id=? AND quota_date=? AND state='reserved'`,
    ).get(merchantId, quotaDate).total);
    return { quotaDate, summary: aiQuotaSummary(dailyLimit, usedToday) };
  }
  function requireAiReservationId(value) {
    if (typeof value !== 'string' || !aiReservationIdPattern.test(value)) throw aiReservationNotFound();
    return value;
  }
  function requireAiJobId(value) {
    if (typeof value !== 'string' || !aiJobIdPattern.test(value)) throw aiJobNotFound();
    return value;
  }

  function shortenedDescription(value) {
    const short = value.slice(0, 20);
    return /[\uD800-\uDBFF]$/.test(short) ? short.slice(0, -1) : short;
  }

  function synchronizeFeatured(merchantId, productId, requested) {
    const existing = link(merchantId, productId);
    if (!existing && requested !== true) return;
    let product;
    try { product = store.getProduct(merchantId, productId); }
    catch (error) { if (error.code !== 'product_not_found') throw error; }
    const wanted = requested !== false && product && !product.archived;
    if (requested === true && !wanted) throw mobileFeaturedUnavailable();
    const current = store.getHome(merchantId);
    const module = current.home.modules.featured;
    const index = existing ? module.items.findIndex(item => item.id === existing.item_id) : -1;
    const items = [...module.items];
    if (wanted) {
      const itemId = existing?.item_id ?? randomUUID();
      const item = { id: itemId, title: product.name, description: shortenedDescription(product.description), mediaIds: product.mediaIds.slice(0, 1) };
      if (index >= 0) items[index] = item;
      else {
        if (items.length >= 30) throw mobileFeaturedFull();
        items.push(item);
      }
      store.saveHomeModule(merchantId, 'featured', { expectedDataVersion: current.dataVersion, module: { ...module, items } });
      database.prepare(`INSERT INTO mobile_featured_links(merchant_id,product_id,item_id) VALUES(?,?,?)
        ON CONFLICT(merchant_id,product_id) DO UPDATE SET item_id=excluded.item_id`).run(merchantId, productId, itemId);
    } else {
      if (index >= 0) {
        items.splice(index, 1);
        store.saveHomeModule(merchantId, 'featured', { expectedDataVersion: current.dataVersion, module: { ...module, items } });
      }
      database.prepare('DELETE FROM mobile_featured_links WHERE merchant_id=? AND product_id=?').run(merchantId, productId);
    }
  }

  // Install on the shared store before admin commands capture it. Existing
  // administrator and owner edits get the same transactionally synchronized home.
  const saveProduct = store.saveProduct;
  store.saveProduct = (merchantId, productId, body) => transaction(() => {
    const product = saveProduct(merchantId, productId, body);
    synchronizeFeatured(merchantId, product.id);
    return product;
  });
  for (const method of ['setProductArchived', 'deleteProduct']) {
    const original = store[method];
    store[method] = (merchantId, productId, ...args) => transaction(() => {
      const result = original(merchantId, productId, ...args);
      synchronizeFeatured(merchantId, productId);
      return result;
    });
  }
  const saveHomeModule = store.saveHomeModule;
  store.saveHomeModule = (merchantId, moduleId, body) => transaction(() => {
    const result = saveHomeModule(merchantId, moduleId, body);
    if (moduleId === 'featured') {
      const ids = result.home.modules.featured.items.map(item => item.id);
      database.prepare(`DELETE FROM mobile_featured_links WHERE merchant_id=?
        AND item_id NOT IN (SELECT value FROM json_each(?))`).run(merchantId, JSON.stringify(ids));
    }
    return result;
  });

  return {
    getMobileCredentialSummary: summary,
    async setMobileCredentials(merchantId, input) {
      const { phone, password } = mobileLoginInput(input, { setting: true });
      store.getMerchant(merchantId);
      const verifier = await derive(() => hashPasswordVerifier(password, { minLength: 6 }));
      return transaction(() => {
        store.getMerchant(merchantId);
        const duplicate = database.prepare('SELECT merchant_id FROM merchant_mobile_credentials WHERE phone=? AND merchant_id<>?').get(phone, merchantId);
        if (duplicate) throw mobileError('mobile_phone_in_use', 409, '该手机号已用于其他账号。');
        database.prepare(`INSERT INTO merchant_mobile_credentials(merchant_id,phone,password_verifier,credential_epoch,updated_at)
          VALUES(?,?,?,?,?) ON CONFLICT(merchant_id) DO UPDATE SET phone=excluded.phone,password_verifier=excluded.password_verifier,
          credential_epoch=excluded.credential_epoch,updated_at=excluded.updated_at`).run(merchantId, phone, verifier, randomUUID(), now());
        revokeMerchantMobileSessions(database, merchantId, now());
        return summary(merchantId);
      });
    },
    async mobileLogin(input, previousToken = '') {
      const { phone, password } = mobileLoginInput(input);
      const row = database.prepare('SELECT * FROM merchant_mobile_credentials WHERE phone=?').get(phone);
      const matches = await derive(() => verifyPassword(password, row?.password_verifier ?? dummyVerifier));
      if (!row || !matches) throw loginFailed();
      const result = transaction(() => {
        const current = credential(row.merchant_id);
        if (!current || current.credential_epoch !== row.credential_epoch || current.password_verifier !== row.password_verifier) return { error: loginFailed() };
        revokeUnavailableMobileSessions(database, row.merchant_id, now());
        const merchant = store.getMerchant(row.merchant_id);
        if (!merchant.enabled || merchant.isExpired) return { error: mobileError(merchant.enabled ? 'merchant_expired' : 'merchant_disabled', 403,
          merchant.enabled ? '账号已到期，请联系管理员。' : '账号工作台已停用。') };
        const token = randomBytes(32).toString('base64url'), createdAt = now(), expiresAt = createdAt + MOBILE_SESSION_TTL_MS;
        if (MOBILE_TOKEN_PATTERN.test(previousToken)) database.prepare('UPDATE merchant_mobile_sessions SET revoked_at=coalesce(revoked_at,?) WHERE token_digest=?').run(createdAt, digest(previousToken));
        database.prepare(`INSERT INTO merchant_mobile_sessions(token_digest,merchant_id,credential_epoch,created_at,expires_at)
          VALUES(?,?,?,?,?)`).run(digest(token), merchant.id, current.credential_epoch, createdAt, expiresAt);
        return { value: { token, merchant, expiresAt: new Date(expiresAt).toISOString() } };
      });
      if (result.error) throw result.error;
      return result.value;
    },
    mobileGetSession: token => withSession(token, (_id, session) => session),
    mobileLogout(token) {
      if (typeof token === 'string' && MOBILE_TOKEN_PATTERN.test(token)) transaction(() => {
        database.prepare('UPDATE merchant_mobile_sessions SET revoked_at=coalesce(revoked_at,?) WHERE token_digest=?').run(now(), digest(token));
      });
    },
    mobileListProducts(token, query = {}) {
      mobileShape(query, [], ['q', 'categoryId', 'archived', 'page', 'limit']);
      if (query.archived !== undefined && !['0', '1'].includes(query.archived)) throw invalid();
      return withSession(token, id => {
        const result = store.listProducts(id, query);
        return { ...result, items: result.items.map(product => productView(id, product)), dataVersion: currentVersion(id) };
      });
    },
    mobileGetProduct: (token, productId) => withSession(token, id => envelope(id, store.getProduct(id, productId))),
    mobileSaveProduct(token, productId, body) {
      mobileShape(body, ['name', 'description', 'categoryId', 'mediaIds'], ['featured', 'sku', 'tagIds']);
      if (body.featured !== undefined && typeof body.featured !== 'boolean') throw invalid();
      return withSession(token, id => {
        const previous = productId ? store.getProduct(id, productId) : null;
        const { featured, ...fields } = body;
        const product = store.saveProduct(id, productId, { ...fields, sku: fields.sku ?? previous?.sku ?? '', tagIds: fields.tagIds ?? previous?.tagIds ?? [] });
        if (featured !== undefined) synchronizeFeatured(id, product.id, featured);
        return envelope(id, product);
      });
    },
    mobileSetProductArchived: (token, productId, archived) => withSession(token, id => envelope(id, store.setProductArchived(id, productId, archived))),
    mobileDeleteProduct: (token, productId) => withSession(token, id => ({ ...store.deleteProduct(id, productId), dataVersion: currentVersion(id) })),
    mobileListCategories: token => withSession(token, id => store.listTerms(id, 'categories')),
    mobileSaveCategory: (token, categoryId, name) => withSession(token, id => store.saveTerm(id, 'categories', categoryId, name)),
    mobileDeleteCategory: (token, categoryId) => withSession(token, id => store.deleteTerm(id, 'categories', categoryId)),
    mobileGetHome: token => withSession(token, id => ({ ...store.getHome(id), featuredProductIds: featuredProductMap(id) })),
    mobileSaveHomeModule: (token, moduleId, body) => withSession(token, id => store.saveHomeModule(id, moduleId, body)),
    mobileSaveHomeLayout: (token, body) => withSession(token, id => store.saveHomeLayout(id, body)),
    mobileGetContact: token => withSession(token, id => store.getContactV2(id)),
    mobileSaveContact(token, body) {
      mobileShape(body, ['schemaVersion', 'name', 'phone', 'address', 'qrMediaId', 'wechatId']);
      if (body.schemaVersion !== 2) throw invalid();
      return withSession(token, id => store.saveContact(id, body));
    },
    mobileUploadMedia(token, body) {
      if (!['image', 'video'].includes(body?.kind)) throw invalid();
      if (body.kind === 'video' && body.sourceMediaId !== undefined) throw invalid();
      return withSession(token, id => store.uploadMedia(id, { ...body, schemaVersion: 2 }));
    },
    mobileGetMedia: (token, mediaId) => withSession(token, id => store.getMedia(id, mediaId)),
    mobileGetMediaPoster: (token, mediaId) => withSession(token, id => store.getMediaPoster(id, mediaId)),
    mobileGetMediaUsage: token => withSession(token, id => store.getMediaUsage(id)),
    mobileGetAiQuota: token => withSession(token, id => aiQuotaFor(id, now()).summary),
    mobileReserveAiFlatJob(token) {
      return withSession(token, id => {
        const at = now();
        const { quotaDate, summary } = aiQuotaFor(id, at);
        if (!summary.enabled) throw aiQuotaNotEnabled();
        if (summary.remainingToday <= 0) throw aiQuotaExhausted();
        const reservationId = randomUUID();
        database.prepare(`INSERT INTO merchant_ai_flat_jobs(reservation_id,merchant_id,quota_date,studio_job_id,state,created_at,updated_at)
          VALUES(?,?,?,NULL,'reserved',?,?)`).run(reservationId, id, quotaDate, at, at);
        return { reservationId, quotaDate, quota: aiQuotaFor(id, at).summary };
      });
    },
    mobileAttachAiFlatJob(token, reservationId, jobId) {
      const reservation = requireAiReservationId(reservationId);
      const job = requireAiJobId(jobId);
      return withSession(token, id => {
        const existing = database.prepare('SELECT reservation_id FROM merchant_ai_flat_jobs WHERE merchant_id=? AND studio_job_id=?').get(id, job);
        if (existing && existing.reservation_id !== reservation) throw aiJobConflict();
        const row = database.prepare('SELECT * FROM merchant_ai_flat_jobs WHERE reservation_id=? AND merchant_id=?').get(reservation, id);
        if (!row) throw aiReservationNotFound();
        if (row.state !== 'reserved') throw aiJobConflict();
        if (row.studio_job_id && row.studio_job_id !== job) throw aiJobConflict();
        if (!row.studio_job_id) {
          database.prepare('UPDATE merchant_ai_flat_jobs SET studio_job_id=?, updated_at=? WHERE reservation_id=? AND merchant_id=?')
            .run(job, now(), reservation, id);
        }
        return { reservationId: reservation, jobId: job, quotaDate: row.quota_date, state: 'reserved', quota: aiQuotaFor(id, now()).summary };
      });
    },
    mobileReleaseAiFlatJob(token, reservationId) {
      const reservation = requireAiReservationId(reservationId);
      return withSession(token, id => {
        const result = database.prepare(`UPDATE merchant_ai_flat_jobs SET state='refunded', updated_at=?
          WHERE reservation_id=? AND merchant_id=? AND studio_job_id IS NULL AND state='reserved'`).run(now(), reservation, id);
        const refunded = Number(result.changes) > 0;
        if (!refunded && !database.prepare('SELECT 1 FROM merchant_ai_flat_jobs WHERE reservation_id=? AND merchant_id=?').get(reservation, id)) {
          throw aiReservationNotFound();
        }
        return { refunded, quota: aiQuotaFor(id, now()).summary };
      });
    },
    mobileGetAiFlatJob(token, jobId) {
      const job = requireAiJobId(jobId);
      return withSession(token, id => {
        const row = database.prepare('SELECT * FROM merchant_ai_flat_jobs WHERE merchant_id=? AND studio_job_id=?').get(id, job);
        if (!row) throw aiJobNotFound();
        return { jobId: job, reservationId: row.reservation_id, quotaDate: row.quota_date, state: row.state };
      });
    },
    mobileRefundAiFlatJob(token, jobId) {
      const job = requireAiJobId(jobId);
      return withSession(token, id => {
        const row = database.prepare('SELECT * FROM merchant_ai_flat_jobs WHERE merchant_id=? AND studio_job_id=?').get(id, job);
        if (!row) throw aiJobNotFound();
        let refunded = false;
        if (row.state === 'reserved') {
          const result = database.prepare(`UPDATE merchant_ai_flat_jobs SET state='refunded', updated_at=?
            WHERE merchant_id=? AND studio_job_id=? AND state='reserved'`).run(now(), id, job);
          refunded = Number(result.changes) > 0;
        }
        return { reservationId: row.reservation_id, quotaDate: row.quota_date, refunded, quota: aiQuotaFor(id, now()).summary };
      });
    },
    ...localAiPipeline(database, { store, transaction, now, withSession, aiQuotaFor }),
  };
}
