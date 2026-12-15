// SPIKE ONLY: isolated HTTP regression for the public visitor H5 routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { createVisitorH5 } from '../../../src/server/local-visitor-h5.mjs';
import { garmentPng } from '../mobile-merchant-h5/fixture-image.mjs';

async function boot() {
  const directory = await mkdtemp(join(tmpdir(), 'visitor-h5-poc-'));
  const notifications = [], realNotifications = [];
  const service = await startLocalMerchantServer({
    filename: join(directory, 'business.sqlite'), port: 0, authMode: 'development', storageBackend: 'sqlite', storageEnvironment: {},
    adminConfiguration: { username: 'test_admin', password: 'LocalAdmin@2026!', sessionFilename: join(directory, 'admin-auth.sqlite') },
    sendNotification: async value => { realNotifications.push(value); throw new Error('real notification must not be sent'); },
    visitorH5Factory: async ({ store }) => createVisitorH5({
      store, filename: join(directory, 'visitor.sqlite'),
      onMockNotification: event => notifications.push(event),
    }),
  });
  async function call(path, { method = 'GET', body, cookie = '', multipart, headers = {} } = {}) {
    const response = await fetch(service.url + path, {
      method,
      headers: { Origin: service.url, ...headers, ...(cookie ? { Cookie: cookie } : {}), ...(!multipart && body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: multipart || (body === undefined ? undefined : JSON.stringify(body)),
    });
    const result = response.status === 204 ? null : await response.json();
    return { status: response.status, data: result, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  return { directory, service, call, notifications, realNotifications, close: async () => { await service.close(); await rm(directory, { recursive: true, force: true }); } };
}

test('public visitor H5 reads mobile content, gates contact behind questionnaire and stays tenant-scoped', async t => {
  const app = await boot();
  t.after(app.close);
  const { call } = app;
  const adminLogin = await call('/api/admin/auth/login', { method: 'POST', body: { username: 'test_admin', password: 'LocalAdmin@2026!' } });
  const adminCookie = adminLogin.cookie;
  const merchantA = (await call('/api/admin/merchants', { method: 'POST', cookie: adminCookie, body: { name: '合成商家A' } })).data;
  const merchantB = (await call('/api/admin/merchants', { method: 'POST', cookie: adminCookie, body: { name: '合成商家B' } })).data;
  await call(`/api/admin/merchants/${merchantA.id}/mobile-credentials`, { method: 'PUT', cookie: adminCookie, body: { phone: '13800138001', password: 'LocalMerchant@2026!' } });
  await call(`/api/admin/merchants/${merchantB.id}/mobile-credentials`, { method: 'PUT', cookie: adminCookie, body: { phone: '13800138002', password: 'LocalMerchant@2026!' } });
  const cookieA = (await call('/api/mobile/auth/login', { method: 'POST', body: { phone: '13800138001', password: 'LocalMerchant@2026!' } })).cookie;
  const cookieB = (await call('/api/mobile/auth/login', { method: 'POST', body: { phone: '13800138002', password: 'LocalMerchant@2026!' } })).cookie;

  async function seed(cookie, name) {
    const category = (await call('/api/mobile/categories', { method: 'POST', cookie, body: { name: '分类' } })).data;
    const form = new FormData();
    form.append('kind', 'image');
    form.append('file', new Blob([garmentPng({ variant: 1 })], { type: 'image/png' }), 'a.png');
    const media = (await call('/api/mobile/media/upload', { method: 'POST', cookie, multipart: form })).data.id;
    await call('/api/mobile/products', { method: 'POST', cookie, body: { name, description: '简介', categoryId: category.id, mediaIds: [media], featured: true } });
    let home = (await call('/api/mobile/home', { cookie })).data;
    home = (await call('/api/mobile/home/hero', { method: 'PUT', cookie, body: { expectedDataVersion: home.dataVersion, module: { enabled: true, name, englishName: 'EN', slogan: '定位', description: '简介', mediaIds: [media] } } })).data;
    await call('/api/mobile/contact', { method: 'PUT', cookie, body: { schemaVersion: 2, name: '联系人', phone: '13800138001', wechatId: 'wx-demo', address: '示例地址', qrMediaId: media } });
    const share = (await call('/api/dev/visitor-share', { method: 'POST', cookie: adminCookie, body: { merchantId: cookie === cookieA ? merchantA.id : merchantB.id } })).data;
    return { media, share, slug: share.slug };
  }
  const a = await seed(cookieA, '商家A');
  const b = await seed(cookieB, '商家B');
  assert.match(a.share.path, /^\/c\/[A-Za-z0-9_-]{12}$/);

  // HTML page and assets are public; no merchant session is created or required.
  const page = await fetch(app.service.url + a.share.path);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /visitor-h5\.js/);
  for (const asset of ['/c/visitor-h5.js', '/c/visitor-h5.css', '/c/visitor-view.js']) {
    assert.equal((await fetch(app.service.url + asset)).status, 200, asset);
  }

  // Overview exposes only whitelisted public fields of that tenant.
  const overview = await call(`/api/visitor/cards/${a.slug}/overview`);
  assert.equal(overview.status, 200);
  assert.equal(overview.data.home.home.modules.hero.name, '商家A');
  assert.equal(overview.data.home.home.modules.hero.enabled, true);
  assert.equal(overview.data.home.home.legacy, undefined);
  assert.equal(overview.data.home.home.modules.featured.items.length, 1);
  assert.ok(!JSON.stringify(overview.data).includes('sku'));
  assert.ok(!JSON.stringify(overview.data).includes('dataVersion'));
  const products = await call(`/api/visitor/cards/${a.slug}/products?page=1&limit=100`);
  assert.equal(products.status, 200);
  assert.equal(products.data.total, 1);
  assert.deepEqual(Object.keys(products.data.items[0]).sort(), ['categoryId', 'description', 'id', 'mediaIds', 'name']);
  assert.equal((await call(`/api/visitor/cards/${a.slug}/products?archived=1`)).status, 400);

  // Media supports GET/HEAD/Range/416 and is scoped to the share's merchant.
  const media = await fetch(`${app.service.url}/api/visitor/cards/${a.slug}/media/${a.media}`);
  assert.equal(media.status, 200);
  const bytes = Buffer.from(await media.arrayBuffer());
  assert.ok(bytes.length > 0);
  assert.equal(media.headers.get('content-type'), 'image/png');
  const head = await fetch(`${app.service.url}/api/visitor/cards/${a.slug}/media/${a.media}`, { method: 'HEAD' });
  assert.equal(Number(head.headers.get('content-length')), bytes.length);
  const range = await fetch(`${app.service.url}/api/visitor/cards/${a.slug}/media/${a.media}`, { headers: { Range: 'bytes=0-9' } });
  assert.equal(range.status, 206);
  assert.equal((await range.arrayBuffer()).byteLength, 10);
  assert.equal((await fetch(`${app.service.url}/api/visitor/cards/${a.slug}/media/${a.media}`, { headers: { Range: 'bytes=999999-' } })).status, 416);
  // B's share must not read A's media id even though both are images on the same server.
  assert.equal((await call(`/api/visitor/cards/${b.slug}/media/${a.media}`)).status, 404);

  // Contact stays locked until a valid questionnaire submission persists.
  assert.equal((await call(`/api/visitor/cards/${a.slug}/contact`)).status, 403);
  assert.equal((await call(`/api/visitor/cards/${a.slug}/contact-unlock`, { method: 'POST', body: { purpose: '了解资料', message: '' } })).status, 400);
  assert.equal((await call(`/api/visitor/cards/${a.slug}/contact-unlock`, { method: 'POST', body: { purpose: '其他', message: 'hi', extra: 'x', contact: 'wx' } })).data.contact.phone, '13800138001');
  const unlock = await call(`/api/visitor/cards/${a.slug}/contact-unlock`, { method: 'POST', body: { purpose: '了解资料', message: '想了解起订量', extra: '', contact: '微信 visitor' } });
  assert.equal(unlock.status, 200);
  assert.match(unlock.data.unlockToken, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(unlock.data.contact.wechatId, 'wx-demo');
  const contact = await call(`/api/visitor/cards/${a.slug}/contact`, { method: 'GET', headers: { Authorization: 'Bearer ' + unlock.data.unlockToken } });
  assert.equal(contact.status, 200);
  assert.equal(contact.data.phone, '13800138001');
  assert.equal((await fetch(`${app.service.url}/api/visitor/cards/${a.slug}/contact`, { headers: { Authorization: 'Bearer ' + unlock.data.unlockToken } })).status, 200);
  assert.equal((await call(`/api/visitor/cards/${a.slug}/contact`)).status, 403);
  // Unlock token from A does not unlock B.
  const cross = await fetch(`${app.service.url}/api/visitor/cards/${b.slug}/contact`, { headers: { Authorization: 'Bearer ' + unlock.data.unlockToken } });
  assert.equal(cross.status, 403);

  // Notifications are mock-only; no real sendNotification call happened.
  assert.equal(app.notifications.length, 2);
  assert.ok(app.notifications.every(event => event.kind === 'visitor_h5_questionnaire_mock'));
  assert.equal(app.realNotifications.length, 0);

  // Unknown/invalid slugs and disabled merchants fail closed.
  assert.equal((await call('/api/visitor/cards/AAAAAAAAAAAA/overview')).status, 404);
  await call(`/api/admin/merchants/${merchantA.id}`, { method: 'PATCH', cookie: adminCookie, body: { enabled: false } });
  assert.equal((await call(`/api/visitor/cards/${a.slug}/overview`)).status, 404);
  assert.equal((await call(`/api/visitor/cards/${b.slug}/overview`)).status, 200);
});
