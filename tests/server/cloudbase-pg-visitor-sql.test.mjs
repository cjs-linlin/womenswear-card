import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createUi3Database } from '../support/cloudbase-pg-ui3-harness.mjs';
import { MOBILE_MIGRATION_FILES, MOBILE_READINESS_RPC_COUNT, MOBILE_READINESS_TABLE_COUNT } from '../../src/server/storage/cloudbase-pg/mobile-runtime-bridge.mjs';
import { VISITOR_UNLOCK_LIFETIME_MS } from '../../src/server/storage/domain/visitor-h5.mjs';

const MIGRATION_DIR = new URL('../../cloudbase/migrations/', import.meta.url);
const VISITOR_MIGRATION = new URL('20261215010000_card_visitor_h5.sql', MIGRATION_DIR);
const SHOWCASE_MIGRATION = new URL('20261216010000_card_visitor_showcase.sql', MIGRATION_DIR);
const MERCHANT_COLUMNS_MIGRATION = new URL('20261217010000_card_visitor_merchant_columns.sql', MIGRATION_DIR);
const MOBILE_VIDEO_MIGRATION = new URL('20261217020000_card_mobile_video.sql', MIGRATION_DIR);
const NOW = Date.parse('2026-12-15T04:00:00.000Z');
const DAY_MS = 86_400_000;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const hex = (byte = 1) => randomBytes(32).fill(byte).toString('hex');
const DEFAULT_SHOWCASE_V2 = {
  version: 2,
  columns: {
    new: { mode: 'all', productIds: [] },
    hot: { mode: 'all', productIds: [] },
  },
};
const DEFAULT_COLUMNS = [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }];
const FROZEN_MOBILE_HASHES = Object.freeze([
  ['20261214010000_card_mobile_identity.sql', 'bb023c3cc3ca2d3830959e8d59eebfa8a4d43b07635c40a68e22482c7ecda34a'],
  ['20261214011000_card_mobile_content_media.sql', 'e4a396ecaea803390338db5b94ae0c0ff1e9bed17da0cb8a6166188d8e5991c8'],
  ['20261214012000_card_mobile_runtime.sql', '5f4c95610054235362b15a7c021020d799fa193e03b6cb0c3e2db299820c21c7'],
  ['20261215010000_card_visitor_h5.sql', 'f50dfd8a064394aa46542de13b841060f9ed75e51492ba91b3a825ea302ba6ef'],
  ['20261216010000_card_visitor_showcase.sql', '381c1e52214bd34cc11f1cfde87d7a32641d5399d8b366f1192ea08437c3c940'],
  ['20261217010000_card_visitor_merchant_columns.sql', 'c9b10ab92476b7969023d54610534a5f2cdaa1bda1e93174e4d0aa4d9edf699a'],
  ['20261217020000_card_mobile_video.sql', '90fcc333504212d87b6c7ddb989f698a830574bcac169ef25b9e3426340bf346'],
  ['20261218010000_card_media_limit_and_featured_map.sql', '61141090aedfc7fa7af21539f0d02c014e5d7278a23538820986988141f2d595'],
]);
const ADMIN_VERIFIER = `scrypt$32768$8$3$${'z'.repeat(21)}A$${'z'.repeat(85)}A`;
const publicActor = () => ({ kind: 'public' });
const serviceActor = () => ({ kind: 'service' });
const mobileActor = tokenDigest => ({ kind: 'mobile', tokenDigest });
const adminActor = () => ({ kind: 'admin', tokenDigest: randomBytes(32).toString('hex'), epoch: randomBytes(32).toString('base64url') });
const ctx = (actor, nowMs = NOW) => ({ actor, nowMs, clockSampleMs: nowMs + 365 * DAY_MS });
const iso = ms => new Date(ms).toISOString();
const DEFAULT_FIELDS = [
  { id: 'name', label: '您的称呼', required: true },
  { id: 'wechat', label: '微信号', required: true },
  { id: 'channel', label: '采购渠道/店铺名', required: true },
];
const DEFAULT_QUESTIONNAIRE = { enabled: true, fields: DEFAULT_FIELDS };
const CUSTOM_FIELDS = [
  { id: 'name', label: '您的称呼', required: true },
  { id: 'wechat', label: '微信号', required: false },
  { id: 'channel', label: '采购渠道', required: true },
  { id: 'company', label: '公司名称', required: false },
];

function envelope(operation, args, actor, issuedAtMs = NOW, requestId = randomUUID()) {
  const canonicalText = JSON.stringify({ v: 1, operation, actor, args, issuedAtMs });
  return { requestId, issuedAtMs, canonicalText, requestHash: sha256(canonicalText) };
}
function decodeCardError(error) {
  const marker = 'CARD_ERROR_V1:';
  const message = String(error?.message ?? '');
  const index = message.indexOf(marker);
  if (index < 0) throw new Error(`Missing CARD_ERROR_V1 marker in: ${message}`);
  return JSON.parse(message.slice(index + marker.length));
}
async function expectCardError(promise, status, code, messageKey = 'default') {
  let caught;
  try { await promise; } catch (error) { caught = error; }
  assert.ok(caught, `expected ${code} (${status})`);
  assert.equal(caught.code, `PT${status}`, `${code}: ${caught.message}`);
  assert.deepEqual(decodeCardError(caught), { code, messageKey });
  return caught;
}
async function expectSqlError(promise, { code, match } = {}) {
  let caught;
  try { await promise; } catch (error) { caught = error; }
  assert.ok(caught, 'expected SQL error');
  if (code !== undefined) assert.equal(caught.code, code, caught.message);
  if (match !== undefined) assert.match(String(caught.message), match);
  return caught;
}

async function openDatabase(t) {
  const db = await createUi3Database({ includeUi4: true, includeMobile: true });
  t.after(() => db.close());
  return db;
}
async function asService(db, fn) {
  return db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE service_role');
    await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", ['service_role']);
    return fn(tx);
  });
}
async function serviceQuery(db, sql, params = []) {
  return asService(db, tx => tx.query(sql, params));
}
async function callVisitorRead(db, context, args) {
  const result = await serviceQuery(db,
    'SELECT public.card_visitor_v1_read($1::jsonb,$2::jsonb) AS value',
    [JSON.stringify(context), JSON.stringify(args)]);
  return result.rows[0].value;
}
async function callVisitorCommand(db, context, args, request) {
  const result = await serviceQuery(db,
    'SELECT public.card_visitor_v1_command($1::jsonb,$2::jsonb,$3::jsonb) AS value',
    [JSON.stringify(context), JSON.stringify(args), JSON.stringify(request)]);
  return result.rows[0].value;
}
async function callMobileRead(db, context, args) {
  const result = await serviceQuery(db,
    'SELECT public.card_mobile_v1_read($1::jsonb,$2::jsonb) AS value',
    [JSON.stringify(context), JSON.stringify(args)]);
  return result.rows[0].value;
}
async function callMobileCommand(db, context, args, request) {
  const result = await serviceQuery(db,
    'SELECT public.card_mobile_v1_command($1::jsonb,$2::jsonb,$3::jsonb) AS value',
    [JSON.stringify(context), JSON.stringify(args), JSON.stringify(request)]);
  return result.rows[0].value;
}
async function callEngagement(db, name, context, args, request) {
  const params = [JSON.stringify(context), JSON.stringify(args)];
  const sql = request === undefined
    ? `SELECT public.${name}($1::jsonb,$2::jsonb) AS value`
    : `SELECT public.${name}($1::jsonb,$2::jsonb,$3::jsonb) AS value`;
  if (request !== undefined) params.push(JSON.stringify(request));
  const result = await serviceQuery(db, sql, params);
  return result.rows[0].value;
}
async function privateScalar(db, sql, params = []) {
  const result = await serviceQuery(db, sql, params);
  return result.rows[0].value;
}
async function callVisitorAdminGet(db, context, args = {}) {
  const result = await serviceQuery(db,
    'SELECT public.card_visitor_v1_admin_get($1::jsonb,$2::jsonb) AS value',
    [JSON.stringify(context), JSON.stringify(args)]);
  return result.rows[0].value;
}
async function callVisitorAdminSave(db, context, args, request) {
  const result = await serviceQuery(db,
    'SELECT public.card_visitor_v1_admin_save($1::jsonb,$2::jsonb,$3::jsonb) AS value',
    [JSON.stringify(context), JSON.stringify(args), JSON.stringify(request)]);
  return result.rows[0].value;
}
async function seedAdmin(db, actor, nowMs = NOW) {
  await db.query(
    `INSERT INTO card_admin.admin_credentials(id,username,password_verifier,credential_source,credential_epoch,session_policy)
     VALUES(1,'admin',$1,'password',$2,'["fixed",3600000]'::jsonb)`,
    [ADMIN_VERIFIER, actor.epoch],
  );
  await db.query(
    `INSERT INTO card_admin.admin_sessions(token_digest,credential_epoch,created_at,expires_at)
     VALUES($1,$2,to_timestamp($3::double precision/1000.0),to_timestamp($4::double precision/1000.0))`,
    [actor.tokenDigest, actor.epoch, nowMs - 60_000, nowMs + DAY_MS],
  );
}
async function openLegacyChainDatabase() {
  const db = await createUi3Database({ includeUi4: true });
  for (const file of MOBILE_MIGRATION_FILES.slice(0, 4)) {
    await db.exec(await readFile(new URL(file, MIGRATION_DIR), 'utf8'));
  }
  return db;
}
async function openShowcaseChainDatabase() {
  const db = await createUi3Database({ includeUi4: true });
  for (const file of MOBILE_MIGRATION_FILES.slice(0, 5)) {
    await db.exec(await readFile(new URL(file, MIGRATION_DIR), 'utf8'));
  }
  return db;
}
async function openMerchantColumnsChainDatabase() {
  const db = await createUi3Database({ includeUi4: true });
  for (const file of MOBILE_MIGRATION_FILES.slice(0, 6)) {
    await db.exec(await readFile(new URL(file, MIGRATION_DIR), 'utf8'));
  }
  return db;
}

async function insertMerchant(db, {
  id, name = id, enabled = true, expireAt = null, profile = {}, contact = null, dataVersion = 0,
} = {}) {
  await db.query(
    `INSERT INTO card_app.merchants(id,name,enabled,expire_at,profile,contact,data_version)
     VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`,
    [id, name, enabled, expireAt === null ? null : iso(expireAt), JSON.stringify({ name, ...profile }),
      contact === null ? null : JSON.stringify(contact), dataVersion],
  );
}
async function insertTerm(db, { merchantId, kind = 'tag', id, name }) {
  await db.query('INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES($1,$2,$3,$4)',
    [merchantId, kind, id, name]);
}
async function insertMedia(db, { id, merchantId, contentType = 'image/png', bytes = 64 }) {
  const ref = {
    bucket: 'card-business-private',
    objectKey: `business/v1/merchant/${merchantId}/${id}/main`,
    contentType, bytes, sha256: 'a'.repeat(64),
  };
  await db.query(
    `INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,objects)
     VALUES($1,$2,'image',$3,$4,$5::jsonb)`,
    [id, merchantId, contentType, bytes, JSON.stringify({ main: ref })],
  );
  return ref;
}
async function insertProduct(db, {
  id, merchantId, name = id, sku = '', description = '', tagIds = [], mediaIds = [],
  archived = false, deleted = false, createdAt = NOW,
}) {
  await db.query(
    `INSERT INTO card_app.catalog_products(id,merchant_id,name,sku,description,media_ids,tag_ids,archived,created_at,deleted_at)
     VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,to_timestamp($9::double precision/1000.0),
       CASE WHEN $10 THEN to_timestamp($9::double precision/1000.0) ELSE NULL END)`,
    [id, merchantId, name, sku, description, JSON.stringify(mediaIds), JSON.stringify(tagIds),
      archived, createdAt, deleted],
  );
}
async function insertSettings(db, {
  merchantId, slug, accessEnabled = true, posterStyle = 'minimal',
  showcase = DEFAULT_SHOWCASE_V2, questionnaire = DEFAULT_QUESTIONNAIRE,
  createdAt = NOW, updatedAt = NOW,
}) {
  await db.query(
    `INSERT INTO card_app.visitor_card_settings
       (merchant_id,slug,access_enabled,poster_style,showcase,questionnaire,created_at,updated_at)
     VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,to_timestamp($7::double precision/1000.0),to_timestamp($8::double precision/1000.0))`,
    [merchantId, slug, accessEnabled, posterStyle, JSON.stringify(showcase), JSON.stringify(questionnaire),
      createdAt, updatedAt],
  );
}
async function insertMobileSession(db, { merchantId, phone, tokenDigest }) {
  const epoch = randomUUID();
  const verifier = `scrypt$32768$8$3$${'a'.repeat(21)}A$${'a'.repeat(85)}A`;
  await db.query(
    `INSERT INTO card_app.merchant_mobile_credentials(merchant_id,phone,password_verifier,credential_epoch,updated_at)
     VALUES($1,$2,$3,$4,to_timestamp($5::double precision/1000.0))`,
    [merchantId, phone, verifier, epoch, NOW],
  );
  await db.query(
    `INSERT INTO card_app.merchant_mobile_sessions(token_digest,merchant_id,credential_epoch,created_at,expires_at)
     VALUES($1,$2,$3,to_timestamp($4::double precision/1000.0),to_timestamp($5::double precision/1000.0))`,
    [tokenDigest, merchantId, epoch, NOW, NOW + 30 * DAY_MS],
  );
}

test('39-migration visitor catalog, RLS, ACL, indexes, constraints, guards and readiness are exact and idempotent', async t => {
  // All pre-existing migrations stay byte-for-byte unchanged.
  for (const [file, expected] of FROZEN_MOBILE_HASHES) {
    assert.equal(sha256(await readFile(new URL(file, MIGRATION_DIR))), expected, `frozen migration changed: ${file}`);
  }
  const db = await openDatabase(t);
  const ledger = (await db.query(
    'SELECT version,name,schema_contract_version,application_table_count FROM card_meta.schema_migrations ORDER BY version',
  )).rows;
  assert.equal(ledger.length, 43);
  assert.deepEqual(ledger.slice(-13), [
    { version: '20261214011000', name: 'card_mobile_content_media', schema_contract_version: 2, application_table_count: 27 },
    { version: '20261214012000', name: 'card_mobile_runtime', schema_contract_version: 2, application_table_count: 27 },
    { version: '20261215010000', name: 'card_visitor_h5', schema_contract_version: 2, application_table_count: 30 },
    { version: '20261216010000', name: 'card_visitor_showcase', schema_contract_version: 2, application_table_count: 31 },
    { version: '20261217010000', name: 'card_visitor_merchant_columns', schema_contract_version: 2, application_table_count: 31 },
    { version: '20261217020000', name: 'card_mobile_video', schema_contract_version: 2, application_table_count: 31 },
    { version: '20261218010000', name: 'card_media_limit_and_featured_map', schema_contract_version: 2, application_table_count: 31 },
    { version: '20261225010000', name: 'card_mobile_ai_quota', schema_contract_version: 2, application_table_count: 32 },
    { version: '20261228010000', name: 'card_merchant_rename', schema_contract_version: 2, application_table_count: 32 },
    { version: '20261229010000', name: 'card_mobile_ai_pipeline', schema_contract_version: 2, application_table_count: 33 },
    { version: '20261229020000', name: 'card_mobile_ai_pipeline_concurrency', schema_contract_version: 2, application_table_count: 33 },
    { version: '20261229030000', name: 'card_mobile_ai_pipeline_image_source', schema_contract_version: 2, application_table_count: 33 },
    { version: '20261229040000', name: 'card_mobile_ai_pipeline_pose', schema_contract_version: 2, application_table_count: 33 },
  ]);
  assert.deepEqual(ledger.at(-1), {
    version: '20261229040000', name: 'card_mobile_ai_pipeline_pose',
    schema_contract_version: 2, application_table_count: 33,
  });
  const readiness = (await serviceQuery(db,
    'SELECT card_app.ui2_readiness($1::jsonb,$2::jsonb) AS value',
    [JSON.stringify(ctx(serviceActor())), '{}'])).rows[0].value;
  assert.deepEqual(readiness, {
    ready: true, migrations: ledger.map(row => row.version),
    rpcCount: MOBILE_READINESS_RPC_COUNT, tableCount: MOBILE_READINESS_TABLE_COUNT,
  });
  assert.equal(readiness.migrations.length, 43);
  assert.equal(MOBILE_READINESS_RPC_COUNT, 90);
  assert.equal(MOBILE_READINESS_TABLE_COUNT, 33);
  assert.equal(MOBILE_MIGRATION_FILES.length, 14);
  assert.equal(MOBILE_MIGRATION_FILES[4], '20261216010000_card_visitor_showcase.sql');
  assert.equal(MOBILE_MIGRATION_FILES[5], '20261217010000_card_visitor_merchant_columns.sql');
  assert.equal(MOBILE_MIGRATION_FILES[6], '20261217020000_card_mobile_video.sql');
  assert.equal(MOBILE_MIGRATION_FILES[7], '20261218010000_card_media_limit_and_featured_map.sql');
  assert.equal(MOBILE_MIGRATION_FILES[8], '20261225010000_card_mobile_ai_quota.sql');
  assert.equal(MOBILE_MIGRATION_FILES[9], '20261228010000_card_merchant_rename.sql');
  assert.equal(MOBILE_MIGRATION_FILES[10], '20261229010000_card_mobile_ai_pipeline.sql');
  assert.equal(MOBILE_MIGRATION_FILES[11], '20261229020000_card_mobile_ai_pipeline_concurrency.sql');
  assert.equal(MOBILE_MIGRATION_FILES[12], '20261229030000_card_mobile_ai_pipeline_image_source.sql');
  assert.equal(MOBILE_MIGRATION_FILES[13], '20261229040000_card_mobile_ai_pipeline_pose.sql');

  const fingerprint = async () => (await db.query(
    `SELECT (SELECT count(*)::int FROM card_app.visitor_card_settings) AS settings,
            (SELECT count(*)::int FROM card_meta.schema_migrations) AS ledger,
            (SELECT count(*)::int FROM card_app.visitor_showcase_settings) AS showcase_settings,
            (SELECT row_to_json(s)::text FROM card_app.visitor_showcase_settings s WHERE s.id=1) AS showcase_row,
            (SELECT count(*)::int FROM information_schema.columns
              WHERE table_schema='card_app' AND table_name='visitor_card_settings' AND column_name='column_names') AS column_names`,
  )).rows[0];
  const beforeReplay = await fingerprint();
  assert.equal(beforeReplay.column_names, 1);
  await db.exec(await readFile(VISITOR_MIGRATION, 'utf8'));
  await db.exec(await readFile(SHOWCASE_MIGRATION, 'utf8'));
  await db.exec(await readFile(MERCHANT_COLUMNS_MIGRATION, 'utf8'));
  await db.exec(await readFile(MOBILE_VIDEO_MIGRATION, 'utf8'));
  assert.deepEqual(await fingerprint(), beforeReplay);

  // Guard negatives: missing ledger, wrong chain, wrong latest row and pre-existing new objects.
  async function expectShowcaseGuard(dbInstance) {
    await expectSqlError(dbInstance.exec(await readFile(SHOWCASE_MIGRATION, 'utf8')),
      { message: 'CARD_VISITOR_SHOWCASE_GUARD' });
  }
  const empty = await createUi3Database({ includeUi3: false });
  try { await expectShowcaseGuard(empty); } finally { await empty.close(); }
  const missingLast = await openLegacyChainDatabase();
  try {
    await missingLast.query("DELETE FROM card_meta.schema_migrations WHERE version='20261215010000'");
    await expectShowcaseGuard(missingLast);
  } finally { await missingLast.close(); }
  const extraRow = await openLegacyChainDatabase();
  try {
    await extraRow.query(
      "INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261215999999','drift_migration',2,30)");
    await expectShowcaseGuard(extraRow);
  } finally { await extraRow.close(); }
  const wrongLatest = await openLegacyChainDatabase();
  try {
    await wrongLatest.query(
      "UPDATE card_meta.schema_migrations SET application_table_count=29 WHERE version='20261215010000'");
    await expectShowcaseGuard(wrongLatest);
  } finally { await wrongLatest.close(); }
  const preTable = await openLegacyChainDatabase();
  try {
    await preTable.exec('CREATE TABLE card_app.visitor_showcase_settings(id integer)');
    await expectShowcaseGuard(preTable);
  } finally { await preTable.close(); }
  const preFunction = await openLegacyChainDatabase();
  try {
    await preFunction.exec(`CREATE FUNCTION card_app.visitor_v1_columns() RETURNS jsonb
      LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS 'SELECT ''[]''::jsonb'`);
    await expectShowcaseGuard(preFunction);
  } finally { await preFunction.close(); }
  const preAdmin = await openLegacyChainDatabase();
  try {
    await preAdmin.exec(`CREATE FUNCTION public.card_visitor_v1_admin_get(p_context jsonb, p_args jsonb) RETURNS jsonb
      LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS 'SELECT ''{}''::jsonb'`);
    await expectShowcaseGuard(preAdmin);
  } finally { await preAdmin.close(); }

  // Guard negatives for migration 35: missing/wrong ledger, wrong latest row and pre-existing new objects.
  async function expectMerchantColumnsGuard(dbInstance) {
    await expectSqlError(dbInstance.exec(await readFile(MERCHANT_COLUMNS_MIGRATION, 'utf8')),
      { message: 'CARD_VISITOR_MERCHANT_COLUMNS_GUARD' });
  }
  const empty35 = await createUi3Database({ includeUi3: false });
  try { await expectMerchantColumnsGuard(empty35); } finally { await empty35.close(); }
  const missingLast35 = await openShowcaseChainDatabase();
  try {
    await missingLast35.query("DELETE FROM card_meta.schema_migrations WHERE version='20261216010000'");
    await expectMerchantColumnsGuard(missingLast35);
  } finally { await missingLast35.close(); }
  const extraRow35 = await openShowcaseChainDatabase();
  try {
    await extraRow35.query(
      "INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261216999999','drift_migration',2,31)");
    await expectMerchantColumnsGuard(extraRow35);
  } finally { await extraRow35.close(); }
  const wrongLatest35 = await openShowcaseChainDatabase();
  try {
    await wrongLatest35.query(
      "UPDATE card_meta.schema_migrations SET application_table_count=30 WHERE version='20261216010000'");
    await expectMerchantColumnsGuard(wrongLatest35);
  } finally { await wrongLatest35.close(); }
  const preColumn = await openShowcaseChainDatabase();
  try {
    await preColumn.exec('ALTER TABLE card_app.visitor_card_settings ADD COLUMN column_names jsonb');
    await expectMerchantColumnsGuard(preColumn);
  } finally { await preColumn.close(); }
  const preColumnsFunction = await openShowcaseChainDatabase();
  try {
    await preColumnsFunction.exec(`CREATE FUNCTION card_app.visitor_v1_columns(p_mid text) RETURNS jsonb
      LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS 'SELECT ''[]''::jsonb'`);
    await expectMerchantColumnsGuard(preColumnsFunction);
  } finally { await preColumnsFunction.close(); }
  const missingOldColumns = await openShowcaseChainDatabase();
  try {
    await missingOldColumns.exec('DROP FUNCTION card_app.visitor_v1_columns()');
    await expectMerchantColumnsGuard(missingOldColumns);
  } finally { await missingOldColumns.close(); }

  // Guard negatives for migration 36: missing/wrong ledger, wrong latest row and pre-existing new objects.
  async function expectMobileVideoGuard(dbInstance) {
    await expectSqlError(dbInstance.exec(await readFile(MOBILE_VIDEO_MIGRATION, 'utf8')),
      { message: 'CARD_MOBILE_VIDEO_GUARD' });
  }
  const empty36 = await createUi3Database({ includeUi3: false });
  try { await expectMobileVideoGuard(empty36); } finally { await empty36.close(); }
  const missingLast36 = await openMerchantColumnsChainDatabase();
  try {
    await missingLast36.query("DELETE FROM card_meta.schema_migrations WHERE version='20261217010000'");
    await expectMobileVideoGuard(missingLast36);
  } finally { await missingLast36.close(); }
  const extraRow36 = await openMerchantColumnsChainDatabase();
  try {
    await extraRow36.query(
      "INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261217999999','drift_migration',2,31)");
    await expectMobileVideoGuard(extraRow36);
  } finally { await extraRow36.close(); }
  const wrongLatest36 = await openMerchantColumnsChainDatabase();
  try {
    await wrongLatest36.query(
      "UPDATE card_meta.schema_migrations SET application_table_count=30 WHERE version='20261217010000'");
    await expectMobileVideoGuard(wrongLatest36);
  } finally { await wrongLatest36.close(); }

  // Exact visitor table columns and outbox extension.
  async function columns(table) {
    return (await db.query(
      `SELECT column_name,data_type,is_nullable,column_default
       FROM information_schema.columns WHERE table_schema='card_app' AND table_name=$1
       ORDER BY ordinal_position`, [table])).rows;
  }
  const settingsColumns = await columns('visitor_card_settings');
  assert.deepEqual(settingsColumns.map(row => row.column_name),
    ['merchant_id', 'slug', 'access_enabled', 'poster_style', 'showcase', 'questionnaire', 'created_at', 'updated_at', 'column_names']);
  assert.equal(settingsColumns.find(row => row.column_name === 'slug').data_type, 'text');
  assert.equal(settingsColumns.find(row => row.column_name === 'access_enabled').data_type, 'boolean');
  assert.equal(settingsColumns.find(row => row.column_name === 'poster_style').data_type, 'text');
  assert.equal(settingsColumns.find(row => row.column_name === 'showcase').data_type, 'jsonb');
  assert.equal(settingsColumns.find(row => row.column_name === 'questionnaire').data_type, 'jsonb');
  assert.equal(settingsColumns.find(row => row.column_name === 'column_names').data_type, 'jsonb');
  assert.equal(settingsColumns.find(row => row.column_name === 'column_names').is_nullable, 'NO');
  assert.equal(settingsColumns.find(row => row.column_name === 'column_names').column_default,
    `'[{"id": "new", "name": "新款"}, {"id": "hot", "name": "热销"}]'::jsonb`);
  const settingsCheckNames = (await db.query(
    `SELECT conname FROM pg_constraint
     WHERE conrelid='card_app.visitor_card_settings'::regclass AND contype='c' ORDER BY conname`)).rows.map(row => row.conname);
  assert.deepEqual(settingsCheckNames, [
    'visitor_card_settings_column_names_check', 'visitor_card_settings_poster_style_check',
    'visitor_card_settings_questionnaire_check', 'visitor_card_settings_showcase_check',
    'visitor_card_settings_slug_check',
  ]);
  const showcaseColumns = await columns('visitor_showcase_settings');
  assert.deepEqual(showcaseColumns.map(row => row.column_name), ['id', 'columns', 'updated_at']);
  assert.equal(showcaseColumns.find(row => row.column_name === 'id').data_type, 'integer');
  assert.equal(showcaseColumns.find(row => row.column_name === 'columns').data_type, 'jsonb');
  assert.equal(showcaseColumns.find(row => row.column_name === 'updated_at').data_type, 'timestamp with time zone');
  const showcaseSeed = (await db.query(
    'SELECT id,columns FROM card_app.visitor_showcase_settings ORDER BY id')).rows;
  assert.deepEqual(showcaseSeed, [{ id: 1, columns: DEFAULT_COLUMNS }]);
  const showcaseConstraints = (await db.query(
    `SELECT conname,contype,pg_get_constraintdef(oid) AS def FROM pg_constraint
     WHERE conrelid='card_app.visitor_showcase_settings'::regclass AND contype IN ('c','p') ORDER BY conname`)).rows;
  assert.deepEqual(showcaseConstraints.map(row => row.conname),
    ['visitor_showcase_settings_columns_check', 'visitor_showcase_settings_id_check', 'visitor_showcase_settings_pkey']);
  assert.match(showcaseConstraints[0].def, /jsonb_typeof\(columns\) = 'array'::text/);
  assert.match(showcaseConstraints[0].def, /char_length\(\(\(columns -> 0\) ->> 'name'::text\)\) >= 1/);
  assert.match(showcaseConstraints[0].def, /\(\(columns -> 0\) ->> 'id'::text\) = 'new'::text/);
  assert.match(showcaseConstraints[1].def, /CHECK \(\(id = 1\)\)/);
  assert.match(showcaseConstraints[2].def, /PRIMARY KEY \(id\)/);
  for (const bad of [
    `INSERT INTO card_app.visitor_showcase_settings(id,columns) VALUES(2,'[{"id":"new","name":"新款"},{"id":"hot","name":"热销"}]'::jsonb)`,
    `UPDATE card_app.visitor_showcase_settings SET columns='[{"id":"new","name":"新款"}]'::jsonb WHERE id=1`,
    `UPDATE card_app.visitor_showcase_settings SET columns='[{"id":"hot","name":"热销"},{"id":"new","name":"新款"}]'::jsonb WHERE id=1`,
    `UPDATE card_app.visitor_showcase_settings SET columns='[{"id":"new","name":"新款","extra":1},{"id":"hot","name":"热销"}]'::jsonb WHERE id=1`,
    `UPDATE card_app.visitor_showcase_settings SET columns='[{"id":"new","name":""},{"id":"hot","name":"热销"}]'::jsonb WHERE id=1`,
    `UPDATE card_app.visitor_showcase_settings SET columns='[{"id":"new","name":"123456789012345678901"},{"id":"hot","name":"热销"}]'::jsonb WHERE id=1`,
    `UPDATE card_app.visitor_showcase_settings SET columns='[{"id":"new","name":1},{"id":"hot","name":"热销"}]'::jsonb WHERE id=1`,
  ]) await expectSqlError(db.query(bad), { code: '23514' });
  assert.deepEqual((await db.query(
    'SELECT id,columns FROM card_app.visitor_showcase_settings')).rows, showcaseSeed);
  assert.deepEqual((await columns('visitor_h5_leads')).map(row => row.column_name),
    ['id', 'merchant_id', 'slug', 'answers', 'fields', 'submitted_at']);
  assert.deepEqual((await columns('visitor_h5_unlocks')).map(row => row.column_name),
    ['token_digest', 'merchant_id', 'slug', 'lead_id', 'created_at', 'expires_at']);
  const outboxColumns = await columns('notification_outbox');
  assert.equal(outboxColumns.find(row => row.column_name === 'visitor_lead_id').data_type, 'text');
  assert.equal(outboxColumns.find(row => row.column_name === 'visitor_lead_id').is_nullable, 'YES');
  assert.ok(outboxColumns.some(row => row.column_name === 'lead_id'));

  // RLS and service-only policies/grants.
  const rls = (await db.query(
    `SELECT c.relname,bool_and(c.relrowsecurity) AS enabled,
       bool_and(EXISTS(SELECT 1 FROM pg_policies p WHERE p.schemaname='card_app' AND p.tablename=c.relname
         AND p.policyname=c.relname||'_service' AND p.roles=ARRAY['service_role']::name[] AND p.cmd='ALL'))
       AS policy_ok
     FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='card_app' AND c.relname IN ('visitor_card_settings','visitor_h5_leads','visitor_h5_unlocks','visitor_showcase_settings')
     GROUP BY c.relname`)).rows;
  assert.equal(rls.length, 4);
  assert.ok(rls.every(row => row.enabled && row.policy_ok));
  const tableAcl = (await db.query(
    `SELECT c.relname,pg_get_userbyid(a.grantee) AS grantee,a.privilege_type
     FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace,
       LATERAL aclexplode(c.relacl) a
     WHERE n.nspname='card_app' AND c.relname IN ('visitor_card_settings','visitor_h5_leads','visitor_h5_unlocks','visitor_showcase_settings')`)).rows;
  const byTable = {};
  for (const row of tableAcl) {
    if (row.grantee === 'postgres') continue;
    (byTable[row.relname] ??= []).push(`${row.grantee}:${row.privilege_type}`);
    assert.equal(row.grantee, 'service_role');
  }
  for (const table of ['visitor_card_settings', 'visitor_h5_leads', 'visitor_h5_unlocks', 'visitor_showcase_settings']) {
    assert.deepEqual(byTable[table].sort(), ['service_role:DELETE', 'service_role:INSERT', 'service_role:SELECT', 'service_role:UPDATE']);
  }
  const visitorFunctionAcl = (await db.query(
    `SELECT count(*)::int AS bad FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE ((n.nspname='card_app' AND p.proname LIKE 'visitor_v1_%')
       OR (n.nspname='public' AND p.proname LIKE 'card_visitor_v1_%'))
       AND (p.prosecdef OR NOT (p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp'])
         OR EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
           WHERE a.grantee<>p.proowner AND (a.grantee=0 OR pg_get_userbyid(a.grantee)<>'service_role'
             OR a.privilege_type<>'EXECUTE' OR a.is_grantable))
         OR NOT EXISTS(SELECT 1 FROM aclexplode(p.proacl) a
           WHERE pg_get_userbyid(a.grantee)='service_role' AND a.privilege_type='EXECUTE' AND NOT a.is_grantable))`,
  )).rows[0].bad;
  assert.equal(visitorFunctionAcl, 0);
  const functionCounts = (await db.query(
    `SELECT (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname LIKE 'card_visitor_v1_%') AS public_functions,
       (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='card_app' AND p.proname LIKE 'visitor_v1_%') AS private_functions`,
  )).rows[0];
  assert.deepEqual(functionCounts, { public_functions: 4, private_functions: 23 });
  const showcaseTagFunction = (await db.query(
    `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='card_app' AND p.proname='visitor_v1_showcase_tags'`)).rows[0].n;
  assert.equal(showcaseTagFunction, 0);
  const showcaseFunctionMeta = (await db.query(
    `SELECT p.proname,pg_get_function_identity_arguments(p.oid) AS args,p.provolatile::text AS volatility,
       to_jsonb(p.proconfig) AS config,NOT p.prosecdef AS invoker
     FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE (n.nspname='card_app' AND p.proname IN (
        'visitor_v1_columns','visitor_v1_admin_columns','visitor_v1_showcase_products','visitor_v1_resolve_showcase',
        'visitor_v1_showcase','visitor_v1_ensure','visitor_v1_visible_tags','visitor_v1_products',
        'visitor_v1_visible_media','visitor_v1_card','visitor_v1_settings','visitor_v1_settings_save','visitor_v1_tag_save'))
       OR (n.nspname='public' AND p.proname IN ('card_visitor_v1_read','card_visitor_v1_admin_get','card_visitor_v1_admin_save','card_mobile_v1_command'))
     ORDER BY n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)`)).rows;
  const metaByName = Object.fromEntries(showcaseFunctionMeta.map(row => [row.proname, row]));
  assert.deepEqual(metaByName.visitor_v1_columns.args, 'p_mid text');
  assert.equal(metaByName.visitor_v1_columns.volatility, 's');
  assert.deepEqual(metaByName.visitor_v1_visible_tags.args, 'p_mid text, p_showcase jsonb');
  assert.equal(metaByName.visitor_v1_visible_tags.volatility, 's');
  assert.deepEqual(metaByName.visitor_v1_visible_media.args, 'p_mid text, p_showcase jsonb');
  assert.equal(metaByName.visitor_v1_visible_media.volatility, 's');
  const columnsFunctionCounts = (await db.query(
    `SELECT (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='card_app' AND p.proname='visitor_v1_columns') AS total,
       (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='card_app' AND p.proname='visitor_v1_columns' AND p.pronargs=0) AS zero_arg`)).rows[0];
  assert.deepEqual(columnsFunctionCounts, { total: 1, zero_arg: 0 });
  assert.deepEqual(metaByName.visitor_v1_admin_columns.args, 'p_value jsonb');
  assert.equal(metaByName.visitor_v1_admin_columns.volatility, 's');
  assert.deepEqual(metaByName.visitor_v1_showcase_products.args, 'p_mid text, p_showcase jsonb');
  assert.equal(metaByName.visitor_v1_showcase_products.volatility, 's');
  assert.deepEqual(metaByName.visitor_v1_resolve_showcase.args, 'p_mid text, p_value jsonb');
  assert.equal(metaByName.visitor_v1_resolve_showcase.volatility, 's');
  assert.deepEqual(metaByName.visitor_v1_products.args, 'p_mid text, p_column_id text, p_showcase jsonb, p_page integer, p_limit integer');
  assert.equal(metaByName.visitor_v1_products.volatility, 's');
  assert.equal(metaByName.visitor_v1_ensure.volatility, 'v');
  assert.equal(metaByName.visitor_v1_settings_save.volatility, 'v');
  assert.equal(metaByName.visitor_v1_tag_save.volatility, 'v');
  assert.deepEqual(metaByName.card_visitor_v1_admin_get.args, 'p_context jsonb, p_args jsonb');
  assert.equal(metaByName.card_visitor_v1_admin_get.volatility, 's');
  assert.ok(metaByName.card_visitor_v1_admin_get.config.includes('statement_timeout=12s'));
  assert.deepEqual(metaByName.card_visitor_v1_admin_save.args, 'p_context jsonb, p_args jsonb, p_request jsonb');
  assert.equal(metaByName.card_visitor_v1_admin_save.volatility, 'v');
  assert.ok(metaByName.card_visitor_v1_admin_save.config.includes('statement_timeout=35s'));
  assert.ok(metaByName.card_visitor_v1_admin_save.config.includes('lock_timeout=30s'));
  assert.ok(showcaseFunctionMeta.every(row => row.invoker === true && row.config.includes('search_path=pg_catalog, pg_temp')));
  // Public function counts match the readiness contract.
  const publicCount = (await db.query(
    `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public' AND p.proname ~ '^card_'`)).rows[0].n;
  assert.equal(publicCount, 90);

  // Indexes.
  const indexes = (await db.query(
    `SELECT tablename,indexname,indexdef FROM pg_indexes
     WHERE schemaname='card_app' AND tablename IN ('visitor_h5_leads','visitor_h5_unlocks','notification_outbox')
       AND indexname LIKE '%visitor%' ORDER BY indexname`)).rows;
  const indexMap = Object.fromEntries(indexes.map(row => [row.indexname, row.indexdef]));
  assert.match(indexMap.visitor_h5_leads_merchant, /\(merchant_id, submitted_at DESC, id\)/);
  assert.match(indexMap.visitor_h5_unlocks_scope, /\(slug, token_digest, expires_at\)/);
  assert.match(indexMap.notification_outbox_visitor_lead_unique, /UNIQUE INDEX .* ON card_app\.notification_outbox USING btree \(visitor_lead_id\) WHERE \(visitor_lead_id IS NOT NULL\)/);
  const showcaseIndexes = (await db.query(
    `SELECT indexname FROM pg_indexes WHERE schemaname='card_app' AND tablename='visitor_showcase_settings' ORDER BY indexname`)).rows;
  assert.deepEqual(showcaseIndexes, [{ indexname: 'visitor_showcase_settings_pkey' }]);

  // Constraints and foreign keys.
  const constraints = (await db.query(
    `SELECT conrelid::regclass::text AS table_name, conname, pg_get_constraintdef(oid) AS definition
     FROM pg_constraint WHERE connamespace='card_app'::regnamespace
       AND conrelid::regclass::text IN ('card_app.notification_outbox') OR conrelid::regclass::text IN
       ('card_app.visitor_card_settings','card_app.visitor_h5_leads','card_app.visitor_h5_unlocks')`)).rows;
  const constraintDefs = constraints.map(row => `${row.table_name}:${row.definition}`).join('\n');
  assert.match(constraintDefs, /visitor_card_settings:.*FOREIGN KEY \(merchant_id\) REFERENCES card_app\.merchants\(id\)/);
  assert.match(constraintDefs, /visitor_card_settings:.*CHECK \(\(slug ~ '\^\[A-Za-z0-9_-\]\{8,32\}\$'::text\)\)/);
  assert.match(constraintDefs, /visitor_card_settings:.*CHECK \(\(poster_style = ANY \(ARRAY\['minimal'::text, 'gallery'::text, 'single'::text\]\)\)\)/);
  assert.match(constraintDefs, /visitor_h5_leads:.*CHECK \(\(jsonb_typeof\(answers\) = 'object'::text\)\)/);
  assert.match(constraintDefs, /visitor_h5_leads:.*CHECK \(\(jsonb_typeof\(fields\) = 'array'::text\)\)/);
  assert.match(constraintDefs, /visitor_h5_unlocks:.*CHECK \(\(token_digest ~ '\^\[0-9a-f\]\{64\}\$'::text\)\)/);
  assert.match(constraintDefs, /visitor_h5_unlocks:.*CHECK \(\(expires_at > created_at\)\)/);
  assert.match(constraintDefs, /notification_outbox:.*FOREIGN KEY \(visitor_lead_id\) REFERENCES card_app\.visitor_h5_leads\(id\)/);
  assert.match(constraintDefs, /notification_outbox:.*CHECK \(\(\(lead_id IS NULL\) OR \(visitor_lead_id IS NULL\)\)\)/);

  // Constraints actually reject malformed rows.
  await insertMerchant(db, { id: 'merchant-c' });
  await expectSqlError(db.query(
    `INSERT INTO card_app.visitor_card_settings(merchant_id,slug,created_at,updated_at)
     VALUES('merchant-c','short',to_timestamp($1::double precision/1000.0),to_timestamp($1::double precision/1000.0))`,
    [NOW]), { code: '23514' });
  await expectSqlError(db.query(
    `INSERT INTO card_app.visitor_card_settings(merchant_id,slug,poster_style,created_at,updated_at)
     VALUES('merchant-c','valid-slug-01','huge',to_timestamp($1::double precision/1000.0),to_timestamp($1::double precision/1000.0))`,
    [NOW]), { code: '23514' });
  await db.query(`INSERT INTO card_app.visitor_h5_leads(id,merchant_id,slug,answers,fields,submitted_at)
    VALUES('lead-c','merchant-c','valid-slug-01','{}'::jsonb,'[]'::jsonb,to_timestamp($1::double precision/1000.0))`, [NOW]);
  await expectSqlError(db.query(
    `INSERT INTO card_app.visitor_h5_unlocks(token_digest,merchant_id,slug,lead_id,created_at,expires_at)
     VALUES($1,'merchant-c','valid-slug-01','lead-c',to_timestamp($2::double precision/1000.0),to_timestamp($2::double precision/1000.0))`,
    ['b'.repeat(64), NOW]), { code: '23514' });
  await expectSqlError(db.query(
    `INSERT INTO card_app.visitor_h5_unlocks(token_digest,merchant_id,slug,lead_id,created_at,expires_at)
     VALUES('short','merchant-c','valid-slug-01','lead-c',to_timestamp($1::double precision/1000.0),to_timestamp($2::double precision/1000.0))`,
    [NOW, NOW + DAY_MS]), { code: '23514' });
  await db.query(
    `INSERT INTO card_app.visitor_h5_unlocks(token_digest,merchant_id,slug,lead_id,created_at,expires_at)
     VALUES($1,'merchant-c','valid-slug-01','lead-c',to_timestamp($2::double precision/1000.0),to_timestamp($3::double precision/1000.0))`,
    ['c'.repeat(64), NOW, NOW + DAY_MS]);
  await db.query(
    `INSERT INTO card_app.notification_outbox(id,merchant_id,binding_id,kind,mode,state,available_at,payload,visitor_lead_id)
     VALUES('visitor-job-1','merchant-c','binding-x','lead','simulated','pending',to_timestamp($1::double precision/1000.0),'{}'::jsonb,'lead-c')`, [NOW]);
  await expectSqlError(db.query(
    `INSERT INTO card_app.notification_outbox(id,merchant_id,binding_id,kind,mode,state,available_at,payload,visitor_lead_id)
     VALUES('visitor-job-2','merchant-c','binding-x','lead','simulated','pending',to_timestamp($1::double precision/1000.0),'{}'::jsonb,'lead-c')`, [NOW]), { code: '23505' });
  await expectSqlError(db.query(
    `INSERT INTO card_app.notification_outbox(id,merchant_id,binding_id,kind,mode,state,available_at,payload,visitor_lead_id)
     VALUES('visitor-job-3','merchant-c','binding-x','lead','simulated','pending',to_timestamp($1::double precision/1000.0),'{}'::jsonb,'missing-lead')`, [NOW]), { code: '23503' });
  // Per-merchant column_names defaults to 新款/热销 and rejects malformed shapes or duplicate names.
  await insertSettings(db, { merchantId: 'merchant-c', slug: 'valid-slug-01' });
  const readColumnNames = async () => (await db.query(
    "SELECT column_names FROM card_app.visitor_card_settings WHERE merchant_id='merchant-c'")).rows[0].column_names;
  assert.deepEqual(await readColumnNames(), DEFAULT_COLUMNS);
  for (const badColumnNames of [
    [{ id: 'new', name: '新款' }],
    [{ id: 'hot', name: '热销' }, { id: 'new', name: '新款' }],
    [{ id: 'new', name: '新款', extra: 1 }, { id: 'hot', name: '热销' }],
    [{ id: 'new', name: '' }, { id: 'hot', name: '热销' }],
    [{ id: 'new', name: '123456789012345678901' }, { id: 'hot', name: '热销' }],
    [{ id: 'new', name: 1 }, { id: 'hot', name: '热销' }],
    [{ id: 'new', name: 'New' }, { id: 'hot', name: 'new' }],
    [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }, { id: 'x', name: '多余' }],
  ]) {
    await expectSqlError(db.query(
      "UPDATE card_app.visitor_card_settings SET column_names=$1::jsonb WHERE merchant_id='merchant-c'",
      [JSON.stringify(badColumnNames)]), { code: '23514' });
  }
  assert.deepEqual(await readColumnNames(), DEFAULT_COLUMNS);
  await db.query(
    "UPDATE card_app.visitor_card_settings SET column_names=$1::jsonb WHERE merchant_id='merchant-c'",
    [JSON.stringify([{ id: 'new', name: '😀'.repeat(20) }, { id: 'hot', name: '热销' }])]);
  assert.equal((await db.query(
    "SELECT column_names->0->>'name' AS name FROM card_app.visitor_card_settings WHERE merchant_id='merchant-c'")).rows[0].name,
    '😀'.repeat(20));
  await db.query(
    "UPDATE card_app.visitor_card_settings SET column_names=$1::jsonb WHERE merchant_id='merchant-c'",
    [JSON.stringify(DEFAULT_COLUMNS)]);

  // Manifest exact signatures and tamper negatives.
  const publicSignatures = (await serviceQuery(db,
    `SELECT jsonb_agg(p.proname||'('||pg_get_function_identity_arguments(p.oid)||')'
       ORDER BY p.proname,pg_get_function_identity_arguments(p.oid)) AS value
     FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public' AND p.proname ~ '^card_'`)).rows[0].value;
  const privateSignatures = (await serviceQuery(db,
    `SELECT jsonb_agg(p.proname||'('||pg_get_function_identity_arguments(p.oid)||')'
       ORDER BY n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)) AS value
     FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname IN ('card_app','card_admin')`)).rows[0].value;
  assert.equal(publicSignatures.length, 90);
  assert.equal(privateSignatures.length, 198);
  assert.ok(publicSignatures.includes('card_visitor_v1_admin_get(p_context jsonb, p_args jsonb)'));
  assert.ok(publicSignatures.includes('card_visitor_v1_admin_save(p_context jsonb, p_args jsonb, p_request jsonb)'));
  assert.ok(privateSignatures.includes('visitor_v1_resolve_showcase(p_mid text, p_value jsonb)'));
  assert.ok(privateSignatures.includes('visitor_v1_columns(p_mid text)'));
  assert.equal(privateSignatures.includes('visitor_v1_columns()'), false);
  assert.equal(privateSignatures.some(item => item.startsWith('visitor_v1_showcase_tags(')), false);
  await serviceQuery(db, 'SELECT card_app.ui2_manifest_check($1::jsonb,$2::jsonb)',
    [JSON.stringify(publicSignatures), JSON.stringify(privateSignatures)]);
  for (const [pub, priv] of [
    [publicSignatures.map((item, index) => index === 0 ? `${item}_tampered` : item), privateSignatures],
    [publicSignatures, privateSignatures.map((item, index) => index === 0 ? `${item}_tampered` : item)],
  ]) {
    await expectCardError(serviceQuery(db, 'SELECT card_app.ui2_manifest_check($1::jsonb,$2::jsonb)',
      [JSON.stringify(pub), JSON.stringify(priv)]), 400, 'business_rpc_invalid');
  }
  // Function metadata drift (volatility) is rejected by readiness/manifest.
  let metadataDrift;
  try {
    await db.transaction(async tx => {
      await tx.exec('ALTER FUNCTION card_app.visitor_v1_columns(text) VOLATILE');
      await tx.exec('SET LOCAL ROLE service_role');
      await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", ['service_role']);
      await tx.query('SELECT card_app.ui2_readiness($1::jsonb,$2::jsonb)',
        [JSON.stringify(ctx(serviceActor())), '{}']);
    });
  } catch (error) { metadataDrift = error; }
  assert.equal(metadataDrift?.code, 'PT400');
  assert.deepEqual(decodeCardError(metadataDrift), { code: 'business_rpc_invalid', messageKey: 'default' });
  assert.equal(MOBILE_MIGRATION_FILES.length, 14);
  assert.equal(MOBILE_MIGRATION_FILES[5], '20261217010000_card_visitor_merchant_columns.sql');
  assert.equal(MOBILE_MIGRATION_FILES[6], '20261217020000_card_mobile_video.sql');
  assert.equal(MOBILE_MIGRATION_FILES[7], '20261218010000_card_media_limit_and_featured_map.sql');
  assert.equal(MOBILE_MIGRATION_FILES[8], '20261225010000_card_mobile_ai_quota.sql');
  assert.equal(MOBILE_MIGRATION_FILES[9], '20261228010000_card_merchant_rename.sql');
  assert.equal(MOBILE_MIGRATION_FILES[10], '20261229010000_card_mobile_ai_pipeline.sql');
  assert.equal(MOBILE_MIGRATION_FILES[11], '20261229020000_card_mobile_ai_pipeline_concurrency.sql');
  assert.equal(MOBILE_MIGRATION_FILES[12], '20261229030000_card_mobile_ai_pipeline_image_source.sql');
  assert.equal(MOBILE_MIGRATION_FILES[13], '20261229040000_card_mobile_ai_pipeline_pose.sql');
});

test('visitor RPC permissions require service_role and a public actor', async t => {
  const db = await openDatabase(t);
  await insertMerchant(db, { id: 'merchant-p', profile: { name: '公司P' } });
  await insertSettings(db, { merchantId: 'merchant-p', slug: 'visitor-p-01' });
  const args = { operation: 'overview', input: { slug: 'visitor-p-01' } };
  for (const actor of [serviceActor(), adminActor(), mobileActor(hex(9))]) {
    await expectCardError(callVisitorRead(db, ctx(actor), args), 400, 'business_rpc_invalid');
    const commandArgs = { operation: 'lead.submit', input: {} };
    const request = envelope('card_visitor_v1_command', commandArgs, actor);
    await expectCardError(callVisitorCommand(db, ctx(actor), commandArgs, request), 400, 'business_rpc_invalid');
  }
  await expectCardError(callVisitorRead(db, ctx(publicActor()), { operation: 'unknown', input: {} }), 400, 'business_rpc_invalid');
  await expectCardError(callVisitorRead(db, ctx(publicActor()), { operation: 'overview', input: { slug: 'bad' } }),
    404, 'visitor_card_not_found');
  await expectCardError(callVisitorRead(db, ctx(publicActor()), { operation: 'overview', input: { slug: 'visitor-p-01', extra: 1 } }),
    400, 'business_rpc_invalid');

  // anon/authenticated cannot execute either RPC even with service_role claim.
  for (const role of ['anon', 'authenticated']) {
    let caught;
    try {
      await db.transaction(async tx => {
        await tx.exec(`SET LOCAL ROLE ${role}`);
        await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", [role]);
        await tx.query('SELECT public.card_visitor_v1_read($1::jsonb,$2::jsonb)',
          [JSON.stringify(ctx(publicActor())), JSON.stringify(args)]);
      });
    } catch (error) { caught = error; }
    assert.equal(caught?.code, '42501', `read role ${role}`);
    caught = undefined;
    try {
      await db.transaction(async tx => {
        await tx.exec(`SET LOCAL ROLE ${role}`);
        await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", [role]);
        await tx.query('SELECT public.card_visitor_v1_command($1::jsonb,$2::jsonb,$3::jsonb)',
          [JSON.stringify(ctx(publicActor())), JSON.stringify({ operation: 'lead.submit', input: {} }), '{}']);
      });
    } catch (error) { caught = error; }
    assert.equal(caught?.code, '42501', `command role ${role}`);
  }
  const result = await callVisitorRead(db, ctx(publicActor()), args);
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.operation, 'overview');
  assert.equal(result.value.slug, 'visitor-p-01');
});

test('public visitor overview, products and media enforce realtime visibility and strict shapes', async t => {
  const db = await openDatabase(t);
  const mid = 'merchant-v1';
  await insertMerchant(db, {
    id: mid, name: '账号名', dataVersion: 7,
    profile: {
      name: '公司V1', description: '说明', englishName: 'V1', slogan: '口号',
      home: { modules: { hero: { mediaIds: ['home-img'] } } },
    },
    contact: { name: '联系人', phone: '13800000000', address: '地址', wechatId: 'wx-v1', qrMediaId: 'qr-img' },
  });
  const homeRef = await insertMedia(db, { id: 'home-img', merchantId: mid });
  const p1Ref = await insertMedia(db, { id: 'p1-img', merchantId: mid });
  const p2Ref = await insertMedia(db, { id: 'p2-img', merchantId: mid });
  const hiddenRef = await insertMedia(db, { id: 'hidden-img', merchantId: mid });
  const archivedRef = await insertMedia(db, { id: 'archived-img', merchantId: mid });
  const qrRef = await insertMedia(db, { id: 'qr-img', merchantId: mid });
  await insertTerm(db, { merchantId: mid, id: 'tag-a', name: 'Alpha' });
  await insertTerm(db, { merchantId: mid, id: 'tag-b', name: 'Beta' });
  await insertTerm(db, { merchantId: mid, id: 'tag-c', name: 'Gamma' });
  await insertProduct(db, { id: 'p1', merchantId: mid, name: '款一', sku: 'S1', description: 'D1',
    tagIds: ['tag-a', 'tag-b'], mediaIds: ['p1-img'], createdAt: NOW - 5000 });
  await insertProduct(db, { id: 'p2', merchantId: mid, name: '款二', sku: 'S2', description: 'D2',
    tagIds: ['tag-a'], mediaIds: ['p2-img'], createdAt: NOW - 4000 });
  await insertProduct(db, { id: 'p3', merchantId: mid, name: '隐藏款', sku: 'S3', description: 'D3',
    tagIds: ['tag-a'], mediaIds: ['hidden-img'], createdAt: NOW - 3000 });
  await insertProduct(db, { id: 'p4', merchantId: mid, name: '归档款', sku: 'S4', description: 'D4',
    tagIds: ['tag-a'], mediaIds: ['archived-img'], archived: true, createdAt: NOW - 2000 });
  await insertProduct(db, { id: 'p5', merchantId: mid, name: '删除款', sku: 'S5', description: 'D5',
    tagIds: ['tag-a'], mediaIds: [], deleted: true, createdAt: NOW - 1000 });
  await insertSettings(db, { merchantId: mid, slug: 'visitor-slug-01' });
  const publicCtx = ctx(publicActor());

  const overview = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } });
  assert.equal(overview.schemaVersion, 1);
  assert.equal(overview.operation, 'overview');
  assert.deepEqual(Object.keys(overview.value).sort(),
    ['assets', 'contactLocked', 'dataVersion', 'featuredProductIds', 'home', 'merchantName', 'posterStyle', 'questionnaire', 'slug', 'tags']);
  assert.deepEqual(overview.value.assets, [{
    id: 'home-img', kind: 'image', contentType: 'image/png', bytes: 64, hasPoster: false,
  }]);
  assert.equal(overview.value.slug, 'visitor-slug-01');
  assert.equal(overview.value.posterStyle, 'minimal');
  assert.equal(overview.value.merchantName, '公司V1');
  assert.equal(overview.value.contactLocked, true);
  assert.equal(overview.value.dataVersion, 7);
  assert.deepEqual(overview.value.questionnaire, DEFAULT_QUESTIONNAIRE);
  assert.deepEqual(overview.value.tags, [
    { id: 'new', name: '新款', count: 3 },
    { id: 'hot', name: '热销', count: 3 },
  ]);
  assert.deepEqual(overview.value.home.modules.hero.mediaIds, ['home-img']);

  const products = await callVisitorRead(db, publicCtx, { operation: 'products', input: { slug: 'visitor-slug-01' } });
  assert.equal(products.operation, 'products');
  assert.deepEqual(Object.keys(products.value).sort(),
    ['dataVersion', 'items', 'limit', 'page', 'slug', 'tagId', 'tags', 'total']);
  assert.equal(products.value.tagId, 'new');
  assert.equal(products.value.page, 1);
  assert.equal(products.value.limit, 100);
  assert.equal(products.value.total, 3);
  assert.deepEqual(products.value.items.map(item => item.id), ['p3', 'p2', 'p1']);
  assert.deepEqual(products.value.items[0], {
    id: 'p3', name: '隐藏款', sku: 'S3', description: 'D3', tagIds: ['tag-a'], mediaIds: ['hidden-img'],
  });
  const paged = await callVisitorRead(db, publicCtx, {
    operation: 'products', input: { slug: 'visitor-slug-01', tagId: 'new', page: 2, limit: 2 },
  });
  assert.equal(paged.value.total, 3);
  assert.equal(paged.value.items.length, 1);
  assert.equal(paged.value.items[0].id, 'p1');
  for (const input of [
    { slug: 'visitor-slug-01', tagId: 'tag-a' },
    { slug: 'visitor-slug-01', tagId: 'tag-z' },
    { slug: 'visitor-slug-01', tagId: 'bad/id' },
    { slug: 'visitor-slug-01', page: 0 },
    { slug: 'visitor-slug-01', page: 1000001 },
    { slug: 'visitor-slug-01', limit: 201 },
    { slug: 'visitor-slug-01', limit: '10' },
  ]) {
    await expectCardError(callVisitorRead(db, publicCtx, { operation: 'products', input }),
      400, 'invalid_input');
  }

  // Strict v2 selected columns: display order, dedupe, and hot may be empty.
  const v2Selected = {
    version: 2,
    columns: {
      new: { mode: 'selected', productIds: ['p1', 'p3', 'p2', 'p3'] },
      hot: { mode: 'selected', productIds: [] },
    },
  };
  await db.query(`UPDATE card_app.visitor_card_settings SET showcase=$2::jsonb WHERE merchant_id=$1`, [mid, JSON.stringify(v2Selected)]);
  const selected = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } });
  assert.deepEqual(selected.value.tags, [
    { id: 'new', name: '新款', count: 3 },
    { id: 'hot', name: '热销', count: 0 },
  ]);
  const selectedProducts = await callVisitorRead(db, publicCtx, { operation: 'products', input: { slug: 'visitor-slug-01', tagId: 'new' } });
  assert.equal(selectedProducts.value.tagId, 'new');
  assert.deepEqual(selectedProducts.value.items.map(item => item.id), ['p3', 'p2', 'p1']);
  const emptyHot = await callVisitorRead(db, publicCtx, { operation: 'products', input: { slug: 'visitor-slug-01', tagId: 'hot' } });
  assert.equal(emptyHot.value.tagId, 'hot');
  assert.equal(emptyHot.value.total, 0);
  assert.deepEqual(emptyHot.value.items, []);

  // Legacy v1 all maps to both columns all on read without rewriting the stored row.
  const legacyAll = { mode: 'all', tabs: [{ tagId: 'tag-b', hiddenProductIds: ['p1', 'p2', 'p3'] }] };
  await db.query(`UPDATE card_app.visitor_card_settings SET showcase=$2::jsonb WHERE merchant_id=$1`, [mid, JSON.stringify(legacyAll)]);
  const legacyAllOverview = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } });
  assert.deepEqual(legacyAllOverview.value.tags, [
    { id: 'new', name: '新款', count: 3 },
    { id: 'hot', name: '热销', count: 3 },
  ]);
  assert.equal((await callVisitorRead(db, publicCtx, { operation: 'products', input: { slug: 'visitor-slug-01', tagId: 'hot' } })).value.total, 3);
  assert.deepEqual((await db.query('SELECT showcase FROM card_app.visitor_card_settings WHERE merchant_id=$1', [mid])).rows[0].showcase, legacyAll);

  // Legacy v1 selected maps the visible union into new (display order, first-tab hidden semantics) and leaves hot empty.
  const legacySelected = { mode: 'selected', tabs: [
    { tagId: 'tag-missing', hiddenProductIds: [] },
    { tagId: 'tag-a', hiddenProductIds: ['p2', 'p2'] },
    { tagId: 'tag-b', hiddenProductIds: [] },
    { tagId: 'tag-c', hiddenProductIds: [] },
    { tagId: 'tag-b', hiddenProductIds: ['p1'] },
  ] };
  await db.query(`UPDATE card_app.visitor_card_settings SET showcase=$2::jsonb WHERE merchant_id=$1`, [mid, JSON.stringify(legacySelected)]);
  const legacySelectedOverview = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } });
  assert.deepEqual(legacySelectedOverview.value.tags, [
    { id: 'new', name: '新款', count: 2 },
    { id: 'hot', name: '热销', count: 0 },
  ]);
  const legacyNew = await callVisitorRead(db, publicCtx, { operation: 'products', input: { slug: 'visitor-slug-01', tagId: 'new' } });
  assert.deepEqual(legacyNew.value.items.map(item => item.id), ['p3', 'p1']);
  assert.equal(legacyNew.value.total, 2);
  const legacyHot = await callVisitorRead(db, publicCtx, { operation: 'products', input: { slug: 'visitor-slug-01', tagId: 'hot' } });
  assert.equal(legacyHot.value.total, 0);
  assert.deepEqual(legacyHot.value.items, []);
  assert.deepEqual((await db.query('SELECT showcase FROM card_app.visitor_card_settings WHERE merchant_id=$1', [mid])).rows[0].showcase, legacySelected);

  // Legacy selected with only an unknown tag yields empty selected columns; malformed values fall back to default all/all.
  const legacyUnknown = { mode: 'selected', tabs: [{ tagId: 'tag-missing', hiddenProductIds: [] }] };
  await db.query(`UPDATE card_app.visitor_card_settings SET showcase=$2::jsonb WHERE merchant_id=$1`, [mid, JSON.stringify(legacyUnknown)]);
  const unknownOverview = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } });
  assert.deepEqual(unknownOverview.value.tags, [
    { id: 'new', name: '新款', count: 0 },
    { id: 'hot', name: '热销', count: 0 },
  ]);
  for (const invalid of [
    { mode: 'all', tabs: 'bad' },
    { mode: 'selected', tabs: [{ tagId: 'bad/id', hiddenProductIds: [] }] },
    { version: 2, columns: { new: { mode: 'all', productIds: ['p1'] }, hot: { mode: 'all', productIds: [] } } },
    { version: 2, columns: { new: { mode: 'all', productIds: [] } } },
    { something: true },
  ]) {
    await db.query(`UPDATE card_app.visitor_card_settings SET showcase=$2::jsonb WHERE merchant_id=$1`, [mid, JSON.stringify(invalid)]);
    const fallback = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } });
    assert.deepEqual(fallback.value.tags, [
      { id: 'new', name: '新款', count: 3 },
      { id: 'hot', name: '热销', count: 3 },
    ], JSON.stringify(invalid));
  }

  // Realtime changes: product insertion, archive and profile update.
  const newRef = await insertMedia(db, { id: 'new-img', merchantId: mid });
  await insertProduct(db, { id: 'p6', merchantId: mid, name: '新款', sku: 'S6', description: 'D6',
    tagIds: ['tag-a'], mediaIds: ['new-img'], createdAt: NOW - 500 });
  const refreshed = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } });
  assert.deepEqual(refreshed.value.tags, [
    { id: 'new', name: '新款', count: 4 },
    { id: 'hot', name: '热销', count: 4 },
  ]);
  await serviceQuery(db, 'UPDATE card_app.catalog_products SET archived=true WHERE id=$1 AND merchant_id=$2', ['p6', mid]);
  const archivedAgain = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } });
  assert.deepEqual(archivedAgain.value.tags, [
    { id: 'new', name: '新款', count: 3 },
    { id: 'hot', name: '热销', count: 3 },
  ]);
  await serviceQuery(db, `UPDATE card_app.merchants SET profile=jsonb_set(profile,'{name}','"公司V1-改"'),data_version=8 WHERE id=$1`, [mid]);
  const renamed = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } });
  assert.equal(renamed.value.merchantName, '公司V1-改');
  assert.equal(renamed.value.dataVersion, 8);

  // Media authorization only covers home media plus the union of both visible columns.
  const showcaseMedia = {
    version: 2,
    columns: {
      new: { mode: 'selected', productIds: ['p3'] },
      hot: { mode: 'selected', productIds: ['p1'] },
    },
  };
  await db.query(`UPDATE card_app.visitor_card_settings SET showcase=$2::jsonb WHERE merchant_id=$1`, [mid, JSON.stringify(showcaseMedia)]);
  async function mediaRef(mediaId, unlockDigest = null) {
    return callVisitorRead(db, publicCtx, { operation: 'media.ref', input: { slug: 'visitor-slug-01', mediaId, unlockDigest } });
  }
  assert.deepEqual((await mediaRef('home-img')).value, { ref: homeRef });
  assert.deepEqual((await mediaRef('p1-img')).value, { ref: p1Ref });
  assert.deepEqual((await mediaRef('hidden-img')).value, { ref: hiddenRef });
  for (const id of ['p2-img', 'archived-img', 'new-img', 'missing-media', '../x']) {
    await expectCardError(mediaRef(id), 404, 'visitor_media_not_found');
  }
  // Archiving or deleting a selected product revokes its media; restoring re-authorizes it.
  await serviceQuery(db, 'UPDATE card_app.catalog_products SET archived=true WHERE id=$1 AND merchant_id=$2', ['p1', mid]);
  await expectCardError(mediaRef('p1-img'), 404, 'visitor_media_not_found');
  assert.equal((await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } })).value.tags[1].count, 0);
  await serviceQuery(db, 'UPDATE card_app.catalog_products SET archived=false WHERE id=$1 AND merchant_id=$2', ['p1', mid]);
  assert.deepEqual((await mediaRef('p1-img')).value, { ref: p1Ref });
  await serviceQuery(db, 'UPDATE card_app.catalog_products SET deleted_at=to_timestamp($2::double precision/1000.0) WHERE id=$1 AND merchant_id=$3', ['p3', NOW, mid]);
  await expectCardError(mediaRef('hidden-img'), 404, 'visitor_media_not_found');
  await serviceQuery(db, 'UPDATE card_app.catalog_products SET deleted_at=NULL WHERE id=$1 AND merchant_id=$2', ['p3', mid]);
  assert.deepEqual((await mediaRef('hidden-img')).value, { ref: hiddenRef });
  // Hiding p2 removes its media and QR stays locked without a digest.
  await expectCardError(mediaRef('qr-img'), 404, 'visitor_media_not_found');
  const contactLocked = await callVisitorRead(db, publicCtx, { operation: 'contact', input: { slug: 'visitor-slug-01', unlockDigest: null } });
  assert.deepEqual(contactLocked.value, { locked: true, questionnaire: { enabled: true, fields: DEFAULT_FIELDS } });
  await db.query(`UPDATE card_app.visitor_card_settings SET questionnaire=$2::jsonb WHERE merchant_id=$1`,
    [mid, JSON.stringify({ enabled: false, fields: CUSTOM_FIELDS })]);
  const openContact = await callVisitorRead(db, publicCtx, { operation: 'contact', input: { slug: 'visitor-slug-01', unlockDigest: null } });
  assert.deepEqual(openContact.value, { locked: false, contact: {
    name: '联系人', phone: '13800000000', address: '地址', wechatId: 'wx-v1', qrMediaId: 'qr-img',
  } });
  assert.deepEqual((await mediaRef('qr-img')).value, { ref: qrRef });
  // Disabling access, merchant or expiry shares the opaque not-found error.
  const overviewArgs = { operation: 'overview', input: { slug: 'visitor-slug-01' } };
  await db.query('UPDATE card_app.visitor_card_settings SET access_enabled=false WHERE merchant_id=$1', [mid]);
  await expectCardError(callVisitorRead(db, publicCtx, overviewArgs), 404, 'visitor_card_not_found');
  await db.query('UPDATE card_app.visitor_card_settings SET access_enabled=true WHERE merchant_id=$1', [mid]);
  await serviceQuery(db, 'UPDATE card_app.merchants SET enabled=false WHERE id=$1', [mid]);
  await expectCardError(callVisitorRead(db, publicCtx, overviewArgs), 404, 'visitor_card_not_found');
  await serviceQuery(db, 'UPDATE card_app.merchants SET enabled=true, expire_at=to_timestamp($2::double precision/1000.0) WHERE id=$1', [mid, NOW - 1000]);
  await expectCardError(callVisitorRead(db, publicCtx, overviewArgs), 404, 'visitor_card_not_found');
  await serviceQuery(db, 'UPDATE card_app.merchants SET expire_at=NULL WHERE id=$1', [mid]);
  assert.equal((await callVisitorRead(db, publicCtx, overviewArgs)).value.slug, 'visitor-slug-01');
});

test('visitor questionnaire submission, unlock expiry and WeCom outbox share one transaction', async t => {
  const db = await openDatabase(t);
  const mid = 'merchant-q1';
  const other = 'merchant-q2';
  await insertMerchant(db, {
    id: mid, name: '账号Q1', profile: { name: '公司Q1' },
    contact: { name: '联系人甲', phone: '13800000001', address: '地址甲', wechatId: 'wx-q1', qrMediaId: 'qr1' },
  });
  await insertMerchant(db, {
    id: other, name: '账号Q2', profile: { name: '公司Q2' },
    contact: { name: '联系人乙', phone: '13800000002', address: '地址乙', wechatId: 'wx-q2', qrMediaId: 'qr2' },
  });
  await insertMedia(db, { id: 'qr1', merchantId: mid });
  await insertMedia(db, { id: 'qr2', merchantId: other });
  await insertSettings(db, {
    merchantId: mid, slug: 'visitor-q-0001', questionnaire: { enabled: true, fields: CUSTOM_FIELDS },
  });
  await insertSettings(db, {
    merchantId: other, slug: 'visitor-q-0002', questionnaire: { enabled: true, fields: CUSTOM_FIELDS },
  });
  const publicCtx = ctx(publicActor());
  const baseInput = { slug: 'visitor-q-0001' };
  const qrMedia = (slug, mediaId, digest) => callVisitorRead(db, publicCtx,
    { operation: 'media.ref', input: { slug, mediaId, unlockDigest: digest } });
  // The QR is locked before unlock on both tenants.
  await expectCardError(qrMedia('visitor-q-0001', 'qr1', null), 404, 'visitor_media_not_found');

  // Invalid answers reject without any write.
  const leadId = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const digest = sha256(token);
  const badCases = [
    { answers: { name: '王五', channel: '展会', unknown: 'x' } },
    { answers: { name: '王五', channel: '' } },
    { answers: { name: '', channel: '展会' } },
    { answers: { name: 1, channel: '展会' } },
    { answers: { name: 'x'.repeat(301), channel: '展会' } },
    { answers: [] },
  ];
  for (const input of badCases) {
    const args = { operation: 'lead.submit', input: { ...baseInput, leadId: randomUUID(), unlockDigest: digest, answers: input.answers } };
    const request = envelope('card_visitor_v1_command', args, publicActor());
    await expectCardError(callVisitorCommand(db, publicCtx, args, request), 400, 'visitor_questionnaire_invalid');
  }
  await expectCardError(callVisitorCommand(db, publicCtx,
    { operation: 'lead.submit', input: { ...baseInput, leadId: 'bad', unlockDigest: digest, answers: { name: '王五', channel: '展会' } } },
    envelope('card_visitor_v1_command', { operation: 'lead.submit', input: { ...baseInput, leadId: 'bad', unlockDigest: digest, answers: { name: '王五', channel: '展会' } } }, publicActor())), 400, 'invalid_input');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_app.visitor_h5_leads')).rows[0].n, 0);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_app.visitor_h5_unlocks')).rows[0].n, 0);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_app.notification_outbox')).rows[0].n, 0);

  // Notification settings disabled: submit writes lead + unlock only and replays idempotently.
  const args = { operation: 'lead.submit', input: {
    ...baseInput, leadId, unlockDigest: digest,
    answers: { name: ' 王五 ', channel: ' 展会 ', company: ' 合成公司 ' },
  } };
  const request = envelope('card_visitor_v1_command', args, publicActor());
  const submitted = await callVisitorCommand(db, publicCtx, args, request);
  assert.equal(submitted.schemaVersion, 1);
  assert.equal(submitted.operation, 'lead.submit');
  const expiresAt = submitted.value.expiresAt;
  assert.equal(typeof expiresAt, 'string');
  assert.match(expiresAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(Date.parse(expiresAt), NOW + VISITOR_UNLOCK_LIFETIME_MS);
  assert.deepEqual(submitted.value.contact, {
    name: '联系人甲', phone: '13800000001', address: '地址甲', wechatId: 'wx-q1', qrMediaId: 'qr1',
  });
  assert.equal(submitted.value.leadId, leadId);
  assert.equal(JSON.stringify(submitted.value).includes(token), false);
  const replay = await callVisitorCommand(db, publicCtx, args, request);
  assert.deepEqual(replay, submitted);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_app.visitor_h5_leads')).rows[0].n, 1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_app.visitor_h5_unlocks')).rows[0].n, 1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_app.notification_outbox')).rows[0].n, 0);
  const leadRow = (await db.query('SELECT * FROM card_app.visitor_h5_leads WHERE id=$1', [leadId])).rows[0];
  assert.deepEqual(leadRow.answers, { name: '王五', channel: '展会', company: '合成公司', wechat: '' });
  assert.deepEqual(leadRow.fields, CUSTOM_FIELDS);
  const unlockRow = (await db.query('SELECT * FROM card_app.visitor_h5_unlocks WHERE lead_id=$1', [leadId])).rows[0];
  assert.equal(unlockRow.token_digest, digest);
  assert.equal(unlockRow.merchant_id, mid);
  assert.equal(unlockRow.slug, 'visitor-q-0001');
  // Reusing leadId with a new request is rejected and writes nothing.
  const dupArgs = { operation: 'lead.submit', input: {
    ...baseInput, leadId, unlockDigest: sha256('another'), answers: { name: '王五', channel: '展会' },
  } };
  await expectCardError(callVisitorCommand(db, publicCtx, dupArgs,
    envelope('card_visitor_v1_command', dupArgs, publicActor())), 400, 'business_rpc_invalid');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_app.visitor_h5_leads')).rows[0].n, 1);

  // Unlock token works for contact and QR media, scoped to tenant + slug, with 7-day expiry.
  const unlocked = await callVisitorRead(db, publicCtx,
    { operation: 'contact', input: { slug: 'visitor-q-0001', unlockDigest: digest } });
  assert.equal(unlocked.value.locked, false);
  assert.deepEqual(unlocked.value.contact, submitted.value.contact);
  assert.equal((await callVisitorRead(db, publicCtx,
    { operation: 'contact', input: { slug: 'visitor-q-0001', unlockDigest: sha256('wrong') } })).value.locked, true);
  assert.equal((await callVisitorRead(db, publicCtx,
    { operation: 'contact', input: { slug: 'visitor-q-0002', unlockDigest: digest } })).value.locked, true);
  assert.ok((await qrMedia('visitor-q-0001', 'qr1', digest)).value.ref);
  await expectCardError(qrMedia('visitor-q-0002', 'qr1', digest), 404, 'visitor_media_not_found');
  const afterExpiry = ctx(publicActor(), NOW + VISITOR_UNLOCK_LIFETIME_MS + 1);
  assert.equal((await callVisitorRead(db, afterExpiry,
    { operation: 'contact', input: { slug: 'visitor-q-0001', unlockDigest: digest } })).value.locked, true);
  await expectCardError(callVisitorRead(db, afterExpiry,
    { operation: 'media.ref', input: { slug: 'visitor-q-0001', mediaId: 'qr1', unlockDigest: digest } }),
    404, 'visitor_media_not_found');

  // Enabled notification settings enqueue the outbox row in the same transaction.
  await db.query(
    `INSERT INTO card_app.notification_settings(merchant_id,binding_id,mode,enabled,rate_key,secret,settings)
     VALUES($1,'binding-q1','wecom',true,'wecom:'||repeat('a',64),decode(repeat('bb',40),'hex'),
       '{"groupName":"合成群","lastTestAtMs":null,"lastTestResult":null}'::jsonb)`, [mid]);
  const lead2 = randomUUID();
  const token2 = randomBytes(32).toString('base64url');
  const digest2 = sha256(token2);
  const args2 = { operation: 'lead.submit', input: {
    ...baseInput, leadId: lead2, unlockDigest: digest2,
    answers: { name: '赵六', wechat: 'wx-six', channel: '门店', company: '合成公司六' },
  } };
  const request2 = envelope('card_visitor_v1_command', args2, publicActor(), NOW + 1000);
  const submitted2 = await callVisitorCommand(db, ctx(publicActor(), NOW + 1000), args2, request2);
  assert.equal(submitted2.value.leadId, lead2);
  const outboxRows = (await db.query(`SELECT * FROM card_app.notification_outbox WHERE kind='lead'`)).rows;
  assert.equal(outboxRows.length, 1);
  const job = outboxRows[0];
  assert.equal(job.id, 'lead:' + lead2);
  assert.equal(job.visitor_lead_id, lead2);
  assert.equal(job.lead_id, null);
  assert.equal(job.merchant_id, mid);
  assert.equal(job.binding_id, 'binding-q1');
  assert.equal(job.mode, 'wecom');
  assert.equal(job.state, 'pending');
  assert.equal(job.attempts, 0);
  assert.deepEqual(Object.keys(job.payload).sort(),
    ['answers', 'card', 'cardName', 'merchantName', 'questions', 'revision', 'submittedAt']);
  assert.equal(job.payload.card, 'visitor-q-0001');
  assert.equal(job.payload.revision, 'visitor-q-0001');
  assert.equal(job.payload.cardName, '公司Q1');
  assert.equal(job.payload.merchantName, '公司Q1');
  assert.equal(job.payload.submittedAt, NOW + 1000);
  assert.deepEqual(job.payload.questions, CUSTOM_FIELDS.map(field => ({
    id: field.id, title: field.label, type: 'text', required: field.required, placeholder: '', options: [],
  })));
  assert.deepEqual(job.payload.answers, { name: '赵六', wechat: 'wx-six', channel: '门店', company: '合成公司六' });

  // Existing worker claim/finish RPCs deliver the visitor lead exactly once.
  const serviceCtx = ctx(serviceActor(), NOW + 1000);
  const claimArgs = {
    kind: 'lead', merchantId: null, expectedBindingId: null,
    jobId: randomUUID(), claimToken: randomUUID(), canUseCredentials: true,
  };
  const claim = await callEngagement(db, 'card_engagement_v1_notification_claim', serviceCtx, claimArgs,
    envelope('card_engagement_v1_notification_claim', claimArgs, serviceActor(), NOW + 1000));
  assert.equal(claim.job.id, job.id);
  assert.equal(claim.job.visitorLeadId, undefined);
  assert.deepEqual(claim.job.payload, job.payload);
  const finishArgs = {
    id: claim.job.id, bindingId: claim.job.bindingId, attempts: claim.job.attempts,
    claimToken: claim.job.claimToken, outcome: 'delivered',
  };
  const finish = await callEngagement(db, 'card_engagement_v1_notification_finish', serviceCtx, finishArgs,
    envelope('card_engagement_v1_notification_finish', finishArgs, serviceActor(), NOW + 1000));
  assert.deepEqual(finish, { recorded: true });
  const delivered = (await db.query('SELECT state,payload FROM card_app.notification_outbox WHERE id=$1', [job.id])).rows[0];
  assert.equal(delivered.state, 'delivered');
  assert.deepEqual(delivered.payload, {});
  const claimAgainArgs = { ...claimArgs, jobId: randomUUID(), claimToken: randomUUID() };
  const claimAgain = await callEngagement(db, 'card_engagement_v1_notification_claim', serviceCtx,
    claimAgainArgs, envelope('card_engagement_v1_notification_claim', claimAgainArgs, serviceActor(), NOW + 2000));
  assert.deepEqual(claimAgain, { job: null });

  // Questionnaire disabled refuses the SQL submit path (the HTTP adapter returns unlocked without writing).
  await db.query(`UPDATE card_app.visitor_card_settings SET questionnaire=$2::jsonb WHERE merchant_id=$1`,
    [mid, JSON.stringify({ enabled: false, fields: CUSTOM_FIELDS })]);
  const disabledArgs = { operation: 'lead.submit', input: {
    ...baseInput, leadId: randomUUID(), unlockDigest: sha256('x'), answers: {},
  } };
  await expectCardError(callVisitorCommand(db, publicCtx, disabledArgs,
    envelope('card_visitor_v1_command', disabledArgs, publicActor(), NOW + 3000)), 400, 'visitor_questionnaire_invalid');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_app.visitor_h5_leads')).rows[0].n, 2);
});

test('mobile visitor settings RPCs and notification scopes keep legacy service/owner behavior', async t => {
  const db = await openDatabase(t);
  const mid = 'merchant-m1';
  const other = 'merchant-m2';
  const tokenA = hex(51);
  const tokenB = hex(52);
  await insertMerchant(db, { id: mid, name: '账号M1', profile: { name: '公司M1' }, dataVersion: 1 });
  await insertMerchant(db, { id: other, name: '账号M2', profile: { name: '公司M2' }, dataVersion: 1 });
  await insertTerm(db, { merchantId: mid, id: 'tag-1', name: 'Alpha' });
  await insertProduct(db, { id: 'mp1', merchantId: mid, name: '款式', tagIds: ['tag-1'] });
  await insertMobileSession(db, { merchantId: mid, phone: '13800000101', tokenDigest: tokenA });
  await insertMobileSession(db, { merchantId: other, phone: '13800000102', tokenDigest: tokenB });
  const mobileCtx = ctx(mobileActor(tokenA));
  const mobileB = ctx(mobileActor(tokenB));

  const tagsRead = await callMobileRead(db, mobileCtx, { operation: 'tags.list', input: {} });
  assert.deepEqual(tagsRead, {
    schemaVersion: 1, operation: 'tags.list',
    value: { items: [{ id: 'tag-1', name: 'Alpha', count: 1 }] },
  });

  async function mobileCommand(ctxValue, token, operation, input) {
    const args = { operation, input };
    const actor = ctxValue.actor;
    const request = envelope('card_mobile_v1_command', args, actor);
    return { args, request, value: await callMobileCommand(db, ctxValue, args, request) };
  }
  const got = await mobileCommand(mobileCtx, tokenA, 'visitor.settings.get', {});
  assert.equal(got.value.schemaVersion, 1);
  assert.equal(got.value.operation, 'visitor.settings.get');
  assert.match(got.value.value.slug, /^[A-Za-z0-9_-]{8,32}$/);
  assert.equal(got.value.value.accessEnabled, true);
  assert.equal(got.value.value.posterStyle, 'minimal');
  assert.deepEqual(got.value.value.showcase, DEFAULT_SHOWCASE_V2);
  assert.deepEqual(got.value.value.questionnaire, DEFAULT_QUESTIONNAIRE);
  assert.deepEqual(got.value.value.tags, [
    { id: 'new', name: '新款', count: 1 },
    { id: 'hot', name: '热销', count: 1 },
  ]);
  const slug = got.value.value.slug;

  const savedCard = await mobileCommand(mobileCtx, tokenA, 'visitor.settings.save', {
    posterStyle: 'single',
    showcase: {
      version: 2,
      columns: {
        new: { mode: 'selected', productIds: ['mp1'] },
        hot: { mode: 'selected', productIds: [] },
      },
    },
  });
  assert.equal(savedCard.value.value.posterStyle, 'single');
  assert.deepEqual(savedCard.value.value.showcase, {
    version: 2,
    columns: {
      new: { mode: 'selected', productIds: ['mp1'] },
      hot: { mode: 'selected', productIds: [] },
    },
  });
  assert.equal(savedCard.value.value.accessEnabled, true);
  assert.deepEqual(savedCard.value.value.tags, [
    { id: 'new', name: '新款', count: 1 },
    { id: 'hot', name: '热销', count: 0 },
  ]);

  const savedQuestionnaire = await mobileCommand(mobileCtx, tokenA, 'visitor.questionnaire.save', {
    enabled: true, fields: CUSTOM_FIELDS,
  });
  assert.deepEqual(savedQuestionnaire.value.value.questionnaire, { enabled: true, fields: CUSTOM_FIELDS });

  // Legacy tag writes are frozen with a clear 403 code and leave the database untouched.
  const beforeVersion = (await db.query('SELECT data_version FROM card_app.merchants WHERE id=$1', [mid])).rows[0].data_version;
  const beforeTerms = (await db.query('SELECT count(*)::int AS n FROM card_app.catalog_terms')).rows[0].n;
  for (const input of [
    { tagId: null, id: randomUUID(), name: '新标签' },
    { tagId: 'tag-1', id: 'tag-1', name: '改标签' },
    { tagId: null, id: randomUUID(), name: '' },
  ]) {
    const args = { operation: 'tags.save', input };
    await expectCardError(callMobileCommand(db, mobileCtx, args,
      envelope('card_mobile_v1_command', args, mobileActor(tokenA))), 403, 'tag_write_disabled');
  }
  await expectCardError(privateScalar(db, 'SELECT card_app.visitor_v1_tag_save($1,$2::jsonb) AS value',
    [mid, JSON.stringify({ tagId: null, id: 'x', name: 'y' })]), 403, 'tag_write_disabled');
  assert.equal((await db.query('SELECT data_version FROM card_app.merchants WHERE id=$1', [mid])).rows[0].data_version, beforeVersion);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_app.catalog_terms')).rows[0].n, beforeTerms);
  assert.deepEqual((await db.query("SELECT id,name FROM card_app.catalog_terms WHERE merchant_id=$1 AND kind='tag'", [mid])).rows,
    [{ id: 'tag-1', name: 'Alpha' }]);
  // Other tenant session cannot read this merchant's card RPC.
  const crossTag = await callMobileRead(db, mobileB, { operation: 'tags.list', input: {} });
  assert.deepEqual(crossTag.value.items, []);

  // Notification scope helpers: mobile, service and owner legacy paths.
  const scopeSql = 'SELECT card_app.engagement_v1_owner_scope($1::jsonb,$2,$3) AS value';
  const taskSql = 'SELECT card_app.engagement_v1_task_scope($1::jsonb,$2) AS value';
  assert.equal(await privateScalar(db, scopeSql, [JSON.stringify(mobileCtx), mid, false]),
    `business:mobile:${mid}:${tokenA}`);
  await expectCardError(privateScalar(db, scopeSql, [JSON.stringify(mobileCtx), other, false]),
    401, 'merchant_session_required');

  // Outbox rows for task scope checks.
  await db.query(`INSERT INTO card_app.notification_settings(merchant_id,binding_id,mode,enabled,settings)
    VALUES($1,'binding-m1','simulated',true,'{"groupName":"模拟一"}'::jsonb),
          ($2,'binding-m2','simulated',true,'{"groupName":"模拟二"}'::jsonb)`, [mid, other]);
  await db.query(`INSERT INTO card_app.notification_outbox(id,merchant_id,binding_id,kind,mode,state,available_at,payload)
    VALUES('job-m1',$1,'binding-m1','test','simulated','pending',to_timestamp($3::double precision/1000.0),'{}'::jsonb),
          ('job-m2',$2,'binding-m2','test','simulated','pending',to_timestamp($3::double precision/1000.0),'{}'::jsonb)`,
    [mid, other, NOW]);
  assert.equal(await privateScalar(db, taskSql, [JSON.stringify(mobileCtx), 'job-m1']),
    `business:mobile:${mid}:${tokenA}`);
  await expectCardError(privateScalar(db, taskSql, [JSON.stringify(mobileCtx), 'job-m2']),
    401, 'merchant_session_required');
  await expectCardError(privateScalar(db, taskSql, [JSON.stringify(mobileCtx), 'missing-job']),
    401, 'merchant_session_required');

  const serviceCtx = ctx(serviceActor());
  assert.equal(await privateScalar(db, scopeSql, [JSON.stringify(serviceCtx), mid, true]), 'business:service:notifications');
  assert.equal(await privateScalar(db, taskSql, [JSON.stringify(serviceCtx), 'job-m1']), 'business:service:notifications');

  // Legacy owner context still resolves its owner scope and rejects cross-tenant tasks.
  const appId = 'wx0123456789abcdef';
  const ownerDigest = hex(61);
  const openId = randomUUID();
  await db.query('INSERT INTO card_app.wechat_identities(app_id,open_id,merchant_id) VALUES($1,$2,$3)',
    [appId, openId, mid]);
  await db.query(`INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at)
    VALUES($1,$2,$3,to_timestamp($4::double precision/1000.0),to_timestamp($5::double precision/1000.0))`,
    [ownerDigest, appId, openId, NOW, NOW + 30 * DAY_MS]);
  const ownerCtx = ctx({ kind: 'owner', appId, tokenDigest: ownerDigest });
  const expectedOwner = `business:owner:${mid}:${appId}:${ownerDigest}`;
  assert.equal(await privateScalar(db, scopeSql, [JSON.stringify(ownerCtx), mid, false]), expectedOwner);
  assert.equal(await privateScalar(db, taskSql, [JSON.stringify(ownerCtx), 'job-m1']), expectedOwner);
  await expectCardError(privateScalar(db, taskSql, [JSON.stringify(ownerCtx), 'job-m2']),
    401, 'merchant_session_required');

  // The five legacy notification RPCs now accept a valid mobile actor for own merchant.
  const notification = await callEngagement(db, 'card_engagement_v1_notification_get', mobileCtx,
    { merchantId: mid });
  assert.equal(notification.record.mode, 'simulated');
  assert.equal(notification.record.bindingId, 'binding-m1');
  assert.equal(notification.record.groupName, '模拟一');
  await expectCardError(callEngagement(db, 'card_engagement_v1_notification_get', mobileCtx, { merchantId: other }),
    401, 'merchant_session_required');
  // Public visitor RPC still rejects mobile actors even with a valid mobile session.
  // Public visitor RPC still rejects mobile actors even with a valid mobile session.
  await expectCardError(callVisitorRead(db, mobileCtx, { operation: 'overview', input: { slug } }),
    400, 'business_rpc_invalid');

});

test('mobile visitor card save enforces strict v2 showcase, product existence and legacy write-back', async t => {
  const db = await openDatabase(t);
  const mid = 'merchant-s1';
  const other = 'merchant-s2';
  const token = hex(53);
  await insertMerchant(db, { id: mid, name: '账号S1', profile: { name: '公司S1' } });
  await insertMerchant(db, { id: other, name: '账号S2', profile: { name: '公司S2' } });
  await insertTerm(db, { merchantId: mid, id: 'tag-1', name: 'Alpha' });
  await insertProduct(db, { id: 'mp1', merchantId: mid, name: '款一', tagIds: ['tag-1'], createdAt: NOW - 3000 });
  await insertProduct(db, { id: 'mp2', merchantId: mid, name: '款二', tagIds: ['tag-1'], createdAt: NOW - 2000 });
  await insertProduct(db, { id: 'mpArch', merchantId: mid, name: '归档款', archived: true, createdAt: NOW - 1000 });
  await insertProduct(db, { id: 'mpDel', merchantId: mid, name: '删除款', deleted: true, createdAt: NOW - 500 });
  await insertProduct(db, { id: 'other-p', merchantId: other, name: '别家款' });
  await insertMobileSession(db, { merchantId: mid, phone: '13800000111', tokenDigest: token });
  await insertSettings(db, { merchantId: mid, slug: 'visitor-s-0001' });
  const mobileCtx = ctx(mobileActor(token));
  async function saveCard(input) {
    const args = { operation: 'visitor.settings.save', input };
    return callMobileCommand(db, mobileCtx, args, envelope('card_mobile_v1_command', args, mobileActor(token)));
  }
  const storedShowcase = async () => (await db.query(
    'SELECT showcase FROM card_app.visitor_card_settings WHERE merchant_id=$1', [mid])).rows[0].showcase;

  // Saving a non-showcase field maps a legacy v1 row into canonical v2 on write.
  const legacySelected = { mode: 'selected', tabs: [{ tagId: 'tag-1', hiddenProductIds: ['mp2'] }] };
  await db.query('UPDATE card_app.visitor_card_settings SET showcase=$2::jsonb WHERE merchant_id=$1', [mid, JSON.stringify(legacySelected)]);
  const writtenBack = await saveCard({ accessEnabled: true });
  assert.deepEqual(writtenBack.value.showcase, {
    version: 2,
    columns: {
      new: { mode: 'selected', productIds: ['mp1'] },
      hot: { mode: 'selected', productIds: [] },
    },
  });
  assert.deepEqual(await storedShowcase(), writtenBack.value.showcase);
  assert.deepEqual(writtenBack.value.tags, [
    { id: 'new', name: '新款', count: 1 },
    { id: 'hot', name: '热销', count: 0 },
  ]);

  // Strict v2 validation rejects legacy and malformed shapes without changing the stored row.
  const beforeInvalid = await storedShowcase();
  const invalidInputs = [
    { showcase: { mode: 'all', tabs: [] } },
    { showcase: { version: 3, columns: DEFAULT_SHOWCASE_V2.columns } },
    { showcase: { version: '2', columns: DEFAULT_SHOWCASE_V2.columns } },
    { showcase: { version: 2, columns: { new: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'all', productIds: [] }, hot: { mode: 'all', productIds: [] }, extra: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'all', productIds: ['mp1'] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'none', productIds: [] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: 'mp1' }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: [1] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: ['bad/id'] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: ['mp1'], extra: 1 }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: Array.from({ length: 2001 }, () => 'mp1') }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: ['missing-product'] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: ['other-p'] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: null },
    { showcase: [] },
  ];
  for (const input of invalidInputs) {
    await expectCardError(saveCard(input), 400, 'invalid_input');
  }
  assert.deepEqual(await storedShowcase(), beforeInvalid);

  // Selected products may be archived or deleted: IDs persist, visibility restores when re-listed.
  const savedArchived = await saveCard({
    showcase: {
      version: 2,
      columns: {
        new: { mode: 'selected', productIds: ['mpArch', 'mpDel', 'mp1', 'mp1'] },
        hot: { mode: 'selected', productIds: [] },
      },
    },
  });
  assert.deepEqual(savedArchived.value.showcase, {
    version: 2,
    columns: {
      new: { mode: 'selected', productIds: ['mpArch', 'mpDel', 'mp1'] },
      hot: { mode: 'selected', productIds: [] },
    },
  });
  assert.deepEqual(savedArchived.value.tags, [
    { id: 'new', name: '新款', count: 1 },
    { id: 'hot', name: '热销', count: 0 },
  ]);
  const publicCtx = ctx(publicActor());
  const listedBefore = await callVisitorRead(db, publicCtx, { operation: 'products', input: { slug: 'visitor-s-0001' } });
  assert.deepEqual(listedBefore.value.items.map(item => item.id), ['mp1']);
  await serviceQuery(db, 'UPDATE card_app.catalog_products SET archived=false WHERE id=$1 AND merchant_id=$2', ['mpArch', mid]);
  const listedArchived = await callVisitorRead(db, publicCtx, { operation: 'products', input: { slug: 'visitor-s-0001' } });
  assert.deepEqual(listedArchived.value.items.map(item => item.id), ['mpArch', 'mp1']);
  await serviceQuery(db, 'UPDATE card_app.catalog_products SET deleted_at=NULL WHERE id=$1 AND merchant_id=$2', ['mpDel', mid]);
  const listedBoth = await callVisitorRead(db, publicCtx, { operation: 'products', input: { slug: 'visitor-s-0001' } });
  assert.deepEqual(listedBoth.value.items.map(item => item.id), ['mpDel', 'mpArch', 'mp1']);
  assert.equal((await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-s-0001' } })).value.tags[0].count, 3);

  // All-mode canonicalizes to an empty productIds array; invalid poster style still fails.
  const savedAll = await saveCard({
    posterStyle: 'gallery',
    showcase: {
      version: 2,
      columns: {
        new: { mode: 'all', productIds: [] },
        hot: { mode: 'selected', productIds: ['mp2'] },
      },
    },
  });
  assert.deepEqual(savedAll.value.showcase.columns.new, { mode: 'all', productIds: [] });
  assert.equal(savedAll.value.posterStyle, 'gallery');
  assert.deepEqual(savedAll.value.tags, [
    { id: 'new', name: '新款', count: 4 },
    { id: 'hot', name: '热销', count: 1 },
  ]);
  await expectCardError(saveCard({ posterStyle: 'huge' }), 400, 'invalid_input');
  await expectCardError(saveCard({ unknown: true }), 400, 'invalid_mobile_input');
  await expectCardError(saveCard({}), 400, 'invalid_input');
});

test('admin visitor showcase RPCs are per-merchant, require admin, validate names and replay idempotently', async t => {
  const db = await openDatabase(t);
  const mid = 'merchant-a1';
  const other = 'merchant-b1';
  const noRow = 'merchant-c1';
  await insertMerchant(db, { id: mid, name: '账号A1', profile: { name: '公司A1' } });
  await insertMerchant(db, { id: other, name: '账号B2', profile: { name: '公司B2' } });
  await insertMerchant(db, { id: noRow, name: '账号C3', profile: { name: '公司C3' } });
  await insertTerm(db, { merchantId: mid, id: 'tag-1', name: 'Alpha' });
  await insertProduct(db, { id: 'ap1', merchantId: mid, name: '款一', tagIds: ['tag-1'] });
  await insertSettings(db, { merchantId: mid, slug: 'visitor-a-0001' });
  await insertSettings(db, { merchantId: other, slug: 'visitor-b-0001' });
  const admin = { kind: 'admin', tokenDigest: hex(71), epoch: randomBytes(32).toString('base64url') };
  await seedAdmin(db, admin);
  const adminCtx = ctx(admin);
  const publicCtx = ctx(publicActor());
  const globalRow = async () => (await db.query(
    'SELECT row_to_json(s)::text AS row FROM card_app.visitor_showcase_settings s WHERE s.id=1')).rows[0].row;
  const globalRowBefore = await globalRow();

  // Defaults: existing rows and accounts without any visitor_card_settings row.
  assert.deepEqual(await callVisitorAdminGet(db, adminCtx, { merchantId: mid }), {
    schemaVersion: 1, operation: 'showcase.get', value: { columns: DEFAULT_COLUMNS },
  });
  assert.deepEqual(await callVisitorAdminGet(db, adminCtx, { merchantId: other }), {
    schemaVersion: 1, operation: 'showcase.get', value: { columns: DEFAULT_COLUMNS },
  });
  assert.deepEqual(await callVisitorAdminGet(db, adminCtx, { merchantId: noRow }), {
    schemaVersion: 1, operation: 'showcase.get', value: { columns: DEFAULT_COLUMNS },
  });
  assert.equal((await db.query(
    'SELECT count(*)::int AS n FROM card_app.visitor_card_settings WHERE merchant_id=$1', [noRow])).rows[0].n, 0);
  async function readColumns(merchantId) {
    return (await serviceQuery(db, 'SELECT card_app.visitor_v1_columns($1) AS value', [merchantId])).rows[0].value;
  }
  assert.deepEqual(await readColumns(mid), DEFAULT_COLUMNS);
  assert.deepEqual(await readColumns(other), DEFAULT_COLUMNS);
  assert.deepEqual(await readColumns(noRow), DEFAULT_COLUMNS);
  assert.deepEqual(await readColumns(null), DEFAULT_COLUMNS);
  assert.deepEqual(await readColumns('merchant-missing'), DEFAULT_COLUMNS);
  assert.deepEqual(await readColumns(''), DEFAULT_COLUMNS);
  // Malformed stored column_names falls back to the defaults instead of leaking through.
  let fallbackSeen;
  const ROLLBACK = new Error('rollback-malformed-columns');
  try {
    await db.transaction(async tx => {
      await tx.exec('ALTER TABLE card_app.visitor_card_settings DROP CONSTRAINT visitor_card_settings_column_names_check');
      await tx.query('UPDATE card_app.visitor_card_settings SET column_names=$1::jsonb WHERE merchant_id=$2',
        [JSON.stringify([{ id: 'new', name: 'Same' }, { id: 'hot', name: 'same' }]), mid]);
      await tx.exec('SET LOCAL ROLE service_role');
      await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", ['service_role']);
      fallbackSeen = (await tx.query('SELECT card_app.visitor_v1_columns($1) AS value', [mid])).rows[0].value;
      throw ROLLBACK;
    });
  } catch (error) { assert.equal(error, ROLLBACK); }
  assert.deepEqual(fallbackSeen, DEFAULT_COLUMNS);
  assert.deepEqual(await readColumns(mid), DEFAULT_COLUMNS);

  // Actor and argument boundaries.
  for (const actor of [publicActor(), serviceActor(), mobileActor(hex(72)), adminActor()]) {
    await expectCardError(callVisitorAdminGet(db, ctx(actor), { merchantId: mid }), 401, 'admin_session_required');
    const args = { merchantId: mid, columns: DEFAULT_COLUMNS };
    await expectCardError(callVisitorAdminSave(db, ctx(actor), args,
      envelope('card_visitor_v1_admin_save', args, actor)), 401, 'admin_session_required');
  }
  for (const badArgs of [
    {},
    { extra: true },
    { merchantId: mid, extra: true },
    { merchantId: '' },
    { merchantId: '   ' },
  ]) {
    if (Object.hasOwn(badArgs, 'merchantId') && Object.keys(badArgs).every(key => key === 'merchantId')) {
      await expectCardError(callVisitorAdminGet(db, adminCtx, badArgs), 400, 'invalid_input', 'merchant_id_required');
    } else {
      await expectCardError(callVisitorAdminGet(db, adminCtx, badArgs), 400, 'identity_rpc_invalid');
    }
  }
  await expectCardError(callVisitorAdminGet(db, adminCtx, { merchantId: 123 }), 400, 'invalid_input', 'merchant_id_required');
  await expectCardError(callVisitorAdminGet(db, adminCtx, { merchantId: 'merchant-missing' }), 404, 'merchant_not_found');
  const missingArgs = { merchantId: 'merchant-missing', columns: DEFAULT_COLUMNS };
  await expectCardError(callVisitorAdminSave(db, adminCtx, missingArgs,
    envelope('card_visitor_v1_admin_save', missingArgs, admin, NOW, randomUUID())), 404, 'merchant_not_found');
  const missingInvalidArgs = { merchantId: 'merchant-missing', columns: [{ id: 'new', name: '' }, { id: 'hot', name: '热销' }] };
  await expectCardError(callVisitorAdminSave(db, adminCtx, missingInvalidArgs,
    envelope('card_visitor_v1_admin_save', missingInvalidArgs, admin, NOW, randomUUID())), 404, 'merchant_not_found');
  assert.equal((await db.query(
    "SELECT count(*)::int AS n FROM card_app.operation_requests WHERE scope='business:visitor:admin-showcase:merchant-missing'",
  )).rows[0].n, 0);
  assert.equal((await db.query(
    "SELECT count(*)::int AS n FROM card_app.visitor_card_settings WHERE merchant_id='merchant-missing'",
  )).rows[0].n, 0);

  // Save for one account trims names, writes only that account and leaves the legacy global table untouched.
  const args = { merchantId: mid, columns: [{ id: 'new', name: '  上新  ' }, { id: 'hot', name: '热卖' }] };
  const request = envelope('card_visitor_v1_admin_save', args, admin, NOW, randomUUID());
  const saved = await callVisitorAdminSave(db, adminCtx, args, request);
  assert.deepEqual(saved, {
    schemaVersion: 1,
    operation: 'showcase.save',
    value: { columns: [{ id: 'new', name: '上新' }, { id: 'hot', name: '热卖' }] },
  });
  const rowsAfterSave = (await db.query(
    'SELECT merchant_id,column_names,updated_at FROM card_app.visitor_card_settings WHERE merchant_id IN ($1,$2) ORDER BY merchant_id',
    [mid, other])).rows;
  assert.equal(rowsAfterSave.length, 2);
  assert.equal(rowsAfterSave[0].merchant_id, mid);
  assert.deepEqual(rowsAfterSave[0].column_names, [{ id: 'new', name: '上新' }, { id: 'hot', name: '热卖' }]);
  assert.equal(rowsAfterSave[1].merchant_id, other);
  assert.deepEqual(rowsAfterSave[1].column_names, DEFAULT_COLUMNS);
  assert.equal(await globalRow(), globalRowBefore);
  const overviewA = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-a-0001' } });
  assert.deepEqual(overviewA.value.tags, [
    { id: 'new', name: '上新', count: 1 },
    { id: 'hot', name: '热卖', count: 1 },
  ]);
  const overviewB = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-b-0001' } });
  assert.deepEqual(overviewB.value.tags, [
    { id: 'new', name: '新款', count: 0 },
    { id: 'hot', name: '热销', count: 0 },
  ]);
  const products = await callVisitorRead(db, publicCtx, {
    operation: 'products', input: { slug: 'visitor-a-0001', tagId: 'new' },
  });
  assert.deepEqual(products.value.tags, [
    { id: 'new', name: '上新', count: 1 },
    { id: 'hot', name: '热卖', count: 1 },
  ]);
  assert.equal(products.value.tagId, 'new');
  const productsB = await callVisitorRead(db, publicCtx, {
    operation: 'products', input: { slug: 'visitor-b-0001', tagId: 'hot' },
  });
  assert.deepEqual(productsB.value.tags, [
    { id: 'new', name: '新款', count: 0 },
    { id: 'hot', name: '热销', count: 0 },
  ]);
  assert.equal(productsB.value.tagId, 'hot');

  // Idempotent replay returns the identical value and does not touch the row.
  const replayed = await callVisitorAdminSave(db, adminCtx, args, request);
  assert.deepEqual(replayed, saved);
  const rowsAfterReplay = (await db.query(
    'SELECT merchant_id,column_names,updated_at FROM card_app.visitor_card_settings WHERE merchant_id IN ($1,$2) ORDER BY merchant_id',
    [mid, other])).rows;
  assert.deepEqual(rowsAfterReplay, rowsAfterSave);
  assert.equal((await db.query(
    `SELECT count(*)::int AS n FROM card_app.operation_requests
     WHERE scope='business:visitor:admin-showcase:'||$1 AND operation='card_visitor_v1_admin_save'`, [mid],
  )).rows[0].n, 1);

  // Last write wins for a new request on the same account; another account renames independently.
  const args2 = { merchantId: mid, columns: [{ id: 'new', name: '秋季' }, { id: 'hot', name: '热卖' }] };
  const request2 = envelope('card_visitor_v1_admin_save', args2, admin, NOW + 1, randomUUID());
  const saved2 = await callVisitorAdminSave(db, ctx(admin, NOW + 1), args2, request2);
  assert.deepEqual(saved2.value.columns, [{ id: 'new', name: '秋季' }, { id: 'hot', name: '热卖' }]);
  assert.equal((await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-a-0001' } })).value.tags[0].name, '秋季');
  const otherArgs = { merchantId: other, columns: [{ id: 'new', name: 'B新款' }, { id: 'hot', name: 'B热销' }] };
  const otherRequest = envelope('card_visitor_v1_admin_save', otherArgs, admin, NOW + 1, randomUUID());
  const otherSaved = await callVisitorAdminSave(db, ctx(admin, NOW + 1), otherArgs, otherRequest);
  assert.deepEqual(otherSaved.value.columns, [{ id: 'new', name: 'B新款' }, { id: 'hot', name: 'B热销' }]);
  assert.deepEqual((await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-a-0001' } })).value.tags, [
    { id: 'new', name: '秋季', count: 1 },
    { id: 'hot', name: '热卖', count: 1 },
  ]);
  assert.deepEqual((await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-b-0001' } })).value.tags, [
    { id: 'new', name: 'B新款', count: 0 },
    { id: 'hot', name: 'B热销', count: 0 },
  ]);
  assert.equal(await globalRow(), globalRowBefore);

  // Save for an account without a visitor_card_settings row ensures the row first, then writes column_names.
  const noRowArgs = { merchantId: noRow, columns: [{ id: 'new', name: ' 新到 ' }, { id: 'hot', name: '热款' }] };
  const noRowSaved = await callVisitorAdminSave(db, ctx(admin, NOW + 2), noRowArgs,
    envelope('card_visitor_v1_admin_save', noRowArgs, admin, NOW + 2, randomUUID()));
  assert.deepEqual(noRowSaved.value.columns, [{ id: 'new', name: '新到' }, { id: 'hot', name: '热款' }]);
  const noRowRow = (await db.query(
    'SELECT slug,column_names FROM card_app.visitor_card_settings WHERE merchant_id=$1', [noRow])).rows[0];
  assert.match(noRowRow.slug, /^[A-Za-z0-9_-]{8,32}$/);
  assert.deepEqual(noRowRow.column_names, [{ id: 'new', name: '新到' }, { id: 'hot', name: '热款' }]);
  assert.deepEqual(await callVisitorAdminGet(db, ctx(admin, NOW + 2), { merchantId: noRow }), {
    schemaVersion: 1, operation: 'showcase.get',
    value: { columns: [{ id: 'new', name: '新到' }, { id: 'hot', name: '热款' }] },
  });
  assert.deepEqual((await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-a-0001' } })).value.tags[0].name, '秋季');

  // Validation errors: shape, names, duplicate (ASCII case-insensitive) and control characters.
  const unchanged = (await db.query(
    'SELECT merchant_id,column_names FROM card_app.visitor_card_settings WHERE merchant_id IN ($1,$2) ORDER BY merchant_id',
    [mid, other])).rows;
  for (const input of [
    {},
    { columns: DEFAULT_COLUMNS },
    { merchantId: mid },
    { merchantId: mid, columns: DEFAULT_COLUMNS, extra: true },
    { merchantId: mid, columns: DEFAULT_COLUMNS, merchant: mid },
  ]) {
    const req = envelope('card_visitor_v1_admin_save', input, admin, NOW + 2, randomUUID());
    await expectCardError(callVisitorAdminSave(db, ctx(admin, NOW + 2), input, req), 400, 'identity_rpc_invalid');
  }
  const badMerchantId = { merchantId: 123, columns: DEFAULT_COLUMNS };
  await expectCardError(callVisitorAdminSave(db, ctx(admin, NOW + 2), badMerchantId,
    envelope('card_visitor_v1_admin_save', badMerchantId, admin, NOW + 2, randomUUID())),
  400, 'invalid_input', 'merchant_id_required');
  for (const columns of [[{ id: 'new', name: '新款' }], [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }, { id: 'x', name: '多余' }],
    [{ id: 'hot', name: '热销' }, { id: 'new', name: '新款' }], [{ id: 'new', name: '新款' }, { id: 'new', name: '热销' }],
    [{ id: 'other', name: '新款' }, { id: 'hot', name: '热销' }], [{ id: 'new', name: '新款', extra: 1 }, { id: 'hot', name: '热销' }],
    [{ id: 'new', name: 1 }, { id: 'hot', name: '热销' }], [{ id: 'new', name: null }, { id: 'hot', name: '热销' }],
    [{ id: 'new', name: '新款' }, { id: 'hot' }], 'bad']) {
    const input = { merchantId: mid, columns };
    const req = envelope('card_visitor_v1_admin_save', input, admin, NOW + 2, randomUUID());
    await expectCardError(callVisitorAdminSave(db, ctx(admin, NOW + 2), input, req), 400, 'invalid_visitor_showcase');
  }
  for (const name of ['', '   ', 'a'.repeat(21), 'a\nb', 'a\tb', 'a\x1fb', 'a\x7fb', '😀'.repeat(21)]) {
    const input = { merchantId: mid, columns: [{ id: 'new', name }, { id: 'hot', name: '热销' }] };
    const req = envelope('card_visitor_v1_admin_save', input, admin, NOW + 2, randomUUID());
    await expectCardError(callVisitorAdminSave(db, ctx(admin, NOW + 2), input, req), 400, 'visitor_showcase_name_invalid');
  }
  for (const names of [['New', 'new'], ['same', 'SAME'], ['同名', '同名'], [' 新款 ', '新款']]) {
    const input = { merchantId: mid, columns: [{ id: 'new', name: names[0] }, { id: 'hot', name: names[1] }] };
    const req = envelope('card_visitor_v1_admin_save', input, admin, NOW + 2, randomUUID());
    await expectCardError(callVisitorAdminSave(db, ctx(admin, NOW + 2), input, req), 400, 'visitor_showcase_name_duplicate');
  }
  assert.deepEqual((await db.query(
    'SELECT merchant_id,column_names FROM card_app.visitor_card_settings WHERE merchant_id IN ($1,$2) ORDER BY merchant_id',
    [mid, other])).rows, unchanged);

  // 20 Unicode code points (40 UTF-16 units) with surrounding whitespace is valid and scoped to this account.
  const emojiName = `  ${'😀'.repeat(20)}  `;
  const emojiArgs = { merchantId: mid, columns: [{ id: 'new', name: emojiName }, { id: 'hot', name: '热卖' }] };
  const emojiReq = envelope('card_visitor_v1_admin_save', emojiArgs, admin, NOW + 3, randomUUID());
  const emojiSaved = await callVisitorAdminSave(db, ctx(admin, NOW + 3), emojiArgs, emojiReq);
  assert.deepEqual(emojiSaved.value.columns, [{ id: 'new', name: '😀'.repeat(20) }, { id: 'hot', name: '热卖' }]);
  assert.equal((await callVisitorAdminGet(db, ctx(admin, NOW + 3), { merchantId: mid })).value.columns[0].name, '😀'.repeat(20));
  assert.deepEqual((await callVisitorAdminGet(db, ctx(admin, NOW + 3), { merchantId: other })).value.columns,
    [{ id: 'new', name: 'B新款' }, { id: 'hot', name: 'B热销' }]);
  assert.deepEqual((await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-b-0001' } })).value.tags, [
    { id: 'new', name: 'B新款', count: 0 },
    { id: 'hot', name: 'B热销', count: 0 },
  ]);
  assert.equal(await globalRow(), globalRowBefore);
});
