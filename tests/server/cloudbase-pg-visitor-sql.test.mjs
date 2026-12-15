import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createUi3Database } from '../support/cloudbase-pg-ui3-harness.mjs';
import { MOBILE_MIGRATION_FILES, MOBILE_READINESS_RPC_COUNT, MOBILE_READINESS_TABLE_COUNT } from '../../src/server/storage/cloudbase-pg/mobile-runtime-bridge.mjs';
import { VISITOR_UNLOCK_LIFETIME_MS } from '../../src/server/storage/domain/visitor-h5.mjs';

const MIGRATION_DIR = new URL('../../cloudbase/migrations/', import.meta.url);
const VISITOR_MIGRATION = new URL('20261215010000_card_visitor_h5.sql', MIGRATION_DIR);
const NOW = Date.parse('2026-12-15T04:00:00.000Z');
const DAY_MS = 86_400_000;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const hex = (byte = 1) => randomBytes(32).fill(byte).toString('hex');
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
  showcase = { mode: 'all', tabs: [] }, questionnaire = DEFAULT_QUESTIONNAIRE,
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

test('33-migration visitor catalog, RLS, ACL, indexes, constraints and readiness are exact and idempotent', async t => {
  const db = await openDatabase(t);
  const ledger = (await db.query(
    'SELECT version,name,schema_contract_version,application_table_count FROM card_meta.schema_migrations ORDER BY version',
  )).rows;
  assert.equal(ledger.length, 33);
  assert.deepEqual(ledger.slice(-4), [
    { version: '20261214010000', name: 'card_mobile_identity', schema_contract_version: 2, application_table_count: 27 },
    { version: '20261214011000', name: 'card_mobile_content_media', schema_contract_version: 2, application_table_count: 27 },
    { version: '20261214012000', name: 'card_mobile_runtime', schema_contract_version: 2, application_table_count: 27 },
    { version: '20261215010000', name: 'card_visitor_h5', schema_contract_version: 2, application_table_count: 30 },
  ]);
  const readiness = (await serviceQuery(db,
    'SELECT card_app.ui2_readiness($1::jsonb,$2::jsonb) AS value',
    [JSON.stringify(ctx(serviceActor())), '{}'])).rows[0].value;
  assert.deepEqual(readiness, {
    ready: true, migrations: ledger.map(row => row.version),
    rpcCount: MOBILE_READINESS_RPC_COUNT, tableCount: MOBILE_READINESS_TABLE_COUNT,
  });
  assert.equal(MOBILE_READINESS_RPC_COUNT, 86);
  assert.equal(MOBILE_READINESS_TABLE_COUNT, 30);

  // Replaying the visitor migration is a ledger/catalog no-op.
  const beforeCounts = (await db.query(
    `SELECT (SELECT count(*)::int FROM card_app.visitor_card_settings) AS settings,
            (SELECT count(*)::int FROM card_meta.schema_migrations) AS ledger`,
  )).rows[0];
  await db.exec(await readFile(VISITOR_MIGRATION, 'utf8'));
  const afterCounts = (await db.query(
    `SELECT (SELECT count(*)::int FROM card_app.visitor_card_settings) AS settings,
            (SELECT count(*)::int FROM card_meta.schema_migrations) AS ledger`,
  )).rows[0];
  assert.deepEqual(afterCounts, beforeCounts);

  // Exact visitor table columns and outbox extension.
  async function columns(table) {
    return (await db.query(
      `SELECT column_name,data_type,is_nullable,column_default
       FROM information_schema.columns WHERE table_schema='card_app' AND table_name=$1
       ORDER BY ordinal_position`, [table])).rows;
  }
  const settingsColumns = await columns('visitor_card_settings');
  assert.deepEqual(settingsColumns.map(row => row.column_name),
    ['merchant_id', 'slug', 'access_enabled', 'poster_style', 'showcase', 'questionnaire', 'created_at', 'updated_at']);
  assert.equal(settingsColumns.find(row => row.column_name === 'slug').data_type, 'text');
  assert.equal(settingsColumns.find(row => row.column_name === 'access_enabled').data_type, 'boolean');
  assert.equal(settingsColumns.find(row => row.column_name === 'poster_style').data_type, 'text');
  assert.equal(settingsColumns.find(row => row.column_name === 'showcase').data_type, 'jsonb');
  assert.equal(settingsColumns.find(row => row.column_name === 'questionnaire').data_type, 'jsonb');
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
     WHERE n.nspname='card_app' AND c.relname IN ('visitor_card_settings','visitor_h5_leads','visitor_h5_unlocks')
     GROUP BY c.relname`)).rows;
  assert.equal(rls.length, 3);
  assert.ok(rls.every(row => row.enabled && row.policy_ok));
  const tableAcl = (await db.query(
    `SELECT c.relname,pg_get_userbyid(a.grantee) AS grantee,a.privilege_type
     FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace,
       LATERAL aclexplode(c.relacl) a
     WHERE n.nspname='card_app' AND c.relname IN ('visitor_card_settings','visitor_h5_leads','visitor_h5_unlocks')`)).rows;
  const byTable = {};
  for (const row of tableAcl) {
    if (row.grantee === 'postgres') continue;
    (byTable[row.relname] ??= []).push(`${row.grantee}:${row.privilege_type}`);
    assert.equal(row.grantee, 'service_role');
  }
  for (const table of ['visitor_card_settings', 'visitor_h5_leads', 'visitor_h5_unlocks']) {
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
  assert.deepEqual(functionCounts, { public_functions: 2, private_functions: 20 });

  // Indexes.
  const indexes = (await db.query(
    `SELECT tablename,indexname,indexdef FROM pg_indexes
     WHERE schemaname='card_app' AND tablename IN ('visitor_h5_leads','visitor_h5_unlocks','notification_outbox')
       AND indexname LIKE '%visitor%' ORDER BY indexname`)).rows;
  const indexMap = Object.fromEntries(indexes.map(row => [row.indexname, row.indexdef]));
  assert.match(indexMap.visitor_h5_leads_merchant, /\(merchant_id, submitted_at DESC, id\)/);
  assert.match(indexMap.visitor_h5_unlocks_scope, /\(slug, token_digest, expires_at\)/);
  assert.match(indexMap.notification_outbox_visitor_lead_unique, /UNIQUE INDEX .* ON card_app\.notification_outbox USING btree \(visitor_lead_id\) WHERE \(visitor_lead_id IS NOT NULL\)/);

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
  assert.equal(MOBILE_MIGRATION_FILES.length, 4);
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
    ['contactLocked', 'dataVersion', 'home', 'merchantName', 'posterStyle', 'questionnaire', 'slug', 'tags']);
  assert.equal(overview.value.slug, 'visitor-slug-01');
  assert.equal(overview.value.posterStyle, 'minimal');
  assert.equal(overview.value.merchantName, '公司V1');
  assert.equal(overview.value.contactLocked, true);
  assert.equal(overview.value.dataVersion, 7);
  assert.deepEqual(overview.value.questionnaire, DEFAULT_QUESTIONNAIRE);
  assert.deepEqual(overview.value.tags, [
    { id: 'tag-a', name: 'Alpha', count: 3 },
    { id: 'tag-b', name: 'Beta', count: 1 },
    { id: 'tag-c', name: 'Gamma', count: 0 },
  ]);
  assert.deepEqual(overview.value.home.modules.hero.mediaIds, ['home-img']);

  const products = await callVisitorRead(db, publicCtx, { operation: 'products', input: { slug: 'visitor-slug-01' } });
  assert.equal(products.operation, 'products');
  assert.deepEqual(Object.keys(products.value).sort(),
    ['dataVersion', 'items', 'limit', 'page', 'slug', 'tagId', 'tags', 'total']);
  assert.equal(products.value.tagId, 'tag-a');
  assert.equal(products.value.page, 1);
  assert.equal(products.value.limit, 100);
  assert.equal(products.value.total, 3);
  assert.deepEqual(products.value.items.map(item => item.id), ['p3', 'p2', 'p1']);
  assert.deepEqual(products.value.items[0], {
    id: 'p3', name: '隐藏款', sku: 'S3', description: 'D3', tagIds: ['tag-a'], mediaIds: ['hidden-img'],
  });
  const paged = await callVisitorRead(db, publicCtx, {
    operation: 'products', input: { slug: 'visitor-slug-01', tagId: 'tag-a', page: 2, limit: 2 },
  });
  assert.equal(paged.value.total, 3);
  assert.equal(paged.value.items.length, 1);
  assert.equal(paged.value.items[0].id, 'p1');
  for (const input of [
    { slug: 'visitor-slug-01', tagId: 'tag-missing' },
    { slug: 'visitor-slug-01', tagId: 'bad/id' },
    { slug: 'visitor-slug-01', page: 0 },
    { slug: 'visitor-slug-01', page: 1000001 },
    { slug: 'visitor-slug-01', limit: 201 },
    { slug: 'visitor-slug-01', limit: '10' },
  ]) {
    await expectCardError(callVisitorRead(db, publicCtx, { operation: 'products', input }),
      400, 'invalid_input');
  }

  // Selected showcase order and hidden products take effect immediately.
  await db.query(`UPDATE card_app.visitor_card_settings SET showcase=$2::jsonb WHERE merchant_id=$1`,
    [mid, JSON.stringify({ mode: 'selected', tabs: [
      { tagId: 'tag-b', hiddenProductIds: [] },
      { tagId: 'tag-a', hiddenProductIds: ['p2'] },
      { tagId: 'tag-c', hiddenProductIds: [] },
    ] })]);
  const selected = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } });
  assert.deepEqual(selected.value.tags, [
    { id: 'tag-b', name: 'Beta', count: 1 },
    { id: 'tag-a', name: 'Alpha', count: 2 },
    { id: 'tag-c', name: 'Gamma', count: 0 },
  ]);
  const selectedProducts = await callVisitorRead(db, publicCtx, { operation: 'products', input: { slug: 'visitor-slug-01' } });
  assert.equal(selectedProducts.value.tagId, 'tag-b');
  assert.deepEqual(selectedProducts.value.items.map(item => item.id), ['p1']);
  const tagA = await callVisitorRead(db, publicCtx, { operation: 'products', input: { slug: 'visitor-slug-01', tagId: 'tag-a' } });
  assert.deepEqual(tagA.value.items.map(item => item.id), ['p3', 'p1']);
  await expectCardError(callVisitorRead(db, publicCtx, { operation: 'products', input: { slug: 'visitor-slug-01', tagId: 'tag-z' } }), 400, 'invalid_input');

  // Realtime changes: product insertion, archive and profile update.
  const newRef = await insertMedia(db, { id: 'new-img', merchantId: mid });
  await insertProduct(db, { id: 'p6', merchantId: mid, name: '新款', sku: 'S6', description: 'D6',
    tagIds: ['tag-a'], mediaIds: ['new-img'], createdAt: NOW - 500 });
  const refreshed = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } });
  assert.deepEqual(refreshed.value.tags[1], { id: 'tag-a', name: 'Alpha', count: 3 });
  await serviceQuery(db, 'UPDATE card_app.catalog_products SET archived=true WHERE id=$1 AND merchant_id=$2', ['p6', mid]);
  const archivedAgain = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } });
  assert.deepEqual(archivedAgain.value.tags[1], { id: 'tag-a', name: 'Alpha', count: 2 });
  await serviceQuery(db, `UPDATE card_app.merchants SET profile=jsonb_set(profile,'{name}','"公司V1-改"'),data_version=8 WHERE id=$1`, [mid]);
  const renamed = await callVisitorRead(db, publicCtx, { operation: 'overview', input: { slug: 'visitor-slug-01' } });
  assert.equal(renamed.value.merchantName, '公司V1-改');
  assert.equal(renamed.value.dataVersion, 8);

  // Media refs: enabled home module, visible products; hidden/archived/unknown rejected.
  async function mediaRef(mediaId, unlockDigest = null) {
    return callVisitorRead(db, publicCtx, { operation: 'media.ref', input: { slug: 'visitor-slug-01', mediaId, unlockDigest } });
  }
  assert.deepEqual((await mediaRef('home-img')).value, { ref: homeRef });
  assert.deepEqual((await mediaRef('p1-img')).value, { ref: p1Ref });
  assert.deepEqual((await mediaRef('hidden-img')).value, { ref: hiddenRef });
  for (const id of ['p2-img', 'archived-img', 'missing-media', '../x']) {
    await expectCardError(mediaRef(id), 404, 'visitor_media_not_found');
  }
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
  assert.deepEqual(got.value.value.showcase, { mode: 'all', tabs: [] });
  assert.deepEqual(got.value.value.questionnaire, DEFAULT_QUESTIONNAIRE);
  assert.deepEqual(got.value.value.tags, [{ id: 'tag-1', name: 'Alpha', count: 1 }]);
  const slug = got.value.value.slug;

  const savedCard = await mobileCommand(mobileCtx, tokenA, 'visitor.settings.save', {
    posterStyle: 'single', showcase: { mode: 'selected', tabs: [{ tagId: 'tag-1', hiddenProductIds: ['mp1'] }] },
  });
  assert.equal(savedCard.value.value.posterStyle, 'single');
  assert.deepEqual(savedCard.value.value.showcase, { mode: 'selected', tabs: [{ tagId: 'tag-1', hiddenProductIds: ['mp1'] }] });
  assert.equal(savedCard.value.value.accessEnabled, true);

  const savedQuestionnaire = await mobileCommand(mobileCtx, tokenA, 'visitor.questionnaire.save', {
    enabled: true, fields: CUSTOM_FIELDS,
  });
  assert.deepEqual(savedQuestionnaire.value.value.questionnaire, { enabled: true, fields: CUSTOM_FIELDS });

  const newTagId = randomUUID();
  const beforeVersion = (await db.query('SELECT data_version FROM card_app.merchants WHERE id=$1', [mid])).rows[0].data_version;
  const createdTag = await mobileCommand(mobileCtx, tokenA, 'tags.save', { tagId: null, id: newTagId, name: '新标签' });
  assert.deepEqual(createdTag.value, { schemaVersion: 1, operation: 'tags.save', value: { id: newTagId, name: '新标签' } });
  const afterVersion = (await db.query('SELECT data_version FROM card_app.merchants WHERE id=$1', [mid])).rows[0].data_version;
  assert.ok(afterVersion > beforeVersion);
  const dupArgs = { operation: 'tags.save', input: { tagId: null, id: randomUUID(), name: '新标签' } };
  await expectCardError(callMobileCommand(db, mobileCtx, dupArgs,
    envelope('card_mobile_v1_command', dupArgs, mobileActor(tokenA))), 409, 'duplicate_term');
  const missingTagArgs = { operation: 'tags.save', input: { tagId: 'missing-tag', id: 'missing-tag', name: '改' } };
  await expectCardError(callMobileCommand(db, mobileCtx, missingTagArgs,
    envelope('card_mobile_v1_command', missingTagArgs, mobileActor(tokenA))), 404, 'term_not_found');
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
  await expectCardError(callVisitorRead(db, mobileCtx, { operation: 'overview', input: { slug } }),
    400, 'business_rpc_invalid');

});
