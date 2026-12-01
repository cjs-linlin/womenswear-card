import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {createRuntimeDatabase,seedRuntimeOwner,runtimeTemplate,RUNTIME_NOW,RUNTIME_OWNER,RUNTIME_ENVIRONMENT} from '../support/cloudbase-pg-runtime-harness.mjs';
import {createPublicReadDatabase} from '../support/cloudbase-pg-public-read-harness.mjs';
import {createBusinessBus} from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import {createCloudbasePgClient} from '../../src/server/storage/cloudbase-pg/client.mjs';
import {createLinearRuntimeQuery} from '../../src/server/storage/cloudbase-pg/linear-runtime-query.mjs';
import {createPublicReadQuery} from '../../src/server/storage/cloudbase-pg/public-read-query.mjs';
import {PUBLIC_READ_CATALOG_SQL,PUBLIC_READ_MIGRATION_CONTRACT,PUBLIC_READ_DEFINITION_HASHES,validatePublicReadCatalog} from '../../src/server/storage/cloudbase-pg/public-read-schema-contract.mjs';
import {PUBLIC_READ_RPC_DESCRIPTORS,PUBLIC_READ_MIGRATION_VERSIONS,PUBLIC_READ_RESPONSE_BYTES,PUBLIC_READ_SQL_RESULT_BYTES,isPublicReadResult,isPublicReadCompatibleLinearPage,isPublicReadCompatibleRuntimePage} from '../../src/server/storage/cloudbase-pg/public-read-registry.mjs';
import {RUNTIME_RPC_DESCRIPTORS,isRuntimePage} from '../../src/server/storage/cloudbase-pg/runtime-registry.mjs';
import {LINEAR_RUNTIME_RPC_DESCRIPTORS,TEMPLATE_VISIBILITY_MIGRATION_VERSIONS,isLinearPage} from '../../src/server/storage/cloudbase-pg/linear-runtime-registry.mjs';
import {validateRuntimeCatalog} from '../../src/server/storage/cloudbase-pg/runtime-schema-contract.mjs';
import {normalizeFoundationCatalog} from '../../src/server/storage/cloudbase-pg/schema-contract.mjs';
import {decodeRuntimeError} from '../../src/server/storage/cloudbase-pg/runtime-errors.mjs';
import {publicationIdentity,publicationFingerprint,publicProjection,snapshotFromSource} from '../../src/server/storage/domain/cards.mjs';
import {resolveUiConfig} from '../../src/server/local-ui-config.mjs';

const migrationUrl=new URL('../../cloudbase/migrations/20261201153000_card_public_read.sql',import.meta.url);
const hash=value=>createHash('sha256').update(value).digest('hex');
const key=f=>`${f.schema}.${f.name}(${f.arguments})`;
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const all=r=>[...r.functions,...r.businessPublicFunctions];
const context=(actor={kind:'public'})=>({actor,nowMs:RUNTIME_NOW,clockSampleMs:Date.now()});
const inService=(db,fn,claim='service_role')=>db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE service_role');await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)",[claim]);return fn(tx);});
const sqlRpc=(db,name,args,actor={kind:'public'})=>inService(db,async tx=>(await tx.query(`SELECT public.${name}($1::jsonb,$2::jsonb) value`,[JSON.stringify(context(actor)),JSON.stringify(args)])).rows[0].value);
const notFound=e=>e.code==='PT404'&&JSON.parse(e.message.slice(e.message.indexOf('{'))).code==='card_not_found';
const unavailable=reason=>e=>e.code==='storage_backend_unavailable'&&e.reason===reason;
const descriptor=PUBLIC_READ_RPC_DESCRIPTORS.find(d=>d.name==='card_cards_v4_public_read');
const ready=(v=2)=>({v,dataset:'readiness',version:{kind:'readiness'},...(v===2?{window:null}:{}),items:[{ready:true,migrations:[...PUBLIC_READ_MIGRATION_VERSIONS],rpcCount:79}],after:null,done:true});
const spin=ms=>{const end=performance.now()+ms;while(performance.now()<end){};};
const emptyCard=()=>({company:{name:'',englishName:'',slogan:'',description:'',intro:{enabled:false,mediaIds:[]},...Object.fromEntries(['services','series','cases','qualifications'].map(k=>[k,{enabled:false,items:[]}]))},products:[],assets:[],productCount:0,moduleCount:0,contact:{locked:true,maskedPhone:''},sceneType:'merchant',uiConfig:resolveUiConfig('merchant',{}),card:'card',revision:'revision'});

test('public20 typed readiness is exact, pure and retains frozen v1/v2 page rules',()=>{
  for(const [version,validate,prior]of [[2,isPublicReadCompatibleLinearPage,isLinearPage],[1,isPublicReadCompatibleRuntimePage,isRuntimePage]]) {
    const r=ready(version),before=JSON.stringify(r);assert.equal(prior(r),false);assert.equal(validate(r),true);assert.equal(validate(r),true);assert.equal(JSON.stringify(r),before);freeze(r);assert.equal(validate(r),true);
    for(const change of [
      p=>p.items[0].rpcCount=78,p=>p.items[0].rpcCount=80,p=>p.items[0].migrations.pop(),p=>p.items[0].migrations.reverse(),p=>p.items[0].migrations.push(p.items[0].migrations.at(-1)),
      p=>p.items[0].migrations[0]='unknown',p=>p.items[0].extra=true,p=>p.extra=true,p=>p.items[0].ready=false,p=>p.items.push(p.items[0]),p=>p.version.extra=1,p=>p.after=[1],p=>p.done=false,
      p=>p.v=version===2?1:2,p=>p.window={},p=>p.items[0].migrations={includes:'bad'},p=>p.items[0].migrations='20261201153000',p=>p.items[0].extra='x'.repeat(4*1024*1024),
    ]){const bad=structuredClone(r);change(bad);assert.equal(validate(bad),false);}
    for(const value of [null,undefined,{},[],{get dataset(){throw Error('must not access');}}])assert.equal(validate(value),false);
  }
  const old2=ready();old2.items[0]={ready:true,migrations:[...TEMPLATE_VISIBILITY_MIGRATION_VERSIONS],rpcCount:78};assert.equal(isPublicReadCompatibleLinearPage(old2),true);
  const old1=ready(1);old1.items[0]={ready:true,migrations:TEMPLATE_VISIBILITY_MIGRATION_VERSIONS.slice(0,10),rpcCount:76};assert.equal(isPublicReadCompatibleRuntimePage(old1),true);
  const terms={v:2,dataset:'content_terms',version:{kind:'content',merchantId:'m',dataVersion:1},window:null,items:[{id:'tag',name:'标签'}],after:null,done:true};
  assert.equal(isPublicReadCompatibleLinearPage(terms),isLinearPage(terms));
  for(const d of PUBLIC_READ_RPC_DESCRIPTORS.filter(d=>d.name!==descriptor.name)){
    const old=[...RUNTIME_RPC_DESCRIPTORS,...LINEAR_RUNTIME_RPC_DESCRIPTORS].find(x=>x.name===d.name);
    const {validateResult:a,...rest}=d,{validateResult:b,...before}=old;assert.deepEqual(rest,before);
  }
  assert.equal(descriptor.maxResponseBytes,419430400);assert.equal(PUBLIC_READ_SQL_RESULT_BYTES,419364864);assert.equal(descriptor.retry,'safe-read');
});

test('public20 retains exact full DTO product/asset count bounds without constructing large wire text',()=>{
  const value=emptyCard();assert.equal(isPublicReadResult({kind:'card',value}),true);
  value.products=Array.from({length:20000},(_,n)=>({id:'p'+n,name:'',sku:'',description:'',categoryId:'',categoryName:'',mediaIds:[],tagNames:[]}));
  value.assets=Array.from({length:181520},(_,n)=>({id:'a'+n,kind:'image',contentType:'image/png',bytes:1,hasPoster:false}));value.productCount=value.products.length;
  assert.equal(isPublicReadResult({kind:'card',value}),true);
  value.products.push(value.products[0]);value.productCount++;assert.equal(isPublicReadResult({kind:'card',value}),false);value.products.pop();value.productCount--;
  value.assets.push(value.assets[0]);assert.equal(isPublicReadResult({kind:'card',value}),false);value.assets.pop();
  value.assets[0].sourceMediaId='private';assert.equal(isPublicReadResult({kind:'card',value}),false);delete value.assets[0].sourceMediaId;
  value.contact={locked:false,name:'',phone:'',address:'',qrMediaId:'qr',maskedPhone:''};assert.equal(isPublicReadResult({kind:'card',value}),true);
  assert.equal(isPublicReadResult({kind:'product',value:value.products[0]}),false);
});

test('public20 SQL, full public DTO oracle, old links, roles, limits and strict catalog',async t=>{
  const db=await createRuntimeDatabase({includeTemplateVisibility:true});t.after(()=>db.close());
  const before=(await db.query(PUBLIC_READ_CATALOG_SQL)).rows[0].catalog;assert.deepEqual(validateRuntimeCatalog(before),[]);
  const sql=await readFile(migrationUrl,'utf8');await db.exec(sql);
  const raw=(await db.query(PUBLIC_READ_CATALOG_SQL)).rows[0].catalog,original=JSON.stringify(raw);
  await t.test('exact20 overlay is pure and only v1 readiness changes from19',()=>{
    assert.deepEqual(validatePublicReadCatalog(raw),[]);assert.deepEqual(validatePublicReadCatalog(raw),[]);assert.equal(JSON.stringify(raw),original);
    assert.equal(raw.ledger.length,20);assert.equal(raw.businessPublicFunctions.length,79);assert.equal(raw.functions.length,111);assert.deepEqual(raw.ledger.map(x=>x.version),PUBLIC_READ_MIGRATION_CONTRACT.map(x=>x.version));
    const prior=new Map(all(before).map(f=>[key(f),f]));
    for(const f of all(raw)){
      if(f.name==='card_cards_v4_public_read')continue;
      const old=prior.get(key(f));assert.ok(old,key(f));
      if(f.name==='card_runtime_v1_query'){
        const{definition:a,...metadata}=f,{definition:b,...oldMetadata}=old;assert.deepEqual(metadata,oldMetadata);
        assert.equal(a.slice(a.indexOf("  ELSIF v_dataset='media_inspect'")),b.slice(b.indexOf("  ELSIF v_dataset='media_inspect'")));
      }else assert.deepEqual(f,old,key(f));
    }
    for(const field of ['schemas','relations','tables','sequences','defaultAcl','identityPublicFunctions'])assert.deepEqual(raw[field],before[field],field);
    for(const[name,expected]of Object.entries(PUBLIC_READ_DEFINITION_HASHES)){
      const f=raw.businessPublicFunctions.find(f=>key(f)===name);const n=normalizeFoundationCatalog({schemas:[],tables:[],sequences:[],defaultAcl:[],functions:[f]}).functions[0];assert.equal(hash(n.definition),expected);
    }
    const find=(r,name)=>all(r).find(x=>x.name===name),drift={
      no20:r=>r.ledger.pop(),no19:r=>r.ledger.splice(-2,1),duplicate:r=>r.ledger.push(structuredClone(r.ledger.at(-1))),wrongName:r=>r.ledger.at(-1).name='wrong',wrongVersion:r=>r.ledger.at(-1).schema_contract_version=2,
      badTime:r=>r.ledger.at(-1).applied_at='bad',wholeHash:r=>find(r,'card_cards_v4_public_read').definition+='\n-- drift',oldBusiness:r=>find(r,'card_runtime_v1_query').definition+='\n-- drift',oldV2:r=>find(r,'card_runtime_v2_query').definition+='\n-- drift',
      wholeAcl:r=>find(r,'card_cards_v4_public_read').acl.push({grantee:'anon',privilege:'EXECUTE',grantable:false}),wholeRole:r=>find(r,'card_cards_v4_public_read').securityDefiner=true,
      wholeTimeout:r=>find(r,'card_cards_v4_public_read').config[2]='statement_timeout=13s',wholeVolatility:r=>find(r,'card_cards_v4_public_read').volatility='v',wholeSignature:r=>find(r,'card_cards_v4_public_read').arguments='p_context jsonb',
      v1Guc:r=>find(r,'card_runtime_v1_query').config.push('statement_timeout=12s'),v1Acl:r=>find(r,'card_runtime_v1_query').acl.push({grantee:'authenticated',privilege:'EXECUTE',grantable:false}),
      unknownPublic:r=>r.businessPublicFunctions.push({...find(r,'card_cards_v4_public_read'),name:'card_cards_v4_unknown'}),overload:r=>r.businessPublicFunctions.push({...find(r,'card_cards_v4_public_read'),arguments:'p_context jsonb'}),
      unknownPrivate:r=>r.functions.push({...r.functions[0],name:'unknown_public_read_helper'}),table:r=>{const x=r.tables.find(x=>x.name==='card_publications');x.constraints=x.constraints.filter(c=>c.name!=='card_publications_canonical_content_check');},
    };
    for(const[name,mutate]of Object.entries(drift)){const copy=structuredClone(raw);mutate(copy);const text=JSON.stringify(copy);assert.notDeepEqual(validatePublicReadCatalog(copy),[],name);assert.equal(JSON.stringify(copy),text,name);}
    freeze(raw);assert.deepEqual(validatePublicReadCatalog(raw),[]);assert.equal(JSON.stringify(raw),original);
  });
  const merchantId='runtime-owner';await seedRuntimeOwner({db,merchantId});
  await db.exec("SET request.jwt.claim.role='service_role'");
  const client={rpc:async(name,p)=>{try{return await sqlRpc(db,name,p.p_args,p.p_context.actor);}catch(error){throw decodeRuntimeError({status:Number(error.code?.slice(2)),payload:{code:error.code,message:error.message}})??error;}}};
  const runtime=createBusinessBus({client,descriptors:PUBLIC_READ_RPC_DESCRIPTORS,now:()=>RUNTIME_NOW});t.after(()=>runtime.close());
  const linear=createLinearRuntimeQuery({bus:runtime.bus}),whole=createPublicReadQuery({bus:runtime.bus,linearQuery:linear});
  const publicRead=(card,version=null)=>runtime.runWithContext({actor:{kind:'public'}},()=>whole.publicView('card',card,version));
  const examples=[];
  await t.test('all contact modes/scenes match old SQL and independent Node projection; legacy IDs and QR privacy',async()=>{
    const cases=['merchant','personal'].flatMap(scene=>['required','optional','off'].map(mode=>({scene,mode,empty:false})));cases.push({scene:'merchant',mode:'required',empty:true});
    for(const {scene,mode,empty}of cases){
      await db.query('UPDATE card_app.merchants SET scene_type=$1,ui_config=$2::jsonb WHERE id=$3',[scene,JSON.stringify({contact:{questionnaireMode:mode}}),merchantId]);
      const body=runtimeTemplate(empty?{sections:{intro:{selected:false}},categories:[]}:{}),input=await runtime.runWithContext({actor:RUNTIME_OWNER},()=>linear.ownerInput(merchantId,'preview',null,body));
      const suffix=empty?':empty':'',publication=snapshotFromSource(input.template,input.source),id=`legacy-revision:${scene}:${mode}${suffix}`,card=`旧卡😀:${scene}:${mode}${suffix}`,templateId=`template:${scene}:${mode}${suffix}`;
      await db.query("INSERT INTO card_app.card_templates(id,merchant_id,name,selection,updated_at) VALUES($1,$2,$3,$4::jsonb,$5)",[templateId,merchantId,body.name,JSON.stringify({sections:body.sections,categories:body.categories}),new Date(RUNTIME_NOW)]);
      const canonical=publicationIdentity(publication.snapshot,publication.contact,publication.questions,publication.cardName);
      await db.query('INSERT INTO card_app.card_publications(id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,canonical_text,canonical_fingerprint) VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)',
        [id,merchantId,templateId,'legacy-fingerprint:'+id,JSON.stringify(publication.snapshot),JSON.stringify({contact:publication.contact,questions:publication.questions,cardName:publication.cardName}),canonical,publicationFingerprint(canonical)]);
      await db.query('INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at) VALUES($1,$2,$3,$4,$5)',[card,merchantId,templateId,id,new Date(RUNTIME_NOW)]);
      const result=await publicRead(card,id),old=await sqlRpc(db,'card_cards_v1_public_view',{kind:'card',card,version:id,id:null,section:null});
      const expected={...publicProjection(publication.snapshot,publication.contact),card,revision:id};assert.deepEqual(result,expected);assert.deepEqual(result,old.value);assert.equal(isPublicReadResult({kind:'card',value:result}),true);
      assert.deepEqual(result.assets.map(x=>x.id),empty?[]:['intro','photo']);assert.equal(result.assets.some(x=>x.id==='qr'),false);assert.equal(result.contact.locked,mode==='required');
      if(mode==='required')assert.deepEqual(Object.keys(result.contact).sort(),['locked','maskedPhone']);else assert.equal(result.contact.phone,publication.contact.phone);
      assert.doesNotMatch(JSON.stringify(result),/"(?:private_snapshot|canonical_text|canonical_fingerprint|questions|sourceMediaId|bucket|objectKey)"/);
      if(!empty){assert.deepEqual(await whole.publicView('product',card,id,'prod'),result.products[0]);assert.deepEqual(await whole.publicView('section',card,id,'item','series'),result.company.series.items[0]);}
      examples.push({card,revision:id,templateId,publication,result});
    }
  });
  const one=examples[0],wholeArgs={card:one.card,version:one.revision};
  await t.test('strict SQL args/context/role guards and 404 revisions, revoked and broken ownership',async()=>{
    for(const args of [{card:one.card},{...wholeArgs,extra:true},{card:1,version:null},{card:one.card,version:1},null,[]])await assert.rejects(sqlRpc(db,'card_cards_v4_public_read',args),e=>e.code==='PT400');
    await assert.rejects(sqlRpc(db,'card_cards_v4_public_read',{card:one.card,version:'wrong'}),notFound);
    await assert.rejects(sqlRpc(db,'card_cards_v4_public_read',{card:'missing',version:null}),notFound);
    await assert.rejects(whole.publicView('product',one.card,one.revision,'missing'),e=>e.code==='product_not_found');
    await assert.rejects(whole.publicView('section',one.card,one.revision,'missing','series'),e=>e.code==='company_item_not_found');
    await assert.rejects(inService(db,tx=>tx.query('SELECT public.card_cards_v4_public_read($1::jsonb,$2::jsonb)',[JSON.stringify({actor:{kind:'public'}}),JSON.stringify(wholeArgs)])),e=>e.code==='PT400');
    await assert.rejects(inService(db,tx=>tx.query('SELECT public.card_cards_v4_public_read($1::jsonb,$2::jsonb)',[JSON.stringify(context()),JSON.stringify(wholeArgs)]),'anon'),e=>e.code==='42501');
    for(const role of ['anon','authenticated'])await assert.rejects(db.transaction(async tx=>{await tx.exec(`SET LOCAL ROLE ${role}`);return tx.query('SELECT public.card_cards_v4_public_read($1::jsonb,$2::jsonb)',[JSON.stringify(context()),JSON.stringify(wholeArgs)]);}),e=>e.code==='42501');
    await db.query('UPDATE card_app.shared_cards SET active=false WHERE card=$1',[one.card]);await assert.rejects(publicRead(one.card),e=>e.code==='card_not_found');await db.query('UPDATE card_app.shared_cards SET active=true WHERE card=$1',[one.card]);
    await db.query('UPDATE card_app.merchants SET enabled=false,expire_at=$1,contact=$2::jsonb,ui_config=$3::jsonb WHERE id=$4',[new Date(RUNTIME_NOW-1000),JSON.stringify({name:'新联系人',phone:'19900000000',address:'新地址',qrMediaId:''}),JSON.stringify({contact:{questionnaireMode:'off'}}),merchantId]);
    for(const example of examples)assert.deepEqual(await publicRead(example.card,example.revision),example.result);
    const rollback=Error('rollback');
    await assert.rejects(db.transaction(async tx=>{
      await tx.exec('ALTER TABLE card_app.shared_cards DROP CONSTRAINT shared_cards_revision_fk');
      await tx.query('UPDATE card_app.shared_cards SET revision_id=$1 WHERE card=$2',[examples[1].revision,one.card]);
      await tx.exec("SET LOCAL ROLE service_role; SET LOCAL request.jwt.claim.role='service_role'");
      await assert.rejects(tx.query('SELECT public.card_cards_v4_public_read($1::jsonb,$2::jsonb)',[JSON.stringify(context()),JSON.stringify({card:one.card,version:null})]),notFound);
      throw rollback;
    }),e=>e===rollback);
    assert.deepEqual(await publicRead(one.card),one.result);
    const syncRevision='legacy-revision:sync',p=one.publication,canonical=publicationIdentity(p.snapshot,p.contact,p.questions,p.cardName);
    await db.query('INSERT INTO card_app.card_publications(id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,canonical_text,canonical_fingerprint) VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)',
      [syncRevision,merchantId,one.templateId,'legacy-fingerprint:sync',JSON.stringify(p.snapshot),JSON.stringify({contact:p.contact,questions:p.questions,cardName:p.cardName}),canonical,publicationFingerprint(canonical)]);
    await db.query('UPDATE card_app.shared_cards SET revision_id=$1 WHERE card=$2',[syncRevision,one.card]);
    await assert.rejects(publicRead(one.card,one.revision),e=>e.code==='card_not_found');assert.deepEqual(await publicRead(one.card),{...one.result,revision:syncRevision});
    await db.query('UPDATE card_app.shared_cards SET revision_id=$1 WHERE card=$2',[one.revision,one.card]);
  });
  await t.test('actual PG JSON text bound is inclusive and plus one yields controlled503; UTF8/control bytes are counted',async()=>{
    const text=(await inService(db,tx=>tx.query('SELECT public.card_cards_v4_public_read($1::jsonb,$2::jsonb)::text value',[JSON.stringify(context()),JSON.stringify(wholeArgs)]))).rows[0].value;
    const bytes=Buffer.byteLength(text);assert.ok(bytes>JSON.stringify(one.result).length);assert.match(text,/\\u0001/);assert.ok(Buffer.byteLength('中😀"\\\u0001')>'中😀"\\\u0001'.length);
    const definition=raw.businessPublicFunctions.find(f=>f.name==='card_cards_v4_public_read').definition,rollback=Error('rollback');
    for(const cap of [bytes,bytes-1])await assert.rejects(db.transaction(async tx=>{
      await tx.exec(definition.replace('419364864',String(cap)));
      await tx.exec("SET LOCAL ROLE service_role; SET LOCAL request.jwt.claim.role='service_role'");
      const call=()=>tx.query('SELECT public.card_cards_v4_public_read($1::jsonb,$2::jsonb) value',[JSON.stringify(context()),JSON.stringify(wholeArgs)]);
      if(cap===bytes)assert.deepEqual((await call()).rows[0].value,{kind:'card',value:one.result});else await assert.rejects(call(),e=>e.code==='PT503'&&/storage_backend_unavailable/.test(e.message));
      throw rollback;
    }),e=>e===rollback);
    assert.deepEqual(validatePublicReadCatalog((await db.query(PUBLIC_READ_CATALOG_SQL)).rows[0].catalog),[]);
  });
  await t.test('real SQL readiness sees20/79 through both descriptors and unchanged v2',async()=>{
    for(const version of [1,2]){const result=await sqlRpc(db,`card_runtime_v${version}_query`,{dataset:'readiness',selector:{},version:null,...(version===2?{window:null}:{}),after:null},{kind:'service'});assert.equal((version===2?isPublicReadCompatibleLinearPage:isPublicReadCompatibleRuntimePage)(result),true);assert.deepEqual(result.items[0].migrations,PUBLIC_READ_MIGRATION_VERSIONS);assert.equal(result.items[0].rpcCount,79);}
    const originalDefinition=raw.businessPublicFunctions.find(f=>f.name==='card_cards_v4_public_read').definition;
    const rollback=Error('rollback');for(const mutation of ['ALTER FUNCTION public.card_cards_v4_public_read(jsonb,jsonb) VOLATILE',"ALTER FUNCTION public.card_cards_v4_public_read(jsonb,jsonb) SET statement_timeout='13s'",'GRANT EXECUTE ON FUNCTION public.card_cards_v4_public_read(jsonb,jsonb) TO anon'])await assert.rejects(db.transaction(async tx=>{
      await tx.exec(mutation);await tx.exec("SET LOCAL ROLE service_role; SET LOCAL request.jwt.claim.role='service_role'");
      await assert.rejects(tx.query('SELECT public.card_runtime_v1_query($1::jsonb,$2::jsonb)',[JSON.stringify(context({kind:'service'})),JSON.stringify({dataset:'readiness',selector:{},version:null,after:null})]),e=>e.code==='PT400');throw rollback;
    }),e=>e===rollback);
    assert.equal((await db.query("SELECT pg_get_functiondef('public.card_cards_v4_public_read(jsonb,jsonb)'::regprocedure) value")).rows[0].value,originalDefinition);
  });
  await assert.rejects(db.exec(sql),/CARD_PUBLIC_READ_GUARD/);
});

test('public20 isolated database wrapper can retain original lower-version fixture',async()=>{
  const db=await createPublicReadDatabase({includePublicRead:false,includeCapacity:true});
  try{const versions=(await db.query('SELECT version FROM card_meta.schema_migrations ORDER BY version')).rows.map(x=>x.version);assert.equal(versions.length,10);assert.equal(versions.includes('20261201150000'),false);assert.equal(versions.includes('20261201153000'),false);}finally{await db.close();}
});

test('public20 whole helper shares scope, rejects protocol identity drift, and delegates details unchanged',async()=>{
  const value=emptyCard(),events=[],controller=new AbortController();
  const linear={publicView:async(...args)=>{events.push(['detail',args]);return 'detail';},withReadScope:async fn=>fn(Object.freeze({signal:controller.signal,check:()=>events.push('check'),schedule:async fn=>{events.push('schedule');return fn();}}))};
  const bus={callRuntime:async(name,args,options)=>{events.push([name,args,options]);return {kind:'card',value};}},query=createPublicReadQuery({bus,linearQuery:linear});
  assert.equal(await query.publicView('card','card','revision'),value);assert.equal(events.filter(e=>e==='check').length,3);const request=events.find(Array.isArray);assert.deepEqual(request[1],{card:'card',version:'revision'});assert.equal(request[2].signal,controller.signal);
  for(const kind of ['product','section'])assert.equal(await query.publicView(kind,'card','revision','id','series'),'detail');
  for(const output of [null,{}, {kind:'product',value:{}},{kind:'card',value:{...value,card:'other'}},{kind:'card',value:{...value,revision:'other'}}]){
    const bad=createPublicReadQuery({bus:{callRuntime:async()=>output},linearQuery:linear});await assert.rejects(bad.publicView('card','card','revision'),unavailable('protocol'));
  }
});

test('public20 client handles exact/over decoded byte caps, bad streams and dedicated400MiB headers without large allocations',async()=>{
  const small={kind:'card',value:{}},text=JSON.stringify(small),cap=Buffer.byteLength(text);
  const make=(fetchImpl,patch={})=>createCloudbasePgClient({environment:RUNTIME_ENVIRONMENT,rpcDescriptors:[{...descriptor,validateResult:()=>true,maxResponseBytes:cap,...patch}],fetchImpl});
  const response=(body,headers={})=>new Response(body,{headers:{'Content-Type':'application/json',...headers}});
  assert.deepEqual(await make(async()=>response(text)).rpc(descriptor.name,{}),small);
  await assert.rejects(make(async()=>response(text+' ')).rpc(descriptor.name,{}),unavailable('response_limit'));
  await assert.rejects(make(async()=>response(text,{'Content-Length':String(cap+1)})).rpc(descriptor.name,{}),unavailable('response_limit'));
  await assert.rejects(make(async()=>response(text,{'Content-Length':'invalid'})).rpc(descriptor.name,{}),unavailable('response_limit'));
  await assert.rejects(make(async()=>response(text+' ',{'Content-Length':'1'})).rpc(descriptor.name,{}),unavailable('response_limit'));
  await assert.rejects(make(async()=>response(text+' ',{'Content-Length':'1','Content-Encoding':'gzip'})).rpc(descriptor.name,{}),unavailable('response_limit'));
  await assert.rejects(make(async()=>response('{')).rpc(descriptor.name,{}),unavailable('protocol'));
  await assert.rejects(make(async()=>response(Uint8Array.from([0xff,0xfe]))).rpc(descriptor.name,{}),unavailable('protocol'));
  let cancelled=0;
  await assert.rejects(make(async()=>response(new ReadableStream({start(c){c.enqueue(Buffer.from(text));c.enqueue(Buffer.from(' '));},cancel(){cancelled++;}}))).rpc(descriptor.name,{}),unavailable('response_limit'));assert.equal(cancelled,1);
  const dedicated=createCloudbasePgClient({environment:RUNTIME_ENVIRONMENT,rpcDescriptors:[descriptor],fetchImpl:async()=>response('{}',{'Content-Length':String(PUBLIC_READ_RESPONSE_BYTES+1)})});
  await assert.rejects(dedicated.rpc(descriptor.name,{}),unavailable('response_limit'));
});

test('public20 real scheduler and bus propagate precancel, slow body, safe retry and post-copy deadline',async()=>{
  const run=async(fetchImpl,{signal,timeoutMs=25,validateResult=()=>true,scopeWork}={})=>{
    const client=createCloudbasePgClient({environment:RUNTIME_ENVIRONMENT,rpcDescriptors:[{...descriptor,validateResult}],fetchImpl,timeoutMs:1000,sleep:async(ms,{signal})=>{await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,ms);signal.addEventListener('abort',()=>{clearTimeout(timer);reject(Error('abort'));},{once:true});});}});
    const runtime=createBusinessBus({client,descriptors:[{...descriptor,validateResult}],now:()=>RUNTIME_NOW});
    const linear=createLinearRuntimeQuery({bus:runtime.bus,timeoutMs}),query=createPublicReadQuery({bus:runtime.bus,linearQuery:linear});
    try{return await runtime.runWithContext({actor:{kind:'public'},...(signal?{signal}:{})},()=>scopeWork?linear.withReadScope(scope=>scopeWork(scope,query)):query.publicView('card','card',null));}finally{await runtime.close();}
  };
  const outer=new AbortController();outer.abort();let calls=0;await assert.rejects(run(async()=>{calls++;return Response.json({});},{signal:outer.signal}),unavailable('cancelled'));assert.equal(calls,0);
  let cancelled=0,fetchSignal;await assert.rejects(run(async(_url,options)=>{fetchSignal=options.signal;return new Response(new ReadableStream({start(c){c.enqueue(Buffer.from('{'));},cancel(){cancelled++;}}),{headers:{'Content-Type':'application/json'}});}),e=>e.code==='storage_backend_unavailable');assert.equal(fetchSignal.aborted,true);assert.equal(cancelled,1);
  calls=0;await assert.rejects(run(async()=>{calls++;return new Response('{}',{status:503,headers:{'Content-Type':'application/json','Retry-After':'0.1'}});}),e=>e.code==='storage_backend_unavailable');assert.equal(calls,1);
  let logicalSignal;await assert.rejects(run(async()=>Response.json({}),{validateResult:()=>{spin(40);return true;},scopeWork:(scope,query)=>{logicalSignal=scope.signal;return query.publicView('card','card',null);}}),unavailable('timeout'));assert.equal(logicalSignal.aborted,true);
  calls=0;await assert.rejects(run(async()=>{calls++;return Response.json({});},{scopeWork:async(scope,query)=>{await scope.schedule(async()=>new Promise(resolve=>setTimeout(resolve,35)));return query.publicView('card','card',null);}}),e=>e.code==='storage_backend_unavailable');assert.equal(calls,0);
  let lateCancelled=0;await assert.rejects(run(async()=>{await new Promise(resolve=>setTimeout(resolve,45));return new Response(new ReadableStream({cancel(){lateCancelled++;}}),{headers:{'Content-Type':'application/json'}});}),e=>e.code==='storage_backend_unavailable');await new Promise(resolve=>setTimeout(resolve,50));assert.equal(lateCancelled,1);
});
