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

const assetsDirectory = fileURLToPath(new URL('./assets/', import.meta.url));

async function uploadAsset(cookie, file, contentType) {
  const form = new FormData();
  form.append('kind', 'image');
  form.append('file', new Blob([await readFile(join(assetsDirectory, file))], { type: contentType }), file);
  return (await call('/api/mobile/media/upload', { method: 'POST', cookie, multipart: form })).data.id;
}

try {
  const marker = join(directory, 'initialized.json');
  let initialized = false;
  try { await access(marker); initialized = true; } catch {}
  const shareFile = join(directory, 'share.json');
  let share = null;
  if (!initialized) {
    const { cookie: adminCookie } = await call('/api/admin/auth/login', { method: 'POST', body: credentials.admin });
    const merchant = (await call('/api/admin/merchants', { method: 'POST', cookie: adminCookie, body: { name: 'LIN STUDIO · 女装作品集' } })).data;
    await call(`/api/admin/merchants/${merchant.id}/mobile-credentials`, { method: 'PUT', cookie: adminCookie, body: credentials.merchant });
    const { cookie } = await call('/api/mobile/auth/login', { method: 'POST', body: credentials.merchant });
    const categories = {};
    for (const name of ['连衣裙', '外套', '针织', '衬衫']) categories[name] = (await call('/api/mobile/categories', { method: 'POST', cookie, body: { name } })).data.id;
    const look = {};
    for (let index = 1; index <= 6; index++) look[index] = await uploadAsset(cookie, `lookbook-0${index}.jpg`, 'image/jpeg');
    const qrMediaId = await uploadAsset(cookie, 'contact-qr.png', 'image/png');
    // Created in reverse display order: the list is sorted by created_at DESC.
    const products = [
      { name: '垂感衬衫裙', description: '', categoryId: categories['衬衫'], mediaIds: [look[6]] },
      { name: '柔和针织衫', description: '', categoryId: categories['针织'], mediaIds: [look[5]] },
      { name: '短款西装', description: '', categoryId: categories['外套'], mediaIds: [look[4]] },
      { name: '轻盈长裙', description: '', categoryId: categories['连衣裙'], mediaIds: [look[3]] },
      { name: '直线廓形外套', description: '', categoryId: categories['外套'], mediaIds: [look[2]] },
      { name: '挺括白衬衫', description: '高支棉质面料，线条利落，直身剪裁留出舒展空间。适合单穿或作为内搭叠穿。\n\n面料：高支棉质\n剪裁：直身廓形', categoryId: categories['衬衫'], mediaIds: [look[1]], featured: true },
    ];
    for (const product of products) await call('/api/mobile/products', { method: 'POST', cookie, body: product });
    let home = (await call('/api/mobile/home', { cookie })).data;
    home = (await call('/api/mobile/home/hero', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, module: { enabled: true, name: '女装作品集', englishName: 'LIN STUDIO', slogan: '主理人 · 独立女装设计', description: '记录剪裁、面料与日常穿着的女装作品。', mediaIds: [look[2]] } } })).data;
    home = (await call('/api/mobile/home/business', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, module: { enabled: true, items: [{ id: 'style-1', title: '极简剪裁', icon: 'scissors' }, { id: 'style-2', title: '日常通勤', icon: 'shopping-bag' }, { id: 'style-3', title: '自然面料', icon: 'swatch-book' }] } } })).data;
    home = (await call('/api/mobile/home/categories', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, module: { enabled: true, items: [{ id: 'home-cat-1', title: '外套', description: '大衣 / 西装 / 夹克', mediaIds: [look[4]] }, { id: 'home-cat-2', title: '衬衫', description: '基础 / 通勤 / 叠穿', mediaIds: [look[1]] }, { id: 'home-cat-3', title: '连衣裙', description: '日常 / 通勤 / 轻礼服', mediaIds: [look[3]] }] } } })).data;
    home = (await call('/api/mobile/home/featured', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, module: { enabled: true, items: [{ id: 'featured-1', title: '挺括白衬衫', description: '高支棉质 / 直身廓形', mediaIds: [look[1]] }, { id: 'featured-2', title: '轻盈长裙', description: '', mediaIds: [look[3]] }, { id: 'featured-3', title: '短款西装', description: '', mediaIds: [look[4]] }] } } })).data;
    home = (await call('/api/mobile/home/cooperation', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, module: { enabled: true, items: [{ id: 'note-1', title: '设计', description: '独立女装 · 极简日常' }, { id: 'note-2', title: '更新', description: '每月少量新作' }, { id: 'note-3', title: '记录', description: '面料与剪裁随作品附注' }] } } })).data;
    await call('/api/mobile/home/layout', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, moduleOrder: ['hero', 'business', 'categories', 'featured', 'cooperation', 'factory'], visibility: { hero: true, business: true, categories: true, featured: true, cooperation: true, factory: false } } });
    await call('/api/mobile/contact', { method: 'PUT', cookie, body: { schemaVersion: 2, name: '林然', phone: '138 0013 8000', wechatId: 'lin_studio', address: '', qrMediaId } });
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
