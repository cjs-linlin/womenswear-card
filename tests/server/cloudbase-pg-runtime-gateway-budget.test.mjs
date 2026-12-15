import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRuntimeDatabase,createRuntimeHarness,seedRuntimeOwner,runtimeTemplate} from '../support/cloudbase-pg-runtime-harness.mjs';
import {RUNTIME_CATALOG_SQL,validateRuntimeCatalog,RUNTIME_GATEWAY_BUDGET_MIGRATION_CONTRACT} from '../../src/server/storage/cloudbase-pg/runtime-schema-contract.mjs';
import {GATEWAY_WRITE_CONTRACT} from '../../src/server/storage/cloudbase-pg/gateway-budget-schema-contract.mjs';
import {PRODUCTION_RPC_DESCRIPTORS} from '../../src/server/storage/cloudbase-pg/production-runtime.mjs';
import {LINEAR_READ_BUDGET_MS} from '../../src/server/storage/cloudbase-pg/linear-runtime-registry.mjs';

const key=f=>`${f.schema}.${f.name}(${f.arguments})`;
const catalog=async db=>(await db.query(RUNTIME_CATALOG_SQL)).rows[0].catalog;
const body=f=>f.definition.slice(f.definition.indexOf('AS $function$')+'AS $function$'.length,f.definition.lastIndexOf('$function$'));
const settings=async db=>(await db.query("SELECT current_setting('statement_timeout') timeout,current_setting('default_toast_compression') compression")).rows[0];
const service=(db,fn)=>db.transaction(async tx=>{await tx.exec("SET LOCAL ROLE service_role;SET LOCAL request.jwt.claim.role='service_role'");return fn(tx);});
const all=r=>[...r.functions,...r.businessPublicFunctions];
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};

test('gateway17 config overlay covers exactly production36 write signatures with unchanged body/ACL and preserves the old16 fixture',async t=>{
  const old=await createRuntimeDatabase({includeCommitSlots:true}),db=await createRuntimeDatabase({includeGatewayBudget:true});t.after(()=>old.close());t.after(()=>db.close());
  const before=await catalog(old),after=await catalog(db);assert.deepEqual(validateRuntimeCatalog(before),[]);assert.deepEqual(validateRuntimeCatalog(after),[]);
  assert.equal(before.ledger.length,16);assert.equal(after.ledger.length,17);assert.equal(after.businessPublicFunctions.length,78);assert.equal(after.functions.length,111);
  assert.deepEqual(after.ledger.map(x=>x.version),RUNTIME_GATEWAY_BUDGET_MIGRATION_CONTRACT.map(x=>x.version));
  // These frozen migration fixtures predate UI2, mobile and visitor H5; their RPC budgets are tested separately.
  const writes=PRODUCTION_RPC_DESCRIPTORS.filter(x=>x.effect==='write'&&!x.name.startsWith('card_ui2_')&&!x.name.startsWith('card_mobile_')&&!x.name.startsWith('card_visitor_'));assert.equal(writes.length,36);assert.ok(writes.every(x=>x.retry==='none'));
  assert.deepEqual(GATEWAY_WRITE_CONTRACT.map(x=>x.name).sort(),writes.map(x=>x.name).sort());
  assert.equal(GATEWAY_WRITE_CONTRACT.filter(x=>x.arguments==='p_context jsonb, p_args jsonb').length,9);
  assert.equal(GATEWAY_WRITE_CONTRACT.filter(x=>x.arguments==='p_context jsonb, p_args jsonb, p_request jsonb').length,27);
  const previous=new Map(all(before).map(f=>[key(f),f])),allowed=new Map(GATEWAY_WRITE_CONTRACT.map(f=>[key(f),f]));
  for(const f of all(after)){
    const prior=previous.get(key(f)),entry=allowed.get(key(f));assert.ok(prior,key(f));
    if(entry){
      const oldTimeout=prior.config.find(x=>x.startsWith('statement_timeout=')),timeout=f.name==='card_cards_v2_commit'?'45s':'35s';
      assert.deepEqual(entry.previousConfig,prior.config);
      assert.deepEqual(f.config,oldTimeout?prior.config.map(x=>x.startsWith('statement_timeout=')?'statement_timeout='+timeout:x):[...prior.config,'statement_timeout='+timeout]);
      assert.equal(body(f),body(prior),`${f.name} raw body bytes`);
      assert.equal(createHash('sha256').update(body(f).replaceAll('\r\n','\n')).digest('hex'),entry.bodySha256);
      const{definition:ignored1,config:ignored2,...actualMetadata}=f,{definition:ignored3,config:ignored4,...oldMetadata}=prior;assert.deepEqual(actualMetadata,oldMetadata);
      const restored=f.definition.replace(` SET statement_timeout TO '${timeout}'\n`,oldTimeout?` SET statement_timeout TO '${oldTimeout.slice('statement_timeout='.length)}'\n`:'');
      assert.equal(restored,prior.definition,`${f.name} only timeout header changes`);
    }else if(f.name==='card_runtime_v1_query'){
      assert.deepEqual(f.config,prior.config);assert.notEqual(body(f),body(prior));
    }else assert.deepEqual(f,prior,`${key(f)} outside fixed write whitelist`);
  }
  assert.equal(all(after).filter(f=>f.config.some(x=>x.startsWith('statement_timeout='))).length,37);
  assert.deepEqual((await db.query("SELECT rolname,rolconfig FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') ORDER BY rolname")).rows,(await old.query("SELECT rolname,rolconfig FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') ORDER BY rolname")).rows);
  assert.equal((await settings(db)).timeout,'0');assert.equal(LINEAR_READ_BUDGET_MS,50000);
  for(const[file,hash]of[['20261201120000_card_runtime_linear.sql','5e4a75f831b7f7bb24da2e7fb357f2266a6f9875895b8d1556f2b1c76bfcb6a0'],['20261201123000_card_template_projection.sql','882a472152b1f73febc5a2f383a4a6b68e1582beff20d6f4ef8b63bd261284b8'],['20261201130000_card_runtime_read_budget.sql','72cd1a5a18675dbca9d168f3bc84dcff54feb0827a4b60a855e3407a9b61356a'],['20261201133000_card_runtime_commit_slots.sql','ab7de06cc2cb40c89a9a63e3af8361dd0f1b2e112305e472fff6cb6c9d8c26e6']])assert.equal(createHash('sha256').update(await readFile(new URL('../../cloudbase/migrations/'+file,import.meta.url))).digest('hex'),hash);
});

test('gateway17 strict normalization is input-pure and rejects budget/body/signature/ACL drift including non-whitelist SET',async t=>{
  const db=await createRuntimeDatabase({includeGatewayBudget:true});t.after(()=>db.close());const raw=await catalog(db),json=JSON.stringify(raw);
  assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.equal(JSON.stringify(raw),json);
  const find=(r,name)=>all(r).find(x=>x.name===name);
  const cases={
    missingLedger:r=>r.ledger.pop(),wrongMarker:r=>{r.ledger.at(-1).name='unknown';},duplicateLedger:r=>r.ledger.push(structuredClone(r.ledger.at(-1))),
    wrongBudget:r=>{find(r,'card_cards_v2_commit').config[2]='statement_timeout=46s';},
    missingBudget:r=>{find(r,'card_content_v1_contact_save').config.pop();},
    alteredBody:r=>{const f=find(r,'card_content_v1_contact_save');f.definition=f.definition.replace('v_result jsonb','v_result  jsonb');},
    alteredHeader:r=>{find(r,'card_content_v1_contact_save').definition=find(r,'card_content_v1_contact_save').definition.replace("SET statement_timeout TO '35s'","SET statement_timeout TO '34s'");},
    wrongAcl:r=>find(r,'card_content_v1_contact_save').acl.push({grantee:'anon',privilege:'EXECUTE',grantable:false}),
    wrongSignature:r=>{find(r,'card_content_v1_contact_save').arguments='p_context jsonb, p_args jsonb';},
    extraOverload:r=>{const f=structuredClone(find(r,'card_content_v1_contact_save'));f.arguments='p_context jsonb';r.businessPublicFunctions.push(f);},
    duplicateIdentity:r=>{r.identityPublicFunctions.find(x=>x.name==='card_identity_v1_merchant_create').config.push('statement_timeout=1s');},
    extraReadSet:r=>{const f=find(r,'card_content_v1_contact_get');f.config.push('statement_timeout=35s');f.definition=f.definition.replace('AS $function$'," SET statement_timeout TO '35s'\nAS $function$");},
    extraPrivateSet:r=>{const f=find(r,'cards_v5_revision_slots');f.config.push('statement_timeout=35s');f.definition=f.definition.replace('AS $function$'," SET statement_timeout TO '35s'\nAS $function$");},
    extraDeprecatedSet:r=>{const f=find(r,'card_cards_v1_publish');f.config.push('statement_timeout=35s');f.definition=f.definition.replace('AS $function$'," SET statement_timeout TO '35s'\nAS $function$");},
    extraOtherGuc:r=>{find(r,'card_content_v1_contact_save').config.push('lock_timeout=1s');},
    readinessBody:r=>{find(r,'card_runtime_v1_query').definition=find(r,'card_runtime_v1_query').definition.replace('count(*)=36','count(*)=35');},
    unknownLedger:r=>r.ledger.push({...r.ledger.at(-1),version:'20261201150000',name:'unknown'})
  };
  for(const[name,mutate]of Object.entries(cases)){const copy=structuredClone(raw);mutate(copy);const mutated=JSON.stringify(copy);assert.notDeepEqual(validateRuntimeCatalog(copy),[],name);assert.equal(JSON.stringify(copy),mutated,`${name} input untouched`);}
  freeze(raw);assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.equal(JSON.stringify(raw),json);
});

test('gateway17 real store writes preserve first results and caller GUC after ordinary/commit success, controlled error and low-role rejection',async t=>{
  const h=await createRuntimeHarness(t,{includeGatewayBudget:true});await seedRuntimeOwner(h);const initial=await settings(h.db);
  const contact=await h.run(()=>h.store.saveContact(h.merchantId,{name:'预算验收',phone:'13812345678',address:'合成地址',qrMediaId:'qr'}));
  const ordinary=h.requests.findLast(x=>x.name==='card_content_v1_contact_save');
  const saved=await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate())),handle=await h.run(()=>h.controls.prepare(h.merchantId,saved.id,'publish'));
  const result=await h.run(()=>h.controls.runWithPublicationOperation(handle,()=>h.store.publishCard(h.merchantId,saved.id))),publication=h.requests.findLast(x=>x.name==='card_cards_v2_commit');
  assert.equal((await h.pub(()=>h.store.readPublishedCard(result.card))).productCount,1);
  for(const[request,expected]of [[ordinary,contact],[publication,result]])await service(h.db,async tx=>{
    await tx.exec("SET LOCAL statement_timeout='17s'");const{p_context,p_args,p_request}=request.parameters;
    const repeated=(await tx.query(`SELECT public.${request.name}($1::jsonb,$2::jsonb${p_request?',$3::jsonb':''}) value`,[JSON.stringify(p_context),JSON.stringify(p_args),...(p_request?[JSON.stringify(p_request)]:[])])).rows[0].value;
    assert.deepEqual(repeated,expected);assert.equal((await settings(tx)).timeout,'17s');
    await tx.exec(`DO $check$ BEGIN BEGIN PERFORM public.${request.name}('{}'::jsonb,'{}'::jsonb${p_request?",'{}'::jsonb":''});RAISE EXCEPTION 'UNEXPECTED_SUCCESS';EXCEPTION WHEN OTHERS THEN PERFORM set_config('test.gateway_error',SQLSTATE,true);END;END $check$;`);
    assert.notEqual((await tx.query("SELECT current_setting('test.gateway_error') state")).rows[0].state,'P0001');assert.equal((await settings(tx)).timeout,'17s');
    await tx.exec("SET LOCAL request.jwt.claim.role='anon'");
    await tx.exec(`DO $check$ BEGIN BEGIN PERFORM public.${request.name}('{}'::jsonb,'{}'::jsonb${p_request?",'{}'::jsonb":''});RAISE EXCEPTION 'UNEXPECTED_SUCCESS';EXCEPTION WHEN insufficient_privilege THEN PERFORM set_config('test.gateway_lowrole','42501',true);END;END $check$;`);
    assert.equal((await tx.query("SELECT current_setting('test.gateway_lowrole') state")).rows[0].state,'42501');assert.equal((await settings(tx)).timeout,'17s');
  });
  assert.deepEqual(await settings(h.db),initial);assert.equal((await h.db.query('SELECT count(*)::int n FROM card_app.card_publications')).rows[0].n,1);
  const intents=(await h.db.query("SELECT octet_length(result::text) bytes,result FROM card_app.operation_requests WHERE operation='card_cards_v2_intent'")).rows;assert.ok(intents.every(x=>x.bytes<=8192&&!JSON.stringify(x.result).includes('snapshot')));
});

test('gateway17 service readiness verifies all36 finite budgets and fails closed on ordinary-write or ACL drift',async t=>{
  const h=await createRuntimeHarness(t,{includeGatewayBudget:true});
  const ready=await h.service(()=>h.query.checkReadiness());assert.equal(ready.rpcCount,78);assert.deepEqual(ready.migrations,RUNTIME_GATEWAY_BUDGET_MIGRATION_CONTRACT.map(x=>x.version));
  await h.db.exec("ALTER FUNCTION public.card_content_v1_contact_save(jsonb,jsonb,jsonb) RESET statement_timeout");
  await assert.rejects(h.service(()=>h.query.checkReadiness()));
  await h.db.exec("ALTER FUNCTION public.card_content_v1_contact_save(jsonb,jsonb,jsonb) SET statement_timeout='35s';GRANT EXECUTE ON FUNCTION public.card_identity_v1_merchant_create(jsonb,jsonb,jsonb) TO anon");
  await assert.rejects(h.service(()=>h.query.checkReadiness()));
  await h.db.exec('REVOKE EXECUTE ON FUNCTION public.card_identity_v1_merchant_create(jsonb,jsonb,jsonb) FROM anon');
  assert.deepEqual(await h.service(()=>h.query.checkReadiness()),ready);
  assert.deepEqual(validateRuntimeCatalog(await catalog(h.db)),[]);assert.equal((await settings(h.db)).timeout,'0');
});
