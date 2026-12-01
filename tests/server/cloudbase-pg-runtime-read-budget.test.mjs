import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRuntimeDatabase,createRuntimeHarness,seedRuntimeOwner,runtimeTemplate} from '../support/cloudbase-pg-runtime-harness.mjs';
import {RUNTIME_CATALOG_SQL,validateRuntimeCatalog,RUNTIME_READ_BUDGET_MIGRATION_CONTRACT} from '../../src/server/storage/cloudbase-pg/runtime-schema-contract.mjs';
import {LINEAR_READ_BUDGET_MS,LINEAR_RUNTIME_RPC_DESCRIPTORS} from '../../src/server/storage/cloudbase-pg/linear-runtime-registry.mjs';
import {createLinearRuntimeQuery} from '../../src/server/storage/cloudbase-pg/linear-runtime-query.mjs';
const key=f=>`${f.schema}.${f.name}(${f.arguments})`;
const catalog=async db=>(await db.query(RUNTIME_CATALOG_SQL)).rows[0].catalog;

test('read-budget15 changes only two frozen query definitions and only v2 gains the finite 12s configuration',async t=>{
  const old=await createRuntimeDatabase({includeProjection:true}),db=await createRuntimeDatabase({includeReadBudget:true});t.after(()=>old.close());t.after(()=>db.close());
  const before=await catalog(old),after=await catalog(db);assert.deepEqual(validateRuntimeCatalog(before),[]);assert.deepEqual(validateRuntimeCatalog(after),[]);
  assert.equal(before.ledger.length,14);assert.equal(after.ledger.length,15);assert.equal(after.businessPublicFunctions.length,78);assert.equal(after.functions.length,110);
  assert.deepEqual(after.ledger.map(x=>x.version),RUNTIME_READ_BUDGET_MIGRATION_CONTRACT.map(x=>x.version));
  const previous=new Map([...before.functions,...before.businessPublicFunctions].map(f=>[key(f),f]));const changed=[];
  for(const f of [...after.functions,...after.businessPublicFunctions])if(JSON.stringify(f)!==JSON.stringify(previous.get(key(f))))changed.push(f.name);
  assert.deepEqual(changed.sort(),['card_runtime_v1_query','card_runtime_v2_query']);
  const oldQuery=before.businessPublicFunctions.find(x=>x.name==='card_runtime_v2_query'),query=after.businessPublicFunctions.find(x=>x.name==='card_runtime_v2_query');
  assert.deepEqual(oldQuery.config,['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan']);
  assert.deepEqual(query.config,[...oldQuery.config,'statement_timeout=12s']);
  assert.equal(query.definition.replace(" SET statement_timeout TO '12s'\n",''),oldQuery.definition);
  const timed=[...after.functions,...after.businessPublicFunctions].filter(x=>x.config?.some(c=>c.startsWith('statement_timeout=')));
  assert.deepEqual(timed.map(x=>[x.name,x.config.at(-1)]).sort(),[['card_cards_v2_commit','statement_timeout=35s'],['card_cards_v3_prepare','statement_timeout=35s'],['card_runtime_v2_query','statement_timeout=12s']]);
  const roles=await db.query("SELECT rolname,rolconfig FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') ORDER BY rolname");assert.ok(roles.rows.every(x=>x.rolconfig===null));
  assert.equal((await db.query("SELECT current_setting('statement_timeout') value")).rows[0].value,'0');
  for(const [file,hash] of [['20261201120000_card_runtime_linear.sql','5e4a75f831b7f7bb24da2e7fb357f2266a6f9875895b8d1556f2b1c76bfcb6a0'],['20261201123000_card_template_projection.sql','882a472152b1f73febc5a2f383a4a6b68e1582beff20d6f4ef8b63bd261284b8']])assert.equal(createHash('sha256').update(await readFile(new URL('../../cloudbase/migrations/'+file,import.meta.url))).digest('hex'),hash);
});

test('read-budget15 exact ledger/config/hash validation stays repeatable and rejects mixed or broadened budgets',async t=>{
  const db=await createRuntimeDatabase({includeReadBudget:true});t.after(()=>db.close());const raw=await catalog(db),before=JSON.stringify(raw);
  assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.equal(JSON.stringify(raw),before);
  for(const mutate of [r=>r.ledger.pop(),r=>{r.businessPublicFunctions.find(x=>x.name==='card_runtime_v2_query').config.pop();},
    r=>{r.businessPublicFunctions.find(x=>x.name==='card_runtime_v2_query').config[2]='statement_timeout=15s';},
    r=>{r.businessPublicFunctions.find(x=>x.name==='card_runtime_v1_query').config.push('statement_timeout=12s');},
    r=>{r.businessPublicFunctions.find(x=>x.name==='card_runtime_v2_query').definition+='\n-- drift';}]){
    const copy=structuredClone(raw);mutate(copy);assert.notDeepEqual(validateRuntimeCatalog(copy),[]);
  }
  const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}};freeze(raw);assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.equal(JSON.stringify(raw),before);
});

test('read-budget15 retains exact DTOs and the shared 50s read budget without changing transport caps or global settings',async t=>{
  const h=await createRuntimeHarness(t,{includeReadBudget:true});const{ids}=await seedRuntimeOwner(h,{productCount:130});
  const template=await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate({categories:[{categoryId:'cat',productIds:ids}]})));
  assert.equal(template.productCount,130);assert.deepEqual(await h.run(()=>h.store.getTemplate(h.merchantId,template.id)),template);
  assert.equal((await h.run(()=>h.store.listTemplates(h.merchantId))).items[0].id,template.id);
  assert.equal((await h.run(()=>h.store.listSelectedProducts(h.merchantId,'cat',ids,null))).length,130);
  const result=await h.run(()=>h.store.publishCard(h.merchantId,template.id));assert.equal((await h.pub(()=>h.store.readPublishedCard(result.card))).productCount,130);
  assert.equal((await h.service(()=>h.query.checkReadiness())).migrations.at(-1),'20261201130000');
  assert.equal((await h.db.query("SELECT current_setting('statement_timeout') value")).rows[0].value,'0');
  assert.equal(LINEAR_READ_BUDGET_MS,50000);assert.equal(LINEAR_RUNTIME_RPC_DESCRIPTORS.find(x=>x.name==='card_runtime_v2_query').maxResponseBytes,8*1024*1024);
  assert.throws(()=>createLinearRuntimeQuery({bus:h.bus,timeoutMs:50001}),e=>e.status===503);
});
