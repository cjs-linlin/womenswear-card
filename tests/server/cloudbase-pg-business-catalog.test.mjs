import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createBusinessDatabase, BUSINESS_MIGRATION_FILES as HARNESS_MIGRATIONS } from '../support/cloudbase-pg-business-harness.mjs';
import { BUSINESS_CATALOG_SQL, BUSINESS_COUNTS_SQL, BUSINESS_LEDGER_SQL, BUSINESS_MIGRATION_FILES,
  BUSINESS_MIGRATION_CONTRACT, BUSINESS_CONFIG_TRIGGER, BUSINESS_RPC_CONTRACT, validateBusinessCatalog, validateBusinessLedger,
} from '../../src/server/storage/cloudbase-pg/business-schema-contract.mjs';
import { BUSINESS_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/business-registry.mjs';

const originalHashes = Object.freeze({
  'src/server/storage/cloudbase-pg/schema-contract.mjs': 'e46082f0ccf60d738d4b489b838606b97bc186da444a6bc6b49f7a612b7b35e3',
  'src/server/storage/cloudbase-pg/identity-schema-contract.mjs': 'd062ae058e6bab372b4d44afe45db4ef8cc0bb2b1e8f865d84c8a4a16ef9518b',
  'cloudbase/migrations/20261130093226_card_foundation.sql': 'e734375e771a7c35abe4da46a9b85fc4bf99cd93a349adf55400214ff4edb580',
  'cloudbase/migrations/20261130113000_card_identity.sql': '99391673e0466017aa07d9b42ab5d5e9f21e2eda5aad0256bf0b570ffc0fe0c6',
});
const hash = value => createHash('sha256').update(value).digest('hex');
const catalog = async db => (await db.query(BUSINESS_CATALOG_SQL)).rows[0].catalog;
async function database(t) {
  const db = await createBusinessDatabase();
  t.after(() => db.close());
  return db;
}
const merchant = value => value.tables.find(table => table.schema === 'card_app' && table.name === 'merchants');
const rowNamed = (value, name) => [...value.functions, ...value.businessPublicFunctions].find(row => row.name === name);

test('all seven actual migrations preserve the frozen old catalogs and yield an exact 63 RPC / 82 helper / seven ledger contract', async t => {
  for (const [name, expected] of Object.entries(originalHashes)) assert.equal(hash(await readFile(new URL(`../../${name}`, import.meta.url))), expected, name);
  const db = await database(t), raw = await catalog(db);
  assert.deepEqual(BUSINESS_MIGRATION_FILES, HARNESS_MIGRATIONS);
  assert.equal(await readFile(new URL('../../cloudbase/verify/business.sql', import.meta.url), 'utf8'), BUSINESS_CATALOG_SQL);
  assert.deepEqual(validateBusinessCatalog(raw), []);
  assert.equal(raw.businessPublicFunctions.length, 63);
  assert.equal(raw.functions.length, 82);
  assert.equal(raw.ledger.length, 7);
  assert.deepEqual(merchant(raw).triggers, [BUSINESS_CONFIG_TRIGGER]);
  assert.deepEqual(BUSINESS_RPC_DESCRIPTORS.map(row => row.name).sort(), BUSINESS_RPC_CONTRACT.map(row => row.name).sort());
  assert.deepEqual(validateBusinessLedger((await db.query(BUSINESS_LEDGER_SQL)).rows), []);
  const counts = (await db.query(BUSINESS_COUNTS_SQL)).rows;
  assert.equal(counts.length, 21);
  assert.ok(counts.every(row => row.row_count === '0'));
  for (const version of BUSINESS_MIGRATION_CONTRACT) assert.equal(hash(await readFile(new URL(`../../cloudbase/migrations/${version.file}`, import.meta.url))).length, 64);
});

test('complete catalog validation rejects old and new function drift, unknown signatures, triggers, tables and ledger changes', async t => {
  const raw = await catalog(await database(t));
  const probes = [
    ['old foundation function body', value => { rowNamed(value, 'assert_service_role').definition += '\n-- body drift'; }],
    ['identity body in both inventories', value => {
      for (const row of [value.identityPublicFunctions[0], value.businessPublicFunctions.find(row => row.name === value.identityPublicFunctions[0].name)]) row.definition += '\n-- body drift';
    }],
    ['identity duplicate inventory', value => { value.identityPublicFunctions[0].result = 'text'; }],
    ['content body', value => { rowNamed(value, 'content_v1_source').definition += '\n-- body drift'; }],
    ['card body', value => { rowNamed(value, 'cards_v1_snapshot').definition += '\n-- body drift'; }],
    ['engagement body', value => { rowNamed(value, 'engagement_v1_enqueue').definition += '\n-- body drift'; }],
    ['shared body', value => { rowNamed(value, 'business_v1_request').definition += '\n-- body drift'; }],
    ['media body', value => { rowNamed(value, 'card_media_v1_finalize').definition += '\n-- body drift'; }],
    ['service guard is first', value => { const row = rowNamed(value, 'media_v1_owner'); row.definition = row.definition.replace('PERFORM card_app.assert_service_role();', 'PERFORM 1; PERFORM card_app.assert_service_role();'); }],
    ['media ACL', value => { rowNamed(value, 'media_v1_asset').acl.push({ grantee: 'authenticated', privilege: 'EXECUTE', grantable: false }); }],
    ['shared definer', value => { rowNamed(value, 'business_v1_config_version').securityDefiner = true; }],
    ['shared path', value => { rowNamed(value, 'business_v1_complete').config = ['search_path=public, pg_temp']; }],
    ['shared volatility', value => { rowNamed(value, 'business_v1_request').volatility = 'v'; }],
    ['locked engagement read volatility', value => { rowNamed(value, 'card_engagement_v1_contact_get').volatility = 's'; }],
    ['private unknown name', value => { value.functions.push({ ...value.functions[0], name: 'unknown_helper' }); }],
    ['public unknown name', value => { value.businessPublicFunctions.push({ ...value.businessPublicFunctions[0], name: 'card_unknown_probe' }); }],
    ['new private overload', value => { value.functions.push({ ...rowNamed(value, 'media_v1_owner'), arguments: 'p_context text, p_merchant_id text' }); }],
    ['old private overload', value => { value.functions.push({ ...rowNamed(value, 'identity_v1_owner'), arguments: 'p_context text, p_required boolean' }); }],
    ['new public overload', value => { value.businessPublicFunctions.push({ ...rowNamed(value, 'card_content_v1_profile_get'), arguments: 'p_context text, p_args jsonb' }); }],
    ['missing helper', value => { value.functions = value.functions.filter(row => row.name !== 'media_v1_asset'); }],
    ['known trigger disabled', value => { merchant(value).triggers[0].enabled = 'D'; }],
    ['known trigger event drift', value => { merchant(value).triggers[0].definition = merchant(value).triggers[0].definition.replace('scene_type, expire_at, ui_config', 'profile'); }],
    ['extra merchant trigger', value => { merchant(value).triggers.push({ ...BUSINESS_CONFIG_TRIGGER, name: 'unexpected_trigger' }); }],
    ['trigger on another table', value => { value.tables.find(table => table.name === 'catalog_products').triggers.push({ ...BUSINESS_CONFIG_TRIGGER }); }],
    ['old column drift', value => { merchant(value).columns[0].notNull = false; }],
    ['old constraint drift', value => { merchant(value).constraints[0].validated = false; }],
    ['old index drift', value => { merchant(value).indexes[0].valid = false; }],
    ['old RLS drift', value => { merchant(value).rls = false; }],
    ['unknown table', value => { value.tables.push({ ...merchant(value), name: 'unexpected_table' }); }],
    ['ledger extra version', value => { value.ledger.push({ ...value.ledger[0], version: '20990101000000' }); }],
    ['ledger missing version', value => { value.ledger.pop(); }],
    ['ledger contract drift', value => { value.ledger[0].schema_contract_version = 2; }],
    ['ledger missing apply time', value => { value.ledger[0].applied_at = null; }],
  ];
  for (const [label, mutate] of probes) {
    const changed = structuredClone(raw); mutate(changed);
    assert.notDeepEqual(validateBusinessCatalog(changed), [], label);
  }
  assert.deepEqual(validateBusinessCatalog(raw), []);
});

test('real PostgreSQL DDL pollution is rejected and exact rollback restores every original catalog object', async t => {
  const db = await database(t);
  const rollback = new Error('CATALOG_PROBE_ROLLBACK');
  const probes = [
    ['unknown public RPC', `CREATE FUNCTION public.card_unknown_probe(p_context jsonb,p_args jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$ BEGIN PERFORM card_app.assert_service_role(); RETURN '{}'::jsonb; END $$;`],
    ['unknown shared helper', `CREATE FUNCTION card_app.business_v1_probe() RETURNS void LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$ BEGIN PERFORM card_app.assert_service_role(); END $$;`],
    ['new helper overload', `CREATE FUNCTION card_app.media_v1_owner(p_context text,p_merchant_id text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$ BEGIN PERFORM card_app.assert_service_role(); END $$;`],
    ['old helper overload', `CREATE FUNCTION card_app.identity_v1_owner(p_context text,p_required boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$ BEGIN PERFORM card_app.assert_service_role(); RETURN '{}'::jsonb; END $$;`],
    ['unknown trigger', `CREATE TRIGGER unexpected_config BEFORE UPDATE OF profile ON card_app.merchants FOR EACH ROW EXECUTE FUNCTION card_app.business_v1_config_version();`],
    ['disabled accepted trigger', `ALTER TABLE card_app.merchants DISABLE TRIGGER card_business_config_version;`],
    ['changed trigger columns', `DROP TRIGGER card_business_config_version ON card_app.merchants; CREATE TRIGGER card_business_config_version BEFORE UPDATE OF ui_config ON card_app.merchants FOR EACH ROW EXECUTE FUNCTION card_app.business_v1_config_version();`],
    ['new helper ACL drift', `GRANT EXECUTE ON FUNCTION card_app.media_v1_asset(text) TO authenticated;`],
    ['new RPC search path drift', `ALTER FUNCTION public.card_media_v1_owner_ref(jsonb,jsonb) SET search_path=public,pg_temp;`],
    ['locked read incorrectly STABLE', `ALTER FUNCTION public.card_engagement_v1_contact_get(jsonb,jsonb) STABLE;`],
    ['old table constraint dropped', `ALTER TABLE card_app.merchants DROP CONSTRAINT merchants_data_version_check;`],
    ['extra application ledger', `INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20990101000000','unexpected_version',1,21);`],
  ];
  for (const [label, ddl] of probes) {
    await assert.rejects(db.transaction(async tx => {
      await tx.exec(ddl);
      assert.notDeepEqual(validateBusinessCatalog(await catalog(tx)), [], label);
      throw rollback;
    }), error => error === rollback);
    assert.deepEqual(validateBusinessCatalog(await catalog(db)), [], `${label} fully rolled back`);
  }
  assert.ok((await db.query(BUSINESS_COUNTS_SQL)).rows.every(row => row.row_count === '0'));
});

test('the declared configuration trigger requires service role and advances source version once with GREATEST semantics', async t => {
  const db = await database(t), rollback = new Error('CONFIG_PROBE_ROLLBACK');
  await assert.rejects(db.transaction(async tx => {
    await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
    await tx.exec(`INSERT INTO card_app.merchants(id,name,profile) VALUES('catalog-config-probe','合成测试','{"name":"合成资料","description":""}'::jsonb);`);
    let row = (await tx.query(`UPDATE card_app.merchants SET ui_config='{}'::jsonb,data_version=50 WHERE id='catalog-config-probe' RETURNING data_version`)).rows[0];
    assert.equal(row.data_version, 50);
    row = (await tx.query(`UPDATE card_app.merchants SET scene_type='personal',data_version=1 WHERE id='catalog-config-probe' RETURNING data_version`)).rows[0];
    assert.equal(row.data_version, 51);
    row = (await tx.query(`UPDATE card_app.merchants SET ui_config='{}'::jsonb,data_version=data_version+1 WHERE id='catalog-config-probe' RETURNING data_version`)).rows[0];
    assert.equal(row.data_version, 52, 'an identity RPC increment is not doubled');
    row = (await tx.query(`UPDATE card_app.merchants SET expire_at=expire_at WHERE id='catalog-config-probe' RETURNING data_version`)).rows[0];
    assert.equal(row.data_version, 52, 'unchanged configuration does not add a trigger increment');
    await tx.exec('SAVEPOINT role_denied');
    await tx.query("SELECT set_config('request.jwt.claim.role','anon',true)");
    await assert.rejects(tx.query(`UPDATE card_app.merchants SET scene_type='merchant' WHERE id='catalog-config-probe'`), error => error.message === 'CARD_ROLE_REQUIRED');
    await tx.exec('ROLLBACK TO SAVEPOINT role_denied');
    assert.equal((await tx.query(`SELECT data_version FROM card_app.merchants WHERE id='catalog-config-probe'`)).rows[0].data_version, 52);
    throw rollback;
  }), error => error === rollback);
  assert.deepEqual(validateBusinessCatalog(await catalog(db)), []);
  assert.ok((await db.query(BUSINESS_COUNTS_SQL)).rows.every(row => row.row_count === '0'));
});
