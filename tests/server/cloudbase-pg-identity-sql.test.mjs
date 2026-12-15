import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { FOUNDATION_CATALOG_SQL, FOUNDATION_APPLICATION_TABLES, validateFoundationCatalog } from '../../src/server/storage/cloudbase-pg/schema-contract.mjs';
import { IDENTITY_VERSION, IDENTITY_NAME, IDENTITY_RPC_CONTRACT, IDENTITY_HELPER_CONTRACT, IDENTITY_CATALOG_SQL,
  IDENTITY_COUNTS_SQL, IDENTITY_LEDGER_SQL, validateIdentityCatalog } from '../../src/server/storage/cloudbase-pg/identity-schema-contract.mjs';
import { validateUiConfig } from '../../src/server/local-ui-config.mjs';

// Mandatory real PostgreSQL/WASM execution. No emulated lock or SQL parser.
const { PGlite } = await import(pathToFileURL(process.env.CARD_PGLITE_MODULE
  ?? fileURLToPath(new URL('../../.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url))));
const migration = await readFile(new URL(`../../cloudbase/migrations/${IDENTITY_VERSION}_${IDENTITY_NAME}.sql`,import.meta.url),'utf8');
const foundation = await readFile(new URL('../../cloudbase/migrations/20261130093226_card_foundation.sql',import.meta.url),'utf8');
const NOW = Date.parse('2026-11-30T00:00:00.123Z');
const APP = 'wx0000000000000001';
const OTHER_APP = 'wx0000000000000002';
const EPOCH = 'E'.repeat(43);
const NEXT_EPOCH = 'N'.repeat(43);
const VERIFIER = `scrypt$32768$8$3$${'A'.repeat(22)}$${'A'.repeat(86)}`;
const sha = text => createHash('sha256').update(text,'utf8').digest('hex');
const SERVICE = Object.freeze({kind:'service'});
const ADMIN_DIGEST = sha('sql-only-synthetic-admin');
const ADMIN = Object.freeze({kind:'admin',epoch:EPOCH,tokenDigest:ADMIN_DIGEST});
const signature = f => `${f.schema}.${f.name}(${f.arguments})`;
const argsNull = f => f.arguments ? f.arguments.split(',').map(a=>`NULL::${a.trim().replace(/^p_\w+\s+/,'')}`).join(',') : '';
const functions = [...IDENTITY_HELPER_CONTRACT,...IDENTITY_RPC_CONTRACT];

function envelope(op,args,actor,issuedAtMs=NOW,requestId=randomUUID()) {
  const canonicalText=JSON.stringify({v:1,operation:`card_identity_v1_${op}`,actor,args,issuedAtMs});
  return {requestId,issuedAtMs,canonicalText,requestHash:sha(canonicalText)};
}
async function errorIs(action,status,code,key='default') {
  let error;
  try {await action();} catch(caught) {error=caught;}
  assert.ok(error,`expected ${code}`);
  assert.equal(error.code,`PT${status}`);
  assert.deepEqual(JSON.parse(error.message.slice('CARD_ERROR_V1:'.length)),{code,messageKey:key});
  return error;
}
async function sqlState(action,state,message) {
  await assert.rejects(action,error=>error.code===state && (!message || error.message===message));
}
async function fixture(t,{identity=true}={}) {
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claim.role',true),'') $$;
    GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
    GRANT EXECUTE ON FUNCTION auth.role() TO anon,authenticated,service_role;`);
  await db.exec(foundation);
  if(identity) await db.exec(migration);
  const control=async(sql,params=[])=>{
    await db.exec('RESET ROLE');
    try{return await db.query(sql,params);}finally{await db.exec("SET ROLE service_role; SET request.jwt.claim.role='service_role';");}
  };
  await db.exec("SET ROLE service_role; SET request.jwt.claim.role='service_role';");
  const invoke=async(op,args,options={})=>{
    const descriptor=IDENTITY_RPC_CONTRACT.find(f=>f.operation===op);
    assert.ok(descriptor,op);
    const actor=options.actor??ADMIN;
    const context=Object.hasOwn(options,'context')?options.context:{actor,nowMs:options.nowMs??NOW,clockSampleMs:Date.now()};
    const request=Object.hasOwn(options,'request')?options.request:envelope(op,args,actor,options.issuedAtMs??NOW,options.requestId);
    return (await db.query(`SELECT public.${descriptor.name}($1::jsonb,$2::jsonb${descriptor.write?',$3::jsonb':''}) AS result`,
      [JSON.stringify(context),JSON.stringify(args),...(descriptor.write?[JSON.stringify(request)]:[])])).rows[0].result;
  };
  const bootstrap=async()=>{
    await invoke('admin_credentials_configure',{expectedEpoch:null,newEpoch:EPOCH,username:'sql-admin',verifier:VERIFIER,source:'hash',policy:[null,3_600_000]},{actor:SERVICE});
    await invoke('admin_session_create',{expectedEpoch:EPOCH,tokenDigest:ADMIN_DIGEST,previousDigest:null,expiresAtMs:NOW+3_600_000},{actor:SERVICE});
  };
  const merchant=async(overrides={})=>invoke('merchant_create',{id:randomUUID(),name:'合成 SQL 账号',sceneType:'merchant',expireAtMs:null,uiConfig:null,...overrides});
  return {db,control,invoke,bootstrap,merchant};
}

test('identity increment installs exactly 19 RPCs and 23 guarded helpers without changing the foundation',async t=>{
  const f=await fixture(t);
  const catalog=(await f.control(IDENTITY_CATALOG_SQL)).rows[0].catalog;
  assert.deepEqual(validateIdentityCatalog(catalog),[]);
  assert.equal(IDENTITY_RPC_CONTRACT.length,19);
  assert.equal(IDENTITY_HELPER_CONTRACT.length,23);
  assert.equal(catalog.tables.length,22);
  assert.equal(catalog.functions.length,25);
  assert.equal(catalog.identityPublicFunctions.length,19);
  assert.ok(validateFoundationCatalog(catalog).includes('functions.exactSignatures'),'original gate still permits only its two helpers');
  assert.deepEqual((await f.control(IDENTITY_COUNTS_SQL)).rows,FOUNDATION_APPLICATION_TABLES.map(table_name=>({table_name,row_count:'0'})));
  const ledger=(await f.control(IDENTITY_LEDGER_SQL)).rows;
  assert.deepEqual(ledger.map(({version,name})=>({version,name})),[
    {version:'20261130093226',name:'card_foundation'},{version:IDENTITY_VERSION,name:IDENTITY_NAME}]);
  assert.ok(ledger.every(row=>row.schema_contract_version===1&&row.application_table_count===21));
  assert.equal(await readFile(new URL('../../cloudbase/verify/identity.sql',import.meta.url),'utf8'),IDENTITY_CATALOG_SQL);
  assert.equal((migration.match(/^DO \$card_identity\$/gm)??[]).length,1);
  assert.ok(!/\bCREATE\s+(?:TABLE|SCHEMA|ROLE|TRIGGER)\b|\bSECURITY\s+DEFINER\b|\bCASCADE\b|^\s*(?:COMMIT|BEGIN);/im.test(migration));
  assert.ok(!/p_(?:fault|test|sql|table)\b|current_setting\s*\(/i.test(migration));
});

test('identity increment rejects version/name collisions and rolls its last DDL back atomically',async t=>{
  for(const collision of [
    `CREATE FUNCTION public.card_identity_v1_merchant_get(p_input text) RETURNS text LANGUAGE sql AS $$ SELECT p_input $$;`,
    `CREATE FUNCTION card_admin.identity_v1_reserved() RETURNS void LANGUAGE plpgsql AS $$ BEGIN END $$;`,
    `INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('${IDENTITY_VERSION}','occupied',1,21);`,
  ]) {
    await t.test(collision.split(' ').slice(0,3).join(' '),async sub=>{
      const f=await fixture(sub,{identity:false});
      await f.control(collision);
      await sqlState(()=>f.control(migration),'P0001','CARD_IDENTITY_OBJECT_COLLISION');
      const raw=(await f.control(FOUNDATION_CATALOG_SQL)).rows[0].catalog;
      assert.equal(raw.functions.filter(x=>x.schema==='card_app'&&x.name.startsWith('identity_v1_')).length,0);
      assert.equal((await f.control("SELECT count(*)::integer AS n FROM card_meta.schema_migrations WHERE name='card_identity'")).rows[0].n,0);
    });
  }
  await t.test('failure after function and ACL creation leaves only the old foundation',async sub=>{
    const f=await fixture(sub,{identity:false});
    const injected=migration.replace('  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)',
      "  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='SYNTHETIC_MIGRATION_END_FAILURE';\n  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)");
    await sqlState(()=>f.control(injected),'P0001','SYNTHETIC_MIGRATION_END_FAILURE');
    assert.deepEqual(validateFoundationCatalog((await f.control(FOUNDATION_CATALOG_SQL)).rows[0].catalog),[]);
    assert.equal((await f.control("SELECT count(*)::integer AS n FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'")).rows[0].n,0);
    assert.equal((await f.control(IDENTITY_LEDGER_SQL)).rows.length,1);
  });
});

test('identity catalog rejects new overloads, hidden helpers, ACL drift and changed old or new function bodies',async t=>{
  const f=await fixture(t);
  const raw=(await f.control(IDENTITY_CATALOG_SQL)).rows[0].catalog;
  const mutations=[
    c=>c.functions.push({...structuredClone(c.functions.find(f=>f.name==='identity_v1_valid')),name:'identity_v1_unknown'}),
    c=>c.functions.push({...structuredClone(c.functions.find(f=>f.name==='identity_v1_valid')),arguments:'p_condition text'}),
    c=>c.identityPublicFunctions.push({...structuredClone(c.identityPublicFunctions[0]),arguments:'p_input text'}),
    c=>c.functions.find(f=>f.name==='identity_v1_valid').acl.push({grantee:'authenticated',privilege:'EXECUTE',grantable:false}),
    c=>c.identityPublicFunctions[0].definition=c.identityPublicFunctions[0].definition.replace('card_app.assert_service_role()','pg_catalog.current_user'),
    c=>c.functions.find(f=>f.name==='identity_v1_audit').definition=c.functions.find(f=>f.name==='identity_v1_audit').definition.replace('OFFSET 500','OFFSET 501'),
    c=>c.functions.find(f=>f.name==='raise_business_error').definition+=' -- changed old helper',
    c=>c.tables.find(t=>t.name==='merchants').columns[0].notNull=false,
  ];
  for(const mutate of mutations) {
    const candidate=structuredClone(raw);mutate(candidate);
    assert.ok(validateIdentityCatalog(candidate).length>0);
  }
  assert.deepEqual(validateIdentityCatalog(raw),[]);
});

test('every actual RPC/helper enforces the service-role guard before arguments, and low roles have no EXECUTE',async t=>{
  const f=await fixture(t);
  await f.db.exec('RESET ROLE');
  for(const claim of ['', 'anon','authenticated']) {
    await f.db.query("SELECT pg_catalog.set_config('request.jwt.claim.role',$1,false)",[claim]);
    for(const fun of functions) await sqlState(()=>f.db.query(`SELECT ${fun.schema}.${fun.name}(${argsNull(fun)})`),'42501','CARD_ROLE_REQUIRED');
  }
  for(const fun of functions) {
    const regprocedure=`${fun.schema}.${fun.name}(${fun.arguments.replace(/\bp_\w+\s+/g,'')})`;
    const privilege=(await f.db.query(`SELECT pg_catalog.has_function_privilege('anon',$1,'EXECUTE') AS anon,
      pg_catalog.has_function_privilege('authenticated',$1,'EXECUTE') AS authenticated,
      pg_catalog.has_function_privilege('service_role',$1,'EXECUTE') AS service`,[regprocedure])).rows[0];
    assert.deepEqual(privilege,{anon:false,authenticated:false,service:true});
  }
  for(const role of ['anon','authenticated']) {
    await f.db.exec(`SET ROLE ${role}; SET request.jwt.claim.role='service_role';`);
    for(const fun of IDENTITY_RPC_CONTRACT) await sqlState(()=>f.db.query(`SELECT public.${fun.name}(${argsNull(fun)})`),'42501');
    await f.db.exec('RESET ROLE');
  }
  assert.deepEqual((await f.control(IDENTITY_COUNTS_SQL)).rows.map(r=>r.row_count),Array(21).fill('0'));
});

test('strict wire/context/canonical metadata and hash failures remain finite controlled errors with zero writes',async t=>{
  const f=await fixture(t);await f.bootstrap();
  const args={id:randomUUID(),name:'strict',sceneType:'merchant',expireAtMs:null,uiConfig:null};
  const validRequest=envelope('merchant_create',args,ADMIN);
  for(const bad of [null,[],{}, {...args,unknown:true}]) await errorIs(()=>f.invoke('merchant_create',bad),400,'identity_rpc_invalid');
  for(const context of [null,{}, {actor:ADMIN,nowMs:'0'}, {actor:{...ADMIN,extra:true},nowMs:NOW}, {actor:{kind:'invented'},nowMs:NOW}]) {
    await errorIs(()=>f.invoke('merchant_create',args,{context}),400,'identity_rpc_invalid');
  }
  for(const request of [null,{}, {...validRequest,unknown:true}, {...validRequest,requestId:'not-uuid'},
    {...validRequest,canonicalText:'not-json'}, {...validRequest,requestHash:'0'.repeat(64)},
    {...validRequest,canonicalText:JSON.stringify({v:1}),requestHash:sha(JSON.stringify({v:1}))}]) {
    await errorIs(()=>f.invoke('merchant_create',args,{request}),400,'identity_rpc_invalid');
  }
  await errorIs(()=>f.invoke('merchant_create',args,{actor:SERVICE}),401,'admin_session_required');
  await errorIs(()=>f.invoke('admin_credentials_get',{}, {actor:ADMIN}),400,'identity_rpc_invalid');
  assert.equal((await f.db.query('SELECT count(*)::integer AS n FROM card_app.merchants')).rows[0].n,0);
  assert.equal((await f.db.query("SELECT count(*)::integer AS n FROM card_app.operation_requests WHERE operation='card_identity_v1_merchant_create'")).rows[0].n,0);
});

test('SQL sparse UI validation mirrors pure normalization; config replaces, omission retains, and exact expiry is preserved',async t=>{
  const f=await fixture(t);await f.bootstrap();
  const values=[null,{}, {tabs:{company:'\u3000介绍🐉\u00a0'}}, {introModules:{intro:'🐉'.repeat(20)}},
    {showcase:{showCode:false,codeLabel:'编号',codePlaceholder:'选填',searchPlaceholder:'搜索'}},
    {contact:{cardStyle:'personal',questionnaireMode:'optional'}}];
  for(const value of values) {
    const result=(await f.db.query('SELECT card_app.identity_v1_ui($1::jsonb) AS value',[JSON.stringify(value)])).rows[0].value;
    assert.deepEqual(result,validateUiConfig(value));
  }
  const invalid=[[],true,'{}',{prototype:{}},{tabs:null},{tabs:[]},{tabs:{__bad:'x'}},{tabs:{company:''}},
    {tabs:{company:'🐉'.repeat(21)}},{showcase:{showCode:1}},{contact:{cardStyle:1}},{contact:{questionnaireMode:'bad'}}];
  for(const value of invalid) await errorIs(()=>f.db.query('SELECT card_app.identity_v1_ui($1::jsonb)',[JSON.stringify(value)]),400,'identity_rpc_invalid');
  const m=await f.merchant({name:'🐉'.repeat(50),expireAtMs:NOW+1,uiConfig:{tabs:{company:'现状'}}});
  assert.equal(m.expireAtMs,NOW+1);
  await errorIs(()=>f.merchant({name:'🐉'.repeat(51)}),400,'invalid_input','merchant_name_required');
  let updated=await f.invoke('merchant_configure',{merchantId:m.id,patch:{sceneType:'personal'}});
  assert.equal(updated.expireAtMs,NOW+1);assert.deepEqual(updated.uiConfig,{tabs:{company:'现状'}});
  updated=await f.invoke('merchant_configure',{merchantId:m.id,patch:{uiConfig:{contact:{questionnaireMode:'off'}}}});
  assert.deepEqual(updated.uiConfig,{contact:{questionnaireMode:'off'}});
  updated=await f.invoke('merchant_configure',{merchantId:m.id,patch:{uiConfig:null,expireAtMs:Date.parse('1960-01-01T00:00:00.001Z')}});
  assert.equal(updated.uiConfig,null);assert.equal(updated.expireAtMs,Date.parse('1960-01-01T00:00:00.001Z'));
  for(const patch of [{}, {unknown:1}, {sceneType:'bad'}, {expireAtMs:'2026-11-30'}, {expireAtMs:0.1}])
    await errorIs(()=>f.invoke('merchant_configure',{merchantId:m.id,patch}),400,'identity_rpc_invalid');
  const persisted=(await f.db.query('SELECT data_version::integer AS version,profile FROM card_app.merchants WHERE id=$1',[m.id])).rows[0];
  assert.equal(persisted.version,3);
  assert.deepEqual(persisted.profile,{name:'🐉'.repeat(50),description:''});
  assert.equal((await f.db.query('SELECT count(*)::integer AS n FROM card_app.admin_audit')).rows[0].n,1);
});

test('administrator CAS/session policy, rotation, replay post-state and current epoch are validated inside SQL',async t=>{
  const f=await fixture(t);await f.bootstrap();
  const current=await f.invoke('admin_credentials_get',{}, {actor:SERVICE});
  assert.deepEqual(current,{username:'sql-admin',verifier:VERIFIER,source:'hash',epoch:EPOCH,policy:[null,3_600_000]});
  const staleConfigure={expectedEpoch:null,newEpoch:NEXT_EPOCH,username:'next-admin',verifier:VERIFIER,source:'hash',policy:[null,1000]};
  await errorIs(()=>f.invoke('admin_credentials_configure',staleConfigure,{actor:SERVICE}),503,'admin_store_unavailable');
  const rotate={...staleConfigure,expectedEpoch:EPOCH};
  const rotationRequest=envelope('admin_credentials_configure',rotate,SERVICE);
  assert.deepEqual(await f.invoke('admin_credentials_configure',rotate,{actor:SERVICE,request:rotationRequest}),{epoch:NEXT_EPOCH});
  assert.deepEqual(await f.invoke('admin_credentials_configure',rotate,{actor:SERVICE,request:rotationRequest}),{epoch:NEXT_EPOCH});
  assert.equal((await f.db.query('SELECT count(*)::integer AS n FROM card_admin.admin_sessions')).rows[0].n,0);
  assert.equal(await f.invoke('admin_session_get',{expectedEpoch:EPOCH,tokenDigest:ADMIN_DIGEST},{actor:SERVICE}),null);
  await errorIs(()=>f.invoke('merchant_list',{appId:APP}),401,'admin_session_required');
  await errorIs(()=>f.invoke('admin_session_create',{expectedEpoch:EPOCH,tokenDigest:sha('old'),previousDigest:null,expiresAtMs:NOW+1000},{actor:SERVICE}),503,'admin_store_unavailable');
  await errorIs(()=>f.invoke('admin_session_create',{expectedEpoch:NEXT_EPOCH,tokenDigest:sha('bad ttl'),previousDigest:null,expiresAtMs:NOW+999},{actor:SERVICE}),400,'identity_rpc_invalid');
  const loginArgs={expectedEpoch:NEXT_EPOCH,tokenDigest:sha('new login'),previousDigest:null,expiresAtMs:NOW+1000};
  const loginRequest=envelope('admin_session_create',loginArgs,SERVICE);
  const login=await f.invoke('admin_session_create',loginArgs,{actor:SERVICE,request:loginRequest});
  assert.equal(login.expiresAtMs,NOW+1000);
  assert.deepEqual(await f.invoke('admin_session_create',loginArgs,{actor:SERVICE,request:loginRequest,nowMs:NOW+900}),login);
  assert.equal(await f.invoke('admin_session_get',{expectedEpoch:NEXT_EPOCH,tokenDigest:loginArgs.tokenDigest},{actor:SERVICE,nowMs:NOW+1000}),null);
  await errorIs(()=>f.invoke('admin_session_create',loginArgs,{actor:SERVICE,request:loginRequest,nowMs:NOW+1000}),503,'admin_store_unavailable');
  await f.invoke('admin_session_revoke',{tokenDigest:loginArgs.tokenDigest},{actor:SERVICE});
  await errorIs(()=>f.invoke('admin_session_create',loginArgs,{actor:SERVICE,request:loginRequest}),503,'admin_store_unavailable');
  const results=(await f.db.query('SELECT result FROM card_app.operation_requests')).rows;
  assert.ok(results.every(r=>!JSON.stringify(r.result).includes(VERIFIER)));
});

test('late duplicate session digest rolls back identity insertion, global cleanup and request persistence',async t=>{
  const f=await fixture(t);
  const tokenDigest=sha('unique-session');
  const first={appId:APP,openId:'one',tokenDigest,ttlMs:1000,expiresAtMs:NOW+1000};
  await f.invoke('owner_session_create',first,{actor:SERVICE});
  await f.db.query(`INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at)
    VALUES($1,$2,'one',pg_catalog.to_timestamp($3),pg_catalog.to_timestamp($4))`,[sha('expired-cleanup-sentinel'),APP,(NOW-2)/1000,(NOW-1)/1000]);
  const second={...first,openId:'must_rollback'};
  const request=envelope('owner_session_create',second,SERVICE);
  await sqlState(()=>f.invoke('owner_session_create',second,{actor:SERVICE,request}),'23505');
  assert.equal((await f.db.query("SELECT count(*)::integer AS n FROM card_app.wechat_identities WHERE open_id='must_rollback'")).rows[0].n,0);
  assert.equal((await f.db.query('SELECT count(*)::integer AS n FROM card_app.wechat_sessions WHERE token_digest=$1',[sha('expired-cleanup-sentinel')])).rows[0].n,1);
  assert.equal((await f.db.query('SELECT count(*)::integer AS n FROM card_app.operation_requests WHERE request_id=$1',[request.requestId])).rows[0].n,0);
});

test('fresh wall-clock compensation rejects a queued expired owner creation and administrator write',async t=>{
  const f=await fixture(t);await f.bootstrap();
  const args={appId:APP,openId:'must_not_expire_in_queue',tokenDigest:sha('queue-delay'),ttlMs:50,expiresAtMs:NOW+50};
  let queued;
  await f.db.transaction(async transaction=>{
    await transaction.query('SELECT pg_catalog.pg_advisory_xact_lock(8042026113001::bigint)');
    queued=f.invoke('owner_session_create',args,{actor:SERVICE}).then(result=>({result}),error=>({error}));
    await new Promise(resolve=>setTimeout(resolve,150));
  });
  const result=await queued;
  assert.ok(result.error,'the queued session must not succeed after its expiry');
  assert.equal(result.error.code,'PT401');
  assert.equal(JSON.parse(result.error.message.slice('CARD_ERROR_V1:'.length)).code,'merchant_session_required');
  assert.equal((await f.db.query('SELECT count(*)::integer AS n FROM card_app.wechat_identities')).rows[0].n,0);
  await f.db.query('UPDATE card_admin.admin_sessions SET expires_at=pg_catalog.to_timestamp($1) WHERE token_digest=$2',[(NOW+50)/1000,ADMIN_DIGEST]);
  await f.db.transaction(async transaction=>{
    await transaction.query('SELECT pg_catalog.pg_advisory_xact_lock(8042026113001::bigint)');
    queued=f.merchant({name:'must reject after queue'}).then(result=>({result}),error=>({error}));
    await new Promise(resolve=>setTimeout(resolve,150));
  });
  const administrator=await queued;
  assert.equal(administrator.error?.code,'PT401');
  assert.equal(JSON.parse(administrator.error.message.slice('CARD_ERROR_V1:'.length)).code,'admin_session_required');
  assert.equal((await f.db.query('SELECT count(*)::integer AS n FROM card_app.merchants')).rows[0].n,0);
});

test('owner replay rechecks current session, merchant availability, AppID and bound post-state',async t=>{
  const f=await fixture(t);await f.bootstrap();
  const m=await f.merchant();
  const digest=sha('owner-one');
  const owner={kind:'owner',appId:APP,tokenDigest:digest};
  const sessionArgs={appId:APP,openId:'owner_one',tokenDigest:digest,ttlMs:1000,expiresAtMs:NOW+1000};
  const sessionRequest=envelope('owner_session_create',sessionArgs,SERVICE);
  await f.invoke('owner_session_create',sessionArgs,{actor:SERVICE,request:sessionRequest});
  const codeDigest=sha('issued-invite');
  const inviteArgs={merchantId:m.id,appId:APP,codeDigest,expiresAtMs:NOW+86_400_000};
  const inviteRequest=envelope('invite_issue',inviteArgs,ADMIN);
  await f.invoke('invite_issue',inviteArgs,{request:inviteRequest});
  const redeemArgs={appId:APP,tokenDigest:digest,codeDigest};
  const redeemRequest=envelope('invite_redeem',redeemArgs,owner);
  const result=await f.invoke('invite_redeem',redeemArgs,{actor:owner,request:redeemRequest});
  assert.deepEqual(await f.invoke('invite_redeem',redeemArgs,{actor:owner,request:redeemRequest,nowMs:NOW+900}),result);
  await errorIs(()=>f.invoke('invite_issue',inviteArgs,{request:inviteRequest}),400,'invalid_invite','invalid_or_expired');
  await errorIs(()=>f.invoke('invite_redeem',redeemArgs,{actor:owner,request:redeemRequest,nowMs:NOW+1000}),401,'merchant_session_required');
  await errorIs(()=>f.invoke('owner_session_get',{appId:OTHER_APP,tokenDigest:digest},{actor:owner}),400,'identity_rpc_invalid');
  await f.invoke('merchant_configure',{merchantId:m.id,patch:{expireAtMs:NOW}});
  await errorIs(()=>f.invoke('invite_redeem',redeemArgs,{actor:owner,request:redeemRequest}),403,'merchant_expired');
  await f.invoke('merchant_set_enabled',{merchantId:m.id,enabled:false});
  assert.equal(await f.invoke('owner_session_get',{appId:APP,tokenDigest:digest},{actor:owner}),null);
  await errorIs(()=>f.invoke('owner_session_create',sessionArgs,{actor:SERVICE,request:sessionRequest}),403,'merchant_disabled');
  await f.invoke('owner_session_revoke',{appId:APP,tokenDigest:digest},{actor:owner});
});

test('audit retains exactly 500 by id, exposes 20, computes real PG/media/queue totals, and all 21 tables clean to zero',async t=>{
  const f=await fixture(t);await f.bootstrap();
  const m=await f.merchant();
  for(let n=0;n<510;n++) await f.invoke('merchant_set_enabled',{merchantId:m.id,enabled:n%2===1},{nowMs:NOW-(n%7)});
  const retained=(await f.db.query('SELECT id::text,action,merchant_id,occurred_at FROM card_app.admin_audit ORDER BY id DESC')).rows;
  assert.equal(retained.length,500);
  const count=(await f.db.query('SELECT count(*)::integer AS n FROM card_app.admin_audit')).rows[0].n;
  await f.invoke('merchant_set_enabled',{merchantId:m.id,enabled:true});
  await f.invoke('merchant_configure',{merchantId:m.id,patch:{uiConfig:{}}});
  assert.equal((await f.db.query('SELECT count(*)::integer AS n FROM card_app.admin_audit')).rows[0].n,count);
  const objects={main:{bucket:'synthetic',objectKey:'synthetic',contentType:'image/png',bytes:10,sha256:'0'.repeat(64)}};
  await f.db.query(`INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,objects)
    VALUES('image',$1,'image','image/png',10,$2),('video',$1,'video','video/mp4',20,$3)`,[m.id,JSON.stringify(objects),JSON.stringify({...objects,poster:{bytes:3}})]);
  for(const [n,state,attempts,mode] of [[0,'pending',0,'simulated'],[1,'pending',1,'simulated'],[2,'sending',1,'simulated'],
    [3,'delivered',1,'simulated'],[4,'failed',1,'simulated'],[5,'unknown',1,'simulated'],[6,'cancelled',1,'simulated'],[7,'pending',0,'wecom']]) {
    await f.db.query(`INSERT INTO card_app.notification_outbox(id,merchant_id,binding_id,kind,mode,state,attempts,available_at,payload)
      VALUES($1,$2,'synthetic','lead',$3,$4,$5,pg_catalog.to_timestamp($6),'{}')`,[`queue-${n}`,m.id,mode,state,attempts,(NOW+n)/1000]);
  }
  const ops=await f.invoke('admin_operations_get',{});
  assert.equal(ops.audit.length,20);
  assert.deepEqual(ops.audit.map(r=>r.action),retained.slice(0,20).map(r=>r.action));
  assert.ok(ops.audit.every(r=>Number.isSafeInteger(r.at)));
  assert.deepEqual({...ops.storage,databaseBytes:0},{databaseBytes:0,mediaCount:2,mediaBytes:33,imageCount:1,videoCount:1});
  assert.ok(ops.storage.databaseBytes>0);
  assert.deepEqual(ops.notifications,{pending:2,retrying:1,sending:1,delivered:1,failed:1,unknown:1,cancelled:1,nextAttemptAt:NOW});
  assert.equal(ops.notificationChannels.simulated.pending,1);
  assert.equal(ops.notificationChannels.wecom.pending,1);
  const deletionOrder=['operation_requests','notification_outbox','card_leads','card_visitors','shared_cards','card_publications','card_templates',
    'catalog_products','catalog_terms','notification_settings','notification_attempts','admin_audit','wechat_sessions','activation_invites',
    'wechat_identities','merchant_media','system_settings','platform_media','merchants'];
  for(const name of deletionOrder) await f.db.query(`DELETE FROM card_app.${name}`);
  await f.db.query('DELETE FROM card_admin.admin_sessions');await f.db.query('DELETE FROM card_admin.admin_credentials');
  assert.deepEqual((await f.control(IDENTITY_COUNTS_SQL)).rows,FOUNDATION_APPLICATION_TABLES.map(table_name=>({table_name,row_count:'0'})));
  assert.equal((await f.control(IDENTITY_LEDGER_SQL)).rows.length,2);
  assert.deepEqual(validateIdentityCatalog((await f.control(IDENTITY_CATALOG_SQL)).rows[0].catalog),[]);
});
