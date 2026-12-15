// SPIKE ONLY (branch spike/visitor-h5-poc). Minimal public visitor H5 service:
// share links, live read projection of mobile merchant content, questionnaire
// unlock and mock-only notification. Not intended for production.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { MerchantStoreError } from './storage/errors.mjs';

const SLUG_PATTERN = /^[A-Za-z0-9_-]{8,32}$/;
const MEDIA_ID_PATTERN = /^[\w-]{1,128}$/;
const UNLOCK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const UNLOCK_TTL_MS = 24 * 60 * 60 * 1000;
const HOME_KEYS = ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'];
const QUESTION_PURPOSES = new Set(['了解资料', '交流沟通', '分享建议', '其他']);
const fail = (code, status, message) => { throw new MerchantStoreError(code, status, message); };
const digest = token => createHash('sha256').update(token).digest('hex');
const pickStrings = list => (Array.isArray(list) ? list.filter(value => typeof value === 'string') : []);

function inputText(value, label, maximum, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) fail('invalid_visitor_input', 400, `请填写${label}。`);
    return '';
  }
  if (typeof value !== 'string') fail('invalid_visitor_input', 400, `${label}格式不正确。`);
  const trimmed = value.trim();
  if (required && !trimmed) fail('invalid_visitor_input', 400, `请填写${label}。`);
  if (trimmed.length > maximum) fail('invalid_visitor_input', 400, `${label}不能超过 ${maximum} 个字符。`);
  return trimmed;
}

function projectHome(home) {
  const source = home?.modules || {};
  const modules = {};
  for (const key of HOME_KEYS) {
    const value = source[key] || {};
    if (key === 'hero') {
      modules.hero = {
        enabled: true,
        name: String(value.name ?? ''),
        englishName: String(value.englishName ?? ''),
        slogan: String(value.slogan ?? ''),
        description: String(value.description ?? ''),
        mediaIds: pickStrings(value.mediaIds),
      };
    } else if (key === 'factory') {
      modules.factory = {
        enabled: value.enabled === true,
        title: String(value.title ?? ''),
        description: String(value.description ?? ''),
        mediaIds: pickStrings(value.mediaIds),
      };
    } else if (key === 'business') {
      modules.business = {
        enabled: value.enabled === true,
        items: (Array.isArray(value.items) ? value.items : []).map(item => ({
          id: String(item.id ?? ''), title: String(item.title ?? ''), icon: String(item.icon ?? ''),
        })),
      };
    } else if (key === 'cooperation') {
      modules.cooperation = {
        enabled: value.enabled === true,
        items: (Array.isArray(value.items) ? value.items : []).map(item => ({
          id: String(item.id ?? ''), title: String(item.title ?? ''), description: String(item.description ?? ''),
        })),
      };
    } else {
      modules[key] = {
        enabled: value.enabled === true,
        items: (Array.isArray(value.items) ? value.items : []).map(item => ({
          id: String(item.id ?? ''), title: String(item.title ?? ''),
          description: String(item.description ?? ''), mediaIds: pickStrings(item.mediaIds),
        })),
      };
    }
  }
  const order = Array.isArray(home?.moduleOrder) ? home.moduleOrder.filter(key => HOME_KEYS.includes(key)) : [];
  return { schemaVersion: 2, moduleOrder: order.length === HOME_KEYS.length && new Set(order).size === HOME_KEYS.length ? order : [...HOME_KEYS], modules };
}

function projectProduct(item) {
  return {
    id: String(item.id), name: String(item.name ?? ''), description: String(item.description ?? ''),
    categoryId: String(item.categoryId ?? ''), mediaIds: pickStrings(item.mediaIds),
  };
}

function projectContact(contact) {
  return {
    name: String(contact.name ?? ''), phone: String(contact.phone ?? ''), wechatId: String(contact.wechatId ?? ''),
    address: String(contact.address ?? ''), qrMediaId: String(contact.qrMediaId ?? ''),
  };
}

export function createVisitorH5({ store, filename, now = Date.now, onMockNotification = () => {} }) {
  if (typeof filename !== 'string' || !filename.trim()) throw new Error('访客 H5 需要独立的本地数据库路径。');
  const database = new DatabaseSync(filename);
  database.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS visitor_h5_shares (
      slug TEXT PRIMARY KEY NOT NULL,
      merchant_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      revoked_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS visitor_h5_shares_owner ON visitor_h5_shares (merchant_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS visitor_h5_leads (
      id TEXT PRIMARY KEY NOT NULL,
      slug TEXT NOT NULL,
      merchant_id TEXT NOT NULL,
      purpose TEXT NOT NULL,
      message TEXT NOT NULL,
      extra TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      notification_status TEXT NOT NULL DEFAULT 'mock'
    );
    CREATE INDEX IF NOT EXISTS visitor_h5_leads_share ON visitor_h5_leads (slug, created_at DESC);
    CREATE TABLE IF NOT EXISTS visitor_h5_unlocks (
      token_digest TEXT PRIMARY KEY NOT NULL,
      slug TEXT NOT NULL,
      lead_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);

  async function resolveMerchant(slug) {
    if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug)) fail('visitor_card_not_found', 404, '名片不存在或已失效。');
    const share = database.prepare('SELECT merchant_id FROM visitor_h5_shares WHERE slug = ? AND revoked_at IS NULL').get(slug);
    if (!share) fail('visitor_card_not_found', 404, '名片不存在或已失效。');
    let merchant;
    try { merchant = await store.getMerchant(share.merchant_id); }
    catch { fail('visitor_card_not_found', 404, '名片不存在或已失效。'); }
    if (!merchant || !merchant.enabled || merchant.isExpired) fail('visitor_card_not_found', 404, '名片不存在或已失效。');
    return { slug, merchantId: merchant.id };
  }

  return {
    async ensureShare(merchantId, preferredSlug) {
      if (typeof merchantId !== 'string' || !merchantId.trim()) fail('invalid_input', 400, '请提供账号 ID。');
      if (preferredSlug !== undefined && (typeof preferredSlug !== 'string' || !SLUG_PATTERN.test(preferredSlug))) {
        fail('invalid_input', 400, '分享链接标识不正确。');
      }
      const merchant = await store.getMerchant(merchantId.trim());
      if (!merchant.enabled || merchant.isExpired) fail('visitor_card_not_found', 404, '名片不存在或已失效。');
      if (preferredSlug !== undefined) {
        const owner = database.prepare('SELECT merchant_id FROM visitor_h5_shares WHERE slug = ?').get(preferredSlug);
        if (owner && owner.merchant_id !== merchant.id) fail('visitor_slug_conflict', 409, '分享链接标识已被占用。');
        if (!owner) {
          database.prepare('INSERT INTO visitor_h5_shares (slug, merchant_id, created_at) VALUES (?, ?, ?)')
            .run(preferredSlug, merchant.id, now());
        } else if (owner.merchant_id === merchant.id) {
          database.prepare('UPDATE visitor_h5_shares SET revoked_at = NULL WHERE slug = ?').run(preferredSlug);
        }
        return { slug: preferredSlug, path: '/c/' + preferredSlug };
      }
      const existing = database.prepare('SELECT slug FROM visitor_h5_shares WHERE merchant_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1').get(merchant.id);
      if (existing) return { slug: existing.slug, path: '/c/' + existing.slug };
      const slug = randomBytes(9).toString('base64url');
      database.prepare('INSERT INTO visitor_h5_shares (slug, merchant_id, created_at) VALUES (?, ?, ?)').run(slug, merchant.id, now());
      return { slug, path: '/c/' + slug };
    },

    async getOverview(slug) {
      const { merchantId } = await resolveMerchant(slug);
      const [home, categories] = await Promise.all([store.getHome(merchantId), store.listTerms(merchantId, 'categories')]);
      const assets = (Array.isArray(home.assets) ? home.assets : []).map(asset => ({ id: String(asset.id), kind: asset.kind === 'video' ? 'video' : 'image' }));
      return {
        schemaVersion: 1,
        home: { schemaVersion: 2, home: projectHome(home.home), assets },
        categories: { items: (categories.items || []).map(item => ({ id: String(item.id), name: String(item.name) })) },
      };
    },

    async listProducts(slug, query = {}) {
      const { merchantId } = await resolveMerchant(slug);
      if (Object.keys(query).some(key => !['page', 'limit'].includes(key))) fail('invalid_visitor_input', 400, '请求参数不正确。');
      const result = await store.listProducts(merchantId, { archived: '0', page: query.page, limit: query.limit });
      return { items: result.items.map(projectProduct), total: result.total, page: result.page, limit: result.limit };
    },

    async getContact(slug, unlockToken) {
      const { merchantId } = await resolveMerchant(slug);
      if (typeof unlockToken !== 'string' || !UNLOCK_TOKEN_PATTERN.test(unlockToken)) fail('visitor_unlock_required', 403, '请先填写问卷查看联系方式。');
      const row = database.prepare('SELECT expires_at FROM visitor_h5_unlocks WHERE token_digest = ? AND slug = ?').get(digest(unlockToken), slug);
      if (!row || row.expires_at <= now()) fail('visitor_unlock_required', 403, '请先填写问卷查看联系方式。');
      return projectContact(await store.getContactV2(merchantId));
    },

    async submitQuestionnaire(slug, input) {
      const { merchantId } = await resolveMerchant(slug);
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail('invalid_visitor_input', 400, '填写内容不正确。');
      if (Object.keys(input).some(key => !['purpose', 'message', 'extra', 'contact'].includes(key))) fail('invalid_visitor_input', 400, '填写内容不正确。');
      const purpose = inputText(input.purpose, '来访目的', 20, { required: true });
      if (!QUESTION_PURPOSES.has(purpose)) fail('invalid_visitor_input', 400, '请选择来访目的。');
      const message = inputText(input.message, '留言内容', 1000, { required: true });
      const extra = inputText(input.extra, '补充信息', 1000);
      const contact = inputText(input.contact, '联系方式', 200);
      const contactSnapshot = projectContact(await store.getContactV2(merchantId));
      const leadId = randomUUID(), createdAt = now();
      const unlockToken = randomBytes(32).toString('base64url');
      database.prepare(`INSERT INTO visitor_h5_leads (id, slug, merchant_id, purpose, message, extra, contact, created_at, notification_status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'mock')`).run(leadId, slug, merchantId, purpose, message, extra, contact, createdAt);
      database.prepare('INSERT INTO visitor_h5_unlocks (token_digest, slug, lead_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
        .run(digest(unlockToken), slug, leadId, createdAt, createdAt + UNLOCK_TTL_MS);
      // Mock only: the local launcher logs a sanitized line; no WeCom or real notification is sent.
      try { onMockNotification({ kind: 'visitor_h5_questionnaire_mock', leadId, slug, purpose }); } catch {}
      return { unlockToken, contact: contactSnapshot };
    },

    async getMedia(slug, mediaId) {
      const { merchantId } = await resolveMerchant(slug);
      if (typeof mediaId !== 'string' || !MEDIA_ID_PATTERN.test(mediaId)) fail('media_not_found', 404, '媒体文件不存在。');
      const row = await store.getMedia(merchantId, mediaId);
      return { contentType: row.contentType, bytes: row.bytes, content: Buffer.isBuffer(row.content) ? row.content : Buffer.from(row.content) };
    },

    close() { database.close(); },
  };
}
