import test from 'node:test';
import assert from 'node:assert/strict';
import { readPreviewProducts, previewHomeModules } from '../../../src/mobile-web/visitor-preview.js';

test('预览跨页读取全部上架款式，与工作台筛选独立',async()=>{
  const paths=[];
  const result=await readPreviewProducts(async path=>{paths.push(path);const page=Number(new URL(path,'http://local').searchParams.get('page'));return {total:205,items:Array.from({length:page<3?100:5},(_,i)=>({id:String((page-1)*100+i)}))};});
  assert.equal(result.length,205);assert.equal(paths.length,3);assert.ok(paths.every(path=>path.includes('archived=0')&&path.includes('limit=100')));
});
test('不静默交付空页/重复页导致的部分列表',async()=>{
  await assert.rejects(readPreviewProducts(async()=>({total:2,items:[]})),/变化/);
  await assert.rejects(readPreviewProducts(async()=>({total:2,items:[{id:'same'}]})),/变化/);
});
test('预览遵循保存顺序、其他模块隐藏、历史门面false强制显示且不修改输入',()=>{
  const value={home:{moduleOrder:['cooperation','hero','business'],modules:{hero:{enabled:false},business:{enabled:false},cooperation:{enabled:true}}}};
  const modules=previewHomeModules(value);assert.deepEqual(modules.slice(0,3).map(x=>x.key),['cooperation','hero','business']);assert.equal(modules[1].enabled,true);assert.equal(modules[2].enabled,false);assert.equal(value.home.modules.hero.enabled,false);
});

test('预览A迟到不能覆盖后打开的B，且切换账号后不落旧资料',async()=>{
  const {VisitorPreview}=await import('../../../src/mobile-web/visitor-preview.js');
  let identity={id:'A'},resolveA,resolveC;
  const pendingA=new Promise(r=>{resolveA=r;}),pendingC=new Promise(r=>{resolveC=r;});let count=0;
  const oldDocument=globalThis.document;
  globalThis.document={activeElement:null,body:{style:{}},documentElement:{style:{}}};
  const fake={sequence:0,app:{},opened:false,root:{querySelector:()=>null},getIdentity:()=>identity,render(){this.renders=(this.renders||0)+1;},close(){this.sequence++;this.opened=false;},api:{request:()=>++count===1?pendingA:count===2?Promise.resolve({home:{name:'B'}}):pendingC}};
  try{
    const a=VisitorPreview.prototype.open.call(fake,'home');
    await VisitorPreview.prototype.open.call(fake,'home');
    resolveA({home:{name:'A'}});await a;assert.equal(fake.data.home.home.name,'B');
    const c=VisitorPreview.prototype.open.call(fake,'home');identity={id:'C'};resolveC({home:{name:'OLD'}});await c;assert.equal(fake.data,null);
  }finally{globalThis.document=oldDocument;}
});
