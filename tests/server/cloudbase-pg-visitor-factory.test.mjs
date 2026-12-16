import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { createProductionHarness } from '../support/cloudbase-pg-production-harness.mjs';
import { createMerchantHttpHandler } from '../../src/server/local-server.mjs';
import { VISITOR_TOKEN_PATTERN } from '../../src/server/storage/domain/visitor-h5.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5QAAAABJRU5ErkJggg==', 'base64');
const PNG_ETAG = `"${createHash('sha256').update(PNG).digest('hex')}"`;
const PASSWORD = 'Synthetic-factory-visitor-2026!';
const CUSTOM_FIELDS = [
  { id: 'name', label: '您的称呼', required: true },
  { id: 'wechat', label: '微信号', required: false },
  { id: 'channel', label: '采购渠道', required: true },
  { id: 'company', label: '公司名称', required: false },
];

async function fixture(t) {
  const deliveries = [];
  const fakeFetch = async (url, init = {}) => {
    deliveries.push({ url: String(url), method: init.method, body: JSON.parse(init.body) });
    return Response.json({ errcode: 0, errmsg: 'ok' });
  };
  const h = await createProductionHarness(t, {
    environment: { CARD_NOTIFICATION_SEND_ENABLED: '1' },
  });
  const s = await h.createServices({ wecomFetch: fakeFetch });
  const server = createServer(createMerchantHttpHandler({
    store: s.store, adminAuth: s.adminAuth, mediaControls: s.mediaControls,
    publicationControls: s.publicationControls, storageContext: s,
    wechat: { appId: 'wx1234567890abcdef', exchange: async () => { throw new Error('No real wechat exchange allowed.'); } },
  }));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve, reject) => {
    server.closeAllConnections();
    server.close(error => error ? reject(error) : resolve());
  }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const adminOrigin = h.environment.ADMIN_PUBLIC_ORIGIN;
  async function send(path, { method = 'GET', body, cookie, origin: headerOrigin = origin, headers = {} } = {}) {
    const response = await fetch(origin + path, {
      method,
      headers: {
        ...(headerOrigin === null ? {} : { Origin: headerOrigin }),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    let data = null;
    if (bytes.length) { try { data = JSON.parse(bytes.toString('utf8')); } catch {} }
    return { status: response.status, data, bytes, text: bytes.toString('utf8'), headers: response.headers };
  }
  const adminLogin = await send('/api/admin/auth/login', { method: 'POST', origin: adminOrigin,
    body: { username: h.environment.ADMIN_USERNAME, password: h.environment.ADMIN_PASSWORD } });
  assert.equal(adminLogin.status, 200, JSON.stringify(adminLogin.data));
  const adminCookie = adminLogin.headers.get('set-cookie').split(';')[0];
  const createMerchant = async name => {
    const response = await send('/api/admin/merchants', { method: 'POST', cookie: adminCookie, origin: adminOrigin, body: { name } });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    return response.data;
  };
  const setCredentials = async (merchantId, phone, password) => {
    const response = await send(`/api/admin/merchants/${merchantId}/mobile-credentials`, {
      method: 'PUT', cookie: adminCookie, origin: adminOrigin, body: { phone, password },
    });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    return response.data;
  };
  const mobileLogin = async (phone, password) => {
    const response = await send('/api/mobile/auth/login', { method: 'POST', body: { phone, password } });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    const cookie = response.headers.get('set-cookie')?.split(';')[0] ?? '';
    return { status: response.status, cookie, data: response.data };
  };
  const upload = async (cookie, bytes) => {
    const form = new FormData();
    form.set('kind', 'image');
    form.set('file', new Blob([bytes], { type: 'image/png' }), 'upload.png');
    const response = await fetch(`${origin}/api/mobile/media/upload`, {
      method: 'POST', headers: { Cookie: cookie, Origin: origin }, body: form,
    });
    const responseBytes = Buffer.from(await response.arrayBuffer());
    let data = null;
    try { data = JSON.parse(responseBytes.toString('utf8')); } catch {}
    return { status: response.status, data };
  };
  return { h, s, origin, adminOrigin, adminCookie, send, createMerchant, setCredentials, mobileLogin, upload, deliveries, fakeFetch };
}

test('production factory HTTP serves visitor page API and mobile settings with private media Range/HEAD and one-time reset password', async t => {
  const f = await fixture(t);
  const a = await f.createMerchant('合成工厂商家A');
  const b = await f.createMerchant('合成工厂商家B');
  await f.setCredentials(a.id, '13800000301', PASSWORD);
  await f.setCredentials(b.id, '13900000302', PASSWORD);
  const loginA = await f.mobileLogin('13800000301', PASSWORD);
  assert.match(loginA.cookie, /^card_mobile_session=/);
  const cookie = loginA.cookie;

  const card = await f.send('/api/mobile/card', { cookie });
  assert.equal(card.status, 200, JSON.stringify(card.data));
  assert.match(card.data.slug, /^[A-Za-z0-9_-]{8,32}$/);
  assert.equal(card.headers.get('cache-control'), 'no-store');
  assert.equal((await f.send('/api/mobile/card', { cookie })).data.slug, card.data.slug);
  const slug = card.data.slug;

  const tag = await f.send('/api/mobile/tags', { method: 'POST', cookie, body: { name: ' Alpha ' } });
  assert.equal(tag.status, 201, JSON.stringify(tag.data));
  assert.deepEqual(tag.data, { id: tag.data.id, name: 'Alpha' });
  const duplicate = await f.send('/api/mobile/tags', { method: 'POST', cookie, body: { name: 'alpha' } });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.data.error.code, 'duplicate_term');
  const renamed = await f.send(`/api/mobile/tags/${tag.data.id}`, { method: 'PUT', cookie, body: { name: 'Alpha2' } });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
  assert.deepEqual(renamed.data, { id: tag.data.id, name: 'Alpha2' });
  assert.equal((await f.send('/api/mobile/tags', { cookie })).data.items[0].count, 0);

  const uploadedProduct = await f.upload(cookie, PNG);
  assert.equal(uploadedProduct.status, 201, JSON.stringify(uploadedProduct.data));
  const uploadedHome = await f.upload(cookie, PNG);
  assert.equal(uploadedHome.status, 201, JSON.stringify(uploadedHome.data));
  const uploadedQr = await f.upload(cookie, PNG);
  assert.equal(uploadedQr.status, 201, JSON.stringify(uploadedQr.data));
  const product = await f.send('/api/mobile/products', { method: 'POST', cookie, body: {
    name: ' 合成款式 ', sku: 'S-1', description: ' 说明 ', categoryId: '',
    tagIds: [tag.data.id], mediaIds: [uploadedProduct.data.id],
  } });
  assert.equal(product.status, 201, JSON.stringify(product.data));
  assert.equal(product.data.product.name, '合成款式');
  assert.equal(product.data.product.sku, 'S-1');
  const home = await f.send('/api/mobile/home', { cookie });
  assert.equal(home.status, 200);
  const heroSaved = await f.send('/api/mobile/home/hero', { method: 'PUT', cookie, body: {
    expectedDataVersion: home.data.dataVersion,
    module: { ...home.data.home.modules.hero, enabled: true, name: '工厂品牌A',
      englishName: 'Factory A', slogan: '口号', description: '简介', mediaIds: [uploadedHome.data.id] },
  } });
  assert.equal(heroSaved.status, 200, JSON.stringify(heroSaved.data));
  const contactSaved = await f.send('/api/mobile/contact', { method: 'PUT', cookie, body: {
    schemaVersion: 2, name: '联系人甲', phone: '13800000000', address: '工厂地址',
    wechatId: 'wx-factory-a', qrMediaId: uploadedQr.data.id,
  } });
  assert.equal(contactSaved.status, 200, JSON.stringify(contactSaved.data));

  const savedCard = await f.send('/api/mobile/card', { method: 'PUT', cookie, body: {
    posterStyle: 'gallery',
    showcase: { mode: 'selected', tabs: [{ tagId: tag.data.id, hiddenProductIds: [] }] },
  } });
  assert.equal(savedCard.status, 200, JSON.stringify(savedCard.data));
  assert.equal(savedCard.data.posterStyle, 'gallery');
  assert.deepEqual(savedCard.data.tags, [{ id: tag.data.id, name: 'Alpha2', count: 1 }]);
  const savedQuestionnaire = await f.send('/api/mobile/card/questionnaire', { method: 'PUT', cookie, body: {
    enabled: true, fields: CUSTOM_FIELDS,
  } });
  assert.equal(savedQuestionnaire.status, 200, JSON.stringify(savedQuestionnaire.data));
  assert.deepEqual(savedQuestionnaire.data.questionnaire, { enabled: true, fields: CUSTOM_FIELDS });
  assert.equal((await f.send('/api/mobile/tags', { cookie })).data.items[0].count, 1);

  // Public page and API through the production media controls (GET/HEAD/Range/416).
  const page = await f.send(`/c/${slug}`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('content-security-policy'),
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'");
  assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.equal((await f.send(`/c/${slug}`, { method: 'HEAD' })).status, 200);

  const overview = await f.send(`/api/visitor/cards/${slug}/overview`);
  assert.equal(overview.status, 200, JSON.stringify(overview.data));
  assert.equal(overview.headers.get('cache-control'), 'no-store');
  assert.equal(overview.data.slug, slug);
  assert.equal(overview.data.posterStyle, 'gallery');
  assert.equal(overview.data.merchantName, '工厂品牌A');
  assert.deepEqual(overview.data.tags, [{ id: tag.data.id, name: 'Alpha2', count: 1 }]);
  assert.equal(overview.data.contactLocked, true);
  assert.deepEqual(overview.data.questionnaire, { enabled: true, fields: CUSTOM_FIELDS });
  const products = await f.send(`/api/visitor/cards/${slug}/products?limit=10`);
  assert.equal(products.status, 200, JSON.stringify(products.data));
  assert.equal(products.data.total, 1);
  assert.equal(products.data.items[0].name, '合成款式');

  const mediaPath = `/api/visitor/cards/${slug}/media/${uploadedProduct.data.id}`;
  const storageGets = () => f.h.requests.filter(r => r.method === 'GET'
    && r.path.startsWith('/v1/storages/object/card-business-private/')).length;
  const media = await f.send(mediaPath);
  assert.equal(media.status, 200);
  assert.deepEqual(media.bytes, PNG);
  assert.equal(media.headers.get('content-type'), 'image/png');
  assert.equal(media.headers.get('cache-control'), 'private, no-cache');
  assert.equal(media.headers.get('vary'), 'X-Visitor-Unlock');
  assert.equal(media.headers.get('etag'), PNG_ETAG);
  assert.equal(media.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(media.headers.get('accept-ranges'), 'bytes');
  const beforeHead = storageGets();
  const head = await f.send(mediaPath, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.bytes.length, 0);
  assert.equal(head.headers.get('content-length'), String(PNG.length));
  assert.equal(head.headers.get('cache-control'), 'private, no-cache');
  assert.equal(head.headers.get('vary'), 'X-Visitor-Unlock');
  assert.equal(head.headers.get('etag'), PNG_ETAG);
  assert.equal(storageGets(), beforeHead);
  const before304 = storageGets();
  for (const [method, headers] of [['GET', {}], ['HEAD', {}], ['GET', { Range: 'bytes=0-3' }]]) {
    const cached304 = await f.send(mediaPath, { method, headers: { 'If-None-Match': PNG_ETAG, ...headers } });
    assert.equal(cached304.status, 304, method + JSON.stringify(headers));
    assert.equal(cached304.bytes.length, 0);
    assert.equal(cached304.headers.get('content-length'), null);
    assert.equal(cached304.headers.get('content-range'), null);
    assert.equal(cached304.headers.get('etag'), PNG_ETAG);
    assert.equal(cached304.headers.get('cache-control'), 'private, no-cache');
    assert.equal(cached304.headers.get('vary'), 'X-Visitor-Unlock');
    assert.equal(storageGets(), before304);
  }
  const wrongEtag = await f.send(mediaPath, { headers: { 'If-None-Match': '"wrong"', Range: 'bytes=0-3' } });
  assert.equal(wrongEtag.status, 206);
  assert.equal(wrongEtag.headers.get('content-range'), `bytes 0-3/${PNG.length}`);
  assert.equal(wrongEtag.headers.get('etag'), PNG_ETAG);
  assert.deepEqual(wrongEtag.bytes, PNG.subarray(0, 4));
  const range = await f.send(mediaPath, { headers: { Range: 'bytes=0-3' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), `bytes 0-3/${PNG.length}`);
  assert.equal(range.headers.get('cache-control'), 'private, no-cache');
  assert.equal(range.headers.get('vary'), 'X-Visitor-Unlock');
  assert.equal(range.headers.get('etag'), PNG_ETAG);
  assert.deepEqual(range.bytes, PNG.subarray(0, 4));
  const badRange = await f.send(mediaPath, { headers: { Range: `bytes=${PNG.length}-` } });
  assert.equal(badRange.status, 416);
  assert.equal(badRange.headers.get('content-range'), `bytes */${PNG.length}`);
  assert.equal(badRange.headers.get('cache-control'), 'no-store');
  assert.equal(badRange.headers.get('etag'), null);
  assert.equal(badRange.headers.get('vary'), null);
  const homePath = `/api/visitor/cards/${slug}/media/${uploadedHome.data.id}`;
  const homeMediaResponse = await f.send(homePath);
  assert.equal(homeMediaResponse.status, 200);
  assert.deepEqual(homeMediaResponse.bytes, PNG);
  assert.equal(homeMediaResponse.headers.get('cache-control'), 'private, no-cache');
  assert.equal(homeMediaResponse.headers.get('vary'), 'X-Visitor-Unlock');
  assert.equal(homeMediaResponse.headers.get('etag'), PNG_ETAG);
  const qrPath = `/api/visitor/cards/${slug}/media/${uploadedQr.data.id}`;
  const lockedQr = await f.send(qrPath, { headers: { 'If-None-Match': '*' } });
  assert.equal(lockedQr.status, 404);
  assert.equal(lockedQr.headers.get('cache-control'), 'no-store');
  assert.equal(lockedQr.headers.get('etag'), null);
  const pausedCard = await f.send('/api/mobile/card', { method: 'PUT', cookie, body: { accessEnabled: false } });
  assert.equal(pausedCard.status, 200);
  assert.equal(pausedCard.data.accessEnabled, false);
  const pausedMedia = await f.send(mediaPath, { headers: { 'If-None-Match': PNG_ETAG } });
  assert.equal(pausedMedia.status, 404);
  assert.equal(pausedMedia.headers.get('cache-control'), 'no-store');
  assert.equal(pausedMedia.headers.get('etag'), null);
  assert.equal((await f.send('/api/mobile/card', { method: 'PUT', cookie, body: { accessEnabled: true } })).status, 200);
  const restoredMedia = await f.send(mediaPath, { headers: { 'If-None-Match': PNG_ETAG } });
  assert.equal(restoredMedia.status, 304);
  assert.equal(restoredMedia.bytes.length, 0);
  assert.equal(restoredMedia.headers.get('etag'), PNG_ETAG);
  const archivedProduct = await f.send(`/api/mobile/products/${product.data.product.id}/status`, {
    method: 'PATCH', cookie, body: { archived: true },
  });
  assert.equal(archivedProduct.status, 200, JSON.stringify(archivedProduct.data));
  const archivedMedia = await f.send(mediaPath, { headers: { 'If-None-Match': PNG_ETAG } });
  assert.equal(archivedMedia.status, 404);
  assert.equal(archivedMedia.headers.get('cache-control'), 'no-store');
  assert.equal(archivedMedia.headers.get('etag'), null);
  const missingMedia = await f.send(`/api/visitor/cards/${slug}/media/missing-media`, { headers: { 'If-None-Match': PNG_ETAG } });
  assert.equal(missingMedia.status, 404);
  assert.equal(missingMedia.headers.get('cache-control'), 'no-store');
  assert.equal(missingMedia.headers.get('etag'), null);
  const lockedContact = await f.send(`/api/visitor/cards/${slug}/contact`);
  assert.equal(lockedContact.status, 200);
  assert.equal(lockedContact.data.locked, true);
  assert.deepEqual(lockedContact.data.questionnaire, { enabled: true, fields: CUSTOM_FIELDS });

  // Mobile notification routes enforce WeCom and deliver through fake fetch only.
  const notifications = await f.send('/api/mobile/notifications', { cookie });
  assert.equal(notifications.status, 200);
  assert.equal(notifications.data.status, 'unconfigured');
  assert.equal((await f.send('/api/mobile/notifications', { method: 'PUT', cookie, body: {
    mode: 'simulated', enabled: true, groupName: '模拟',
  } })).data.error.code, 'invalid_notification_settings');
  const webhookUrl = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=synthetic-factory-visitor-123456';
  const bound = await f.send('/api/mobile/notifications', { method: 'PUT', cookie, body: {
    mode: 'wecom', enabled: false, groupName: '合成工厂群', webhookUrl, revision: null,
  } });
  assert.equal(bound.status, 200, JSON.stringify(bound.data));
  assert.equal(bound.data.status, 'unverified');
  const tested = await f.send('/api/mobile/notifications/test', { method: 'POST', cookie, body: {
    revision: bound.data.revision,
  } });
  assert.equal(tested.status, 200, JSON.stringify(tested.data));
  assert.equal(tested.data.status, 'verified');
  assert.equal(f.deliveries.length, 1);
  assert.equal(f.deliveries[0].url, webhookUrl);
  assert.match(f.deliveries[0].body.text.content, /名片工具 · 群通知测试/);
  const enabled = await f.send('/api/mobile/notifications', { method: 'PUT', cookie, body: {
    mode: 'wecom', enabled: true, groupName: '合成工厂群', revision: tested.data.revision,
  } });
  assert.equal(enabled.status, 200, JSON.stringify(enabled.data));
  assert.equal(enabled.data.enabled, true);
  const submitted = await f.send(`/api/visitor/cards/${slug}/contact-unlock`, { method: 'POST', body: {
    answers: { name: ' 客户甲 ', wechat: ' wx-client ', channel: ' 展会 ', company: ' 合成公司 ' },
  } });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.data));
  assert.match(submitted.data.token, VISITOR_TOKEN_PATTERN);
  assert.equal((await f.send(`/api/visitor/cards/${slug}/contact`, { headers: {
    'X-Visitor-Unlock': submitted.data.token,
  } })).data.locked, false);
  const unlockedQr = await f.send(qrPath, { headers: {
    'X-Visitor-Unlock': submitted.data.token, 'If-None-Match': '*',
  } });
  assert.equal(unlockedQr.status, 200);
  assert.deepEqual(unlockedQr.bytes, PNG);
  assert.equal(unlockedQr.headers.get('cache-control'), 'no-store');
  assert.equal(unlockedQr.headers.get('etag'), null);
  assert.equal(unlockedQr.headers.get('vary'), null);
  const wrongUnlockQr = await f.send(qrPath, { headers: {
    'X-Visitor-Unlock': 'A'.repeat(43), 'If-None-Match': '*',
  } });
  assert.equal(wrongUnlockQr.status, 404);
  assert.equal(wrongUnlockQr.headers.get('cache-control'), 'no-store');
  assert.equal(wrongUnlockQr.headers.get('etag'), null);
  await f.s.runWorker(() => f.s.store.drainNotifications());
  const leadDeliveries = f.deliveries.filter(item => item.body.text.content.includes('客户甲'));
  assert.equal(leadDeliveries.length, 1);
  assert.equal(leadDeliveries[0].url, webhookUrl);
  assert.match(leadDeliveries[0].body.text.content, /公司名称：合成公司/);
  assert.match(leadDeliveries[0].body.text.content, /采购渠道：展会/);

  // Admin reset returns a one-time password; old session/password stop working.
  const reset = await f.send(`/api/admin/merchants/${a.id}/mobile-credentials/reset`, {
    method: 'POST', cookie: f.adminCookie, origin: f.adminOrigin,
  });
  assert.equal(reset.status, 200, JSON.stringify(reset.data));
  assert.equal(reset.headers.get('cache-control'), 'no-store');
  assert.equal(reset.data.configured, true);
  assert.equal(reset.data.phone, '13800000301');
  assert.match(reset.data.password, /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789]{16}$/);
  const summary = await f.send(`/api/admin/merchants/${a.id}/mobile-credentials`, {
    cookie: f.adminCookie, origin: f.adminOrigin,
  });
  assert.equal(summary.status, 200);
  assert.equal(JSON.stringify(summary.data).includes(reset.data.password), false);
  assert.equal((await f.send('/api/mobile/card', { cookie })).status, 401);
  assert.equal((await f.send('/api/mobile/auth/login', { method: 'POST', body: {
    phone: '13800000301', password: PASSWORD,
  } })).status, 401);
  const relogin = await f.mobileLogin('13800000301', reset.data.password);
  assert.equal((await f.send('/api/mobile/card', { cookie: relogin.cookie })).status, 200);
  const secondReset = await f.send(`/api/admin/merchants/${a.id}/mobile-credentials/reset`, {
    method: 'POST', cookie: f.adminCookie, origin: f.adminOrigin,
  });
  assert.equal(secondReset.status, 200);
  assert.notEqual(secondReset.data.password, reset.data.password);
  assert.equal((await f.send('/api/mobile/auth/login', { method: 'POST', body: {
    phone: '13800000301', password: reset.data.password,
  } })).status, 401);
  assert.equal((await f.mobileLogin('13800000301', secondReset.data.password)).status, 200);

  const c = await f.createMerchant('合成工厂商家C');
  const noPhone = await f.send(`/api/admin/merchants/${c.id}/mobile-credentials/reset`, {
    method: 'POST', cookie: f.adminCookie, origin: f.adminOrigin,
  });
  assert.equal(noPhone.status, 400);
  assert.equal(noPhone.data.error.code, 'mobile_phone_required');
  const withPhone = await f.send(`/api/admin/merchants/${c.id}/mobile-credentials/reset`, {
    method: 'POST', cookie: f.adminCookie, origin: f.adminOrigin, body: { phone: '13700000303' },
  });
  assert.equal(withPhone.status, 200, JSON.stringify(withPhone.data));
  assert.equal((await f.mobileLogin('13700000303', withPhone.data.password)).status, 200);
});
