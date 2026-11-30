import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, FIXTURE_ADMIN_USERNAME, FIXTURE_ADMIN_PASSWORD } from '../support/admin-fixture.mjs';
import { launchHeadlessBrowser } from '../evidence/plain-card-20261128/visual-headless-helper.mjs';

test('Web administrator uploads, replaces, clears and saves platform contact with session recovery', { timeout: 90000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'platform-contact-web-'));
  const output = fileURLToPath(new URL('../evidence/platform-contact-20261130/', import.meta.url));
  await mkdir(output, { recursive: true });
  let service, browser, page;
  const checks = [], screenshots = [];
  const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); checks.push(name); };
  async function click(selector) {
    await page.waitFor(`!!document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`);
    const p=await page.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    await page.call('Input.dispatchMouseEvent', { type:'mousePressed', button:'left', clickCount:1, ...p });
    await page.call('Input.dispatchMouseEvent', { type:'mouseReleased', button:'left', clickCount:1, ...p });
  }
  async function fill(selector,value) { await page.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));})()`); }
  const visible = "document.querySelector('#platform-contact-dialog').open && !document.querySelector('#platform-contact-fields').disabled";
  async function capture(name,width) { await page.setViewport(width,900);await page.screenshot(join(output,name));screenshots.push(name); }
  try {
    service=await startLocalMerchantServer({...adminTestOptions('platform-browser-'+randomUUID()),filename:join(directory,'test.sqlite'),port:0,authMode:'development',platformContactDefaults:{},sendNotification:async()=>{throw Error('External send forbidden');}});
    browser=await launchHeadlessBrowser({width:1440,height:900});page=await browser.newPage();await page.navigate(service.url+'/admin/');
    await page.waitFor("!document.querySelector('#login-fields').hidden");
    check('contact navigation hidden before login',await page.evaluate(()=>document.querySelector('#admin-nav').hidden),true);
    await fill('#admin-account',FIXTURE_ADMIN_USERNAME);await fill('#admin-password',FIXTURE_ADMIN_PASSWORD);await click('#login-submit');
    await page.waitFor("!document.querySelector('#admin-nav').hidden && !document.querySelector('#logout').disabled");
    await click('#open-platform-contact');await page.waitFor(visible);
    check('empty QR is hidden',await page.evaluate(()=>document.querySelector('#platform-qr-preview').hidden),true);
    await fill('#platform-contact-note','添加微信获取开通码');await fill('#platform-contact-wechat','sample_admin');await fill('#platform-contact-phone','13800000000');
    const uploadFixture = () => page.evaluate(async()=>{
      // A generated fixture image, deliberately labelled; not a real WeChat QR.
      const canvas=document.createElement('canvas');canvas.width=240;canvas.height=240;const c=canvas.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,240,240);c.fillStyle='#222';
      for(let y=0;y<16;y++)for(let x=0;x<16;x++)if((x*7+y*11)%5<2)c.fillRect(24+x*12,12+y*12,9,9);
      c.fillStyle='#fff';c.fillRect(0,207,240,33);c.fillStyle='#333';c.font='14px sans-serif';c.textAlign='center';c.fillText('合成图片 · 不可扫码',120,229);
      const file=new File([await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))],'synthetic-qr.png',{type:'image/png'});
      const data=new DataTransfer();data.items.add(file);const input=document.querySelector('#platform-contact-qr');input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    });
    await uploadFixture();
    await page.waitFor("!document.querySelector('#platform-contact-save').disabled && !document.querySelector('#platform-qr-preview').hidden && document.querySelector('#platform-qr-image').naturalWidth>0");
    check('upload remains private until saved',await page.evaluate(async()=>!(await(await fetch('/api/public/platform-contact')).json()).qrUrl),true);
    await capture('admin-contact-filled-1440.png',1440);
    await capture('admin-contact-filled-390.png',390);
    check('drawer fits narrow viewport',await page.evaluate(()=>document.querySelector('#platform-contact-dialog').getBoundingClientRect().width<=innerWidth),true);
    await click('#platform-contact-save');await page.waitFor("!document.querySelector('#platform-contact-dialog').open");
    const saved=await page.evaluate(async()=>await(await fetch('/api/public/platform-contact')).json());
    check('public contact saved',saved.wechatId,'sample_admin');assert.ok(saved.qrUrl);
    await click('#open-platform-contact');await page.waitFor(visible);await page.waitFor("document.querySelector('#platform-qr-image').naturalWidth>0");
    check('persisted preview',await page.evaluate(()=>document.querySelector('#platform-contact-phone').value),'13800000000');
    await uploadFixture();
    await page.waitFor("!document.querySelector('#platform-contact-save').disabled && document.querySelector('#platform-qr-image').naturalWidth>0");
    await click('#platform-contact-save');await page.waitFor("!document.querySelector('#platform-contact-dialog').open");
    const replacement=await page.evaluate(async()=>await(await fetch('/api/public/platform-contact')).json());
    assert.notEqual(replacement.qrUrl,saved.qrUrl);
    check('replaced public QR revoked',await page.evaluate(`(async()=> (await fetch(${JSON.stringify(saved.qrUrl)})).status)()`),404);
    await click('#open-platform-contact');await page.waitFor(visible);
    await click('#platform-qr-clear');await click('#platform-contact-save');await page.waitFor("!document.querySelector('#platform-contact-dialog').open");
    check('cleared public QR revoked',await page.evaluate(`(async()=> (await fetch(${JSON.stringify(replacement.qrUrl)})).status)()`),404);
    await click('#open-platform-contact');await page.waitFor(visible);await fill('#platform-contact-wechat','');await fill('#platform-contact-phone','');await fill('#platform-contact-note','');
    await click('#platform-contact-save');await page.waitFor("!document.querySelector('#platform-contact-dialog').open");
    check('saved empty config',await page.evaluate(async()=>await(await fetch('/api/public/platform-contact')).json()),{wechatId:'',phone:'',note:'',qrUrl:''});
    await click('#open-platform-contact');await page.waitFor(visible);
    await page.evaluate(async()=>{await fetch('/api/admin/auth/logout',{method:'POST'});});
    await click('#platform-contact-save');await page.waitFor("!document.querySelector('#login-view').hidden && !document.querySelector('#platform-contact-dialog').open");
    check('private form cleared after session loss',await page.evaluate(()=>document.querySelector('#platform-contact-wechat').value),'');
    check('no browser exceptions',page.exceptions,[]);
  } finally {
    await browser?.close();await service?.close();await rm(directory,{recursive:true,force:true});
    await writeFile(join(output,'admin-browser-results.json'),JSON.stringify({checks,screenshots,exceptions:page?.exceptions||[],method:'Real served Web UI, temporary SQLite and fresh headless browser; no existing service or WeChat'},null,2)+'\n');
  }
});
