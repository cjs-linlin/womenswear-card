import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mountComponent,mountPage,installWx,event,until,deferred} from './scene-harness.mjs';

const component=()=>mountComponent('components/platform-contact/index.js');
test('both login entry points share one modal state and preserve activation-code input', t=>{
  installWx(t,()=>({}));const page=mountPage('pages/index/index.js');page.live=true;
  page.setData({inviteOpen:true,inviteCode:'synthetic-code',inviteError:'保留状态'});page.openAdminContact();
  assert.equal(page.data.adminContactOpen,true);page.closeAdminContact();assert.equal(page.data.adminContactOpen,false);
  assert.equal(page.data.inviteOpen,true);assert.equal(page.data.inviteCode,'synthetic-code');assert.equal(page.data.inviteError,'保留状态');
  page.setData({authBusy:true});page.openAdminContact();assert.equal(page.data.adminContactOpen,false);
});
test('anonymous contact loads a trusted absolute QR and supports exact copies and dialing',async t=>{
  const {calls}=installWx(t,()=>({wechatId:'sample_admin',phone:'+86 13800000000',qrUrl:'/api/public/platform-contact/qr/sample-id',note:'联系开通'}));
  const copies=[],phones=[];wx.setClipboardData=options=>copies.push(options.data);wx.makePhoneCall=options=>phones.push(options.phoneNumber);
  const card=component();card.lifetimes.attached.call(card);await until(()=>!card.data.loading);
  assert.equal(calls.length,1);assert.equal(calls[0].path,'/api/public/platform-contact');assert.equal(calls[0].token,undefined);
  assert.equal(card.data.contact.qrUrl,'https://card.zisen.work/api/public/platform-contact/qr/sample-id');assert.equal(card.data.hasContact,true);
  card.copy(event({kind:'wechatId'}));card.copy(event({kind:'phone'}));card.copy(event({kind:'private'}));card.call();
  assert.deepEqual(copies,['sample_admin','+86 13800000000']);assert.deepEqual(phones,['+8613800000000']);
});
test('empty configuration hides meaningless actions and remote QR URLs are rejected',async t=>{
  installWx(t,()=>({wechatId:'',phone:'',note:'',qrUrl:'https://outside.invalid/image.png'}));const card=component();card.lifetimes.attached.call(card);await until(()=>!card.data.loading);
  assert.equal(card.data.contact.qrUrl,'');assert.equal(card.data.hasContact,false);assert.equal(card.data.error,'');card.copy(event({kind:'wechatId'}));card.call();
});
test('failed loads can retry and older replies cannot overwrite the current modal',async t=>{
  const first=deferred();let count=0;installWx(t,()=>++count===1?first.promise:{wechatId:'new_admin',phone:'',qrUrl:'',note:''});
  const card=component();card.lifetimes.attached.call(card);await until(()=>count===1);await card.load();assert.equal(card.data.contact.wechatId,'new_admin');
  first.resolve({wechatId:'old_admin'});await new Promise(resolve=>setImmediate(resolve));assert.equal(card.data.contact.wechatId,'new_admin');
});
test('closing or detaching prevents delayed data and native action failures from mutating a new view',async t=>{
  const pending=deferred();installWx(t,()=>pending.promise);const card=component();let closed=0;card.triggerEvent=()=>closed++;card.lifetimes.attached.call(card);card.close();assert.equal(closed,1);
  pending.resolve({wechatId:'late_admin'});await new Promise(resolve=>setImmediate(resolve));assert.equal(card.data.contact.wechatId,'');
  const other=component();other.live=true;other.setData({contact:{wechatId:'sample_admin',phone:'13800000000'}});let failed;
  wx.setClipboardData=options=>{failed=options.fail;};other.copy(event({kind:'wechatId'}));other.lifetimes.detached.call(other);failed();assert.equal(other.data.actionError,'');
});
test('network, image, copy and call failures retain available contact fields without crashing',async t=>{
  let fail=true;installWx(t,()=>{if(fail)throw Error('offline');return {wechatId:'sample_admin',phone:'13800000000',qrUrl:'',note:''};});
  const card=component();card.lifetimes.attached.call(card);await until(()=>!card.data.loading);assert.ok(card.data.error);fail=false;await card.load();assert.equal(card.data.error,'');
  card.qrFailed();assert.equal(card.data.qrError,true);wx.setClipboardData=options=>options.fail();card.copy(event({kind:'phone'}));assert.match(card.data.actionError,/复制失败/);
  wx.makePhoneCall=options=>options.fail({errMsg:'cancel'});card.call();assert.equal(card.data.actionError,'');wx.makePhoneCall=options=>options.fail({errMsg:'failed'});card.call();assert.match(card.data.actionError,/复制号码/);assert.equal(card.data.contact.wechatId,'sample_admin');
});
