import { createHash } from 'node:crypto';
import { normalizeFoundationCatalog } from './schema-contract.mjs';

export const CONTENT_VERSION = '20261130121000';
export const CONTENT_NAME = 'card_content';
const contracts = [
  {
    "schema": "card_app",
    "name": "content_v1_valid",
    "arguments": "p_condition boolean",
    "result": "void",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_shape",
    "arguments": "p_value jsonb, p_keys text[], p_optional text[]",
    "result": "void",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_text",
    "arguments": "p_value jsonb, p_max integer, p_required boolean",
    "result": "text",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_ids",
    "arguments": "p_value jsonb, p_max integer, p_required boolean",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_owner",
    "arguments": "p_context jsonb, p_merchant_id text",
    "result": "text",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_ui",
    "arguments": "p_scene text, p_raw jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_assets",
    "arguments": "p_merchant_id text, p_ids jsonb, p_kind text",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_profile",
    "arguments": "p_merchant_id text",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_contact",
    "arguments": "p_merchant_id text",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_questionnaire",
    "arguments": "p_merchant_id text",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_terms",
    "arguments": "p_merchant_id text, p_type text",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_product",
    "arguments": "p_merchant_id text, p_product_id text",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_filter",
    "arguments": "p_filter jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_products",
    "arguments": "p_merchant_id text, p_filter jsonb, p_page integer, p_limit integer",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_product_ids",
    "arguments": "p_merchant_id text, p_filter jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_selected_products",
    "arguments": "p_merchant_id text, p_category_id text, p_product_ids jsonb, p_limit integer",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_category_counts",
    "arguments": "p_merchant_id text",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_uncategorized_count",
    "arguments": "p_merchant_id text",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_source",
    "arguments": "p_merchant_id text, p_selection jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_profile_input",
    "arguments": "p_value jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_contact_input",
    "arguments": "p_value jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_questionnaire_input",
    "arguments": "p_value jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "content_v1_product_input",
    "arguments": "p_value jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_content_v1_company_get",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_content_v1_company_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "result": "jsonb",
    "write": true,
    "volatility": "v"
  },
  {
    "schema": "public",
    "name": "card_content_v1_profile_get",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_content_v1_profile_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "result": "jsonb",
    "write": true,
    "volatility": "v"
  },
  {
    "schema": "public",
    "name": "card_content_v1_contact_get",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_content_v1_contact_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "result": "jsonb",
    "write": true,
    "volatility": "v"
  },
  {
    "schema": "public",
    "name": "card_content_v1_questionnaire_get",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_content_v1_questionnaire_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "result": "jsonb",
    "write": true,
    "volatility": "v"
  },
  {
    "schema": "public",
    "name": "card_content_v1_terms_list",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_content_v1_term_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "result": "jsonb",
    "write": true,
    "volatility": "v"
  },
  {
    "schema": "public",
    "name": "card_content_v1_term_delete",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "result": "jsonb",
    "write": true,
    "volatility": "v"
  },
  {
    "schema": "public",
    "name": "card_content_v1_products_list",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_content_v1_product_get",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_content_v1_product_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "result": "jsonb",
    "write": true,
    "volatility": "v"
  },
  {
    "schema": "public",
    "name": "card_content_v1_product_archive",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "result": "jsonb",
    "write": true,
    "volatility": "v"
  },
  {
    "schema": "public",
    "name": "card_content_v1_product_ids",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_content_v1_selected_products",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_content_v1_category_counts",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_content_v1_uncategorized_count",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  }
];
export const CONTENT_RPC_CONTRACT = Object.freeze(contracts.filter(entry => entry.schema === 'public').map(Object.freeze));
export const CONTENT_HELPER_CONTRACT = Object.freeze(contracts.filter(entry => entry.schema === 'card_app').map(Object.freeze));

// Captured from actual PostgreSQL pg_get_functiondef after executing the exact
// migration; the original foundation/identity catalog validators remain frozen.
const hashes = Object.freeze({
  "card_app.content_v1_assets(p_merchant_id text, p_ids jsonb, p_kind text)": "7bad535a39f2056395e40e096e15381bde4900f6d079361c21ca7764d0faa31d",
  "card_app.content_v1_category_counts(p_merchant_id text)": "6817f5e61cccffb05c562a7459855605c3d81db2e662f80034615cac5c77df9d",
  "card_app.content_v1_contact(p_merchant_id text)": "fcfeb213f8c987ea7471377568942915398df859fd7306ada9669c0dea46e351",
  "card_app.content_v1_contact_input(p_value jsonb)": "55a7c07b2955846f846f1db0cf2e376bfb8e361384329a9008fb233ba43d69a3",
  "card_app.content_v1_filter(p_filter jsonb)": "281ef8957d198b3289edde905e2eb998b2c8c4efe1b5d2cc82392b8b88b7e500",
  "card_app.content_v1_ids(p_value jsonb, p_max integer, p_required boolean)": "0b6fef6ff73ab2957f30562a0f7899a6953f23e52b32e935a70feada6f2f3b10",
  "card_app.content_v1_owner(p_context jsonb, p_merchant_id text)": "f7ae78bf1f9f2300efa76b642ae6316ce9104709d270d184aeee3bb93620c2e7",
  "card_app.content_v1_product(p_merchant_id text, p_product_id text)": "8d1e1b0efa20ac23fbdd4946e9ba2d9a95da7130feb355615919c7f479bd0e9a",
  "card_app.content_v1_product_ids(p_merchant_id text, p_filter jsonb)": "955221be01a28b9883961670cef3bbd2c3fefc5531566bb552b602be2266e8e7",
  "card_app.content_v1_product_input(p_value jsonb)": "64cf511160d87d5ba0580d989c5392c51e7638055289cc6d81dd3b0d4d91ac1d",
  "card_app.content_v1_products(p_merchant_id text, p_filter jsonb, p_page integer, p_limit integer)": "204094161ebc080834f03b1cd17a3d6053a4efd679176dc115770b10e66a9be8",
  "card_app.content_v1_profile(p_merchant_id text)": "8d50b53732364f299139d61c27f3da20e8d70656012f4bf082a299e1930e21b0",
  "card_app.content_v1_profile_input(p_value jsonb)": "7b4585b4c212fc4d7881e96cf51771e46a295559a344a6ac775f9e03747fac39",
  "card_app.content_v1_questionnaire(p_merchant_id text)": "db73790ed108d534b2dcc0394d07841292e8227972fd25aed9f1313e58efb3b6",
  "card_app.content_v1_questionnaire_input(p_value jsonb)": "1d6b0fd8c3dc96ad57b476addec9952407ecc1e3ac6263b1fe3b1f990b16bbc2",
  "card_app.content_v1_selected_products(p_merchant_id text, p_category_id text, p_product_ids jsonb, p_limit integer)": "8e1ee45e5ea527bdf03528836eee10df2883d47cd442638583a247c05d926c56",
  "card_app.content_v1_shape(p_value jsonb, p_keys text[], p_optional text[])": "064b6a97ddbc970b68ddc05a848968c3e817751bbd180108c6fa03bca7cab876",
  "card_app.content_v1_source(p_merchant_id text, p_selection jsonb)": "c238eb0d1a5912829f62a894ce44fb35e24a2cbe28fb9d3a4964b51d5c9db749",
  "card_app.content_v1_terms(p_merchant_id text, p_type text)": "7391875d26a6ce79a78c7332947493f2fbbb4244158568331810167555366a15",
  "card_app.content_v1_text(p_value jsonb, p_max integer, p_required boolean)": "a9df75915a59905b30636a33b0a898c1aa75dd95fa79f9cff3305fb6fcd30130",
  "card_app.content_v1_ui(p_scene text, p_raw jsonb)": "396f34c13f81a02e4cf011dcade3cb235d243a5df49da01f3cec665f5f6a5f44",
  "card_app.content_v1_uncategorized_count(p_merchant_id text)": "82eaadb501a2ccf4313fc95ba73abf90ec66e855db062bb5b91a19274980d783",
  "card_app.content_v1_valid(p_condition boolean)": "0a32dc2a2bf9dcc152b80faf35baca2f2549cee57154d8132b1a22eadff14430",
  "public.card_content_v1_category_counts(p_context jsonb, p_args jsonb)": "ce9a7bb3eb95ac425b23faf119c47eb4968f6f40f28eccda8b132620de6bb53b",
  "public.card_content_v1_company_get(p_context jsonb, p_args jsonb)": "b8a64337741812f2b15e48f2024475d82c68706b7f26d391ccd048b876380b7c",
  "public.card_content_v1_company_save(p_context jsonb, p_args jsonb, p_request jsonb)": "f276ca222defef0c226b7ea04b88924e2d88abc6d1d5def24ae46df1a3390d78",
  "public.card_content_v1_contact_get(p_context jsonb, p_args jsonb)": "40b1e057448692b7967f3671a97466c88b5f94c335c6e856cc486a12f1ba3a92",
  "public.card_content_v1_contact_save(p_context jsonb, p_args jsonb, p_request jsonb)": "75d5322aae872b8237f86fb2ae97aa320968ac722f1e624e953bbd3a3b1bdb0c",
  "public.card_content_v1_product_archive(p_context jsonb, p_args jsonb, p_request jsonb)": "04e1e9a9ba5c1965745baf78db399bb535e7823d9eef07a5a445563fe277aecd",
  "public.card_content_v1_product_get(p_context jsonb, p_args jsonb)": "fa2c24ae67cbb5a3d07494574cccdd47083e69ad7cd67479baaf231f92f892eb",
  "public.card_content_v1_product_ids(p_context jsonb, p_args jsonb)": "0105308c01fc796cf159871694ac9845b3db97516648b4facb2b394e3ddd9dc9",
  "public.card_content_v1_product_save(p_context jsonb, p_args jsonb, p_request jsonb)": "a6f6adb6274c06817eb67817b11209475647c8266157c306ffa2d60eaac086f3",
  "public.card_content_v1_products_list(p_context jsonb, p_args jsonb)": "5f1b935c7e3796b56c4f98652fca1f117eaed000e30b8da88fc13a2d4641b813",
  "public.card_content_v1_profile_get(p_context jsonb, p_args jsonb)": "246e403c42bbc2bf87b4b223d09a5ce637f61077f72f54932fe1fe91afb56fe5",
  "public.card_content_v1_profile_save(p_context jsonb, p_args jsonb, p_request jsonb)": "6b715fadfa7351a5b75ba9612738d09982cd4cac3cf95e48a22e34c3b7670d39",
  "public.card_content_v1_questionnaire_get(p_context jsonb, p_args jsonb)": "cf5ebf7d98e4fc94541eaee8084bfc29c03ef5b472a0dfa8379bda02d805e3d7",
  "public.card_content_v1_questionnaire_save(p_context jsonb, p_args jsonb, p_request jsonb)": "fa30e26ec9e01e44115c3e9f889c17c282dbfa33b5628336ce4479ca815b2428",
  "public.card_content_v1_selected_products(p_context jsonb, p_args jsonb)": "bffc2708e28e9be94e3efaa8388d4b11848a2f107ec8d2c28cf01a0a2dec5287",
  "public.card_content_v1_term_delete(p_context jsonb, p_args jsonb, p_request jsonb)": "bfd87ffad73555f23899daabe242d99304e27cf6cce32227457d48f1ddea6782",
  "public.card_content_v1_term_save(p_context jsonb, p_args jsonb, p_request jsonb)": "d3c598429ef996e62650e67b5078962cfdf6ce829f57fdf9f7f44c2c666daf9b",
  "public.card_content_v1_terms_list(p_context jsonb, p_args jsonb)": "022595ac94955699acf72c20cef6e843556fb15d16dc5c3c7ce5cadeebc3199b",
  "public.card_content_v1_uncategorized_count(p_context jsonb, p_args jsonb)": "ba2442b2c8a78261078d1122d0b65d8abac0ae29c4108469302c6eeaebb4fdac"
});
const signature = value => `${value.schema}.${value.name}(${value.arguments})`;
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const normalized = value => normalizeFoundationCatalog({ schemas: [], tables: [], sequences: [], defaultAcl: [], functions: [value] }).functions[0];

export function validateContentCatalog(raw) {
  const values = Array.isArray(raw) ? raw : raw?.contentFunctions
    ?? [...(raw?.functions ?? []), ...(raw?.contentPublicFunctions ?? [])].filter(value =>
      value.schema === 'card_app' && value.name.startsWith('content_v1_') || value.schema === 'public' && value.name.startsWith('card_content_v1_'));
  if (!Array.isArray(values)) return ['content.catalog.shape'];
  const failures = [];
  const check = (condition, name) => { if (!condition) failures.push(name); };
  check(same(values.map(signature).sort(), contracts.map(signature).sort()), 'content.functions.exactSignatures');
  for (const expected of contracts) {
    const key = signature(expected), actual = values.find(value => signature(value) === key);
    if (!actual) continue;
    const value = normalized(actual);
    check(value.result === expected.result && value.kind === 'f' && value.language === 'plpgsql' && !value.securityDefiner
      && !value.strict && value.parallel === 'u' && value.volatility === expected.volatility
      && same(value.config, ['search_path=pg_catalog, pg_temp']), `${key}.security`);
    check(same(value.acl, [{ grantee: 'service_role', privilege: 'EXECUTE', grantable: false }]), `${key}.acl`);
    check(/BEGIN\s+PERFORM card_app\.assert_service_role\(\);/.test(actual.definition), `${key}.guardFirst`);
    if (expected.write) check(/assert_service_role\(\);\s+PERFORM pg_catalog\.pg_advisory_xact_lock\(8042026113001::bigint\);\s+p_context:=card_app\.identity_v1_fresh_context\(p_context\);/.test(actual.definition), `${key}.freshAfterLock`);
    check(createHash('sha256').update(value.definition, 'utf8').digest('hex') === hashes[key], `${key}.definition`);
  }
  return failures;
}

// Function-only incremental query. The root catalog composes it with all old
// table/constraint/index/RLS/ACL/ledger assertions instead of replacing them.
export const CONTENT_CATALOG_SQL = `SELECT pg_catalog.jsonb_build_object('contentFunctions',COALESCE(pg_catalog.jsonb_agg(value),'[]'::jsonb)) AS catalog FROM (SELECT jsonb_build_object('schema',n.nspname,'name',p.proname,'arguments',pg_get_function_identity_arguments(p.oid),
 'result',pg_get_function_result(p.oid),'kind',p.prokind,'securityDefiner',p.prosecdef,'config',p.proconfig,'language',l.lanname,
 'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'definition',pg_get_functiondef(p.oid),
 'acl',COALESCE((SELECT jsonb_agg(jsonb_build_object('grantee',CASE WHEN x.grantee=p.proowner THEN '<owner>' WHEN x.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END,'privilege',x.privilege_type,'grantable',x.is_grantable) ORDER BY x.grantee=p.proowner DESC,x.grantee,x.privilege_type) FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) x),'[]'::jsonb)) AS value
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
 WHERE (n.nspname='card_app' AND p.proname ~ '^content_v1_') OR (n.nspname='public' AND p.proname ~ '^card_content_v1_') ORDER BY n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)) content_functions;`;
