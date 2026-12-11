import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir, readFile, mkdtemp, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { mountPage, mountComponent, installWx } from './scene-harness.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)), mini=join(root,'src/miniprogram');
const compiler='D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec/wcc.exe';
async function walk(dir){return(await Promise.all((await readdir(dir,{withFileTypes:true})).map(e=>e.isDirectory()?walk(join(dir,e.name)):join(dir,e.name)))).flat();}
const files=await walk(mini), templates=files.filter(file=>file.endsWith('.wxml'));
let context;
async function compile(){
 if(context)return context;
 const dir=await mkdtemp(join(tmpdir(),'mini-native-style-'));
 try{
  const output=join(dir,'wxml.js'); const result=spawnSync(compiler,['-d','-o',output,...templates.map(file=>relative(mini,file).replaceAll('\\','/'))],{cwd:mini,encoding:'utf8',windowsHide:true});
  assert.equal(result.status,0,result.stderr||result.error?.message);
  context={window:{__webview_engine_version__:0.02},console};vm.createContext(context);vm.runInContext(await readFile(output,'utf8'),context);return context;
 }finally{await rm(dir,{recursive:true,force:true});}
}
function nodes(node){return !node||typeof node!=='object'?[]:[node,...(node.children||[]).flatMap(nodes)];}
const attr=(node,name)=>node.attr?.[name]??node.attr?.[name.replace(/-([a-z])/g,(_,c)=>c.toUpperCase())];
function dataset(node){return Object.fromEntries(Object.entries(node.attr||{}).filter(([key])=>key.startsWith('data-')).map(([key,value])=>[key.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase()),value]));}
const event=node=>({currentTarget:{dataset:dataset(node)},detail:{}});

test('all source templates reserve native buttons solely for actual WeChat sharing',async()=>{
 let native=0, actions=0;
 for(const file of templates){const source=await readFile(file,'utf8');
  for(const tag of source.matchAll(/<button\b(?:[^>"']|"[^"]*"|'[^']*')*>/g)){native++;assert.match(tag[0],/open-type="share"/,relative(mini,file));assert.match(tag[0],/ui-native-share/,relative(mini,file));}
  for(const tag of source.matchAll(/<view\b(?:[^>"']|"[^"]*"|'[^']*')*>/g)){if(!tag[0].includes('data-ui-handler'))continue;actions++;assert.match(tag[0],/catchtap="onUiAction"/,relative(mini,file));if(tag[0].includes('is-disabled'))assert.match(tag[0],/data-ui-disabled=/,relative(mini,file));assert.doesNotMatch(tag[0],/\s(?:disabled|loading)=/,relative(mini,file));}
 }
 assert.equal(native,3);assert.ok(actions>200,'full interaction surfaces must migrate, not just the reported switches');
});
test('every isolated component imports its own action/font/native-share reset rather than relying on app.wxss',async()=>{
 const components=files.filter(file=>/components[\\/].+[\\/]index\.wxss$/.test(file));assert.ok(components.length>=13);
 for(const file of components)assert.match(await readFile(file,'utf8'),/@import\s+"\.\.\/\.\.\/lib\/ui-foundation\.wxss"/,relative(mini,file));
 const reset=await readFile(join(mini,'lib/ui-foundation.wxss'),'utf8');
 assert.match(reset,/\.ui-native-share\s*\{[^}]*width:\s*auto/);assert.match(reset,/\.ui-native-share::after\s*\{[^}]*border:\s*none/);
 assert.match(reset,/(?:\.ui-input){2,}\s*\{[^}]*line-height:[^}]*padding-top:\s*0;\s*padding-bottom:\s*0/s);
 for(const file of files.filter(file=>file.endsWith('.wxss')))assert.doesNotMatch(await readFile(file,'utf8'),/\.(?:visibility|toggle|editor-back)button\b/,relative(mini,file)+' must retain the actual WXML class name');
});
test('actual WCC modal views keep disabled, loading and cancellation semantics without native button behavior',async t=>{
 installWx(t,()=>({})); const c=await compile();
 const dialog={id:3,kind:'modal',title:'保存',showCancel:true,cancelText:'取消',confirmText:'保存',busy:false};
 const host=mountComponent('components/ui-modal/index.js',{dialog});const emitted=[];host.triggerEvent=(...args)=>emitted.push(args);
 const tree=()=>nodes(c.$gwx('components/ui-modal/index.wxml')({dialog:host.data.dialog},{},{}));
 let confirm=tree().find(node=>attr(node,'data-action')==='confirm');assert.ok(confirm);assert.equal(confirm.tag,'wx-view');
 host.onUiAction(event(confirm));assert.deepEqual(emitted,[['action',{id:3,action:'confirm'}]]);
 host.data.dialog={...dialog,busy:true};confirm=tree().find(node=>attr(node,'data-action')==='confirm');assert.equal(attr(confirm,'data-ui-disabled'),true);
 host.onUiAction(event(confirm));assert.equal(emitted.length,1);
 host.data.dialog=dialog;const cancel=tree().find(node=>attr(node,'data-action')==='cancel');host.onUiAction(event(cancel));assert.equal(emitted[1][1].action,'cancel');
 assert.equal(attr(confirm,'catchtap'),'onUiAction','disabled nested views consume taps before a parent card');
});
test('actual WCC owner home switch reaches the real controller once and the fixed hero never toggles',async t=>{
 installWx(t,()=>({})); const c=await compile();
 const host=mountComponent('components/home-manager/index.js');let desired={moduleOrder:['hero','business'],visibility:{hero:true,business:true}};let writes=0;
 host.controller={state:()=>({desired}),setDesired(value){writes++;desired=value;return value;}};
 const rows=[{id:'hero',title:'品牌门面',enabled:true,locked:true},{id:'business',title:'主营业务',enabled:true,locked:false}];
 const tree=nodes(c.$gwx('components/home-manager/index.wxml')({loading:false,rows},{},{}));
 const toggle=tree.find(node=>attr(node,'data-ui-handler')==='toggle');assert.ok(toggle);assert.equal(toggle.tag,'wx-view');
 host.onUiAction(event(toggle));assert.equal(writes,1);assert.equal(desired.visibility.business,false);assert.equal(desired.visibility.hero,true);
 host.onUiAction({currentTarget:{dataset:{uiHandler:'toggle',uiDisabled:true,id:'business'}}});assert.equal(writes,1);
 assert.equal(tree.filter(node=>attr(node,'data-ui-handler')==='toggle').length,1);
});
test('every registered Page including the home factory and every Component owns the explicit dispatcher',async t=>{
 installWx(t,()=>({}));const app=JSON.parse(await readFile(join(mini,'app.json'),'utf8'));
 for(const path of app.pages){const p=mountPage(path+'.js');assert.equal(typeof p.onUiAction,'function',path);let calls=0;const old=p.setData;p.setData=()=>calls++;p.onUiAction({currentTarget:{dataset:{uiHandler:'setData',uiDisabled:false}}});assert.equal(calls,0);p.setData=old;}
 for(const file of files.filter(file=>/components[\\/].+[\\/]index\.js$/.test(file))){const path=relative(mini,file).replaceAll('\\','/');const instance=mountComponent(path);assert.equal(typeof instance.onUiAction,'function',path);}
});
test('WCC upload targets and back navigation remain views with their actual handlers and media ratios',async t=>{
 installWx(t,()=>({}));const c=await compile();const p=mountPage('pages/home/hero.js');p.data.moduleId='hero';p.data.draft={};p.data.loading=false;
 const tree=nodes(c.$gwx('pages/home/hero.wxml')({...p.data,mediaTiles:[],statusBarHeight:24,navigationHeight:48},{},{}));
 const back=tree.find(node=>attr(node,'data-ui-handler')==='goBack'),add=tree.find(node=>attr(node,'data-ui-handler')==='addMedia');
 assert.ok(back);assert.ok(add);assert.equal(back.tag,'wx-view');assert.equal(add.tag,'wx-view');assert.ok(nodes(back).some(node=>String(attr(node,'src')).endsWith('/lucide/chevron-left.svg')));
 let gone=0;p.goBack=()=>gone++;p.onUiAction(event(back));assert.equal(gone,1);
 let kind;p.addMedia=ev=>{kind=ev.currentTarget.dataset.kind;};p.onUiAction(event(add));assert.equal(kind,'image');
});
