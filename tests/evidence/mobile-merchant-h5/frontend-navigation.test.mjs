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
    setTimeout,clearTimeout,requestAnimationFrame(){},DOMException,URLSearchParams,
    MobileApi:class{constructor(unauthorized){this.onUnauthorized=unauthorized;}request(path,options){return request(path,options);}reset(){}},
    UploadQueue:class{
      constructor({mediaIds=[],limit=0,onChange=null}={}){this.items=[];this.mediaIds=[...mediaIds];this.limit=limit;this.ready=true;this.onChange=onChange;}
      add(){} replace(){} retry(){} remove(){} cancel(){} first(){return null;} dispose(){}
    },mediaUrl:id=>'/api/mobile/media/'+id,
    VisitorPreview:class{close(){}},
  });
  runInContext(source+'\nrender=()=>{};globalThis.hooks={state,editProduct,enter,clearPrivate};',context);
  const hooks=context.hooks;hooks.state.merchant={id:'scope-one'};hooks.state.screen='products';hooks.state.active='products';return hooks;
}
const product=id=>({product:{id,name:id,description:'',categoryId:null,mediaIds:[],assets:[],sku:'',tagIds:[],featured:false}});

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
