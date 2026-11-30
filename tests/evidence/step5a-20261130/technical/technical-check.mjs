// Independent Step 5A technical review. Synthetic data and loopback port 0 only.
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm, readdir, rmdir } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openLocalMerchantStore } from '../../../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../../../src/server/local-server.mjs';
import { resolveUiConfig } from '../../../../src/server/local-ui-config.mjs';
import { createRequire } from 'node:module';
import { mountPage, installWx, event } from '../../../miniprogram/scene-harness.mjs';

const evidence = dirname(fileURLToPath(import.meta.url));
const scratch = await mkdtemp(join(evidence, '.technical-synthetic-'));
assert.ok(resolve(scratch).startsWith(resolve(evidence) + sep));
const output = { baseline: '5377924 + accepted Step 4 working changes', date: new Date().toISOString(),
  environment: { node: process.version, port: 0, realDatabase: false, realProvider: false, realNotifications: false },
  checks: [], observations: {}, matrix: {} };
function check(name, actual, expected) {
  assert.deepEqual(actual, expected, name);
  output.checks.push({ name, passed: true });
}
const sha = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');
const MP4 = Buffer.alloc(24); MP4.writeUInt32BE(24); MP4.write('ftyp', 4); MP4.write('isom', 8);
const ADMIN = '/api/admin/merchants';
const ANSWERS = { businessType: '了解资料', requirement: '独立审查合成留言' };
const require = createRequire(import.meta.url);
const miniConfig = require('../../../../src/miniprogram/lib/ui-config.js');

async function migrations() {
  const results = [];
  for (let mask = 0; mask < 8; mask++) {
    const filename = join(scratch, `migration-${mask}.sqlite`);
    let db = new DatabaseSync(filename);
    db.exec(`CREATE TABLE merchants (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE company_profiles (merchant_id TEXT PRIMARY KEY NOT NULL REFERENCES merchants(id), name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '');
      CREATE TABLE activation_invites (code_digest TEXT PRIMARY KEY NOT NULL, merchant_id TEXT NOT NULL REFERENCES merchants(id), expires_at INTEGER NOT NULL, used_at INTEGER);
      INSERT INTO merchants VALUES ('legacy', '旧合成账号', 1), ('disabled', '旧停用合成账号', 0);
      INSERT INTO company_profiles VALUES ('legacy', '历史名称', '历史正文');
      INSERT INTO activation_invites VALUES ('synthetic_digest', 'legacy', 9999999999999, NULL);`);
    const columns = ['scene_type', 'expire_at', 'ui_config'];
    columns.forEach((col, bit) => { if (mask & (1 << bit)) db.exec(`ALTER TABLE merchants ADD COLUMN ${col} TEXT`); });
    if (mask & 1) db.exec("UPDATE merchants SET scene_type='personal' WHERE id='legacy'");
    if (mask & 2) db.exec("UPDATE merchants SET expire_at='2030-01-01T00:00:00.000Z' WHERE id='legacy'");
    if (mask & 4) db.prepare('UPDATE merchants SET ui_config=? WHERE id=?').run('{"tabs":{"company":"旧合成标题"}}', 'legacy');
    // Also exercise both partly migrated auth-invite columns independently.
    if (mask & 1) db.exec("ALTER TABLE activation_invites ADD COLUMN auth_kind TEXT NOT NULL DEFAULT 'dev'");
    if (mask & 2) db.exec('ALTER TABLE activation_invites ADD COLUMN app_id TEXT');
    const beforeMerchants = db.prepare('SELECT * FROM merchants ORDER BY id').all();
    const beforeProfiles = db.prepare('SELECT * FROM company_profiles ORDER BY merchant_id').all();
    const beforeInvites = db.prepare('SELECT * FROM activation_invites ORDER BY code_digest').all();
    db.close();
    let store = openLocalMerchantStore(filename);
    const first = store.getMerchant('legacy');
    check(`migration ${mask}: old row remains readable`, first.uiConfig.tabs.company, mask & 4 ? '旧合成标题' : mask & 1 ? '首页' : '介绍');
    check(`migration ${mask}: disabled preserved`, store.getMerchant('disabled').enabled, false);
    store.close();
    store = openLocalMerchantStore(filename);
    check(`migration ${mask}: reopen idempotent`, store.getMerchant('legacy'), first);
    store.close();
    db = new DatabaseSync(filename);
    const after = db.prepare('SELECT * FROM merchants ORDER BY id').all();
    for (let i=0; i<after.length; i++) for (const key of Object.keys(beforeMerchants[i]))
      check(`migration ${mask}: merchant ${i}.${key} bytes`, after[i][key], beforeMerchants[i][key]);
    check(`migration ${mask}: profile bytes`, db.prepare('SELECT * FROM company_profiles ORDER BY merchant_id').all(), beforeProfiles);
    const afterInvites = db.prepare('SELECT * FROM activation_invites ORDER BY code_digest').all();
    for (const key of Object.keys(beforeInvites[0])) check(`migration ${mask}: invite ${key}`, afterInvites[0][key], beforeInvites[0][key]);
    check(`migration ${mask}: foreign key consistency`, db.prepare('PRAGMA foreign_key_check').all(), []);
    results.push({ mask, presentBefore: columns.filter((_, bit)=>mask & (1<<bit)), oldValuesPreserved: true, reopened: true });
    db.close();
  }
  output.observations.migrations = results;
}

async function fixture(authMode = 'development', localAdminBrowser = false) {
  const filename = join(scratch, `${authMode}-${localAdminBrowser}-${randomBytes(6).toString('hex')}.sqlite`);
  const adminToken = randomBytes(32).toString('base64url');
  let time = Date.parse('2026-11-30T00:00:00Z');
  let notifications = 0, providerCalls = 0;
  const service = await startLocalMerchantServer({ filename, adminToken, authMode, port: 0, now: ()=>time,
    localAdminBrowser, sendNotification: async ()=> { notifications++; return { outcome: 'succeeded' }; },
    wecomFetch: async ()=> { throw new Error('network forbidden by independent review'); },
    ...(authMode === 'wechat' ? { wechatConfiguration: { appId: 'wx1111111111111111', appSecret: 'a'.repeat(32) },
      wechatFetch: async url => { providerCalls++; return Response.json({ openid: 'synthetic_' + new URL(url).searchParams.get('js_code') }); } } : {}) });
  assert.notEqual(new URL(service.url).port, '8787');
  const inspector = new DatabaseSync(filename);
  async function req(path, { method='GET', token, body, headers={}, status }={}) {
    const res = await fetch(service.url + path, { method,
      headers: { ...(token ? {Authorization:'Bearer '+token}:{}), ...(body===undefined?{}:{'Content-Type':'application/json'}), ...headers },
      body: body===undefined ? undefined : JSON.stringify(body) });
    const type = res.headers.get('content-type') || '';
    const value = type.includes('application/json') ? await res.json() : type.startsWith('text/') ? await res.text() : Buffer.from(await res.arrayBuffer());
    if (status!==undefined) assert.equal(res.status, status, `${authMode} ${method} ${path.replace(/[\w-]{43}/g,'<card>')}: ${value.error?.code || ''}`);
    return {status:res.status, value, headers:res.headers};
  }
  const admin=(path, opts={})=>req(path,{token:adminToken,...opts});
  const create=async(name, extra={})=>(await admin(ADMIN,{method:'POST',body:{name,...extra},status:201})).value;
  async function bind(account, identity) {
    const invite=(await admin(`${ADMIN}/${account.id}/invites`,{method:'POST',status:201})).value;
    const session = authMode === 'wechat'
      ? (await req('/api/auth/wechat',{method:'POST',body:{code:identity},status:200})).value
      : (await admin('/api/dev/sessions',{method:'POST',body:{openId:identity},status:201})).value;
    await req(authMode==='wechat'?'/api/auth/invite':'/api/dev/invite/redemptions', {token:session.token,method:'POST',body:{code:invite.code},status:200});
    return {token:session.token, req:(path,opts={})=>req(`/api/merchants/${account.id}`+path,{token:session.token,...opts})};
  }
  return { filename, service, inspector, req, admin, adminToken, create, bind,
    time:()=>time, advance:ms=>{time+=ms;}, counts:()=>({notifications,providerCalls}),
    close:async()=>{inspector.close();await service.close();} };
}

async function data(f, name, extra={}) {
  const account = await f.create('合成'+name,extra), owner=await f.bind(account,name);
  const image=async()=> (await owner.req('/media',{method:'POST',body:{kind:'image',data:PNG.toString('base64')},status:201})).value;
  const publicImage=await image(), privateImage=await image(), qr=await image();
  const video=(await owner.req('/media',{method:'POST',body:{kind:'video',data:MP4.toString('base64'),posterData:PNG.toString('base64')},status:201})).value;
  const profile=(await owner.req('/company/profile',{method:'PUT',status:200,body:{name:'合成'+name,description:'已发合成正文',
    intro:{enabled:true,title:'明确自填标题',mediaIds:[publicImage.id,video.id,qr.id]},
    cases:{enabled:true,title:'自填项目栏目',items:[{id:'case_'+name,title:'公开合成项目',description:'版本化项目正文',mediaIds:[publicImage.id]}]}}})).value;
  const contact=(await owner.req('/company/contact',{method:'PUT',status:200,body:{name:'合成联系人'+name,phone:'10123456789',address:'合成私有地址',qrMediaId:qr.id}})).value;
  const questionnaire=(await owner.req('/company/questionnaire',{method:'PUT',status:200,body:{questions:[
    {id:'businessType',title:'合成访问目的',type:'select',required:true,options:['了解资料','交流沟通'],placeholder:'请选择'},
    {id:'requirement',title:'合成必答正文',type:'textarea',required:true,options:[],placeholder:'请填写合成内容'},
  ]}})).value;
  const product=(await owner.req('/catalog/products',{method:'POST',status:201,body:{name:'合成公开内容',sku:'KEEP-SKU-'+name,description:'合成内容正文',mediaIds:[publicImage.id]}})).value;
  const hidden=(await owner.req('/catalog/products',{method:'POST',status:201,body:{name:'合成隐藏内容',sku:'PRIVATE-SKU-'+name,mediaIds:[privateImage.id]}})).value;
  const template=(await owner.req('/cards/templates',{method:'POST',status:201,body:{name:'合成模板'+name,
    sections:{intro:{selected:true},cases:{itemIds:['case_'+name]}},categories:[{categoryId:'',productIds:[product.id]}]}})).value;
  const card=(await owner.req(`/cards/templates/${template.id}/publish`,{method:'POST',status:200})).value;
  const path='/api/cards/'+card.card;
  return {account,owner,publicImage,privateImage,video,qr,profile,contact,questionnaire,product,hidden,template,card,path};
}

function rawContent(db, id) {
  const map={};
  for (const [table,key] of [['company_profiles','merchant_id'],['company_details','merchant_id'],['company_contacts','merchant_id'],['company_questionnaires','merchant_id'],['catalog_products','merchant_id'],['card_templates','merchant_id'],['merchant_media','merchant_id']]) {
    // BLOBs are hashed; no real database is connected.
    map[table] = db.prepare(`SELECT * FROM ${table} WHERE ${key}=? ORDER BY 1`).all(id);
  }
  return sha(map);
}

async function isolationAndSnapshot() {
  const f=await fixture();
  try {
    const a=await data(f,'A'), b=await data(f,'B',{sceneType:'personal'});
    const old=(await f.req(a.path,{status:200})).value;
    const beforeB=(await f.req(b.path,{status:200})).value;
    const siblingTemplate=(await a.owner.req('/cards/templates',{method:'POST',status:201,body:{name:'合成同账号第二张卡',sections:{intro:{selected:true}}}})).value;
    const sibling=(await a.owner.req(`/cards/templates/${siblingTemplate.id}/publish`,{method:'POST',status:200})).value;
    const siblingPath='/api/cards/'+sibling.card;
    const beforeRaw=rawContent(f.inspector,a.account.id);
    const visitor=(await f.req(a.path+'/visitor',{method:'POST',status:201})).value;
    for (const [name,path,opts,expected] of [
      ['guest admin',ADMIN,{token:visitor.token},401],
      ['owner admin',ADMIN,{token:a.owner.token},401],
      ['guest config',`${ADMIN}/${a.account.id}/config`,{method:'PATCH',token:visitor.token,body:{uiConfig:null}},401],
      ['guest owner profile',`/api/merchants/${a.account.id}/company/profile`,{token:visitor.token},401],
      ['A owner B profile',`/api/merchants/${b.account.id}/company/profile`,{token:a.owner.token},403],
      ['A owner B template',`/api/merchants/${a.account.id}/cards/templates/${b.template.id}`,{token:a.owner.token},404],
      ['A public B media',a.path+'/media/'+b.publicImage.id,{},404],
      ['A public hidden media',a.path+'/media/'+a.privateImage.id,{},404],
      ['A public hidden product',a.path+'/products/'+a.hidden.id,{},404],
      ['A public QR through normal media',a.path+'/media/'+a.qr.id,{},404],
      ['A ungranted QR',a.path+'/contact/qr',{token:visitor.token},403],
      ['cross card visitor',b.path+'/contact',{token:visitor.token},200], // B off: deliberately public.
    ]) { const r=await f.req(path,opts); check(name,r.status,expected); }
    const privateValues=[a.contact.name,a.contact.phone,a.contact.address,a.qr.id,a.privateImage.id,a.hidden.sku];
    check('required public projection does not return private fields',privateValues.some(x=>JSON.stringify(old).includes(x)),false);
    const reject=await a.owner.req('/company/profile',{method:'PUT',body:{...a.profile,intro:{...a.profile.intro,mediaIds:[b.publicImage.id]} }});
    check('A cannot persist B media',reject.status,400);
    await f.admin(`${ADMIN}/${a.account.id}/config`,{method:'PATCH',body:{uiConfig:{tabs:{company:'本轮新导航'},showcase:{showCode:false},contact:{questionnaireMode:'off'}}},status:200});
    const changed=(await f.req(a.path,{status:200})).value;
    const contact=(await f.req(a.path+'/contact',{status:200})).value;
    const qr=await f.req(a.path+'/contact/qr');
    const changedSibling=(await f.req(siblingPath,{status:200})).value;
    check('account B configuration remains isolated',(await f.req(b.path,{status:200})).value,beforeB);
    check('config PATCH leaves all source business data byte-equivalent',rawContent(f.inspector,a.account.id),beforeRaw);
    output.observations.liveConfiguration={sameRevision:old.revision===changed.revision,
      oldTab:old.uiConfig.tabs.company,newTab:changed.uiConfig.tabs.company,
      oldMode:old.uiConfig.contact.questionnaireMode,newMode:changed.uiConfig.contact.questionnaireMode,
      oldLocked:old.contact.locked,newLocked:changed.contact.locked,
      contactGetStatus:200,contactUnlocked:contact.contact.locked===false,anonymousQrStatus:qr.status,
      siblingOldCardAlsoChanged:changedSibling.revision===sibling.revision&&changedSibling.uiConfig.tabs.company==='本轮新导航'&&changedSibling.contact.locked===false,
      publicationRowDoesNotContainUiConfig:!Object.hasOwn(JSON.parse(f.inspector.prepare('SELECT snapshot FROM card_publications WHERE id=?').get(a.card.revision).snapshot),'uiConfig')};
    const republished=(await a.owner.req(`/cards/templates/${a.template.id}/publish`,{method:'POST',status:200})).value;
    const sync=(await a.owner.req(`/cards/templates/${a.template.id}/sync`,{method:'POST',status:200})).value;
    output.observations.configurationOnlyPublishAndSync={republishedSameRevision:republished.revision===a.card.revision,
      reusedSameCard:republished.card===a.card.card,syncUpdated:sync.updated,syncSameRevision:sync.revision===a.card.revision};
    await f.admin(`${ADMIN}/${a.account.id}/config`,{method:'PATCH',body:{sceneType:'personal',uiConfig:null},status:200});
    check('scene switch/reset preserves title/body/SKU/contacts/media/templates',rawContent(f.inspector,a.account.id),beforeRaw);
    await f.admin(`${ADMIN}/${a.account.id}/config`,{method:'PATCH',body:{sceneType:'merchant',uiConfig:null},status:200});
    check('reset back to merchant preserves source data',rawContent(f.inspector,a.account.id),beforeRaw);
    for(const payload of [JSON.parse('{"uiConfig":{"__proto__":{"polluted":true}}}'),{uiConfig:{tabs:{constructor:'injected'}}}]) {
      check('config rejects prototype/unknown property',(await f.admin(`${ADMIN}/${a.account.id}/config`,{method:'PATCH',body:payload})).status,400);
    }
    const injected=(await a.owner.req('/company/profile',{method:'PUT',body:{...a.profile,uiConfig:{contact:{questionnaireMode:'off'}}},status:200})).value;
    check('owner profile cannot inject privileged account config',injected.uiConfig.contact.questionnaireMode,'required');
    const grant=await f.req(a.path+'/contact',{method:'POST',token:visitor.token,body:{revision:a.card.revision,submissionKey:'technical_submission_A',answers:ANSWERS},status:200});
    check('required submission unlocks contact',grant.value.contact.locked,false);
    const bMode=await f.admin(`${ADMIN}/${b.account.id}/config`,{method:'PATCH',body:{uiConfig:{contact:{questionnaireMode:'required'}}},status:200});
    const wrong=await f.req(b.path+'/contact',{token:visitor.token});
    check('required B rejects A visitor',wrong.status,401);
    await f.req(b.path+'/contact/qr',{token:visitor.token,status:401});
    const originalPublished=(await f.req(a.path,{status:200})).value;
    await a.owner.req('/company/profile',{method:'PUT',body:{...a.profile,description:'保存后尚未同步的正文'},status:200});
    await a.owner.req('/company/contact',{method:'PUT',body:{...a.contact,name:'尚未同步的联系人',phone:'10999999999'},status:200});
    check('ordinary profile save preserves old published body',(await f.req(a.path,{status:200})).value.company,originalPublished.company);
    check('ordinary contact save preserves old published contact',(await f.req(a.path+'/contact',{token:visitor.token,status:200})).value.contact.name,a.contact.name);
    const refresh=await a.owner.req(`/cards/templates/${a.template.id}/refresh`,{method:'POST',status:200});
    check('refresh preserves old revision',(await f.req(a.path,{status:200})).value.revision,a.card.revision);
    const synced=(await a.owner.req(`/cards/templates/${a.template.id}/sync`,{method:'POST',status:200})).value;
    check('content sync updates target template only',synced.updated,1);
    check('other template old card content revision unchanged',(await f.req(siblingPath,{status:200})).value.revision,sibling.revision);
    const stale=await f.req(a.path+'/contact',{method:'POST',token:visitor.token,body:{revision:a.card.revision,submissionKey:'technical_stale_answers',answers:ANSWERS}});
    check('old revision cannot submit after sync',stale.status,409);
    check('old revision grant does not unlock new revision',(await f.req(a.path+'/contact',{token:visitor.token,status:200})).value.contact.locked,true);
    output.observations.transportCounts=f.counts();
  } finally { await f.close(); }
}

async function modesAndLifecycle(authMode) {
  const f=await fixture(authMode);
  try {
    const a=await data(f,authMode==='wechat'?'W':'D');
    const modes=[];
    let grantedToken;
    for (const mode of ['required','optional','off','required']) {
      await f.admin(`${ADMIN}/${a.account.id}/config`,{method:'PATCH',body:{uiConfig:{contact:{questionnaireMode:mode}}},status:200});
      const card=(await f.req(a.path,{status:200})).value;
      check(`${authMode}/${mode}: frontend config matches backend`,miniConfig.configFor(card),card.uiConfig);
      const visitor=(await f.req(a.path+'/visitor',{method:'POST',status:201})).value;
      const contact=await f.req(a.path+'/contact',{status:200});
      const qr=await f.req(a.path+'/contact/qr');
      const beforeLeadCount=f.inspector.prepare('SELECT count(*) AS n FROM card_leads').get().n;
      const empty=await f.req(a.path+'/contact',{method:'POST',token:visitor.token,body:{revision:a.card.revision,submissionKey:'technical_modes_empty',answers:{}}});
      check(`${authMode}/${mode}: invalid submit creates no lead`,f.inspector.prepare('SELECT count(*) AS n FROM card_leads').get().n,beforeLeadCount);
      const submit=await f.req(a.path+'/contact',{method:'POST',token:visitor.token,body:{revision:a.card.revision,submissionKey:'technical_modes_valid',answers:ANSWERS}});
      check(`${authMode}/${mode}: persisted lead count matches mode`,f.inspector.prepare('SELECT count(*) AS n FROM card_leads').get().n,beforeLeadCount+(mode==='off'?0:1));
      check(`${authMode}/${mode}: empty required answers rejected`,empty.status,mode==='off'?409:400);
      check(`${authMode}/${mode}: valid submit mode guard`,submit.status,mode==='off'?409:200);
      check(`${authMode}/${mode}: contact locked only when required`,contact.value.contact.locked,mode==='required');
      check(`${authMode}/${mode}: QR mode guard`,qr.status,mode==='required'?401:200);
      check(`${authMode}/${mode}: normal media never exposes QR`,(await f.req(a.path+'/media/'+a.qr.id)).status,404);
      if(mode==='required'&&submit.status===200)grantedToken=visitor.token;
      modes.push({mode,locked:contact.value.contact.locked,questions:contact.value.questions.length,qr:qr.status,empty:empty.status,submit:submit.status});
    }
    // A prior publicly open read does not create a grant when the account becomes required.
    await f.admin(`${ADMIN}/${a.account.id}/config`,{method:'PATCH',body:{uiConfig:{contact:{questionnaireMode:'off'}}},status:200});
    const noGrant=(await f.req(a.path+'/visitor',{method:'POST',status:201})).value;
    await f.req(a.path+'/contact',{token:noGrant.token,status:200});
    await f.admin(`${ADMIN}/${a.account.id}/config`,{method:'PATCH',body:{uiConfig:{contact:{questionnaireMode:'required'}}},status:200});
    check(`${authMode}: old off visitor has no required grant`,(await f.req(a.path+'/contact',{token:noGrant.token,status:200})).value.contact.locked,true);
    check(`${authMode}: old off visitor cannot get required QR`,(await f.req(a.path+'/contact/qr',{token:noGrant.token})).status,403);
    output.matrix[authMode]={modes,lifecycle:[]};
    const paths = () => [
      ['owner profile',`/api/merchants/${a.account.id}/company/profile`,{token:a.owner.token}],
      ['owner contact',`/api/merchants/${a.account.id}/company/contact`,{token:a.owner.token}],
      ['owner questionnaire',`/api/merchants/${a.account.id}/company/questionnaire`,{token:a.owner.token}],
      ['owner catalogue',`/api/merchants/${a.account.id}/catalog/products`,{token:a.owner.token}],
      ['owner media',`/api/merchants/${a.account.id}/media/${a.publicImage.id}`,{token:a.owner.token}],
      ['owner notification',`/api/merchants/${a.account.id}/company/notifications`,{token:a.owner.token}],
      ['owner templates',`/api/merchants/${a.account.id}/cards/templates`,{token:a.owner.token}],
      ['owner publish',`/api/merchants/${a.account.id}/cards/templates/${a.template.id}/publish`,{token:a.owner.token,method:'POST'}],
      ['owner save profile',`/api/merchants/${a.account.id}/company/profile`,{token:a.owner.token,method:'PUT',body:a.profile}],
      ['owner save contact',`/api/merchants/${a.account.id}/company/contact`,{token:a.owner.token,method:'PUT',body:a.contact}],
      ['owner save questionnaire',`/api/merchants/${a.account.id}/company/questionnaire`,{token:a.owner.token,method:'PUT',body:a.questionnaire}],
      ['owner save product',`/api/merchants/${a.account.id}/catalog/products/${a.product.id}`,{token:a.owner.token,method:'PUT',body:a.product}],
      ['owner sync',`/api/merchants/${a.account.id}/cards/templates/${a.template.id}/sync`,{token:a.owner.token,method:'POST'}],
      ['session',authMode==='wechat'?'/api/auth/session':'/api/dev/session',{token:a.owner.token}],
      ['public projection',a.path,{}],
      ['public product',a.path+'/products/'+a.product.id,{}],
      ['public module',a.path+'/modules/cases/case_'+(authMode==='wechat'?'W':'D'),{}],
      ['public image',a.path+'/media/'+a.publicImage.id,{}],
      ['public video',a.path+'/media/'+a.video.id,{}],
      ['public video poster',a.path+'/media/'+a.video.id+'/poster',{}],
      ['contact anonymous',a.path+'/contact',{}],
      ['contact granted',a.path+'/contact',{token:grantedToken}],
      ['QR anonymous',a.path+'/contact/qr',{}],
      ['QR granted',a.path+'/contact/qr',{token:grantedToken}],
      ['QR via public media',a.path+'/media/'+a.qr.id,{}],
    ];
    for(const state of ['enabled','expired','disabled','card inactive']) {
      if(state==='expired')await f.admin(`${ADMIN}/${a.account.id}/config`,{method:'PATCH',body:{expireAt:new Date(f.time()-1).toISOString()},status:200});
      if(state==='disabled') {
        await f.admin(`${ADMIN}/${a.account.id}/config`,{method:'PATCH',body:{expireAt:null},status:200});
        await f.admin(`${ADMIN}/${a.account.id}`,{method:'PATCH',body:{enabled:false},status:200});
      }
      if(state==='card inactive')f.inspector.prepare('UPDATE shared_cards SET active=0 WHERE card=?').run(a.card.card);
      const entries=[];
      for(const [label,path,opts] of paths()) {
        const r=await f.req(path,opts);
        entries.push({endpoint:label,status:r.status,...(label.startsWith('contact')&&r.status===200?{locked:r.value.contact.locked}:{}),
          ...(r.value.error?{error:r.value.error.code}:{})});
      }
      const visitor=await f.req(a.path+'/visitor',{method:'POST'});
      const newLead=await f.req(a.path+'/contact',{method:'POST',token:visitor.value.token,body:{revision:a.card.revision,submissionKey:'technical_lifecycle_'+state,answers:ANSWERS}});
      entries.push({endpoint:'new visitor',status:visitor.status},{endpoint:'new contact submission',status:newLead.status,locked:newLead.value.contact?.locked});
      const ownerExpected=state==='enabled'?200:authMode==='wechat'&&['disabled','card inactive'].includes(state)?401:403;
      for(const x of entries.filter(x=>x.endpoint.startsWith('owner'))) check(`${authMode}/${state}/${x.endpoint}`,x.status,ownerExpected);
      if(state==='card inactive')for(const x of entries.filter(x=>!x.endpoint.startsWith('owner')&&x.endpoint!=='session'))check(`${authMode}/inactive/${x.endpoint}`,x.status,404);
      const openModes=[];
      if(['expired','disabled'].includes(state)) {
        for(const mode of ['optional','off']) {
          await f.admin(`${ADMIN}/${a.account.id}/config`,{method:'PATCH',body:{uiConfig:{contact:{questionnaireMode:mode}}},status:200});
          const projection=await f.req(a.path,{status:200});
          const contact=await f.req(a.path+'/contact',{status:200});
          const qr=await f.req(a.path+'/contact/qr');
          const v=(await f.req(a.path+'/visitor',{method:'POST',status:201})).value;
          const submit=await f.req(a.path+'/contact',{method:'POST',token:v.token,body:{revision:a.card.revision,submissionKey:'technical_open_'+state+'_'+mode,answers:ANSWERS}});
          check(`${authMode}/${state}/${mode}: anonymous contact open`,contact.value.contact.locked,false);
          check(`${authMode}/${state}/${mode}: QR open`,qr.status,200);
          check(`${authMode}/${state}/${mode}: submit policy`,submit.status,mode==='off'?409:200);
          openModes.push({mode,public:projection.status,contact:contact.status,locked:contact.value.contact.locked,qr:qr.status,submit:submit.status});
        }
        await f.admin(`${ADMIN}/${a.account.id}/config`,{method:'PATCH',body:{uiConfig:{contact:{questionnaireMode:'required'}}},status:200});
      }
      output.matrix[authMode].lifecycle.push({state,entries,openModes});
    }
    check(`${authMode}: no notification sends`,f.counts().notifications,0);
    output.matrix[authMode].transportCounts=f.counts();
  } finally { await f.close(); }
}

async function adminBoundary() {
  const f=await fixture('development',true);
  try {
    const base={ 'X-Card-Local-Admin':'1','Sec-Fetch-Site':'same-origin' };
    const variants=[
      ['no headers',{},401], ['browser marker only',{'X-Card-Local-Admin':'1'},401],
      ['cross site',{...base,'Sec-Fetch-Site':'cross-site'},401],
      ['wrong origin',{...base,Origin:'https://example.test'},401],
      ['forwarded',{...base,Forwarded:'for=192.0.2.1'},401],
      ['forwarded-for',{...base,'X-Forwarded-For':'192.0.2.1'},401],
      ['forwarded-host',{...base,'X-Forwarded-Host':'example.test'},401],
      ['forwarded-proto',{...base,'X-Forwarded-Proto':'https'},401],
      ['local same-origin marker',base,200],
    ];
    const entries=[];
    for (const [name,headers,expected] of variants) {
      const r=await f.req(ADMIN,{headers});check('admin boundary '+name,r.status,expected);entries.push({name,status:r.status});
    }
    const html=(await f.req('/admin/',{status:200})).value;
    check('computer-only HTML marker',html.includes('data-local-admin="true"'),true);
    check('admin secret not injected in HTML',html.includes(f.adminToken),false);
    for(const file of ['/admin/app.js','/admin/styles.css'])check('admin secret not in '+file,(await f.req(file,{status:200})).value.includes(f.adminToken),false);
    const localCreate=await f.req(ADMIN,{method:'POST',headers:{...base,Origin:f.service.url},body:{name:'合成本机标记账户'}});
    check('local write requires origin',localCreate.status,201);
    check('marker does not grant merchant access',(await f.req(`/api/merchants/${localCreate.value.id}/company/profile`,{headers:base})).status,401);
    output.observations.adminBoundary={entries,tokenNeverInjected:true,scope:'Loopback computer authorization; not a production administrator identity'};
  }finally{await f.close();}
  const off=await fixture('development',false);
  try {check('computer-only marker disabled by default',(await off.req(ADMIN,{headers:{'X-Card-Local-Admin':'1','Sec-Fetch-Site':'same-origin'}})).status,401);}
  finally {await off.close();}
}

async function foregroundModeChange() {
  const f=await fixture('development');
  const cleanups=[];
  let page;
  try {
    const a=await data(f,'F',{sceneType:'personal'});
    installWx({after:fn=>cleanups.push(fn)},async call=>{
      const result=await f.req(call.path,{method:call.method,token:call.token,body:call.data});
      return {status:result.status,body:result.value};
    });
    page=mountPage('pages/card/index.js');
    await page.onLoad({card:a.card.card});
    check('foreground fixture begins in off mode',page.data.uiConfig.contact.questionnaireMode,'off');
    // No onShow: the visitor stays in the foreground while an administrator changes the mode.
    await f.admin(`${ADMIN}/${a.account.id}/config`,{method:'PATCH',body:{uiConfig:{contact:{questionnaireMode:'required'}}},status:200});
    page.selectTab(event({tab:'contact'}));
    await page.refreshContact();
    page.revealContact();
    output.observations.foregroundModeChange={clientMode:page.data.uiConfig.contact.questionnaireMode,
      serverMode:(await f.req(a.path,{status:200})).value.uiConfig.contact.questionnaireMode,
      contactLocked:page.data.contact.locked,contactError:page.data.contactError,
      revealOpenedQuestionnaire:page.data.questionnaireOpen,
      visibleRequiredButton:page.data.uiConfig.contact.questionnaireMode==='required',
      visibleOptionalButton:page.data.contact?.locked===false&&page.data.uiConfig.contact.questionnaireMode==='optional'};
    check('foreground off-to-required client stays off',page.data.uiConfig.contact.questionnaireMode,'off');
    check('foreground server correctly locks contact',page.data.contact.locked,true);
    check('foreground reveal handler cannot open questionnaire',page.data.questionnaireOpen,false);
    await page.onShow();
    page.revealContact();
    check('onShow restores required-mode interaction',page.data.questionnaireOpen,true);
    output.observations.foregroundModeChange.onShowRecovers=true;
  }finally{page?.onUnload();for(const cleanup of cleanups)cleanup();await f.close();}
}

async function legacyPublicationReopen() {
  const f=await fixture('development');
  let a;
  try {a=await data(f,'L');}finally{await f.close();}
  let db=new DatabaseSync(f.filename);
  const publications=db.prepare('SELECT * FROM card_publications ORDER BY id').all();
  const shared=db.prepare('SELECT * FROM shared_cards ORDER BY card').all();
  const businessHash=rawContent(db,a.account.id);
  // In this unique synthetic DB only, model a pre-configuration/pre-private-revision schema.
  db.exec('ALTER TABLE merchants DROP COLUMN scene_type; ALTER TABLE merchants DROP COLUMN expire_at; ALTER TABLE merchants DROP COLUMN ui_config; DROP TABLE card_contact_revisions;');
  db.close();
  let store;
  try {
    store=openLocalMerchantStore(f.filename);
    const card=store.readPublishedCard(a.card.card,null);
    check('legacy card credential and revision preserved',card.revision,a.card.revision);
    check('legacy card default mode is required',card.uiConfig.contact.questionnaireMode,'required');
    check('legacy card private fields remain locked',card.contact.locked,true);
    const token=store.createCardVisitor(a.card.card).token;
    check('legacy reconstructed questionnaire supports valid submit',store.submitCardContact(a.card.card,token,{revision:a.card.revision,submissionKey:'technical_legacy_submit',answers:ANSWERS}).contact.locked,false);
    store.close();store=undefined;
    store=openLocalMerchantStore(f.filename);
    check('legacy card second reopen remains readable',store.readPublishedCard(a.card.card,null).revision,a.card.revision);
    store.close();store=undefined;
    db=new DatabaseSync(f.filename);
    check('legacy public snapshot bytes preserved',db.prepare('SELECT * FROM card_publications ORDER BY id').all(),publications);
    check('legacy share rows preserved',db.prepare('SELECT * FROM shared_cards ORDER BY card').all(),shared);
    check('legacy original content/media/templates preserved',rawContent(db,a.account.id),businessHash);
    check('legacy missing private revision backfilled once',db.prepare('SELECT count(*) AS n FROM card_contact_revisions').get().n,1);
    output.observations.legacyPublications={schemaModeled:'old merchants without new columns; publication without card_contact_revisions',
      publicSnapshotUnchanged:true,cardCredentialAndRevisionUnchanged:true,privateRevisionCount:1,
      limitation:'Missing historical private revision is reconstructed from current saved contacts/questions; no absent historical values can be recovered.'};
    db.close();db=undefined;
  }finally{store?.close();db?.close();}
}

try {
  await migrations();
  await isolationAndSnapshot();
  await modesAndLifecycle('development');
  await modesAndLifecycle('wechat');
  await adminBoundary();
  await foregroundModeChange();
  await legacyPublicationReopen();
  output.summary={checks:output.checks.length,failed:0};
} catch(error) {
  output.failure={name:error.name,message:error.message,stack:error.stack,cause:error.cause ? {name:error.cause.name,code:error.cause.code,message:error.cause.message} : undefined};
  process.exitCode=1;
} finally {
  // Remove only files created in this unique owned scratch directory; no recursive deletion.
  const names=await readdir(scratch);
  for(const name of names) {const p=resolve(scratch,name);assert.equal(dirname(p),resolve(scratch));await rm(p);}
  await rmdir(scratch);
  await writeFile(join(evidence,'technical-results.json'),JSON.stringify(output,null,2)+'\n');
  console.log(JSON.stringify({summary:output.summary,failure:output.failure?.message,liveConfiguration:output.observations.liveConfiguration,
    configurationOnlyPublishAndSync:output.observations.configurationOnlyPublishAndSync},null,2));
}
