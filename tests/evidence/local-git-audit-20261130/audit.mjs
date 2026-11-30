// Local, read-only Git/content audit. Never traverse ignored/private directories.
// Reports contain locations and categories, never suspected credential values.
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {readFile,writeFile,lstat,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true});
const files=[...new Set(git('ls-files','--cached','--others','--exclude-standard','-z').split('\0').filter(Boolean))].sort();
const sensitivePath=file=>/(^|\/)(?:\.tmp|\.private|secrets|credentials|node_modules)(?:\/|$)|(?:^|\/)project\.private\.config\.json$|\.(?:sqlite3?|db)(?:-(?:wal|shm))?$|\.(?:pem|key|pfx|p12)$|(?:^|\/)wechat-login(?:\.(?!example(?:\.|$))[^/]+)?\.json$/i.test(file);
assert.deepEqual(files.filter(sensitivePath),[],'Private/runtime path is Git eligible');
const ignoredExamples=['.tmp/isolation/wechat-login.json','.private/wechat-login.json','wechat-login.json','src/server/wechat-login.local.json','project.private.config.json','src/miniprogram/project.private.config.json','local.sqlite','local.sqlite-wal','local.sqlite-shm','local.sqlite3-wal','archive.db-wal','archive.db-shm'];
const ignoreChecks=ignoredExamples.map(path=>{const result=spawnSync('git',['check-ignore','--no-index','-q','--stdin'],{cwd:root,input:path+'\n',encoding:'utf8',windowsHide:true});assert.equal(result.status,0,path+' must be ignored');return {path,ignored:true};});
for(const path of ['wechat-login.example.json','src/server/wechat-login.example.json']){const result=spawnSync('git',['check-ignore','--no-index','-q','--stdin'],{cwd:root,input:path+'\n',encoding:'utf8',windowsHide:true});assert.equal(result.status,1,path+' must remain eligible');ignoreChecks.push({path,ignored:false});}
const findings=[],knownFixtures=[];let textFiles=0,totalBytes=0;
const secretKey=/^(?:appSecret|app_secret|session_key|adminToken|sessionToken|visitorToken|access_token|refresh_token|authorization|webhookUrl|activationCode|inviteCode)$/i;
const placeholder=/(?:redact|masked|synthetic|example|sample|placeholder|mock|test|invalid|DUMMY|在本机|填写|合成|与该|本机)/i;
function examineJson(value,path,file){if(Array.isArray(value)){value.forEach((item,i)=>examineJson(item,path+'['+i+']',file));return;}if(!value||typeof value!=='object')return;for(const [key,item]of Object.entries(value)){if(secretKey.test(key)&&typeof item==='string'&&item.length>=12&&!placeholder.test(item))findings.push({file,field:path+'.'+key,category:'sensitive-json-value'});if(typeof item==='object')examineJson(item,path+'.'+key,file);}}
for(const file of files){
  const metadata=await lstat(join(root,file));assert.ok(metadata.isFile()&&!metadata.isSymbolicLink(),'Unexpected file kind: '+file);totalBytes+=metadata.size;
  if(!/\.(?:js|mjs|json|md|ps1|html|css|wxss|wxml|svg|sql|txt|log|yml|yaml|toml|ini|gitignore)$|(^|\/)\.gitignore$/.test(file))continue;
  const source=await readFile(join(root,file),'utf8');textFiles++;
  if(file.endsWith('.json')){try{examineJson(JSON.parse(source),'$',file);}catch{}}
  source.split(/\r?\n/).forEach((line,i)=>{
    for(const [category,pattern]of [
      ['private-key',/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g],
      ['wechat-secret-literal',/(?:appSecret|app_secret|session_key)\s*[=:]\s*["']([a-f0-9]{32,64})["']/gi],
      ['jwt',/\beyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{12,}\b/g],
      ['wecom-key-url',/https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=([0-9a-f]{8}-[0-9a-f-]{27,})/gi],
      ['provider-secret',/\b(?:gh[pousr]_[a-zA-Z0-9]{25,}|github_pat_[a-zA-Z0-9_]{40,}|sk-[a-zA-Z0-9_-]{24,}|AKIA[A-Z0-9]{16})\b/g],
    ])for(const match of line.matchAll(pattern)){
      if(file==='tests/server/wechat-login-provider.test.mjs'&&i===10&&category==='wechat-secret-literal'){
        const baseline=git('show','HEAD:'+file),value=match[1];
        const repeated=[1,2,4,8,16].some(n=>value.slice(0,n).repeat(value.length/n)===value);
        assert.equal(source,baseline);assert.ok(repeated&&source.includes('jscode2session')&&source.includes('fetch'));
        knownFixtures.push({file,line:i+1,category,reason:'Unchanged baseline provider test, repeated synthetic fixture and mock fetch'});
      }else findings.push({file,line:i+1,category});
    }
  });
}
assert.deepEqual(findings,[],'Review redacted findings before staging');
const prior=JSON.parse(await readFile(new URL('../step7g-20261130/candidate.json',import.meta.url),'utf8'));
const sourceHashes={};
for(const [file,expected]of Object.entries(prior.sourceHashes)){sourceHashes[file]=createHash('sha256').update(await readFile(join(root,file))).digest('hex');assert.equal(sourceHashes[file],expected,'Verified business source changed: '+file);}
const hooksPath=git('rev-parse','--git-path','hooks').trim();
const hooks=(await readdir(join(root,hooksPath),{withFileTypes:true})).filter(entry=>entry.isFile()&&!entry.name.endsWith('.sample')).map(entry=>entry.name);
assert.deepEqual(hooks,[],'Review active local hooks before committing');
const result={scope:'Local Git archive only; not production release approval',baseHead:git('rev-parse','HEAD').trim(),branch:git('branch','--show-current').trim(),
  branches:git('for-each-ref','--format=%(refname:short) %(objectname)','refs/heads').trim().split(/\r?\n/),
  otherUnmergedBranches:git('branch','--no-merged').trim().split(/\r?\n/).filter(Boolean),remotes:git('remote').trim().split(/\r?\n/).filter(Boolean),
  candidateFiles:files.length,textFiles,totalBytes,ignoreChecks,sensitiveEligiblePaths:[],secretFindings:findings,knownSyntheticFixtures:knownFixtures,activeHooks:hooks,
  businessSourceFilesVerified:Object.keys(sourceHashes).length,businessSourceCandidate:prior.candidateHash,businessSourceMatchesVerifiedStep7G:true,
  ignoredDirectoriesTraversed:false,realDatabasesAccessed:false,servicesRestarted:false,pushOrMergePerformed:false};
await writeFile(new URL('audit-results.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
await writeFile(new URL('candidate-files.json',import.meta.url),JSON.stringify(files,null,2)+'\n');
console.log({candidateFiles:files.length,textFiles,totalBytes,ignoreChecks:ignoreChecks.length,secretFindings:findings.length,knownSyntheticFixtures:knownFixtures.length,businessSourceFilesVerified:result.businessSourceFilesVerified,otherUnmergedBranches:result.otherUnmergedBranches,activeHooks:hooks});
