import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hashAdminPassword, verifyPassword } from './storage/domain/admin-auth.mjs';
import { MerchantStoreError } from './storage/errors.mjs';

export const MOBILE_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MOBILE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const digest = value => createHash('sha256').update(value).digest('hex');
const dummyVerifier = `scrypt$32768$8$3$${Buffer.alloc(16).toString('base64url')}$${Buffer.alloc(64).toString('base64url')}`;
let activeKdfs = 0;
const mobileError = (code, status, message) => new MerchantStoreError(code, status, message);
const invalid = () => mobileError('invalid_mobile_input', 400, '请检查填写内容。');
const sessionRequired = () => mobileError('mobile_session_required', 401, '登录已过期，请重新登录。');
const loginFailed = () => mobileError('mobile_login_failed', 401, '手机号或密码不正确。');
const homeOptions = Object.freeze({ allowHeroHidden: true });

export function mobileShape(value, required, optional = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || required.some(key => !Object.hasOwn(value, key))
    || Object.keys(value).some(key => ![...required, ...optional].includes(key))) throw invalid();
  return value;
}

export function mobileLoginInput(value) {
  mobileShape(value, ['phone', 'password']);
  if (typeof value.phone !== 'string' || !/^1[3-9][0-9]{9}$/.test(value.phone.trim())
    || typeof value.password !== 'string' || value.password.length < 12 || value.password.length > 128 || !value.password.trim()
    || /[\x00-\x1f\x7f]/.test(value.password)
    ) throw invalid();
  return { phone: value.phone.trim(), password: value.password };
}

async function derive(operation) {
  if (activeKdfs >= 4) throw mobileError('mobile_rate_limited', 429, '操作频繁，请稍后重试。');
  activeKdfs++;
  try { return await operation(); }
  catch (error) {
    if (error instanceof MerchantStoreError) throw error;
    throw mobileError('mobile_store_unavailable', 503, '登录服务暂不可用，请稍后重试。');
  }
  finally { activeKdfs--; }
}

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
  `);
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
    if (requested === true && !wanted) throw mobileError('mobile_featured_unavailable', 409, '请先上架款式。');
    const current = store.getHome(merchantId, homeOptions);
    const module = current.home.modules.featured;
    const index = existing ? module.items.findIndex(item => item.id === existing.item_id) : -1;
    const items = [...module.items];
    if (wanted) {
      const itemId = existing?.item_id ?? randomUUID();
      const item = { id: itemId, title: product.name, description: shortenedDescription(product.description), mediaIds: product.mediaIds.slice(0, 1) };
      if (index >= 0) items[index] = item;
      else {
        if (items.length >= 30) throw mobileError('mobile_featured_full', 409, '主打款式已满，请先移除一项。');
        items.push(item);
      }
      store.saveHomeModule(merchantId, 'featured', { expectedDataVersion: current.dataVersion, module: { ...module, items } }, homeOptions);
      database.prepare(`INSERT INTO mobile_featured_links(merchant_id,product_id,item_id) VALUES(?,?,?)
        ON CONFLICT(merchant_id,product_id) DO UPDATE SET item_id=excluded.item_id`).run(merchantId, productId, itemId);
    } else {
      if (index >= 0) {
        items.splice(index, 1);
        store.saveHomeModule(merchantId, 'featured', { expectedDataVersion: current.dataVersion, module: { ...module, items } }, homeOptions);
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
  store.saveHomeModule = (merchantId, moduleId, body, options) => transaction(() => {
    const result = saveHomeModule(merchantId, moduleId, body, options);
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
      const verifier = await derive(() => hashAdminPassword(password));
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
    mobileGetHome: token => withSession(token, id => store.getHome(id, homeOptions)),
    mobileSaveHomeModule: (token, moduleId, body) => withSession(token, id => store.saveHomeModule(id, moduleId, body, homeOptions)),
    mobileSaveHomeLayout: (token, body) => withSession(token, id => store.saveHomeLayout(id, body, homeOptions)),
    mobileGetContact: token => withSession(token, id => store.getContactV2(id)),
    mobileSaveContact(token, body) {
      mobileShape(body, ['schemaVersion', 'name', 'phone', 'address', 'qrMediaId', 'wechatId']);
      if (body.schemaVersion !== 2) throw invalid();
      return withSession(token, id => store.saveContact(id, body));
    },
    mobileUploadMedia(token, body) {
      if (body.kind !== 'image') throw invalid();
      return withSession(token, id => store.uploadMedia(id, { ...body, schemaVersion: 2 }));
    },
    mobileGetMedia: (token, mediaId) => withSession(token, id => store.getMedia(id, mediaId)),
    mobileGetMediaUsage: token => withSession(token, id => store.getMediaUsage(id)),
  };
}
