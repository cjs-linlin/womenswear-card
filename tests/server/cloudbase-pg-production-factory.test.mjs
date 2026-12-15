import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createStore,createAdminAuth } from '../../src/server/storage/create-store.mjs';
import { createProductionHarness } from '../support/cloudbase-pg-production-harness.mjs';
import { UI2_STORE_METHODS, UI3_STORE_METHODS, MOBILE_STORE_METHODS } from '../../src/server/storage/contracts.mjs';
const digest=v=>createHash('sha256').update(v).digest('hex');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5QAAAABJRU5ErkJggg==','base64');
const APP='wx1234567890abcdef';
async function owner(h,s) {
  const login=await s.adminAuth.login({username:h.environment.ADMIN_USERNAME,password:h.environment.ADMIN_PASSWORD});
  const adminActor=s.httpActor({url:'/api/admin/merchants',headers:{cookie:'card_admin_session='+login.token}});
  const admin=fn=>s.runRequest(adminActor,fn),pub=fn=>s.runRequest({kind:'public'},fn);
  const merchant=await admin(()=>s.store.createMerchant('合成生产账号'));
  const invite=await admin(()=>s.store.issueInvite(merchant.id,{appId:APP}));
  const session=await s.runWorker(()=>s.store.createWechatSession(APP,'synthetic-open',86400000));
  const run=fn=>s.runRequest({kind:'owner',appId:APP,tokenDigest:digest(session.token)},fn);
  await run(()=>s.store.redeemWechatInvite(APP,session.token,invite.code));
  return {merchant,session,run,admin,pub};
}
test('official factories share one verified PG runtime, private byte provider and fail-closed notification policy',async t=>{
  const h=await createProductionHarness(t),s=await h.createServices();
  assert.equal(s.ready,true);assert.equal(s.capabilities.implemented.length,63+UI2_STORE_METHODS.length+UI3_STORE_METHODS.length+MOBILE_STORE_METHODS.length);assert.equal(s.capabilities.productionEnabled,true);
  assert.ok(MOBILE_STORE_METHODS.every(name=>typeof s.store[name]==='function'));
  assert.equal(await createStore({environment:h.environment,services:s}),s.store);
  assert.equal(await createAdminAuth({environment:h.environment,services:s}),s.adminAuth);
  const a=await owner(h,s),id=a.merchant.id;
  const photo=await a.run(()=>s.store.uploadMedia(id,{kind:'image',bytes:png}));
  assert.deepEqual((await a.run(()=>s.store.getMedia(id,photo.id))).content,png);
  assert.ok([...h.objects.keys()].every(key=>key.startsWith('business/v1/merchant/'+id+'/')));
  const category=await a.run(()=>s.store.saveTerm(id,'categories',null,'分类'));
  const product=await a.run(()=>s.store.saveProduct(id,null,{name:'作品',mediaIds:[photo.id],categoryId:category.id,tagIds:[]}));
  await a.run(()=>s.store.saveProfile(id,{name:'中文名称',intro:{title:'自定义标题',mediaIds:[photo.id]}}));
  const template=await a.run(()=>s.store.saveTemplate(id,null,{name:'合成卡',sections:{intro:{selected:true}},categories:[{categoryId:category.id,productIds:[product.id]}]}));
  const published=await a.run(()=>s.store.publishCard(id,template.id));
  assert.equal((await a.pub(()=>s.store.readPublishedCard(published.card))).company.intro.title,'自定义标题');
  assert.ok(h.requests.some(r=>r.path.endsWith('/card_ui2_v1_read')&&r.params?.p_args?.operation==='cards.publicView'));
  assert.equal(h.requests.some(r=>r.params?.p_args?.dataset==='public_products'),false);
  assert.deepEqual((await a.pub(()=>s.store.readPublishedMedia(published.card,photo.id))).content,png);
  const range=await a.pub(()=>s.mediaControls.readRange({method:'readPublishedMedia',args:[published.card,photo.id],range:{start:4,end:12}}));
  assert.deepEqual(range.content,png.subarray(4,13));
  assert.ok(h.requests.some(r=>r.headers.get('range')==='bytes=4-12'));
  await assert.rejects(s.runWorker(()=>s.store.drainNotifications()),e=>e.code==='notification_sending_disabled');
  assert.equal(h.requests.filter(r=>r.path.endsWith('notification_claim')).length,0);
  await assert.rejects(a.run(()=>s.store.listMerchants()),e=>e.code==='development_auth_disabled');
  assert.equal(h.requests.some(r=>r.path.endsWith('/card_media_v1_finalize')||r.path.endsWith('/card_cards_v1_owner_inputs')),false);
});
test('private bucket or schema readiness failure prevents credential initialization and PG opening',async t=>{
  const h=await createProductionHarness(t);await h.db.exec("UPDATE storage.buckets SET public=true");
  await assert.rejects(h.createServices(),e=>e.status===503);
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_admin.admin_credentials')).rows[0].n,0);
  assert.equal(h.requests.some(r=>r.path.endsWith('/card_identity_v1_admin_credentials_configure')),false);
});

test('official PG opening requires the exact capacity migration before any administrator initialization',async t=>{
  const h=await createProductionHarness(t,{includeCapacity:false});
  await assert.rejects(h.createServices(),e=>e.status===503&&e.code==='storage_backend_unavailable');
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_admin.admin_credentials')).rows[0].n,0);
  assert.equal(h.requests.some(r=>r.path.endsWith('/card_identity_v1_admin_credentials_configure')),false);
});

test('official PG opening refuses a capacity-only database before administrator initialization',async t=>{
  const h=await createProductionHarness(t,{includeLinear:false});
  await assert.rejects(h.createServices(),e=>e.status===503&&e.code==='storage_backend_unavailable');
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_admin.admin_credentials')).rows[0].n,0);
  assert.equal(h.requests.some(r=>r.path.endsWith('/card_identity_v1_admin_credentials_configure')),false);
});
test('official PG opening refuses the prior linear database before administrator initialization',async t=>{
  const h=await createProductionHarness(t,{includeProjection:false});
  await assert.rejects(h.createServices(),e=>e.status===503&&e.code==='storage_backend_unavailable');
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_admin.admin_credentials')).rows[0].n,0);
  assert.equal(h.requests.some(r=>r.path.endsWith('/card_identity_v1_admin_credentials_configure')),false);
});

test('official PG opening refuses a prior projection database before administrator initialization',async t=>{
  const h=await createProductionHarness(t,{includeReadBudget:false});
  await assert.rejects(h.createServices(),e=>e.status===503&&e.code==='storage_backend_unavailable');
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_admin.admin_credentials')).rows[0].n,0);
  assert.equal(h.requests.some(r=>r.path.endsWith('/card_identity_v1_admin_credentials_configure')),false);
});

test('official PG opening refuses a prior read-budget database before administrator initialization',async t=>{
  const h=await createProductionHarness(t,{includeCommitSlots:false});
  await assert.rejects(h.createServices(),e=>e.status===503&&e.code==='storage_backend_unavailable');
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_admin.admin_credentials')).rows[0].n,0);
  assert.equal(h.requests.some(r=>r.path.endsWith('/card_identity_v1_admin_credentials_configure')),false);
});

test('official PG opening refuses a prior commit-slots database before administrator initialization',async t=>{
  const h=await createProductionHarness(t,{includeGatewayBudget:false});
  await assert.rejects(h.createServices(),e=>e.status===503&&e.code==='storage_backend_unavailable');
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_admin.admin_credentials')).rows[0].n,0);
  assert.equal(h.requests.some(r=>r.path.endsWith('/card_identity_v1_admin_credentials_configure')),false);
});

test('official PG opening refuses a prior gateway-budget database before administrator initialization',async t=>{
  const h=await createProductionHarness(t,{includeLockBudget:false});
  await assert.rejects(h.createServices(),e=>e.status===503&&e.code==='storage_backend_unavailable');
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_admin.admin_credentials')).rows[0].n,0);
  assert.equal(h.requests.some(r=>r.path.endsWith('/card_identity_v1_admin_credentials_configure')),false);
});

test('official PG opening refuses a prior lock-budget database before administrator initialization',async t=>{
  const h=await createProductionHarness(t,{includeTemplateVisibility:false});
  await assert.rejects(h.createServices(),e=>e.status===503&&e.code==='storage_backend_unavailable');
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_admin.admin_credentials')).rows[0].n,0);
  assert.equal(h.requests.some(r=>r.path.endsWith('/card_identity_v1_admin_credentials_configure')),false);
});

test('official PG opening refuses a prior template-visibility database before administrator initialization',async t=>{
  const h=await createProductionHarness(t,{includePublicRead:false});
  await assert.rejects(h.createServices(),e=>e.status===503&&e.code==='storage_backend_unavailable');
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_admin.admin_credentials')).rows[0].n,0);
  assert.equal(h.requests.some(r=>r.path.endsWith('/card_identity_v1_admin_credentials_configure')),false);
});

test('official PG client retries two pre-execution pool misses with one immutable write and one database effect',async t=>{
  let misses=2;
  const path='/v1/rdb/rest/rpc/card_ui2_v1_command';
  const h=await createProductionHarness(t,{beforeFetch:event=>{
    if(event.path===path&&misses-->0)return Response.json({code:'DATABASE_PGRST003',message:'Timed out acquiring connection from connection pool.'},{status:504});
  }});
  const s=await h.createServices(),a=await owner(h,s);
  const result=await a.run(()=>s.store.saveContact(a.merchant.id,{name:'池等待后写入',phone:'13812345678'}));
  assert.equal(result.name,'池等待后写入');
  const attempts=h.requests.filter(event=>event.path===path);
  assert.equal(attempts.length,3);
  assert.deepEqual(attempts.map(event=>JSON.stringify(event.params)),Array(3).fill(JSON.stringify(attempts[0].params)));
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_app.operation_requests WHERE request_id=$1',[attempts[0].params.p_request.requestId])).rows[0].n,1);
  assert.equal((await h.db.query("SELECT contact->>'name' AS name FROM card_app.merchants WHERE id=$1",[a.merchant.id])).rows[0].name,'池等待后写入');
});

test('shutdown stops further notification claims while waiting for the already accepted sender and finish',async t=>{
  let release,entered,sendCount=0;
  const sending=new Promise(resolve=>{entered=resolve;}),hold=new Promise(resolve=>{release=resolve;});
  const h=await createProductionHarness(t);
  const s=await h.createServices({notificationSendingEnabled:true,workerEnabled:true,sendNotification:async()=>{
    sendCount++;entered();await hold;return {outcome:'delivered'};
  }});
  const a=await owner(h,s),mid=a.merchant.id;
  await a.run(()=>s.store.saveContact(mid,{name:'合成联系',phone:'13812345678'}));
  await a.run(()=>s.store.saveQuestionnaire(mid,{questions:[{id:'message',type:'text',title:'合成题目',required:false}]}));
  await a.run(()=>s.store.saveNotificationSettings(mid,{enabled:true,groupName:'显式隔离模拟群'}));
  const template=await a.run(()=>s.store.saveTemplate(mid,null,{name:'合成名片',sections:{intro:{selected:true}},categories:[]}));
  const card=await a.run(()=>s.store.publishCard(mid,template.id));
  for(let n=0;n<2;n++){
    const visitor=await a.pub(()=>s.store.createCardVisitor(card.card));
    await a.pub(()=>s.store.submitCardContact(card.card,visitor.token,{revision:card.revision,submissionKey:'synthetic-shutdown-'+n,answers:{}}));
  }
  const work=s.runWorker(()=>s.store.drainNotifications());await sending;
  s.stopNotificationClaims();release();await work;
  assert.equal(sendCount,1);
  assert.equal(h.requests.filter(r=>r.path.endsWith('/card_engagement_v1_notification_claim')).length,1);
  assert.equal((await h.db.query("SELECT count(*)::int AS n FROM card_app.notification_outbox WHERE state='pending'")).rows[0].n,1);
});
