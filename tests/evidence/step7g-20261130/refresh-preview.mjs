// Only update reviewed frontend bytes in the existing isolated preview copies.
// Never read private directories/databases, call services, or control the IDE.
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir, realpath, copyFile} from 'node:fs/promises';
import {createHash, randomBytes} from 'node:crypto';
import {dirname, join, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=await realpath(fileURLToPath(new URL('../../../',import.meta.url)));
const baseline=JSON.parse(await readFile(new URL('baseline.json',import.meta.url),'utf8'));
const candidate=JSON.parse(await readFile(new URL('candidate.json',import.meta.url),'utf8'));
const hash=async file=>{try{return createHash('sha256').update(await readFile(file)).digest('hex');}catch(error){if(error.code==='ENOENT')return null;throw error;}};
const backupRoot='.tmp/step7g-preview-backup-20261130-'+randomBytes(4).toString('hex');
const plans=[];
for(const scene of ['merchant','personal']){
  const target=await realpath(join(root,'.tmp/step5a-manual-s7a-'+scene));
  assert.ok(target.startsWith(resolve(root,'.tmp')+sep));
  const before={};
  // Public files only. Private runtime directories and private configs are excluded.
  for(const file of [...Object.keys(baseline.sourceHashes),'project.config.json'])before[file]=await hash(join(target,file));
  for(const file of candidate.changedSourceFiles){
    assert.ok(file.startsWith('src/miniprogram/')&&/\.(wxml|wxss)$/.test(file));
    const destination=await realpath(join(target,file));assert.ok(destination.startsWith(target+sep));
    assert.equal(await hash(join(root,file)),candidate.sourceHashes[file]);
    assert.ok([baseline.sourceHashes[file],candidate.sourceHashes[file]].includes(before[file]),'Preview conflict: '+scene+'/'+file);
  }
  plans.push({scene,target,before});
}
const updates=[];
for(const {scene,target,before} of plans){
  for(const file of candidate.changedSourceFiles){
    const backup=join(root,backupRoot,scene,file);await mkdir(dirname(backup),{recursive:true});
    await copyFile(join(target,file),backup);
    await copyFile(join(root,file),join(target,file));
    assert.equal(await hash(join(target,file)),candidate.sourceHashes[file]);
    updates.push({environment:scene,file,before:before[file],after:candidate.sourceHashes[file]});
  }
  for(const [file,old] of Object.entries(before)){
    assert.equal(await hash(join(target,file)),candidate.changedSourceFiles.includes(file)?candidate.sourceHashes[file]:old,'Unrelated preview file changed: '+scene+'/'+file);
  }
}
await writeFile(new URL('preview-refresh-results.json',import.meta.url),JSON.stringify({candidateHash:candidate.candidateHash,backupRoot,updates,
  protectedPublicFilesUnchanged:true,privateDirectoriesRead:false,databasesAccessed:false,servicesContacted:false,ideControlled:false},null,2)+'\n');
console.log({copies:plans.length,updatedFiles:updates.length,backupRoot,protectedPublicFilesUnchanged:true});
