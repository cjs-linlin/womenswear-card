import {readdir,mkdir,writeFile} from 'node:fs/promises';
import {join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const binaries='D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec';
async function files(directory){return (await Promise.all((await readdir(directory,{withFileTypes:true})).map(entry=>entry.isDirectory()?files(join(directory,entry.name)):/\.(?:js|wxml|wxss)$/.test(entry.name)?[join(directory,entry.name)]:[]))).flat();}
const results=[];
for(const scene of ['merchant','personal']){
  const mini=join(root,'.tmp/step5a-manual-s7a-'+scene,'src/miniprogram');
  const output=join(root,'.tmp/step7g-20261130/preview-compile',scene);await mkdir(output,{recursive:true});
  const source=await files(mini),checks=[];
  for(const [extension,binary,flags,destination] of [['.wxml','wcc.exe',['-d'],'wxml.js'],['.wxss','wcsc.exe',['-pc','16'],'wxss.js']]){
    const inputs=source.filter(file=>file.endsWith(extension)).map(file=>relative(mini,file).replaceAll('\\','/')).sort();
    const result=spawnSync(join(binaries,binary),[...flags,'-o',join(output,destination),...inputs],{cwd:mini,windowsHide:true,encoding:'utf8'});
    checks.push({binary,count:inputs.length,status:result.status,stderr:result.stderr,error:result.error?.message});
  }
  const javascript=source.filter(file=>file.endsWith('.js')).map(file=>{const result=spawnSync(process.execPath,['--check',file],{windowsHide:true,encoding:'utf8'});return{file:relative(mini,file).replaceAll('\\','/'),status:result.status,stderr:result.stderr};});
  results.push({environment:scene,checks,javascript});
}
await writeFile(new URL('preview-compile-results.json',import.meta.url),JSON.stringify({method:'Official offline compilation only, no services or IDE',results},null,2)+'\n');
console.log(results.map(result=>({environment:result.environment,checks:result.checks,javascript:result.javascript.length,failures:result.javascript.filter(check=>check.status!==0).length})));
if(results.some(result=>[...result.checks,...result.javascript].some(check=>check.status!==0)))process.exitCode=1;
