import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { FOUNDATION_CATALOG_SQL, FOUNDATION_VERSION, FOUNDATION_APPLICATION_TABLES, FOUNDATION_COUNTS_SQL,
  FOUNDATION_LEDGER_SQL, normalizeCatalogExpression, normalizeFoundationCatalog, validateFoundationCatalog } from '../../src/server/storage/cloudbase-pg/schema-contract.mjs';
import { BUSINESS_ERROR_TUPLES, ERROR_PROTOCOL_PREFIX, decodeBusinessError } from '../../src/server/storage/cloudbase-pg/error-protocol.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';
import { createCloudbasePgClient } from '../../src/server/storage/cloudbase-pg/client.mjs';

// This foundation gate is mandatory. A missing dependency fails instead of skipping.
const modulePath = process.env.CARD_PGLITE_MODULE
  ?? fileURLToPath(new URL('../../.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url));
const { PGlite } = await import(pathToFileURL(modulePath));
const migration = await readFile(new URL(`../../cloudbase/migrations/${FOUNDATION_VERSION}_card_foundation.sql`, import.meta.url), 'utf8');
const sha256 = value => createHash('sha256').update(value, 'utf8').digest('hex');
const when = '2026-11-30T00:00:00.000Z';
const mainObject = { main: { bucket: 'synthetic', objectKey: 'object-a', contentType: 'image/png', bytes: 1, sha256: '0'.repeat(64) } };

async function rejectPg(action, code, constraint) {
  let caught;
  try { await action(); } catch (error) { caught = error; }
  assert.ok(caught, `expected SQLSTATE ${code}`);
  assert.equal(caught.code, code);
  if (constraint) assert.equal(caught.constraint, constraint);
  return caught;
}

async function seed(db) {
  await db.query('INSERT INTO card_app.merchants(id,name,profile) VALUES ($1,$2,$3),($4,$5,$3)', ['m-a','合成账号 A','{}','m-b','合成账号 B']);
  await db.query('INSERT INTO card_app.card_templates(id,merchant_id,name,selection,updated_at) VALUES ($1,$2,$3,$4,$5),($6,$2,$3,$4,$5),($7,$8,$3,$4,$5)',
    ['t-a','m-a','合成模板','{}',when,'t-a2','t-b','m-b']);
}

function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, sortJson(value[k])]));
  return value;
}
const canonical = value => JSON.stringify(sortJson(value));
async function publication(db, {
  id = 'r-a', merchant = 'm-a', template = 't-a', fingerprint = `legacy:${id}`,
  snapshot = { title: '中文😀\n快照', nested: { b: 2, a: 1 } },
  privateSnapshot = { contact: { phone: 'SYNTHETIC' }, questions: [], cardName: '中文名片😀' },
  text, hash,
} = {}) {
  const canonicalText = text ?? canonical([snapshot, privateSnapshot.contact, privateSnapshot.questions, privateSnapshot.cardName]);
  await db.query(`INSERT INTO card_app.card_publications
    (id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,canonical_text,canonical_fingerprint)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [id,merchant,template,fingerprint,JSON.stringify(snapshot),JSON.stringify(privateSnapshot),
    canonicalText,hash ?? `v2:${sha256(canonicalText)}`]);
  return { canonicalText, canonicalFingerprint: `v2:${sha256(canonicalText)}` };
}
const shared = (db, card = 'old-plaintext-card-a', revision = 'r-a', merchant = 'm-a', template = 't-a') => db.query(
  'INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at) VALUES ($1,$2,$3,$4,$5)', [card,merchant,template,revision,when]);
const visitor = (db, digest = 'visitor-a', card = 'old-plaintext-card-a') => db.query(
  'INSERT INTO card_app.card_visitors(token_digest,card,expires_at) VALUES ($1,$2,$3)', [digest,card,when]);
const lead = (db, { id='lead-a', digest='visitor-a', card='old-plaintext-card-a', revision='r-a', merchant='m-a',template='t-a', key='same-submission-key', answers={}, questions=[] } = {}) => db.query(
  `INSERT INTO card_app.card_leads(id,visitor_digest,card,revision_id,merchant_id,template_id,submission_key,answers,question_snapshot,submitted_at)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [id,digest,card,revision,merchant,template,key,JSON.stringify(answers),JSON.stringify(questions),when]);

async function database(t, sql = migration) {
  const db = new PGlite();
  t.after(() => db.close());
  // These role/auth fixtures exist only in this isolated test harness.
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE
      AS $$ SELECT NULLIF(current_setting('request.jwt.claim.role', true), '') $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION auth.role() TO anon, authenticated, service_role;
  `);
  if (sql) await db.exec(sql);
  return db;
}

test('foundation single DO installs 21 application tables and one ledger with a complete catalog', async t => {
  const db = await database(t);
  const { rows: [{ catalog }] } = await db.query(FOUNDATION_CATALOG_SQL);
  assert.deepEqual(validateFoundationCatalog(catalog), []);
  assert.equal(catalog.tables.length, 22);
  assert.equal(catalog.tables.filter(t => t.schema === 'card_app').length, 19);
  assert.equal(catalog.tables.filter(t => t.schema === 'card_admin').length, 2);
  assert.equal(catalog.tables.filter(t => t.schema === 'card_meta').length, 1);
  assert.equal(catalog.functions.length, 2);
  assert.ok(catalog.tables.every(t => t.rls && !t.forceRls && t.policies.length === 0));
  assert.deepEqual((await db.query('SELECT version,name,schema_contract_version,application_table_count FROM card_meta.schema_migrations')).rows,
    [{ version: FOUNDATION_VERSION, name: 'card_foundation', schema_contract_version: 1, application_table_count: 21 }]);
  assert.equal(await readFile(new URL('../../cloudbase/verify/foundation.sql', import.meta.url), 'utf8'), FOUNDATION_CATALOG_SQL);
  assert.deepEqual((await db.query(FOUNDATION_COUNTS_SQL)).rows,
    FOUNDATION_APPLICATION_TABLES.map(table_name => ({ table_name, row_count: '0' })));
  assert.equal((await db.query(FOUNDATION_LEDGER_SQL)).rows.length, 1);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'`)).rows[0].count, 0);
  assert.ok(!/\bIF\s+NOT\s+EXISTS\b|\bCREATE\s+ROLE\b|\bCASCADE\b|^\s*(?:BEGIN|COMMIT);/im.test(migration));
  assert.ok(!/\bALTER\s+DEFAULT\s+PRIVILEGES\b/i.test(migration));
  assert.deepEqual((await db.query('SELECT * FROM pg_catalog.pg_default_acl')).rows,[], 'migration changes no global or schema default ACL');
});

test('catalog validator rejects precise column, FK, CHECK, index, ACL and function drift', async t => {
  const db = await database(t);
  const catalog = (await db.query(FOUNDATION_CATALOG_SQL)).rows[0].catalog;
  const mutations = [
    c => c.tables.find(t=>t.name==='merchants').columns.pop(),
    c => { c.tables.find(t=>t.name==='card_leads').constraints.find(k=>k.name==='card_leads_revision_fk').referencedColumns.reverse(); },
    c => { c.tables.find(t=>t.name==='card_publications').constraints.find(k=>k.name==='card_publications_canonical_hash_check').expression = 'true'; },
    c => { c.tables.find(t=>t.name==='card_publications').indexes.find(i=>i.name==='card_publications_canonical_idx').unique = true; },
    c => { c.tables.find(t=>t.name==='catalog_products').indexes.find(i=>i.name==='catalog_products_tag_ids_idx').keys[0].operatorClass = 'jsonb_ops'; },
    c => { c.tables.find(t=>t.name==='catalog_products').indexes.find(i=>i.name==='catalog_products_listing_idx').keys[2].descending = false; },
    c => { c.tables.find(t=>t.name==='shared_cards').indexes.find(i=>i.name==='shared_cards_active_history_idx').predicate = null; },
    c => { c.tables[0].rls = false; },
    c => c.tables[0].acl.push({grantee:'service_role',privilege:'TRUNCATE',grantable:false}),
    c => { c.functions[0].securityDefiner = true; },
    c => c.relations.push({schema:'card_app',name:'unexpected',kind:'v'}),
    c => c.defaultAcl.push({schema:'card_app',role:'<owner>',objectType:'r',acl:[{grantee:'anon',privilege:'SELECT',grantable:false}]}),
  ];
  for (const mutate of mutations) {
    const changed = structuredClone(catalog); mutate(changed);
    assert.notDeepEqual(validateFoundationCatalog(changed), []);
  }
  const pg17 = structuredClone(catalog);
  pg17.tables.forEach(t => { t.constraints = t.constraints.filter(k => k.type !== 'n'); t.acl = t.acl.filter(a => a.privilege !== 'MAINTAIN'); });
  assert.deepEqual(normalizeFoundationCatalog(pg17), normalizeFoundationCatalog(catalog));
  assert.notEqual(normalizeCatalogExpression('(a OR b) AND c'), normalizeCatalogExpression('a OR (b AND c)'), 'normalization preserves operator grouping');
  assert.notEqual(normalizeCatalogExpression("value = 'A B'"), normalizeCatalogExpression("value = 'a b'"));
});

test('identity, catalog and media constraints preserve current nullable and ASCII semantics', async t => {
  const db = await database(t); await seed(db);
  await db.exec(`INSERT INTO card_app.wechat_identities(app_id,open_id,merchant_id)
    VALUES ('app-a','open-a',NULL),('app-a','open-b','m-a'),('app-b','open-a','m-a'),('app-a','open-c','m-a');`);
  await db.query('INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at) VALUES ($1,$2,$3,$4,$4)', ['session-a','app-b','open-a',when]);
  await rejectPg(() => db.query('INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at) VALUES ($1,$2,$3,$4,$4)', ['bad-session','app-b','open-b',when]), '23503', 'wechat_sessions_identity_fk');
  await db.exec(`INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES
    ('m-a','category','same-id','Alpha'),('m-a','tag','same-id','Alpha'),('m-b','category','b-only','Alpha'),
    ('m-a','tag','tag-only','Other'),('m-a','category','umlaut-up','Ä'),('m-a','category','umlaut-down','ä');`);
  assert.equal((await db.query("SELECT name_key FROM card_app.catalog_terms WHERE merchant_id='m-a' AND kind='category' AND id='same-id'")).rows[0].name_key,'alpha');
  await rejectPg(() => db.exec("INSERT INTO card_app.catalog_terms VALUES ('m-a','category','duplicate','ALPHA',DEFAULT)"), '23505','catalog_terms_name_key_unique');
  await rejectPg(() => db.exec("INSERT INTO card_app.catalog_terms VALUES ('m-a','other','other','Other',DEFAULT)"), '23514','catalog_terms_kind_check');
  const product = (id, category=null, kind='category') => db.query(`INSERT INTO card_app.catalog_products
    (id,merchant_id,name,sku,description,category_id,category_kind,media_ids,tag_ids,created_at)
    VALUES ($1,'m-a','商品','DUPLICATE-SKU','',$2,$3,'[]','[]',$4)`, [id,category,kind,when]);
  await product('p-null'); await product('p-category','same-id'); await product('p-duplicate-sku');
  await rejectPg(()=>product('p-cross','b-only'),'23503','catalog_products_category_fk');
  await rejectPg(()=>product('p-tag','tag-only'),'23503','catalog_products_category_fk');
  await rejectPg(()=>product('p-kind','same-id','tag'),'23514','catalog_products_category_kind_check');
  const media = (id, merchant='m-a', source=null, objects=mainObject, kind='image') => db.query(`INSERT INTO card_app.merchant_media
    (id,merchant_id,kind,content_type,bytes,source_id,objects) VALUES ($1,$2,$3,'image/png',1,$4,$5)`, [id,merchant,kind,source,JSON.stringify(objects)]);
  await media('a-source'); await media('b-source','m-b'); await media('a-copy','m-a','a-source');
  await media('no-poster-video','m-a',null,mainObject,'video');
  await rejectPg(()=>media('cross-source','m-a','b-source'),'23503','merchant_media_source_fk');
  await rejectPg(()=>media('missing-main','m-a',null,{}),'23514','merchant_media_main_check');
  await rejectPg(()=>media('null-main','m-a',null,{main:null}),'23514','merchant_media_main_check');
  await rejectPg(()=>media('null-poster','m-a',null,{...mainObject,poster:null}),'23514','merchant_media_poster_check');
  await rejectPg(()=>media('bad-top','m-a',null,[]),'23514');
  await rejectPg(()=>db.exec("UPDATE card_app.merchant_media SET bytes=0 WHERE id='a-source'"),'23514','merchant_media_bytes_check');
  for (const column of ['contact','questionnaire','ui_config']) {
    await db.exec(`UPDATE card_app.merchants SET ${column}=NULL WHERE id='m-a'`);
    await rejectPg(()=>db.exec(`UPDATE card_app.merchants SET ${column}='null'::jsonb WHERE id='m-a'`),'23514',`merchants_${column}_check`);
    await rejectPg(()=>db.exec(`UPDATE card_app.merchants SET ${column}='[]'::jsonb WHERE id='m-a'`),'23514',`merchants_${column}_check`);
    await db.exec(`UPDATE card_app.merchants SET ${column}='{}'::jsonb WHERE id='m-a'`);
  }
  await rejectPg(()=>db.exec("UPDATE card_app.merchants SET profile='null'::jsonb WHERE id='m-a'"),'23514','merchants_profile_check');
  await rejectPg(()=>db.exec("UPDATE card_app.merchants SET profile=NULL WHERE id='m-a'"),'23502');
  await rejectPg(()=>db.exec("UPDATE card_app.merchants SET data_version=-1 WHERE id='m-a'"),'23514','merchants_data_version_check');
  await rejectPg(()=>db.exec("UPDATE card_app.merchants SET scene_type='unknown' WHERE id='m-a'"),'23514','merchants_scene_type_check');
  await rejectPg(()=>db.exec("UPDATE card_app.catalog_products SET media_ids='{}' WHERE id='p-null'"),'23514','catalog_products_media_ids_check');
  await rejectPg(()=>db.exec("UPDATE card_app.catalog_products SET tag_ids='null' WHERE id='p-null'"),'23514','catalog_products_tag_ids_check');
  await rejectPg(()=>db.query('INSERT INTO card_app.activation_invites VALUES ($1,$2,$3,$4,$5,NULL)', ['invite','m-a','dev','app-a',when]),'23514','activation_invites_auth_kind_check');
  await db.query('INSERT INTO card_app.activation_invites VALUES ($1,$2,$3,$4,$5,NULL)', ['invite','m-a','wechat','app-a',when]);
});

test('publications retain legacy/v2 fingerprints and historical leads across current revision changes', async t => {
  const db = await database(t); await seed(db);
  const first = await publication(db);
  await publication(db,{id:'r-a-legacy2',fingerprint:'another-old-fingerprint'});
  const oldV2 = `v2:${sha256('old incomplete snapshot')}`;
  await publication(db,{id:'r-a-old-v2',fingerprint:oldV2});
  assert.notEqual(oldV2,first.canonicalFingerprint);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM card_app.card_publications WHERE canonical_fingerprint=$1",[first.canonicalFingerprint])).rows[0].n,3);
  const sqlHash = (await db.query("SELECT encode(sha256(convert_to($1,'UTF8')),'hex') AS hash",[first.canonicalText])).rows[0].hash;
  assert.equal(sqlHash,sha256(first.canonicalText));
  await publication(db,{id:'r-a2',template:'t-a2'}); await publication(db,{id:'r-b',merchant:'m-b',template:'t-b'});
  await rejectPg(()=>publication(db,{id:'cross-publication',merchant:'m-b'}),'23503','card_publications_template_fk');
  await rejectPg(()=>publication(db,{id:'wrong-content',text:'[{}, {}, [], "wrong"]'}),'23514','card_publications_canonical_content_check');
  await rejectPg(()=>publication(db,{id:'wrong-hash',hash:`v2:${'0'.repeat(64)}`}),'23514','card_publications_canonical_hash_check');
  for (const [field,bad,constraint] of [
    ['contact',null,'card_publications_contact_check'],['questions',null,'card_publications_questions_check'],
    ['cardName',null,'card_publications_card_name_check'],
  ]) {
    const p = {contact:{},questions:[],cardName:'卡'}; p[field]=bad;
    await rejectPg(()=>publication(db,{id:`null-${field}`,privateSnapshot:p}),'23514',constraint);
    delete p[field];
    await rejectPg(()=>publication(db,{id:`missing-${field}`,privateSnapshot:p}),'23514',constraint);
  }
  await rejectPg(()=>db.exec("UPDATE card_app.card_publications SET snapshot='[]' WHERE id='r-a'"),'23514');
  await shared(db); await shared(db,'another-old-link','r-a-legacy2'); await shared(db,'old-v2-link','r-a-old-v2');
  await shared(db,'card-b','r-b','m-b','t-b');
  await rejectPg(()=>shared(db,'cross-shared','r-b'),'23503','shared_cards_revision_fk');
  await visitor(db); await visitor(db,'visitor-b','card-b');
  await lead(db);
  await rejectPg(()=>lead(db,{id:'bad-visitor',card:'card-b',merchant:'m-b',template:'t-b',revision:'r-b'}),'23503','card_leads_visitor_fk');
  await rejectPg(()=>lead(db,{id:'bad-card',merchant:'m-b',template:'t-b',revision:'r-b'}),'23503','card_leads_card_fk');
  await rejectPg(()=>lead(db,{id:'bad-revision',revision:'r-a2'}),'23503','card_leads_revision_fk');
  await rejectPg(()=>lead(db,{id:'duplicate-lead'}),'23505','card_leads_visitor_card_revision_unique');
  await rejectPg(()=>lead(db,{id:'array-answers',digest:'visitor-b',card:'card-b',merchant:'m-b',template:'t-b',revision:'r-b',answers:[]}), '23514','card_leads_answers_check');
  await rejectPg(()=>lead(db,{id:'object-questions',digest:'visitor-b',card:'card-b',merchant:'m-b',template:'t-b',revision:'r-b',questions:{}}), '23514','card_leads_question_snapshot_check');
  await lead(db,{id:'lead-b',digest:'visitor-b',card:'card-b',merchant:'m-b',template:'t-b',revision:'r-b'});
  await db.exec("UPDATE card_app.shared_cards SET revision_id='r-a-legacy2' WHERE card='old-plaintext-card-a'");
  assert.equal((await db.query("SELECT revision_id,grant_expires_at FROM card_app.card_leads WHERE id='lead-a'")).rows[0].revision_id,'r-a');
  assert.equal((await db.query("SELECT grant_expires_at FROM card_app.card_leads WHERE id='lead-a'")).rows[0].grant_expires_at,null);
  await visitor(db,'visitor-after-sync'); await lead(db,{id:'history-after-sync',digest:'visitor-after-sync'});
});

test('notification history, singleton settings and administrator data keep approved compatibility', async t => {
  const db = await database(t); await seed(db); await publication(db); await shared(db); await visitor(db); await lead(db);
  await db.exec(`INSERT INTO card_app.notification_settings(merchant_id,binding_id,mode,enabled,settings)
    VALUES ('m-a','binding-old','wecom',false,'{"groupName":"合成群","lastTestAt":null,"lastTestResult":null}');`);
  const outbox = (id,leadId=null) => db.query(`INSERT INTO card_app.notification_outbox
    (id,merchant_id,binding_id,kind,mode,state,available_at,payload,lead_id)
    VALUES ($1,'m-a','binding-old','lead','wecom','pending',$2,'{"message":"历史消息"}',$3)`,[id,when,leadId]);
  await outbox('lead:lead-a','lead-a'); await outbox('test:no-lead-one'); await outbox('test:no-lead-two');
  await rejectPg(()=>outbox('duplicate-lead','lead-a'),'23505','notification_outbox_lead_unique');
  await db.query('INSERT INTO card_app.notification_attempts(binding_id,attempted_at) VALUES ($1,$2),($1,$2)', ['binding-old',when]);
  await db.exec("UPDATE card_app.notification_settings SET binding_id='binding-new' WHERE merchant_id='m-a'");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM card_app.notification_outbox WHERE binding_id='binding-old'")).rows[0].n,3);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM card_app.notification_attempts WHERE binding_id='binding-old'")).rows[0].n,2);
  for (const [column,value,constraint] of [['kind','bad','kind'],['mode','bad','mode'],['state','bad','state'],['payload','[]','payload']])
    await rejectPg(()=>db.query(`UPDATE card_app.notification_outbox SET ${column}=$1 WHERE id='lead:lead-a'`,[value]),'23514',`notification_outbox_${constraint}_check`);
  await rejectPg(()=>db.exec("UPDATE card_app.notification_outbox SET attempts=-1 WHERE id='lead:lead-a'"),'23514','notification_outbox_attempts_check');
  await db.query('INSERT INTO card_app.platform_media(id,content_type,bytes,objects) VALUES ($1,$2,$3,$4)', ['qr-a','image/png',1,JSON.stringify(mainObject)]);
  await db.exec("INSERT INTO card_app.system_settings(id,platform_contact,qr_asset_id,auth_kind) VALUES (1,NULL,'qr-a','wechat')");
  await db.exec("UPDATE card_app.system_settings SET platform_contact='{}'");
  await rejectPg(()=>db.exec("UPDATE card_app.system_settings SET platform_contact='null'"),'23514','system_settings_contact_check');
  await rejectPg(()=>db.exec("UPDATE card_app.system_settings SET id=2"),'23514','system_settings_id_check');
  await rejectPg(()=>db.exec("UPDATE card_app.system_settings SET qr_asset_id='missing'"),'23503','system_settings_qr_fk');
  await rejectPg(()=>db.exec("UPDATE card_app.system_settings SET auth_kind='dev'"),'23514','system_settings_auth_kind_check');
  await rejectPg(()=>db.exec("UPDATE card_app.platform_media SET objects='{}' WHERE id='qr-a'"),'23514','platform_media_main_check');
  await db.exec(`INSERT INTO card_admin.admin_credentials VALUES (1,'synthetic-admin','scrypt:historical-verifier','hash','old-text-epoch','[null,3600000]');
    INSERT INTO card_admin.admin_sessions VALUES ('old-admin-session','different-rotated-epoch','2026-11-30','2026-11-30');`);
  await rejectPg(()=>db.exec("UPDATE card_admin.admin_credentials SET session_policy='{}'"),'23514','admin_credentials_policy_check');
  await rejectPg(()=>db.exec("UPDATE card_admin.admin_credentials SET credential_source='unknown'"),'23514','admin_credentials_source_check');
  await db.query('INSERT INTO card_app.admin_audit(id,action,merchant_id,occurred_at) VALUES (78,$1,$2,$3)', ['merchant_created','m-a',when]);
  await db.query('INSERT INTO card_app.admin_audit(action,merchant_id,occurred_at) VALUES ($1,$2,$3)', ['invite_issued','m-a',when]);
  await rejectPg(()=>db.query('INSERT INTO card_app.admin_audit(action,merchant_id,occurred_at) VALUES ($1,$2,$3)', ['unknown','m-a',when]),'23514','admin_audit_action_check');
  await db.query('INSERT INTO card_app.operation_requests(scope,operation,request_id,request_hash,result,expires_at) VALUES ($1,$2,$3,$4,$5,$6)', ['merchant','synthetic','request-a','a'.repeat(64),'{}',when]);
  await rejectPg(()=>db.exec("UPDATE card_app.operation_requests SET request_hash='ABC'"),'23514','operation_requests_hash_check');
  await rejectPg(()=>db.exec("UPDATE card_app.operation_requests SET result='[]'"),'23514','operation_requests_result_check');
});

test('private helpers enforce role and every frozen tuple round-trips through real SQL and gateway decoder', async t => {
  const db = await database(t);
  const baseUrl='https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com';
  const jwt = [JSON.stringify({alg:'HS256'}),JSON.stringify({role:'service_role',exp:2000000000}),'synthetic-only']
    .map(v=>Buffer.from(v).toString('base64url')).join('.');
  let gatewayPayload;
  let gatewayStatus;
  let fetchCount=0;
  const client=createCloudbasePgClient({
    environment:{CARD_CLOUDBASE_ENV_ID:'ethnic-takin-d0ggi8k3n6caca438',CARD_CLOUDBASE_REGION:'ap-shanghai',
      CARD_CLOUDBASE_BASE_URL:baseUrl,CLOUDBASE_APIKEY:jwt},
    rpcDescriptors:[{name:'foundation_error_fixture',effect:'write',retry:'none',maxResponseBytes:4096,validateResult:()=>true,
      allow204:false,allowNull:false,allowArray:false,allowScalar:false}],
    fetchImpl:async (url) => {
      fetchCount++; assert.equal(url,`${baseUrl}/v1/rdb/rest/rpc/foundation_error_fixture`);
      return new Response(JSON.stringify(gatewayPayload),{status:gatewayStatus,headers:{'Content-Type':'application/json'}});
    },
  });
  for (const role of ['', 'anon', 'authenticated']) {
    await db.query("SELECT set_config('request.jwt.claim.role',$1,false)",[role]);
    for (const sql of ["SELECT card_app.assert_service_role()", "SELECT card_app.raise_business_error('merchant_disabled','default')"]) {
      const error = await rejectPg(()=>db.query(sql),'42501'); assert.equal(error.message,'CARD_ROLE_REQUIRED');
    }
  }
  await db.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query('SELECT card_app.assert_service_role()');
  for (const tuple of BUSINESS_ERROR_TUPLES) {
    const error = await rejectPg(()=>db.query('SELECT card_app.raise_business_error($1,$2)', [tuple.code,tuple.messageKey]),`PT${tuple.status}`);
    assert.equal(error.detail,undefined); assert.equal(error.hint,undefined);
    assert.ok(error.message.startsWith(ERROR_PROTOCOL_PREFIX));
    assert.deepEqual(JSON.parse(error.message.slice(ERROR_PROTOCOL_PREFIX.length)),{ code:tuple.code,messageKey:tuple.messageKey });
    for (const code of [`DATABASE_${error.code}`,error.code]) {
      const decoded = decodeBusinessError({status:tuple.status,payload:{code,message:error.message}});
      assert.ok(decoded instanceof MerchantStoreError);
      assert.equal(decoded.code,tuple.code); assert.equal(decoded.status,tuple.status); assert.equal(decoded.message,tuple.message);
    }
    gatewayPayload={code:`DATABASE_${error.code}`,message:error.message}; gatewayStatus=tuple.status;
    await assert.rejects(client.rpc('foundation_error_fixture',{}), decoded => {
      assert.ok(decoded instanceof MerchantStoreError); assert.equal(decoded.code,tuple.code);
      assert.equal(decoded.status,tuple.status); assert.equal(decoded.message,tuple.message); return true;
    });
  }
  assert.equal(BUSINESS_ERROR_TUPLES.length,201);
  assert.equal(fetchCount,201,'the real client receives each SQL error once through the observed DATABASE_PT wrapper');
  for (const args of [[null,null],['merchant_disabled',null],['merchant_disabled','unknown'],['not_registered','secret-sentinel']]) {
    const error = await rejectPg(()=>db.query('SELECT card_app.raise_business_error($1,$2)',args),'22023');
    assert.equal(error.message,'CARD_ERROR_PROTOCOL_INVALID'); assert.equal(error.detail,undefined); assert.equal(error.hint,undefined);
  }
  for (const code of ['invalid_card_option','invalid_card_answer','card_answer_required'])
    await rejectPg(()=>db.query('SELECT card_app.raise_business_error($1,$2)',[code,'default']),'22023');
});

test('runtime privileges are minimal and RLS denies non-owner non-bypass rows', async t => {
  const db = await database(t); await seed(db);
  for (const role of ['anon','authenticated']) {
    for (const signature of ['card_app.assert_service_role()','card_app.raise_business_error(text,text)'])
      assert.equal((await db.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS allowed",[role,signature])).rows[0].allowed,false);
    for (const schema of ['card_app','card_admin','card_meta'])
      assert.equal((await db.query("SELECT has_schema_privilege($1,$2,'USAGE') AS allowed",[role,schema])).rows[0].allowed,false);
  }
  await db.exec('SET ROLE anon');
  await rejectPg(()=>db.query('SELECT * FROM card_app.merchants'),'42501');
  await rejectPg(()=>db.query('SELECT card_app.assert_service_role()'),'42501');
  await db.exec(`RESET ROLE; GRANT USAGE ON SCHEMA card_app TO anon;
    GRANT SELECT,INSERT ON card_app.merchants TO anon; SET ROLE anon;`);
  await rejectPg(()=>db.query('SELECT card_app.assert_service_role()'),'42501');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_app.merchants')).rows[0].n,0);
  await rejectPg(()=>db.exec("INSERT INTO card_app.merchants(id,name,profile) VALUES ('rls-denied','合成','{}')"),'42501');
  await db.exec('RESET ROLE; SET ROLE service_role');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_app.merchants')).rows[0].n,2,'service_role BYPASSRLS is a fixture of the confirmed platform role');
  await rejectPg(()=>db.query('SELECT * FROM card_meta.schema_migrations'),'42501');
  for (const name of FOUNDATION_APPLICATION_TABLES) {
    const p = (await db.query(`SELECT has_table_privilege(current_user,$1,'SELECT,INSERT,UPDATE,DELETE') AS dml,
      has_table_privilege(current_user,$1,'TRUNCATE') AS truncate,
      has_table_privilege(current_user,$1,'REFERENCES') AS references,
      has_table_privilege(current_user,$1,'TRIGGER') AS trigger`,[name])).rows[0];
    assert.deepEqual(p,{dml:true,truncate:false,references:false,trigger:false});
  }
  const schemaPrivileges = (await db.query(`SELECT has_schema_privilege(current_user,'card_app','USAGE') AS usage,
    has_schema_privilege(current_user,'card_app','CREATE') AS create,
    has_schema_privilege(current_user,'card_meta','USAGE') AS meta`)).rows[0];
  assert.deepEqual(schemaPrivileges,{usage:true,create:false,meta:false});
  for (const name of ['card_app.admin_audit_id_seq','card_app.notification_attempts_id_seq']) {
    assert.deepEqual((await db.query(`SELECT has_sequence_privilege(current_user,$1,'USAGE') AS usage,
      has_sequence_privilege(current_user,$1,'SELECT') AS select,
      has_sequence_privilege(current_user,$1,'UPDATE') AS update`,[name])).rows[0],{usage:true,select:false,update:false});
  }
  await db.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query('SELECT card_app.assert_service_role()');
  await db.exec('RESET ROLE');
  // A later function still gets PostgreSQL's global default PUBLIC EXECUTE.
  // Private schema USAGE blocks access; future migrations must explicitly revoke.
  await db.exec("CREATE SCHEMA synthetic_default_scope; CREATE FUNCTION synthetic_default_scope.future_helper() RETURNS integer LANGUAGE sql AS $$SELECT 1$$;");
  assert.deepEqual((await db.query(`SELECT has_function_privilege('anon','synthetic_default_scope.future_helper()','EXECUTE') AS execute,
    has_schema_privilege('anon','synthetic_default_scope','USAGE') AS usage`)).rows[0],{execute:true,usage:false});
});

test('isolated synthetic write deduplication preserves one effect and rejects a reused key with another hash', async t => {
  const db = await database(t);
  await db.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
  // This function/table are test fixtures only; no production RPC is introduced.
  await db.exec(`
    CREATE SCHEMA synthetic;
    CREATE TABLE synthetic.effects(scope text, operation text, request_id text, PRIMARY KEY(scope,operation,request_id));
    CREATE FUNCTION synthetic.atomic_request(p_scope text,p_operation text,p_request_id text,p_hash text)
    RETURNS jsonb LANGUAGE plpgsql AS $$
    DECLARE inserted integer; recorded_hash text; recorded_result jsonb;
    BEGIN
      INSERT INTO card_app.operation_requests(scope,operation,request_id,request_hash,result,expires_at)
      VALUES(p_scope,p_operation,p_request_id,p_hash,'{"reference":"synthetic-result"}',now()+interval '1 day')
      ON CONFLICT (scope,operation,request_id) DO NOTHING;
      GET DIAGNOSTICS inserted = ROW_COUNT;
      SELECT request_hash,result INTO recorded_hash,recorded_result FROM card_app.operation_requests
      WHERE scope=p_scope AND operation=p_operation AND request_id=p_request_id FOR UPDATE;
      IF recorded_hash IS DISTINCT FROM p_hash THEN
        PERFORM card_app.raise_business_error('submission_key_reused','default');
      END IF;
      IF inserted=1 THEN INSERT INTO synthetic.effects VALUES(p_scope,p_operation,p_request_id); END IF;
      RETURN recorded_result;
    END $$;
  `);
  const call = (hash='a'.repeat(64),scope='scope-a',operation='operation-a') => db.query(
    'SELECT synthetic.atomic_request($1,$2,$3,$4) AS result',[scope,operation,'request-a',hash]);
  const first = await call();
  assert.deepEqual(await call(),first); assert.deepEqual(await call(),first);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM synthetic.effects')).rows[0].n,1);
  const conflict = await rejectPg(()=>call('b'.repeat(64)),'PT409');
  assert.deepEqual(JSON.parse(conflict.message.slice(ERROR_PROTOCOL_PREFIX.length)),{code:'submission_key_reused',messageKey:'default'});
  assert.equal((await db.query('SELECT count(*)::int AS n FROM synthetic.effects')).rows[0].n,1);
  await call('a'.repeat(64),'scope-b'); await call('a'.repeat(64),'scope-a','operation-b');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM synthetic.effects')).rows[0].n,3);
});

test('single DO rejects object/replay collisions and late failure rolls back every owned object and ledger', async t => {
  const db = await database(t);
  const before = normalizeFoundationCatalog((await db.query(FOUNDATION_CATALOG_SQL)).rows[0].catalog);
  const replay = await rejectPg(()=>db.exec(migration),'P0001'); assert.equal(replay.message,'CARD_FOUNDATION_OBJECT_COLLISION');
  assert.deepEqual(normalizeFoundationCatalog((await db.query(FOUNDATION_CATALOG_SQL)).rows[0].catalog),before);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_meta.schema_migrations')).rows[0].n,1);
  const collision = await database(t,'');
  await collision.exec('CREATE SCHEMA card_admin; CREATE TABLE card_admin.preserve_existing(id integer); INSERT INTO card_admin.preserve_existing VALUES (7);');
  const error = await rejectPg(()=>collision.exec(migration),'P0001'); assert.equal(error.message,'CARD_FOUNDATION_OBJECT_COLLISION');
  assert.deepEqual((await collision.query('SELECT * FROM card_admin.preserve_existing')).rows,[{id:7}]);
  assert.deepEqual((await collision.query("SELECT nspname FROM pg_catalog.pg_namespace WHERE nspname IN ('card_app','card_meta')")).rows,[]);
  const failed = await database(t,'');
  const faulty = migration.replace('END\n$card_foundation$;', "  RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='SYNTHETIC_LATE_FAILURE';\nEND\n$card_foundation$;");
  assert.notEqual(faulty,migration);
  assert.equal((await rejectPg(()=>failed.exec(faulty),'P0001')).message,'SYNTHETIC_LATE_FAILURE');
  const remaining = (await failed.query(FOUNDATION_CATALOG_SQL)).rows[0].catalog;
  for (const field of ['schemas','tables','relations','sequences','functions','defaultAcl']) assert.deepEqual(remaining[field],[]);
});
