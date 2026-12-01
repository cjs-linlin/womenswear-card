import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRuntimeDatabase,createRuntimeHarness,seedRuntimeOwner,runtimeTemplate,RUNTIME_NOW} from '../support/cloudbase-pg-runtime-harness.mjs';
import {RUNTIME_CATALOG_SQL,validateRuntimeCatalog,RUNTIME_TEMPLATE_VISIBILITY_MIGRATION_CONTRACT} from '../../src/server/storage/cloudbase-pg/runtime-schema-contract.mjs';
import {TEMPLATE_VISIBILITY_BASE_DEFINITIONS} from '../../src/server/storage/cloudbase-pg/template-visibility-schema-contract.mjs';
import {isRuntimeVersion} from '../../src/server/storage/cloudbase-pg/runtime-registry.mjs';
const catalog=async db=>(await db.query(RUNTIME_CATALOG_SQL)).rows[0].catalog;
const all=r=>[...r.functions,...r.businessPublicFunctions];
const key=f=>`${f.schema}.${f.name}(${f.arguments})`;
const changed=e=>e.code==='runtime_page_changed'&&e.status===409;
const selector=h=>({merchantId:h.merchantId,templateId:null});
const v2=(h,version=null,after=null)=>h.run(()=>h.query.page('owner_template_summaries',selector(h),version,null,after));
const v1=(h,version=null)=>h.run(()=>h.bus.callRuntime('card_runtime_v1_query',{dataset:'owner_templates',selector:{merchantId:h.merchantId,mode:'list',templateId:null,draft:null},version,after:null}));
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
const snapshotCall='pg_catalog.pg_current_snapshot()::text';
const tokenPattern=/\(SELECT 'owner-list-v1:'[^]*?FROM card_app\.card_templates t WHERE t\.merchant_id=(?:v_merchant\.id|mid)\)/;

test('visibility19 overlays only the two narrow list branches and ledger, preserving18 bodies, GUCs, ACLs and exact catalog purity',async t=>{
  const old=await createRuntimeDatabase({includeLockBudget:true}),db=await createRuntimeDatabase({includeTemplateVisibility:true});t.after(()=>old.close());t.after(()=>db.close());
  const before=await catalog(old),raw=await catalog(db),original=JSON.stringify(raw);assert.deepEqual(validateRuntimeCatalog(before),[]);assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.equal(JSON.stringify(raw),original);
  assert.equal(before.ledger.length,18);assert.equal(raw.ledger.length,19);assert.equal(raw.businessPublicFunctions.length,78);assert.equal(raw.functions.length,111);assert.deepEqual(raw.ledger.map(x=>x.version),RUNTIME_TEMPLATE_VISIBILITY_MIGRATION_CONTRACT.map(x=>x.version));
  const previous=new Map(all(before).map(f=>[key(f),f]));
  for(const f of all(raw)){
    const prior=previous.get(key(f));assert.ok(prior,key(f));
    if(Object.hasOwn(TEMPLATE_VISIBILITY_BASE_DEFINITIONS,key(f))){
      assert.equal(TEMPLATE_VISIBILITY_BASE_DEFINITIONS[key(f)],prior.definition);const{definition:ignored1,...metadata}=f,{definition:ignored2,...oldMetadata}=prior;assert.deepEqual(metadata,oldMetadata);
      const token=f.definition.match(tokenPattern)?.[0];assert.ok(token);assert.ok(!/selection|snapshot|canonical|productIds/.test(token));assert.equal(f.definition.includes(snapshotCall),false);
      let restored=f.definition.replace(tokenPattern,snapshotCall);if(f.name==='card_runtime_v1_query')restored=restored.replace(',"20261201150000"]',']');
      assert.equal(restored,prior.definition,`${f.name} exact authorized body delta`);
    }else assert.deepEqual(f,prior,key(f));
  }
  for(const field of ['schemas','relations','tables','sequences','defaultAcl','identityPublicFunctions'])assert.deepEqual(raw[field],before[field],field);
  const find=(r,name)=>all(r).find(f=>f.name===name),cases={
    missingLedger:r=>r.ledger.pop(),missing18:r=>{r.ledger=r.ledger.filter(x=>x.version!=='20261201143000');},wrongMarker:r=>{r.ledger.at(-1).name='unknown';},duplicateLedger:r=>r.ledger.push(structuredClone(r.ledger.at(-1))),
    foreignScope:r=>{const f=find(r,'card_runtime_v2_query');f.definition=f.definition.replace('s.merchant_id=mid AND s.template_id=t.id','s.template_id=t.id');},
    wrongTag:r=>{find(r,'card_runtime_v2_query').definition=find(r,'card_runtime_v2_query').definition.replace('owner-list-v1:','owner-list-v2:');},
    wrongEpoch:r=>{find(r,'card_runtime_v1_query').definition=find(r,'card_runtime_v1_query').definition.replace('EXTRACT(EPOCH FROM t.updated_at)','t.updated_at::text');},
    extraReadGuc:r=>find(r,'card_runtime_v2_query').config.push('lock_timeout=30s'),
    duplicateReadGuc:r=>find(r,'card_runtime_v2_query').config.push('statement_timeout=12s'),
    wrongSignature:r=>{find(r,'card_runtime_v2_query').arguments='p_context jsonb';},
    writeGuc:r=>{find(r,'card_cards_v2_commit').config[2]='statement_timeout=46s';},
    wrongAcl:r=>find(r,'card_runtime_v2_query').acl.push({grantee:'anon',privilege:'EXECUTE',grantable:false}),
    extraPrivate:r=>r.functions.push({...r.functions[0],name:'unexpected_visibility_helper'})
  };
  for(const[name,mutate]of Object.entries(cases)){const copy=structuredClone(raw);mutate(copy);const json=JSON.stringify(copy);assert.notDeepEqual(validateRuntimeCatalog(copy),[],name);assert.equal(JSON.stringify(copy),json,name+' input unchanged');}
  freeze(raw);assert.deepEqual(validateRuntimeCatalog(raw),[]);assert.equal(JSON.stringify(raw),original);
  for(const[file,hash]of[['20261201123000_card_template_projection.sql','882a472152b1f73febc5a2f383a4a6b68e1582beff20d6f4ef8b63bd261284b8'],['20261201140000_card_gateway_write_budget.sql','cfb0dcff64a66434adae435bce287b7977c74651eb188b9660999089b047275e'],['20261201143000_card_gateway_lock_budget.sql','7cbd9ba386a87696894e9f552df26b6d0dd52250a891f222590f2347f5f7b6c1']])assert.equal(createHash('sha256').update(await readFile(new URL('../../cloudbase/migrations/'+file,import.meta.url))).digest('hex'),hash);
});

test('visibility19 typed tag is exact and owner-list-only while the prior snapshot fixture shape remains accepted',()=>{
  const owner={kind:'owner',merchantId:'m',dataVersion:0,templateId:null,templateVersion:null},valid='owner-list-v1:'+'a'.repeat(64);
  assert.equal(isRuntimeVersion({...owner,visibility:valid}),true);assert.equal(isRuntimeVersion({...owner,visibility:'781:782:781,780'}),true);assert.equal(isRuntimeVersion({...owner,templateId:'t',templateVersion:0,visibility:'1:2:'}),true);
  for(const visibility of ['owner-list-v2:'+'a'.repeat(64),'OWNER-LIST-V1:'+'a'.repeat(64),'owner-list-v1:'+'A'.repeat(64),'owner-list-v1:'+'a'.repeat(63),'owner-list-v1:'+'a'.repeat(65),valid+'\n',' '+valid,'',null,{}])assert.equal(isRuntimeVersion({...owner,visibility}),false);
  for(const patch of [{templateId:'t'},{templateVersion:0},{kind:'content'},{kind:'public'},{unexpected:true}])assert.equal(isRuntimeVersion({...owner,...patch,visibility:valid}),false);
});

test('visibility19 empty and8+1/20k-selection pages survive unrelated XIDs, foreign rows and final fences with stable timezones',async t=>{
  let inject=false,intentTemplate=null,h;h=await createRuntimeHarness(t,{includeTemplateVisibility:true,afterRpc:async(name,p)=>{if(name==='card_runtime_v2_query'&&p.p_args.dataset==='owner_template_summaries'){
    if(inject)await h.db.query('SELECT pg_current_xact_id()::text');
    if(intentTemplate!==null){const id=intentTemplate;intentTemplate=null;await h.run(()=>h.controls.prepare(h.merchantId,id,'publish'));}
  }}});await seedRuntimeOwner(h);
  const empty=await v2(h);assert.deepEqual(empty.items,[]);assert.equal(empty.version.visibility,(await v1(h)).version.visibility);await h.db.query('SELECT pg_current_xact_id()::text');assert.deepEqual((await v2(h,empty.version)).items,[]);inject=true;assert.deepEqual(await h.run(()=>h.store.listTemplates(h.merchantId)),{items:[]});inject=false;
  const ids=[];for(let i=0;i<9;i++)ids.push((await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate({name:`模板${i} " \\ 😀`})))).id);
  await h.db.query('UPDATE card_app.card_templates SET updated_at=$1 WHERE merchant_id=$2',[new Date(RUNTIME_NOW),h.merchantId]);
  const first=await v2(h),legacy=await v1(h);assert.equal(first.items.length,8);assert.equal(first.done,false);assert.equal(first.version.visibility,legacy.version.visibility);
  await h.db.query('SELECT pg_current_xact_id()::text');
  await h.db.query("INSERT INTO card_app.merchants(id,name,profile,contact,questionnaire,scene_type,ui_config) SELECT 'visibility-foreign','other',profile,contact,questionnaire,scene_type,ui_config FROM card_app.merchants WHERE id=$1",[h.merchantId]);
  await h.db.query("INSERT INTO card_app.card_templates(id,merchant_id,name,selection,updated_at) SELECT 'visibility-foreign-template','visibility-foreign','外商户',selection,updated_at FROM card_app.card_templates WHERE id=$1",[ids[0]]);
  await h.db.exec("UPDATE card_app.card_templates SET version=version+1 WHERE merchant_id='visibility-foreign';SET TIME ZONE 'Asia/Shanghai';SET DateStyle='SQL, DMY'");
  const second=await v2(h,first.version,first.after);assert.equal(second.items.length,1);assert.equal(second.done,true);assert.deepEqual([...first.items,...second.items].map(x=>x.id),ids.sort());assert.equal((await v1(h,legacy.version)).version.visibility,first.version.visibility);
  await h.db.exec("SET TIME ZONE 'America/New_York';SET DateStyle='ISO, MDY'");assert.equal((await v2(h,first.version)).version.visibility,first.version.visibility);
  inject=true;intentTemplate=ids[0];assert.deepEqual((await h.run(()=>h.store.listTemplates(h.merchantId))).items.map(x=>x.id),ids);inject=false;
  await h.db.query('DELETE FROM card_app.card_templates WHERE merchant_id=$1',[h.merchantId]);
  const selected=['prod',...Array.from({length:19999},(_,i)=>'absent_'+String(i).padStart(6,'0'))],maxIds=[];
  for(let i=0;i<2;i++)maxIds.push((await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate({name:'最大选择'+i,categories:[{categoryId:'cat',productIds:selected}]})))).id);
  await h.db.query('UPDATE card_app.card_templates SET updated_at=$1 WHERE merchant_id=$2',[new Date(RUNTIME_NOW),h.merchantId]);
  const maxFirst=await v2(h);assert.equal(maxFirst.items.length,1);assert.equal(maxFirst.done,false);await h.db.query('SELECT pg_current_xact_id()::text');const maxLast=await v2(h,maxFirst.version,maxFirst.after);assert.equal(maxLast.items.length,1);assert.equal(maxLast.done,true);
  inject=true;assert.deepEqual((await h.run(()=>h.store.listTemplates(h.merchantId))).items.map(x=>x.id),maxIds.sort());
});

test('visibility19 both SQL protocols reject real template version/name/microsecond/phantom and merchant source changes at unchanged dataVersion',async t=>{
  const h=await createRuntimeHarness(t,{includeTemplateVisibility:true});await seedRuntimeOwner(h);const saved=await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate()));
  async function detect(mutate,{dataChange=false}={}){
    const a=await v1(h),b=await v2(h);await mutate();assert.equal(a.version.visibility,b.version.visibility);
    await assert.rejects(v1(h,a.version),changed);await assert.rejects(v2(h,b.version),changed);
    const current=await v2(h);if(!dataChange){assert.equal(current.version.dataVersion,b.version.dataVersion);assert.notEqual(current.version.visibility,b.version.visibility);}else assert.notEqual(current.version.dataVersion,b.version.dataVersion);
  }
  await detect(()=>h.db.query('UPDATE card_app.card_templates SET version=version+1 WHERE id=$1',[saved.id]));
  await detect(()=>h.db.query('UPDATE card_app.card_templates SET name=$2 WHERE id=$1',[saved.id,'仅名称 " \\ 😀']));
  await detect(()=>h.db.query("UPDATE card_app.card_templates SET updated_at=updated_at+interval '0.000001 second' WHERE id=$1",[saved.id]));
  await detect(()=>h.run(()=>h.store.saveTemplate(h.merchantId,saved.id,runtimeTemplate({name:'实际保存'}))));
  await detect(()=>h.run(()=>h.store.refreshTemplate(h.merchantId,saved.id)));
  let phantom;await detect(async()=>{phantom=await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate({name:'新增成员'})));});
  await detect(()=>h.db.query('DELETE FROM card_app.card_templates WHERE id=$1',[phantom.id]));
  await detect(()=>h.db.query('UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=$1',[h.merchantId]),{dataChange:true});
  assert.equal((await h.service(()=>h.query.checkReadiness())).migrations.at(-1),'20261201150000');
});

test('visibility19 binds activeSentCount per template while count-preserving sync and first receipts stay stable',async t=>{
  const h=await createRuntimeHarness(t,{includeTemplateVisibility:true});await seedRuntimeOwner(h);const saved=await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate()));
  const versions=async()=>({a:(await v1(h)).version,b:(await v2(h)).version});
  const rejects=async old=>{await assert.rejects(v1(h,old.a),changed);await assert.rejects(v2(h,old.b),changed);};
  const stable=async old=>{assert.deepEqual((await v1(h,old.a)).version,old.a);assert.deepEqual((await v2(h,old.b)).version,old.b);};
  const before=await versions(),handle=await h.run(()=>h.controls.prepare(h.merchantId,saved.id,'publish'));
  const first=await h.run(()=>h.controls.runWithPublicationOperation(handle,()=>h.store.publishCard(h.merchantId,saved.id)));await rejects(before);
  const after=await versions();assert.deepEqual(await h.run(()=>h.controls.runWithPublicationOperation(handle,()=>h.store.publishCard(h.merchantId,saved.id))),first);await stable(after);
  assert.deepEqual(await h.run(()=>h.store.publishCard(h.merchantId,saved.id)),first);await stable(after);
  await h.run(()=>h.store.saveCompany(h.merchantId,{name:'同步后的公司',description:''}));const beforeSync=await versions(),sync=await h.run(()=>h.store.syncCards(h.merchantId,saved.id));assert.equal(sync.updated,1);assert.notEqual(sync.revision,first.revision);await stable(beforeSync);
  const inactive=await versions();await h.db.query("INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at,active) SELECT $1,merchant_id,template_id,revision_id,created_at,false FROM card_app.shared_cards WHERE card=$2",['q'.repeat(43),first.card]);await stable(inactive);
  await h.db.query('UPDATE card_app.shared_cards SET revision_id=$2 WHERE card=$1',['q'.repeat(43),first.revision]);await stable(inactive);
  await h.db.query('DELETE FROM card_app.shared_cards WHERE card=$1',['q'.repeat(43)]);await stable(inactive);
  let old=await versions();await h.db.query('UPDATE card_app.shared_cards SET active=false WHERE card=$1',[first.card]);await rejects(old);
  old=await versions();await h.db.query('UPDATE card_app.shared_cards SET active=true WHERE card=$1',[first.card]);await rejects(old);
  old=await versions();await h.db.query('DELETE FROM card_app.shared_cards WHERE card=$1',[first.card]);await rejects(old);
  assert.deepEqual((await h.run(()=>h.store.listTemplates(h.merchantId))).items.map(x=>x.sentCount),[0]);
});

test('visibility19 detects per-template sent-count redistribution even when the merchant total is unchanged',async t=>{
  const h=await createRuntimeHarness(t,{includeTemplateVisibility:true});await seedRuntimeOwner(h);const templates=[],published=[];
  for(let i=0;i<2;i++){const item=await h.run(()=>h.store.saveTemplate(h.merchantId,'',runtimeTemplate({name:'发送分布'+i})));templates.push(item);published.push(await h.run(()=>h.store.publishCard(h.merchantId,item.id)));}
  const a=await v1(h),b=await v2(h),total=async()=>(await h.db.query('SELECT count(*)::int n FROM card_app.shared_cards WHERE merchant_id=$1 AND active',[h.merchantId])).rows[0].n;assert.equal(await total(),2);
  await h.db.transaction(async tx=>{
    await tx.query('INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at) SELECT $1,merchant_id,template_id,revision_id,created_at FROM card_app.shared_cards WHERE card=$2',['x'.repeat(43),published[0].card]);
    await tx.query('UPDATE card_app.shared_cards SET active=false WHERE card=$1',[published[1].card]);
  });
  assert.equal(await total(),2);await assert.rejects(v1(h,a.version),changed);await assert.rejects(v2(h,b.version),changed);
  const current=(await h.run(()=>h.store.listTemplates(h.merchantId))).items;assert.equal(current.find(x=>x.id===templates[0].id).sentCount,2);assert.equal(current.find(x=>x.id===templates[1].id).sentCount,0);
});
