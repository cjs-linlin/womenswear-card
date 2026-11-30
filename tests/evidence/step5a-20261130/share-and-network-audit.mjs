import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { mountPage } from '../../miniprogram/scene-harness.mjs';

const require = createRequire(import.meta.url);
const { pendingCardShare } = require('../../../src/miniprogram/lib/card-share.js');
const { developmentApi } = require('../../../src/miniprogram/lib/api.js');
let reported = false, requests = 0;
const share = pendingCardShare(Promise.reject(new Error('isolated_publish_failure')), () => { reported = true; });
const resolved = await share.promise;
assert.equal(reported, true);
assert.equal(share.path, '/pages/card/index');
assert.equal(resolved.path, '/pages/card/index');
assert.equal(resolved.path.includes('?card='), false);
globalThis.wx = { getDeviceInfo: () => ({ platform: 'devtools' }),
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getWindowInfo: () => ({ statusBarHeight: 44 }), hideShareMenu() {},
  request() { requests++; throw new Error('本用例不应发网络请求'); } };
const page = mountPage('pages/card/index.js');
await page.onLoad({});
assert.match(page.data.error, /名片链接/);
assert.equal(requests, 0);
const branches = [];
for (const [platform, envVersion] of [['devtools', 'develop'], ['ios', 'develop'], ['android', 'develop'], ['devtools', 'trial'], ['ios', 'release']]) {
  globalThis.wx.getDeviceInfo = () => ({ platform });
  globalThis.wx.getAccountInfoSync = () => ({ miniProgram: { envVersion } });
  branches.push({ platform, envVersion, apiOrigin: developmentApi() });
}
assert.equal(branches[0].apiOrigin, 'http://127.0.0.1:8787');
assert.ok(branches.slice(1).every(branch => branch.apiOrigin === ''));
page.onUnload(); delete globalThis.Page; delete globalThis.wx;
const result = { method: 'actual CJS share callback and Page handler; synthetic device metadata; no HTTP or native WeChat',
  failedPublish: { path: resolved.path, hasCard: false, errorReported: reported, recipientRouteError: page.data.error },
  apiBranches: branches, requests, realShare: 'NOT_TESTED', realPhone: 'NOT_TESTED' };
await writeFile(new URL('share-and-network-results.json', import.meta.url), JSON.stringify(result, null, 2));
console.log(result);
