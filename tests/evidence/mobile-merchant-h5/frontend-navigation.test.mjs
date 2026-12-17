import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';

const source = (await readFile(new URL('../../../src/mobile-web/app.js', import.meta.url),'utf8'))
  .replace(/^import .*;\r?$/gm,'').replace(/\nstart\(\);\s*$/,'\n');
const styleSource = await readFile(new URL('../../../src/mobile-web/styles.css', import.meta.url), 'utf8');
function deferred() { let resolve, reject;const promise=new Promise((done,fail)=>{resolve=done;reject=fail;});return{promise,resolve,reject}; }
function emptyElement() { return { hidden: false, style: {}, addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, innerHTML: '' }; }
function fixture(request, options = {}) {
  const element = options.element || emptyElement();
  const app = options.app || element;
  const dialogRoot = options.dialogRoot || element;
  const toastElement = options.toast || element;
  const doc = {
    querySelector(selector) {
      if (selector === '#app') return app;
      if (selector === '#dialog-root') return dialogRoot;
      if (selector === '#toast') return toastElement;
      return element;
    },
    addEventListener() {}, body: { style: {} }, activeElement: null,
  };
  if (options.document) Object.assign(doc, options.document);
  const context = createContext({
    document: doc,
    window:{addEventListener(){},scrollTo(){}}, navigator:{onLine:true}, location:{origin:'http://127.0.0.1'},
    setTimeout:()=>0,clearTimeout:()=>{},requestAnimationFrame(){},DOMException,URLSearchParams,
    MobileApi:class{constructor(unauthorized){this.onUnauthorized=unauthorized;}request(path,options){return request(path,options);}reset(){}},
    UploadQueue:class{
      constructor({mediaIds=[],limit=0,onChange=null}={}){this.items=[];this.mediaIds=[...mediaIds];this.limit=limit;this.ready=true;this.onChange=onChange;}
      add(){} replace(){} retry(){} remove(){} cancel(){} first(){return null;} dispose(){}
    },mediaUrl:id=>'/api/mobile/media/'+id,
    openImageCrop:async()=>null,isVideoFile:()=>false,videoFileError:()=>'',videoPlayerHtml:()=>'',bindMagVideos:()=>{},
    VisitorPreview:class{close(){}},
    ...(options.context || {}),
  });
  const hookNames = [
    'state','editModule','saveModule','editProduct','enter','clearPrivate','toggleHomeModule',
    'syncSheet','sheetKey','closeSheet','mountApp','loadHome','loadProducts','loadContact','loadCard',
    'renderContact','renderCard','contactContentHtml','cardContentHtml','openNotificationPanel',
    'openShowcasePanel','openQuestionnairePanel','patchHomeModuleCard','reconcileHomeCards',
    'homeContentSignature','contentSignature','productsQueryKey','productsListSignatureOf',
    'contactContentSignature','cardContentSignature','cardPosterInputSignatureOf',
    'brandHeader','openAccountPanel','productSheet','saveProduct','productMenuFeatured',
    'showcaseSummary','patchCardShowcaseRule',
  ];
  const injected = '\nrender=()=>{};globalThis.__renderCalls=0;render=()=>{globalThis.__renderCalls=(globalThis.__renderCalls||0)+1;};'
    + `\nglobalThis.hooks={${hookNames.join(',')},getRenderCalls:()=>globalThis.__renderCalls||0};`;
  runInContext(source + injected, context);
  const hooks = context.hooks; hooks.state.merchant = { id: 'scope-one' }; hooks.state.screen = 'products'; hooks.state.active = 'products'; return hooks;
}
function fakeNode(tag = 'div') {
  const node = {
    tagName: String(tag).toUpperCase(), attributes: {}, dataset: {}, style: {}, children: [], parentNode: null,
    hidden: false, disabled: false, scrollTop: 0, value: '', textContent: '', _html: '',
    classList: {
      _set: new Set(),
      add(...names) { for (const name of names) this._set.add(name); },
      remove(...names) { for (const name of names) this._set.delete(name); },
      contains(name) { return this._set.has(name); },
      toggle(name, force) { const on = force === undefined ? !this._set.has(name) : Boolean(force); if (on) this._set.add(name); else this._set.delete(name); return on; },
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
      if (name.startsWith('data-')) { const key = name.slice(5).replace(/-([a-z])/g, (_, character) => character.toUpperCase()); this.dataset[key] = String(value); }
    },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; },
    removeAttribute(name) {
      delete this.attributes[name];
      if (name.startsWith('data-')) { const key = name.slice(5).replace(/-([a-z])/g, (_, character) => character.toUpperCase()); delete this.dataset[key]; }
    },
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name); },
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
    remove() {
      if (this.parentNode) { this.parentNode.children = this.parentNode.children.filter(child => child !== this); this.parentNode = null; }
      this.removed = true;
    },
    addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; },
    focus() { this.focused = true; },
    contains(target) { return target === this || this.children.some(child => child.contains?.(target)); },
  };
  return node;
}
function htmlNode() {
  const node = fakeNode('div');
  const writes = [];
  let html = '';
  Object.defineProperty(node, 'innerHTML', { get() { return html; }, set(value) { html = String(value); writes.push(html); } });
  node.htmlWrites = writes;
  return node;
}
function registryApp() {
  const registry = new Map();
  const writes = [];
  const app = {
    hidden: false, style: {}, dataset: {}, inert: false, writes,
    addEventListener() {},
    querySelector(selector) { return registry.has(selector) ? registry.get(selector) : null; },
    querySelectorAll(selector) { const value = registry.get(selector); if (!value) return []; return Array.isArray(value) ? value : [value]; },
    register(selector, node) { registry.set(selector, node); return node; },
    appendChild(node) { app.appended = app.appended || []; app.appended.push(node); },
  };
  let html = '';
  Object.defineProperty(app, 'innerHTML', { get() { return html; }, set(value) { html = String(value); writes.push(html); } });
  return app;
}
function homeContentStub(cards) {
  const list = { cards, querySelectorAll(selector) { return selector === '[data-module-card]' ? cards : []; } };
  const content = htmlNode();
  content.querySelector = selector => selector === '.module-list' ? list : null;
  content.firstChild = null;
  content.moduleList = list;
  return content;
}
function toggleCardStub(key, enabled) {
  const small = fakeNode('small'); small.textContent = enabled ? '已显示' : '已隐藏';
  const toggle = fakeNode('button');
  toggle.dataset.homeToggle = key;
  toggle.setAttribute('aria-checked', String(enabled));
  const card = fakeNode('article');
  card.dataset.moduleCard = key;
  card.querySelector = selector => selector === '.module-copy small' ? small : selector === '[data-home-toggle]' ? toggle : null;
  card.small = small; card.toggle = toggle;
  return card;
}
function homeFixtures(enabled = {}) {
  const order = ['hero','business','categories','featured','factory','cooperation'];
  const cards = {};
  const list = [];
  for (const key of order) {
    const isHero = key === 'hero';
    const on = isHero ? true : Boolean(enabled[key]);
    const card = toggleCardStub(key, on);
    if (isHero) card.small.textContent = '常显';
    cards[key] = card; list.push(card);
  }
  return { cards, list, content: homeContentStub(list), order };
}
function sheetApp() {
  let currentLayer = null;
  let html = '';
  const writes = [];
  const registry = new Map();
  const shell = fakeNode('div');
  const app = {
    hidden: false, style: {}, dataset: {}, inert: false, inserted: 0, appended: [], writes,
    addEventListener() {},
    querySelector(selector) {
      if (selector === '.sheet-layer') return currentLayer;
      if (selector === '.app-shell') return shell;
      if (selector === '.sheet') return currentLayer ? currentLayer.querySelector('.sheet') : null;
      return registry.has(selector) ? registry.get(selector) : null;
    },
    querySelectorAll(selector) { const value = registry.get(selector); if (!value) return []; return Array.isArray(value) ? value : [value]; },
    register(selector, node) { registry.set(selector, node); return node; },
    insertAdjacentHTML(position, value) {
      app.inserted += 1;
      const keyMatch = /data-sheet-key="([^"]*)"/.exec(value);
      const body = fakeNode('div');
      const sheet = fakeNode('section');
      sheet.querySelector = selector => selector === '.sheet-body' ? body : null;
      sheet.body = body;
      const layer = fakeNode('div');
      layer.dataset.sheetKey = keyMatch ? keyMatch[1] : '';
      layer.querySelector = selector => selector === '.sheet' ? sheet : (selector === '.sheet-body' ? body : null);
      layer.remove = () => { layer.removed = true; if (currentLayer === layer) currentLayer = null; };
      layer.sheet = sheet; layer.sheetBody = body;
      currentLayer = layer; app.lastLayer = layer; app.lastInsertedHtml = value;
    },
    appendChild(node) {
      app.appended.push(node);
      if (node && node.dataset && node.dataset.sheetKey !== undefined) currentLayer = node;
      return node;
    },
  };
  Object.defineProperty(app, 'innerHTML', {
    get() { return html; },
    set(value) { html = String(value); writes.push(html); if (currentLayer) { app.detachedLayer = currentLayer; currentLayer = null; } },
  });
  app.shell = shell;
  app.currentLayer = () => currentLayer;
  return app;
}
function autoDialogRoot() {
  const nodes = new Map();
  const bodyWrites = [];
  const root = {
    hidden: false, style: {}, dataset: {}, htmlWrites: [], bodyWrites,
    addEventListener(type, handler) { if (type === 'click') root.clickHandler = handler; if (type === 'input') root.inputHandler = handler; },
    querySelector(selector) {
      if (!nodes.has(selector)) {
        const node = fakeNode('div');
        if (selector === '.dialog-body') {
          let content = '';
          Object.defineProperty(node, 'innerHTML', { get() { return content; }, set(value) { content = String(value); bodyWrites.push(content); } });
        }
        nodes.set(selector, node);
      }
      return nodes.get(selector);
    },
    querySelectorAll() { return []; },
    contains() { return false; },
  };
  let html = '';
  Object.defineProperty(root, 'innerHTML', { get() { return html; }, set(value) { html = String(value); root.htmlWrites.push(html); } });
  root.nodes = nodes;
  return root;
}
function dialogButton(dataset = {}) {
  const button = fakeNode('button');
  Object.assign(button.dataset, dataset);
  return button;
}
function clickDialog(root, button) {
  const target = { closest(selector) { return selector === 'button' ? button : null; }, classList: { contains() { return false; } } };
  root.clickHandler({ target });
}
const product=id=>({product:{id,name:id,description:'',categoryId:null,mediaIds:[],assets:[],sku:'',tagIds:[],featured:false}});
function moduleHome(version, categoryItem = { id: 'cat-1', title: '上衣', description: '', mediaIds: [] }) {
  return { dataVersion: version, home: { moduleOrder: ['hero','business','categories','featured','factory','cooperation'], modules: {
    hero: { enabled: true, name: '合成品牌', englishName: 'SYN', slogan: '', description: '', mediaIds: [] },
    business: { enabled: true, items: [] },
    categories: { enabled: true, items: [{ ...categoryItem }] },
    featured: { enabled: true, items: [] },
    factory: { enabled: false, title: '', description: '', mediaIds: [] },
    cooperation: { enabled: false, items: [] },
  } } };
}
function mobileError(status, code, message) {
  const error = new Error(message || '请求失败');
  error.name = 'MobileApiError'; error.status = status; error.code = code || '';
  return error;
}

test('late A detail cannot replace edited contact draft',async()=>{
  const pending=deferred();
  const {state,editProduct,enter}=fixture(path=>path==='/products/A'?pending.promise:path==='/categories'?Promise.resolve({items:[]}):Promise.resolve({name:'contact',phone:'13800138000',wechatId:'',address:'',qrMediaId:''}));
  const old=editProduct('A');enter('contact');await new Promise(setImmediate);
  state.draft.phone='13900139000';state.dirty=true;const draft=state.draft;
  pending.resolve(product('A'));await old;
  assert.equal(state.screen,'contact');assert.equal(state.sheet,'');assert.equal(state.draft,draft);assert.equal(state.draft.phone,'13900139000');assert.equal(state.dirty,true);
});
test('A then B retains B even when A completes last',async()=>{
  const a=deferred(),b=deferred();const{state,editProduct}=fixture(path=>path==='/products/A'?a.promise:path==='/products/B'?b.promise:Promise.resolve({items:[]}));
  const old=editProduct('A'),latest=editProduct('B');b.resolve(product('B'));await latest;a.resolve(product('A'));await old;
  assert.equal(state.screen,'products');assert.equal(state.sheet,'product');assert.equal(state.draft.id,'B');
});
test('clearing private session discards a pending detail',async()=>{
  const a=deferred();const{state,editProduct,clearPrivate}=fixture(path=>path==='/products/A'?a.promise:Promise.resolve({items:[]}));
  const old=editProduct('A');clearPrivate();a.resolve(product('A'));await old;
  assert.equal(state.screen,'login');assert.equal(state.sheet,'');assert.equal(state.merchant,null);assert.equal(state.draft,null);assert.equal(state.queues.size,0);
});

test('module save adopts only dataVersion when uploaded module snapshot is unchanged',async()=>{
  const requests=[];
  const {state,editModule,saveModule}=fixture(async(path,options={})=>{
    requests.push({path,method:options.method||'GET',body:options.body});
    if(path==='/home'&&(!options.method||options.method==='GET'))return moduleHome(6);
    if(path==='/home/categories'&&options.method==='PUT')return moduleHome(7);
    throw new Error('unexpected '+path);
  });
  state.home=moduleHome(5);state.screen='home';state.active='home';
  editModule('categories');
  assert.equal(state.expectedVersion,5);
  assert.equal(state.moduleUploaded,false);
  state.queues.get('item-cat-1').onChange();
  assert.equal(state.moduleUploaded,true);
  await saveModule();
  assert.equal(requests.length,2);
  assert.deepEqual(requests.map(item=>[item.method,item.path]),[['GET','/home'],['PUT','/home/categories']]);
  assert.equal(requests[1].body.expectedDataVersion,6);
  assert.deepEqual(Array.from(requests[1].body.module.items[0].mediaIds),[]);
  assert.equal(requests[1].body.module.items[0].mediaIds.length,0);
  assert.equal(state.conflict,false);
  assert.equal(state.sheet,'');
  assert.equal(state.saving,false);
  assert.equal(state.home.dataVersion,7);
});

test('module save keeps stale version and conflict panel when another writer changed the module',async()=>{
  const requests=[];
  const {state,editModule,saveModule}=fixture(async(path,options={})=>{
    requests.push({path,method:options.method||'GET',body:options.body});
    if(path==='/home'&&(!options.method||options.method==='GET'))return moduleHome(6,{id:'cat-1',title:'他人修改',description:'别的',mediaIds:[]});
    if(path==='/home/categories'&&options.method==='PUT')throw mobileError(409,'business_source_changed','资料已更新，请重试当前操作。');
    throw new Error('unexpected '+path);
  });
  state.home=moduleHome(5);state.screen='home';state.active='home';
  editModule('categories');
  state.queues.get('item-cat-1').onChange();
  state.draft.items[0].title='我的草稿';
  await saveModule();
  assert.deepEqual(requests.map(item=>[item.method,item.path]),[['GET','/home'],['PUT','/home/categories']]);
  assert.equal(requests[1].body.expectedDataVersion,5);
  assert.equal(requests[1].body.module.items[0].title,'我的草稿');
  assert.equal(state.conflict,true);
  assert.equal(state.sheet,'module');
  assert.equal(state.dirty,true);
  assert.equal(state.saving,false);
  assert.equal(state.error,'');
  assert.equal(state.draft.items[0].title,'我的草稿');
});

test('module save falls back to stale version when pre-save home sync fails',async()=>{
  const requests=[];
  const {state,editModule,saveModule}=fixture(async(path,options={})=>{
    requests.push({path,method:options.method||'GET',body:options.body});
    if(path==='/home'&&(!options.method||options.method==='GET'))throw mobileError(503,'storage_backend_unavailable','服务暂不可用。');
    if(path==='/home/categories'&&options.method==='PUT')return moduleHome(6);
    throw new Error('unexpected '+path);
  });
  state.home=moduleHome(5);state.screen='home';state.active='home';
  editModule('categories');
  state.queues.get('item-cat-1').onChange();
  await saveModule();
  assert.deepEqual(requests.map(item=>[item.method,item.path]),[['GET','/home'],['PUT','/home/categories']]);
  assert.equal(requests[1].body.expectedDataVersion,5);
  assert.equal(state.conflict,false);
  assert.equal(state.saving,false);
  assert.equal(state.sheet,'');
});

test('pre-save home sync 401 propagates unauthorized and does not PUT',async()=>{
  const requests=[];
  let hooks=null;
  const f=fixture(async(path,options={})=>{
    requests.push({path,method:options.method||'GET',body:options.body});
    if(path==='/home'&&(!options.method||options.method==='GET')){
      // Mirror real MobileApi: 401 calls onUnauthorized (clearPrivate) before throwing.
      hooks.clearPrivate();
      throw mobileError(401,'unauthorized','登录已失效，请重新登录。');
    }
    throw new Error('unexpected '+path);
  });
  hooks=f;
  const {state,editModule,saveModule}=f;
  state.home=moduleHome(5);state.screen='home';state.active='home';
  editModule('categories');
  state.queues.get('item-cat-1').onChange();
  await saveModule();
  assert.deepEqual(requests.map(item=>[item.method,item.path]),[['GET','/home']]);
  assert.equal(state.screen,'login');
  assert.equal(state.merchant,null);
  assert.equal(state.saving,false);
  assert.equal(state.sheet,'');
});

test('pre-save home sync AbortError propagates and does not PUT',async()=>{
  const requests=[];
  let hooks=null;
  const f=fixture(async(path,options={})=>{
    requests.push({path,method:options.method||'GET',body:options.body});
    if(path==='/home'&&(!options.method||options.method==='GET')){
      // Mirror real MobileApi.reset: abort accompanies clearPrivate.
      hooks.clearPrivate();
      const error=new Error('已取消');error.name='AbortError';throw error;
    }
    throw new Error('unexpected '+path);
  });
  hooks=f;
  const {state,editModule,saveModule}=f;
  state.home=moduleHome(5);state.screen='home';state.active='home';
  editModule('categories');
  state.queues.get('item-cat-1').onChange();
  await saveModule();
  assert.deepEqual(requests.map(item=>[item.method,item.path]),[['GET','/home']]);
  assert.equal(state.screen,'login');
  assert.equal(state.merchant,null);
  assert.equal(state.saving,false);
  assert.equal(state.sheet,'');
});

test('home module toggle patches cards in place for success, failure and 409 refresh', async () => {
  for (const scenario of ['success', 'failure', 'conflict']) {
    const { cards, content } = homeFixtures({ business: true, categories: true, featured: true, factory: false, cooperation: false });
    const app = registryApp();
    app.register('.home-content', content);
    for (const [key, card] of Object.entries(cards)) app.register(`[data-module-card="${key}"]`, card);
    const requests = [];
    let layoutCalls = 0;
    let pendingPut = null;
    const { state, toggleHomeModule, homeContentSignature, getRenderCalls } = fixture((path, options = {}) => {
      requests.push({ path, method: options.method || 'GET', body: options.body });
      if (path === '/home/layout') {
        layoutCalls += 1;
        if (scenario === 'success') { pendingPut = deferred(); return pendingPut.promise; }
        if (scenario === 'failure') return Promise.reject(mobileError(500, 'save_failed', '保存失败'));
        return Promise.reject(mobileError(409, 'home_changed', '资料已更新'));
      }
      if (path === '/home' && (!options.method || options.method === 'GET')) {
        const fresh = moduleHome(8);
        fresh.home.modules.business.enabled = true;
        fresh.home.modules.featured.enabled = false;
        return Promise.resolve(fresh);
      }
      throw new Error('unexpected ' + path);
    }, { app });
    state.screen = 'home'; state.active = 'home';
    state.home = moduleHome(5);
    state.homeSignature = homeContentSignature(state.home);
    state.sheet = ''; state.draft = null;
    const beforeBusiness = cards.business, beforeFeatured = cards.featured;
    if (scenario === 'success') {
      const pending = toggleHomeModule('business');
      assert.equal(state.homeToggleBusy, 'business');
      assert.equal(state.home.home.modules.business.enabled, false);
      assert.equal(cards.business.toggle.disabled, true);
      assert.equal(cards.business.toggle.getAttribute('aria-busy'), 'true');
      assert.equal(cards.business.toggle.getAttribute('aria-checked'), 'false');
      assert.equal(cards.business.small.textContent, '已隐藏');
      assert.equal(cards.featured.toggle.getAttribute('aria-checked'), 'true');
      const next = moduleHome(6);
      next.home.modules.business.enabled = false;
      pendingPut.resolve(next);
      await pending;
    } else {
      await toggleHomeModule('business');
    }
    assert.equal(layoutCalls, 1);
    assert.equal(requests[0].method, 'PUT');
    assert.equal(requests[0].path, '/home/layout');
    assert.equal(requests[0].body.expectedDataVersion, 5);
    assert.equal(requests[0].body.visibility.business, false);
    assert.equal(requests[0].body.visibility.featured, true);
    assert.equal(state.homeToggleBusy, '');
    assert.equal(getRenderCalls(), 0);
    assert.equal(app.writes.length, 0);
    assert.equal(content.htmlWrites.length, 0);
    assert.equal(cards.business, beforeBusiness);
    assert.equal(cards.featured, beforeFeatured);
    assert.equal(cards.business.toggle.disabled, false);
    assert.equal(cards.business.toggle.getAttribute('aria-busy'), null);
    if (scenario === 'success') {
      assert.equal(requests.length, 1);
      assert.equal(state.home.dataVersion, 6);
      assert.equal(state.home.home.modules.business.enabled, false);
      assert.equal(cards.business.toggle.getAttribute('aria-checked'), 'false');
      assert.equal(cards.business.small.textContent, '已隐藏');
    } else if (scenario === 'failure') {
      assert.equal(requests.length, 1);
      assert.equal(state.home.dataVersion, 5);
      assert.equal(state.home.home.modules.business.enabled, true);
      assert.equal(cards.business.toggle.getAttribute('aria-checked'), 'true');
      assert.equal(cards.business.small.textContent, '已显示');
    } else {
      assert.deepEqual(requests.map(item => [item.method, item.path]), [['PUT', '/home/layout'], ['GET', '/home']]);
      assert.equal(state.home.dataVersion, 8);
      assert.equal(state.home.home.modules.business.enabled, true);
      assert.equal(state.home.home.modules.featured.enabled, false);
      assert.equal(cards.business.toggle.getAttribute('aria-checked'), 'true');
      assert.equal(cards.featured.toggle.getAttribute('aria-checked'), 'false');
      assert.equal(cards.featured.small.textContent, '已隐藏');
    }
  }
});

test('sheet layer reuses same-key DOM node and preserves scrollTop until closed', async () => {
  const app = sheetApp();
  const { state, syncSheet, sheetKey, closeSheet, mountApp } = fixture(() => { throw new Error('unexpected network'); }, { app });
  state.screen = 'home'; state.active = 'home';
  state.home = moduleHome(5);
  state.sheet = 'module'; state.homeKey = 'business';
  state.draft = JSON.parse(JSON.stringify(state.home.home.modules.business));
  assert.equal(sheetKey(), 'module:business');
  syncSheet({ focus: false });
  assert.equal(app.inserted, 1);
  const layer1 = app.lastLayer;
  assert.ok(app.lastInsertedHtml.includes('data-sheet-key="module:business"'));
  layer1.sheetBody.scrollTop = 96;
  assert.equal(app.shell.hasAttribute('inert'), true);
  syncSheet({ focus: false });
  syncSheet({ focus: false });
  assert.equal(app.inserted, 1);
  assert.equal(app.currentLayer(), layer1);
  assert.equal(layer1.sheetBody.scrollTop, 96);
  assert.equal(layer1.removed, undefined);
  mountApp('<div class="app-shell"></div>');
  assert.equal(app.inserted, 1);
  assert.equal(app.currentLayer(), layer1);
  assert.equal(layer1.removed, undefined);
  assert.equal(layer1.sheetBody.scrollTop, 96);
  state.homeKey = 'featured';
  state.draft = JSON.parse(JSON.stringify(state.home.home.modules.featured));
  assert.equal(sheetKey(), 'module:featured');
  syncSheet({ focus: false });
  assert.equal(app.inserted, 2);
  assert.equal(layer1.removed, true);
  const layer2 = app.lastLayer;
  assert.notEqual(layer2, layer1);
  assert.equal(layer2.sheetBody.scrollTop, 0);
  closeSheet({ patch: false, restoreFocus: false });
  assert.equal(state.sheet, '');
  assert.equal(layer2.removed, true);
  assert.equal(app.currentLayer(), null);
  assert.equal(app.shell.hasAttribute('inert'), false);
  state.sheet = 'module'; state.homeKey = 'featured';
  state.draft = JSON.parse(JSON.stringify(state.home.home.modules.featured));
  syncSheet({ focus: false });
  assert.equal(app.inserted, 3);
  const layer3 = app.lastLayer;
  assert.notEqual(layer3, layer2);
  assert.equal(layer3.dataset.sheetKey, 'module:featured');
  state.screen = 'products'; state.sheet = 'product'; state.draft = { id: 'p1' };
  assert.equal(sheetKey(), 'product:p1');
  state.draft = {};
  assert.equal(sheetKey(), 'product:new');
  state.sheet = 'product-menu'; state.productMenuId = 'p2';
  assert.equal(sheetKey(), 'product-menu:p2');
  state.sheet = 'contact';
  assert.equal(sheetKey(), 'contact');
  state.sheet = '';
  assert.equal(sheetKey(), '');
});

test('cached home refresh keeps DOM untouched when signature matches and patches cards on change', async () => {
  const { cards, content } = homeFixtures({ business: true, categories: true, featured: true, factory: false, cooperation: false });
  const app = registryApp();
  app.register('.home-content', content);
  for (const [key, card] of Object.entries(cards)) app.register(`[data-module-card="${key}"]`, card);
  let pendingHome = null;
  const { state, loadHome, homeContentSignature, getRenderCalls } = fixture(path => {
    if (path === '/home') return pendingHome.promise;
    throw new Error('unexpected ' + path);
  }, { app });
  state.screen = 'home'; state.active = 'home';
  state.home = moduleHome(5);
  state.homeSignature = homeContentSignature(state.home);
  const originalHome = state.home;
  pendingHome = deferred();
  const first = loadHome();
  assert.equal(state.listLoading, false);
  assert.equal(getRenderCalls(), 0);
  assert.equal(content.htmlWrites.length, 0);
  pendingHome.resolve(moduleHome(9));
  await first;
  assert.equal(state.home, originalHome);
  assert.equal(state.home.dataVersion, 9);
  assert.equal(state.homeSignature, homeContentSignature(originalHome));
  assert.equal(content.htmlWrites.length, 0);
  assert.equal(getRenderCalls(), 0);
  const beforeBusiness = cards.business;
  pendingHome = deferred();
  const second = loadHome();
  const changed = moduleHome(10);
  changed.home.modules.business.enabled = false;
  pendingHome.resolve(changed);
  await second;
  assert.notEqual(state.home, originalHome);
  assert.equal(state.home.dataVersion, 10);
  assert.equal(state.homeSignature, homeContentSignature(changed));
  assert.equal(cards.business, beforeBusiness);
  assert.equal(cards.business.toggle.getAttribute('aria-checked'), 'false');
  assert.equal(cards.business.small.textContent, '已隐藏');
  assert.equal(content.htmlWrites.length, 0);
  assert.equal(getRenderCalls(), 0);
});

test('cached products refresh skips DOM when unchanged and patches only list on change', async () => {
  const list = htmlNode();
  const pills = fakeNode('div');
  const app = registryApp();
  app.register('[data-products-list]', list);
  app.register('.category-pills', pills);
  let pending = null;
  const { state, loadProducts, productsQueryKey, productsListSignatureOf, contentSignature, getRenderCalls } = fixture(path => {
    if (path.startsWith('/products?')) return pending.products.promise;
    if (path === '/categories') return pending.categories.promise;
    throw new Error('unexpected ' + path);
  }, { app });
  state.screen = 'products'; state.active = 'products';
  state.query = ''; state.categoryId = ''; state.archived = false; state.page = 1; state.limit = 20;
  const categories = [{ id: 'c1', name: '上衣' }];
  const items = [{ id: 'p1', name: '款式一', mediaIds: [], categoryId: 'c1', tagIds: [] }];
  state.categories = categories; state.products = items; state.total = 1;
  state.productsLoaded = true; state.productsKey = productsQueryKey();
  state.productsSignature = productsListSignatureOf(items, 1, categories);
  state.categoriesSignature = contentSignature(categories);
  pills.dataset.pillSignature = state.categoriesSignature;
  const originalProducts = state.products;
  pending = { products: deferred(), categories: deferred() };
  const first = loadProducts();
  assert.equal(state.listLoading, false);
  assert.equal(getRenderCalls(), 0);
  pending.products.resolve({ items: items.map(item => ({ ...item })), total: 1 });
  pending.categories.resolve({ items: categories.map(item => ({ ...item })) });
  await first;
  assert.equal(state.products, originalProducts);
  assert.equal(list.htmlWrites.length, 0);
  assert.equal(getRenderCalls(), 0);
  pending = { products: deferred(), categories: deferred() };
  const second = loadProducts();
  pending.products.resolve({ items: [{ ...items[0], name: '新款' }], total: 1 });
  pending.categories.resolve({ items: [{ ...categories[0] }] });
  await second;
  assert.equal(state.products[0].name, '新款');
  assert.equal(list.htmlWrites.length, 1);
  assert.match(list.htmlWrites[0], /新款/);
  assert.equal(getRenderCalls(), 0);
});

test('cached contact refresh keeps edited draft and upload queue', async () => {
  const content = htmlNode();
  const app = registryApp();
  app.register('.contact-content', content);
  const contactDeferred = deferred();
  const { state, loadContact, contactContentSignature, getRenderCalls } = fixture(path => {
    if (path === '/contact') return contactDeferred.promise;
    if (path === '/home') return Promise.resolve(moduleHome(5));
    if (path === '/card') return Promise.resolve({ questionnaire: { enabled: false, fields: [] } });
    if (path === '/notifications') return Promise.resolve({ mode: 'none', enabled: false, revision: null, groupName: '' });
    throw new Error('unexpected ' + path);
  }, { app });
  state.screen = 'contact'; state.active = 'contact';
  const contact = { name: '林然', phone: '13800000000', wechatId: 'wx', address: '地址', qrMediaId: 'qr' };
  state.contact = contact;
  state.contactHome = moduleHome(5);
  state.cardData = { questionnaire: { enabled: false, fields: [] } };
  state.cardNotification = { mode: 'none', enabled: false, revision: null, groupName: '' };
  state.contactSignature = contactContentSignature(contact, state.contactHome, state.cardData, state.cardNotification);
  state.draft = { name: '林然', phone: '13900000000', wechatId: 'wx', address: '地址', qrMediaId: 'qr' };
  state.dirty = true; state.sheet = 'contact';
  const draft = state.draft;
  const queue = { disposed: false, dispose() { this.disposed = true; } };
  state.queues.set('contact-qr', queue);
  const pending = loadContact();
  assert.equal(state.listLoading, false);
  assert.equal(getRenderCalls(), 0);
  contactDeferred.resolve({ ...contact, phone: '13811111111' });
  await pending;
  assert.equal(state.contact.phone, '13811111111');
  assert.equal(state.draft, draft);
  assert.equal(state.draft.phone, '13900000000');
  assert.equal(state.queues.get('contact-qr'), queue);
  assert.equal(queue.disposed, false);
  assert.equal(content.htmlWrites.length, 1);
  assert.equal(getRenderCalls(), 0);
});

test('cached card refresh keeps poster and skips DOM writes when unchanged', async () => {
  const frame = htmlNode();
  const cardContent = htmlNode();
  const app = registryApp();
  app.register('.card-poster-frame', frame);
  app.register('.card-content', cardContent);
  const cardDeferred = deferred();
  const { state, loadCard, cardContentSignature, cardPosterInputSignatureOf, getRenderCalls } = fixture(path => {
    if (path === '/card') return cardDeferred.promise;
    if (path === '/home') return Promise.resolve(moduleHome(5));
    if (path === '/contact') return Promise.resolve({ name: '林然', phone: '13800000000', wechatId: 'wx', address: '地址', qrMediaId: 'qr' });
    if (path === '/categories') return Promise.resolve({ items: [] });
    if (path.startsWith('/products?')) return Promise.resolve({ items: [], total: 0 });
    throw new Error('unexpected ' + path);
  }, { app });
  state.screen = 'card'; state.active = 'card';
  const card = { slug: 's1', posterStyle: 'minimal', accessEnabled: true, tags: [{ id: 'new', name: '新款', count: 0 }, { id: 'hot', name: '热销', count: 0 }], showcase: { version: 2, columns: { new: { mode: 'all', productIds: [] }, hot: { mode: 'all', productIds: [] } } }, questionnaire: { enabled: false, fields: [] } };
  const home = moduleHome(5);
  const contact = { name: '林然', phone: '13800000000', wechatId: 'wx', address: '地址', qrMediaId: 'qr' };
  state.cardData = card; state.cardHome = home; state.cardContact = contact; state.cardProducts = [];
  state.cardPoster = 'data:image/png;base64,POSTER';
  state.cardPosterLoading = false; state.cardPosterError = ''; state.cardLoading = false; state.cardError = '';
  state.cardSignature = cardContentSignature(card, home, contact, []);
  state.cardPosterInputSignature = cardPosterInputSignatureOf();
  const originalCard = state.cardData;
  const pending = loadCard();
  assert.equal(state.cardPoster, 'data:image/png;base64,POSTER');
  assert.equal(state.cardLoading, false);
  cardDeferred.resolve(JSON.parse(JSON.stringify(card)));
  await pending;
  assert.equal(state.cardData, originalCard);
  assert.equal(state.cardPoster, 'data:image/png;base64,POSTER');
  assert.equal(state.cardPosterLoading, false);
  assert.equal(frame.htmlWrites.length, 0);
  assert.equal(cardContent.htmlWrites.length, 0);
  assert.equal(getRenderCalls(), 0);
});

test('clearPrivate clears cached signatures, data and DOM', () => {
  const layer = fakeNode('div');
  const app = registryApp();
  app.register('.sheet-layer', layer);
  const { state, clearPrivate } = fixture(() => Promise.resolve({}), { app });
  state.merchant = { id: 'scope-one' };
  state.screen = 'home';
  state.homeSignature = 'sig'; state.productsLoaded = true; state.productsKey = 'k';
  state.productsSignature = 'ps'; state.categoriesSignature = 'cs';
  state.contactSignature = 'cts'; state.cardSignature = 'cds'; state.cardPosterInputSignature = 'cps';
  state.home = moduleHome(5); state.contact = { phone: '138' }; state.cardData = { slug: 's' };
  state.sheet = 'module'; state.draft = { name: 'x' };
  clearPrivate();
  assert.equal(state.screen, 'login');
  assert.equal(state.merchant, null);
  for (const field of ['homeSignature', 'productsKey', 'productsSignature', 'categoriesSignature', 'contactSignature', 'cardSignature', 'cardPosterInputSignature']) {
    assert.equal(state[field], '');
  }
  assert.equal(state.productsLoaded, false);
  assert.equal(state.home, null);
  assert.equal(state.contact, null);
  assert.equal(state.cardData, null);
  assert.equal(state.sheet, '');
  assert.equal(state.draft, null);
  assert.equal(layer.removed, true);
  assert.equal(app.innerHTML, '');
});

test('late cached refresh does not write state or DOM after screen switch or clearPrivate', async () => {
  const { cards, content } = homeFixtures({ business: true, categories: true, featured: true, factory: false, cooperation: false });
  const app = registryApp();
  app.register('.home-content', content);
  for (const [key, card] of Object.entries(cards)) app.register(`[data-module-card="${key}"]`, card);
  let pendingHome = deferred();
  const { state, loadHome, homeContentSignature, getRenderCalls, clearPrivate } = fixture(path => {
    if (path === '/home') return pendingHome.promise;
    throw new Error('unexpected ' + path);
  }, { app });
  state.screen = 'home'; state.active = 'home';
  state.home = moduleHome(5);
  state.homeSignature = homeContentSignature(state.home);
  const original = state.home;
  const first = loadHome();
  state.screen = 'contact'; state.active = 'contact';
  const changed = moduleHome(9);
  changed.home.modules.business.enabled = false;
  pendingHome.resolve(changed);
  await first;
  assert.equal(state.home, original);
  assert.equal(state.home.home.modules.business.enabled, true);
  assert.equal(cards.business.toggle.getAttribute('aria-checked'), 'true');
  assert.equal(content.htmlWrites.length, 0);
  assert.equal(getRenderCalls(), 0);
  state.screen = 'home'; state.active = 'home';
  pendingHome = deferred();
  const second = loadHome();
  clearPrivate();
  pendingHome.resolve(changed);
  await second;
  assert.equal(state.home, null);
  assert.equal(state.screen, 'login');
  assert.equal(cards.business.toggle.getAttribute('aria-checked'), 'true');
  assert.equal(content.htmlWrites.length, 0);
});

test('notification drawer accordion defaults collapsed and toggles without rebuilding dialog', async () => {
  const dialogRoot = autoDialogRoot();
  const settings = { mode: 'none', enabled: false, groupName: '', revision: null, status: 'unbound', lastTestResult: null };
  let putResult = null;
  let putBody = null;
  const { state, openNotificationPanel, getRenderCalls } = fixture((path, options = {}) => {
    if (path === '/notifications' && (!options.method || options.method === 'GET')) return Promise.resolve(settings);
    if (path === '/notifications' && options.method === 'PUT') { putBody = options.body; return Promise.resolve(putResult); }
    throw new Error('unexpected ' + path);
  }, { dialogRoot });
  state.screen = 'contact'; state.active = 'contact';
  state.merchant = { id: 'scope-one', name: '测试品牌' };
  state.cardData = { slug: 's1', posterStyle: 'minimal', accessEnabled: true, tags: [{ id: 'new', name: '新款', count: 0 }, { id: 'hot', name: '热销', count: 0 }], showcase: { version: 2, columns: { new: { mode: 'all', productIds: [] }, hot: { mode: 'all', productIds: [] } } }, questionnaire: { enabled: false, fields: [{ label: '您的称呼' }] } };
  state.cardHome = null; state.cardProducts = [];
  openNotificationPanel();
  await new Promise(setImmediate);
  const body = dialogRoot.querySelector('.dialog-body');
  const rendered = body.innerHTML;
  assert.match(rendered, /data-notification-accordion="bind" aria-expanded="false"/);
  assert.match(rendered, /data-notification-accordion="example" aria-expanded="false"/);
  assert.match(rendered, /data-notification-panel="bind" data-open="false"[^>]*inert aria-hidden="true"/);
  assert.match(rendered, /data-notification-panel="example" data-open="false"[^>]*inert aria-hidden="true"/);
  assert.match(rendered, /data-notification-status-chip>未绑定企业微信群</);
  assert.match(rendered, /Webhook/);
  const bodyWriteCount = dialogRoot.bodyWrites.length;
  const htmlWriteCount = dialogRoot.htmlWrites.length;
  const triggerBind = dialogRoot.querySelector('[data-notification-accordion="bind"]');
  const panelBind = dialogRoot.querySelector('[data-notification-panel="bind"]');
  const triggerExample = dialogRoot.querySelector('[data-notification-accordion="example"]');
  const panelExample = dialogRoot.querySelector('[data-notification-panel="example"]');
  body.scrollTop = 64;
  clickDialog(dialogRoot, dialogButton({ notificationAccordion: 'bind' }));
  assert.equal(triggerBind.getAttribute('aria-expanded'), 'true');
  assert.equal(panelBind.dataset.open, 'true');
  assert.equal(panelBind.hasAttribute('inert'), false);
  assert.equal(panelBind.hasAttribute('aria-hidden'), false);
  assert.equal(triggerExample.getAttribute('aria-expanded'), null);
  assert.equal(body.scrollTop, 64);
  assert.equal(dialogRoot.bodyWrites.length, bodyWriteCount);
  assert.equal(dialogRoot.htmlWrites.length, htmlWriteCount);
  clickDialog(dialogRoot, dialogButton({ notificationAccordion: 'bind' }));
  assert.equal(triggerBind.getAttribute('aria-expanded'), 'false');
  assert.equal(panelBind.dataset.open, 'false');
  assert.equal(panelBind.hasAttribute('inert'), true);
  assert.equal(panelBind.hasAttribute('aria-hidden'), true);
  clickDialog(dialogRoot, dialogButton({ notificationAccordion: 'example' }));
  assert.equal(triggerExample.getAttribute('aria-expanded'), 'true');
  assert.equal(panelExample.dataset.open, 'true');
  assert.equal(panelExample.hasAttribute('inert'), false);
  const groupNode = dialogRoot.querySelector('[data-notification-group]');
  const errorNode = dialogRoot.querySelector('[data-panel-error]');
  clickDialog(dialogRoot, dialogButton({ notificationSave: '' }));
  assert.equal(triggerBind.getAttribute('aria-expanded'), 'true');
  assert.equal(panelBind.dataset.open, 'true');
  assert.equal(errorNode.hidden, false);
  assert.match(errorNode.textContent, /请填写接收群名称/);
  assert.equal(groupNode.focused, true);
  assert.equal(dialogRoot.bodyWrites.length, bodyWriteCount);
  dialogRoot.inputHandler({ target: { dataset: { notificationGroup: '' }, value: '客服群' } });
  dialogRoot.inputHandler({ target: { dataset: { notificationWebhook: '' }, value: 'https://example.invalid/webhook' } });
  putResult = { mode: 'wecom', revision: 'r2', enabled: false, groupName: '客服群', status: 'unverified', lastTestResult: null };
  clickDialog(dialogRoot, dialogButton({ notificationSave: '' }));
  await new Promise(setImmediate);
  assert.equal(putBody.mode, 'wecom');
  assert.equal(putBody.groupName, '客服群');
  assert.equal(putBody.webhookUrl, 'https://example.invalid/webhook');
  assert.equal(state.cardNotification, putResult);
  assert.equal(dialogRoot.bodyWrites.length, bodyWriteCount);
  assert.equal(dialogRoot.htmlWrites.length, htmlWriteCount);
  assert.equal(dialogRoot.querySelector('[data-notification-status-chip]').textContent, '待测试');
  const noticeNode = dialogRoot.querySelector('[data-notification-notice]');
  assert.equal(noticeNode.hidden, false);
  assert.match(noticeNode.textContent, /企业微信群已绑定/);
  assert.equal(triggerBind.getAttribute('aria-expanded'), 'true');
  assert.equal(groupNode.value, '客服群');
  assert.equal(getRenderCalls(), 0);
});

test('contact and card screens use centered brand header and cleaned entry/account markup', () => {
  const app = registryApp();
  const { state, renderContact, renderCard } = fixture(() => Promise.resolve({}), { app });
  state.merchant = { id: 'scope-one', name: '林然工作室' };
  state.screen = 'contact'; state.active = 'contact';
  state.contact = { name: '林然', phone: '13800000000', wechatId: 'wx', address: '地址', qrMediaId: 'qr' };
  state.contactHome = moduleHome(5);
  state.cardData = { questionnaire: { enabled: true, fields: [] } };
  state.cardNotification = { mode: 'wecom', revision: 'r1', enabled: true, groupName: '客服群' };
  state.listLoading = false; state.listError = '';
  renderContact();
  const contactHtml = app.innerHTML;
  assert.ok(contactHtml.includes('<header class="app-header home-header">'));
  assert.ok(contactHtml.includes('header-center merchant-name'));
  assert.ok(contactHtml.includes('>林然工作室</h1>'));
  assert.ok(!contactHtml.includes('class="page-title"'));
  assert.ok(contactHtml.includes('data-preview-screen="contact"'));
  assert.ok(!contactHtml.includes('修改电话、微信、地址与二维码'));
  assert.ok(!contactHtml.includes('解锁联系方式前需填写'));
  assert.ok(!contactHtml.includes('企业微信群实时提醒'));
  assert.ok(contactHtml.includes('/admin/assets/lucide/pencil.svg'));
  assert.ok(contactHtml.includes('/admin/assets/lucide/sliders-horizontal.svg'));
  assert.ok(contactHtml.includes('/admin/assets/lucide/send.svg'));
  assert.ok(contactHtml.includes('<span class="rule-copy"><strong>访客问卷设置</strong></span>'));
  assert.ok(contactHtml.includes('<span class="rule-copy"><strong>留言通知</strong></span>'));
  assert.match(contactHtml, /class="contact-qr-img"[^>]*loading="eager"[^>]*fetchpriority="high"[^>]*decoding="async"/);
  state.screen = 'card'; state.active = 'card';
  state.listLoading = false;
  state.cardData = { slug: 'demo', posterStyle: 'minimal', accessEnabled: true, tags: [{ id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 1 }], showcase: { version: 2, columns: { new: { mode: 'selected', productIds: ['p1'] }, hot: { mode: 'selected', productIds: ['p1'] } } }, questionnaire: { enabled: false, fields: [] } };
  state.cardProducts = [{ id: 'p1', name: '款式一', tagIds: ['t1'], mediaIds: [], categoryId: null, archived: false }];
  state.cardPoster = 'data:image/png;base64,AAA';
  state.cardPosterLoading = false; state.cardPosterError = ''; state.cardStyleBusy = false; state.cardAccessBusy = false;
  renderCard();
  const cardHtml = app.innerHTML;
  assert.ok(cardHtml.includes('<header class="app-header home-header">'));
  assert.ok(cardHtml.includes('>林然工作室</h1>'));
  assert.ok(!cardHtml.includes('class="page-title"'));
  assert.ok(cardHtml.includes('data-action="card-account"'));
  assert.ok(cardHtml.includes('aria-label="当前账号"'));
  assert.ok(cardHtml.includes('aria-haspopup="dialog"'));
  assert.ok(cardHtml.includes('/admin/assets/lucide/user.svg'));
  assert.ok(!cardHtml.includes('data-preview-screen'));
  assert.ok(!cardHtml.includes('preview-pill'));
  assert.ok(!cardHtml.includes('data-account-phone'));
  assert.ok(!cardHtml.includes('data-action="logout"'));
  assert.ok(!cardHtml.includes('退出登录'));
  assert.ok(cardHtml.includes('对外展示设置'));
  assert.ok(cardHtml.includes('2 个栏目 · 共展示 1 款'));
  assert.match(cardHtml, /data-rule-summary>1 款</);
  assert.match(cardHtml, /data-card-poster-preview[^>]*width="750" height="1200" loading="eager" fetchpriority="high" decoding="async"/);
  assert.ok(!source.includes('accountLabel'));
  assert.ok(!source.includes('simpleHeader'));
  assert.ok(!/function logout\(/.test(source));
  assert.ok(!/data-action="logout"/.test(source));
  assert.ok(source.includes("brandHeader('contact'"));
  assert.ok(source.includes("brandHeader('home'"));
  assert.ok(source.includes("brandHeader('card'"));
  assert.ok(source.includes("api.request('/auth/logout', { method: 'POST', allowUnauthorized: true })"));
  assert.ok(source.includes('data-account-action="switch"'));
  assert.ok(source.includes('data-account-action="logout"'));
  assert.ok(source.includes('data-account-phone'));
  assert.ok(source.includes('data-account-brand'));
  assert.ok(source.includes('data-notification-accordion'));
  assert.ok(!styleSource.includes('.card-account'));
  assert.ok(!styleSource.includes('.account-phone'));
  assert.ok(!styleSource.includes('.logout-btn'));
  assert.ok(!styleSource.includes('.entry-copy small'));
  assert.ok(styleSource.includes('.account-entry'));
  assert.ok(styleSource.includes('.account-entry-inner'));
  assert.ok(styleSource.includes('.account-drawer'));
  assert.ok(styleSource.includes('.account-switch'));
  assert.ok(styleSource.includes('.account-logout'));
  assert.ok(styleSource.includes('.accordion-panel'));
  assert.ok(styleSource.includes('.accordion-trigger'));
  assert.ok(styleSource.includes('[data-products-list]'));
  assert.ok(styleSource.includes('prefers-reduced-motion'));
});

test('only the card tab header uses the account entry while the first three tabs keep the preview pill', () => {
  const app = registryApp();
  const { state, brandHeader } = fixture(() => Promise.resolve({}), { app });
  state.merchant = { id: 'scope-one', name: '林然工作室' };
  for (const screen of ['home', 'products', 'contact']) {
    const html = brandHeader(screen, '预览');
    assert.ok(html.includes('class="preview-pill"'), screen + ' keeps preview pill');
    assert.ok(html.includes(`data-preview-screen="${screen}"`), screen + ' preview screen');
    assert.ok(!html.includes('data-action="card-account"'), screen + ' must not show account entry');
  }
  const cardHtml = brandHeader('card', '');
  assert.ok(cardHtml.includes('class="account-entry"'));
  assert.ok(cardHtml.includes('data-action="card-account"'));
  assert.ok(cardHtml.includes('aria-label="当前账号"'));
  assert.ok(cardHtml.includes('aria-haspopup="dialog"'));
  assert.ok(cardHtml.includes('/admin/assets/lucide/user.svg'));
  assert.ok(!cardHtml.includes('preview-pill'));
  assert.ok(!cardHtml.includes('data-preview-screen'));
});

function accountDocument({ app, dialogRoot, toastNode, accountButton = null, onKeydown = null }) {
  return {
    querySelector(selector) {
      if (selector === '#app') return app;
      if (selector === '#dialog-root') return dialogRoot;
      if (selector === '#toast') return toastNode;
      if (selector === '[data-action="card-account"]' && accountButton) return accountButton;
      return fakeNode('div');
    },
    ...(onKeydown ? { addEventListener(type, handler) { if (type === 'keydown') onKeydown(handler); } } : {}),
  };
}

test('account drawer shows phone and brand in a compact bottom drawer and restores focus on close paths', () => {
  const app = registryApp();
  const dialogRoot = autoDialogRoot();
  const accountButton = fakeNode('button');
  const toastNode = fakeNode('div');
  let keydownHandler = null;
  const { state, openAccountPanel } = fixture(() => Promise.resolve({}), {
    app, dialogRoot,
    document: accountDocument({ app, dialogRoot, toastNode, accountButton, onKeydown: handler => { keydownHandler = handler; } }),
  });
  state.screen = 'card'; state.active = 'card';
  state.merchant = { id: 'scope-one', name: '林然工作室' };
  state.phone = '13800000000';
  openAccountPanel();
  const html = dialogRoot.htmlWrites.at(-1);
  assert.ok(html.includes('当前账号'));
  assert.ok(html.includes('dialog-drawer account-drawer'));
  assert.ok(html.includes('data-account-phone>13800000000'));
  assert.ok(html.includes('data-account-brand>林然工作室'));
  assert.ok(html.includes('data-account-action="switch"'));
  assert.ok(html.includes('data-account-action="logout"'));
  assert.ok(html.includes('切换账号'));
  assert.ok(html.includes('退出登录'));
  assert.equal(app.inert, true);
  clickDialog(dialogRoot, dialogButton({ dialogClose: '' }));
  assert.equal(accountButton.focused, true);
  assert.equal(app.inert, false);
  accountButton.focused = false;
  openAccountPanel();
  assert.equal(app.inert, true);
  keydownHandler({ key: 'Escape', preventDefault() {}, target: {} });
  assert.equal(accountButton.focused, true);
  assert.equal(app.inert, false);
  accountButton.focused = false;
  openAccountPanel();
  dialogRoot.clickHandler({ target: { closest: () => null, classList: { contains: name => name === 'dialog-mask' } } });
  assert.equal(accountButton.focused, true);
  assert.equal(app.inert, false);
});

for (const mode of ['switch', 'logout']) {
  test(`account ${mode} posts /auth/logout, clears session and returns to login`, async () => {
    const app = registryApp();
    const dialogRoot = autoDialogRoot();
    const phoneInput = fakeNode('input');
    const toastNode = fakeNode('div');
    const removedKeys = [];
    app.register('#login-form [name=phone]', phoneInput);
    const requests = [];
    const { state, openAccountPanel, getRenderCalls } = fixture((path, options = {}) => {
      requests.push({ path, method: options.method || 'GET', allowUnauthorized: options.allowUnauthorized });
      if (path === '/auth/logout') return Promise.resolve(null);
      throw new Error('unexpected ' + path);
    }, {
      app, dialogRoot,
      document: accountDocument({ app, dialogRoot, toastNode }),
      context: { localStorage: { getItem() { return null; }, removeItem(key) { removedKeys.push(key); } } },
    });
    state.screen = 'card'; state.active = 'card';
    state.merchant = { id: 'scope-one', name: '林然工作室' };
    state.phone = '13800000000';
    state.cardPoster = 'data:image/png;base64,OLD';
    state.cardData = { slug: 'demo' };
    openAccountPanel();
    clickDialog(dialogRoot, dialogButton({ accountAction: mode }));
    await new Promise(setImmediate);
    assert.deepEqual(requests, [{ path: '/auth/logout', method: 'POST', allowUnauthorized: true }]);
    assert.equal(getRenderCalls(), 1);
    assert.equal(state.screen, 'login');
    assert.equal(state.merchant, null);
    assert.equal(state.phone, '');
    assert.equal(state.cardPoster, '');
    assert.equal(state.cardData, null);
    assert.equal(app.inert, false);
    assert.equal(dialogRoot.htmlWrites.at(-1), '');
    assert.ok(removedKeys.includes('card-mobile-phone'), 'stored phone is cleared');
    if (mode === 'switch') {
      assert.equal(phoneInput.focused, true);
      assert.notEqual(toastNode.textContent, '已退出登录');
    } else {
      assert.equal(toastNode.textContent, '已退出登录');
      assert.notEqual(phoneInput.focused, true);
    }
  });
}

test('account logout treats 401 as an expired session and clears local state even after the dialog changes', async () => {
  const app = registryApp();
  const dialogRoot = autoDialogRoot();
  const toastNode = fakeNode('div');
  const requests = [];
  const pending = deferred();
  const { state, openAccountPanel, getRenderCalls } = fixture((path, options = {}) => {
    requests.push({ path, method: options.method || 'GET', allowUnauthorized: options.allowUnauthorized });
    if (path === '/auth/logout') return pending.promise;
    throw new Error('unexpected ' + path);
  }, {
    app, dialogRoot,
    document: accountDocument({ app, dialogRoot, toastNode }),
  });
  state.screen = 'card'; state.active = 'card';
  state.merchant = { id: 'scope-one', name: '林然工作室' };
  state.phone = '13800000000';
  openAccountPanel();
  clickDialog(dialogRoot, dialogButton({ accountAction: 'logout' }));
  assert.equal(requests.length, 1);
  openAccountPanel();
  pending.reject(mobileError(401, 'unauthorized', '登录已失效，请重新登录。'));
  await new Promise(setImmediate);
  assert.deepEqual(requests, [{ path: '/auth/logout', method: 'POST', allowUnauthorized: true }]);
  assert.equal(getRenderCalls(), 1);
  assert.equal(state.screen, 'login');
  assert.equal(state.merchant, null);
  assert.equal(state.phone, '');
  assert.equal(app.inert, false);
  assert.equal(toastNode.textContent, '已退出登录');
});

test('account logout keeps the drawer open with actionable errors on 500 and network failure, then retries', async () => {
  const app = registryApp();
  const dialogRoot = autoDialogRoot();
  const toastNode = fakeNode('div');
  const requests = [];
  let attempts = 0;
  const { state, openAccountPanel, getRenderCalls } = fixture((path, options = {}) => {
    requests.push({ path, method: options.method || 'GET', allowUnauthorized: options.allowUnauthorized });
    if (path === '/auth/logout') {
      attempts++;
      if (attempts === 1) return Promise.reject(mobileError(500, 'server_error', '服务暂不可用，请稍后重试。'));
      if (attempts === 2) return Promise.reject(mobileError(0, 'network_error', '连接失败，请检查网络后重试。'));
      return Promise.resolve(null);
    }
    throw new Error('unexpected ' + path);
  }, {
    app, dialogRoot,
    document: accountDocument({ app, dialogRoot, toastNode }),
  });
  state.screen = 'card'; state.active = 'card';
  state.merchant = { id: 'scope-one', name: '林然工作室' };
  state.phone = '13800000000';
  openAccountPanel();
  const writesBefore = dialogRoot.htmlWrites.length;
  clickDialog(dialogRoot, dialogButton({ accountAction: 'logout' }));
  await new Promise(setImmediate);
  assert.equal(attempts, 1);
  assert.equal(getRenderCalls(), 0);
  assert.equal(state.screen, 'card');
  assert.equal(state.merchant.id, 'scope-one');
  assert.equal(dialogRoot.htmlWrites.length, writesBefore, 'drawer is not rebuilt on failure');
  let errorNode = dialogRoot.querySelector('[data-panel-error]');
  assert.equal(errorNode.hidden, false);
  assert.match(errorNode.textContent, /服务暂不可用/);
  clickDialog(dialogRoot, dialogButton({ accountAction: 'switch' }));
  await new Promise(setImmediate);
  assert.equal(attempts, 2);
  assert.equal(getRenderCalls(), 0);
  assert.equal(state.screen, 'card');
  assert.equal(dialogRoot.htmlWrites.length, writesBefore);
  errorNode = dialogRoot.querySelector('[data-panel-error]');
  assert.equal(errorNode.hidden, false);
  assert.match(errorNode.textContent, /连接失败/);
  clickDialog(dialogRoot, dialogButton({ accountAction: 'logout' }));
  await new Promise(setImmediate);
  assert.equal(attempts, 3);
  assert.equal(getRenderCalls(), 1);
  assert.equal(state.screen, 'login');
  assert.equal(state.merchant, null);
});

test('account drawer ignores duplicate clicks while busy and drops a late response from a replaced dialog', async () => {
  const app = registryApp();
  const dialogRoot = autoDialogRoot();
  const toastNode = fakeNode('div');
  const requests = [];
  let pending = deferred();
  const { state, openAccountPanel, getRenderCalls } = fixture((path, options = {}) => {
    requests.push({ path, method: options.method || 'GET', allowUnauthorized: options.allowUnauthorized });
    if (path === '/auth/logout') return pending.promise;
    throw new Error('unexpected ' + path);
  }, {
    app, dialogRoot,
    document: accountDocument({ app, dialogRoot, toastNode }),
  });
  state.screen = 'card'; state.active = 'card';
  state.merchant = { id: 'scope-one', name: '林然工作室' };
  state.phone = '13800000000';
  openAccountPanel();
  clickDialog(dialogRoot, dialogButton({ accountAction: 'logout' }));
  assert.equal(requests.length, 1);
  clickDialog(dialogRoot, dialogButton({ accountAction: 'switch' }));
  assert.equal(requests.length, 1, 'duplicate click is ignored while busy');
  openAccountPanel();
  pending.resolve(null);
  await new Promise(setImmediate);
  assert.equal(getRenderCalls(), 0);
  assert.equal(state.screen, 'card');
  assert.equal(state.merchant.id, 'scope-one');
  assert.equal(app.inert, true);
  pending = deferred();
  clickDialog(dialogRoot, dialogButton({ accountAction: 'logout' }));
  assert.equal(requests.length, 2);
  pending.resolve(null);
  await new Promise(setImmediate);
  assert.equal(getRenderCalls(), 1);
  assert.equal(state.screen, 'login');
  assert.equal(state.merchant, null);
});

test('account drawer returns silently on AbortError without clearing the session', async () => {
  const app = registryApp();
  const dialogRoot = autoDialogRoot();
  const toastNode = fakeNode('div');
  const { state, openAccountPanel, getRenderCalls } = fixture((path) => {
    if (path === '/auth/logout') return Promise.reject(new DOMException('已取消', 'AbortError'));
    throw new Error('unexpected ' + path);
  }, {
    app, dialogRoot,
    document: accountDocument({ app, dialogRoot, toastNode }),
  });
  state.screen = 'card'; state.active = 'card';
  state.merchant = { id: 'scope-one', name: '林然工作室' };
  state.phone = '13800000000';
  openAccountPanel();
  clickDialog(dialogRoot, dialogButton({ accountAction: 'logout' }));
  await new Promise(setImmediate);
  assert.equal(getRenderCalls(), 0);
  assert.equal(state.screen, 'card');
  assert.equal(state.merchant.id, 'scope-one');
  assert.equal(state.phone, '13800000000');
  assert.equal(dialogRoot.querySelector('[data-panel-error]').textContent, '');
});

function showcaseRowButton(dataset) {
  const button = dialogButton(dataset);
  const visual = fakeNode('span');
  const stateNode = fakeNode('span');
  button.querySelector = selector => selector === '.checkbox-visual' ? visual : selector === '.showcase-row-state' ? stateNode : null;
  button.visual = visual; button.stateNode = stateNode;
  return button;
}
function showcaseAllButton(dataset = {}) {
  const button = dialogButton(dataset);
  const visual = fakeNode('span');
  button.querySelector = selector => selector === '.checkbox-visual' ? visual : null;
  button.visual = visual;
  return button;
}

test('showcase drawer renders v2 columns, filters by category, selects all with mixed state and keeps columns independent', () => {
  const app = registryApp();
  const dialogRoot = autoDialogRoot();
  const toastNode = fakeNode('div');
  const { state, openShowcasePanel, getRenderCalls } = fixture(() => Promise.resolve({}), {
    app, dialogRoot,
    document: accountDocument({ app, dialogRoot, toastNode }),
  });
  state.screen = 'card'; state.active = 'card';
  state.merchant = { id: 'scope-one', name: '林然工作室' };
  state.cardData = {
    slug: 'demo', posterStyle: 'minimal', accessEnabled: true,
    tags: [{ id: 'new', name: '新款', count: 3 }, { id: 'hot', name: '热销', count: 1 }],
    showcase: { version: 2, columns: { new: { mode: 'all', productIds: [] }, hot: { mode: 'selected', productIds: ['p2', 'archived-9'] } } },
    questionnaire: { enabled: false, fields: [] },
  };
  state.cardCategories = [{ id: 'c1', name: '上衣' }, { id: 'c2', name: '裤装' }, { id: 'c3', name: '裙装' }];
  state.cardProducts = [
    { id: 'p1', name: '款式一', sku: 'A01', mediaIds: ['m1'], categoryId: 'c1', archived: false },
    { id: 'p2', name: '款式二', sku: '', mediaIds: [], categoryId: 'c2', archived: false },
    { id: 'p3', name: '款式三', sku: 'C03', mediaIds: [], categoryId: 'c1', archived: false },
    { id: 'p4', name: '下架款', sku: '', mediaIds: [], categoryId: 'c1', archived: true },
  ];
  openShowcasePanel();
  const html = dialogRoot.htmlWrites.at(-1);
  assert.ok(html.includes('展示栏目'));
  assert.ok(html.includes('按栏目勾选对外展示款式'));
  assert.ok(html.indexOf('data-showcase-column="new"') < html.indexOf('data-showcase-column="hot"'));
  assert.match(html, /data-showcase-column="new"[^>]*aria-selected="true"[^>]*><span class="showcase-column-inner">新款（3）<\/span>/);
  assert.match(html, /data-showcase-column="hot"[^>]*aria-selected="false"[^>]*><span class="showcase-column-inner">热销（1）<\/span>/);
  assert.ok(html.includes('data-showcase-category=""'));
  assert.ok(html.includes('data-showcase-category="c1"'));
  assert.ok(html.includes('data-showcase-category="c2"'));
  assert.ok(html.includes('data-showcase-category="c3"'));
  assert.ok(html.includes('全选当前分类款式'));
  assert.ok(html.includes('取消勾选可隐藏单款'));
  assert.match(html, /data-showcase-all=""[^>]*aria-checked="true"/);
  assert.ok(html.includes('data-showcase-product="new:p1"'));
  assert.ok(html.includes('data-showcase-product="new:p2"'));
  assert.ok(html.includes('data-showcase-product="new:p3"'));
  assert.ok(!html.includes('new:p4'));
  assert.ok(html.includes('NO. A01'));
  assert.match(html, /showcase-thumb[^>]*loading="lazy" decoding="async"/);
  assert.ok(html.includes('展示中'));
  assert.ok(!html.includes('data-showcase-reset'));
  assert.ok(!html.includes('重置'));
  assert.ok(!html.includes('data-tags='));
  assert.ok(!html.includes('showcase-tag-btn'));
  assert.match(html, /data-showcase-summary data-columns="2" data-products="3">已选展示 3 款</);
  assert.match(html, /data-showcase-save=""/);
  assert.equal(getRenderCalls(), 0);

  const body = dialogRoot.querySelector('.dialog-body');
  body.scrollTop = 120;
  const htmlWriteCount = dialogRoot.htmlWrites.length;
  const bodyWriteCount = dialogRoot.bodyWrites.length;
  const allNode = dialogRoot.querySelector('[data-showcase-all]');
  const allVisual = fakeNode('span');
  allNode.querySelector = selector => selector === '.checkbox-visual' ? allVisual : null;

  const catC1 = dialogButton({ showcaseCategory: 'c1' });
  clickDialog(dialogRoot, catC1);
  assert.equal(catC1.getAttribute('aria-pressed'), 'true');
  assert.equal(dialogRoot.querySelector('[data-showcase-category=""]').getAttribute('aria-pressed'), 'false');
  let listHtml = dialogRoot.querySelector('[data-showcase-list]').innerHTML;
  assert.ok(listHtml.includes('new:p1') && listHtml.includes('new:p3'));
  assert.ok(!listHtml.includes('new:p2'));
  assert.equal(body.scrollTop, 120);
  assert.equal(dialogRoot.htmlWrites.length, htmlWriteCount);
  assert.equal(dialogRoot.bodyWrites.length, bodyWriteCount);
  assert.equal(allNode.getAttribute('aria-checked'), 'true');

  const p1Row = showcaseRowButton({ showcaseProduct: 'new:p1' });
  clickDialog(dialogRoot, p1Row);
  assert.equal(p1Row.getAttribute('aria-checked'), 'false');
  assert.equal(p1Row.visual.classList.contains('is-checked'), false);
  assert.equal(p1Row.stateNode.textContent, '未展示');
  assert.equal(allNode.getAttribute('aria-checked'), 'mixed');
  assert.equal(allVisual.classList.contains('is-mixed'), true);
  assert.equal(allVisual.classList.contains('is-checked'), false);
  assert.equal(dialogRoot.querySelector('[data-showcase-column="new"]').textContent, '新款（2）');
  assert.equal(dialogRoot.querySelector('[data-showcase-summary]').textContent, '已选展示 2 款');
  assert.equal(dialogRoot.querySelector('[data-showcase-summary]').dataset.products, '2');
  assert.equal(body.scrollTop, 120);
  assert.equal(dialogRoot.htmlWrites.length, htmlWriteCount);

  const hotColumn = dialogButton({ showcaseColumn: 'hot' });
  clickDialog(dialogRoot, hotColumn);
  assert.equal(hotColumn.getAttribute('aria-selected'), 'true');
  assert.equal(dialogRoot.querySelector('[data-showcase-column="new"]').getAttribute('aria-selected'), 'false');
  listHtml = dialogRoot.querySelector('[data-showcase-list]').innerHTML;
  assert.ok(listHtml.includes('data-showcase-product="hot:p1"'));
  assert.ok(listHtml.includes('data-showcase-product="hot:p3"'));
  assert.ok(!listHtml.includes('hot:p2'));
  assert.match(listHtml, /data-showcase-product="hot:p1"[^>]*aria-checked="false"/);
  assert.equal(allNode.getAttribute('aria-checked'), 'false');
  assert.equal(body.scrollTop, 120);

  const allButton = showcaseAllButton({ showcaseAll: '' });
  clickDialog(dialogRoot, allButton);
  assert.equal(allButton.getAttribute('aria-checked'), 'true');
  assert.equal(allButton.visual.classList.contains('is-checked'), true);
  assert.equal(allButton.visual.classList.contains('is-mixed'), false);
  assert.equal(dialogRoot.querySelector('[data-showcase-column="hot"]').textContent, '热销（3）');
  assert.equal(dialogRoot.querySelector('[data-showcase-summary]').dataset.products, '3');

  const allButton2 = showcaseAllButton({ showcaseAll: '' });
  clickDialog(dialogRoot, allButton2);
  assert.equal(allButton2.getAttribute('aria-checked'), 'false');
  assert.equal(allButton2.visual.classList.contains('is-checked'), false);
  assert.equal(dialogRoot.querySelector('[data-showcase-column="hot"]').textContent, '热销（1）');
  assert.equal(dialogRoot.querySelector('[data-showcase-summary]').dataset.products, '2');

  const catAll = dialogButton({ showcaseCategory: '' });
  clickDialog(dialogRoot, catAll);
  assert.equal(catAll.getAttribute('aria-pressed'), 'true');
  assert.equal(allNode.getAttribute('aria-checked'), 'mixed');
  assert.equal(allVisual.classList.contains('is-mixed'), true);

  const mixedAll = showcaseAllButton({ showcaseAll: '' });
  clickDialog(dialogRoot, mixedAll);
  assert.equal(mixedAll.getAttribute('aria-checked'), 'false');
  assert.equal(dialogRoot.querySelector('[data-showcase-column="hot"]').textContent, '热销（0）');
  assert.equal(dialogRoot.querySelector('[data-showcase-summary]').dataset.products, '2');

  const newColumn = dialogButton({ showcaseColumn: 'new' });
  clickDialog(dialogRoot, newColumn);
  listHtml = dialogRoot.querySelector('[data-showcase-list]').innerHTML;
  assert.match(listHtml, /data-showcase-product="new:p1"[^>]*aria-checked="false"/);
  assert.match(listHtml, /data-showcase-product="new:p2"[^>]*aria-checked="true"/);
  assert.match(listHtml, /data-showcase-product="new:p3"[^>]*aria-checked="true"/);
  assert.equal(body.scrollTop, 120);

  const catEmpty = dialogButton({ showcaseCategory: 'c3' });
  clickDialog(dialogRoot, catEmpty);
  assert.equal(dialogRoot.querySelector('[data-showcase-list]').innerHTML.includes('该分类暂无上架款式'), true);
  assert.equal(allNode.getAttribute('aria-checked'), 'false');
  assert.equal(allNode.disabled, true);
  const emptyAll = showcaseAllButton({ showcaseAll: '' });
  clickDialog(dialogRoot, emptyAll);
  assert.equal(allNode.disabled, true);
  assert.equal(dialogRoot.htmlWrites.length, htmlWriteCount);
  assert.equal(dialogRoot.bodyWrites.length, bodyWriteCount);
  assert.equal(getRenderCalls(), 0);
});

test('showcase save sends v2 payload, keeps dialog on 409 and updates the card rule on success', async () => {
  const app = registryApp();
  const dialogRoot = autoDialogRoot();
  const toastNode = fakeNode('div');
  const focusNode = fakeNode('button');
  focusNode.isConnected = true;
  const puts = [];
  let responder = null;
  const { state, openShowcasePanel, getRenderCalls } = fixture((path, options = {}) => {
    if (path === '/card' && options.method === 'PUT') return responder(options.body);
    throw new Error('unexpected ' + path);
  }, {
    app, dialogRoot,
    document: { ...accountDocument({ app, dialogRoot, toastNode }), activeElement: focusNode },
  });
  state.screen = 'card'; state.active = 'card';
  state.merchant = { id: 'scope-one', name: '林然工作室' };
  const cardValue = {
    slug: 'demo', posterStyle: 'minimal', accessEnabled: true,
    tags: [{ id: 'new', name: '新品', count: 2 }, { id: 'hot', name: '畅销', count: 3 }],
    showcase: { version: 2, columns: { new: { mode: 'selected', productIds: ['p2', 'gone-1'] }, hot: { mode: 'all', productIds: [] } } },
    questionnaire: { enabled: false, fields: [] },
  };
  state.cardData = cardValue;
  state.cardSignature = 'old-signature';
  state.cardCategories = [{ id: 'c1', name: '上衣' }];
  const products = [
    { id: 'p1', name: '款式一', sku: '', mediaIds: [], categoryId: 'c1', archived: false },
    { id: 'p2', name: '款式二', sku: '', mediaIds: [], categoryId: 'c1', archived: false },
    { id: 'p3', name: '款式三', sku: '', mediaIds: [], categoryId: 'c1', archived: false },
  ];
  state.cardProducts = products;
  const small = fakeNode('small');
  const summaryRight = fakeNode('span');
  const ruleRow = fakeNode('button');
  ruleRow.querySelector = selector => selector === '.rule-copy small' ? small
    : selector === '.rule-right' ? { querySelector: name => name === '[data-rule-summary]' ? summaryRight : null } : null;
  app.register('[data-card-rule="showcase"]', ruleRow);

  openShowcasePanel();
  const html = dialogRoot.htmlWrites.at(-1);
  assert.match(html, /showcase-column-inner">新品（1）</);
  assert.match(html, /showcase-column-inner">畅销（3）</);
  assert.match(html, /data-products="3">已选展示 3 款</);

  clickDialog(dialogRoot, showcaseRowButton({ showcaseProduct: 'new:p1' }));
  clickDialog(dialogRoot, dialogButton({ showcaseColumn: 'hot' }));
  clickDialog(dialogRoot, showcaseRowButton({ showcaseProduct: 'hot:p2' }));

  const body = dialogRoot.querySelector('.dialog-body');
  body.scrollTop = 96;
  focusNode.focused = false;
  const htmlWriteCount = dialogRoot.htmlWrites.length;
  const bodyWriteCount = dialogRoot.bodyWrites.length;

  const firstSave = deferred();
  responder = payload => { puts.push(payload); return firstSave.promise; };
  const saveButton = dialogButton({ showcaseSave: '' });
  clickDialog(dialogRoot, saveButton);
  assert.equal(puts.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(puts[0])), {
    showcase: {
      version: 2,
      columns: {
        new: { mode: 'selected', productIds: ['p1', 'p2', 'gone-1'] },
        hot: { mode: 'selected', productIds: ['p1', 'p3'] },
      },
    },
  });
  assert.equal(saveButton.disabled, true);
  assert.match(saveButton.innerHTML, /spinner/);
  assert.match(saveButton.innerHTML, /保存中/);
  clickDialog(dialogRoot, dialogButton({ showcaseColumn: 'new' }));
  assert.equal(puts.length, 1, 'duplicate clicks are ignored while saving');

  firstSave.reject(mobileError(409, 'business_source_changed', '资料已更新，请重试当前操作。'));
  await new Promise(setImmediate);
  assert.equal(dialogRoot.htmlWrites.length, htmlWriteCount, 'dialog is not rebuilt or closed on 409');
  assert.equal(dialogRoot.bodyWrites.length, bodyWriteCount, 'dialog body is not rebuilt on 409');
  const errorNode = dialogRoot.querySelector('[data-panel-error]');
  assert.equal(errorNode.hidden, false);
  assert.match(errorNode.textContent, /资料已更新/);
  assert.equal(body.scrollTop, 96);
  assert.equal(saveButton.disabled, false);
  assert.equal(saveButton.innerHTML, '保存修改');
  assert.equal(focusNode.focused, true);
  assert.equal(dialogRoot.querySelector('[data-showcase-summary]').dataset.products, '3');
  assert.equal(state.cardData, cardValue);

  const secondSave = deferred();
  responder = payload => { puts.push(payload); return secondSave.promise; };
  clickDialog(dialogRoot, saveButton);
  assert.equal(puts.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(puts[1])), JSON.parse(JSON.stringify(puts[0])));
  assert.equal(saveButton.disabled, true);
  const returnedCard = { ...cardValue, showcase: puts[1].showcase };
  secondSave.resolve(returnedCard);
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.equal(dialogRoot.htmlWrites.at(-1), '');
  assert.equal(state.cardData, returnedCard);
  assert.notEqual(state.cardSignature, 'old-signature');
  assert.equal(state.cardProducts, products);
  assert.equal(toastNode.textContent, '对外展示设置已保存');
  assert.equal(small.textContent, '2 个栏目 · 共展示 3 款');
  assert.equal(summaryRight.textContent, '3 款');
  assert.equal(getRenderCalls(), 0);
});

test('showcase save keeps untouched all columns canonical with empty productIds', async () => {
  const app = registryApp();
  const dialogRoot = autoDialogRoot();
  const toastNode = fakeNode('div');
  const puts = [];
  const { state, openShowcasePanel } = fixture((path, options = {}) => {
    if (path === '/card' && options.method === 'PUT') {
      puts.push(options.body);
      return Promise.resolve({ slug: 'demo', posterStyle: 'minimal', accessEnabled: true, tags: [], showcase: options.body.showcase, questionnaire: { enabled: false, fields: [] } });
    }
    if (path === '/categories') return Promise.resolve({ items: [] });
    throw new Error('unexpected ' + path);
  }, { app, dialogRoot, document: accountDocument({ app, dialogRoot, toastNode }) });
  state.screen = 'card'; state.active = 'card';
  state.merchant = { id: 'scope-one' };
  state.cardData = {
    slug: 'demo', posterStyle: 'minimal', accessEnabled: true,
    tags: [{ id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 1 }],
    showcase: { version: 2, columns: { new: { mode: 'all', productIds: [] }, hot: { mode: 'all', productIds: [] } } },
    questionnaire: { enabled: false, fields: [] },
  };
  state.cardCategories = [];
  state.cardProducts = [{ id: 'p1', name: '款式一', sku: '', mediaIds: [], categoryId: 'c1', archived: false }];
  openShowcasePanel();
  clickDialog(dialogRoot, dialogButton({ showcaseColumn: 'hot' }));
  clickDialog(dialogRoot, dialogButton({ showcaseSave: '' }));
  await new Promise(setImmediate);
  assert.equal(puts.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(puts[0])), { showcase: { version: 2, columns: { new: { mode: 'all', productIds: [] }, hot: { mode: 'all', productIds: [] } } } });
  assert.equal(toastNode.textContent, '对外展示设置已保存');
  assert.equal(dialogRoot.htmlWrites.at(-1), '');
});

test('product drawer removes tag UI, never requests /tags and omits tagIds on save and featured actions', async () => {
  const app = sheetApp();
  const requests = [];
  let savedBody = null;
  let featuredBody = null;
  const { state, editProduct, productSheet, saveProduct, productMenuFeatured } = fixture((path, options = {}) => {
    requests.push({ path, method: options.method || 'GET', body: options.body });
    if (path === '/products/P1' && (!options.method || options.method === 'GET')) {
      return Promise.resolve({ product: { id: 'P1', name: '款式一', description: '简介', categoryId: 'c1', mediaIds: ['m1'], assets: [], sku: 'A01', tagIds: ['t1'], featured: false } });
    }
    if (path === '/products/P1' && options.method === 'PUT') { savedBody = options.body; return Promise.resolve({ product: { ...options.body, id: 'P1' } }); }
    if (path === '/products/P2' && (!options.method || options.method === 'GET')) {
      return Promise.resolve({ product: { id: 'P2', name: '款式二', description: '', categoryId: null, mediaIds: ['m2'], assets: [], sku: 'B02', tagIds: ['t1'], featured: false } });
    }
    if (path === '/products/P2' && options.method === 'PUT') { featuredBody = options.body; return Promise.resolve({ product: { ...options.body, id: 'P2' } }); }
    if (path === '/categories') return Promise.resolve({ items: [{ id: 'c1', name: '上衣' }] });
    if (path.startsWith('/products?')) return Promise.resolve({ items: [], total: 0 });
    throw new Error('unexpected ' + path);
  }, { app });
  state.screen = 'products'; state.active = 'products';
  state.merchant = { id: 'scope-one' };
  await editProduct('P1');
  assert.ok(requests.every(item => item.path !== '/tags'));
  assert.deepEqual(requests.map(item => item.path).sort(), ['/categories', '/products/P1']);
  const sheetHtml = productSheet();
  assert.ok(!sheetHtml.includes('展示标签'));
  assert.ok(!sheetHtml.includes('data-tags-section'));
  assert.ok(!sheetHtml.includes('data-product-tag'));
  assert.ok(!sheetHtml.includes('data-action="new-tag"'));
  assert.ok(!sheetHtml.includes('新建标签'));
  assert.ok(sheetHtml.includes('款式名称'));
  assert.ok(sheetHtml.includes('款式简介'));
  assert.ok(sheetHtml.includes('设为主打'));
  assert.ok(sheetHtml.includes('data-product-category-choice="c1"'));
  assert.deepEqual(Array.from(state.draft.tagIds), ['t1'], 'legacy tagIds remain readable from server DTO');
  state.draft.name = '款式一改';
  await saveProduct();
  assert.ok(requests.every(item => item.path !== '/tags'));
  assert.ok(savedBody, 'product save request');
  assert.equal('tagIds' in savedBody, false, 'product save omits tagIds');
  assert.equal(savedBody.name, '款式一改');
  assert.equal(savedBody.description, '简介');
  assert.equal(savedBody.categoryId, 'c1');
  assert.deepEqual(Array.from(savedBody.mediaIds), ['m1']);
  assert.equal(savedBody.featured, false);
  assert.equal(savedBody.sku, 'A01');

  state.products = [{ id: 'P2', name: '款式二', description: '', categoryId: null, mediaIds: ['m2'], sku: 'B02', archived: false, featured: false, tagIds: ['t1'] }];
  state.sheet = 'product-menu'; state.productMenuId = 'P2';
  await productMenuFeatured('P2');
  assert.ok(featuredBody, 'featured request');
  assert.equal('tagIds' in featuredBody, false, 'featured save omits tagIds');
  assert.equal(featuredBody.featured, true);
  assert.equal(featuredBody.name, '款式二');
  assert.ok(requests.every(item => item.path !== '/tags'));
});
