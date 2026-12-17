import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { createAsyncMerchantStore } from '../../src/server/storage/contracts.mjs';
import {
  FIXTURE_ADMIN_PASSWORD, FIXTURE_ADMIN_USERNAME, adminTestOptions, fetchAsFixtureAdmin,
} from '../support/admin-fixture.mjs';

const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');
const showcasePath = merchantId => `/api/admin/merchants/${merchantId}/visitor-showcase`;
const LEGACY_SHOWCASE = '/api/admin/visitor-showcase';
const PASSWORD = 'Synthetic-showcase-2026!';
const DEFAULT_COLUMNS = [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }];

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'card-visitor-showcase-'));
  const filename = join(directory, 'test.sqlite');
  const token = 'showcase-admin-fixture-' + randomUUID();
  let raw;
  let clock = Date.parse('2026-12-17T02:00:00.000Z');
  const adminBase = adminTestOptions(token);
  const service = await startLocalMerchantServer({
    ...adminBase, adminConfiguration: { ...adminBase.adminConfiguration, sessionTtlMs: 60_000 },
    authMode: 'development', filename, port: 0, now: () => clock,
    storeFactory: async ({ filename: dbFile, options }) => {
      raw = openLocalMerchantStore(dbFile, options);
      return createAsyncMerchantStore(raw);
    },
  });
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });

  const a = raw.createMerchant('合成商家A');
  const b = raw.createMerchant('合成商家B');
  await raw.setMobileCredentials(a.id, { phone: '13800000001', password: PASSWORD });
  await raw.setMobileCredentials(b.id, { phone: '13900000002', password: PASSWORD });
  const mediaA = raw.uploadMedia(a.id, { kind: 'image', bytes: PHOTO });
  const mediaB = raw.uploadMedia(b.id, { kind: 'image', bytes: PHOTO });
  raw.saveProfile(a.id, { name: '合成品牌A', description: '品牌简介', intro: { enabled: true, mediaIds: [mediaA.id] } });
  raw.saveProfile(b.id, { name: '合成品牌B', description: '品牌简介B', intro: { enabled: true, mediaIds: [mediaB.id] } });
  raw.saveContact(a.id, { schemaVersion: 2, name: '联系人甲', phone: '13800000000', address: '合成地址',
    wechatId: 'wx-synthetic-a', qrMediaId: mediaA.id });
  const category = raw.saveTerm(a.id, 'categories', null, '合成分类');
  const product = raw.saveProduct(a.id, null, { name: '合成款式', sku: 'SNAP-1', description: '说明',
    categoryId: category.id, mediaIds: [mediaA.id], tagIds: [] });
  const categoryB = raw.saveTerm(b.id, 'categories', null, '合成分类B');
  raw.saveProduct(b.id, null, { name: '合成款式B', sku: 'SNAP-B1', description: '说明B',
    categoryId: categoryB.id, mediaIds: [mediaB.id], tagIds: [] });
  const template = raw.saveTemplate(a.id, null, { name: '旧发布名片', sections: { intro: { selected: true } },
    categories: [{ categoryId: category.id, productIds: [product.id], limit: null }] });
  const published = raw.publishCard(a.id, template.id);
  const publishedSnapshot = raw.readPublishedCard(published.card);
  const snapshotState = () => {
    const database = new DatabaseSync(filename);
    try {
      return JSON.stringify({
        publications: database.prepare('SELECT id, template_id, fingerprint, snapshot FROM card_publications ORDER BY id').all(),
        shared: database.prepare('SELECT card, template_id, revision_id, active, created_at FROM shared_cards ORDER BY card').all(),
      });
    } finally { database.close(); }
  };
  const snapshotsBefore = snapshotState();

  const mobileLogin = async phone => {
    const response = await fetch(service.url + '/api/mobile/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: service.url },
      body: JSON.stringify({ phone, password: PASSWORD }),
    });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const cookieA = await mobileLogin('13800000001');
  const cookieB = await mobileLogin('13900000002');
  const cardResponseA = await fetch(service.url + '/api/mobile/card', { headers: { Cookie: cookieA } });
  assert.equal(cardResponseA.status, 200);
  const cardA = await cardResponseA.json();
  const cardResponseB = await fetch(service.url + '/api/mobile/card', { headers: { Cookie: cookieB } });
  assert.equal(cardResponseB.status, 200);
  const cardB = await cardResponseB.json();

  const admin = (path = showcasePath(a.id), options = {}) => fetchAsFixtureAdmin(service.url + path, {
    ...options, headers: { Authorization: 'Bearer ' + token, ...options.headers },
  });
  const putAt = (merchantId, body) => admin(showcasePath(merchantId), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const put = body => putAt(a.id, body);
  const putRawAt = (merchantId, body) => admin(showcasePath(merchantId), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body,
  });
  const putRaw = body => putRawAt(a.id, body);
  const rawPut = (merchantId, body) => fetch(service.url + showcasePath(merchantId), {
    method: 'PUT', headers: { Origin: service.url, 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { service, raw, filename, admin, put, putAt, putRaw, putRawAt, rawPut, a, b, cookieA, cookieB, cardA, cardB,
    published, publishedSnapshot, snapshotState, snapshotsBefore, advance(ms) { clock += ms; }, get clock() { return clock; } };
}

test('admin visitor showcase defaults, account routing, auth and origin boundaries', async t => {
  const f = await fixture(t);
  const pathA = showcasePath(f.a.id);
  const initial = await f.admin();
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await initial.json(), { columns: DEFAULT_COLUMNS });
  const initialB = await f.admin(showcasePath(f.b.id));
  assert.equal(initialB.status, 200);
  assert.equal(initialB.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await initialB.json(), { columns: DEFAULT_COLUMNS });

  for (const options of [
    {},
    { headers: { Cookie: 'card_admin_session=' + 'a'.repeat(43) } },
    { headers: { Cookie: f.cookieA } },
    { headers: { Authorization: 'Bearer merchant-or-forged-token' } },
  ]) {
    const denied = await fetch(f.service.url + pathA, options);
    assert.equal(denied.status, 401, JSON.stringify(options));
    assert.equal((await denied.json()).error.code, 'admin_session_required');
    const deniedPut = await fetch(f.service.url + pathA, {
      method: 'PUT', headers: { Origin: f.service.url, 'Content-Type': 'application/json', ...options.headers },
      body: JSON.stringify({ columns: DEFAULT_COLUMNS }),
    });
    assert.equal(deniedPut.status, 401, JSON.stringify(options));
    assert.equal((await deniedPut.json()).error.code, 'admin_session_required');
  }

  const login = await fetch(f.service.url + '/api/admin/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: f.service.url },
    body: JSON.stringify({ username: FIXTURE_ADMIN_USERNAME, password: FIXTURE_ADMIN_PASSWORD }),
  });
  assert.equal(login.status, 200);
  const expiringCookie = login.headers.get('set-cookie').split(';')[0];
  f.advance(61_000);
  const expired = await fetch(f.service.url + pathA, { headers: { Cookie: expiringCookie, Origin: f.service.url } });
  assert.equal(expired.status, 401);
  assert.equal((await expired.json()).error.code, 'admin_session_required');

  const crossOriginGet = await f.admin(pathA, { headers: { Origin: 'https://outside.invalid' } });
  assert.equal(crossOriginGet.status, 403);
  assert.equal((await crossOriginGet.json()).error.code, 'admin_origin_denied');
  const crossOriginPut = await f.admin(pathA, {
    method: 'PUT', headers: { Origin: 'https://outside.invalid', 'Content-Type': 'application/json' },
    body: JSON.stringify({ columns: DEFAULT_COLUMNS }),
  });
  assert.equal(crossOriginPut.status, 403);
  assert.equal((await crossOriginPut.json()).error.code, 'admin_origin_denied');
  assert.deepEqual(await (await f.admin()).json(), { columns: DEFAULT_COLUMNS });

  const missingId = 'missing-merchant';
  const missingGet = await f.admin(showcasePath(missingId));
  assert.equal(missingGet.status, 404);
  assert.equal(missingGet.headers.get('cache-control'), 'no-store');
  assert.equal((await missingGet.json()).error.code, 'merchant_not_found');
  const missingPut = await f.putAt(missingId, { columns: [{ id: 'new', name: '缺号' }, { id: 'hot', name: '缺号二' }] });
  assert.equal(missingPut.status, 404);
  assert.equal((await missingPut.json()).error.code, 'merchant_not_found');
  // Account existence is checked before request validation.
  const missingInvalidPut = await f.putAt(missingId, {});
  assert.equal(missingInvalidPut.status, 404);
  assert.equal((await missingInvalidPut.json()).error.code, 'merchant_not_found');

  const legacyGet = await f.admin(LEGACY_SHOWCASE);
  assert.equal(legacyGet.status, 404);
  assert.equal((await legacyGet.json()).error.code, 'route_not_found');
  const legacyPut = await f.admin(LEGACY_SHOWCASE, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ columns: DEFAULT_COLUMNS }),
  });
  assert.equal(legacyPut.status, 404);
  assert.equal((await legacyPut.json()).error.code, 'route_not_found');
});

test('admin visitor showcase rejects invalid shape, names and request bodies with precise codes without writing', async t => {
  const f = await fixture(t);
  const expect400 = async (body, code) => {
    const response = typeof body === 'string' ? await f.putRaw(body) : await f.put(body);
    assert.equal(response.status, 400, JSON.stringify(body));
    const data = await response.json();
    assert.equal(data.error.code, code, JSON.stringify(body));
    assert.equal(response.headers.get('cache-control'), 'no-store');
  };
  for (const body of [
    {},
    { columns: [] },
    { columns: [{ id: 'new', name: '新款' }] },
    { columns: [...DEFAULT_COLUMNS, { id: 'hot', name: '热销' }] },
    { columns: DEFAULT_COLUMNS, extra: true },
    { columns: [{ ...DEFAULT_COLUMNS[0], extra: 1 }, DEFAULT_COLUMNS[1]] },
    { columns: [DEFAULT_COLUMNS[1], DEFAULT_COLUMNS[0]] },
    { columns: [{ id: 'third', name: '新款' }, DEFAULT_COLUMNS[1]] },
    { columns: [{ id: 1, name: '新款' }, DEFAULT_COLUMNS[1]] },
    { columns: [{ id: 'new', name: 123 }, DEFAULT_COLUMNS[1]] },
    { columns: [{ id: 'new' }, DEFAULT_COLUMNS[1]] },
    { columns: [null, DEFAULT_COLUMNS[1]] },
    { columns: [DEFAULT_COLUMNS[0], 'hot'] },
    { columns: DEFAULT_COLUMNS.map(({ name, ...rest }) => rest) },
  ]) {
    await expect400(body, 'invalid_visitor_showcase');
  }
  for (const rawBody of ['[]', '"text"', 'null', '1', 'true']) await expect400(rawBody, 'invalid_visitor_showcase');
  const malformed = await f.putRaw('{bad');
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error.code, 'invalid_json');

  const notJson = await f.admin(showcasePath(f.a.id), {
    method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: '{}',
  });
  assert.equal(notJson.status, 415);
  assert.equal((await notJson.json()).error.code, 'json_required');
  const tooLarge = await f.putRaw(JSON.stringify({ columns: [
    { id: 'new', name: 'x'.repeat(17_000) }, { id: 'hot', name: '热销' },
  ] }));
  assert.equal(tooLarge.status, 413);
  assert.equal((await tooLarge.json()).error.code, 'body_too_large');
  assert.equal(tooLarge.headers.get('cache-control'), 'no-store');

  for (const name of ['', '   ', '　 ﻿', '字'.repeat(21), '🌸'.repeat(21),
    'a\nb', 'a\tb', 'a\x1fb', 'a\x7fb', 'a\x00b', '\x01']) {
    await expect400({ columns: [{ id: 'new', name }, DEFAULT_COLUMNS[1]] }, 'visitor_showcase_name_invalid');
  }
  for (const [left, right] of [['New', 'new'], ['新款', '新款'], [' 新款 ', '新款'], ['A', 'a'], ['NEW', ' New ']]) {
    await expect400({ columns: [{ id: 'new', name: left }, { id: 'hot', name: right }] }, 'visitor_showcase_name_duplicate');
  }
  assert.deepEqual(await (await f.admin()).json(), { columns: DEFAULT_COLUMNS });
  assert.deepEqual(await (await f.admin(showcasePath(f.b.id))).json(), { columns: DEFAULT_COLUMNS });

  const beforeUnauthorized = await (await f.admin()).json();
  const unauthorized = await f.rawPut(f.a.id, { columns: [{ id: 'new', name: '未授权' }, { id: 'hot', name: '热销' }] });
  assert.equal(unauthorized.status, 401);
  assert.deepEqual(await (await f.admin()).json(), beforeUnauthorized);

  const trimmed = await f.put({ columns: [{ id: 'new', name: '  春秋新品  ' }, { id: 'hot', name: '　热卖 ' }] });
  assert.equal(trimmed.status, 200);
  assert.deepEqual(await trimmed.json(), { columns: [{ id: 'new', name: '春秋新品' }, { id: 'hot', name: '热卖' }] });
  const nonAsciiCase = await f.put({ columns: [{ id: 'new', name: 'Ä' }, { id: 'hot', name: 'ä' }] });
  assert.equal(nonAsciiCase.status, 200);
  assert.deepEqual(await nonAsciiCase.json(), { columns: [{ id: 'new', name: 'Ä' }, { id: 'hot', name: 'ä' }] });
  const emoji = await f.put({ columns: [{ id: 'new', name: '🌸'.repeat(20) }, { id: 'hot', name: '热'.repeat(20) }] });
  assert.equal(emoji.status, 200);
  assert.deepEqual(await emoji.json(), { columns: [{ id: 'new', name: '🌸'.repeat(20) }, { id: 'hot', name: '热'.repeat(20) }] });
  assert.deepEqual(await (await f.admin(showcasePath(f.b.id))).json(), { columns: DEFAULT_COLUMNS });
});

test('admin visitor showcase updates apply per account to mobile and visitor reads immediately and preserve old snapshots', async t => {
  const f = await fixture(t);
  const overview = async slug => {
    const response = await fetch(f.service.url + `/api/visitor/cards/${slug}/overview`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  };
  const products = async slug => {
    const response = await fetch(f.service.url + `/api/visitor/cards/${slug}/products`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  };
  const mobileCard = async cookie => {
    const response = await fetch(f.service.url + '/api/mobile/card', { headers: { Cookie: cookie } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  };
  const tagNames = data => data.tags.map(tag => [tag.id, tag.name]);

  assert.deepEqual((await overview(f.cardA.slug)).tags, [
    { id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 1 },
  ]);
  assert.deepEqual((await overview(f.cardB.slug)).tags, [
    { id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 1 },
  ]);

  const tenantAttempt = await f.put({ columns: [{ id: 'new', name: '新品' }, { id: 'hot', name: '热卖' }], merchantId: f.a.id });
  assert.equal(tenantAttempt.status, 400);
  assert.equal((await tenantAttempt.json()).error.code, 'invalid_visitor_showcase');

  const savedA = await f.put({ columns: [{ id: 'new', name: ' 新品 ' }, { id: 'hot', name: '热卖' }] });
  assert.equal(savedA.status, 200);
  assert.deepEqual(await savedA.json(), { columns: [{ id: 'new', name: '新品' }, { id: 'hot', name: '热卖' }] });
  assert.deepEqual(await (await f.admin()).json(), { columns: [{ id: 'new', name: '新品' }, { id: 'hot', name: '热卖' }] });
  assert.deepEqual(await (await f.admin(showcasePath(f.b.id))).json(), { columns: DEFAULT_COLUMNS });

  assert.deepEqual(tagNames(await mobileCard(f.cookieA)), [['new', '新品'], ['hot', '热卖']]);
  assert.deepEqual((await overview(f.cardA.slug)).tags.map(({ id, name }) => ({ id, name })),
    [{ id: 'new', name: '新品' }, { id: 'hot', name: '热卖' }]);
  assert.deepEqual(tagNames(await products(f.cardA.slug)), [['new', '新品'], ['hot', '热卖']]);
  assert.deepEqual(tagNames(await mobileCard(f.cookieB)), [['new', '新款'], ['hot', '热销']]);
  assert.deepEqual((await overview(f.cardB.slug)).tags.map(({ id, name }) => ({ id, name })),
    [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }]);
  assert.deepEqual(tagNames(await products(f.cardB.slug)), [['new', '新款'], ['hot', '热销']]);

  // Merchant-side mobile card writes cannot rename columns and keep account names intact.
  const mobileRename = await fetch(f.service.url + '/api/mobile/card', {
    method: 'PUT', headers: { Cookie: f.cookieA, Origin: f.service.url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ columnNames: [{ id: 'new', name: '商家改' }, { id: 'hot', name: '商家改二' }] }),
  });
  assert.equal(mobileRename.status, 400);
  assert.equal((await mobileRename.json()).error.code, 'invalid_input');
  const mobileSave = await fetch(f.service.url + '/api/mobile/card', {
    method: 'PUT', headers: { Cookie: f.cookieA, Origin: f.service.url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ posterStyle: 'gallery' }),
  });
  assert.equal(mobileSave.status, 200);
  assert.deepEqual(tagNames(await mobileSave.json()), [['new', '新品'], ['hot', '热卖']]);
  assert.deepEqual(tagNames(await mobileCard(f.cookieB)), [['new', '新款'], ['hot', '热销']]);

  // Saving account B changes only B; account A keeps its names.
  const savedB = await f.putAt(f.b.id, { columns: [{ id: 'new', name: '乙新' }, { id: 'hot', name: '乙热' }] });
  assert.equal(savedB.status, 200);
  assert.deepEqual(await savedB.json(), { columns: [{ id: 'new', name: '乙新' }, { id: 'hot', name: '乙热' }] });
  assert.deepEqual(await (await f.admin()).json(), { columns: [{ id: 'new', name: '新品' }, { id: 'hot', name: '热卖' }] });
  assert.deepEqual(await (await f.admin(showcasePath(f.b.id))).json(), { columns: [{ id: 'new', name: '乙新' }, { id: 'hot', name: '乙热' }] });
  assert.deepEqual(tagNames(await mobileCard(f.cookieA)), [['new', '新品'], ['hot', '热卖']]);
  assert.deepEqual(tagNames(await mobileCard(f.cookieB)), [['new', '乙新'], ['hot', '乙热']]);
  assert.deepEqual((await overview(f.cardA.slug)).tags.map(({ id, name }) => ({ id, name })),
    [{ id: 'new', name: '新品' }, { id: 'hot', name: '热卖' }]);
  assert.deepEqual((await overview(f.cardB.slug)).tags.map(({ id, name }) => ({ id, name })),
    [{ id: 'new', name: '乙新' }, { id: 'hot', name: '乙热' }]);
  assert.deepEqual(tagNames(await products(f.cardB.slug)), [['new', '乙新'], ['hot', '乙热']]);

  // Legacy tags stay writable-denied; no column rename through that path.
  const tagWrite = await fetch(f.service.url + '/api/mobile/tags', {
    method: 'POST', headers: { Cookie: f.cookieA, Origin: f.service.url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '新标签' }),
  });
  assert.equal(tagWrite.status, 403);
  assert.equal((await tagWrite.json()).error.code, 'tag_write_disabled');
  assert.deepEqual(tagNames(await mobileCard(f.cookieA)), [['new', '新品'], ['hot', '热卖']]);

  const cardPage = await fetch(f.service.url + `/c/${f.cardA.slug}`);
  assert.equal(cardPage.status, 200);
  assert.match(cardPage.headers.get('content-type'), /^text\/html/);

  // Concurrent saves are serialized; the last persisted write is one of the candidates.
  const [first, second] = await Promise.all([
    f.put({ columns: [{ id: 'new', name: '并发甲' }, { id: 'hot', name: '并发乙' }] }),
    f.put({ columns: [{ id: 'new', name: '并发丙' }, { id: 'hot', name: '并发丁' }] }),
  ]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  const finalColumns = (await (await f.admin()).json()).columns;
  const candidates = [
    [{ id: 'new', name: '并发甲' }, { id: 'hot', name: '并发乙' }],
    [{ id: 'new', name: '并发丙' }, { id: 'hot', name: '并发丁' }],
  ];
  assert.ok(candidates.some(column => JSON.stringify(column) === JSON.stringify(finalColumns)),
    JSON.stringify(finalColumns));
  assert.deepEqual((await overview(f.cardA.slug)).tags.map(({ id, name }) => ({ id, name })), finalColumns);
  assert.deepEqual(await (await f.admin(showcasePath(f.b.id))).json(), { columns: [{ id: 'new', name: '乙新' }, { id: 'hot', name: '乙热' }] });

  // A later sequential write is authoritative and immediately visible.
  const finalWrite = await f.put({ columns: [{ id: 'new', name: '最终新' }, { id: 'hot', name: '最终热' }] });
  assert.equal(finalWrite.status, 200);
  assert.deepEqual(await finalWrite.json(), { columns: [{ id: 'new', name: '最终新' }, { id: 'hot', name: '最终热' }] });
  assert.deepEqual((await overview(f.cardA.slug)).tags.map(({ id, name }) => ({ id, name })),
    [{ id: 'new', name: '最终新' }, { id: 'hot', name: '最终热' }]);
  assert.deepEqual(tagNames(await mobileCard(f.cookieA)), [['new', '最终新'], ['hot', '最终热']]);

  const database = new DatabaseSync(f.filename);
  try {
    const rowA = database.prepare('SELECT column_names FROM visitor_card_settings WHERE merchant_id=?').get(f.a.id);
    const rowB = database.prepare('SELECT column_names FROM visitor_card_settings WHERE merchant_id=?').get(f.b.id);
    assert.deepEqual(JSON.parse(rowA.column_names), [{ id: 'new', name: '最终新' }, { id: 'hot', name: '最终热' }]);
    assert.deepEqual(JSON.parse(rowB.column_names), [{ id: 'new', name: '乙新' }, { id: 'hot', name: '乙热' }]);
    const legacy = database.prepare('SELECT columns FROM visitor_showcase_settings WHERE id=1').get();
    assert.deepEqual(JSON.parse(legacy.columns), DEFAULT_COLUMNS);
  } finally { database.close(); }

  assert.equal(f.snapshotState(), f.snapshotsBefore);
  assert.deepEqual(f.raw.readPublishedCard(f.published.card), f.publishedSnapshot);
});
