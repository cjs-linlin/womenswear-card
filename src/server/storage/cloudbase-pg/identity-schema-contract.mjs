import { createHash } from 'node:crypto';
import { FOUNDATION_CATALOG_SQL, FOUNDATION_COUNTS_SQL, FOUNDATION_LEDGER_SQL,
  normalizeFoundationCatalog, validateFoundationCatalog } from './schema-contract.mjs';

// Incremental contract: the foundation validator and migration remain frozen.
export const IDENTITY_VERSION = '20261130113000';
export const IDENTITY_NAME = 'card_identity';
export const IDENTITY_COUNTS_SQL = FOUNDATION_COUNTS_SQL;
export const IDENTITY_LEDGER_SQL = FOUNDATION_LEDGER_SQL;

const readArguments = 'p_context jsonb, p_args jsonb';
const writeArguments = `${readArguments}, p_request jsonb`;
const writes = new Set(['merchant_create','merchant_configure','merchant_set_enabled','invite_issue',
  'owner_session_create','invite_redeem','owner_session_revoke','owner_sessions_revoke',
  'platform_contact_save','admin_credentials_configure','admin_session_create','admin_session_revoke']);
export const IDENTITY_RPC_CONTRACT = Object.freeze([
  'merchant_get','merchant_list','merchant_create','merchant_configure','merchant_set_enabled','invite_issue',
  'owner_session_create','owner_session_get','invite_redeem','owner_session_revoke','owner_sessions_revoke',
  'platform_contact_get','platform_contact_save','admin_operations_get','admin_credentials_get',
  'admin_credentials_configure','admin_session_create','admin_session_get','admin_session_revoke',
].map(operation => Object.freeze({ schema: 'public', name: `card_identity_v1_${operation}`, operation,
  write: writes.has(operation), arguments: writes.has(operation) ? writeArguments : readArguments, result: 'jsonb' })));

// Signatures are declared independently of the migration text.
export const IDENTITY_HELPER_CONTRACT = Object.freeze([
  ['card_admin','raise_error','p_code text, p_message_key text','void'],
  ['card_app','raise_error','p_code text, p_message_key text','void'],
  ['card_app','shape','p_value jsonb, p_allowed text[], p_required text[]','void'],
  ['card_app','time','p_ms jsonb','timestamp with time zone'],
  ['card_app','ms','p_time timestamp with time zone','bigint'],
  ['card_app','valid','p_condition boolean','void'],
  ['card_app','trim','p_value text','text'],
  ['card_app','utf16_length','p_value text','integer'],
  ['card_app','context','p_context jsonb','timestamp with time zone'],
  ['card_app','fresh_context','p_context jsonb','jsonb',false,'v'],
  ['card_app','service','p_context jsonb','void'],
  ['card_app','admin','p_context jsonb','jsonb'],
  ['card_app','merchant_id','p_value jsonb','text'],
  ['card_app','ui','p_value jsonb','jsonb'],
  ['card_app','expiry','p_value jsonb','timestamp with time zone'],
  ['card_app','merchant','p_id text, p_now timestamp with time zone, p_require_enabled boolean','jsonb'],
  ['card_app','owner','p_context jsonb, p_required boolean','jsonb'],
  ['card_app','request','p_context jsonb, p_args jsonb, p_request jsonb, p_operation text','jsonb'],
  ['card_app','complete','p_context jsonb, p_args jsonb, p_request jsonb, p_operation text, p_result jsonb','jsonb',true],
  ['card_app','audit','p_action text, p_merchant_id text, p_now timestamp with time zone','void',true],
  ['card_app','platform_text','p_value jsonb, p_field text','text'],
  ['card_app','platform','','jsonb'],
  ['card_app','queue','p_mode text','jsonb'],
].map(([schema,name,args,result,write=false,volatility=write?'v':'s']) => Object.freeze({ schema,name: `identity_v1_${name}`,arguments: args,result,write,volatility })));

// SHA256 of normalized pg_get_functiondef, frozen from the accepted source.
// Whitespace and unquoted identifier casing are normalized by the unchanged
// foundation normalizer; literal bytes, SQL operators and bodies remain exact.
const definitionHashes = Object.freeze({
  "card_admin.identity_v1_raise_error(p_code text, p_message_key text)": "508014c91e2801acc6dcb1672e8b022a969ae1a4f2e043cba23d16a22c3ee3c8",
  "card_app.identity_v1_raise_error(p_code text, p_message_key text)": "c67bfb39646c0cb0d9b7b2c1463a267175aef8d52d5575f95a049f7eaf5f5af8",
  "card_app.identity_v1_shape(p_value jsonb, p_allowed text[], p_required text[])": "c31cc473f5deb16c5157a237b9e6a38feb7c2dd8d2f0c5b0e42e1d1e92337671",
  "card_app.identity_v1_time(p_ms jsonb)": "aa20ac77907f39583301e458de99888aec0cd268c429a167011c28a47de02a45",
  "card_app.identity_v1_ms(p_time timestamp with time zone)": "24269c6dcce58a413dbecb6de95095c0d55fc7de812e13ded1de54bc627a32db",
  "card_app.identity_v1_valid(p_condition boolean)": "ed4c7980509fef5e0aef208d92b567c88030902f1e19ebaaa42d9c6287178c95",
  "card_app.identity_v1_trim(p_value text)": "635482e397ebab07a46ce1d122570cfdcb12c7f1b0afdf6586914897ec34c4d5",
  "card_app.identity_v1_utf16_length(p_value text)": "4a1e400198c10baaa0841c1907720e6f197f3f6c578381691401558bcd3b6fa5",
  "card_app.identity_v1_context(p_context jsonb)": "4433039adc472e73100203d10b28206b70c1ccc85f3535b1df79606d4263e55d",
  "card_app.identity_v1_fresh_context(p_context jsonb)": "fd11da3fa9bbfaf8fa873d80bd95c5772e7bdcbd07762b33dbaf8714cd814f54",
  "card_app.identity_v1_service(p_context jsonb)": "71721d510f8820a509c7adb6f4545fceaf8556e675d4afc54879b8dfe965c83a",
  "card_app.identity_v1_admin(p_context jsonb)": "10180b7c2906dfa62e2705f1e537b4b28af41e4d04e14716658bbe69129285a3",
  "card_app.identity_v1_merchant_id(p_value jsonb)": "abb8bc5a265d4edaad9004f5ce117c63ab7c14676035a03b926c2d2b700fcd62",
  "card_app.identity_v1_ui(p_value jsonb)": "b691690f5bcc1d905902ff9ca9548a5ee92c64b42c59476575ee5d819db5ae63",
  "card_app.identity_v1_expiry(p_value jsonb)": "7e4e32f791db34ec7630be2b27ad76cf7b3ae6bdfb1eb2e4da216845bd8e1075",
  "card_app.identity_v1_merchant(p_id text, p_now timestamp with time zone, p_require_enabled boolean)": "922b5c5b8b02fd777db7ae7c7c08be69f70eca035e0e86ae3ecd2fd73d8883f1",
  "card_app.identity_v1_owner(p_context jsonb, p_required boolean)": "652fca6d4b7f596fa632df6b020be717331f6fd04c61d3401033303c677f71eb",
  "card_app.identity_v1_request(p_context jsonb, p_args jsonb, p_request jsonb, p_operation text)": "69342f37e836e11f52a5f7abe7512a10ff0cfcaad3fa65d2293579e2ed652198",
  "card_app.identity_v1_complete(p_context jsonb, p_args jsonb, p_request jsonb, p_operation text, p_result jsonb)": "18b8fb1604cb148214ada3129e53d238bf7e27b062a95cd51a65c78cc3972a5f",
  "card_app.identity_v1_audit(p_action text, p_merchant_id text, p_now timestamp with time zone)": "8000477782df05bbd4e9070035b5c3261029de88b971127617a9a3e5393c5ce7",
  "card_app.identity_v1_platform_text(p_value jsonb, p_field text)": "30107762ad3533b171d75dd7ee40067495056352f1d024a8b2dd9cce32646ffa",
  "card_app.identity_v1_platform()": "3df491bff8d1a86ad14af3f942be7219f1e033896ffddc683773af578733a518",
  "card_app.identity_v1_queue(p_mode text)": "5ad46e386dca89afae912689df67c0bc823d0938ff01c7de2bcef7572e788936",
  "public.card_identity_v1_merchant_get(p_context jsonb, p_args jsonb)": "138346f0ec6f1c7654b3d253aaef2fb490575334a8c0ba5c6f1a52c72aee879b",
  "public.card_identity_v1_merchant_list(p_context jsonb, p_args jsonb)": "53cb00d8cc03f830476f16e55c397203be47a998b7114bfeffddd2720046e8d5",
  "public.card_identity_v1_merchant_create(p_context jsonb, p_args jsonb, p_request jsonb)": "26a41ba2e11b1ecc0ccdcdca51d87541857e17da342e85901537fd98c147151b",
  "public.card_identity_v1_merchant_configure(p_context jsonb, p_args jsonb, p_request jsonb)": "25d26af68a07f25c7cbb9cf070630ed335e25bda7fe98972275b912336e4f22c",
  "public.card_identity_v1_merchant_set_enabled(p_context jsonb, p_args jsonb, p_request jsonb)": "a2c65d9b68ea7ab36835992905b5b853ab1ed8f55b9f20fe9bd194c749ebcc4a",
  "public.card_identity_v1_invite_issue(p_context jsonb, p_args jsonb, p_request jsonb)": "6cf1551481fe2f1d4bc766717455911e2293fac7fb857fe77689201f93b1308f",
  "public.card_identity_v1_owner_session_create(p_context jsonb, p_args jsonb, p_request jsonb)": "1ff6b0f18e476b4026505818f4c76d5e15fe3f3c3b8bc2b51e3a364c51331a7d",
  "public.card_identity_v1_owner_session_get(p_context jsonb, p_args jsonb)": "abd599a79991096b0b7b9b0242fae313e925738ed942eaa47db721f2cf80381d",
  "public.card_identity_v1_invite_redeem(p_context jsonb, p_args jsonb, p_request jsonb)": "2ae6e21d606860f524a7dbf6e48600875db438f4a8371386156257f87a05cb71",
  "public.card_identity_v1_owner_session_revoke(p_context jsonb, p_args jsonb, p_request jsonb)": "7f7ebf39f9111892baaabe7c1ef3844b0fcfffd64c7d723f33b23ccd5dfd7218",
  "public.card_identity_v1_owner_sessions_revoke(p_context jsonb, p_args jsonb, p_request jsonb)": "c1a573640d9d9301cbe8cf5e882c0d05e47f9823945680faa91c84f3c29da179",
  "public.card_identity_v1_platform_contact_get(p_context jsonb, p_args jsonb)": "eb896174855a15b12401ef178b0c90e963b734f20e1291f2338c580dc874ca17",
  "public.card_identity_v1_platform_contact_save(p_context jsonb, p_args jsonb, p_request jsonb)": "183c5361eacfaf23d64292f9f47aaf678a033f2447ae7ab2feed869b8d66d8e2",
  "public.card_identity_v1_admin_operations_get(p_context jsonb, p_args jsonb)": "406f554df9420004ed8bd3ec0e677066ca9e914134b73daec46e11a45a2dac5f",
  "public.card_identity_v1_admin_credentials_get(p_context jsonb, p_args jsonb)": "014439d9115b91a60d354b63e49ba29aa379de0cec800d8e56da70e3cb3dc20a",
  "public.card_identity_v1_admin_credentials_configure(p_context jsonb, p_args jsonb, p_request jsonb)": "c6d1b6673521fba84aab69fa48f58340000144e61c058e790b342107277803d3",
  "public.card_identity_v1_admin_session_create(p_context jsonb, p_args jsonb, p_request jsonb)": "18f53ae45a6c7f3612014165849b90c9d821ceef5b4f546264f77e7860169781",
  "public.card_identity_v1_admin_session_get(p_context jsonb, p_args jsonb)": "1b4bff51b01387829a3682fcdefd80d246f514e248a4958d040a1ac3adb60d79",
  "public.card_identity_v1_admin_session_revoke(p_context jsonb, p_args jsonb, p_request jsonb)": "716b4d61967c4768ad4bd9fa7a32787c08a8b5e9a913b916f7bbcc98d7a3db3b"
});
const foundationDefinitionHashes = Object.freeze({
  "card_app.assert_service_role()": "ebf2c830896193ece5bb8b7d8afdf452a3cea757c511080218abca4c6fb598e8",
  "card_app.raise_business_error(p_code text, p_message_key text)": "691f24784eb8528704c9545d8edd312855df5e3d20365c778f504fd1e17d262f"
});
const signature = f => `${f.schema}.${f.name}(${f.arguments})`;
const sorted = values => [...values].sort();
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value==='object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key,canonical(value[key])])) : value;
const same = (a,b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const normalizeFunction = f => normalizeFoundationCatalog({schemas:[],tables:[],sequences:[],defaultAcl:[],functions:[f]}).functions[0];
const hash = text => createHash('sha256').update(text,'utf8').digest('hex');

export function validateIdentityCatalog(raw) {
  if (!raw || !Array.isArray(raw.functions) || !Array.isArray(raw.identityPublicFunctions)) return ['identity.catalog.shape'];
  const failures = [];
  const expect = (value,where) => { if (!value) failures.push(where); };
  const expectedHelpers = new Set(IDENTITY_HELPER_CONTRACT.map(signature));
  const actualHelpers = raw.functions.filter(f => expectedHelpers.has(signature(f)));
  expect(same(sorted(actualHelpers.map(signature)), sorted(expectedHelpers)), 'identity.helpers.exactSignatures');
  expect(same(sorted(raw.identityPublicFunctions.map(signature)),sorted(IDENTITY_RPC_CONTRACT.map(signature))), 'identity.public.exactSignatures');
  for (const expected of [...IDENTITY_HELPER_CONTRACT,...IDENTITY_RPC_CONTRACT]) {
    const key = signature(expected);
    const candidates = expected.schema === 'public' ? raw.identityPublicFunctions : actualHelpers;
    const found = candidates.find(f => signature(f) === key);
    if (!found) continue;
    const f = normalizeFunction(found);
    expect(f.result===expected.result && f.kind==='f' && f.language==='plpgsql' && !f.securityDefiner && !f.strict
      && f.parallel==='u' && f.volatility===(expected.volatility??(expected.write?'v':'s'))
      && same(f.config,['search_path=pg_catalog, pg_temp']), `${key}.security`);
    expect(same(f.acl,[{grantee:'service_role',privilege:'EXECUTE',grantable:false}]),`${key}.acl`);
    expect(/BEGIN\s+PERFORM card_app\.assert_service_role\(\);/.test(found.definition),`${key}.guardFirst`);
    if (expected.write) expect(/BEGIN\s+PERFORM card_app\.assert_service_role\(\);\s+PERFORM pg_catalog\.pg_advisory_xact_lock\(8042026113001::bigint\);/.test(found.definition),`${key}.lockFirst`);
    if (expected.schema==='public' && expected.write) expect(/pg_advisory_xact_lock\(8042026113001::bigint\);\s+p_context:=card_app\.identity_v1_fresh_context\(p_context\);/.test(found.definition),`${key}.freshAfterLock`);
    expect(hash(f.definition)===definitionHashes[key],`${key}.definition`);
  }
  // Only the exact declared new helper signatures are removed. Unknown objects,
  // overloads, table drift and all original helper checks still reach the strict
  // existing validator; its two-function assertion is never relaxed.
  const foundation = structuredClone(raw);
  delete foundation.identityPublicFunctions;
  foundation.functions = foundation.functions.filter(f => !expectedHelpers.has(signature(f)));
  for (const f of foundation.functions) {
    if (Object.hasOwn(foundationDefinitionHashes,signature(f))) {
      expect(hash(normalizeFunction(f).definition)===foundationDefinitionHashes[signature(f)],`${signature(f)}.foundationDefinition`);
    }
  }
  failures.push(...validateFoundationCatalog(foundation).map(f => `foundation.${f}`));
  return failures;
}

const publicFunctionsSql = String.raw`SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
  'schema',n.nspname,'name',p.proname,'arguments',pg_catalog.pg_get_function_identity_arguments(p.oid),
  'result',pg_catalog.pg_get_function_result(p.oid),'kind',p.prokind,'securityDefiner',p.prosecdef,
  'config',p.proconfig,'language',l.lanname,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,
  'definition',pg_catalog.pg_get_functiondef(p.oid),
  'acl',COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'grantee',CASE WHEN x.grantee=p.proowner THEN '<owner>' WHEN x.grantee=0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
    'privilege',x.privilege_type,'grantable',x.is_grantable)
    ORDER BY x.grantee=p.proowner DESC,x.grantee,x.privilege_type)
    FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) x),'[]'::jsonb))
  ORDER BY p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid)),'[]'::jsonb)
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
JOIN pg_catalog.pg_language l ON l.oid=p.prolang
WHERE n.nspname='public' AND p.proname ~ '^card_identity_v1_'`;

export const IDENTITY_CATALOG_SQL = `-- Incremental identity catalog; SELECT only, no row reads or mutations.\nWITH foundation_catalog AS (\n${FOUNDATION_CATALOG_SQL.trim().replace(/;$/,'')}\n)\nSELECT catalog || pg_catalog.jsonb_build_object('identityPublicFunctions',(${publicFunctionsSql})) AS catalog\nFROM foundation_catalog;\n`;
