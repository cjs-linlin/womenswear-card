import assert from 'node:assert/strict';
import { readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { prepareSandbox, serveSandbox, project } from './acceptance-sandbox.mjs';

const name = 'smoke-' + Date.now();
let sandbox, service;
const originalApi = await readFile(join(project, 'src/miniprogram/lib/api.js'), 'utf8');
const originalRoot = await readFile(join(project, 'project.config.json'), 'utf8');
const originalNested = await readFile(join(project, 'src/miniprogram/project.config.json'), 'utf8');
const results = [];
try {
  await assert.rejects(prepareSandbox({ name: 'invalid-port', port: 8787 }), /独立端口/);
  sandbox = await prepareSandbox({ name, port: 0 });
  await assert.rejects(prepareSandbox({ name, port: 0 }), /EEXIST/);
  await assert.rejects(serveSandbox({ name, authMode: 'wechat' }), /wechat-config/);
  service = await serveSandbox({ name, authMode: 'development' });
  assert.notEqual(new URL(service.url).port, '8787');
  const copiedApi = await readFile(join(sandbox.directory, 'src/miniprogram/lib/api.js'), 'utf8');
  assert.ok(copiedApi.includes("const LOCAL_API = '" + service.url + "';"));
  assert.ok(copiedApi.includes("const PHONE_PREVIEW_API = '';"));
  const headers = { 'Content-Type': 'application/json', 'x-card-local-admin': '1', 'sec-fetch-site': 'same-origin', Origin: service.url };
  for (const sceneType of ['merchant', 'personal']) {
    const response = await fetch(service.url + '/api/admin/merchants', { method: 'POST', headers, body: JSON.stringify({ name: '手动验收启动烟测-' + sceneType, sceneType }) });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).sceneType, sceneType);
  }
  assert.equal((await fetch(service.url + '/admin/')).status, 200);
  assert.equal((await fetch(service.url + '/api/admin/merchants', { headers })).status, 200);
  assert.equal((await fetch(service.url + '/api/auth/wechat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'not-a-real-wechat-code' }) })).status, 503);
  results.push('development启动/独立端口/副本API/两场景创建/Web资产/微信登录诚实拒绝通过');
  await service.close(); service = null;
  const config = join(sandbox.directory, '.private/only-for-startup-smoke.json');
  await writeFile(config, JSON.stringify({ appId: sandbox.appId, appSecret: '0'.repeat(32) }));
  service = await serveSandbox({ name, authMode: 'wechat', wechatConfig: config });
  const response = await fetch(service.url + '/api/admin/merchants', { headers: { ...headers, Origin: service.url } });
  assert.deepEqual(await response.json(), [], '真实登录模式使用另一个全新隔离库');
  assert.equal((await fetch(service.url + '/api/dev/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 404);
  results.push('wechat启动分支/独立数据库/开发认证关闭通过；未调用真实provider，非真实登录验收');
  assert.equal(await readFile(join(project, 'src/miniprogram/lib/api.js'), 'utf8'), originalApi);
  assert.equal(await readFile(join(project, 'project.config.json'), 'utf8'), originalRoot);
  assert.equal(await readFile(join(project, 'src/miniprogram/project.config.json'), 'utf8'), originalNested);
} finally {
  await service?.close();
  if (sandbox) {
    const target = resolve(sandbox.directory);
    if (!target.startsWith(resolve(project, '.tmp') + sep) || target !== resolve(project, '.tmp', 'step5a-manual-' + name)) throw new Error('烟测清理目录越界。');
    await rm(target, { recursive: true, force: true });
  }
  const result = { steps: results, realWechatLogin: 'not_tested', realSend: 0, sourceApiAndAppIdsUnchanged: true, isolatedServicesClosed: true, smokeDirectoryRemoved: true };
  await writeFile(new URL('acceptance-sandbox-smoke-results.json', import.meta.url), JSON.stringify(result, null, 2));
}
console.log({ checks: results, realWechatLogin: 'NOT_TESTED', realSend: 0, cleanup: 'complete' });
