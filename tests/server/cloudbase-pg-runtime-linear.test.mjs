import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import {canonicalJson,publicationIdentity,publicationFingerprint,snapshotFromSource,templateDetail,templateSummary,publicProjection} from '../../src/server/storage/domain/cards.mjs';
import {createLinearRuntimeQuery} from '../../src/server/storage/cloudbase-pg/linear-runtime-query.mjs';
import {isLinearPage,LINEAR_RUNTIME_RPC_DESCRIPTORS,LINEAR_MIGRATION_VERSIONS} from '../../src/server/storage/cloudbase-pg/linear-runtime-registry.mjs';
import {createBusinessBus} from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import {createProductionCardExtension} from '../../src/server/storage/cloudbase-pg/production-card-adapter.mjs';
import {createRuntimeQuery} from '../../src/server/storage/cloudbase-pg/runtime-query.mjs';
import {RUNTIME_CATALOG_SQL,validateRuntimeCatalog,RUNTIME_LINEAR_MIGRATION_CONTRACT} from '../../src/server/storage/cloudbase-pg/runtime-schema-contract.mjs';
import {createRuntimeDatabase,createRuntimeHarness,seedRuntimeOwner,runtimeTemplate,RUNTIME_NOW,RUNTIME_OWNER} from '../support/cloudbase-pg-runtime-harness.mjs';
import {capacitySeedSql,capacityId} from '../cloud/cloudbase-pg-capacity.mjs';

const service=(db,fn)=>db.transaction(async tx=>{await tx.exec("SET LOCAL ROLE service_role;SET LOCAL request.jwt.claim.role='service_role'");return fn(tx);});
const saved=(h,body=runtimeTemplate())=>h.run(()=>h.store.saveTemplate(h.merchantId,'',body));
const commit=(h,id,handle,op='publish')=>h.run(()=>h.controls.runWithPublicationOperation(handle,()=>op==='sync'?h.store.syncCards(h.merchantId,id):h.store.publishCard(h.merchantId,id)));
const identity=(h,template)=>service(h.db,async tx=>(await tx.query('SELECT card_app.cards_v3_identity($1,$2::jsonb) value',[h.merchantId,JSON.stringify(template)])).rows[0].value);
const counts=async h=>(await h.db.query('SELECT (SELECT count(*)::int FROM card_app.card_publications) revisions,(SELECT count(*)::int FROM card_app.shared_cards) shares')).rows[0];

test('linear exact 13 ledger/78 public/109 private overlay keeps nine and ten fixtures and immutable applied SQL',async t=>{
  const expected=['07a0b87facd1c39787ffd9e118bbe95091e66119e934728171a79013ff3c6a31','b9d5972a4fd9815136c40488c7cdf70e6dc6646a3c8e59eaea95ebe34dc97d61','56c3fd083909d92bbffa5e29f6d367c8288b931d8372dc3d7dc7d77a4013f1ca'];
  for(const [i,file] of ['20261201090000_card_publication_runtime.sql','20261201091000_card_media_runtime.sql','20261201093000_card_runtime_capacity.sql'].entries())assert.equal(createHash('sha256').update(await readFile(new URL('../../cloudbase/migrations/'+file,import.meta.url))).digest('hex'),expected[i]);
  for(const options of [{},{includeCapacity:true},{includeLinear:true}]) {
    const db=await createRuntimeDatabase(options);t.after(()=>db.close());const raw=(await db.query(RUNTIME_CATALOG_SQL)).rows[0].catalog;
    assert.deepEqual(validateRuntimeCatalog(raw),[]);
    if(!options.includeLinear)continue;
    assert.equal(raw.businessPublicFunctions.length,78);assert.equal(raw.functions.length,109);assert.equal(raw.ledger.length,13);
    assert.deepEqual(raw.ledger.map(x=>x.version),RUNTIME_LINEAR_MIGRATION_CONTRACT.map(x=>x.version));
    for(const mutate of [
      r=>{r.ledger=r.ledger.filter(x=>x.version!=='20261201100100');},
      r=>{r.functions.find(x=>x.name==='cards_v1_revision').definition+='\n-- drift';},
      r=>{r.functions.find(x=>x.name==='cards_v3_identity').definition+='\n-- drift';},
      r=>{r.businessPublicFunctions.find(x=>x.name==='card_cards_v3_prepare').config=['search_path=pg_catalog, pg_temp'];},
      r=>{r.functions.push({...r.functions.find(x=>x.name==='runtime_v2_rows'),arguments:'p_dataset text'});},
    ]){const copy=structuredClone(raw);mutate(copy);assert.notDeepEqual(validateRuntimeCatalog(copy),[]);}
    const overrides=raw.businessPublicFunctions.filter(x=>x.config?.some(v=>v.startsWith('statement_timeout=')));
    assert.deepEqual(overrides.map(x=>x.name).sort(),['card_cards_v2_commit','card_cards_v3_prepare']);
  }
});

test('linear catalog validation repeats on the same input without changing its bytes or rejecting frozen input',async t=>{
  const db=await createRuntimeDatabase({includeLinear:true});t.after(()=>db.close());
  const raw=(await db.query(RUNTIME_CATALOG_SQL)).rows[0].catalog,before=JSON.stringify(raw),original=structuredClone(raw);
  const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex'),beforeHash=digest(raw);
  for(let call=0;call<2;call++) {
    assert.deepEqual(validateRuntimeCatalog(raw),[]);
    assert.deepEqual(raw,original);assert.equal(JSON.stringify(raw),before);assert.equal(digest(raw),beforeHash);
  }
  const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}};
  freeze(raw);assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.equal(digest(raw),beforeHash);
});

test('linear direct canonical and narrow template DTOs equal the original Node oracle for six scenes and QR/limit/title/escape cases',async t=>{
  const h=await createRuntimeHarness(t,{includeLinear:true});await seedRuntimeOwner(h,{productCount:4});
  await h.db.query('UPDATE card_app.catalog_products SET name=$2,sku=$3,description=$4 WHERE merchant_id=$1',[h.merchantId,'名"\\\n\t😀','/\r\b\f😀','述\u0001\u001f\u2028\u2029😀']);
  await h.db.query("UPDATE card_app.catalog_terms SET name=$2 WHERE merchant_id=$1 AND kind='tag'",[h.merchantId,'标"\\\n😀']);
  const legacy=createRuntimeQuery({bus:h.bus});
  const bodies=[runtimeTemplate({categories:[]}),runtimeTemplate({categories:[{categoryId:'cat',productIds:['prod','prod1','prod2','prod3'],limit:2}]}),
    runtimeTemplate({sections:{intro:{selected:false},series:{itemIds:['item'],limit:Number.MAX_SAFE_INTEGER},qualifications:{itemIds:['qr-only']}},categories:[{categoryId:'cat',productIds:['prod','missing'],limit:Number.MAX_SAFE_INTEGER}]})];
  for(const scene of ['merchant','personal'])for(const mode of ['required','optional','off'])for(const body of bodies){
    await service(h.db,tx=>tx.query('UPDATE card_app.merchants SET scene_type=$2,ui_config=$3::jsonb,data_version=data_version+1 WHERE id=$1',[h.merchantId,scene,JSON.stringify({contact:{questionnaireMode:mode}})]));
    const detail=await saved(h,body),input=await h.run(()=>legacy.ownerInput(h.merchantId,'get',detail.id)),{id:ignored,...template}=input.template;
    const value=snapshotFromSource(template,input.source),text=publicationIdentity(value.snapshot,value.contact,value.questions,value.cardName);
    assert.equal(await identity(h,template),text);assert.deepEqual(detail,templateDetail(input.template,input.source,value.snapshot,input.sentCount));
  }
  await h.db.query("UPDATE card_app.catalog_products SET media_ids='[\"qr\"]'::jsonb WHERE id='prod3'");
  const body=runtimeTemplate({categories:[{categoryId:'cat',productIds:['prod','prod3'],limit:1}]});
  const detail=await saved(h,body);assert.equal(detail.productCount,0);assert.deepEqual(detail.categories[0].productIds,['prod3','prod']);
  assert.deepEqual(detail.sections.qualifications,{itemIds:[],limit:null});
  const withQualifications=await saved(h,runtimeTemplate({sections:{qualifications:{itemIds:['qr-only']}}}));
  assert.deepEqual(withQualifications.sections.qualifications.itemIds,['qr-only']);
  const expected=[];
  for(const template of (await h.db.query('SELECT id FROM card_app.card_templates ORDER BY updated_at DESC,id COLLATE "C"')).rows){
    const input=await h.run(()=>legacy.ownerInput(h.merchantId,'get',template.id)),{id,...body}=input.template;expected.push(templateSummary(input.template,snapshotFromSource(body,input.source).snapshot,input.sentCount));
  }
  assert.deepEqual(await h.run(()=>h.store.listTemplates(h.merchantId)),{items:expected});
});

test('linear selected windows merge global topN with interleaved times/tied byte IDs/duplicates, including unbounded selectors',async t=>{
  const h=await createRuntimeHarness(t,{includeLinear:true});const{ids}=await seedRuntimeOwner(h,{productCount:333});
  await h.db.query("UPDATE card_app.catalog_products SET created_at=$2::timestamptz+(length(id)%3)*interval '1 second' WHERE merchant_id=$1",[h.merchantId,new Date(RUNTIME_NOW-86400000)]);
  const input=[...ids.filter((_,i)=>i%2),...ids.filter((_,i)=>!(i%2)),...ids.slice(0,20),'missing','missing'];
  const expected=(await h.db.query('SELECT id FROM card_app.catalog_products WHERE merchant_id=$1 AND NOT archived ORDER BY created_at DESC,id COLLATE "C" DESC LIMIT 170',[h.merchantId])).rows.map(x=>x.id);
  assert.deepEqual((await h.run(()=>h.store.listSelectedProducts(h.merchantId,'cat',input,170))).map(x=>x.id),expected);
  assert.deepEqual(await h.run(()=>h.store.listProductIds(h.merchantId,{}, {productIds:['prod','prod','missing']})),['prod']);
  assert.deepEqual(await h.run(()=>h.store.listProductIds(h.merchantId,{}, {productIds:[]})),[]);
  assert.equal((await h.run(()=>h.store.listProductIds(h.merchantId,{}))).length,333);
  const big=[...Array.from({length:21000},(_,i)=>'missing_'+i),'prod','prod'];
  assert.deepEqual((await h.run(()=>h.store.listSelectedProducts(h.merchantId,'cat',big,2147483647))).map(x=>x.id),['prod']);
  const windows=h.requests.filter(x=>x.name==='card_runtime_v2_query'&&x.parameters.p_args.dataset==='content_selected_products');
  assert.ok(windows.length>160);assert.ok(windows.every(x=>x.parameters.p_args.selector.args.productIds.length<=128));
  assert.ok(h.requests.every(x=>!['card_content_v1_selected_products','card_cards_v1_owner_inputs'].includes(x.name)));
});

test('linear actual medium 1000 full-field metadata path uses no full product reads for get/list/save/refresh/prepare and retains original inline CHECKs',async t=>{
  const sizes=[];const h=await createRuntimeHarness(t,{includeLinear:true,afterRpc(name,args,result){if(name==='card_runtime_v2_query')sizes.push(Buffer.byteLength(JSON.stringify(result)));}});
  h.merchantId=randomUUID();await seedRuntimeOwner(h,{productCount:0});const prefix='cd1_'+randomBytes(9).toString('hex'),count=1000,mediaCount=1520+count*9;
  await h.db.query('UPDATE card_app.merchants SET name=$2 WHERE id=$1',[h.merchantId,prefix]);
  await service(h.db,tx=>tx.exec(capacitySeedSql({prefix,merchantId:h.merchantId}).replace('generate_series(1,181520)',`generate_series(1,${mediaCount})`).replace('generate_series(1,20000)',`generate_series(1,${count})`)));
  await h.db.exec('ANALYZE card_app.catalog_products;ANALYZE card_app.merchant_media;ANALYZE card_app.catalog_terms;');
  const sections={intro:{selected:true}};for(const section of ['services','series','cases','qualifications'])sections[section]={itemIds:Array.from({length:30},(_,i)=>capacityId(prefix,section,i+1)),limit:null};
  const body={name:'完整中样',sections,categories:[{categoryId:capacityId(prefix,'c',1),productIds:Array.from({length:count},(_,i)=>capacityId(prefix,'p',i+1)),limit:null}]};
  const detail=await saved(h,body);assert.equal(detail.productCount,count);assert.equal(detail.categories[0].productIds.length,count);
  await h.run(()=>h.store.refreshTemplate(h.merchantId,detail.id));await h.run(()=>h.store.getTemplate(h.merchantId,detail.id));await h.run(()=>h.store.listTemplates(h.merchantId));
  const handle=await h.run(()=>h.controls.prepare(h.merchantId,detail.id,'publish'));
  assert.equal(h.requests.filter(x=>x.name==='card_runtime_v1_query').length,0);
  assert.ok(h.requests.every(x=>x.parameters.p_args.dataset!=='owner_products'));
  const input=await h.run(()=>h.query.ownerInput(h.merchantId,'get',detail.id)),{id:ignored,...template}=input.template,value=snapshotFromSource(template,input.source);
  const text=publicationIdentity(value.snapshot,value.contact,value.questions,value.cardName);assert.equal(await identity(h,template),text);
  const result=await commit(h,detail.id,handle),stored=(await h.db.query('SELECT canonical_text,canonical_fingerprint FROM card_app.card_publications WHERE id=$1',[result.revision])).rows[0];
  assert.equal(stored.canonical_text,text);assert.equal(stored.canonical_fingerprint,publicationFingerprint(text));
  const card=await h.pub(()=>h.store.readPublishedCard(result.card));assert.equal(card.productCount,count);assert.equal(card.assets.length,mediaCount);assert.deepEqual(card.products,value.snapshot.products);assert.deepEqual(card.assets,value.snapshot.assets);
  assert.equal((await h.pub(()=>h.store.findPublishedProduct(result.card,card.products.at(-1).id))).id,card.products.at(-1).id);
  const rows=(await h.db.query("SELECT result,octet_length(result::text) bytes FROM card_app.operation_requests WHERE operation='card_cards_v2_intent'")).rows;
  assert.ok(rows.every(x=>x.bytes<=8192&&!JSON.stringify(x.result).includes('canonicalText')&&!JSON.stringify(x.result).includes('snapshot')));
  assert.ok(sizes.every(size=>size<=4*1024*1024));
  const checkRows=(await h.db.query("SELECT pg_get_constraintdef(oid) def FROM pg_constraint WHERE conrelid='card_app.card_publications'::regclass AND contype='c'")).rows;
  assert.ok(checkRows.some(x=>x.def.includes('canonical_text')&&x.def.includes('snapshot')));assert.ok(checkRows.some(x=>x.def.includes('sha256')));
});

test('linear first handle/result replay, concurrent same-intent and active legacy reuse survive new session and process reconstruction',async t=>{
  const h=await createRuntimeHarness(t,{includeLinear:true});await seedRuntimeOwner(h);const template=await saved(h),seed={operationId:randomUUID(),issuedAtMs:RUNTIME_NOW};
  const handle=await h.run(()=>h.controls.prepare(h.merchantId,template.id,'publish',seed));
  assert.deepEqual(await h.run(()=>h.controls.prepare(h.merchantId,template.id,'publish',seed)),handle);
  const[first,repeated]=await Promise.all([commit(h,template.id,handle),commit(h,template.id,handle)]);assert.deepEqual(first,repeated);
  await h.db.query("UPDATE card_app.card_publications SET fingerprint='legacy-synthetic' WHERE id=$1",[first.revision]);
  assert.deepEqual(await h.run(()=>h.store.publishCard(h.merchantId,template.id)),first);
  const restarted=createProductionCardExtension(h.bus,{query:createLinearRuntimeQuery({bus:h.bus})});
  await h.db.query("INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at) VALUES($1,$2,'runtime-open',$3,$4)",['b'.repeat(64),RUNTIME_OWNER.appId,new Date(RUNTIME_NOW),new Date(RUNTIME_NOW+86400000)]);
  assert.deepEqual((await h.runtime.runWithContext({actor:{...RUNTIME_OWNER,tokenDigest:'b'.repeat(64)}},()=>restarted.controls.recover(h.merchantId,template.id,'publish',handle))).result,first);
  await h.db.query('UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=$1',[h.merchantId]);
  assert.deepEqual(await commit(h,template.id,handle),first);assert.deepEqual(await counts(h),{revisions:1,shares:1});
});

test('linear legacy index filtering retains active-earliest priority and full v2 content conflicts',async t=>{
  const h=await createRuntimeHarness(t,{includeLinear:true});await seedRuntimeOwner(h);const template=await saved(h),first=await h.run(()=>h.store.publishCard(h.merchantId,template.id));
  await h.db.query("UPDATE card_app.card_publications SET fingerprint='legacy-one' WHERE id=$1",[first.revision]);
  const active=randomUUID(),inactive=randomUUID(),preferred='a'.repeat(43);
  for(const[id,fp]of[[active,'legacy-two'],[inactive,'legacy-inactive']])await h.db.query(`INSERT INTO card_app.card_publications(id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,canonical_text,canonical_fingerprint)
    SELECT $1,merchant_id,template_id,$2,snapshot,private_snapshot,canonical_text,canonical_fingerprint FROM card_app.card_publications WHERE id=$3`,[id,fp,first.revision]);
  await h.db.query('INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at) SELECT $1,merchant_id,template_id,$2,created_at-interval \'1 second\' FROM card_app.shared_cards WHERE card=$3',[preferred,active,first.card]);
  const reused=await h.run(()=>h.store.publishCard(h.merchantId,template.id));assert.equal(reused.revision,active);assert.equal(reused.card,preferred);
  await h.db.query("UPDATE card_app.merchants SET profile=jsonb_set(profile,'{name}','\"新内容\"'),data_version=data_version+1 WHERE id=$1",[h.merchantId]);
  const handle=await h.run(()=>h.controls.prepare(h.merchantId,template.id,'publish'));
  const fp=(await h.db.query("SELECT result#>>'{intent,fingerprint}' fp FROM card_app.operation_requests WHERE request_id=$1 AND operation='card_cards_v2_intent'",[handle.operationId])).rows[0].fp;
  await h.db.query('UPDATE card_app.card_publications SET fingerprint=$1 WHERE id=$2',[fp,first.revision]);
  await assert.rejects(commit(h,template.id,handle),e=>e.code==='card_revision_conflict');assert.deepEqual(await counts(h),{revisions:3,shares:2});
});

test('linear lost committed response recovers original intent and source changes/abort/expiry never create a publication',async t=>{
  let lost=true,now=RUNTIME_NOW;
  const h=await createRuntimeHarness(t,{includeLinear:true,now:()=>now,afterRpc(name){if(name==='card_cards_v2_commit'&&lost){lost=false;throw Error('synthetic lost result');}}});
  await seedRuntimeOwner(h);const template=await saved(h);const result=await h.run(()=>h.store.publishCard(h.merchantId,template.id));assert.ok(result.card);
  assert.equal(h.requests.filter(x=>x.name==='card_cards_v3_prepare').length,1);assert.equal(h.requests.filter(x=>x.name==='card_cards_v2_recover').length,1);
  const changed=await h.run(()=>h.controls.prepare(h.merchantId,template.id,'publish'));
  await h.db.query('UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=$1',[h.merchantId]);
  await assert.rejects(commit(h,template.id,changed),e=>e.code==='business_source_changed');
  await h.run(()=>h.controls.abort(h.merchantId,template.id,'publish',changed));await assert.rejects(commit(h,template.id,changed),e=>e.code==='runtime_operation_sealed');
  const aged=await h.run(()=>h.controls.prepare(h.merchantId,template.id,'publish'));now+=86400000;await assert.rejects(commit(h,template.id,aged),e=>e.code==='runtime_operation_expired');
  assert.deepEqual(await counts(h),{revisions:1,shares:1});
});

test('linear sync with no active link preserves zero-result semantics without reading unrelated damaged source',async t=>{
  const h=await createRuntimeHarness(t,{includeLinear:true});await seedRuntimeOwner(h);const template=await saved(h);
  await h.db.query("UPDATE card_app.merchants SET profile='{\"name\":null}'::jsonb,data_version=data_version+1 WHERE id=$1",[h.merchantId]);
  const start=h.requests.length;assert.deepEqual(await h.run(()=>h.store.syncCards(h.merchantId,template.id)),{updated:0,revision:null});
  assert.deepEqual(h.requests.slice(start).map(x=>x.name),['card_cards_v3_prepare','card_cards_v2_commit']);assert.deepEqual(await counts(h),{revisions:0,shares:0});
});

test('linear late failure rolls all active sync pointers, revision and first receipt back together',async t=>{
  const h=await createRuntimeHarness(t,{includeLinear:true});await seedRuntimeOwner(h);const template=await saved(h),first=await h.run(()=>h.store.publishCard(h.merchantId,template.id));
  await h.db.query('INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at) SELECT $1,merchant_id,template_id,revision_id,created_at FROM card_app.shared_cards WHERE card=$2',['z'.repeat(43),first.card]);
  await h.db.query("UPDATE card_app.merchants SET profile=jsonb_set(profile,'{name}','\"第二版\"'),data_version=data_version+1 WHERE id=$1",[h.merchantId]);
  const handle=await h.run(()=>h.controls.prepare(h.merchantId,template.id,'sync'));
  await h.db.exec(`CREATE FUNCTION public.linear_late_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.operation='card_cards_v2_intent' AND NEW.result->>'state'='committed' THEN PERFORM card_app.business_v1_raise_error('business_source_changed','default'); END IF;RETURN NEW;END $$;
    CREATE TRIGGER linear_late_failure BEFORE UPDATE ON card_app.operation_requests FOR EACH ROW EXECUTE FUNCTION public.linear_late_failure();`);
  await assert.rejects(commit(h,template.id,handle,'sync'),e=>e.code==='business_source_changed');
  assert.deepEqual((await h.db.query('SELECT DISTINCT revision_id FROM card_app.shared_cards')).rows,[{revision_id:first.revision}]);assert.deepEqual(await counts(h),{revisions:1,shares:2});
  assert.equal((await h.run(()=>h.controls.recover(h.merchantId,template.id,'sync',handle))).state,'prepared');
  await h.db.exec('DROP TRIGGER linear_late_failure ON card_app.operation_requests;DROP FUNCTION public.linear_late_failure();');
  const changed=await commit(h,template.id,handle,'sync');assert.equal(changed.updated,2);assert.deepEqual(await commit(h,template.id,handle,'sync'),changed);
});

test('linear lock-after-build gates re-read source, owner and sealed intent before any visible write',async t=>{
  const h=await createRuntimeHarness(t,{includeLinear:true});await seedRuntimeOwner(h);const template=await saved(h),handle=await h.run(()=>h.controls.prepare(h.merchantId,template.id,'publish'));
  const original=(await h.db.query("SELECT pg_get_functiondef('card_app.cards_v3_identity(text,jsonb)'::regprocedure) def")).rows[0].def;
  await h.db.exec(original.replace('card_app.cards_v3_identity','card_app.linear_original_identity')+';GRANT EXECUTE ON FUNCTION card_app.linear_original_identity(text,jsonb) TO service_role;');
  const replace=action=>h.db.exec(`CREATE OR REPLACE FUNCTION card_app.cards_v3_identity(p_mid text,p_template jsonb) RETURNS text LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,pg_temp AS $$
    DECLARE value text;BEGIN PERFORM card_app.assert_service_role();value:=card_app.linear_original_identity(p_mid,p_template);${action}RETURN value;END $$;`);
  await replace('UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=p_mid;');
  await assert.rejects(commit(h,template.id,handle),e=>e.code==='business_source_changed');
  await assert.rejects(h.run(()=>h.controls.prepare(h.merchantId,template.id,'publish')),e=>e.code==='business_source_changed');
  await replace(`UPDATE card_app.operation_requests SET result=result||'{"state":"aborted"}'::jsonb WHERE request_id='${handle.operationId}' AND operation='card_cards_v2_intent';`);
  await assert.rejects(commit(h,template.id,handle),e=>e.code==='runtime_operation_sealed');
  await replace('UPDATE card_app.merchants SET enabled=false WHERE id=p_mid;');
  await assert.rejects(commit(h,template.id,handle),e=>e.status===403);
  assert.deepEqual(await counts(h),{revisions:0,shares:0});assert.equal((await h.run(()=>h.controls.recover(h.merchantId,template.id,'publish',handle))).state,'prepared');
  await h.db.exec(original);
  const result=await commit(h,template.id,handle);assert.ok(result.card);
});

test('linear fixed product/asset window envelopes cover worst legal JSON escaping under the unchanged 4MiB ceiling',()=>{
  // IDs in selected product arrays are the original ASCII [A-Za-z0-9_-] IDs.
  // Every free UTF16 unit can require six JSON bytes; sourceMediaId is allowed
  // the conservative six-byte bound too. Key/number/punctuation margins below
  // exceed the exact serialized overhead, rather than fixture averages.
  const quotedAsciiId=128+2,quotedText=n=>6*n+2;
  const asset=quotedAsciiId+quotedText(128)+200;
  const contentProduct=quotedAsciiId+quotedText(100)+quotedText(80)+quotedText(1000)+quotedAsciiId
    +30*(quotedAsciiId+2)+9*(quotedAsciiId+2)+9*(asset+2)+300;
  const publishedProduct=quotedAsciiId+quotedText(100)+quotedText(80)+quotedText(1000)+quotedAsciiId+quotedText(40)
    +9*(quotedAsciiId+2)+30*(quotedText(40)+2)+300;
  assert.ok(128*(Math.max(contentProduct,publishedProduct)+150)+65536<4*1024*1024);
  const publicAsset=quotedAsciiId+200;assert.ok(8192*(publicAsset+60)+65536<4*1024*1024);
});

test('linear strict selectors/cursors/versions and missing/wrong-kind media preserve controlled errors',async t=>{
  const h=await createRuntimeHarness(t,{includeLinear:true});await seedRuntimeOwner(h);const template=await saved(h);
  const args={dataset:'content_selected_products',selector:{merchantId:h.merchantId,args:{categoryId:'cat',productIds:['prod'],limit:null}},version:null,window:{start:0,count:1},after:null};
  for(const bad of [{...args,extra:true},{...args,selector:{...args.selector,extra:true}},{...args,window:{start:0,count:129}},{...args,after:['bad','prod']},
    {...args,selector:{...args.selector,args:{...args.selector.args,productIds:Array(129).fill('prod')}}}])await assert.rejects(h.run(()=>h.bus.callRuntime('card_runtime_v2_query',bad)),e=>e.code==='business_rpc_invalid');
  await assert.rejects(h.pub(()=>h.query.content(h.merchantId,'selected_products',{categoryId:'cat',productIds:['prod'],limit:null})),e=>e.status===401);
  await assert.rejects(h.run(()=>h.controls.prepare(h.merchantId,template.id,'publish',{operationId:randomUUID(),issuedAtMs:RUNTIME_NOW-600000})),e=>e.code==='runtime_operation_expired');
  await h.db.query("UPDATE card_app.merchant_media SET kind='video',content_type='video/mp4' WHERE id='photo'");
  await assert.rejects(h.run(()=>h.controls.prepare(h.merchantId,template.id,'publish')),e=>e.code==='invalid_input');
  assert.deepEqual(await counts(h),{revisions:0,shares:0});
});

test('linear invalidation cancels queued windows and never returns a mixed version or revoked public view',async t=>{
  let mutate=false,revoke=false,mutateTemplate=false,mutateList=false,card,templateId;
  const h=await createRuntimeHarness(t,{includeLinear:true,afterRpc:async(name,args)=>{
    if(mutate&&name==='card_runtime_v2_query'&&args.p_args.dataset==='content_selected_products'){mutate=false;await h.db.query('UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=$1',[h.merchantId]);}
    if(mutateTemplate&&name==='card_runtime_v2_query'&&args.p_args.dataset==='owner_products'){mutateTemplate=false;await h.db.query('UPDATE card_app.card_templates SET version=version+1 WHERE id=$1',[templateId]);}
    if(mutateList&&name==='card_runtime_v2_query'&&args.p_args.dataset==='owner_template_summaries'){mutateList=false;await h.db.query('UPDATE card_app.shared_cards SET active=false WHERE card=$1',[card]);}
    if(revoke&&name==='card_runtime_v2_query'&&args.p_args.dataset==='public_manifest'){revoke=false;await h.db.query('UPDATE card_app.shared_cards SET active=false WHERE card=$1',[card]);}
  }});
  const{ids}=await seedRuntimeOwner(h,{productCount:400});const template=await saved(h,runtimeTemplate({categories:[{categoryId:'cat',productIds:ids}]}));
  templateId=template.id;mutateTemplate=true;await assert.rejects(h.run(()=>h.query.ownerInput(h.merchantId,'get',template.id)),e=>e.code==='runtime_page_changed');
  mutate=true;await assert.rejects(h.run(()=>h.store.listSelectedProducts(h.merchantId,'cat',ids,null)),e=>e.code==='runtime_page_changed');
  const published=await h.run(()=>h.store.publishCard(h.merchantId,template.id));card=published.card;
  mutateList=true;await assert.rejects(h.run(()=>h.store.listTemplates(h.merchantId)),e=>e.code==='runtime_page_changed');
  await h.db.query('UPDATE card_app.shared_cards SET active=true WHERE card=$1',[card]);revoke=true;
  await assert.rejects(h.pub(()=>h.store.readPublishedCard(card)),e=>e.code==='card_not_found');
});

test('linear one queue enforces global concurrency two and full owner source retains selections beyond publication limit',async t=>{
  const h=await createRuntimeHarness(t,{includeLinear:true});const{ids}=await seedRuntimeOwner(h,{productCount:400});const template=await saved(h,runtimeTemplate({categories:[{categoryId:'cat',productIds:ids,limit:1}]}));
  let active=0,max=0;const query=createLinearRuntimeQuery({bus:{...h.bus,async callRuntime(...args){active++;max=Math.max(max,active);try{await new Promise(r=>setTimeout(r,2));return await h.bus.callRuntime(...args);}finally{active--;}}}});
  const source=await h.run(()=>query.ownerInput(h.merchantId,'get',template.id));assert.equal(source.source.products.length,400);assert.equal(source.template.categories[0].productIds.length,400);assert.equal(max,2);assert.equal(active,0);
});

test('linear shared deadline aborts in-flight RPC/retries and combines outer cancellation before any new write',async()=>{
  const signals=[];const runtime=createBusinessBus({descriptors:LINEAR_RUNTIME_RPC_DESCRIPTORS,client:{async rpc(name,args,options){signals.push(options.signal);return new Promise((resolve,reject)=>{options.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});});}}});
  try{
    const query=createLinearRuntimeQuery({bus:runtime.bus,timeoutMs:25});const start=performance.now();
    await assert.rejects(runtime.runWithContext({actor:{kind:'service'}},()=>query.checkReadiness()),e=>e.status===503);assert.ok(performance.now()-start<1000);assert.ok(signals[0].aborted);
    const activeOuter=new AbortController();const active=runtime.runWithContext({actor:{kind:'service'},signal:activeOuter.signal},()=>createLinearRuntimeQuery({bus:runtime.bus,timeoutMs:1000}).checkReadiness());
    setTimeout(()=>activeOuter.abort(),5);await assert.rejects(active,e=>e.status===503);assert.ok(signals.at(-1).aborted);
    const outer=new AbortController();outer.abort();const before=signals.length;
    await assert.rejects(runtime.runWithContext({actor:RUNTIME_OWNER,signal:outer.signal},()=>runtime.bus.callRuntime('card_cards_v3_prepare',{})),e=>e.status===503);assert.equal(signals.length,before);
    assert.throws(()=>runtime.bus.callRuntime('card_runtime_v2_query',{}, {signal:{}}),e=>e.code==='business_rpc_invalid');
    const ignored=createLinearRuntimeQuery({timeoutMs:15,bus:{callRuntime:()=>new Promise(()=>{})}});
    await assert.rejects(ignored.checkReadiness(),e=>e.status===503);
  }finally{await runtime.close();}
});

test('linear protocol validator rejects range overlap/extra fields and factory capability never falls back after RPC failure',async()=>{
  const calls=[];const query=createLinearRuntimeQuery({bus:{callRuntime:async(name)=>{calls.push(name);throw Error('unsupported synthetic endpoint');}}});
  await assert.rejects(query.checkReadiness());assert.deepEqual(calls,['card_runtime_v2_query']);
  const page={v:2,dataset:'readiness',version:{kind:'readiness'},window:null,items:[{ready:true,migrations:LINEAR_MIGRATION_VERSIONS,rpcCount:78}],after:null,done:true};
  assert.equal(isLinearPage(page),true);assert.equal(isLinearPage({...page,extra:true}),false);assert.equal(isLinearPage({...page,items:[{...page.items[0],rpcCount:76}]}),false);
  assert.throws(()=>createProductionCardExtension({callRuntime(){}},{query:{capability:'linear-v2'}}),e=>e.status===503);
});
