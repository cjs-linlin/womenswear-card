import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createIdentityHarness } from '../support/cloudbase-pg-identity-harness.mjs';
import { createBusinessBus } from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import { decodeApplicationError } from '../../src/server/storage/cloudbase-pg/business-errors.mjs';
import { CONTENT_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/content-registry.mjs';
import { createContentExtension } from '../../src/server/storage/cloudbase-pg/content-adapter.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';
import { localMerchantContent, initializeLocalMerchantContent } from '../../src/server/local-merchant-content.mjs';
import { createContentRules } from '../../src/server/storage/domain/content.mjs';
import { resolveUiConfig } from '../../src/server/local-ui-config.mjs';

export const CONTENT_TEST_NOW = Date.parse('2026-11-30T12:00:00.000Z');
export const CONTENT_TEST_OWNER = Object.freeze({ kind: 'owner', appId: 'wx1234567890abcdef', tokenDigest: 'a'.repeat(64) });
const sha = value => createHash('sha256').update(value).digest('hex');
export const CONTENT_TEST_OBJECT = Object.freeze({ bucket: 'isolated-memory-only', objectKey: 'fixtures/image', contentType: 'image/png', bytes: 24, sha256: sha(Buffer.alloc(24)) });

export async function createContentHarness(t) {
  const identity = await createIdentityHarness(t);
  const { db } = identity;
  for (const file of ['20261130120000_card_business_shared.sql', '20261130121000_card_content.sql']) {
    await db.exec(await readFile(new URL(`../../cloudbase/migrations/${file}`, import.meta.url), 'utf8'));
  }
  const requests = [];
  const client = { async rpc(name, parameters) {
    requests.push({ name, parameters });
    try {
      const result = await db.transaction(async tx => {
        await tx.exec('SET LOCAL ROLE service_role');
        await tx.query("SELECT pg_catalog.set_config('request.jwt.claim.role','service_role',true)");
        return tx.query(`SELECT public.${name}($1::jsonb,$2::jsonb${parameters.p_request ? ',$3::jsonb' : ''}) AS value`,
          [JSON.stringify(parameters.p_context), JSON.stringify(parameters.p_args), ...(parameters.p_request ? [JSON.stringify(parameters.p_request)] : [])]);
      });
      return result.rows[0].value;
    } catch (error) {
      const status = /^PT[45]\d{2}$/.test(error.code) ? Number(error.code.slice(2)) : 500;
      const decoded = decodeApplicationError({ status, payload: { code: `DATABASE_${error.code}`, message: error.message } });
      if (decoded) throw decoded;
      throw error;
    }
  } };
  const runtime = createBusinessBus({ client, descriptors: CONTENT_RPC_DESCRIPTORS, now: () => CONTENT_TEST_NOW });
  const store = createContentExtension(runtime.bus).methods;
  const run = fn => runtime.runWithContext({ actor: CONTENT_TEST_OWNER }, fn);
  const merchantId = 'content-owner';
  await db.query(`INSERT INTO card_app.merchants(id,name,profile) VALUES($1,'后台账号名',$2::jsonb),('content-other','乙',$3::jsonb)`,
    [merchantId, JSON.stringify({ name: '独立资料名', description: '' }), JSON.stringify({ name: '乙资料', description: '' })]);
  await db.query("INSERT INTO card_app.wechat_identities(app_id,open_id,merchant_id) VALUES($1,'content-open',$2)", [CONTENT_TEST_OWNER.appId, merchantId]);
  await db.query(`INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at)
    VALUES($1,$2,'content-open',$3,$4)`, [CONTENT_TEST_OWNER.tokenDigest, CONTENT_TEST_OWNER.appId,
    new Date(CONTENT_TEST_NOW - 60000), new Date(CONTENT_TEST_NOW + 86400000)]);
  const addMedia = async (id, { kind = 'image', merchant = merchantId, source = null, poster = false } = {}) => {
    const main = { ...CONTENT_TEST_OBJECT, objectKey: `fixtures/${id}`, contentType: kind === 'video' ? 'video/mp4' : 'image/png' };
    await db.query(`INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,source_id,objects) VALUES($1,$2,$3,$4,24,$5,$6::jsonb)`,
      [id, merchant, kind, main.contentType, source, JSON.stringify({ main, ...(poster ? { poster: { ...CONTENT_TEST_OBJECT, objectKey: `fixtures/${id}-poster` } } : {}) })]);
  };
  return { db, store, runtime, bus: runtime.bus, run, merchantId, addMedia, requests, close: identity.close };
}

// A separate in-memory SQLite instance executes the unchanged SQL/transactions.
// It is synthetic and never opens a .private file or an existing local service.
export function createContentSqlite(t, { merchantId = 'content-owner', sceneType = 'merchant', uiConfig = null } = {}) {
  const database = new DatabaseSync(':memory:');
  t?.after(() => database.close());
  database.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE merchants(id TEXT PRIMARY KEY,name TEXT,enabled INTEGER DEFAULT 1);
    CREATE TABLE company_profiles(merchant_id TEXT PRIMARY KEY REFERENCES merchants(id),name TEXT,description TEXT);
    INSERT INTO merchants(id,name) VALUES('content-owner','后台账号名'),('content-other','乙');
    INSERT INTO company_profiles VALUES('content-owner','独立资料名',''),('content-other','乙资料','');`);
  initializeLocalMerchantContent(database);
  const getMerchant = id => {
    const row = database.prepare('SELECT * FROM merchants WHERE id=?').get(id);
    if (!row) throw new MerchantStoreError('merchant_not_found', 404, '账号不存在。');
    if (!row.enabled) throw new MerchantStoreError('merchant_disabled', 403, '账号工作台已停用。');
    return { id, name: row.name, enabled: true, sceneType, uiConfig: resolveUiConfig(sceneType, uiConfig) };
  };
  const getCompany = id => {
    getMerchant(id);
    const company = database.prepare('SELECT name,description FROM company_profiles WHERE merchant_id=?').get(id);
    return { merchantId: id, ...company };
  };
  const transaction = fn => { database.exec('BEGIN IMMEDIATE'); try { const value = fn(); database.exec('COMMIT'); return value; } catch (error) { database.exec('ROLLBACK'); throw error; } };
  const content = localMerchantContent(database, { transaction, getCompany, getMerchant, StoreError: MerchantStoreError, now: () => CONTENT_TEST_NOW });
  const rules = createContentRules();
  const store = { ...content, getCompany, saveCompany(id, input) {
    const { name, description } = rules.company(input);
    return transaction(() => { getCompany(id); database.prepare('UPDATE company_profiles SET name=?,description=? WHERE merchant_id=?').run(name, description, id); return { merchantId: id, name, description }; });
  } };
  const addMedia = (id, { kind = 'image', merchant = merchantId, source = null, poster = false } = {}) => {
    database.prepare('INSERT INTO merchant_media VALUES(?,?,?,?,?,?)').run(id, merchant, kind, kind === 'video' ? 'video/mp4' : 'image/png', 24, Buffer.alloc(24));
    if (source) database.prepare('INSERT INTO merchant_image_sources VALUES(?,?)').run(id, source);
    if (poster) database.prepare('INSERT INTO merchant_media_posters VALUES(?,?,?,?,?)').run(id, merchant, 'image/png', 24, Buffer.alloc(24));
  };
  const addTerm = (id, name, type = 'categories', merchant = merchantId) => database.prepare(`INSERT INTO ${type === 'categories' ? 'catalog_categories' : 'catalog_tags'} VALUES(?,?,?)`).run(id, merchant, name);
  const addProduct = (id, { merchant = merchantId, name = id, sku = '', description = '', categoryId = null, mediaIds = ['photo'], tagIds = [], archived = false, createdAt = CONTENT_TEST_NOW } = {}) => {
    database.prepare('INSERT INTO catalog_products(id,merchant_id,name,sku,description,category_id,media_ids,archived,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id, merchant, name, sku, description, categoryId, JSON.stringify(mediaIds), Number(archived), createdAt);
    for (const tagId of tagIds) database.prepare('INSERT INTO catalog_product_tags VALUES(?,?,?)').run(merchant, id, tagId);
  };
  return { database, store, merchantId, addMedia, addTerm, addProduct };
}

export async function seedContentTerm(harness, id, name, type = 'categories', merchant = harness.merchantId) {
  await harness.db.query('INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES($1,$2,$3,$4)', [merchant, type === 'categories' ? 'category' : 'tag', id, name]);
}
export async function seedContentProduct(harness, id, { merchant = harness.merchantId, name = id, sku = '', description = '', categoryId = null, mediaIds = ['photo'], tagIds = [], archived = false, createdAt = CONTENT_TEST_NOW } = {}) {
  await harness.db.query(`INSERT INTO card_app.catalog_products(id,merchant_id,name,sku,description,category_id,media_ids,tag_ids,archived,created_at)
    VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10)`, [id, merchant, name, sku, description, categoryId, JSON.stringify(mediaIds), JSON.stringify(tagIds), archived, new Date(createdAt)]);
}
