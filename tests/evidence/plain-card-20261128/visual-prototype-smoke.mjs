// Standalone derived HTML prototype only. Not product/native acceptance.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { launchHeadlessBrowser } from './visual-headless-helper.mjs';

const root = 'D:/AI-Workspace/Projects/服装平台';
const filename = root + '/design/名片工具-交互原型.html';
const output = root + '/tests/evidence/plain-card-20261128';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const before = sha256(await readFile(filename));
const allowedImages = Object.fromEntries(await Promise.all(['media-image.png', 'media-video.png'].map(async name => [sha256(await readFile(root + '/src/miniprogram/assets/' + name)), name])));
const captures = [], checks = [], requests = [];
let browser, page, assets, state, completed = false;
function check(name, value, expected = true) { assert.deepEqual(value, expected, name); checks.push({ name, passed: true }); }
async function click(selector) {
  const point = await page.evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) throw new Error('Missing prototype control'); element.scrollIntoView({block:'nearest',inline:'nearest'}); const box = element.getBoundingClientRect(); if (!box.width || !box.height) throw new Error('Hidden prototype control'); return {x:box.x+box.width/2,y:box.y+box.height/2}; })()`);
  await page.call('Input.dispatchMouseEvent', { type:'mousePressed', button:'left', clickCount:1, ...point });
  await page.call('Input.dispatchMouseEvent', { type:'mouseReleased', button:'left', clickCount:1, ...point });
}
async function capture(name, width) {
  await page.waitFor('Array.from(document.images).filter(image => image.getBoundingClientRect().width > 0).every(image => image.complete)');
  const observation = await page.evaluate(() => {
    const visible = element => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0; };
    return { title:document.title, text:document.body.innerText, documentWidth:document.documentElement.scrollWidth, viewportWidth:innerWidth,
      overflow:document.documentElement.scrollWidth > innerWidth,
      phone: (() => { const box=document.querySelector('#phone').getBoundingClientRect(); return {width:box.width,height:box.height}; })(),
      navigation:[...document.querySelectorAll('#footer nav button')].filter(visible).map(element=>element.innerText),
      fonts:[...new Set([...document.querySelectorAll('h1,h2,h3,button,input,textarea,strong,p,span')].filter(visible).map(element=>getComputedStyle(element).fontFamily))],
      images:[...document.images].filter(visible).map(element=>({scheme:new URL(element.src).protocol,type:element.src.match(/^data:([^;,]+)/)?.[1] || null,loaded:element.naturalWidth > 0,naturalWidth:element.naturalWidth,naturalHeight:element.naturalHeight,width:element.getBoundingClientRect().width,height:element.getBoundingClientRect().height})),
      clippedText:[...document.querySelectorAll('h1,h2,h3,button,p,strong,span')].filter(visible).filter(element=>element.clientWidth > 0 && element.scrollWidth > element.clientWidth+2).map(element=>({text:element.innerText,class:element.className,scrollWidth:element.scrollWidth,clientWidth:element.clientWidth,overflow:getComputedStyle(element).overflow,textOverflow:getComputedStyle(element).textOverflow})),
    };
  });
  check(name + '-' + width + '整页无横向溢出',observation.overflow,false);
  check(name + '-' + width + '可见图片加载完成',observation.images.every(image=>image.loaded));
  check(name + '-' + width + '图片仅本地内嵌',observation.images.every(image=>image.scheme === 'data:'));
  check(name + '-' + width + '系统无衬线字族',observation.fonts.every(font=>font.includes('system-ui') && font.includes('sans-serif')));
  const screenshot=`visual-prototype-${name}-${width}.png`;
  await page.screenshot(output + '/' + screenshot); captures.push({scene:name,width,height:width===1440?900:844,screenshot,...observation});
}
try {
  browser = await launchHeadlessBrowser({width:390,height:844}); page = await browser.newPage();
  await page.call('Network.setBlockedURLs',{urls:['http://*','https://*']});
  page.socket.addEventListener('message',event=>{const message=JSON.parse(String(event.data));if(message.method==='Network.requestWillBeSent'){const url=new URL(message.params.request.url);if(!['data:','file:'].includes(url.protocol))requests.push({scheme:url.protocol,hostname:url.hostname,pathname:url.pathname});}});
  await page.navigate(pathToFileURL(filename).href);
  await page.waitFor("typeof S !== 'undefined' && document.querySelector('#footer nav')");
  check('原型标题已统一',await page.evaluate('document.title'),'名片工具 · 交互原型');
  state = await page.evaluate(() => ({companyName:S.company.name,groups:S.company.services.map(item=>item.name),categories:[...new Set(S.products.map(item=>item.category))],templates:(S.templates||[]).map(item=>item.name),questions:S.questions.map(item=>({label:item.label,options:item.options||[]})),storageKey:STORAGE,guide:document.querySelector('.guide-nav').innerText}));
  const embedded = await page.evaluate('Object.entries(window.__ASSETS__)');
  assets = embedded.map(([key,uri])=>{const bytes=Buffer.from(uri.slice(uri.indexOf(',')+1),'base64');const digest=sha256(bytes);return {key,bytes:bytes.length,sha256:digest,matchingCurrentAsset:allowedImages[digest]||null};});
  check('16个嵌入样图',assets.length,16);
  check('嵌入样图字节匹配当前中性素材',assets.every(item=>item.matchingCurrentAsset));
  for(const width of [390,430]){
    await page.setViewport(width,844); await page.evaluate("goMain('enterprise')");
    check(width+'四栏目',await page.evaluate("[...document.querySelectorAll('#footer nav button')].map(element=>element.innerText)"),['介绍','展示','联系','名片']);
    await capture('intro',width);
    await click('#footer button[aria-label="展示"]'); await page.waitFor("currentPage === 'products'"); await capture('showcase',width);
    await click('#footer button[aria-label="联系"]'); await page.waitFor("currentPage === 'contact'"); await capture('contact',width);
    await page.evaluate('questionnairePreview()'); await page.waitFor("!document.querySelector('#overlay').hidden"); await capture('questionnaire',width); await page.evaluate('closeSheet()');
    await click('#footer button[aria-label="名片"]'); await page.waitFor("currentPage === 'templates'"); await capture('templates',width);
  }
  await page.setViewport(1440,900); await page.evaluate("goMain('admin')");
  await page.waitFor("!document.querySelector('#admin-screen').hidden"); await capture('admin',1440);
  check('原型页脚与脚本无异常',page.exceptions,[]);
  check('没有远端页面请求',requests,[]);
  check('核验前后原型字节不变',sha256(await readFile(filename)),before);
  completed=true;
  console.log({checks:checks.length,screenshots:captures.length,embeddedAssets:assets.length,sourceSha256:before,scriptExceptions:page.exceptions.length,remoteRequests:requests.length});
} finally {
  let cleaned=false;await browser?.close();cleaned=true;
  await writeFile(output+'/visual-prototype-results.json',JSON.stringify({timestamp:new Date().toISOString(),method:'Derived standalone HTML file only; new temporary-profile headless Chromium; all HTTP/HTTPS page URLs blocked; prototype is not real product/native WeChat',sourceSha256:before,completed,checks,captures,state,assets,runtimeExceptions:page?.exceptions||[],remoteRequests:requests,temporaryBrowserClosedAndRemoved:cleaned},null,2));
}
