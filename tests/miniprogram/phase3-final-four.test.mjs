import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir, readFile, mkdtemp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { mountPage, mountComponent, installWx, event, deferred } from './scene-harness.mjs';
import { sceneFixture } from './scene-fixture.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url)), mini = join(root, 'src/miniprogram');
const require = createRequire(import.meta.url);
const { resolveUiConfigV2 } = require('../../src/miniprogram/lib/ui-config');
let compiled;
async function walk(dir) { return (await Promise.all((await readdir(dir, { withFileTypes:true })).map(e => e.isDirectory() ? walk(join(dir,e.name)) : join(dir,e.name)))).flat(); }
async function context() {
  if (compiled) return compiled;
  const dir = await mkdtemp(join(tmpdir(),'mini-four-fixes-'));
  try {
    const inputs = (await walk(mini)).filter(p => p.endsWith('.wxml')).map(p => relative(mini,p).replaceAll('\\','/'));
    const file = join(dir,'wxml.js');
    const result = spawnSync('D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec/wcc.exe',['-d','-o',file,...inputs],{cwd:mini,encoding:'utf8',windowsHide:true});
    assert.equal(result.status,0,result.stderr || result.error?.message);
    compiled={window:{__webview_engine_version__:.02},console};vm.createContext(compiled);vm.runInContext(await readFile(file,'utf8'),compiled);return compiled;
  } finally { await rm(dir,{recursive:true,force:true}); }
}
const nodes = n => n && typeof n === 'object' ? [n,...(n.children || []).flatMap(nodes)] : [];
const text = n => n == null ? '' : typeof n === 'object' ? (n.children || []).map(text).join('') : String(n);
const attr = (n,k) => n.attr?.[k] ?? n.attr?.[k.replace(/-([a-z])/g,(_,c)=>c.toUpperCase())];
const hasClass = (n,c) => String(attr(n,'class')).split(/\s+/).includes(c);

for (const mode of ['guest','preview']) for (const count of [1,2]) test(`v2 ${mode} detail with ${count} photos has only product information and two footer actions`,async t=>{
  installWx(t,()=>({}));const c=await context(),p=mountPage('pages/card/index.js');
  const uiConfig=resolveUiConfigV2('merchant',{});
  p.setData({mode,card:{schemaVersion:2},uiConfig,detailKind:'product',detail:{id:'p',name:'合成款式',sku:'',description:'完整款式说明',categoryName:'未分组',tagNames:['旧标签']},photos:Array.from({length:count},(_,i)=>({id:'m'+i,src:'/isolated/'+i+'.jpg'}))});
  const render=()=>c.$gwx('pages/card/index.wxml')(p.data,{},{}), tree=nodes(render());
  for (const forbidden of ['内容说明','未分组','以发布者提供','保存图片','旧标签','1/1']) assert.ok(!text(render()).includes(forbidden),forbidden);
  assert.ok(text(render()).includes('合成款式'));assert.ok(text(render()).includes('完整款式说明'));
  assert.equal(tree.some(n=>hasClass(n,'guest-thumbnail-scroll')),count>1);
  assert.ok(!tree.some(n=>hasClass(n,'guest-photo-counter')||hasClass(n,'v2-product-code')));
  const footer=tree.find(n=>hasClass(n,'v2-detail-actions'));
  const actions=nodes(footer).filter(n=>attr(n,'data-ui-handler'));
  assert.deepEqual(actions.map(n=>attr(n,'data-ui-handler')),['toggleLike','consultDetail']);
  let favorite=nodes(render()).find(n=>hasClass(n,'v2-detail-favorite'));
  assert.ok(nodes(favorite).some(n=>attr(n,'src')==='/assets/lucide/heart.svg'));
  p.setData({'likes.p':true});favorite=nodes(render()).find(n=>hasClass(n,'v2-detail-favorite'));
  assert.ok(hasClass(favorite,'is-favorited'));assert.ok(nodes(favorite).some(n=>attr(n,'src')==='/assets/lucide/heart-filled.svg'));assert.equal(text(favorite),'已收藏');
  p.setData({'likes.p':false});favorite=nodes(render()).find(n=>hasClass(n,'v2-detail-favorite'));assert.ok(!hasClass(favorite,'is-favorited'));assert.equal(text(favorite),'收藏');
  p.setData({'detail.sku':'SKU-01'});assert.ok(text(render()).includes('SKU-01'));
  p.setData({'uiConfig.showcase.showCode':false});assert.ok(!text(render()).includes('SKU-01'));
});

test('merchant notification WCC controls bind, test, enable, pause and replace through real authenticated local APIs',async t=>{
  let sends=0;
  const f=await sceneFixture(t,{wecomEncryptionKey:randomBytes(32).toString('base64url'),wecomFetch:async()=>{sends++;return Response.json({errcode:0,errmsg:'ok'});}});
  const owner=await f.create('merchant');f.bridge();const c=await context();
  const n=mountComponent('components/merchant-notification/index.js',{merchantId:owner.merchant.id,sessionToken:owner.session.token});n.live=true;
  const render=()=>c.$gwx('components/merchant-notification/index.wxml')(n.data,{},{});
  await n.load();assert.equal(n.data.canBind,true);assert.ok(text(render()).includes('绑定企业微信群'));assert.ok(!text(render()).includes('当前仅可查看'));
  n.openBinding();assert.ok(nodes(render()).some(row=>attr(row,'id')==='wecom-address'));
  n.editGroup(event({},'合成接收群'));n.editAddress(event({},'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=synthetic-four-fixes-group'));
  await n.saveBinding();assert.equal(n.data.error,'');assert.equal(n.data.config.mode,'wecom');assert.equal(n.data.webhookUrl,'');
  const revision=n.data.config.revision;
  await n.testDelivery();assert.equal(n.data.config.lastTestResult,'succeeded');assert.equal(sends,1);
  await n.toggleDelivery();assert.equal(n.data.config.enabled,true);assert.equal(n.data.config.groupName,'合成接收群');assert.equal(n.data.config.lastTestResult,'succeeded');
  await n.toggleDelivery();assert.equal(n.data.config.enabled,false);
  n.openBinding();n.editGroup(event({},'合成新群'));n.editAddress(event({},'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=synthetic-four-fixes-replacement'));
  await n.saveBinding();assert.equal(n.data.error,'');assert.notEqual(n.data.config.revision,revision);assert.equal(n.data.config.groupName,'合成新群');assert.equal(n.data.config.enabled,false);
  const other=await f.create('merchant');await f.http(`/api/merchants/${owner.merchant.id}/company/notifications`,{token:other.session.token,status:403});
});

test('notification owner changes clear stale permissions, binding drafts and late responses',async t=>{
  const old=deferred();installWx(t,()=>({}));
  const n=mountComponent('components/merchant-notification/index.js',{merchantId:'old',sessionToken:'old-token'});n.live=true;
  n.setData({canBind:true,bindingOpen:true,webhookUrl:'synthetic-private-draft',hasAddress:true});
  n.endpoint=()=>old.promise;const pending=n.load(); // binding draft guards load; start explicitly below.
  const operation=n.perform('load');n.setData({merchantId:'new',sessionToken:'new-token'});
  n.endpoint=async()=>({mode:'simulated',canBindWeCom:false});await n.observers['merchantId, sessionToken'].call(n);
  old.resolve({mode:'wecom',canBindWeCom:true,groupName:'old-private-group'});await operation;await pending;
  assert.equal(n.data.canBind,false);assert.equal(n.data.bindingOpen,false);assert.equal(n.data.webhookUrl,'');assert.ok(!JSON.stringify(n.data.config).includes('old-private'));
});

test('filtered catalog empty state has no clear action and filter capsules have no edit action',async t=>{
  installWx(t,()=>({}));const c=await context();
  const n=mountComponent('components/merchant-catalog/index.js');n.setData({listState:'ready',products:[],query:'no-match',tags:[{id:'t',name:'EQEV'}]});
  let tree=c.$gwx('components/merchant-catalog/index.wxml')(n.data,{},{});
  const empty=nodes(tree).find(row=>row.tag==='wx-ui-empty');assert.ok(empty);assert.equal(attr(empty,'action-text'),undefined);
  n.openStatusFilter();tree=c.$gwx('components/merchant-catalog/index.wxml')(n.data,{},{});
  assert.ok(!nodes(tree).some(row=>hasClass(row,'filter-tag-edit')||attr(row,'data-ui-handler')==='renameManaged'));
  const pill=nodes(tree).find(row=>hasClass(row,'filter-tag-cell'));assert.ok(pill);assert.ok(text(pill).includes('EQEV'));assert.ok(nodes(pill).some(row=>attr(row,'data-ui-handler')==='deleteManaged'));
});

test('UI edit icon uses official 1.5px pencil while the business design pen remains available',async()=>{
  const icons=require('../../src/miniprogram/lib/icons');assert.equal(icons.iconSource('pencil'),'/assets/lucide/pencil.svg');
  assert.ok(icons.businessIcons.some(icon=>icon.key==='pen-tool'));
  const svg=await readFile(join(mini,'assets/lucide/pencil.svg'),'utf8');assert.match(svg,/stroke-width="1.5"/);assert.match(svg,/M21\.174 6\.812/);
  assert.match(await readFile(join(mini,'assets/lucide/heart-filled.svg'),'utf8'),/fill="#DC2626"/);
  for (const file of (await walk(mini)).filter(p=>p.endsWith('.wxml'))) {
    const source=await readFile(file,'utf8');assert.ok(!source.includes('src="/assets/lucide/pen-tool.svg"'),relative(mini,file));assert.ok(!source.includes('/assets/template-edit.png'),relative(mini,file));
  }
});
