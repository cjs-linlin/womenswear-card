import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBusinessBus } from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
const descriptor=(name,effect)=>({name,effect,retry:'none',maxResponseBytes:10000,validateResult:v=>v.ok===true,
  allow204:false,allowNull:false,allowArray:false,allowScalar:false});
test('compact production operations carry current actor and cancellation without duplicating write arguments',async()=>{
  const requests=[], controller=new AbortController();
  const runtime=createBusinessBus({client:{async rpc(name,args,options){requests.push({name,args,options});return {ok:true};}},
    descriptors:[descriptor('card_cards_v2_prepare','write'),descriptor('card_cards_v2_template_write','write')]});
  try {
    await runtime.runWithContext({actor:{kind:'service'},signal:controller.signal},async()=>{
      await runtime.bus.callRuntime('card_cards_v2_prepare',{fingerprint:'v2:opaque'});
      await runtime.bus.callRuntime('card_cards_v2_template_write',{action:'refresh'});
    });
    assert.equal(requests[0].args.p_request,undefined);
    assert.equal(requests[0].options.signal,controller.signal);assert.deepEqual(requests[0].args.p_context.actor,{kind:'service'});
    assert.ok(requests[1].args.p_request.canonicalText.includes('refresh'));
    assert.throws(()=>runtime.bus.callRuntime('arbitrary_function',{}),e=>e.code==='storage_configuration_error');
  }finally{await runtime.close();}
});
test('partial byte reads validate range and size without pretending to verify a complete object SHA',async()=>{
  const ref={bucket:'private',objectKey:'media/one',bytes:16,sha256:'a'.repeat(64),contentType:'video/mp4'};
  const runtime=createBusinessBus({client:{async rpc(){}},descriptors:[],blobStore:{async getRange(r,range){assert.deepEqual(r,ref);return {bytes:Buffer.from([1,2,3]),contentType:r.contentType,totalBytes:16,...range};}}});
  try{const result=await runtime.bus.readBlobRange(ref,{start:4,end:6});assert.deepEqual(result.bytes,Buffer.from([1,2,3]));
    await assert.rejects(runtime.bus.readBlobRange(ref,{start:0,end:16}));}finally{await runtime.close();}
});
