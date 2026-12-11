import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
import {withUiDependencies,fixtureDialogs} from '../support/admin-ui-module-fixture.mjs';

const source=withUiDependencies(await readFile(new URL('../../src/admin-web/platform-contact.js',import.meta.url),'utf8'));
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}
function fixture(){
  const nodes=new Map(),queuedClose=[],calls=[];
  function node(id){
    if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',hidden:false,disabled:false,open:false,listeners:new Map(),
      classList:{toggle(){}},setAttribute(){},removeAttribute(){},querySelectorAll:()=>[],
      addEventListener(name,listener){this.listeners.set(name,listener);},
      showModal(){this.open=true;},
      close(){if(this.open){this.open=false;queuedClose.push(()=>this.listeners.get('close')?.({target:this}));}},
      reset(){for(const key of ['platform-contact-note','platform-contact-wechat','platform-contact-phone'])node(key).value='';},
    });return nodes.get(id);
  }
  const document={getElementById:node,dispatchEvent(){}};
  runInNewContext(source,{...fixtureDialogs,document,AbortController,fetch:async(path,options)=>{
    const response=deferred();calls.push({path,options,...response});return response.promise;
  }});
  const reply=(index,wechatId)=>calls[index].resolve({status:200,ok:true,json:async()=>({note:'saved',wechatId,phone:'',qrAssetId:null,qrUrl:''})});
  return {node,calls,reply,open:()=>node('open-platform-contact').listeners.get('click')(),
    close:()=>node('platform-contact-dialog').close(),emitClose:()=>{assert.ok(queuedClose.length);queuedClose.shift()();}};
}

test('a queued old dialog close cannot disable a reopened contact drawer after its read resolves',async()=>{
  const f=fixture();f.open();f.reply(0,'first');await flush();
  assert.equal(f.node('platform-contact-fields').disabled,false);
  f.close();assert.equal(f.node('platform-contact-dialog').open,false);
  f.open();f.reply(1,'second');await flush();
  assert.equal(f.node('platform-contact-wechat').value,'second');
  f.emitClose();
  assert.equal(f.node('platform-contact-dialog').open,true);
  assert.equal(f.node('platform-contact-fields').disabled,false);
  assert.equal(f.node('platform-contact-save').disabled,false);
  assert.equal(f.node('platform-contact-wechat').value,'second');
  assert.equal(f.calls[1].options.signal.aborted,false);
});

test('a queued old dialog close cannot cancel a reopened contact read still in flight',async()=>{
  const f=fixture();f.open();f.reply(0,'first');await flush();
  f.close();f.open();f.emitClose();
  assert.equal(f.calls[1].options.signal.aborted,false);
  f.reply(1,'second');await flush();
  assert.equal(f.node('platform-contact-fields').disabled,false);
  assert.equal(f.node('platform-contact-wechat').value,'second');
});

test('a current closed drawer still aborts its read and clears private values',async()=>{
  const f=fixture();f.open();f.reply(0,'private');await flush();
  f.close();f.emitClose();
  assert.equal(f.node('platform-contact-dialog').open,false);
  assert.equal(f.calls[0].options.signal.aborted,true);
  assert.equal(f.node('platform-contact-wechat').value,'');
  assert.equal(f.node('platform-contact-fields').disabled,true);
  assert.equal(f.node('platform-contact-save').disabled,true);
});
