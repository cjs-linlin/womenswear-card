import assert from 'node:assert/strict';
import {readFile,writeFile,readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {join,relative} from 'node:path';
const lines=(await readFile('.dockerignore','utf8')).split(/\r?\n/).filter(s=>s&& !s.startsWith('#'));
function expression(pattern){let result='';for(let i=0;i<pattern.length;i++){
  if(pattern.slice(i,i+3)==='**/'){result+='(?:.*/)?';i+=2;}
  else if(pattern.slice(i,i+2)==='**'){result+='.*';i++;}
  else if(pattern[i]==='*')result+='[^/]*';else if(pattern[i]==='?')result+='[^/]';else result+=pattern[i].replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
}return new RegExp('^(?:'+result.replace(/\/$/,'')+')(?:/.*)?$');}
const rules=lines.map(s=>({include:s.startsWith('!'),regex:expression(s.replace(/^!/,''))}));
const included=p=>rules.reduce((state,r)=>r.regex.test(p)?r.include:state,true);
async function walk(d){return(await Promise.all((await readdir(d,{withFileTypes:true})).map(e=>e.isDirectory()?walk(join(d,e.name)):[join(d,e.name)]))).flat();}
const mobile=(await walk('src/mobile-web')).map(p=>p.replaceAll('\\','/'));
const required=[...mobile,'src/admin-web/merchant-login.js','src/admin-web/assets/lucide/pencil.svg','src/admin-web/assets/lucide/eye.svg','src/admin-web/ui-kit/ui-kit.css','src/admin-web/ui-kit/components.css','src/admin-web/ui-kit/loaders.css'];
for(const p of required)assert.equal(included(p),true,'Required public runtime omitted: '+p);
const denied=['.env.production','.private/production.json','.tmp/build/secrets.txt','src/mobile-web/.private/credentials.json','src/mobile-web/local.sqlite','src/server/local-data/merchants.sqlite','src/server/node_modules/module/index.mjs','tests/evidence/mobile-merchant-h5/preview.mjs'];
for(const p of denied)assert.equal(included(p),false,'Private/test artifact included: '+p);
const dockerfile=await readFile('Dockerfile','utf8');assert.match(dockerfile,/COPY[^\n]*src\/mobile-web\/[^\n]*src\/mobile-web\//);
const command=spawnSync('docker',['--version'],{encoding:'utf8',windowsHide:true});
const report={passed:true,method:'static Docker COPY and positive-context rule audit; not a container build',required,denied,dockerAvailable:command.status===0,dockerVersion:command.status===0?command.stdout.trim():null};
await writeFile('tests/evidence/mobile-h5-production-prep/container-context-check.json',JSON.stringify(report,null,2));console.log(JSON.stringify({passed:true,required:required.length,denied:denied.length,dockerAvailable:report.dockerAvailable},null,2));
