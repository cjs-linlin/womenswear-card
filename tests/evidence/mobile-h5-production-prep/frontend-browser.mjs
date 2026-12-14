// Isolated fixture HTTP + fresh hidden Chromium; no existing services, real DB or browser.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,join,extname} from 'node:path';
import {launchHeadlessBrowser} from '../plain-card-20261128/visual-headless-helper.mjs';
import {garmentPng} from '../mobile-merchant-h5/fixture-image.mjs';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const out=join(root,'tests/evidence/mobile-h5-production-prep/frontend-visual');await mkdir(out,{recursive:true});
const products=Array.from({length:105},(_,i)=>({id:'product-'+i,name:['棉质衬衫','简约外套','日常连衣裙','直筒长裤'][i%4]+(i<4?'':' '+i),description:'用于隔离验收的款式简介。\n支持多图查看。',categoryId:i%2?'coat':'shirt',mediaIds:['image-'+i,'image-second'],archived:false}));
const home={home:{moduleOrder:['hero','business','categories','featured','factory','cooperation'],modules:{
hero:{enabled:false,name:'官方示例展厅',englishName:'SHOWROOM',slogan:'让好款式被看见',description:'这是一段保存后的商家简介。',mediaIds:['image-hero']},
business:{enabled:true,title:'主营业务',items:[{title:'来图定制',icon:'scissors'},{title:'现货批发',icon:'shirt'},{title:'加工生产',icon:'factory'}]},
categories:{enabled:true,title:'生产品类',items:Array.from({length:4},(_,i)=>({id:'cat-'+i,title:['衬衫','外套','连衣裙','长裤'][i],description:'简约日常',mediaIds:['image-'+i]}))},
featured:{enabled:true,title:'主打款式',items:products.slice(0,3).map(p=>({id:p.id,title:p.name,description:p.description,mediaIds:p.mediaIds.slice(0,1)}))},
factory:{enabled:true,title:'工厂实力',description:'自有工厂，稳定交付。',mediaIds:['image-factory']},
cooperation:{enabled:true,title:'合作须知',items:[{title:'起订要求',description:'按需求洽谈'},{title:'交付时间',description:'双方确认后安排'}]}
}},assets:[],dataVersion:'test-v1'};
let delayHome=false, writes=[], requests=[];
const image=garmentPng({variant:1});
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://local'); requests.push({path:url.pathname,search:url.search,method:req.method});
 const json=value=>{res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
 if(req.method!=='GET'){writes.push(req.url);res.writeHead(405);return res.end();}
 if(url.pathname.startsWith('/api/mobile/')){
  if(url.pathname==='/api/mobile/auth/session')return json({merchant:{id:'fixture',name:'隔离验收商家'}});
  if(url.pathname==='/api/mobile/products'){const page=Number(url.searchParams.get('page')||1),limit=Number(url.searchParams.get('limit')||20);return json({items:products.slice((page-1)*limit,page*limit),total:products.length});}
  if(url.pathname==='/api/mobile/categories')return json({items:[{id:'shirt',name:'衬衫'},{id:'coat',name:'外套'}]});
  if(url.pathname==='/api/mobile/home'){if(delayHome)await new Promise(r=>setTimeout(r,350));return json(home);}
  if(url.pathname==='/api/mobile/contact')return json({name:'示例联系人',phone:'13800000000',wechatId:'showroom-demo',address:'示例城市示例路 18 号',qrMediaId:''});
  if(url.pathname.startsWith('/api/mobile/media/')){res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store'});return res.end(image);}
 }
 const relative=url.pathname==='/admin/media-policy.js'?'src/miniprogram/lib/media-policy.js':url.pathname.startsWith('/m/')?'src/mobile-web/'+(url.pathname.slice(3)||'index.html'):url.pathname.startsWith('/admin/')?'src/admin-web/'+url.pathname.slice(7):'';
 if(!relative||relative.includes('..')){res.writeHead(404);return res.end();}
 const data=await readFile(resolve(root,relative)); const types={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json','.woff2':'font/woff2'};
 res.writeHead(200,{'Content-Type':types[extname(relative)]||'application/octet-stream'});res.end(data);
}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const browser=await launchHeadlessBrowser({width:390,height:844});const page=await browser.newPage(); const checks=[], layouts=[], screenshots=[];
const click=selector=>page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const shot=async name=>{await page.screenshot(join(out,name+'.png'));screenshots.push(name);};
async function layout(label){const result=await page.evaluate(()=>{const root=document.querySelector('.visitor-preview'),scroll=document.querySelector('.vp-scroll');return {width:innerWidth,doc:document.documentElement.scrollWidth,preview:root?.scrollWidth,scroll:scroll?.scrollWidth,client:scroll?.clientWidth,vertical:[...document.querySelectorAll('.visitor-preview *')].filter(e=>['auto','scroll'].includes(getComputedStyle(e).overflowY)&&e.scrollHeight>e.clientHeight+1).map(e=>e.className),capsule:[...document.querySelectorAll('.header-actions button')].map(e=>e.getBoundingClientRect().height)};});assert.ok(result.doc<=result.width+1,JSON.stringify(result));assert.ok(!result.scroll||result.scroll<=result.client+1,JSON.stringify(result));if(result.preview)assert.ok(result.vertical.length<=1,JSON.stringify(result));if(result.capsule.length)assert.equal(result.capsule[0],result.capsule[1]);layouts.push({label,...result});}
try{
 await page.navigate(base+'/m/');await page.waitFor('document.querySelector(".product-card")');
 for(const width of [320,390,430]){
  await page.setViewport(width,844);await layout('header-'+width);
  await click('[data-action=visitor-preview]');await page.waitFor('document.querySelectorAll(".vp-product").length===105');await layout('products-'+width);await shot('products-'+width);
  await click('[data-vp-category=coat]');assert.equal(await page.evaluate('document.querySelectorAll(".vp-product").length'),52);
  await click('[data-vp-product]');await page.waitFor('document.querySelector(".vp-detail")');assert.equal(await page.evaluate('document.querySelectorAll(".vp-detail .vp-slide").length'),2);await layout('detail-'+width);await shot('detail-'+width);
  await click('[data-vp-slide="1"]');await page.waitFor('document.querySelector(".vp-gallery").scrollLeft>0');await click('[data-vp-back]');await click('[data-vp-close]');assert.equal(await page.evaluate('document.querySelector("#app").inert'),false);
  for(const tab of ['home','contact']){
   await click('[data-nav='+tab+']');await page.waitFor(tab==='home'?'document.querySelector("[data-module=hero]")':'document.querySelector("[data-bind=phone]")');
   await click('[data-action=visitor-preview]');await page.waitFor(tab==='home'?'document.querySelectorAll("[data-vp-module]").length===6':'document.querySelector(".vp-contact-card")');await layout(tab+'-'+width);await shot(tab+'-'+width);
   if(tab==='home'){await page.evaluate('document.querySelector(".vp-scroll").scrollTop=900');await shot('home-modules-'+width);}
   if(tab==='contact')await click('[data-vp-passive]');
   await click('[data-vp-close]');
  }
  await click('[data-nav=products]');await page.waitFor('document.querySelector(".product-card")');
 }
 checks.push('320/390/430：三预览、105项跨页、分类52项、双图详情/轮播/返回/关闭、单纵滚无横溢出、等高胶囊');
 await click('[data-nav=home]');await page.waitFor('document.querySelector("[data-module=hero]")');await click('[data-module=hero]');assert.equal(await page.evaluate('Boolean(document.querySelector("[data-switch=enabled]"))'),false);assert.ok(await page.evaluate('document.querySelector(".hero-lock-row").textContent.includes("常显")'));await shot('hero-locked');await click('[data-action=close-editor]');
 await page.waitFor('document.querySelector("[data-module=hero]")');home.home.modules.business.enabled=false;home.home.moduleOrder=['cooperation','hero','categories','featured','factory','business'];await click('[data-action=visitor-preview]');await page.waitFor('document.querySelectorAll("[data-vp-module]").length===5');assert.equal(await page.evaluate('document.querySelector("[data-vp-module]").dataset.vpModule'),'cooperation');await click('[data-vp-close]');checks.push('历史hero false锁常显，重新预览读最新保存内容、显隐与顺序');
 delayHome=true;await click('[data-action=visitor-preview]');await click('[data-vp-close]');await new Promise(r=>setTimeout(r,500));assert.equal(await page.evaluate('Boolean(document.querySelector(".visitor-preview"))'),false);checks.push('关闭后迟到请求不重开预览');
 await page.waitFor('Boolean(navigator.serviceWorker.controller)');const cached=await page.evaluate('caches.keys().then(async keys=>(await Promise.all(keys.map(k=>caches.open(k).then(c=>c.keys())))).flat().map(x=>new URL(x.url).pathname))');assert.ok(cached.includes('/m/visitor-preview.js'));assert.ok(cached.includes('/m/visitor-preview.css'));assert.ok(!cached.some(x=>x.startsWith('/api/')));checks.push('PWA新依赖缓存且无私有/API缓存');
 assert.equal(writes.length,0);assert.equal(page.exceptions.length,0,page.exceptions.join('\n'));checks.push('预览与验证全程零写请求、零JS异常');
 await writeFile(join(out,'results.json'),JSON.stringify({passed:true,method:'isolated fixture HTTP + new hidden profile; read-only UI test, not production/real device',checks,layouts,screenshots,writes,exceptions:page.exceptions,requests},null,2));console.log(JSON.stringify({passed:true,checks,screenshots:screenshots.length},null,2));
}catch(error){await shot('failure');await writeFile(join(out,'results.json'),JSON.stringify({passed:false,error:error.stack,checks,layouts,writes,exceptions:page.exceptions},null,2));throw error;}
finally{await browser.close();await new Promise(r=>server.close(r));}
