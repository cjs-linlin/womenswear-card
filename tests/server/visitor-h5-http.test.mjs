import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { createAsyncMerchantStore } from '../../src/server/storage/contracts.mjs';
import { VISITOR_TOKEN_PATTERN, VISITOR_UNLOCK_LIFETIME_MS } from '../../src/server/storage/domain/visitor-h5.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5QAAAABJRU5ErkJggg==', 'base64');
const ADMIN = { username: 'synthetic-visitor-admin', password: 'Synthetic-visitor-admin-2026!', sessionFilename: ':memory:' };
const PASSWORD = 'Synthetic-visitor-2026!';
const SLUG = /^[A-Za-z0-9_-]{8,32}$/;
const PNG_ETAG = `"${createHash('sha256').update(PNG).digest('hex')}"`;

function assertNoStore(response) {
  assert.equal(response.headers.get('cache-control'), 'no-store');
}

function assertNegotiatedMedia(response, vary = 'X-Visitor-Unlock') {
  assert.equal(response.headers.get('cache-control'), 'private, max-age=300');
  assert.equal(response.headers.get('vary'), vary);
  assert.equal(response.headers.get('etag'), PNG_ETAG);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('accept-ranges'), 'bytes');
}

async function fixture(t, { clockStart = Date.parse('2026-12-15T04:00:00.000Z'), trustProxy = false } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'visitor-h5-http-'));
  const filename = join(directory, 'isolated.sqlite');
  let raw;
  let clock = clockStart;
  const outbound = [];
  const fetchImpl = async (url, init = {}) => {
    outbound.push({ url: String(url), method: init.method, headers: init.headers, body: JSON.parse(init.body) });
    return Response.json({ errcode: 0, errmsg: 'ok' });
  };
  const wecomEncryptionKey = randomBytes(32).toString('base64url');
  const service = await startLocalMerchantServer({
    filename, port: 0, now: () => clock, authMode: 'development', adminConfiguration: ADMIN,
    wecomEncryptionKey, wecomFetch: fetchImpl, trustProxy,
    storeFactory: async ({ filename, options }) => {
      raw = openLocalMerchantStore(filename, options);
      return createAsyncMerchantStore(raw);
    },
  });
  t.after(async () => {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  });
  const a = raw.createMerchant('合成商家A');
  const b = raw.createMerchant('合成商家B');
  await raw.setMobileCredentials(a.id, { phone: '13800000001', password: PASSWORD });
  await raw.setMobileCredentials(b.id, { phone: '13900000002', password: PASSWORD });

  async function send(path, { method = 'GET', body, cookie, origin = service.url, headers = {}, rawBody } = {}) {
    const response = await fetch(service.url + path, {
      method,
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(origin === null ? {} : { Origin: origin }),
        ...(body === undefined && rawBody === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body),
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    let data;
    try { data = JSON.parse(bytes.toString('utf8')); } catch {}
    return { status: response.status, data, bytes, headers: response.headers, text: bytes.toString('utf8'),
      cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const login = async phone => {
    const result = await send('/api/mobile/auth/login', { method: 'POST', body: { phone, password: PASSWORD } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.cookie;
  };
  return { service, raw, filename, a, b, send, outbound, login, wecomEncryptionKey,
    get clock() { return clock; }, advance(ms) { clock += ms; } };
}

function rows(filename, sql, ...params) {
  const database = new DatabaseSync(filename);
  try { return database.prepare(sql).all(...params); }
  finally { database.close(); }
}

function count(filename, table) {
  return Number(rows(filename, `SELECT count(*) AS n FROM ${table}`)[0].n);
}

async function createCard(f, merchant, cookie) {
  const card = await f.send('/api/mobile/card', { cookie });
  assert.equal(card.status, 200, JSON.stringify(card.data));
  assert.match(card.data.slug, SLUG);
  const tags = {};
  for (const name of ['Alpha', 'Beta']) tags[name] = f.raw.saveTerm(merchant.id, 'tags', null, name);
  return { slug: card.data.slug, settings: card.data, tags };
}

function setStoredShowcase(filename, merchantId, value) {
  const database = new DatabaseSync(filename);
  try {
    database.prepare('UPDATE visitor_card_settings SET showcase = ? WHERE merchant_id = ?')
      .run(typeof value === 'string' ? value : JSON.stringify(value), merchantId);
  } finally { database.close(); }
}

function showcaseBodyOfSize(targetBytes) {
  const prefix = '{"showcase":{"version":2,"columns":{"new":{"mode":"selected","productIds":[';
  const suffix = ']},"hot":{"mode":"all","productIds":[]}}}}';
  const fixed = Buffer.byteLength(prefix) + Buffer.byteLength(suffix);
  const budget = targetBytes - fixed;
  let count = Math.max(1, Math.ceil((budget + 1) / 131));
  while (4 * count - 1 > budget) count += 1;
  const remaining = budget - (3 * count - 1);
  const base = Math.floor(remaining / count);
  const extra = remaining - base * count;
  assert.ok(base >= 1 && base <= 128);
  const ids = Array.from({ length: count }, (_, index) => 'a'.repeat(base + (index < extra ? 1 : 0)));
  const body = prefix + JSON.stringify(ids).slice(1, -1) + suffix;
  assert.equal(Buffer.byteLength(body), targetBytes);
  return body;
}

test('SQLite visitor H5 serves realtime card settings, products, media and strict tenant boundaries', async t => {
  const f = await fixture(t);
  const cookieA = await f.login('13800000001');
  const cookieB = await f.login('13900000002');
  const cardA = await createCard(f, f.a, cookieA);
  const cardB = await createCard(f, f.b, cookieB);
  const tagA = cardA.tags.Alpha.id;
  const tagB = cardA.tags.Beta.id;

  const allShowcase = { version: 2, columns: {
    new: { mode: 'all', productIds: [] }, hot: { mode: 'all', productIds: [] } } };
  assert.deepEqual(cardA.settings, {
    slug: cardA.slug, accessEnabled: true, posterStyle: 'minimal',
    showcase: allShowcase,
    questionnaire: { enabled: true, fields: [
      { id: 'name', label: '您的称呼', required: true },
      { id: 'wechat', label: '微信号', required: true },
      { id: 'channel', label: '采购渠道/店铺名', required: true },
    ] },
    tags: [{ id: 'new', name: '新款', count: 0 }, { id: 'hot', name: '热销', count: 0 }],
  });
  assert.match(cookieA, /^card_mobile_session=/);
  assert.equal((await f.send('/api/mobile/card', { cookie: cookieA })).data.slug, cardA.slug);

  // Legacy catalog tags remain read-only; every write method is frozen before reading or writing business data.
  const legacyTags = await f.send('/api/mobile/tags', { cookie: cookieA });
  assert.equal(legacyTags.status, 200);
  assert.deepEqual(legacyTags.data.items, [{ id: tagA, name: 'Alpha', count: 0 }, { id: tagB, name: 'Beta', count: 0 }]);
  const tagCountBefore = count(f.filename, 'catalog_tags');
  for (const attempt of [
    { method: 'POST', body: { name: 'Gamma' } },
    { method: 'POST' },
    { method: 'POST', rawBody: '{bad json' },
    { method: 'PUT', path: `/api/mobile/tags/${tagB}`, body: { name: 'Beta2' } },
    { method: 'PUT', path: `/api/mobile/tags/${tagB}`, body: { name: '' } },
    { method: 'DELETE', path: `/api/mobile/tags/${tagB}` },
    { method: 'DELETE', path: '/api/mobile/tags' },
  ]) {
    const response = await f.send(attempt.path ?? '/api/mobile/tags', {
      method: attempt.method, cookie: cookieA, body: attempt.body, rawBody: attempt.rawBody });
    assert.equal(response.status, 403, JSON.stringify(attempt));
    assert.equal(response.data.error.code, 'tag_write_disabled');
    assert.equal(response.data.error.message, '展示标签已停用，不能再新建、修改或删除。');
    assertNoStore(response);
  }
  assert.equal(count(f.filename, 'catalog_tags'), tagCountBefore);
  assert.equal((await f.send('/api/mobile/tags', { method: 'POST', body: { name: 'Gamma' } })).status, 401);
  const crossOriginTag = await f.send('/api/mobile/tags', { method: 'POST', cookie: cookieA,
    origin: 'http://evil.invalid', body: { name: 'Gamma' } });
  assert.equal(crossOriginTag.status, 403);
  assert.equal(crossOriginTag.data.error.code, 'mobile_origin_denied');
  assert.equal((await f.send(`/api/mobile/tags/${tagB}`, { method: 'PATCH', cookie: cookieA, body: { name: 'Beta2' } })).status, 405);
  assert.equal((await f.send('/api/mobile/tags', { cookie: cookieA })).data.items.length, 2);
  const otherTenantTags = await f.send('/api/mobile/tags', { cookie: cookieB });
  assert.equal(otherTenantTags.status, 200);
  assert.deepEqual(otherTenantTags.data.items.map(item => item.name), ['Alpha', 'Beta']);
  assert.ok(otherTenantTags.data.items.every(item => item.id !== tagA && item.id !== tagB));

  const homeMedia = f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: PNG });
  const productMedia = [];
  for (let i = 0; i < 4; i++) productMedia.push(f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: PNG }));
  const hiddenMedia = f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: PNG });
  const unselectedMedia = f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: PNG });
  const qrMedia = f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: PNG });
  const otherMedia = f.raw.uploadMedia(f.b.id, { kind: 'image', bytes: PNG });
  const p1 = f.raw.saveProduct(f.a.id, null, { name: '款式一', sku: 'S1', description: '说明一', tagIds: [tagA], mediaIds: [productMedia[0].id] });
  const p2 = f.raw.saveProduct(f.a.id, null, { name: '款式二', sku: 'S2', description: '说明二', tagIds: [tagA], mediaIds: [productMedia[1].id] });
  const hidden = f.raw.saveProduct(f.a.id, null, { name: '旧隐藏款', sku: 'S3', description: '说明三', tagIds: [tagA], mediaIds: [hiddenMedia.id] });
  const p4 = f.raw.saveProduct(f.a.id, null, { name: '待归档', sku: 'S4', description: '说明四', tagIds: [tagA], mediaIds: [productMedia[3].id] });
  const pUnselected = f.raw.saveProduct(f.a.id, null, { name: '未选中款', sku: 'S5', description: '说明五', tagIds: [], mediaIds: [unselectedMedia.id] });
  const deletedMedia = f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: PNG });
  const pDeleted = f.raw.saveProduct(f.a.id, null, { name: '待删除', sku: 'S6', description: '说明六', tagIds: [], mediaIds: [deletedMedia.id] });
  const crossProduct = f.raw.saveProduct(f.b.id, null, { name: '他店款', sku: 'B1', description: '', tagIds: [], mediaIds: [otherMedia.id] });
  f.raw.saveProfile(f.a.id, {
    name: '合成品牌A', description: '品牌简介',
    intro: { enabled: true, mediaIds: [homeMedia.id] },
  });
  f.raw.saveHomeModule(f.a.id, 'hero', {
    expectedDataVersion: f.raw.getHome(f.a.id).dataVersion,
    module: { enabled: true, name: '合成品牌A', englishName: '', slogan: '', description: '品牌简介', mediaIds: [homeMedia.id] },
  });
  f.raw.saveContact(f.a.id, { schemaVersion: 2, name: '联系人甲', phone: '13800000000', address: '合成地址',
    wechatId: 'wx-synthetic-a', qrMediaId: qrMedia.id });

  const mobileTags = await f.send('/api/mobile/tags', { cookie: cookieA });
  assert.equal(mobileTags.status, 200);
  assert.deepEqual(mobileTags.data.items.map(item => [item.id, item.name, item.count]), [
    [tagA, 'Alpha', 4], [tagB, 'Beta', 0],
  ]);
  for (const body of [
    {},
    { slug: 'x' },
    { posterStyle: 'huge' },
    { showcase: { mode: 'all', tabs: [] } },
    { showcase: { version: '2', columns: allShowcase.columns } },
    { showcase: { version: 2, columns: allShowcase.columns, extra: true } },
    { showcase: { version: 2, columns: { hot: allShowcase.columns.hot, new: allShowcase.columns.new } } },
    { showcase: { version: 2, columns: { new: { mode: 'all', productIds: [p1.id] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'all', productIds: [], extra: 1 }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'none', productIds: [] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: ['bad/id'] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: [null] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: ['missing-product'] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: [crossProduct.id] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: Array.from({ length: 2001 }, (_, index) => `p${index}`) }, hot: { mode: 'all', productIds: [] } } } },
  ]) {
    const response = await f.send('/api/mobile/card', { method: 'PUT', cookie: cookieA, body });
    assert.equal(response.status, 400, JSON.stringify(body).slice(0, 160));
    assert.equal(response.data.error.code, 'invalid_input');
  }
  const saved = await f.send('/api/mobile/card', { method: 'PUT', cookie: cookieA, body: {
    posterStyle: 'gallery',
    showcase: { version: 2, columns: {
      new: { mode: 'selected', productIds: [p1.id, p2.id, p1.id] },
      hot: { mode: 'selected', productIds: [p4.id] },
    } },
  } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.posterStyle, 'gallery');
  assert.deepEqual(saved.data.showcase, { version: 2, columns: {
    new: { mode: 'selected', productIds: [p1.id, p2.id] },
    hot: { mode: 'selected', productIds: [p4.id] },
  } });
  assert.equal(saved.data.accessEnabled, true);
  assert.deepEqual(saved.data.tags, [
    { id: 'new', name: '新款', count: 2 },
    { id: 'hot', name: '热销', count: 1 },
  ]);

  const page = await f.send(`/c/${cardA.slug}`);
  assert.equal(page.status, 200);
  assertNoStore(page);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('content-security-policy'),
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'");
  assert.match(page.headers.get('content-type'), /^text\/html/);
  const pageHead = await f.send(`/c/${cardA.slug}`, { method: 'HEAD' });
  assert.equal(pageHead.status, 200);
  assert.equal(pageHead.bytes.length, 0);
  assert.equal(pageHead.headers.get('content-length'), String(page.bytes.length));
  assertNoStore(pageHead);
  assert.equal((await f.send('/c/short')).status, 404);
  assert.equal((await f.send(`/c/${cardA.slug}`, { method: 'POST' })).status, 405);

  const overview = await f.send(`/api/visitor/cards/${cardA.slug}/overview`);
  assert.equal(overview.status, 200, JSON.stringify(overview.data));
  assertNoStore(overview);
  assert.equal(overview.data.slug, cardA.slug);
  assert.equal(overview.data.posterStyle, 'gallery');
  assert.equal(overview.data.merchantName, '合成品牌A');
  assert.deepEqual(overview.data.tags, [
    { id: 'new', name: '新款', count: 2 },
    { id: 'hot', name: '热销', count: 1 },
  ]);
  assert.equal(overview.data.contactLocked, true);
  assert.ok(overview.data.home && typeof overview.data.home === 'object');
  assert.equal(typeof overview.data.dataVersion, 'number');

  const products = await f.send(`/api/visitor/cards/${cardA.slug}/products?limit=1&page=1`);
  assert.equal(products.status, 200, JSON.stringify(products.data));
  assertNoStore(products);
  assert.equal(products.data.tagId, 'new');
  assert.deepEqual(products.data.tags, [
    { id: 'new', name: '新款', count: 2 },
    { id: 'hot', name: '热销', count: 1 },
  ]);
  assert.equal(products.data.total, 2);
  assert.equal(products.data.limit, 1);
  assert.equal(products.data.items.length, 1);
  assert.ok(!products.data.items.some(item => item.id === hidden.id));
  const secondPage = await f.send(`/api/visitor/cards/${cardA.slug}/products?limit=1&page=2`);
  assert.equal(secondPage.data.items.length, 1);
  assert.ok(!secondPage.data.items.some(item => item.id === hidden.id));
  const fullList = await f.send(`/api/visitor/cards/${cardA.slug}/products?limit=100`);
  assert.deepEqual(fullList.data.items.map(item => item.id), [...products.data.items, ...secondPage.data.items].map(item => item.id));
  assert.deepEqual(fullList.data.items.map(item => item.id).sort(), [p1.id, p2.id].sort());
  assert.ok(fullList.data.items.every(item => !Object.hasOwn(item, 'merchantId') && Object.keys(item).sort().join(',') === 'description,id,mediaIds,name,sku,tagIds'));
  const hotList = await f.send(`/api/visitor/cards/${cardA.slug}/products?tagId=hot`);
  assert.equal(hotList.status, 200, JSON.stringify(hotList.data));
  assertNoStore(hotList);
  assert.equal(hotList.data.tagId, 'hot');
  assert.equal(hotList.data.total, 1);
  assert.deepEqual(hotList.data.items.map(item => item.id), [p4.id]);
  for (const query of [`tagId=${tagA}`, `tagId=${tagB}`, 'tagId=unknown', 'tagId=', 'tagId=bad/id', 'unknown=1',
    'page=0', 'page=1000001', 'limit=201', 'limit=abc']) {
    const badQueryResponse = await f.send(`/api/visitor/cards/${cardA.slug}/products?${query}`);
    assert.equal(badQueryResponse.status, 400, query);
    assert.equal(badQueryResponse.data.error.code, 'invalid_input', query);
  }
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/products?unknown=1`)).headers.get('cache-control'), 'no-store');
  const duplicateQuery = await f.send(`/api/visitor/cards/${cardA.slug}/products?page=1&page=2`);
  assert.equal(duplicateQuery.status, 400);
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/products`, { method: 'POST' })).status, 405);
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/overview?x=1`)).status, 400);

  // Archived selected products hide immediately while their stored IDs are retained and can be re-saved.
  f.raw.setProductArchived(f.a.id, p4.id, true);
  assert.deepEqual((await f.send(`/api/visitor/cards/${cardA.slug}/overview`)).data.tags, [
    { id: 'new', name: '新款', count: 2 }, { id: 'hot', name: '热销', count: 0 },
  ]);
  const hotArchived = await f.send(`/api/visitor/cards/${cardA.slug}/products?tagId=hot`);
  assert.equal(hotArchived.status, 200);
  assert.equal(hotArchived.data.tagId, 'hot');
  assert.deepEqual(hotArchived.data.items, []);
  assert.equal(hotArchived.data.total, 0);
  const archivedMedia = await f.send(`/api/visitor/cards/${cardA.slug}/media/${productMedia[3].id}`,
    { headers: { 'If-None-Match': PNG_ETAG } });
  assert.equal(archivedMedia.status, 404);
  assert.equal(archivedMedia.data.error.code, 'visitor_media_not_found');
  assertNoStore(archivedMedia);
  assert.equal(archivedMedia.headers.get('etag'), null);
  assert.equal(archivedMedia.headers.get('vary'), null);
  const archivedCard = await f.send('/api/mobile/card', { cookie: cookieA });
  assert.deepEqual(archivedCard.data.showcase.columns.hot, { mode: 'selected', productIds: [p4.id] });
  const resavedArchived = await f.send('/api/mobile/card', { method: 'PUT', cookie: cookieA, body: {
    showcase: { version: 2, columns: {
      new: { mode: 'selected', productIds: [p1.id, p2.id] },
      hot: { mode: 'selected', productIds: [p4.id] },
    } },
  } });
  assert.equal(resavedArchived.status, 200, JSON.stringify(resavedArchived.data));
  f.raw.setProductArchived(f.a.id, p4.id, false);
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/overview`)).data.tags[1].count, 1);
  const restoredProductMedia = await f.send(`/api/visitor/cards/${cardA.slug}/media/${productMedia[3].id}`);
  assert.equal(restoredProductMedia.status, 200);
  assertNegotiatedMedia(restoredProductMedia);

  // Deleted rows keep their selected IDs for compatibility and are still accepted by existence proof.
  const withPendingDelete = await f.send('/api/mobile/card', { method: 'PUT', cookie: cookieA, body: {
    showcase: { version: 2, columns: {
      new: { mode: 'selected', productIds: [p1.id, p2.id, pDeleted.id] },
      hot: { mode: 'selected', productIds: [p4.id] },
    } },
  } });
  assert.equal(withPendingDelete.status, 200, JSON.stringify(withPendingDelete.data));
  assert.equal(withPendingDelete.data.tags[0].count, 3);
  f.raw.deleteProduct(f.a.id, pDeleted.id);
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/overview`)).data.tags[0].count, 2);
  const afterDeleteSave = await f.send('/api/mobile/card', { method: 'PUT', cookie: cookieA, body: {
    showcase: { version: 2, columns: {
      new: { mode: 'selected', productIds: [p1.id, p2.id, pDeleted.id] },
      hot: { mode: 'selected', productIds: [p4.id] },
    } },
  } });
  assert.equal(afterDeleteSave.status, 200, JSON.stringify(afterDeleteSave.data));
  assert.deepEqual(afterDeleteSave.data.showcase.columns.new.productIds, [p1.id, p2.id, pDeleted.id]);

  // Realtime profile rename and mode all: every on-shelf, non-deleted product is visible in both columns.
  const p5 = f.raw.saveProduct(f.a.id, null, { name: '新增款', sku: 'S7', description: '实时', tagIds: [tagA], mediaIds: [productMedia[2].id] });
  const allSave = await f.send('/api/mobile/card', { method: 'PUT', cookie: cookieA, body: { showcase: allShowcase } });
  assert.equal(allSave.status, 200, JSON.stringify(allSave.data));
  assert.deepEqual(allSave.data.showcase, allShowcase);
  assert.deepEqual(allSave.data.tags, [
    { id: 'new', name: '新款', count: 6 }, { id: 'hot', name: '热销', count: 6 },
  ]);
  f.raw.saveProfile(f.a.id, {
    name: '合成品牌A-改', description: '品牌简介',
    intro: { enabled: true, mediaIds: [homeMedia.id] },
  });
  const renamedBrand = await f.send(`/api/visitor/cards/${cardA.slug}/overview`);
  assert.equal(renamedBrand.data.merchantName, '合成品牌A-改');
  assert.ok(renamedBrand.data.dataVersion > overview.data.dataVersion);
  const unselectedUnderAll = await f.send(`/api/visitor/cards/${cardA.slug}/media/${unselectedMedia.id}`);
  assert.equal(unselectedUnderAll.status, 200);
  assertNegotiatedMedia(unselectedUnderAll);
  assert.deepEqual((await f.send(`/api/visitor/cards/${cardA.slug}/products?tagId=hot&limit=100`)).data.items.map(item => item.id).sort(),
    [p1.id, p2.id, hidden.id, p4.id, pUnselected.id, p5.id].sort());

  const selectedShowcase = { version: 2, columns: {
    new: { mode: 'selected', productIds: [p1.id, hidden.id, p2.id] },
    hot: { mode: 'selected', productIds: [p4.id] },
  } };
  const reselected = await f.send('/api/mobile/card', { method: 'PUT', cookie: cookieA, body: { showcase: selectedShowcase } });
  assert.equal(reselected.status, 200, JSON.stringify(reselected.data));
  assert.deepEqual(reselected.data.tags, [
    { id: 'new', name: '新款', count: 3 }, { id: 'hot', name: '热销', count: 1 },
  ]);

  // Media: selected products (including one hidden by an old v1 tab) are public; unselected media stays opaque 404.
  const hiddenMediaResponse = await f.send(`/api/visitor/cards/${cardA.slug}/media/${hiddenMedia.id}`);
  assert.equal(hiddenMediaResponse.status, 200);
  assertNegotiatedMedia(hiddenMediaResponse);
  assert.deepEqual(hiddenMediaResponse.bytes, PNG);
  const mediaPath = `/api/visitor/cards/${cardA.slug}/media/${productMedia[0].id}`;
  const media = await f.send(mediaPath);
  assert.equal(media.status, 200);
  assertNegotiatedMedia(media);
  assert.equal(media.headers.get('content-type'), 'image/png');
  assert.equal(media.headers.get('content-length'), String(PNG.length));
  assert.deepEqual(media.bytes, PNG);
  const mediaHead = await f.send(mediaPath, { method: 'HEAD' });
  assert.equal(mediaHead.status, 200);
  assert.equal(mediaHead.bytes.length, 0);
  assert.equal(mediaHead.headers.get('content-length'), String(PNG.length));
  assertNegotiatedMedia(mediaHead);
  for (const method of ['GET', 'HEAD']) {
    for (const validator of [PNG_ETAG, `W/${PNG_ETAG}`, `"other", ${PNG_ETAG}`, '*']) {
      const cached = await f.send(mediaPath, { method, headers: { 'If-None-Match': validator } });
      assert.equal(cached.status, 304, `${method} ${validator}`);
      assert.equal(cached.bytes.length, 0);
      assert.equal(cached.headers.get('etag'), PNG_ETAG);
      assert.equal(cached.headers.get('cache-control'), 'private, max-age=300');
      assert.equal(cached.headers.get('vary'), 'X-Visitor-Unlock');
      assert.equal(cached.headers.get('content-length'), null);
    }
  }
  const matchedRange = await f.send(mediaPath, { headers: { Range: 'bytes=0-3', 'If-None-Match': PNG_ETAG } });
  assert.equal(matchedRange.status, 304);
  assert.equal(matchedRange.bytes.length, 0);
  assert.equal(matchedRange.headers.get('content-range'), null);
  assert.equal(matchedRange.headers.get('etag'), PNG_ETAG);
  const wrongValidator = await f.send(mediaPath, { headers: { 'If-None-Match': '"wrong"', Range: 'bytes=0-3' } });
  assert.equal(wrongValidator.status, 206);
  assert.equal(wrongValidator.headers.get('content-range'), `bytes 0-3/${PNG.length}`);
  assert.equal(wrongValidator.headers.get('etag'), PNG_ETAG);
  assert.deepEqual(wrongValidator.bytes, PNG.subarray(0, 4));
  const range = await f.send(mediaPath, { headers: { Range: 'bytes=0-3' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), `bytes 0-3/${PNG.length}`);
  assertNegotiatedMedia(range);
  assert.deepEqual(range.bytes, PNG.subarray(0, 4));
  const badRange = await f.send(mediaPath, { headers: { Range: `bytes=${PNG.length}-` } });
  assert.equal(badRange.status, 416);
  assert.equal(badRange.headers.get('content-range'), `bytes */${PNG.length}`);
  assertNoStore(badRange);
  assert.equal(badRange.headers.get('etag'), null);
  assert.equal(badRange.headers.get('vary'), null);
  const homeResponse = await f.send(`/api/visitor/cards/${cardA.slug}/media/${homeMedia.id}`);
  assert.equal(homeResponse.status, 200);
  assertNegotiatedMedia(homeResponse);
  assert.deepEqual(homeResponse.bytes, PNG);
  for (const id of [unselectedMedia.id, otherMedia.id, 'missing-media']) {
    const missing = await f.send(`/api/visitor/cards/${cardA.slug}/media/${id}`, { headers: { 'If-None-Match': PNG_ETAG } });
    assert.equal(missing.status, 404, id);
    assert.equal(missing.data.error.code, 'visitor_media_not_found');
    assertNoStore(missing);
    assert.equal(missing.headers.get('etag'), null);
    assert.equal(missing.headers.get('vary'), null);
  }
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/media/${productMedia[0].id}`, { method: 'POST' })).status, 405);

  // Contact is locked by default; the QR media stays private until unlocking.
  const locked = await f.send(`/api/visitor/cards/${cardA.slug}/contact`);
  assert.equal(locked.status, 200);
  assert.equal(locked.data.locked, true);
  assert.equal(locked.data.questionnaire.enabled, true);
  const lockedQr = await f.send(`/api/visitor/cards/${cardA.slug}/media/${qrMedia.id}`, { headers: { 'If-None-Match': PNG_ETAG } });
  assert.equal(lockedQr.status, 404);
  assertNoStore(lockedQr);
  assert.equal(lockedQr.headers.get('etag'), null);

  // Disable access instantly hides the card and all visitor APIs, then restore.
  const paused = await f.send('/api/mobile/card', { method: 'PUT', cookie: cookieA, body: { accessEnabled: false } });
  assert.equal(paused.status, 200);
  assert.equal(paused.data.accessEnabled, false);
  assert.deepEqual(paused.data.showcase, selectedShowcase);
  for (const path of [`/c/${cardA.slug}`, `/api/visitor/cards/${cardA.slug}/overview`,
    `/api/visitor/cards/${cardA.slug}/products`, `/api/visitor/cards/${cardA.slug}/contact`,
    `/api/visitor/cards/${cardA.slug}/media/${productMedia[0].id}`]) {
    const response = await f.send(path);
    assert.equal(response.status, 404, path);
    assertNoStore(response);
  }
  const pausedMedia = await f.send(mediaPath, { headers: { 'If-None-Match': PNG_ETAG } });
  assert.equal(pausedMedia.status, 404);
  assertNoStore(pausedMedia);
  assert.equal(pausedMedia.headers.get('etag'), null);
  assert.equal((await f.send('/api/mobile/card', { method: 'PUT', cookie: cookieA, body: { accessEnabled: true } })).status, 200);
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/overview`)).status, 200);
  const restoredMedia = await f.send(mediaPath, { headers: { 'If-None-Match': PNG_ETAG } });
  assert.equal(restoredMedia.status, 304);
  assert.equal(restoredMedia.headers.get('etag'), PNG_ETAG);
  assert.equal(restoredMedia.headers.get('cache-control'), 'private, max-age=300');

  // Administrator renames take effect immediately only for the configured account.
  const adminLogin = await f.send('/api/admin/auth/login', { method: 'POST', body: { username: ADMIN.username, password: ADMIN.password } });
  assert.equal(adminLogin.status, 200, JSON.stringify(adminLogin.data));
  const adminCookie = adminLogin.cookie;
  const renamedColumns = await f.send(`/api/admin/merchants/${f.a.id}/visitor-showcase`, {
    method: 'PUT', cookie: adminCookie, body: {
      columns: [{ id: 'new', name: ' 新品 ' }, { id: 'hot', name: '热卖' }],
    } });
  assert.equal(renamedColumns.status, 200, JSON.stringify(renamedColumns.data));
  assert.deepEqual(renamedColumns.data, { columns: [{ id: 'new', name: '新品' }, { id: 'hot', name: '热卖' }] });
  const fetchedColumns = await f.send(`/api/admin/merchants/${f.a.id}/visitor-showcase`, { cookie: adminCookie });
  assert.equal(fetchedColumns.status, 200);
  assertNoStore(fetchedColumns);
  assert.deepEqual(fetchedColumns.data, { columns: [{ id: 'new', name: '新品' }, { id: 'hot', name: '热卖' }] });
  const renamedCard = await f.send('/api/mobile/card', { cookie: cookieA });
  assert.deepEqual(renamedCard.data.tags, [
    { id: 'new', name: '新品', count: 3 }, { id: 'hot', name: '热卖', count: 1 },
  ]);
  const renamedOverview = await f.send(`/api/visitor/cards/${cardA.slug}/overview`);
  assert.deepEqual(renamedOverview.data.tags, [
    { id: 'new', name: '新品', count: 3 }, { id: 'hot', name: '热卖', count: 1 },
  ]);
  const renamedProducts = await f.send(`/api/visitor/cards/${cardA.slug}/products`);
  assert.equal(renamedProducts.status, 200);
  assert.deepEqual(renamedProducts.data.tags.map(tag => [tag.id, tag.name]), [['new', '新品'], ['hot', '热卖']]);
  const untouchedCardB = await f.send('/api/mobile/card', { cookie: cookieB });
  assert.deepEqual(untouchedCardB.data.tags, [
    { id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 1 },
  ]);
  const untouchedOverviewB = await f.send(`/api/visitor/cards/${cardB.slug}/overview`);
  assert.deepEqual(untouchedOverviewB.data.tags, [
    { id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 1 },
  ]);
  const untouchedProductsB = await f.send(`/api/visitor/cards/${cardB.slug}/products`);
  assert.equal(untouchedProductsB.status, 200);
  assert.deepEqual(untouchedProductsB.data.tags.map(tag => [tag.id, tag.name]), [['new', '新款'], ['hot', '热销']]);
  const legacyShowcaseGet = await f.send('/api/admin/visitor-showcase', { cookie: adminCookie });
  assert.equal(legacyShowcaseGet.status, 404);
  assert.equal(legacyShowcaseGet.data.error.code, 'route_not_found');
  assertNoStore(legacyShowcaseGet);
  const legacyShowcasePut = await f.send('/api/admin/visitor-showcase', {
    method: 'PUT', cookie: adminCookie, body: { columns: [{ id: 'new', name: '旧接口' }, { id: 'hot', name: '旧接口二' }] },
  });
  assert.equal(legacyShowcasePut.status, 404);
  assert.equal(legacyShowcasePut.data.error.code, 'route_not_found');
  assert.deepEqual((await f.send('/api/mobile/card', { cookie: cookieA })).data.tags, renamedCard.data.tags);

  // Disabled merchant and expired account share the same opaque 404.
  const disabledSlug = (await f.send('/api/mobile/card', { cookie: cookieB })).data.slug;
  f.raw.setMerchantEnabled(f.b.id, false);
  const disabled = await f.send(`/api/visitor/cards/${disabledSlug}/overview`);
  assert.equal(disabled.status, 404);
  assert.equal(disabled.data.error.code, 'visitor_card_not_found');
  f.raw.setMerchantEnabled(f.b.id, true);
  assert.equal((await f.send(`/api/visitor/cards/${disabledSlug}/overview`)).status, 200);
  f.raw.updateMerchantConfig(f.b.id, { expireAt: new Date(f.clock - 1000).toISOString() });
  const expired = await f.send(`/api/visitor/cards/${disabledSlug}/overview`);
  assert.equal(expired.status, 404);
  assert.equal(expired.data.error.code, 'visitor_card_not_found');
  assertNoStore(expired);
  assert.equal((await f.send(`/api/visitor/cards/${cardB.slug}/overview`)).status, 404);

  // Unknown visitor route and method handling stay JSON no-store.
  const unknown = await f.send('/api/visitor/unknown');
  assert.equal(unknown.status, 404);
  assertNoStore(unknown);
  assert.equal(f.outbound.length, 0);
});

test('legacy v1 showcase values map on read without rewriting storage and save back canonical v2', async t => {
  const f = await fixture(t);
  const cookieA = await f.login('13800000001');
  const cardA = await createCard(f, f.a, cookieA);
  const tagA = cardA.tags.Alpha.id;
  const media = Array.from({ length: 5 }, () => f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: PNG }));
  const p1 = f.raw.saveProduct(f.a.id, null, { name: '旧款一', sku: 'S1', description: '', tagIds: [tagA], mediaIds: [media[0].id] });
  const p2 = f.raw.saveProduct(f.a.id, null, { name: '旧款二', sku: 'S2', description: '', tagIds: [tagA], mediaIds: [media[1].id] });
  const p3 = f.raw.saveProduct(f.a.id, null, { name: '无旧标签', sku: 'S3', description: '', tagIds: [], mediaIds: [media[2].id] });
  const p4 = f.raw.saveProduct(f.a.id, null, { name: '旧款四', sku: 'S4', description: '', tagIds: [tagA], mediaIds: [media[3].id] });
  const archived = f.raw.saveProduct(f.a.id, null, { name: '旧归档', sku: 'S5', description: '', tagIds: [tagA], mediaIds: [media[4].id] });
  f.raw.setProductArchived(f.a.id, archived.id, true);
  const storedShowcase = () => rows(f.filename, 'SELECT showcase FROM visitor_card_settings WHERE merchant_id = ?', f.a.id)[0].showcase;
  const allShowcase = { version: 2, columns: {
    new: { mode: 'all', productIds: [] }, hot: { mode: 'all', productIds: [] } } };

  // Malformed legacy input falls back to defaults without throwing or rewriting the row.
  setStoredShowcase(f.filename, f.a.id, { unexpected: true });
  let card = await f.send('/api/mobile/card', { cookie: cookieA });
  assert.equal(card.status, 200, JSON.stringify(card.data));
  assert.deepEqual(card.data.showcase, allShowcase);
  assert.deepEqual(card.data.tags, [
    { id: 'new', name: '新款', count: 4 }, { id: 'hot', name: '热销', count: 4 },
  ]);
  assert.equal(storedShowcase(), '{"unexpected":true}');

  // Legacy mode=all ignores old hidden overrides and maps to two all columns.
  const legacyAll = { mode: 'all', tabs: [{ tagId: tagA, hiddenProductIds: [p1.id] }] };
  setStoredShowcase(f.filename, f.a.id, legacyAll);
  card = await f.send('/api/mobile/card', { cookie: cookieA });
  assert.deepEqual(card.data.showcase, allShowcase);
  assert.deepEqual(card.data.tags, [
    { id: 'new', name: '新款', count: 4 }, { id: 'hot', name: '热销', count: 4 },
  ]);
  assert.equal(storedShowcase(), JSON.stringify(legacyAll));

  // Legacy mode=selected maps the visible union into column new in display order, leaves hot empty.
  const legacySelected = { mode: 'selected', tabs: [
    { tagId: tagA, hiddenProductIds: [p1.id, p1.id] },
    { tagId: tagA, hiddenProductIds: [] },
    { tagId: 'missing-tag', hiddenProductIds: [] },
  ] };
  setStoredShowcase(f.filename, f.a.id, legacySelected);
  const visibleItems = await f.send(`/api/visitor/cards/${cardA.slug}/products?tagId=new&limit=100`);
  assert.equal(visibleItems.status, 200, JSON.stringify(visibleItems.data));
  const visibleOrder = visibleItems.data.items.map(item => item.id);
  assert.equal(visibleOrder.length, 2);
  assert.ok(visibleOrder.includes(p2.id) && visibleOrder.includes(p4.id));
  assert.equal(visibleOrder.includes(p3.id), false);
  const expectedSelected = { version: 2, columns: {
    new: { mode: 'selected', productIds: visibleOrder },
    hot: { mode: 'selected', productIds: [] },
  } };
  card = await f.send('/api/mobile/card', { cookie: cookieA });
  assert.deepEqual(card.data.showcase, expectedSelected);
  assert.deepEqual(card.data.tags, [
    { id: 'new', name: '新款', count: 2 }, { id: 'hot', name: '热销', count: 0 },
  ]);
  assert.equal(storedShowcase(), JSON.stringify(legacySelected));
  const overview = await f.send(`/api/visitor/cards/${cardA.slug}/overview`);
  assert.deepEqual(overview.data.tags, [
    { id: 'new', name: '新款', count: 2 }, { id: 'hot', name: '热销', count: 0 },
  ]);
  const hotEmpty = await f.send(`/api/visitor/cards/${cardA.slug}/products?tagId=hot`);
  assert.equal(hotEmpty.status, 200);
  assert.equal(hotEmpty.data.tagId, 'hot');
  assert.deepEqual(hotEmpty.data.items, []);
  assert.equal(hotEmpty.data.total, 0);
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/products?tagId=${tagA}`)).status, 400);
  const hiddenByTab = await f.send(`/api/visitor/cards/${cardA.slug}/media/${media[0].id}`, { headers: { 'If-None-Match': PNG_ETAG } });
  assert.equal(hiddenByTab.status, 404);
  assert.equal(hiddenByTab.headers.get('etag'), null);
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/media/${media[2].id}`)).status, 404);
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/media/${media[4].id}`)).status, 404);
  const visibleLegacyMedia = await f.send(`/api/visitor/cards/${cardA.slug}/media/${media[1].id}`);
  assert.equal(visibleLegacyMedia.status, 200);
  assertNegotiatedMedia(visibleLegacyMedia);

  // Saving an unrelated field writes back the mapped canonical v2 showcase.
  const savedBack = await f.send('/api/mobile/card', { method: 'PUT', cookie: cookieA, body: { posterStyle: 'gallery' } });
  assert.equal(savedBack.status, 200, JSON.stringify(savedBack.data));
  assert.deepEqual(savedBack.data.showcase, expectedSelected);
  assert.equal(savedBack.data.posterStyle, 'gallery');
  assert.deepEqual(JSON.parse(storedShowcase()), expectedSelected);

  // Legacy selected with no known tags maps to empty selected columns without fabricating hot products.
  setStoredShowcase(f.filename, f.a.id, { mode: 'selected', tabs: [{ tagId: 'missing-tag', hiddenProductIds: [] }] });
  const emptySelected = { version: 2, columns: {
    new: { mode: 'selected', productIds: [] }, hot: { mode: 'selected', productIds: [] },
  } };
  card = await f.send('/api/mobile/card', { cookie: cookieA });
  assert.deepEqual(card.data.showcase, emptySelected);
  assert.deepEqual(card.data.tags, [
    { id: 'new', name: '新款', count: 0 }, { id: 'hot', name: '热销', count: 0 },
  ]);
  const emptyProducts = await f.send(`/api/visitor/cards/${cardA.slug}/products`);
  assert.equal(emptyProducts.status, 200);
  assert.equal(emptyProducts.data.tagId, 'new');
  assert.deepEqual(emptyProducts.data.items, []);
  assert.equal(emptyProducts.data.total, 0);
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/media/${media[1].id}`)).status, 404);

  // Stored v2 with duplicate IDs is canonicalized on read; legacy bad shapes fall back to defaults.
  setStoredShowcase(f.filename, f.a.id, { version: 2, columns: {
    new: { mode: 'selected', productIds: [p2.id, p2.id] }, hot: { mode: 'selected', productIds: [] } } });
  card = await f.send('/api/mobile/card', { cookie: cookieA });
  assert.deepEqual(card.data.showcase.columns.new.productIds, [p2.id]);
  setStoredShowcase(f.filename, f.a.id, { mode: 'selected', tabs: 'bad' });
  assert.deepEqual((await f.send('/api/mobile/card', { cookie: cookieA })).data.showcase, allShowcase);
});

test('visitor card PUT accepts v2 payloads up to 256 KiB and rejects larger bodies', async t => {
  const f = await fixture(t);
  const cookieA = await f.login('13800000001');
  await createCard(f, f.a, cookieA);
  const limitMedia = f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: PNG });
  const product = f.raw.saveProduct(f.a.id, null, { name: '大批量款', sku: 'S1', description: '', tagIds: [], mediaIds: [limitMedia.id] });
  // More than the old 16 KiB limit is accepted for a valid 2000-entry column.
  const many = await f.send('/api/mobile/card', { method: 'PUT', cookie: cookieA, body: {
    showcase: { version: 2, columns: {
      new: { mode: 'selected', productIds: Array.from({ length: 2000 }, () => product.id) },
      hot: { mode: 'all', productIds: [] },
    } },
  } });
  assert.equal(many.status, 200, JSON.stringify(many.data).slice(0, 200));
  assert.deepEqual(many.data.showcase.columns.new.productIds, [product.id]);
  assert.deepEqual(many.data.tags, [
    { id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 1 },
  ]);
  // Exact 256 KiB body is read and rejected as invalid input; one byte more is rejected as too large.
  const atLimit = await f.send('/api/mobile/card', { method: 'PUT', cookie: cookieA, rawBody: showcaseBodyOfSize(256 * 1024) });
  assert.equal(atLimit.status, 400);
  assert.equal(atLimit.data.error.code, 'invalid_input');
  const overLimit = await f.send('/api/mobile/card', { method: 'PUT', cookie: cookieA, rawBody: showcaseBodyOfSize(256 * 1024 + 1) });
  assert.equal(overLimit.status, 413);
  assert.equal(overLimit.data.error.code, 'body_too_large');
  assert.equal((await f.send('/api/mobile/card', { cookie: cookieA })).data.showcase.columns.new.productIds.length, 1);
});

test('SQLite visitor questionnaire unlock, tokens, WeCom notifications and worker delivery use fake fetch only', async t => {
  const f = await fixture(t);
  const cookieA = await f.login('13800000001');
  const cookieB = await f.login('13900000002');
  const cardA = await createCard(f, f.a, cookieA);
  const cardB = await createCard(f, f.b, cookieB);
  const tagA = cardA.tags.Alpha.id;
  const qrMedia = f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: PNG });
  const productMedia = f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: PNG });
  const product = f.raw.saveProduct(f.a.id, null, { name: '解锁款', sku: 'S1', description: '', tagIds: [tagA], mediaIds: [productMedia.id] });
  const otherProductMedia = f.raw.uploadMedia(f.b.id, { kind: 'image', bytes: PNG });
  const otherProduct = f.raw.saveProduct(f.b.id, null, { name: '别家款', sku: 'B1', description: '', tagIds: [], mediaIds: [otherProductMedia.id] });
  f.raw.saveProfile(f.a.id, { name: '合成品牌A', description: '', intro: { enabled: true, mediaIds: [] } });
  f.raw.saveContact(f.a.id, { schemaVersion: 2, name: '联系人甲', phone: '13800000000', address: '合成地址',
    wechatId: 'wx-synthetic-a', qrMediaId: qrMedia.id });

  // Questionnaire validation through the mobile API.
  const invalidQuestionnaires = [
    { enabled: true, fields: Array.from({ length: 7 }, (_, index) => ({ id: `f${index}`, label: `字段${index}`, required: false })) },
    { enabled: true, fields: [{ id: 'dup', label: '一', required: true }, { id: 'dup', label: '二', required: false }] },
    { enabled: true, fields: [{ id: 'a', label: 'Same', required: true }, { id: 'b', label: 'same', required: false }] },
    { enabled: true, fields: [{ id: 'a', label: '   ', required: true }] },
    { enabled: true, fields: [{ id: 'a', label: 'x'.repeat(41), required: true }] },
    { enabled: true, fields: [{ id: 'bad id', label: '标签', required: true }] },
    { enabled: true, fields: [{ id: 'a', label: '标签', required: 'yes' }] },
    { enabled: true, fields: [], extra: true },
    { enabled: 'yes', fields: [] },
  ];
  for (const body of invalidQuestionnaires) {
    const response = await f.send('/api/mobile/card/questionnaire', { method: 'PUT', cookie: cookieA, body });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(response.data.error.code, 'visitor_questionnaire_invalid');
  }
  const customFields = [
    { id: 'name', label: '您的称呼', required: true },
    { id: 'wechat', label: '微信号', required: false },
    { id: 'channel', label: '采购渠道', required: true },
    { id: 'company', label: '公司名称', required: false },
  ];
  const savedQuestionnaire = await f.send('/api/mobile/card/questionnaire', { method: 'PUT', cookie: cookieA, body: {
    enabled: true, fields: customFields,
  } });
  assert.equal(savedQuestionnaire.status, 200, JSON.stringify(savedQuestionnaire.data));
  assert.deepEqual(savedQuestionnaire.data.questionnaire, { enabled: true, fields: customFields });
  const lockedContact = await f.send(`/api/visitor/cards/${cardA.slug}/contact`);
  assert.deepEqual(lockedContact.data, { locked: true, questionnaire: { enabled: true, fields: customFields } });

  const submitPath = `/api/visitor/cards/${cardA.slug}/contact-unlock`;
  const missingBody = await f.send(submitPath, { method: 'POST' });
  assert.equal(missingBody.status, 415);
  assert.equal(missingBody.data.error.code, 'json_required');
  const invalidAnswers = [
    { answers: [] },
    { answers: { name: '王五', channel: '展会', unknown: 'x' } },
    { answers: { name: '王五', channel: '' } },
    { answers: { name: '', channel: '展会' } },
    { answers: { name: '   ', channel: '展会' } },
    { answers: { name: 5, channel: '展会' } },
    { answers: { name: 'x'.repeat(301), channel: '展会' } },
    { answers: { name: '王五', channel: '展会' }, extra: true },
  ];
  for (const body of invalidAnswers) {
    const response = await f.send(submitPath, { method: 'POST', cookie: undefined, body });
    assert.equal(response.status, 400, JSON.stringify(body));
    const extraKey = Object.keys(body).some(key => key !== 'answers');
    assert.equal(response.data.error.code, extraKey ? 'invalid_input' : 'visitor_questionnaire_invalid');
    assertNoStore(response);
  }
  assert.equal(count(f.filename, 'visitor_h5_leads'), 0);
  assert.equal(count(f.filename, 'notification_outbox'), 0);

  // No notification configuration: submit stores lead + unlock but never enqueues.
  const submitted = await f.send(submitPath, { method: 'POST', body: { answers: {
    name: ' 王五 ', wechat: ' wx-syn ', channel: ' 展会 ', company: ' 合成公司 ',
  } } });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.data));
  assertNoStore(submitted);
  assert.equal(submitted.data.unlocked, true);
  assert.match(submitted.data.token, VISITOR_TOKEN_PATTERN);
  assert.equal(submitted.data.expiresAt, new Date(f.clock + VISITOR_UNLOCK_LIFETIME_MS).toISOString());
  assert.deepEqual(submitted.data.contact, { name: '联系人甲', phone: '13800000000', address: '合成地址',
    wechatId: 'wx-synthetic-a', qrMediaId: qrMedia.id });
  assert.equal(count(f.filename, 'visitor_h5_leads'), 1);
  assert.equal(count(f.filename, 'visitor_h5_unlocks'), 1);
  assert.equal(count(f.filename, 'notification_outbox'), 0);
  const leadRow = rows(f.filename, 'SELECT * FROM visitor_h5_leads')[0];
  assert.deepEqual(JSON.parse(leadRow.answers), { name: '王五', wechat: 'wx-syn', channel: '展会', company: '合成公司' });
  const token = submitted.data.token;
  const qrPath = `/api/visitor/cards/${cardA.slug}/media/${qrMedia.id}`;
  const productPath = `/api/visitor/cards/${cardA.slug}/media/${productMedia.id}`;
  assert.equal(rows(f.filename, 'SELECT token_digest FROM visitor_h5_unlocks')[0].token_digest.length, 64);
  assert.ok(!rows(f.filename, 'SELECT token_digest FROM visitor_h5_unlocks')[0].token_digest.includes(token));

  // Valid token unlocks contact and QR media; malformed, wrong and cross-slug tokens stay locked.
  const unlockedContact = await f.send(`/api/visitor/cards/${cardA.slug}/contact`, { headers: { 'X-Visitor-Unlock': token } });
  assert.deepEqual(unlockedContact.data, { locked: false, contact: submitted.data.contact });
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/contact`, { headers: { 'X-Visitor-Unlock': 'A'.repeat(43) } })).data.locked, true);
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/contact`, { headers: { 'X-Visitor-Unlock': 'not-a-token' } })).data.locked, true);
  assert.equal((await f.send(`/api/visitor/cards/${cardB.slug}/contact`, { headers: { 'X-Visitor-Unlock': token } })).data.locked, true);
  const malformedUnlock = await f.send(productPath, { headers: { 'X-Visitor-Unlock': 'bad' } });
  assert.equal(malformedUnlock.status, 200);
  assertNegotiatedMedia(malformedUnlock);
  const wrongUnlockQr = await f.send(qrPath, { headers: { 'If-None-Match': '*' }, 'X-Visitor-Unlock': 'A'.repeat(43) });
  assert.equal(wrongUnlockQr.status, 404);
  assertNoStore(wrongUnlockQr);
  assert.equal(wrongUnlockQr.headers.get('etag'), null);
  const malformedUnlockQr = await f.send(qrPath, { headers: { 'X-Visitor-Unlock': 'bad' } });
  assert.equal(malformedUnlockQr.status, 404);
  assertNoStore(malformedUnlockQr);
  const qrUnlocked = await f.send(qrPath, { headers: { 'X-Visitor-Unlock': token } });
  assert.equal(qrUnlocked.status, 200);
  assert.deepEqual(qrUnlocked.bytes, PNG);
  assertNoStore(qrUnlocked);
  assert.equal(qrUnlocked.headers.get('etag'), null);
  assert.equal(qrUnlocked.headers.get('vary'), null);
  const qrUnlockedAgain = await f.send(qrPath, { headers: { 'X-Visitor-Unlock': token, 'If-None-Match': '*' } });
  assert.equal(qrUnlockedAgain.status, 200);
  assert.deepEqual(qrUnlockedAgain.bytes, PNG);
  assertNoStore(qrUnlockedAgain);
  assert.equal(qrUnlockedAgain.headers.get('etag'), null);
  const productWithUnlock = await f.send(productPath, { headers: { 'X-Visitor-Unlock': token, 'If-None-Match': '*' } });
  assert.equal(productWithUnlock.status, 200);
  assert.deepEqual(productWithUnlock.bytes, PNG);
  assertNoStore(productWithUnlock);
  assert.equal(productWithUnlock.headers.get('etag'), null);
  assert.equal(productWithUnlock.headers.get('vary'), null);

  // Token expiry is realtime (7 days) for both contact and QR media.
  f.advance(VISITOR_UNLOCK_LIFETIME_MS + 1);
  assert.equal((await f.send(`/api/visitor/cards/${cardA.slug}/contact`, { headers: { 'X-Visitor-Unlock': token } })).data.locked, true);
  const expiredQr = await f.send(qrPath, { headers: { 'X-Visitor-Unlock': token, 'If-None-Match': '*' } });
  assert.equal(expiredQr.status, 404);
  assertNoStore(expiredQr);
  assert.equal(expiredQr.headers.get('etag'), null);

  // Mobile notification settings enforce WeCom mode and bind/test through the fake transport.
  const simulated = await f.send('/api/mobile/notifications', { method: 'PUT', cookie: cookieA, body: {
    mode: 'simulated', enabled: true, groupName: '模拟群',
  } });
  assert.equal(simulated.status, 400);
  assert.equal(simulated.data.error.code, 'invalid_notification_settings');
  const initialSettings = await f.send('/api/mobile/notifications', { cookie: cookieA });
  assert.equal(initialSettings.status, 200);
  assert.equal(initialSettings.data.status, 'unconfigured');
  assert.equal(initialSettings.data.canBindWeCom, true);
  const webhookKey = 'synthetic-not-a-real-key-1234567890';
  const webhookUrl = `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${webhookKey}`;
  const enabledOnBind = await f.send('/api/mobile/notifications', { method: 'PUT', cookie: cookieA, body: {
    mode: 'wecom', enabled: true, groupName: '合成通知群', webhookUrl, revision: null,
  } });
  assert.equal(enabledOnBind.status, 400);
  const bound = await f.send('/api/mobile/notifications', { method: 'PUT', cookie: cookieA, body: {
    mode: 'wecom', enabled: false, groupName: '合成通知群', webhookUrl, revision: null,
  } });
  assert.equal(bound.status, 200, JSON.stringify(bound.data));
  assert.equal(bound.data.mode, 'wecom');
  assert.equal(bound.data.status, 'unverified');
  assert.ok(bound.data.revision);
  assert.doesNotMatch(JSON.stringify(bound.data), /webhook|secret|合成通知群.*qyapi/i);
  const testResult = await f.send('/api/mobile/notifications/test', { method: 'POST', cookie: cookieA, body: {
    revision: bound.data.revision,
  } });
  assert.equal(testResult.status, 200, JSON.stringify(testResult.data));
  assert.equal(testResult.data.status, 'verified');
  assert.equal(testResult.data.lastTestResult, 'succeeded');
  assert.equal(f.outbound.length, 1);
  assert.equal(f.outbound[0].url, webhookUrl);
  assert.equal(f.outbound[0].method, 'POST');
  assert.equal(f.outbound[0].body.msgtype, 'text');
  assert.match(f.outbound[0].body.text.content, /名片工具 · 群通知测试/);
  assert.match(f.outbound[0].body.text.content, /通道已连通/);
  assert.ok(!f.outbound[0].body.text.content.includes('小程序'));
  const enabled = await f.send('/api/mobile/notifications', { method: 'PUT', cookie: cookieA, body: {
    mode: 'wecom', enabled: true, groupName: '合成通知群', revision: testResult.data.revision,
  } });
  assert.equal(enabled.status, 200, JSON.stringify(enabled.data));
  assert.equal(enabled.data.enabled, true);
  assert.equal(enabled.data.status, 'verified');
  assert.notEqual(enabled.data.revision, bound.data.revision);

  // Submitting after enabling enqueues one lead notification; the worker delivers it once.
  const badFavorites = await f.send(submitPath, { method: 'POST', body: {
    answers: { name: '赵六', wechat: 'wx-six', channel: '门店', company: '合成公司六' }, favoriteProductIds: 'not-an-array',
  } });
  assert.equal(badFavorites.status, 400);
  assert.equal(badFavorites.data.error.code, 'invalid_input');
  const notified = await f.send(submitPath, { method: 'POST', body: {
    answers: { name: '赵六', wechat: 'wx-six', channel: '门店', company: '合成公司六' },
    favoriteProductIds: [otherProduct.id, product.id, 'missing-product', 'bad id', product.id],
  } });
  assert.equal(notified.status, 200, JSON.stringify(notified.data));
  const outbox = rows(f.filename, 'SELECT * FROM notification_outbox WHERE kind = \'lead\'');
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].visitor_lead_id, rows(f.filename, 'SELECT id FROM visitor_h5_leads ORDER BY submitted_at DESC, id DESC LIMIT 1')[0].id);
  assert.equal(Object.hasOwn(outbox[0], 'lead_id'), false);
  assert.equal(outbox[0].state, 'pending');
  await f.raw.drainNotifications();
  await f.raw.drainNotifications();
  const leadDeliveries = f.outbound.filter(item => item.body.text.content.includes('赵六'));
  assert.equal(leadDeliveries.length, 1);
  assert.equal(leadDeliveries[0].url, webhookUrl);
  const message = leadDeliveries[0].body.text.content;
  assert.match(message, /合成品牌A/);
  assert.match(message, new RegExp(cardA.slug.slice(-10)));
  assert.match(message, /公司名称：合成公司六/);
  assert.match(message, /采购渠道：门店/);
  assert.match(message, /您的称呼：赵六/);
  assert.ok(!message.includes('来访目的'));
  assert.ok(!message.includes('留言内容'));
  assert.ok(!message.includes('补充信息'));
  assert.ok(!message.includes('未填写'));
  assert.match(message, /意向款式：解锁款（S1）$/);
  assert.ok(!message.includes('别家款'));
  assert.ok(!message.includes('missing-product'));
  assert.equal(rows(f.filename, 'SELECT state FROM notification_outbox WHERE kind = \'lead\'')[0].state, 'delivered');
  assert.equal(f.outbound.every(item => item.url.startsWith('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=')), true);

  // Disabling the questionnaire unlocks contact and QR without writing leads, outbox or network.
  const leadsBefore = count(f.filename, 'visitor_h5_leads');
  const outboxBefore = count(f.filename, 'notification_outbox');
  const outboundBefore = f.outbound.length;
  const disabledQuestionnaire = await f.send('/api/mobile/card/questionnaire', { method: 'PUT', cookie: cookieA, body: {
    enabled: false, fields: customFields,
  } });
  assert.equal(disabledQuestionnaire.status, 200);
  const openContact = await f.send(`/api/visitor/cards/${cardA.slug}/contact`);
  assert.deepEqual(openContact.data, { locked: false, contact: notified.data.contact });
  const openQr = await f.send(qrPath);
  assert.equal(openQr.status, 200);
  assertNegotiatedMedia(openQr);
  assert.deepEqual(openQr.bytes, PNG);
  const openQrCached = await f.send(qrPath, { headers: { 'If-None-Match': PNG_ETAG } });
  assert.equal(openQrCached.status, 304);
  assert.equal(openQrCached.bytes.length, 0);
  assert.equal(openQrCached.headers.get('etag'), PNG_ETAG);
  const openSubmit = await f.send(submitPath, { method: 'POST', body: { answers: {} } });
  assert.equal(openSubmit.status, 200, JSON.stringify(openSubmit.data));
  assert.deepEqual(openSubmit.data, { unlocked: true, token: null, expiresAt: null, contact: notified.data.contact });
  assert.equal(count(f.filename, 'visitor_h5_leads'), leadsBefore);
  assert.equal(count(f.filename, 'notification_outbox'), outboxBefore);
  assert.equal(f.outbound.length, outboundBefore);
  assert.equal(rows(f.filename, "SELECT count(*) AS n FROM notification_outbox WHERE kind = 'lead' AND visitor_lead_id IS NULL")[0].n, 0);
  assert.equal(product.id.length > 0, true);
});

test('visitor H5 rejects oversized bodies, enforces IP rate limits and keeps every response no-store', async t => {
  const f = await fixture(t);
  const cookieA = await f.login('13800000001');
  const card = await createCard(f, f.a, cookieA);
  const submitPath = `/api/visitor/cards/${card.slug}/contact-unlock`;
  const oversized = await f.send(submitPath, { method: 'POST', rawBody: JSON.stringify({ answers: { name: 'x'.repeat(9000) } }) });
  assert.equal(oversized.status, 413);
  assertNoStore(oversized);

  const overviewPath = `/api/visitor/cards/${card.slug}/overview`;
  for (let index = 0; index < 120; index++) {
    const response = await f.send(overviewPath);
    assert.equal(response.status, 200, `request ${index + 1}`);
    assertNoStore(response);
  }
  const limited = await f.send(overviewPath);
  assert.equal(limited.status, 429);
  assert.equal(limited.data.error.code, 'visitor_rate_limited');
  assert.equal(limited.headers.get('retry-after'), '60');
  assertNoStore(limited);

  // The oversized attempt above already consumed one unlock slot in this IP+slug window.
  for (let index = 0; index < 9; index++) {
    const response = await f.send(submitPath, { method: 'POST', body: { answers: {} } });
    assert.equal(response.status, 400, `unlock attempt ${index + 1}`);
    assertNoStore(response);
  }
  const unlockLimited = await f.send(submitPath, { method: 'POST', body: { answers: {} } });
  assert.equal(unlockLimited.status, 429);
  assert.equal(unlockLimited.data.error.code, 'visitor_rate_limited');
  assert.equal(unlockLimited.headers.get('retry-after'), '60');
  assertNoStore(unlockLimited);

  // A different route bucket is unaffected by the overview limit.
  const products = await f.send(`/api/visitor/cards/${card.slug}/products`);
  assert.equal(products.status, 200);
  assertNoStore(products);
});

test('visitor media Referer guard allows empty/same-origin referers and blocks external hotlinks', async t => {
  const f = await fixture(t);
  const cookie = await f.login('13800000001');
  const card = await createCard(f, f.a, cookie);
  const media = f.raw.uploadMedia(f.a.id, { kind: 'image', bytes: PNG });
  f.raw.saveProduct(f.a.id, null, { name: '防盗链款', sku: 'S1', description: '', tagIds: [], mediaIds: [media.id] });
  const mediaPath = `/api/visitor/cards/${card.slug}/media/${media.id}`;

  // Absent or empty Referer must stay allowed (WeChat in-app browser, Safari, private mode).
  for (const headers of [{}, { Referer: '' }]) {
    const allowed = await f.send(mediaPath, { headers });
    assert.equal(allowed.status, 200, JSON.stringify(headers));
    assertNegotiatedMedia(allowed);
    assert.deepEqual(allowed.bytes, PNG);
  }
  const origin = new URL(f.service.url);
  for (const referer of [`${f.service.url}/c/${card.slug}`, `https://${origin.host}/c/${card.slug}`]) {
    const allowed = await f.send(mediaPath, { headers: { Referer: referer } });
    assert.equal(allowed.status, 200, referer);
    assert.deepEqual(allowed.bytes, PNG);
  }

  for (const referer of [
    'https://evil.example/hotlink', 'http://evil.example/', `https://${origin.hostname}.evil.example/c/x`,
    'not a url', 'javascript:alert(1)', 'file:///etc/passwd',
  ]) {
    for (const method of ['GET', 'HEAD']) {
      const blocked = await f.send(mediaPath, { method, headers: { Referer: referer } });
      assert.equal(blocked.status, 403, `${method} ${referer}`);
      if (method === 'GET') assert.equal(blocked.data.error.code, 'visitor_media_referer_forbidden');
      assertNoStore(blocked);
      assert.equal(blocked.headers.get('etag'), null);
      assert.equal(blocked.bytes.length > 0 && blocked.bytes.toString('binary') === PNG.toString('binary'), false);
    }
  }

  // Non-media visitor endpoints are unaffected by an external Referer.
  const overview = await f.send(`/api/visitor/cards/${card.slug}/overview`, { headers: { Referer: 'https://evil.example/page' } });
  assert.equal(overview.status, 200);
  // Method validation still runs before the Referer guard.
  assert.equal((await f.send(mediaPath, { method: 'POST', headers: { Referer: 'https://evil.example/' } })).status, 405);
});

test('trusted proxy rate limits use the right-most X-Forwarded-For entry per visitor', async t => {
  const f = await fixture(t, { trustProxy: true });
  const cookie = await f.login('13800000001');
  const card = await createCard(f, f.a, cookie);
  const path = `/api/visitor/cards/${card.slug}/overview`;
  for (let index = 0; index < 120; index++) {
    const response = await f.send(path, { headers: { 'X-Forwarded-For': '203.0.113.200, 198.51.100.10' } });
    assert.equal(response.status, 200, `request ${index + 1}`);
  }
  // Rotating client-supplied left entries cannot reset the bucket; the gateway
  // appended peer (right-most) is the key.
  for (const spoofed of ['203.0.113.200, 198.51.100.10', '192.0.2.55, 198.51.100.10']) {
    const limited = await f.send(path, { headers: { 'X-Forwarded-For': spoofed } });
    assert.equal(limited.status, 429, spoofed);
    assert.equal(limited.data.error.code, 'visitor_rate_limited');
  }
  const otherVisitor = await f.send(path, { headers: { 'X-Forwarded-For': '198.51.100.11' } });
  assert.equal(otherVisitor.status, 200);
  // A malformed right-most entry falls back to the socket address (one bucket).
  const fallback = await f.send(path, { headers: { 'X-Forwarded-For': '198.51.100.10, garbage' } });
  assert.equal(fallback.status, 200);
});

test('admin mobile credential reset returns a one-time generated password that logs in once', async t => {
  const f = await fixture(t);
  const adminLogin = await f.send('/api/admin/auth/login', { method: 'POST', body: {
    username: ADMIN.username, password: ADMIN.password,
  } });
  assert.equal(adminLogin.status, 200, JSON.stringify(adminLogin.data));
  const adminCookie = adminLogin.cookie;
  const existing = await f.login('13800000001');
  const reset = await f.send(`/api/admin/merchants/${f.a.id}/mobile-credentials/reset`, {
    method: 'POST', cookie: adminCookie,
  });
  assert.equal(reset.status, 200, JSON.stringify(reset.data));
  assertNoStore(reset);
  assert.equal(reset.data.configured, true);
  assert.equal(reset.data.phone, '13800000001');
  assert.match(reset.data.password, /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789]{16}$/);
  const summary = await f.send(`/api/admin/merchants/${f.a.id}/mobile-credentials`, { cookie: adminCookie });
  assert.equal(summary.status, 200);
  assert.equal(JSON.stringify(summary.data).includes(reset.data.password), false);
  assert.equal((await f.send('/api/mobile/card', { cookie: existing })).status, 401);
  const oldPassword = await f.send('/api/mobile/auth/login', { method: 'POST', body: {
    phone: '13800000001', password: PASSWORD,
  } });
  assert.equal(oldPassword.status, 401);
  const newLogin = await f.send('/api/mobile/auth/login', { method: 'POST', body: {
    phone: '13800000001', password: reset.data.password,
  } });
  assert.equal(newLogin.status, 200, JSON.stringify(newLogin.data));
  assert.equal((await f.send('/api/mobile/card', { cookie: newLogin.cookie })).status, 200);

  const merchantC = f.raw.createMerchant('合成商家C');
  const noPhone = await f.send(`/api/admin/merchants/${merchantC.id}/mobile-credentials/reset`, {
    method: 'POST', cookie: adminCookie,
  });
  assert.equal(noPhone.status, 400);
  assert.equal(noPhone.data.error.code, 'mobile_phone_required');
  const withPhone = await f.send(`/api/admin/merchants/${merchantC.id}/mobile-credentials/reset`, {
    method: 'POST', cookie: adminCookie, body: { phone: '13700000003' },
  });
  assert.equal(withPhone.status, 200, JSON.stringify(withPhone.data));
  assert.equal(withPhone.data.phone, '13700000003');
  assert.match(withPhone.data.password, /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789]{16}$/);
  const newLoginC = await f.send('/api/mobile/auth/login', { method: 'POST', body: {
    phone: '13700000003', password: withPhone.data.password,
  } });
  assert.equal(newLoginC.status, 200, JSON.stringify(newLoginC.data));
  const unauthorized = await f.send(`/api/admin/merchants/${f.a.id}/mobile-credentials/reset`, { method: 'POST' });
  assert.equal(unauthorized.status, 401);
});
