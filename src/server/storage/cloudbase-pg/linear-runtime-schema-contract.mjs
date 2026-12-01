import {createHash} from 'node:crypto';
import {canonicalJson} from '../domain/cards.mjs';
import {normalizeFoundationCatalog} from './schema-contract.mjs';
import {RUNTIME_PROJECTION_FUNCTION_NAMES,RUNTIME_PROJECTION_DEFINITION_HASHES} from './projection-runtime-schema-contract.mjs';
import {RUNTIME_READ_BUDGET_FUNCTION_NAMES,RUNTIME_READ_BUDGET_DEFINITION_HASHES} from './read-budget-runtime-schema-contract.mjs';
import {RUNTIME_COMMIT_FUNCTION_NAMES,RUNTIME_COMMIT_DEFINITION_HASHES} from './commit-runtime-schema-contract.mjs';

export const RUNTIME_LINEAR_VERSION='20261201120000';
export const RUNTIME_LINEAR_NAME='card_runtime_linear';
export const RUNTIME_PROBE_MIGRATIONS=Object.freeze([
  Object.freeze({version:'20261201100000',name:'card_rpc_timeout_probe',schema_contract_version:1,application_table_count:21,file:'20261201100000_card_rpc_timeout_probe.sql'}),
  Object.freeze({version:'20261201100100',name:'card_rpc_timeout_probe_cleanup',schema_contract_version:1,application_table_count:21,file:'20261201100100_card_rpc_timeout_probe_cleanup.sql'}),
]);
const helper=(name,args,result)=>({schema:'card_app',name,arguments:args,result,volatility:'s',write:false});
const rpc=(name,write)=>({schema:'public',name,arguments:'p_context jsonb, p_args jsonb',result:'jsonb',volatility:write?'v':'s',write});
export const LINEAR_RUNTIME_FUNCTION_CONTRACT=Object.freeze([
  helper('cards_v3_identity','p_mid text, p_template jsonb','text'),
  helper('cards_v3_template_projection','p_mid text, p_template jsonb','jsonb'),
  helper('runtime_v2_rows','p_dataset text, p_selector jsonb, p_template jsonb, p_window jsonb, p_after jsonb','refcursor'),
  rpc('card_runtime_v2_query',false),rpc('card_cards_v3_prepare',true),
].map(Object.freeze));
export const RUNTIME_LINEAR_OVERLAY_NAMES=Object.freeze(['cards_v2_products','runtime_v1_rows','card_runtime_v1_query','card_cards_v2_commit','cards_v1_revision']);
export const RUNTIME_LINEAR_DEFINITION_HASHES=Object.freeze({
  "card_app.cards_v1_revision(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb)": "d539f5f82118ee11ab5b1286dd8468d725251952992a6efeaa50375e6a5b938f",
  "card_app.cards_v2_products(p_merchant_id text, p_template jsonb)": "eed66afedfe9fe385db2db83afcc267b8023331b36305cf776ca78a48121acba",
  "card_app.cards_v3_identity(p_mid text, p_template jsonb)": "55cd2aff3bdd9655bff42b7cf9a43695278fbc3bedbfd86c914effe590243b87",
  "card_app.cards_v3_template_projection(p_mid text, p_template jsonb)": "b015fe2afd04802765cd0ba62717a8f61a47620340f2885125606c4f80fcbc36",
  "card_app.runtime_v1_rows(p_dataset text, p_selector jsonb, p_template jsonb, p_snapshot jsonb, p_after jsonb)": "1bed22444b51bc36c0db25b1dce80ae549ef616974f069d4f89d7a7a160ef6f6",
  "card_app.runtime_v2_rows(p_dataset text, p_selector jsonb, p_template jsonb, p_window jsonb, p_after jsonb)": "4ebbd6360b9f7ee938abcdcdfdbea0c6fb80795cbecf31017f2a1b5466d329aa",
  "public.card_cards_v2_commit(p_context jsonb, p_args jsonb)": "e078a2e1a4ab1bb8009e53a732aee334396a35ce6658956123998b0a1850807a",
  "public.card_cards_v3_prepare(p_context jsonb, p_args jsonb)": "b50d83601bfb4602a8bfe1f04eaef01d6f4d6a6597c3581cd6d422124de9e533",
  "public.card_runtime_v1_query(p_context jsonb, p_args jsonb)": "b4aa0d6728d1fce02b60c3d87f5fd79d9e948b52ab18c3d7d30e5ed51c22ec69",
  "public.card_runtime_v2_query(p_context jsonb, p_args jsonb)": "970a881544869cb749617fd941fc2a8ae385d5b38ffab66be485f3c2129c6199"
}); // LINEAR_HASHES
export const LINEAR_BASE_REVISION_DEFINITION="CREATE OR REPLACE FUNCTION card_app.cards_v1_revision(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb)\n RETURNS text\n LANGUAGE plpgsql\n SET search_path TO 'pg_catalog', 'pg_temp'\nAS $function$\n    DECLARE v_existing record; v_id text;\n    BEGIN\n      PERFORM card_app.assert_service_role();\n\n  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);\n  SELECT id,snapshot,private_snapshot INTO v_existing FROM card_app.card_publications WHERE template_id=p_template_id AND fingerprint=p_fingerprint;\n  IF FOUND THEN\n    IF pg_catalog.jsonb_build_array(v_existing.snapshot,v_existing.private_snapshot->'contact',v_existing.private_snapshot->'questions',v_existing.private_snapshot->'cardName') IS DISTINCT FROM p_canonical_text::jsonb THEN\n      PERFORM card_app.raise_business_error('card_revision_conflict','default');\n    END IF;\n    RETURN v_existing.id;\n  END IF;\n  SELECT p.id INTO v_id FROM card_app.card_publications p LEFT JOIN card_app.shared_cards s ON s.revision_id=p.id AND s.active\n    WHERE p.template_id=p_template_id AND p.fingerprint NOT LIKE 'v2:%'\n      AND pg_catalog.jsonb_build_array(p.snapshot,p.private_snapshot->'contact',p.private_snapshot->'questions',p.private_snapshot->'cardName')=p_canonical_text::jsonb\n    ORDER BY s.card IS NULL,s.created_at,s.card COLLATE \"C\",p.id COLLATE \"C\" LIMIT 1;\n  IF v_id IS NOT NULL THEN RETURN v_id; END IF;\n  INSERT INTO card_app.card_publications(id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,canonical_text,canonical_fingerprint)\n    VALUES(p_revision_id,p_merchant_id,p_template_id,p_fingerprint,p_expected->'snapshot',\n      pg_catalog.jsonb_build_object('contact',p_expected->'contact','questions',p_expected->'questions','cardName',p_expected->'cardName'),p_canonical_text,p_fingerprint);\n  RETURN p_revision_id;\n    END\n    $function$\n"; // LINEAR_BASE_REVISION
export const linearSignature=value=>`${value.schema}.${value.name}(${value.arguments})`;
const same=(a,b)=>canonicalJson(a)===canonicalJson(b);
export function linearConfiguration(name) {
  return name==='cards_v1_revision'?['search_path=pg_catalog, pg_temp']
    :['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan',...(['card_cards_v3_prepare','card_cards_v2_commit'].includes(name)?['statement_timeout=35s']:[])];
}
export function validateLinearFunction(original,expected,projection=false,readBudget=false,commitSlots=false) {
  const key=linearSignature(expected),failures=[];
  const value=normalizeFoundationCatalog({schemas:[],tables:[],sequences:[],defaultAcl:[],functions:[original]}).functions[0];
  const config=[...linearConfiguration(expected.name),...(readBudget&&expected.name==='card_runtime_v2_query'?['statement_timeout=12s']:[]),
    ...(commitSlots&&expected.name==='card_cards_v2_commit'?['default_toast_compression=pglz']:[])];
  if(value.result!==expected.result||value.kind!=='f'||value.language!=='plpgsql'||value.parallel!=='u'||value.strict||value.securityDefiner
    ||value.volatility!==expected.volatility||!same(value.config,config))failures.push(`${key}.security`);
  if(!same(value.acl,[{grantee:'service_role',privilege:'EXECUTE',grantable:false}]))failures.push(`${key}.acl`);
  if(!/BEGIN\s+PERFORM card_app\.assert_service_role\(\);/.test(original.definition))failures.push(`${key}.guardFirst`);
  const hashes=commitSlots&&RUNTIME_COMMIT_FUNCTION_NAMES.includes(expected.name)?RUNTIME_COMMIT_DEFINITION_HASHES
    :readBudget&&RUNTIME_READ_BUDGET_FUNCTION_NAMES.includes(expected.name)?RUNTIME_READ_BUDGET_DEFINITION_HASHES
    :projection&&RUNTIME_PROJECTION_FUNCTION_NAMES.includes(expected.name)?RUNTIME_PROJECTION_DEFINITION_HASHES:RUNTIME_LINEAR_DEFINITION_HASHES;
  if(createHash('sha256').update(value.definition).digest('hex')!==hashes[key])failures.push(`${key}.definition`);
  return failures;
}
export function validateLinearAdditions(all,projection=false,readBudget=false,commitSlots=false) {
  const actual=all.filter(value=>value.schema==='card_app'&&/^(cards_v3_|runtime_v2_)/.test(value.name)||value.schema==='public'&&/^(card_runtime_v2_|card_cards_v3_)/.test(value.name));
  const failures=[];
  if(!same(actual.map(linearSignature).sort(),LINEAR_RUNTIME_FUNCTION_CONTRACT.map(linearSignature).sort()))failures.push('linear.exactSignatures');
  for(const expected of LINEAR_RUNTIME_FUNCTION_CONTRACT){const original=actual.find(value=>linearSignature(value)===linearSignature(expected));if(original)failures.push(...validateLinearFunction(original,expected,projection,readBudget,commitSlots));}
  return failures;
}
