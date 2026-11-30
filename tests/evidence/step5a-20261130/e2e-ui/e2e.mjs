// Independent Step 5A. Current Web DOM + real isolated HTTP/SQLite + actual Mini Page/Component handlers.
// wx.login and jscode2session identity exchange are simulated. This is NOT WeChat/native acceptance.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startLocalMerchantServer } from '../../../../src/server/local-server.mjs';
import { launchHeadlessBrowser } from '../../plain-card-20261128/visual-headless-helper.mjs';
import { mountPage, mountComponent, event, until } from '../../../miniprogram/scene-harness.mjs';

const project = fileURLToPath(new URL('../../../../', import.meta.url));
const output = fileURLToPath(new URL('./', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'step5a-e2e-'));
const filename = join(directory, 'synthetic.sqlite');
const adminToken = randomBytes(32).toString('base64url');
const sourceHashes = {};
async function inventory(dir) { for (const entry of await readdir(dir, { withFileTypes: true })) {
  const path = join(dir, entry.name); if (entry.isDirectory()) await inventory(path);
  else sourceHashes[relative(project, path).replaceAll('\\', '/')] = createHash('sha256').update(await readFile(path)).digest('hex');
} }
await inventory(join(project, 'src'));
const checks = [], observations = [], httpLog = [], captures = [], states = {}, pages = [];
let service, browser, web, inspector, currentIdentity = '', loginCount = 0, providerCalls = 0, notificationCalls = 0;
let completed = false, failure;
const check = (name, actual, expected = true) => { assert.deepEqual(actual, expected, name); checks.push({ name, status: 'passed', actual }); console.log('PASS ' + name); };
const observe = (name, expected, actual, status) => { observations.push({ name, expected, actual, status }); console.log('OBS ' + name + ': ' + JSON.stringify(actual)); };
const safe = value => JSON.parse(JSON.stringify(value, (key, item) => /sessionToken|activeSessionToken|visitorToken|^token$|bearer|appSecret|webhook/i.test(key) ? undefined : item));
function snap(name, pagePath, page, components = {}) { states[name] = safe({ pagePath, root: page.data, components }); }
const storage = new Map();
async function http(path, { method = 'GET', token, body, status = 200, kind = 'api' } = {}) {
  assert.ok(path.startsWith('/api/'), 'API path is local');
  const response = await fetch(service.url + path, { method, headers: {
    ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
  }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = response.status === 204 ? null : await response.json();
  httpLog.push({ kind, path, method, status: response.status, error: data?.error?.code });
  assert.equal(response.status, status, method + ' ' + path + ': ' + JSON.stringify(data?.error));
  return data;
}
const admin = (path, options = {}) => http(path, { token: adminToken, ...options });
const owner = (account, path, options = {}) => http('/api/merchants/' + account.id + path, { token: account.page.sessionToken, ...options });
async function settle() { await web.evaluate('Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{})))'); }
async function click(selector) {
  await settle();
  const point = await web.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e || e.disabled) throw new Error('Unavailable '+${JSON.stringify(selector)}); e.scrollIntoView({block:'nearest'}); const b=e.getBoundingClientRect(); if (!b.width || !b.height) throw new Error('Hidden control'); return {x:b.x+b.width/2,y:b.y+b.height/2}; })()`);
  await web.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await web.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
}
async function fill(selector, value) {
  await web.evaluate(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); e.focus(); e.value=${JSON.stringify(value)}; e.dispatchEvent(new Event('input',{bubbles:true})); })()`);
}
async function select(selector, value) {
  await web.evaluate(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); e.value=${JSON.stringify(value)}; e.dispatchEvent(new Event('change',{bubbles:true})); })()`);
}
const idle = () => web.waitFor("!document.querySelector('#refresh-merchants').disabled");
async function capture(name, width = 1440, height = 900) {
  await web.setViewport(width, height); await settle();
  const metrics = await web.evaluate(() => ({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth,
    dialog: [...document.querySelectorAll('dialog[open]')].map(e => { const b=e.getBoundingClientRect(); return {id:e.id,left:b.left,right:b.right,top:b.top,bottom:b.bottom,clientWidth:e.clientWidth,scrollWidth:e.scrollWidth}; }),
    table: (()=>{const e=document.querySelector('#merchant-table-wrapper');return {clientWidth:e.clientWidth,scrollWidth:e.scrollWidth};})(),
    buttons: [...document.querySelectorAll('dialog[open] button')].map(e=>{const b=e.getBoundingClientRect();return {text:e.textContent.trim(),width:b.width,height:b.height};}),
  }));
  await web.screenshot(join(output, name + '.png')); captures.push({ file: name + '.png', kind: 'actual-web-dom', ...metrics });
}
async function refreshWeb() { await click('#refresh-merchants'); await idle(); }
async function config(account) { await fill('#merchant-search', account.name); await click('#merchant-config-' + account.id); await web.waitFor("document.querySelector('#config-dialog').open && !document.querySelector('#config-fields').disabled"); }
async function saveConfig() { await click('#config-save'); await web.waitFor("!document.querySelector('#config-dialog').open"); await idle(); }
async function createAccount(sceneType, name) {
  await click('#create-merchant'); await fill('#merchant-name', name);
  await click('#create-scene-options input[value="' + sceneType + '"]'); await click('#confirm-create');
  await web.waitFor("!document.querySelector('#create-merchant-dialog').open"); await idle();
  const list = await admin('/api/admin/merchants'); const account = (list.items||list).find(x=>x.name===name);
  check('Web DOM creates ' + sceneType + ' account', Boolean(account) && account.sceneType === sceneType);
  await click('#merchant-invite-' + account.id); await web.waitFor("!document.querySelector('#invite-result').hidden");
  const code = await web.evaluate("document.querySelector('#invite-code').value");
  check('Web DOM issues one-time invitation for ' + sceneType, Boolean(code));
  if (sceneType === 'merchant') {
    await web.evaluate("document.querySelector('#invite-code').value='合成开通码已遮罩'");
    await capture('web-invite-1440');
    await web.evaluate(`document.querySelector('#invite-code').value=${JSON.stringify(code)}`);
  }
  await click('#invite-dialog [data-close]'); return { ...account, code };
}
function mount(path) { const p = mountPage(path + '.js'); pages.push(p); return p; }
async function miniLogin(account) {
  storage.clear(); currentIdentity = 'synthetic-' + account.sceneType;
  const page = mount('pages/index/index'); await page.onLoad(); await page.login();
  check('Mini simulated provider login requires invitation: ' + account.sceneType, page.data.inviteOpen && !page.data.workspace);
  page.inputInvite(event({}, 'INVALID-CODE')); await page.bindInvite();
  check('Mini invalid invitation remains recoverable: ' + account.sceneType, !page.data.workspace && Boolean(page.data.inviteError));
  page.inputInvite(event({}, account.code)); await page.bindInvite();
  check('Mini actual invitation redemption and profile initialization: ' + account.sceneType, page.data.workspace && page.data.activeMerchantId === account.id && !page.data.companyError);
  check('Mini gets server preset: ' + account.sceneType, page.data.uiConfig.contact.questionnaireMode, account.sceneType === 'merchant' ? 'required' : 'off');
  account.page = page; return page;
}
async function productPage(account, id = '', mode = 'edit') {
  const page = mount('pages/catalog/product');
  page.getOpenerEventChannel=()=>({once:(name,cb)=>cb({merchantId:account.id,sessionToken:account.page.sessionToken,mode,id,uiConfig:account.page.data.uiConfig}),emit(){}});
  page.onLoad(); await until(()=>!page.data.loading,'product page load'); check('Product editor loaded '+(id?'existing':'new'), page.data.loadingError,''); return page;
}
async function guest(card) { const p=mount('pages/card/index'); await p.onLoad({card}); check('Guest actual public projection loads',p.data.error,'');return p; }
async function contact(p) { p.selectTab(event({tab:'contact'})); await p.refreshContact(); check('Guest contact endpoint loaded',p.data.contactError,''); }
function answer(p) { for(const q of p.data.questions) p.setQuestionAnswer(q.id,q.type==='multiple'?[q.options[0]]:q.type==='select'?q.options[0]:'合成留言'); }
const leadCount=()=>inspector.prepare('SELECT COUNT(*) AS n FROM card_leads').get().n;

try {
  service=await startLocalMerchantServer({filename,port:0,adminToken,localAdminBrowser:true,authMode:'wechat',
    wechatConfiguration:{appId:'wx0000000000000000',appSecret:'0'.repeat(32)},
    wechatFetch:async url=>{providerCalls++;const code=new URL(url).searchParams.get('js_code');assert.match(code,/^step5a-/);return Response.json({openid:code.split('--')[0].slice(7)});},
    sendNotification:async()=>{notificationCalls++;throw new Error('Step5A forbids external notifications');},
    wecomFetch:async()=>{notificationCalls++;throw new Error('Step5A forbids external WeCom');},
  });
  check('Isolated service uses random non-8787 loopback port',new URL(service.url).port!=='8787'&&new URL(service.url).hostname==='127.0.0.1');
  inspector=new DatabaseSync(filename);
  browser=await launchHeadlessBrowser();web=await browser.newPage();
  await web.call('Network.setBlockedURLs',{urls:['https://*','http://127.0.0.1:8787/*','http://localhost:8787/*']});
  await web.navigate(service.url+'/admin/');await web.waitFor("!document.querySelector('#admin-view').hidden && !document.querySelector('#refresh-merchants').disabled");
  await capture('web-empty-1440');
  const merchant=await createAccount('merchant','E2E合成商贸账号');
  const personal=await createAccount('personal','E2E合成个人作品账号');
  await capture('web-list-1440');await capture('web-list-390',390,844);await web.setViewport(1440,900);
  globalThis.wx={
    getDeviceInfo:()=>({platform:'devtools'}),getAccountInfoSync:()=>({miniProgram:{envVersion:'develop'}}),
    getWindowInfo:()=>({statusBarHeight:34,windowWidth:390}),getMenuButtonBoundingClientRect:()=>({top:38,bottom:70,left:280,right:367,height:32}),
    getStorageSync:key=>storage.get(key),setStorageSync:(key,value)=>storage.set(key,value),removeStorageSync:key=>storage.delete(key),
    hideShareMenu(){},showShareMenu(){},showToast(){},navigateBack(){},setNavigationBarTitle(){},
    showModal:options=>options.success({confirm:true,cancel:false}),
    login:options=>options.success({code:'step5a-'+currentIdentity+'--'+(++loginCount)}),
    request(options){
      const path=new URL(options.url).pathname+new URL(options.url).search;
      // Deliberately rewrite the configured 8787 URL; never connect to it.
      const work=fetch(service.url+path,{method:options.method,headers:options.header,body:options.data===undefined?undefined:JSON.stringify(options.data)})
        .then(async response=>{const data=await response.json();httpLog.push({kind:'mini-page-http-bridge',path,method:options.method,status:response.status,error:data?.error?.code});options.success({statusCode:response.status,data});})
        .catch(error=>options.fail({errMsg:error.message}));return {abort(){}};
    },
    downloadFile(options){
      const path=new URL(options.url).pathname+new URL(options.url).search;
      fetch(service.url+path,{headers:options.header}).then(async response=>{const data=Buffer.from(await response.arrayBuffer());httpLog.push({kind:'mini-media-http-bridge',path,method:'GET',status:response.status,bytes:data.length});options.success({statusCode:response.status,tempFilePath:'data:'+response.headers.get('content-type')+';base64,'+data.toString('base64')});}).catch(error=>options.fail({errMsg:error.message}));return{abort(){}};
    },
    navigateTo(options){options.fail?.({errMsg:'Navigation channel must be explicitly mounted by this harness'});options.complete?.();},
  };
  const mp=await miniLogin(merchant),pp=await miniLogin(personal);
  snap('personal-home','pages/index/index',pp);
  await refreshWeb();
  check('Web sees both Mini bindings after refresh',await web.evaluate("[...document.querySelectorAll('#merchant-rows tr')].every(row=>row.textContent.includes('已绑定'))"));
  await capture('web-bound-list-1440');
  // Company editing uses the actual Page methods and real profile PUT.
  mp.editCompany();mp.inputDescription(event({},'E2E发布版简介'));
  mp.setCompanyField('englishName','SYNTHETIC STUDIO');
  mp.enterCompanyModule(event({key:'services'}));mp.addEditorItem();
  mp.changeEditorItem(event({field:'title'},'合成服务内容'));mp.changeEditorItem(event({field:'description'},'用于独立链路验证的合成介绍。'));
  snap('intro-module-editor','pages/index/index',mp);
  await mp.saveCompany();check('Mini Page saves introduction through actual HTTP',mp.data.saveError,'');
  check('Introduction persists on reread',(await owner(merchant,'/company/profile')).description,'E2E发布版简介');
  mp.editCompany();snap('intro-editor','pages/index/index',mp);mp.closeCompanyEditor();snap('merchant-home','pages/index/index',mp);
  // Component contact edit -> persisted contact.
  const ct=mountComponent('components/merchant-contact/index.js',{merchantId:merchant.id,sessionToken:mp.sessionToken,company:mp.data.company,uiConfig:mp.data.uiConfig});
  ct.live=true;await ct.loadContact();ct.editContact();ct.inputContact(event({field:'name'},'合成联系人'));ct.inputContact(event({field:'phone'},'13800000000'));ct.inputContact(event({field:'address'},'合成联系地址，仅供测试'));await ct.saveContact();
  check('Mini Component saves contact',ct.data.draftError,'');check('Contact persisted through actual HTTP',(await owner(merchant,'/company/contact')).phone,'13800000000');
  mp.showTab('contact');snap('merchant-contact','pages/index/index',mp,{'merchant-contact':ct.data});mp.showTab('company');
  // Real content media POST and actual product Page create/edit.
  const image=await owner(merchant,'/media',{method:'POST',status:201,body:{kind:'image',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII='}});
  const cat=await owner(merchant,'/catalog/categories',{method:'POST',status:201,body:{name:'合成分类'}});
  const product=await productPage(merchant);product.inputName(event({},'E2E发布版作品'));product.inputSku(event({},'E2E-001'));product.inputDescription(event({},'合成作品的说明内容。'));
  product.updateDraft({...product.data.draft,categoryId:cat.id,mediaIds:[image.id]});await product.save();check('Mini Page creates showcase item',product.data.error,'');const productId=product.data.id;check('Product creation has persisted ID',Boolean(productId));
  const edit=await productPage(merchant,productId);edit.inputName(event({},'E2E已编辑作品'));await edit.save();check('Mini Page edits showcase item',edit.data.error,'');
  const catalog=mountComponent('components/merchant-catalog/index.js',{merchantId:merchant.id,sessionToken:mp.sessionToken,uiConfig:mp.data.uiConfig});catalog.active=true;catalog.sequence=0;await catalog.refresh();check('Mini Component real list reflects saved product',catalog.data.products[0].name,'E2E已编辑作品');
  mp.showTab('products');snap('showcase-list','pages/index/index',mp,{'merchant-catalog':catalog.data});
  const detail=await productPage(merchant,productId,'view');snap('showcase-detail','pages/catalog/product',detail);mp.showTab('company');
  observe('Showcase detail heading','内容详情',detail.data.pageTitle,'ui-copy-issue');
  // Create template through its actual Page handler and read it through the cards Component.
  let savedTemplate;
  const editor=mount('pages/templates/editor');editor.getOpenerEventChannel=()=>({once:(name,cb)=>cb({merchantId:merchant.id,sessionToken:mp.sessionToken,templateId:''}),emit:(name,data)=>{if(name==='templateSaved')savedTemplate=data;}});
  editor.onLoad();await until(()=>!editor.data.loading,'template editor load');editor.nameInput(event({},'E2E合成名片'));
  if(!editor.data.draft.sections.intro?.selected)editor.toggleModule(event({key:'intro'}));
  // Selection is the same draft contract used by picker callbacks. No server data is fabricated.
  const serviceId=mp.data.company.services.items[0].id;
  editor.renderDraft({...editor.data.draft,sections:{...editor.data.draft.sections,services:{itemIds:[serviceId],limit:null}},categories:[{categoryId:cat.id,productIds:[productId],limit:null}]});
  snap('template-editor','pages/templates/editor',editor);await editor.save();check('Mini Page saves selected template',Boolean(savedTemplate)&&editor.data.formError==='');
  const cards=mountComponent('components/merchant-cards/index.js',{merchantId:merchant.id,sessionToken:mp.sessionToken});cards.active=true;cards.generation=0;await cards.load();check('Mini cards Component lists saved template',cards.data.items[0].id,savedTemplate.id);
  mp.showTab('cards');snap('template-list','pages/index/index',mp,{'merchant-cards':cards.data});mp.showTab('company');
  const preview=mount('pages/card/index');let receive;preview.getOpenerEventChannel=()=>({once:(name,cb)=>{receive=cb;},emit(){}});preview.onLoad({mode:'preview'});await receive({merchantId:merchant.id,sessionToken:mp.sessionToken,templateId:savedTemplate.id});check('Mini authenticated preview uses actual projection',preview.data.error,'');snap('template-preview','pages/card/index',preview);
  await contact(preview);preview.revealContact();answer(preview);await preview.submitQuestionnaire();check('Preview creates no real visitor lead',leadCount(),0);
  const beforeShare=cards.buildShareMessage({target:{dataset:{id:savedTemplate.id}}});const share=await beforeShare.promise;const card=new URL('http://synthetic'+share.path).searchParams.get('card');
  await until(()=>!cards.data.publishing&&!cards.data.loading,'publish owner component reload settles before guest-only trace');
  check('Share callback publishes real card and returns contract path',Boolean(card)&&share.path.startsWith('/pages/card/index?card='));
  observe('Real WeChat forwarding','Real user/device confirms received and opens card','Only onShareAppMessage publish/promise/path contract exercised; no WeChat transport','not-verified');
  const guestCallsStart=httpLog.length;
  const guestPage=await guest(card);const originalRevision=guestPage.data.card.revision;check('Guest published content matches edited showcase',guestPage.data.card.products[0].name,'E2E已编辑作品');snap('guest-home','pages/card/index',guestPage);
  guestPage.selectTab(event({tab:'products'}));snap('guest-showcase','pages/card/index',guestPage);await guestPage.loadDetail('product','E2E已编辑作品',guestPage.data.card.products[0],'/products/'+productId);check('Guest product detail reads public endpoint',guestPage.data.detailError||'','');snap('guest-showcase-detail','pages/card/index',guestPage);guestPage.back();
  await contact(guestPage);check('Required mode masks published contact',guestPage.data.contact.locked&&guestPage.data.contact.phone===undefined);snap('guest-contact-required','pages/card/index',guestPage);
  guestPage.revealContact();await guestPage.submitQuestionnaire();check('Required questions block empty submission',Boolean(guestPage.data.questionnaireError)&&leadCount()===0);answer(guestPage);await guestPage.submitQuestionnaire();check('Real guest submission persists before unlocking',leadCount()===1&&guestPage.data.contact.locked===false&&guestPage.data.contact.phone==='13800000000');snap('guest-contact-unlocked','pages/card/index',guestPage);
  check('Guest initial load/detail/media/contact/submission exclusively use public card endpoints',httpLog.slice(guestCallsStart).filter(x=>x.kind.startsWith('mini-')).every(x=>x.path.startsWith('/api/cards/'+card)));
  const guestTrafficStart=httpLog.length;
  // Backend changes through actual drawer DOM; workspace must be current, old publication must retain config per NEW rule.
  await config(merchant);await fill('#config-tab-company','切换前自定义');await select('#config-scene-type','personal');await click('#config-switch-scene');await fill('#config-tab-company','新个人首页');await fill('#config-services','新默认模块');await select('#config-questionnaire-mode','optional');await capture('web-config-top-1440');await capture('web-config-top-390',390,844);
  await web.evaluate("document.querySelector('.config-scroll').scrollTop=document.querySelector('.config-scroll').scrollHeight");await capture('web-config-bottom-390',390,844);await web.setViewport(1440,900);await saveConfig();
  await mp.loadCompany();check('Workbench real-time scene configuration follows Web save',mp.data.tabs[0].label==='新个人首页'&&mp.data.uiConfig.contact.questionnaireMode==='optional');
  await guestPage.onShow();
  observe('Existing published card configuration snapshot','Old card retains original 商贸/required config until manual sync',{revisionUnchanged:guestPage.data.card.revision===originalRevision,companyTab:guestPage.data.tabs[0].label,mode:guestPage.data.uiConfig.contact.questionnaireMode,oldWas:{companyTab:'介绍',mode:'required'}},guestPage.data.tabs[0].label==='介绍'?'passed':'conflict');
  const configOnlyShare=await cards.buildShareMessage({target:{dataset:{id:savedTemplate.id}}}).promise;
  const configOnlyCard=new URL('http://synthetic'+configOnlyShare.path).searchParams.get('card');
  const configOnlyProjection=await http('/api/cards/'+configOnlyCard);
  observe('Config-only publish snapshot identity','Publishing after configuration changes creates a configuration-aware publication',{sameCard:configOnlyCard===card,sameRevision:configOnlyProjection.revision===originalRevision,tab:configOnlyProjection.uiConfig.tabs.company,mode:configOnlyProjection.uiConfig.contact.questionnaireMode},configOnlyCard===card?'conflict':'passed');
  // A fresh visitor proves optional server and Page behavior agree, although that violates old-card snapshot principle.
  guestPage.saveVisitor('');await guestPage.onShow();await contact(guestPage);check('Optional mode contract: fresh visitor receives contact without lead',guestPage.data.contact.locked===false&&leadCount()===1);guestPage.revealContact();answer(guestPage);await guestPage.submitQuestionnaire();check('Optional mode can persist a voluntary lead',leadCount(),2);
  await config(merchant);await select('#config-questionnaire-mode','off');await saveConfig();await guestPage.onShow();await contact(guestPage);const offStart=httpLog.length;guestPage.revealContact();await guestPage.submitQuestionnaire();check('Off mode contract: no questionnaire or submission call',guestPage.data.questions.length===0&&!guestPage.data.questionnaireOpen&&httpLog.length===offStart&&leadCount()===2);
  // Reset through actual Web control preserves expiry and restores personal preset.
  await config(merchant);await click('#config-reset');await saveConfig();await mp.loadCompany();check('Web reset restores selected personal scene defaults',mp.data.tabs[0].label==='首页'&&mp.data.uiConfig.contact.questionnaireMode==='off');
  // Content isolation until refresh/publish/sync.
  mp.editCompany();mp.inputDescription(event({},'E2E尚未同步简介'));await mp.saveCompany();
  const contentEdit=await productPage(merchant,productId);contentEdit.inputSku(event({},'E2E-NEW-002'));contentEdit.inputName(event({},'E2E尚未同步作品'));await contentEdit.save();
  ct.editContact();ct.inputContact(event({field:'phone'},'13900000000'));await ct.saveContact();
  await guestPage.onShow();check('Old published content remains snapshot before manual sync',guestPage.data.card.revision===originalRevision&&guestPage.data.companyView.description==='E2E发布版简介'&&guestPage.data.card.products[0].name==='E2E已编辑作品'&&guestPage.data.card.contact.phone==='13800000000');
  await cards.refreshCurrent(event({id:savedTemplate.id}));check('Refresh handler completes',cards.data.formError,'');await guestPage.onShow();check('Refresh does not change old card revision/content',guestPage.data.card.revision===originalRevision&&guestPage.data.companyView.description==='E2E发布版简介');
  const nextShare=await cards.buildShareMessage({target:{dataset:{id:savedTemplate.id}}}).promise;const nextCard=new URL('http://synthetic'+nextShare.path).searchParams.get('card');const nextGuest=await guest(nextCard);
  check('New publication gets current content and cfg',nextGuest.data.companyView.description==='E2E尚未同步简介'&&nextGuest.data.uiConfig.contact.questionnaireMode==='off'&&nextGuest.data.tabs[0].label==='首页');
  await guestPage.onShow();check('New publication does not repoint old link',guestPage.data.card.revision,originalRevision);
  await cards.sync(event({id:savedTemplate.id}));await guestPage.onShow();check('Manual sync changes old revision/content',guestPage.data.card.revision!==originalRevision&&guestPage.data.companyView.description==='E2E尚未同步简介'&&guestPage.data.card.products[0].sku==='E2E-NEW-002');
  check('Guest refresh/public endpoint probes were exercised',httpLog.slice(guestTrafficStart).filter(x=>x.kind==='mini-page-http-bridge'&&x.path.startsWith('/api/cards/')).length>0);
  // Live safety changes through actual Web DOM.
  await fill('#merchant-search',merchant.name);await click('#merchant-permission-'+merchant.id);await click('#confirm-permissions');await idle();await mp.loadCompany();check('Disabled account clears Mini workbench',!mp.data.workspace);await guestPage.onShow();
  await contact(guestPage);
  observe('Existing card live disabled state','Published old card responds to live disabled safety state',{cardStillReadable:Boolean(guestPage.data.card),contactReadable:guestPage.data.contact?.phone==='13900000000',error:guestPage.data.error,workbenchCleared:!mp.data.workspace},guestPage.data.card?'conflict':'passed');
  await refreshWeb();await click('#merchant-permission-'+merchant.id);await click('#confirm-permissions');await idle();
  currentIdentity='synthetic-merchant';await mp.login();check('Reenabled account can use simulated provider callback and existing binding',mp.data.workspace);
  await config(merchant);await fill('#config-expire-at','2000-01-01');await saveConfig();await mp.loadCompany();check('Expired account clears Mini workbench',!mp.data.workspace);await guestPage.onShow();
  await contact(guestPage);
  observe('Existing card live expiry state','Published old card responds to live expiry safety state',{cardStillReadable:Boolean(guestPage.data.card),contactReadable:guestPage.data.contact?.phone==='13900000000',error:guestPage.data.error,workbenchCleared:!mp.data.workspace},guestPage.data.card?'conflict':'passed');
  await refreshWeb();await capture('web-expired-list-1440');
  check('No external notification transports invoked',notificationCalls,0);check('No Web JavaScript exceptions',web.exceptions,[]);
  completed=true;
} catch(error) { failure=error.stack;console.error(failure);process.exitCode=1; }
finally {
  for(const page of pages)page.onUnload?.();
  await writeFile(join(output,'runtime-states.json'),JSON.stringify(states,null,2));
  const result={completed,failure,version:{head:'5377924f9763c24d02db00a92715a71c493a90c1',branch:'feat/miniprogram-scenes',reviewed:'HEAD + accepted step4 uncommitted source',sourceHashes},
    method:{web:'Current src/admin-web real DOM pointer/input events',server:'Current src/server temporary SQLite and random loopback port',mini:'Actual Page/Component handlers via Node wx-to-real-HTTP bridge, not native WeChat',provider:'SIMULATED wx.login + injected jscode2session response; no real provider call',native:'NOT VERIFIED: no safe isolated WeChat IDE/runtime established; existing apps forbidden',url:service?.url,temporaryDatabase:true,freshHeadlessProfile:true,notificationCalls,providerCalls},checks,observations,captures,httpLog};
  await writeFile(join(output,'e2e-results.json'),JSON.stringify(result,null,2));
  try { inspector?.close();await browser?.close();await service?.close(); }
  finally { const absolute=resolve(directory),root=resolve(tmpdir())+sep;assert.ok(absolute.startsWith(root)&&absolute.slice(root.length).startsWith('step5a-e2e-'));await rm(absolute,{recursive:true,force:true,maxRetries:8,retryDelay:150}); }
}
