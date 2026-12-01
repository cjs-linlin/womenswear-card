import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRuntimeDatabase,createRuntimeHarness,seedRuntimeOwner,runtimeTemplate,RUNTIME_NOW} from '../support/cloudbase-pg-runtime-harness.mjs';
import {RUNTIME_CATALOG_SQL,validateRuntimeCatalog,RUNTIME_PROJECTION_MIGRATION_CONTRACT} from '../../src/server/storage/cloudbase-pg/runtime-schema-contract.mjs';
import {createRuntimeQuery} from '../../src/server/storage/cloudbase-pg/runtime-query.mjs';
import {snapshotFromSource,templateDetail,templateSummary} from '../../src/server/storage/domain/cards.mjs';
const service=(db,fn)=>db.transaction(async tx=>{await tx.exec("SET LOCAL ROLE service_role;SET LOCAL request.jwt.claim.role='service_role'");return fn(tx);});
const projection=(h,value,detail)=>service(h.db,async tx=>(await tx.query('SELECT card_app.cards_v4_template_projection($1,$2::jsonb,$3) value',[h.merchantId,JSON.stringify(value),detail])).rows[0].value);

test('projection14 catalog is exact, repeatable and input-pure; immutable13 and prior version fixtures remain intact',async t=>{
  assert.equal(createHash('sha256').update(await readFile(new URL('../../cloudbase/migrations/20261201120000_card_runtime_linear.sql',import.meta.url))).digest('hex'),'5e4a75f831b7f7bb24da2e7fb357f2266a6f9875895b8d1556f2b1c76bfcb6a0');
  const db=await createRuntimeDatabase({includeProjection:true});t.after(()=>db.close());const raw=(await db.query(RUNTIME_CATALOG_SQL)).rows[0].catalog,before=JSON.stringify(raw);
  assert.equal(raw.businessPublicFunctions.length,78);assert.equal(raw.functions.length,110);assert.equal(raw.ledger.length,14);
  assert.deepEqual(raw.ledger.map(x=>x.version),RUNTIME_PROJECTION_MIGRATION_CONTRACT.map(x=>x.version));
  assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.equal(JSON.stringify(raw),before);
  for(const mutate of [r=>{r.ledger.pop();},r=>{r.functions.find(x=>x.name==='cards_v4_template_projection').definition+='\n--drift';},
    r=>{r.functions.find(x=>x.name==='cards_v3_template_projection').definition+='\n--drift';},r=>{r.businessPublicFunctions.find(x=>x.name==='card_runtime_v2_query').definition+='\n--drift';}]){
    const copy=structuredClone(raw);mutate(copy);assert.notDeepEqual(validateRuntimeCatalog(copy),[]);
  }
  const legacy=await createRuntimeDatabase({includeLinear:true});t.after(()=>legacy.close());assert.deepEqual(validateRuntimeCatalog((await legacy.query(RUNTIME_CATALOG_SQL)).rows[0].catalog),[]);
});

test('projection14 summary/detail preserve the original Node DTO and full candidate media errors at and beyond caps',async t=>{
  const h=await createRuntimeHarness(t,{includeProjection:true});await seedRuntimeOwner(h,{productCount:4});const legacy=createRuntimeQuery({bus:h.bus});
  for(const sections of [{intro:{selected:true},series:{itemIds:['item']}},{intro:{selected:false},qualifications:{itemIds:['qr-only'],limit:1}}])for(const ids of [[],['prod','missing'],['prod','prod1','prod2','prod3']])for(const cap of [null,1,Number.MAX_SAFE_INTEGER]){
    const value=runtimeTemplate({sections,categories:[{categoryId:'cat',productIds:ids,limit:cap}]}),saved=await h.run(()=>h.store.saveTemplate(h.merchantId,'',value));
    const input=await h.run(()=>legacy.ownerInput(h.merchantId,'get',saved.id)),{id:ignored,...template}=input.template,snapshot=snapshotFromSource(template,input.source).snapshot;
    assert.deepEqual(saved,templateDetail(input.template,input.source,snapshot,input.sentCount));
    assert.deepEqual({...await projection(h,value,false),id:saved.id,sentCount:0},templateSummary(input.template,snapshot,0));
    const detail=await projection(h,value,true);assert.deepEqual({...detail,id:saved.id,sentCount:0},saved);
  }
  const value=runtimeTemplate({categories:[{categoryId:'cat',productIds:['prod','prod3'],limit:1}]});
  await h.db.query("UPDATE card_app.catalog_products SET media_ids='[\"qr\"]'::jsonb WHERE id='prod3'");
  assert.equal((await projection(h,value,true)).productCount,0);assert.deepEqual((await projection(h,value,true)).categories[0].productIds,['prod3','prod']);
  // 'prod' lies beyond the cap but the original complete candidate check still rejects it.
  await h.db.query("UPDATE card_app.catalog_products SET media_ids='[\"missing-media\"]'::jsonb WHERE id='prod'");
  for(const detail of [false,true])await assert.rejects(projection(h,value,detail),e=>e.code==='PT400'&&e.message.includes('media_missing_or_kind'));
  await h.db.query("UPDATE card_app.catalog_products SET media_ids='[\"photo\"]'::jsonb WHERE id='prod'");
  await h.db.query("UPDATE card_app.merchant_media SET kind='video',content_type='video/mp4' WHERE id='photo'");
  for(const detail of [false,true])await assert.rejects(projection(h,value,detail),e=>e.code==='PT400'&&e.message.includes('media_missing_or_kind'));
});

test('projection14 summary pages cover 8+ equal-time templates exactly and exclude foreign owner templates',async t=>{
  const h=await createRuntimeHarness(t,{includeProjection:true});await seedRuntimeOwner(h);const ids=[];
  for(let i=0;i<11;i++)ids.push((await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate({name:'模板'+i})))).id);
  await h.db.query("INSERT INTO card_app.merchants(id,name,profile,contact,questionnaire,scene_type,ui_config) SELECT 'projection-foreign','other',profile,contact,questionnaire,scene_type,ui_config FROM card_app.merchants WHERE id=$1",[h.merchantId]);
  await h.db.query('INSERT INTO card_app.card_templates(id,merchant_id,name,selection,updated_at) VALUES($1,$2,$3,$4::jsonb,$5)', ['invisible-template','projection-foreign','不可见',JSON.stringify(runtimeTemplate()),new Date(RUNTIME_NOW)]);
  await h.db.query('UPDATE card_app.card_templates SET updated_at=$1',[new Date(RUNTIME_NOW)]);
  const selector={merchantId:h.merchantId,templateId:null},first=await h.run(()=>h.query.page('owner_template_summaries',selector));
  assert.equal(first.items.length,8);assert.equal(first.done,false);assert.ok(first.items.every(x=>!Object.hasOwn(x,'sections')&&!Object.hasOwn(x,'categories')));
  const last=await h.run(()=>h.query.page('owner_template_summaries',selector,first.version,null,first.after));
  assert.equal(last.items.length,3);assert.equal(last.done,true);assert.deepEqual([...first.items,...last.items].map(x=>x.id),ids.sort());
  assert.deepEqual((await h.run(()=>h.store.listTemplates(h.merchantId))).items.map(x=>x.id),ids);
});

test('projection14 selected-ID computation budget gives two max templates separate complete summary pages',async t=>{
  const h=await createRuntimeHarness(t,{includeProjection:true});await seedRuntimeOwner(h);
  // Legal full selection budget, with mostly absent IDs; all 20k selections
  // still cost validation and must determine the computation page boundary.
  const selected=['prod',...Array.from({length:19999},(_,i)=>'absent_'+String(i).padStart(6,'0'))];
  const ids=[];for(let i=0;i<2;i++)ids.push((await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate({name:'最大选择'+i,categories:[{categoryId:'cat',productIds:selected}]})))).id);
  await h.db.query('UPDATE card_app.card_templates SET updated_at=$1',[new Date(RUNTIME_NOW)]);
  const selector={merchantId:h.merchantId,templateId:null},first=await h.run(()=>h.query.page('owner_template_summaries',selector));
  assert.equal(first.items.length,1);assert.equal(first.done,false);
  const second=await h.run(()=>h.query.page('owner_template_summaries',selector,first.version,null,first.after));
  assert.equal(second.items.length,1);assert.equal(second.done,true);assert.deepEqual([...first.items,...second.items].map(x=>x.id),ids.sort());
  assert.deepEqual((await h.run(()=>h.store.listTemplates(h.merchantId))).items.map(x=>x.id),ids);
});

test('projection14 summary never builds detail categories and same-version visibility changes still reject the whole list',async t=>{
  let mutate=false;const h=await createRuntimeHarness(t,{includeProjection:true,afterRpc:async(name,args)=>{if(mutate&&name==='card_runtime_v2_query'&&args.p_args.dataset==='owner_template_summaries'){mutate=false;await h.db.query('UPDATE card_app.card_templates SET version=version+1 WHERE merchant_id=$1',[h.merchantId]);}}});
  await seedRuntimeOwner(h);const saved=await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate()));
  const original=(await h.db.query("SELECT pg_get_functiondef('card_app.cards_v3_template_projection(text,jsonb)'::regprocedure) def")).rows[0].def;
  await h.db.exec(`CREATE OR REPLACE FUNCTION card_app.cards_v3_template_projection(p_mid text,p_template jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$ BEGIN RAISE EXCEPTION 'DETAIL_NOT_ALLOWED_FOR_SUMMARY';END $$;`);
  assert.equal((await h.run(()=>h.store.listTemplates(h.merchantId))).items[0].id,saved.id);
  await h.db.exec(original);mutate=true;await assert.rejects(h.run(()=>h.store.listTemplates(h.merchantId)),e=>e.code==='runtime_page_changed');
  assert.equal((await h.service(()=>h.query.checkReadiness())).migrations.at(-1),'20261201123000');
});
