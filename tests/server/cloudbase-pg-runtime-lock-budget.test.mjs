import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {createRuntimeDatabase,createRuntimeHarness,seedRuntimeOwner,runtimeTemplate,RUNTIME_ENVIRONMENT} from '../support/cloudbase-pg-runtime-harness.mjs';
import {RUNTIME_CATALOG_SQL,validateRuntimeCatalog,RUNTIME_LOCK_BUDGET_MIGRATION_CONTRACT} from '../../src/server/storage/cloudbase-pg/runtime-schema-contract.mjs';
import {LOCK_WRITE_CONTRACT} from '../../src/server/storage/cloudbase-pg/lock-budget-schema-contract.mjs';
import {PRODUCTION_RPC_DESCRIPTORS,createCloudbasePgProductionClient} from '../../src/server/storage/cloudbase-pg/production-runtime.mjs';
import {LINEAR_READ_BUDGET_MS} from '../../src/server/storage/cloudbase-pg/linear-runtime-registry.mjs';
const key=f=>`${f.schema}.${f.name}(${f.arguments})`;
const all=r=>[...r.functions,...r.businessPublicFunctions];
const catalog=async db=>(await db.query(RUNTIME_CATALOG_SQL)).rows[0].catalog;
const settings=async db=>(await db.query("SELECT current_setting('lock_timeout') lock,current_setting('statement_timeout') statement,current_setting('default_toast_compression') compression")).rows[0];
const service=(db,fn)=>db.transaction(async tx=>{await tx.exec("SET LOCAL ROLE service_role;SET LOCAL request.jwt.claim.role='service_role'");return fn(tx);});
const body=f=>f.definition.slice(f.definition.indexOf('AS $function$')+'AS $function$'.length,f.definition.lastIndexOf('$function$'));
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};

test('lock18 changes exactly36 production lock configurations and readiness while retaining all17 body bytes, ACLs and other GUCs',async t=>{
  const old=await createRuntimeDatabase({includeGatewayBudget:true}),db=await createRuntimeDatabase({includeLockBudget:true});t.after(()=>old.close());t.after(()=>db.close());
  const before=await catalog(old),after=await catalog(db);assert.deepEqual(validateRuntimeCatalog(before),[]);assert.deepEqual(validateRuntimeCatalog(after),[]);
  assert.equal(before.ledger.length,17);assert.equal(after.ledger.length,18);assert.equal(after.businessPublicFunctions.length,78);assert.equal(after.functions.length,111);
  assert.deepEqual(after.ledger.map(x=>x.version),RUNTIME_LOCK_BUDGET_MIGRATION_CONTRACT.map(x=>x.version));
  // These frozen migration fixtures predate UI2, mobile and visitor H5; their RPC budgets are tested separately.
  const writes=PRODUCTION_RPC_DESCRIPTORS.filter(x=>x.effect==='write'&&!x.name.startsWith('card_ui2_')&&!x.name.startsWith('card_mobile_')&&!x.name.startsWith('card_visitor_'));assert.equal(writes.length,36);assert.ok(writes.every(x=>x.retry==='none'));assert.deepEqual(LOCK_WRITE_CONTRACT.map(x=>x.name).sort(),writes.map(x=>x.name).sort());
  assert.equal(LOCK_WRITE_CONTRACT.filter(x=>x.arguments==='p_context jsonb, p_args jsonb').length,9);assert.equal(LOCK_WRITE_CONTRACT.filter(x=>x.arguments==='p_context jsonb, p_args jsonb, p_request jsonb').length,27);
  const previous=new Map(all(before).map(f=>[key(f),f])),allowed=new Map(LOCK_WRITE_CONTRACT.map(f=>[key(f),f]));
  for(const f of all(after)){
    const prior=previous.get(key(f));assert.ok(prior,key(f));
    if(allowed.has(key(f))){
      assert.deepEqual(prior.config,allowed.get(key(f)).previousConfig);assert.deepEqual(f.config,[...prior.config,'lock_timeout=30s']);
      assert.equal(body(f),body(prior),`${f.name} raw body`);assert.equal(f.definition.replace(" SET lock_timeout TO '30s'\n",''),prior.definition);
      const{definition:ignored1,config:ignored2,...metadata}=f,{definition:ignored3,config:ignored4,...oldMetadata}=prior;assert.deepEqual(metadata,oldMetadata);
      assert.ok(f.config.includes('statement_timeout='+(f.name==='card_cards_v2_commit'?'45s':'35s')));
    }else if(f.name==='card_runtime_v1_query'){assert.deepEqual(f.config,prior.config);assert.notEqual(body(f),body(prior));}
    else assert.deepEqual(f,prior,`${key(f)} outside lock whitelist`);
  }
  for(const field of ['schemas','relations','tables','sequences','defaultAcl'])assert.deepEqual(after[field],before[field],field);
  assert.equal(all(after).filter(f=>f.config.some(x=>x.startsWith('lock_timeout='))).length,36);
  assert.equal(after.businessPublicFunctions.find(x=>x.name==='card_runtime_v2_query').config.at(-1),'statement_timeout=12s');assert.equal(LINEAR_READ_BUDGET_MS,50000);
  assert.deepEqual((await db.query("SELECT rolname,rolconfig FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') ORDER BY rolname")).rows,(await old.query("SELECT rolname,rolconfig FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') ORDER BY rolname")).rows);
  assert.equal((await settings(db)).lock,'0');assert.equal((await settings(db)).statement,'0');
  for(const[file,hash]of[['20261201120000_card_runtime_linear.sql','5e4a75f831b7f7bb24da2e7fb357f2266a6f9875895b8d1556f2b1c76bfcb6a0'],['20261201123000_card_template_projection.sql','882a472152b1f73febc5a2f383a4a6b68e1582beff20d6f4ef8b63bd261284b8'],['20261201130000_card_runtime_read_budget.sql','72cd1a5a18675dbca9d168f3bc84dcff54feb0827a4b60a855e3407a9b61356a'],['20261201133000_card_runtime_commit_slots.sql','ab7de06cc2cb40c89a9a63e3af8361dd0f1b2e112305e472fff6cb6c9d8c26e6'],['20261201140000_card_gateway_write_budget.sql','cfb0dcff64a66434adae435bce287b7977c74651eb188b9660999089b047275e']])assert.equal(createHash('sha256').update(await readFile(new URL('../../cloudbase/migrations/'+file,import.meta.url))).digest('hex'),hash);
});

test('lock18 normalization is repeatable and input-pure and only strips a unique exact whitelist lock30 header',async t=>{
  const db=await createRuntimeDatabase({includeLockBudget:true});t.after(()=>db.close());const raw=await catalog(db),json=JSON.stringify(raw),find=(r,n)=>all(r).find(f=>f.name===n);
  assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.equal(JSON.stringify(raw),json);
  const cases={
    missingLedger:r=>r.ledger.pop(),wrongMarker:r=>{r.ledger.at(-1).name='unknown';},duplicateLedger:r=>r.ledger.push(structuredClone(r.ledger.at(-1))),
    wrongLock:r=>{find(r,'card_content_v1_contact_save').config[2]='lock_timeout=31s';},
    missingLock:r=>find(r,'card_content_v1_contact_save').config.pop(),duplicateLock:r=>find(r,'card_content_v1_contact_save').config.push('lock_timeout=30s'),
    wrongHeader:r=>{const f=find(r,'card_cards_v2_commit');f.definition=f.definition.replace(" SET lock_timeout TO '30s'"," SET lock_timeout TO '29s'");},
    duplicateHeader:r=>{const f=find(r,'card_cards_v2_commit');f.definition=f.definition.replace(" SET lock_timeout TO '30s'"," SET lock_timeout TO '30s'\n SET lock_timeout TO '30s'");},
    widenedStatement:r=>{find(r,'card_cards_v2_commit').config[2]='statement_timeout=46s';},
    alteredBody:r=>{const f=find(r,'card_content_v1_contact_save');f.definition=f.definition.replace('v_result jsonb','v_result  jsonb');},
    alteredSignature:r=>{find(r,'card_content_v1_contact_save').arguments='p_context jsonb';},
    alteredAcl:r=>find(r,'card_content_v1_contact_save').acl.push({grantee:'anon',privilege:'EXECUTE',grantable:false}),
    duplicateIdentity:r=>r.identityPublicFunctions.find(f=>f.name==='card_identity_v1_merchant_create').config.pop(),
    privateLock:r=>{const f=find(r,'cards_v5_revision_slots');f.config.push('lock_timeout=30s');f.definition=f.definition.replace('AS $function$'," SET lock_timeout TO '30s'\nAS $function$");},
    readLock:r=>{const f=find(r,'card_content_v1_contact_get');f.config.push('lock_timeout=30s');f.definition=f.definition.replace('AS $function$'," SET lock_timeout TO '30s'\nAS $function$");},
    deprecatedLock:r=>{const f=find(r,'card_cards_v1_publish');f.config.push('lock_timeout=30s');f.definition=f.definition.replace('AS $function$'," SET lock_timeout TO '30s'\nAS $function$");},
    readinessDrift:r=>{const f=find(r,'card_runtime_v1_query');f.definition=f.definition.replace('count(*)=36','count(*)=35');}
  };
  for(const[name,mutate]of Object.entries(cases)){const copy=structuredClone(raw);mutate(copy);const original=JSON.stringify(copy);assert.notDeepEqual(validateRuntimeCatalog(copy),[],name);assert.equal(JSON.stringify(copy),original,name+' input unchanged');}
  freeze(raw);assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.equal(JSON.stringify(raw),json);
});

test('lock18 store writes observe30s inside the existing SQL frame and restore caller budgets on success/error/low-role and first receipt',async t=>{
  const h=await createRuntimeHarness(t,{includeLockBudget:true});const{ids}=await seedRuntimeOwner(h,{productCount:130}),initial=await settings(h.db);
  const contact=await h.run(()=>h.store.saveContact(h.merchantId,{name:'锁预算',phone:'13812345678',address:'合成地址',qrMediaId:'qr'})),ordinary=h.requests.findLast(r=>r.name==='card_content_v1_contact_save');
  const saved=await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate({categories:[{categoryId:'cat',productIds:ids}]}))),handle=await h.run(()=>h.controls.prepare(h.merchantId,saved.id,'publish'));
  const result=await h.run(()=>h.controls.runWithPublicationOperation(handle,()=>h.store.publishCard(h.merchantId,saved.id))),publication=h.requests.findLast(r=>r.name==='card_cards_v2_commit');assert.equal((await h.pub(()=>h.store.readPublishedCard(result.card))).productCount,130);
  await h.db.exec(`CREATE FUNCTION public.lock18_observe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM set_config('test.lock18_observed',current_setting('lock_timeout'),true);PERFORM set_config('test.statement18_observed',current_setting('statement_timeout'),true);RETURN NEW;END $$;CREATE TRIGGER lock18_observe BEFORE UPDATE ON card_app.merchants FOR EACH ROW EXECUTE FUNCTION public.lock18_observe();`);
  try{await service(h.db,async tx=>{
    await tx.exec("SET LOCAL lock_timeout='7s';SET LOCAL statement_timeout='17s'");
    const p=structuredClone(ordinary.parameters);p.p_request.requestId=randomUUID();
    const value=(await tx.query('SELECT public.card_content_v1_contact_save($1::jsonb,$2::jsonb,$3::jsonb) value',[JSON.stringify(p.p_context),JSON.stringify(p.p_args),JSON.stringify(p.p_request)])).rows[0].value;assert.deepEqual(value,contact);
    assert.deepEqual((await tx.query("SELECT current_setting('test.lock18_observed') lock,current_setting('test.statement18_observed') statement")).rows[0],{lock:'30s',statement:'35s'});
    assert.equal((await settings(tx)).lock,'7s');assert.equal((await settings(tx)).statement,'17s');
    const cp=publication.parameters,repeated=(await tx.query('SELECT public.card_cards_v2_commit($1::jsonb,$2::jsonb) value',[JSON.stringify(cp.p_context),JSON.stringify(cp.p_args)])).rows[0].value;assert.deepEqual(repeated,result);
    assert.equal((await settings(tx)).lock,'7s');assert.equal((await settings(tx)).statement,'17s');
    for(const[name,third]of [['card_content_v1_contact_save',true],['card_cards_v2_commit',false]]){
      await tx.exec(`DO $check$ BEGIN BEGIN PERFORM public.${name}('{}','{}'${third?",'{}'":''});RAISE EXCEPTION 'UNEXPECTED_SUCCESS';EXCEPTION WHEN OTHERS THEN PERFORM set_config('test.lock18_error',SQLSTATE,true);END;END $check$;`);
      assert.match((await tx.query("SELECT current_setting('test.lock18_error') state")).rows[0].state,/^PT[45]\d{2}$/);assert.equal((await settings(tx)).lock,'7s');assert.equal((await settings(tx)).statement,'17s');
    }
    await tx.exec("SET LOCAL request.jwt.claim.role='anon';DO $check$ BEGIN BEGIN PERFORM public.card_cards_v2_commit('{}','{}');RAISE EXCEPTION 'UNEXPECTED_SUCCESS';EXCEPTION WHEN insufficient_privilege THEN PERFORM set_config('test.lock18_lowrole','42501',true);END;END $check$;");
    assert.equal((await tx.query("SELECT current_setting('test.lock18_lowrole') state")).rows[0].state,'42501');assert.equal((await settings(tx)).lock,'7s');assert.equal((await settings(tx)).statement,'17s');
  });}finally{await h.db.exec('DROP TRIGGER lock18_observe ON card_app.merchants;DROP FUNCTION public.lock18_observe();');}
  assert.deepEqual(await settings(h.db),initial);assert.equal((await h.db.query('SELECT count(*)::int n FROM card_app.card_publications')).rows[0].n,1);assert.deepEqual(validateRuntimeCatalog(await catalog(h.db)),[]);
});

test('lock18 readiness verifies all36 exact budgets and the production client still never retries SQL55P03',async t=>{
  const h=await createRuntimeHarness(t,{includeLockBudget:true}),ready=await h.service(()=>h.query.checkReadiness());assert.deepEqual(ready.migrations,RUNTIME_LOCK_BUDGET_MIGRATION_CONTRACT.map(x=>x.version));assert.equal(ready.rpcCount,78);
  await h.db.exec('ALTER FUNCTION public.card_content_v1_contact_save(jsonb,jsonb,jsonb) RESET lock_timeout');await assert.rejects(h.service(()=>h.query.checkReadiness()));
  await h.db.exec("ALTER FUNCTION public.card_content_v1_contact_save(jsonb,jsonb,jsonb) SET lock_timeout='30s';ALTER FUNCTION public.card_cards_v2_commit(jsonb,jsonb) SET statement_timeout='46s'");await assert.rejects(h.service(()=>h.query.checkReadiness()));
  await h.db.exec("ALTER FUNCTION public.card_cards_v2_commit(jsonb,jsonb) SET statement_timeout='45s'");assert.deepEqual(await h.service(()=>h.query.checkReadiness()),ready);
  let calls=0,sleeps=0;const client=createCloudbasePgProductionClient({environment:RUNTIME_ENVIRONMENT,fetchImpl:async()=>{calls++;return Response.json({code:'DATABASE_55P03',message:'Synthetic lock timeout.'},{status:500});},sleep:async()=>{sleeps++;}});
  await assert.rejects(client.rpc('card_content_v1_contact_save',{}),e=>e.code==='storage_backend_unavailable'&&e.reason==='protocol');assert.equal(calls,1);assert.equal(sleeps,0);
});
