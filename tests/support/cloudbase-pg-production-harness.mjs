import { randomUUID } from 'node:crypto';
import { RUNTIME_ENVIRONMENT } from './cloudbase-pg-runtime-harness.mjs';
import { createUi3Database } from './cloudbase-pg-ui3-harness.mjs';
import { createStorageServices } from '../../src/server/storage/create-store.mjs';
import { PRODUCTION_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/production-runtime.mjs';

export const PRODUCTION_TEST_ENVIRONMENT = Object.freeze({ ...RUNTIME_ENVIRONMENT,
  CARD_STORAGE_BACKEND:'cloudbase-pg',CARD_CLOUDBASE_PG_ENABLED:'1',CARD_CLOUDBASE_STORAGE_BUCKET:'card-business-private',
  ADMIN_USERNAME:'synthetic-production-admin',ADMIN_PASSWORD:'Synthetic-production-password-123',ADMIN_PUBLIC_ORIGIN:'https://production.invalid',
  CARD_WECOM_ENCRYPTION_KEY:Buffer.alloc(32,19).toString('base64url'),CARD_NOTIFICATION_WORKER_ENABLED:'0',CARD_NOTIFICATION_SEND_ENABLED:'0',
});
// A real versioned PG database and the production factories/provider are used.
// Only HTTP delivery is simulated; no MemoryBlobStore or real network is used.
export async function createProductionHarness(t,{beforeFetch,afterFetch,now=Date.now,environment:patch={},includeCapacity=true,includeLinear=includeCapacity,includeProjection=includeLinear,includeReadBudget=includeProjection,includeCommitSlots=includeReadBudget,includeGatewayBudget=includeCommitSlots,includeLockBudget=includeGatewayBudget,includeTemplateVisibility=includeLockBudget,includePublicRead=includeTemplateVisibility,includeUi2=includePublicRead,includeUi3=includeUi2,includeUi4=includeUi3!==false&&includeUi2!==false,includeMobile=includeUi4,includeMobileRuntime=includeMobile}={}) {
  const db=await createUi3Database({includeUi4,includeMobile,includeMobileRuntime,includeCapacity,includeLinear,includeProjection,includeReadBudget,includeCommitSlots,includeGatewayBudget,includeLockBudget,includeTemplateVisibility,includePublicRead,includeUi2,includeUi3}),environment={...PRODUCTION_TEST_ENVIRONMENT,...patch};
  const requests=[],objects=new Map(),services=[];
  const allowed=new Set(PRODUCTION_RPC_DESCRIPTORS.map(d=>d.name));
  const fetchImpl=async(url,init={})=>{
    const parsed=new URL(url),headers=new Headers(init.headers),path=parsed.pathname;
    if(parsed.origin!==environment.CARD_CLOUDBASE_BASE_URL||headers.get('authorization')!==`Bearer ${environment.CLOUDBASE_APIKEY}`)return Response.json({code:'INVALID_CREDENTIALS'},{status:401});
    const event={path,method:init.method??'GET',headers,params:typeof init.body==='string'?JSON.parse(init.body):null};requests.push(event);
    const injected=await beforeFetch?.(event);if(injected)return injected;
    let response;
    if(path.startsWith('/v1/rdb/rest/rpc/')) {
      const name=path.slice('/v1/rdb/rest/rpc/'.length),p=event.params;
      if(!allowed.has(name))return Response.json({code:'DATABASE_PGRST202'},{status:404});
      try{
        const hasRequest=Object.hasOwn(p,'p_request');
        const value=(await db.transaction(async tx=>{
          await tx.exec('SET LOCAL ROLE service_role');await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
          return tx.query(`SELECT public.${name}($1::jsonb,$2::jsonb${hasRequest?',$3::jsonb':''}) AS value`,
            [JSON.stringify(p.p_context),JSON.stringify(p.p_args),...(hasRequest?[JSON.stringify(p.p_request)]:[])]);
        })).rows[0].value;
        response=Response.json(value);
      }catch(error){const status=/^PT[45]\d{2}$/.test(error.code)?Number(error.code.slice(2)):500;
        response=Response.json({code:`DATABASE_${error.code??'UNKNOWN'}`,message:status===500?'Synthetic database failure.':error.message},{status});}
    }else if(path==='/v1/storages/bucket/card-business-private') {
      const bucket=(await db.query("SELECT * FROM storage.buckets WHERE id='card-business-private'")).rows[0];response=Response.json(bucket);
    }else if(path==='/v1/storages/object/list/card-business-private') {
      const rows=[...objects.entries()].filter(([key])=>key.startsWith(event.params.prefix)).map(([key,v])=>({key,metadata:{size:v.bytes.length,mimetype:v.type},created_at:v.createdAt}))
        .sort((a,b)=>Buffer.compare(Buffer.from(a.key),Buffer.from(b.key)));
      const offset=event.params.cursor?Number(event.params.cursor.split(':')[1]):0,limit=event.params.limit,hasNext=offset+limit<rows.length;
      response=Response.json({objects:rows.slice(offset,offset+limit),folders:[],hasNext,nextCursor:hasNext?'fixture:'+(offset+limit):null});
    }else{
      const info=path.startsWith('/v1/storages/object/info/'),prefix=info?'/v1/storages/object/info/card-business-private/':'/v1/storages/object/card-business-private/';
      if(!path.startsWith(prefix))throw Error('Non-allowlisted fixture route');
      const key=path.slice(prefix.length).split('/').map(decodeURIComponent).join('/'),v=objects.get(key);
      if(event.method==='POST') {
        if(v)response=Response.json({code:'AssetAlreadyExists'},{status:409});
        else{
          const value={bytes:Buffer.from(init.body),type:headers.get('content-type'),createdAt:new Date().toISOString()};
          await db.query("INSERT INTO storage.objects(id,bucket_id,name,metadata,version,created_at) VALUES($1,'card-business-private',$2,$3::jsonb,'1',$4)",
            [randomUUID(),key,JSON.stringify({size:value.bytes.length,contentLength:value.bytes.length,mimetype:value.type}),value.createdAt]);
          objects.set(key,value);response=Response.json({Id:randomUUID(),Key:'card-business-private/'+key});
        }
      }else if(event.method==='DELETE') {
        objects.delete(key);await db.query("DELETE FROM storage.objects WHERE bucket_id='card-business-private' AND name=$1",[key]);response=Response.json({deleted:true});
      }else if(!v)response=Response.json({code:'NoSuchKey'},{status:404});
      else if(info)response=Response.json({name:key,bucket_id:'card-business-private',size:v.bytes.length,content_type:v.type,version:'1',created_at:v.createdAt});
      else{
        const range=headers.get('range'),match=/^bytes=(\d+)-(\d+)$/.exec(range??'');
        const bytes=match?v.bytes.subarray(Number(match[1]),Number(match[2])+1):v.bytes;
        response=new Response(event.method==='HEAD'?null:bytes,{status:match?206:200,headers:{'Content-Type':v.type,'Content-Length':String(bytes.length),
          ...(match?{'Content-Range':`bytes ${match[1]}-${match[2]}/${v.bytes.length}`}:{})}});
      }
    }
    await afterFetch?.({...event,response});return response;
  };
  async function createServices(options={}) {
    const runtime=await createStorageServices({environment,options:{now,fetchImpl,...options}});services.push(runtime);return runtime;
  }
  let closing;const close=()=>closing??=(async()=>{for(const s of services)await s.close();await db.close();})();
  t?.after(close);
  return {db,environment,requests,objects,fetchImpl,createServices,close};
}
