import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,readFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {startLocalMerchantServer} from '../../src/server/local-server.mjs';
import {adminTestOptions} from '../support/admin-fixture.mjs';
import {launchHeadlessBrowser} from '../evidence/plain-card-20261128/visual-headless-helper.mjs';
import {spawnSync} from 'node:child_process';
import {writeFile} from 'node:fs/promises';

test('phase1 real assets, font bytes, custom dialog, crop geometry and bounded image upload', {timeout:90000}, async()=>{
  const directory=await mkdtemp(join(tmpdir(),'card-v2-foundation-'));
  const output=resolve('tests/evidence/v2-phase1-20261211');await mkdir(output,{recursive:true});
  let service,browser;
  try{
    service=await startLocalMerchantServer({...adminTestOptions('v2-assets'),authMode:'development',filename:join(directory,'isolated.sqlite'),port:0});
    const url=service.url+'/admin/assets/fonts/cormorant-garamond.ttf';
    const response=await fetch(url);assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'font/ttf');
    const original=await readFile('src/admin-web/assets/fonts/cormorant-garamond.ttf');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),original,'font served as exact binary');
    for(const path of ['/admin/.private/test','/admin/assets/fonts/missing.ttf','/admin/../../.env.production.example']){const denied=await fetch(service.url+path);assert.notEqual(denied.status,200);}
    browser=await launchHeadlessBrowser({width:1440,height:960});const page=await browser.newPage();await page.navigate(service.url+'/admin/');
    await page.waitFor("document.querySelector('#admin-account') && !document.querySelector('#login-fields').hidden");
    const qr=await readFile('tests/fixtures/v2/qr-source.png');
    const result=await page.evaluate(`(async()=>{
      const {compressImage,prepareVideo}=await import('/admin/media-upload.js');
      const {fixedCrop,openImageCrop}=await import('/admin/image-crop.js');
      const {businessIcons}=await import('/admin/icon-catalog.js');
      const {openDialog,closeDialog}=await import('/admin/ui-dialog.js');
      await document.fonts.load('600 24px "Cormorant Garamond"');
      const fontLoaded=[...document.fonts].some(font=>font.family==='Cormorant Garamond'&&font.status==='loaded');
      const icons=await Promise.all(businessIcons.map(async icon=>{const r=await fetch(icon.src);return r.ok&&(await r.text()).includes('stroke-width="1.5"');}));
      const c=document.createElement('canvas');c.width=2400;c.height=3200;const ctx=c.getContext('2d');
      ctx.fillStyle='#bbbbbb';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='#333333';ctx.fillRect(200,400,600,1200);
      const source=new File([await new Promise(r=>c.toBlob(r,'image/png'))],'large.png',{type:'image/png'});
      const out=await compressImage(source);const bitmap=await createImageBitmap(out);const dimensions=[bitmap.width,bitmap.height];bitmap.close();
      c.width=240;c.height=320;const smallSource=new File([await new Promise(r=>c.toBlob(r,'image/png'))],'small.png',{type:'image/png'});
      const small=await compressImage(smallSource);const sm=await createImageBitmap(small);const smallDimensions=[sm.width,sm.height];sm.close();
      const cropping=openImageCrop(smallSource,{ratio:'16:9'});
      for(let n=0;n<100&&!document.querySelector('.crop-confirm');n++)await new Promise(r=>setTimeout(r,10));
      document.querySelector('.crop-confirm').click();const cropped=await cropping;const cropBitmap=await createImageBitmap(cropped);const croppedDimensions=[cropBitmap.width,cropBitmap.height];cropBitmap.close();
      const qrFile=new File([Uint8Array.from(atob('${qr.toString('base64')}'),c=>c.charCodeAt(0))],'qr.png',{type:'image/png'});
      const qrCompressed=await compressImage(qrFile);const qrJpeg=btoa(String.fromCharCode(...new Uint8Array(await qrCompressed.arrayBuffer())));
      let invalid=false,aborted=false,video=false;
      try{await compressImage(new File(['bad'],'bad.png',{type:'image/png'}));}catch{invalid=true;}
      const control=new AbortController();control.abort();try{await compressImage(source,{signal:control.signal});}catch(e){aborted=e.name==='AbortError';}
      try{prepareVideo(new File([new Uint8Array(16*1024*1024+1)],'large.mp4',{type:'video/mp4'}));}catch{video=true;}
      const opener=document.querySelector('#admin-account');opener.focus();const dialog=document.querySelector('#create-merchant-dialog');openDialog(dialog);await new Promise(r=>requestAnimationFrame(r));
      const focused=dialog.contains(document.activeElement);const scrollLocked=document.documentElement.style.overflow==='hidden';
      dialog.setAttribute('aria-busy','true');dialog.dispatchEvent(new PointerEvent('pointerdown',{clientX:0,clientY:0}));dialog.dispatchEvent(new MouseEvent('click',{clientX:0,clientY:0}));const busyRetained=dialog.open;const cancelEvent=new Event('cancel',{cancelable:true});dialog.dispatchEvent(cancelEvent);const busyEscBlocked=cancelEvent.defaultPrevented;
      dialog.setAttribute('aria-busy','false');closeDialog(dialog);await new Promise(r=>setTimeout(r,20));const restored=document.activeElement===opener;
      const switchWidth=getComputedStyle(document.querySelector('[role="switch"]')).width;
      return {fontLoaded,icons:icons.every(Boolean),iconCount:icons.length,size:out.size,dimensions,smallDimensions,croppedDimensions,busyRetained,busyEscBlocked,switchWidth,invalid,aborted,video,focused,scrollLocked,restored,qrJpeg,cropPortrait:fixedCrop(2400,1800,'3:4'),cropLandscape:fixedCrop(1800,2400,'16:9'),background:getComputedStyle(document.documentElement).backgroundColor};
    })()`);
    assert.equal(result.fontLoaded,true);assert.equal(result.icons,true);assert.equal(result.iconCount,20);
    assert.ok(result.size>0&&result.size<=300*1024);assert.deepEqual(result.dimensions,[1200,1600]);assert.deepEqual(result.smallDimensions,[240,320]);
    assert.deepEqual(result.croppedDimensions,[240,135]);assert.equal(result.busyRetained,true);assert.equal(result.busyEscBlocked,true);assert.equal(result.switchWidth,'32px');
    for(const key of ['invalid','aborted','video','focused','scrollLocked','restored'])assert.equal(result[key],true,key);
    assert.equal(result.cropPortrait.width/result.cropPortrait.height,.75);assert.equal(result.cropLandscape.width/result.cropLandscape.height,16/9);
    assert.equal(result.background,'rgb(245, 246, 248)');
    const qrOutput=join(output,'qr-compressed.jpg');await writeFile(qrOutput,Buffer.from(result.qrJpeg,'base64'));delete result.qrJpeg;
    const decode=spawnSync('python',['-c','import cv2,sys,numpy as np;image=cv2.imdecode(np.fromfile(sys.argv[1],dtype=np.uint8),cv2.IMREAD_COLOR);print(cv2.QRCodeDetector().detectAndDecode(image)[0])',qrOutput],{encoding:'utf8',windowsHide:true});
    assert.equal(decode.status,0,decode.stderr);assert.equal(decode.stdout.trim(),'V2-ISOLATED-CONTACT-QR');result.qrDecoded=true;
    await page.screenshot(join(output,'web-login-1440.png'));
    await page.evaluate("import('/admin/ui-dialog.js').then(m=>m.openDialog(document.querySelector('#create-merchant-dialog')))");
    await page.screenshot(join(output,'web-modal-1440.png'));await page.setViewport(980,760);await page.screenshot(join(output,'web-modal-980.png'));
    assert.deepEqual(page.exceptions,[]);
    await import('node:fs/promises').then(fs=>fs.writeFile(join(output,'foundation-results.json'),JSON.stringify({passed:true,...result,fontSha256:createHash('sha256').update(original).digest('hex'),method:'fresh loopback SQLite and temporary headless browser; no production or user UI'},null,2)));
  }finally{
    await browser?.close();await service?.close();
    const path=resolve(directory);assert.ok(path.startsWith(resolve(tmpdir())+sep)&&path.includes('card-v2-foundation-'));await rm(path,{recursive:true,force:true,maxRetries:8,retryDelay:150});
  }
});
