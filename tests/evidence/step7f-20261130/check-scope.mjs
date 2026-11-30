import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const base=JSON.parse(await readFile(new URL('baseline.json',import.meta.url),'utf8'));
const files=execFileSync('rg',['--files','src'],{cwd:root,encoding:'utf8'}).trim().split(/\r?\n/).map(f=>f.replaceAll('\\','/')).sort();
assert.deepEqual(files,Object.keys(base.sourceHashes).sort());
const hashes={},changed=[];
for(const file of files){hashes[file]=createHash('sha256').update(await readFile(join(root,file))).digest('hex');if(hashes[file]!==base.sourceHashes[file])changed.push(file);}
assert.deepEqual(changed,[...base.allowedSourceFiles].sort());
const component='src/miniprogram/components/merchant-cards/index.js';
const current=await readFile(join(root,component),'utf8'),previous=await readFile(join(root,base.byteBackup,component),'utf8');
const originalMethods=source=>source.slice(source.indexOf('    buildShareMessage(event)')).replaceAll('\r\n','\n');
assert.ok(current.indexOf('    buildShareMessage(event)')>0);
assert.equal(originalMethods(current),originalMethods(previous),'share, refreshCurrent and sync method bodies must remain identical');
const compile=JSON.parse(await readFile(new URL('compile-results.json',import.meta.url),'utf8'));
for(const[file,hash]of Object.entries(compile.sourceHashes))assert.equal(hash,hashes['src/miniprogram/'+file]);
const result={baseHead:base.head,branch:base.branch,byteBackup:base.byteBackup,comparedTo:'Step7F started working tree',changedSourceFiles:changed,
 sourceHashes:hashes,candidateHash:createHash('sha256').update(JSON.stringify(hashes)).digest('hex'),unchangedSourceFiles:files.length-changed.length,
 checks:{originalShareRefreshSyncMethodsUnchanged:true,backendAdminSnapshotQuestionnaireUnchanged:true,noSourceAddedOrRemoved:true,compileMatchesCandidate:true}};
await writeFile(new URL('candidate.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
console.log({changedSourceFiles:changed,unchangedSourceFiles:result.unchangedSourceFiles,checks:result.checks,candidateHash:result.candidateHash});
