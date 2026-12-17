import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { MOBILE_SESSION_TTL_MS } from '../../src/server/local-mobile-merchant.mjs';
import { createUi2ContentRules, projectHome } from '../../src/server/storage/cloudbase-pg/ui2-content-rules.mjs';
import { createAsyncMerchantStore, MOBILE_STORE_METHODS } from '../../src/server/storage/contracts.mjs';

const password = 'Synthetic-mobile-2026!';
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');
const code = expected => error => error?.code === expected;

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'mobile-merchant-storage-'));
  const filename = join(directory, 'isolated.sqlite');
  let clock = Date.parse('2026-12-12T04:00:00.000Z');
  const options = { now: () => clock, authMode: 'development' };
  let store = openLocalMerchantStore(filename, options);
  const db = new DatabaseSync(filename);
  t.after(async () => {
    store?.close(); db.close();
    for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  const merchant = store.createMerchant('合成手机工作台');
  await store.setMobileCredentials(merchant.id, { phone: '13800000001', password });
  const session = await store.mobileLogin({ phone: '13800000001', password });
  const media = store.mobileUploadMedia(session.token, { kind: 'image', bytes: image, contentType: 'image/png' });
  return { get store() { return store; }, db, merchant, token: session.token, media,
    clock: () => clock, advance: ms => { clock += ms; },
    reopen() { store.close(); store = openLocalMerchantStore(filename, options); },
    draft: (patch = {}) => ({ name: '春季款式', description: '宽松棉质款式', categoryId: '', mediaIds: [media.id], ...patch }),
  };
}

test('mobile credentials/session persist as hashes, fixed TTL and reset do not affect another tenant', async t => {
  const f = await fixture(t);
  const raw = f.db.prepare('SELECT * FROM merchant_mobile_credentials').get();
  assert.match(raw.password_verifier, /^scrypt\$32768\$8\$3\$/);
  assert.equal(JSON.stringify(raw).includes(password), false);
  assert.equal(f.db.prepare('SELECT token_digest FROM merchant_mobile_sessions').get().token_digest, createHash('sha256').update(f.token).digest('hex'));
  const initial = f.store.mobileGetSession(f.token);
  f.reopen(); assert.deepEqual(f.store.mobileGetSession(f.token), initial);
  f.advance(MOBILE_SESSION_TTL_MS - 1); assert.equal(f.store.mobileGetSession(f.token).expiresAt, initial.expiresAt);
  f.advance(1); assert.throws(() => f.store.mobileGetSession(f.token), code('mobile_session_required'));
  assert.ok(f.db.prepare('SELECT revoked_at FROM merchant_mobile_sessions').get().revoked_at);
  const a = await f.store.mobileLogin({ phone: '13800000001', password });
  const b = f.store.createMerchant('另一合成商家');
  await f.store.setMobileCredentials(b.id, { phone: '13900000002', password });
  const bSession = await f.store.mobileLogin({ phone: '13900000002', password });
  await assert.rejects(f.store.setMobileCredentials(b.id, { phone: '13800000001', password }), code('mobile_phone_in_use'));
  await f.store.setMobileCredentials(f.merchant.id, { phone: '13800000003', password: password + 'new' });
  assert.throws(() => f.store.mobileGetSession(a.token), code('mobile_session_required'));
  assert.equal(f.store.mobileGetSession(bSession.token).merchant.id, b.id);
  await assert.rejects(f.store.mobileLogin({ phone: '13800000001', password }), code('mobile_login_failed'));
  const c = await f.store.mobileLogin({ phone: '13800000003', password: password + 'new' });
  f.store.mobileLogout(c.token); f.store.mobileLogout(c.token);
  assert.throws(() => f.store.mobileGetSession(c.token), code('mobile_session_required'));
});

test('KDF rechecks credential epoch and status; final business transaction checks token again', async t => {
  const f = await fixture(t);
  const pending = f.store.mobileLogin({ phone: '13800000001', password });
  f.db.prepare('UPDATE merchant_mobile_credentials SET credential_epoch=? WHERE merchant_id=?').run(randomUUID(), f.merchant.id);
  await assert.rejects(pending, code('mobile_login_failed'));
  const active = await f.store.mobileLogin({ phone: '13800000001', password });
  f.store.mobileGetSession(active.token);
  f.db.prepare('UPDATE merchant_mobile_sessions SET revoked_at=? WHERE token_digest=?').run(f.clock(), createHash('sha256').update(active.token).digest('hex'));
  const before = f.db.prepare('SELECT COUNT(*) n FROM catalog_products').get().n;
  assert.throws(() => f.store.mobileSaveProduct(active.token, null, f.draft()), code('mobile_session_required'));
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM catalog_products').get().n, before);
  const stoppedLogin = f.store.mobileLogin({ phone: '13800000001', password });
  f.store.setMerchantEnabled(f.merchant.id, false);
  await assert.rejects(stoppedLogin, code('merchant_disabled'));
});

test('process KDF concurrency is bounded and releases every failed attempt', async t => {
  const f = await fixture(t);
  const attempts = Array.from({ length: 4 }, () => f.store.mobileLogin({ phone: '13800000009', password }));
  await assert.rejects(f.store.mobileLogin({ phone: '13800000008', password }), code('mobile_rate_limited'));
  const results = await Promise.allSettled(attempts);
  assert.ok(results.every(result => result.status === 'rejected' && result.reason.code === 'mobile_login_failed'));
  const next = await f.store.mobileLogin({ phone: '13800000001', password });
  assert.equal(f.store.mobileGetSession(next.token).merchant.id, f.merchant.id);
});

test('disabled, observed expiry and unobserved expiry tokens cannot revive after renew/restart', async t => {
  const f = await fixture(t);
  f.store.setMerchantEnabled(f.merchant.id, false);
  f.store.setMerchantEnabled(f.merchant.id, true); f.reopen();
  assert.throws(() => f.store.mobileGetSession(f.token), code('mobile_session_required'));
  for (const observed of [false, true]) {
    const current = await f.store.mobileLogin({ phone: '13800000001', password });
    f.store.updateMerchantConfig(f.merchant.id, { expireAt: new Date(f.clock() + 1000).toISOString() });
    f.advance(1000);
    if (observed) assert.throws(() => f.store.mobileGetSession(current.token), code('mobile_session_required'));
    f.store.updateMerchantConfig(f.merchant.id, { expireAt: null }); f.reopen();
    assert.throws(() => f.store.mobileGetSession(current.token), code('mobile_session_required'));
  }
});

test('featured is synchronized for shared edits/status/delete, preserves manual entries and always-on hero', async t => {
  const f = await fixture(t);
  let home = f.store.mobileGetHome(f.token);
  home = f.store.mobileSaveHomeModule(f.token, 'hero', { expectedDataVersion: home.dataVersion, module: { ...home.home.modules.hero, enabled: true } });
  // Emulate a legacy stored hidden hero; reads project it as true without rewriting history.
  const stored = JSON.parse(f.db.prepare('SELECT contents FROM company_details WHERE merchant_id=?').get(f.merchant.id).contents);
  stored.home.modules.hero.enabled = false;
  f.db.prepare('UPDATE company_details SET contents=? WHERE merchant_id=?').run(JSON.stringify(stored), f.merchant.id);
  home = f.store.mobileGetHome(f.token);
  assert.equal(home.home.modules.hero.enabled, true);
  home = f.store.saveHomeModule(f.merchant.id, 'featured', { expectedDataVersion: home.dataVersion, module: { enabled: false, items: [{ id: 'manual', title: '人工图文', description: '', mediaIds: [f.media.id] }] } });
  const created = f.store.mobileSaveProduct(f.token, null, f.draft({ featured: true, sku: 'PRESERVE' }));
  assert.equal(created.product.featured, true);
  let mobileHome = f.store.mobileGetHome(f.token);
  assert.equal(mobileHome.home.modules.hero.enabled, true);
  assert.equal(mobileHome.home.modules.featured.enabled, false);
  const itemId = f.db.prepare('SELECT item_id FROM mobile_featured_links').get().item_id;
  const description = '1234567890123456789😀tail';
  f.store.saveProduct(f.merchant.id, created.product.id, f.draft({ name: '总控更新', description, sku: 'PRESERVE' }));
  mobileHome = f.store.mobileGetHome(f.token);
  assert.equal(mobileHome.home.modules.featured.items.find(item => item.id === itemId).title, '总控更新');
  assert.equal(mobileHome.home.modules.featured.items.find(item => item.id === itemId).description, '1234567890123456789');
  assert.equal(mobileHome.home.modules.hero.enabled, true);
  const updated = f.store.mobileSaveProduct(f.token, created.product.id, f.draft());
  assert.equal(updated.product.sku, 'PRESERVE');
  f.store.setProductArchived(f.merchant.id, created.product.id, true);
  assert.deepEqual(f.store.mobileGetHome(f.token).home.modules.featured.items.map(item => item.id), ['manual']);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM mobile_featured_links').get().n, 0);
  f.store.setProductArchived(f.merchant.id, created.product.id, false);
  assert.equal(f.store.mobileGetProduct(f.token, created.product.id).product.featured, false);
  f.store.mobileSaveProduct(f.token, created.product.id, f.draft({ featured: true }));
  f.store.deleteProduct(f.merchant.id, created.product.id);
  assert.deepEqual(f.store.mobileGetHome(f.token).home.modules.featured.items.map(item => item.id), ['manual']);
  f.reopen(); assert.equal(f.store.mobileGetHome(f.token).home.modules.hero.enabled, true);
  assert.equal(f.store.getHome(f.merchant.id).home.modules.hero.enabled, true);
  assert.equal(JSON.parse(f.db.prepare('SELECT contents FROM company_details WHERE merchant_id=?').get(f.merchant.id).contents).home.modules.hero.enabled, true);
  assert.equal(f.store.mobileGetMedia(f.token, f.media.id).content.byteLength, image.byteLength);
});

test('featured full capacity and injected sync failure roll back product, link, home and dataVersion', async t => {
  const f = await fixture(t);
  const initial = f.store.mobileSaveProduct(f.token, null, f.draft({ featured: true }));
  const snapshot = () => JSON.stringify({ product: f.db.prepare('SELECT * FROM catalog_products').all(), links: f.db.prepare('SELECT * FROM mobile_featured_links').all(), home: f.db.prepare('SELECT contents FROM company_details').all(), version: f.db.prepare('SELECT data_version FROM merchants').all() });
  const before = snapshot();
  f.db.exec(`CREATE TRIGGER mobile_test_sync_failure BEFORE UPDATE ON company_details BEGIN SELECT RAISE(ABORT,'MOBILE_TEST_SYNC_FAILURE'); END`);
  assert.throws(() => f.store.mobileSaveProduct(f.token, initial.product.id, f.draft({ name: '不得落库' })), /MOBILE_TEST_SYNC_FAILURE/);
  assert.equal(snapshot(), before);
  f.db.exec('DROP TRIGGER mobile_test_sync_failure');
  let home = f.store.mobileGetHome(f.token);
  const items = Array.from({ length: 30 }, (_, i) => ({ id: 'manual-' + i, title: '人工' + i, description: '', mediaIds: [] }));
  f.store.mobileSaveHomeModule(f.token, 'featured', { expectedDataVersion: home.dataVersion, module: { enabled: true, items } });
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM mobile_featured_links').get().n, 0, 'direct module removal clears links');
  const full = snapshot();
  assert.throws(() => f.store.mobileSaveProduct(f.token, null, f.draft({ featured: true })), code('mobile_featured_full'));
  assert.equal(snapshot(), full);
});

test('mobile edits and restart preserve complete publications, private contacts, share rows and media bytes', async t => {
  const f = await fixture(t);
  const product = f.store.mobileSaveProduct(f.token, null, f.draft({ featured: true })).product;
  f.store.saveContact(f.merchant.id, { name: '旧联系', phone: '13800000001', address: '旧地址', qrMediaId: '' });
  const template = f.store.saveTemplate(f.merchant.id, null, { name: '冻结模板', sections: { intro: { selected: true } }, categories: [{ categoryId: '', productIds: [product.id] }] });
  const published = f.store.publishCard(f.merchant.id, template.id);
  const rows = () => JSON.stringify(['card_publications', 'card_contact_revisions', 'shared_cards'].map(table => f.db.prepare('SELECT * FROM ' + table).all()));
  const before = rows(), publicBefore = f.store.readPublishedCard(published.card);
  const mediaBefore = Buffer.from(f.store.readPublishedMedia(published.card, f.media.id).content);
  f.store.mobileSaveProduct(f.token, product.id, f.draft({ name: '新名称', featured: false }));
  f.store.mobileSaveContact(f.token, { schemaVersion: 2, name: '新联系', phone: '13900000001', address: '新地址', qrMediaId: '', wechatId: 'new' });
  let home = f.store.mobileGetHome(f.token);
  f.store.mobileSaveHomeModule(f.token, 'hero', { expectedDataVersion: home.dataVersion, module: { ...home.home.modules.hero, enabled: true, name: '新商家名称' } });
  f.store.mobileSetProductArchived(f.token, product.id, true); f.store.mobileDeleteProduct(f.token, product.id);
  f.reopen();
  assert.equal(rows(), before);
  assert.deepEqual(f.store.readPublishedCard(published.card), publicBefore);
  assert.deepEqual(Buffer.from(f.store.readPublishedMedia(published.card, f.media.id).content), mediaBefore);
});

test('hero stays always-on: mobile rejects false writes and projects legacy stored false as true', async t => {
  const f = await fixture(t);
  const hero = { ...f.store.getHome(f.merchant.id).home.modules.hero, enabled: false };
  assert.throws(() => createUi2ContentRules().module('hero', hero));
  const profile = { name: 'test', home: { modules: { hero } } };
  assert.equal(projectHome(profile).modules.hero.enabled, true);
  let home = f.store.mobileGetHome(f.token);
  home = f.store.mobileSaveHomeModule(f.token, 'hero', { expectedDataVersion: home.dataVersion, module: { ...home.home.modules.hero, enabled: true } });
  const stored = JSON.parse(f.db.prepare('SELECT contents FROM company_details WHERE merchant_id=?').get(f.merchant.id).contents);
  stored.home.modules.hero.enabled = false;
  f.db.prepare('UPDATE company_details SET contents=? WHERE merchant_id=?').run(JSON.stringify(stored), f.merchant.id);
  home = f.store.mobileGetHome(f.token);
  assert.equal(home.home.modules.hero.enabled, true);
  assert.equal(f.store.getHome(f.merchant.id).home.modules.hero.enabled, true);
  assert.throws(() => f.store.mobileSaveHomeModule(f.token, 'hero', { expectedDataVersion: home.dataVersion, module: { ...home.home.modules.hero, enabled: false } }), code('invalid_input'));
  const visibility = Object.fromEntries(home.home.moduleOrder.map(key => [key, key === 'hero' ? false : home.home.modules[key].enabled]));
  assert.throws(() => f.store.mobileSaveHomeLayout(f.token, { expectedDataVersion: home.dataVersion, moduleOrder: home.home.moduleOrder, visibility }), code('invalid_input'));
  const saved = f.store.mobileSaveHomeModule(f.token, 'business', { expectedDataVersion: home.dataVersion, module: { enabled: true, items: [] } });
  assert.equal(saved.home.modules.hero.enabled, true);
  assert.equal(JSON.parse(f.db.prepare('SELECT contents FROM company_details WHERE merchant_id=?').get(f.merchant.id).contents).home.modules.hero.enabled, true);
  const complete = createAsyncMerchantStore(f.store);
  assert.ok(MOBILE_STORE_METHODS.every(name => typeof complete[name] === 'function'));
  const partial = { ...f.store }; delete partial.mobileLogin;
  assert.throws(() => createAsyncMerchantStore(partial), TypeError);
});

test('mobile password boundary is 6–128 with strict shape, control-character rejection and scrypt storage', async t => {
  const f = await fixture(t);
  const other = f.store.createMerchant('密码边界商家');
  const phone = '13800000010';
  const six = 'Ab1!xy';
  assert.equal(six.length, 6);
  await f.store.setMobileCredentials(other.id, { phone, password: six });
  const row = f.db.prepare('SELECT password_verifier FROM merchant_mobile_credentials WHERE merchant_id=?').get(other.id);
  assert.match(row.password_verifier, /^scrypt\$32768\$8\$3\$/);
  assert.equal(JSON.stringify(row).includes(six), false);
  const login6 = await f.store.mobileLogin({ phone, password: six });
  assert.equal(login6.merchant.id, other.id);
  assert.equal(f.store.mobileGetSession(login6.token).merchant.id, other.id);

  const longest = 'P'.repeat(124) + 'q1!z';
  assert.equal(longest.length, 128);
  await f.store.setMobileCredentials(other.id, { phone, password: longest });
  await assert.rejects(f.store.mobileLogin({ phone, password: six }), code('mobile_login_failed'));
  assert.throws(() => f.store.mobileGetSession(login6.token), code('mobile_session_required'));
  const maxLogin = await f.store.mobileLogin({ phone, password: longest });
  assert.equal(maxLogin.merchant.id, other.id);

  const rejected = [
    { phone, password: '12345' },
    { phone, password: 'a'.repeat(129) },
    { phone, password: '      ' },
    { phone, password: 'abcde\x00f' },
    { phone, password: 'abcde\x1ff' },
    { phone, password: 'abcde\x7ff' },
    { phone, password: 123456 },
    { phone, password: null },
    { phone },
    { phone, password: 'abcdef', extra: true },
    { phone: '12345678901', password: 'abcdef' },
    { phone: '1380000001', password: 'abcdef' },
  ];
  for (const input of rejected) {
    await assert.rejects(f.store.setMobileCredentials(other.id, input),
      error => error?.code === 'invalid_mobile_input' && error?.status === 400, JSON.stringify(input));
  }
  await assert.rejects(f.store.mobileLogin({ phone, password: '12345' }), code('invalid_mobile_input'));
  await assert.rejects(f.store.mobileLogin({ phone, password: 'abcdef', extra: 1 }), code('invalid_mobile_input'));
  assert.equal(f.store.mobileGetSession(maxLogin.token).merchant.id, other.id);

  const spaced = ' abcd ';
  assert.equal(spaced.length, 6);
  await f.store.setMobileCredentials(other.id, { phone, password: spaced });
  await assert.rejects(f.store.mobileLogin({ phone, password: 'abcd  ' }), code('mobile_login_failed'));
  assert.equal((await f.store.mobileLogin({ phone, password: spaced })).merchant.id, other.id);
});

test('mobileSaveProduct keeps SQLite sku/tagIds omit/null/clear parity, increments dataVersion and persists across reopen', async t => {
  const f = await fixture(t);
  const tag = f.store.saveTerm(f.merchant.id, 'tags', null, '标签一');
  assert.match(tag.id, /^[0-9a-f-]{36}$/);
  const version = () => Number(f.db.prepare('SELECT data_version FROM merchants WHERE id=?').get(f.merchant.id).data_version);
  const row = id => f.db.prepare('SELECT sku, description FROM catalog_products WHERE merchant_id=? AND id=?').get(f.merchant.id, id);
  const tagCount = id => Number(f.db.prepare('SELECT COUNT(*) AS n FROM catalog_product_tags WHERE merchant_id=? AND product_id=?').get(f.merchant.id, id).n);

  const created = f.store.mobileSaveProduct(f.token, null, f.draft());
  assert.equal(created.product.sku, '');
  assert.deepEqual(created.product.tagIds, []);
  assert.equal(created.dataVersion, version());
  const id = created.product.id;
  assert.equal(row(id).sku, '');
  assert.equal(tagCount(id), 0);

  const withMeta = f.store.mobileSaveProduct(f.token, id, f.draft({ sku: ' SKU-A ', tagIds: [tag.id] }));
  assert.equal(withMeta.product.sku, 'SKU-A');
  assert.deepEqual(withMeta.product.tagIds, [tag.id]);
  assert.ok(withMeta.dataVersion > created.dataVersion);
  assert.equal(withMeta.dataVersion, version());
  assert.equal(row(id).sku, 'SKU-A');
  assert.equal(tagCount(id), 1);

  const omitted = f.store.mobileSaveProduct(f.token, id, f.draft({ description: '省略保留' }));
  assert.equal(omitted.product.sku, 'SKU-A');
  assert.deepEqual(omitted.product.tagIds, [tag.id]);
  assert.ok(omitted.dataVersion > withMeta.dataVersion);
  assert.equal(row(id).sku, 'SKU-A');
  assert.equal(tagCount(id), 1);

  const nulled = f.store.mobileSaveProduct(f.token, id, f.draft({ description: 'null保留', sku: null, tagIds: null }));
  assert.equal(nulled.product.sku, 'SKU-A');
  assert.deepEqual(nulled.product.tagIds, [tag.id]);
  assert.ok(nulled.dataVersion > omitted.dataVersion);
  assert.equal(nulled.dataVersion, version());
  assert.equal(row(id).sku, 'SKU-A');
  assert.equal(tagCount(id), 1);

  const cleared = f.store.mobileSaveProduct(f.token, id, f.draft({ description: '清空', sku: '', tagIds: [] }));
  assert.equal(cleared.product.sku, '');
  assert.deepEqual(cleared.product.tagIds, []);
  assert.ok(cleared.dataVersion > nulled.dataVersion);
  assert.equal(cleared.dataVersion, version());
  assert.equal(row(id).sku, '');
  assert.equal(tagCount(id), 0);

  const wsBase = f.store.mobileSaveProduct(f.token, id, f.draft({ sku: 'SKU-WS', tagIds: [tag.id] }));
  assert.equal(wsBase.product.sku, 'SKU-WS');
  const wsCleared = f.store.mobileSaveProduct(f.token, id, f.draft({ description: '空白清空', sku: '   ', tagIds: [] }));
  assert.equal(wsCleared.product.sku, '');
  assert.deepEqual(wsCleared.product.tagIds, []);
  assert.ok(wsCleared.dataVersion > wsBase.dataVersion);
  assert.equal(wsCleared.dataVersion, version());
  assert.equal(row(id).sku, '');
  assert.equal(row(id).description, '空白清空');
  assert.equal(tagCount(id), 0);

  f.reopen();
  const persisted = f.store.mobileGetProduct(f.token, id);
  assert.equal(persisted.product.sku, '');
  assert.deepEqual(persisted.product.tagIds, []);
  assert.equal(persisted.product.description, '空白清空');
  assert.equal(persisted.dataVersion, wsCleared.dataVersion);
});

test('mobileSaveTag is frozen, legacy tags stay readable, and admin showcase settings persist across reopen', async t => {
  const f = await fixture(t);
  const tag = f.store.saveTerm(f.merchant.id, 'tags', null, '旧标签');
  assert.deepEqual(f.store.mobileListTags(f.token), { items: [{ id: tag.id, name: '旧标签', count: 0 }] });
  for (const [tagId, name] of [[null, '新标签'], [tag.id, '改名'], [null, undefined], ['bad/id', 'x'], ['missing-tag', 'x']]) {
    assert.throws(() => f.store.mobileSaveTag(f.token, tagId, name),
      error => error?.code === 'tag_write_disabled' && error.status === 403 && error.message === '展示标签已停用，不能再新建、修改或删除。');
  }
  assert.throws(() => f.store.mobileSaveTag('invalid-token', null, 'x'),
    error => error?.code === 'mobile_session_required' && error.status === 401);
  assert.equal(Number(f.db.prepare('SELECT COUNT(*) AS n FROM catalog_tags WHERE merchant_id=?').get(f.merchant.id).n), 1);
  assert.deepEqual(f.store.mobileListTags(f.token), { items: [{ id: tag.id, name: '旧标签', count: 0 }] });

  const legacyBefore = f.db.prepare('SELECT columns, updated_at FROM visitor_showcase_settings WHERE id=1').get();
  assert.equal(Number(f.db.prepare('SELECT COUNT(*) AS n FROM visitor_showcase_settings').get().n), 1);
  assert.deepEqual(f.store.getVisitorShowcase(f.merchant.id), { columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }] });
  for (const input of [
    {}, { columns: [] },
    { columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '新款' }] },
    { columns: [{ id: 'new', name: 'New' }, { id: 'hot', name: 'new' }] },
    { columns: [{ id: 'new', name: '  ' }, { id: 'hot', name: '热销' }] },
    { columns: [{ id: 'new', name: '字'.repeat(21) }, { id: 'hot', name: '热销' }] },
    { columns: [{ id: 'new', name: 'bad\nname' }, { id: 'hot', name: '热销' }] },
    { columns: [{ id: 'hot', name: '热销' }, { id: 'new', name: '新款' }] },
    { columns: [{ id: 'new', name: '新款', extra: 1 }, { id: 'hot', name: '热销' }] },
    { columns: [{ id: 'new', name: 1 }, { id: 'hot', name: '热销' }] },
    { columns: [{ id: 'new', name: '新款' }] },
  ]) {
    assert.throws(() => f.store.saveVisitorShowcase(f.merchant.id, input),
      error => error?.status === 400 && ['invalid_visitor_showcase', 'visitor_showcase_name_invalid', 'visitor_showcase_name_duplicate'].includes(error.code));
  }
  assert.throws(() => f.store.saveVisitorShowcase(f.merchant.id, { columns: [{ id: 'new', name: '' }, { id: 'hot', name: '热销' }] }),
    code('visitor_showcase_name_invalid'));
  assert.throws(() => f.store.saveVisitorShowcase(f.merchant.id, { columns: [{ id: 'new', name: 'A' }, { id: 'hot', name: 'a' }] }),
    code('visitor_showcase_name_duplicate'));
  assert.throws(() => f.store.saveVisitorShowcase(f.merchant.id, { columns: [{ id: 'new', name: '新款' }] }),
    code('invalid_visitor_showcase'));
  assert.deepEqual(f.store.getVisitorShowcase(f.merchant.id), { columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }] });

  f.advance(5000);
  const saved = f.store.saveVisitorShowcase(f.merchant.id, { columns: [
    { id: 'new', name: ' 🌸' + '花'.repeat(19) + ' ' }, { id: 'hot', name: '热卖' },
  ] });
  assert.deepEqual(saved, { columns: [{ id: 'new', name: '🌸' + '花'.repeat(19) }, { id: 'hot', name: '热卖' }] });
  const row = f.db.prepare('SELECT column_names, updated_at FROM visitor_card_settings WHERE merchant_id=?').get(f.merchant.id);
  assert.equal(Number(row.updated_at), f.clock());
  assert.deepEqual(JSON.parse(row.column_names), saved.columns);
  assert.deepEqual(f.db.prepare('SELECT columns, updated_at FROM visitor_showcase_settings WHERE id=1').get(), legacyBefore);

  const other = f.store.createMerchant('另一合成商家');
  assert.deepEqual(f.store.getVisitorShowcase(other.id), { columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }] });
  assert.deepEqual(f.store.getVisitorShowcase(f.merchant.id), saved);
  const otherSaved = f.store.saveVisitorShowcase(other.id, { columns: [
    { id: 'new', name: '他店新' }, { id: 'hot', name: '他店热' },
  ] });
  assert.deepEqual(otherSaved, { columns: [{ id: 'new', name: '他店新' }, { id: 'hot', name: '他店热' }] });
  assert.deepEqual(f.store.getVisitorShowcase(f.merchant.id), saved);
  assert.deepEqual(f.store.getVisitorShowcase(other.id), otherSaved);
  assert.throws(() => f.store.getVisitorShowcase('missing-merchant'), code('merchant_not_found'));
  assert.throws(() => f.store.saveVisitorShowcase('missing-merchant', { columns: [
    { id: 'new', name: '缺号' }, { id: 'hot', name: '缺号二' },
  ] }), code('merchant_not_found'));
  assert.throws(() => f.store.saveVisitorShowcase('missing-merchant', {}), code('merchant_not_found'));
  f.reopen();
  assert.deepEqual(f.store.getVisitorShowcase(f.merchant.id), saved);
  assert.deepEqual(f.store.getVisitorShowcase(other.id), otherSaved);
});

test('legacy SQLite visitor_card_settings without column_names gains the default column during initialization', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'mobile-merchant-legacy-columns-'));
  const filename = join(directory, 'legacy.sqlite');
  const options = { now: () => Date.parse('2026-12-16T04:00:00.000Z'), authMode: 'development' };
  t.after(async () => {
    for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  let store = openLocalMerchantStore(filename, options);
  const merchant = store.createMerchant('旧库合成商家');
  await store.setMobileCredentials(merchant.id, { phone: '13800000001', password });
  const session = await store.mobileLogin({ phone: '13800000001', password });
  const card = store.mobileGetVisitorCard(session.token);
  store.close();
  const legacy = new DatabaseSync(filename);
  legacy.exec('ALTER TABLE visitor_card_settings DROP COLUMN column_names');
  assert.equal(legacy.prepare('PRAGMA table_info(visitor_card_settings)').all().some(column => column.name === 'column_names'), false);
  legacy.close();
  store = openLocalMerchantStore(filename, options);
  try {
    const database = new DatabaseSync(filename);
    try {
      const column = database.prepare('PRAGMA table_info(visitor_card_settings)').all().find(item => item.name === 'column_names');
      assert.ok(column);
      assert.equal(column.notnull, 1);
      assert.equal(column.dflt_value, `'[{"id":"new","name":"新款"},{"id":"hot","name":"热销"}]'`);
      const row = database.prepare('SELECT slug, showcase, column_names FROM visitor_card_settings WHERE merchant_id=?').get(merchant.id);
      assert.equal(row.slug, card.slug);
      assert.equal(row.showcase, JSON.stringify(card.showcase));
      assert.deepEqual(JSON.parse(row.column_names), [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }]);
    } finally { database.close(); }
    assert.deepEqual(store.getVisitorShowcase(merchant.id), { columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }] });
    assert.deepEqual(store.saveVisitorShowcase(merchant.id, { columns: [
      { id: 'new', name: '春新' }, { id: 'hot', name: '热卖' },
    ] }), { columns: [{ id: 'new', name: '春新' }, { id: 'hot', name: '热卖' }] });
  } finally { store.close(); }
});

test('visitor card store persists canonical v2 showcase, validates products and maps legacy v1 on read', async t => {
  const f = await fixture(t);
  const allShowcase = { version: 2, columns: {
    new: { mode: 'all', productIds: [] }, hot: { mode: 'all', productIds: [] } } };
  const initial = f.store.mobileGetVisitorCard(f.token);
  assert.deepEqual(initial.showcase, allShowcase);
  assert.deepEqual(initial.tags, [{ id: 'new', name: '新款', count: 0 }, { id: 'hot', name: '热销', count: 0 }]);

  const product = f.store.saveProduct(f.merchant.id, null, { name: '款式', description: '', categoryId: '', mediaIds: [f.media.id], tagIds: [] });
  const other = f.store.createMerchant('其他商家');
  const otherMedia = f.store.uploadMedia(other.id, { kind: 'image', bytes: image });
  const otherProduct = f.store.saveProduct(other.id, null, { name: '他店款', description: '', categoryId: '', mediaIds: [otherMedia.id], tagIds: [] });
  for (const body of [
    { showcase: { mode: 'all', tabs: [] } },
    { showcase: { version: '2', columns: allShowcase.columns } },
    { showcase: { version: 2, columns: { hot: allShowcase.columns.hot, new: allShowcase.columns.new } } },
    { showcase: { version: 2, columns: { new: { mode: 'all', productIds: [product.id] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: ['missing'] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: [otherProduct.id] }, hot: { mode: 'all', productIds: [] } } } },
    { showcase: { version: 2, columns: { new: { mode: 'selected', productIds: Array.from({ length: 2001 }, (_, index) => `p${index}`) }, hot: { mode: 'all', productIds: [] } } } },
  ]) {
    assert.throws(() => f.store.mobileSaveVisitorCard(f.token, body), code('invalid_input'));
  }
  assert.deepEqual(f.store.mobileGetVisitorCard(f.token).showcase, allShowcase);

  const saved = f.store.mobileSaveVisitorCard(f.token, { showcase: { version: 2, columns: {
    new: { mode: 'selected', productIds: [product.id, product.id] },
    hot: { mode: 'selected', productIds: [] },
  } } });
  assert.deepEqual(saved.showcase, { version: 2, columns: {
    new: { mode: 'selected', productIds: [product.id] },
    hot: { mode: 'selected', productIds: [] },
  } });
  assert.deepEqual(saved.tags, [{ id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 0 }]);

  // Archived/deleted rows remain valid selected IDs and disappear from public reads.
  f.store.setProductArchived(f.merchant.id, product.id, true);
  assert.deepEqual(f.store.mobileGetVisitorCard(f.token).tags, [{ id: 'new', name: '新款', count: 0 }, { id: 'hot', name: '热销', count: 0 }]);
  assert.deepEqual(f.store.getVisitorOverview(initial.slug).tags, [{ id: 'new', name: '新款', count: 0 }, { id: 'hot', name: '热销', count: 0 }]);
  assert.throws(() => f.store.getVisitorMedia(initial.slug, f.media.id), code('visitor_media_not_found'));
  const savedArchived = f.store.mobileSaveVisitorCard(f.token, { showcase: saved.showcase });
  assert.deepEqual(savedArchived.showcase.columns.new.productIds, [product.id]);
  f.store.setProductArchived(f.merchant.id, product.id, false);
  assert.deepEqual(f.store.mobileGetVisitorCard(f.token).tags, [{ id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 0 }]);

  // Legacy v1 mapping on read, without rewriting storage until an unrelated save writes canonical v2 back.
  const legacyAll = { mode: 'all', tabs: [{ tagId: 'legacy-tag', hiddenProductIds: [product.id] }] };
  f.db.prepare('UPDATE visitor_card_settings SET showcase=? WHERE merchant_id=?').run(JSON.stringify(legacyAll), f.merchant.id);
  const readLegacyAll = f.store.mobileGetVisitorCard(f.token);
  assert.deepEqual(readLegacyAll.showcase, allShowcase);
  assert.deepEqual(readLegacyAll.tags, [{ id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 1 }]);
  assert.equal(f.db.prepare('SELECT showcase FROM visitor_card_settings WHERE merchant_id=?').get(f.merchant.id).showcase, JSON.stringify(legacyAll));

  const legacyTag = f.store.saveTerm(f.merchant.id, 'tags', null, '旧标');
  const legacyProduct = f.store.saveProduct(f.merchant.id, null, { name: '旧标款', description: '', categoryId: '', mediaIds: [f.media.id], tagIds: [legacyTag.id] });
  const legacySelected = { mode: 'selected', tabs: [{ tagId: legacyTag.id, hiddenProductIds: [legacyProduct.id] }] };
  f.db.prepare('UPDATE visitor_card_settings SET showcase=? WHERE merchant_id=?').run(JSON.stringify(legacySelected), f.merchant.id);
  const emptySelected = { version: 2, columns: {
    new: { mode: 'selected', productIds: [] }, hot: { mode: 'selected', productIds: [] } } };
  assert.deepEqual(f.store.mobileGetVisitorCard(f.token).showcase, emptySelected);
  const writtenBack = f.store.mobileSaveVisitorCard(f.token, { posterStyle: 'gallery' });
  assert.deepEqual(writtenBack.showcase, emptySelected);
  assert.equal(writtenBack.posterStyle, 'gallery');
  assert.deepEqual(JSON.parse(f.db.prepare('SELECT showcase FROM visitor_card_settings WHERE merchant_id=?').get(f.merchant.id).showcase), emptySelected);

  const legacyVisible = { mode: 'selected', tabs: [
    { tagId: legacyTag.id, hiddenProductIds: [] }, { tagId: 'missing', hiddenProductIds: [] }] };
  f.db.prepare('UPDATE visitor_card_settings SET showcase=? WHERE merchant_id=?').run(JSON.stringify(legacyVisible), f.merchant.id);
  const mappedVisible = f.store.mobileGetVisitorCard(f.token);
  const expectedOrder = f.store.listVisitorProducts(initial.slug, { tagId: 'new' }).items.map(item => item.id);
  assert.deepEqual(expectedOrder, [legacyProduct.id]);
  assert.deepEqual(mappedVisible.showcase.columns.new.productIds, expectedOrder);
  assert.deepEqual(mappedVisible.showcase.columns.hot, { mode: 'selected', productIds: [] });
});
