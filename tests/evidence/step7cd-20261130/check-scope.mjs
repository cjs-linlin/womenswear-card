import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const baseline=JSON.parse(await readFile(new URL('baseline.json',import.meta.url),'utf8'));
const candidate=JSON.parse(await readFile(new URL('candidate.json',import.meta.url),'utf8'));
const files=execFileSync('rg',['--files','src'],{cwd:root,encoding:'utf8'}).trim().split(/\r?\n/).map(f=>f.replaceAll('\\','/')).sort();
assert.deepEqual(files,Object.keys(candidate.sourceHashes).sort());
const changed=[];
for(const file of files){
 const actual=createHash('sha256').update(await readFile(join(root,file))).digest('hex');
 assert.equal(actual,candidate.sourceHashes[file],file+' candidate mismatch');
 if(actual!==baseline.sourceHashes[file])changed.push(file);
}
assert.deepEqual(changed,candidate.changedSourceFiles);
assert.equal(changed.length,21);
assert.ok(changed.every(file=>file.startsWith('src/miniprogram/')));
assert.deepEqual(files.filter(file=>!(file in baseline.sourceHashes)),['src/miniprogram/lib/showcase-view.wxml','src/miniprogram/lib/showcase-view.wxss']);
for(const file of ['src/miniprogram/pages/card/index.js','src/miniprogram/pages/card/contact.js','src/miniprogram/lib/ui-config.js',
 'src/miniprogram/pages/templates/model.js','src/miniprogram/pages/templates/picker.js','src/miniprogram/lib/api.js'])assert.equal(candidate.sourceHashes[file],baseline.sourceHashes[file]);
const compilation=JSON.parse(await readFile(new URL('compile-results.json',import.meta.url),'utf8'));
for(const[file,hash]of Object.entries(compilation.sourceHashes))assert.equal(hash,candidate.sourceHashes['src/miniprogram/'+file],file+' compiled source mismatch');
const result={candidateHash:candidate.candidateHash,sourceFiles:files.length,changedSourceFiles:changed.length,
 originalUnchangedFiles:Object.keys(baseline.sourceHashes).length-(changed.length-2),backendAndAdminUnchanged:true,
 snapshotsQuestionnaireApiAndTemplateDataRulesUnchanged:true,compileMatchesCandidate:true};
await writeFile(new URL('scope-results.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
console.log(result);
