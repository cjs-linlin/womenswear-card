import { createHash } from 'node:crypto';
import { normalizeFoundationCatalog } from './schema-contract.mjs';
import { canonicalJson } from '../domain/cards.mjs';

export const MEDIA_RUNTIME_VERSION = '20261201091000';
export const MEDIA_RUNTIME_NAME = 'card_media_runtime';
export const MEDIA_RUNTIME_FUNCTION_CONTRACT = Object.freeze([
  {
    "schema": "card_app",
    "name": "media_v2_check",
    "arguments": "p_condition boolean",
    "result": "void",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "card_app",
    "name": "media_v2_fail",
    "arguments": "p_code text",
    "result": "void",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "card_app",
    "name": "media_v2_handle",
    "arguments": "p_args jsonb",
    "result": "void",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "card_app",
    "name": "media_v2_hash",
    "arguments": "p_value jsonb",
    "result": "text",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "card_app",
    "name": "media_v2_inspect",
    "arguments": "p_context jsonb, p_selector jsonb",
    "result": "jsonb",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "card_app",
    "name": "media_v2_json",
    "arguments": "p_value jsonb",
    "result": "text",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "card_app",
    "name": "media_v2_principal",
    "arguments": "p_context jsonb, p_manifest jsonb, p_service boolean",
    "result": "text",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "card_app",
    "name": "media_v2_referenced",
    "arguments": "p_objects jsonb, p_media_id text",
    "result": "boolean",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "card_app",
    "name": "media_v2_refs",
    "arguments": "p_objects jsonb",
    "result": "void",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "card_app",
    "name": "media_v2_result",
    "arguments": "p_row jsonb",
    "result": "jsonb",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "card_app",
    "name": "media_v2_scan_state",
    "arguments": "p_value jsonb",
    "result": "void",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "card_app",
    "name": "media_v2_shape",
    "arguments": "p_value jsonb, p_allowed text[], p_required text[]",
    "result": "void",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "public",
    "name": "card_media_v2_commit",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "volatility": "v",
    "write": true
  },
  {
    "schema": "public",
    "name": "card_media_v2_gc_claim",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "volatility": "v",
    "write": true
  },
  {
    "schema": "public",
    "name": "card_media_v2_gc_finish",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "volatility": "v",
    "write": true
  },
  {
    "schema": "public",
    "name": "card_media_v2_gc_page",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "public",
    "name": "card_media_v2_reconcile",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "volatility": "s",
    "write": false
  },
  {
    "schema": "public",
    "name": "card_media_v2_stage",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "volatility": "v",
    "write": true
  }
].map(Object.freeze));
export const MEDIA_RUNTIME_DEFINITION_HASHES = Object.freeze({
  "card_app.media_v2_check(p_condition boolean)": "b8d36e083e5741193c6a048df504ca49e8d21e54b77f5497c1b97081976a70f6",
  "card_app.media_v2_fail(p_code text)": "e0bd24ba6a4b87d0b88ed960ad8daec05edde89c35afec60190cb4a6824e1542",
  "card_app.media_v2_handle(p_args jsonb)": "1a2ecf33f32940ed7634b8a5832ef059354a62dd6690c6bd6d2a9afe6e31b15a",
  "card_app.media_v2_hash(p_value jsonb)": "b8fc4766bd9904a433afca40a92423b72f51abacc016ec8def452d978f5790fa",
  "card_app.media_v2_inspect(p_context jsonb, p_selector jsonb)": "545754e12e0e112844b3d3e7a1c447b95d071a2187f35e35ba3484910660bc10",
  "card_app.media_v2_json(p_value jsonb)": "677c2a61b2e21aa0d41edb69295f4a9489c5a0a4f2e3ba28d873efa02c3b8a2b",
  "card_app.media_v2_principal(p_context jsonb, p_manifest jsonb, p_service boolean)": "32ea0717c62437ba31738807106a02f91f21ffdf91226cd598eadf08039b0632",
  "card_app.media_v2_referenced(p_objects jsonb, p_media_id text)": "f20df2d3209e7d6d3a0ce4c535b9f6c8e0528edc518a4c62a9b2838b97210b50",
  "card_app.media_v2_refs(p_objects jsonb)": "401032d04f6ddbc69c20c0062613a3cb51438292dcb760ceb0027b25b590c16a",
  "card_app.media_v2_result(p_row jsonb)": "62651cc4bb5fdd4fdaecfecec010dbc5362ea047152618d64d5331d64149157d",
  "card_app.media_v2_scan_state(p_value jsonb)": "da4f85fe7cec335b5d3ca3873a9c19773108bcca4e85bf54ffdc763080dab7c4",
  "card_app.media_v2_shape(p_value jsonb, p_allowed text[], p_required text[])": "32b6c1df2b2cff0f99a3c8d549cbec91d26be149bc6634c03fdcdf37ac2f3365",
  "public.card_media_v2_commit(p_context jsonb, p_args jsonb)": "af52f6c5db281ddc06055be1ed8552fd1886bb208918b992c4701aa42615e895",
  "public.card_media_v2_gc_claim(p_context jsonb, p_args jsonb)": "87cef7bce3e9e60f5bcf763b59dc39b35984a3988bacdfe5cbd66a079d9d1bd2",
  "public.card_media_v2_gc_finish(p_context jsonb, p_args jsonb)": "3db918d612d8d3c6b99034b5f84b38936a2e334f508d25a4a229d5b7d0b55014",
  "public.card_media_v2_gc_page(p_context jsonb, p_args jsonb)": "fe7d436370c3f020543f1551ca10e1c259dea6b5c08699ea936bfd1c24c90890",
  "public.card_media_v2_reconcile(p_context jsonb, p_args jsonb)": "0a48b4be863aef2cce758c92203a39ce379619aa53fbd809c5d0a00ce6d68fec",
  "public.card_media_v2_stage(p_context jsonb, p_args jsonb)": "f2c12198a4b20db5098eb86033bb53b726c1ce5dc9dc2bac96d2a62e9fcaa0ae"
});

const signature = f => f.schema+'.'+f.name+'('+f.arguments+')';
const same = (a,b) => canonicalJson(a) === canonicalJson(b);
export function validateMediaRuntimeCatalog(input) {
  try {
    const functions = Array.isArray(input) ? input : input?.functions;
    if (!Array.isArray(functions)) return ['mediaRuntime.catalog.shape'];
    const actual = functions.filter(f => f.schema === 'card_app' && f.name.startsWith('media_v2_') || f.schema === 'public' && f.name.startsWith('card_media_v2_'));
    const failures = [], check = (condition,key) => { if (!condition) failures.push(key); };
    check(same(actual.map(signature).sort(),MEDIA_RUNTIME_FUNCTION_CONTRACT.map(signature).sort()),'mediaRuntime.functions.exactSignatures');
    for (const expected of MEDIA_RUNTIME_FUNCTION_CONTRACT) {
      const key=signature(expected), row=actual.find(f => signature(f)===key);
      if (!row) continue;
      const value=normalizeFoundationCatalog({schemas:[],tables:[],sequences:[],functions:[row],defaultAcl:[]}).functions[0];
      check(value.result===expected.result && value.kind==='f' && value.language==='plpgsql' && !value.securityDefiner && !value.strict
        && value.parallel==='u' && value.volatility===expected.volatility && same(value.config,['search_path=pg_catalog, pg_temp']),key+'.security');
      check(same(value.acl,[{grantee:'service_role',privilege:'EXECUTE',grantable:false}]),key+'.acl');
      check(/BEGIN\s+PERFORM card_app\.assert_service_role\(\);/.test(row.definition),key+'.guardFirst');
      if (expected.write) {
        check(/BEGIN\s+PERFORM card_app\.assert_service_role\(\);\s+PERFORM pg_catalog\.pg_advisory_xact_lock\(8042026113001::bigint\);/.test(row.definition),key+'.lockFirst');
        check(/pg_advisory_xact_lock\(8042026113001::bigint\);\s+p_context:=card_app\.identity_v1_fresh_context\(p_context\);/.test(row.definition),key+'.freshAfterLock');
      }
      check(createHash('sha256').update(value.definition).digest('hex')===MEDIA_RUNTIME_DEFINITION_HASHES[key],key+'.definition');
    }
    return failures;
  } catch { return ['mediaRuntime.catalog.malformed']; }
}
export const MEDIA_RUNTIME_CATALOG_SQL = String.raw`SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
  'schema',n.nspname,'name',p.proname,'arguments',pg_catalog.pg_get_function_identity_arguments(p.oid),
  'result',pg_catalog.pg_get_function_result(p.oid),'kind',p.prokind,'securityDefiner',p.prosecdef,
  'config',p.proconfig,'language',l.lanname,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,
  'definition',pg_catalog.pg_get_functiondef(p.oid),
  'acl',COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'grantee',CASE WHEN x.grantee=p.proowner THEN '<owner>' WHEN x.grantee=0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
    'privilege',x.privilege_type,'grantable',x.is_grantable) ORDER BY x.grantee=p.proowner DESC,x.grantee,x.privilege_type)
    FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) x),'[]'::jsonb))
  ORDER BY n.nspname,p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid)),'[]'::jsonb) AS functions
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
JOIN pg_catalog.pg_language l ON l.oid=p.prolang
WHERE n.nspname='card_app' AND p.proname ~ '^media_v2_' OR n.nspname='public' AND p.proname ~ '^card_media_v2_';`;
