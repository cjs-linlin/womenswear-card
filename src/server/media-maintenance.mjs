import { parseProductionConfig } from './production-config.mjs';
import { createStorageServices } from './storage/create-store.mjs';

// Explicit operator job; importing or starting the normal server does not scan
// storage. Run with the same secret environment as the production container.
export async function runMediaMaintenance({ environment=process.env,limit=100,servicesFactory=createStorageServices }={}) {
  const configuration=parseProductionConfig(environment);
  if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new Error('媒体维护批量需要是1至100。');
  const services=await servicesFactory({backend:'cloudbase-pg',environment,adminConfiguration:configuration.adminConfiguration,
    options:{authMode:'wechat',wecomEncryptionKey:configuration.wecomEncryptionKey,notificationSendingEnabled:false,workerEnabled:false}});
  try {
    const result=await services.runWorker(()=>services.mediaControls.sweepMedia({limit}));
    return {claimed:result.claimed,deleted:result.deleted};
  }finally{await services.close();}
}
if(import.meta.main){
  try{
    const args=process.argv.slice(2);
    if(!args.includes('--once')||args.some(v=>v!=='--once'&&!/^--limit=(?:[1-9]\d?|100)$/.test(v)))throw Error();
    const limitArg=args.find(v=>v.startsWith('--limit='));
    console.log(JSON.stringify(await runMediaMaintenance({limit:limitArg?Number(limitArg.slice(8)):100})));
  }catch{console.error('媒体维护未完成，请核对配置和持久检查点后重试。');process.exitCode=1;}
}
