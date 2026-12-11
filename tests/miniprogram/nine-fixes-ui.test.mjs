import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir, readFile, mkdtemp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { mountPage, mountComponent, installWx, event } from './scene-harness.mjs';
import { sceneFixture } from './scene-fixture.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)),mini=join(root,'src/miniprogram');
const require=createRequire(import.meta.url);
const {createHomeSaveController}=require('../../src/miniprogram/lib/home-save-controller');
const {moduleDraft}=require('../../src/miniprogram/lib/home-model');
async function walk(dir){return(await Promise.all((await readdir(dir,{withFileTypes:true})).map(row=>row.isDirectory()?walk(join(dir,row.name)):join(dir,row.name)))).flat();}
let compiled;
async function context(){
  if(compiled)return compiled;
  const temporary=await mkdtemp(join(tmpdir(),'mini-nine-fixes-'));
  try{
    const files=(await walk(mini)).filter(path=>path.endsWith('.wxml')),output=join(temporary,'wxml.js');
    const result=spawnSync('D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec/wcc.exe',['-d','-o',output,...files.map(path=>relative(mini,path).replaceAll('\\','/'))],{cwd:mini,encoding:'utf8',windowsHide:true});
    assert.equal(result.status,0,result.stderr||result.error?.message);
    compiled={window:{__webview_engine_version__:.02},console};vm.createContext(compiled);vm.runInContext(await readFile(output,'utf8'),compiled);return compiled;
  }finally{await rm(temporary,{recursive:true,force:true});}
}
const nodes=node=>node&&typeof node==='object'?[node,...(node.children||[]).flatMap(nodes)]:[];
const attr=(node,key)=>node.attr?.[key]??node.attr?.[key.replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase())];
const text=node=>node==null?'':typeof node==='object'?(node.children||[]).map(text).join(''):String(node);
const hasClass=(node,name)=>String(attr(node,'class')).split(/\s+/).includes(name);
const domEvent=node=>({currentTarget:{dataset:Object.fromEntries(Object.entries(node.attr||{}).filter(([key])=>key.startsWith('data-')).map(([key,value])=>[key.slice(5).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase()),value]))},detail:{}});
const render=(c,path,data)=>c.$gwx(path)(data,{},{});
const copy=value=>JSON.parse(JSON.stringify(value));
const invoke=(owner,node,detail={})=>{
  const method=attr(node,'catchtap')||attr(node,'bindtap');assert.ok(typeof owner[method]==='function','actual WCC action resolves');
  return owner[method]({...domEvent(node),detail});
};
const sampleQuestions=[
  {id:'businessType',title:'来访目的',type:'select',required:false,visible:true,options:['了解资料','交流沟通']},
  {id:'customerName',title:'客户称呼',type:'text',required:false,visible:true,options:[]},
  {id:'contact',title:'联系方式',type:'text',required:true,visible:true,options:[]},
  {id:'company',title:'公司 / 店铺名',type:'text',required:false,visible:true,options:[]},
  {id:'requirement',title:'留言内容',type:'textarea',required:false,visible:true,options:[]},
  {id:'quantity',title:'补充信息',type:'text',required:false,visible:true,options:[]},
];

test('factory cover activates an inline video with controls while featured images have no preview tap',async t=>{
  installWx(t,()=>({}));const c=await context();
  const {makeHomeView}=require('../../src/miniprogram/lib/home-model');
  const view=makeHomeView({schemaVersion:2,moduleOrder:['featured','factory'],modules:{
    featured:{enabled:true,items:[{id:'item',title:'主打款式',description:'',mediaIds:['photo']}]},
    factory:{enabled:true,title:'工厂实力',description:'实景',mediaIds:['clip']}}});
  const page=mountPage('pages/card/index.js');page.live=true;page.media=new Map([
    ['photo',{id:'photo',kind:'image',src:'/isolated/photo.jpg'}],['clip',{id:'clip',kind:'video',src:'',posterSrc:'/isolated/poster.jpg'}]]);
  const home=mountComponent('components/home-view/index.js');
  const tree=()=>nodes(render(c,'components/home-view/index.wxml',home.data));
  home.observers['view,media'].call(home,view,Object.fromEntries(page.media));
  const featured=tree().find(node=>hasClass(node,'featured-card'));assert.ok(featured);
  assert.ok(!nodes(featured).some(node=>attr(node,'bindtap')||attr(node,'catchtap')||attr(node,'data-ui-handler')));
  let playing;const events=[];home.triggerEvent=(name,detail)=>{events.push(name);if(name==='playfactory')playing=page.v2PlayFactory({detail});};
  wx.navigateTo=()=>{throw Error('Factory video must stay inline');};
  page.ensureMedia=async id=>{const asset=page.media.get(id);page.media.set(id,{...asset,src:'/isolated/factory.mp4'});return '/isolated/factory.mp4';};
  invoke(home,tree().find(node=>hasClass(node,'factory-preview')));await playing;
  home.observers['view,media'].call(home,view,page.data.homeMedia);
  const video=tree().find(node=>node.tag==='wx-video');assert.ok(video);assert.equal(attr(video,'src'),'/isolated/factory.mp4');
  for(const key of ['autoplay','controls','show-fullscreen-btn','show-center-play-btn'])assert.equal(attr(video,key),true);
  assert.equal(page.data.video,null);assert.deepEqual(events,['playfactory']);
  invoke(home,tree().find(node=>attr(node,'data-ui-handler')==='openDetail'));assert.deepEqual(events,['playfactory','opendetail']);
  home.observers['view,media'].call(home,{modules:[],legacySections:[]},{});assert.equal(home.data.factoryVideoId,'');
  const css=await readFile(join(mini,'components/home-view/index.wxss'),'utf8');assert.match(css,/\.home-factory\s*\{[^}]*height:\s*421\.875rpx/);
});

test('every business icon actual WCC action opens its registered picker; confirm updates the right row and explicit save persists it',async t=>{
  installWx(t,()=>({}));const c=await context();
  const editor=mountPage('pages/home/business.js');
  Object.assign(editor,{active:true,generation:8,moduleId:'business',assets:{},context:{merchantId:'synthetic-owner',sessionToken:'synthetic-token'}});
  let remote={schemaVersion:2,dataVersion:1,assets:[],home:{schemaVersion:2,moduleOrder:['business'],modules:{business:{enabled:true,items:[{id:'first',title:'原创设计',icon:'pen-tool'},{id:'second',title:'来样定制',icon:'scissors'},{id:'third',title:'工厂生产',icon:'factory'}]}}}};
  const writes=[];
  editor.controller=createHomeSaveController({select:value=>moduleDraft(value.home,'business'),read:async()=>copy(remote),write:async(version,module)=>{assert.equal(version,remote.dataVersion);writes.push(copy(module));remote={...remote,dataVersion:version+1,home:{...remote.home,modules:{business:copy(module)}}};return copy(remote);},onState:state=>editor.render(state)});
  t.after(()=>editor.onUnload());editor.controller.start(remote);editor.setData({loading:false});
  const json=JSON.parse(await readFile(join(mini,'pages/home/business.json'),'utf8'));const pickerPath=json.usingComponents['business-icon-picker'];assert.ok(pickerPath);assert.equal(pickerPath.startsWith('/')?join(mini,pickerPath.slice(1)):resolve(mini,'pages/home',pickerPath),join(mini,'components/business-icon-picker/index'));
  for(const row of remote.home.modules.business.items){
    const tree=()=>nodes(render(c,'pages/home/business.wxml',editor.data));
    const action=tree().find(node=>hasClass(node,'business-icon')&&attr(node,'data-id')===row.id);
    assert.ok(action,'real business row icon exists');assert.ok(['onUiAction','chooseIcon'].includes(attr(action,'catchtap')));
    invoke(editor,action);assert.equal(editor.data.iconPickerOpen,true);assert.equal(editor.iconPickerScope.id,row.id);
    const host=tree().find(node=>node.tag==='wx-business-icon-picker');assert.ok(host);assert.equal(attr(host,'open'),true);
    const picker=mountComponent('components/business-icon-picker/index.js',{open:true,selectedKey:editor.data.iconPickerKey});
    picker.observers['open,selectedKey'].call(picker,true,editor.data.iconPickerKey);
    const pickerTree=nodes(render(c,'components/business-icon-picker/index.wxml',picker.data));
    const option=pickerTree.find(node=>hasClass(node,'icon-option')&&attr(node,'data-key')==='gem');
    assert.ok(option);picker.onUiAction(domEvent(option));
    const confirm=attr(host,'bind:confirm')??attr(host,'bindconfirm');assert.equal(confirm,'confirmIconPicker');
    picker.triggerEvent=(name,detail)=>editor[confirm]({detail});picker.confirm();
    assert.equal(editor.data.iconPickerOpen,false);assert.equal(editor.controller.state().desired.items.find(item=>item.id===row.id).icon,'gem');
  }
  await editor.save();assert.equal(writes.length,1);assert.deepEqual(remote.home.modules.business.items.map(row=>row.icon),['gem','gem','gem']);
});

test('business route initializes from real local APIs and numeric-looking WCC IDs survive icon confirmation and SQLite save/reload',async t=>{
  const f=await sceneFixture(t),owner=await f.create('merchant');f.bridge();const c=await context();
  const home=await owner.request('/company/home');
  await owner.request('/company/home/business',{method:'PUT',body:{expectedDataVersion:home.dataVersion,module:{enabled:true,items:[{id:'1',title:'设计',icon:'pen-tool'},{id:'02',title:'打版',icon:'scissors'},{id:'0003',title:'生产',icon:'factory'}]}}});
  const page=mountPage('pages/home/business.js');let enter;const routeEvents=[];page.getOpenerEventChannel=()=>({once(name,callback){assert.equal(name,'homeEditor');enter=callback;},emit(...args){routeEvents.push(args);}});page.onLoad();t.after(()=>page.onUnload());
  await enter({merchantId:owner.merchant.id,sessionToken:owner.session.token});assert.equal(page.data.error,'');assert.equal(page.data.loading,false);
  const tree=()=>nodes(render(c,'pages/home/business.wxml',page.data));
  for(const id of ['1','02','0003']){
    const action=tree().find(node=>hasClass(node,'business-icon')&&attr(node,'data-id')===id);assert.ok(action);invoke(page,action);assert.equal(page.data.iconPickerOpen,true);
    const host=tree().find(node=>node.tag==='wx-business-icon-picker');assert.equal(attr(host,'open'),true);
    const picker=mountComponent('components/business-icon-picker/index.js',{open:true,selectedKey:page.data.iconPickerKey});picker.observers['open,selectedKey'].call(picker,true,page.data.iconPickerKey);
    const option=nodes(render(c,'components/business-icon-picker/index.wxml',picker.data)).find(node=>hasClass(node,'icon-option')&&attr(node,'data-key')==='truck');invoke(picker,option);
    const confirm=attr(host,'bind:confirm')??attr(host,'bindconfirm');picker.triggerEvent=(_name,detail)=>page[confirm]({detail});picker.confirm();assert.equal(page.data.iconPickerOpen,false);
  }
  await page.save();assert.equal(page.data.error,'');assert.ok(routeEvents.some(([name])=>name==='homeSaved'));const saved=await owner.request('/company/home');assert.deepEqual(saved.home.modules.business.items.map(row=>[row.id,row.icon]),[['1','truck'],['02','truck'],['0003','truck']]);
  await page.load();assert.deepEqual(page.data.rows.map(row=>row.icon),['truck','truck','truck']);
});

test('questionnaire owner configuration and v2 visitor preserve field IDs but show contact third and permanently required',async t=>{
  installWx(t,()=>({}));const c=await context();const owner=mountComponent('components/merchant-contact/index.js',{merchantId:'synthetic-owner',sessionToken:'synthetic-token'});owner.live=true;
  const shuffled=[sampleQuestions[5],sampleQuestions[4],sampleQuestions[2],sampleQuestions[0],sampleQuestions[3],sampleQuestions[1]].map(copy);
  shuffled.find(question=>question.id==='contact').required=false;
  owner.setData({loading:false,questions:shuffled,schemaVersion:2,questionnaireSchemaVersion:2,savedMode:'required'});owner.editQuestions();
  assert.deepEqual(owner.data.draftQuestions.map(row=>row.id),sampleQuestions.map(row=>row.id));
  const contact=owner.data.draftQuestions[2];assert.equal(contact.required,true);assert.equal(contact.visible,true);
  const configuration=nodes(render(c,'components/merchant-contact/index.wxml',owner.data)).filter(node=>hasClass(node,'question-config-heading'));
  assert.equal(configuration.length,6);assert.match(text(configuration[2]),/联系方式\s*\*/);
  const {visibleQuestions}=require('../../src/miniprogram/lib/questionnaire');const ordered=visibleQuestions(shuffled,2);
  assert.deepEqual(ordered.map(row=>row.id),sampleQuestions.map(row=>row.id));
  owner.openQuestionPreview(ordered);
  const preview=nodes(render(c,'components/merchant-contact/index.wxml',owner.data)).filter(node=>hasClass(node,'preview-question'));
  assert.equal(preview.length,6);assert.match(text(preview[2]),/联系方式/);
  const visitor=mountPage('pages/card/index.js');
  visitor.setData({mode:'guest',loading:false,card:{schemaVersion:2,company:{name:'合成品牌'},products:[]},questionnaireOpen:true,questions:copy(owner.data.draftQuestions),questionnaireSchemaVersion:2,uiConfig:require('../../src/miniprogram/lib/ui-config').resolveUiConfigV2('enterprise',{})});
  const labels=nodes(render(c,'pages/card/index.wxml',visitor.data)).filter(node=>hasClass(node,'guest-question-label'));
  assert.deepEqual(labels.map(node=>attr(node,'for')),sampleQuestions.map(question=>'guest-question-'+question.id));assert.match(text(labels[2]),/联系方式\s*\*/);
  assert.equal(shuffled.find(question=>question.id==='contact').required,false,'render normalization never mutates the supplied record');
});

test('purpose tags use actual pill add/remove actions, reject duplicates, and retain options through completion',async t=>{
  installWx(t,()=>({}));const c=await context();const owner=mountComponent('components/merchant-contact/index.js',{merchantId:'synthetic-owner',sessionToken:'synthetic-token'});owner.live=true;
  owner.setData({loading:false,questions:copy(sampleQuestions),questionnaireSchemaVersion:2,savedMode:'required'});owner.editQuestions();
  const tree=()=>nodes(render(c,'components/merchant-contact/index.wxml',owner.data));
  const edit=tree().find(node=>attr(node,'data-ui-handler')==='editPurposeTags');assert.ok(edit);invoke(owner,edit);
  const dialog=()=>tree().find(node=>hasClass(node,'tag-modal'));
  assert.ok(dialog());assert.equal(nodes(dialog()).filter(node=>node.tag==='wx-textarea').length,0,'multiline tag textarea must be removed');
  const input=nodes(dialog()).find(node=>node.tag==='wx-input');assert.ok(input);const inputMethod=attr(input,'bindinput');assert.equal(typeof owner[inputMethod],'function');
  owner[inputMethod]({detail:{value:'全新标签'}});
  const add=()=>nodes(dialog()).find(node=>/添加/.test(text(node))&&attr(node,'data-ui-handler'));
  assert.ok(add());invoke(owner,add());assert.match(text(dialog()),/全新标签/);
  owner[inputMethod]({detail:{value:'全新标签'}});invoke(owner,add());
  const pills=()=>nodes(dialog()).filter(node=>hasClass(node,'tag-pill'));
  assert.equal(pills().filter(node=>text(node).includes('全新标签')).length,1,'duplicates must not create a second capsule');
  const pill=pills().find(node=>text(node).includes('交流沟通'));assert.ok(pill);
  const remove=nodes(pill).find(node=>attr(node,'data-ui-handler'));assert.ok(remove);invoke(owner,remove);
  assert.ok(!text(dialog()).includes('交流沟通'));
  owner[inputMethod]({detail:{value:''}});
  const done=nodes(dialog()).find(node=>text(node)==='完成'&&attr(node,'data-ui-handler'));assert.ok(done);invoke(owner,done);
  assert.equal(owner.data.purposeTagsOpen,false);assert.deepEqual(owner.data.draftQuestions[0].options,['了解资料','全新标签']);
});

test('cancelled tag edits preserve published draft options and late input from a previous owner or detached component cannot apply',async t=>{
  installWx(t,()=>({}));const c=await context();const owner=mountComponent('components/merchant-contact/index.js',{merchantId:'one',sessionToken:'token-one'});owner.live=true;
  owner.setData({loading:false,questions:copy(sampleQuestions),questionnaireSchemaVersion:2,savedMode:'required'});owner.editQuestions();
  const tree=()=>nodes(render(c,'components/merchant-contact/index.wxml',owner.data));const open=()=>invoke(owner,tree().find(node=>attr(node,'data-ui-handler')==='editPurposeTags'));
  const original=copy(owner.data.draftQuestions[0].options);
  open();owner.inputPurposeTags({detail:{value:'取消的标签'}});owner.addPurposeTag();owner.closePurposeTags();assert.deepEqual(owner.data.draftQuestions[0].options,original);
  owner.inputPurposeTags({detail:{value:'关闭后的迟到文本'}});owner.addPurposeTag();owner.removePurposeTag(event({index:0}));owner.savePurposeTags();assert.deepEqual(owner.data.draftQuestions[0].options,original);
  open();owner.inputPurposeTags({detail:{value:'迟到的标签'}});const options=copy(owner.data.tagOptions);owner.setData({merchantId:'two',sessionToken:'token-two'});
  owner.addPurposeTag();owner.removePurposeTag(event({index:0}));owner.inputPurposeTags({detail:{value:'跨账号文本'}});owner.savePurposeTags();
  assert.deepEqual(owner.data.draftQuestions[0].options,original);assert.deepEqual(owner.data.tagOptions,options);assert.equal(owner.data.tagDraft,'迟到的标签');
  owner.lifetimes.detached.call(owner);owner.addPurposeTag();owner.savePurposeTags();assert.deepEqual(owner.data.draftQuestions[0].options,original);
  owner.live=true;owner.setData({merchantId:'one',sessionToken:'token-one'});open();owner.inputPurposeTags({detail:{value:'旧账号待提交'}});
  owner.loadContact=()=>{const next=copy(sampleQuestions);next[0].options=['新账号标签'];owner.setData({questions:next});owner.editQuestions();};
  owner.setData({merchantId:'two',sessionToken:'token-two'});owner.observers['merchantId, sessionToken'].call(owner);
  assert.equal(owner.data.purposeTagsOpen,false);assert.deepEqual(owner.data.tagOptions,[]);
  owner.inputPurposeTags({detail:{value:'旧回调'}});owner.addPurposeTag();owner.removePurposeTag(event({index:0}));owner.savePurposeTags();assert.deepEqual(owner.data.draftQuestions[0].options,['新账号标签']);
});

test('unbound notifications have one binding state, no bound-only hint, and a usable guide while readonly text remains explicit',async t=>{
  installWx(t,()=>({}));const c=await context();const notification=mountComponent('components/merchant-notification/index.js');
  notification.setData({config:{mode:'none',enabled:false,groupName:'',delivery:{}},canBind:true,stage:'unbound',statusLabel:'未绑定'});
  let tree=render(c,'components/merchant-notification/index.wxml',notification.data),copy=text(tree);
  assert.equal((copy.match(/(?:尚)?未绑定/g)||[]).length,1);assert.ok(!copy.includes('关闭通知仅暂停发送'));
  assert.ok(nodes(tree).some(node=>attr(node,'data-ui-handler')==='openBinding'&&text(node).includes('绑定企业微信群')));
  assert.ok(!nodes(tree).some(node=>attr(node,'data-ui-handler')==='testDelivery'));
  notification.setData({canBind:false});tree=render(c,'components/merchant-notification/index.wxml',notification.data);assert.match(text(tree),/管理员/);
  notification.setData({config:{mode:'wecom',enabled:false,groupName:'合成接收群',delivery:{}},canBind:false,stage:'ready',statusLabel:'通知已关闭'});
  tree=render(c,'components/merchant-notification/index.wxml',notification.data);assert.equal(text(tree).split('通知通道尚未配置，请联系管理员。').length-1,1);
});

test('v2 template name and limit advertise editable fields while a single group does not render a tab underline',async t=>{
  installWx(t,()=>({}));const c=await context();const page=mountPage('pages/templates/editor.js');
  page.setData({loading:false,v2:true,draft:{schemaVersion:2,name:'',sections:{},publicGroupSelections:[],displayLimit:null},v2LimitText:'',v2Groups:[{id:'',name:'未分组',count:1}],v2Products:[],uiConfig:{showcase:{searchPlaceholder:'搜索'}}});
  const tree=nodes(render(c,'pages/templates/editor.wxml',page.data));
  const name=tree.find(node=>attr(node,'id')==='v2-template-name');assert.equal(attr(name,'placeholder'),'请输入名片名称');
  const limit=tree.find(node=>attr(node,'id')==='v2-template-limit');assert.ok(limit);assert.match(String(attr(limit,'placeholder')),/不限|输入/);
  assert.equal(attr(limit,'placeholder'),'请输入（留空为不限）');assert.equal(attr(limit,'type'),'number');
  assert.equal(attr(limit,'class'),attr(name,'class'));assert.ok(!tree.some(node=>hasClass(node,'v2-limit-input')));
  assert.ok(!tree.some(node=>hasClass(node,'v2-group-tab')),'single group must use a quiet label instead of a tab');
});

test('homepage has no hero search or category all-products link and manager locks hero without a duplicate always-visible label',async t=>{
  installWx(t,()=>({}));const c=await context();
  const home=mountComponent('components/home-view/index.js');
  const {makeHomeView}=require('../../src/miniprogram/lib/home-model');
  const view=makeHomeView({schemaVersion:2,moduleOrder:['hero','business','categories'],modules:{hero:{enabled:true,name:'品牌',mediaIds:[]},business:{enabled:true,items:[{id:'one',title:'业务',icon:'factory'}]},categories:{enabled:true,items:[{id:'one',title:'系列',mediaIds:[]}]}}});
  home.observers['view,media'].call(home,view,{});const tree=nodes(render(c,'components/home-view/index.wxml',home.data));
  assert.ok(!tree.some(node=>hasClass(node,'hero-search')));assert.ok(!tree.some(node=>hasClass(node,'catalog-link')));
  const manager=mountComponent('components/home-manager/index.js');manager.setData({loading:false,rows:[{id:'hero',title:'品牌门面',locked:true,enabled:true},{id:'business',title:'主营业务',locked:false,enabled:true}]});
  const manageTree=render(c,'components/home-manager/index.wxml',manager.data);assert.ok(!text(manageTree).includes('必显'));assert.ok(nodes(manageTree).some(node=>String(attr(node,'src')).endsWith('/lock.svg')));
});

test('expanded filter prioritizes tags, adds them on demand without edit icons, and keeps tag/archive reads',async t=>{
  installWx(t,()=>({}));const c=await context();const catalog=mountComponent('components/merchant-catalog/index.js',{merchantId:'synthetic-owner',sessionToken:'synthetic-token'});
  catalog.active=true;catalog.sequence=0;let tags=[{id:'t1',name:'春夏'},{id:'t2',name:'通勤'}];const calls=[];
  catalog.api=async(path,options={})=>{calls.push({path,...options});
    if(path==='/tags'&&options.method==='POST'){tags=[...tags,{id:'new-tag',name:options.data.name}];return tags.at(-1);}
    if(path==='/tags/t1'&&options.method==='PUT'){tags=tags.map(tag=>tag.id==='t1'?{...tag,name:options.data.name}:tag);return tags[0];}
    if(path==='/tags')return{items:copy(tags)};if(path==='/categories')return{items:[]};if(path.startsWith('/products'))return{items:[],total:0};throw Error(path);
  };
  catalog.setData({tags:copy(tags),products:[],listState:'ready'});catalog.openStatusFilter();
  const sheet=()=>nodes(render(c,'components/merchant-catalog/index.wxml',catalog.data)).find(node=>hasClass(node,'status-filter-sheet'));
  assert.ok(sheet());const labels=nodes(sheet()).filter(node=>hasClass(node,'filter-label')).map(text);assert.match(labels[0],/标签/);assert.match(labels.at(-1),/状态/);
  assert.ok(!nodes(sheet()).some(node=>node.tag==='wx-input'),'new-tag input is initially hidden');
  const create=()=>nodes(sheet()).find(node=>attr(node,'data-ui-handler')==='addFilterTag');assert.ok(create());invoke(catalog,create());
  assert.ok(nodes(sheet()).some(node=>node.tag==='wx-input'));catalog.resetManagerEdit();assert.ok(!nodes(sheet()).some(node=>node.tag==='wx-input'));
  const select=nodes(sheet()).find(node=>attr(node,'data-ui-handler')==='selectTag'&&attr(node,'data-id')==='t1');assert.ok(select);await invoke(catalog,select);assert.equal(catalog.data.tagId,'t1');
  catalog.openStatusFilter();assert.ok(!nodes(sheet()).some(node=>attr(node,'data-ui-handler')==='renameManaged'));
  const save=()=>nodes(sheet()).find(node=>attr(node,'data-ui-handler')==='saveManaged');
  invoke(catalog,create());catalog.inputManager({detail:{value:'新增标签'}});await invoke(catalog,save());assert.equal(tags.at(-1).name,'新增标签');
  assert.ok(!nodes(sheet()).some(node=>node.tag==='wx-input'),'successful add collapses the form');
  const archived=nodes(sheet()).find(node=>attr(node,'data-ui-handler')==='selectStatus'&&attr(node,'data-archived')===true);assert.ok(archived);await invoke(catalog,archived);
  assert.equal(catalog.data.archived,true);assert.equal(catalog.data.statusFilter,false);assert.equal(catalog.data.manager,'');
  const reads=calls.filter(call=>call.path.startsWith('/products'));assert.ok(reads.some(call=>/tagId=t1/.test(call.path)));assert.ok(reads.some(call=>/archived=1/.test(call.path)));
});

test('product menu variant keeps edit/archive/delete dispatch and deletion still waits for confirmation',async t=>{
  installWx(t,()=>({}));const c=await context();const catalog=mountComponent('components/merchant-catalog/index.js',{merchantId:'synthetic-owner',sessionToken:'synthetic-token'});
  catalog.active=true;catalog.sequence=0;catalog.setData({products:[{id:'p1',name:'合成款式'}]});let writes=0;catalog.api=async()=>{writes++;return{};};
  catalog.openProductMenu(event({id:'p1'}));const menu=catalog.data.productMenu;assert.equal(menu.variant,'menu');assert.deepEqual(menu.items.map(item=>item.action),['edit','archive','delete']);
  const sheet=mountComponent('components/ui-sheet/index.js',{dialog:menu});let pending;
  sheet.triggerEvent=(name,detail)=>{assert.equal(name,'action');pending=catalog.productMenuAction({detail});};
  const tree=()=>nodes(render(c,'components/ui-sheet/index.wxml',sheet.data));
  const danger=tree().find(node=>hasClass(node,'is-danger'));assert.equal(text(danger),'删除');invoke(sheet,danger);assert.ok(catalog.data.uiDialog);assert.equal(writes,0);
  await catalog.onUiDialogAction({detail:{id:catalog.data.uiDialog.id,action:'cancel'}});await pending;assert.equal(writes,0);
  catalog.openProductMenu(event({id:'p1'}));sheet.setData({dialog:catalog.data.productMenu});const cancel=tree().find(node=>hasClass(node,'ui-sheet-cancel'));invoke(sheet,cancel);await pending;assert.equal(catalog.data.productMenu,null);assert.equal(writes,0);
});
