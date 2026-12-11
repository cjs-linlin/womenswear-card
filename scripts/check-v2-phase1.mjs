import {readdir,mkdir,writeFile,readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import './package-v2-phase1.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const mini=join(root,'.tmp/v2-phase1-20261211/acceptance/miniprogram');
const output=join(root,'tests/evidence/v2-phase1-20261211');await mkdir(output,{recursive:true});
async function walk(dir){return(await Promise.all((await readdir(dir,{withFileTypes:true})).map(e=>e.isDirectory()?walk(join(dir,e.name)):join(dir,e.name)))).flat();}
const files=await walk(mini),results=[];
const binaries='D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec';
const build=join(root,'.tmp/v2-phase1-20261211/build');await mkdir(build,{recursive:true});
for(const[ext,bin,flags]of[['.wxml','wcc.exe',['-d']],['.wxss','wcsc.exe',['-pc','20']]]){
 const inputs=files.filter(f=>f.endsWith(ext)).map(f=>relative(mini,f).replaceAll('\\','/'));
 const run=spawnSync(join(binaries,bin),[...flags,'-o',join(build,bin+'.js'),...inputs],{cwd:mini,encoding:'utf8',windowsHide:true});results.push({bin,count:inputs.length,status:run.status,error:run.error?.message,stderr:run.stderr});
}
for(const file of files.filter(f=>f.endsWith('.js'))){const r=spawnSync(process.execPath,['--check',file],{encoding:'utf8',windowsHide:true});results.push({file:relative(mini,file),status:r.status,stderr:r.stderr});}
for(const file of files.filter(f=>f.endsWith('.json'))){JSON.parse(await readFile(file,'utf8'));}
const api=await readFile(join(mini,'lib/api.js'),'utf8');if(!api.includes("const API_ORIGIN = 'http://127.0.0.1:18981';"))throw Error('Candidate origin was not isolated');
const report={passed:results.every(r=>r.status===0),method:'official offline compiler, Node syntax/JSON, isolated candidate only; not native WeChat',jsonCount:files.filter(f=>f.endsWith('.json')).length,results};
await writeFile(join(output,'candidate-checks.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,compilers:results.slice(0,2),javascript:results.length-2,json:report.jsonCount}));if(!report.passed)process.exitCode=1;
