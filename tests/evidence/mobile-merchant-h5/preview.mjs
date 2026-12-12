// Persistent LOCAL acceptance service. Explicit SQLite and synthetic credentials.
import { mkdir, writeFile, access } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { garmentPng } from './fixture-image.mjs';

if (process.env.NODE_ENV === 'production') throw new Error('This launcher is local acceptance only.');
const root = fileURLToPath(new URL('../../../', import.meta.url));
const directory = resolve(root, '.tmp/mobile-merchant-h5/preview');
await mkdir(directory, { recursive: true });
const filename = join(directory, 'business.sqlite');
const port = Number(process.env.MOBILE_H5_PREVIEW_PORT || 18985);
const credentials = {
  admin: { username: 'mobile_admin', password: 'LocalAdmin@2026!' },
  merchant: { phone: '13800138000', password: 'LocalMerchant@2026!' },
  other: { phone: '13900139000', password: 'OtherMerchant@2026!' },
};
const service = await startLocalMerchantServer({ filename, port, authMode: 'development', storageBackend: 'sqlite', storageEnvironment: {},
  adminConfiguration: { ...credentials.admin, sessionFilename: join(directory, 'admin-auth.sqlite') },
});
async function call(path, { method = 'GET', body, cookie = '', multipart } = {}) {
  const response = await fetch(service.url + path, { method, headers: { Origin: service.url, ...(cookie ? { Cookie: cookie } : {}), ...(!multipart && body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: multipart || (body === undefined ? undefined : JSON.stringify(body)) });
  const result = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${result?.error?.message || ''}`);
  return { data: result, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
try {
  const marker = join(directory, 'initialized.json');
  let initialized = false; try { await access(marker); initialized = true; } catch {}
  if (!initialized) {
    const { cookie: adminCookie } = await call('/api/admin/auth/login', { method: 'POST', body: credentials.admin });
    const merchant = (await call('/api/admin/merchants', { method: 'POST', cookie: adminCookie, body: { name: '青禾制衣 · 本地验收' } })).data;
    const other = (await call('/api/admin/merchants', { method: 'POST', cookie: adminCookie, body: { name: '隔离商家 · 本地验收' } })).data;
    for (const [item, login] of [[merchant, credentials.merchant], [other, credentials.other]]) await call(`/api/admin/merchants/${item.id}/mobile-credentials`, { method: 'PUT', cookie: adminCookie, body: login });
    const { cookie } = await call('/api/mobile/auth/login', { method: 'POST', body: credentials.merchant });
    const category = (await call('/api/mobile/categories', { method: 'POST', cookie, body: { name: '日常系列' } })).data;
    const media = [];
    for (let variant = 0; variant < 2; variant++) {
      const image = garmentPng({ variant }); await writeFile(join(directory, `sample-${variant + 1}.png`), image);
      const form = new FormData(); form.append('kind', 'image'); form.append('file', new Blob([image], { type: 'image/png' }), `sample-${variant + 1}.png`);
      media.push((await call('/api/mobile/media/upload', { method: 'POST', cookie, multipart: form })).data.id);
    }
    for (const [i, name] of ['棉质短袖衬衫', '简约工装外套'].entries()) await call('/api/mobile/products', { method: 'POST', cookie, body: { name, description: i ? '中性灰绿，宽松剪裁。' : '柔软棉料，日常轻便。', categoryId: category.id, mediaIds: [media[i]], featured: i === 0 } });
    let home = (await call('/api/mobile/home', { cookie })).data;
    home = (await call('/api/mobile/home/hero', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, module: { ...home.home.modules.hero, enabled: true, name: '青禾制衣', englishName: 'QINGHE', slogan: '简洁衣着，认真制作', description: '这是独立本地数据库中的验收示例，可直接编辑。', mediaIds: [media[0]] } } })).data;
    await call('/api/mobile/home/business', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, module: { enabled: true, items: [{ id: 'local-sample-business', title: '来样定制', icon: 'scissors' }] } } });
    await call('/api/mobile/contact', { method: 'PUT', cookie, body: { schemaVersion: 2, name: '本地测试联系人', phone: '13800138000', wechatId: 'local-demo', address: '本地验收示例地址', qrMediaId: '' } });
    await writeFile(marker, JSON.stringify({ merchantId: merchant.id, otherId: other.id, initializedAt: new Date().toISOString() }, null, 2));
  }
  await writeFile(join(directory, 'access.json'), JSON.stringify({ url: service.url + '/m/', adminUrl: service.url + '/admin/', filename, credentials, processId: process.pid }, null, 2));
  console.log(`LOCAL_READY ${service.url}/m/`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await service.close(); process.exit(0); });
} catch (error) { await service.close(); throw error; }
