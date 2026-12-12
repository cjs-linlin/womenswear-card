import test from 'node:test';
import assert from 'node:assert/strict';
import { MobileApi } from '../../../src/mobile-web/mobile-api.js';

function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};}
async function withFetch(replacement,action){const original=globalThis.fetch;globalThis.fetch=replacement;try{await action();}finally{globalThis.fetch=original;}}
for(const outcome of ['success','parse-failure','abort']){
  test('reset isolates late JSON '+outcome,async()=>{
    const body=deferred();let unauthorized=0;
    await withFetch(async()=>({status:200,ok:true,json:()=>body.promise}),async()=>{
      const api=new MobileApi(()=>unauthorized++),pending=api.request('/products');
      await new Promise(setImmediate);api.reset();
      if(outcome==='success')body.resolve({items:[{name:'old private data'}]});
      else body.reject(outcome==='abort'?new DOMException('aborted','AbortError'):new SyntaxError('late malformed body'));
      await assert.rejects(pending,error=>error.name==='AbortError');assert.equal(unauthorized,0);assert.equal(api.controllers.size,0);
    });
  });
}
test('reset isolates a late network failure',async()=>{
  const network=deferred();
  await withFetch(()=>network.promise,async()=>{
    const api=new MobileApi(),pending=api.request('/contact');api.reset();network.reject(new TypeError('late failure'));
    await assert.rejects(pending,error=>error.name==='AbortError');assert.equal(api.controllers.size,0);
  });
});
test('current malformed JSON remains an actionable error',async()=>{
  await withFetch(async()=>({status:200,ok:true,json:async()=>{throw new SyntaxError('invalid');}}),async()=>{
    await assert.rejects(new MobileApi().request('/contact'),error=>error.name==='MobileApiError'&&error.status===200);
  });
});
