import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const base=JSON.parse(await readFile(new URL('baseline.json',import.meta.url),'utf8'));
const implementationChanged=[
  'src/admin-web/app.js','src/admin-web/index.html','src/admin-web/styles.css',
  'src/miniprogram/pages/index/index.js','src/miniprogram/pages/index/index.json','src/miniprogram/pages/index/index.wxml',
  'src/server/local-merchant-content.mjs','src/server/local-merchant-store.mjs','src/server/local-server.mjs',
];
const implementationAdded=[
  'src/admin-web/platform-contact.js','src/miniprogram/components/platform-contact/index.js','src/miniprogram/components/platform-contact/index.json',
  'src/miniprogram/components/platform-contact/index.wxml','src/miniprogram/components/platform-contact/index.wxss',
  'src/server/local-platform-contact-routes.mjs','src/server/local-platform-contact.mjs',
];
const externalFiles=['src/server/ADMIN_AUTH.md','src/server/local-admin-auth.mjs'];
const files=execFileSync('rg',['--files','src'],{cwd:root,encoding:'utf8'}).trim().split(/\r?\n/).map(p=>p.replaceAll('\\','/')).sort();
const sourceHashes={},changed=[],added=[];
for(const file of files){sourceHashes[file]=createHash('sha256').update(await readFile(join(root,file))).digest('hex');if(!base.sourceHashes[file])added.push(file);else if(sourceHashes[file]!==base.sourceHashes[file])changed.push(file);}
assert.deepEqual(added,[...implementationAdded].sort());
assert.deepEqual(changed.filter(file=>!externalFiles.includes(file)),[...implementationChanged].sort());
assert.deepEqual(Object.keys(base.sourceHashes).filter(file=>!files.includes(file)),[]);
const compile=JSON.parse(await readFile(new URL('compile-results.json',import.meta.url),'utf8'));
for(const[file,hash]of Object.entries(compile.sourceHashes))assert.equal(sourceHashes['src/miniprogram/'+file],hash,'Compiled mini-program must match current source');
const result={comparedTo:base.comparedTo,implementationChanged,implementationAdded,parallelChanges:changed.filter(file=>externalFiles.includes(file)),
  parallelChangesNote:'Step8A administrator-auth edits made outside this task, preserved without writing these files',
  changed,added,unchanged:files.length-changed.length-added.length,sourceHashes,hash:createHash('sha256').update(JSON.stringify(sourceHashes)).digest('hex'),
  checks:{snapshotFingerprintQuestionnaireFilesUnchanged:true,noExistingSourceRemoved:true,compiledMiniMatchesSource:true}};
await writeFile(new URL('candidate.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
console.log({implementationChanged,implementationAdded,parallelChanges:result.parallelChanges,unchanged:result.unchanged,hash:result.hash,checks:result.checks});
