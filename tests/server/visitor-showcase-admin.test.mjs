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
const SHOWCASE = '/api/admin/visitor-showcase';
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
  raw.saveProfile(a.id, { name: '合成品牌A', description: '品牌简介', intro: { enabled: true, mediaIds: [mediaA.id] } });
  raw.saveContact(a.id, { schemaVersion: 2, name: '联系人甲', phone: '13800000000', address: '合成地址',
    wechatId: 'wx-synthetic-a', qrMediaId: mediaA.id });
  const category = raw.saveTerm(a.id, 'categories', null, '合成分类');
  const product = raw.saveProduct(a.id, null, { name: '合成款式', sku: 'SNAP-1', description: '说明',
    categoryId: category.id, mediaIds: [mediaA.id], tagIds: [] });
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

  const admin = (path = SHOWCASE, options = {}) => fetchAsFixtureAdmin(service.url + path, {
    ...options, headers: { Authorization: 'Bearer ' + token, ...options.headers },
  });
  const put = body => admin(SHOWCASE, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const putRaw = body => admin(SHOWCASE, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
  const rawPut = body => fetch(service.url + SHOWCASE, {
    method: 'PUT', headers: { Origin: service.url, 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { service, raw, filename, admin, put, putRaw, rawPut, a, b, cookieA, cookieB, cardA, cardB,
    published, publishedSnapshot, snapshotState, snapshotsBefore, advance(ms) { clock += ms; }, get clock() { return clock; } };
}

test('admin visitor showcase defaults, auth and origin boundaries', async t => {
  const f = await fixture(t);
  const initial = await f.admin();
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await initial.json(), { columns: DEFAULT_COLUMNS });

  for (const options of [
    {},
    { headers: { Cookie: 'card_admin_session=' + 'a'.repeat(43) } },
    { headers: { Cookie: f.cookieA } },
    { headers: { Authorization: 'Bearer merchant-or-forged-token' } },
  ]) {
    const denied = await fetch(f.service.url + SHOWCASE, options);
    assert.equal(denied.status, 401, JSON.stringify(options));
    assert.equal((await denied.json()).error.code, 'admin_session_required');
    const deniedPut = await fetch(f.service.url + SHOWCASE, {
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
  const expired = await fetch(f.service.url + SHOWCASE, { headers: { Cookie: expiringCookie, Origin: f.service.url } });
  assert.equal(expired.status, 401);
  assert.equal((await expired.json()).error.code, 'admin_session_required');

  const crossOriginGet = await f.admin(SHOWCASE, { headers: { Origin: 'https://outside.invalid' } });
  assert.equal(crossOriginGet.status, 403);
  assert.equal((await crossOriginGet.json()).error.code, 'admin_origin_denied');
  const crossOriginPut = await f.admin(SHOWCASE, {
    method: 'PUT', headers: { Origin: 'https://outside.invalid', 'Content-Type': 'application/json' },
    body: JSON.stringify({ columns: DEFAULT_COLUMNS }),
  });
  assert.equal(crossOriginPut.status, 403);
  assert.equal((await crossOriginPut.json()).error.code, 'admin_origin_denied');
  assert.deepEqual(await (await f.admin()).json(), { columns: DEFAULT_COLUMNS });
});

test('admin visitor showcase rejects invalid shape and names with precise codes without writing', async t => {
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

  for (const name of ['', '   ', '　 ﻿', '字'.repeat(21), '🌸'.repeat(21),
    'a\nb', 'a\tb', 'a\x1fb', 'a\x7fb', 'a\x00b', '\x01']) {
    await expect400({ columns: [{ id: 'new', name }, DEFAULT_COLUMNS[1]] }, 'visitor_showcase_name_invalid');
  }
  for (const [left, right] of [['New', 'new'], ['新款', '新款'], [' 新款 ', '新款'], ['A', 'a'], ['NEW', ' New ']]) {
    await expect400({ columns: [{ id: 'new', name: left }, { id: 'hot', name: right }] }, 'visitor_showcase_name_duplicate');
  }
  assert.deepEqual(await (await f.admin()).json(), { columns: DEFAULT_COLUMNS });

  const beforeUnauthorized = await (await f.admin()).json();
  const unauthorized = await f.rawPut({ columns: [{ id: 'new', name: '未授权' }, { id: 'hot', name: '热销' }] });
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
});

test('admin visitor showcase updates apply globally to mobile and visitor reads immediately and preserve old snapshots', async t => {
  const f = await fixture(t);
  const beforeOverviewA = await (await fetch(f.service.url + `/api/visitor/cards/${f.cardA.slug}/overview`)).json();
  const beforeOverviewB = await (await fetch(f.service.url + `/api/visitor/cards/${f.cardB.slug}/overview`)).json();
  assert.deepEqual(beforeOverviewA.tags, [
    { id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 1 },
  ]);
  assert.deepEqual(beforeOverviewB.tags, [
    { id: 'new', name: '新款', count: 0 }, { id: 'hot', name: '热销', count: 0 },
  ]);

  const tenantAttempt = await f.put({ columns: [{ id: 'new', name: '新品' }, { id: 'hot', name: '热卖' }], merchantId: f.a.id });
  assert.equal(tenantAttempt.status, 400);
  assert.equal((await tenantAttempt.json()).error.code, 'invalid_visitor_showcase');

  const saved = await f.put({ columns: [{ id: 'new', name: ' 新品 ' }, { id: 'hot', name: '热卖' }] });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { columns: [{ id: 'new', name: '新品' }, { id: 'hot', name: '热卖' }] });
  assert.deepEqual(await (await f.admin()).json(), { columns: [{ id: 'new', name: '新品' }, { id: 'hot', name: '热卖' }] });

  for (const [cookie, card] of [[f.cookieA, f.cardA], [f.cookieB, f.cardB]]) {
    const response = await fetch(f.service.url + '/api/mobile/card', { headers: { Cookie: cookie } });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.slug, card.slug);
    assert.deepEqual(data.tags.map(tag => [tag.id, tag.name]), [['new', '新品'], ['hot', '热卖']]);
  }
  for (const slug of [f.cardA.slug, f.cardB.slug]) {
    const response = await fetch(f.service.url + `/api/visitor/cards/${slug}/overview`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await response.json()).tags.map(tag => [tag.id, tag.name]), [['new', '新品'], ['hot', '热卖']]);
  }
  const cardPage = await fetch(f.service.url + `/c/${f.cardA.slug}`);
  assert.equal(cardPage.status, 200);
  assert.match(cardPage.headers.get('content-type'), /^text\/html/);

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
  const finalOverview = await (await fetch(f.service.url + `/api/visitor/cards/${f.cardA.slug}/overview`)).json();
  assert.deepEqual(finalOverview.tags.map(tag => ({ id: tag.id, name: tag.name })), finalColumns);

  assert.equal(f.snapshotState(), f.snapshotsBefore);
  assert.deepEqual(f.raw.readPublishedCard(f.published.card), f.publishedSnapshot);
});
