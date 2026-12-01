import assert from 'node:assert/strict';
import {test} from 'node:test';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import {createLinearRuntimeQuery} from '../../src/server/storage/cloudbase-pg/linear-runtime-query.mjs';
import {createProductionCardExtension} from '../../src/server/storage/cloudbase-pg/production-card-adapter.mjs';
import {createCloudbasePgRuntimeCore} from '../../src/server/storage/cloudbase-pg/business-runtime.mjs';
import {businessDigest} from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import {createCloudbasePgClient} from '../../src/server/storage/cloudbase-pg/client.mjs';
import {BUSINESS_RPC_DESCRIPTORS} from '../../src/server/storage/cloudbase-pg/business-registry.mjs';
import {LINEAR_RUNTIME_RPC_DESCRIPTORS,LINEAR_MIGRATION_VERSIONS} from '../../src/server/storage/cloudbase-pg/linear-runtime-registry.mjs';
import {canonicalJson,publicProjection,snapshotFromSource} from '../../src/server/storage/domain/cards.mjs';
import {createRuntimeHarness,seedRuntimeOwner,runtimeTemplate,RUNTIME_NOW,RUNTIME_OWNER,RUNTIME_ENVIRONMENT} from '../support/cloudbase-pg-runtime-harness.mjs';

const unavailable=e=>e.code==='storage_backend_unavailable'&&e.status===503;
const projection=input=>{const{id,...template}=input.template,value=snapshotFromSource(template,input.source);return publicProjection(value.snapshot,value.contact);};
const queryArgs={dataset:'readiness',selector:{},version:null,window:null,after:null};
const readiness={v:2,dataset:'readiness',version:{kind:'readiness'},window:null,items:[{ready:true,migrations:LINEAR_MIGRATION_VERSIONS,rpcCount:78}],after:null,done:true};
const spin=milliseconds=>{const end=performance.now()+milliseconds;while(performance.now()<end){};};
const serviceQuery=(h,sql,args=[])=>h.db.transaction(async tx=>{await tx.exec("SET LOCAL ROLE service_role;SET LOCAL request.jwt.claim.role='service_role'");return tx.query(sql,args);});

test('preview20 small real SQL source and projection retain full legacy semantics and request fences',async t=>{
  let afterHook;
  const h=await createRuntimeHarness(t,{includeTemplateVisibility:true,afterRpc:async(name,args,result)=>afterHook?.(name,args,result)});
  const {ids,profile,contact}=await seedRuntimeOwner(h,{productCount:132});
  await h.db.query(`INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES
    ($1,'category','catB','Alpha'),($1,'category','catZ','中文'),
    ($1,'tag','tag-qr','A仅二维码'),($1,'tag','tag-empty','b无媒体'),($1,'tag','tag-cn','中文同名')`,[h.merchantId]);
  await h.db.query("INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) SELECT $1,'tag','unused-'||n,'未用'||n FROM generate_series(1,500) n",[h.merchantId]);
  await h.db.query(`UPDATE card_app.catalog_products SET
    media_ids=CASE id WHEN 'prod1' THEN '["qr"]'::jsonb WHEN 'prod2' THEN '["photo"]'::jsonb ELSE media_ids END,
    tag_ids=CASE id WHEN 'prod1' THEN '["tag-qr","missing-tag"]'::jsonb WHEN 'prod2' THEN '["tag-empty","tag-cn"]'::jsonb ELSE tag_ids END,
    archived=id='prod3',category_id=CASE id WHEN 'prod4' THEN 'catB' ELSE category_id END
    WHERE merchant_id=$1`,[h.merchantId]);
  await h.db.query(`INSERT INTO card_app.catalog_products(id,merchant_id,name,sku,description,category_id,media_ids,tag_ids,created_at)
    VALUES('uncat',$1,'未分类','','',NULL,'["photo"]','["tag-cn"]',$2),('b-prod',$1,'另一分类','','','catB','["photo"]','["tag"]',$2)`,[h.merchantId,new Date(RUNTIME_NOW-100000)]);

  const otherId='preview-other',otherActor={...RUNTIME_OWNER,tokenDigest:'b'.repeat(64)};
  const otherProfile=JSON.parse(JSON.stringify(profile));
  otherProfile.intro.mediaIds=['other-intro','other-qr'];otherProfile.series.items[0].mediaIds=['other-photo'];otherProfile.qualifications.items[0].mediaIds=['other-qr'];
  await h.db.query("INSERT INTO card_app.merchants(id,name,profile,contact) VALUES($1,'另一账号',$2::jsonb,$3::jsonb)",[otherId,JSON.stringify(otherProfile),JSON.stringify({...contact,qrMediaId:'other-qr'})]);
  await h.db.query("INSERT INTO card_app.wechat_identities(app_id,open_id,merchant_id) VALUES($1,'other-open',$2)",[RUNTIME_OWNER.appId,otherId]);
  await h.db.query("INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at) VALUES($1,$2,'other-open',$3,$4)",[otherActor.tokenDigest,RUNTIME_OWNER.appId,new Date(RUNTIME_NOW-1000),new Date(RUNTIME_NOW+86400000)]);
  await h.db.query("INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,objects) SELECT 'other-'||id,$1,kind,content_type,bytes,objects FROM card_app.merchant_media WHERE merchant_id=$2",[otherId,h.merchantId]);
  await h.db.query("INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES($1,'category','cat','分类'),($1,'tag','other-tag','中文同名')",[otherId]);
  await h.db.query("INSERT INTO card_app.catalog_products(id,merchant_id,name,sku,description,category_id,media_ids,tag_ids,created_at) VALUES('foreign-prod',$1,'其它账号','','','cat','[\"other-photo\"]','[\"other-tag\"]',$2)",[otherId,new Date(RUNTIME_NOW-100000)]);

  const draft=runtimeTemplate({categories:[{categoryId:'cat',productIds:[...ids,'missing','foreign-prod'],limit:1},
    {categoryId:'missing-cat',productIds:['prod'],limit:2},{categoryId:'',productIds:['uncat'],limit:null},
    {categoryId:'catZ',productIds:[],limit:null},{categoryId:'catB',productIds:['prod4','b-prod'],limit:1}]});
  const compact=createLinearRuntimeQuery({bus:h.bus,compactPreview:true}),legacy=createLinearRuntimeQuery({bus:h.bus});
  const cards=createProductionCardExtension(h.bus,{query:compact});
  const ownerInput=(query,body=draft)=>h.run(()=>query.ownerInput(h.merchantId,'preview',null,body));
  let baseline;

  await t.test('six scenes and questionnaire modes compare complete source and final public DTO',async()=>{
    for(const scene of ['merchant','personal'])for(const mode of ['required','optional','off']) {
      await serviceQuery(h,'UPDATE card_app.merchants SET scene_type=$2,ui_config=$3::jsonb,data_version=data_version+1 WHERE id=$1',[h.merchantId,scene,JSON.stringify({contact:{questionnaireMode:mode}})]);
      const before=await ownerInput(legacy),start=h.requests.length,after=await ownerInput(compact);baseline=after;
      assert.deepEqual(after,before);assert.deepEqual(projection(after),projection(before));
      assert.deepEqual(await h.run(()=>cards.methods.previewCard(h.merchantId,draft)),projection(before));
      assert.deepEqual(after.template.categories,draft.categories);
      assert.deepEqual(after.source.categories.map(c=>c.id),['catB','catZ','cat','']);
      assert.equal(after.source.products.filter(p=>p.categoryId==='cat').length,130);
      assert.ok(after.source.products.some(p=>p.id==='prod1')&&after.source.products.some(p=>p.id==='prod2'));
      assert.ok(!after.source.products.some(p=>['prod3','missing','foreign-prod'].includes(p.id)));
      assert.deepEqual(after.source.tags.map(x=>x.id),['tag-qr','tag-empty','tag-cn','tag']);
      assert.ok(after.source.profile.qualifications.items.some(i=>i.id==='qr-only'));
      assert.ok(!projection(after).assets.some(a=>a.id==='qr'));
      const requests=h.requests.slice(start).filter(r=>r.name==='card_runtime_v2_query').map(r=>r.parameters.p_args),first=requests[0];
      const own=requests.slice(0,requests.findIndex((r,i)=>i>0&&r.dataset==='owner_manifest')+1),last=own.at(-1);
      assert.equal(own.filter(r=>r.dataset==='owner_manifest').length,2);
      assert.equal(own.filter(r=>['owner_groups','owner_group_products','owner_tags'].includes(r.dataset)).length,0);
      assert.equal(canonicalJson(first.selector.draft),canonicalJson(draft));assert.equal(canonicalJson(last.selector.draft),canonicalJson(draft));
      assert.deepEqual(last.version,{kind:'owner',merchantId:h.merchantId,dataVersion:after.dataVersion,templateId:null,templateVersion:0});
      for(const r of own.filter(r=>['owner_profile_items','owner_profile_assets'].includes(r.dataset))) {
        assert.equal(r.selector.draft.name,'');assert.deepEqual(r.selector.draft.categories,[]);
        assert.ok(Buffer.byteLength(JSON.stringify(r.selector))<1000);
      }
      const category=own.find(r=>r.dataset==='owner_categories');
      assert.deepEqual(category.selector.draft.categories,draft.categories.map(g=>({...g,productIds:[]})));
      const terms=own.find(r=>r.dataset==='content_terms');assert.deepEqual(terms.selector.args,{type:'tags'});
      for(const r of own.filter(r=>['content_terms','owner_products'].includes(r.dataset)))assert.deepEqual(r.version,{kind:'content',merchantId:h.merchantId,dataVersion:after.dataVersion});
      const products=own.filter(r=>r.dataset==='owner_products');assert.ok(products.length>=3);
      assert.ok(products.every(r=>r.selector.args.productIds.length<=128&&r.selector.args.limit===r.selector.args.productIds.length));
    }
    for(const empty of [runtimeTemplate({categories:[]}),{...runtimeTemplate({sections:{},categories:[]}),name:''}])assert.deepEqual(await ownerInput(compact,empty),await ownerInput(legacy,empty));
  });

  await t.test('private capture survives external mutation and concurrent drafts and owners remain separate',async()=>{
    const mutable=JSON.parse(JSON.stringify(draft)),expected=await ownerInput(legacy,mutable);let changed=false;
    afterHook=(name,args)=>{if(!changed&&args.p_args?.dataset==='owner_manifest'){changed=true;mutable.name='外部已改';mutable.sections.intro.selected=false;mutable.categories[0].productIds.length=0;mutable.categories.reverse();}};
    try{assert.deepEqual(await ownerInput(compact,mutable),expected);}finally{afterHook=undefined;}
    const second=runtimeTemplate({name:'另一草稿',categories:[{categoryId:'catB',productIds:['b-prod'],limit:1}]}),other=runtimeTemplate({categories:[{categoryId:'cat',productIds:['foreign-prod'],limit:1}]});
    const [one,two,three]=await Promise.all([ownerInput(compact),ownerInput(compact,second),h.runtime.runWithContext({actor:otherActor},()=>compact.ownerInput(otherId,'preview',null,other))]);
    assert.deepEqual(one,await ownerInput(legacy));assert.deepEqual(two,await ownerInput(legacy,second));
    assert.equal(three.source.merchant.id,otherId);assert.deepEqual(three.source.products.map(p=>p.id),['foreign-prod']);assert.deepEqual(three.source.tags,[{id:'other-tag',name:'中文同名'}]);
  });

  await t.test('SQL still rejects invalid standard drafts and unsafe values never invoke accessors or RPC',async()=>{
    let getterCalls=0;
    const getter=JSON.parse(JSON.stringify(draft));Object.defineProperty(getter,'name',{enumerable:true,get(){getterCalls++;return 'bad';}});
    const foreign=JSON.parse(JSON.stringify(draft));Object.setPrototypeOf(foreign.categories[0],{extra:true});
    const unsafe=JSON.parse(JSON.stringify(draft));unsafe.categories[0].limit=Number.MAX_SAFE_INTEGER+1;
    for(const body of [getter,foreign,unsafe]){const count=h.requests.length;await assert.rejects(ownerInput(compact,body),e=>e.code==='business_rpc_invalid');assert.equal(h.requests.length,count);}
    assert.equal(getterCalls,0);
    for(const mutate of [b=>b.categories.push(b.categories[0]),b=>b.categories[0].limit=0,b=>b.categories[0].productIds=['bad id'],
      b=>b.categories=[{categoryId:'cat',limit:null,productIds:Array.from({length:20001},(_,i)=>'p'+i)}]]) {
      const bad=JSON.parse(JSON.stringify(draft));mutate(bad);await assert.rejects(ownerInput(compact,bad),e=>e.status===400);
    }
  });

  await t.test('profile terms and product changes fail all reads for version disable expiry and revoked session',async()=>{
    const changes=[['dataVersion',"UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=$1",'runtime_page_changed'],
      ['disabled',"UPDATE card_app.merchants SET enabled=false WHERE id=$1",'merchant_disabled'],
      ['expired',"UPDATE card_app.merchants SET expire_at='2020-01-01' WHERE id=$1",'merchant_expired'],
      ['revoked',"UPDATE card_app.wechat_sessions SET revoked_at='2020-01-01' WHERE token_digest='"+RUNTIME_OWNER.tokenDigest+"'",'merchant_session_required']];
    for(const dataset of ['owner_profile_items','content_terms','owner_products'])for(const [label,sql,code] of changes) {
      let mutated=false;
      afterHook=async(name,args)=>{if(!mutated&&args.p_args?.dataset===dataset){mutated=true;await serviceQuery(h,sql,sql.includes('$1')?[h.merchantId]:[]);}};
      try{await assert.rejects(ownerInput(compact),e=>e.code===code,`${dataset}/${label}`);assert.equal(mutated,true);}
      finally{afterHook=undefined;await serviceQuery(h,'UPDATE card_app.merchants SET enabled=true,expire_at=NULL WHERE id=$1',[h.merchantId]);await h.db.query('UPDATE card_app.wechat_sessions SET revoked_at=NULL WHERE token_digest=$1',[RUNTIME_OWNER.tokenDigest]);}
    }
  });

  await t.test('unselected profile media and display-limit-excluded product media remain validated',async()=>{
    await serviceQuery(h,"UPDATE card_app.merchants SET profile=jsonb_set(profile,'{qualifications,items,0,mediaIds}','[\"missing-media\"]'),data_version=data_version+1 WHERE id=$1",[h.merchantId]);
    for(const query of [legacy,compact])await assert.rejects(ownerInput(query),e=>e.status>=400);
    await serviceQuery(h,'UPDATE card_app.merchants SET profile=$2::jsonb,data_version=data_version+1 WHERE id=$1',[h.merchantId,JSON.stringify(profile)]);
    await h.db.query("UPDATE card_app.catalog_products SET media_ids='[\"missing-media\"]' WHERE id='prod2'");
    for(const query of [legacy,compact])await assert.rejects(ownerInput(query),e=>e.status>=400);
    await h.db.query("UPDATE card_app.catalog_products SET media_ids='[]' WHERE id='prod2'");
    for(const query of [legacy,compact])await assert.rejects(ownerInput(query),unavailable);
    await h.db.query("UPDATE card_app.catalog_products SET media_ids='[\"photo\"]' WHERE id='prod2'");
  });

  await t.test('normalization and final synchronous projection consume the same scope and cannot return late success',async()=>{
    const source=JSON.parse(JSON.stringify(baseline)),name=source.source.profile.name;
    Object.defineProperty(source.source.profile,'name',{enumerable:true,get(){spin(35);return name;}});
    const scope=createLinearRuntimeQuery({bus:h.bus,timeoutMs:15}),fake={...scope,ownerInput:async()=>source};
    const extension=createProductionCardExtension(h.bus,{query:fake});
    await assert.rejects(h.run(()=>extension.methods.previewCard(h.merchantId,draft)),unavailable);
    let entered=false;
    const body=runtimeTemplate({categories:[{categoryId:'cat',productIds:Array.from({length:20000},(_,i)=>'p'+i),limit:1}]}),shortScope=createLinearRuntimeQuery({bus:h.bus,timeoutMs:1});
    const normalizer=createProductionCardExtension(h.bus,{query:{...shortScope,ownerInput:async()=>{entered=true;return baseline;}}});
    await assert.rejects(h.run(()=>normalizer.methods.previewCard(h.merchantId,body)),unavailable);assert.equal(entered,true);
  });
});

test('preview20 nested read scope exposes only capabilities and shares one concurrency limit and deadline',async()=>{
  let active=0,max=0,firstSignal;
  const query=createLinearRuntimeQuery({bus:{callRuntime:async()=>readiness},timeoutMs:35,concurrency:2});
  await assert.rejects(query.withReadScope(async outer=>{
    assert.deepEqual(Object.keys(outer).sort(),['check','schedule','signal']);assert.equal(Object.isFrozen(outer),true);firstSignal=outer.signal;
    await query.withReadScope(async inner=>{assert.equal(inner.signal,outer.signal);await delay(20);});
    await Promise.all(Array.from({length:5},()=>outer.schedule(async()=>{active++;max=Math.max(max,active);try{await delay(25);}finally{active--;}})));
  }),unavailable);
  await delay(30);assert.equal(firstSignal.aborted,true);assert.equal(max,2);assert.equal(active,0);
  assert.throws(()=>query.withReadScope(null),e=>e.code==='business_rpc_invalid');
  assert.throws(()=>createLinearRuntimeQuery({bus:{callRuntime(){}},compactPreview:1}),e=>e.status===503);
});

test('preview20 adapter rejects raw accessors foreign prototypes and unsafe numbers before normalization or RPC',async()=>{
  let getterCalls=0,rpcCalls=0;
  const bus={callRuntime(){rpcCalls++;throw Error('unsafe input reached RPC');}},query=createLinearRuntimeQuery({bus,compactPreview:true});
  const extension=createProductionCardExtension(bus,{query});
  const getter=runtimeTemplate();Object.defineProperty(getter,'name',{enumerable:true,get(){getterCalls++;return 'raw getter';}});
  const nestedGetter=runtimeTemplate();Object.defineProperty(nestedGetter.sections.series,'itemIds',{enumerable:true,get(){getterCalls++;return ['item'];}});
  const foreign=runtimeTemplate();Object.setPrototypeOf(foreign,{extra:true});
  const nestedForeign=runtimeTemplate();Object.setPrototypeOf(nestedForeign.categories[0],{extra:true});
  const unsafe=runtimeTemplate();unsafe.unused=Number.MAX_SAFE_INTEGER+1;
  const nestedUnsafe=runtimeTemplate();nestedUnsafe.categories[0].limit=Number.MAX_SAFE_INTEGER+1;
  for(const [label,body] of [['getter',getter],['nested getter',nestedGetter],['foreign prototype',foreign],['nested foreign prototype',nestedForeign],['unsafe number',unsafe],['nested unsafe number',nestedUnsafe]]) {
    const error=await extension.methods.previewCard('owner',body).then(()=>null,error=>error);
    assert.equal(getterCalls,0,label);assert.equal(rpcCalls,0,label);assert.equal(error?.code,'business_rpc_invalid',label);
  }
});

test('preview20 core runtime logical and HTTP cancellation reach actual fetch body reader retry and late response',async t=>{
  const descriptors=[...BUSINESS_RPC_DESCRIPTORS,...LINEAR_RUNTIME_RPC_DESCRIPTORS];
  for(const mode of ['fetch','body','retry','late','outer','preCancelled'])await t.test(mode,async()=>{
    const signals=[];let calls=0,active=0,cancelled=0,entered;
    const started=new Promise(resolve=>{entered=resolve;});
    const fetchImpl=async(url,options)=>{
      calls++;signals.push(options.signal);active++;entered();
      if(mode==='retry'){active--;return Response.json({code:'GATEWAY_BUSY'},{status:503,headers:{'retry-after':'0.1'}});}
      if(mode==='body'){
        active--;return new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{'));},cancel(){cancelled++;}}),{headers:{'Content-Type':'application/json'}});
      }
      if(mode==='late'){
        await delay(60);active--;
        return new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode(JSON.stringify(readiness)));},cancel(){cancelled++;}}),{headers:{'Content-Type':'application/json'}});
      }
      return new Promise((resolve,reject)=>{const abort=()=>{active--;reject(new DOMException('Aborted','AbortError'));};if(options.signal.aborted)abort();else options.signal.addEventListener('abort',abort,{once:true});});
    };
    const client=createCloudbasePgClient({environment:RUNTIME_ENVIRONMENT,rpcDescriptors:descriptors,fetchImpl,timeoutMs:1000,poolAcquisitionRetries:2});
    const core=await createCloudbasePgRuntimeCore({client,now:()=>RUNTIME_NOW},{descriptors,extend(bus){
      const query=createLinearRuntimeQuery({bus,timeoutMs:mode==='outer'?500:25});
      return {extensions:[{methods:{previewCard:()=>query.checkReadiness()}}]};
    }});
    try{
      const outer=new AbortController();if(mode==='preCancelled')outer.abort();
      const pending=core.runRequest({kind:'service'},()=>core.store.previewCard('ignored',{}),{signal:outer.signal});
      if(mode==='outer'){await started;outer.abort();}
      await assert.rejects(pending,unavailable);await delay(mode==='late'?90:15);
      assert.equal(active,0);assert.equal(calls,mode==='preCancelled'?0:1);assert.ok(signals.every(s=>s.aborted));
      if(['body','late'].includes(mode))assert.ok(cancelled>=1);
    }finally{await core.close();}
  });
});

test('preview20 identity proxy retains the existing HTTP cancellation without changing runtime client ownership',{timeout:3000},async()=>{
  let signalSeen,calls=0,closes=0,entered;
  const started=new Promise(resolve=>{entered=resolve;});
  const client={rpc(name,args,options){calls++;signalSeen=options.signal;entered();return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));},close(){closes++;}};
  const core=await createCloudbasePgRuntimeCore({client});
  try{
    const token='x'.repeat(43),actor={...RUNTIME_OWNER,tokenDigest:businessDigest(token)};
    const outer=new AbortController(),pending=core.runRequest(actor,()=>core.store.getWechatSession(RUNTIME_OWNER.appId,token),{signal:outer.signal});
    await started;outer.abort();await assert.rejects(pending,unavailable);assert.equal(signalSeen,outer.signal);assert.equal(signalSeen.aborted,true);assert.equal(calls,1);
  }finally{await core.close();}
  assert.equal(closes,1);
});
