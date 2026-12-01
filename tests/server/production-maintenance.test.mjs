import assert from 'node:assert/strict';
import {test} from 'node:test';
import root from '../../project.config.json' with {type:'json'};
import {runMediaMaintenance} from '../../src/server/media-maintenance.mjs';
import {PRODUCTION_TEST_ENVIRONMENT} from '../support/cloudbase-pg-production-harness.mjs';
const environment={...PRODUCTION_TEST_ENVIRONMENT,NODE_ENV:'production',CARD_WECHAT_APP_ID:root.appid,CARD_WECHAT_APP_SECRET:'a'.repeat(32)};
test('explicit maintenance creates no sender or HTTP worker and closes the shared runtime after success or failure',async()=>{
  for(const fail of [false,true]){
    let closes=0,workers=0;
    const servicesFactory=async args=>{assert.equal(args.options.notificationSendingEnabled,false);assert.equal(args.options.workerEnabled,false);
      return {async runWorker(fn){workers++;return fn();},mediaControls:{async sweepMedia({limit}){assert.equal(limit,3);if(fail)throw Error('synthetic maintenance interruption');return {claimed:1,deleted:2};}},async close(){closes++;}};};
    const result=runMediaMaintenance({environment,limit:3,servicesFactory});
    if(fail)await assert.rejects(result);else assert.deepEqual(await result,{claimed:1,deleted:2});
    assert.equal(closes,1);assert.equal(workers,1);
  }
});
test('invalid deployment or maintenance parameters fail before provider construction',async()=>{
  let calls=0;const servicesFactory=async()=>{calls++;};
  await assert.rejects(runMediaMaintenance({environment:{},servicesFactory}));
  await assert.rejects(runMediaMaintenance({environment,limit:0,servicesFactory}));assert.equal(calls,0);
});
