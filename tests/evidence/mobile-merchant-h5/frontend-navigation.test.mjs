import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';

const source = (await readFile(new URL('../../../src/mobile-web/app.js', import.meta.url),'utf8'))
  .replace(/^import .*;\r?$/gm,'').replace(/\nstart\(\);\s*$/,'\n');
function deferred() { let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve}; }
function fixture(request) {
  const element={hidden:false,style:{},addEventListener(){},querySelector(){return null;},querySelectorAll(){return[];},innerHTML:''};
  const context=createContext({
    document:{querySelector(){return element;},addEventListener(){},body:{style:{}},activeElement:null},
    window:{addEventListener(){},scrollTo(){}},navigator:{onLine:true},location:{origin:'http://127.0.0.1'},
    setTimeout:()=>0,clearTimeout:()=>{},requestAnimationFrame(){},DOMException,URLSearchParams,
    MobileApi:class{constructor(unauthorized){this.onUnauthorized=unauthorized;}request(path,options){return request(path,options);}reset(){}},
    UploadQueue:class{
      constructor({mediaIds=[],limit=0,onChange=null}={}){this.items=[];this.mediaIds=[...mediaIds];this.limit=limit;this.ready=true;this.onChange=onChange;}
      add(){} replace(){} retry(){} remove(){} cancel(){} first(){return null;} dispose(){}
    },mediaUrl:id=>'/api/mobile/media/'+id,
    openImageCrop:async()=>null,
    VisitorPreview:class{close(){}},
  });
  runInContext(source+'\nrender=()=>{};globalThis.hooks={state,editModule,saveModule,editProduct,enter,clearPrivate};',context);
  const hooks=context.hooks;hooks.state.merchant={id:'scope-one'};hooks.state.screen='products';hooks.state.active='products';return hooks;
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
