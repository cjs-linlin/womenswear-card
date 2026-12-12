// Frontend developer check: fresh hidden headless profile, loopback only, synthetic preview data.
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';

const root = process.cwd();
const output = resolve(root, 'tests/evidence/mobile-merchant-h5');
const icons = resolve(root, 'src/mobile-web/icons');
await mkdir(icons, { recursive: true });
const browser = await launchHeadlessBrowser({ width:390,height:844 });
const results = [];
try {
  const page = await browser.newPage();
  const shirt = await readFile(resolve(root,'src/admin-web/assets/lucide/shirt.svg'),'utf8');
  const paths = shirt.match(/<path[\s\S]*?\/>/g).join('');
  for (const size of [192,512]) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 192 192"><rect width="192" height="192" fill="#F5F6F8"/><g transform="translate(48 48) scale(4)" fill="none" stroke="#18181B" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
    await page.setViewport(size,size);
    await page.navigate('data:text/html,'+encodeURIComponent(`<html><body style="margin:0"><img width="${size}" height="${size}" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></body></html>`));
    await page.waitFor('document.images[0].complete && document.images[0].naturalWidth > 0');
    await page.screenshot(resolve(icons,`icon-${size}.png`));
  }
  results.push('192/512 PNG rendered from the existing Lucide shirt SVG');
  await page.setViewport(390,844);
  await page.navigate('http://127.0.0.1:18985/m/');
  await page.waitFor('Boolean(document.querySelector("#login-form"))');
  const compression = await page.evaluate(async () => {
    const {compressImage} = await import('/m/upload-queue.js');
    const canvas=document.createElement('canvas');canvas.width=2400;canvas.height=3200;
    const context=canvas.getContext('2d');context.fillStyle='#a0b0a8';context.fillRect(0,0,2400,3200);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    const file=new File([blob],'sample.png',{type:'image/png'});
    const compressed=await compressImage(file);const decoded=await createImageBitmap(compressed);
    const actual={bytes:compressed.size,type:compressed.type,width:decoded.width,height:decoded.height};decoded.close();
    const bitmap=globalThis.createImageBitmap;globalThis.createImageBitmap=undefined;
    try{const fallback=await compressImage(file);actual.safariFallback=fallback.size>0&&fallback.size<=300*1024;}finally{globalThis.createImageBitmap=bitmap;}
    try{await compressImage(new File([blob],'sample.heic',{type:'image/heic'}));actual.heicRejected=false;}catch(error){actual.heicRejected=/HEIC/.test(error.message);}
    return actual;
  });
  assert.ok(compression.bytes<=300*1024);assert.equal(compression.type,'image/jpeg');assert.equal(compression.width,1200);assert.equal(compression.height,1600);assert.equal(compression.safariFallback,true);assert.equal(compression.heicRejected,true);
  results.push({compression});
  await page.screenshot(resolve(output,'frontend-login-390.png'));
  await page.evaluate(() => {
    document.querySelector('[name=phone]').value='13800138000';
    document.querySelector('[name=password]').value='LocalMerchant@2026!';
    document.querySelector('#login-form').requestSubmit();
  });
  await page.waitFor('document.querySelectorAll(".product-card").length >= 2');
  for (const width of [320,390,430]) {
    await page.setViewport(width,844);
    const bounds = await page.evaluate(() => ({viewport:innerWidth,width:document.documentElement.scrollWidth,mainButtons:[...document.querySelectorAll('.btn-primary')].filter(e=>e.getBoundingClientRect().height).length,buttonHeights:[...document.querySelectorAll('.btn,.segmented button,.nav-item')].map(e=>Math.round(e.getBoundingClientRect().height))}));
    assert.ok(bounds.width<=bounds.viewport,JSON.stringify(bounds));assert.equal(bounds.mainButtons,1);assert.ok(bounds.buttonHeights.every(height=>height>=44),JSON.stringify(bounds));
    await page.screenshot(resolve(output,`frontend-products-${width}.png`));
  }
  results.push('320/390/430 product list: no horizontal overflow, one primary action, controls >=44px');
  await page.setViewport(390,844);
  await page.evaluate(()=>document.querySelector('[data-action=new-product]').click());
  await page.waitFor('Boolean(document.querySelector("#product-form"))');
  await page.evaluate(()=>document.querySelector('[data-action=save-product]').click());
  assert.ok(await page.evaluate(()=>document.querySelector('.form-error')?.textContent.includes('款式名称')));
  assert.ok(await page.evaluate(()=>document.querySelector('#product-form').noValidate));
  assert.ok(await page.evaluate(()=>Boolean(document.querySelector('[data-file-album=product][multiple][accept="image/*"]'))));
  assert.ok(await page.evaluate(()=>Boolean(document.querySelector('[data-file-camera=product][capture=environment]'))));
  await page.evaluate(()=>document.querySelector('[data-action=product-category]').click());
  await page.waitFor('Boolean(document.querySelector("[role=dialog]"))');
  const dialogBounds=await page.evaluate(()=>{const b=document.querySelector('[role=dialog]').getBoundingClientRect();return{middle:(b.top+b.bottom)/2,viewport:innerHeight,width:b.width};});
  assert.ok(Math.abs(dialogBounds.middle-dialogBounds.viewport/2)<2);
  await page.screenshot(resolve(output,'frontend-category-dialog-390.png'));
  await page.evaluate(()=>document.querySelector('[data-dialog-close]').click());
  await page.screenshot(resolve(output,'frontend-product-editor-390.png'));
  results.push('new product album/camera inputs and centered custom category dialog');
  await page.evaluate(()=>document.querySelector('[data-action=close-editor]').click());
  await page.waitFor('Boolean(document.querySelector("[data-nav=home]"))');
  await page.evaluate(()=>document.querySelector('[data-nav=home]').click());
  await page.waitFor('document.querySelectorAll("[data-module]").length === 6');
  await page.screenshot(resolve(output,'frontend-home-390.png'));
  await page.evaluate(()=>document.querySelector('[data-module=hero]').click());
  await page.waitFor('Boolean(document.querySelector("#module-form"))');
  await page.screenshot(resolve(output,'frontend-hero-390.png'));
  await page.evaluate(()=>document.querySelector('[data-action=close-editor]').click());
  await page.waitFor('Boolean(document.querySelector("[data-nav=contact]"))');
  await page.evaluate(()=>document.querySelector('[data-nav=contact]').click());
  await page.waitFor('Boolean(document.querySelector("#contact-form [data-bind=phone]"))');
  await page.screenshot(resolve(output,'frontend-contact-390.png'));
  results.push('six home module entries, hero editor, contact editor rendered');
  await page.waitFor('Boolean(navigator.serviceWorker.controller)');
  const pwa=await page.evaluate(async()=>{
    const cache=await caches.open('card-mobile-public-shell-v3');
    const paths=(await cache.keys()).map(request=>new URL(request.url).pathname);
    const responses=await Promise.all(paths.map(async path=>({path,status:(await fetch(path,{cache:'no-store'})).status})));
    await fetch('/api/mobile/contact',{credentials:'same-origin',cache:'no-store'});
    const products=await(await fetch('/api/mobile/products',{credentials:'same-origin',cache:'no-store'})).json();
    if(products.items[0]?.mediaIds[0])await fetch('/api/mobile/media/'+products.items[0].mediaIds[0],{credentials:'same-origin',cache:'no-store'});
    return{responses,privateCached:(await cache.keys()).some(request=>new URL(request.url).pathname.startsWith('/api/')),allCaches:await caches.keys()};
  });
  assert.ok(pwa.responses.length>=40);assert.ok(pwa.responses.every(item=>item.status===200),JSON.stringify(pwa));assert.equal(pwa.privateCached,false);
  for(const path of ['/admin/ui-kit/ui-kit.css','/admin/ui-kit/components.css','/admin/ui-kit/loaders.css','/admin/ui-kit/assets/fonts/Inter-latin-1.woff2'])assert.ok(pwa.responses.some(item=>item.path===path));
  results.push({pwa});
  await page.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await page.navigate('http://127.0.0.1:18985/m/');
  await page.waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector("#offline-bar").hidden');
  assert.ok(await page.evaluate(()=>document.querySelector('.form-error')?.textContent.includes('离线')));
  await page.screenshot(resolve(output,'frontend-offline-390.png'));
  await page.call('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  results.push('offline shell reload displays login/offline state and no private data');
  assert.deepEqual(page.exceptions,[]);
  await writeFile(resolve(output,'frontend-check-results.json'),JSON.stringify({passed:true,results,exceptions:page.exceptions},null,2)+'\n');
  process.stdout.write(JSON.stringify({passed:true,results})+'\n');
} finally { await browser.close(); }
