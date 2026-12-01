import { createHash } from 'node:crypto';
import { canonicalJson } from '../domain/cards.mjs';
import { normalizeFoundationCatalog } from './schema-contract.mjs';
import { BUSINESS_CATALOG_SQL, BUSINESS_LEDGER_SQL, BUSINESS_COUNTS_SQL, BUSINESS_MIGRATION_CONTRACT, validateBusinessCatalog } from './business-schema-contract.mjs';
import { MEDIA_RUNTIME_FUNCTION_CONTRACT, MEDIA_RUNTIME_VERSION, MEDIA_RUNTIME_NAME, validateMediaRuntimeCatalog } from './media-runtime-schema-contract.mjs';
import { LINEAR_RUNTIME_FUNCTION_CONTRACT, RUNTIME_LINEAR_VERSION, RUNTIME_LINEAR_NAME, RUNTIME_PROBE_MIGRATIONS,
  RUNTIME_LINEAR_OVERLAY_NAMES, LINEAR_BASE_REVISION_DEFINITION, validateLinearAdditions, validateLinearFunction } from './linear-runtime-schema-contract.mjs';
export { RUNTIME_LINEAR_VERSION, RUNTIME_LINEAR_NAME } from './linear-runtime-schema-contract.mjs';
import { RUNTIME_PROJECTION_VERSION, RUNTIME_PROJECTION_NAME, PROJECTION_ADDED_FUNCTION_CONTRACT } from './projection-runtime-schema-contract.mjs';
export { RUNTIME_PROJECTION_VERSION, RUNTIME_PROJECTION_NAME } from './projection-runtime-schema-contract.mjs';
import { RUNTIME_READ_BUDGET_VERSION, RUNTIME_READ_BUDGET_NAME } from './read-budget-runtime-schema-contract.mjs';
export { RUNTIME_READ_BUDGET_VERSION, RUNTIME_READ_BUDGET_NAME } from './read-budget-runtime-schema-contract.mjs';
import { RUNTIME_COMMIT_VERSION, RUNTIME_COMMIT_NAME, COMMIT_ADDED_FUNCTION_CONTRACT } from './commit-runtime-schema-contract.mjs';
export { RUNTIME_COMMIT_VERSION, RUNTIME_COMMIT_NAME } from './commit-runtime-schema-contract.mjs';
import { RUNTIME_GATEWAY_BUDGET_VERSION, RUNTIME_GATEWAY_BUDGET_NAME, normalizeGatewayBudgetCatalog } from './gateway-budget-schema-contract.mjs';
export { RUNTIME_GATEWAY_BUDGET_VERSION, RUNTIME_GATEWAY_BUDGET_NAME } from './gateway-budget-schema-contract.mjs';
import { RUNTIME_LOCK_BUDGET_VERSION, RUNTIME_LOCK_BUDGET_NAME, normalizeLockBudgetCatalog } from './lock-budget-schema-contract.mjs';
export { RUNTIME_LOCK_BUDGET_VERSION, RUNTIME_LOCK_BUDGET_NAME } from './lock-budget-schema-contract.mjs';
import { RUNTIME_TEMPLATE_VISIBILITY_VERSION, RUNTIME_TEMPLATE_VISIBILITY_NAME, normalizeTemplateVisibilityCatalog } from './template-visibility-schema-contract.mjs';
export { RUNTIME_TEMPLATE_VISIBILITY_VERSION, RUNTIME_TEMPLATE_VISIBILITY_NAME, normalizeTemplateVisibilityCatalog } from './template-visibility-schema-contract.mjs';

export const RUNTIME_VERSION = '20261201090000';
export const RUNTIME_NAME = 'card_publication_runtime';
export const RUNTIME_CAPACITY_VERSION = '20261201093000';
export const RUNTIME_CAPACITY_NAME = 'card_runtime_capacity';
const helper = (name, args, result) => ({ schema: 'card_app', name, arguments: args, result, volatility: 's', write: false });
const rpc = (name, write, third = false) => ({ schema: 'public', name, arguments: 'p_context jsonb, p_args jsonb' + (third ? ', p_request jsonb' : ''), result: 'jsonb', volatility: write ? 'v' : 's', write });
export const RUNTIME_FUNCTION_CONTRACT = Object.freeze([
  helper('runtime_v1_raise_error', 'p_code text', 'void'),
  helper('runtime_v1_after', 'p_dataset text, p_key jsonb, p_after jsonb', 'boolean'),
  helper('runtime_v1_rows', 'p_dataset text, p_selector jsonb, p_template jsonb, p_snapshot jsonb, p_after jsonb', 'refcursor'),
  helper('runtime_v1_profile_root', 'p_merchant_id text', 'jsonb'),
  helper('runtime_v1_canonical_value', 'p_value jsonb', 'text'),
  helper('cards_v2_categories', 'p_merchant_id text, p_template jsonb', 'TABLE(ordinal bigint, id text, name text, name_key text, selection jsonb)'),
  helper('cards_v2_products', 'p_merchant_id text, p_template jsonb', 'TABLE(category_ordinal bigint, category_name text, product_id text, created_at timestamp with time zone, selected_limit integer)'),
  helper('cards_v2_canonical', 'p_publication jsonb', 'text'),
  helper('cards_v2_snapshot', 'p_merchant_id text, p_template jsonb', 'jsonb'),
  helper('cards_v2_scope', 'p_context jsonb, p_merchant_id text', 'text'),
  helper('cards_v2_operation_args', 'p_args jsonb, p_prepare boolean', 'void'),
  helper('cards_v2_operation_result', 'p_row jsonb, p_hash text', 'jsonb'),
  rpc('card_runtime_v1_query', false), rpc('card_runtime_v1_sweep', true), rpc('card_cards_v2_prepare', true), rpc('card_cards_v2_commit', true),
  rpc('card_cards_v2_recover', false), rpc('card_cards_v2_abort', true), rpc('card_cards_v2_template_write', true, true),
].map(Object.freeze));
export const RUNTIME_DEFINITION_HASHES = Object.freeze({
  "card_app.cards_v2_canonical(p_publication jsonb)": "a06ba61a637711d071dea2534fccdf33a1a6f65b6da6f776bc68dd5743a0f714",
  "card_app.cards_v2_categories(p_merchant_id text, p_template jsonb)": "b8f2352f0592dd06ef3ae28e2117d2f9c202e00e1398b1de44e031a8f3f237fd",
  "card_app.cards_v2_operation_args(p_args jsonb, p_prepare boolean)": "b0010f71088362ebed8efe5851b74a5ff591fa7e3e2136c68c26ba13ec9f54c7",
  "card_app.cards_v2_operation_result(p_row jsonb, p_hash text)": "823ae72ee3f6bf8e28e9c5c2908f1d944a1134d576010d46db0fc53cc874b31b",
  "card_app.cards_v2_products(p_merchant_id text, p_template jsonb)": "934502b89936fbf4ac3982d00b361920eb61c6ca4e9d0b4442da02471fb12229",
  "card_app.cards_v2_scope(p_context jsonb, p_merchant_id text)": "968f0eb98ac290c57a3b147b83ee5d98ecad77bb7b6a1cfe0857ba2a01c6cd23",
  "card_app.cards_v2_snapshot(p_merchant_id text, p_template jsonb)": "c22a5fe9002cba16c030ea3487daa94295c7be1bbe847506f8d99e0c2d0ebd9b",
  "card_app.runtime_v1_after(p_dataset text, p_key jsonb, p_after jsonb)": "84689b94b656f5c5c83155632023fb1fefac7011e90ef726aa8904166e5ed418",
  "card_app.runtime_v1_canonical_value(p_value jsonb)": "3f3258843fea697448ba4818f7c9a47e49787f5eb9a25f9c57a21d1d37a97a33",
  "card_app.runtime_v1_profile_root(p_merchant_id text)": "eb20ee1a2ca638e64b711772368170535aca4ed29c903f4a6adaef6d5b5a6e5b",
  "card_app.runtime_v1_raise_error(p_code text)": "a15177d19092e8a3ed4a79cf2caa6af590bdfdc87299c0fe127c2a3686eced4a",
  "card_app.runtime_v1_rows(p_dataset text, p_selector jsonb, p_template jsonb, p_snapshot jsonb, p_after jsonb)": "e8302ab213d578bd3ce50d0c4ddc38b2d8bc76eee704b857f293fa9614997976",
  "public.card_cards_v2_abort(p_context jsonb, p_args jsonb)": "731f7dc81daef5ea25cb5238f213592f257fb7c96e5634008c0b9dc1391a20f5",
  "public.card_cards_v2_commit(p_context jsonb, p_args jsonb)": "062867f118584847551a08ed457a18aa8a5cb55198bd22ff56bb7c22ee0866db",
  "public.card_cards_v2_prepare(p_context jsonb, p_args jsonb)": "68c629c272bc09917e7ee1901427d541c321a0661899548e3c0fe999eed3bd2d",
  "public.card_cards_v2_recover(p_context jsonb, p_args jsonb)": "de84e1190a987dc6199a14f088b0d41bc032ebe4ff117fd6a75087479608f9a8",
  "public.card_cards_v2_template_write(p_context jsonb, p_args jsonb, p_request jsonb)": "88a5e21c8a533c6c010c31ca4a7129b4c5b1ba39316a0e31c33d03b8c2455812",
  "public.card_runtime_v1_query(p_context jsonb, p_args jsonb)": "730a215419ba04f286c8966389c52b8adfd33374966d5eabc313ba3ae0b463a9",
  "public.card_runtime_v1_sweep(p_context jsonb, p_args jsonb)": "c42ced4de6128734d412e802bf90a46cabccb1a88075ba638e729cc3dc059695"
}); // RUNTIME_HASHES
export const RUNTIME_BASE_MIGRATION_CONTRACT = Object.freeze([...BUSINESS_MIGRATION_CONTRACT,
  { version: RUNTIME_VERSION, name: RUNTIME_NAME, schema_contract_version: 1, application_table_count: 21, file: `${RUNTIME_VERSION}_${RUNTIME_NAME}.sql` },
  { version: MEDIA_RUNTIME_VERSION, name: MEDIA_RUNTIME_NAME, schema_contract_version: 1, application_table_count: 21, file: `${MEDIA_RUNTIME_VERSION}_${MEDIA_RUNTIME_NAME}.sql` },
].map(Object.freeze));
export const RUNTIME_MIGRATION_CONTRACT = Object.freeze([...RUNTIME_BASE_MIGRATION_CONTRACT,
  Object.freeze({ version: RUNTIME_CAPACITY_VERSION, name: RUNTIME_CAPACITY_NAME, schema_contract_version: 1, application_table_count: 21,
    file: `${RUNTIME_CAPACITY_VERSION}_${RUNTIME_CAPACITY_NAME}.sql` }),
]);
export const RUNTIME_LINEAR_MIGRATION_CONTRACT = Object.freeze([...RUNTIME_MIGRATION_CONTRACT,...RUNTIME_PROBE_MIGRATIONS,
  Object.freeze({version:RUNTIME_LINEAR_VERSION,name:RUNTIME_LINEAR_NAME,schema_contract_version:1,application_table_count:21,file:`${RUNTIME_LINEAR_VERSION}_${RUNTIME_LINEAR_NAME}.sql`})]);
export const RUNTIME_PROJECTION_MIGRATION_CONTRACT = Object.freeze([...RUNTIME_LINEAR_MIGRATION_CONTRACT,
  Object.freeze({version:RUNTIME_PROJECTION_VERSION,name:RUNTIME_PROJECTION_NAME,schema_contract_version:1,application_table_count:21,file:`${RUNTIME_PROJECTION_VERSION}_${RUNTIME_PROJECTION_NAME}.sql`})]);
export const RUNTIME_READ_BUDGET_MIGRATION_CONTRACT = Object.freeze([...RUNTIME_PROJECTION_MIGRATION_CONTRACT,
  Object.freeze({version:RUNTIME_READ_BUDGET_VERSION,name:RUNTIME_READ_BUDGET_NAME,schema_contract_version:1,application_table_count:21,file:`${RUNTIME_READ_BUDGET_VERSION}_${RUNTIME_READ_BUDGET_NAME}.sql`})]);
export const RUNTIME_COMMIT_MIGRATION_CONTRACT = Object.freeze([...RUNTIME_READ_BUDGET_MIGRATION_CONTRACT,
  Object.freeze({version:RUNTIME_COMMIT_VERSION,name:RUNTIME_COMMIT_NAME,schema_contract_version:1,application_table_count:21,file:`${RUNTIME_COMMIT_VERSION}_${RUNTIME_COMMIT_NAME}.sql`})]);
export const RUNTIME_GATEWAY_BUDGET_MIGRATION_CONTRACT = Object.freeze([...RUNTIME_COMMIT_MIGRATION_CONTRACT,
  Object.freeze({version:RUNTIME_GATEWAY_BUDGET_VERSION,name:RUNTIME_GATEWAY_BUDGET_NAME,schema_contract_version:1,application_table_count:21,file:`${RUNTIME_GATEWAY_BUDGET_VERSION}_${RUNTIME_GATEWAY_BUDGET_NAME}.sql`})]);
export const RUNTIME_LOCK_BUDGET_MIGRATION_CONTRACT = Object.freeze([...RUNTIME_GATEWAY_BUDGET_MIGRATION_CONTRACT,
  Object.freeze({version:RUNTIME_LOCK_BUDGET_VERSION,name:RUNTIME_LOCK_BUDGET_NAME,schema_contract_version:1,application_table_count:21,file:`${RUNTIME_LOCK_BUDGET_VERSION}_${RUNTIME_LOCK_BUDGET_NAME}.sql`})]);
export const RUNTIME_TEMPLATE_VISIBILITY_MIGRATION_CONTRACT = Object.freeze([...RUNTIME_LOCK_BUDGET_MIGRATION_CONTRACT,
  Object.freeze({version:RUNTIME_TEMPLATE_VISIBILITY_VERSION,name:RUNTIME_TEMPLATE_VISIBILITY_NAME,schema_contract_version:1,application_table_count:21,file:`${RUNTIME_TEMPLATE_VISIBILITY_VERSION}_${RUNTIME_TEMPLATE_VISIBILITY_NAME}.sql`})]);
export const RUNTIME_CAPACITY_FUNCTION_NAMES = Object.freeze(['cards_v2_snapshot','runtime_v1_canonical_value','cards_v2_canonical','runtime_v1_rows','card_runtime_v1_query','card_cards_v2_commit']);
export const RUNTIME_CAPACITY_DEFINITION_HASHES = Object.freeze({
  "card_app.cards_v2_canonical(p_publication jsonb)": "92c8ccd6d53b5b9b56a49d01db8df980bfeccb63da403223ac0c7482ee54174c",
  "card_app.cards_v2_snapshot(p_merchant_id text, p_template jsonb)": "2efb64c064f0ea736fee5baf50f7fe3c422cc25d95218401d8de33307e58952a",
  "card_app.runtime_v1_canonical_value(p_value jsonb)": "2bf511444abde2c363d165c1bdcb41cffd7fc9f37d4404301898887927b88270",
  "card_app.runtime_v1_rows(p_dataset text, p_selector jsonb, p_template jsonb, p_snapshot jsonb, p_after jsonb)": "5b3eecb27edc4c36ac3bac219995869d1c27f63647f27e9fc66ad5b9198ea284",
  "public.card_cards_v2_commit(p_context jsonb, p_args jsonb)": "56859a1e3e3f8e524b2f1885d7417fc04c1a967dfef0b09aa40c00368d256f1a",
  "public.card_runtime_v1_query(p_context jsonb, p_args jsonb)": "21882e752c5167ce84bf89534ab7f1e6c159e73da98296fd99b61974129f63aa"
}); // CAPACITY_HASHES
export const RUNTIME_MIGRATION_FILES = Object.freeze(RUNTIME_MIGRATION_CONTRACT.map(value => value.file));
export const RUNTIME_RPC_CONTRACT = Object.freeze([...RUNTIME_FUNCTION_CONTRACT, ...MEDIA_RUNTIME_FUNCTION_CONTRACT].filter(value => value.schema === 'public'));
export const RUNTIME_HELPER_CONTRACT = Object.freeze([...RUNTIME_FUNCTION_CONTRACT, ...MEDIA_RUNTIME_FUNCTION_CONTRACT].filter(value => value.schema !== 'public'));
const signature = value => `${value.schema}.${value.name}(${value.arguments})`;
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const normalized = value => normalizeFoundationCatalog({ schemas: [], tables: [], sequences: [], defaultAcl: [], functions: [value] }).functions[0];
const own = value => value.schema === 'card_app' && /^(runtime_v1_|cards_v2_)/.test(value.name)
  || value.schema === 'public' && /^(card_runtime_v1_|card_cards_v2_)/.test(value.name);
function validatePublicationCatalog(rows, capacity = false, linear = false, projection = false, readBudget = false, commitSlots = false) {
  const actual = rows.filter(own), failures = [];
  if (!same(actual.map(signature).sort(), RUNTIME_FUNCTION_CONTRACT.map(signature).sort())) failures.push('runtime.publication.exactSignatures');
  for (const expected of RUNTIME_FUNCTION_CONTRACT) {
    const key = signature(expected), original = actual.find(value => signature(value) === key);
    if (!original) continue;
    const value = normalized(original), check = (condition, suffix) => { if (!condition) failures.push(`${key}.${suffix}`); };
    if (linear && RUNTIME_LINEAR_OVERLAY_NAMES.includes(expected.name)) {
      failures.push(...validateLinearFunction(original,expected,projection,readBudget,commitSlots));
      continue;
    }
    const overlaid = capacity && RUNTIME_CAPACITY_FUNCTION_NAMES.includes(expected.name);
    const config = overlaid ? ['search_path=pg_catalog, pg_temp', 'plan_cache_mode=force_generic_plan'] : ['search_path=pg_catalog, pg_temp'];
    check(value.result === expected.result && value.kind === 'f' && value.language === 'plpgsql' && value.parallel === 'u' && !value.strict
      && !value.securityDefiner && value.volatility === expected.volatility && same(value.config, config), 'security');
    check(same(value.acl, [{ grantee: 'service_role', privilege: 'EXECUTE', grantable: false }]), 'acl');
    check(/BEGIN\s+PERFORM card_app\.assert_service_role\(\);/.test(original.definition), 'guardFirst');
    if (expected.write) {
      check(/BEGIN\s+PERFORM card_app\.assert_service_role\(\);\s+PERFORM pg_catalog\.pg_advisory_xact_lock\(8042026113001::bigint\);/.test(original.definition), 'lockFirst');
      check(/pg_advisory_xact_lock\(8042026113001::bigint\);\s+p_context:=card_app\.identity_v1_fresh_context\(p_context\);/.test(original.definition), 'freshAfterLock');
    }
    check(createHash('sha256').update(value.definition).digest('hex') === (overlaid ? RUNTIME_CAPACITY_DEFINITION_HASHES[key] : RUNTIME_DEFINITION_HASHES[key]), 'definition');
  }
  return failures;
}

export function validateRuntimeCatalog(raw) {
  try {
    if (!raw || !Array.isArray(raw.functions) || !Array.isArray(raw.businessPublicFunctions) || !Array.isArray(raw.ledger)) return ['runtime.catalog.shape'];
    if (raw.ledger.some(row=>row.version===RUNTIME_TEMPLATE_VISIBILITY_VERSION)) {
      const {base,failures}=normalizeTemplateVisibilityCatalog(raw);
      return [...failures,...validateRuntimeCatalog(base)];
    }
    if (raw.ledger.some(row=>row.version===RUNTIME_LOCK_BUDGET_VERSION)) {
      const {base,failures}=normalizeLockBudgetCatalog(raw);
      return [...failures,...validateRuntimeCatalog(base)];
    }
    if (raw.ledger.some(row=>row.version===RUNTIME_GATEWAY_BUDGET_VERSION)) {
      const {base,failures}=normalizeGatewayBudgetCatalog(raw);
      return [...failures,...validateRuntimeCatalog(base)];
    }
    const all = [...raw.functions, ...raw.businessPublicFunctions];
    const capacity = raw.ledger.some(row => row.version === RUNTIME_CAPACITY_VERSION);
    const linear = raw.ledger.some(row => row.version === RUNTIME_LINEAR_VERSION);
    const projection = raw.ledger.some(row => row.version === RUNTIME_PROJECTION_VERSION);
    const readBudget = raw.ledger.some(row => row.version === RUNTIME_READ_BUDGET_VERSION);
    const commitSlots = raw.ledger.some(row => row.version === RUNTIME_COMMIT_VERSION);
    const publication = validatePublicationCatalog(all, capacity, linear, projection, readBudget, commitSlots), media = validateMediaRuntimeCatalog(all);
    const additions = linear ? validateLinearAdditions(all, projection, readBudget, commitSlots) : [];
    const projectionFailures=[];
    if (projection) {
      const actual=all.filter(value=>value.schema==='card_app'&&value.name.startsWith('cards_v4_'));
      if (!same(actual.map(signature).sort(),PROJECTION_ADDED_FUNCTION_CONTRACT.map(signature).sort())) projectionFailures.push('projection.exactSignatures');
      for (const expected of PROJECTION_ADDED_FUNCTION_CONTRACT) { const original=actual.find(value=>signature(value)===signature(expected)); if(original)projectionFailures.push(...validateLinearFunction(original,expected,true,readBudget)); }
    }
    const commitFailures=[];
    if (commitSlots) {
      const actual=all.filter(value=>value.schema==='card_app'&&value.name.startsWith('cards_v5_'));
      if (!same(actual.map(signature).sort(),COMMIT_ADDED_FUNCTION_CONTRACT.map(signature).sort())) commitFailures.push('commit.exactSignatures');
      for (const expected of COMMIT_ADDED_FUNCTION_CONTRACT) { const original=actual.find(value=>signature(value)===signature(expected)); if(original)commitFailures.push(...validateLinearFunction(original,expected,projection,readBudget,true)); }
    }
    const failures = [...publication, ...media, ...additions, ...projectionFailures, ...commitFailures];
    const expected = (commitSlots ? RUNTIME_COMMIT_MIGRATION_CONTRACT : readBudget ? RUNTIME_READ_BUDGET_MIGRATION_CONTRACT : projection ? RUNTIME_PROJECTION_MIGRATION_CONTRACT : linear ? RUNTIME_LINEAR_MIGRATION_CONTRACT : capacity ? RUNTIME_MIGRATION_CONTRACT : RUNTIME_BASE_MIGRATION_CONTRACT).map(({ version, name, schema_contract_version, application_table_count }) => ({ version, name, schema_contract_version, application_table_count }));
    const actual = raw.ledger.map(({ version, name, schema_contract_version, application_table_count }) => ({ version, name, schema_contract_version, application_table_count }));
    if (!same(actual, expected) || raw.ledger.some(row => typeof row.applied_at !== 'string' || !Number.isFinite(Date.parse(row.applied_at)))) failures.push('runtime.ledger.exactVersions');
    const accepted = new Set();
    if (publication.length === 0) RUNTIME_FUNCTION_CONTRACT.forEach(value => accepted.add(signature(value)));
    if (media.length === 0) MEDIA_RUNTIME_FUNCTION_CONTRACT.forEach(value => accepted.add(signature(value)));
    if (linear && additions.length === 0) LINEAR_RUNTIME_FUNCTION_CONTRACT.forEach(value => accepted.add(signature(value)));
    if (projection && projectionFailures.length === 0) PROJECTION_ADDED_FUNCTION_CONTRACT.forEach(value => accepted.add(signature(value)));
    if (commitSlots && commitFailures.length === 0) COMMIT_ADDED_FUNCTION_CONTRACT.forEach(value => accepted.add(signature(value)));
    const metaSchema = raw.schemas?.find(value => value.name === 'card_meta');
    const metaTable = raw.tables?.find(value => value.schema === 'card_meta' && value.name === 'schema_migrations');
    const nonOwner = value => value?.acl?.filter(entry => entry.grantee !== '<owner>');
    if (!same(nonOwner(metaSchema), [{ grantee: 'service_role', privilege: 'USAGE', grantable: false }])) failures.push('runtime.ledger.schemaReadAcl');
    if (!same(nonOwner(metaTable), [{ grantee: 'service_role', privilege: 'SELECT', grantable: false }])) failures.push('runtime.ledger.tableReadAcl');
    const base = structuredClone(raw);
    base.functions = base.functions.filter(value => !accepted.has(signature(value)));
    base.businessPublicFunctions = base.businessPublicFunctions.filter(value => !accepted.has(signature(value)));
    base.ledger = base.ledger.filter(value => ![RUNTIME_VERSION, MEDIA_RUNTIME_VERSION, RUNTIME_CAPACITY_VERSION,...(linear?[...RUNTIME_PROBE_MIGRATIONS.map(x=>x.version),RUNTIME_LINEAR_VERSION]:[]),...(projection?[RUNTIME_PROJECTION_VERSION]:[]),...(readBudget?[RUNTIME_READ_BUDGET_VERSION]:[]),...(commitSlots?[RUNTIME_COMMIT_VERSION]:[])].includes(value.version));
    if (linear) {
      const revision=base.functions.find(value=>value.schema==='card_app'&&value.name==='cards_v1_revision');
      if (!revision) failures.push('linear.revision.missing');
      else {
        const errors=validateLinearFunction(revision,{schema:'card_app',name:'cards_v1_revision',arguments:'p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb',result:'text',volatility:'v'});
        failures.push(...errors);
        // Only after exact overlay validation may the frozen original validator
        // receive the previous definition. Every other base field stays intact.
        if (!errors.length) revision.definition=LINEAR_BASE_REVISION_DEFINITION;
      }
    }
    for (const item of [base.schemas?.find(value => value.name === 'card_meta'), base.tables?.find(value => value.schema === 'card_meta' && value.name === 'schema_migrations')]) {
      if (item) item.acl = item.acl.filter(value => !(value.grantee === 'service_role' && value.grantable === false && ['SELECT', 'USAGE'].includes(value.privilege)));
    }
    failures.push(...validateBusinessCatalog(base));
    return failures;
  } catch { return ['runtime.catalog.malformed']; }
}
export const RUNTIME_CATALOG_SQL = BUSINESS_CATALOG_SQL;
export const RUNTIME_LEDGER_SQL = BUSINESS_LEDGER_SQL;
export const RUNTIME_COUNTS_SQL = BUSINESS_COUNTS_SQL;
