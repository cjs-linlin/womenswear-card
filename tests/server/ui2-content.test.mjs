import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {createContentRules} from '../../src/server/storage/domain/content.mjs';
import {createContentHarness,createContentSqlite,CONTENT_TEST_NOW,CONTENT_TEST_OWNER,seedContentProduct} from './cloudbase-pg-content-support.mjs';
import {resolveUiConfig,resolveUiConfigV2,validateUiConfigV2} from '../../src/server/local-ui-config.mjs';
const question={id:'contact',title:'联系方式',type:'text',required:true,visible:true,placeholder:'手机号或微信号',options:[]};
async function pgUi2(t) {
 const h=await createContentHarness(t);
 await h.db.exec(await readFile(new URL('../../cloudbase/migrations/20261211100000_card_ui2_content.sql',import.meta.url),'utf8'));
 // Isolated content harness supplies only the future common authorization helper.
 await h.db.exec(`CREATE FUNCTION card_app.ui2_authorize(c jsonb,m text,a boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$BEGIN IF a AND c#>>'{actor,kind}'='admin' THEN PERFORM card_app.identity_v1_admin(c);ELSE PERFORM card_app.content_v1_owner(c,m);END IF;END$$;GRANT EXECUTE ON FUNCTION card_app.ui2_authorize(jsonb,text,boolean) TO service_role;`);
 const call=(mode,operation,input={},merchantId=h.merchantId,actor=CONTENT_TEST_OWNER)=>h.db.transaction(async tx=>{
  await tx.exec('SET LOCAL ROLE service_role');await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
  return (await tx.query(`SELECT card_app.ui2_content_${mode}($1::jsonb,$2,$3,$4::jsonb) AS value`,[JSON.stringify({actor,nowMs:CONTENT_TEST_NOW,clockSampleMs:Date.now()}),operation,merchantId,JSON.stringify(input)])).rows[0].value;
 });
 await h.db.query("INSERT INTO card_admin.admin_credentials VALUES(1,'fixture-admin','fixture-verifier','hash',$1,'[]'::jsonb);",['e'.repeat(43)]);
 await h.db.query('INSERT INTO card_admin.admin_sessions VALUES($1,$2,$3,$4)',['b'.repeat(64),'e'.repeat(43),new Date(CONTENT_TEST_NOW-1000),new Date(CONTENT_TEST_NOW+86400000)]);
 return {...h,adminWrite:(op,input,mid)=>call('command',op,input,mid,{kind:'admin',tokenDigest:'b'.repeat(64),epoch:'e'.repeat(43)}),read:(op,input,mid)=>call('read',op,input,mid),write:(op,input,mid)=>call('command',op,input,mid)};
}
test('UI2 content dual-version questionnaire keeps v1 and requires a visible text contact for v2',()=>{
 const rules=createContentRules();assert.equal(rules.questionnaire({questions:[question]}).questions[0].required,false);
 assert.deepEqual(rules.questionnaire({schemaVersion:2,questions:[question]}),{schemaVersion:2,questions:[question]});
 for(const patch of [{required:false},{visible:false},{type:'textarea'}])assert.throws(()=>rules.questionnaire({schemaVersion:2,questions:[{...question,...patch}]}),{code:'invalid_input'});
 assert.throws(()=>rules.questionnaire({schemaVersion:2,questions:[{...question,id:'another'}]}),{code:'invalid_input'});
});
test('UI2 config is separate from the frozen v1 resolver and limits public groups',()=>{
 const old=resolveUiConfig('merchant',{});const next=resolveUiConfigV2('merchant',{});assert.equal(old.homeModules,undefined);assert.equal(next.homeModules.hero.defaultVisible,true);
 assert.throws(()=>validateUiConfigV2({homeModules:{hero:{defaultVisible:false}}}));
 assert.throws(()=>validateUiConfigV2({catalogPublicGroups:Array.from({length:4},(_,order)=>({id:`g${order}`,name:'组',enabled:true,order}))}));
 assert.deepEqual(resolveUiConfig('merchant',next),old);
});
test('UI2 SQLite lazily adapts legacy data, CAS merges a single module, and old saves protect home',t=>{
 const h=createContentSqlite(t),id=h.merchantId;h.addMedia('photo');
 const raw={englishName:'OLD',slogan:'原长文'.repeat(20),intro:{enabled:true,mediaIds:['photo']},services:{enabled:true,items:[]},series:{enabled:true,items:[]},cases:{enabled:false,items:[]},qualifications:{enabled:true,items:[{id:'q',title:'旧资质',description:'全部保留',mediaIds:['photo']}]}};
 h.database.prepare('INSERT INTO company_details VALUES(?,?)').run(id,JSON.stringify(raw));const before=h.database.prepare('SELECT contents FROM company_details').get().contents;
 const initial=h.store.getHome(id);assert.equal(h.database.prepare('SELECT contents FROM company_details').get().contents,before);assert.deepEqual(initial.home.legacy.qualifications,raw.qualifications);
 const saved=h.store.saveHomeModule(id,'business',{expectedDataVersion:initial.dataVersion,module:{enabled:true,items:[{id:'b',title:'业务',icon:'factory'}]}});assert.ok(saved.dataVersion>initial.dataVersion);assert.equal(saved.home.modules.hero.slogan,raw.slogan);
 assert.throws(()=>h.store.saveHomeModule(id,'business',{expectedDataVersion:initial.dataVersion,module:{enabled:true,items:[]}}),{status:409});
 h.store.saveProfile(id,{...raw,name:'新名称',description:'资料'});assert.equal(h.store.getHome(id).home.modules.business.items[0].title,'业务');assert.equal(h.store.getProfile(id).home,undefined);
 assert.throws(()=>h.store.saveHomeModule(id,'hero',{expectedDataVersion:saved.dataVersion,module:{enabled:false}}));
});
test('UI2 SQLite product tombstones disappear from list, picker, counts and get without clearing old category',t=>{
 const h=createContentSqlite(t),id=h.merchantId;h.addMedia('photo');h.addTerm('cat','分类');const p=h.store.saveProduct(id,null,{name:'旧款',categoryId:'cat',mediaIds:['photo']});
 assert.equal(h.store.saveProduct(id,p.id,{schemaVersion:2,name:'标签款',mediaIds:['photo']}).categoryId,'cat');
 h.store.deleteProduct(id,p.id);assert.equal(h.store.listProducts(id,{}).total,0);assert.deepEqual(h.store.listProductIds(id,{}),[]);assert.equal(h.store.listCategoryCounts(id)[0].total,0);assert.deepEqual(h.store.listSelectedProducts(id,'cat',[p.id]),[]);assert.throws(()=>h.store.getProduct(id,p.id),{status:404});
});
test('UI2 PG migration installs real CAS, authorization, strict module and questionnaire SQL',async t=>{
 const h=await pgUi2(t);await h.addMedia('photo');const first=await h.read('home.get');assert.equal(first.schemaVersion,2);assert.equal(first.home.modules.hero.enabled,true);
 await assert.rejects(h.read('home.get',{},'content-other'));
 await assert.rejects(h.write('home.module.save',{moduleId:'business',expectedDataVersion:first.dataVersion,module:{enabled:true,items:[],subtitleEn:'forged'}}));
 const receipt=await h.write('home.module.save',{moduleId:'business',expectedDataVersion:first.dataVersion,module:{enabled:true,items:[{id:'b',title:'业务',icon:'factory'}]}});assert.deepEqual(Object.keys(receipt).sort(),['dataVersion','saved']);
 await assert.rejects(h.write('home.layout.save',{expectedDataVersion:first.dataVersion,moduleOrder:first.home.moduleOrder,visibility:Object.fromEntries(first.home.moduleOrder.map(id=>[id,true]))}),e=>e.code==='PT409');
 await assert.rejects(h.write('questionnaire.save',{questionnaire:{schemaVersion:2,questions:[{...question,required:false}]}}));
 await h.write('questionnaire.save',{questionnaire:{schemaVersion:2,questions:[question]}});assert.deepEqual(await h.read('questionnaire.get'),{schemaVersion:2,questions:[question]});
 await h.write('contact.save',{contact:{schemaVersion:2,name:'联系人',phone:'13800000000',address:'',qrMediaId:'',wechatId:'independent'}});assert.equal((await h.read('contact.get')).wechatId,'independent');
 const home=await h.read('home.get');assert.equal(home.home.modules.business.items[0].title,'业务');
});
test('UI2 PG soft delete filters all legacy working catalog readers and preserves old category',async t=>{
 const h=await pgUi2(t);await h.addMedia('photo');await h.db.query("INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES($1,'category','cat','分类')",[h.merchantId]);await seedContentProduct(h,'old',{categoryId:'cat'});
 await h.write('product.save',{id:'old',productId:'old',preserveCategory:true,tagOnly:true,product:{name:'编辑',sku:'',description:'',categoryId:null,tagIds:[],mediaIds:['photo']}});
 assert.equal((await h.db.query("SELECT category_id FROM card_app.catalog_products WHERE id='old'")).rows[0].category_id,'cat');
 await h.write('product.delete',{productId:'old'});const filter={keyword:'',categoryId:'',tagId:'',archived:false,exactCategory:false,productIds:null};
 const result=await h.db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE service_role');await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");return tx.query('SELECT card_app.content_v1_products($1,$2::jsonb,1,20) AS page,card_app.content_v1_category_counts($1) AS counts,card_app.content_v1_selected_products($1,\'cat\',\'["old"]\'::jsonb,10) AS selected',[h.merchantId,JSON.stringify(filter)]);});
 assert.equal(result.rows[0].page.total,0);assert.equal(result.rows[0].counts[0].total,0);assert.deepEqual(result.rows[0].selected,[]);
});

test('UI2 SQLite config updates preserve English subtitles and retired public-group IDs',t=>{
 const h=createContentSqlite(t),id=h.merchantId;
 h.database.exec('ALTER TABLE merchants ADD COLUMN ui_config TEXT');
 let version=h.store.getHome(id).dataVersion;
 let saved=h.store.saveUiConfigV2(id,{expectedDataVersion:version,config:{homeModules:{business:{subtitleEn:'CUSTOM'}},catalogPublicGroups:[{id:'retired',name:'组',enabled:true,order:0}]}});
 saved=h.store.saveUiConfigV2(id,{expectedDataVersion:saved.dataVersion,config:{homeModules:{business:{titleZh:'定制标题'}},catalogPublicGroups:[]}});
 assert.equal(saved.config.homeModules.business.subtitleEn,'CUSTOM');
 assert.throws(()=>h.store.saveUiConfigV2(id,{expectedDataVersion:saved.dataVersion,config:{catalogPublicGroups:[{id:'retired',name:'复用',enabled:true,order:0}]}}),{code:'invalid_input'});
 assert.deepEqual(h.store.getUiConfigV2(id),saved);
});
test('UI2 SQL rejects injected layout keys, wrong media kinds and unknown profile fields',async t=>{
 const h=await pgUi2(t);await h.addMedia('video',{kind:'video'});let first=await h.read('home.get');
 await assert.rejects(h.write('home.module.save',{moduleId:'categories',expectedDataVersion:first.dataVersion,module:{enabled:true,items:[{id:'cat',title:'图文',description:'',mediaIds:['video']}]}}));
 assert.equal((await h.read('home.get')).dataVersion,first.dataVersion);
 for(const input of [{moduleOrder:['hero','business','categories','featured','factory','hero'],visibility:Object.fromEntries(first.home.moduleOrder.map(id=>[id,true]))},{moduleOrder:first.home.moduleOrder,visibility:{...Object.fromEntries(first.home.moduleOrder.map(id=>[id,true])),hero:false}}])await assert.rejects(h.write('home.layout.save',{expectedDataVersion:first.dataVersion,...input}));
 await assert.rejects(h.read('profile.get',{unknown:true}));
 await assert.rejects(h.write('config.save',{expectedDataVersion:first.dataVersion,config:{homeModules:{business:{subtitleEn:'owner-forbidden'}}}}));
});

test('UI2 content response validators reject unlisted fields, forged receipts and unrelated assets',async t=>{
 const {validateUi2ContentResult}=await import('../../src/server/storage/cloudbase-pg/ui2-content-adapter.mjs');
 const h=createContentSqlite(t),home=h.store.getHome(h.merchantId);
 assert.equal(validateUi2ContentResult('home.get',JSON.parse(JSON.stringify(home))),true);
 assert.equal(validateUi2ContentResult('home.get',{...home,privateContact:{phone:'secret'}}),false);
 assert.equal(validateUi2ContentResult('home.module.save',{saved:true,dataVersion:1,home:home.home}),false);
 assert.equal(validateUi2ContentResult('profile.get',{arbitrary:true}),false);
 assert.equal(validateUi2ContentResult('unrecognized',{}),undefined);
 assert.equal(validateUi2ContentResult('config.get',h.store.getUiConfigV2(h.merchantId)),true);
});

test('UI2 PG administrator sparse config preserves subtitles and rejects retired group IDs atomically',async t=>{
 const h=await pgUi2(t);let current=await h.read('config.get');
 let result=await h.adminWrite('config.save',{expectedDataVersion:current.dataVersion,config:{homeModules:{business:{subtitleEn:'CUSTOM'}},catalogPublicGroups:[{id:'retired',name:'一组',enabled:true,order:0}]}});
 result=await h.adminWrite('config.save',{expectedDataVersion:result.dataVersion,config:{homeModules:{business:{titleZh:'新业务'}},catalogPublicGroups:[]}});
 current=await h.read('config.get');assert.equal(current.config.homeModules.business.subtitleEn,'CUSTOM');assert.equal(current.config.homeModules.business.titleZh,'新业务');
 await assert.rejects(h.adminWrite('config.save',{expectedDataVersion:result.dataVersion,config:{catalogPublicGroups:[{id:'retired',name:'不允许复用',enabled:true,order:0}]}}));
 assert.deepEqual(await h.read('config.get'),current);
});


test('内容与访客响应校验接受 17–18 MiB 视频资产覆盖 MP4 与 MOV 并拒绝超限', async t => {
  const { isContentAsset } = await import('../../src/server/storage/cloudbase-pg/content-registry.mjs');
  const { validateUi2ContentResult } = await import('../../src/server/storage/cloudbase-pg/ui2-content-adapter.mjs');
  const { VISITOR_RPC_DESCRIPTORS } = await import('../../src/server/storage/cloudbase-pg/visitor-registry.mjs');
  const h = createContentSqlite(t);
  const home = JSON.parse(JSON.stringify(h.store.getHome(h.merchantId)));
  const bytes = 17 * 1024 * 1024 + 12345;
  const makeAsset = contentType => ({ id: 'v17', kind: 'video', contentType, bytes, hasPoster: true });
  for (const contentType of ['video/mp4', 'video/quicktime']) {
    const asset = makeAsset(contentType);
    assert.equal(isContentAsset(asset), true, contentType + ' 17–18 MiB asset accepted');
    assert.equal(isContentAsset({ ...asset, bytes: 18 * 1024 * 1024 }), true, contentType + ' exactly 18 MiB accepted');
    assert.equal(isContentAsset({ ...asset, bytes: 18 * 1024 * 1024 + 1 }), false, contentType + ' over 18 MiB rejected');
    const homeResult = { ...home, assets: [asset], home: { ...home.home, modules: { ...home.home.modules, hero: { ...home.home.modules.hero, mediaIds: ['v17'] } } } };
    assert.equal(validateUi2ContentResult('home.get', homeResult), true, contentType + ' home.get accepted');
    const overview = {
      schemaVersion: 1, operation: 'overview',
      value: { slug: 'abcdefgh', posterStyle: 'minimal', merchantName: '品牌', home: {}, assets: [asset], tags: [], questionnaire: { enabled: false, fields: [] }, contactLocked: false, dataVersion: 1, featuredProductIds: {} },
    };
    const descriptor = VISITOR_RPC_DESCRIPTORS.find(row => row.name === 'card_visitor_v1_read');
    assert.equal(descriptor.validateResult(overview), true, contentType + ' visitor overview accepted');
  }
});
