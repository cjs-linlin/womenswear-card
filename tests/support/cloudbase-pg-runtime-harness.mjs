import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createBusinessDatabase, BUSINESS_MIGRATION_FILES } from './cloudbase-pg-business-harness.mjs';
import { createBusinessBus } from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import { BUSINESS_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/business-registry.mjs';
import { RUNTIME_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/runtime-registry.mjs';
import { decodeRuntimeError } from '../../src/server/storage/cloudbase-pg/runtime-errors.mjs';
import { createRuntimeQuery } from '../../src/server/storage/cloudbase-pg/runtime-query.mjs';
import { createContentExtension } from '../../src/server/storage/cloudbase-pg/content-adapter.mjs';
import { createCardExtension } from '../../src/server/storage/cloudbase-pg/card-adapter.mjs';
import { createProductionCardExtension } from '../../src/server/storage/cloudbase-pg/production-card-adapter.mjs';
import { createProductionContentExtension } from '../../src/server/storage/cloudbase-pg/production-content-adapter.mjs';
import { createCardRules } from '../../src/server/storage/domain/cards.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';

export const RUNTIME_NOW = Date.parse('2026-12-01T04:00:00.123Z');
export const RUNTIME_OWNER = Object.freeze({ kind: 'owner', appId: 'wx1234567890abcdef', tokenDigest: 'a'.repeat(64) });
export const RUNTIME_ENVIRONMENT = Object.freeze({ CARD_CLOUDBASE_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438', CARD_CLOUDBASE_REGION: 'ap-shanghai',
  CARD_CLOUDBASE_BASE_URL: 'https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com',
  CLOUDBASE_APIKEY: ['{}', JSON.stringify({ role: 'service_role' }), 'synthetic-runtime-only'].map(value => Buffer.from(value).toString('base64url')).join('.') });
export const RUNTIME_MIGRATION_FILES = Object.freeze([...BUSINESS_MIGRATION_FILES,
  '20261201090000_card_publication_runtime.sql', '20261201091000_card_media_runtime.sql']);
export const CAPACITY_MIGRATION_FILES = Object.freeze([...RUNTIME_MIGRATION_FILES, '20261201093000_card_runtime_capacity.sql']);
export const LINEAR_MIGRATION_FILES = Object.freeze([...CAPACITY_MIGRATION_FILES,'20261201100000_card_rpc_timeout_probe.sql','20261201100100_card_rpc_timeout_probe_cleanup.sql','20261201120000_card_runtime_linear.sql']);
export const PROJECTION_MIGRATION_FILES = Object.freeze([...LINEAR_MIGRATION_FILES,'20261201123000_card_template_projection.sql']);
export const READ_BUDGET_MIGRATION_FILES = Object.freeze([...PROJECTION_MIGRATION_FILES,'20261201130000_card_runtime_read_budget.sql']);
export const COMMIT_MIGRATION_FILES = Object.freeze([...READ_BUDGET_MIGRATION_FILES,'20261201133000_card_runtime_commit_slots.sql']);
export const GATEWAY_BUDGET_MIGRATION_FILES = Object.freeze([...COMMIT_MIGRATION_FILES,'20261201140000_card_gateway_write_budget.sql']);
export const LOCK_BUDGET_MIGRATION_FILES = Object.freeze([...GATEWAY_BUDGET_MIGRATION_FILES,'20261201143000_card_gateway_lock_budget.sql']);
export const TEMPLATE_VISIBILITY_MIGRATION_FILES = Object.freeze([...LOCK_BUDGET_MIGRATION_FILES,'20261201150000_card_template_visibility.sql']);
export async function createRuntimeDatabase({ includeMedia = true, storage = true, includeCapacity = false, includeLinear = false, includeProjection = false, includeReadBudget = false, includeCommitSlots = false, includeGatewayBudget = false, includeLockBudget = false, includeTemplateVisibility = false } = {}) {
  if (includeTemplateVisibility) includeLockBudget = true;
  if (includeLockBudget) includeGatewayBudget = true;
  if (includeGatewayBudget) includeCommitSlots = true;
  if (includeCommitSlots) includeReadBudget = true;
  if (includeReadBudget) includeProjection = true;
  if (includeProjection) includeLinear = true;
  if (includeLinear) includeCapacity = true;
  const db = await createBusinessDatabase();
  try {
    if (storage) await db.exec(`CREATE SCHEMA storage;
      CREATE TABLE storage.buckets(id text PRIMARY KEY,name text NOT NULL,public boolean NOT NULL DEFAULT false,file_size_limit bigint,allowed_mime_types text[]);
      CREATE TABLE storage.objects(id text PRIMARY KEY,bucket_id text NOT NULL,name text NOT NULL,metadata jsonb NOT NULL DEFAULT '{}',version text,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(bucket_id,name));
      ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
      GRANT USAGE ON SCHEMA storage TO service_role; GRANT SELECT ON storage.buckets,storage.objects TO service_role;
      INSERT INTO storage.buckets VALUES('card-business-private','card-business-private',false,18874368,ARRAY['image/png','image/jpeg','image/gif','image/webp','video/mp4','video/quicktime']);`);
    await db.exec(await readFile(new URL('../../cloudbase/migrations/20261201090000_card_publication_runtime.sql', import.meta.url), 'utf8'));
    if (includeMedia || includeCapacity) await db.exec(await readFile(new URL('../../cloudbase/migrations/20261201091000_card_media_runtime.sql', import.meta.url), 'utf8'));
    if (includeCapacity) await db.exec(await readFile(new URL('../../cloudbase/migrations/20261201093000_card_runtime_capacity.sql', import.meta.url), 'utf8'));
    if (includeLinear) for (const file of LINEAR_MIGRATION_FILES.slice(-3)) await db.exec(await readFile(new URL(`../../cloudbase/migrations/${file}`,import.meta.url),'utf8'));
    if (includeProjection) await db.exec(await readFile(new URL('../../cloudbase/migrations/20261201123000_card_template_projection.sql',import.meta.url),'utf8'));
    if (includeReadBudget) await db.exec(await readFile(new URL('../../cloudbase/migrations/20261201130000_card_runtime_read_budget.sql',import.meta.url),'utf8'));
    if (includeCommitSlots) await db.exec(await readFile(new URL('../../cloudbase/migrations/20261201133000_card_runtime_commit_slots.sql',import.meta.url),'utf8'));
    if (includeGatewayBudget) await db.exec(await readFile(new URL('../../cloudbase/migrations/20261201140000_card_gateway_write_budget.sql',import.meta.url),'utf8'));
    if (includeLockBudget) await db.exec(await readFile(new URL('../../cloudbase/migrations/20261201143000_card_gateway_lock_budget.sql',import.meta.url),'utf8'));
    if (includeTemplateVisibility) await db.exec(await readFile(new URL('../../cloudbase/migrations/20261201150000_card_template_visibility.sql',import.meta.url),'utf8'));
    return db;
  } catch (error) { await db.close(); throw error; }
}

export async function createRuntimeHarness(t, { now = () => RUNTIME_NOW, beforeRpc, afterRpc, includeMedia = false, includeCapacity = false, includeLinear = false, includeProjection = false, includeReadBudget = false, includeCommitSlots = false, includeGatewayBudget = false, includeLockBudget = false, includeTemplateVisibility = false } = {}) {
  if (includeTemplateVisibility) includeLockBudget = true;
  if (includeLockBudget) includeGatewayBudget = true;
  if (includeGatewayBudget) includeCommitSlots = true;
  if (includeCommitSlots) includeReadBudget = true;
  if (includeReadBudget) includeProjection = true;
  if (includeProjection) includeLinear = true;
  if (includeLinear) includeCapacity = true;
  const db = await createRuntimeDatabase({ includeMedia, includeCapacity, includeLinear, includeProjection, includeReadBudget, includeCommitSlots, includeGatewayBudget, includeLockBudget, includeTemplateVisibility });
  const descriptors = [...BUSINESS_RPC_DESCRIPTORS, ...RUNTIME_RPC_DESCRIPTORS];
  if (includeMedia || includeCapacity) descriptors.push(...(await import('../../src/server/storage/cloudbase-pg/media-runtime-registry.mjs')).MEDIA_RUNTIME_RPC_DESCRIPTORS);
  if (includeLinear) descriptors.push(...(await import('../../src/server/storage/cloudbase-pg/linear-runtime-registry.mjs')).LINEAR_RUNTIME_RPC_DESCRIPTORS);
  const allowed = new Set(descriptors.map(d => d.name)), requests = [];
  const client = { async rpc(name, params) {
    if (!allowed.has(name)) throw new Error('fixture RPC is not allowlisted');
    requests.push({ name, parameters: params }); await beforeRpc?.(name, params);
    let value;
    try {
      value = (await db.transaction(async tx => {
        await tx.exec('SET LOCAL ROLE service_role');
        await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
        return tx.query(`SELECT public.${name}($1::jsonb,$2::jsonb${params.p_request ? ',$3::jsonb' : ''}) AS value`,
          [JSON.stringify(params.p_context), JSON.stringify(params.p_args), ...(params.p_request ? [JSON.stringify(params.p_request)] : [])]);
      })).rows[0].value;
    } catch (error) {
      const decoded = decodeRuntimeError({ status: Number(error.code?.slice(2)), payload: { code: error.code, message: error.message } });
      if (decoded) throw decoded;
      throw error;
    }
    await afterRpc?.(name, params, value);
    return value;
  } };
  const runtime = createBusinessBus({ client, descriptors, now });
  const query = includeLinear ? (await import('../../src/server/storage/cloudbase-pg/linear-runtime-query.mjs')).createLinearRuntimeQuery({bus:runtime.bus}) : createRuntimeQuery({ bus: runtime.bus });
  const cards = createProductionCardExtension(runtime.bus, { query });
  const content = createProductionContentExtension(runtime.bus, { query });
  const store = Object.freeze({ ...createContentExtension(runtime.bus).methods, ...createCardExtension(runtime.bus).methods, ...content.methods, ...cards.methods });
  let closePromise;
  const close = () => closePromise ??= (async () => { await runtime.close(); await db.close(); })();
  t?.after(close);
  const run = fn => runtime.runWithContext({ actor: RUNTIME_OWNER }, fn);
  const pub = fn => runtime.runWithContext({ actor: { kind: 'public' } }, fn);
  const service = fn => runtime.runWithContext({ actor: { kind: 'service' } }, fn);
  const h = { db, client, runtime, bus: runtime.bus, query, store, controls: cards.controls, run, pub, service, requests, close, merchantId: 'runtime-owner' };
  return h;
}
export const runtimeTemplate = body => createCardRules(MerchantStoreError).normalizeTemplate({ name: '合成模板', sections: { intro: { selected: true }, series: { itemIds: ['item'] } },
  categories: [{ categoryId: 'cat', productIds: ['prod'], limit: null }], ...body });

export async function seedRuntimeOwner(h, { productCount = 1, questions = null, scene = 'merchant', mode = 'required' } = {}) {
  const profile = { name: '展示😀名称', englishName: 'Name', description: '合成说明\n\u0001', slogan: '', intro: { enabled: true, title: '', mediaIds: ['intro', 'qr'] },
    services: { enabled: true, items: [] }, series: { enabled: true, title: '作品😀', items: [{ id: 'item', title: '作品一', description: '', mediaIds: ['photo'] }] },
    cases: { enabled: false, items: [] }, qualifications: { enabled: true, items: [{ id: 'qr-only', title: '私有二维码', description: '', mediaIds: ['qr'] }] } };
  const contact = { name: '合成联系人', phone: '13812345678', address: '合成地址', qrMediaId: 'qr' };
  await h.db.query(`INSERT INTO card_app.merchants(id,name,profile,contact,scene_type,ui_config,questionnaire) VALUES($1,'后台名称',$2::jsonb,$3::jsonb,$4,$5::jsonb,$6::jsonb)`,
    [h.merchantId, JSON.stringify(profile), JSON.stringify(contact), scene, JSON.stringify({ contact: { questionnaireMode: mode } }), questions === null ? null : JSON.stringify({ questions })]);
  await h.db.query("INSERT INTO card_app.wechat_identities(app_id,open_id,merchant_id) VALUES($1,'runtime-open',$2)", [RUNTIME_OWNER.appId, h.merchantId]);
  await h.db.query(`INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at) VALUES($1,$2,'runtime-open',$3,$4)`,
    [RUNTIME_OWNER.tokenDigest, RUNTIME_OWNER.appId, new Date(RUNTIME_NOW - 60000), new Date(RUNTIME_NOW + 7 * 86400000)]);
  for (const id of ['intro', 'photo', 'qr']) {
    const ref = { bucket: 'card-business-private', objectKey: `business/v1/merchant/${h.merchantId}/${id}/main`, contentType: 'image/png', bytes: 24, sha256: createHash('sha256').update(Buffer.alloc(24)).digest('hex') };
    await h.db.query(`INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,objects) VALUES($1,$2,'image','image/png',24,$3::jsonb)`, [id, h.merchantId, JSON.stringify({ main: ref })]);
  }
  await h.db.query("INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES($1,'category','cat','分类'),($1,'tag','tag','标签')", [h.merchantId]);
  const ids = Array.from({ length: productCount }, (_, index) => index === 0 ? 'prod' : `prod${index}`);
  if (ids.length) await h.db.query(`INSERT INTO card_app.catalog_products(id,merchant_id,name,sku,description,category_id,media_ids,tag_ids,created_at)
    SELECT x.id,$1,'产品'||x.id,'SKU','详情','cat','["photo","qr"]'::jsonb,'["tag"]'::jsonb,$3::timestamptz FROM unnest($2::text[]) x(id)`, [h.merchantId, ids, new Date(RUNTIME_NOW - 86400000)]);
  return { profile, contact, ids };
}
