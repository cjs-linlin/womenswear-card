// Dedicated local acceptance service. It never imports environment credentials.
import '../tests/support/offline-network.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { startLocalMerchantServer } from '../src/server/local-server.mjs';
import { createStore } from '../src/server/storage/create-store.mjs';
import { adminTestOptions } from '../tests/support/admin-fixture.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const runtime = join(root, '.tmp/v2-phase3/runtime');
await mkdir(runtime, { recursive: true });
const { appid: appId } = JSON.parse(await readFile(join(root, 'project.config.json'), 'utf8'));
const openId = 'synthetic-phase3-local-owner';
const smoke = process.argv.includes('--smoke');
// This key and fake transport belong only to this ignored local acceptance DB.
const keyPath = join(runtime, smoke ? 'smoke-wecom-encryption-key' : 'wecom-encryption-key');
let wecomEncryptionKey;
try { wecomEncryptionKey = (await readFile(keyPath, 'utf8')).trim(); }
catch (error) {
  if (error.code !== 'ENOENT') throw error;
  await writeFile(keyPath, randomBytes(32).toString('base64url'), { flag:'wx', mode:0o600 });
  wecomEncryptionKey = (await readFile(keyPath, 'utf8')).trim();
}
let store; let fakeNotifications = 0;
const service = await startLocalMerchantServer({ ...adminTestOptions('synthetic-phase3-local-admin'),
  filename: join(runtime, smoke ? 'smoke.sqlite' : 'acceptance.sqlite'), port: smoke ? 0 : 18983,
  storageBackend: 'sqlite', storageEnvironment: {}, authMode: 'wechat',
  storeFactory: async options => (store = await createStore(options)),
  wechatConfiguration: { appId, appSecret: 'a'.repeat(32) },
  wechatFetch: async () => Response.json({ openid: openId }),
  sendNotification: async () => { fakeNotifications++; return { delivered: true }; },
  wecomEncryptionKey,
  wecomFetch: async () => { fakeNotifications++; return Response.json({ errcode:0, errmsg:'ok' }); },
});
try {
  let merchant = (await store.listMerchants()).find(row => row.name === '阶段3隔离样例');
  if (!merchant) {
    merchant = await store.createMerchant('阶段3隔离样例');
    const invite = await store.issueInvite(merchant.id, { appId });
    const session = await store.createWechatSession(appId, openId, 86400000);
    await store.redeemWechatInvite(appId, session.token, invite.code);
    const initial = await store.getHome(merchant.id);
    await store.saveHomeModule(merchant.id, 'hero', { expectedDataVersion: initial.dataVersion,
      module: { enabled: true, name: '大有服饰', englishName: 'DAYOU', slogan: '专注设计与制造', description: '', mediaIds: [] } });
    await store.saveContact(merchant.id, { schemaVersion: 2, name: '样例联系人', phone: '13800000000', address: '本地合成资料', wechatId: 'synthetic-wechat', qrMediaId: '' });
  }
  const response = await fetch(service.url + '/api/auth/wechat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'synthetic-local-smoke' }) });
  const login = await response.json();
  if (response.status !== 200 || login.merchant?.id !== merchant.id) throw new Error('Local synthetic login is unavailable');
  for (const suffix of ['company/home', 'company/ui-config', 'catalog/products', 'cards/templates', 'company/contact?schemaVersion=2']) {
    const check = await fetch(`${service.url}/api/merchants/${merchant.id}/${suffix}`, { headers: { Authorization: 'Bearer ' + login.token } });
    if (!check.ok) throw new Error('Local API check failed: ' + suffix + ' ' + check.status);
    await check.arrayBuffer();
  }
  const report = { result: 'passed', url: service.url, storage: 'dedicated SQLite/local media', identity: 'synthetic, no WeChat exchange', fakeNotifications,
    productionAccess: false, smoke, candidate: join(root, '.tmp/v2-phase3/acceptance'), appidPreserved: true };
  await writeFile(join(root, 'tests/evidence/v2-phase3/acceptance-service.json'), JSON.stringify(report, null, 2));
  console.log('阶段3隔离验收API：' + service.url + '\n独立候选目录：' + report.candidate + '\n点击候选工程的微信登录会进入本地合成账号。Ctrl+C停止；未连接生产。');
  if (smoke) await service.close();
  else {
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await service.close(); process.exit(0); });
  }
} catch (error) { await service.close(); throw error; }
