// Independent acceptance: normal UI + loopback HTTP + inspect our isolated DB.
// Run with tests/support/offline-network.mjs. No production/user-browser access.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
import { garmentPng } from './fixture-image.mjs';

const output=fileURLToPath(new URL('./',import.meta.url));
const run=await mkdtemp(join(output,'independent-test-runtime-'));
const filename=join(run,'isolated.sqlite');
let clock=Date.now();
const admin={username:'independent-mobile-admin',password:'IndependentAdmin@2026!'};
const logins=[{phone:'13400134001',password:'IndependentTenantA@2026!'},{phone:'13400134002',password:'IndependentTenantB@2026!'}];
const options={filename,port:0,now:()=>clock,authMode:'development',storageBackend:'sqlite',storageEnvironment:{},adminConfiguration:{...admin,sessionFilename:join(run,'admin.sqlite')}};
let service=await startLocalMerchantServer(options),browser;
const checks=[],shots=[],blocked=[],puts=[],consoleErrors=[];
let stage='setup';
const record=(name,detail={})=>{checks.push({name,...detail});console.log('PASS '+name);};
async function send(path,{method='GET',body,cookie='',headers={},origin=service.url,multipart}={}){
  const response=await fetch(service.url+path,{method,headers:{...(origin===null?{}:{Origin:origin}),...(cookie?{Cookie:cookie}:{}),...(body===undefined||multipart?{}:{'Content-Type':'application/json'}),...headers},body:multipart||(body===undefined?undefined:JSON.stringify(body))});
  const bytes=Buffer.from(await response.arrayBuffer());let data;try{data=JSON.parse(bytes.toString());}catch{}
  return {status:response.status,data,bytes,headers:response.headers,cookie:response.headers.get('set-cookie')?.split(';')[0]||''};
}
async function ok(path,options,expected=200){const result=await send(path,options);assert.equal(result.status,expected,path+': '+JSON.stringify(result.data));return result;}
const post=(body,cookie)=>({method:'POST',body,cookie});
const put=(body,cookie)=>({method:'PUT',body,cookie});
async function upload(cookie,variant){const multipart=new FormData();multipart.append('kind','image');multipart.append('file',new Blob([garmentPng({width:180,height:240,variant})],{type:'image/png'}),'fixture.png');return (await ok('/api/mobile/media/upload',{method:'POST',cookie,multipart},201)).data;}
try{
  let adminCookie=(await ok('/api/admin/auth/login',post(admin))).cookie;
  const merchants=[];
  for(let i=0;i<2;i++){
    const merchant=(await ok('/api/admin/merchants',post({name:'独立验收商家'+(i?'乙':'甲')},adminCookie),201)).data;merchants.push(merchant);
    await ok(`/api/admin/merchants/${merchant.id}/mobile-credentials`,put(logins[i],adminCookie));
  }
  const a=merchants[0],b=merchants[1];
  const signedA=await ok('/api/mobile/auth/login',post(logins[0]));
  let cookieA=signedA.cookie;
  const cookieB=(await ok('/api/mobile/auth/login',post(logins[1]))).cookie;
  assert.equal(Date.parse(signedA.data.expiresAt)-clock,2592000000);
  for(const attr of ['HttpOnly','SameSite=Strict','Path=/api/mobile','Max-Age=2592000'])assert.ok(signedA.headers.get('set-cookie').includes(attr));
  assert.equal(signedA.data.token,undefined);
  record('独立总控API建两商家、同库凭据、手机Cookie及固定30天');

  stage='API-negative';
  for(const input of [cookieA,cookieA.replace('card_mobile_session=','card_admin_session=')])assert.equal((await send('/api/admin/merchants',{cookie:input})).status,401);
  assert.equal((await send('/api/mobile/products',{cookie:adminCookie})).status,401);
  assert.equal((await send('/api/mobile/products',{cookie:cookieA+'; '+cookieA})).status,401);
  assert.equal((await send('/api/mobile/categories',{...post({name:'blocked'},cookieA),origin:null})).status,403);
  assert.equal((await send('/api/mobile/categories',{...post({name:'blocked'},cookieA),headers:{'Sec-Fetch-Site':'same-site'}})).status,403);
  assert.equal((await send('/api/mobile/products',post({merchantId:b.id,role:'admin'},cookieA))).status,400);
  assert.equal((await send('/api/mobile/home?merchantId='+b.id,{cookie:cookieA})).status,400);
  const ma=await upload(cookieA,0),mb=await upload(cookieB,1),ma2=await upload(cookieA,1);
  const ca=(await ok('/api/mobile/categories',post({name:'独立分类'},cookieA),201)).data;
  const cb=(await ok('/api/mobile/categories',post({name:'乙私有分类'},cookieB),201)).data;
  const foreign=(await ok('/api/mobile/products',post({name:'乙私有款式',description:'不可跨租户',categoryId:cb.id,mediaIds:[mb.id]},cookieB),201)).data.product;
  const seed={name:'独立原始款式',description:'初始简介',categoryId:ca.id,mediaIds:[ma.id,ma2.id],featured:true};
  const product=(await ok('/api/mobile/products',post(seed,cookieA),201)).data.product;
  for(const path of ['/api/mobile/products/'+foreign.id,'/api/mobile/media/'+mb.id])assert.equal((await send(path,{cookie:cookieA})).status,404);
  for(const method of ['PUT','DELETE'])assert.equal((await send('/api/mobile/products/'+foreign.id,{method,cookie:cookieA,...(method==='PUT'?{body:seed}:{})})).status,404);
  assert.equal((await send('/api/mobile/products',post({...seed,mediaIds:[mb.id]},cookieA))).status,400);
  assert.equal((await send('/api/mobile/products',post({...seed,categoryId:cb.id},cookieA))).status,400);
  assert.equal((await send('/api/mobile/media/'+mb.id,{method:'HEAD',cookie:cookieA})).status,404);
  for(const path of ['/api/mobile/cards','/api/mobile/notifications','/api/mobile/company/questionnaire'])assert.equal((await send(path,{cookie:cookieA})).status,404);
  assert.equal((await send('/api/mobile/media/'+ma.id,{cookie:cookieA})).headers.get('cache-control'),'no-store');
  record('角色互换、重复Cookie、Origin、身份注入、跨租户读写/媒体/关联与越权资源反例');

  stage='browser-start';
  const imageFile=join(run,'independent-photo.png');await writeFile(imageFile,garmentPng({width:420,height:560,variant:1}));
  browser=await launchHeadlessBrowser({width:390,height:844});
  const page=await browser.newPage();
  page.socket.addEventListener('message',event=>{const message=JSON.parse(String(event.data));
    if(message.method==='Fetch.requestPaused'){const{requestId,request}=message.params;const url=new URL(request.url);
      if(url.origin!==service.url){blocked.push(request.url);void page.call('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});}else void page.call('Fetch.continueRequest',{requestId});
    }
    if(message.method==='Network.requestWillBeSent'&&message.params.request.method==='PUT')puts.push(new URL(message.params.request.url).pathname);
    if(message.method==='Runtime.consoleAPICalled'&&message.params.type==='error')consoleErrors.push(message.params.args.map(v=>v.value||v.description).join(' '));
  });
  await page.call('Fetch.enable',{patterns:[{urlPattern:'http*',requestStage:'Request'}]});
  await page.call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await page.call('Page.addScriptToEvaluateOnNewDocument',{source:'window.alert=window.confirm=window.prompt=()=>{throw Error("Native dialogs forbidden")};'});
  async function click(selector){await page.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)throw Error('Missing/disabled '+${JSON.stringify(selector)});e.click();})()`);}
  async function fill(selector,value){await page.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);}
  async function files(selector){const{root}=await page.call('DOM.getDocument');const{nodeId}=await page.call('DOM.querySelector',{nodeId:root.nodeId,selector});assert.ok(nodeId);await page.call('DOM.setFileInputFiles',{nodeId,files:[imageFile]});await page.waitFor('document.querySelectorAll(".photo-state").length>0 && [...document.querySelectorAll(".photo-state")].every(e=>e.textContent.includes("已完成"))',20000);}
  async function shot(name){await page.evaluate('window.scrollTo(0,0)');const path=join(run,'independent-test-'+name+'.png');await page.screenshot(path);shots.push(path);}
  async function home(){return (await ok('/api/mobile/home',{cookie:cookieA})).data;}
  async function openModule(key){await click('[data-module="'+key+'"]');await page.waitFor('Boolean(document.querySelector("#module-form"))');}
  async function addItem(title){await click('[data-action=add-home-item]');await page.waitFor('Boolean(document.querySelector("#dialog-text"))');await fill('#dialog-text',title);await click('[data-dialog-submit]');await page.waitFor('!document.querySelector("[role=dialog]") && document.querySelectorAll(".item-editor").length>0');}
  async function saveModule(){await click('[data-action=save-module]');await page.waitFor('document.querySelectorAll("[data-module]").length===6');}
  await page.navigate(service.url+'/m/');await page.waitFor('Boolean(document.querySelector("#login-form"))');
  await fill('#login-form [name=phone]',logins[0].phone);await fill('#login-form [name=password]',logins[0].password);await page.evaluate('document.querySelector("#login-form").requestSubmit()');
  await page.waitFor('Boolean(document.querySelector(".product-card"))');
  assert.ok(!(await page.evaluate('document.cookie')).includes('card_mobile_session'));
  await click('[data-nav=home]');await page.waitFor('document.querySelectorAll("[data-module]").length===6');
  await openModule('hero');await click('[data-switch=enabled]');await saveModule();assert.equal((await home()).home.modules.hero.enabled,false);

  stage='business-UI';
  await openModule('business');await addItem('独立业务项目');await click('[data-business-icon="0"]');await page.waitFor('Boolean(document.querySelector("[data-icon-choice=truck]"))');await click('[data-icon-choice=truck]');
  await shot('business-390');await saveModule();
  assert.equal((await home()).home.modules.business.items[0].icon,'truck');record('真实H5主营业务新增/图标选择/保存回读');

  stage='categories-UI';
  await openModule('categories');await addItem('独立图文品类');await fill('[data-bind="items.0.description"]','品类图片说明');await files('[data-file-album^="item-"]');await shot('categories-390');await saveModule();
  let value=await home();const categoryMedia=value.home.modules.categories.items[0].mediaIds[0];assert.ok(categoryMedia);assert.equal(value.home.modules.categories.items[0].title,'独立图文品类');assert.ok(value.assets.some(row=>row.id===categoryMedia));record('真实H5生产品类新增/图片选择压缩上传/保存回读');

  stage='factory-UI';
  await openModule('factory');await fill('[data-bind=title]','独立工厂标题');await fill('[data-bind=description]','隔离本地的工厂图片验收');await click('[data-switch=enabled]');await files('[data-file-album=module-root]');await shot('factory-390');await saveModule();
  value=await home();assert.equal(value.home.modules.factory.enabled,true);assert.equal(value.home.modules.factory.mediaIds.length,1);record('真实H5工厂标题/简介/开关/图片上传及保存回读');

  stage='cooperation-UI';
  await openModule('cooperation');await click('[data-switch=enabled]');await addItem('合作条目');await fill('[data-bind="items.0.description"]','独立验收合作说明：先确认样式，再安排生产。');await shot('cooperation-390');await saveModule();
  value=await home();assert.equal(value.home.modules.cooperation.items[0].description,'独立验收合作说明：先确认样式，再安排生产。');assert.equal(value.home.modules.hero.enabled,false);record('真实H5合作条目和开关保存、跨模块写入保留门面隐藏');

  stage='conflict-UI';
  await openModule('business');await fill('[data-bind="items.0.title"]','手机保留草稿');
  value=await home();await ok('/api/mobile/home/business',put({expectedDataVersion:value.dataVersion,module:{enabled:true,items:[{...value.home.modules.business.items[0],title:'并发写入最新业务'}]}},cookieA));
  await click('[data-action=save-module]');await page.waitFor('Boolean(document.querySelector(".conflict-panel"))');
  assert.equal(await page.evaluate(()=>document.querySelector('[data-bind="items.0.title"]').value),'手机保留草稿');
  assert.equal((await home()).home.modules.business.items[0].title,'并发写入最新业务');await shot('conflict-draft-390');
  const before=puts.filter(p=>p==='/api/mobile/home/business').length;
  await click('[data-action=resolve-conflict]');await page.waitFor('Boolean(document.querySelector(".latest-copy"))');
  assert.ok((await page.evaluate('document.querySelector(".latest-copy").textContent')).includes('并发写入最新业务'));await shot('conflict-review-390');
  await click('[data-dialog-secondary]');assert.equal(puts.filter(p=>p==='/api/mobile/home/business').length,before);assert.equal((await home()).home.modules.business.items[0].title,'并发写入最新业务');
  await click('[data-action=resolve-conflict]');await page.waitFor('Boolean(document.querySelector(".latest-copy"))');await click('[data-dialog-submit]');await page.waitFor('document.querySelectorAll("[data-module]").length===6');
  assert.equal((await home()).home.modules.business.items[0].title,'手机保留草稿');record('真实409保留草稿/不自动覆盖、展示最新内容、继续编辑不写入、明确确认后保存');

  stage='product-edit-delete-UI';
  await click('[data-nav=products]');await page.waitFor('Boolean(document.querySelector(".product-card"))');await click('[data-product-edit="'+product.id+'"]');await page.waitFor('Boolean(document.querySelector("#product-form"))');
  await fill('[data-bind=name]','独立编辑后款式');await fill('[data-bind=description]','独立编辑后简介');await click('[data-queue-first]');await click('[data-action=save-product]');await page.waitFor('Boolean(document.querySelector(".product-card")) && document.querySelector(".product-card").textContent.includes("独立编辑后款式")');
  const edited=(await ok('/api/mobile/products/'+product.id,{cookie:cookieA})).data.product;
  assert.equal(edited.name,'独立编辑后款式');assert.equal(edited.mediaIds[0],ma2.id);assert.equal((await home()).home.modules.featured.items[0].mediaIds[0],ma2.id);record('真实H5款式编辑/指定首图、重新查询及主打联动');
  await click('[data-product-delete]');await page.waitFor('Boolean(document.querySelector("[role=dialog]"))');await shot('delete-confirm-390');await click('[data-dialog-secondary]');await ok('/api/mobile/products/'+product.id,{cookie:cookieA});
  await click('[data-product-delete]');await click('[data-dialog-submit]');await page.waitFor('!document.querySelector("[role=dialog]") && !document.querySelector(".product-card")');
  assert.equal((await send('/api/mobile/products/'+product.id,{cookie:cookieA})).status,404);assert.equal((await home()).home.modules.featured.items.length,0);await ok('/api/mobile/media/'+ma2.id,{cookie:cookieA});record('真实H5删除取消/确认、软删、主打移除及历史媒体保留');

  stage='PWA-offline';
  await page.waitFor('Boolean(navigator.serviceWorker?.controller)',15000);
  const cached=await page.evaluate('caches.keys().then(async keys=>(await Promise.all(keys.map(k=>caches.open(k).then(c=>c.keys())))).flat().map(r=>new URL(r.url).pathname))');
  assert.ok(cached.includes('/m/app.js'));assert.ok(!cached.some(p=>p.startsWith('/api/')));assert.equal((await page.call('Page.getAppManifest')).errors.length,0);
  await page.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await page.navigate(service.url+'/m/');await page.waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector("#offline-bar").hidden');
  assert.ok(!(await page.evaluate('document.body.innerText')).includes('独立编辑后款式'));
  const offlineAPI=await page.evaluate('fetch("/api/mobile/home",{cache:"no-store"}).then(r=>({status:r.status})).catch(()=>({networkFailed:true}))');assert.equal(offlineAPI.networkFailed,true);
  await shot('offline-public-shell-390');
  await page.call('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await page.navigate(service.url+'/m/');await page.waitFor('Boolean(document.querySelector("[data-action=new-product]"))');
  assert.equal(await page.evaluate('Object.keys(localStorage).length'),0);assert.equal(await page.evaluate('Object.keys(sessionStorage).length'),0);record('实际断网重载PWA公共壳、私有API失败不回缓存、无私有Storage、联网会话恢复',{cachedPublicFiles:cached.length});

  stage='DB-inspection';
  const inspector=new DatabaseSync(filename);let dbSummary;
  try{
    const raw=inspector.prepare('SELECT * FROM catalog_products WHERE merchant_id=? AND id=?').get(a.id,product.id);assert.ok(raw.deleted_at);assert.equal(raw.name,'独立编辑后款式');
    const profile=JSON.parse(inspector.prepare('SELECT contents FROM company_details WHERE merchant_id=?').get(a.id).contents);
    assert.equal(profile.home.modules.business.items[0].title,'手机保留草稿');assert.equal(profile.home.modules.hero.enabled,false);assert.equal(profile.home.modules.factory.mediaIds.length,1);
    assert.equal(inspector.prepare('SELECT COUNT(*) AS n FROM mobile_featured_links WHERE merchant_id=?').get(a.id).n,0);
    const credential=inspector.prepare('SELECT * FROM merchant_mobile_credentials WHERE merchant_id=?').get(a.id);assert.match(credential.password_verifier,/^scrypt\$/);assert.ok(!JSON.stringify(credential).includes(logins[0].password));
    const sessions=inspector.prepare('SELECT * FROM merchant_mobile_sessions WHERE merchant_id=?').all(a.id);assert.ok(!JSON.stringify(sessions).includes(cookieA.split('=')[1]));
    assert.equal(inspector.prepare('SELECT name FROM catalog_products WHERE merchant_id=? AND id=?').get(b.id,foreign.id).name,'乙私有款式');
    dbSummary={softDeletedProduct:true,storedHeroEnabled:profile.home.modules.hero.enabled,businessTitle:profile.home.modules.business.items[0].title,categoryMediaCount:profile.home.modules.categories.items[0].mediaIds.length,factoryMediaCount:profile.home.modules.factory.mediaIds.length,cooperationItems:profile.home.modules.cooperation.items.length,linksAfterDelete:0,passwordVerifierOnly:true,tokenDigestOnly:true,foreignProductUnchanged:true};
  }finally{inspector.close();}
  record('直接读取实际SQLite核对全部模块、软删、主打关系、凭据摘要及另一租户不变',dbSummary);
  assert.equal(blocked.length,0);assert.equal(page.exceptions.length,0,page.exceptions.join('\n'));
  await browser.close();browser=null;

  stage='state-time-boundaries';
  await ok('/api/admin/merchants/'+a.id,{method:'PATCH',body:{enabled:false},cookie:adminCookie});assert.equal((await send('/api/mobile/auth/session',{cookie:cookieA})).status,401);
  await ok('/api/admin/merchants/'+a.id,{method:'PATCH',body:{enabled:true},cookie:adminCookie});assert.equal((await send('/api/mobile/auth/session',{cookie:cookieA})).status,401);
  await ok('/api/mobile/auth/session',{cookie:cookieB});
  cookieA=(await ok('/api/mobile/auth/login',post(logins[0]))).cookie;
  const expiresAt=new Date(clock+1000).toISOString();await ok('/api/admin/merchants/'+a.id+'/config',{method:'PATCH',body:{expireAt:expiresAt},cookie:adminCookie});
  clock+=2000;
  adminCookie=(await ok('/api/admin/auth/login',post(admin))).cookie;
  await ok('/api/admin/merchants/'+a.id+'/config',{method:'PATCH',body:{expireAt:null},cookie:adminCookie});assert.equal((await send('/api/mobile/auth/session',{cookie:cookieA})).status,401);
  await ok('/api/mobile/auth/session',{cookie:cookieB});record('停用/启用与未访问到期后续期均不复活旧Token、其他商家不受影响');
  const timed=await ok('/api/mobile/auth/login',post(logins[0]));const end=Date.parse(timed.data.expiresAt);
  clock=end-1;await ok('/api/mobile/auth/session',{cookie:timed.cookie});clock=end;assert.equal((await send('/api/mobile/auth/session',{cookie:timed.cookie})).status,401);record('独立HTTP时钟实测30天前一毫秒与绝对到期边界');
  const report={passed:true,createdAt:new Date().toISOString(),method:'independent fresh hidden Chromium + own port0 loopback HTTP + own SQLite; offline-network preload; zero production/user-browser',groups:checks.length,checks,screenshots:shots,blocked,consoleErrors,browserExceptions:[],actualDB:dbSummary,fixtureMerchantNames:merchants.map(x=>x.name),unverified:['真机相机授权/照片格式','iOS/微信内浏览器及实际PWA安装','生产PG与部署']};
  await writeFile(join(output,'independent-test-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:true,groups:checks.length,screenshots:shots.length,run},null,2));
}catch(error){
  await writeFile(join(output,'independent-test-results.json'),JSON.stringify({passed:false,stage,checks,screenshots:shots,blocked,consoleErrors,error:error.stack},null,2));throw error;
}finally{
  if(browser)await browser.close();await service.close();
  for(const file of [filename,join(run,'admin.sqlite')])for(const suffix of ['','-wal','-shm','-journal'])await rm(file+suffix,{force:true});
}
