import {createHash} from 'node:crypto';
import {canonicalJson} from '../domain/cards.mjs';
import {normalizeFoundationCatalog} from './schema-contract.mjs';
import {RUNTIME_CATALOG_SQL,RUNTIME_LEDGER_SQL,RUNTIME_COUNTS_SQL,RUNTIME_TEMPLATE_VISIBILITY_MIGRATION_CONTRACT,validateRuntimeCatalog} from './runtime-schema-contract.mjs';
import {PUBLIC_READ_VERSION} from './public-read-registry.mjs';

export {RUNTIME_CATALOG_SQL as PUBLIC_READ_CATALOG_SQL,RUNTIME_LEDGER_SQL as PUBLIC_READ_LEDGER_SQL,RUNTIME_COUNTS_SQL as PUBLIC_READ_COUNTS_SQL};
export const PUBLIC_READ_NAME='card_public_read';
export const PUBLIC_READ_MIGRATION_CONTRACT=Object.freeze([...RUNTIME_TEMPLATE_VISIBILITY_MIGRATION_CONTRACT,
  Object.freeze({version:PUBLIC_READ_VERSION,name:PUBLIC_READ_NAME,schema_contract_version:1,application_table_count:21,file:`${PUBLIC_READ_VERSION}_${PUBLIC_READ_NAME}.sql`})]);
export const RUNTIME_PUBLIC_READ_MIGRATION_CONTRACT=PUBLIC_READ_MIGRATION_CONTRACT;
const querySignature='public.card_runtime_v1_query(p_context jsonb, p_args jsonb)';
const wholeSignature='public.card_cards_v4_public_read(p_context jsonb, p_args jsonb)';
export const PUBLIC_READ_DEFINITION_HASHES=Object.freeze({
  [querySignature]:'2e517b0da24481e0bd8f1cef83f858958e7a52d54499583f1e0bf95ab1d7a3c2',
  [wholeSignature]:'19156d1f274a345de72122500a484c477303d59678adf9785ef0d6d84f3f1db2',
});
const readinessChanges=Object.freeze([
  [',"20261201150000"]',',"20261201150000","20261201153000"]'],
  ["AND p.proname ~ '^card_')=78","AND p.proname ~ '^card_')=79"],
  ['count(*)=15 AND pg_catalog.bool_and','count(*)=16 AND pg_catalog.bool_and'],
  ["WHEN p.proname='card_runtime_v2_query' THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=12s']","WHEN p.proname IN ('card_runtime_v2_query','card_cards_v4_public_read') THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=12s']"],
  ["'card_runtime_v1_query','card_runtime_v2_query','card_cards_v3_prepare'","'card_runtime_v1_query','card_runtime_v2_query','card_cards_v4_public_read','card_cards_v3_prepare'"],
  ["'rpcCount',78","'rpcCount',79"],
  ["    PERFORM card_app.cards_v1_check((SELECT count(*)=2 AND pg_catalog.bool_and(c.relrowsecurity)",`    PERFORM card_app.cards_v1_check((SELECT count(*)=1 AND pg_catalog.bool_and(p.provolatile='s')
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='card_cards_v4_public_read'));
    PERFORM card_app.cards_v1_check((SELECT count(*)=2 AND pg_catalog.bool_and(c.relrowsecurity)`],
].map(Object.freeze));
const signature=f=>`${f.schema}.${f.name}(${f.arguments})`;
const digest=value=>createHash('sha256').update(value).digest('hex');
const same=(a,b)=>canonicalJson(a)===canonicalJson(b);
const normalized=f=>normalizeFoundationCatalog({schemas:[],tables:[],sequences:[],defaultAcl:[],functions:[f]}).functions[0];

// Validate exactly the new layer before handing a clone to the frozen v19 layer.
// Raw catalog inputs are reusable, including deeply frozen inputs.
export function validatePublicReadCatalog(raw) {
  try {
    if(!raw||!Array.isArray(raw.functions)||!Array.isArray(raw.businessPublicFunctions)||!Array.isArray(raw.ledger))return ['publicRead.catalog.shape'];
    const base=structuredClone(raw),failures=[];
    const expectedLedger=PUBLIC_READ_MIGRATION_CONTRACT.map(({version,name,schema_contract_version,application_table_count})=>({version,name,schema_contract_version,application_table_count}));
    const actualLedger=base.ledger.map(({version,name,schema_contract_version,application_table_count})=>({version,name,schema_contract_version,application_table_count}));
    if(!same(actualLedger,expectedLedger)||base.ledger.some(row=>typeof row.applied_at!=='string'||!Number.isFinite(Date.parse(row.applied_at))))failures.push('publicRead.ledger.exactVersions');
    if(base.businessPublicFunctions.length!==79||base.functions.length!==111)failures.push('publicRead.exactCounts');
    let acceptedWhole=false;
    for(const key of [querySignature,wholeSignature]) {
      const matches=base.businessPublicFunctions.filter(f=>signature(f)===key);
      if(matches.length!==1){failures.push(key+'.publicRead.signature');continue;}
      const f=matches[0],value=normalized(f);
      if(digest(value.definition)!==PUBLIC_READ_DEFINITION_HASHES[key]){failures.push(key+'.publicRead.definition');continue;}
      if(key===wholeSignature) {
        const start=failures.length;
        if(value.result!=='jsonb'||value.kind!=='f'||value.language!=='plpgsql'||value.parallel!=='u'||value.strict||value.securityDefiner||value.volatility!=='s'
          ||!same(value.config,['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=12s']))failures.push(key+'.publicRead.security');
        if(!same(value.acl,[{grantee:'service_role',privilege:'EXECUTE',grantable:false}]))failures.push(key+'.publicRead.acl');
        if(!/BEGIN\s+PERFORM card_app\.assert_service_role\(\);/.test(f.definition))failures.push(key+'.publicRead.guardFirst');
        acceptedWhole=failures.length===start;
      }else {
        for(const[prior,current]of readinessChanges) {
          if(f.definition.split(current).length!==2){failures.push(key+'.publicRead.readinessDelta');break;}
          f.definition=f.definition.replace(current,prior);
        }
      }
    }
    if(acceptedWhole)base.businessPublicFunctions=base.businessPublicFunctions.filter(f=>signature(f)!==wholeSignature);
    base.ledger=base.ledger.filter(row=>row.version!==PUBLIC_READ_VERSION);
    return [...failures,...validateRuntimeCatalog(base)];
  }catch{return ['publicRead.catalog.malformed'];}
}
