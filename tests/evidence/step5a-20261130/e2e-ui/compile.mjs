// Official offline compilation into this review's evidence directory only; no IDE connection.
import { readdir, mkdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const project=fileURLToPath(new URL('../../../../',import.meta.url));
const mini=join(project,'src/miniprogram');
const output=fileURLToPath(new URL('build/',import.meta.url));
const binaries='D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec';
async function files(directory){const entries=await readdir(directory,{withFileTypes:true});return (await Promise.all(entries.map(e=>e.isDirectory()?files(join(directory,e.name)):[join(directory,e.name)]))).flat();}
await mkdir(output,{recursive:true});const source=await files(mini);const results=[];
for(const [extension,binary,flags,destination] of [['.wxml','wcc.exe',['-d'],'wxml.js'],['.wxss','wcsc.exe',['-pc','15'],'wxss.js']]){
 const inputs=source.filter(p=>p.endsWith(extension)).map(p=>relative(mini,p).replaceAll('\\','/')).sort();
 const result=spawnSync(join(binaries,binary),[...flags,'-o',join(output,destination),...inputs],{cwd:mini,windowsHide:true,encoding:'utf8'});
 results.push({binary,count:inputs.length,exitCode:result.status,error:result.error?.message,stderr:result.stderr});
}
await writeFile(new URL('compile-results.json',import.meta.url),JSON.stringify({method:'Official offline compilation only; does not establish native runtime acceptance',results},null,2));console.log(results);if(results.some(r=>r.exitCode!==0))process.exitCode=1;
