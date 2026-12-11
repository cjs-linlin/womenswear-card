import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { fixture } from '../support/ui3-http-fixture.mjs';
import { installWx, mountPage, mountComponent, event, until } from './scene-harness.mjs';
const require=createRequire(import.meta.url),root=fileURLToPath(new URL('../../',import.meta.url)),mini=join(root,'src/miniprogram');
const {resolveUiConfigV2}=require('../../src/miniprogram/lib/ui-config');
const {blankDraftV2}=require('../../src/miniprogram/pages/templates/model-v2');
const full={name:'合成联系人',phone:'13800000000',address:'合成地址',wechatId:'synthetic-wechat'};
let compiled;
async function context(){
 if(compiled)return compiled;const dir=await mkdtemp(join(tmpdir(),'contact-direct-'));
 async function walk(d){return(await Promise.all((await readdir(d,{withFileTypes:true})).map(e=>e.isDirectory()?walk(join(d,e.name)):join(d,e.name)))).flat();}
 try{const file=join(dir,'wxml.js'),inputs=(await walk(mini)).filter(p=>p.endsWith('.wxml')).map(p=>relative(mini,p).replaceAll('\\','/'));
 const result=spawnSync('D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec/wcc.exe',['-d','-o',file,...inputs],{cwd:mini,encoding:'utf8',windowsHide:true});assert.equal(result.status,0,result.stderr||result.error?.message);
 compiled={window:{__webview_engine_version__:.02},console};vm.createContext(compiled);vm.runInContext(await readFile(file,'utf8'),compiled);return compiled;
 }finally{await rm(dir,{recursive:true,force:true});}
}
const nodes=n=>n&&typeof n==='object'?[n,...(n.children||[]).flatMap(nodes)]:[];
const text=n=>n==null?'':typeof n==='object'?(n.children||[]).map(text).join(''):String(n);
const attr=(n,k)=>n.attr?.[k]??n.attr?.[k.replace(/-([a-z])/g,(_,c)=>c.toUpperCase())];
function previewPage(t,context){const p=mountPage('pages/card/index.js');p.live=true;p.publicationEpoch=Symbol();p.previewContext=context;p.setData({mode:'preview'});t.after(()=>p.onUnload());return p;}
async function assertCard(t,p,locked){
 const c=await context(),component=mountComponent('components/contact-card/index.js');const {contactCardView}=require('../../src/miniprogram/components/contact-card/index');component.setData({cardView:contactCardView(p.data.contactCardView)});
 const tree=c.$gwx('components/contact-card/index.wxml')(component.data,{},{}),all=nodes(tree),body=text(tree);
 assert.equal(component.data.cardView.locked,locked);
 for(const value of Object.values(full))assert.equal(body.includes(value),!locked&&value!==full.wechatId);
 assert.equal(all.some(n=>attr(n,'data-ui-handler')==='callPhone'),!locked);assert.equal(all.some(n=>attr(n,'data-ui-handler')==='copyWechat'),!locked);
 assert.equal(all.some(n=>attr(n,'data-ui-handler')==='previewQr'),!locked);assert.equal(all.some(n=>attr(n,'data-ui-handler')==='unlock'),locked);
}
for(const kind of ['sqlite','pg'])test(`${kind} direct preview/public contact renders full data and QR; required mode re-locks without changing frozen cards`,async t=>{
 const f=await fixture(t,kind),qrBytes=await readFile(new URL('../fixtures/v2/qr-source.png',import.meta.url));
 const qr=await f.owner('media',{method:'POST',status:201,body:{kind:'image',contentType:'image/png',data:qrBytes.toString('base64')}});
 await f.owner('company/contact',{method:'PUT',body:{schemaVersion:2,...full,qrMediaId:qr.id}});
 let config=await f.owner('company/ui-config');await f.owner('company/contact/mode',{method:'PUT',body:{expectedDataVersion:config.dataVersion,questionnaireMode:'off'}});
 const home=await f.owner('company/home'),draft={...blankDraftV2(home.home),name:'直接联系名片'};
 const projection=await f.owner('cards/preview',{method:'POST',body:draft});
 assert.equal(projection.contact.locked,false);for(const [key,value]of Object.entries(full))assert.equal(projection.contact[key],value);assert.equal(projection.contact.qrMediaId,qr.id);
 const saved=await f.owner('cards/templates',{method:'POST',status:201,body:draft});
 const publish=async()=>{const path='cards/templates/'+saved.id;const prepared=await f.owner(path+'/operations',{method:'POST',body:{operation:'publish'}});const headers=prepared.mode==='direct'?{}:{'Idempotency-Key':prepared.operationId,'X-Card-Operation-Issued-At':String(prepared.issuedAtMs),'X-Card-Operation-Hash':prepared.intentHash};return f.owner(path+'/publish',{method:'POST',headers});};
 const published=await publish();
 const {calls}=installWx(t,async call=>{const response=await fetch(f.origin+call.path,{method:call.method,headers:{...(call.token?{Authorization:'Bearer '+call.token}:{}),'Content-Type':'application/json'},body:call.data===undefined?undefined:JSON.stringify(call.data)});return{status:response.status,body:await response.json()};});
 const p=previewPage(t,{merchantId:f.id,sessionToken:f.session.token,draft});await p.loadCard();p.v2Contact();await p.refreshContact();await until(()=>Boolean(p.data.contactQrSrc));await assertCard(t,p,false);
 const beforeGuest=calls.length;const guest=mountPage('pages/card/index.js');t.after(()=>guest.onUnload());await guest.onLoad({card:published.card});guest.v2Contact();await guest.refreshContact();await until(()=>Boolean(guest.data.contactQrSrc));await assertCard(t,guest,false);
 assert.ok(calls.slice(beforeGuest).every(call=>!call.path.startsWith('/api/merchants/')),'guest never queries live owner contact');
 const qrResponse=await f.request(`/api/cards/${published.card}/contact/qr?v=${published.revision}`,{binary:true});assert.deepEqual(qrResponse.value,qrBytes);
 config=await f.owner('company/ui-config');await f.owner('company/contact/mode',{method:'PUT',body:{expectedDataVersion:config.dataVersion,questionnaireMode:'required'}});
 await p.loadCard();await p.refreshContact();assert.equal(p.data.contactQrSrc,'');await assertCard(t,p,true);p.v2Unlock();assert.equal(p.data.questionnaireOpen,true);p.closeQuestionnaire();
 const required=await publish(),locked=mountPage('pages/card/index.js');t.after(()=>locked.onUnload());await locked.onLoad({card:required.card});locked.v2Contact();await locked.refreshContact();await assertCard(t,locked,true);locked.v2Unlock();assert.equal(locked.data.questionnaireOpen,true);
 assert.equal((await f.call(`/api/cards/${published.card}/contact?v=${published.revision}`)).contact.locked,false,'old publication remains frozen until explicit synchronization');
});
test('preview direct mode fetches authorized full contact when an older preview API returns only a locked summary',async t=>{
 const {calls}=installWx(t,call=>{assert.match(call.path,/company\/contact\?schemaVersion=2$/);return{schemaVersion:2,...full,qrMediaId:''};});
 const p=previewPage(t,{merchantId:'owner',sessionToken:'owner-session'});p.setData({uiConfig:resolveUiConfigV2('merchant',{contact:{questionnaireMode:'off'}}),card:{schemaVersion:2,contact:{locked:true,maskedPhone:'138****0000'},company:{name:'合成品牌'}}});
 await p.refreshContact();assert.equal(p.data.contactCardView.name,full.name);assert.equal(p.data.contactCardView.wechatId,full.wechatId);assert.equal(calls.length,1);
});
test('direct contact mode alias resolves to the canonical off mode',()=>{
 assert.equal(resolveUiConfigV2('merchant',{contact:{questionnaireMode:'direct'}}).contact.questionnaireMode,'off');
});
for(const mode of ['guest','preview'])test(`${mode} favorite list requires custom modal confirmation and keeps a filled red heart`,async t=>{
 installWx(t,()=>({}));wx.showModal=()=>assert.fail('Use the custom ui-modal');const c=await context(),p=previewPage(t,{});p.cardToken='c'.repeat(43);
 p.setData({mode});p.applyProjection({schemaVersion:2,revision:'one',company:{name:'合成品牌'},uiConfig:resolveUiConfigV2('merchant'),assets:[],publicGroups:[],products:[{id:'p1',name:'款式一',sku:'S01',mediaIds:[]},{id:'p2',name:'款式二',sku:'S02',mediaIds:[]}],contact:{locked:true}});
 p.v2ToggleFavorite('p1');p.v2ToggleFavorite('p2');p.setData({selectedTab:'contact'});
 const render=()=>c.$gwx('pages/card/index.wxml')(p.data,{},{});const heart=()=>nodes(render()).find(n=>String(attr(n,'class')).split(/\s+/).includes('v2-favorite-remove'));
 assert.ok(nodes(heart()).some(n=>attr(n,'src')==='/assets/lucide/heart-filled.svg'));
 const tap=()=>p.onUiAction(event({id:'p1',uiHandler:attr(heart(),'data-ui-handler')}));
 let pending=tap();assert.ok(p.data.uiDialog);assert.equal(p.data.uiDialog.title,'取消收藏');assert.equal(p.data.uiDialog.content,'确认将该款式移出收藏清单？');assert.equal(p.data.uiDialog.confirmText,'确认取消');assert.equal(p.data.uiDialog.cancelText,'取消');assert.equal(p.getFavoriteProducts().length,2);
 await p.onUiDialogAction({detail:{id:p.data.uiDialog.id,action:'cancel'}});await pending;assert.equal(p.getFavoriteProducts().length,2);
 pending=tap();await p.onUiDialogAction({detail:{id:p.data.uiDialog.id,action:'confirm'}});await pending;assert.deepEqual(p.getFavoriteProducts().map(p=>p.id),['p2']);
});
test('favorite removal confirmation cannot remove an item from a replaced card or open duplicate dialogs',async t=>{
 installWx(t,()=>({}));const p=previewPage(t,{});p.setData({card:{schemaVersion:2,revision:'one',products:[{id:'p1',name:'款式一',mediaIds:[]}]},likes:{p1:true}});
 const pending=p.removeFavoriteProduct(event({id:'p1'}));const id=p.data.uiDialog.id;await p.removeFavoriteProduct(event({id:'p1'}));assert.equal(p.data.uiDialog.id,id);
 p.setData({card:{...p.data.card,revision:'two'}});await p.onUiDialogAction({detail:{id,action:'confirm'}});await pending;assert.equal(p.data.likes.p1,true);
});
