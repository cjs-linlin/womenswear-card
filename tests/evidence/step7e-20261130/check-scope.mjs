import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const baseline=JSON.parse(await readFile(new URL('baseline.json',import.meta.url),'utf8'));
const files=execFileSync('rg',['--files','src'],{cwd:root,encoding:'utf8'}).trim().split(/\r?\n/).map(f=>f.replaceAll('\\','/')).sort();
assert.deepEqual(files,Object.keys(baseline.sourceHashes).sort());
const hashes={},changed=[];
for(const file of files){
 hashes[file]=createHash('sha256').update(await readFile(join(root,file))).digest('hex');
 if(hashes[file]!==baseline.sourceHashes[file])changed.push(file);
}
assert.deepEqual(changed,[...baseline.allowedSourceFiles].sort());
assert.ok(changed.every(file=>/\.(wxml|wxss)$/.test(file)));
const compile=JSON.parse(await readFile(new URL('compile-results.json',import.meta.url),'utf8'));
for(const[file,hash]of Object.entries(compile.sourceHashes))assert.equal(hash,hashes['src/miniprogram/'+file]);
const result={baseHead:baseline.head,branch:baseline.branch,comparedTo:'Step7E initial working tree',changedSourceFiles:changed,sourceHashes:hashes,
 candidateHash:createHash('sha256').update(JSON.stringify(hashes)).digest('hex'),checks:{noJavaScriptChanges:true,noBackendOrAdminChanges:true,
 noDataOrSnapshotChanges:true,noSourceAddedOrRemoved:true,compileMatchesCandidate:true},unchangedSourceFiles:files.length-changed.length};
await writeFile(new URL('candidate.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
console.log({changedSourceFiles:changed,unchangedSourceFiles:result.unchangedSourceFiles,checks:result.checks,candidateHash:result.candidateHash});
