import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createUi3Database } from '../support/cloudbase-pg-ui3-harness.mjs';

const MIGRATION_DIR = new URL('../../cloudbase/migrations/', import.meta.url);
const MOBILE_MIGRATION_FILES = Object.freeze([
  '20261214010000_card_mobile_identity.sql',
  '20261214011000_card_mobile_content_media.sql',
  '20261214012000_card_mobile_runtime.sql',
  '20261215010000_card_visitor_h5.sql',
  '20261216010000_card_visitor_showcase.sql',
  '20261217010000_card_visitor_merchant_columns.sql',
  '20261217020000_card_mobile_video.sql',
  '20261218010000_card_media_limit_and_featured_map.sql',
  '20261225010000_card_mobile_ai_quota.sql',
  '20261228010000_card_merchant_rename.sql',
  '20261229010000_card_mobile_ai_pipeline.sql',
  '20261229020000_card_mobile_ai_pipeline_concurrency.sql',
  '20261229030000_card_mobile_ai_pipeline_image_source.sql',
  '20261229040000_card_mobile_ai_pipeline_pose.sql',
]);

// Frozen hashes of the 29 legacy migrations as they existed before this batch.
const LEGACY_MIGRATION_HASHES = Object.freeze([
  ['20261130093226_card_foundation.sql', 'e734375e771a7c35abe4da46a9b85fc4bf99cd93a349adf55400214ff4edb580'],
  ['20261130113000_card_identity.sql', '99391673e0466017aa07d9b42ab5d5e9f21e2eda5aad0256bf0b570ffc0fe0c6'],
  ['20261130120000_card_business_shared.sql', '995e31e8fba7c370469b0f7d9ce3dfc966a8b96670d615e8dc16d5c96f1cee90'],
  ['20261130121000_card_content.sql', '0bcfa9409515fa2c9dc91fffd5a2ff926a6479b5a13c9f452e5bd7a7683a3629'],
  ['20261130122000_card_cards.sql', '4ebcd440915f40cb6cd0921ea0e8d7951abd3b8f86e3bcb9d5f77104ee136934'],
  ['20261130123000_card_engagement.sql', '491a42f520a10a62ab2f97e841ad1f6f6df8df9de1a3d5b296d19285eca6da53'],
  ['20261130124000_card_media_interfaces.sql', '8908894a9e5913c26754e891de32b210bea94c96aa0452250d11842a4acc3de3'],
  ['20261201090000_card_publication_runtime.sql', '07a0b87facd1c39787ffd9e118bbe95091e66119e934728171a79013ff3c6a31'],
  ['20261201091000_card_media_runtime.sql', 'b9d5972a4fd9815136c40488c7cdf70e6dc6646a3c8e59eaea95ebe34dc97d61'],
  ['20261201093000_card_runtime_capacity.sql', '56c3fd083909d92bbffa5e29f6d367c8288b931d8372dc3d7dc7d77a4013f1ca'],
  ['20261201100000_card_rpc_timeout_probe.sql', '8f70e26803531efa4cd2eaf6864c4cf2dea628ddb5468875a5bac9d5ba7b2f74'],
  ['20261201100100_card_rpc_timeout_probe_cleanup.sql', 'c58bd331b3aa8dbac6fc687a1df3b86345326dd95e5f23ec7b8c0bc49b12ec98'],
  ['20261201120000_card_runtime_linear.sql', '5e4a75f831b7f7bb24da2e7fb357f2266a6f9875895b8d1556f2b1c76bfcb6a0'],
  ['20261201123000_card_template_projection.sql', '882a472152b1f73febc5a2f383a4a6b68e1582beff20d6f4ef8b63bd261284b8'],
  ['20261201130000_card_runtime_read_budget.sql', '72cd1a5a18675dbca9d168f3bc84dcff54feb0827a4b60a855e3407a9b61356a'],
  ['20261201133000_card_runtime_commit_slots.sql', 'ab7de06cc2cb40c89a9a63e3af8361dd0f1b2e112305e472fff6cb6c9d8c26e6'],
  ['20261201140000_card_gateway_write_budget.sql', 'cfb0dcff64a66434adae435bce287b7977c74651eb188b9660999089b047275e'],
  ['20261201143000_card_gateway_lock_budget.sql', '7cbd9ba386a87696894e9f552df26b6d0dd52250a891f222590f2347f5f7b6c1'],
  ['20261201150000_card_template_visibility.sql', '17b3aac54ad01ab512e5e1eda7ecf0f6e8856b8eabfa22e27c3f4f7c2565823b'],
  ['20261201153000_card_public_read.sql', 'a89f83c2a27eeafc233bd079d8cb01b303638d4ae3034f36ecf97e179fb2a183'],
  ['20261211100000_card_ui2_content.sql', '0fc1bbc8a385cf3ca2385a6e80e939d17d5174fa02d43109e0df0f5ae17f70d1'],
  ['20261211101000_card_ui2_cards.sql', '24f2f3cb84fc6483ad6448124e07f6ebb9a398d8ec7c42f3d02732678246fa69'],
  ['20261211102000_card_ui2_media.sql', '4841e7d145bd7fd532b929e6f7dbe508487a44e25d0836162b595b2056de38cf'],
  ['20261211103000_card_ui2_admin.sql', '36c7dff19aa150cc0996cf884fb3df97ecae6c0f8b9ce81653448950df51aaa4'],
  ['20261211104000_card_ui2_runtime.sql', '086af6f278fbe9e61040b8d0bb43c4301359404dffcc0dbfaa3162d2adac1773'],
  ['20261211110000_card_ui3_owner_bridge.sql', 'd6a09c350a3a2ccbc0167cc085565992aa3e1a204cfb72d509d1a666512cbf96'],
  ['20261211112000_card_ui3_media_formats.sql', '784f722aca020575a50119763133ce085c47e05bc4ad3ef29e56e9c545d1e734'],
  ['20261212010000_card_ui4_admin_catalog.sql', '45200e8384cb2947c8d3374f63ee75e407a0dae6fdb3eebe5b82102d633088fb'],
  ['20261212020000_card_ui4_brand_header.sql', '3785df879400c2fcee71bebed048ff60177a8818e430f166fde3f157caf2779d'],
  ['20261217010000_card_visitor_merchant_columns.sql', 'c9b10ab92476b7969023d54610534a5f2cdaa1bda1e93174e4d0aa4d9edf699a'],
  ['20261217020000_card_mobile_video.sql', '90fcc333504212d87b6c7ddb989f698a830574bcac169ef25b9e3426340bf346'],
  ['20261218010000_card_media_limit_and_featured_map.sql', '61141090aedfc7fa7af21539f0d02c014e5d7278a23538820986988141f2d595'],
]);

const NOW = Date.now();
const DAY_MS = 86_400_000;
const SESSION_TTL_MS = 30 * DAY_MS;
const DEFAULT_UI_CONFIG = {
  tabs: { company: '介绍', products: '展示', contact: '联系' },
  introModules: { intro: '关于我们', services: '主营业务', series: '主打款式', cases: '工厂实力', qualifications: '合作须知' },
  showcase: { showCode: true, codeLabel: '款号', codePlaceholder: '例如：C123', searchPlaceholder: '搜索款式名称或款号' },
  contact: { cardStyle: 'company', questionnaireMode: 'required' },
};

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}
function hex(byte = 1) {
  return randomBytes(32).fill(byte).toString('hex');
}
function epoch() {
  return randomUUID();
}
function adminActor() {
  return { kind: 'admin', tokenDigest: randomBytes(32).toString('hex'), epoch: randomBytes(32).toString('base64url') };
}
function publicActor() {
  return { kind: 'public' };
}
function serviceActor() {
  return { kind: 'service' };
}
function mobileActor(tokenDigest) {
  return { kind: 'mobile', tokenDigest };
}
function verifier(seed = 'a') {
  return `scrypt$32768$8$3$${seed.repeat(21)}A$${seed.repeat(85)}A`;
}
function iso(ms) {
  return new Date(ms).toISOString();
}
function ctx(actor, nowMs = NOW, clockSampleMs = nowMs + 1_000_000) {
  return { actor, nowMs, clockSampleMs };
}
function envelope(operation, args, actor, issuedAtMs = NOW, requestId = randomUUID()) {
  const canonicalText = JSON.stringify({ v: 1, operation, actor, args, issuedAtMs });
  return { requestId, issuedAtMs, canonicalText, requestHash: sha256Hex(canonicalText) };
}
function merchantDTO(id, name, {
  enabled = true, sceneType = 'merchant', expireAtMs = null, isExpired = false, uiConfig = DEFAULT_UI_CONFIG,
  aiFlatDailyLimit = 0,
} = {}) {
  return {
    id, name, enabled, sceneType,
    expireAt: expireAtMs === null ? null : iso(expireAtMs),
    isExpired,
    uiConfig,
    aiFlatDailyLimit,
  };
}
function requestParamSpec(spec = { mode: 'jsonNull' }) {
  if (spec.mode === 'omit') return { present: false };
  if (spec.mode === 'sqlNull') return { present: true, value: null };
  if (spec.mode === 'jsonNull') return { present: true, value: 'null' };
  return { present: true, value: JSON.stringify(spec.value) };
}
const JSON_NULL = { mode: 'jsonNull' };
const SQL_NULL = { mode: 'sqlNull' };
const OMIT = { mode: 'omit' };

async function createMobileDatabase(t) {
  const db = await createUi3Database({ includeUi4: true });
  try {
    for (const file of MOBILE_MIGRATION_FILES) await db.exec(await readFile(new URL(file, MIGRATION_DIR), 'utf8'));
  } catch (error) {
    await db.close();
    throw error;
  }
  if (t) t.after(() => db.close());
  return db;
}

async function openRawDatabase() {
  const modulePath = process.env.CARD_PGLITE_MODULE
    ?? fileURLToPath(new URL('../../.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url));
  const { PGlite } = await import(pathToFileURL(modulePath).href);
  return new PGlite();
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

async function callAuth(db, context, args, requestSpec = JSON_NULL) {
  const param = requestParamSpec(requestSpec);
  const params = [JSON.stringify(context), JSON.stringify(args)];
  const sql = param.present
    ? 'SELECT public.card_mobile_v1_auth($1::jsonb,$2::jsonb,$3::jsonb) AS value'
    : 'SELECT public.card_mobile_v1_auth($1::jsonb,$2::jsonb) AS value';
  if (param.present) params.push(param.value);
  const result = await asService(db, tx => tx.query(sql, params));
  return result.rows[0].value;
}
async function callRead(db, context, args) {
  const result = await asService(db, tx => tx.query(
    'SELECT public.card_mobile_v1_read($1::jsonb,$2::jsonb) AS value',
    [JSON.stringify(context), JSON.stringify(args)],
  ));
  return result.rows[0].value;
}
async function callCommand(db, context, args, requestSpec) {
  const param = requestParamSpec(requestSpec);
  const sql = param.present
    ? 'SELECT public.card_mobile_v1_command($1::jsonb,$2::jsonb,$3::jsonb) AS value'
    : 'SELECT public.card_mobile_v1_command($1::jsonb,$2::jsonb) AS value';
  const params = [JSON.stringify(context), JSON.stringify(args)];
  if (param.present) params.push(param.value);
  const result = await asService(db, tx => tx.query(sql, params));
  return result.rows[0].value;
}

async function callCard(db, name, context, args, requestSpec) {
  const param = requestParamSpec(requestSpec);
  const sql = param.present
    ? `SELECT public.${name}($1::jsonb,$2::jsonb,$3::jsonb) AS value`
    : `SELECT public.${name}($1::jsonb,$2::jsonb) AS value`;
  const params = [JSON.stringify(context), JSON.stringify(args)];
  if (param.present) params.push(param.value);
  const result = await asService(db, tx => tx.query(sql, params));
  return result.rows[0].value;
}
async function callMediaV2(db, name, context, args) {
  const result = await asService(db, tx => tx.query(
    `SELECT public.${name}($1::jsonb,$2::jsonb) AS value`,
    [JSON.stringify(context), JSON.stringify(args)],
  ));
  return result.rows[0].value;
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
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, `expected CARD_ERROR_V1 ${code} (${status})`);
  assert.equal(caught.code, `PT${status}`, `status for ${code}: ${caught.message}`);
  assert.equal(caught.message.includes('CARD_ERROR_V1:'), true);
  assert.deepEqual(decodeCardError(caught), { code, messageKey });
  return caught;
}
async function expectSqlError(promise, { code, message }) {
  let caught;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, `expected SQL error ${code ?? ''} ${message ?? ''}`);
  if (code !== undefined) assert.equal(caught.code, code, caught.message);
  if (message !== undefined) {
    if (message instanceof RegExp) assert.match(String(caught.message), message);
    else assert.equal(String(caught.message).includes(message), true, String(caught.message));
  }
  return caught;
}

async function insertMerchant(db, {
  id, name = id, enabled = true, sceneType = 'merchant', expireAt = null, profile = {}, contact = null,
  uiConfig = null, questionnaire = null, mediaLimitBytes = null, dataVersion = 0,
} = {}) {
  await db.query(
    `INSERT INTO card_app.merchants(id,name,enabled,scene_type,expire_at,ui_config,profile,contact,questionnaire,
       data_version,media_limit_bytes)
     VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,$10,COALESCE($11,524288000))`,
    [
      id, name, enabled, sceneType, expireAt,
      uiConfig === null ? null : JSON.stringify(uiConfig),
      JSON.stringify({ name, ...profile }),
      contact === null ? null : JSON.stringify(contact),
      questionnaire === null ? null : JSON.stringify(questionnaire),
      dataVersion, mediaLimitBytes,
    ],
  );
}

async function seedAdmin(db, actor, nowMs = NOW) {
  await db.query(
    `INSERT INTO card_admin.admin_credentials(id,username,password_verifier,credential_source,credential_epoch,session_policy)
     VALUES(1,'admin',$1,'password',$2,'["fixed",3600000]'::jsonb)`,
    [verifier('z'), actor.epoch],
  );
  await db.query(
    `INSERT INTO card_admin.admin_sessions(token_digest,credential_epoch,created_at,expires_at)
     VALUES($1,$2,to_timestamp($3::double precision/1000.0),to_timestamp($4::double precision/1000.0))`,
    [actor.tokenDigest, actor.epoch, nowMs - 60_000, nowMs + DAY_MS],
  );
}

async function authWrite(db, actor, operation, input, nowMs = NOW, requestId = randomUUID()) {
  const args = { operation, input };
  const req = envelope('card_mobile_v1_auth', args, actor, nowMs, requestId);
  const response = await callAuth(db, ctx(actor, nowMs), args, { mode: 'value', value: req });
  return { args, req, response };
}

async function setCredentials(db, admin, { merchantId, phone, verifierText, epochText, nowMs = NOW, requestId = randomUUID() }) {
  return authWrite(db, admin, 'credentials.set', {
    merchantId, phone, verifier: verifierText, epoch: epochText,
  }, nowMs, requestId);
}

async function prepareLogin(db, phone, { nowMs = NOW, actor = publicActor(), requestSpec = JSON_NULL } = {}) {
  return callAuth(db, ctx(actor, nowMs), { operation: 'login.prepare', input: { phone } }, requestSpec);
}

function loginCommitArgs({ phone, expectedEpoch, expectedVerifierDigest, tokenDigest, previousTokenDigest = null }) {
  return {
    operation: 'login.commit',
    input: {
      phone, expectedEpoch, expectedVerifierDigest, tokenDigest, previousTokenDigest,
    },
  };
}

async function commitLogin(db, {
  phone, epochText, verifierText, expectedEpoch = epochText, expectedVerifierDigest = sha256Hex(verifierText),
  tokenDigest, previousTokenDigest = null, issuedAtMs = NOW, nowMs = issuedAtMs, requestId = randomUUID(),
  actor = publicActor(), requestOverride,
}) {
  const args = loginCommitArgs({
    phone, expectedEpoch, expectedVerifierDigest, tokenDigest, previousTokenDigest,
  });
  const req = requestOverride ?? envelope('card_mobile_v1_auth', args, actor, issuedAtMs, requestId);
  const response = await callAuth(db, ctx(actor, nowMs), args, { mode: 'value', value: req });
  return { args, req, response };
}

async function sessionGet(db, tokenDigest, { nowMs = NOW, input = {}, actor } = {}) {
  const actorValue = actor ?? mobileActor(tokenDigest);
  const response = await callAuth(db, ctx(actorValue, nowMs), { operation: 'session.get', input }, JSON_NULL);
  return response;
}
async function logout(db, tokenDigest, { nowMs = NOW, requestId = randomUUID(), input = {}, actor } = {}) {
  const actorValue = actor ?? mobileActor(tokenDigest);
  const args = { operation: 'session.logout', input };
  const req = envelope('card_mobile_v1_auth', args, actorValue, nowMs, requestId);
  const response = await callAuth(db, ctx(actorValue, nowMs), args, { mode: 'value', value: req });
  return { args, req, response };
}

async function readMobile(db, tokenDigest, operation, input = {}, nowMs = NOW) {
  const response = await callRead(db, ctx(mobileActor(tokenDigest), nowMs), { operation, input });
  return response;
}
async function commandMobile(db, tokenDigest, operation, input, {
  nowMs = NOW, requestId = randomUUID(), actor = mobileActor(tokenDigest),
} = {}) {
  const args = { operation, input };
  const req = envelope('card_mobile_v1_command', args, actor, nowMs, requestId);
  const response = await callCommand(db, ctx(actor, nowMs), args, { mode: 'value', value: req });
  return { args, req, response };
}
async function expectCommandError(db, tokenDigest, operation, input, status, code, messageKey = 'default', options = {}) {
  return expectCardError(
    commandMobile(db, tokenDigest, operation, input, options).then(result => result.response),
    status, code, messageKey,
  );
}

async function setupAccount(db, admin, {
  merchantId, phone, verifierText = verifier('a'), epochText = epoch(), tokenDigest, nowMs = NOW,
  previousTokenDigest = null, issuedAtMs = nowMs, createAccount = true,
}) {
  let setResponse = null;
  if (createAccount) {
    setResponse = (await setCredentials(db, admin, { merchantId, phone, verifierText, epochText, nowMs })).response;
  }
  const login = await commitLogin(db, {
    phone, epochText, verifierText, tokenDigest, previousTokenDigest, issuedAtMs, nowMs,
  });
  return { setResponse, login, phone, verifierText, epochText, tokenDigest };
}

function mediaObject(merchantId, mediaId, {
  part = 'main', bucket = 'card-business-private', contentType = 'image/png', bytes = 128, sha256Value = 'a'.repeat(64),
} = {}) {
  return {
    bucket,
    objectKey: `business/v1/merchant/${merchantId}/${mediaId}/${part}`,
    contentType, bytes, sha256: sha256Value,
  };
}
async function insertMedia(db, {
  id, merchantId, kind = 'image', contentType = 'image/png', bytes = 128, sourceId = null, objects, withStorage = false,
  storageMetadata = null,
}) {
  const ref = objects ?? { main: mediaObject(merchantId, id, { contentType, bytes }) };
  await db.query(
    `INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,source_id,objects)
     VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [id, merchantId, kind, contentType, bytes, sourceId, JSON.stringify(ref)],
  );
  if (withStorage) {
    const main = ref.main;
    await db.query(
      `INSERT INTO storage.objects(id,bucket_id,name,metadata,version,created_at)
       VALUES($1,$2,$3,$4::jsonb,'1',now())`,
      [randomUUID(), main.bucket, main.objectKey, JSON.stringify(storageMetadata ?? { size: main.bytes, mimetype: main.contentType })],
    );
  }
  return ref;
}
async function insertTerm(db, { merchantId, kind = 'category', id, name }) {
  await db.query(
    `INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES($1,$2,$3,$4)`,
    [merchantId, kind, id, name],
  );
}
async function insertProduct(db, {
  id, merchantId, name, sku = '', description = '', categoryId = null, mediaIds = [], tagIds = [], archived = false,
  createdAtMs = NOW, deletedAtMs = null,
}) {
  await db.query(
    `INSERT INTO card_app.catalog_products(id,merchant_id,name,sku,description,category_id,media_ids,tag_ids,archived,created_at,deleted_at)
     VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,to_timestamp($10::double precision/1000.0),
       CASE WHEN $11::bigint IS NULL THEN NULL ELSE to_timestamp($11::bigint::double precision/1000.0) END)`,
    [id, merchantId, name, sku, description, categoryId, JSON.stringify(mediaIds), JSON.stringify(tagIds),
      archived, createdAtMs, deletedAtMs],
  );
}
async function seedWechatOwner(db, merchantId, { appId = 'wx1234567890abcdef', openId = `open-${merchantId}`, tokenDigest, expiresAtMs = NOW + DAY_MS }) {
  await db.query(
    `INSERT INTO card_app.wechat_identities(app_id,open_id,merchant_id) VALUES($1,$2,$3)
     ON CONFLICT(app_id,open_id) DO UPDATE SET merchant_id=EXCLUDED.merchant_id`,
    [appId, openId, merchantId],
  );
  await db.query(
    `INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at,revoked_at)
     VALUES($1,$2,$3,to_timestamp($4::double precision/1000.0),to_timestamp($5::double precision/1000.0),NULL)`,
    [tokenDigest, appId, openId, NOW - 1000, expiresAtMs],
  );
  return { kind: 'owner', appId, tokenDigest };
}

async function tableFingerprints(db) {
  const ledger = (await db.query(
    'SELECT version,name,schema_contract_version,application_table_count FROM card_meta.schema_migrations ORDER BY version',
  )).rows;
  const counts = (await db.query(`SELECT
    (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('card_app','card_admin') AND c.relkind='r') AS tables,
    (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('card_app','card_admin') OR n.nspname='public' AND p.proname ~ '^card_') AS functions,
    (SELECT count(*)::int FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('card_app','card_admin','storage')) AS policies,
    (SELECT count(*)::int FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('card_app','card_admin') AND NOT t.tgisinternal) AS triggers,
    (SELECT count(*)::int FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('card_app','card_admin')) AS indexes,
    (SELECT md5(string_agg(pg_get_functiondef(p.oid),'|' ORDER BY p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('card_app','card_admin') OR n.nspname='public' AND p.proname ~ '^card_') AS function_def_hash
  `)).rows[0];
  return { ledger, counts };
}

async function sqlSnapshot(db, tableList) {
  const result = {};
  for (const table of tableList) {
    const { rows } = await db.query(`SELECT md5(COALESCE(string_agg(t::text,'||' ORDER BY t::text),'')) AS hash, count(*)::int AS count FROM ${table} t`);
    result[table] = { hash: rows[0].hash, count: rows[0].count };
  }
  return result;
}

const BUSINESS_SNAPSHOT_TABLES = [
  'card_app.catalog_products', 'card_app.catalog_terms', 'card_app.merchant_media', 'card_app.mobile_featured_links',
  'card_app.card_templates', 'card_app.card_publications', 'card_app.shared_cards', 'card_app.card_visitors',
  'card_app.card_leads', 'card_app.notification_outbox', 'card_app.notification_settings', 'card_app.notification_attempts',
];

// ---------------------------------------------------------------------------
// 1. Migration chain, idempotency, guards, catalog/readiness contract, ACL
// ---------------------------------------------------------------------------
test('migration chain, idempotency, guards, catalog, readiness, ACL and privilege boundaries', async (t) => {
  for (const [file, hash] of LEGACY_MIGRATION_HASHES) {
    const content = await readFile(new URL(file, MIGRATION_DIR));
    assert.equal(sha256Hex(content), hash, `legacy migration changed: ${file}`);
  }

  const db = await createMobileDatabase(t);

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

  const readiness = await serviceQuery(db,
    'SELECT card_app.ui2_readiness($1::jsonb,$2::jsonb) AS value',
    [JSON.stringify(ctx(serviceActor())), '{}']);
  assert.deepEqual(readiness.rows[0].value, {
    ready: true,
    migrations: ledger.map(row => row.version),
    rpcCount: 90,
    tableCount: 33,
  });

  // Idempotent re-application leaves catalog and ledger byte-identical.
  const beforeReapply = await tableFingerprints(db);
  for (const file of MOBILE_MIGRATION_FILES) await db.exec(await readFile(new URL(file, MIGRATION_DIR), 'utf8'));
  const afterReapply = await tableFingerprints(db);
  assert.deepEqual(afterReapply, beforeReapply);

  // Catalog: new tables, exact columns/constraints.
  const expectedColumns = {
    merchant_mobile_credentials: [
      ['merchant_id', 'text', 'NO'], ['phone', 'text', 'NO'], ['password_verifier', 'text', 'NO'],
      ['credential_epoch', 'text', 'NO'], ['updated_at', 'timestamp with time zone', 'NO'],
    ],
    merchant_mobile_sessions: [
      ['token_digest', 'text', 'NO'], ['merchant_id', 'text', 'NO'], ['credential_epoch', 'text', 'NO'],
      ['created_at', 'timestamp with time zone', 'NO'], ['expires_at', 'timestamp with time zone', 'NO'],
      ['revoked_at', 'timestamp with time zone', 'YES'],
    ],
    mobile_featured_links: [
      ['merchant_id', 'text', 'NO'], ['product_id', 'text', 'NO'], ['item_id', 'text', 'NO'],
    ],
    visitor_showcase_settings: [
      ['id', 'integer', 'NO'], ['columns', 'jsonb', 'NO'], ['updated_at', 'timestamp with time zone', 'NO'],
    ],
  };
  for (const [table, expected] of Object.entries(expectedColumns)) {
    const cols = (await db.query(
      `SELECT column_name,data_type,is_nullable FROM information_schema.columns
       WHERE table_schema='card_app' AND table_name=$1 ORDER BY ordinal_position`, [table],
    )).rows.map(row => [row.column_name, row.data_type, row.is_nullable]);
    assert.deepEqual(cols, expected, `columns for ${table}`);
  }
  const sourceColumn = (await db.query(
    `SELECT is_nullable FROM information_schema.columns
     WHERE table_schema='card_app' AND table_name='merchant_ai_pipelines' AND column_name='source_video_media_id'`,
  )).rows[0];
  assert.equal(sourceColumn?.is_nullable, 'YES', 'pipeline image sources need nullable source_video_media_id');
  const poseColumns = (await db.query(
    `SELECT column_name,data_type,is_nullable FROM information_schema.columns
     WHERE table_schema='card_app' AND table_name='merchant_ai_pipelines'
       AND column_name IN ('pose_id','active_pose_id') ORDER BY column_name`,
  )).rows.map(row => [row.column_name, row.data_type, row.is_nullable]);
  assert.deepEqual(poseColumns, [['active_pose_id', 'text', 'YES'], ['pose_id', 'text', 'YES']]);
  const expectedConstraints = {
    merchant_mobile_credentials: [
      ['merchant_mobile_credentials_epoch_check', 'c', String.raw`CHECK ((credential_epoch ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text))`],
      ['merchant_mobile_credentials_merchant_id_fkey', 'f', 'FOREIGN KEY (merchant_id) REFERENCES card_app.merchants(id)'],
      ['merchant_mobile_credentials_phone_check', 'c', String.raw`CHECK ((phone ~ '^1[3-9][0-9]{9}$'::text))`],
      ['merchant_mobile_credentials_phone_key', 'u', 'UNIQUE (phone)'],
      ['merchant_mobile_credentials_pkey', 'p', 'PRIMARY KEY (merchant_id)'],
      ['merchant_mobile_credentials_verifier_check', 'c', String.raw`CHECK ((password_verifier ~ '^scrypt\$32768\$8\$3\$[A-Za-z0-9_-]{21}[AQgw]\$[A-Za-z0-9_-]{85}[AQgw]$'::text))`],
    ],
    merchant_mobile_sessions: [
      ['merchant_mobile_sessions_digest_check', 'c', String.raw`CHECK ((token_digest ~ '^[0-9a-f]{64}$'::text))`],
      ['merchant_mobile_sessions_epoch_check', 'c', String.raw`CHECK ((credential_epoch ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text))`],
      ['merchant_mobile_sessions_merchant_fk', 'f', 'FOREIGN KEY (merchant_id) REFERENCES card_app.merchants(id)'],
      ['merchant_mobile_sessions_pkey', 'p', 'PRIMARY KEY (token_digest)'],
      ['merchant_mobile_sessions_revoked_check', 'c', 'CHECK (((revoked_at IS NULL) OR (revoked_at >= created_at)))'],
      ['merchant_mobile_sessions_ttl_check', 'c', String.raw`CHECK ((expires_at = (created_at + '30 days'::interval)))`],
    ],
    mobile_featured_links: [
      ['mobile_featured_links_item_check', 'c', String.raw`CHECK ((item_id ~ '^[A-Za-z0-9_-]{1,128}$'::text))`],
      ['mobile_featured_links_merchant_item_unique', 'u', 'UNIQUE (merchant_id, item_id)'],
      ['mobile_featured_links_pkey', 'p', 'PRIMARY KEY (merchant_id, product_id)'],
      ['mobile_featured_links_product_fk', 'f', 'FOREIGN KEY (merchant_id, product_id) REFERENCES card_app.catalog_products(merchant_id, id)'],
    ],
    visitor_showcase_settings: [
      ['visitor_showcase_settings_columns_check', 'c', String.raw`CHECK (((jsonb_typeof(columns) = 'array'::text) AND (jsonb_array_length(columns) = 2) AND ((columns -> 0) ?& ARRAY['id'::text, 'name'::text]) AND ((((columns -> 0) - 'id'::text) - 'name'::text) = '{}'::jsonb) AND ((columns -> 1) ?& ARRAY['id'::text, 'name'::text]) AND ((((columns -> 1) - 'id'::text) - 'name'::text) = '{}'::jsonb) AND (((columns -> 0) ->> 'id'::text) = 'new'::text) AND (((columns -> 1) ->> 'id'::text) = 'hot'::text) AND (jsonb_typeof(((columns -> 0) -> 'name'::text)) = 'string'::text) AND (jsonb_typeof(((columns -> 1) -> 'name'::text)) = 'string'::text) AND ((char_length(((columns -> 0) ->> 'name'::text)) >= 1) AND (char_length(((columns -> 0) ->> 'name'::text)) <= 20)) AND ((char_length(((columns -> 1) ->> 'name'::text)) >= 1) AND (char_length(((columns -> 1) ->> 'name'::text)) <= 20))))`],
      ['visitor_showcase_settings_id_check', 'c', 'CHECK ((id = 1))'],
      ['visitor_showcase_settings_pkey', 'p', 'PRIMARY KEY (id)'],
    ],
  };
  for (const [table, expected] of Object.entries(expectedConstraints)) {
    const constraints = (await db.query(
      `SELECT conname,contype,pg_get_constraintdef(oid) AS def FROM pg_constraint
       WHERE conrelid=$1::regclass AND contype IN ('p','u','f','c') ORDER BY conname`, [`card_app.${table}`],
    )).rows.map(row => [row.conname, row.contype, row.def]);
    assert.deepEqual(constraints, expected, `constraints for ${table}`);
  }

  const indexes = (await db.query(
    `SELECT ct.relname AS table_name,ci.relname AS index_name
     FROM pg_index i JOIN pg_class ct ON ct.oid=i.indrelid JOIN pg_namespace nt ON nt.oid=ct.relnamespace
     JOIN pg_class ci ON ci.oid=i.indexrelid
     WHERE nt.nspname='card_app' AND ct.relname IN ('merchant_mobile_credentials','merchant_mobile_sessions','mobile_featured_links')
     ORDER BY ct.relname,ci.relname`,
  )).rows.map(row => [row.table_name, row.index_name]);
  assert.deepEqual(indexes, [
    ['merchant_mobile_credentials', 'merchant_mobile_credentials_phone_key'],
    ['merchant_mobile_credentials', 'merchant_mobile_credentials_pkey'],
    ['merchant_mobile_sessions', 'merchant_mobile_sessions_expiry_idx'],
    ['merchant_mobile_sessions', 'merchant_mobile_sessions_merchant_idx'],
    ['merchant_mobile_sessions', 'merchant_mobile_sessions_pkey'],
    ['mobile_featured_links', 'mobile_featured_links_merchant_item_unique'],
    ['mobile_featured_links', 'mobile_featured_links_pkey'],
  ]);

  const triggers = (await db.query(
    `SELECT ct.relname AS table_name,t.tgname,t.tgtype,p.proname,pg_get_triggerdef(t.oid) AS def
     FROM pg_trigger t JOIN pg_class ct ON ct.oid=t.tgrelid JOIN pg_namespace nt ON nt.oid=ct.relnamespace
     JOIN pg_proc p ON p.oid=t.tgfoid
     WHERE nt.nspname='card_app' AND NOT t.tgisinternal
       AND t.tgname IN ('mobile_merchant_status_revoke','mobile_featured_product_update',
         'mobile_featured_product_delete','mobile_featured_home_cleanup')
     ORDER BY t.tgname`,
  )).rows;
  assert.deepEqual(triggers.map(row => [row.table_name, row.tgname, row.proname, row.tgtype, row.def]), [
    ['merchants', 'mobile_featured_home_cleanup', 'mobile_v1_home_featured_cleanup', 17,
      'CREATE TRIGGER mobile_featured_home_cleanup AFTER UPDATE OF profile ON card_app.merchants FOR EACH ROW EXECUTE FUNCTION card_app.mobile_v1_home_featured_cleanup()'],
    ['catalog_products', 'mobile_featured_product_delete', 'mobile_v1_product_featured_sync', 9,
      'CREATE TRIGGER mobile_featured_product_delete AFTER DELETE ON card_app.catalog_products FOR EACH ROW EXECUTE FUNCTION card_app.mobile_v1_product_featured_sync()'],
    ['catalog_products', 'mobile_featured_product_update', 'mobile_v1_product_featured_sync', 17,
      'CREATE TRIGGER mobile_featured_product_update AFTER UPDATE OF name, description, archived, deleted_at, media_ids ON card_app.catalog_products FOR EACH ROW EXECUTE FUNCTION card_app.mobile_v1_product_featured_sync()'],
    ['merchants', 'mobile_merchant_status_revoke', 'mobile_v1_merchant_status', 17,
      'CREATE TRIGGER mobile_merchant_status_revoke AFTER UPDATE OF enabled, expire_at ON card_app.merchants FOR EACH ROW EXECUTE FUNCTION card_app.mobile_v1_merchant_status()'],
  ]);

  // 31 tables with RLS enabled.
  const rls = (await db.query(
    `SELECT count(*)::int AS total,bool_and(c.relrowsecurity) AS all_enabled FROM pg_class c
     JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname IN ('card_app','card_admin') AND c.relkind='r'`,
  )).rows[0];
  assert.deepEqual(rls, { total: 33, all_enabled: true });

  // All application functions are invoker-only, explicit search_path, service-only ACL.
  const functionViolations = (await db.query(
    `SELECT count(*)::int AS bad FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE (n.nspname IN ('card_app','card_admin') OR n.nspname='public' AND p.proname ~ '^card_') AND
      (p.prosecdef OR NOT (p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']) OR
       EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
         WHERE a.grantee<>p.proowner AND (a.grantee=0 OR pg_get_userbyid(a.grantee)<>'service_role'
           OR a.privilege_type<>'EXECUTE' OR a.is_grantable)) OR
       NOT EXISTS(SELECT 1 FROM aclexplode(p.proacl) a
         WHERE pg_get_userbyid(a.grantee)='service_role' AND a.privilege_type='EXECUTE' AND NOT a.is_grantable))`,
  )).rows[0].bad;
  assert.equal(functionViolations, 0);

  const newPublicSignatures = (await db.query(
    `SELECT p.proname,p.provolatile::text AS volatility,to_jsonb(p.proconfig) AS config,
       pg_get_function_identity_arguments(p.oid) AS args,NOT p.prosecdef AS invoker
     FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public' AND p.proname IN ('card_mobile_v1_auth','card_mobile_v1_read','card_mobile_v1_command')
     ORDER BY p.proname`,
  )).rows;
  assert.deepEqual(newPublicSignatures, [
    { proname: 'card_mobile_v1_auth', volatility: 'v', config: ['search_path=pg_catalog, pg_temp', 'statement_timeout=35s', 'lock_timeout=30s'], args: 'p_context jsonb, p_args jsonb, p_request jsonb', invoker: true },
    { proname: 'card_mobile_v1_command', volatility: 'v', config: ['search_path=pg_catalog, pg_temp', 'statement_timeout=35s', 'lock_timeout=30s'], args: 'p_context jsonb, p_args jsonb, p_request jsonb', invoker: true },
    { proname: 'card_mobile_v1_read', volatility: 's', config: ['search_path=pg_catalog, pg_temp', 'statement_timeout=12s'], args: 'p_context jsonb, p_args jsonb', invoker: true },
  ]);

  const newPrivateNames = [
    'mobile_v1_authorize', 'mobile_v1_complete', 'mobile_v1_featured_apply_home', 'mobile_v1_home',
    'mobile_v1_home_featured_cleanup', 'mobile_v1_iso', 'mobile_v1_merchant', 'mobile_v1_merchant_status',
    'mobile_v1_phone', 'mobile_v1_product', 'mobile_v1_product_featured_sync', 'mobile_v1_raise_error',
    'mobile_v1_reject_legacy', 'mobile_v1_session', 'mobile_v1_set_featured', 'mobile_v1_shape',
    'mobile_v1_summary', 'mobile_v1_utf16_prefix', 'ui5_category_delete', 'ui5_category_save', 'ui5_content_apply',
  ];
  const replacedPrivateNames = [
    'identity_v1_context', 'identity_v1_owner', 'content_v1_owner', 'cards_v1_owner', 'ui2_authorize',
    'ui2_content_command', 'media_v1_owner', 'media_v2_principal',
  ];
  const privateRows = (await db.query(
    `SELECT p.proname,p.provolatile::text AS volatility,to_jsonb(p.proconfig) AS config,NOT p.prosecdef AS invoker
     FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='card_app' AND p.proname = ANY($1::text[]) ORDER BY p.proname`,
    [newPrivateNames.concat(replacedPrivateNames)],
  )).rows;
  assert.equal(privateRows.length, newPrivateNames.length + replacedPrivateNames.length);
  assert.ok(privateRows.every(row => row.invoker === true));
  assert.ok(privateRows.every(row => row.config.includes('search_path=pg_catalog, pg_temp')));
  const byName = new Map(privateRows.map(row => [row.proname, row]));
  const utf16Prefix = byName.get('mobile_v1_utf16_prefix');
  assert.ok(utf16Prefix, 'mobile_v1_utf16_prefix metadata missing');
  assert.equal(utf16Prefix.volatility, 'i');
  const ui2Authorize = byName.get('ui2_authorize');
  assert.ok(ui2Authorize, 'ui2_authorize metadata missing');
  assert.equal(ui2Authorize.volatility, 'v');
  const ui2ContentCommand = byName.get('ui2_content_command');
  assert.ok(ui2ContentCommand, 'ui2_content_command metadata missing');
  assert.equal(ui2ContentCommand.volatility, 'v');

  // New table ACL and policies.
  for (const table of ['merchant_mobile_credentials', 'merchant_mobile_sessions', 'mobile_featured_links']) {
    const acl = (await db.query(
      `SELECT
        has_table_privilege('service_role',$1::regclass,'SELECT') AS s_select,
        has_table_privilege('service_role',$1::regclass,'INSERT') AS s_insert,
        has_table_privilege('service_role',$1::regclass,'UPDATE') AS s_update,
        has_table_privilege('service_role',$1::regclass,'DELETE') AS s_delete,
        has_table_privilege('anon',$1::regclass,'SELECT') AS a_select,
        has_table_privilege('anon',$1::regclass,'INSERT') AS a_insert,
        has_table_privilege('anon',$1::regclass,'UPDATE') AS a_update,
        has_table_privilege('anon',$1::regclass,'DELETE') AS a_delete,
        has_table_privilege('authenticated',$1::regclass,'SELECT') AS au_select,
        has_table_privilege('authenticated',$1::regclass,'INSERT') AS au_insert,
        has_table_privilege('authenticated',$1::regclass,'UPDATE') AS au_update,
        has_table_privilege('authenticated',$1::regclass,'DELETE') AS au_delete`,
      [`card_app.${table}`],
    )).rows[0];
    assert.deepEqual(acl, {
      s_select: true, s_insert: true, s_update: true, s_delete: true,
      a_select: false, a_insert: false, a_update: false, a_delete: false,
      au_select: false, au_insert: false, au_update: false, au_delete: false,
    }, table);
    const policies = (await db.query(
      `SELECT p.polname,p.polpermissive,p.polcmd,
         pg_get_expr(p.polqual,p.polrelid) AS qual,pg_get_expr(p.polwithcheck,p.polrelid) AS with_check,
         ARRAY(SELECT r.rolname FROM pg_roles r WHERE r.oid=ANY(p.polroles) ORDER BY r.rolname) AS roles
       FROM pg_policy p WHERE p.polrelid=$1::regclass ORDER BY p.polname`, [`card_app.${table}`],
    )).rows;
    assert.deepEqual(policies, [{
      polname: `${table}_service`, polpermissive: true, polcmd: '*', qual: 'true', with_check: 'true', roles: ['service_role'],
    }]);
  }

  // anon/authenticated cannot query or mutate new tables directly.
  const deniedTableStatements = [
    ['merchant_mobile_credentials', 'SELECT 1 FROM card_app.merchant_mobile_credentials LIMIT 0'],
    ['merchant_mobile_credentials', `INSERT INTO card_app.merchant_mobile_credentials(merchant_id,phone,password_verifier,credential_epoch,updated_at) VALUES('x','13800138000',${"'"}${verifier('a')}${"'"},'${epoch()}',now())`],
    ['merchant_mobile_credentials', 'UPDATE card_app.merchant_mobile_credentials SET phone=phone WHERE false'],
    ['merchant_mobile_credentials', 'DELETE FROM card_app.merchant_mobile_credentials WHERE false'],
    ['merchant_mobile_sessions', 'SELECT 1 FROM card_app.merchant_mobile_sessions LIMIT 0'],
    ['merchant_mobile_sessions', `INSERT INTO card_app.merchant_mobile_sessions(token_digest,merchant_id,credential_epoch,created_at,expires_at) VALUES('${'1'.repeat(64)}','x','${epoch()}',now(),now()+interval '30 days')`],
    ['merchant_mobile_sessions', 'UPDATE card_app.merchant_mobile_sessions SET revoked_at=revoked_at WHERE false'],
    ['merchant_mobile_sessions', 'DELETE FROM card_app.merchant_mobile_sessions WHERE false'],
    ['mobile_featured_links', 'SELECT 1 FROM card_app.mobile_featured_links LIMIT 0'],
    ['mobile_featured_links', `INSERT INTO card_app.mobile_featured_links(merchant_id,product_id,item_id) VALUES('x','x','x')`],
    ['mobile_featured_links', 'UPDATE card_app.mobile_featured_links SET item_id=item_id WHERE false'],
    ['mobile_featured_links', 'DELETE FROM card_app.mobile_featured_links WHERE false'],
  ];
  for (const role of ['anon', 'authenticated']) {
    for (const [, statement] of deniedTableStatements) {
      await expectSqlError(db.transaction(async tx => {
        await tx.exec(`SET LOCAL ROLE ${role}`);
        await tx.query(statement);
      }), { code: '42501' });
    }
  }

  // anon/authenticated cannot execute the 3 new public RPCs.
  const rpcCalls = [
    ['card_mobile_v1_auth', "SELECT public.card_mobile_v1_auth('{}'::jsonb,'{}'::jsonb,'null'::jsonb)"],
    ['card_mobile_v1_read', "SELECT public.card_mobile_v1_read('{}'::jsonb,'{}'::jsonb)"],
    ['card_mobile_v1_command', "SELECT public.card_mobile_v1_command('{}'::jsonb,'{}'::jsonb,'{}'::jsonb)"],
  ];
  for (const role of ['anon', 'authenticated']) {
    for (const [, statement] of rpcCalls) {
      await expectSqlError(db.transaction(async tx => {
        await tx.exec(`SET LOCAL ROLE ${role}`);
        await tx.query(statement);
      }), { code: '42501' });
    }
  }

  // service_role without matching claim is rejected by assert_service_role.
  for (const [name, call] of [
    ['card_mobile_v1_auth', () => callAuth(db, ctx(serviceActor()), { operation: 'session.get', input: {} }, JSON_NULL)],
    ['card_mobile_v1_read', () => callRead(db, ctx(serviceActor()), { operation: 'home.get', input: {} })],
    ['card_mobile_v1_command', () => commandMobile(db, hex(9), 'products.save', { productId: null, id: 'x', product: {} })],
  ]) {
    let caught;
    try {
      await db.transaction(async tx => {
        await tx.exec('SET LOCAL ROLE service_role');
        await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", ['anon']);
        const params = name === 'card_mobile_v1_read'
          ? [JSON.stringify(ctx(serviceActor())), JSON.stringify({ operation: 'home.get', input: {} })]
          : name === 'card_mobile_v1_auth'
            ? [JSON.stringify(ctx(serviceActor())), JSON.stringify({ operation: 'session.get', input: {} }), 'null']
            : [JSON.stringify(ctx(serviceActor())), JSON.stringify({ operation: 'products.save', input: {} }), '{}'];
        await tx.query(name === 'card_mobile_v1_read'
          ? `SELECT public.${name}($1::jsonb,$2::jsonb)`
          : `SELECT public.${name}($1::jsonb,$2::jsonb,$3::jsonb)`, params);
      });
    } catch (error) {
      caught = error;
    }
    assert.ok(caught, name);
    assert.equal(caught.code, '42501');
    assert.match(String(caught.message), /CARD_ROLE_REQUIRED/);
  }

  // Guards: empty database and out-of-order partial chains.
  for (const [file, guard] of [
    [MOBILE_MIGRATION_FILES[0], 'CARD_MOBILE_IDENTITY_GUARD'],
    [MOBILE_MIGRATION_FILES[1], 'CARD_MOBILE_CONTENT_GUARD'],
    [MOBILE_MIGRATION_FILES[2], 'CARD_MOBILE_RUNTIME_GUARD'],
    [MOBILE_MIGRATION_FILES[3], 'CARD_VISITOR_H5_GUARD'],
    [MOBILE_MIGRATION_FILES[4], 'CARD_VISITOR_SHOWCASE_GUARD'],
    [MOBILE_MIGRATION_FILES[5], 'CARD_VISITOR_MERCHANT_COLUMNS_GUARD'],
    [MOBILE_MIGRATION_FILES[6], 'CARD_MOBILE_VIDEO_GUARD'],
    [MOBILE_MIGRATION_FILES[7], 'CARD_MEDIA_LIMIT_MAP_GUARD'],
    [MOBILE_MIGRATION_FILES[8], 'CARD_MOBILE_AI_QUOTA_GUARD'],
    [MOBILE_MIGRATION_FILES[9], 'CARD_MERCHANT_RENAME_GUARD'],
    [MOBILE_MIGRATION_FILES[10], 'CARD_MOBILE_AI_PIPELINE_GUARD'],
    [MOBILE_MIGRATION_FILES[11], 'CARD_MOBILE_AI_PIPELINE_CONCURRENCY_GUARD'],
    [MOBILE_MIGRATION_FILES[12], 'CARD_MOBILE_AI_PIPELINE_IMAGE_SOURCE_GUARD'],
    [MOBILE_MIGRATION_FILES[13], 'CARD_MOBILE_AI_PIPELINE_POSE_GUARD'],
  ]) {
    const empty = await openRawDatabase();
    try {
      await expectSqlError(empty.exec(await readFile(new URL(file, MIGRATION_DIR), 'utf8')), { message: guard });
    } finally {
      await empty.close();
    }
  }
  for (const [file, guard] of [
    [MOBILE_MIGRATION_FILES[1], 'CARD_MOBILE_CONTENT_GUARD'],
    [MOBILE_MIGRATION_FILES[2], 'CARD_MOBILE_RUNTIME_GUARD'],
    [MOBILE_MIGRATION_FILES[3], 'CARD_VISITOR_H5_GUARD'],
    [MOBILE_MIGRATION_FILES[4], 'CARD_VISITOR_SHOWCASE_GUARD'],
    [MOBILE_MIGRATION_FILES[5], 'CARD_VISITOR_MERCHANT_COLUMNS_GUARD'],
    [MOBILE_MIGRATION_FILES[6], 'CARD_MOBILE_VIDEO_GUARD'],
    [MOBILE_MIGRATION_FILES[7], 'CARD_MEDIA_LIMIT_MAP_GUARD'],
    [MOBILE_MIGRATION_FILES[8], 'CARD_MOBILE_AI_QUOTA_GUARD'],
    [MOBILE_MIGRATION_FILES[9], 'CARD_MERCHANT_RENAME_GUARD'],
    [MOBILE_MIGRATION_FILES[10], 'CARD_MOBILE_AI_PIPELINE_GUARD'],
    [MOBILE_MIGRATION_FILES[11], 'CARD_MOBILE_AI_PIPELINE_CONCURRENCY_GUARD'],
    [MOBILE_MIGRATION_FILES[12], 'CARD_MOBILE_AI_PIPELINE_IMAGE_SOURCE_GUARD'],
    [MOBILE_MIGRATION_FILES[13], 'CARD_MOBILE_AI_PIPELINE_POSE_GUARD'],
  ]) {
    const legacyOnly = await createUi3Database({ includeUi4: true });
    try {
      await expectSqlError(legacyOnly.exec(await readFile(new URL(file, MIGRATION_DIR), 'utf8')), { message: guard });
    } finally {
      await legacyOnly.close();
    }
  }
});

// ---------------------------------------------------------------------------
// 2. auth RPC shell, credentials summary/set, reset, journal
// ---------------------------------------------------------------------------
test('auth RPC shell, credentials summary/set, reset and journal semantics', async (t) => {
  const db = await createMobileDatabase(t);
  const admin = adminActor();
  await seedAdmin(db, admin);
  const featuredItems = Array.from({ length: 30 }, (_, index) => ({
    id: `manual-${index + 1}`, title: `人工${index + 1}`, description: '', mediaIds: [],
  }));
  await insertMerchant(db, {
    id: 'merchant-a', name: '商家A',
    profile: { name: '商家A', home: { modules: { featured: { enabled: true, items: featuredItems } } } },
  });
  await insertMerchant(db, { id: 'merchant-b', name: '商家B', profile: { name: '商家B' } });
  await insertTerm(db, { merchantId: 'merchant-a', kind: 'category', id: 'cat-a', name: '分类A' });
  await insertMedia(db, { id: 'img-a', merchantId: 'merchant-a' });
  await insertProduct(db, {
    id: 'p-arch', merchantId: 'merchant-a', name: '归档原名', description: '', categoryId: 'cat-a',
    mediaIds: ['img-a'], archived: true,
  });

  // New error tuple format for representative codes.
  await expectCardError(
    callAuth(db, ctx(admin), { operation: 'unknown.op', input: {} }, JSON_NULL),
    400, 'mobile_rpc_invalid',
  );
  await expectCardError(
    callAuth(db, ctx(admin), { operation: 'credentials.summary', input: { merchantId: 'merchant-a', extra: 1 } }, JSON_NULL),
    400, 'invalid_mobile_input',
  );
  await expectCardError(
    callRead(db, ctx(mobileActor(hex(7)), NOW), { operation: 'home.get', input: {} }),
    401, 'mobile_session_required',
  );
  const unknownLoginArgs = loginCommitArgs({
    phone: '13800138000', expectedEpoch: epoch(), expectedVerifierDigest: hex(5), tokenDigest: hex(6),
  });
  await expectCardError(
    callAuth(db, ctx(publicActor(), NOW), unknownLoginArgs,
      { mode: 'value', value: envelope('card_mobile_v1_auth', unknownLoginArgs, publicActor(), NOW) }),
    401, 'mobile_login_failed',
  );

  // p_args shell validation.
  for (const badArgs of [
    null, [], 'bad', {}, { operation: 'session.get' }, { operation: 'session.get', input: [] },
    { operation: 1, input: {} }, { operation: 'session.get', input: {}, extra: true },
    { operation: 'not.real', input: {} },
  ]) {
    await expectCardError(callAuth(db, ctx(admin), badArgs, JSON_NULL), 400, 'mobile_rpc_invalid');
  }

  // Read operations accept omitted / SQL NULL / JSONB null only.
  const summaryInput = { merchantId: 'merchant-a' };
  const expectedUnconfigured = {
    schemaVersion: 1, operation: 'credentials.summary',
    value: { configured: false, phone: '', updatedAt: null },
  };
  assert.deepEqual(
    await callAuth(db, ctx(admin), { operation: 'credentials.summary', input: summaryInput }, OMIT),
    expectedUnconfigured,
  );
  assert.deepEqual(
    await callAuth(db, ctx(admin), { operation: 'credentials.summary', input: summaryInput }, SQL_NULL),
    expectedUnconfigured,
  );
  assert.deepEqual(
    await callAuth(db, ctx(admin), { operation: 'credentials.summary', input: summaryInput }, JSON_NULL),
    expectedUnconfigured,
  );
  for (const badRequest of [
    { mode: 'value', value: {} },
    { mode: 'value', value: [] },
    { mode: 'value', value: 'text' },
    { mode: 'value', value: 5 },
  ]) {
    await expectCardError(
      callAuth(db, ctx(admin), { operation: 'credentials.summary', input: summaryInput }, badRequest),
      400, 'mobile_rpc_invalid',
    );
  }

  // Write operations require a strict envelope.
  const setArgsBase = { operation: 'credentials.set', input: { merchantId: 'merchant-a', phone: '13800138000', verifier: verifier('a'), epoch: epoch() } };
  for (const badRequest of [JSON_NULL, SQL_NULL, { mode: 'value', value: [] }]) {
    await expectCardError(
      callAuth(db, ctx(admin), setArgsBase, badRequest),
      400, 'mobile_rpc_invalid',
    );
  }
  const validSetReq = envelope('card_mobile_v1_auth', setArgsBase, admin, NOW);
  await expectCardError(
    callAuth(db, ctx(admin), setArgsBase, { mode: 'value', value: { requestId: validSetReq.requestId, issuedAtMs: NOW } }),
    400, 'business_rpc_invalid',
  );
  const badCanonicalText = validSetReq.canonicalText.replace('credentials.set', 'credentials.other');
  await expectCardError(
    callAuth(db, ctx(admin), setArgsBase, {
      mode: 'value', value: { ...validSetReq, canonicalText: badCanonicalText, requestHash: sha256Hex(badCanonicalText) },
    }),
    400, 'business_rpc_invalid',
  );
  await expectCardError(
    callAuth(db, ctx(admin), setArgsBase, { mode: 'value', value: { ...validSetReq, requestHash: 'f'.repeat(64) } }),
    400, 'business_rpc_invalid',
  );

  // credentials.summary: admin session checks, actor restrictions, input checks.
  for (const actor of [
    publicActor(),
    { kind: 'owner', appId: 'wx1234567890abcdef', tokenDigest: hex(2) },
    mobileActor(hex(2)),
  ]) {
    await expectCardError(
      callAuth(db, ctx(actor), { operation: 'credentials.summary', input: summaryInput }, JSON_NULL),
      401, 'admin_session_required',
    );
  }
  for (const badActor of [
    { kind: 'admin', tokenDigest: hex(8), epoch: admin.epoch },
    { kind: 'admin', tokenDigest: admin.tokenDigest, epoch: randomBytes(32).toString('base64url') },
  ]) {
    await expectCardError(
      callAuth(db, ctx(badActor), { operation: 'credentials.summary', input: summaryInput }, JSON_NULL),
      401, 'admin_session_required',
    );
  }
  await expectCardError(
    callAuth(db, ctx({ ...admin, merchantId: 'merchant-a' }),
      { operation: 'credentials.summary', input: summaryInput }, JSON_NULL),
    400, 'identity_rpc_invalid',
  );
  await expectCardError(
    callAuth(db, ctx(admin, NOW + 2 * DAY_MS), { operation: 'credentials.summary', input: summaryInput }, JSON_NULL),
    401, 'admin_session_required',
  );
  await expectCardError(
    callAuth(db, ctx(admin), { operation: 'credentials.summary', input: {} }, JSON_NULL),
    400, 'invalid_mobile_input',
  );
  await expectCardError(
    callAuth(db, ctx(admin), { operation: 'credentials.summary', input: { merchantId: '' } }, JSON_NULL),
    400, 'invalid_input', 'merchant_id_required',
  );
  await expectCardError(
    callAuth(db, ctx(admin), { operation: 'credentials.summary', input: { merchantId: 'merchant-z' } }, JSON_NULL),
    404, 'merchant_not_found',
  );

  // credentials.set: admin only and strict inputs.
  const validInput = { merchantId: 'merchant-a', phone: '13800138000', verifier: verifier('a'), epoch: epoch() };
  for (const actor of [
    publicActor(),
    { kind: 'owner', appId: 'wx1234567890abcdef', tokenDigest: hex(3) },
    mobileActor(hex(3)),
  ]) {
    const args = { operation: 'credentials.set', input: validInput };
    const req = envelope('card_mobile_v1_auth', args, actor, NOW);
    await expectCardError(callAuth(db, ctx(actor), args, { mode: 'value', value: req }), 401, 'admin_session_required');
  }
  for (const [input, status, code, messageKey] of [
    [{ ...validInput, extra: true }, 400, 'invalid_mobile_input', 'default'],
    [{ merchantId: 'merchant-a', phone: '13800138000', verifier: verifier('a') }, 400, 'invalid_mobile_input', 'default'],
    [{ ...validInput, phone: '12345' }, 400, 'invalid_mobile_input', 'default'],
    [{ ...validInput, phone: 13800138000 }, 400, 'invalid_mobile_input', 'default'],
    [{ ...validInput, verifier: 'plain' }, 400, 'invalid_mobile_input', 'default'],
    [{ ...validInput, epoch: 'not-a-uuid' }, 400, 'invalid_mobile_input', 'default'],
    [{ ...validInput, merchantId: '' }, 400, 'invalid_input', 'merchant_id_required'],
    [{ ...validInput, merchantId: 'merchant-z' }, 404, 'merchant_not_found', 'default'],
  ]) {
    await expectCardError(
      authWrite(db, admin, 'credentials.set', input, NOW).then(result => result.response),
      status, code, messageKey,
    );
  }
  assert.equal((await db.query('SELECT count(*)::int AS c FROM card_app.merchant_mobile_credentials')).rows[0].c, 0);
  assert.equal((await db.query("SELECT count(*)::int AS c FROM card_app.operation_requests WHERE scope LIKE 'business:mobile:credentials:%'")).rows[0].c, 0);

  // Successful set: trims phone, stores verifier verbatim, updates epoch and time.
  const VA = verifier('a');
  const EA = epoch();
  const firstSet = await setCredentials(db, admin, {
    merchantId: 'merchant-a', phone: ' 13800138000 ', verifierText: VA, epochText: EA, nowMs: NOW,
  });
  assert.deepEqual(firstSet.response, {
    schemaVersion: 1, operation: 'credentials.set',
    value: { configured: true, phone: '13800138000', updatedAt: iso(NOW) },
  });
  const credA1 = (await db.query(
    "SELECT phone,password_verifier,credential_epoch,updated_at FROM card_app.merchant_mobile_credentials WHERE merchant_id='merchant-a'",
  )).rows[0];
  assert.equal(credA1.phone, '13800138000');
  assert.equal(credA1.password_verifier, VA);
  assert.equal(credA1.credential_epoch, EA);
  assert.equal(credA1.updated_at.getTime(), NOW);

  const VB = verifier('b');
  const EB = epoch();
  const setB = await setCredentials(db, admin, {
    merchantId: 'merchant-b', phone: '13900139000', verifierText: VB, epochText: EB, nowMs: NOW,
  });
  assert.equal(setB.response.value.phone, '13900139000');

  // Cross-tenant phone conflict rolls back completely.
  const conflict = await expectCardError(
    authWrite(db, admin, 'credentials.set', {
      merchantId: 'merchant-a', phone: '13900139000', verifier: verifier('c'), epoch: epoch(),
    }, NOW + 100).then(result => result.response),
    409, 'mobile_phone_in_use',
  );
  assert.ok(conflict);
  const credAAfterConflict = (await db.query(
    "SELECT phone,password_verifier,credential_epoch,updated_at FROM card_app.merchant_mobile_credentials WHERE merchant_id='merchant-a'",
  )).rows[0];
  assert.equal(credAAfterConflict.phone, '13800138000');
  assert.equal(credAAfterConflict.password_verifier, VA);
  assert.equal(credAAfterConflict.credential_epoch, EA);
  const credBAfterConflict = (await db.query(
    "SELECT phone,password_verifier,credential_epoch FROM card_app.merchant_mobile_credentials WHERE merchant_id='merchant-b'",
  )).rows[0];
  assert.deepEqual(credBAfterConflict, { phone: '13900139000', password_verifier: VB, credential_epoch: EB });

  // Same merchant, same phone update is allowed.
  const VA2 = verifier('d');
  const EA2 = epoch();
  const updateA = await setCredentials(db, admin, {
    merchantId: 'merchant-a', phone: ' 13800138000 ', verifierText: VA2, epochText: EA2, nowMs: NOW + 1000,
  });
  assert.equal(updateA.response.value.phone, '13800138000');
  assert.equal(updateA.response.value.updatedAt, iso(NOW + 1000));
  const credA2 = (await db.query(
    "SELECT phone,password_verifier,credential_epoch,updated_at FROM card_app.merchant_mobile_credentials WHERE merchant_id='merchant-a'",
  )).rows[0];
  assert.equal(credA2.password_verifier, VA2);
  assert.equal(credA2.credential_epoch, EA2);
  assert.equal(credA2.updated_at.getTime(), NOW + 1000);
  assert.deepEqual((await db.query(
    "SELECT phone,password_verifier,credential_epoch FROM card_app.merchant_mobile_credentials WHERE merchant_id='merchant-b'",
  )).rows[0], { phone: '13900139000', password_verifier: VB, credential_epoch: EB });

  // Two A sessions and one B session, then reset A credentials.
  const loginAt = NOW + 5000;
  const TA1 = hex(11);
  const TA2 = hex(12);
  const TB1 = hex(13);
  await commitLogin(db, {
    phone: '13800138000', epochText: EA2, verifierText: VA2, tokenDigest: TA1, issuedAtMs: loginAt, nowMs: loginAt,
  });
  await commitLogin(db, {
    phone: '13800138000', epochText: EA2, verifierText: VA2, tokenDigest: TA2, issuedAtMs: loginAt, nowMs: loginAt,
  });
  await commitLogin(db, {
    phone: '13900139000', epochText: EB, verifierText: VB, tokenDigest: TB1, issuedAtMs: loginAt, nowMs: loginAt,
  });
  const sessionsBeforeReset = (await db.query(
    "SELECT merchant_id,token_digest,credential_epoch,revoked_at FROM card_app.merchant_mobile_sessions ORDER BY token_digest",
  )).rows;
  assert.equal(sessionsBeforeReset.filter(row => row.merchant_id === 'merchant-a').length, 2);
  assert.ok(sessionsBeforeReset.every(row => row.revoked_at === null));

  const VA3 = verifier('e');
  const EA3 = epoch();
  const resetNow = NOW + 10_000;
  const resetReqId = randomUUID();
  const resetSet = await setCredentials(db, admin, {
    merchantId: 'merchant-a', phone: '13800138002', verifierText: VA3, epochText: EA3, nowMs: resetNow, requestId: resetReqId,
  });
  assert.deepEqual(resetSet.response.value, {
    configured: true, phone: '13800138002', updatedAt: iso(resetNow),
  });
  const sessionsAfterReset = (await db.query(
    "SELECT merchant_id,token_digest,credential_epoch,revoked_at,updated_at_ping FROM (SELECT *, NULL::timestamptz AS updated_at_ping FROM card_app.merchant_mobile_sessions) s ORDER BY token_digest",
  )).rows;
  const sessionMap = new Map(sessionsAfterReset.map(row => [row.token_digest, row]));
  for (const token of [TA1, TA2]) {
    const row = sessionMap.get(token);
    assert.equal(row.credential_epoch, EA2);
    assert.ok(row.revoked_at instanceof Date, 'A session revoked on reset');
  }
  assert.equal(sessionMap.get(TB1).credential_epoch, EB);
  assert.equal(sessionMap.get(TB1).revoked_at, null);

  const checkNow = NOW + 11_000;
  assert.equal((await sessionGet(db, TA1, { nowMs: checkNow })).value, null);
  assert.equal((await sessionGet(db, TA2, { nowMs: checkNow })).value, null);
  const sessionB = (await sessionGet(db, TB1, { nowMs: checkNow })).value;
  assert.equal(sessionB.merchant.id, 'merchant-b');
  assert.equal(sessionB.expiresAt, iso(loginAt + SESSION_TTL_MS));
  await expectCardError(
    callRead(db, ctx(mobileActor(TA1), checkNow), { operation: 'home.get', input: {} }),
    401, 'mobile_session_required',
  );
  const versionBefore = (await db.query("SELECT data_version FROM card_app.merchants WHERE id='merchant-a'")).rows[0].data_version;
  await expectCommandError(db, TA1, 'categories.save', { categoryId: null, id: 'cat-blocked', name: '阻塞' },
    401, 'mobile_session_required', 'default', { nowMs: checkNow });
  assert.equal((await db.query("SELECT count(*)::int AS c FROM card_app.catalog_terms WHERE merchant_id='merchant-a' AND id='cat-blocked'")).rows[0].c, 0);
  assert.equal((await db.query("SELECT data_version FROM card_app.merchants WHERE id='merchant-a'")).rows[0].data_version, versionBefore);

  // Replay the reset credentials.set request: same summary, no second mutation.
  const revokedSnapshot = (await db.query(
    "SELECT token_digest,revoked_at FROM card_app.merchant_mobile_sessions WHERE merchant_id='merchant-a' ORDER BY token_digest",
  )).rows.map(row => [row.token_digest, row.revoked_at?.getTime() ?? null]);
  const resetReplay = await callAuth(db, ctx(admin, NOW + 15_000), resetSet.args, { mode: 'value', value: resetSet.req });
  assert.deepEqual(resetReplay, resetSet.response);
  const credAfterReplay = (await db.query(
    "SELECT phone,password_verifier,credential_epoch,updated_at FROM card_app.merchant_mobile_credentials WHERE merchant_id='merchant-a'",
  )).rows[0];
  assert.equal(credAfterReplay.phone, '13800138002');
  assert.equal(credAfterReplay.password_verifier, VA3);
  assert.equal(credAfterReplay.credential_epoch, EA3);
  assert.equal(credAfterReplay.updated_at.getTime(), resetNow);
  assert.deepEqual((await db.query(
    "SELECT token_digest,revoked_at FROM card_app.merchant_mobile_sessions WHERE merchant_id='merchant-a' ORDER BY token_digest",
  )).rows.map(row => [row.token_digest, row.revoked_at?.getTime() ?? null]), revokedSnapshot);

  // Change credentials again, then replay the old request -> idempotency_conflict.
  const VA4 = verifier('f');
  const EA4 = epoch();
  await setCredentials(db, admin, {
    merchantId: 'merchant-a', phone: '13800138003', verifierText: VA4, epochText: EA4, nowMs: NOW + 20_000,
  });
  await expectCardError(
    callAuth(db, ctx(admin, NOW + 25_000), resetSet.args, { mode: 'value', value: resetSet.req }),
    409, 'idempotency_conflict',
  );
  const credAfterConflictReplay = (await db.query(
    "SELECT phone,password_verifier,credential_epoch FROM card_app.merchant_mobile_credentials WHERE merchant_id='merchant-a'",
  )).rows[0];
  assert.deepEqual(credAfterConflictReplay, { phone: '13800138003', password_verifier: VA4, credential_epoch: EA4 });

  // Journal hygiene: only allowed summaries, no verifier/token material, no prepare rows.
  const authJournal = (await db.query(
    `SELECT scope,result FROM card_app.operation_requests WHERE operation='card_mobile_v1_auth' ORDER BY scope,request_id`,
  )).rows;
  assert.ok(authJournal.length >= 4);
  for (const row of authJournal) {
    assert.ok(!('verifier' in row.result), 'journal must not expose verifier');
    assert.ok(!('token' in row.result), 'journal must not expose token');
    const text = JSON.stringify(row.result);
    assert.ok(!text.includes('scrypt$'), 'journal must not store verifier');
    for (const secret of [VA, VA2, VA3, VA4, VB, TA1, TA2, TB1]) assert.ok(!text.includes(secret), 'journal secret leak');
    if (row.scope.startsWith('business:mobile:credentials:')) {
      assert.deepEqual(Object.keys(row.result).sort(), ['configured', 'phone', 'updatedAt']);
    }
    if (row.scope.startsWith('business:mobile:login:')) {
      assert.deepEqual(Object.keys(row.result).sort(), ['expiresAt', 'merchant']);
    }
  }
  const opCountBeforePrepare = (await db.query('SELECT count(*)::int AS c FROM card_app.operation_requests')).rows[0].c;
  const prepared = await prepareLogin(db, '13800138003', { nowMs: NOW + 26_000 });
  assert.deepEqual(prepared.value, { verifier: VA4, epoch: EA4, merchantId: 'merchant-a' });
  assert.equal((await db.query('SELECT count(*)::int AS c FROM card_app.operation_requests')).rows[0].c, opCountBeforePrepare);

  // Remaining new tuple codes: unavailable and full, with rollback snapshots.
  const TA4 = hex(14);
  const finalLoginAt = NOW + 30_000;
  await commitLogin(db, {
    phone: '13800138003', epochText: EA4, verifierText: VA4, tokenDigest: TA4, issuedAtMs: finalLoginAt, nowMs: finalLoginAt,
  });
  const beforeUnavailable = await sqlSnapshot(db, ['card_app.catalog_products', 'card_app.merchants', 'card_app.mobile_featured_links']);
  await expectCommandError(db, TA4, 'products.save', {
    productId: 'p-arch', id: 'p-arch',
    product: { name: '改名归档', description: '', categoryId: 'cat-a', mediaIds: ['img-a'] },
    featured: true,
  }, 409, 'mobile_featured_unavailable', 'default', { nowMs: finalLoginAt });
  assert.deepEqual(
    await sqlSnapshot(db, ['card_app.catalog_products', 'card_app.merchants', 'card_app.mobile_featured_links']),
    beforeUnavailable,
  );
  await expectCommandError(db, TA4, 'products.save', {
    productId: null, id: 'p-new',
    product: { name: '新品', description: '', categoryId: 'cat-a', mediaIds: ['img-a'] },
    featured: true,
  }, 409, 'mobile_featured_full', 'default', { nowMs: finalLoginAt });
  assert.deepEqual(
    await sqlSnapshot(db, ['card_app.catalog_products', 'card_app.merchants', 'card_app.mobile_featured_links']),
    beforeUnavailable,
  );
});

// ---------------------------------------------------------------------------
// 3. login.prepare / login.commit / KDF race / TTL / replay
// ---------------------------------------------------------------------------
test('login prepare/commit validation, KDF race, TTL boundary and replay', async (t) => {
  const db = await createMobileDatabase(t);
  const admin = adminActor();
  await seedAdmin(db, admin);
  await insertMerchant(db, { id: 'merchant-a', name: '商家A', profile: { name: '商家A' } });
  await insertMerchant(db, { id: 'merchant-b', name: '商家B', profile: { name: '商家B' } });
  const phoneA = '13800138000';
  const phoneB = '13900139000';
  const VA = verifier('a');
  const EA = epoch();
  await setCredentials(db, admin, { merchantId: 'merchant-a', phone: phoneA, verifierText: VA, epochText: EA, nowMs: NOW });
  const VB = verifier('b');
  const EB = epoch();
  await setCredentials(db, admin, { merchantId: 'merchant-b', phone: phoneB, verifierText: VB, epochText: EB, nowMs: NOW });

  async function commitRaw(args, { issuedAtMs = NOW, nowMs = issuedAtMs, actor = publicActor(), requestId = randomUUID() } = {}) {
    const req = envelope('card_mobile_v1_auth', args, actor, issuedAtMs, requestId);
    return callAuth(db, ctx(actor, nowMs), args, { mode: 'value', value: req });
  }

  // login.prepare: public only and strict input.
  const expectedPrepare = {
    schemaVersion: 1, operation: 'login.prepare',
    value: { verifier: VA, epoch: EA, merchantId: 'merchant-a' },
  };
  for (const actor of [
    admin,
    { kind: 'owner', appId: 'wx1234567890abcdef', tokenDigest: hex(2) },
    mobileActor(hex(2)),
  ]) {
    await expectCardError(
      callAuth(db, ctx(actor), { operation: 'login.prepare', input: { phone: phoneA } }, JSON_NULL),
      400, 'mobile_rpc_invalid',
    );
  }
  assert.deepEqual(await prepareLogin(db, ' 13800138000 '), expectedPrepare);
  assert.deepEqual(await prepareLogin(db, phoneA, { requestSpec: OMIT }), expectedPrepare);
  assert.deepEqual(await prepareLogin(db, phoneA, { requestSpec: SQL_NULL }), expectedPrepare);
  assert.deepEqual(await prepareLogin(db, '13700137000'), { schemaVersion: 1, operation: 'login.prepare', value: null });
  await expectCardError(prepareLogin(db, '12345'), 400, 'invalid_mobile_input');
  await expectCardError(
    callAuth(db, ctx(publicActor()), { operation: 'login.prepare', input: { phone: phoneA, extra: true } }, JSON_NULL),
    400, 'invalid_mobile_input',
  );

  // login.commit: public only and strict five-key input.
  const baseCommitInput = {
    phone: phoneA, expectedEpoch: EA, expectedVerifierDigest: sha256Hex(VA), tokenDigest: hex(21), previousTokenDigest: null,
  };
  for (const actor of [
    admin,
    { kind: 'owner', appId: 'wx1234567890abcdef', tokenDigest: hex(2) },
    mobileActor(hex(2)),
  ]) {
    const args = { operation: 'login.commit', input: baseCommitInput };
    await expectCardError(
      callAuth(db, ctx(actor), args, {
        mode: 'value', value: envelope('card_mobile_v1_auth', args, actor, NOW),
      }),
      400, 'mobile_rpc_invalid',
    );
  }
  const { previousTokenDigest: _omitPrevious, ...missingPrevious } = baseCommitInput;
  for (const [badInput, code] of [
    [missingPrevious, 'invalid_mobile_input'],
    [{ ...baseCommitInput, extra: true }, 'invalid_mobile_input'],
    [{ ...baseCommitInput, tokenDigest: 'abc' }, 'invalid_mobile_input'],
    [{ ...baseCommitInput, previousTokenDigest: 'xyz' }, 'invalid_mobile_input'],
    [{ ...baseCommitInput, previousTokenDigest: 1 }, 'invalid_mobile_input'],
    [{ ...baseCommitInput, expectedEpoch: 'bad' }, 'invalid_mobile_input'],
    [{ ...baseCommitInput, expectedVerifierDigest: 'bad' }, 'invalid_mobile_input'],
  ]) {
    await expectCardError(commitRaw({ operation: 'login.commit', input: badInput }), 400, code);
  }

  // Successful login: exact DTO, fixed 30-day session, no plaintext token.
  const TA = hex(21);
  const login = await commitLogin(db, {
    phone: phoneA, epochText: EA, verifierText: VA, tokenDigest: TA, issuedAtMs: NOW, nowMs: NOW,
  });
  assert.deepEqual(login.response, {
    schemaVersion: 1, operation: 'login.commit',
    value: { merchant: merchantDTO('merchant-a', '商家A'), expiresAt: iso(NOW + SESSION_TTL_MS) },
  });
  const sessionTA = (await db.query(
    'SELECT * FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [TA],
  )).rows[0];
  assert.equal(sessionTA.merchant_id, 'merchant-a');
  assert.equal(sessionTA.credential_epoch, EA);
  assert.equal(sessionTA.created_at.getTime(), NOW);
  assert.equal(sessionTA.expires_at.getTime(), NOW + SESSION_TTL_MS);
  assert.equal(sessionTA.revoked_at, null);
  assert.ok(!JSON.stringify(login.response).includes('scrypt$'));
  assert.ok(!JSON.stringify(login.response).includes(VA));
  assert.ok(!JSON.stringify(login.response).includes(TA));
  const sessionColumns = (await db.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema='card_app' AND table_name='merchant_mobile_sessions'`,
  )).rows.map(row => row.column_name);
  assert.ok(!sessionColumns.includes('token'));
  assert.ok(!sessionColumns.includes('plaintext_token'));

  // Failure negatives: unknown phone / wrong digest / wrong epoch all map to the same 401.
  for (const token of [hex(31), hex(32), hex(33)]) {
    const failureArgs = token === hex(31)
      ? loginCommitArgs({ phone: '13700137000', expectedEpoch: EA, expectedVerifierDigest: sha256Hex(VA), tokenDigest: token })
      : token === hex(32)
        ? loginCommitArgs({ phone: phoneA, expectedEpoch: EA, expectedVerifierDigest: hex(98), tokenDigest: token })
        : loginCommitArgs({ phone: phoneA, expectedEpoch: epoch(), expectedVerifierDigest: sha256Hex(VA), tokenDigest: token });
    await expectCardError(commitRaw(failureArgs), 401, 'mobile_login_failed');
    assert.equal((await db.query(
      'SELECT count(*)::int AS c FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [token],
    )).rows[0].c, 0);
  }

  // Prepared phone changed / deleted before commit.
  const preparedOld = await prepareLogin(db, phoneA);
  assert.deepEqual(preparedOld, expectedPrepare);
  const VA_phone = verifier('c');
  const EA_phone = epoch();
  await setCredentials(db, admin, {
    merchantId: 'merchant-a', phone: '13800138001', verifierText: VA_phone, epochText: EA_phone, nowMs: NOW + 1000,
  });
  const changedToken = hex(34);
  await expectCardError(commitRaw(loginCommitArgs({
    phone: phoneA, expectedEpoch: EA, expectedVerifierDigest: sha256Hex(VA), tokenDigest: changedToken,
  })), 401, 'mobile_login_failed');
  assert.equal((await db.query(
    'SELECT count(*)::int AS c FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [changedToken],
  )).rows[0].c, 0);
  const preparedNew = await prepareLogin(db, '13800138001');
  assert.deepEqual(preparedNew.value, { verifier: VA_phone, epoch: EA_phone, merchantId: 'merchant-a' });
  await serviceQuery(db, "DELETE FROM card_app.merchant_mobile_credentials WHERE merchant_id='merchant-a'");
  await expectCardError(commitRaw(loginCommitArgs({
    phone: '13800138001', expectedEpoch: EA_phone, expectedVerifierDigest: sha256Hex(VA_phone), tokenDigest: hex(35),
  })), 401, 'mobile_login_failed');
  await setCredentials(db, admin, {
    merchantId: 'merchant-a', phone: phoneA, verifierText: VA, epochText: EA, nowMs: NOW + 2000,
  });

  // Disabled merchant: wrong credentials still fail as login (401); correct credentials get 403.
  await serviceQuery(db, "UPDATE card_app.merchants SET enabled=false WHERE id='merchant-a'");
  await expectCardError(commitRaw(loginCommitArgs({
    phone: phoneA, expectedEpoch: EA, expectedVerifierDigest: hex(97), tokenDigest: hex(36),
  })), 401, 'mobile_login_failed');
  await expectCardError(commitRaw(loginCommitArgs({
    phone: phoneA, expectedEpoch: EA, expectedVerifierDigest: sha256Hex(VA), tokenDigest: hex(37),
  })), 403, 'merchant_disabled');
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_mobile_sessions WHERE token_digest=$1", [hex(37)],
  )).rows[0].c, 0);
  await serviceQuery(db, "UPDATE card_app.merchants SET enabled=true WHERE id='merchant-a'");

  // Expired merchant with correct credentials -> 403 merchant_expired.
  await serviceQuery(db,
    'UPDATE card_app.merchants SET expire_at=to_timestamp($1::double precision/1000.0) WHERE id=$2',
    [NOW - 1000, 'merchant-a']);
  await expectCardError(commitRaw(loginCommitArgs({
    phone: phoneA, expectedEpoch: EA, expectedVerifierDigest: sha256Hex(VA), tokenDigest: hex(38),
  })), 403, 'merchant_expired');
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_mobile_sessions WHERE token_digest=$1", [hex(38)],
  )).rows[0].c, 0);
  await serviceQuery(db, "UPDATE card_app.merchants SET expire_at=NULL WHERE id='merchant-a'");

  // KDF race: prepare -> credentials reset -> old commit fails; new prepare/commit succeeds.
  const racePrepare = await prepareLogin(db, phoneA);
  assert.deepEqual(racePrepare.value, { verifier: VA, epoch: EA, merchantId: 'merchant-a' });
  const VA_race = verifier('d');
  const EA_race = epoch();
  await setCredentials(db, admin, {
    merchantId: 'merchant-a', phone: phoneA, verifierText: VA_race, epochText: EA_race, nowMs: NOW + 3000,
  });
  const RaceOldToken = hex(39);
  await expectCardError(commitRaw(loginCommitArgs({
    phone: phoneA, expectedEpoch: racePrepare.value.epoch,
    expectedVerifierDigest: sha256Hex(racePrepare.value.verifier), tokenDigest: RaceOldToken,
  })), 401, 'mobile_login_failed');
  assert.equal((await db.query(
    'SELECT count(*)::int AS c FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [RaceOldToken],
  )).rows[0].c, 0);
  const racePrepareNew = await prepareLogin(db, phoneA);
  assert.deepEqual(racePrepareNew.value, { verifier: VA_race, epoch: EA_race, merchantId: 'merchant-a' });
  const RaceNewToken = hex(40);
  const raceCommit = await commitLogin(db, {
    phone: phoneA, epochText: EA_race, verifierText: VA_race, tokenDigest: RaceNewToken,
    expectedEpoch: racePrepareNew.value.epoch, expectedVerifierDigest: sha256Hex(racePrepareNew.value.verifier),
  });
  assert.equal(raceCommit.response.value.merchant.id, 'merchant-a');

  // previousTokenDigest revokes same-merchant old token only.
  const TB = hex(41);
  await commitLogin(db, {
    phone: phoneB, epochText: EB, verifierText: VB, tokenDigest: TB, issuedAtMs: NOW, nowMs: NOW,
  });
  const T_next1 = hex(42);
  await commitLogin(db, {
    phone: phoneA, epochText: EA_race, verifierText: VA_race, tokenDigest: T_next1,
    previousTokenDigest: RaceNewToken, issuedAtMs: NOW, nowMs: NOW,
  });
  const raceOldRow = (await db.query(
    'SELECT revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [RaceNewToken],
  )).rows[0];
  assert.ok(raceOldRow.revoked_at instanceof Date);
  assert.equal((await sessionGet(db, RaceNewToken, { nowMs: NOW + 1000 })).value, null);
  assert.equal((await sessionGet(db, T_next1, { nowMs: NOW + 1000 })).value.merchant.id, 'merchant-a');
  assert.equal((await sessionGet(db, TB, { nowMs: NOW + 1000 })).value.merchant.id, 'merchant-b');
  const T_next2 = hex(43);
  await commitLogin(db, {
    phone: phoneA, epochText: EA_race, verifierText: VA_race, tokenDigest: T_next2,
    previousTokenDigest: TB, issuedAtMs: NOW, nowMs: NOW,
  });
  assert.equal((await db.query(
    'SELECT revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [TB],
  )).rows[0].revoked_at, null);
  assert.equal((await sessionGet(db, TB, { nowMs: NOW + 1000 })).value.merchant.id, 'merchant-b');
  assert.equal((await sessionGet(db, T_next2, { nowMs: NOW + 1000 })).value.merchant.id, 'merchant-a');
  const T_next3 = hex(44);
  await commitLogin(db, {
    phone: phoneA, epochText: EA_race, verifierText: VA_race, tokenDigest: T_next3, previousTokenDigest: null,
  });
  assert.equal((await sessionGet(db, T_next3, { nowMs: NOW + 1000 })).value.merchant.id, 'merchant-a');
  await expectCardError(commitRaw({
    operation: 'login.commit',
    input: loginCommitArgs({
      phone: phoneA, expectedEpoch: EA_race, expectedVerifierDigest: sha256Hex(VA_race), tokenDigest: hex(45),
      previousTokenDigest: 'not-a-digest',
    }).input,
  }), 400, 'invalid_mobile_input');

  // issuedAt more than 30 days in the past cannot mint a session (already expired).
  await expectCardError(commitRaw(loginCommitArgs({
    phone: phoneA, expectedEpoch: EA_race, expectedVerifierDigest: sha256Hex(VA_race), tokenDigest: hex(46),
  }), { issuedAtMs: NOW - 31 * DAY_MS, nowMs: NOW }), 401, 'mobile_login_failed');
  assert.equal((await db.query(
    'SELECT count(*)::int AS c FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [hex(46)],
  )).rows[0].c, 0);

  // Replay: same request returns same value; hash conflict; revoked/replay auth ordering.
  const T_replay = hex(47);
  const replayLogin = await commitLogin(db, {
    phone: phoneA, epochText: EA_race, verifierText: VA_race, tokenDigest: T_replay,
    issuedAtMs: NOW, nowMs: NOW,
  });
  const replayAgain = await callAuth(db, ctx(publicActor(), NOW + 1000), replayLogin.args, {
    mode: 'value', value: replayLogin.req,
  });
  assert.deepEqual(replayAgain, replayLogin.response);
  assert.equal((await db.query(
    'SELECT count(*)::int AS c FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [T_replay],
  )).rows[0].c, 1);
  assert.equal((await db.query(
    `SELECT count(*)::int AS c FROM card_app.operation_requests
     WHERE operation='card_mobile_v1_auth' AND scope='business:mobile:login:merchant-a' AND request_id=$1`,
    [replayLogin.req.requestId],
  )).rows[0].c, 1);
  const conflictArgs = loginCommitArgs({
    phone: phoneA, expectedEpoch: EA_race, expectedVerifierDigest: sha256Hex(VA_race), tokenDigest: hex(48),
  });
  const conflictReq = envelope('card_mobile_v1_auth', conflictArgs, publicActor(), NOW, replayLogin.req.requestId);
  await expectCardError(
    callAuth(db, ctx(publicActor(), NOW + 1000), conflictArgs, { mode: 'value', value: conflictReq }),
    409, 'idempotency_conflict',
  );
  assert.equal((await db.query(
    'SELECT count(*)::int AS c FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [hex(48)],
  )).rows[0].c, 0);
  await logout(db, T_replay, { nowMs: NOW + 2000 });
  await expectCardError(
    callAuth(db, ctx(publicActor(), NOW + 3000), replayLogin.args, { mode: 'value', value: replayLogin.req }),
    401, 'mobile_session_required',
  );
  assert.equal((await sessionGet(db, T_replay, { nowMs: NOW + 3000 })).value, null);

  const T_replay2 = hex(49);
  const replayLogin2 = await commitLogin(db, {
    phone: phoneA, epochText: EA_race, verifierText: VA_race, tokenDigest: T_replay2, issuedAtMs: NOW, nowMs: NOW,
  });
  await serviceQuery(db, "UPDATE card_app.merchants SET enabled=false WHERE id='merchant-a'");
  await expectCardError(
    callAuth(db, ctx(publicActor(), NOW + 4000), replayLogin2.args, { mode: 'value', value: replayLogin2.req }),
    403, 'merchant_disabled',
  );
  await serviceQuery(db, "UPDATE card_app.merchants SET enabled=true WHERE id='merchant-a'");

  const T_replay3 = hex(50);
  const replayLogin3 = await commitLogin(db, {
    phone: phoneA, epochText: EA_race, verifierText: VA_race, tokenDigest: T_replay3, issuedAtMs: NOW, nowMs: NOW,
  });
  const VA_reset = verifier('e');
  const EA_reset = epoch();
  await setCredentials(db, admin, {
    merchantId: 'merchant-a', phone: phoneA, verifierText: VA_reset, epochText: EA_reset, nowMs: NOW + 5000,
  });
  await expectCardError(
    callAuth(db, ctx(publicActor(), NOW + 6000), replayLogin3.args, { mode: 'value', value: replayLogin3.req }),
    401, 'mobile_login_failed',
  );
  assert.equal((await sessionGet(db, T_replay3, { nowMs: NOW + 6000 })).value, null);

  // Exact 30-day boundary and non-sliding session row.
  const T_boundary = hex(51);
  const boundaryLogin = await commitLogin(db, {
    phone: phoneA, epochText: EA_reset, verifierText: VA_reset, tokenDigest: T_boundary,
    issuedAtMs: NOW, nowMs: NOW,
  });
  const expiresMs = NOW + SESSION_TTL_MS;
  assert.equal(boundaryLogin.response.value.expiresAt, iso(expiresMs));
  const beforeBoundary = (await sessionGet(db, T_boundary, { nowMs: expiresMs - 1 })).value;
  assert.equal(beforeBoundary.merchant.id, 'merchant-a');
  assert.equal(beforeBoundary.expiresAt, iso(expiresMs));
  assert.equal((await readMobile(db, T_boundary, 'home.get', {}, expiresMs - 1)).value.schemaVersion, 2);
  assert.equal((await sessionGet(db, T_boundary, { nowMs: expiresMs })).value, null);
  await expectCardError(
    callRead(db, ctx(mobileActor(T_boundary), expiresMs), { operation: 'home.get', input: {} }),
    401, 'mobile_session_required',
  );
  const boundaryRow = (await db.query(
    'SELECT created_at,expires_at,revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [T_boundary],
  )).rows[0];
  assert.equal(boundaryRow.created_at.getTime(), NOW);
  assert.equal(boundaryRow.expires_at.getTime(), expiresMs);
  assert.equal(boundaryRow.revoked_at, null);
});

// ---------------------------------------------------------------------------
// 4. session.get / session.logout and disable/expiry revocation
// ---------------------------------------------------------------------------
test('session.get/logout and merchant disable/expiry revocation', async (t) => {
  const db = await createMobileDatabase(t);
  const admin = adminActor();
  await seedAdmin(db, admin);
  await insertMerchant(db, { id: 'merchant-a', name: '商家A', profile: { name: '商家A' } });
  await insertMerchant(db, { id: 'merchant-b', name: '商家B', profile: { name: '商家B' } });
  const phoneA = '13800138000';
  const phoneB = '13900139000';
  const VA = verifier('a');
  const EA = epoch();
  const VB = verifier('b');
  const EB = epoch();
  await setCredentials(db, admin, { merchantId: 'merchant-a', phone: phoneA, verifierText: VA, epochText: EA, nowMs: NOW });
  await setCredentials(db, admin, { merchantId: 'merchant-b', phone: phoneB, verifierText: VB, epochText: EB, nowMs: NOW });
  const TA1 = hex(61);
  const TB = hex(62);
  await commitLogin(db, { phone: phoneA, epochText: EA, verifierText: VA, tokenDigest: TA1, issuedAtMs: NOW, nowMs: NOW });
  await commitLogin(db, { phone: phoneB, epochText: EB, verifierText: VB, tokenDigest: TB, issuedAtMs: NOW, nowMs: NOW });

  // session.get: exact shape, input and actor restrictions.
  assert.deepEqual(await sessionGet(db, TA1, { nowMs: NOW }), {
    schemaVersion: 1, operation: 'session.get',
    value: { merchant: merchantDTO('merchant-a', '商家A'), expiresAt: iso(NOW + SESSION_TTL_MS) },
  });
  assert.equal((await sessionGet(db, hex(90), { nowMs: NOW })).value, null);
  await expectCardError(
    callAuth(db, ctx(mobileActor('short'), NOW), { operation: 'session.get', input: {} }, JSON_NULL),
    401, 'mobile_session_required',
  );
  await expectCardError(
    sessionGet(db, TA1, { nowMs: NOW, input: { extra: true } }),
    400, 'invalid_mobile_input',
  );
  for (const actor of [
    publicActor(),
    serviceActor(),
    { kind: 'owner', appId: 'wx1234567890abcdef', tokenDigest: hex(2) },
    { kind: 'admin', tokenDigest: admin.tokenDigest, epoch: admin.epoch },
  ]) {
    await expectCardError(
      callAuth(db, ctx(actor, NOW), { operation: 'session.get', input: {} }, JSON_NULL),
      401, 'mobile_session_required',
    );
  }

  // session.logout: idempotent, persistent revocation, replay and unrelated token handling.
  const firstLogout = await logout(db, TA1, { nowMs: NOW });
  assert.deepEqual(firstLogout.response, {
    schemaVersion: 1, operation: 'session.logout', value: { loggedOut: true },
  });
  const revokedAtAfterFirst = (await db.query(
    'SELECT revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [TA1],
  )).rows[0].revoked_at;
  assert.ok(revokedAtAfterFirst instanceof Date);
  assert.equal((await sessionGet(db, TA1, { nowMs: NOW + 1000 })).value, null);
  const replayLogout = await callAuth(db, ctx(mobileActor(TA1), NOW + 1000), firstLogout.args, {
    mode: 'value', value: firstLogout.req,
  });
  assert.deepEqual(replayLogout, firstLogout.response);
  assert.equal((await db.query(
    'SELECT revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [TA1],
  )).rows[0].revoked_at.getTime(), revokedAtAfterFirst.getTime());
  const secondLogout = await logout(db, TA1, { nowMs: NOW + 2000 });
  assert.deepEqual(secondLogout.response.value, { loggedOut: true });
  assert.equal((await db.query(
    'SELECT revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [TA1],
  )).rows[0].revoked_at.getTime(), revokedAtAfterFirst.getTime());
  const sessionCountBeforeUnusedLogout = (await db.query(
    'SELECT count(*)::int AS c FROM card_app.merchant_mobile_sessions',
  )).rows[0].c;
  const unusedLogout = await logout(db, hex(77), { nowMs: NOW + 2000 });
  assert.deepEqual(unusedLogout.response.value, { loggedOut: true });
  assert.equal((await db.query(
    'SELECT count(*)::int AS c FROM card_app.merchant_mobile_sessions',
  )).rows[0].c, sessionCountBeforeUnusedLogout);
  await expectCardError(logout(db, TA1, { nowMs: NOW + 2000, input: { extra: true } }), 400, 'invalid_mobile_input');
  const publicLogoutArgs = { operation: 'session.logout', input: {} };
  await expectCardError(
    callAuth(db, ctx(publicActor(), NOW), publicLogoutArgs, {
      mode: 'value', value: envelope('card_mobile_v1_auth', publicLogoutArgs, publicActor(), NOW),
    }),
    401, 'mobile_session_required',
  );
  assert.equal((await sessionGet(db, TB, { nowMs: NOW + 2000 })).value.merchant.id, 'merchant-b');

  // Absolute TTL: repeated reads never slide created_at/expires_at; expired reads do not persist revocation.
  const T_ttl = hex(63);
  await commitLogin(db, { phone: phoneA, epochText: EA, verifierText: VA, tokenDigest: T_ttl, issuedAtMs: NOW, nowMs: NOW });
  const ttlBefore = (await db.query(
    'SELECT created_at,expires_at,revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [T_ttl],
  )).rows[0];
  for (const nowMs of [NOW, NOW + 1000, NOW + DAY_MS]) {
    const current = (await sessionGet(db, T_ttl, { nowMs })).value;
    assert.equal(current.expiresAt, iso(NOW + SESSION_TTL_MS));
  }
  const ttlAfterReads = (await db.query(
    'SELECT created_at,expires_at,revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [T_ttl],
  )).rows[0];
  assert.equal(ttlAfterReads.created_at.getTime(), ttlBefore.created_at.getTime());
  assert.equal(ttlAfterReads.expires_at.getTime(), ttlBefore.expires_at.getTime());
  assert.equal(ttlAfterReads.revoked_at, null);
  assert.equal((await sessionGet(db, T_ttl, { nowMs: NOW + SESSION_TTL_MS })).value, null);
  const ttlAfterExpiredRead = (await db.query(
    'SELECT created_at,expires_at,revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [T_ttl],
  )).rows[0];
  assert.equal(ttlAfterExpiredRead.created_at.getTime(), ttlBefore.created_at.getTime());
  assert.equal(ttlAfterExpiredRead.expires_at.getTime(), ttlBefore.expires_at.getTime());
  assert.equal(ttlAfterExpiredRead.revoked_at, null);

  // Epoch mismatch behaves like missing session but is not persisted as revocation.
  const mismatchedEpoch = epoch();
  await serviceQuery(db,
    "UPDATE card_app.merchant_mobile_credentials SET credential_epoch=$1 WHERE merchant_id='merchant-a'",
    [mismatchedEpoch]);
  assert.equal((await sessionGet(db, T_ttl, { nowMs: NOW + 2000 })).value, null);
  assert.equal((await readMobile(db, T_ttl, 'home.get', {}, NOW + 2000).catch(error => error.code)), 'PT401');
  const ttlAfterEpochMismatch = (await db.query(
    'SELECT credential_epoch,revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [T_ttl],
  )).rows[0];
  assert.equal(ttlAfterEpochMismatch.credential_epoch, EA);
  assert.equal(ttlAfterEpochMismatch.revoked_at, null);
  await serviceQuery(db,
    "UPDATE card_app.merchant_mobile_credentials SET credential_epoch=$1 WHERE merchant_id='merchant-a'",
    [EA]);
  assert.equal((await sessionGet(db, T_ttl, { nowMs: NOW + 3000 })).value.merchant.id, 'merchant-a');

  // Disable -> enable does not revive old tokens.
  const TA2 = hex(64);
  await commitLogin(db, { phone: phoneA, epochText: EA, verifierText: VA, tokenDigest: TA2, issuedAtMs: NOW, nowMs: NOW });
  const revokedBeforeDisable = (await db.query(
    'SELECT revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [T_ttl],
  )).rows[0].revoked_at;
  assert.equal(revokedBeforeDisable, null);
  await serviceQuery(db, "UPDATE card_app.merchants SET enabled=false WHERE id='merchant-a'");
  const disabledRows = (await db.query(
    "SELECT token_digest,revoked_at FROM card_app.merchant_mobile_sessions WHERE merchant_id='merchant-a' ORDER BY token_digest",
  )).rows;
  assert.ok(disabledRows.every(row => row.revoked_at instanceof Date));
  assert.equal((await db.query(
    'SELECT revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [TB],
  )).rows[0].revoked_at, null);
  const disabledTimes = new Map(disabledRows.map(row => [row.token_digest, row.revoked_at.getTime()]));
  await serviceQuery(db, "UPDATE card_app.merchants SET enabled=true WHERE id='merchant-a'");
  const reenabledRows = (await db.query(
    "SELECT token_digest,revoked_at FROM card_app.merchant_mobile_sessions WHERE merchant_id='merchant-a'",
  )).rows;
  assert.ok(reenabledRows.every(row => row.revoked_at instanceof Date));
  assert.ok(reenabledRows.every(row => row.revoked_at.getTime() === disabledTimes.get(row.token_digest)));
  assert.equal((await sessionGet(db, T_ttl, { nowMs: NOW + 4000 })).value, null);
  await expectCardError(
    callRead(db, ctx(mobileActor(T_ttl), NOW + 4000), { operation: 'home.get', input: {} }),
    401, 'mobile_session_required',
  );
  const versionBeforeDisabledCommand = (await db.query(
    "SELECT data_version FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0].data_version;
  await expectCommandError(db, T_ttl, 'categories.save', { categoryId: null, id: 'cat-disabled', name: '停用' },
    401, 'mobile_session_required', 'default', { nowMs: NOW + 4000 });
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.catalog_terms WHERE merchant_id='merchant-a' AND id='cat-disabled'",
  )).rows[0].c, 0);
  assert.equal((await db.query(
    "SELECT data_version FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0].data_version, versionBeforeDisabledCommand);
  assert.equal((await sessionGet(db, TB, { nowMs: NOW + 4000 })).value.merchant.id, 'merchant-b');

  // NEW expiry revokes; renewal later never restores revoked_at.
  await serviceQuery(db,
    'UPDATE card_app.merchants SET expire_at=to_timestamp($1::double precision/1000.0) WHERE id=$2',
    [NOW + 3_600_000, 'merchant-a']);
  const T_exp1 = hex(65);
  await commitLogin(db, { phone: phoneA, epochText: EA, verifierText: VA, tokenDigest: T_exp1, issuedAtMs: NOW, nowMs: NOW });
  await serviceQuery(db,
    'UPDATE card_app.merchants SET expire_at=to_timestamp($1::double precision/1000.0) WHERE id=$2',
    [NOW - 1000, 'merchant-a']);
  const expiredRevokedAt = (await db.query(
    'SELECT revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [T_exp1],
  )).rows[0].revoked_at;
  assert.ok(expiredRevokedAt instanceof Date);
  await serviceQuery(db,
    'UPDATE card_app.merchants SET expire_at=to_timestamp($1::double precision/1000.0) WHERE id=$2',
    [NOW + DAY_MS, 'merchant-a']);
  assert.equal((await db.query(
    'SELECT revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [T_exp1],
  )).rows[0].revoked_at.getTime(), expiredRevokedAt.getTime());
  assert.equal((await db.query(
    'SELECT revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [TB],
  )).rows[0].revoked_at, null);
  assert.equal((await sessionGet(db, T_exp1, { nowMs: NOW + 5000 })).value, null);
  await expectCardError(
    callRead(db, ctx(mobileActor(T_exp1), NOW + 5000), { operation: 'home.get', input: {} }),
    401, 'mobile_session_required',
  );

  // Unobserved expiry (trigger disabled) followed by renewal: OLD expired branch must revoke.
  const T_exp2 = hex(66);
  const T_exp3 = hex(67);
  await commitLogin(db, { phone: phoneA, epochText: EA, verifierText: VA, tokenDigest: T_exp2, issuedAtMs: NOW, nowMs: NOW });
  await commitLogin(db, { phone: phoneA, epochText: EA, verifierText: VA, tokenDigest: T_exp3, issuedAtMs: NOW, nowMs: NOW });
  let triggerDisabled = false;
  try {
    await db.exec('ALTER TABLE card_app.merchants DISABLE TRIGGER mobile_merchant_status_revoke');
    triggerDisabled = true;
    await serviceQuery(db,
      'UPDATE card_app.merchants SET expire_at=to_timestamp($1::double precision/1000.0) WHERE id=$2',
      [NOW - 1000, 'merchant-a']);
    const unobservedRows = (await db.query(
      "SELECT token_digest,revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest = ANY($1::text[])",
      [[T_exp2, T_exp3]],
    )).rows;
    assert.ok(unobservedRows.every(row => row.revoked_at === null), 'trigger must be disabled for unobserved expiry');
  } finally {
    if (triggerDisabled) {
      await db.exec('ALTER TABLE card_app.merchants ENABLE TRIGGER mobile_merchant_status_revoke');
    }
  }
  await serviceQuery(db,
    'UPDATE card_app.merchants SET expire_at=to_timestamp($1::double precision/1000.0) WHERE id=$2',
    [NOW + DAY_MS, 'merchant-a']);
  const observedRows = (await db.query(
    "SELECT token_digest,revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest = ANY($1::text[])",
    [[T_exp2, T_exp3]],
  )).rows;
  assert.ok(observedRows.every(row => row.revoked_at instanceof Date), 'renewal must observe OLD expired and revoke');
  assert.equal((await sessionGet(db, T_exp2, { nowMs: NOW + 6000 })).value, null);
  await expectCardError(
    callRead(db, ctx(mobileActor(T_exp2), NOW + 6000), { operation: 'home.get', input: {} }),
    401, 'mobile_session_required',
  );
  assert.equal((await sessionGet(db, TB, { nowMs: NOW + 6000 })).value.merchant.id, 'merchant-b');

  // Trigger restored: a fresh session revokes normally on disable.
  const T_restore = hex(68);
  await commitLogin(db, { phone: phoneA, epochText: EA, verifierText: VA, tokenDigest: T_restore, issuedAtMs: NOW, nowMs: NOW });
  await serviceQuery(db, "UPDATE card_app.merchants SET enabled=false WHERE id='merchant-a'");
  assert.ok((await db.query(
    'SELECT revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [T_restore],
  )).rows[0].revoked_at instanceof Date);
  await serviceQuery(db, "UPDATE card_app.merchants SET enabled=true WHERE id='merchant-a'");
  const triggerState = (await db.query(
    "SELECT tgenabled FROM pg_trigger WHERE tgname='mobile_merchant_status_revoke'",
  )).rows[0].tgenabled;
  assert.equal(triggerState, 'O');
});

// ---------------------------------------------------------------------------
// 5. read RPC tenant isolation, inputs, media, projections
// ---------------------------------------------------------------------------
test('mobile read RPC tenant isolation, inputs, media and projections', async (t) => {
  const db = await createMobileDatabase(t);
  const admin = adminActor();
  await seedAdmin(db, admin);
  const profileA = {
    name: '商家A', englishName: 'BrandA', slogan: 'SloganA', description: 'DescA',
    intro: { enabled: true, mediaIds: ['img-a'] },
    services: { enabled: true, title: '服务', items: [{ id: 'svc1', title: '服务一', description: '说明', mediaIds: ['img-a'] }] },
    series: { enabled: false, items: [] },
    cases: { enabled: false, items: [] },
    qualifications: { enabled: false, items: [] },
    home: {
      moduleOrder: ['business', 'hero', 'categories', 'featured', 'factory', 'cooperation'],
      modules: {
        hero: { enabled: false, mediaIds: ['img-a'] },
        business: { enabled: true, items: [{ id: 'biz1', title: '业务一', icon: 'star' }] },
        categories: { enabled: true, items: [{ id: 'c1', title: '品类一', description: '', mediaIds: ['img-a'] }] },
        featured: { enabled: true, items: [{ id: 'fix1', title: '主打一', description: '', mediaIds: ['img-a'] }] },
        factory: { enabled: false, title: '工厂', description: '', mediaIds: [] },
        cooperation: { enabled: false, items: [] },
      },
    },
  };
  const contactA = {
    schemaVersion: 2, name: '联系人A', phone: '13800138000', address: '地址A', qrMediaId: 'img-qr', wechatId: 'wxA',
  };
  await insertMerchant(db, {
    id: 'merchant-a', name: '商家A', dataVersion: 5, profile: profileA, contact: contactA,
  });
  await insertMerchant(db, {
    id: 'merchant-b', name: '商家B', dataVersion: 9,
    profile: { name: '商家B', home: { modules: { hero: { enabled: false, mediaIds: [] } } } },
    contact: { schemaVersion: 2, name: 'B联系人', phone: '13900139000', address: 'B地址', qrMediaId: '', wechatId: 'wxB' },
  });
  await insertTerm(db, { merchantId: 'merchant-a', kind: 'category', id: 'cat-b', name: 'Alpha' });
  await insertTerm(db, { merchantId: 'merchant-a', kind: 'category', id: 'cat-a', name: 'beta' });
  await insertTerm(db, { merchantId: 'merchant-a', kind: 'category', id: 'cat-c', name: 'Gamma' });
  await insertTerm(db, { merchantId: 'merchant-a', kind: 'tag', id: 'tag-silk', name: 'Silk' });
  await insertTerm(db, { merchantId: 'merchant-a', kind: 'tag', id: 'tag-vintage', name: 'Vintage' });
  await insertTerm(db, { merchantId: 'merchant-b', kind: 'category', id: 'cat-b-own', name: 'BOnly' });
  const refImgA = await insertMedia(db, { id: 'img-a', merchantId: 'merchant-a', bytes: 100 });
  await insertMedia(db, { id: 'img-qr', merchantId: 'merchant-a', bytes: 200 });
  const refVidA = await insertMedia(db, {
    id: 'vid-a', merchantId: 'merchant-a', kind: 'video', contentType: 'video/mp4', bytes: 300,
    objects: { main: mediaObject('merchant-a', 'vid-a', { contentType: 'video/mp4', bytes: 300 }) },
  });
  await insertMedia(db, { id: 'img-b', merchantId: 'merchant-b', bytes: 999 });
  await insertProduct(db, {
    id: 'p1', merchantId: 'merchant-a', name: 'Product One', sku: 'SKU-A1', description: 'desc1',
    categoryId: 'cat-a', mediaIds: ['img-a'], tagIds: ['tag-silk'], archived: false, createdAtMs: NOW + 1000,
  });
  await insertProduct(db, {
    id: 'p2', merchantId: 'merchant-a', name: 'Second Dress', sku: 'SKU-B2', description: 'desc2',
    categoryId: 'cat-b', mediaIds: ['img-a'], tagIds: ['tag-vintage'], archived: false, createdAtMs: NOW + 2000,
  });
  await insertProduct(db, {
    id: 'p3', merchantId: 'merchant-a', name: 'Archived Item', sku: 'SKU-C3', description: 'desc3',
    categoryId: 'cat-a', mediaIds: ['img-a'], archived: true, createdAtMs: NOW + 3000,
  });
  await insertProduct(db, {
    id: 'p4', merchantId: 'merchant-a', name: 'Deleted Item', sku: 'SKU-D4', description: 'desc4',
    categoryId: 'cat-a', mediaIds: ['img-a'], archived: false, createdAtMs: NOW + 4000, deletedAtMs: NOW + 5000,
  });
  await insertProduct(db, {
    id: 'bp1', merchantId: 'merchant-b', name: 'SecretB', sku: 'SKU-X', description: 'b',
    categoryId: 'cat-b-own', mediaIds: ['img-b'], createdAtMs: NOW + 1500,
  });
  await db.query(
    `INSERT INTO card_app.mobile_featured_links(merchant_id,product_id,item_id) VALUES('merchant-a','p1','item-p1')`,
  );
  const VA = verifier('a');
  const EA = epoch();
  const VB = verifier('b');
  const EB = epoch();
  await setCredentials(db, admin, { merchantId: 'merchant-a', phone: '13800138000', verifierText: VA, epochText: EA, nowMs: NOW });
  await setCredentials(db, admin, { merchantId: 'merchant-b', phone: '13900139000', verifierText: VB, epochText: EB, nowMs: NOW });
  const TA = hex(71);
  const TB = hex(72);
  await commitLogin(db, { phone: '13800138000', epochText: EA, verifierText: VA, tokenDigest: TA, issuedAtMs: NOW, nowMs: NOW });
  await commitLogin(db, { phone: '13900139000', epochText: EB, verifierText: VB, tokenDigest: TB, issuedAtMs: NOW, nowMs: NOW });
  const assetImgA = { id: 'img-a', kind: 'image', contentType: 'image/png', bytes: 100, hasPoster: false };
  const assetImgQr = { id: 'img-qr', kind: 'image', contentType: 'image/png', bytes: 200, hasPoster: false };

  // Shell and actor/session negatives.
  for (const badArgs of [
    null, [], 'bad', {}, { operation: 'unknown', input: {} }, { operation: 'home.get' },
    { operation: 'home.get', input: [] }, { operation: 'home.get', input: {}, extra: 1 },
  ]) {
    await expectCardError(callRead(db, ctx(mobileActor(TA), NOW), badArgs), 400, 'mobile_rpc_invalid');
  }
  for (const actor of [
    publicActor(),
    serviceActor(),
    { kind: 'owner', appId: 'wx1234567890abcdef', tokenDigest: hex(2) },
    { kind: 'admin', tokenDigest: admin.tokenDigest, epoch: admin.epoch },
  ]) {
    await expectCardError(
      callRead(db, ctx(actor, NOW), { operation: 'home.get', input: {} }),
      401, 'mobile_session_required',
    );
  }
  await expectCardError(
    callRead(db, ctx({ ...mobileActor(TA), merchantId: 'merchant-a' }, NOW), { operation: 'home.get', input: {} }),
    400, 'identity_rpc_invalid',
  );
  await expectCardError(
    callRead(db, ctx(mobileActor(TA), NOW + SESSION_TTL_MS), { operation: 'home.get', input: {} }),
    401, 'mobile_session_required',
  );
  const opsWithInputs = [
    ['products.list', {}],
    ['products.get', { productId: 'p1' }],
    ['categories.list', {}],
    ['home.get', {}],
    ['contact.get', {}],
    ['media.usage', {}],
    ['media.ref', { mediaId: 'img-a' }],
  ];
  for (const [operation, baseInput] of opsWithInputs) {
    for (const extraKey of ['merchantId', 'appId', 'epoch', 'role']) {
      await expectCardError(
        callRead(db, ctx(mobileActor(TA), NOW), { operation, input: { ...baseInput, [extraKey]: 'x' } }),
        400, 'invalid_mobile_input',
      );
    }
  }

  // products.list
  const defaultList = await readMobile(db, TA, 'products.list', {}, NOW);
  assert.equal(defaultList.schemaVersion, 1);
  assert.equal(defaultList.operation, 'products.list');
  assert.deepEqual(Object.keys(defaultList.value).sort(), ['dataVersion', 'items', 'limit', 'page', 'total']);
  assert.equal(defaultList.value.dataVersion, 5);
  assert.equal(defaultList.value.total, 2);
  assert.equal(defaultList.value.page, 1);
  assert.equal(defaultList.value.limit, 20);
  assert.deepEqual(defaultList.value.items.map(item => item.id), ['p2', 'p1']);
  assert.deepEqual(defaultList.value.items.map(item => item.featured), [false, true]);
  const p1Listed = defaultList.value.items[1];
  assert.deepEqual(Object.keys(p1Listed).sort(), [
    'archived', 'assets', 'categoryId', 'description', 'featured', 'id', 'mediaIds', 'name', 'sku', 'tagIds',
  ]);
  assert.equal(p1Listed.name, 'Product One');
  assert.equal(p1Listed.sku, 'SKU-A1');
  assert.equal(p1Listed.categoryId, 'cat-a');
  assert.deepEqual(p1Listed.tagIds, ['tag-silk']);
  assert.deepEqual(p1Listed.mediaIds, ['img-a']);
  assert.deepEqual(p1Listed.assets, [assetImgA]);
  assert.equal(p1Listed.archived, false);

  const archivedList = await readMobile(db, TA, 'products.list', { archived: true }, NOW);
  assert.equal(archivedList.value.total, 1);
  assert.deepEqual(archivedList.value.items.map(item => item.id), ['p3']);
  assert.equal(archivedList.value.items[0].archived, true);
  assert.equal(archivedList.value.items[0].featured, false);

  const pageOne = await readMobile(db, TA, 'products.list', { page: 1, limit: 1 }, NOW);
  assert.equal(pageOne.value.total, 2);
  assert.equal(pageOne.value.page, 1);
  assert.equal(pageOne.value.limit, 1);
  assert.deepEqual(pageOne.value.items.map(item => item.id), ['p2']);
  const pageTwo = await readMobile(db, TA, 'products.list', { page: 2, limit: 1 }, NOW);
  assert.deepEqual(pageTwo.value.items.map(item => item.id), ['p1']);
  const pageThree = await readMobile(db, TA, 'products.list', { page: 3, limit: 1 }, NOW);
  assert.deepEqual(pageThree.value.items, []);
  assert.equal(pageThree.value.total, 2);

  const searchName = await readMobile(db, TA, 'products.list', { q: 'PRODUCT' }, NOW);
  assert.deepEqual(searchName.value.items.map(item => item.id), ['p1']);
  const searchSku = await readMobile(db, TA, 'products.list', { q: 'sku-a1' }, NOW);
  assert.deepEqual(searchSku.value.items.map(item => item.id), ['p1']);
  const searchTag = await readMobile(db, TA, 'products.list', { q: 'vintage' }, NOW);
  assert.deepEqual(searchTag.value.items.map(item => item.id), ['p2']);
  const searchOtherTenant = await readMobile(db, TA, 'products.list', { q: 'SecretB' }, NOW);
  assert.equal(searchOtherTenant.value.total, 0);
  assert.deepEqual(searchOtherTenant.value.items, []);
  const categoryFilter = await readMobile(db, TA, 'products.list', { categoryId: 'cat-b' }, NOW);
  assert.deepEqual(categoryFilter.value.items.map(item => item.id), ['p2']);
  const foreignCategoryFilter = await readMobile(db, TA, 'products.list', { categoryId: 'cat-b-own' }, NOW);
  assert.equal(foreignCategoryFilter.value.total, 0);
  assert.deepEqual(foreignCategoryFilter.value.items, []);

  for (const badInput of [
    { page: 0 }, { page: 1.5 }, { page: 1000001 }, { page: '1' },
    { limit: 0 }, { limit: 101 }, { limit: 1.5 }, { limit: true },
    { archived: 'true' }, { q: 123 }, { categoryId: 5 }, { categoryId: 'bad id!' },
  ]) {
    await expectCardError(
      callRead(db, ctx(mobileActor(TA), NOW), { operation: 'products.list', input: badInput }),
      400, 'invalid_mobile_input',
    );
  }
  await expectCardError(
    callRead(db, ctx(mobileActor(TA), NOW), { operation: 'products.list', input: { q: 'x'.repeat(101) } }),
    400, 'business_rpc_invalid',
  );

  // products.get
  const getP1 = await readMobile(db, TA, 'products.get', { productId: 'p1' }, NOW);
  assert.deepEqual(Object.keys(getP1.value).sort(), ['dataVersion', 'product']);
  assert.equal(getP1.value.dataVersion, 5);
  assert.deepEqual(getP1.value.product, {
    id: 'p1', name: 'Product One', sku: 'SKU-A1', description: 'desc1', categoryId: 'cat-a',
    tagIds: ['tag-silk'], mediaIds: ['img-a'], archived: false, assets: [assetImgA], featured: true,
  });
  const getP3 = await readMobile(db, TA, 'products.get', { productId: 'p3' }, NOW);
  assert.equal(getP3.value.product.archived, true);
  assert.equal(getP3.value.product.featured, false);
  for (const missingId of ['bp1', 'no-such', 'p4']) {
    await expectCardError(
      callRead(db, ctx(mobileActor(TA), NOW), { operation: 'products.get', input: { productId: missingId } }),
      404, 'product_not_found', 'product_missing',
    );
  }
  await expectCardError(
    callRead(db, ctx(mobileActor(TA), NOW), { operation: 'products.get', input: { productId: 'bad id' } }),
    400, 'business_rpc_invalid',
  );
  await expectCardError(
    callRead(db, ctx(mobileActor(TA), NOW), { operation: 'products.get', input: {} }),
    400, 'invalid_mobile_input',
  );

  // categories.list
  const categories = await readMobile(db, TA, 'categories.list', {}, NOW);
  assert.deepEqual(categories, {
    schemaVersion: 1, operation: 'categories.list',
    value: {
      items: [
        { id: 'cat-b', name: 'Alpha' },
        { id: 'cat-a', name: 'beta' },
        { id: 'cat-c', name: 'Gamma' },
      ],
    },
  });

  // home.get: projection, raw stored hero false preserved, legacy + dedup assets.
  const rawProfileBefore = (await db.query(
    "SELECT md5(profile::text) AS hash FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0].hash;
  const home = await readMobile(db, TA, 'home.get', {}, NOW);
  assert.equal(home.schemaVersion, 1);
  assert.equal(home.operation, 'home.get');
  assert.deepEqual(Object.keys(home.value).sort(), ['assets', 'dataVersion', 'featuredProductIds', 'home', 'schemaVersion']);
  assert.equal(home.value.schemaVersion, 2);
  assert.equal(home.value.dataVersion, 5);
  assert.deepEqual(home.value.assets, [assetImgA]);
  assert.equal(home.value.home.schemaVersion, 2);
  assert.deepEqual(home.value.home.moduleOrder, ['business', 'hero', 'categories', 'featured', 'factory', 'cooperation']);
  assert.deepEqual(home.value.home.modules.hero, {
    enabled: true, mediaIds: ['img-a'], name: '商家A', englishName: 'BrandA', slogan: 'SloganA', description: 'DescA',
  });
  assert.equal(home.value.home.modules.business.enabled, true);
  assert.deepEqual(home.value.home.modules.business.items, [{ id: 'biz1', title: '业务一', icon: 'star' }]);
  assert.equal(home.value.home.legacy.description, 'DescA');
  assert.equal(home.value.home.legacy.intro.mediaIds[0], 'img-a');
  assert.ok(home.value.home.legacy.services);
  const rawProfileAfter = (await db.query(
    "SELECT md5(profile::text) AS hash, profile#>'{home,modules,hero,enabled}' AS hero_enabled FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0];
  assert.equal(rawProfileAfter.hash, rawProfileBefore);
  assert.equal(rawProfileAfter.hero_enabled, false);
  const homeB = await readMobile(db, TB, 'home.get', {}, NOW);
  assert.equal(homeB.value.dataVersion, 9);
  assert.equal(homeB.value.home.modules.hero.name, '商家B');
  assert.equal(homeB.value.home.modules.hero.enabled, true);
  assert.deepEqual(homeB.value.assets, []);
  assert.ok(!JSON.stringify(homeB.value).includes('img-a'));
  assert.ok(!JSON.stringify(homeB.value).includes('商家A'));

  // contact.get
  const contact = await readMobile(db, TA, 'contact.get', {}, NOW);
  assert.deepEqual(contact, {
    schemaVersion: 1, operation: 'contact.get',
    value: {
      schemaVersion: 2, name: '联系人A', phone: '13800138000', address: '地址A',
      qrMediaId: 'img-qr', wechatId: 'wxA', assets: [assetImgQr],
    },
  });
  assert.deepEqual(Object.keys(contact.value).sort(), [
    'address', 'assets', 'name', 'phone', 'qrMediaId', 'schemaVersion', 'wechatId',
  ]);
  const contactB = await readMobile(db, TB, 'contact.get', {}, NOW);
  assert.deepEqual(contactB.value, {
    schemaVersion: 2, name: 'B联系人', phone: '13900139000', address: 'B地址',
    qrMediaId: '', wechatId: 'wxB', assets: [],
  });
  assert.ok(!JSON.stringify(contactB.value).includes('联系人A'));

  // media.usage / media.ref
  const usageA = await readMobile(db, TA, 'media.usage', {}, NOW);
  assert.deepEqual(usageA, {
    schemaVersion: 1, operation: 'media.usage',
    value: { usedBytes: 600, reservedBytes: 0, limitBytes: 524_288_000, availableBytes: 524_287_400, reliable: true },
  });
  assert.deepEqual(Object.keys(usageA.value).sort(), [
    'availableBytes', 'limitBytes', 'reliable', 'reservedBytes', 'usedBytes',
  ]);
  const usageB = await readMobile(db, TB, 'media.usage', {}, NOW);
  assert.deepEqual(usageB.value, {
    usedBytes: 999, reservedBytes: 0, limitBytes: 524_288_000, availableBytes: 524_287_001, reliable: true,
  });
  const refImage = await readMobile(db, TA, 'media.ref', { mediaId: 'img-a' }, NOW);
  assert.deepEqual(refImage, { schemaVersion: 1, operation: 'media.ref', value: { ref: refImgA.main } });
  const refVideo = await readMobile(db, TA, 'media.ref', { mediaId: 'vid-a' }, NOW);
  assert.deepEqual(refVideo.value, { ref: refVidA.main });
  for (const missingId of ['img-b', 'no-such']) {
    await expectCardError(
      callRead(db, ctx(mobileActor(TA), NOW), { operation: 'media.ref', input: { mediaId: missingId } }),
      404, 'media_not_found', 'media_missing',
    );
  }
  await expectCardError(
    callRead(db, ctx(mobileActor(TA), NOW), { operation: 'media.ref', input: { mediaId: 'bad id' } }),
    400, 'business_rpc_invalid',
  );
  await expectCardError(
    callRead(db, ctx(mobileActor(TA), NOW), { operation: 'media.ref', input: {} }),
    400, 'invalid_mobile_input',
  );

  // Reset revokes read access.
  await setCredentials(db, admin, {
    merchantId: 'merchant-a', phone: '13800138099', verifierText: verifier('z'), epochText: epoch(), nowMs: NOW,
  });
  await expectCardError(
    callRead(db, ctx(mobileActor(TA), NOW), { operation: 'products.list', input: {} }),
    401, 'mobile_session_required',
  );
});

// ---------------------------------------------------------------------------
// 6. command RPC shell, journal, products and categories
// ---------------------------------------------------------------------------
test('mobile command shell, journal, products and categories', async (t) => {
  const db = await createMobileDatabase(t);
  const admin = adminActor();
  await seedAdmin(db, admin);
  await insertMerchant(db, { id: 'merchant-a', name: '商家A', profile: { name: '商家A' } });
  await insertMerchant(db, { id: 'merchant-b', name: '商家B', profile: { name: '商家B' } });
  await insertTerm(db, { merchantId: 'merchant-a', kind: 'category', id: 'cat-a', name: '分类A' });
  await insertTerm(db, { merchantId: 'merchant-a', kind: 'tag', id: 'tag-1', name: 'Alpha' });
  await insertTerm(db, { merchantId: 'merchant-a', kind: 'tag', id: 'tag-2', name: 'Zeta' });
  await insertTerm(db, { merchantId: 'merchant-b', kind: 'category', id: 'cat-b', name: 'B分类' });
  await insertTerm(db, { merchantId: 'merchant-b', kind: 'tag', id: 'tag-b', name: 'BTag' });
  await insertMedia(db, { id: 'img-a', merchantId: 'merchant-a', bytes: 100 });
  await insertMedia(db, {
    id: 'vid-a', merchantId: 'merchant-a', kind: 'video', contentType: 'video/mp4', bytes: 300,
    objects: { main: mediaObject('merchant-a', 'vid-a', { contentType: 'video/mp4', bytes: 300 }) },
  });
  await insertMedia(db, { id: 'img-b', merchantId: 'merchant-b', bytes: 50 });
  await insertProduct(db, {
    id: 'p-existing', merchantId: 'merchant-a', name: '原名', sku: 'SKU-OLD', description: '旧描述',
    categoryId: 'cat-a', mediaIds: ['img-a'], tagIds: ['tag-2', 'tag-1'], createdAtMs: NOW,
  });
  await insertProduct(db, {
    id: 'bp-existing', merchantId: 'merchant-b', name: 'B原名', sku: 'B-SKU', description: 'B',
    categoryId: 'cat-b', mediaIds: ['img-b'], tagIds: ['tag-b'], createdAtMs: NOW,
  });
  const VA = verifier('a');
  const EA = epoch();
  const VB = verifier('b');
  const EB = epoch();
  await setCredentials(db, admin, { merchantId: 'merchant-a', phone: '13800138000', verifierText: VA, epochText: EA, nowMs: NOW });
  await setCredentials(db, admin, { merchantId: 'merchant-b', phone: '13900139000', verifierText: VB, epochText: EB, nowMs: NOW });
  const TA = hex(81);
  const TB = hex(82);
  await commitLogin(db, { phone: '13800138000', epochText: EA, verifierText: VA, tokenDigest: TA, issuedAtMs: NOW, nowMs: NOW });
  await commitLogin(db, { phone: '13900139000', epochText: EB, verifierText: VB, tokenDigest: TB, issuedAtMs: NOW, nowMs: NOW });
  const versionA = async () => (await db.query(
    "SELECT data_version FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0].data_version;
  const versionB = async () => (await db.query(
    "SELECT data_version FROM card_app.merchants WHERE id='merchant-b'",
  )).rows[0].data_version;
  const assetImgA = { id: 'img-a', kind: 'image', contentType: 'image/png', bytes: 100, hasPoster: false };
  const productBody = (overrides = {}) => ({
    name: '新建一', description: '描述一', categoryId: 'cat-a', mediaIds: ['img-a'], ...overrides,
  });

  // Shell and envelope validation.
  for (const badArgs of [
    null, [], 'bad', {}, { operation: 'unknown', input: {} },
    { operation: 'products.save', input: [] },
    { operation: 'products.save', input: {}, extra: 1 },
  ]) {
    await expectCardError(
      callCommand(db, ctx(mobileActor(TA), NOW), badArgs, JSON_NULL),
      400, 'mobile_rpc_invalid',
    );
  }
  const shellCatArgs = { operation: 'categories.save', input: { categoryId: null, id: 'cat-shell', name: '壳' } };
  for (const badRequest of [JSON_NULL, SQL_NULL, { mode: 'value', value: [] }, { mode: 'value', value: 'x' }, { mode: 'value', value: 7 }]) {
    await expectCardError(
      callCommand(db, ctx(mobileActor(TA), NOW), shellCatArgs, badRequest),
      400, 'mobile_rpc_invalid',
    );
  }
  await expectCardError(
    callCommand(db, ctx(mobileActor(TA), NOW), shellCatArgs, { mode: 'value', value: { requestId: randomUUID() } }),
    400, 'business_rpc_invalid',
  );
  const goodShellReq = envelope('card_mobile_v1_command', shellCatArgs, mobileActor(TA), NOW);
  await expectCardError(
    callCommand(db, ctx(mobileActor(TA), NOW), shellCatArgs, { mode: 'value', value: { ...goodShellReq, extra: 1 } }),
    400, 'business_rpc_invalid',
  );
  await expectCardError(
    callCommand(db, ctx(mobileActor(TA), NOW), shellCatArgs, {
      mode: 'value', value: { ...goodShellReq, requestHash: 'f'.repeat(64) },
    }),
    400, 'business_rpc_invalid',
  );
  const extraActor = { ...mobileActor(TA), merchantId: 'merchant-a' };
  const extraActorArgs = { operation: 'categories.save', input: { categoryId: null, id: 'cat-extra-actor', name: '边界' } };
  const extraActorReq = envelope('card_mobile_v1_command', extraActorArgs, extraActor, NOW);
  const beforeExtraActor = await sqlSnapshot(db, [
    'card_app.catalog_terms', 'card_app.merchants', 'card_app.operation_requests',
  ]);
  await expectCardError(
    callCommand(db, ctx(extraActor, NOW), extraActorArgs, { mode: 'value', value: extraActorReq }),
    400, 'identity_rpc_invalid',
  );
  assert.deepEqual(await sqlSnapshot(db, [
    'card_app.catalog_terms', 'card_app.merchants', 'card_app.operation_requests',
  ]), beforeExtraActor);

  // Authentication failures leave no effects.
  const opCountBeforeAuth = (await db.query('SELECT count(*)::int AS c FROM card_app.operation_requests')).rows[0].c;
  const authFailInput = { productId: null, id: 'p-noauth', product: productBody() };
  await expectCommandError(db, hex(99), 'products.save', authFailInput, 401, 'mobile_session_required');
  await expectCommandError(db, TA, 'products.save', authFailInput, 401, 'mobile_session_required', 'default', {
    nowMs: NOW + SESSION_TTL_MS,
  });
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.catalog_products WHERE id='p-noauth'",
  )).rows[0].c, 0);
  assert.equal((await db.query('SELECT count(*)::int AS c FROM card_app.operation_requests')).rows[0].c, opCountBeforeAuth);
  assert.equal(await versionA(), 0);

  // products.save create with omitted featured/sku/tagIds.
  const createResp = (await commandMobile(db, TA, 'products.save', {
    productId: null, id: 'p-new1', product: productBody(),
  })).response;
  assert.equal(createResp.schemaVersion, 1);
  assert.equal(createResp.operation, 'products.save');
  assert.deepEqual(Object.keys(createResp.value).sort(), ['dataVersion', 'product']);
  assert.equal(createResp.value.dataVersion, 1);
  assert.equal(createResp.value.dataVersion, await versionA());
  assert.equal(createResp.value.product.featured, false);
  assert.deepEqual(createResp.value.product, {
    id: 'p-new1', name: '新建一', sku: '', description: '描述一', categoryId: 'cat-a',
    tagIds: [], mediaIds: ['img-a'], archived: false, assets: [assetImgA], featured: false,
  });
  const newRow = (await db.query(
    "SELECT * FROM card_app.catalog_products WHERE merchant_id='merchant-a' AND id='p-new1'",
  )).rows[0];
  assert.equal(newRow.sku, '');
  assert.deepEqual(newRow.tag_ids, []);
  assert.equal(newRow.category_id, 'cat-a');
  assert.equal(newRow.archived, false);
  assert.equal(newRow.deleted_at, null);
  assert.equal(newRow.created_at.getTime(), NOW);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.mobile_featured_links WHERE merchant_id='merchant-a' AND product_id='p-new1'",
  )).rows[0].c, 0);

  // Update preserves omitted sku/tagIds raw order.
  const updateResp = (await commandMobile(db, TA, 'products.save', {
    productId: 'p-existing', id: 'p-existing',
    product: productBody({ name: '改名旧款', description: '新描述' }),
  })).response;
  assert.equal(updateResp.value.product.name, '改名旧款');
  assert.equal(updateResp.value.product.sku, 'SKU-OLD');
  assert.deepEqual(updateResp.value.product.tagIds, ['tag-1', 'tag-2']);
  assert.equal(updateResp.value.product.featured, false);
  assert.equal(updateResp.value.dataVersion, await versionA());
  assert.equal(updateResp.value.dataVersion, 2);
  const existingRow = (await db.query(
    "SELECT sku,tag_ids,name,description FROM card_app.catalog_products WHERE merchant_id='merchant-a' AND id='p-existing'",
  )).rows[0];
  assert.equal(existingRow.sku, 'SKU-OLD');
  assert.deepEqual(existingRow.tag_ids, ['tag-2', 'tag-1']);
  assert.equal(existingRow.name, '改名旧款');
  assert.equal(existingRow.description, '新描述');

  const overrideResp = (await commandMobile(db, TA, 'products.save', {
    productId: 'p-existing', id: 'p-existing',
    product: productBody({ name: '显式覆盖', sku: 'SKU-NEW', tagIds: ['tag-1'] }),
  })).response;
  assert.equal(overrideResp.value.product.sku, 'SKU-NEW');
  assert.deepEqual(overrideResp.value.product.tagIds, ['tag-1']);
  assert.equal(overrideResp.value.dataVersion, await versionA());
  const overrideRow = (await db.query(
    "SELECT sku,tag_ids FROM card_app.catalog_products WHERE merchant_id='merchant-a' AND id='p-existing'",
  )).rows[0];
  assert.equal(overrideRow.sku, 'SKU-NEW');
  assert.deepEqual(overrideRow.tag_ids, ['tag-1']);

  // Update/link sync with featured omitted.
  const linkedResp = (await commandMobile(db, TA, 'products.save', {
    productId: null, id: 'p-link', product: productBody({ name: '联动原', description: '旧' }), featured: true,
  })).response;
  assert.equal(linkedResp.value.product.featured, true);
  assert.equal(linkedResp.value.dataVersion, await versionA());
  const linkedItemRow = (await db.query(
    "SELECT item_id FROM card_app.mobile_featured_links WHERE merchant_id='merchant-a' AND product_id='p-link'",
  )).rows[0];
  assert.ok(linkedItemRow?.item_id);
  const linkedUpdate = (await commandMobile(db, TA, 'products.save', {
    productId: 'p-link', id: 'p-link', product: productBody({ name: '联动改', description: '新' }),
  })).response;
  assert.equal(linkedUpdate.value.product.featured, true);
  assert.equal(linkedUpdate.value.dataVersion, await versionA());
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.mobile_featured_links WHERE product_id='p-link'",
  )).rows[0].c, 1);
  const linkedHome = (await db.query(
    "SELECT profile#>'{home,modules,featured,items}' AS items FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0].items;
  const linkedHomeItem = linkedHome.find(item => item.id === linkedItemRow.item_id);
  assert.equal(linkedHomeItem.title, '联动改');
  assert.equal(linkedHomeItem.description, '新');

  // products.save negatives (with rollback checks).
  const versionBeforeBad = await versionA();
  for (const [input, status, code, messageKey] of [
    [{ productId: 'p-existing', id: 'other', product: productBody() }, 400, 'invalid_mobile_input', 'default'],
    [{ productId: 'missing', id: 'missing', product: productBody() }, 404, 'product_not_found', 'product_missing'],
    [{ productId: 'bp-existing', id: 'bp-existing', product: productBody() }, 404, 'product_not_found', 'product_missing'],
    [{ productId: null, id: 'p-badmedia', product: productBody({ mediaIds: ['img-b'] }) }, 400, 'invalid_input', 'media_missing_or_kind'],
    [{ productId: null, id: 'p-badmedia', product: productBody({ mediaIds: ['vid-a'] }) }, 400, 'invalid_input', 'media_missing_or_kind'],
    [{ productId: null, id: 'p-badmedia', product: productBody({ mediaIds: ['nope'] }) }, 400, 'invalid_input', 'media_missing_or_kind'],
    [{ productId: null, id: 'p-badcat', product: productBody({ categoryId: 'cat-b' }) }, 400, 'business_rpc_invalid', 'default'],
    [{ productId: null, id: 'p-badcat', product: productBody({ categoryId: 'no-cat' }) }, 400, 'business_rpc_invalid', 'default'],
    [{ productId: null, id: 'p-badtag', product: productBody({ tagIds: ['tag-b'] }) }, 400, 'business_rpc_invalid', 'default'],
    [{ productId: null, id: 'p-badtag', product: productBody({ tagIds: ['no-tag'] }) }, 400, 'business_rpc_invalid', 'default'],
    [{ productId: null, id: 'p-inject', product: productBody(), merchantId: 'merchant-b' }, 400, 'invalid_mobile_input', 'default'],
    [{ productId: null, id: 'p-extra', product: { ...productBody(), archived: true } }, 400, 'invalid_mobile_input', 'default'],
    [{ productId: null, id: 'p-missingkey', product: { description: '', categoryId: 'cat-a', mediaIds: ['img-a'] } }, 400, 'invalid_mobile_input', 'default'],
    [{ productId: null, id: 'p-type', product: productBody({ name: 123 }) }, 400, 'business_rpc_invalid', 'default'],
    [{ productId: null, id: 'bad id', product: productBody() }, 400, 'business_rpc_invalid', 'default'],
  ]) {
    await expectCommandError(db, TA, 'products.save', input, status, code, messageKey);
  }
  assert.equal(await versionA(), versionBeforeBad);
  for (const id of ['p-badmedia', 'p-badcat', 'p-badtag', 'p-inject', 'p-extra', 'p-missingkey', 'p-type']) {
    assert.equal((await db.query(
      'SELECT count(*)::int AS c FROM card_app.catalog_products WHERE id=$1', [id],
    )).rows[0].c, 0, id);
  }
  const failedArgs = { operation: 'products.save', input: { productId: null, id: 'p-fail-journal', product: productBody({ categoryId: 'no-cat' }) } };
  const failedReq = envelope('card_mobile_v1_command', failedArgs, mobileActor(TA), NOW);
  await expectCardError(
    callCommand(db, ctx(mobileActor(TA), NOW), failedArgs, { mode: 'value', value: failedReq }),
    400, 'business_rpc_invalid',
  );
  assert.equal((await db.query(
    'SELECT count(*)::int AS c FROM card_app.operation_requests WHERE request_id=$1', [failedReq.requestId],
  )).rows[0].c, 0);

  // products.archive
  for (const badInput of [
    { productId: 'p-new1', archived: 'true' },
    { productId: 'p-new1' },
    { productId: 'p-new1', archived: true, extra: 1 },
  ]) {
    await expectCommandError(db, TA, 'products.archive', badInput, 400, 'invalid_mobile_input');
  }
  for (const missingId of ['bp-existing', 'missing']) {
    await expectCommandError(db, TA, 'products.archive', { productId: missingId, archived: true },
      404, 'product_not_found', 'product_missing');
  }
  const archiveVersionBefore = await versionA();
  const archiveTrue = (await commandMobile(db, TA, 'products.archive', {
    productId: 'p-link', archived: true,
  })).response;
  assert.equal(archiveTrue.value.product.archived, true);
  assert.equal(archiveTrue.value.product.featured, false);
  assert.equal(archiveTrue.value.dataVersion, await versionA());
  assert.ok(archiveTrue.value.dataVersion >= archiveVersionBefore + 2);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.mobile_featured_links WHERE product_id='p-link'",
  )).rows[0].c, 0);
  const archiveFalse = (await commandMobile(db, TA, 'products.archive', {
    productId: 'p-link', archived: false,
  })).response;
  assert.equal(archiveFalse.value.product.archived, false);
  assert.equal(archiveFalse.value.product.featured, false);
  assert.equal(archiveFalse.value.dataVersion, await versionA());
  assert.equal(archiveFalse.value.dataVersion, archiveTrue.value.dataVersion + 1);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.mobile_featured_links WHERE product_id='p-link'",
  )).rows[0].c, 0);
  const homeAfterArchiveFalse = (await db.query(
    "SELECT profile#>'{home,modules,featured,items}' AS items FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0].items;
  assert.ok(!Array.isArray(homeAfterArchiveFalse) || !homeAfterArchiveFalse.some(item => item.id === linkedItemRow.item_id));

  // products.delete
  await expectCommandError(db, TA, 'products.delete', { productId: 123 }, 400, 'business_rpc_invalid');
  for (const badInput of [{}, { productId: 'p-new1', extra: 1 }]) {
    await expectCommandError(db, TA, 'products.delete', badInput, 400, 'invalid_mobile_input');
  }
  await expectCommandError(db, TA, 'products.delete', { productId: 'bp-existing' },
    404, 'product_not_found', 'product_missing');
  const deleteVersionBefore = await versionA();
  const deleteNew = (await commandMobile(db, TA, 'products.delete', { productId: 'p-new1' })).response;
  assert.deepEqual(Object.keys(deleteNew.value).sort(), ['dataVersion', 'id']);
  assert.equal(deleteNew.value.id, 'p-new1');
  assert.equal(deleteNew.value.dataVersion, await versionA());
  assert.equal(deleteNew.value.dataVersion, deleteVersionBefore + 1);
  const deletedRow = (await db.query(
    "SELECT deleted_at FROM card_app.catalog_products WHERE merchant_id='merchant-a' AND id='p-new1'",
  )).rows[0];
  assert.equal(deletedRow.deleted_at.getTime(), NOW);
  await expectCardError(
    callRead(db, ctx(mobileActor(TA), NOW), { operation: 'products.get', input: { productId: 'p-new1' } }),
    404, 'product_not_found', 'product_missing',
  );
  await expectCommandError(db, TA, 'products.delete', { productId: 'p-new1' },
    404, 'product_not_found', 'product_missing');
  await expectCommandError(db, TA, 'products.save', {
    productId: 'p-new1', id: 'p-new1', product: productBody(),
  }, 404, 'product_not_found', 'product_missing');
  await expectCommandError(db, TA, 'products.archive', { productId: 'p-new1', archived: true },
    404, 'product_not_found', 'product_missing');

  // Re-link p-link, then delete removes link and home item.
  await commandMobile(db, TA, 'products.save', {
    productId: 'p-link', id: 'p-link', product: productBody({ name: '联动二', description: '二' }), featured: true,
  });
  const relinkedItem = (await db.query(
    "SELECT item_id FROM card_app.mobile_featured_links WHERE product_id='p-link'",
  )).rows[0].item_id;
  const deleteLinkVersion = await versionA();
  const deleteLink = (await commandMobile(db, TA, 'products.delete', { productId: 'p-link' })).response;
  assert.equal(deleteLink.value.dataVersion, await versionA());
  assert.ok(deleteLink.value.dataVersion >= deleteLinkVersion + 2);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.mobile_featured_links WHERE product_id='p-link'",
  )).rows[0].c, 0);
  const homeAfterDeleteLink = (await db.query(
    "SELECT profile#>'{home,modules,featured,items}' AS items FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0].items;
  assert.ok(!Array.isArray(homeAfterDeleteLink) || !homeAfterDeleteLink.some(item => item.id === relinkedItem));

  // categories.save
  const catVersionBefore = await versionA();
  const catCreate = (await commandMobile(db, TA, 'categories.save', {
    categoryId: null, id: 'cat-new', name: '新分类',
  })).response;
  assert.deepEqual(catCreate, {
    schemaVersion: 1, operation: 'categories.save', value: { id: 'cat-new', name: '新分类' },
  });
  assert.equal(await versionA(), catVersionBefore + 1);
  const catRow = (await db.query(
    "SELECT kind,name FROM card_app.catalog_terms WHERE merchant_id='merchant-a' AND id='cat-new'",
  )).rows[0];
  assert.deepEqual(catRow, { kind: 'category', name: '新分类' });
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.catalog_terms WHERE merchant_id='merchant-a' AND kind='tag' AND id='cat-new'",
  )).rows[0].c, 0);
  await commandMobile(db, TA, 'categories.save', { categoryId: null, id: 'cat-dup', name: 'Dress' });
  const catVersionDup = await versionA();
  await expectCommandError(db, TA, 'categories.save', { categoryId: null, id: 'cat-dup2', name: 'dress' },
    409, 'duplicate_term', 'duplicate_category');
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.catalog_terms WHERE merchant_id='merchant-a' AND id='cat-dup2'",
  )).rows[0].c, 0);
  assert.equal(await versionA(), catVersionDup);
  const versionBeforeB = await versionB();
  const catB = (await commandMobile(db, TB, 'categories.save', {
    categoryId: null, id: 'b-dress', name: 'Dress',
  })).response;
  assert.deepEqual(catB.value, { id: 'b-dress', name: 'Dress' });
  assert.equal(await versionB(), versionBeforeB + 1);
  const catUpdate = (await commandMobile(db, TA, 'categories.save', {
    categoryId: 'cat-new', id: 'cat-new', name: '改名分类',
  })).response;
  assert.deepEqual(catUpdate.value, { id: 'cat-new', name: '改名分类' });
  assert.equal((await db.query(
    "SELECT name FROM card_app.catalog_terms WHERE merchant_id='merchant-a' AND kind='category' AND id='cat-new'",
  )).rows[0].name, '改名分类');
  await expectCommandError(db, TA, 'categories.save', { categoryId: 'missing', id: 'missing', name: '改名' },
    404, 'term_not_found', 'category_missing');
  await expectCommandError(db, TA, 'categories.save', { categoryId: 'cat-new', id: 'cat-other', name: '改名' },
    400, 'business_rpc_invalid');
  await expectCommandError(db, TA, 'categories.save', { categoryId: 'cat-new', id: 'cat-new', name: 'dress' },
    409, 'duplicate_term', 'duplicate_category');
  for (const badInput of [
    { categoryId: null, id: 'cat-x', name: 'X', type: 'category' },
    { categoryId: null, id: 'cat-x' },
    { categoryId: null, id: 'bad id', name: 'X' },
    { categoryId: null, id: 'cat-x', name: ' X' },
  ]) {
    await expectCommandError(db, TA, 'categories.save', badInput, 400,
      badInput.id === 'bad id' || badInput.name === ' X' ? 'business_rpc_invalid' : 'invalid_mobile_input');
  }

  // categories.delete
  await commandMobile(db, TA, 'categories.save', { categoryId: null, id: 'cat-soft', name: '软删分类' });
  await commandMobile(db, TA, 'products.save', {
    productId: null, id: 'p-soft', product: productBody({ name: '软删产品', categoryId: 'cat-soft' }),
  });
  await commandMobile(db, TA, 'products.delete', { productId: 'p-soft' });
  await expectCommandError(db, TA, 'categories.delete', { categoryId: 'cat-soft' }, 409, 'category_in_use');
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.catalog_terms WHERE merchant_id='merchant-a' AND kind='category' AND id='cat-soft'",
  )).rows[0].c, 1);
  const deleteCatVersion = await versionA();
  const catDelete = (await commandMobile(db, TA, 'categories.delete', { categoryId: 'cat-new' })).response;
  assert.deepEqual(catDelete, {
    schemaVersion: 1, operation: 'categories.delete', value: { id: 'cat-new' },
  });
  assert.equal(await versionA(), deleteCatVersion + 1);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.catalog_terms WHERE merchant_id='merchant-a' AND id='cat-new'",
  )).rows[0].c, 0);
  await expectCommandError(db, TA, 'categories.delete', { categoryId: 'b-dress' },
    404, 'term_not_found', 'category_missing');
  await expectCommandError(db, TA, 'categories.delete', { categoryId: 'missing' },
    404, 'term_not_found', 'category_missing');
  for (const badInput of [{}, { categoryId: 5 }, { categoryId: 'cat-soft', extra: 1 }]) {
    await expectCommandError(db, TA, 'categories.delete', badInput, 400, 'invalid_mobile_input');
  }

  // Journal replay, hash conflict, auth-before-replay, no error journal rows.
  const jr = await commandMobile(db, TA, 'categories.save', {
    categoryId: null, id: 'cat-journal', name: '日志分类',
  });
  const journalVersion = await versionA();
  const jrReplay = await callCommand(db, ctx(mobileActor(TA), NOW + 1000), jr.args, {
    mode: 'value', value: jr.req,
  });
  assert.deepEqual(jrReplay, jr.response);
  assert.equal(await versionA(), journalVersion);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.catalog_terms WHERE merchant_id='merchant-a' AND id='cat-journal'",
  )).rows[0].c, 1);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.operation_requests WHERE request_id=$1", [jr.req.requestId],
  )).rows[0].c, 1);
  const conflictArgs = { operation: 'categories.save', input: { categoryId: null, id: 'cat-conflict', name: '冲突' } };
  const conflictReq = envelope('card_mobile_v1_command', conflictArgs, mobileActor(TA), NOW, jr.req.requestId);
  await expectCardError(
    callCommand(db, ctx(mobileActor(TA), NOW), conflictArgs, { mode: 'value', value: conflictReq }),
    409, 'idempotency_conflict',
  );
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.catalog_terms WHERE merchant_id='merchant-a' AND id='cat-conflict'",
  )).rows[0].c, 0);
  assert.equal(await versionA(), journalVersion);
  const badCanonArgs = { operation: 'categories.save', input: { categoryId: null, id: 'cat-badcanon', name: '坏文本' } };
  const badCanonReq = envelope('card_mobile_v1_command', badCanonArgs, mobileActor(TA), NOW);
  badCanonReq.canonicalText = '{not-json';
  badCanonReq.requestHash = sha256Hex(badCanonReq.canonicalText);
  await expectCardError(
    callCommand(db, ctx(mobileActor(TA), NOW), badCanonArgs, { mode: 'value', value: badCanonReq }),
    400, 'business_rpc_invalid',
  );

  const jr2 = await commandMobile(db, TA, 'categories.save', {
    categoryId: null, id: 'cat-journal2', name: '日志分类2',
  });
  const versionBeforeReset = await versionA();
  await setCredentials(db, admin, {
    merchantId: 'merchant-a', phone: '13800138088', verifierText: verifier('r'), epochText: epoch(), nowMs: NOW + 1000,
  });
  await expectCardError(
    callCommand(db, ctx(mobileActor(TA), NOW + 2000), jr2.args, { mode: 'value', value: jr2.req }),
    401, 'mobile_session_required',
  );
  assert.equal(await versionA(), versionBeforeReset);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.catalog_terms WHERE merchant_id='merchant-a' AND id='cat-journal2'",
  )).rows[0].c, 1);
});

// ---------------------------------------------------------------------------
// 7. home module/layout/contact, hero always-on and CAS
// ---------------------------------------------------------------------------
test('home module/layout/contact, hero always-on and CAS', async (t) => {
  const db = await createMobileDatabase(t);
  const admin = adminActor();
  await seedAdmin(db, admin);
  await insertMerchant(db, {
    id: 'merchant-a', name: '商家A', dataVersion: 2,
    profile: {
      name: '商家A', englishName: 'EN', slogan: '旧标语', description: '旧简介',
      home: { modules: { hero: { enabled: false, mediaIds: ['img-a'] } } },
    },
  });
  const storedModulesB = {
    hero: { enabled: false, mediaIds: [] },
    business: { enabled: false, items: [{ id: 'b-x', title: '旧业务', icon: 'x' }] },
    categories: { enabled: true, items: [{ id: 'c-x', title: '旧品类', description: '', mediaIds: [] }] },
    featured: { enabled: true, items: [{ id: 'f-x', title: '旧主打', description: '', mediaIds: [] }] },
    factory: { enabled: true, title: '旧厂', description: '旧', mediaIds: [] },
    cooperation: { enabled: true, items: [{ id: 'co-x', title: '旧合作', description: '旧说明' }] },
  };
  await insertMerchant(db, {
    id: 'merchant-b', name: '商家B', dataVersion: 7,
    profile: {
      name: '商家B', englishName: 'BEN', slogan: 'B标', description: 'B简',
      home: {
        moduleOrder: ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'],
        modules: storedModulesB,
      },
    },
  });
  const assetImgA = await insertMedia(db, { id: 'img-a', merchantId: 'merchant-a', bytes: 100 });
  await insertMedia(db, {
    id: 'vid-a', merchantId: 'merchant-a', kind: 'video', contentType: 'video/mp4', bytes: 300,
    objects: { main: mediaObject('merchant-a', 'vid-a', { contentType: 'video/mp4', bytes: 300 }) },
  });
  await insertMedia(db, { id: 'img-b', merchantId: 'merchant-b', bytes: 50 });
  const VA = verifier('a');
  const EA = epoch();
  const VB = verifier('b');
  const EB = epoch();
  await setCredentials(db, admin, { merchantId: 'merchant-a', phone: '13800138000', verifierText: VA, epochText: EA, nowMs: NOW });
  await setCredentials(db, admin, { merchantId: 'merchant-b', phone: '13900139000', verifierText: VB, epochText: EB, nowMs: NOW });
  const TA = hex(91);
  const TB = hex(92);
  await commitLogin(db, { phone: '13800138000', epochText: EA, verifierText: VA, tokenDigest: TA, issuedAtMs: NOW, nowMs: NOW });
  await commitLogin(db, { phone: '13900139000', epochText: EB, verifierText: VB, tokenDigest: TB, issuedAtMs: NOW, nowMs: NOW });
  const versionA = async () => (await db.query(
    "SELECT data_version FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0].data_version;
  const versionB = async () => (await db.query(
    "SELECT data_version FROM card_app.merchants WHERE id='merchant-b'",
  )).rows[0].data_version;
  const assetImgAObject = { id: 'img-a', kind: 'image', contentType: 'image/png', bytes: 100, hasPoster: false };

  async function saveModule(token, moduleId, module, expectedDataVersion, options) {
    return (await commandMobile(db, token, 'home.module.save', {
      moduleId, expectedDataVersion, module,
    }, options)).response.value;
  }
  async function saveLayout(token, moduleOrder, visibility, expectedDataVersion, options) {
    return (await commandMobile(db, token, 'home.layout.save', {
      expectedDataVersion, moduleOrder, visibility,
    }, options)).response.value;
  }
  async function saveContact(token, contact, options) {
    return (await commandMobile(db, token, 'contact.save', contact, options)).response;
  }

  // Initial legacy projection: stored hero=false projected as true without writing.
  const initialHome = await readMobile(db, TA, 'home.get', {}, NOW);
  assert.equal(initialHome.value.dataVersion, 2);
  assert.equal(initialHome.value.home.modules.hero.enabled, true);
  assert.equal(initialHome.value.home.modules.hero.name, '商家A');
  const rawHeroBefore = (await db.query(
    "SELECT profile#>'{home,modules,hero,enabled}' AS enabled FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0].enabled;
  assert.equal(rawHeroBefore, false);

  // Non-hero module save with CAS.
  const businessModule = { enabled: true, items: [{ id: 'b1', title: '业务一', icon: 'star' }] };
  const savedBusiness = await saveModule(TA, 'business', businessModule, 2);
  assert.equal(savedBusiness.schemaVersion, 2);
  assert.equal(savedBusiness.dataVersion, 3);
  assert.equal(savedBusiness.dataVersion, await versionA());
  assert.deepEqual(savedBusiness.home.modules.business, businessModule);
  assert.equal(savedBusiness.home.modules.hero.enabled, true);
  assert.equal(savedBusiness.home.modules.hero.name, '商家A');
  assert.deepEqual(savedBusiness.assets, [assetImgAObject]);
  const storedAfterBusiness = (await db.query(
    "SELECT profile->>'description' AS description, profile#>'{home,modules,hero}' AS hero FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0];
  assert.equal(storedAfterBusiness.description, '旧简介');
  assert.equal(storedAfterBusiness.hero.enabled, true);
  assert.equal('name' in storedAfterBusiness.hero, false);
  assert.equal('englishName' in storedAfterBusiness.hero, false);
  assert.equal('slogan' in storedAfterBusiness.hero, false);
  assert.equal('description' in storedAfterBusiness.hero, false);

  const snapshotBeforeCas = await sqlSnapshot(db, ['card_app.merchants', 'card_app.catalog_products']);
  await expectCommandError(db, TA, 'home.module.save', {
    moduleId: 'business', expectedDataVersion: 2, module: businessModule,
  }, 409, 'business_source_changed');
  assert.equal(await versionA(), 3);
  assert.deepEqual(await sqlSnapshot(db, ['card_app.merchants', 'card_app.catalog_products']), snapshotBeforeCas);

  const snapshotBeforeInvalid = await sqlSnapshot(db, ['card_app.merchants']);
  for (const [input, code] of [
    [{ moduleId: 'unknown', expectedDataVersion: 3, module: { enabled: true } }, 'business_rpc_invalid'],
    [{ moduleId: 'business', expectedDataVersion: 3, module: { enabled: true, items: [], extra: 1 } }, 'business_rpc_invalid'],
    [{ moduleId: 'business', expectedDataVersion: 3, module: { enabled: true } }, 'business_rpc_invalid'],
    [{ moduleId: 'hero', expectedDataVersion: 3, module: { enabled: true, name: '商家A', englishName: '', slogan: '', description: '', mediaIds: ['img-b'] } }, 'invalid_input'],
    [{ moduleId: 'featured', expectedDataVersion: 3, module: { enabled: true, items: [{ id: 'f-bad', title: '坏', description: '', mediaIds: ['vid-a'] }] } }, 'invalid_input'],
  ]) {
    await expectCommandError(db, TA, 'home.module.save', input, 400, code,
      code === 'invalid_input' ? 'media_missing_or_kind' : 'default');
  }
  assert.equal(await versionA(), 3);
  assert.deepEqual(await sqlSnapshot(db, ['card_app.merchants']), snapshotBeforeInvalid);

  // Hero cannot be disabled.
  await expectCommandError(db, TA, 'home.module.save', {
    moduleId: 'hero', expectedDataVersion: 3,
    module: { enabled: false, name: '商家A', englishName: 'EN', slogan: '', description: '', mediaIds: [] },
  }, 400, 'business_rpc_invalid');
  assert.equal(await versionA(), 3);

  // Legal hero save updates profile text and strips redundant stored keys.
  const heroModule = {
    enabled: true, name: '新商家名A', englishName: 'NewEN', slogan: '新标语', description: '新简介', mediaIds: ['img-a'],
  };
  const savedHero = await saveModule(TA, 'hero', heroModule, 3);
  assert.equal(savedHero.dataVersion, 4);
  assert.equal(savedHero.dataVersion, await versionA());
  assert.deepEqual(savedHero.home.modules.hero, heroModule);
  assert.deepEqual(savedHero.assets, [assetImgAObject]);
  const storedHero = (await db.query(
    `SELECT profile->>'name' AS name, profile->>'englishName' AS english_name, profile->>'slogan' AS slogan,
       profile->>'description' AS description, profile#>'{home,modules,hero}' AS hero
     FROM card_app.merchants WHERE id='merchant-a'`,
  )).rows[0];
  assert.equal(storedHero.name, '新商家名A');
  assert.equal(storedHero.english_name, 'NewEN');
  assert.equal(storedHero.slogan, '新标语');
  assert.equal(storedHero.description, '新简介');
  assert.deepEqual(storedHero.hero, { enabled: true, mediaIds: ['img-a'] });
  const homeAfterHero = await readMobile(db, TA, 'home.get', {}, NOW);
  assert.deepEqual(homeAfterHero.value, savedHero);

  // Layout validation and save.
  const layoutOrder = ['featured', 'hero', 'business', 'factory', 'categories', 'cooperation'];
  const layoutVisibility = {
    hero: true, business: false, categories: true, featured: true, factory: true, cooperation: false,
  };
  const snapshotBeforeLayout = await sqlSnapshot(db, ['card_app.merchants']);
  await expectCardError(
    saveLayout(TA, ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'],
      { ...layoutVisibility, hero: false }, 4),
    400, 'business_rpc_invalid',
  );
  await expectCardError(saveLayout(TA, ['hero', 'business'], layoutVisibility, 4), 400, 'business_rpc_invalid');
  assert.equal(await versionA(), 4);
  assert.deepEqual(await sqlSnapshot(db, ['card_app.merchants']), snapshotBeforeLayout);
  const savedLayout = await saveLayout(TA, layoutOrder, layoutVisibility, 4);
  assert.equal(savedLayout.dataVersion, 5);
  assert.equal(savedLayout.dataVersion, await versionA());
  assert.deepEqual(savedLayout.home.moduleOrder, layoutOrder);
  assert.equal(savedLayout.home.modules.hero.enabled, true);
  assert.equal(savedLayout.home.modules.business.enabled, false);
  assert.equal(savedLayout.home.modules.categories.enabled, true);
  assert.equal(savedLayout.home.modules.featured.enabled, true);
  assert.equal(savedLayout.home.modules.factory.enabled, true);
  assert.equal(savedLayout.home.modules.cooperation.enabled, false);
  assert.deepEqual(savedLayout.home.modules.business.items, businessModule.items);
  const storedAfterLayout = (await db.query(
    "SELECT profile->>'name' AS name, profile#>'{home,modules,hero}' AS hero FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0];
  assert.equal(storedAfterLayout.name, '新商家名A');
  assert.deepEqual(storedAfterLayout.hero, { enabled: true, mediaIds: ['img-a'] });

  // contact.save v2 strict validation and exact projection.
  const contactInput = {
    schemaVersion: 2, name: '联系人新', phone: '13800138000', address: '新地址', qrMediaId: 'img-a', wechatId: 'wx-new',
  };
  const versionBeforeContact = await versionA();
  const savedContact = await saveContact(TA, contactInput);
  assert.deepEqual(savedContact, {
    schemaVersion: 1, operation: 'contact.save',
    value: {
      schemaVersion: 2, name: '联系人新', phone: '13800138000', address: '新地址',
      qrMediaId: 'img-a', wechatId: 'wx-new', assets: [assetImgAObject],
    },
  });
  assert.equal(await versionA(), versionBeforeContact + 1);
  const contactGetAfter = await readMobile(db, TA, 'contact.get', {}, NOW);
  assert.deepEqual(contactGetAfter.value, savedContact.value);
  const contactStored = (await db.query(
    "SELECT contact FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0].contact;
  assert.deepEqual(contactStored, contactInput);
  const versionAfterGoodContact = await versionA();
  const contactSnapshot = await sqlSnapshot(db, ['card_app.merchants']);
  for (const [input, code, messageKey] of [
    [{ ...contactInput, schemaVersion: 1 }, 'invalid_mobile_input', 'default'],
    [{ ...contactInput, schemaVersion: '2' }, 'invalid_mobile_input', 'default'],
    [{ ...contactInput, extra: 1 }, 'invalid_mobile_input', 'default'],
    [{ schemaVersion: 2, name: '联系人新', phone: '13800138000', address: '新地址', qrMediaId: 'img-a' }, 'invalid_mobile_input', 'default'],
    [{ ...contactInput, phone: 'abc' }, 'business_rpc_invalid', 'default'],
    [{ ...contactInput, name: '名'.repeat(101) }, 'business_rpc_invalid', 'default'],
    [{ ...contactInput, wechatId: 'w'.repeat(81) }, 'business_rpc_invalid', 'default'],
    [{ ...contactInput, qrMediaId: 'img-b' }, 'invalid_input', 'media_missing_or_kind'],
    [{ ...contactInput, qrMediaId: 'no-qr' }, 'invalid_input', 'media_missing_or_kind'],
    [{ ...contactInput, qrMediaId: 'vid-a' }, 'invalid_input', 'media_missing_or_kind'],
  ]) {
    await expectCommandError(db, TA, 'contact.save', input, 400, code, messageKey);
  }
  assert.equal(await versionA(), versionAfterGoodContact);
  assert.deepEqual(await sqlSnapshot(db, ['card_app.merchants']), contactSnapshot);

  // Legacy raw hero=false on merchant B normalizes when saving a non-hero module,
  // preserving the other five modules' enabled/items.
  const homeBRaw = await readMobile(db, TB, 'home.get', {}, NOW);
  assert.equal(homeBRaw.value.home.modules.hero.enabled, true);
  assert.equal((await db.query(
    "SELECT profile#>'{home,modules,hero,enabled}' AS enabled FROM card_app.merchants WHERE id='merchant-b'",
  )).rows[0].enabled, false);
  const newBusinessB = { enabled: true, items: [{ id: 'b2', title: '新业务', icon: 'star' }] };
  const savedBusinessB = await saveModule(TB, 'business', newBusinessB, 7);
  assert.equal(savedBusinessB.dataVersion, 8);
  assert.equal(savedBusinessB.dataVersion, await versionB());
  assert.equal(savedBusinessB.home.modules.hero.enabled, true);
  assert.equal(savedBusinessB.home.modules.hero.name, '商家B');
  const storedB = (await db.query(
    `SELECT profile#>'{home,modules,hero}' AS hero, profile#>'{home,modules,business}' AS business,
       profile#>'{home,modules,categories}' AS categories, profile#>'{home,modules,featured}' AS featured,
       profile#>'{home,modules,factory}' AS factory, profile#>'{home,modules,cooperation}' AS cooperation
     FROM card_app.merchants WHERE id='merchant-b'`,
  )).rows[0];
  assert.deepEqual(storedB.hero, { enabled: true, mediaIds: [] });
  assert.deepEqual(storedB.business, newBusinessB);
  assert.deepEqual(storedB.categories, storedModulesB.categories);
  assert.deepEqual(storedB.featured, storedModulesB.featured);
  assert.deepEqual(storedB.factory, storedModulesB.factory);
  assert.deepEqual(storedB.cooperation, storedModulesB.cooperation);
});

// ---------------------------------------------------------------------------
// 8. Featured linkage core, UTF-16, manual items, full limit, archive/delete
// ---------------------------------------------------------------------------
test('featured linkage core, UTF-16, manual items, full limit and cleanup', async (t) => {
  const db = await createMobileDatabase(t);
  const admin = adminActor();
  await seedAdmin(db, admin);
  await insertMerchant(db, {
    id: 'merchant-a', name: '商家A', dataVersion: 2,
    profile: { name: '商家A', englishName: '', slogan: '', description: '' },
  });
  await insertMerchant(db, { id: 'merchant-b', name: '商家B', dataVersion: 10, profile: { name: '商家B' } });
  await insertMedia(db, { id: 'img-1', merchantId: 'merchant-a', bytes: 100 });
  await insertMedia(db, { id: 'img-2', merchantId: 'merchant-a', bytes: 120 });
  await insertMedia(db, {
    id: 'img-video', merchantId: 'merchant-a', kind: 'video', contentType: 'video/mp4', bytes: 300,
    objects: { main: mediaObject('merchant-a', 'img-video', { contentType: 'video/mp4', bytes: 300 }) },
  });
  await insertMedia(db, { id: 'img-b', merchantId: 'merchant-b', bytes: 50 });
  const VA = verifier('a');
  const EA = epoch();
  await setCredentials(db, admin, { merchantId: 'merchant-a', phone: '13800138000', verifierText: VA, epochText: EA, nowMs: NOW });
  const TA = hex(95);
  await commitLogin(db, { phone: '13800138000', epochText: EA, verifierText: VA, tokenDigest: TA, issuedAtMs: NOW, nowMs: NOW });

  const dbVersion = async () => (await db.query(
    "SELECT data_version FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0].data_version;
  const readHome = async () => (await readMobile(db, TA, 'home.get', {}, NOW)).value;
  const featuredItems = async () => (await readHome()).home.modules.featured.items;
  const links = async () => (await db.query(
    `SELECT product_id,item_id FROM card_app.mobile_featured_links
     WHERE merchant_id='merchant-a' ORDER BY product_id`,
  )).rows;
  const linksByProduct = async () => Object.fromEntries((await links()).map(r => [r.product_id, r.item_id]));
  async function expectParity(value) {
    const current = await dbVersion();
    assert.equal(value.dataVersion, current);
    assert.equal((await readHome()).dataVersion, current);
    return current;
  }
  async function saveProduct(input, options) {
    const result = await commandMobile(db, TA, 'products.save', input, options);
    assert.equal(result.response.schemaVersion, 1);
    assert.equal(result.response.operation, 'products.save');
    return result.response.value;
  }
  async function archiveProduct(productId, archived, options) {
    const result = await commandMobile(db, TA, 'products.archive', { productId, archived }, options);
    return result.response.value;
  }
  async function deleteProduct(productId, options) {
    const result = await commandMobile(db, TA, 'products.delete', { productId }, options);
    return result.response.value;
  }
  async function saveFeaturedModule(module, expectedDataVersion) {
    const result = await commandMobile(db, TA, 'home.module.save', {
      moduleId: 'featured', expectedDataVersion, module,
    });
    return result.response.value;
  }
  async function directSetFeatured(productId) {
    return asService(db, tx => tx.query('SELECT card_app.mobile_v1_set_featured($1,$2,true)', ['merchant-a', productId]));
  }
  function productBody(id, overrides = {}) {
    return {
      name: `产品${id}`, description: '', categoryId: null, mediaIds: ['img-1'], sku: '', tagIds: [], ...overrides,
    };
  }

  // UTF-16 prefix helper assertions (direct SQL, service_role).
  async function utf16(value, limit) {
    const { rows } = await serviceQuery(
      db, 'SELECT card_app.mobile_v1_utf16_prefix($1::text,$2::integer) AS value', [value, limit],
    );
    return rows[0].value;
  }
  assert.equal(await utf16('1234567890123456789😀tail', 20), '1234567890123456789');
  assert.equal(await utf16('1234567890123456789😀tail', 19), '1234567890123456789');
  assert.equal(await utf16('1234567890123456789😀tail', 21), '1234567890123456789😀');
  assert.equal(await utf16('12345678901234567😀tail', 18), '12345678901234567');
  assert.equal(await utf16('😀'.repeat(10), 20), '😀'.repeat(10));
  assert.equal(await utf16(`a${'😀'.repeat(10)}`, 20), `a${'😀'.repeat(9)}`);
  assert.equal(await utf16('😀'.repeat(20), 20), '😀'.repeat(10));
  assert.equal(await utf16('中'.repeat(25), 20), '中'.repeat(20));
  assert.equal(await utf16('中'.repeat(10), 20), '中'.repeat(10));
  assert.equal(await utf16('a'.repeat(20), 20), 'a'.repeat(20));
  assert.equal(await utf16('', 20), '');
  assert.equal(await utf16(null, 20), '');
  assert.equal(await utf16('abc', 0), '');
  assert.equal(await utf16('abc', -5), '');
  assert.equal(await utf16('abc', null), '');
  assert.equal(await utf16(null, null), '');

  // Manual featured module first: enabled=false plus custom order.
  const manualItems = [
    { id: 'manual-1', title: '人工一', description: '人工说明一', mediaIds: ['img-1'] },
    { id: 'manual-2', title: '人工二', description: '人工说明二', mediaIds: [] },
  ];
  let home = await readHome();
  assert.equal(home.dataVersion, 2);
  const manualSave = await saveFeaturedModule({ enabled: false, items: manualItems }, 2);
  assert.equal(manualSave.dataVersion, 3);
  await expectParity(manualSave);
  assert.deepEqual(manualSave.home.modules.featured, { enabled: false, items: manualItems });
  assert.equal(manualSave.home.modules.hero.enabled, true);

  // Create featured=true: link created, item appended with truncated description.
  const p1 = await saveProduct({
    productId: null, id: 'p-1', featured: true,
    product: productBody('p-1', {
      name: '产品一', description: '1234567890123456789😀tail', mediaIds: ['img-1', 'img-2'], sku: 'SKU1',
    }),
  });
  assert.equal(p1.product.featured, true);
  assert.equal(p1.product.name, '产品一');
  assert.equal(p1.product.description, '1234567890123456789😀tail');
  assert.equal(p1.product.sku, 'SKU1');
  assert.equal(p1.dataVersion, 5);
  await expectParity(p1);
  const linksAfterP1 = await linksByProduct();
  assert.deepEqual(Object.keys(linksAfterP1), ['p-1']);
  const p1ItemId = linksAfterP1['p-1'];
  assert.match(p1ItemId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  let items = await featuredItems();
  assert.deepEqual(items, [
    manualItems[0], manualItems[1],
    { id: p1ItemId, title: '产品一', description: '1234567890123456789', mediaIds: ['img-1'] },
  ]);
  home = await readHome();
  assert.equal(home.home.modules.featured.enabled, false);
  assert.equal(home.home.modules.hero.enabled, true);

  // Repeat featured=true: item position unchanged.
  const versionBeforeRepeat = await dbVersion();
  const repeatProduct = productBody('p-1', {
    name: '产品一', description: '1234567890123456789😀tail', mediaIds: ['img-1', 'img-2'],
  });
  delete repeatProduct.sku;
  delete repeatProduct.tagIds;
  const p1Repeat = await saveProduct({
    productId: 'p-1', id: 'p-1', featured: true, product: repeatProduct,
  });
  assert.equal(p1Repeat.product.sku, 'SKU1');
  assert.equal(p1Repeat.product.featured, true);
  const versionAfterRepeat = await expectParity(p1Repeat);
  assert.equal(versionAfterRepeat, versionBeforeRepeat + 1);
  items = await featuredItems();
  assert.equal(items.length, 3);
  assert.deepEqual(items[2], {
    id: p1ItemId, title: '产品一', description: '1234567890123456789', mediaIds: ['img-1'],
  });
  assert.deepEqual(await linksByProduct(), { 'p-1': p1ItemId });

  // Linked update with featured omitted: trigger replaces item in place, enabled/order kept.
  const versionBeforeUpdate = await dbVersion();
  const p1Update = await saveProduct({
    productId: 'p-1', id: 'p-1',
    product: productBody('p-1', { name: '产品一改', description: 'short', mediaIds: ['img-2'] }),
  });
  assert.equal(p1Update.product.featured, true);
  assert.equal(p1Update.product.name, '产品一改');
  assert.equal(p1Update.product.description, 'short');
  assert.deepEqual(p1Update.product.mediaIds, ['img-2']);
  const versionAfterUpdate = await expectParity(p1Update);
  assert.equal(versionAfterUpdate, versionBeforeUpdate + 2);
  items = await featuredItems();
  assert.deepEqual(items[0], manualItems[0]);
  assert.deepEqual(items[1], manualItems[1]);
  assert.deepEqual(items[2], { id: p1ItemId, title: '产品一改', description: 'short', mediaIds: ['img-2'] });
  assert.equal((await readHome()).home.modules.featured.enabled, false);
  assert.deepEqual(await linksByProduct(), { 'p-1': p1ItemId });

  // Existing product input requires non-empty mediaIds; emptying stored media_ids
  // directly still syncs featured item mediaIds to [] through the update trigger.
  await expectCommandError(db, TA, 'products.save', {
    productId: 'p-1', id: 'p-1', product: productBody('p-1', { mediaIds: [] }),
  }, 400, 'business_rpc_invalid');
  const versionBeforeEmpty = await dbVersion();
  await serviceQuery(db, `UPDATE card_app.catalog_products SET media_ids='[]'::jsonb
    WHERE merchant_id='merchant-a' AND id='p-1'`);
  await expectParity({ dataVersion: versionBeforeEmpty + 1 });
  items = await featuredItems();
  assert.deepEqual(items[2], { id: p1ItemId, title: '产品一改', description: 'short', mediaIds: [] });
  assert.deepEqual(await linksByProduct(), { 'p-1': p1ItemId });

  // featured=false: item and link removed; product update/trigger/removal accumulate +3.
  const versionBeforeFalse = await dbVersion();
  const p1Unfeatured = await saveProduct({
    productId: 'p-1', id: 'p-1', featured: false,
    product: productBody('p-1', { name: '产品一下主打', description: 'off', mediaIds: ['img-1'] }),
  });
  assert.equal(p1Unfeatured.product.featured, false);
  assert.equal(p1Unfeatured.product.name, '产品一下主打');
  assert.equal(await expectParity(p1Unfeatured), versionBeforeFalse + 3);
  assert.deepEqual(await featuredItems(), [manualItems[0], manualItems[1]]);
  assert.deepEqual(await linksByProduct(), {});

  // Archived product cannot be featured; whole product save rolls back.
  const pArchivedCreate = await saveProduct({
    productId: null, id: 'p-archived', product: productBody('p-archived', { name: '归档原产品' }),
  });
  assert.equal(pArchivedCreate.product.featured, false);
  assert.equal(pArchivedCreate.product.archived, false);
  await expectParity(pArchivedCreate);
  const pArchivedArchive = await archiveProduct('p-archived', true);
  assert.equal(pArchivedArchive.product.archived, true);
  assert.equal(pArchivedArchive.product.featured, false);
  await expectParity(pArchivedArchive);
  const archivedSnapshot = await sqlSnapshot(db, [
    'card_app.catalog_products', 'card_app.mobile_featured_links', 'card_app.merchants',
  ]);
  await expectCommandError(db, TA, 'products.save', {
    productId: 'p-archived', id: 'p-archived', featured: true,
    product: productBody('p-archived', { name: '归档改名', mediaIds: ['img-1', 'img-2'] }),
  }, 409, 'mobile_featured_unavailable');
  assert.deepEqual(await sqlSnapshot(db, [
    'card_app.catalog_products', 'card_app.mobile_featured_links', 'card_app.merchants',
  ]), archivedSnapshot);
  await expectCardError(directSetFeatured('p-archived'), 409, 'mobile_featured_unavailable');
  assert.equal((await db.query(
    "SELECT name FROM card_app.catalog_products WHERE merchant_id='merchant-a' AND id='p-archived'",
  )).rows[0].name, '归档原产品');

  // Soft-deleted product: update is 404 product_missing; direct helper raises unavailable.
  const pSoftCreate = await saveProduct({
    productId: null, id: 'p-soft', product: productBody('p-soft', { name: '软删产品' }),
  });
  await expectParity(pSoftCreate);
  const pSoftDelete = await deleteProduct('p-soft');
  assert.equal(pSoftDelete.id, 'p-soft');
  await expectParity(pSoftDelete);
  const softSnapshot = await sqlSnapshot(db, [
    'card_app.catalog_products', 'card_app.mobile_featured_links', 'card_app.merchants',
  ]);
  await expectCommandError(db, TA, 'products.save', {
    productId: 'p-soft', id: 'p-soft', featured: true,
    product: productBody('p-soft', { name: '软删改名' }),
  }, 404, 'product_not_found', 'product_missing');
  await expectCommandError(db, TA, 'products.save', {
    productId: 'p-missing', id: 'p-missing', featured: true,
    product: productBody('p-missing', { name: '不存在' }),
  }, 404, 'product_not_found', 'product_missing');
  assert.deepEqual(await sqlSnapshot(db, [
    'card_app.catalog_products', 'card_app.mobile_featured_links', 'card_app.merchants',
  ]), softSnapshot);
  await expectCardError(directSetFeatured('p-soft'), 409, 'mobile_featured_unavailable');
  await expectCardError(directSetFeatured('p-missing'), 409, 'mobile_featured_unavailable');

  // Mobile archive of a linked product removes item/link; unarchive does not restore.
  const p3Create = await saveProduct({
    productId: null, id: 'p-3', featured: true, product: productBody('p-3', { name: '产品三' }),
  });
  assert.equal(p3Create.product.featured, true);
  await expectParity(p3Create);
  const p3LinkId = (await linksByProduct())['p-3'];
  assert.ok(p3LinkId);
  const versionBeforeArchive = await dbVersion();
  const p3Archive = await archiveProduct('p-3', true);
  assert.equal(p3Archive.product.archived, true);
  assert.equal(p3Archive.product.featured, false);
  assert.equal(await expectParity(p3Archive), versionBeforeArchive + 2);
  assert.deepEqual(await featuredItems(), [manualItems[0], manualItems[1]]);
  assert.deepEqual(await linksByProduct(), {});
  const versionBeforeUnarchive = await dbVersion();
  const p3Unarchive = await archiveProduct('p-3', false);
  assert.equal(p3Unarchive.product.archived, false);
  assert.equal(p3Unarchive.product.featured, false);
  assert.equal(await expectParity(p3Unarchive), versionBeforeUnarchive + 1);
  assert.deepEqual(await featuredItems(), [manualItems[0], manualItems[1]]);
  assert.deepEqual(await linksByProduct(), {});

  // Mobile delete of a linked product removes item/link.
  const p4Create = await saveProduct({
    productId: null, id: 'p-4', featured: true, product: productBody('p-4', { name: '产品四' }),
  });
  assert.equal(p4Create.product.featured, true);
  await expectParity(p4Create);
  assert.ok((await linksByProduct())['p-4']);
  const versionBeforeDelete = await dbVersion();
  const p4Delete = await deleteProduct('p-4');
  assert.equal(p4Delete.id, 'p-4');
  assert.equal(await expectParity(p4Delete), versionBeforeDelete + 2);
  assert.deepEqual(await featuredItems(), [manualItems[0], manualItems[1]]);
  assert.deepEqual(await linksByProduct(), {});
  assert.notEqual((await db.query(
    "SELECT deleted_at FROM card_app.catalog_products WHERE merchant_id='merchant-a' AND id='p-4'",
  )).rows[0].deleted_at, null);

  // Two linked products, then manual home featured edit drops one and adds a manual item.
  const p5Create = await saveProduct({
    productId: null, id: 'p-5', featured: true, product: productBody('p-5', { name: '产品五' }),
  });
  await expectParity(p5Create);
  const p6Create = await saveProduct({
    productId: null, id: 'p-6', featured: true, product: productBody('p-6', { name: '产品六' }),
  });
  await expectParity(p6Create);
  const linksP56 = await linksByProduct();
  assert.deepEqual(Object.keys(linksP56).sort(), ['p-5', 'p-6']);
  items = await featuredItems();
  assert.equal(items.length, 4);
  assert.equal(items[2].id, linksP56['p-5']);
  assert.equal(items[3].id, linksP56['p-6']);
  const manual3 = { id: 'manual-3', title: '人工三', description: '说明三', mediaIds: [] };
  const p6Item = items[3];
  const versionBeforeHomeEdit = await dbVersion();
  const homeEdited = await saveFeaturedModule({
    enabled: true, items: [manualItems[0], p6Item, manual3],
  }, versionBeforeHomeEdit);
  assert.equal(homeEdited.dataVersion, versionBeforeHomeEdit + 1);
  await expectParity(homeEdited);
  assert.deepEqual(homeEdited.home.modules.featured, { enabled: true, items: [manualItems[0], p6Item, manual3] });
  assert.equal(homeEdited.home.modules.hero.enabled, true);
  assert.deepEqual(await linksByProduct(), { 'p-6': linksP56['p-6'] });
  const p5AfterEdit = await readMobile(db, TA, 'products.get', { productId: 'p-5' }, NOW);
  assert.equal(p5AfterEdit.value.product.featured, false);
  assert.equal((await readMobile(db, TA, 'products.get', { productId: 'p-6' }, NOW)).value.product.featured, true);

  // Linked update after manual reorder keeps the new position/order/enabled.
  const versionBeforeP6Update = await dbVersion();
  const p6Update = await saveProduct({
    productId: 'p-6', id: 'p-6',
    product: productBody('p-6', { name: '产品六改', description: '六改', mediaIds: ['img-2'] }),
  });
  assert.equal(p6Update.product.featured, true);
  assert.equal(await expectParity(p6Update), versionBeforeP6Update + 2);
  assert.deepEqual(await featuredItems(), [
    manualItems[0],
    { id: linksP56['p-6'], title: '产品六改', description: '六改', mediaIds: ['img-2'] },
    manual3,
  ]);
  assert.equal((await readHome()).home.modules.featured.enabled, true);
  assert.deepEqual(await linksByProduct(), { 'p-6': linksP56['p-6'] });

  // 30-item cap: fill with 29 manual items, add one linked product = 30.
  const fullItems = Array.from({ length: 29 }, (_, i) => ({
    id: `full-${i + 1}`, title: `满项${i + 1}`, description: '', mediaIds: [],
  }));
  const versionBeforeFill = await dbVersion();
  const filled = await saveFeaturedModule({ enabled: true, items: fullItems }, versionBeforeFill);
  assert.equal(filled.dataVersion, versionBeforeFill + 1);
  await expectParity(filled);
  assert.equal(filled.home.modules.featured.items.length, 29);
  assert.deepEqual(await linksByProduct(), {});
  const pLinkedCreate = await saveProduct({
    productId: null, id: 'p-linked', featured: true,
    product: productBody('p-linked', { name: '满额联动', description: '满额描述' }),
  });
  const pLinkedVersion = await expectParity(pLinkedCreate);
  assert.equal(pLinkedVersion, versionBeforeFill + 1 + 2);
  const pLinkedId = (await linksByProduct())['p-linked'];
  assert.ok(pLinkedId);
  items = await featuredItems();
  assert.equal(items.length, 30);
  assert.deepEqual(items.slice(0, 29), fullItems);
  assert.deepEqual(items[29], { id: pLinkedId, title: '满额联动', description: '满额描述', mediaIds: ['img-1'] });

  // Try creating a 31st featured product: full rollback with exact snapshot.
  const fullSnapshot = await sqlSnapshot(db, [
    'card_app.catalog_products', 'card_app.mobile_featured_links', 'card_app.merchants',
  ]);
  const fullMerchantsBefore = (await db.query(
    "SELECT profile, data_version FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0];
  await expectCommandError(db, TA, 'products.save', {
    productId: null, id: 'p-full', featured: true,
    product: productBody('p-full', { name: '满额产品' }),
  }, 409, 'mobile_featured_full');
  assert.deepEqual(await sqlSnapshot(db, [
    'card_app.catalog_products', 'card_app.mobile_featured_links', 'card_app.merchants',
  ]), fullSnapshot);
  assert.deepEqual((await db.query(
    "SELECT profile, data_version FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0], fullMerchantsBefore);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.catalog_products WHERE merchant_id='merchant-a' AND id='p-full'",
  )).rows[0].c, 0);

  // Updating a linked product at 30 items does not raise full.
  const versionBeforeFullUpdate = await dbVersion();
  const pLinkedUpdate = await saveProduct({
    productId: 'p-linked', id: 'p-linked',
    product: productBody('p-linked', { name: '满额联动更新', description: '更新', mediaIds: ['img-2'] }),
  });
  assert.equal(pLinkedUpdate.product.featured, true);
  assert.equal(pLinkedUpdate.product.name, '满额联动更新');
  assert.equal(await expectParity(pLinkedUpdate), versionBeforeFullUpdate + 2);
  items = await featuredItems();
  assert.equal(items.length, 30);
  assert.deepEqual(items.slice(0, 29), fullItems);
  assert.deepEqual(items[29], { id: pLinkedId, title: '满额联动更新', description: '更新', mediaIds: ['img-2'] });
  assert.deepEqual(await linksByProduct(), { 'p-linked': pLinkedId });

  const versionBeforeFullExplicit = await dbVersion();
  const pLinkedExplicit = await saveProduct({
    productId: 'p-linked', id: 'p-linked', featured: true,
    product: productBody('p-linked', { name: '满额联动二', description: '二', mediaIds: ['img-1'] }),
  });
  assert.equal(pLinkedExplicit.product.featured, true);
  assert.equal(await expectParity(pLinkedExplicit), versionBeforeFullExplicit + 2);
  items = await featuredItems();
  assert.equal(items.length, 30);
  assert.deepEqual(items[29], { id: pLinkedId, title: '满额联动二', description: '二', mediaIds: ['img-1'] });

  // Remove one featured item manually: link cleaned; then a new featured product succeeds.
  const versionBeforeDrop = await dbVersion();
  const dropped = await saveFeaturedModule({ enabled: true, items: fullItems }, versionBeforeDrop);
  assert.equal(dropped.dataVersion, versionBeforeDrop + 1);
  await expectParity(dropped);
  assert.equal(dropped.home.modules.featured.items.length, 29);
  assert.deepEqual(await linksByProduct(), {});
  const pNewCreate = await saveProduct({
    productId: null, id: 'p-new', featured: true,
    product: productBody('p-new', { name: '新增满额', description: '新增', mediaIds: ['img-2'] }),
  });
  const pNewVersion = await expectParity(pNewCreate);
  assert.equal(pNewVersion, versionBeforeDrop + 1 + 2);
  const pNewId = (await linksByProduct())['p-new'];
  assert.ok(pNewId);
  items = await featuredItems();
  assert.equal(items.length, 30);
  assert.deepEqual(items[0], fullItems[0]);
  assert.deepEqual(items[29], { id: pNewId, title: '新增满额', description: '新增', mediaIds: ['img-2'] });
  assert.equal((await readHome()).home.modules.featured.enabled, true);
  assert.equal((await readHome()).home.modules.hero.enabled, true);
});

// ---------------------------------------------------------------------------
// 9. Legacy owner/admin paths, fault rollback, version parity, snapshot preservation
// ---------------------------------------------------------------------------
test('legacy owner, admin paths, fault rollback, version parity and snapshot preservation', async (t) => {
  const db = await createMobileDatabase(t);
  const admin = adminActor();
  await seedAdmin(db, admin);
  await insertMerchant(db, {
    id: 'merchant-a', name: '商家A', dataVersion: 2,
    profile: { name: '商家A', englishName: '', slogan: '', description: '旧简介' },
  });
  await insertMedia(db, { id: 'img-1', merchantId: 'merchant-a', bytes: 100 });
  await insertMedia(db, { id: 'img-2', merchantId: 'merchant-a', bytes: 120 });
  const VA = verifier('a');
  const EA = epoch();
  await setCredentials(db, admin, { merchantId: 'merchant-a', phone: '13800138000', verifierText: VA, epochText: EA, nowMs: NOW });
  const TA = hex(96);
  await commitLogin(db, { phone: '13800138000', epochText: EA, verifierText: VA, tokenDigest: TA, issuedAtMs: NOW, nowMs: NOW });
  const ownerActor = await seedWechatOwner(db, 'merchant-a', { tokenDigest: hex(0x77) });

  // Legacy snapshot rows that must stay byte-identical.
  await db.query(
    `INSERT INTO card_app.card_templates(id,merchant_id,name,selection,version,updated_at)
     VALUES('tpl-1','merchant-a','模板一','{"modules":["hero"]}'::jsonb,3,'2026-01-01T00:00:00Z')`,
  );
  await db.query(
    `WITH doc AS (
       SELECT '{"schemaVersion":2}'::jsonb AS snapshot,
         jsonb_build_object('contact','{}'::jsonb,'questions','[]'::jsonb,'cardName','名片') AS private_snapshot
     ), canonical AS (
       SELECT snapshot, private_snapshot,
         jsonb_build_array(snapshot, private_snapshot->'contact', private_snapshot->'questions',
           private_snapshot->'cardName')::text AS canonical_text
       FROM doc
     )
     INSERT INTO card_app.card_publications(id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,
       canonical_text,canonical_fingerprint)
     SELECT 'pub-1','merchant-a','tpl-1','fp-1',snapshot,private_snapshot,canonical_text,
       'v2:'||encode(sha256(convert_to(canonical_text,'UTF8')),'hex') FROM canonical`,
  );
  await db.query(
    `INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,active,created_at)
     VALUES('card-1','merchant-a','tpl-1','pub-1',true,'2026-01-01T00:00:00Z')`,
  );
  await db.query(
    `INSERT INTO card_app.card_visitors(token_digest,card,expires_at,revoked_at)
     VALUES('v-digest-1','card-1','2030-01-01T00:00:00Z',NULL)`,
  );
  await db.query(
    `INSERT INTO card_app.card_leads(id,visitor_digest,card,revision_id,merchant_id,template_id,submission_key,
       answers,question_snapshot,submitted_at,grant_expires_at)
     VALUES('lead-1','v-digest-1','card-1','pub-1','merchant-a','tpl-1','sub-1','{"q1":"a"}'::jsonb,'[]'::jsonb,
       '2026-01-01T00:00:00Z',NULL)`,
  );
  const preservedTables = [
    'card_app.card_templates', 'card_app.card_publications', 'card_app.shared_cards',
    'card_app.card_visitors', 'card_app.card_leads',
  ];
  async function preservedSnapshot() {
    return {
      hashes: await sqlSnapshot(db, preservedTables),
      rows: Object.fromEntries(await Promise.all(preservedTables.map(async table => [
        table,
        (await db.query(`SELECT t::text AS row FROM ${table} t ORDER BY t::text`)).rows.map(r => r.row),
      ]))),
    };
  }
  const preservedBefore = await preservedSnapshot();
  assert.equal(preservedBefore.hashes['card_app.card_publications'].count, 1);
  assert.equal(preservedBefore.hashes['card_app.shared_cards'].count, 1);

  const dbVersion = async () => (await db.query(
    "SELECT data_version FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0].data_version;
  const readHome = async () => (await readMobile(db, TA, 'home.get', {}, NOW)).value;
  const featuredItems = async () => (await readHome()).home.modules.featured.items;
  const linkFor = async (productId) => (await db.query(
    `SELECT item_id FROM card_app.mobile_featured_links WHERE merchant_id='merchant-a' AND product_id=$1`,
    [productId],
  )).rows[0]?.item_id;
  function productBody(id, overrides = {}) {
    return {
      name: `产品${id}`, description: '', categoryId: null, mediaIds: ['img-1'], sku: '', tagIds: [], ...overrides,
    };
  }
  async function mobileSave(input) {
    return (await commandMobile(db, TA, 'products.save', input)).response.value;
  }
  async function callOwnerCard(name, args) {
    const req = envelope(name, args, ownerActor, NOW, randomUUID());
    return callCard(db, name, ctx(ownerActor, NOW), args, { mode: 'value', value: req });
  }
  async function callUi2Command(operation, merchantId, input) {
    const args = { operation, merchantId, input };
    const req = envelope('card_ui2_v1_command', args, admin, NOW, randomUUID());
    return callCard(db, 'card_ui2_v1_command', ctx(admin, NOW), args, { mode: 'value', value: req });
  }

  // --- Legacy owner path ---
  const pOwner = await mobileSave({
    productId: null, id: 'p-owner', featured: true, product: productBody('p-owner', { name: '旧主原' }),
  });
  const ownerLinkId = await linkFor('p-owner');
  assert.ok(ownerLinkId);
  assert.equal(pOwner.product.featured, true);
  const versionBeforeOwnerSave = await dbVersion();
  const ownerSaved = await callOwnerCard('card_content_v1_product_save', {
    merchantId: 'merchant-a', productId: 'p-owner', id: 'p-owner',
    product: {
      name: '旧主改名', sku: 'SKU-OLD', description: '旧主描述', categoryId: null,
      tagIds: [], mediaIds: ['img-1', 'img-2'],
    },
  });
  assert.equal(ownerSaved.name, '旧主改名');
  assert.equal(ownerSaved.sku, 'SKU-OLD');
  assert.deepEqual(ownerSaved.mediaIds, ['img-1', 'img-2']);
  assert.equal(await dbVersion(), versionBeforeOwnerSave + 2);
  assert.equal(await linkFor('p-owner'), ownerLinkId);
  let items = await featuredItems();
  assert.deepEqual(items, [{
    id: ownerLinkId, title: '旧主改名', description: '旧主描述', mediaIds: ['img-1'],
  }]);

  const versionBeforeOwnerArchive = await dbVersion();
  const ownerArchived = await callOwnerCard('card_content_v1_product_archive', {
    merchantId: 'merchant-a', productId: 'p-owner', archived: true,
  });
  assert.equal(ownerArchived.archived, true);
  assert.equal(await dbVersion(), versionBeforeOwnerArchive + 2);
  assert.equal(await linkFor('p-owner'), undefined);
  assert.deepEqual(await featuredItems(), []);

  const versionBeforeOwnerUnarchive = await dbVersion();
  const ownerUnarchived = await callOwnerCard('card_content_v1_product_archive', {
    merchantId: 'merchant-a', productId: 'p-owner', archived: false,
  });
  assert.equal(ownerUnarchived.archived, false);
  assert.equal(await dbVersion(), versionBeforeOwnerUnarchive + 1);
  assert.equal(await linkFor('p-owner'), undefined);
  assert.deepEqual(await featuredItems(), []);

  // --- Admin single path via card_ui2_v1_command ---
  const pAdmin = await mobileSave({
    productId: null, id: 'p-admin', featured: true, product: productBody('p-admin', { name: '管理原' }),
  });
  assert.equal(pAdmin.product.featured, true);
  const adminLinkId = await linkFor('p-admin');
  assert.ok(adminLinkId);
  const versionBeforeAdminSave = await dbVersion();
  const adminSaveResp = await callUi2Command('product.save', 'merchant-a', {
    productId: 'p-admin', id: 'p-admin',
    product: {
      name: '管理改名', sku: '', description: '管理描述', categoryId: null,
      tagIds: [], mediaIds: ['img-2'],
    },
    preserveCategory: false, tagOnly: false,
  });
  assert.equal(adminSaveResp.schemaVersion, 2);
  assert.equal(adminSaveResp.operation, 'product.save');
  assert.equal(adminSaveResp.value.saved, true);
  assert.equal(adminSaveResp.value.id, 'p-admin');
  const versionAfterAdminSave = await dbVersion();
  assert.equal(versionAfterAdminSave, versionBeforeAdminSave + 2);
  assert.equal(adminSaveResp.value.dataVersion, versionAfterAdminSave);
  assert.equal(await linkFor('p-admin'), adminLinkId);
  assert.deepEqual(await featuredItems(), [{
    id: adminLinkId, title: '管理改名', description: '管理描述', mediaIds: ['img-2'],
  }]);

  const pAdminDel = await mobileSave({
    productId: null, id: 'p-admin-del', featured: true,
    product: productBody('p-admin-del', { name: '管理待删' }),
  });
  assert.equal(pAdminDel.product.featured, true);
  assert.ok(await linkFor('p-admin-del'));
  const versionBeforeAdminDelete = await dbVersion();
  const adminDeleteResp = await callUi2Command('product.delete', 'merchant-a', { productId: 'p-admin-del' });
  assert.equal(adminDeleteResp.value.saved, true);
  assert.equal(adminDeleteResp.value.id, 'p-admin-del');
  const versionAfterAdminDelete = await dbVersion();
  assert.equal(versionAfterAdminDelete, versionBeforeAdminDelete + 2);
  assert.equal(adminDeleteResp.value.dataVersion, versionAfterAdminDelete);
  assert.equal(await linkFor('p-admin-del'), undefined);
  assert.deepEqual(await featuredItems(), [{
    id: adminLinkId, title: '管理改名', description: '管理描述', mediaIds: ['img-2'],
  }]);
  assert.notEqual((await db.query(
    "SELECT deleted_at FROM card_app.catalog_products WHERE merchant_id='merchant-a' AND id='p-admin-del'",
  )).rows[0].deleted_at, null);

  // --- Admin batch path via admin.content.save ---
  const pBatch = await mobileSave({
    productId: null, id: 'p-admin-batch', featured: true,
    product: productBody('p-admin-batch', { name: '批量原', description: '批量原描述' }),
  });
  assert.equal(pBatch.product.featured, true);
  const batchLinkId = await linkFor('p-admin-batch');
  assert.ok(batchLinkId);
  const batchPayload = {
    productId: 'p-admin-batch', id: 'p-admin-batch',
    product: {
      name: '批量改', sku: '', description: '批量改描述', categoryId: null,
      tagIds: [], mediaIds: ['img-1', 'img-2'],
    },
    preserveCategory: false, tagOnly: false,
  };
  const requestKey = 'batch-req-0001';
  const versionBeforeBatch = await dbVersion();
  const batchResp = await callUi2Command('admin.content.save', 'merchant-a', {
    requestKey, expectedDataVersion: versionBeforeBatch, clientItemId: 'client-item-1',
    payloadHash: sha256Hex(JSON.stringify(batchPayload)), operation: 'product.save', payload: batchPayload,
  });
  assert.equal(batchResp.value.saved, true);
  assert.equal(batchResp.value.requestKey, requestKey);
  assert.equal(batchResp.value.clientItemId, 'client-item-1');
  assert.equal(batchResp.value.id, 'p-admin-batch');
  const versionAfterBatch = await dbVersion();
  assert.equal(versionAfterBatch, versionBeforeBatch + 2);
  assert.equal(batchResp.value.dataVersion, versionAfterBatch);
  assert.equal(await linkFor('p-admin-batch'), batchLinkId);
  const batchItems = await featuredItems();
  assert.deepEqual(batchItems.find(item => item.id === batchLinkId), {
    id: batchLinkId, title: '批量改', description: '批量改描述', mediaIds: ['img-1'],
  });
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.ui2_admin_requests WHERE merchant_id='merchant-a' AND request_key=$1",
    [requestKey],
  )).rows[0].c, 1);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.admin_audit WHERE merchant_id='merchant-a' AND action='content_saved'",
  )).rows[0].c, 1);

  // --- Mobile full flow (home, contact, product save/archive/delete/featured) ---
  let currentVersion = await dbVersion();
  const homeSaveResult = await commandMobile(db, TA, 'home.module.save', {
    moduleId: 'business', expectedDataVersion: currentVersion,
    module: { enabled: true, items: [{ id: 'b1', title: '业务一', icon: 'star' }] },
  });
  assert.equal(homeSaveResult.response.value.dataVersion, (await dbVersion()));
  currentVersion = await dbVersion();
  const contactSaveResult = await commandMobile(db, TA, 'contact.save', {
    schemaVersion: 2, name: '联系新', phone: '13800138000', address: '地址',
    qrMediaId: 'img-1', wechatId: 'wx-contact',
  });
  assert.equal(contactSaveResult.response.value.schemaVersion, 2);
  assert.equal((await readMobile(db, TA, 'contact.get', {}, NOW)).value.phone, '13800138000');
  const pFlow = await mobileSave({
    productId: null, id: 'p-flow', featured: true,
    product: productBody('p-flow', { name: '流程产品', description: '流程' }),
  });
  assert.equal(pFlow.product.featured, true);
  assert.equal(pFlow.dataVersion, await dbVersion());
  assert.ok(await linkFor('p-flow'));
  const pFlowArchive = (await commandMobile(db, TA, 'products.archive', {
    productId: 'p-flow', archived: true,
  })).response.value;
  assert.equal(pFlowArchive.product.archived, true);
  assert.equal(pFlowArchive.product.featured, false);
  assert.equal(pFlowArchive.dataVersion, await dbVersion());
  assert.equal(await linkFor('p-flow'), undefined);
  const pFlowDelete = await mobileSave({
    productId: null, id: 'p-flow-del', product: productBody('p-flow-del', { name: '流程删除' }),
  });
  assert.equal(pFlowDelete.product.featured, false);
  const pFlowDeleteResp = (await commandMobile(db, TA, 'products.delete', { productId: 'p-flow-del' })).response.value;
  assert.equal(pFlowDeleteResp.id, 'p-flow-del');
  assert.equal(pFlowDeleteResp.dataVersion, await dbVersion());
  assert.deepEqual(await preservedSnapshot(), preservedBefore);

  // --- Fault injection rollback (BEFORE UPDATE trigger on merchants profile) ---
  await mobileSave({
    productId: null, id: 'p-fail-link', featured: true,
    product: productBody('p-fail-link', { name: '故障联动原', description: '原' }),
  });
  const failLinkId = await linkFor('p-fail-link');
  assert.ok(failLinkId);
  await db.query(`CREATE FUNCTION card_app.mobile_test_fail_sync() RETURNS trigger
    LANGUAGE plpgsql AS $fail$ BEGIN RAISE EXCEPTION 'MOBILE_TEST_SYNC_FAILURE'; END $fail$`);
  await db.query(`CREATE TRIGGER mobile_test_fail_sync BEFORE UPDATE ON card_app.merchants
    FOR EACH ROW WHEN (NEW.profile IS DISTINCT FROM OLD.profile)
    EXECUTE FUNCTION card_app.mobile_test_fail_sync()`);
  const faultTables = [
    'card_app.catalog_products', 'card_app.mobile_featured_links', 'card_app.merchants',
    'card_app.operation_requests',
  ];
  const faultSnapshot = await sqlSnapshot(db, faultTables);
  const faultMerchants = (await db.query(
    "SELECT profile, data_version FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0];

  await expectSqlError(
    commandMobile(db, TA, 'products.save', {
      productId: null, id: 'p-fail', featured: true,
      product: productBody('p-fail', { name: '故障产品' }),
    }),
    { message: 'MOBILE_TEST_SYNC_FAILURE' },
  );
  assert.deepEqual(await sqlSnapshot(db, faultTables), faultSnapshot);
  assert.deepEqual((await db.query(
    "SELECT profile, data_version FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0], faultMerchants);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.catalog_products WHERE merchant_id='merchant-a' AND id='p-fail'",
  )).rows[0].c, 0);

  await expectSqlError(
    commandMobile(db, TA, 'products.save', {
      productId: 'p-fail-link', id: 'p-fail-link',
      product: productBody('p-fail-link', { name: '故障改名', description: '改' }),
    }),
    { message: 'MOBILE_TEST_SYNC_FAILURE' },
  );
  assert.deepEqual(await sqlSnapshot(db, faultTables), faultSnapshot);
  assert.deepEqual((await db.query(
    "SELECT profile, data_version FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0], faultMerchants);
  assert.equal((await db.query(
    "SELECT name FROM card_app.catalog_products WHERE merchant_id='merchant-a' AND id='p-fail-link'",
  )).rows[0].name, '故障联动原');

  await db.query('DROP TRIGGER mobile_test_fail_sync ON card_app.merchants');
  await db.query('DROP FUNCTION card_app.mobile_test_fail_sync()');

  const versionBeforeRecovery = await dbVersion();
  const pFailRecovered = await mobileSave({
    productId: null, id: 'p-fail', featured: true,
    product: productBody('p-fail', { name: '恢复成功', description: '正常' }),
  });
  assert.equal(pFailRecovered.product.featured, true);
  assert.equal(await dbVersion(), versionBeforeRecovery + 2);
  assert.equal(pFailRecovered.dataVersion, await dbVersion());
  const failLinkRecovered = await linkFor('p-fail');
  assert.ok(failLinkRecovered);
  assert.deepEqual((await featuredItems()).find(item => item.id === failLinkRecovered), {
    id: failLinkRecovered, title: '恢复成功', description: '正常', mediaIds: ['img-1'],
  });

  // Final preserved snapshot check after all paths.
  assert.deepEqual(await preservedSnapshot(), preservedBefore);
});

// ---------------------------------------------------------------------------
// 10. Legacy public entries reject mobile actors before journal replay
// ---------------------------------------------------------------------------
test('legacy public entries reject mobile actor before replay', async (t) => {
  const db = await createMobileDatabase(t);
  const admin = adminActor();
  await seedAdmin(db, admin);
  await insertMerchant(db, { id: 'merchant-a', name: '商家A', dataVersion: 2, profile: { name: '商家A' } });
  await insertMerchant(db, { id: 'merchant-b', name: '商家B', dataVersion: 4, profile: { name: '商家B' } });
  await insertMedia(db, { id: 'img-a', merchantId: 'merchant-a', bytes: 100 });
  await insertProduct(db, { id: 'p-sentinel', merchantId: 'merchant-a', name: '哨兵产品', mediaIds: ['img-a'] });
  const VA = verifier('a');
  const EA = epoch();
  await setCredentials(db, admin, { merchantId: 'merchant-a', phone: '13800138000', verifierText: VA, epochText: EA, nowMs: NOW });
  const TA = hex(101);
  await commitLogin(db, { phone: '13800138000', epochText: EA, verifierText: VA, tokenDigest: TA, issuedAtMs: NOW, nowMs: NOW });
  const mobileCtx = ctx(mobileActor(TA), NOW);

  const targets = (await db.query(
    `SELECT p.proname AS name, p.pronargs::int AS arg_count
     FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public' AND p.proname ~ '^card_'
       AND pg_catalog.pg_get_function_identity_arguments(p.oid) LIKE 'p_context jsonb%'
       AND p.proname NOT IN ('card_mobile_v1_auth','card_mobile_v1_read','card_mobile_v1_command','card_mobile_v1_ai',
         'card_mobile_v1_pipeline',
         'card_media_v2_stage','card_media_v2_commit','card_media_v2_reconcile',
         'card_visitor_v1_read','card_visitor_v1_command',
         'card_visitor_v1_admin_get','card_visitor_v1_admin_save',
         'card_engagement_v1_notification_get','card_engagement_v1_notification_save',
         'card_engagement_v1_notification_claim','card_engagement_v1_notification_check',
         'card_engagement_v1_notification_finish')
     ORDER BY p.proname`,
  )).rows;
  // Visitor H5 intentionally made the five notification RPCs accept mobile actors through
  // engagement_v1_owner_scope/task_scope; that behavior is covered by the visitor SQL tests.
  assert.equal(targets.length, 73, `unexpected legacy public RPC count: ${targets.map(r => r.name).join(',')}`);
  for (const expectedName of [
    'card_content_v1_profile_get', 'card_content_v1_contact_save', 'card_content_v1_product_save',
    'card_ui2_v1_read', 'card_ui2_v1_command', 'card_cards_v1_publish', 'card_cards_v2_prepare',
    'card_cards_v4_public_read', 'card_runtime_v1_query', 'card_engagement_v1_contact_submit',
    'card_media_v1_owner_authorize', 'card_media_v2_gc_page', 'card_identity_v1_merchant_get',
  ]) {
    assert.equal(targets.some(row => row.name === expectedName), true, `missing target ${expectedName}`);
  }

  const guardTables = [
    'card_app.operation_requests', 'card_app.catalog_products', 'card_app.catalog_terms',
    'card_app.merchant_media', 'card_app.mobile_featured_links', 'card_app.merchants',
    'card_app.card_templates', 'card_app.card_publications', 'card_app.shared_cards',
    'card_app.card_visitors', 'card_app.card_leads', 'card_app.admin_audit',
  ];
  const before = await sqlSnapshot(db, guardTables);
  for (const target of targets) {
    const requestSpec = target.arg_count >= 3 ? { mode: 'value', value: {} } : OMIT;
    await expectCardError(
      callCard(db, target.name, mobileCtx, {}, requestSpec),
      400, 'identity_rpc_invalid',
    );
  }
  assert.deepEqual(await sqlSnapshot(db, guardTables), before);

  // Pre-seed matching journal rows to prove rejection happens before replay.
  const replayOps = [
    {
      operation: 'home.module.save', merchantId: 'merchant-a',
      input: { moduleId: 'business', expectedDataVersion: 2, module: { enabled: true, items: [] } },
    },
    {
      operation: 'contact.save', merchantId: 'merchant-a',
      input: { contact: { name: '联系人', phone: '13800138000', address: '', qrMediaId: '', wechatId: '' } },
    },
    {
      operation: 'product.save', merchantId: 'merchant-a',
      input: {
        productId: null, id: 'p-replay',
        product: {
          name: '重放产品', sku: '', description: '', categoryId: null, tagIds: [], mediaIds: ['img-a'],
        },
        preserveCategory: false, tagOnly: false,
      },
    },
    { operation: 'contact.mode.save', merchantId: 'merchant-a', input: { mode: 'form' } },
  ];
  const replays = replayOps.map(entry => {
    const args = { operation: entry.operation, merchantId: entry.merchantId, input: entry.input };
    const requestId = randomUUID();
    const req = envelope('card_ui2_v1_command', args, mobileCtx.actor, NOW, requestId);
    return { args, req, requestId, requestHash: req.requestHash };
  });
  for (const replay of replays) {
    await db.query(
      `INSERT INTO card_app.operation_requests(scope,operation,request_id,request_hash,result,expires_at)
       VALUES($1,$2,$3,$4,$5::jsonb,to_timestamp($6::double precision/1000.0))`,
      [
        `business:ui2:mobile:${TA}:merchant-a`, 'card_ui2_v1_command', replay.requestId,
        replay.requestHash, JSON.stringify({ marker: 'LEGACY_REPLAY_MUST_NOT_LEAK' }),
        NOW + SESSION_TTL_MS,
      ],
    );
  }
  const beforeReplay = await sqlSnapshot(db, guardTables);
  for (const replay of replays) {
    await expectCardError(
      callCard(db, 'card_ui2_v1_command', mobileCtx, replay.args, { mode: 'value', value: replay.req }),
      400, 'identity_rpc_invalid',
    );
  }
  assert.deepEqual(await sqlSnapshot(db, guardTables), beforeReplay);
  const rows = (await db.query(
    `SELECT request_id, result FROM card_app.operation_requests
     WHERE scope=$1 AND operation='card_ui2_v1_command' AND request_id = ANY($2::text[])
     ORDER BY request_id`,
    [`business:ui2:mobile:${TA}:merchant-a`, replays.map(r => r.requestId)],
  )).rows;
  assert.equal(rows.length, replays.length);
  for (const row of rows) assert.deepEqual(row.result, { marker: 'LEGACY_REPLAY_MUST_NOT_LEAK' });
});

// ---------------------------------------------------------------------------
// 11. Mobile media principal, stage/commit/reconcile, reset race, limits, old principals
// ---------------------------------------------------------------------------
test('mobile media principal, stage/commit/reconcile, reset race, limits and old principal regression', async (t) => {
  const db = await createMobileDatabase(t);
  const admin = adminActor();
  await seedAdmin(db, admin);
  await insertMerchant(db, { id: 'merchant-a', name: '商家A', dataVersion: 2, profile: { name: '商家A' } });
  await insertMerchant(db, { id: 'merchant-b', name: '商家B', dataVersion: 4, profile: { name: '商家B' } });
  const vidRef = await insertMedia(db, {
    id: 'vid-a', merchantId: 'merchant-a', kind: 'video', contentType: 'video/mp4', bytes: 300,
    objects: { main: mediaObject('merchant-a', 'vid-a', { contentType: 'video/mp4', bytes: 300 }) },
  });
  await insertMedia(db, { id: 'img-src', merchantId: 'merchant-a', bytes: 100 });
  await insertMedia(db, { id: 'img-b', merchantId: 'merchant-b', bytes: 80 });
  const VA = verifier('a');
  const EA = epoch();
  const VB = verifier('b');
  const EB = epoch();
  await setCredentials(db, admin, { merchantId: 'merchant-a', phone: '13800138000', verifierText: VA, epochText: EA, nowMs: NOW });
  await setCredentials(db, admin, { merchantId: 'merchant-b', phone: '13900139000', verifierText: VB, epochText: EB, nowMs: NOW });
  const TA = hex(111);
  const TB = hex(112);
  const TA2 = hex(113);
  const TA3 = hex(114);
  await commitLogin(db, { phone: '13800138000', epochText: EA, verifierText: VA, tokenDigest: TA, issuedAtMs: NOW, nowMs: NOW });
  await commitLogin(db, { phone: '13900139000', epochText: EB, verifierText: VB, tokenDigest: TB, issuedAtMs: NOW, nowMs: NOW });

  const mobileCtx = token => ctx(mobileActor(token), NOW);
  const stage = (contextValue, args) => callMediaV2(db, 'card_media_v2_stage', contextValue, args);
  const commit = (contextValue, args) => callMediaV2(db, 'card_media_v2_commit', contextValue, args);
  const reconcile = (contextValue, args) => callMediaV2(db, 'card_media_v2_reconcile', contextValue, args);
  const handleOf = result => ({
    operationId: result.operationId, issuedAtMs: result.issuedAtMs, stageHash: result.stageHash,
  });
  async function sqlHash(values) {
    const { rows } = await serviceQuery(
      db, 'SELECT card_app.media_v2_hash($1::jsonb) AS value', [JSON.stringify(values)],
    );
    return rows[0].value;
  }
  async function stageRow(operationId) {
    return (await db.query(
      `SELECT scope,operation,request_hash,result FROM card_app.operation_requests
       WHERE operation='card_media_v2_stage' AND request_id=$1`,
      [operationId],
    )).rows[0];
  }
  async function usageFor(token) {
    return (await readMobile(db, token, 'media.usage', {}, NOW)).value;
  }
  async function setStorageMetadata(main, metadata) {
    const existing = await db.query(
      'SELECT id FROM storage.objects WHERE bucket_id=$1 AND name=$2', [main.bucket, main.objectKey],
    );
    if (existing.rows[0]) {
      await db.query('UPDATE storage.objects SET metadata=$1::jsonb WHERE id=$2', [
        JSON.stringify(metadata), existing.rows[0].id,
      ]);
    } else {
      await db.query(
        `INSERT INTO storage.objects(id,bucket_id,name,metadata,version,created_at)
         VALUES($1,$2,$3,$4::jsonb,'1',now())`,
        [randomUUID(), main.bucket, main.objectKey, JSON.stringify(metadata)],
      );
    }
  }
  function makeStageArgs({
    operationId = randomUUID(), issuedAtMs = NOW, kind = 'owner', merchantId = 'merchant-a',
    mediaId, mediaKind = 'image', contentType = 'image/png', bytes = 128,
    sourceMediaId = null, poster = false, objectKey, sha256Value = 'a'.repeat(64),
  }) {
    const baseKey = kind === 'platform'
      ? `business/v1/platform/${mediaId}/main`
      : `business/v1/merchant/${merchantId}/${mediaId}/main`;
    const actualKey = objectKey ?? baseKey;
    const objects = {
      main: {
        bucket: 'card-business-private', objectKey: actualKey, contentType, bytes, sha256: sha256Value,
      },
    };
    if (poster) {
      objects.poster = {
        bucket: 'card-business-private', objectKey: actualKey.replace(/\/main$/, '/poster'),
        contentType: 'image/png', bytes: 50, sha256: 'b'.repeat(64),
      };
    }
    return {
      operationId, issuedAtMs, kind, merchantId, mediaId, mediaKind, contentType, bytes,
      sourceMediaId, objects,
    };
  }
  async function dbVersion(merchantId = 'merchant-a') {
    return (await db.query(
      'SELECT data_version FROM card_app.merchants WHERE id=$1', [merchantId],
    )).rows[0].data_version;
  }

  // Initial usage and media.ref (video readable, cross-tenant 404).
  const initialAUsage = await usageFor(TA);
  assert.deepEqual(initialAUsage, {
    usedBytes: 400, reservedBytes: 0, limitBytes: 524288000,
    availableBytes: 524288000 - 400, reliable: true,
  });
  const initialBUsage = await usageFor(TB);
  assert.deepEqual(initialBUsage, {
    usedBytes: 80, reservedBytes: 0, limitBytes: 524288000,
    availableBytes: 524288000 - 80, reliable: true,
  });
  const vidRead = await readMobile(db, TA, 'media.ref', { mediaId: 'vid-a' }, NOW);
  assert.deepEqual(vidRead.value, { ref: vidRef.main });
  await expectCardError(
    readMobile(db, TA, 'media.ref', { mediaId: 'img-b' }, NOW),
    404, 'media_not_found', 'media_missing',
  );

  // Stage m1: principal, row shape, replay and conflicts.
  const expectedMobilePrincipal = await sqlHash(['mobile', 'merchant-a', EA, TA]);
  const m1Args = makeStageArgs({ mediaId: 'm1', bytes: 128, contentType: 'image/png' });
  const m1Stage = await stage(mobileCtx(TA), m1Args);
  assert.deepEqual(Object.keys(m1Stage).sort(), [
    'issuedAtMs', 'leaseUntilMs', 'mediaId', 'objects', 'operationId', 'stageHash', 'state',
  ]);
  assert.equal(m1Stage.state, 'uploading');
  assert.equal(m1Stage.operationId, m1Args.operationId);
  assert.equal(m1Stage.issuedAtMs, NOW);
  assert.equal(m1Stage.leaseUntilMs, NOW + 900000);
  assert.equal(m1Stage.mediaId, 'm1');
  assert.deepEqual(m1Stage.objects, m1Args.objects);
  const m1Row = await stageRow(m1Args.operationId);
  assert.equal(m1Row.scope, 'runtime:media:v2:owner:merchant-a');
  assert.equal(m1Row.operation, 'card_media_v2_stage');
  assert.equal(m1Row.result.state, 'uploading');
  assert.equal(m1Row.result.principal, expectedMobilePrincipal);
  assert.equal(m1Row.result.stageHash, m1Stage.stageHash);
  assert.deepEqual(m1Row.result.manifest, m1Args);
  const m1StageReplay = await stage(mobileCtx(TA), m1Args);
  assert.deepEqual(m1StageReplay, m1Stage);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.operation_requests WHERE operation='card_media_v2_stage' AND request_id=$1",
    [m1Args.operationId],
  )).rows[0].c, 1);
  const m1ConflictArgs = {
    ...m1Args, bytes: 129, objects: { main: { ...m1Args.objects.main, bytes: 129 } },
  };
  await expectCardError(stage(mobileCtx(TA), m1ConflictArgs), 409, 'idempotency_conflict');
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.operation_requests WHERE operation='card_media_v2_stage' AND request_id=$1",
    [m1Args.operationId],
  )).rows[0].c, 1);
  const stageUsage = await usageFor(TA);
  assert.equal(stageUsage.usedBytes, 400);
  assert.equal(stageUsage.reservedBytes, 128);
  assert.equal(stageUsage.availableBytes, 524288000 - 528);

  // Stage negatives: cross-tenant, platform, video/contentType/poster, path, bytes type.
  await expectCardError(
    stage(mobileCtx(TA), makeStageArgs({ mediaId: 'm-cross', merchantId: 'merchant-b' })),
    404, 'merchant_not_found',
  );
  await expectCardError(
    stage(mobileCtx(TA), makeStageArgs({ mediaId: 'm-platform', kind: 'platform', merchantId: null })),
    400, 'mobile_rpc_invalid',
  );
  await expectCardError(
    stage(mobileCtx(TA), makeStageArgs({
      mediaId: 'm-vtype', mediaKind: 'video', contentType: 'video/webm', bytes: 300,
    })),
    400, 'mobile_rpc_invalid',
  );
  await expectCardError(
    stage(mobileCtx(TA), makeStageArgs({
      mediaId: 'm-img-video-type', mediaKind: 'image', contentType: 'video/mp4', bytes: 300,
    })),
    400, 'mobile_rpc_invalid',
  );
  await expectCardError(
    stage(mobileCtx(TA), makeStageArgs({ mediaId: 'm-poster', poster: true })),
    400, 'mobile_rpc_invalid',
  );
  await expectCardError(
    stage(mobileCtx(TA), makeStageArgs({
      mediaId: 'm-badpath', objectKey: 'business/v1/merchant/merchant-b/m-badpath/main',
    })),
    400, 'business_rpc_invalid',
  );
  const badBytesArgs = makeStageArgs({ mediaId: 'm-badbytes' });
  badBytesArgs.bytes = '128';
  await expectCardError(stage(mobileCtx(TA), badBytesArgs), 400, 'business_rpc_invalid');

  // Commit m1: missing/wrong storage metadata fails 503; then success and replay.
  const versionBeforeM1Commit = await dbVersion();
  await expectCardError(commit(mobileCtx(TA), handleOf(m1Stage)), 503, 'blob_store_unavailable');
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_media WHERE id='m1'",
  )).rows[0].c, 0);
  await setStorageMetadata(m1Args.objects.main, { size: 127, mimetype: 'image/png' });
  await expectCardError(commit(mobileCtx(TA), handleOf(m1Stage)), 503, 'blob_store_unavailable');
  await setStorageMetadata(m1Args.objects.main, { size: 128, mimetype: 'image/jpeg' });
  await expectCardError(commit(mobileCtx(TA), handleOf(m1Stage)), 503, 'blob_store_unavailable');
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_media WHERE id='m1'",
  )).rows[0].c, 0);
  assert.equal(await dbVersion(), versionBeforeM1Commit);
  await setStorageMetadata(m1Args.objects.main, { size: 128, mimetype: 'image/png' });
  const m1Asset = { id: 'm1', kind: 'image', contentType: 'image/png', bytes: 128, hasPoster: false };
  const m1Commit = await commit(mobileCtx(TA), handleOf(m1Stage));
  assert.deepEqual(m1Commit, m1Asset);
  assert.equal(await dbVersion(), versionBeforeM1Commit + 1);
  const m1MediaRow = (await db.query(
    "SELECT id,merchant_id,kind,content_type,bytes,source_id,objects FROM card_app.merchant_media WHERE id='m1'",
  )).rows[0];
  assert.deepEqual(m1MediaRow, {
    id: 'm1', merchant_id: 'merchant-a', kind: 'image', content_type: 'image/png',
    bytes: 128, source_id: null, objects: m1Args.objects,
  });
  const m1CommittedRow = await stageRow(m1Args.operationId);
  assert.equal(m1CommittedRow.result.state, 'committed');
  assert.deepEqual(m1CommittedRow.result.result, m1Asset);
  const versionAfterM1Commit = await dbVersion();
  const m1CommitReplay = await commit(mobileCtx(TA), handleOf(m1Stage));
  assert.deepEqual(m1CommitReplay, m1Asset);
  assert.equal(await dbVersion(), versionAfterM1Commit);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_media WHERE id='m1'",
  )).rows[0].c, 1);
  const usageAfterM1 = await usageFor(TA);
  assert.equal(usageAfterM1.usedBytes, 528);
  assert.equal(usageAfterM1.reservedBytes, 0);
  assert.equal(usageAfterM1.availableBytes, 524288000 - 528);

  // Quota failure: existing 413 tuple and full rollback.
  const quotaBefore = await sqlSnapshot(db, [
    'card_app.operation_requests', 'card_app.ui2_media_objects', 'card_app.merchant_media',
  ]);
  await serviceQuery(db, "UPDATE card_app.merchants SET media_limit_bytes=600 WHERE id='merchant-a'");
  const quotaArgs = makeStageArgs({ mediaId: 'm-quota', bytes: 100 });
  await expectCardError(stage(mobileCtx(TA), quotaArgs), 413, 'quota_exceeded');
  assert.deepEqual(await sqlSnapshot(db, [
    'card_app.operation_requests', 'card_app.ui2_media_objects', 'card_app.merchant_media',
  ]), quotaBefore);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.operation_requests WHERE request_id=$1",
    [quotaArgs.operationId],
  )).rows[0].c, 0);
  await serviceQuery(db, "UPDATE card_app.merchants SET media_limit_bytes=524288000 WHERE id='merchant-a'");

  // Same merchant second session can commit its own? No: different tokenDigest cannot commit other stage.
  await commitLogin(db, {
    phone: '13800138000', epochText: EA, verifierText: VA, tokenDigest: TA2,
    issuedAtMs: NOW, nowMs: NOW,
  });
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_mobile_sessions WHERE merchant_id='merchant-a' AND revoked_at IS NULL",
  )).rows[0].c, 2);
  const takeoverArgs = makeStageArgs({ mediaId: 'm-takeover', bytes: 64 });
  const takeoverStage = await stage(mobileCtx(TA), takeoverArgs);
  assert.equal(takeoverStage.state, 'uploading');
  await setStorageMetadata(takeoverArgs.objects.main, { size: 64, mimetype: 'image/png' });
  const versionBeforeTakeover = await dbVersion();
  await expectCardError(commit(mobileCtx(TA2), handleOf(takeoverStage)), 409, 'idempotency_conflict');
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_media WHERE id='m-takeover'",
  )).rows[0].c, 0);
  assert.equal(await dbVersion(), versionBeforeTakeover);
  const mobileReconcile = await reconcile(mobileCtx(TA), handleOf(takeoverStage));
  assert.equal(mobileReconcile.state, 'uploading');
  assert.equal(mobileReconcile.operationId, takeoverArgs.operationId);
  const takeoverAsset = { id: 'm-takeover', kind: 'image', contentType: 'image/png', bytes: 64, hasPoster: false };
  assert.deepEqual(await commit(mobileCtx(TA), handleOf(takeoverStage)), takeoverAsset);
  assert.equal(await dbVersion(), versionBeforeTakeover + 1);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_media WHERE id='m-takeover'",
  )).rows[0].c, 1);

  // SQL size limits unchanged: >5MiB image rejected; 300KiB+1 and exact 5MiB accepted.
  const tooBigArgs = makeStageArgs({ mediaId: 'm-too-big', bytes: 5242881, sha256Value: 'c'.repeat(64) });
  const sizeBefore = await sqlSnapshot(db, [
    'card_app.operation_requests', 'card_app.ui2_media_objects', 'card_app.merchant_media',
  ]);
  await expectCardError(stage(mobileCtx(TA), tooBigArgs), 400, 'business_rpc_invalid');
  assert.deepEqual(await sqlSnapshot(db, [
    'card_app.operation_requests', 'card_app.ui2_media_objects', 'card_app.merchant_media',
  ]), sizeBefore);
  const b300Args = makeStageArgs({
    mediaId: 'b-300k', merchantId: 'merchant-b', bytes: 307201, contentType: 'image/png',
  });
  const b300Stage = await stage(mobileCtx(TB), b300Args);
  assert.equal(b300Stage.state, 'uploading');
  const b5mArgs = makeStageArgs({
    mediaId: 'b-5m', merchantId: 'merchant-b', bytes: 5242880, contentType: 'image/png',
  });
  const b5mStage = await stage(mobileCtx(TB), b5mArgs);
  assert.equal(b5mStage.state, 'uploading');
  const usageAfterBStages = await usageFor(TB);
  assert.equal(usageAfterBStages.usedBytes, 80);
  assert.equal(usageAfterBStages.reservedBytes, 307201 + 5242880);

  // sourceMediaId: cross-tenant/video rejected, own image and chained source succeed.
  const srcBArgs = makeStageArgs({ mediaId: 'm-src-b', sourceMediaId: 'img-b', bytes: 128 });
  const srcBStage = await stage(mobileCtx(TA), srcBArgs);
  await setStorageMetadata(srcBArgs.objects.main, { size: 128, mimetype: 'image/png' });
  await expectCardError(commit(mobileCtx(TA), handleOf(srcBStage)), 400, 'invalid_input', 'source_image_missing');
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_media WHERE id='m-src-b'",
  )).rows[0].c, 0);
  const srcVideoArgs = makeStageArgs({ mediaId: 'm-src-video', sourceMediaId: 'vid-a', bytes: 128 });
  const srcVideoStage = await stage(mobileCtx(TA), srcVideoArgs);
  await setStorageMetadata(srcVideoArgs.objects.main, { size: 128, mimetype: 'image/png' });
  await expectCardError(commit(mobileCtx(TA), handleOf(srcVideoStage)), 400, 'invalid_input', 'source_image_missing');
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_media WHERE id='m-src-video'",
  )).rows[0].c, 0);
  const srcOkArgs = makeStageArgs({ mediaId: 'm-src-ok', sourceMediaId: 'img-src', bytes: 128 });
  const srcOkStage = await stage(mobileCtx(TA), srcOkArgs);
  await setStorageMetadata(srcOkArgs.objects.main, { size: 128, mimetype: 'image/png' });
  const versionBeforeSrcOk = await dbVersion();
  const srcOkCommit = await commit(mobileCtx(TA), handleOf(srcOkStage));
  assert.deepEqual(srcOkCommit, {
    id: 'm-src-ok', kind: 'image', contentType: 'image/png', bytes: 128, hasPoster: false,
    sourceMediaId: 'img-src',
  });
  assert.equal(await dbVersion(), versionBeforeSrcOk + 1);
  const srcChainArgs = makeStageArgs({ mediaId: 'm-src-chain', sourceMediaId: 'm-src-ok', bytes: 128 });
  const srcChainStage = await stage(mobileCtx(TA), srcChainArgs);
  await setStorageMetadata(srcChainArgs.objects.main, { size: 128, mimetype: 'image/png' });
  const srcChainCommit = await commit(mobileCtx(TA), handleOf(srcChainStage));
  assert.deepEqual(srcChainCommit, {
    id: 'm-src-chain', kind: 'image', contentType: 'image/png', bytes: 128, hasPoster: false,
    sourceMediaId: 'img-src',
  });
  assert.equal((await db.query(
    "SELECT source_id FROM card_app.merchant_media WHERE id='m-src-chain'",
  )).rows[0].source_id, 'img-src');

  // Reset race: old session revoked, new epoch/token cannot take over staged operation.
  const resetArgs = makeStageArgs({ mediaId: 'm-reset', bytes: 64 });
  const resetStage = await stage(mobileCtx(TA), resetArgs);
  assert.equal(resetStage.state, 'uploading');
  await setStorageMetadata(resetArgs.objects.main, { size: 64, mimetype: 'image/png' });
  const E2 = epoch();
  const V2 = verifier('b');
  await setCredentials(db, admin, {
    merchantId: 'merchant-a', phone: '13800138000', verifierText: V2, epochText: E2, nowMs: NOW,
  });
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_mobile_sessions WHERE merchant_id='merchant-a' AND revoked_at IS NULL",
  )).rows[0].c, 0);
  await expectCardError(commit(mobileCtx(TA), handleOf(resetStage)), 401, 'mobile_session_required');
  await expectCardError(reconcile(mobileCtx(TA), handleOf(resetStage)), 401, 'mobile_session_required');
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_media WHERE id='m-reset'",
  )).rows[0].c, 0);
  assert.equal((await stageRow(resetArgs.operationId)).result.state, 'uploading');
  assert.equal((await db.query(
    'SELECT count(*)::int AS c FROM card_app.operation_requests WHERE request_id=$1',
    [resetArgs.operationId],
  )).rows[0].c, 1);
  await expectCardError(stage(mobileCtx(TA), resetArgs), 401, 'mobile_session_required');
  assert.equal((await db.query(
    'SELECT count(*)::int AS c FROM card_app.operation_requests WHERE request_id=$1',
    [resetArgs.operationId],
  )).rows[0].c, 1);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_media WHERE id='m-reset'",
  )).rows[0].c, 0);
  assert.equal((await stageRow(resetArgs.operationId)).result.state, 'uploading');
  await commitLogin(db, {
    phone: '13800138000', epochText: E2, verifierText: V2, tokenDigest: TA3,
    issuedAtMs: NOW, nowMs: NOW,
  });
  await expectCardError(stage(mobileCtx(TA3), resetArgs), 409, 'idempotency_conflict');
  assert.equal((await db.query(
    'SELECT count(*)::int AS c FROM card_app.operation_requests WHERE request_id=$1',
    [resetArgs.operationId],
  )).rows[0].c, 1);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_media WHERE id='m-reset'",
  )).rows[0].c, 0);
  assert.equal((await stageRow(resetArgs.operationId)).result.state, 'uploading');
  await expectCardError(commit(mobileCtx(TA3), handleOf(resetStage)), 409, 'idempotency_conflict');
  await expectCardError(reconcile(mobileCtx(TA3), handleOf(resetStage)), 409, 'idempotency_conflict');
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.merchant_media WHERE id='m-reset'",
  )).rows[0].c, 0);
  assert.equal((await stageRow(resetArgs.operationId)).result.state, 'uploading');
  const gcPage = await callMediaV2(
    db, 'card_media_v2_gc_page', ctx(serviceActor(), NOW + 900001), { after: null, limit: 100 },
  );
  assert.equal(Array.isArray(gcPage.items), true);
  assert.equal(gcPage.items.some(item =>
    item.operationId === resetArgs.operationId && item.state === 'uploading'), true);
  await expectCardError(
    callMediaV2(db, 'card_media_v2_gc_page', mobileCtx(TA3), { after: null, limit: 100 }),
    400, 'identity_rpc_invalid',
  );
  await expectCardError(
    callCard(db, 'card_media_v1_owner_authorize', mobileCtx(TA3), {}, OMIT),
    400, 'identity_rpc_invalid',
  );

  // Legacy admin / wechat-owner / service principal behavior remains unchanged.
  const adminStageArgs = makeStageArgs({ mediaId: 'm-admin', bytes: 128 });
  const adminStage = await stage(ctx(admin, NOW), adminStageArgs);
  assert.equal(adminStage.state, 'uploading');
  assert.equal(
    (await stageRow(adminStageArgs.operationId)).result.principal,
    await sqlHash(['admin', admin.epoch]),
  );
  await setStorageMetadata(adminStageArgs.objects.main, { size: 128, mimetype: 'image/png' });
  assert.deepEqual(await commit(ctx(admin, NOW), handleOf(adminStage)), {
    id: 'm-admin', kind: 'image', contentType: 'image/png', bytes: 128, hasPoster: false,
  });
  const ownerActor = await seedWechatOwner(db, 'merchant-a', { tokenDigest: hex(0x88) });
  const ownerStageArgs = makeStageArgs({ mediaId: 'm-owner', bytes: 128 });
  const ownerStage = await stage(ctx(ownerActor, NOW), ownerStageArgs);
  assert.equal(ownerStage.state, 'uploading');
  assert.equal(
    (await stageRow(ownerStageArgs.operationId)).result.principal,
    await sqlHash([ownerActor.appId, 'open-merchant-a']),
  );
  const serviceReconcile = await reconcile(ctx(serviceActor(), NOW), handleOf(ownerStage));
  assert.equal(serviceReconcile.state, 'uploading');
  assert.equal(serviceReconcile.operationId, ownerStageArgs.operationId);
  const servicePrincipal = (await serviceQuery(
    db, 'SELECT card_app.media_v2_principal($1::jsonb,$2::jsonb,true) AS value',
    [
      JSON.stringify(ctx(serviceActor(), NOW)),
      JSON.stringify({ kind: 'owner', merchantId: 'merchant-a' }),
    ],
  )).rows[0].value;
  assert.equal(servicePrincipal, 'service');
  await setStorageMetadata(ownerStageArgs.objects.main, { size: 128, mimetype: 'image/png' });
  assert.deepEqual(await commit(ctx(ownerActor, NOW), handleOf(ownerStage)), {
    id: 'm-owner', kind: 'image', contentType: 'image/png', bytes: 128, hasPoster: false,
  });

  // Existing factory video still readable by the merchant; final usage matches inventory.
  const vidReadFinal = await readMobile(db, TA3, 'media.ref', { mediaId: 'vid-a' }, NOW);
  assert.deepEqual(vidReadFinal.value, { ref: vidRef.main });
  const finalUsage = await usageFor(TA3);
  const sqlUsage = (await serviceQuery(
    db, "SELECT card_app.ui2_media_usage('merchant-a') AS value",
  )).rows[0].value;
  assert.deepEqual(finalUsage, sqlUsage);
  const inventory = (await serviceQuery(
    db,
    `SELECT COALESCE(SUM(bytes) FILTER (WHERE state='used'),0) AS used,
       COALESCE(SUM(bytes) FILTER (WHERE state='reserved'),0) AS reserved
     FROM card_app.ui2_media_inventory() i
     WHERE i.merchant_id='merchant-a'
       OR i.merchant_id IS NULL AND i.object_key LIKE 'business/v1/merchant/merchant-a/%'`,
  )).rows[0];
  assert.equal(finalUsage.usedBytes, Number(inventory.used));
  assert.equal(finalUsage.reservedBytes, Number(inventory.reserved));
  assert.equal(finalUsage.reliable, true);
  assert.equal(finalUsage.usedBytes, 400 + 128 + 64 + 128 + 128 + 128 + 128);
  assert.equal(finalUsage.reservedBytes, 64 + 128 + 128);
});

// ---------------------------------------------------------------------------
// 12. Readiness drift negatives, ACL/RLS checks and manifest tamper
// ---------------------------------------------------------------------------
test('readiness drift negatives and manifest_check tamper', async (t) => {
  const db = await createMobileDatabase(t);
  const serviceCtx = ctx(serviceActor(), NOW);
  async function callReadiness() {
    return asService(db, tx => tx.query(
      'SELECT card_app.ui2_readiness($1::jsonb,$2::jsonb) AS value',
      [JSON.stringify(serviceCtx), '{}'],
    ));
  }
  const ready = (await callReadiness()).rows[0].value;
  assert.equal(ready.ready, true);
  assert.equal(ready.rpcCount, 90);
  assert.equal(ready.tableCount, 33);
  assert.equal(ready.migrations.length, 43);
  const cleanFingerprint = await tableFingerprints(db);

  async function expectReadinessDrift(mutateSql) {
    let caught;
    try {
      await db.transaction(async tx => {
        await tx.exec(mutateSql);
        await tx.exec('SET LOCAL ROLE service_role');
        await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", ['service_role']);
        await tx.query(
          'SELECT card_app.ui2_readiness($1::jsonb,$2::jsonb)',
          [JSON.stringify(serviceCtx), '{}'],
        );
      });
    } catch (error) {
      caught = error;
    }
    assert.ok(caught, `readiness must reject drift: ${mutateSql}`);
    assert.equal(caught.code, 'PT400', `drift status: ${mutateSql}: ${caught.message}`);
    assert.deepEqual(decodeCardError(caught), { code: 'business_rpc_invalid', messageKey: 'default' });
  }

  const drifts = [
    // Ledger missing / mutated.
    "DELETE FROM card_meta.schema_migrations WHERE version='20261214010000'",
    "UPDATE card_meta.schema_migrations SET name='drift_name' WHERE version='20261214012000'",
    "UPDATE card_meta.schema_migrations SET version='20261214012001' WHERE version='20261214012000'",
    "UPDATE card_meta.schema_migrations SET application_table_count=26 WHERE version='20261214012000'",
    "DELETE FROM card_meta.schema_migrations WHERE version='20261216010000'",
    "UPDATE card_meta.schema_migrations SET application_table_count=30 WHERE version='20261216010000'",
    "DELETE FROM card_meta.schema_migrations WHERE version='20261217010000'",
    "UPDATE card_meta.schema_migrations SET application_table_count=30 WHERE version='20261217010000'",
    "DELETE FROM card_meta.schema_migrations WHERE version='20261217020000'",
    "UPDATE card_meta.schema_migrations SET application_table_count=30 WHERE version='20261217020000'",
    "UPDATE card_meta.schema_migrations SET name='drift_name' WHERE version='20261217020000'",
    "DELETE FROM card_meta.schema_migrations WHERE version='20261218010000'",
    "UPDATE card_meta.schema_migrations SET application_table_count=30 WHERE version='20261218010000'",
    "UPDATE card_meta.schema_migrations SET name='drift_name' WHERE version='20261218010000'",
    "DELETE FROM card_meta.schema_migrations WHERE version='20261225010000'",
    "UPDATE card_meta.schema_migrations SET application_table_count=31 WHERE version='20261225010000'",
    "DELETE FROM card_meta.schema_migrations WHERE version='20261228010000'",
    "UPDATE card_meta.schema_migrations SET name='drift_name' WHERE version='20261228010000'",
    "DELETE FROM card_meta.schema_migrations WHERE version='20261229010000'",
    "UPDATE card_meta.schema_migrations SET application_table_count=32 WHERE version='20261229010000'",
    "UPDATE card_meta.schema_migrations SET name='drift_name' WHERE version='20261229010000'",
    "DELETE FROM card_meta.schema_migrations WHERE version='20261229020000'",
    "UPDATE card_meta.schema_migrations SET application_table_count=32 WHERE version='20261229020000'",
    "UPDATE card_meta.schema_migrations SET name='drift_name' WHERE version='20261229020000'",
    "DELETE FROM card_meta.schema_migrations WHERE version='20261229030000'",
    "UPDATE card_meta.schema_migrations SET application_table_count=32 WHERE version='20261229030000'",
    "UPDATE card_meta.schema_migrations SET name='drift_name' WHERE version='20261229030000'",
    "DELETE FROM card_meta.schema_migrations WHERE version='20261229040000'",
    "UPDATE card_meta.schema_migrations SET application_table_count=32 WHERE version='20261229040000'",
    "UPDATE card_meta.schema_migrations SET name='drift_name' WHERE version='20261229040000'",
    // RLS / policies.
    'ALTER TABLE card_app.merchant_mobile_credentials DISABLE ROW LEVEL SECURITY',
    'ALTER TABLE card_app.mobile_featured_links DISABLE ROW LEVEL SECURITY',
    'ALTER TABLE card_app.merchant_ai_flat_jobs DISABLE ROW LEVEL SECURITY',
    'ALTER TABLE card_app.merchant_ai_pipelines DISABLE ROW LEVEL SECURITY',
    'ALTER TABLE card_app.visitor_showcase_settings DISABLE ROW LEVEL SECURITY',
    'CREATE POLICY drift_anon ON card_app.merchant_mobile_credentials FOR SELECT TO anon USING (true)',
    'CREATE POLICY drift_auth ON card_app.merchant_mobile_sessions FOR SELECT TO authenticated USING (true)',
    'CREATE POLICY drift_public ON card_app.mobile_featured_links FOR SELECT USING (true)',
    'CREATE POLICY drift_visitor_anon ON card_app.visitor_showcase_settings FOR SELECT TO anon USING (true)',
    // Privileges.
    'GRANT SELECT ON card_app.merchant_mobile_credentials TO anon',
    'GRANT INSERT ON card_app.mobile_featured_links TO authenticated',
    'GRANT SELECT ON card_app.visitor_showcase_settings TO anon',
    'GRANT SELECT ON card_app.merchant_ai_flat_jobs TO anon',
    'GRANT SELECT ON card_app.merchant_ai_pipelines TO anon',
    'GRANT EXECUTE ON FUNCTION public.card_mobile_v1_read(jsonb,jsonb) TO anon',
    'GRANT EXECUTE ON FUNCTION public.card_mobile_v1_command(jsonb,jsonb,jsonb) TO PUBLIC',
    'GRANT EXECUTE ON FUNCTION public.card_visitor_v1_admin_get(jsonb,jsonb) TO anon',
    'GRANT EXECUTE ON FUNCTION card_app.visitor_v1_columns(text) TO PUBLIC',
    // Function metadata.
    'ALTER FUNCTION public.card_mobile_v1_read(jsonb,jsonb) SECURITY DEFINER',
    'ALTER FUNCTION public.card_visitor_v1_admin_save(jsonb,jsonb,jsonb) SECURITY DEFINER',
    'ALTER FUNCTION card_app.mobile_v1_utf16_prefix(text,integer) RESET search_path',
    'ALTER FUNCTION card_app.mobile_v1_utf16_prefix(text,integer) STABLE',
    'ALTER FUNCTION card_app.visitor_v1_columns(text) VOLATILE',
    'ALTER FUNCTION card_app.visitor_v1_columns(text) RESET search_path',
    "ALTER FUNCTION card_app.mobile_v1_home(text) SET statement_timeout='5s'",
    // Indexes.
    'DROP INDEX card_app.merchant_mobile_sessions_expiry_idx',
    'DROP INDEX card_app.mobile_ai_jobs_quota_date',
    'CREATE INDEX drift_extra_idx ON card_app.mobile_featured_links(merchant_id)',
    // Triggers.
    'DROP TRIGGER mobile_featured_home_cleanup ON card_app.merchants',
    'ALTER TRIGGER mobile_featured_product_delete ON card_app.catalog_products RENAME TO drift_trigger',
    // Public/private function listing and counts.
    'ALTER FUNCTION public.card_mobile_v1_read(jsonb,jsonb) RENAME TO card_mobile_v1_read_drift',
    `CREATE FUNCTION public.card_mobile_v1_extra(p_context jsonb, p_args jsonb) RETURNS jsonb
     LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS 'SELECT ''{}''::jsonb';
     REVOKE ALL ON FUNCTION public.card_mobile_v1_extra(jsonb,jsonb) FROM PUBLIC, anon, authenticated;
     GRANT EXECUTE ON FUNCTION public.card_mobile_v1_extra(jsonb,jsonb) TO service_role`,
    `CREATE FUNCTION card_app.mobile_v1_drift_private(p_value text) RETURNS text
     LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS 'SELECT $1';
     REVOKE ALL ON FUNCTION card_app.mobile_v1_drift_private(text) FROM PUBLIC, anon, authenticated;
     GRANT EXECUTE ON FUNCTION card_app.mobile_v1_drift_private(text) TO service_role`,
    // Table count.
    'CREATE TABLE card_app.mobile_drift_table(id text)',
  ];
  for (const drift of drifts) await expectReadinessDrift(drift);

  // After transactional rollbacks the schema and readiness are clean again.
  assert.deepEqual(await tableFingerprints(db), cleanFingerprint);
  const readyAgain = (await callReadiness()).rows[0].value;
  assert.deepEqual(readyAgain, ready);

  // Direct manifest_check: exact computed signature arrays pass, tampered arrays fail.
  const publicSignatures = (await serviceQuery(
    db,
    `SELECT jsonb_agg(p.proname||'('||pg_get_function_identity_arguments(p.oid)||')'
       ORDER BY p.proname,pg_get_function_identity_arguments(p.oid)) AS value
     FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public' AND p.proname ~ '^card_'`,
  )).rows[0].value;
  const privateSignatures = (await serviceQuery(
    db,
    `SELECT jsonb_agg(p.proname||'('||pg_get_function_identity_arguments(p.oid)||')'
       ORDER BY n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)) AS value
     FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname IN ('card_app','card_admin')`,
  )).rows[0].value;
  assert.equal(publicSignatures.length, 90);
  assert.equal(privateSignatures.length, 198);
  await serviceQuery(
    db, 'SELECT card_app.ui2_manifest_check($1::jsonb,$2::jsonb)',
    [JSON.stringify(publicSignatures), JSON.stringify(privateSignatures)],
  );
  const tamperedPublic = [...publicSignatures];
  tamperedPublic[0] = `${tamperedPublic[0]}_tampered`;
  await expectCardError(
    serviceQuery(
      db, 'SELECT card_app.ui2_manifest_check($1::jsonb,$2::jsonb)',
      [JSON.stringify(tamperedPublic), JSON.stringify(privateSignatures)],
    ),
    400, 'business_rpc_invalid',
  );
  const tamperedPrivate = [...privateSignatures];
  tamperedPrivate[tamperedPrivate.length - 1] = `${tamperedPrivate[tamperedPrivate.length - 1]}_tampered`;
  await expectCardError(
    serviceQuery(
      db, 'SELECT card_app.ui2_manifest_check($1::jsonb,$2::jsonb)',
      [JSON.stringify(publicSignatures), JSON.stringify(tamperedPrivate)],
    ),
    400, 'business_rpc_invalid',
  );

  // Legacy migration hashes still frozen; final clean readiness.
  for (const [file, hash] of LEGACY_MIGRATION_HASHES) {
    const content = await readFile(new URL(file, MIGRATION_DIR));
    assert.equal(sha256Hex(content), hash, `legacy migration changed: ${file}`);
  }
  assert.deepEqual((await callReadiness()).rows[0].value, ready);
});

test('mobile products.save SQL keeps omitted sku/tagIds and rejects direct null, untrimmed or duplicate inputs', async (t) => {
  const db = await createMobileDatabase(t);
  const admin = adminActor();
  await seedAdmin(db, admin);
  await insertMerchant(db, { id: 'merchant-a', name: '商家A', profile: { name: '商家A' } });
  await insertTerm(db, { merchantId: 'merchant-a', kind: 'category', id: 'cat-a', name: '分类A' });
  await insertTerm(db, { merchantId: 'merchant-a', kind: 'tag', id: 'tag-1', name: 'Alpha' });
  await insertMedia(db, { id: 'img-a', merchantId: 'merchant-a', bytes: 100 });
  const TA = hex(81);
  await setupAccount(db, admin, {
    merchantId: 'merchant-a', phone: '13800138000', verifierText: verifier('a'), epochText: epoch(), tokenDigest: TA,
  });
  const versionA = async () => (await db.query(
    "SELECT data_version FROM card_app.merchants WHERE id='merchant-a'",
  )).rows[0].data_version;
  const row = async id => (await db.query(
    "SELECT name,sku,tag_ids FROM card_app.catalog_products WHERE merchant_id='merchant-a' AND id=$1", [id],
  )).rows[0];
  const productBody = (overrides = {}) => ({
    name: 'SQL边界款', description: '描述', categoryId: 'cat-a', mediaIds: ['img-a'], ...overrides,
  });

  // Create with omitted sku/tagIds defaults to '' and [].
  const created = (await commandMobile(db, TA, 'products.save', {
    productId: null, id: 'p-default', product: productBody(),
  })).response;
  assert.equal(created.value.product.sku, '');
  assert.deepEqual(created.value.product.tagIds, []);
  assert.equal(created.value.dataVersion, await versionA());
  assert.equal((await row('p-default')).sku, '');
  assert.deepEqual((await row('p-default')).tag_ids, []);

  const seeded = (await commandMobile(db, TA, 'products.save', {
    productId: null, id: 'p-seed', product: productBody({ sku: 'SKU-OLD', tagIds: ['tag-1'] }),
  })).response;
  assert.equal(seeded.value.product.sku, 'SKU-OLD');
  assert.deepEqual(seeded.value.product.tagIds, ['tag-1']);
  assert.equal((await row('p-seed')).sku, 'SKU-OLD');
  assert.deepEqual((await row('p-seed')).tag_ids, ['tag-1']);

  // Omitted keys preserve the previous values.
  const omitted = (await commandMobile(db, TA, 'products.save', {
    productId: 'p-seed', id: 'p-seed', product: productBody({ name: '省略改名' }),
  })).response;
  assert.equal(omitted.value.product.name, '省略改名');
  assert.equal(omitted.value.product.sku, 'SKU-OLD');
  assert.deepEqual(omitted.value.product.tagIds, ['tag-1']);
  assert.equal((await row('p-seed')).sku, 'SKU-OLD');
  assert.deepEqual((await row('p-seed')).tag_ids, ['tag-1']);

  // Explicit '' and [] clear the stored values.
  const cleared = (await commandMobile(db, TA, 'products.save', {
    productId: 'p-seed', id: 'p-seed', product: productBody({ sku: '', tagIds: [] }),
  })).response;
  assert.equal(cleared.value.product.sku, '');
  assert.deepEqual(cleared.value.product.tagIds, []);
  assert.equal((await row('p-seed')).sku, '');
  assert.deepEqual((await row('p-seed')).tag_ids, []);

  // Direct SQL null/untrimmed/duplicate values are rejected without version or row changes.
  await commandMobile(db, TA, 'products.save', {
    productId: 'p-seed', id: 'p-seed', product: productBody({ sku: 'SKU-KEEP', tagIds: ['tag-1'] }),
  });
  const versionBefore = await versionA();
  const rowBefore = await row('p-seed');
  assert.equal(rowBefore.sku, 'SKU-KEEP');
  assert.deepEqual(rowBefore.tag_ids, ['tag-1']);
  for (const [label, product, expected] of [
    ['sku-null', productBody({ name: '拒绝空值', sku: null }), 'business_rpc_invalid'],
    ['tagIds-null', productBody({ name: '拒绝空数组', tagIds: null }), 'business_rpc_invalid'],
    ['sku-untrimmed', productBody({ name: '拒绝空白', sku: '   ' }), 'business_rpc_invalid'],
    ['tagIds-duplicate', productBody({ name: '拒绝重复', tagIds: ['tag-1', 'tag-1'] }), 'business_rpc_invalid'],
  ]) {
    await expectCommandError(db, TA, 'products.save', {
      productId: 'p-seed', id: 'p-seed', product,
    }, 400, expected);
    assert.equal(await versionA(), versionBefore, label);
    assert.deepEqual(await row('p-seed'), rowBefore, label);
  }
});
