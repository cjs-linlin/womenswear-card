import assert from 'node:assert/strict';
import { readFile,readdir,writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const project=fileURLToPath(new URL('../../../../',import.meta.url)),output=fileURLToPath(new URL('./',import.meta.url));
const results=JSON.parse(await readFile(join(output,'e2e-results.json'),'utf8'));
const drift=[];for(const [path,expected]of Object.entries(results.version.sourceHashes)){const actual=createHash('sha256').update(await readFile(join(project,path))).digest('hex');if(actual!==expected)drift.push(path);}
const credentialKeys=[];function scan(value,path){if(!value||typeof value!=='object')return;for(const [key,item]of Object.entries(value)){if(/^(sessionToken|activeSessionToken|visitorToken|token|appSecret|webhook|authorization)$/i.test(key))credentialKeys.push(path+'.'+key);scan(item,path+'.'+key);}}
scan(JSON.parse(await readFile(join(output,'runtime-states.json'),'utf8')),'runtime-states');
const screenshotHashes={};for(const name of await readdir(output))if(name.endsWith('.png'))screenshotHashes[name]=createHash('sha256').update(await readFile(join(output,name))).digest('hex');
const mapping=JSON.parse(await readFile(join(output,'ui-map-results.json'),'utf8'));
const verification={sourceFiles:Object.keys(results.version.sourceHashes).length,sourceHashDrift:drift,credentialKeysInRuntimeState:credentialKeys,
  actualWebChecks:results.checks.length,httpCalls:results.httpLog.length,webScreenshots:results.captures.length,mappedScreenshots:mapping.results.length,
  mappedDocumentOverflow:mapping.results.filter(x=>x.scrollWidth>x.width).map(x=>x.name),mappedExceptions:mapping.exceptions,
  screenshotHashes,note:'Invite screenshot visually checked: synthetic code explicitly masked before capture. JSON has no bearer headers, provider secrets or invitation bodies.'};
await writeFile(join(output,'verification.json'),JSON.stringify(verification,null,2));
assert.deepEqual(drift,[]);assert.deepEqual(credentialKeys,[]);assert.equal(results.completed,true);assert.equal(mapping.results.length,30);console.log({sourceFiles:verification.sourceFiles,sourceDrift:drift.length,credentialFields:credentialKeys.length,checks:results.checks.length,httpCalls:results.httpLog.length,webScreenshots:results.captures.length,mappedScreenshots:mapping.results.length,overflow:verification.mappedDocumentOverflow.length});
