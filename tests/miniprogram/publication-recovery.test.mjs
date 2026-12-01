import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require=createRequire(import.meta.url);
const modulePath='../../src/miniprogram/lib/api.js';
const token='a'.repeat(43), path='/api/merchants/fixture/cards/templates/card/publish';
const handle={operationId:'99000000-0000-4000-a000-000000000001',issuedAtMs:1796028048000,expiresAtMs:1796114448000,intentHash:'d'.repeat(64)};
function fixture(t, receive, {storageFailure=false,ownerScope=()=> 'f'.repeat(64)}={}) {
  const before=globalThis.wx, records=new Map(), calls=[];
  t.after(()=>{globalThis.wx=before;delete require.cache[require.resolve(modulePath)];});
  globalThis.wx={getDeviceInfo:()=>({platform:'devtools'}),getAccountInfoSync:()=>({miniProgram:{envVersion:'develop'}}),
    getStorageSync:key=>records.get(key),setStorageSync(key,value){if(storageFailure)throw Error('synthetic storage failure');records.set(key,structuredClone(value));},removeStorageSync:key=>records.delete(key),
    request(options){const call={path:new URL(options.url).pathname+new URL(options.url).search,method:options.method,header:options.header,data:options.data};calls.push(call);
      Promise.resolve().then(()=>call.path==='/api/auth/session'?{body:{merchant:{id:'fixture'}},header:{'X-Card-Owner-Scope':ownerScope(call.header.Authorization)}}:receive(call)).then(result=>{if(result.fail)options.fail();else options.success({statusCode:result.status??200,data:result.body,header:result.header??{}});}).catch(()=>options.fail());return {abort(){}};}};
  delete require.cache[require.resolve(modulePath)];
  return {api:require(modulePath),records,calls};
}
test('local publication retains its original single request without a protocol advertisement',async t=>{
  const f=fixture(t,()=>({body:{card:'same'}}));assert.deepEqual(await f.api.request(path,{method:'POST',token}),{card:'same'});
  assert.equal(f.calls.length,1);assert.equal(f.records.size,0);
});
test('PG precondition prepares and persists a handle before commit; lost response recovers the frozen receipt after reload',async t=>{
  let committed=false;
  const result={card:'original',revision:'first',path:'/pages/card/index?card=original',title:'中文'};
  const f=fixture(t,call=>{
    if(call.path.endsWith('/operations'))return {body:handle};
    if(call.method==='GET')return {body:{state:'committed',result}};
    if(!call.header['Idempotency-Key'])return {status:428,body:{error:{code:'publication_prepare_required'}},header:{'X-Card-Publication-Protocol':'v2'}};
    assert.equal(call.header['Idempotency-Key'],handle.operationId);assert.equal(f.records.size,1);committed=true;return {fail:true};
  });
  await assert.rejects(f.api.request(path,{method:'POST',token}));assert.equal(committed,true);assert.equal(f.records.size,1);
  assert.equal(JSON.stringify([...f.records]).includes(token),false);
  delete require.cache[require.resolve(modulePath)];
  const next=require(modulePath);
  // First request after a reload learns the protocol but is rejected before a
  // second commit; the saved handle is then reconciled with current auth.
  assert.deepEqual(await next.request(path,{method:'POST',token}),result);
  assert.equal(f.calls.filter(x=>x.path.endsWith('/operations')).length,1);
  assert.equal(f.calls.filter(x=>x.header['Idempotency-Key']).length,1);
  assert.equal(f.records.size,0);
});
test('storage failure refuses PG dispatch before the commit can be sent',async t=>{
  const f=fixture(t,call=>call.path.endsWith('/operations')?{body:handle}:{status:428,body:{error:{code:'publication_prepare_required'}}},{storageFailure:true});
  await assert.rejects(f.api.request(path,{method:'POST',token}));assert.equal(f.calls.filter(x=>x.header['Idempotency-Key']).length,0);
});
test('concurrent publication callers use one persisted handle and one commit',async t=>{
  const f=fixture(t,async call=>{
    if(call.path.endsWith('/operations')){await new Promise(resolve=>setTimeout(resolve,10));return {body:handle};}
    if(!call.header['Idempotency-Key'])return {status:428,body:{error:{code:'publication_prepare_required'}}};
    return {body:{card:'one'}};
  });
  const results=await Promise.all([f.api.request(path,{method:'POST',token}),f.api.request(path,{method:'POST',token})]);
  assert.deepEqual(results,[{card:'one'},{card:'one'}]);assert.equal(f.calls.filter(x=>x.path.endsWith('/operations')).length,1);
  assert.equal(f.calls.filter(x=>x.header['Idempotency-Key']).length,1);
});
test('a definite initial source conflict is sealed before preparing a replacement',async t=>{
  let prepares=0,commits=0;
  const f=fixture(t,call=>{
    if(call.path.endsWith('/operations'))return {body:{...handle,operationId:handle.operationId.slice(0,-1)+String(++prepares)}};
    if(call.method==='DELETE')return {body:{state:'aborted'}};
    if(!call.header['Idempotency-Key'])return {status:428,body:{error:{code:'publication_prepare_required'}}};
    return ++commits===1?{status:409,body:{error:{code:'business_source_changed'}}}:{body:{card:'fresh'}};
  });
  assert.deepEqual(await f.api.request(path,{method:'POST',token}),{card:'fresh'});
  assert.equal(prepares,2);assert.equal(f.calls.filter(x=>x.method==='DELETE').length,1);assert.equal(f.records.size,0);
});
test('owner token namespaces match SHA256 and contain no raw token',()=>{
  const {tokenNamespace}=require('../../src/miniprogram/lib/publication-operation.js');
  for(let i=0;i<12;i++){const value=randomBytes(32).toString('base64url');assert.equal(tokenNamespace(value),createHash('sha256').update(value).digest('hex'));}
  assert.throws(()=>tokenNamespace('invalid'));
});
test('the same verified owner recovers a pending result after a new login token',async t=>{
  let prepares=0,commits=0,recovers=0;
  const f=fixture(t,call=>{
    if(call.path.endsWith('/operations')){prepares++;return {body:handle};}
    if(call.method==='GET'){recovers++;return {body:{state:'committed',result:{card:'first'}}};}
    if(!call.header['Idempotency-Key'])return {status:428,body:{error:{code:'publication_prepare_required'}}};
    commits++;return {fail:true};
  });
  await assert.rejects(f.api.request(path,{method:'POST',token}));
  delete require.cache[require.resolve(modulePath)];const reloaded=require(modulePath);
  assert.deepEqual(await reloaded.request(path,{method:'POST',token:'b'.repeat(43)}),{card:'first'});
  assert.equal(prepares,1);assert.equal(commits,1);assert.equal(recovers,1);
});
test('a different verified owner cannot pick up another owner pending handle',async t=>{
  let prepares=0,recovers=0;
  const f=fixture(t,call=>{
    if(call.path.endsWith('/operations')){prepares++;return {body:handle};}
    if(call.method==='GET'){recovers++;return {body:{state:'committed',result:{card:'forbidden'}}};}
    if(!call.header['Idempotency-Key'])return {status:428,body:{error:{code:'publication_prepare_required'}}};return {fail:true};
  },{ownerScope:authorization=>authorization.endsWith(token)?'f'.repeat(64):'e'.repeat(64)});
  await assert.rejects(f.api.request(path,{method:'POST',token}));
  await assert.rejects(f.api.request(path,{method:'POST',token:'b'.repeat(43)}));
  assert.equal(prepares,2);assert.equal(recovers,0);assert.equal(f.records.size,2);
});
