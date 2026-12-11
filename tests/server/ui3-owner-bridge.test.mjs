import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from '../support/ui3-http-fixture.mjs';

for (const kind of ['sqlite','pglite']) test(`UI3 ${kind} owner bridge is scoped, mode-only, CAS and preserves frozen publications`, async t => {
 const h=await fixture(t,kind),{owner,admin,call,contentPath}=h;
 const initial=await admin(contentPath);
 const groups=[{id:'current',name:'当季',enabled:true,order:0}];
 await admin(contentPath,{method:'PUT',body:{requestKey:'ui3_config_001',expectedDataVersion:initial.dataVersion,resource:'uiConfig',payload:{contact:{questionnaireMode:'optional'},homeModules:{business:{subtitleEn:'FROZEN ENGLISH'}},catalogPublicGroups:groups}}});
 const before=await owner('company/ui-config');assert.equal(before.config.contact.questionnaireMode,'optional');
 await owner('company/ui-config',{token:undefined,cookie:h.cookie,status:401});
 const other=await admin('/api/admin/merchants',{method:'POST',body:{name:'隔离账号'},status:201});
 await call(`/api/merchants/${other.id}/company/ui-config`,{token:h.session.token,status:403});
 const template=await owner('cards/templates',{method:'POST',body:{name:'旧分享',sections:{intro:{selected:true}},categories:[]},status:201});
 const prepare=await owner(`cards/templates/${template.id}/operations`,{method:'POST',body:{operation:'publish'}});
 const headers=prepare.mode==='direct'?{}:{'Idempotency-Key':prepare.operationId,'X-Card-Operation-Issued-At':String(prepare.issuedAtMs),'X-Card-Operation-Hash':prepare.intentHash};
 const published=await owner(`cards/templates/${template.id}/publish`,{method:'POST',headers});
 const frozen=await call(`/api/cards/${published.card}`);
 for(const body of [
  {expectedDataVersion:before.dataVersion,questionnaireMode:'optional'},
  {expectedDataVersion:before.dataVersion,questionnaireMode:'off',homeModules:{}},
  {expectedDataVersion:before.dataVersion,questionnaireMode:'off',config:{catalogPublicGroups:[]}},
 ]) await owner('company/contact/mode',{method:'PUT',body,status:400});
 assert.deepEqual(await owner('company/ui-config'),before);
 const current=await owner('company/ui-config');
 const saved=await owner('company/contact/mode',{method:'PUT',body:{expectedDataVersion:current.dataVersion,questionnaireMode:'off'}});
 assert.equal(saved.dataVersion,current.dataVersion+1);assert.equal(saved.config.contact.questionnaireMode,'off');
 assert.equal(saved.config.homeModules.business.subtitleEn,'FROZEN ENGLISH');assert.deepEqual(saved.config.catalogPublicGroups,groups);
 assert.deepEqual({...saved.config,contact:before.config.contact},before.config);
 await owner('company/contact/mode',{method:'PUT',body:{expectedDataVersion:current.dataVersion,questionnaireMode:'required'},status:409});
 assert.deepEqual(await call(`/api/cards/${published.card}`),frozen);
 const required=await owner('company/contact/mode',{method:'PUT',body:{expectedDataVersion:saved.dataVersion,questionnaireMode:'required'}});
 assert.equal(required.config.contact.questionnaireMode,'required');
 if(kind==='pglite'){
  const changes=h.harness.requests.filter(r=>r.params?.p_args?.operation==='contact.mode.save');assert.ok(changes.length>=3);
  assert.ok(changes.every(r=>r.params.p_context.actor.kind==='owner'));
 }
});
