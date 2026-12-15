// SPIKE ONLY (branch spike/visitor-h5-poc): one-command local visitor H5 PoC.
// Isolated SQLite under .tmp/visitor-h5-poc, synthetic data, mock notifications,
// LAN binding so a real phone on the same Wi-Fi can open /c/:slug and scan.
import { mkdir, writeFile, readFile, access } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { createVisitorH5 } from '../../../src/server/local-visitor-h5.mjs';
import { MerchantStoreError } from '../../../src/server/storage/errors.mjs';
import { garmentPng } from '../mobile-merchant-h5/fixture-image.mjs';

if (process.env.NODE_ENV === 'production') throw new Error('This launcher is a local PoC only.');
const root = fileURLToPath(new URL('../../../', import.meta.url));
const directory = process.env.VISITOR_H5_DATA_DIR
  ? resolve(process.env.VISITOR_H5_DATA_DIR)
  : resolve(root, '.tmp/visitor-h5-poc');
await mkdir(directory, { recursive: true });
const filename = join(directory, 'business.sqlite');
const visitorDatabase = join(directory, 'visitor.sqlite');
const port = Number(process.env.PORT || process.env.VISITOR_H5_PORT || 18986);
const host = process.env.VISITOR_H5_HOST || '0.0.0.0';
const cloudMode = process.env.VISITOR_H5_CLOUD === '1';
const shareSlug = process.env.VISITOR_H5_SLUG || '';
const credentials = {
  admin: { username: 'visitor_admin', password: 'LocalAdmin@2026!' },
  merchant: { phone: '13800138000', password: 'LocalMerchant@2026!' },
};

function lanAddresses() {
  return [...new Set(Object.values(networkInterfaces()).flat()
    .filter(item => item && item.family === 'IPv4' && !item.internal)
    .map(item => item.address))];
}
const lanIps = lanAddresses();
const allowedHostnames = new Set(['127.0.0.1', 'localhost', '[::1]', ...lanIps]);
// CloudBase assigns a default public HTTPS domain such as <service>-<id>.sh.run.tcloudbase.com.
const CLOUD_HOST_PATTERN = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:sh\.run\.tcloudbase\.com|service\.tcloudbase\.com|tcloudbaseapp\.com)$/i;
function validatePoCHost(request) {
  const localPort = request.socket?.localPort;
  const header = request.headers?.host;
  let url;
  try { url = new URL('http://' + header); } catch { url = null; }
  const hostAllowed = url && (allowedHostnames.has(url.hostname) || (cloudMode && CLOUD_HOST_PATTERN.test(url.hostname)));
  const hostPort = url?.port ? Number(url.port) : null;
  const portAllowed = cloudMode
    ? hostPort === null || hostPort === 80 || hostPort === 443 || hostPort === localPort
    : (hostPort ?? 80) === localPort;
  if (!url || !hostAllowed || !portAllowed) {
    throw new MerchantStoreError('local_host_required', 400, '请通过本机、局域网或测试服务公网地址访问。');
  }
}

const service = await startLocalMerchantServer({
  filename, port, host, authMode: 'development', storageBackend: 'sqlite', storageEnvironment: {},
  adminConfiguration: { ...credentials.admin, sessionFilename: join(directory, 'admin-auth.sqlite') },
  validateHost: validatePoCHost,
  visitorH5Factory: async ({ store }) => createVisitorH5({
    store, filename: visitorDatabase,
    // Mock only: never contact WeCom or any real notification endpoint.
    onMockNotification: event => console.log('MOCK_NOTIFICATION ' + JSON.stringify(event)),
  }),
});

async function call(path, { method = 'GET', body, cookie = '', multipart } = {}) {
  const response = await fetch(service.url + path, {
    method,
    headers: { Origin: service.url, ...(cookie ? { Cookie: cookie } : {}), ...(!multipart && body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: multipart || (body === undefined ? undefined : JSON.stringify(body)),
  });
  const result = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${result?.error?.message || ''}`);
  return { data: result, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

try {
  const marker = join(directory, 'initialized.json');
  let initialized = false;
  try { await access(marker); initialized = true; } catch {}
  const shareFile = join(directory, 'share.json');
  let share = null;
  if (!initialized) {
    const { cookie: adminCookie } = await call('/api/admin/auth/login', { method: 'POST', body: credentials.admin });
    const merchant = (await call('/api/admin/merchants', { method: 'POST', cookie: adminCookie, body: { name: '青禾制衣 · 访客H5 PoC' } })).data;
    await call(`/api/admin/merchants/${merchant.id}/mobile-credentials`, { method: 'PUT', cookie: adminCookie, body: credentials.merchant });
    const { cookie } = await call('/api/mobile/auth/login', { method: 'POST', body: credentials.merchant });
    const category = (await call('/api/mobile/categories', { method: 'POST', cookie, body: { name: '日常系列' } })).data;
    const outer = (await call('/api/mobile/categories', { method: 'POST', cookie, body: { name: '外套系列' } })).data;
    const media = [];
    for (let variant = 0; variant < 4; variant++) {
      const image = garmentPng({ variant });
      const form = new FormData();
      form.append('kind', 'image');
      form.append('file', new Blob([image], { type: 'image/png' }), `sample-${variant + 1}.png`);
      media.push((await call('/api/mobile/media/upload', { method: 'POST', cookie, multipart: form })).data.id);
    }
    const products = [
      { name: '棉质短袖衬衫', description: '柔软棉料，日常轻便。', categoryId: category.id, mediaIds: [media[0]], featured: true },
      { name: '简约工装外套', description: '中性灰绿，宽松剪裁。', categoryId: outer.id, mediaIds: [media[1]], featured: true },
      { name: '亚麻直筒长裤', description: '透气亚麻，利落直筒。', categoryId: category.id, mediaIds: [media[2]], featured: false },
      { name: '云感针织开衫', description: '细腻针织，早晚适穿。', categoryId: outer.id, mediaIds: [media[3]], featured: false },
    ];
    for (const product of products) await call('/api/mobile/products', { method: 'POST', cookie, body: product });
    let home = (await call('/api/mobile/home', { cookie })).data;
    home = (await call('/api/mobile/home/hero', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, module: { enabled: true, name: '青禾制衣', englishName: 'QINGHE', slogan: '简洁衣着，认真制作', description: '访客 H5 PoC 示例商家：专注日常通勤与轻外套的小批量制作，欢迎联系洽谈。', mediaIds: [media[0]] } } })).data;
    home = (await call('/api/mobile/home/business', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, module: { enabled: true, items: [{ id: 'biz-1', title: '来样定制', icon: 'scissors' }, { id: 'biz-2', title: '现货批发', icon: 'shirt' }, { id: 'biz-3', title: '加工生产', icon: 'factory' }] } } })).data;
    home = (await call('/api/mobile/home/categories', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, module: { enabled: true, items: [{ id: 'cat-1', title: '衬衫', description: '通勤日常', mediaIds: [media[0]] }, { id: 'cat-2', title: '外套', description: '轻量夹克', mediaIds: [media[1]] }] } } })).data;
    home = (await call('/api/mobile/home/factory', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, module: { enabled: true, title: '工厂实力', description: '自有制衣车间，小批量稳定交付。', mediaIds: [media[2]] } } })).data;
    await call('/api/mobile/home/cooperation', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, module: { enabled: true, items: [{ id: 'co-1', title: '起订要求', description: '按款式沟通起订量' }, { id: 'co-2', title: '交付时间', description: '双方确认后安排排期' }] } } });
    await call('/api/mobile/contact', { method: 'PUT', cookie, body: { schemaVersion: 2, name: '咨询接待', phone: '13800138000', wechatId: 'qinghe-demo', address: '示例市示例路 18 号', qrMediaId: media[3] } });
    share = (await call('/api/dev/visitor-share', { method: 'POST', cookie: adminCookie, body: { merchantId: merchant.id, ...(shareSlug ? { slug: shareSlug } : {}) } })).data;
    await writeFile(shareFile, JSON.stringify({ ...share, merchantId: merchant.id, createdAt: new Date().toISOString() }, null, 2));
    await writeFile(marker, JSON.stringify({ merchantId: merchant.id, initializedAt: new Date().toISOString() }, null, 2));
  } else {
    try { share = JSON.parse(await readFile(shareFile, 'utf8')); } catch { share = null; }
    if (!share?.slug) throw new Error('缺少已保存的访客分享链接，请删除 .tmp/visitor-h5-poc 后重新启动。');
  }
  const path = share.path || '/c/' + share.slug;
  const urls = {
    local: service.url + path,
    lan: lanIps.map(ip => `http://${ip}:${port}${path}`),
    admin: service.url + '/admin/',
    merchant: service.url + '/m/',
    port,
    directory,
    credentials,
  };
  await writeFile(join(directory, 'access.json'), JSON.stringify({ ...urls, processId: process.pid }, null, 2));
  console.log(`VISITOR_H5_READY ${urls.local}`);
  for (const lan of urls.lan) console.log(`LAN_URL ${lan}`);
  console.log(`DATA_DIR ${directory}`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await service.close(); process.exit(0); });
} catch (error) {
  await service.close();
  throw error;
}
