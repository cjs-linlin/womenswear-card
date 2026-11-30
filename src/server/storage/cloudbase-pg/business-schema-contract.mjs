import { createHash } from 'node:crypto';
import { FOUNDATION_COUNTS_SQL, FOUNDATION_LEDGER_SQL, normalizeFoundationCatalog } from './schema-contract.mjs';
import { IDENTITY_CATALOG_SQL, IDENTITY_RPC_CONTRACT, validateIdentityCatalog } from './identity-schema-contract.mjs';
import { CONTENT_RPC_CONTRACT, CONTENT_HELPER_CONTRACT, validateContentCatalog } from './content-schema-contract.mjs';
import { CARD_RPC_CONTRACT, CARD_HELPER_CONTRACT, validateCardCatalog } from './card-schema-contract.mjs';
import { ENGAGEMENT_RPC_CONTRACT, ENGAGEMENT_HELPER_CONTRACT, validateEngagementCatalog } from './engagement-schema-contract.mjs';

export const BUSINESS_MIGRATION_CONTRACT = Object.freeze([
  ['20261130093226', 'card_foundation'], ['20261130113000', 'card_identity'],
  ['20261130120000', 'card_business_shared'], ['20261130121000', 'card_content'],
  ['20261130122000', 'card_cards'], ['20261130123000', 'card_engagement'], ['20261130124000', 'card_media_interfaces'],
].map(([version, name]) => Object.freeze({ version, name, schema_contract_version: 1, application_table_count: 21,
  file: `${version}_${name}.sql` })));
export const BUSINESS_VERSIONS = Object.freeze(BUSINESS_MIGRATION_CONTRACT.map(row => row.version));
export const BUSINESS_MIGRATION_FILES = Object.freeze(BUSINESS_MIGRATION_CONTRACT.map(row => row.file));
export const BUSINESS_COUNTS_SQL = FOUNDATION_COUNTS_SQL;
export const BUSINESS_LEDGER_SQL = FOUNDATION_LEDGER_SQL;

const contract = (schema, name, args, result, volatility, lock = false, fresh = false) => Object.freeze({
  schema, name, arguments: args, result, volatility, lock, fresh,
});
// Declared independently from the intended migration signatures. A discovered
// name or overload never becomes an accepted contract merely by being present.
export const BUSINESS_SHARED_HELPER_CONTRACT = Object.freeze([
  contract('card_app', 'business_v1_raise_error', 'p_code text, p_message_key text', 'void', 's'),
  contract('card_app', 'business_v1_request', 'p_context jsonb, p_operation text, p_args jsonb, p_request jsonb, p_scope text, p_limit_bytes integer', 'jsonb', 's'),
  contract('card_app', 'business_v1_complete', 'p_scope text, p_operation text, p_request jsonb, p_result jsonb, p_now timestamp with time zone', 'void', 'v', true),
  contract('card_app', 'business_v1_config_version', '', 'trigger', 'v'),
]);
export const BUSINESS_MEDIA_HELPER_CONTRACT = Object.freeze([
  contract('card_app', 'media_v1_owner', 'p_context jsonb, p_merchant_id text', 'void', 's'),
  contract('card_app', 'media_v1_objects', 'p_objects jsonb, p_kind text, p_type text, p_bytes bigint', 'void', 's'),
  contract('card_app', 'media_v1_asset', 'p_id text', 'jsonb', 's'),
]);
export const BUSINESS_MEDIA_RPC_CONTRACT = Object.freeze([
  contract('public', 'card_media_v1_owner_authorize', 'p_context jsonb, p_args jsonb', 'jsonb', 's'),
  contract('public', 'card_media_v1_owner_ref', 'p_context jsonb, p_args jsonb', 'jsonb', 's'),
  contract('public', 'card_media_v1_finalize', 'p_context jsonb, p_args jsonb, p_request jsonb', 'jsonb', 'v', true, true),
  contract('public', 'card_media_v1_platform_authorize', 'p_context jsonb, p_args jsonb', 'jsonb', 's'),
  contract('public', 'card_media_v1_platform_finalize', 'p_context jsonb, p_args jsonb, p_request jsonb', 'jsonb', 'v', true, true),
  contract('public', 'card_media_v1_platform_ref', 'p_context jsonb, p_args jsonb', 'jsonb', 's'),
]);
export const BUSINESS_RPC_CONTRACT = Object.freeze([
  ...IDENTITY_RPC_CONTRACT, ...CONTENT_RPC_CONTRACT, ...CARD_RPC_CONTRACT, ...ENGAGEMENT_RPC_CONTRACT, ...BUSINESS_MEDIA_RPC_CONTRACT,
]);

// Captured from executing all seven actual migrations, then normalized with the
// unchanged foundation normalizer. These literals freeze bodies as well as ACLs.
const sharedMediaHashes = Object.freeze({
  'card_app.business_v1_complete(p_scope text, p_operation text, p_request jsonb, p_result jsonb, p_now timestamp with time zone)': '84ac2ee692c03116f73a6668d7d5df4b8273481f2ab48840f544c9458e6c61a8',
  'card_app.business_v1_config_version()': '6480681b004636f619a0c2aaab435017f869f055db721098fbd7aec401d51990',
  'card_app.business_v1_raise_error(p_code text, p_message_key text)': '46dae762b39d1f3e380e6f1da1e3e77a7916b0c6f1fffd93263a4f50580acfef',
  'card_app.business_v1_request(p_context jsonb, p_operation text, p_args jsonb, p_request jsonb, p_scope text, p_limit_bytes integer)': 'f8462c9e121beb91aa4ae812c3598584786cd1d60c518fd3765b3437a85c20e3',
  'card_app.media_v1_asset(p_id text)': '99d124c049ce2b15ef9e4d01c2ebb12e50cf0bc0bb22001f54b51504a205135a',
  'card_app.media_v1_objects(p_objects jsonb, p_kind text, p_type text, p_bytes bigint)': '04247a64cb61c75f262ffdf8467bfa85237d6743f75a48bd20d7cddb442df3ac',
  'card_app.media_v1_owner(p_context jsonb, p_merchant_id text)': 'c09c9e0d96c5909632c663d1566431b072dede7c1e42962e5ce849bef0afcd2f',
  'public.card_media_v1_finalize(p_context jsonb, p_args jsonb, p_request jsonb)': '2eebb4ce371ceb1494f5bdbda2a7f33209bc7fb7c216857867221f31a157ab5d',
  'public.card_media_v1_owner_authorize(p_context jsonb, p_args jsonb)': '4d79bb7a8be26ddb3134eeea8bf3978c528bbb3ecf5c30732f2fb6922c5ea70e',
  'public.card_media_v1_owner_ref(p_context jsonb, p_args jsonb)': 'b211f1863327211d21fe6e2248f8ccb5c90eca8547adfc278bdb2e3371361983',
  'public.card_media_v1_platform_authorize(p_context jsonb, p_args jsonb)': '98f55177dd686fe541aa42026dc926f2ff1aba1072dd27af7b4c834414527d5c',
  'public.card_media_v1_platform_finalize(p_context jsonb, p_args jsonb, p_request jsonb)': '57d00455a3e8c6c66e4f92749bd2a9c92cbd8942b09f6368e5e0e2a4af8be320',
  'public.card_media_v1_platform_ref(p_context jsonb, p_args jsonb)': 'df651920d499cac9e668c740338ad20f9aa9d8f238c5c63a384df6751c8c1eda',
});
export const BUSINESS_CONFIG_TRIGGER = Object.freeze({
  name: 'card_business_config_version', enabled: 'O',
  definition: 'CREATE TRIGGER card_business_config_version BEFORE UPDATE OF scene_type, expire_at, ui_config ON card_app.merchants FOR EACH ROW EXECUTE FUNCTION card_app.business_v1_config_version()',
});

const signature = value => `${value.schema}.${value.name}(${value.arguments})`;
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const normalize = value => normalizeFoundationCatalog({ schemas: [], tables: [], sequences: [], defaultAcl: [], functions: [value] }).functions[0];
const sortedSignatures = rows => rows.map(signature).sort();
const hashes = value => createHash('sha256').update(value, 'utf8').digest('hex');
const isSharedMedia = value => value.schema === 'card_app' && /^(business_v1_|media_v1_)/.test(value.name)
  || value.schema === 'public' && value.name.startsWith('card_media_v1_');

function validateSharedMediaCatalog(rows) {
  const expected = [...BUSINESS_SHARED_HELPER_CONTRACT, ...BUSINESS_MEDIA_HELPER_CONTRACT, ...BUSINESS_MEDIA_RPC_CONTRACT];
  const actual = rows.filter(isSharedMedia), failures = [];
  const check = (condition, key) => { if (!condition) failures.push(key); };
  check(same(sortedSignatures(actual), sortedSignatures(expected)), 'business.sharedMedia.exactSignatures');
  for (const item of expected) {
    const key = signature(item), original = actual.find(value => signature(value) === key);
    if (!original) continue;
    const value = normalize(original);
    check(value.result === item.result && value.kind === 'f' && value.language === 'plpgsql' && !value.securityDefiner
      && !value.strict && value.parallel === 'u' && value.volatility === item.volatility
      && same(value.config, ['search_path=pg_catalog, pg_temp']), `${key}.security`);
    check(same(value.acl, [{ grantee: 'service_role', privilege: 'EXECUTE', grantable: false }]), `${key}.acl`);
    check(/BEGIN\s+PERFORM card_app\.assert_service_role\(\);/.test(original.definition), `${key}.guardFirst`);
    if (item.lock) check(/BEGIN\s+PERFORM card_app\.assert_service_role\(\);\s+PERFORM pg_catalog\.pg_advisory_xact_lock\(8042026113001::bigint\);/.test(original.definition), `${key}.lockFirst`);
    if (item.fresh) check(/pg_advisory_xact_lock\(8042026113001::bigint\);\s+p_context:=card_app\.identity_v1_fresh_context\(p_context\);/.test(original.definition), `${key}.freshAfterLock`);
    check(hashes(value.definition) === sharedMediaHashes[key], `${key}.definition`);
  }
  return failures;
}

export function validateBusinessLedger(rows) {
  if (!Array.isArray(rows)) return ['business.ledger.shape'];
  const failures = [];
  const projection = value => ({ version: value.version, name: value.name,
    schema_contract_version: value.schema_contract_version, application_table_count: value.application_table_count });
  if (!same(rows.map(projection), BUSINESS_MIGRATION_CONTRACT.map(projection))) failures.push('business.ledger.exactVersions');
  if (rows.some(row => typeof row.applied_at !== 'string' || !Number.isFinite(Date.parse(row.applied_at)))) failures.push('business.ledger.appliedAt');
  return failures;
}

export function validateBusinessCatalog(raw) {
  try {
    if (!raw || !['schemas', 'relations', 'tables', 'sequences', 'functions', 'defaultAcl', 'identityPublicFunctions', 'businessPublicFunctions', 'ledger']
      .every(key => Array.isArray(raw[key]))) return ['business.catalog.shape'];
    const failures = [], publicFunctions = raw.businessPublicFunctions, allFunctions = [...raw.functions, ...publicFunctions];
    if (!same(sortedSignatures(publicFunctions), sortedSignatures(BUSINESS_RPC_CONTRACT))) failures.push('business.public.exactSignatures');
    if (!same(raw.identityPublicFunctions, publicFunctions.filter(value => value.name.startsWith('card_identity_v1_')))) failures.push('business.identityInventory.consistent');
    failures.push(...validateBusinessLedger(raw.ledger));

    // Each domain verifies its own exact signatures, definition SHA, policy and
    // guard. Only a fully validated domain's declared helpers may be removed.
    const groups = [
      [CONTENT_HELPER_CONTRACT, validateContentCatalog({ contentFunctions: allFunctions.filter(value =>
        value.schema === 'card_app' && value.name.startsWith('content_v1_') || value.schema === 'public' && value.name.startsWith('card_content_v1_')) })],
      [CARD_HELPER_CONTRACT, validateCardCatalog({ functions: raw.functions, cardPublicFunctions: publicFunctions.filter(value => value.name.startsWith('card_cards_v1_')) })],
      [ENGAGEMENT_HELPER_CONTRACT, validateEngagementCatalog(allFunctions)],
      [[...BUSINESS_SHARED_HELPER_CONTRACT, ...BUSINESS_MEDIA_HELPER_CONTRACT], validateSharedMediaCatalog(allFunctions)],
    ];
    const validatedHelpers = new Set();
    for (const [expected, errors] of groups) {
      failures.push(...errors);
      if (errors.length === 0) expected.forEach(value => validatedHelpers.add(signature(value)));
    }
    const identity = structuredClone(raw);
    identity.functions = identity.functions.filter(value => !validatedHelpers.has(signature(value)));
    const merchant = identity.tables.find(value => value.schema === 'card_app' && value.name === 'merchants');
    const triggers = raw.tables.flatMap(table => table.triggers.map(trigger => ({ schema: table.schema, table: table.name, ...trigger })));
    if (!same(triggers, [{ schema: 'card_app', table: 'merchants', ...BUSINESS_CONFIG_TRIGGER }])) failures.push('business.triggers.exactDefinition');
    if (merchant) merchant.triggers = merchant.triggers.filter(value => !same(value, BUSINESS_CONFIG_TRIGGER));
    delete identity.businessPublicFunctions;
    delete identity.ledger;
    failures.push(...validateIdentityCatalog(identity).map(value => `identity.${value}`));
    return failures;
  } catch { return ['business.catalog.malformed']; }
}

const publicFunctionsSql = String.raw`SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
  'schema',n.nspname,'name',p.proname,'arguments',pg_catalog.pg_get_function_identity_arguments(p.oid),
  'result',pg_catalog.pg_get_function_result(p.oid),'kind',p.prokind,'securityDefiner',p.prosecdef,
  'config',p.proconfig,'language',l.lanname,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,
  'definition',pg_catalog.pg_get_functiondef(p.oid),
  'acl',COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'grantee',CASE WHEN x.grantee=p.proowner THEN '<owner>' WHEN x.grantee=0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
    'privilege',x.privilege_type,'grantable',x.is_grantable) ORDER BY x.grantee=p.proowner DESC,x.grantee,x.privilege_type)
    FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) x),'[]'::jsonb))
  ORDER BY p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid)),'[]'::jsonb)
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
JOIN pg_catalog.pg_language l ON l.oid=p.prolang
WHERE n.nspname='public' AND p.proname ~ '^card_'`;
const ledgerSql = `SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('version',version,'name',name,
  'applied_at',applied_at::text,'schema_contract_version',schema_contract_version,'application_table_count',application_table_count)
  ORDER BY version),'[]'::jsonb) FROM card_meta.schema_migrations`;
export const BUSINESS_CATALOG_SQL = `-- Complete read-only business catalog; no helper calls or business-row access.
WITH identity_catalog AS (
${IDENTITY_CATALOG_SQL.trim().replace(/;$/, '')}
)
SELECT catalog || pg_catalog.jsonb_build_object('businessPublicFunctions',(${publicFunctionsSql}),'ledger',(${ledgerSql})) AS catalog
FROM identity_catalog;
`;
