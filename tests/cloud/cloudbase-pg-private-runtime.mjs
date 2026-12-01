// Explicit synthetic acceptance. Never part of the offline *.test runner.
// Main controller applies the generated exact cleanup SQL in its finally path.
import assert from 'node:assert/strict';
import { randomBytes,randomUUID,createHash } from 'node:crypto';
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createStorageServices } from '../../src/server/storage/create-store.mjs';
import { startProductionMerchantServer } from '../../src/server/production-server.mjs';
import { request as httpRequest } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createCloudbasePgBlobStore } from '../../src/server/storage/cloudbase-pg/blob-store.mjs';
import rootConfiguration from '../../project.config.json' with {type:'json'};

const sha=v=>createHash('sha256').update(v).digest('hex');
const q=v=>`'${String(v).replaceAll("'","''")}'`;
const arr=v=>`ARRAY[${v.map(q).join(',')}]::text[]`;
export const PRIVATE_TEST_PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5QAAAABJRU5ErkJggg==','base64');
export function privateRuntimeCleanupSql(m) {
  if(!/^cd1_[a-f0-9]{18}$/.test(m.prefix)||!m.merchantIds.every(v=>/^[\w-]{1,128}$/.test(v))||!m.requestIds.every(v=>typeof v==='string'&&v.length<=256))throw Error('Invalid synthetic ownership manifest');
  const mids=arr(m.merchantIds),ids=arr(m.ids),digs=arr(m.digests),requests=arr(m.requestIds);
  return `DO $cleanup$
BEGIN
 IF EXISTS(SELECT 1 FROM card_app.merchants WHERE id=ANY(${mids}) AND name NOT LIKE ${q(m.prefix+'%')})
 OR EXISTS(SELECT 1 FROM card_admin.admin_credentials WHERE id=1 AND username<>${q(m.adminUsername)})
 OR EXISTS(SELECT 1 FROM card_app.system_settings WHERE id=1 AND platform_contact->>'wechatId' IS DISTINCT FROM ${q(m.prefix)}) THEN
 RAISE EXCEPTION 'CARD_PRIVATE_CLEANUP_OWNERSHIP_MISMATCH'; END IF;
 DELETE FROM card_app.operation_requests WHERE request_id=ANY(${requests});
 DELETE FROM card_app.operation_requests WHERE scope='runtime:media:v2:gc-scan' AND operation='card_media_v2_scan_checkpoint' AND request_id='storage'
   AND created_at>=pg_catalog.to_timestamp(${m.startedAtMs}/1000.0);
 DELETE FROM card_app.notification_attempts WHERE binding_id IN (SELECT binding_id FROM card_app.notification_settings WHERE merchant_id=ANY(${mids}));
 DELETE FROM card_app.notification_outbox WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.notification_settings WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.card_leads WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.card_visitors WHERE token_digest=ANY(${digs});
 DELETE FROM card_app.shared_cards WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.card_publications WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.card_templates WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.catalog_products WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.catalog_terms WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.system_settings WHERE id=1 AND platform_contact->>'wechatId'=${q(m.prefix)};
 DELETE FROM card_app.platform_media WHERE id=ANY(${ids});
 DELETE FROM card_app.merchant_media WHERE merchant_id=ANY(${mids}) AND source_id IS NOT NULL;
 DELETE FROM card_app.merchant_media WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.wechat_sessions WHERE token_digest=ANY(${digs});
 DELETE FROM card_app.activation_invites WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.wechat_identities WHERE merchant_id=ANY(${mids}) OR open_id LIKE ${q(m.prefix+'%')};
 DELETE FROM card_app.admin_audit WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.merchants WHERE id=ANY(${mids}) AND name LIKE ${q(m.prefix+'%')};
 DELETE FROM card_admin.admin_sessions WHERE token_digest=ANY(${digs});
 DELETE FROM card_admin.admin_credentials WHERE id=1 AND username=${q(m.adminUsername)};
END $cleanup$;\n`;
}
export async function runPrivateRuntimeFixture({environment,fetchImpl:externalFetch=globalThis.fetch,
  outputDirectory='.tmp/step8cd1-20261201/live',maxCapacityHook}={}) {
  mkdirSync(outputDirectory,{recursive:true});
  const runId=randomUUID(),prefix='cd1_'+runId.replaceAll('-','').slice(0,18);
  const m={runId,prefix,startedAtMs:Date.now(),adminUsername:prefix+'_admin',merchantIds:[],ids:[],digests:[],requestIds:[],objects:[]};
  const report={runId,target:'ethnic-takin-d0ggi8k3n6caca438',passed:[],failure:null,storageCleaned:false,databaseCleanup:'pending',rpc:{},realExternalSends:0};
  const ids=new Set(),digs=new Set(),requestIds=new Set(),objectKeys=new Set(),samples=[],bundles=[],objectGets=new Map();
  let stage='configuration',dropName=null,dropUpload=false,failPoster=false,lastStage=null,server;
  const persist=()=>{m.ids=[...ids];m.digests=[...digs];m.requestIds=[...requestIds];m.objects=[...objectKeys];
    writeFileSync(resolve(outputDirectory,'manifest.json'),JSON.stringify(m,null,2)+'\n');
    writeFileSync(resolve(outputDirectory,'cleanup.sql'),privateRuntimeCleanupSql(m));
    writeFileSync(resolve(outputDirectory,'report.json'),JSON.stringify(report,null,2)+'\n');};
  function observe(value,key='') {
    if(typeof value==='string') {if(/^[a-f0-9]{8}-[a-f0-9-]{27}$/i.test(value))ids.add(value);if(/Digest$/i.test(key)&&/^[a-f0-9]{64}$/.test(value))digs.add(value);}
    else if(value&&typeof value==='object')for(const[k,v]of Object.entries(value))observe(v,k);
  }
  const passed=name=>{report.passed.push(name);persist();};
  const expected=(work,code)=>assert.rejects(work,e=>e.code===code);
  persist();let cfg;
  try {
    cfg={...(environment??JSON.parse(readFileSync('.private/cloudbase-pg-verification.json','utf8'))),CARD_STORAGE_BACKEND:'cloudbase-pg',CARD_CLOUDBASE_PG_ENABLED:'1',
      CARD_CLOUDBASE_STORAGE_BUCKET:'card-business-private',ADMIN_USERNAME:m.adminUsername,ADMIN_PASSWORD:randomBytes(24).toString('base64url'),
      ADMIN_PUBLIC_ORIGIN:'https://runtime-verification.invalid',CARD_WECOM_ENCRYPTION_KEY:randomBytes(32).toString('base64url'),
      CARD_NOTIFICATION_SEND_ENABLED:'0',CARD_NOTIFICATION_WORKER_ENABLED:'0'};
    assert.equal(cfg.CARD_CLOUDBASE_ENV_ID,report.target);
    const wrappedFetch=async(url,init={})=>{
      const u=new URL(url);if(u.origin!==cfg.CARD_CLOUDBASE_BASE_URL)throw Error('External channel forbidden');
      const isRpc=u.pathname.startsWith('/v1/rdb/rest/rpc/'),name=isRpc?u.pathname.split('/').at(-1):null;
      const p=isRpc?JSON.parse(init.body):null;
      if(p){observe(p.p_args);observe(p.p_context?.actor);if(p.p_request)requestIds.add(p.p_request.requestId);
        if(p.p_args.operationId)requestIds.add(p.p_args.operationId);
        if(name==='card_identity_v1_merchant_create'&&!m.merchantIds.includes(p.p_args.id))m.merchantIds.push(p.p_args.id);
        if(name==='card_media_v2_stage'){
          lastStage=structuredClone(p.p_args);
          for(const ref of Object.values(p.p_args.objects)){objectKeys.add(ref.objectKey);requestIds.add(sha(JSON.stringify([ref.bucket,ref.objectKey])));}
        }
      }
      const objectPrefix='/v1/storages/object/card-business-private/';
      const objectKey=u.pathname.startsWith(objectPrefix)?u.pathname.slice(objectPrefix.length).split('/').map(decodeURIComponent).join('/'):null;
      if(objectKey&&init.method==='POST'){objectKeys.add(objectKey);requestIds.add(sha(JSON.stringify(['card-business-private',objectKey])));persist();if(failPoster&&objectKey.endsWith('/poster')){failPoster=false;return Response.json({code:'SYNTHETIC_FAILURE'},{status:503});}}
      if(objectKey&&(init.method===undefined||init.method==='GET'))objectGets.set(objectKey,(objectGets.get(objectKey)??0)+1);
      persist();const begin=performance.now();
      const response=await externalFetch(url,init);
      if(isRpc){const bodyText=await response.clone().text(),value=JSON.parse(bodyText);observe(value);report.progress={name,count:samples.length+1,dataset:p.p_args.dataset??null};persist();samples.push({name,status:response.status,ms:performance.now()-begin,requestBytes:Buffer.byteLength(init.body),responseBytes:Buffer.byteLength(bodyText)});
        if(name===dropName&&response.ok){dropName=null;await response.arrayBuffer();throw Error('Synthetic lost response');}}
      if(objectKey&&init.method==='POST'&&dropUpload&&response.ok){dropUpload=false;await response.arrayBuffer();throw Error('Synthetic upload response loss');}
      return response;
    };
    const make=async options=>{const s=await createStorageServices({environment:cfg,options:{fetchImpl:wrappedFetch,...options}});bundles.push(s);return s;};
    let s=await make(),store=s.store;
    const login=await s.adminAuth.login({username:cfg.ADMIN_USERNAME,password:cfg.ADMIN_PASSWORD});digs.add(sha(login.token));persist();
    let adminActor=s.httpActor({url:'/api/admin/merchants',headers:{cookie:'card_admin_session='+login.token}});
    const admin=work=>s.runRequest(adminActor,work),pub=work=>s.runRequest({kind:'public'},work);
    await admin(()=>store.savePlatformContact({wechatId:prefix,note:'隔离合成测试'}));
    async function makeOwner(n){
      const merchant=await admin(()=>store.createMerchant(prefix+'_'+n));
      const invite=await admin(()=>store.issueInvite(merchant.id,{appId:rootConfiguration.appid}));
      const session=await s.runWorker(()=>store.createWechatSession(rootConfiguration.appid,prefix+'_open_'+n,86400000));
      const actor={kind:'owner',appId:rootConfiguration.appid,tokenDigest:sha(session.token)},run=work=>s.runRequest(actor,work);
      await run(()=>store.redeemWechatInvite(rootConfiguration.appid,session.token,invite.code));return {merchant,session,actor,run};
    }
    stage='private_media';const a=await makeOwner(1),b=await makeOwner(2),mid=a.merchant.id;
    const owner=work=>s.runRequest(a.actor,work);
    dropUpload=true;const image=await owner(()=>store.uploadMedia(mid,{kind:'image',bytes:PRIVATE_TEST_PNG}));
    const qr=await owner(()=>store.uploadMedia(mid,{kind:'image',bytes:PRIVATE_TEST_PNG}));
    const derived=await owner(()=>store.uploadMedia(mid,{kind:'image',bytes:PRIVATE_TEST_PNG,sourceMediaId:image.id}));assert.equal(derived.sourceMediaId,image.id);
    const video=Buffer.alloc(1024);video.writeUInt32BE(24);video.write('ftyp',4);video.write('isom',8);video.write('isom',16);video.write('mp42',20);video.writeUInt32BE(1000,24);video.write('mdat',28);for(let i=32;i<video.length;i++)video[i]=i%251;
    const clip=await owner(()=>store.uploadMedia(mid,{kind:'video',bytes:video,posterBytes:PRIVATE_TEST_PNG}));
    assert.deepEqual((await owner(()=>store.getMedia(mid,image.id))).content,PRIVATE_TEST_PNG);
    assert.deepEqual((await owner(()=>store.getMedia(mid,clip.id))).content,video);
    assert.deepEqual((await owner(()=>store.getMediaPoster(mid,clip.id))).content,PRIVATE_TEST_PNG);
    await expected(()=>b.run(()=>store.getMedia(b.merchant.id,image.id)),'media_not_found');
    const range=await owner(()=>s.mediaControls.readRange({method:'getMedia',args:[mid,clip.id],range:{start:16,end:63}}));assert.deepEqual(range.content,video.subarray(16,64));
    for(const key of [...objectKeys]){const r=await externalFetch(cfg.CARD_CLOUDBASE_BASE_URL+'/v1/storages/object/card-business-private/'+key.split('/').map(encodeURIComponent).join('/'),{redirect:'error',signal:AbortSignal.timeout(15000)});assert.ok([401,403,404].includes(r.status));await r.arrayBuffer();}
    passed('production_factories_private_images_source_video_poster_range_and_anonymous_denial');
    stage='compensation';failPoster=true;await expected(()=>owner(()=>store.uploadMedia(mid,{kind:'video',bytes:video,posterBytes:PRIVATE_TEST_PNG})),'storage_backend_unavailable');
    const failedStage=lastStage;assert.ok(failedStage);for(const ref of Object.values(failedStage.objects)){const r=await externalFetch(cfg.CARD_CLOUDBASE_BASE_URL+'/v1/storages/object/info/card-business-private/'+ref.objectKey,{headers:{Authorization:`Bearer ${cfg.CLOUDBASE_APIKEY}`},signal:AbortSignal.timeout(15000)});assert.equal(r.status,404);await r.arrayBuffer();}
    passed('precommit_poster_failure_sealed_and_compensated');
    stage='core_business';const category=await owner(()=>store.saveTerm(mid,'categories',null,'合成分类'));
    const product=await owner(()=>store.saveProduct(mid,null,{name:'合成作品',description:'中文与嵌套配置',mediaIds:[image.id],categoryId:category.id,tagIds:[]}));
    await owner(()=>store.saveProfile(mid,{name:'公开合成名称',intro:{title:'自定义标题',mediaIds:[image.id,qr.id,clip.id]},series:{items:[{id:'clip',title:'合成图片',mediaIds:[image.id]}]}}));
    await owner(()=>store.saveContact(mid,{name:'合成联系',phone:'13812345678',qrMediaId:qr.id}));
    await owner(()=>store.saveQuestionnaire(mid,{questions:[{id:'message',title:'历史题目',type:'text',required:false}]}));
    const template=await owner(()=>store.saveTemplate(mid,null,{name:'合成名片',sections:{intro:{selected:true},series:{itemIds:['clip']}},categories:[{categoryId:category.id,productIds:[product.id]}]}));
    const concurrent=await Promise.all(Array.from({length:4},()=>owner(()=>store.publishCard(mid,template.id))));assert.equal(new Set(concurrent.map(v=>v.card)).size,1);assert.equal(new Set(concurrent.map(v=>v.revision)).size,1);
    const published=concurrent[0],frozen=await pub(()=>store.readPublishedCard(published.card));assert.equal(frozen.company.intro.title,'自定义标题');assert.equal(frozen.assets.some(v=>v.id===qr.id),false);
    assert.deepEqual((await pub(()=>store.readPublishedMedia(published.card,image.id))).content,PRIVATE_TEST_PNG);
    const visitor=await pub(()=>store.createCardVisitor(published.card));digs.add(sha(visitor.token));persist();
    await pub(()=>store.submitCardContact(published.card,visitor.token,{revision:published.revision,submissionKey:'cd1-synthetic-submit',answers:{message:'合成留言'}}));
    assert.deepEqual((await pub(()=>store.readCardContactQr(published.card,visitor.token))).content,PRIVATE_TEST_PNG);
    const platform=await admin(()=>store.uploadPlatformContactQr({kind:'image',bytes:PRIVATE_TEST_PNG}));
    await admin(()=>store.savePlatformContact({wechatId:prefix,qrAssetId:platform.id,note:'隔离合成测试'}));assert.deepEqual((await pub(()=>store.getPlatformContactQr(platform.id,{publicOnly:true}))).content,PRIVATE_TEST_PNG);
    await expected(()=>s.runWorker(()=>store.drainNotifications()),'notification_sending_disabled');
    passed('published_v2_snapshot_four_parallel_one_link_questionnaire_qr_platform_and_worker_off');
    stage='orphan_recovery';
    const orphanId=randomUUID(),orphanRef={bucket:'card-business-private',objectKey:`business/v1/merchant/${mid}/${orphanId}/main`,contentType:'image/png',bytes:PRIVATE_TEST_PNG.length,sha256:sha(PRIVATE_TEST_PNG)};
    const blobProbe=createCloudbasePgBlobStore({environment:cfg,fetchImpl:wrappedFetch});
    try{await blobProbe.put(orphanRef,PRIVATE_TEST_PNG);}finally{await blobProbe.close();}
    const getsBefore=new Map(objectGets),maintenance=await make({now:()=>Date.now()+31*60_000});
    const collected=await maintenance.runWorker(()=>maintenance.mediaControls.sweepMedia({limit:1}));assert.equal(collected.deleted,1);
    for(const[key,n]of getsBefore)if(key!==orphanRef.objectKey)assert.equal(objectGets.get(key),n);
    const removed=await externalFetch(cfg.CARD_CLOUDBASE_BASE_URL+'/v1/storages/object/info/card-business-private/'+orphanRef.objectKey,{headers:{Authorization:`Bearer ${cfg.CLOUDBASE_APIKEY}`},signal:AbortSignal.timeout(15000)});assert.equal(removed.status,404);await removed.arrayBuffer();
    await maintenance.close();
    const lowerRef={...orphanRef,objectKey:`business/v1/merchant/${mid}/000-lower-orphan/main`};
    assert.ok(lowerRef.objectKey<orphanRef.objectKey);
    const lowerProbe=createCloudbasePgBlobStore({environment:cfg,fetchImpl:wrappedFetch});
    try{await lowerProbe.put(lowerRef,PRIVATE_TEST_PNG);}finally{await lowerProbe.close();}
    const restartedMaintenance=await make({now:()=>Date.now()+31*60_000});
    const lowerCollected=await restartedMaintenance.runWorker(()=>restartedMaintenance.mediaControls.sweepMedia({limit:1}));
    assert.equal(lowerCollected.deleted,1);
    for(const[key,n]of getsBefore)if(key!==orphanRef.objectKey)assert.equal(objectGets.get(key),n);
    const lowerRemoved=await externalFetch(cfg.CARD_CLOUDBASE_BASE_URL+'/v1/storages/object/info/card-business-private/'+lowerRef.objectKey,{headers:{Authorization:`Bearer ${cfg.CLOUDBASE_APIKEY}`},signal:AbortSignal.timeout(15000)});
    assert.equal(lowerRemoved.status,404);await lowerRemoved.arrayBuffer();await restartedMaintenance.close();
    report.orphanGc={deleted:2,normalObjectGets:0,restartedLowerKeyCollected:true,clock:'controlled_service_clock_plus_31_minutes'};
    passed('durable_orphan_gc_metadata_only_normal_objects_with_controlled_service_clock');
    stage='unknown_publish_recovery';await owner(()=>store.saveCompany(mid,{name:'未知结果前',description:''}));
    const handle=await owner(()=>s.publicationControls.prepare(mid,template.id,'publish'));
    dropName='card_cards_v2_commit';const result=await owner(()=>s.publicationControls.runWithPublicationOperation(handle,()=>store.publishCard(mid,template.id)));
    await owner(()=>store.saveCompany(mid,{name:'结果后来源已改',description:''}));await s.close();s=await make();store=s.store;
    const renewed=await s.runWorker(()=>store.createWechatSession(rootConfiguration.appid,prefix+'_open_1',86400000));a.actor={kind:'owner',appId:rootConfiguration.appid,tokenDigest:sha(renewed.token)};
    assert.deepEqual((await owner(()=>s.publicationControls.recover(mid,template.id,'publish',handle))).result,result);
    const aborted=await owner(()=>s.publicationControls.prepare(mid,template.id,'publish'));
    assert.equal((await owner(()=>s.publicationControls.abort(mid,template.id,'publish',aborted))).state,'aborted');
    await expected(()=>owner(()=>s.publicationControls.runWithPublicationOperation(aborted,()=>store.publishCard(mid,template.id))),'runtime_operation_sealed');
    passed('lost_commit_source_change_restart_new_session_recovers_first_result_and_abort_fences_late_commit');
    stage='production_http';const env={...cfg,NODE_ENV:'production',CARD_WECHAT_APP_ID:rootConfiguration.appid,CARD_WECHAT_APP_SECRET:'a'.repeat(32)};
    server=await startProductionMerchantServer({environment:env,storageServices:s,port:0,wechatFetch:async()=>{throw Error('Real login forbidden');}});
    const http=async(path,{range,head=false}={})=>new Promise((resolveRequest,reject)=>{const req=httpRequest({host:'127.0.0.1',port:server.port,path,method:head?'HEAD':'GET',headers:{Host:'runtime-verification.invalid',...(range?{Range:range}:{})}},res=>{const buffers=[];res.on('data',b=>buffers.push(b));res.on('end',()=>resolveRequest({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(buffers)}));});req.on('error',reject);req.end();});
    assert.equal((await http('/readyz')).status,200);assert.equal((await http('/admin/')).status,200);
    for(const [requested,start,end]of[['bytes=16-63',16,63],['bytes=-32',992,1023],['bytes=1000-',1000,1023]]){
      const r=await http(`/api/cards/${published.card}/media/${clip.id}`,{range:requested});assert.equal(r.status,206);assert.deepEqual(r.bytes,video.subarray(start,end+1));assert.equal(r.headers['content-range'],`bytes ${start}-${end}/1024`);}
    assert.equal((await http(`/api/cards/${published.card}/media/${clip.id}`,{range:'bytes=9999-'})).status,416);
    assert.equal((await http(`/api/cards/${published.card}/media/${clip.id}`,{head:true})).bytes.length,0);
    passed('formal_production_http_admin_health_authorized_real_upstream_range_and_head');
    await server.close();server=null;
    if(maxCapacityHook){stage='max_capacity';s=await make();store=s.store;await maxCapacityHook({services:s,owner,store,merchantId:mid,manifest:m,persist,report,actor:a.actor,environment:cfg});passed('maximum_valid_capacity');}
  }catch(error){report.failure={stage,name:['AssertionError','MerchantStoreError','AdminAuthError','StorageConfigurationError'].includes(error?.name)?error.name:'ControlledFailure',
    ...(typeof error?.code==='string'&&/^[a-z_]{1,64}$/.test(error.code)?{code:error.code}:{}),...(Number.isInteger(error?.status)?{status:error.status}:{}),
    line:/cloudbase-pg-private-runtime\.mjs:(\d+)/.exec(error?.stack??'')?.[1]??null};}
  finally {
    try{await server?.close();}catch{report.closeFailure=true;}
    for(const s of bundles)try{await s.close();}catch{report.closeFailure=true;}
    let clean=Boolean(cfg);
    if(cfg)for(const key of objectKeys)try{const path='/v1/storages/object/card-business-private/'+key.split('/').map(encodeURIComponent).join('/');
      const r=await externalFetch(cfg.CARD_CLOUDBASE_BASE_URL+path,{method:'DELETE',headers:{Authorization:`Bearer ${cfg.CLOUDBASE_APIKEY}`},redirect:'error',signal:AbortSignal.timeout(15000)});if(![200,404].includes(r.status))clean=false;await r.arrayBuffer();}catch{clean=false;}
    report.storageCleaned=clean;const times=samples.map(v=>v.ms).sort((a,b)=>a-b);report.rpc={count:samples.length,p50Ms:times[Math.floor(times.length*.5)]??null,p95Ms:times[Math.floor(times.length*.95)]??null,maxRequestBytes:Math.max(0,...samples.map(v=>v.requestBytes)),maxResponseBytes:Math.max(0,...samples.map(v=>v.responseBytes))};persist();
  }
  return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){const r=await runPrivateRuntimeFixture();console.log(JSON.stringify(r));if(r.failure||!r.storageCleaned)process.exitCode=1;}
