import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { initializeLocalMerchantContent, localMerchantContent } from '../../src/server/local-merchant-content.mjs';
import { installLocalMediaQuota, DEFAULT_MEDIA_LIMIT_BYTES } from '../../src/server/local-media-quota.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';
import { validateUi2MediaUpload } from '../../src/server/storage/cloudbase-pg/ui2-media-policy.mjs';
import { validateUi2MediaResult } from '../../src/server/storage/cloudbase-pg/ui2-media-adapter.mjs';
import { createRuntimeDatabase, seedRuntimeOwner, RUNTIME_NOW, RUNTIME_OWNER } from '../support/cloudbase-pg-runtime-harness.mjs';
import { createProductionMediaExtension } from '../../src/server/storage/cloudbase-pg/production-media-adapter.mjs';
import { createBusinessBus } from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import { BUSINESS_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/business-registry.mjs';
import { MEDIA_RUNTIME_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/media-runtime-registry.mjs';
import { decodeRuntimeError } from '../../src/server/storage/cloudbase-pg/runtime-errors.mjs';
import { initializeLocalPlatformContact, localPlatformContact } from '../../src/server/local-platform-contact.mjs';
import { dispatchPlatformContact } from '../../src/server/local-platform-contact-routes.mjs';
import { Readable } from 'node:stream';
import { deflateSync, crc32 } from 'node:zlib';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const VIDEO = Buffer.alloc(24); VIDEO.writeUInt32BE(24); VIDEO.write('ftyp', 4);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test('SQLite quota counts physical BLOBs, posters and old source objects exactly once and blocks bypass writes', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE merchants(id TEXT PRIMARY KEY); CREATE TABLE company_profiles(merchant_id TEXT PRIMARY KEY,name TEXT,description TEXT); INSERT INTO merchants VALUES(\'m\'),(\'other\');');
  initializeLocalMerchantContent(db);
  const quota = installLocalMediaQuota(db); installLocalMediaQuota(db);
  assert.equal(quota.getMediaUsage('m').limitBytes, DEFAULT_MEDIA_LIMIT_BYTES);
  const put = (id, merchant, bytes = PNG, claimed = 1) => db.prepare('INSERT INTO merchant_media(id,merchant_id,kind,content_type,bytes,content) VALUES(?,?,\'image\',\'image/png\',?,?)').run(id, merchant, claimed, bytes);
  put('source','m'); put('crop','m');
  db.prepare('INSERT INTO merchant_image_sources VALUES(?,?)').run('crop','source');
  db.prepare('INSERT INTO merchant_media_posters VALUES(?,?,?,?,?)').run('source','m','image/png',1,PNG);
  put('other','other');
  assert.equal(quota.getMediaUsage('m').usedBytes, PNG.length * 3);
  quota.setMediaLimit('m', PNG.length * 3);
  assert.throws(() => put('blocked','m'), /UI2_MEDIA_QUOTA_EXCEEDED/);
  assert.throws(() => db.prepare('UPDATE merchant_media SET content=? WHERE id=\'crop\'').run(Buffer.concat([PNG,PNG])), /UI2_MEDIA_QUOTA_EXCEEDED/);
  assert.equal(quota.getMediaUsage('m').usedBytes, PNG.length * 3);
  assert.equal(quota.mapError(new Error('UI2_MEDIA_QUOTA_EXCEEDED')).code, 'quota_exceeded');
  db.prepare('DELETE FROM merchant_media_posters WHERE media_id=?').run('source');
  put('after-delete','m');
  assert.equal(quota.getMediaUsage('m').usedBytes, PNG.length * 3);
});

test('SQLite main+poster failure rolls back the whole upload and schema2 validates actual dimensions/type/bytes', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE merchants(id TEXT PRIMARY KEY); CREATE TABLE company_profiles(merchant_id TEXT PRIMARY KEY,name TEXT,description TEXT); INSERT INTO merchants VALUES(\'m\');');
  initializeLocalMerchantContent(db); const quota = installLocalMediaQuota(db);
  const transaction = fn => { db.exec('BEGIN'); try { const value = fn(); db.exec('COMMIT'); return value; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  const content = localMerchantContent(db, { transaction, getCompany: () => ({}), getMerchant: () => ({}), StoreError: MerchantStoreError, now: () => RUNTIME_NOW });
  const upload = quota.wrapUploadMedia(content.uploadMedia);
  quota.setMediaLimit('m', VIDEO.length + PNG.length - 1);
  assert.throws(() => upload('m',{kind:'video',bytes:VIDEO,posterBytes:PNG}), e => e.code === 'quota_exceeded');
  assert.equal(quota.getMediaUsage('m').usedBytes,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM merchant_media').get().n,0);
  assert.equal(validateUi2MediaUpload({schemaVersion:2,kind:'image',bytes:PNG}),true);
  const edge = Buffer.from(PNG); edge.writeUInt32BE(1600,16);
  assert.equal(validateUi2MediaUpload({schemaVersion:2,kind:'image',bytes:edge}),true);
  const wide = Buffer.from(PNG); wide.writeUInt32BE(1601,16);
  assert.throws(() => validateUi2MediaUpload({schemaVersion:2,kind:'image',bytes:wide}),e => e.code === 'unsupported_media');
  assert.throws(() => validateUi2MediaUpload({schemaVersion:2,kind:'image',bytes:Buffer.concat([PNG,Buffer.alloc(300*1024)])}),e => e.code === 'media_too_large');
  assert.throws(() => validateUi2MediaUpload({schemaVersion:2,kind:'image',contentType:'image/jpeg',bytes:PNG}),e => e.code === 'unsupported_media');
  assert.throws(() => validateUi2MediaUpload({schemaVersion:2,kind:'video',bytes:Buffer.concat([VIDEO,Buffer.alloc(16*1024*1024)])}),e => e.code === 'media_too_large');
  const videoAtLimit=Buffer.concat([VIDEO,Buffer.alloc(16*1024*1024-VIDEO.length)]);
  assert.equal(validateUi2MediaUpload({schemaVersion:2,kind:'video',bytes:videoAtLimit}),true);
  assert.equal(validateUi2MediaUpload({kind:'image',bytes:wide}),true,'legacy input is kept behind the explicit version boundary');
  assert.equal(validateUi2MediaResult('media_usage',quota.getMediaUsage('m')),true);
  assert.equal(validateUi2MediaResult('media_usage',{usedBytes:1}),false);
  assert.equal(validateUi2MediaResult('another',{}),undefined);
  quota.setMediaLimit('m',DEFAULT_MEDIA_LIMIT_BYTES);
  const oldImage=Buffer.concat([PNG,Buffer.alloc(5*1024*1024-PNG.length)]);
  const old=upload('m',{kind:'image',bytes:oldImage});
  assert.deepEqual(Buffer.from(content.getMedia('m',old.id).content),oldImage,'legacy five-MiB originals remain readable');
  assert.throws(()=>upload('m',{schemaVersion:2,kind:'image',bytes:oldImage}),e=>e.code==='media_too_large');
});

async function fixture(t) {
  const db = await createRuntimeDatabase(); t.after(() => db.close());
  const merchantId = 'runtime-owner'; await seedRuntimeOwner({db,merchantId});
  await db.exec(await readFile(new URL('../../cloudbase/migrations/20261211102000_card_ui2_media.sql',import.meta.url),'utf8'));
  const context = actor => ({actor,nowMs:RUNTIME_NOW,clockSampleMs:Date.now()});
  const call = async (operation,args,actor=RUNTIME_OWNER) => db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE service_role');
    await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
    return (await tx.query(`SELECT public.card_media_v2_${operation}($1::jsonb,$2::jsonb) AS value`,[JSON.stringify(context(actor)),JSON.stringify(args)])).rows[0].value;
  });
  const usage = async () => db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE service_role'); await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
    return (await tx.query('SELECT card_app.ui2_media_usage($1) AS value',[merchantId])).rows[0].value;
  });
  const stageArgs = ({poster=false,kind='owner',size=VIDEO.length}={}) => {
    const mediaId=randomUUID(),material=Buffer.alloc(size);VIDEO.copy(material);
    const ref=(part,bytes,type)=>({bucket:'card-business-private',objectKey:`business/v1/${kind==='owner'?`merchant/${merchantId}`:'platform'}/${mediaId}/${part}`,contentType:type,bytes:bytes.length,sha256:digest(bytes)});
    return {operationId:randomUUID(),issuedAtMs:RUNTIME_NOW,kind,merchantId:kind==='owner'?merchantId:null,mediaId,mediaKind:kind==='owner'?'video':'image',contentType:kind==='owner'?'video/mp4':'image/png',bytes:kind==='owner'?size:PNG.length,sourceMediaId:null,
      objects:{main:ref('main',kind==='owner'?material:PNG,kind==='owner'?'video/mp4':'image/png'),...(poster?{poster:ref('poster',PNG,'image/png')}:{})}};
  };
  const add = async ref => db.query('INSERT INTO storage.objects(id,bucket_id,name,metadata,created_at) VALUES($1,$2,$3,$4::jsonb,$5)',[randomUUID(),ref.bucket,ref.objectKey,JSON.stringify({size:ref.bytes,mimetype:ref.contentType}),new Date(RUNTIME_NOW-3600000)]);
  const limit = bytes => db.query('UPDATE card_app.merchants SET media_limit_bytes=$1 WHERE id=$2',[bytes,merchantId]);
  return {db,merchantId,call,usage,stageArgs,add,limit};
}
const handle = value => ({operationId:value.operationId,issuedAtMs:value.issuedAtMs,stageHash:value.stageHash});
const service = {kind:'service'};

test('PG real stage transaction reserves main+poster, deduplicates retry and concurrent stages cannot exceed quota', async t => {
  const h=await fixture(t); const baseline=await h.usage(); assert.equal(baseline.usedBytes,72); assert.equal(baseline.limitBytes,DEFAULT_MEDIA_LIMIT_BYTES);
  const args=h.stageArgs({poster:true}); await h.limit(72+args.bytes+PNG.length);
  const first=await h.call('stage',args); assert.deepEqual(await h.call('stage',args),first);
  assert.equal((await h.usage()).reservedBytes,args.bytes+PNG.length);
  await assert.rejects(h.call('stage',h.stageArgs()),e=>e.code==='PT413'&&e.message.includes('quota_exceeded'));
  await h.limit(72+(args.bytes+PNG.length)*2);
  const candidates=await Promise.allSettled([h.call('stage',h.stageArgs({poster:true})),h.call('stage',h.stageArgs({poster:true}))]);
  assert.equal(candidates.filter(v=>v.status==='fulfilled').length,1);
  assert.equal((await h.usage()).reservedBytes,(args.bytes+PNG.length)*2);
});

test('PG partial upload keeps full reservation across GC failure, releases only confirmed parts and commits reserved to used', async t => {
  const h=await fixture(t), args=h.stageArgs({poster:true}); await h.limit(72+args.bytes+PNG.length);
  const staged=await h.call('stage',args); await h.add(args.objects.main);
  const claim=await h.call('gc_claim',{...handle(staged),objects:args.objects},service);
  assert.equal(claim.state,'delete_claimed');
  await assert.rejects(h.call('gc_finish',{operationId:claim.operationId,claimId:claim.claimId,stageHash:claim.stageHash,deleted:[args.objects.main]},service));
  assert.equal((await h.usage()).reservedBytes,args.bytes+PNG.length);
  await assert.rejects(h.call('stage',h.stageArgs()),e=>e.code==='PT413');
  await h.call('gc_finish',{operationId:claim.operationId,claimId:claim.claimId,stageHash:claim.stageHash,deleted:[args.objects.poster]},service);
  assert.equal((await h.usage()).reservedBytes,args.bytes);
  await h.db.query('DELETE FROM storage.objects WHERE name=$1',[args.objects.main.objectKey]);
  await h.call('gc_finish',{operationId:claim.operationId,claimId:claim.claimId,stageHash:claim.stageHash,deleted:[args.objects.main]},service);
  assert.equal((await h.usage()).reservedBytes,0);
  const committedArgs=h.stageArgs({poster:true}),next=await h.call('stage',committedArgs);
  for(const ref of Object.values(committedArgs.objects)) await h.add(ref);
  const result=await h.call('commit',handle(next));
  assert.equal(result.hasPoster,true); assert.equal((await h.usage()).usedBytes,72+args.bytes+PNG.length); assert.equal((await h.usage()).reservedBytes,0);
  assert.equal((await h.call('reconcile',handle(next))).state,'committed');
});

test('PG includes old posters, distinct source objects and Storage orphans; unreliable usage blocks writes but remains readable', async t => {
  const h=await fixture(t); const orphan=h.stageArgs({size:128}).objects.main; await h.add(orphan);
  const old=(await h.db.query("SELECT objects FROM card_app.merchant_media WHERE id='photo'")).rows[0].objects;
  const poster={...old.main,objectKey:old.main.objectKey.replace('/main','/poster'),bytes:PNG.length,sha256:digest(PNG)};
  await h.db.query("UPDATE card_app.merchant_media SET objects=$1::jsonb,source_id='intro' WHERE id='photo'",[JSON.stringify({...old,poster})]);
  assert.equal((await h.usage()).usedBytes,72+128+PNG.length);
  await h.limit(72+128+PNG.length); await assert.rejects(h.call('stage',h.stageArgs()),e=>e.code==='PT413');
  await h.db.query("UPDATE storage.objects SET metadata='{}'::jsonb WHERE name=$1",[orphan.objectKey]);
  const broken=await h.usage(); assert.equal(broken.reliable,false);
  await assert.rejects(h.call('stage',h.stageArgs()),e=>e.code==='PT503'&&e.message.includes('media_usage_unavailable'));
  assert.equal((await h.db.query("SELECT bytes FROM card_app.merchant_media WHERE id='photo'")).rows[0].bytes,24);
});

test('production adapter retains failed partial upload reservation, blocks next PUT and recovers only through original fenced GC', async t => {
  const h=await fixture(t); await h.limit(72+VIDEO.length+PNG.length);
  const data=new Map(), calls=[]; let posterFails=true,deleteFails=true,commitResponseLost=false;
  const client={async rpc(name,params) {
    try { const value=(await h.db.transaction(async tx=>{
      await tx.exec('SET LOCAL ROLE service_role');await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
      return tx.query(`SELECT public.${name}($1::jsonb,$2::jsonb) AS value`,[JSON.stringify(params.p_context),JSON.stringify(params.p_args)]);
    })).rows[0].value;
      if(commitResponseLost&&name==='card_media_v2_commit'){commitResponseLost=false;throw new Error('synthetic lost commit response');}
      return value;
    } catch(e) {
      throw decodeRuntimeError({status:Number(e.code?.slice(2)),payload:{code:e.code,message:e.message}}) ?? e;
    }
  }};
  const blobStore={kind:'cloudbase-pg-private',bucket:'card-business-private',prefix:'business/v1/',
    async put(ref,bytes) {calls.push(['put',ref.objectKey]);if(posterFails&&ref.objectKey.endsWith('/poster'))throw new Error('synthetic poster failure');data.set(ref.objectKey,bytes);await h.add(ref);},
    async get(ref) {if(!data.has(ref.objectKey))throw new Error('missing');return {bytes:data.get(ref.objectKey),contentType:ref.contentType};},
    async getRange() {throw new Error('unused');},
    async info(ref) {return data.has(ref.objectKey)?{bytes:ref.bytes,contentType:ref.contentType}:null;},
    async remove(ref) {calls.push(['delete',ref.objectKey]);if(deleteFails)throw new Error('synthetic GC outage');data.delete(ref.objectKey);await h.db.query('DELETE FROM storage.objects WHERE name=$1',[ref.objectKey]);},
    async *listPages(){yield {items:[],cursor:null,done:true};},async hashUnknownObject(){throw new Error('unused');}};
  const core=createBusinessBus({client,descriptors:[...BUSINESS_RPC_DESCRIPTORS,...MEDIA_RUNTIME_RPC_DESCRIPTORS],now:()=>RUNTIME_NOW,blobStore});t.after(()=>core.close());
  const run=fn=>core.runWithContext({actor:RUNTIME_OWNER},fn),maintain=fn=>core.runWithContext({actor:service},fn);
  const media=createProductionMediaExtension(core.bus,{client,blobStore,runMaintenance:maintain});
  await assert.rejects(run(()=>media.methods.uploadMedia(h.merchantId,{schemaVersion:2,kind:'video',bytes:VIDEO,posterBytes:PNG})));
  assert.equal((await h.usage()).reservedBytes,VIDEO.length);
  // Poster never reached Storage and absence was confirmed, so only that
  // individual reservation was released; the surviving main remains charged.
  assert.equal(data.size,1);const before=calls.filter(c=>c[0]==='put').length;
  await assert.rejects(run(()=>media.methods.uploadMedia(h.merchantId,{schemaVersion:2,kind:'video',bytes:VIDEO,posterBytes:PNG})));
  assert.equal(calls.filter(c=>c[0]==='put').length,before);
  deleteFails=false;posterFails=false;
  await maintain(()=>media.controls.sweepMedia());assert.equal((await h.usage()).reservedBytes,0);assert.equal(data.size,0);
  commitResponseLost=true;const deletesBefore=calls.filter(c=>c[0]==='delete').length;
  const result=await run(()=>media.methods.uploadMedia(h.merchantId,{schemaVersion:2,kind:'video',bytes:VIDEO,posterBytes:PNG}));
  assert.equal(result.hasPoster,true);assert.equal((await h.usage()).usedBytes,72+VIDEO.length+PNG.length);
  assert.equal(calls.filter(c=>c[0]==='delete').length,deletesBefore,'lost commit response is reconciled without compensation');
});

test('persistent administrator stages merchant media explicitly, platform media is independent and public actors fail', async t=>{
  const h=await fixture(t),admin={kind:'admin',epoch:'e'.repeat(43),tokenDigest:'b'.repeat(64)};
  await h.db.query("INSERT INTO card_admin.admin_credentials(id,username,password_verifier,credential_source,credential_epoch,session_policy) VALUES(1,'fixture-admin','unusable','hash',$1,'[]')",[admin.epoch]);
  await h.db.query('INSERT INTO card_admin.admin_sessions(token_digest,credential_epoch,created_at,expires_at) VALUES($1,$2,$3,$4)',[admin.tokenDigest,admin.epoch,new Date(RUNTIME_NOW-60000),new Date(RUNTIME_NOW+86400000)]);
  await h.limit(72);const platform=h.stageArgs({kind:'platform'}),staged=await h.call('stage',platform,admin);
  await h.add(platform.objects.main);await h.call('commit',handle(staged),admin);
  assert.equal((await h.usage()).usedBytes,72);assert.equal((await h.usage()).reservedBytes,0);
  await h.limit(72+VIDEO.length);const owner=h.stageArgs(),ownerStage=await h.call('stage',owner,admin);
  await h.add(owner.objects.main);await h.call('commit',handle(ownerStage),admin);
  assert.equal((await h.usage()).usedBytes,72+VIDEO.length);
  await assert.rejects(h.call('stage',h.stageArgs(),{kind:'public'}));
  await h.db.query('DELETE FROM card_admin.admin_sessions');
  await assert.rejects(h.call('stage',h.stageArgs(),admin));
});

function widePng() {
  const chunk=(type,bytes)=>{const tag=Buffer.from(type),length=Buffer.alloc(4),crc=Buffer.alloc(4);length.writeUInt32BE(bytes.length);crc.writeUInt32BE(crc32(Buffer.concat([tag,bytes])));return Buffer.concat([length,tag,bytes,crc]);};
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(2000);ihdr.writeUInt32BE(2,4);ihdr[8]=8;ihdr[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.alloc((2000*3+1)*2))),chunk('IEND',Buffer.alloc(0))]);
}

test('platform multipart and SQLite/production stores enforce schema2 actual image bytes and dimensions before persistence', async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());initializeLocalPlatformContact(db);
  const store=localPlatformContact(db,{transaction:fn=>fn(),StoreError:MerchantStoreError,defaults:{}});
  const wide=widePng(),reviewSample=Buffer.concat([wide,Buffer.alloc(409668-wide.length)]);
  assert.equal(reviewSample.length,409668);assert.equal(reviewSample.readUInt32BE(16),2000);
  assert.throws(()=>store.uploadPlatformContactQr({kind:'image',bytes:reviewSample}),e=>e.code==='media_too_large');
  assert.throws(()=>store.uploadPlatformContactQr({kind:'image',bytes:wide}),e=>e.code==='unsupported_media');
  assert.throws(()=>store.uploadPlatformContactQr({kind:'image',data:reviewSample.toString('base64')}),e=>e.code==='media_too_large');
  const current=store.uploadPlatformContactQr({kind:'image',bytes:PNG});assert.equal(current.bytes,PNG.length);
  const multipart=async bytes=>{
    const form=new FormData();form.append('kind','image');form.append('file',new Blob([bytes],{type:'image/png'}),'qr.png');
    const body=new Request('http://localhost/qr',{method:'POST',body:form});
    const request=Readable.from([Buffer.from(await body.arrayBuffer())]);request.method='POST';request.headers={'content-type':body.headers.get('content-type')};return request;
  };
  let calls=0,authorizations=0;
  const route=async bytes=>dispatchPlatformContact({request:await multipart(bytes),response:{},pathname:'/api/admin/platform-contact/qr',
    authorizeAdmin:async()=>authorizations++,sendJson(){},store:{uploadPlatformContactQr(input){calls++;assert.equal(input.schemaVersion,2);return store.uploadPlatformContactQr(input);}}});
  await assert.rejects(route(reviewSample),e=>e.code==='media_too_large');
  assert.equal(calls,1);assert.equal(authorizations,2);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM platform_media').get().n,1);
  let rpcCalls=0;
  const unavailable=async()=>{rpcCalls++;throw new Error('platform policy must reject before RPC or Storage');};
  const blobStore={kind:'cloudbase-pg-private',bucket:'card-business-private',prefix:'business/v1/',...Object.fromEntries(['put','get','getRange','info','listPages','hashUnknownObject','remove'].map(name=>[name,unavailable]))};
  const production=createProductionMediaExtension({callRuntime:unavailable,read:unavailable},{client:{},blobStore});
  await assert.rejects(production.methods.uploadPlatformContactQr({kind:'image',bytes:reviewSample}),e=>e.code==='media_too_large');
  await assert.rejects(production.methods.uploadPlatformContactQr({kind:'image',bytes:wide}),e=>e.code==='unsupported_media');
  assert.equal(rpcCalls,0);
});

test('SQLite and PG quota limit helpers reject zero and increment draft version exactly once only for changed limits',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec("CREATE TABLE merchants(id TEXT PRIMARY KEY); CREATE TABLE company_profiles(merchant_id TEXT PRIMARY KEY,name TEXT,description TEXT); INSERT INTO merchants VALUES('m');");
  initializeLocalMerchantContent(db);const quota=installLocalMediaQuota(db);
  const version=()=>db.prepare("SELECT data_version AS v FROM merchants WHERE id='m'").get().v;
  const first=version();quota.setMediaLimit('m',DEFAULT_MEDIA_LIMIT_BYTES);assert.equal(version(),first);
  assert.throws(()=>quota.setMediaLimit('m',0),e=>e.code==='invalid_input');assert.equal(version(),first);
  quota.setMediaLimit('m',1);assert.equal(version(),first+1);quota.setMediaLimit('m',1);assert.equal(version(),first+1);
  quota.setMediaLimit('m',2);assert.equal(version(),first+2);
  const h=await fixture(t),pgVersion=async()=>Number((await h.db.query('SELECT data_version AS v FROM card_app.merchants WHERE id=$1',[h.merchantId])).rows[0].v);
  const setLimit=limit=>h.db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE service_role');await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");return tx.query('SELECT card_app.ui2_media_set_limit($1,$2)',[h.merchantId,limit]);});
  const initial=await pgVersion();await setLimit(DEFAULT_MEDIA_LIMIT_BYTES);assert.equal(await pgVersion(),initial);
  await assert.rejects(setLimit(0));assert.equal(await pgVersion(),initial);
  await setLimit(1);assert.equal(await pgVersion(),initial+1);await setLimit(1);assert.equal(await pgVersion(),initial+1);
  await setLimit(2);assert.equal(await pgVersion(),initial+2);
});
