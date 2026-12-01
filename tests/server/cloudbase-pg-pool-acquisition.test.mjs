import assert from 'node:assert/strict';
import {test} from 'node:test';
import {getEventListeners} from 'node:events';
import {inspect} from 'node:util';
import {performance} from 'node:perf_hooks';
import {createCloudbasePgClient} from '../../src/server/storage/cloudbase-pg/client.mjs';
import {createBusinessBus} from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import {decodeRuntimeError} from '../../src/server/storage/cloudbase-pg/runtime-errors.mjs';
import {StorageConfigurationError} from '../../src/server/storage/errors.mjs';
import {PRODUCTION_RPC_DESCRIPTORS} from '../../src/server/storage/cloudbase-pg/production-runtime.mjs';
import {createRuntimeHarness,seedRuntimeOwner,RUNTIME_ENVIRONMENT} from '../support/cloudbase-pg-runtime-harness.mjs';

const UUID='774e1234-ecb8-4eda-9876-1234567890ab',SECRET='SYNTHETIC-POOL-PRIVATE-DIAGNOSTIC';
const descriptor=(patch={})=>({name:'synthetic_pool',effect:'write',retry:'none',maxResponseBytes:2048,allow204:false,allowNull:false,allowArray:false,allowScalar:false,validateResult:v=>v?.ok===true,...patch});
const frame=(patch={})=>({code:'DATABASE_PGRST003',message:'Timed out acquiring connection from connection pool.',...patch});
const pool=(patch={},headers={})=>Response.json(frame(patch),{status:504,headers});
const make=(fetchImpl,patch={})=>createCloudbasePgClient({environment:RUNTIME_ENVIRONMENT,fetchImpl,rpcDescriptors:[descriptor()],poolAcquisitionRetries:2,sleep:async()=>{},...patch});
const backend=reason=>e=>e instanceof StorageConfigurationError&&e.code==='storage_backend_unavailable'&&e.status===503&&(!reason||e.reason===reason);
const noSecret=e=>{for(const s of [String(e),JSON.stringify(e),inspect(e,{showHidden:true}),e.stack])assert.ok(!s.includes(SECRET));assert.equal(e.cause,undefined);return true;};
const caught=async work=>{try{await work();}catch(e){return e;}assert.fail('expected controlled rejection');};
const defer=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};};

test('pool admission retries are opt-in, bounded to 0/1/2, and keep the default old read/write behavior',async()=>{
  for(const bad of [-1,3,0.5,Infinity,NaN,'2',null,true])assert.throws(()=>make(async()=>pool(),{poolAcquisitionRetries:bad}),e=>e.code==='storage_configuration_error');
  assert.throws(()=>createCloudbasePgClient({environment:RUNTIME_ENVIRONMENT,get poolAcquisitionRetries(){throw Error(SECRET);}}),e=>e.code==='storage_configuration_error'&&noSecret(e));
  for(const effect of ['write','read'])for(const retries of [undefined,0,1,2]){
    let calls=0;const options={environment:RUNTIME_ENVIRONMENT,rpcDescriptors:[descriptor({effect,retry:effect==='read'?'safe-read':'none'})],fetchImpl:async()=>{calls++;return pool();},sleep:async()=>{},...(retries===undefined?{}:{poolAcquisitionRetries:retries})};
    const e=await caught(()=>createCloudbasePgClient(options).rpc('synthetic_pool',{}));assert.ok(backend('protocol')(e));assert.equal(calls,1+(retries??0));
  }
});

test('two pool failures then a real SQL write execute once with the original serialized actor, envelope and body',async t=>{
  const h=await createRuntimeHarness(t,{includeGatewayBudget:true});await seedRuntimeOwner(h);
  const before=(await h.db.query('SELECT data_version FROM card_app.merchants WHERE id=$1',[h.merchantId])).rows[0].data_version;
  const execute=h.client.rpc.bind(h.client),requests=[],input={name:'原始联系人',phone:'13812345678',address:'合成地址',qrMediaId:'qr'};let failures=2,unknown=false;
  const contactDescriptor=PRODUCTION_RPC_DESCRIPTORS.find(x=>x.name==='card_content_v1_contact_save');
  const client=make(async(url,options)=>{
    requests.push({url,body:options.body,headers:options.headers,signal:options.signal});input.name='发送后修改';
    if(failures-->0)return pool({requestId:UUID,details:null,hint:'bounded pool hint'});
    const value=await execute('card_content_v1_contact_save',JSON.parse(options.body));
    if(unknown)throw Error(SECRET);
    return Response.json(value);
  },{rpcDescriptors:[contactDescriptor],businessErrorDecoder:decodeRuntimeError});
  h.client.rpc=client.rpc;
  const result=await h.run(()=>h.store.saveContact(h.merchantId,input));assert.equal(result.name,'原始联系人');assert.equal(requests.length,3);assert.equal(h.requests.length,1);
  assert.equal(requests[0].body,requests[1].body);assert.equal(requests[1].body,requests[2].body);assert.strictEqual(requests[0].headers,requests[2].headers);assert.strictEqual(requests[0].signal,requests[2].signal);
  const args=JSON.parse(requests[0].body);assert.equal(args.p_context.actor.kind,'owner');assert.equal(args.p_args.contact.name,'原始联系人');assert.ok(args.p_request.requestId);assert.ok(args.p_request.canonicalText.includes('原始联系人'));
  assert.equal((await h.db.query('SELECT data_version FROM card_app.merchants WHERE id=$1',[h.merchantId])).rows[0].data_version,before+1);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM card_app.operation_requests WHERE operation='card_content_v1_contact_save'")).rows[0].n,1);
  // A response lost after SQL execution remains unknown and must not be retried.
  unknown=true;const error=await caught(()=>h.run(()=>h.store.saveContact(h.merchantId,{...input,name:'未知结果已执行'})));assert.ok(backend('network')(error));noSecret(error);
  assert.equal(requests.length,4);assert.equal(h.requests.length,2);
  assert.equal((await h.db.query('SELECT data_version FROM card_app.merchants WHERE id=$1',[h.merchantId])).rows[0].data_version,before+2);
});

test('only complete exact flat504 pool frames qualify; escaped message keys are strings and decoded duplicates are rejected',async()=>{
  const allowed=[frame(),frame({requestId:UUID,details:null,hint:null}),frame({details:'hint \\"code\\": \\"DATABASE_57014\\"',hint:'Unicode😀'}),frame({message:'Text "code": "message" and escaped \\ quote " are not keys.'})];
  for(const value of allowed){let calls=0;const c=make(async()=>++calls===1?Response.json(value,{status:504}):Response.json({ok:true}));assert.deepEqual(await c.rpc('synthetic_pool',{}),{ok:true});assert.equal(calls,2);}
  const invalid=[
    ...[200,400,408,429,500,502,503].map(status=>()=>Response.json(frame(),{status})),
    ...['PGRST003','DATABASE_PGRST003 ','database_PGRST003','DATABASE_DATABASE_PGRST003','DATABASE_PGRST003X','DATABASE_57014','DATABASE_23505'].map(code=>()=>pool({code})),
    ...['','   ',null,[],{},'CARD_ERROR_V1:{"code":"storage_closed"}',' \n\tCARD_ERROR_V1:{"code":"storage_closed"}','\uFEFFCARD_ERROR_V1:bad'].map(message=>()=>pool({message})),
    ...[null,{},[],12,'not-a-uuid'].map(requestId=>()=>pool({requestId})),
    ...['details','hint'].flatMap(key=>[{},[],12,true].map(value=>()=>pool({[key]:value}))),
    ()=>pool({unknown:null}),()=>pool({message:SECRET+'x'.repeat(17000)}),
    ()=>Response.json({code:'DATABASE_PGRST003'},{status:504}),
    ()=>Response.json({message:'pool'},{status:504}),()=>Response.json([frame()],{status:504}),
    ()=>new Response('{"code":"DATABASE_PGRST003","code":"DATABASE_PGRST003","message":"pool"}',{status:504,headers:{'content-type':'application/json'}}),
    ()=>new Response('{"code":"DATABASE_PGRST003","\\u0063ode":"DATABASE_PGRST003","message":"pool"}',{status:504,headers:{'content-type':'application/json'}}),
    ()=>new Response('{"code":"DATABASE_PGRST003","message":"pool","hint":null,"hint":"duplicate"}',{status:504,headers:{'content-type':'application/json'}}),
    ()=>new Response(JSON.stringify(frame()),{status:504,headers:{'content-type':'text/plain'}}),
    ()=>new Response('{"code":"DATABASE_PGRST003","message":"pool"', {status:504,headers:{'content-type':'application/json'}}),
    ()=>new Response(new Uint8Array([0xff]),{status:504,headers:{'content-type':'application/json'}}),
    ()=>new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode(JSON.stringify(frame())));controller.error(Error(SECRET));}}),{status:504,headers:{'content-type':'application/json'}})
  ];
  for(const response of invalid){let calls=0;const e=await caught(()=>make(async()=>{calls++;return response();}).rpc('synthetic_pool',{}));assert.ok(backend()(e));noSecret(e);assert.equal(calls,1);}
});

test('pool and ordinary safe-read retries share a total three-attempt ceiling while other write failures never retry',async()=>{
  for(const sequence of [['pool','pool','success'],['network','pool','success'],['pool','gateway','success'],['pool','pool','pool'],['pool','network','network']]){
    let calls=0;const c=make(async()=>{const kind=sequence[calls++];if(kind==='pool')return pool();if(kind==='network')throw Error(SECRET);if(kind==='gateway')return Response.json({message:SECRET},{status:503});return Response.json({ok:true});},{rpcDescriptors:[descriptor({effect:'read',retry:'safe-read'})]});
    if(sequence.at(-1)==='success')assert.deepEqual(await c.rpc('synthetic_pool',{}),{ok:true});else assert.ok(backend()(await caught(()=>c.rpc('synthetic_pool',{}))));assert.equal(calls,3);
  }
  const failures=[()=>{throw Error(SECRET);},()=>Response.json({code:'DATABASE_57014',message:SECRET},{status:500}),()=>Response.json({message:SECRET},{status:503}),()=>Response.json({message:SECRET},{status:429}),()=>Response.json({code:'DATABASE_PT409',message:'CARD_ERROR_V1:{"code":"card_revision_changed","messageKey":"card_changed"}'},{status:409})];
  for(const fail of failures){let calls=0;const e=await caught(()=>make(async()=>{calls++;return fail();}).rpc('synthetic_pool',{}));assert.equal(calls,1);noSecret(e);}
});

test('pool attempts preserve one deadline, Retry-After ceiling and outer cancellation through fetch and ignored backoff',async()=>{
  for(const retryAfter of ['2','99999999999999999999999999999999999999999999999']){let calls=0,sleeps=0;await assert.rejects(make(async()=>{calls++;return pool({}, {'retry-after':retryAfter});},{sleep:async()=>{sleeps++;}}).rpc('synthetic_pool',{}),backend());assert.equal(calls,1);assert.equal(sleeps,0);}
  let clock=0,calls=0;await assert.rejects(make(async()=>{calls++;clock+=30000;return pool();},{timeoutMs:55000,clock:()=>clock}).rpc('synthetic_pool',{}),backend('timeout'));assert.equal(calls,2);
  let timedCalls=0;const start=performance.now();await assert.rejects(make(async()=>{timedCalls++;return pool({}, {'retry-after':'0'});},{timeoutMs:35,sleep:()=>new Promise(()=>{})}).rpc('synthetic_pool',{}),backend('timeout'));assert.equal(timedCalls,1);assert.ok(performance.now()-start<1000);
  for(const stage of ['backoff','second-fetch']){
    const controller=new AbortController(),entered=defer();let count=0,fetchSignal;
    const client=make(async(url,{signal})=>{count++;fetchSignal=signal;if(count===1)return pool({}, {'retry-after':'0'});entered.resolve();return new Promise(()=>{});},{timeoutMs:55000,sleep:stage==='backoff'?()=>{entered.resolve();return new Promise(()=>{});}:async()=>{}});
    const pending=client.rpc('synthetic_pool',{}, {signal:controller.signal});await entered.promise;controller.abort(Error(SECRET));const error=await caught(()=>pending);assert.ok(backend('cancelled')(error));noSecret(error);assert.equal(count,stage==='backoff'?1:2);assert.equal(fetchSignal.aborted,true);assert.equal(getEventListeners(controller.signal,'abort').length,0);
  }
  const pre=new AbortController();pre.abort();let preCalls=0;await assert.rejects(make(async()=>{preCalls++;return pool();}).rpc('synthetic_pool',{}, {signal:pre.signal}),backend('cancelled'));assert.equal(preCalls,0);
});

test('closing waits for the accepted logical pool retry and refuses a new operation without regenerating its envelope',async()=>{
  const waiting=defer(),release=defer(),bodies=[];let effects=0;
  const client=make(async(url,{body})=>{bodies.push(body);if(bodies.length===1)return pool();effects++;return Response.json({ok:true});},{sleep:()=>{waiting.resolve();return release.promise;}});
  const runtime=createBusinessBus({client,descriptors:[descriptor()]});
  try{
    const pending=runtime.runWithContext({actor:{kind:'service'}},()=>runtime.bus.write('synthetic_pool',{value:'accepted'}));await waiting.promise;
    let ended=false;const closing=runtime.close().then(()=>{ended=true;});await Promise.resolve();assert.equal(ended,false);
    await assert.rejects(runtime.bus.write('synthetic_pool',{value:'new'}),e=>e.code==='storage_closed');assert.equal(bodies.length,1);
    release.resolve();assert.deepEqual(await pending,{ok:true});await closing;assert.equal(effects,1);assert.equal(bodies.length,2);assert.equal(bodies[0],bodies[1]);assert.ok(JSON.parse(bodies[0]).p_request.requestId);
  }finally{release.resolve();await runtime.close();}
});
