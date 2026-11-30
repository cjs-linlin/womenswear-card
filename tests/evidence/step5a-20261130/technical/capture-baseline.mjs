import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../../../../',import.meta.url));
const paths=[
  'src/server/local-ui-config.mjs','src/server/local-merchant-store.mjs','src/server/local-cards.mjs',
  'src/server/local-leads.mjs','src/server/local-server.mjs','src/server/local-wechat-auth.mjs',
  'src/server/local-content-routes.mjs','src/server/local-card-routes.mjs','src/server/local-lead-routes.mjs',
  'src/server/local-merchant-content.mjs','src/server/local-notifications.mjs','src/admin-web/app.js',
  'src/admin-web/index.html','src/miniprogram/lib/ui-config.js','src/miniprogram/pages/card/index.js',
  'src/miniprogram/pages/card/contact.js','src/miniprogram/pages/card/index.wxml',
  'tests/server/local-scene-config.test.mjs','tests/miniprogram/scene-harness.mjs',
];
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const output={capturedAt:new Date().toISOString(),head:git('rev-parse','HEAD'),branch:git('branch','--show-current'),
  changedSourcePaths:git('diff','--name-only','HEAD','--','src/server','src/admin-web','src/miniprogram').split(/\r?\n/).filter(Boolean),files:[]};
for(const path of paths){const bytes=await readFile(new URL('../../../../'+path,import.meta.url));output.files.push({path,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});}
await writeFile(new URL('source-baseline.json',import.meta.url),JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify({head:output.head,branch:output.branch,files:output.files.length,changedServerOrAdmin:output.changedSourcePaths.filter(x=>x.startsWith('src/server/')||x.startsWith('src/admin-web/'))}));
