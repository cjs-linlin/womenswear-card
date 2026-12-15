import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createStore,createAdminAuth } from '../../src/server/storage/create-store.mjs';
import { createProductionHarness } from '../support/cloudbase-pg-production-harness.mjs';
import { UI2_STORE_METHODS, UI3_STORE_METHODS, MOBILE_STORE_METHODS } from '../../src/server/storage/contracts.mjs';
import { createMerchantHttpHandler } from '../../src/server/local-server.mjs';
import { MOBILE_COOKIE_NAME } from '../../src/server/storage/domain/mobile-auth.mjs';
import { UI4_MIGRATION_VERSIONS, UI4_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/ui4-admin-bridge.mjs';
import { MOBILE_MIGRATION_VERSIONS, MOBILE_READINESS_RPC_COUNT, MOBILE_READINESS_TABLE_COUNT, MOBILE_BRIDGE_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/mobile-runtime-bridge.mjs';
import { PRODUCTION_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/production-runtime.mjs';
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

async function factoryHttp(t, harnessOptions = {}) {
  const h = await createProductionHarness(t, harnessOptions);
  const s = await h.createServices();
  const server = createServer(createMerchantHttpHandler({ store: s.store, adminAuth: s.adminAuth,
    mediaControls: s.mediaControls, publicationControls: s.publicationControls, storageContext: s,
    wechat: { appId: APP, exchange: async () => { throw new Error('No real wechat exchange allowed.'); } },
  }));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise((resolve, reject) => {
    server.closeAllConnections();
    server.close(error => error ? reject(error) : resolve());
  }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const adminOrigin = h.environment.ADMIN_PUBLIC_ORIGIN;
  const send = async (path, { method = 'GET', body, cookie, origin: headerOrigin = origin, headers = {} } = {}) => {
    const response = await fetch(origin + path, { method, headers: {
      ...(headerOrigin === null ? {} : { Origin: headerOrigin }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    const bytes = Buffer.from(await response.arrayBuffer());
    let data = null;
    if (bytes.length) { try { data = JSON.parse(bytes.toString('utf8')); } catch {} }
    return { status: response.status, data, bytes, headers: response.headers };
  };
  const dbQuery = async (sql, params = []) => (await h.db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE service_role');
    await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", ['service_role']);
    return (await tx.query(sql, params)).rows;
  }));
  const adminLogin = await send('/api/admin/auth/login', { method: 'POST', origin: adminOrigin,
    body: { username: h.environment.ADMIN_USERNAME, password: h.environment.ADMIN_PASSWORD } });
  assert.equal(adminLogin.status, 200, JSON.stringify(adminLogin.data));
  const adminCookie = adminLogin.headers.get('set-cookie').split(';')[0];
  const createMerchant = async name => {
    const res = await send('/api/admin/merchants', { method: 'POST', cookie: adminCookie, origin: adminOrigin, body: { name } });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return res.data;
  };
  const setCredentials = async (merchantId, phone, password) => {
    const res = await send(`/api/admin/merchants/${merchantId}/mobile-credentials`, {
      method: 'PUT', cookie: adminCookie, origin: adminOrigin, body: { phone, password },
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(JSON.stringify(res.data).includes(password), false);
    assert.equal(JSON.stringify(res.data).includes('verifier'), false);
    return res.data;
  };
  const mobileLogin = async (phone, password) => {
    const res = await send('/api/mobile/auth/login', { method: 'POST', origin, body: { phone, password } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(JSON.stringify(res.data).includes(password), false);
    const token = /^card_mobile_session=([A-Za-z0-9_-]{43});/.exec(res.headers.get('set-cookie'))[1];
    assert.equal(JSON.stringify(res.data).includes(token), false);
    return { token, cookie: `${MOBILE_COOKIE_NAME}=${token}`, expiresAt: res.data.expiresAt };
  };
  const upload = async (cookie, bytes) => {
    const form = new FormData();
    form.set('kind', 'image');
    form.set('file', new Blob([bytes], { type: 'image/png' }), 'upload.png');
    const response = await fetch(`${origin}/api/mobile/media/upload`, {
      method: 'POST', headers: { Cookie: cookie, Origin: origin }, body: form,
    });
    const responseBytes = Buffer.from(await response.arrayBuffer());
    let data = null;
    if (responseBytes.length) { try { data = JSON.parse(responseBytes.toString('utf8')); } catch {} }
    return { status: response.status, data, bytes: responseBytes };
  };
  return { h, s, origin, adminOrigin, send, adminCookie, createMerchant, setCredentials, mobileLogin, upload, dbQuery };
}

test('official PG opening refuses the prior 29-migration schema before administrator initialization', async t => {
  const h = await createProductionHarness(t, { includeMobile: false });
  await assert.rejects(h.createServices(), e => e.status === 503 && e.code === 'storage_backend_unavailable');
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_admin.admin_credentials')).rows[0].n, 0);
  assert.equal(h.requests.some(r => r.path.endsWith('/card_identity_v1_admin_credentials_configure')), false);
});

test('official PG opening refuses the 31-migration schema missing mobile runtime before administrator initialization', async t => {
  const h = await createProductionHarness(t, { includeMobile: true, includeMobileRuntime: false });
  await assert.rejects(h.createServices(), e => e.status === 400 || e.status === 503);
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_admin.admin_credentials')).rows[0].n, 0);
  assert.equal(h.requests.some(r => r.path.endsWith('/card_identity_v1_admin_credentials_configure')), false);
});

test('32-migration production factory serves mobile media over real HTTP with controls and an independent mobile principal domain', async t => {
  assert.equal(MOBILE_MIGRATION_VERSIONS.length, 32);
  assert.deepEqual(MOBILE_MIGRATION_VERSIONS.slice(0, 29), [...UI4_MIGRATION_VERSIONS]);
  assert.deepEqual(MOBILE_MIGRATION_VERSIONS.slice(-3), ['20261214010000', '20261214011000', '20261214012000']);
  assert.equal(MOBILE_READINESS_RPC_COUNT, 84);
  assert.equal(MOBILE_READINESS_TABLE_COUNT, 27);
  const readDescriptor = MOBILE_BRIDGE_RPC_DESCRIPTORS.find(d => d.name === 'card_ui2_v1_read');
  const commandDescriptor = MOBILE_BRIDGE_RPC_DESCRIPTORS.find(d => d.name === 'card_ui2_v1_command');
  const ui4Read = UI4_RPC_DESCRIPTORS.find(d => d.name === 'card_ui2_v1_read');
  const readiness = (migrations = MOBILE_MIGRATION_VERSIONS, rpcCount = MOBILE_READINESS_RPC_COUNT,
    tableCount = MOBILE_READINESS_TABLE_COUNT) => ({ schemaVersion: 2, operation: 'readiness',
    value: { ready: true, migrations: [...migrations], rpcCount, tableCount } });
  assert.ok(PRODUCTION_RPC_DESCRIPTORS.includes(readDescriptor));
  assert.ok(PRODUCTION_RPC_DESCRIPTORS.includes(commandDescriptor));
  assert.equal(readDescriptor.validateResult(readiness()), true);
  for (const invalid of [
    readiness(UI4_MIGRATION_VERSIONS, 81, 24),
    readiness(MOBILE_MIGRATION_VERSIONS.slice(0, 31)),
    readiness([...MOBILE_MIGRATION_VERSIONS.slice(0, 31), MOBILE_MIGRATION_VERSIONS[30]]),
    readiness([...MOBILE_MIGRATION_VERSIONS].reverse()),
    readiness([...MOBILE_MIGRATION_VERSIONS, '20261214013000']),
    readiness(MOBILE_MIGRATION_VERSIONS, 83, 27),
    readiness(MOBILE_MIGRATION_VERSIONS, 84, 26),
    { ...readiness(), schemaVersion: 1 },
    { ...readiness(), extra: true },
    { schemaVersion: 2, operation: 'readiness', value: { ...readiness().value, ready: false } },
    { schemaVersion: 2, operation: 'readiness', value: { ...readiness().value, extra: true } },
    { schemaVersion: 2, operation: 'readiness', value: { ready: true, migrations: [...MOBILE_MIGRATION_VERSIONS],
      rpcCount: MOBILE_READINESS_RPC_COUNT } },
    null,
  ]) assert.equal(readDescriptor.validateResult(invalid), false);
  const nonReadiness = { schemaVersion: 2, operation: 'home.get', value: { invalid: true } };
  assert.equal(readDescriptor.validateResult(nonReadiness), ui4Read.validateResult(nonReadiness));
  assert.equal(readDescriptor.validateResult(nonReadiness), false);
  assert.equal(commandDescriptor.validateResult(readiness()), false);

  const f = await factoryHttp(t);
  assert.equal(f.s.ready, true);
  assert.equal(typeof f.s.mediaControls?.resolveMedia, 'function');
  assert.equal(typeof f.s.mediaControls?.readRange, 'function');
  const merchant = await f.createMerchant('合成生产手机商家A');
  await f.setCredentials(merchant.id, '13800000123', 'Synthetic-factory-A-2026!');
  const login = await f.mobileLogin('13800000123', 'Synthetic-factory-A-2026!');
  const bigPng = Buffer.concat([png, Buffer.alloc(307200 - png.length)]);
  const uploaded = await f.upload(login.cookie, bigPng);
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  assert.equal(uploaded.data.kind, 'image');
  assert.equal(uploaded.data.contentType, 'image/png');
  assert.equal(uploaded.data.bytes, 307200);
  assert.equal(JSON.stringify(uploaded.data).includes('objectKey'), false);
  assert.equal(JSON.stringify(uploaded.data).includes('bucket'), false);
  const mediaPath = `/api/mobile/media/${uploaded.data.id}`;
  const storageGets = () => f.h.requests.filter(r => r.method === 'GET'
    && r.path.startsWith('/v1/storages/object/card-business-private/')).length;

  const mediaGet = await f.send(mediaPath, { cookie: login.cookie });
  assert.equal(mediaGet.status, 200);
  assert.equal(mediaGet.headers.get('content-type'), 'image/png');
  assert.equal(mediaGet.headers.get('content-length'), '307200');
  assert.equal(mediaGet.headers.get('cache-control'), 'no-store');
  assert.equal(mediaGet.headers.get('accept-ranges'), 'bytes');
  assert.deepEqual(mediaGet.bytes, bigPng);

  const beforeHead = storageGets();
  const mediaHead = await f.send(mediaPath, { method: 'HEAD', cookie: login.cookie });
  assert.equal(mediaHead.status, 200);
  assert.equal(mediaHead.headers.get('content-type'), 'image/png');
  assert.equal(mediaHead.headers.get('content-length'), '307200');
  assert.equal(mediaHead.bytes.length, 0);
  assert.equal(storageGets(), beforeHead);

  const range = await f.send(mediaPath, { cookie: login.cookie, headers: { Range: 'bytes=0-2' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), 'bytes 0-2/307200');
  assert.equal(range.headers.get('content-length'), '3');
  assert.equal(range.headers.get('cache-control'), 'no-store');
  assert.deepEqual(range.bytes, bigPng.subarray(0, 3));

  const badRange = await f.send(mediaPath, { cookie: login.cookie, headers: { Range: 'bytes=10-2' } });
  assert.equal(badRange.status, 416);
  assert.equal(badRange.headers.get('content-range'), 'bytes */307200');
  assert.equal(badRange.headers.get('content-length'), '0');
  assert.equal(badRange.bytes.length, 0);

  const stage = f.h.requests.find(r => r.path === '/v1/rdb/rest/rpc/card_media_v2_stage'
    && r.params?.p_args?.mediaId === uploaded.data.id);
  assert.ok(stage);
  const stagePrincipal = (await f.dbQuery(
    "SELECT result->>'principal' AS principal FROM card_app.operation_requests WHERE operation='card_media_v2_stage' AND request_id=$1",
    [stage.params.p_args.operationId],
  ))[0].principal;
  const epoch = (await f.dbQuery(
    'SELECT credential_epoch FROM card_app.merchant_mobile_credentials WHERE merchant_id=$1', [merchant.id],
  ))[0].credential_epoch;
  const digest = createHash('sha256').update(login.token).digest('hex');
  const mediaHash = async value => (await f.dbQuery('SELECT card_app.media_v2_hash($1::jsonb) AS hash',
    [JSON.stringify(value)]))[0].hash;
  assert.equal(stagePrincipal, await mediaHash(['mobile', merchant.id, epoch, digest]));
  assert.notEqual(stagePrincipal, await mediaHash(['admin', epoch]));
  assert.notEqual(stagePrincipal, await mediaHash([APP, 'synthetic-owner-open']));
  for (const value of [uploaded.data, mediaGet.headers.get('content-type') ? { contentType: mediaGet.headers.get('content-type') } : null]) {
    const text = JSON.stringify(value);
    assert.equal(text.includes(login.token), false);
    assert.equal(text.includes('objectKey'), false);
    assert.equal(text.includes('"bucket"'), false);
    assert.equal(text.includes('verifier'), false);
  }
});

test('32-migration production factory HTTP rejects cross-tenant, stale session and mid-read revocation without media leaks', async t => {
  const revoke = { armed: false, kind: null, digest: null, fired: 0 };
  let f;
  f = await factoryHttp(t, {
    async afterFetch(event) {
      if (!revoke.armed || event.method !== 'GET'
        || !event.path.startsWith('/v1/storages/object/card-business-private/')) return;
      const isRange = event.headers.get('range') !== null;
      if (revoke.kind === 'get' && isRange || revoke.kind === 'range' && !isRange) return;
      revoke.armed = false;
      revoke.fired++;
      await f.dbQuery('UPDATE card_app.merchant_mobile_sessions SET revoked_at=now() WHERE token_digest=$1', [revoke.digest]);
    },
  });
  const bigPng = Buffer.concat([png, Buffer.alloc(307200 - png.length)]);
  const merchantA = await f.createMerchant('合成生产手机商家A');
  const merchantB = await f.createMerchant('合成生产手机商家B');
  await f.setCredentials(merchantA.id, '13800000124', 'Synthetic-factory-A2-2026!');
  await f.setCredentials(merchantB.id, '13900000125', 'Synthetic-factory-B2-2026!');
  const loginA = await f.mobileLogin('13800000124', 'Synthetic-factory-A2-2026!');
  const loginB = await f.mobileLogin('13900000125', 'Synthetic-factory-B2-2026!');
  const uploaded = await f.upload(loginA.cookie, bigPng);
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  const mediaPath = `/api/mobile/media/${uploaded.data.id}`;
  const snapshot = async () => ({
    media: (await f.dbQuery(
      'SELECT count(*)::int AS count, COALESCE(SUM(bytes),0)::int AS bytes FROM card_app.merchant_media WHERE merchant_id=$1',
      [merchantA.id],
    ))[0],
    objects: (await f.dbQuery(
      "SELECT count(*)::int AS count FROM storage.objects WHERE bucket_id='card-business-private'",
    ))[0].count,
  });
  const before = await snapshot();
  const storageGets = () => f.h.requests.filter(r => r.method === 'GET'
    && r.path.startsWith('/v1/storages/object/card-business-private/')).length;
  const clearCookie = /^card_mobile_session=; Path=\/api\/mobile; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT$/;

  const beforeCross = storageGets();
  const bGet = await f.send(mediaPath, { cookie: loginB.cookie });
  assert.equal(bGet.status, 404);
  assert.deepEqual(bGet.data.error, { code: 'media_not_found', message: '媒体文件不存在。' });
  const bHead = await f.send(mediaPath, { method: 'HEAD', cookie: loginB.cookie });
  assert.equal(bHead.status, 404);
  assert.equal(bHead.bytes.length, 0);
  const bRange = await f.send(mediaPath, { cookie: loginB.cookie, headers: { Range: 'bytes=0-2' } });
  assert.equal(bRange.status, 404);
  assert.equal(bRange.data.error.code, 'media_not_found');
  const bBadRange = await f.send(mediaPath, { cookie: loginB.cookie, headers: { Range: 'bytes=10-2' } });
  assert.equal(bBadRange.status, 404);
  assert.equal(bBadRange.data.error.code, 'media_not_found');
  const anonymousBadRange = await f.send(mediaPath, { headers: { Range: 'bytes=10-2' } });
  assert.equal(anonymousBadRange.status, 401);
  assert.equal(anonymousBadRange.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(anonymousBadRange.data.error.code, 'mobile_session_required');
  assert.equal(anonymousBadRange.bytes.subarray(0, 4).equals(bigPng.subarray(0, 4)), false);
  assert.equal(storageGets(), beforeCross);

  await f.setCredentials(merchantA.id, '13800000124', 'Synthetic-factory-A2-new-2026!');
  const beforeStale = storageGets();
  const staleGet = await f.send(mediaPath, { cookie: loginA.cookie });
  assert.equal(staleGet.status, 401);
  assert.equal(staleGet.data.error.code, 'mobile_session_required');
  assert.match(staleGet.headers.get('set-cookie') ?? '', clearCookie);
  assert.equal(staleGet.bytes.subarray(0, 4).equals(bigPng.subarray(0, 4)), false);
  const staleHead = await f.send(mediaPath, { method: 'HEAD', cookie: loginA.cookie });
  assert.equal(staleHead.status, 401);
  assert.match(staleHead.headers.get('set-cookie') ?? '', clearCookie);
  assert.equal(staleHead.bytes.length, 0);
  const staleRange = await f.send(mediaPath, { cookie: loginA.cookie, headers: { Range: 'bytes=0-2' } });
  assert.equal(staleRange.status, 401);
  assert.equal(staleRange.data.error.code, 'mobile_session_required');
  assert.equal(staleRange.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(staleRange.bytes.equals(bigPng.subarray(0, 3)), false);
  assert.equal(storageGets(), beforeStale);

  const relogin = async () => f.mobileLogin('13800000124', 'Synthetic-factory-A2-new-2026!');
  const revokeGetSession = await relogin();
  const beforeRevokeGet = storageGets();
  revoke.armed = true; revoke.kind = 'get'; revoke.digest = createHash('sha256').update(revokeGetSession.token).digest('hex');
  const revokedGet = await f.send(mediaPath, { cookie: revokeGetSession.cookie });
  assert.equal(revoke.armed, false);
  assert.equal(revoke.fired, 1);
  assert.equal(revokedGet.status, 401);
  assert.equal(revokedGet.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(revokedGet.data.error.code, 'mobile_session_required');
  assert.equal(revokedGet.bytes.subarray(0, 4).equals(bigPng.subarray(0, 4)), false);
  assert.equal(storageGets(), beforeRevokeGet + 1);

  const revokeRangeSession = await relogin();
  const beforeRevokeRange = storageGets();
  revoke.armed = true; revoke.kind = 'range'; revoke.digest = createHash('sha256').update(revokeRangeSession.token).digest('hex');
  const revokedRange = await f.send(mediaPath, { cookie: revokeRangeSession.cookie, headers: { Range: 'bytes=0-2' } });
  assert.equal(revoke.armed, false);
  assert.equal(revoke.fired, 2);
  assert.equal(revokedRange.status, 401);
  assert.equal(revokedRange.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(revokedRange.data.error.code, 'mobile_session_required');
  assert.equal(revokedRange.headers.get('content-range'), null);
  assert.equal(revokedRange.bytes.equals(bigPng.subarray(0, 3)), false);
  assert.equal(storageGets(), beforeRevokeRange + 1);
  assert.deepEqual(await snapshot(), before);
});
