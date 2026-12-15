import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {startLocalMerchantServer} from '../../../src/server/local-server.mjs';
import {launchHeadlessBrowser} from '../plain-card-20261128/visual-headless-helper.mjs';
import {garmentPng} from '../mobile-merchant-h5/fixture-image.mjs';
const out=fileURLToPath(new URL('./',import.meta.url));
const run=await mkdtemp(join(out,'preview-independent-runtime-'));
const filename=join(run,'isolated.sqlite');
const admin={username:'preview-independent-admin',password:'PreviewIndependent@2026!'};
const login={phone:'13500135001',password:'PreviewIndependent@2026!'};
const service=await startLocalMerchantServer({filename,port:0,authMode:'development',storageBackend:'sqlite',storageEnvironment:{},adminConfiguration:{...admin,sessionFilename:join(run,'admin.sqlite')}});
let browser;const checks=[],findings=[],shots=[];let stage='setup';
async function api(path,{method='GET',body,cookie='',multipart}={}){const r=await fetch(service.url+path,{method,headers:{Origin:service.url,...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{})},body:multipart||(body?JSON.stringify(body):undefined)});let data;try{data=await r.json();}catch{} assert.ok(r.ok,path+': '+r.status+' '+JSON.stringify(data));return {data,cookie:r.headers.get('set-cookie')?.split(';')[0]};}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
try{
const ac=(await api('/api/admin/auth/login',{method:'POST',body:admin})).cookie;
const merchant=(await api('/api/admin/merchants',{method:'POST',body:{name:'独立预览验收'},cookie:ac})).data;
await api('/api/admin/merchants/'+merchant.id+'/mobile-credentials',{method:'PUT',body:login,cookie:ac});
const cookie=(await api('/api/mobile/auth/login',{method:'POST',body:login})).cookie;
const images=[];
for(let i=0;i<2;i++){const multipart=new FormData();multipart.append('kind','image');multipart.append('file',new Blob([garmentPng({width:180,height:240,variant:i})],{type:'image/png'}),'fixture.png');images.push((await api('/api/mobile/media/upload',{method:'POST',cookie,multipart})).data.id);}
const cats=[];for(const name of ['独立甲类','独立乙类'])cats.push((await api('/api/mobile/categories',{method:'POST',body:{name},cookie})).data.id);
for(let i=0;i<105;i++)await api('/api/mobile/products',{method:'POST',cookie,body:{name:'独立款式 '+i,description:'独立详情\n双图验证',mediaIds:images,categoryId:cats[i%2],featured:i<2}});
let home=(await api('/api/mobile/home',{cookie})).data;
const save=async(key,module)=>home=(await api('/api/mobile/home/'+key,{method:'PUT',cookie,body:{expectedDataVersion:home.dataVersion,module}})).data;
await save('hero',{...home.home.modules.hero,enabled:true,name:'独立最新品牌',englishName:'INDEPENDENT',description:'保存的品牌简介',slogan:'独立验收',mediaIds:images});
await save('business',{enabled:true,items:[{id:'business-one',title:'独立业务',icon:'truck'}]});
await save('categories',{enabled:true,items:[{id:'category-one',title:'独立品类',description:'品类说明',mediaIds:[images[0]]}]});
await save('factory',{enabled:true,title:'独立工厂',description:'工厂说明',mediaIds:images});
await save('cooperation',{enabled:true,items:[{id:'cooperation-one',title:'独立合作',description:'合作说明'}]});
await api('/api/mobile/contact',{method:'PUT',cookie,body:{schemaVersion:2,name:'独立联系人',phone:'13800001111',wechatId:'independent-preview',address:'隔离测试地址',qrMediaId:images[0]}});home=(await api('/api/mobile/home',{cookie})).data;
browser=await launchHeadlessBrowser({width:390,height:844});const page=await browser.newPage();
let writes=[],badResources=[],delay=false,unauthorized=false;
page.socket.addEventListener('message',event=>{const m=JSON.parse(String(event.data));if(m.method==='Fetch.requestPaused'){const {requestId,request}=m.params;const url=new URL(request.url);if(url.origin!==service.url)return void page.call('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});if(url.pathname==='/api/mobile/home'&&unauthorized)return void page.call('Fetch.fulfillRequest',{requestId,responseCode:401,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify({error:{message:'独立401'}})).toString('base64')});if(url.pathname==='/api/mobile/home'&&delay){setTimeout(()=>{void page.call('Fetch.continueRequest',{requestId}).catch(()=>{});},400);return;}void page.call('Fetch.continueRequest',{requestId});}if(m.method==='Network.requestWillBeSent'&&m.params.request.method!=='GET')writes.push(new URL(m.params.request.url).pathname);if(m.method==='Network.responseReceived'&&m.params.response.status>=400)badResources.push({path:new URL(m.params.response.url).pathname,status:m.params.response.status});});
await page.call('Fetch.enable',{patterns:[{urlPattern:'http*',requestStage:'Request'}]});
await page.call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
const click=s=>page.evaluate(`document.querySelector(${JSON.stringify(s)}).click()`);
const fill=(s,v)=>page.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(s)});e.value=${JSON.stringify(v)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
const shot=async n=>{const p=join(run,n+'.png');await page.screenshot(p);shots.push(p);};
const key=async(k,modifiers=0)=>{await page.call('Input.dispatchKeyEvent',{type:'keyDown',key:k,code:k,modifiers});await page.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code:k,modifiers});};
await page.navigate(service.url+'/m/');await page.waitFor('document.querySelector("#login-form")');await fill('[name=phone]',login.phone);await fill('[name=password]',login.password);await page.evaluate('document.querySelector("#login-form").requestSubmit()');await page.waitFor('document.querySelector(".product-card")');writes=[];
stage='three-previews';
for(const width of [320,390,430]){
await page.call('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:true});
await page.evaluate('document.querySelector("[data-action=visitor-preview]").focus()');await click('[data-action=visitor-preview]');await page.waitFor('document.querySelectorAll(".vp-product").length===105');
const focus=await page.evaluate('document.activeElement.outerHTML.slice(0,120)');if(!await page.evaluate('!!document.activeElement.closest("#visitor-preview-root")'))findings.push({kind:'focus-after-load',width,focus});
await shot('products-'+width);await click('[data-vp-category="'+cats[1]+'"]');assert.equal(await page.evaluate('document.querySelectorAll(".vp-product").length'),52);await click('[data-vp-product]');assert.equal(await page.evaluate('document.querySelectorAll(".vp-detail .vp-slide").length'),2);await click('[data-vp-slide="1"]');await page.waitFor('document.querySelector(".vp-gallery").scrollLeft>0');await shot('detail-'+width);await click('[data-vp-back]');await click('[data-vp-close]');assert.equal(await page.evaluate('document.activeElement.dataset.action'),'visitor-preview');
for(const tab of ['home','contact']){await click('[data-nav='+tab+']');await page.waitFor(tab==='home'?'document.querySelector("[data-module=hero]")':'document.querySelector("[data-bind=phone]")');await click('[data-action=visitor-preview]');await page.waitFor(tab==='home'?'document.querySelectorAll("[data-vp-module]").length===6':'document.querySelector(".vp-contact-card")');
const layout=await page.evaluate(()=>({doc:document.documentElement.scrollWidth,width:innerWidth,vertical:[...document.querySelectorAll('.visitor-preview *')].filter(e=>['auto','scroll'].includes(getComputedStyle(e).overflowY)&&e.scrollHeight>e.clientHeight+1).map(e=>e.className),broken:[...document.querySelectorAll('.visitor-preview img')].filter(e=>e.complete&&!e.naturalWidth).map(e=>e.src)}));assert.ok(layout.doc<=layout.width+1,JSON.stringify(layout));assert.ok(layout.vertical.length<=1,JSON.stringify(layout));assert.deepEqual(layout.broken,[]);await shot(tab+'-'+width);if(tab==='contact'){await click('[data-vp-passive]');assert.equal(await page.evaluate('document.querySelector("#toast").hidden'),false);}await key('Escape');assert.equal(await page.evaluate('!!document.querySelector(".visitor-preview")'),false);}
await click('[data-nav=products]');await page.waitFor('document.querySelector(".product-card")');}
checks.push('真实SQLite105款分页/52分类/双图详情/三预览320-390-430/资源与单滚动/关闭恢复');
stage='latest-saved';await click('[data-nav=home]');await page.waitFor('document.querySelector("[data-module=hero]")');await click('[data-module=hero]');assert.equal(await page.evaluate('!!document.querySelector("[data-switch=enabled]")'),false);assert.ok(await page.evaluate('document.querySelector(".hero-lock-row").textContent.includes("常显")'));await shot('hero-lock');await click('[data-action=close-editor]');
await save('business',{enabled:false,items:[{id:'business-one',title:'不得显示业务',icon:'truck'}]});await save('hero',{...home.home.modules.hero,name:'外部最新保存品牌'});
await click('[data-action=visitor-preview]');await page.waitFor('document.querySelectorAll("[data-vp-module]").length===5');assert.ok(await page.evaluate('document.querySelector(".vp-hero").textContent.includes("外部最新保存品牌")'));assert.equal(await page.evaluate('!!document.querySelector("[data-vp-module=business]")'),false);await click('[data-vp-close]');checks.push('预览重新读取最新保存值/隐藏business/hero常显锁定');
stage='focus';await click('[data-action=visitor-preview]');await page.waitFor('document.querySelector("[data-vp-module=hero]")');await page.evaluate('document.querySelector("[data-vp-close]").focus()');await key('Tab',8); // Shift-tab on close must wrap
const trap=await page.evaluate('!!document.activeElement.closest("#visitor-preview-root")');assert.ok(trap);await click('[data-vp-close]');
stage='late';delay=true;await click('[data-action=visitor-preview]');await click('[data-vp-close]');await pause(650);assert.equal(await page.evaluate('!!document.querySelector(".visitor-preview")'),false);delay=false;checks.push('关闭abort后迟到不回填；首尾焦点trap/Esc/恢复');
stage='privacy';await page.waitFor('navigator.serviceWorker.controller');const cached=await page.evaluate('caches.keys().then(async keys=>(await Promise.all(keys.map(k=>caches.open(k).then(c=>c.keys())))).flat().map(x=>new URL(x.url).pathname))');assert.ok(cached.includes('/m/visitor-preview.js'));assert.ok(cached.includes('/m/assets/lock.svg'));assert.ok(!cached.some(p=>p.startsWith('/api/')));assert.deepEqual(await page.evaluate('Object.keys(localStorage)'),[]);assert.equal(writes.length,0);checks.push('全程预览零POST/PUT/PATCH/DELETE；私有API/媒体不缓存；localStorage空');
stage='401';unauthorized=true;await click('[data-action=visitor-preview]');await page.waitFor('document.querySelector("#login-form")');assert.equal(await page.evaluate('!!document.querySelector(".visitor-preview")'),false);assert.equal(await page.evaluate('document.querySelector("#app").inert'),false);checks.push('401清除预览/解除inert/退出登录');
assert.equal(page.exceptions.length,0,page.exceptions.join('\n'));assert.deepEqual(badResources.filter(x=>x.status!==401),[]);checks.push('零JS异常、正式回环静态资源零404');
await writeFile(join(out,'preview-independent-results.json'),JSON.stringify({passed:true,run,checks,findings,shots,badResources,writes,exceptions:page.exceptions},null,2));console.log(JSON.stringify({passed:true,checks,findings,run},null,2));
}catch(error){await writeFile(join(out,'preview-independent-results.json'),JSON.stringify({passed:false,stage,error:error.stack,checks,findings,shots,run},null,2));throw error;}finally{if(browser)await browser.close();await service.close();}
