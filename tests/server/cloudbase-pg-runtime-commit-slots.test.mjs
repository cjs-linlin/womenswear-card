import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {createRuntimeDatabase,createRuntimeHarness,seedRuntimeOwner,runtimeTemplate,RUNTIME_NOW} from '../support/cloudbase-pg-runtime-harness.mjs';
import {RUNTIME_CATALOG_SQL,validateRuntimeCatalog,RUNTIME_COMMIT_MIGRATION_CONTRACT} from '../../src/server/storage/cloudbase-pg/runtime-schema-contract.mjs';
import {publicationIdentity,publicationFingerprint,snapshotFromSource} from '../../src/server/storage/domain/cards.mjs';
import {LINEAR_RUNTIME_RPC_DESCRIPTORS} from '../../src/server/storage/cloudbase-pg/linear-runtime-registry.mjs';
import {capacitySeedSql,capacityId} from '../cloud/cloudbase-pg-capacity.mjs';
const service=(db,fn)=>db.transaction(async tx=>{await tx.exec("SET LOCAL ROLE service_role;SET LOCAL request.jwt.claim.role='service_role'");return fn(tx);});
const catalog=async db=>(await db.query(RUNTIME_CATALOG_SQL)).rows[0].catalog;
const settings=async db=>(await db.query("SELECT current_setting('default_toast_compression') compression,current_setting('statement_timeout') timeout")).rows[0];
const commit=(h,id,handle,op='publish')=>h.run(()=>h.controls.runWithPublicationOperation(handle,()=>op==='sync'?h.store.syncCards(h.merchantId,id):h.store.publishCard(h.merchantId,id)));
const helper=(h,id,text,fp,snapshot,priv,rid=randomUUID())=>service(h.db,async tx=>(await tx.query('SELECT card_app.cards_v5_revision_slots($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb) id',[h.merchantId,id,rid,text,fp,JSON.stringify(snapshot),JSON.stringify(priv)])).rows[0].id);

test('commit16 exact helper/config/ledger contract is input-pure and preserves prior15 plus immutable13/14/15 SQL',async t=>{
  const old=await createRuntimeDatabase({includeReadBudget:true}),db=await createRuntimeDatabase({includeCommitSlots:true});t.after(()=>old.close());t.after(()=>db.close());
  const before=await catalog(old),raw=await catalog(db),json=JSON.stringify(raw);assert.deepEqual(validateRuntimeCatalog(before),[]);assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.equal(JSON.stringify(raw),json);
  assert.equal(raw.businessPublicFunctions.length,78);assert.equal(raw.functions.length,111);assert.deepEqual(raw.ledger.map(x=>x.version),RUNTIME_COMMIT_MIGRATION_CONTRACT.map(x=>x.version));
  assert.deepEqual(raw.functions.find(x=>x.name==='cards_v1_revision'),before.functions.find(x=>x.name==='cards_v1_revision'));
  const publicCommit=raw.businessPublicFunctions.find(x=>x.name==='card_cards_v2_commit');
  assert.deepEqual(publicCommit.config,['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=35s','default_toast_compression=pglz']);
  assert.ok(!publicCommit.definition.includes('v_expected'));assert.equal((publicCommit.definition.match(/v_canonical::jsonb/g)??[]).length,1);
  assert.ok(publicCommit.definition.includes("v_title:=v_identity#>'{0,company,name}'"));
  assert.ok(publicCommit.definition.indexOf('assert_service_role()')<publicCommit.definition.indexOf("set_config('default_toast_compression','lz4',true)"));
  const slot=raw.functions.find(x=>x.name==='cards_v5_revision_slots');assert.ok(slot.definition.indexOf('pg_advisory_xact_lock')<slot.definition.indexOf('SELECT id,snapshot,private_snapshot'));
  assert.ok(!LINEAR_RUNTIME_RPC_DESCRIPTORS.some(x=>x.name.includes('revision_slots')));
  for(const mutate of [r=>r.ledger.pop(),r=>{r.functions.find(x=>x.name==='cards_v5_revision_slots').definition+='\n--drift';},r=>{r.businessPublicFunctions.find(x=>x.name==='card_cards_v2_commit').config.pop();},r=>{r.businessPublicFunctions.find(x=>x.name==='card_cards_v2_commit').definition+='\n--drift';}]){const copy=structuredClone(raw);mutate(copy);assert.notDeepEqual(validateRuntimeCatalog(copy),[]);}
  for(const[file,sha]of[['20261201120000_card_runtime_linear.sql','5e4a75f831b7f7bb24da2e7fb357f2266a6f9875895b8d1556f2b1c76bfcb6a0'],['20261201123000_card_template_projection.sql','882a472152b1f73febc5a2f383a4a6b68e1582beff20d6f4ef8b63bd261284b8'],['20261201130000_card_runtime_read_budget.sql','72cd1a5a18675dbca9d168f3bc84dcff54feb0827a4b60a855e3407a9b61356a']])assert.equal(createHash('sha256').update(await readFile(new URL('../../cloudbase/migrations/'+file,import.meta.url))).digest('hex'),sha);
});

test('commit16 full1000 first insert keeps original Node canonical/CHECKs/title and pglz fallback with caller GUC restored',async t=>{
  const h=await createRuntimeHarness(t,{includeCommitSlots:true});h.merchantId=randomUUID();await seedRuntimeOwner(h,{productCount:0});const initial=await settings(h.db),prefix='cd1_'+randomBytes(9).toString('hex'),count=1000;
  await h.db.query('UPDATE card_app.merchants SET name=$2 WHERE id=$1',[h.merchantId,prefix]);
  await service(h.db,tx=>tx.exec(capacitySeedSql({prefix,merchantId:h.merchantId}).replace('generate_series(1,181520)','generate_series(1,10520)').replace('generate_series(1,20000)','generate_series(1,1000)')));
  await h.db.exec('ANALYZE card_app.catalog_products;ANALYZE card_app.merchant_media;ANALYZE card_app.catalog_terms;');
  const sections={intro:{selected:true}};for(const section of ['services','series','cases','qualifications'])sections[section]={itemIds:Array.from({length:30},(_,i)=>capacityId(prefix,section,i+1)),limit:null};
  const saved=await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate({name:'模板名与公司不同',sections,categories:[{categoryId:capacityId(prefix,'c',1),productIds:Array.from({length:count},(_,i)=>capacityId(prefix,'p',i+1))}]})));
  const input=await h.run(()=>h.query.ownerInput(h.merchantId,'get',saved.id)),{id:ignored,...body}=input.template,value=snapshotFromSource(body,input.source),text=publicationIdentity(value.snapshot,value.contact,value.questions,value.cardName),fp=publicationFingerprint(text);
  const handle=await h.run(()=>h.controls.prepare(h.merchantId,saved.id,'publish')),result=await commit(h,saved.id,handle);
  assert.equal(result.title,value.snapshot.company.name);assert.notEqual(result.title,body.name);
  const stored=(await h.db.query('SELECT snapshot,private_snapshot,canonical_text,canonical_fingerprint,pg_column_compression(snapshot) compression FROM card_app.card_publications WHERE id=$1',[result.revision])).rows[0];
  assert.equal(stored.canonical_text,text);assert.equal(stored.canonical_fingerprint,fp);assert.deepEqual(stored.snapshot,value.snapshot);assert.deepEqual(stored.private_snapshot,{contact:value.contact,questions:value.questions,cardName:value.cardName});
  const supported=(await h.db.query("SELECT enumvals FROM pg_settings WHERE name='default_toast_compression'")).rows[0].enumvals;assert.equal(stored.compression,supported.includes('lz4')?'lz4':'pglz');
  assert.deepEqual(await settings(h.db),initial);assert.deepEqual(await commit(h,saved.id,handle),result);assert.equal((await h.pub(()=>h.store.readPublishedCard(result.card))).productCount,count);
  const rows=(await h.db.query("SELECT octet_length(result::text) bytes,result FROM card_app.operation_requests WHERE operation='card_cards_v2_intent'")).rows;assert.ok(rows.every(x=>x.bytes<=8192&&!JSON.stringify(x.result).includes('snapshot')));
  const attrs=(await h.db.query("SELECT attname,attcompression,attstorage FROM pg_attribute WHERE attrelid='card_app.card_publications'::regclass AND attname IN ('snapshot','canonical_text') ORDER BY attname")).rows;assert.ok(attrs.every(x=>x.attcompression===''&&x.attstorage==='x'));
});

test('commit16 internal bound slots retain old same-fingerprint/extra-private/legacy-active ordering and PT500 conflict',async t=>{
  const h=await createRuntimeHarness(t,{includeCommitSlots:true});await seedRuntimeOwner(h);const saved=await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate()));
  const input=await h.run(()=>h.query.ownerInput(h.merchantId,'get',saved.id)),{id:ignored,...body}=input.template,value=snapshotFromSource(body,input.source),priv={contact:value.contact,questions:value.questions,cardName:value.cardName},text=publicationIdentity(value.snapshot,value.contact,value.questions,value.cardName),fp=publicationFingerprint(text);
  const original=async()=>service(h.db,async tx=>(await tx.query('SELECT card_app.cards_v1_revision($1,$2,$3,$4,$5,$6::jsonb) id',[h.merchantId,saved.id,randomUUID(),text,fp,JSON.stringify(value)])).rows[0].id);
  const first=await original();assert.equal(await helper(h,saved.id,text,fp,value.snapshot,priv),first);
  await h.db.query("UPDATE card_app.card_publications SET private_snapshot=private_snapshot||'{\"extra\":1}'::jsonb,fingerprint='legacy-one' WHERE id=$1",[first]);
  const active=randomUUID();await h.db.query("INSERT INTO card_app.card_publications SELECT $1,merchant_id,template_id,'legacy-active',snapshot,private_snapshot,canonical_text,canonical_fingerprint FROM card_app.card_publications WHERE id=$2",[active,first]);
  await h.db.query('INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at) VALUES($1,$2,$3,$4,$5)', ['a'.repeat(43),h.merchantId,saved.id,active,new Date(RUNTIME_NOW)]);
  assert.equal(await original(),active);assert.equal(await helper(h,saved.id,text,fp,value.snapshot,priv),active);
  const changedContact={...value.contact,name:'changed'},changedText=publicationIdentity(value.snapshot,changedContact,value.questions,value.cardName);
  await h.db.query("UPDATE card_app.card_publications SET fingerprint=$1,private_snapshot=jsonb_set(private_snapshot,'{contact}',$2::jsonb),canonical_text=$3,canonical_fingerprint=$4 WHERE id=$5",[fp,JSON.stringify(changedContact),changedText,publicationFingerprint(changedText),first]);
  await assert.rejects(original(),e=>e.code==='PT500');await assert.rejects(helper(h,saved.id,text,fp,value.snapshot,priv),e=>e.code==='PT500');
  await assert.rejects(h.run(()=>h.store.publishCard(h.merchantId,saved.id)),e=>e.code==='card_revision_conflict'&&e.status===500);
});

test('commit16 private tuple equivalence preserves SQL NULL/JSON null and ignores only extra private keys',async t=>{
  const db=await createRuntimeDatabase({includeCommitSlots:true});t.after(()=>db.close());const pairs=[
    [{contact:{},questions:[],cardName:'x',extra:1},{contact:{},questions:[],cardName:'x'},true],
    [{contact:{},questions:[]},{contact:{},questions:[],cardName:null},true],[null,{contact:null,questions:null,cardName:null},true],
    [{contact:{name:'a'},questions:[],cardName:'x'},{contact:{name:'b'},questions:[],cardName:'x'},false],
  ];
  for(const[a,b,expected]of pairs){const row=(await db.query(`SELECT
    jsonb_build_array('{}'::jsonb,$1::jsonb->'contact',$1::jsonb->'questions',$1::jsonb->'cardName') IS NOT DISTINCT FROM jsonb_build_array('{}'::jsonb,$2::jsonb->'contact',$2::jsonb->'questions',$2::jsonb->'cardName') original,
    jsonb_build_array($1::jsonb->'contact',$1::jsonb->'questions',$1::jsonb->'cardName') IS NOT DISTINCT FROM jsonb_build_array($2::jsonb->'contact',$2::jsonb->'questions',$2::jsonb->'cardName') slots`,[a===null?null:JSON.stringify(a),JSON.stringify(b)])).rows[0];assert.equal(row.original,expected);assert.equal(row.slots,expected);}
});

test('commit16 first writes still execute original content/hash checks and reject low roles without exposing helper RPC',async t=>{
  const h=await createRuntimeHarness(t,{includeCommitSlots:true});await seedRuntimeOwner(h);const saved=await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate()));
  const input=await h.run(()=>h.query.ownerInput(h.merchantId,'get',saved.id)),{id:ignored,...body}=input.template,value=snapshotFromSource(body,input.source),priv={contact:value.contact,questions:value.questions,cardName:value.cardName},text=publicationIdentity(value.snapshot,value.contact,value.questions,value.cardName);
  const badText=publicationIdentity({...value.snapshot,productCount:42},value.contact,value.questions,value.cardName);
  await assert.rejects(helper(h,saved.id,badText,publicationFingerprint(badText),value.snapshot,priv),e=>e.code==='23514'&&e.constraint==='card_publications_canonical_content_check');
  await assert.rejects(helper(h,saved.id,text,'v2:'+'0'.repeat(64),value.snapshot,priv),e=>e.code==='23514'&&e.constraint==='card_publications_canonical_hash_check');
  for(const claim of ['anon','authenticated',''])await assert.rejects(h.db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE service_role');await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)",[claim]);return tx.query("SELECT card_app.cards_v5_revision_slots('m','t','r','[]','x','{}','{}')");}),e=>e.code==='42501');
  assert.throws(()=>h.bus.callRuntime('cards_v5_revision_slots',{}),e=>e.status===503);assert.equal((await h.db.query('SELECT count(*)::int n FROM card_app.card_publications')).rows[0].n,0);
});

test('commit16 late sync failure restores all pointers/receipt and caller GUC; abort/source/expiry priorities remain controlled',async t=>{
  let now=RUNTIME_NOW;const h=await createRuntimeHarness(t,{includeCommitSlots:true,now:()=>now});await seedRuntimeOwner(h);const initial=await settings(h.db),saved=await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate())),first=await h.run(()=>h.store.publishCard(h.merchantId,saved.id));
  await h.db.query('INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at) SELECT $1,merchant_id,template_id,revision_id,created_at FROM card_app.shared_cards WHERE card=$2',['z'.repeat(43),first.card]);
  await h.db.query("UPDATE card_app.merchants SET profile=jsonb_set(profile,'{name}','\"新版本\"'),data_version=data_version+1 WHERE id=$1",[h.merchantId]);
  const handle=await h.run(()=>h.controls.prepare(h.merchantId,saved.id,'sync'));
  await h.db.exec(`CREATE FUNCTION public.commit16_late_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.operation='card_cards_v2_intent' AND NEW.result->>'state'='committed' THEN PERFORM card_app.business_v1_raise_error('business_source_changed','default');END IF;RETURN NEW;END $$;CREATE TRIGGER commit16_late_failure BEFORE UPDATE ON card_app.operation_requests FOR EACH ROW EXECUTE FUNCTION public.commit16_late_failure();`);
  await assert.rejects(commit(h,saved.id,handle,'sync'),e=>e.code==='business_source_changed');assert.deepEqual(await settings(h.db),initial);
  assert.deepEqual((await h.db.query('SELECT DISTINCT revision_id FROM card_app.shared_cards')).rows,[{revision_id:first.revision}]);assert.equal((await h.db.query('SELECT count(*)::int n FROM card_app.card_publications')).rows[0].n,1);
  assert.equal((await h.run(()=>h.controls.recover(h.merchantId,saved.id,'sync',handle))).state,'prepared');
  await h.db.exec('DROP TRIGGER commit16_late_failure ON card_app.operation_requests;DROP FUNCTION public.commit16_late_failure();');
  await h.run(()=>h.controls.abort(h.merchantId,saved.id,'sync',handle));await assert.rejects(commit(h,saved.id,handle,'sync'),e=>e.code==='runtime_operation_sealed');
  const changed=await h.run(()=>h.controls.prepare(h.merchantId,saved.id,'publish'));await h.db.query('UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=$1',[h.merchantId]);await assert.rejects(commit(h,saved.id,changed),e=>e.code==='business_source_changed');
  const aged=await h.run(()=>h.controls.prepare(h.merchantId,saved.id,'publish'));now+=86400000;await assert.rejects(commit(h,saved.id,aged),e=>e.code==='runtime_operation_expired');assert.deepEqual(await settings(h.db),initial);
});
