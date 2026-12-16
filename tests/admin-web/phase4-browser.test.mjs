import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm, copyFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { createStore } from '../../src/server/storage/create-store.mjs';
import { launchHeadlessBrowser } from '../evidence/plain-card-20261128/visual-headless-helper.mjs';
import { FIXTURE_ADMIN_USERNAME, FIXTURE_ADMIN_PASSWORD, adminTestOptions } from '../support/admin-fixture.mjs';

test('P4 browser account → three tabs → six modules/media → batch lost-response retry → owner read/preview/assets/layout', { timeout: 150000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'card-phase4-ui-')); const output = fileURLToPath(new URL('../evidence/v2-phase4-blockers/browser/', import.meta.url)); await mkdir(output, { recursive: true });
  let store, browser, page, realMessages = 0;
  const service = await startLocalMerchantServer({ ...adminTestOptions('phase4-ui'), filename: join(directory, 'business.sqlite'), port: 0, storageEnvironment: {},
    storeFactory: async options => (store = await createStore(options)), wechatConfiguration: { appId: 'wx1234567890abcdef', appSecret: 'a'.repeat(32) }, wechatFetch: async () => Response.json({ openid: 'synthetic-phase4-owner' }),
    sendNotification: async () => ({ delivered: true }), wecomFetch: async () => { realMessages++; throw new Error('No real notifications'); } });
  t.after(async () => { await browser?.close(); await service.close(); const absolute = resolve(directory); assert.ok(absolute.startsWith(resolve(tmpdir())) && absolute.includes('card-phase4-ui-')); await rm(absolute, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  browser = await launchHeadlessBrowser({ width: 1440, height: 960 }); page = await browser.newPage(); await page.navigate(service.url + '/admin/');
  const checks = [];
  const fill = async (selector, value) => page.evaluate(`(() => { const node=document.querySelector(${JSON.stringify(selector)}); node.value=${JSON.stringify(value)}; node.dispatchEvent(new Event('input',{bubbles:true})); node.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  const click = async selector => {
    await page.call('Page.bringToFront');
    await page.waitFor(`!!document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`);
    const point = await page.evaluate(`(() => { const node=document.querySelector(${JSON.stringify(selector)}); node.scrollIntoView({block:'nearest'}); const r=node.getBoundingClientRect(); if(!r.width||!r.height)throw Error('hidden control ${selector}'); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point }); await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
  };
  const chooseFiles = async (selector, files) => { const { root } = await page.call('DOM.getDocument'); const { nodeId } = await page.call('DOM.querySelector', { nodeId: root.nodeId, selector }); await page.call('DOM.setFileInputFiles', { nodeId, files }); };
  const screenshot = async name => { await page.call('Page.bringToFront'); await page.waitFor("document.visibilityState==='visible' && document.getAnimations().every(animation=>animation.playState!=='running')"); await page.screenshot(join(output, name + '.png')); };
  const module = async id => click(`#builder-module-tabs button:nth-child(${['hero','business','categories','featured','factory','cooperation'].indexOf(id) + 1})`);
  await page.waitFor("!document.querySelector('#login-fields').hidden"); await fill('#admin-account', FIXTURE_ADMIN_USERNAME); await fill('#admin-password', FIXTURE_ADMIN_PASSWORD); await click('#login-submit');
  await page.waitFor("!document.querySelector('#admin-view').hidden && !document.querySelector('#create-merchant').disabled"); await screenshot('01-empty-1440');
  await click('#create-merchant'); await fill('#merchant-name', '阶段4界面验收'); await click('#confirm-create'); await page.waitFor("!document.querySelector('#create-merchant-dialog').open && document.querySelector('#merchant-rows tr')");
  const merchant = (await store.listMerchants()).find(row => row.name === '阶段4界面验收'); assert.ok(merchant); checks.push('real UI account creation');
  await click(`[data-action="config"]`); await page.waitFor("!document.querySelector('#config-save').disabled && !document.querySelector('#config-fields').hidden");
  await fill('#config-internal-note', 'PRIVATE_PHASE4_NOTE'); assert.equal(await page.evaluate("document.querySelector('#config-media-limit').value"), '500');
  await screenshot('06-scene-1440'); await click('#config-tab-1'); await fill('#config-nav-brand-title', '合成客户顶部抬头'); await fill('#config-home-business-title', '核心服务'); await fill('#config-home-business-english', 'WHAT WE MAKE'); assert.equal(await page.evaluate("document.querySelector('#config-home-hero-visible').disabled && document.querySelector('#config-home-hero-visible').checked"), true); for (const width of [1280, 1440]) {
    await page.setViewport(width, 960);
    const edges = await page.evaluate(`(() => { const box=document.querySelector('.config-scroll').getBoundingClientRect();return [...document.querySelectorAll('#config-home-modules input,#config-nav-brand-title')].every(node=>{const r=node.getBoundingClientRect();return r.left>=box.left&&r.right<=box.right-12}); })()`);
    assert.equal(edges,true,'configuration controls keep a right gutter'); await screenshot('06-modules-'+width);
  }
  assert.ok(await page.evaluate("document.querySelectorAll('#config-dialog select').length>0"));
  await click('#config-tab-2'); await fill('#config-group-0-name', '精选'); await click('#config-group-0-enabled'); await screenshot('06-rules-1440'); await click('#config-save'); await page.waitFor("!document.querySelector('#config-dialog').open");
  checks.push('three tabs persisted, default 500 MiB, hero locked, private note');
  await click('[data-action="build"]'); await page.waitFor("!document.querySelector('#content-builder').hidden && !document.querySelector('#builder-save').disabled && document.querySelector('#builder-form input')");
  assert.equal(await page.evaluate("document.querySelector('#admin-view').inert"), true);
  const exitInfo = await page.evaluate(`(() => {
    const button = document.querySelector('#builder-exit');
    const title = document.querySelector('#builder-title');
    const svg = button?.querySelector('svg');
    const path = svg?.querySelector('path');
    if (!button || !title) return null;
    const s = getComputedStyle(button);
    const b = button.getBoundingClientRect();
    const t = title.getBoundingClientRect();
    return {
      tag: button.tagName,
      text: button.textContent.trim(),
      ariaLabel: button.getAttribute('aria-label') || '',
      className: button.className,
      rect: { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height },
      titleRect: { left: t.left, right: t.right, top: t.top, bottom: t.bottom, width: t.width, height: t.height },
      style: {
        color: s.color, backgroundColor: s.backgroundColor, boxShadow: s.boxShadow,
        fontSize: s.fontSize, fontWeight: s.fontWeight, cursor: s.cursor,
        borderTopWidth: s.borderTopWidth, borderRightWidth: s.borderRightWidth,
        borderBottomWidth: s.borderBottomWidth, borderLeftWidth: s.borderLeftWidth,
        borderTopStyle: s.borderTopStyle, borderTopColor: s.borderTopColor,
        transitionProperty: s.transitionProperty, transitionDuration: s.transitionDuration,
        transitionTimingFunction: s.transitionTimingFunction
      },
      svg: svg ? {
        width: svg.getAttribute('width'), height: svg.getAttribute('height'),
        viewBox: svg.getAttribute('viewBox'), fill: svg.getAttribute('fill'),
        stroke: svg.getAttribute('stroke'), strokeWidth: svg.getAttribute('stroke-width'),
        strokeLinecap: svg.getAttribute('stroke-linecap'), strokeLinejoin: svg.getAttribute('stroke-linejoin'),
        path: path?.getAttribute('d') || '',
        computedStroke: getComputedStyle(svg).stroke,
        rect: (() => { const r = svg.getBoundingClientRect(); return { width: r.width, height: r.height }; })()
      } : null,
    };
  })()`);
  assert.ok(exitInfo, 'builder-exit button exists');
  assert.equal(exitInfo.tag, 'BUTTON');
  assert.ok(exitInfo.text.includes('返回账号管理'), 'exit button label text');
  assert.equal(exitInfo.ariaLabel, '返回账号管理');
  assert.ok(!exitInfo.className.split(/\s+/).includes('button') && !exitInfo.className.split(/\s+/).includes('subtle'), 'exit button has no legacy button shell classes');
  assert.equal(exitInfo.style.backgroundColor, 'rgba(0, 0, 0, 0)');
  assert.ok(['Top', 'Right', 'Bottom', 'Left'].every(side => exitInfo.style['border' + side + 'Width'] === '0px'), 'exit button has no border box');
  assert.equal(exitInfo.style.boxShadow, 'none');
  assert.equal(exitInfo.style.color, 'rgb(156, 163, 175)');
  assert.equal(exitInfo.style.fontSize, '12px');
  assert.equal(exitInfo.style.cursor, 'pointer');
  assert.ok(exitInfo.style.transitionProperty.includes('color') && exitInfo.style.transitionDuration !== '0s' && exitInfo.style.transitionDuration !== '0ms', 'exit button color transition');
  assert.ok(exitInfo.rect.bottom <= exitInfo.titleRect.top + 0.5, 'exit button sits above title');
  assert.ok(exitInfo.rect.top < exitInfo.titleRect.top);
  assert.ok(exitInfo.titleRect.top - exitInfo.rect.bottom >= 0 && exitInfo.titleRect.top - exitInfo.rect.bottom <= 6, 'exit button is directly above title');
  assert.ok(Math.abs(exitInfo.rect.left - exitInfo.titleRect.left) <= 1, 'exit button left-aligns with title');
  assert.ok(exitInfo.svg, 'exit button has inline chevron svg');
  assert.equal(exitInfo.svg.viewBox, '0 0 24 24');
  assert.equal(exitInfo.svg.width, '14');
  assert.equal(exitInfo.svg.height, '14');
  assert.equal(exitInfo.svg.fill, 'none');
  assert.equal(exitInfo.svg.stroke, 'currentColor');
  assert.equal(exitInfo.svg.strokeWidth, '1.5');
  assert.equal(exitInfo.svg.strokeLinecap, 'round');
  assert.equal(exitInfo.svg.strokeLinejoin, 'round');
  assert.equal(exitInfo.svg.path, 'm15 18-6-6 6-6');
  assert.equal(exitInfo.svg.computedStroke, exitInfo.style.color);
  assert.ok(Math.abs(exitInfo.svg.rect.width - 14) <= 1 && Math.abs(exitInfo.svg.rect.height - 14) <= 1, 'chevron renders at 14px');
  const exitHoverPoint = { x: exitInfo.rect.left + exitInfo.rect.width / 2, y: exitInfo.rect.top + exitInfo.rect.height / 2 };
  await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: exitHoverPoint.x, y: exitHoverPoint.y });
  await page.waitFor("getComputedStyle(document.querySelector('#builder-exit')).color === 'rgb(75, 85, 99)'", 3000);
  const exitHover = await page.evaluate("(() => { const s=getComputedStyle(document.querySelector('#builder-exit')); return { color: s.color, backgroundColor: s.backgroundColor, boxShadow: s.boxShadow, borderTopWidth: s.borderTopWidth }; })()");
  assert.equal(exitHover.color, 'rgb(75, 85, 99)', 'hover darkens exit button');
  assert.equal(exitHover.backgroundColor, 'rgba(0, 0, 0, 0)', 'hover keeps transparent background');
  assert.equal(exitHover.boxShadow, 'none');
  assert.equal(exitHover.borderTopWidth, '0px');
  await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 300 });
  checks.push('content-builder back button is minimal text above title with inline chevron and hover darken');
  await fill('#builder-form input[aria-label="中文品牌名"]', '晨间合成品牌'); await fill('#builder-form input[aria-label="英文品牌名"]', 'CLIENT BRAND'); assert.equal(await page.evaluate("document.querySelector('.phone-brand').textContent"), '— 合成客户顶部抬头 —'); await fill('#builder-form input[aria-label="一句话定位"]', '本地隔离验收');
  const assertHomeLayout = async name => {
    for(const width of [1280,1366,1440]) {
      await page.setViewport(width,960);
      const edges=await page.evaluate(`(() => {const save=document.querySelector('#builder-save').getBoundingClientRect(),preview=document.querySelector('.builder-preview').getBoundingClientRect(),form=document.querySelector('#builder-form').getBoundingClientRect(),tabs=document.querySelector('.builder-module-tabs').getBoundingClientRect();const rows=[...document.querySelectorAll('.builder-item')];return {save:save.right<=innerWidth&&save.left>=0,preview:preview.right<=innerWidth&&preview.left>=0,root:document.documentElement.scrollWidth<=innerWidth,items:rows.every(row=>[...row.querySelectorAll('input:not([type=file]),button')].every(node=>{const r=node.getBoundingClientRect(),box=row.getBoundingClientRect();return r.left>=box.left&&r.right<=box.right})),top:!rows.length||rows[0].getBoundingClientRect().top>=Math.max(form.top,tabs.bottom)};})()`);
      assert.deepEqual(edges,{save:true,preview:true,root:true,items:true,top:true},name+' '+width); await screenshot(name+'-'+width);
    }
  };
  assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.builder-upload input')).display"),'none');
  await page.evaluate("document.querySelector('.builder-upload input').addEventListener('click',event=>{window.uploadLabelClicked=true;event.preventDefault()},{once:true})"); await click('.builder-upload'); assert.equal(await page.evaluate('window.uploadLabelClicked'),true);
  await page.evaluate(`document.querySelector('#builder-form input[aria-label="英文品牌名"]').focus()`);
  const focus = await page.evaluate("(() => {const s=getComputedStyle(document.activeElement);return [s.outlineStyle,s.borderTopWidth,s.borderTopColor,s.boxShadow]})()");
  assert.deepEqual(focus,['none','1px','rgb(24, 24, 27)','none']);
  await assertHomeLayout('09-home'); checks.push('1280/1366/1440 save and phone boundaries, clickable upload and single focus border');
  const photo = fileURLToPath(new URL('../fixtures/v2/jpeg-72x72.jpg', import.meta.url));
  const addImage = async (selector, ratio = '3:4') => { await chooseFiles(selector, [photo]); await page.waitFor("!!document.querySelector('.crop-confirm')"); assert.equal(await page.evaluate("document.querySelector('.crop-ratio').textContent"), ratio); await click('.crop-confirm'); await page.waitFor("!document.querySelector('.crop-dialog') && document.querySelector('#content-builder').getAttribute('aria-busy')==='false'"); };
  await addImage('#builder-form input[type="file"]');
  await module('business'); await click('#builder-form > button'); await fill('#builder-form input[aria-label="名称"]', '设计'); await click('.icon-choice'); await click('.business-icon-grid button:nth-child(2)'); await click('.icon-picker-dialog .primary');
  await page.waitFor("document.activeElement?.classList.contains('icon-choice')"); checks.push('icon selection restores focus within isolated editor');
  for (const id of ['categories','featured']) { await module(id); await click('#builder-form > button'); await fill('#builder-form input[aria-label="名称"]', id === 'categories' ? '上装' : '精选款'); await addImage('#builder-form input[type="file"]'); if(id==='categories')await assertHomeLayout('09-categories'); }
  await module('factory'); await click('#builder-form [role="switch"]'); await addImage('#builder-form input[type="file"]', '16:9'); await fill('#builder-form input[aria-label="实力标题"]', '合成工厂');
  await module('cooperation'); await click('#builder-form [role="switch"]'); await click('#builder-form > button'); await fill('#builder-form input[aria-label="标签名称"]', '合作方式'); await fill('#builder-form textarea', '本地示例');
  await click('#builder-save'); await page.waitFor("document.querySelector('#content-builder').getAttribute('aria-busy')==='false' && document.querySelector('#builder-status').hidden");
  const home = await store.getHome(merchant.id); assert.equal(home.home.modules.hero.name, '晨间合成品牌'); assert.equal(home.home.modules.business.items[0].icon, 'scissors'); assert.equal(home.home.modules.factory.enabled, true); checks.push('six modules and both crop ratios persisted'); await screenshot('09-home-1440');
  await click('#builder-preview'); await page.waitFor("!!document.querySelector('.preview-code-dialog')"); const previewUrl = await page.evaluate("document.querySelector('.preview-code-dialog a').href"); await screenshot('09-preview-code');
  const decode = spawnSync('python', ['-c', 'import cv2,sys,numpy as np;im=cv2.imdecode(np.fromfile(sys.argv[1],dtype=np.uint8),cv2.IMREAD_COLOR);print(cv2.QRCodeDetector().detectAndDecode(im)[0])', join(output, '09-preview-code.png')], { encoding: 'utf8', windowsHide: true }); assert.equal(decode.status, 0, decode.stderr); assert.equal(decode.stdout.trim(), previewUrl); checks.push('actual QR decodes to readonly preview');
  await click('.preview-code-dialog .primary'); const previewPage = await browser.newPage(); await previewPage.navigate(previewUrl); await previewPage.waitFor("!document.querySelector('#preview-content').hidden"); assert.ok(await previewPage.evaluate("document.querySelector('#preview-content').textContent.includes('晨间合成品牌')")); await previewPage.close();
  await click('[data-builder-mode="batch"]');
  const first = join(directory, 'first.jpg'), second = join(directory, 'second.jpg'); await copyFile(photo, first); await copyFile(photo, second); await chooseFiles('#batch-files', [first, second]);
  for (let i = 0; i < 2; i++) { await page.waitFor("!!document.querySelector('.crop-confirm')"); await page.evaluate(`document.querySelector('.crop-dialog').dataset.cropTest='${i}'`); await click('.crop-confirm'); await page.waitFor(`!document.querySelector('[data-crop-test="${i}"]')`); }
  await page.waitFor("document.querySelectorAll('[data-batch-id]').length===2 && !document.querySelector('#batch-files').disabled");
  await fill('[data-batch-id]:nth-child(1) input[aria-label="款式名称"]', '晨间款一'); await fill('[data-batch-id]:nth-child(2) input[aria-label="款式名称"]', '晨间款二'); await fill('[data-batch-id]:nth-child(1) input[aria-label^="标签"]', '运营录入');
  await page.evaluate(`(() => {const original=window.fetch;let once=true;window.fetch=async(...args)=>{const response=await original(...args);let body;try{body=JSON.parse(args[1]?.body)}catch{}if(once&&body?.resource==='product'&&body.payload.product.name==='晨间款二'&&response.ok){once=false;await response.clone().arrayBuffer();throw new TypeError('simulated response loss')}return response;};})()`);
  await click('#builder-save'); await page.waitFor("document.querySelectorAll('.batch-row-result').length===2 && [...document.querySelectorAll('.batch-row-result')].some(n=>n.textContent.includes('无法连接'))");
  assert.equal((await store.listProducts(merchant.id, {})).total, 2); await click('[data-batch-id]:nth-child(2) td:last-child button'); await page.waitFor("[...document.querySelectorAll('.batch-row-result')].every(n=>n.textContent==='已完成')"); assert.equal((await store.listProducts(merchant.id, {})).total, 2); checks.push('partial failure replay does not duplicate product'); await screenshot('10-batch-1440');
  await page.navigate(service.url + '/admin/'); await page.waitFor("!document.querySelector('#admin-view').hidden && !document.querySelector('#refresh-merchants').disabled"); await click('[data-action="build"]'); await page.waitFor("document.querySelector('#content-builder').getAttribute('aria-busy')==='false'"); await click('[data-builder-mode="batch"]'); await page.waitFor("document.querySelectorAll('[data-batch-id]').length===2"); assert.equal(await page.evaluate("[...document.querySelectorAll('.batch-row-result')].every(n=>n.textContent==='已完成')"), true); checks.push('refresh restores durable batch receipts');
  const invite = await store.issueInvite(merchant.id, { appId: 'wx1234567890abcdef' }); const ownerSession = await store.createWechatSession('wx1234567890abcdef', 'synthetic-phase4-owner', 3600000); await store.redeemWechatInvite('wx1234567890abcdef', ownerSession.token, invite.code);
  for (const suffix of ['company/home','company/ui-config','catalog/products']) { const response=await fetch(`${service.url}/api/merchants/${merchant.id}/${suffix}`,{headers:{Authorization:'Bearer '+ownerSession.token}});assert.equal(response.status,200);const text=await response.text();assert.ok(!text.includes('PRIVATE_PHASE4_NOTE')); }
  checks.push('mini owner APIs read saved data without internal note');
  for (const [width,height] of [[1440,960],[980,760]]) { await page.setViewport(width,height); await screenshot(`10-batch-${width}`); const layout=await page.evaluate("({root:document.documentElement.scrollHeight,viewport:innerHeight,horizontal:document.documentElement.scrollWidth>innerWidth,table:document.querySelector('.batch-table-scroll').scrollWidth>document.querySelector('.batch-table-scroll').clientWidth})"); assert.ok(layout.root<=layout.viewport+1);assert.equal(layout.horizontal,false); }
  await click('#builder-exit');
  await click('[data-action="config"]'); await page.waitFor("!document.querySelector('#config-save').disabled"); await click('#config-tab-1');
  assert.equal(await page.evaluate("document.querySelector('#config-nav-brand-title').value"),'合成客户顶部抬头');
  await fill('#config-nav-brand-title',''); await click('#config-save'); await page.waitFor("!document.querySelector('#config-dialog').open");
  await click('[data-action="build"]'); await page.waitFor("!document.querySelector('#builder-save').disabled");
  assert.equal(await page.evaluate("document.querySelector('.phone-brand').textContent"),'— CLIENT BRAND —');
  await fill('#builder-form input[aria-label="英文品牌名"]',''); assert.equal(await page.evaluate("document.querySelector('.phone-brand').textContent"),'— 晨间合成品牌 —');
  await click('#builder-save'); await page.waitFor("document.querySelector('#content-builder').getAttribute('aria-busy')==='false' && document.querySelector('#builder-status').hidden");
  checks.push('custom header persisted, clear follows English then Chinese live');
  await click('#builder-exit'); assert.equal(await page.evaluate("document.querySelector('#admin-view').inert"), false); await page.setViewport(1440,960); await screenshot('01-list-1440');
  await click('#refresh-merchants'); await page.waitFor("!document.querySelector('#refresh-merchants').disabled && document.querySelector('#merchant-rows').rows.length === 1");
  assert.equal(await page.evaluate("document.querySelector('[data-action=unbind]') === null && document.querySelector('[data-action=invite]') === null"), true);
  const unbindResponse = await page.evaluate("fetch('/api/admin/merchants/' + document.querySelector('#merchant-rows tr').dataset.merchantId + '/unbind', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(response => response.status)");
  assert.equal(unbindResponse, 200);
  const revoked = await fetch(service.url + '/api/auth/session', { headers: { Authorization: 'Bearer ' + ownerSession.token } }); assert.equal(revoked.status, 401); await revoked.arrayBuffer(); checks.push('legacy unbind UI entry hidden; backend unbind still revokes owner session');
  await click('#toggle-operations'); await page.waitFor("!document.querySelector('#operations-data').hidden && !document.querySelector('#refresh-operations').disabled"); await screenshot('02-operations-1440'); await click('[data-view="operations-history"]');
  const firstAudit = await page.evaluate("document.querySelector('#operations-audit-rows').innerText"); await click('#audit-next'); await page.waitFor("document.querySelector('#audit-page-status').textContent.includes('第 2') && !document.querySelector('#audit-prev').disabled");
  assert.notEqual(await page.evaluate("document.querySelector('#operations-audit-rows').innerText"), firstAudit); assert.ok(page.requests.some(request => request.path === '/api/admin/audit')); checks.push('real cursor audit next page through UI'); await screenshot('07-audit-1440');
  assert.equal(realMessages,0); assert.deepEqual(page.exceptions,[]);
  await writeFile(join(output,'results.json'),JSON.stringify({passed:true,checks,realMessages,method:'fresh temporary SQLite and fresh headless profile; real DOM controls and local APIs',screenshots:['01-empty-1440','06-scene-1440','06-modules-1440','06-rules-1440','09-home-1440','09-preview-code','10-batch-1440','10-batch-980','01-list-1440','02-operations-1440','07-audit-1440']},null,2));
});
