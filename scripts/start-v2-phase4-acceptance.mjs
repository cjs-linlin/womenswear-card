// Dedicated synthetic acceptance service: no production environment/config is read.
import '../tests/support/offline-network.mjs';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { startLocalMerchantServer } from '../src/server/local-server.mjs';
import { createStore } from '../src/server/storage/create-store.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const runtime = join(root, '.tmp/phase4-runtime'); await mkdir(runtime, { recursive: true });
const smoke = process.argv.includes('--smoke'); let store;
const service = await startLocalMerchantServer({ filename: join(runtime, smoke ? 'smoke.sqlite' : 'acceptance.sqlite'), port: smoke ? 0 : 18984,
  storageBackend: 'sqlite', storageEnvironment: {}, authMode: 'wechat',
  adminConfiguration: { username: 'phase4-admin', password: 'local-only-phase4-20261212', sessionFilename: ':memory:' },
  storeFactory: async options => (store = await createStore(options)),
  wechatConfiguration: { appId: 'wx1234567890abcdef', appSecret: 'a'.repeat(32) },
  wechatFetch: async () => Response.json({ openid: 'synthetic-phase4-owner' }),
  sendNotification: async () => ({ delivered: true }), wecomFetch: async () => Response.json({ errcode: 0, errmsg: 'synthetic only' }),
  wecomEncryptionKey: randomBytes(32).toString('base64url'),
});
try {
  if (!(await store.listMerchants()).length) {
    const merchant = await store.createMerchant('阶段4隔离样例', { sceneType: 'merchant' });
    const home = await store.getHome(merchant.id);
    await store.saveHomeModule(merchant.id, 'hero', { expectedDataVersion: home.dataVersion, module: { enabled: true, name: '晨间验收样例', englishName: '', slogan: '独立本地环境', description: '', mediaIds: [] } });
  }
  const response = await fetch(service.url + '/admin/'); if (!response.ok) throw new Error('Acceptance page unavailable'); await response.arrayBuffer();
  console.log('阶段4隔离后台：' + service.url + '/admin/\n合成账号：phase4-admin\n合成密码：local-only-phase4-20261212\n仅本地 SQLite / 假微信 / 假通知。Ctrl+C停止。');
  if (smoke) await service.close();
  else for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await service.close(); process.exit(0); });
} catch (error) { await service.close(); throw error; }
