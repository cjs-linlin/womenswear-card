import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createProductionHarness } from '../support/cloudbase-pg-production-harness.mjs';
import { VISITOR_STORE_METHODS } from '../../src/server/storage/contracts.mjs';
import { VISITOR_TOKEN_PATTERN, VISITOR_UNLOCK_LIFETIME_MS } from '../../src/server/storage/domain/visitor-h5.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5QAAAABJRU5ErkJggg==', 'base64');
const MP4 = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d646174', 'hex');
const PASSWORD = 'Synthetic-visitor-runtime-2026!';
const COOKIE = 'card_admin_session';
const CUSTOM_FIELDS = [
  { id: 'name', label: '您的称呼', required: true },
  { id: 'wechat', label: '微信号', required: false },
  { id: 'channel', label: '采购渠道', required: true },
  { id: 'company', label: '公司名称', required: false },
];
const digest = value => createHash('sha256').update(value).digest('hex');

async function expectError(fn, code, status) {
  let caught;
  try { await fn(); } catch (error) { caught = error; }
  assert.ok(caught, `expected error ${code}`);
  assert.equal(caught.code, code, caught.message);
  if (status !== undefined) assert.equal(caught.status, status, caught.message);
  return caught;
}

async function fixture(t, { wecomFetch, now }) {
  const h = await createProductionHarness(t, {
    now: now ?? (() => Date.now()),
    environment: { CARD_NOTIFICATION_SEND_ENABLED: '1' },
  });
  const s = await h.createServices({ wecomFetch });
  const adminLogin = await s.adminAuth.login({
    username: h.environment.ADMIN_USERNAME, password: h.environment.ADMIN_PASSWORD,
  });
  const adminActor = s.httpActor({
    url: '/api/admin/merchants', headers: { cookie: `${COOKIE}=${adminLogin.token}` },
  });
  const admin = fn => s.runRequest(adminActor, fn);
  const worker = fn => s.runWorker(fn);
  const publicCall = fn => s.runRequest({ kind: 'public' }, fn);
  return { h, s, admin, worker, publicCall };
}

function fakeWecomFetch(deliveries) {
  return async (url, init = {}) => {
    deliveries.push({ url: String(url), method: init.method, body: JSON.parse(init.body) });
    return Response.json({ errcode: 0, errmsg: 'ok' });
  };
}

test('visitor runtime extension and mobile APIs work over real PG RPC with fake WeCom fetch and restart persistence', async t => {
  let clock = Date.parse('2026-12-15T04:00:00.000Z');
  const deliveries = [];
  const fakeFetch = fakeWecomFetch(deliveries);
  const { h, s, admin, worker, publicCall } = await fixture(t, { wecomFetch: fakeFetch, now: () => clock });
  assert.equal(s.ready, true);
  assert.ok(VISITOR_STORE_METHODS.every(name => typeof s.store[name] === 'function'));
  for (const name of VISITOR_STORE_METHODS) assert.ok(s.capabilities.implemented.includes(name), name);
  assert.ok(VISITOR_STORE_METHODS.includes('getVisitorShowcase'));
  assert.ok(VISITOR_STORE_METHODS.includes('saveVisitorShowcase'));

  const merchantA = await admin(() => s.store.createMerchant('合成访客商家A'));
  const merchantB = await admin(() => s.store.createMerchant('合成访客商家B'));
  await admin(() => s.store.setMobileCredentials(merchantA.id, { phone: '13800000201', password: PASSWORD }));
  await admin(() => s.store.setMobileCredentials(merchantB.id, { phone: '13900000202', password: PASSWORD }));
  const loginA = await publicCall(() => s.store.mobileLogin({ phone: '13800000201', password: PASSWORD }));
  const loginB = await publicCall(() => s.store.mobileLogin({ phone: '13900000202', password: PASSWORD }));
  const tokenA = loginA.token, tokenB = loginB.token;

  const cardA0 = await s.store.mobileGetVisitorCard(tokenA);
  assert.match(cardA0.slug, /^[A-Za-z0-9_-]{8,32}$/);
  assert.deepEqual(cardA0.tags, [
    { id: 'new', name: '新款', count: 0 },
    { id: 'hot', name: '热销', count: 0 },
  ]);
  assert.equal(cardA0.posterStyle, 'minimal');
  assert.equal(cardA0.accessEnabled, true);
  assert.deepEqual(cardA0.showcase, {
    version: 2,
    columns: {
      new: { mode: 'all', productIds: [] },
      hot: { mode: 'all', productIds: [] },
    },
  });
  assert.equal(cardA0.questionnaire.fields.length, 3);
  const cardB = await s.store.mobileGetVisitorCard(tokenB);
  assert.notEqual(cardB.slug, cardA0.slug);
  assert.equal((await s.store.mobileGetVisitorCard(tokenA)).slug, cardA0.slug);

  // Admin per-account columns: default read, strict validation, rename immediately visible only for that account.
  assert.deepEqual(await admin(() => s.store.getVisitorShowcase(merchantA.id)), {
    columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }],
  });
  assert.deepEqual(await admin(() => s.store.getVisitorShowcase(merchantB.id)), {
    columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }],
  });
  await expectError(() => publicCall(() => s.store.getVisitorShowcase(merchantA.id)), 'admin_session_required', 401);
  await expectError(() => publicCall(() => s.store.saveVisitorShowcase(merchantA.id, {
    columns: [{ id: 'new', name: '其它' }, { id: 'hot', name: '热销' }],
  })), 'admin_session_required', 401);
  for (const badMerchantId of ['', 'bad id', 'x'.repeat(129), null, undefined, 123]) {
    await expectError(() => admin(() => s.store.getVisitorShowcase(badMerchantId)), 'merchant_not_found', 404);
    await expectError(() => admin(() => s.store.saveVisitorShowcase(badMerchantId, {
      columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }],
    })), 'merchant_not_found', 404);
  }
  await expectError(() => admin(() => s.store.getVisitorShowcase('merchant-missing')), 'merchant_not_found', 404);
  await expectError(() => admin(() => s.store.saveVisitorShowcase('merchant-missing', {
    columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }],
  })), 'merchant_not_found', 404);
  await expectError(() => admin(() => s.store.saveVisitorShowcase(merchantA.id, {
    columns: [{ id: 'hot', name: '热销' }, { id: 'new', name: '新款' }],
  })), 'invalid_visitor_showcase', 400);
  await expectError(() => admin(() => s.store.saveVisitorShowcase(merchantA.id, {
    columns: [{ id: 'new', name: '   ' }, { id: 'hot', name: '热销' }],
  })), 'visitor_showcase_name_invalid', 400);
  await expectError(() => admin(() => s.store.saveVisitorShowcase(merchantA.id, {
    columns: [{ id: 'new', name: 'New' }, { id: 'hot', name: 'new' }],
  })), 'visitor_showcase_name_duplicate', 400);
  assert.deepEqual(await admin(() => s.store.saveVisitorShowcase(merchantA.id, {
    columns: [{ id: 'new', name: ' 上新 ' }, { id: 'hot', name: '热卖' }],
  })), {
    columns: [{ id: 'new', name: '上新' }, { id: 'hot', name: '热卖' }],
  });
  assert.deepEqual(await admin(() => s.store.getVisitorShowcase(merchantA.id)), {
    columns: [{ id: 'new', name: '上新' }, { id: 'hot', name: '热卖' }],
  });
  assert.deepEqual(await admin(() => s.store.getVisitorShowcase(merchantB.id)), {
    columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }],
  });
  assert.deepEqual((await s.store.mobileGetVisitorCard(tokenA)).tags, [
    { id: 'new', name: '上新', count: 0 },
    { id: 'hot', name: '热卖', count: 0 },
  ]);
  assert.deepEqual((await s.store.mobileGetVisitorCard(tokenB)).tags, [
    { id: 'new', name: '新款', count: 0 },
    { id: 'hot', name: '热销', count: 0 },
  ]);
  assert.deepEqual(await admin(() => s.store.saveVisitorShowcase(merchantB.id, {
    columns: [{ id: 'new', name: 'B上新' }, { id: 'hot', name: 'B热卖' }],
  })), {
    columns: [{ id: 'new', name: 'B上新' }, { id: 'hot', name: 'B热卖' }],
  });
  assert.deepEqual(await admin(() => s.store.getVisitorShowcase(merchantA.id)), {
    columns: [{ id: 'new', name: '上新' }, { id: 'hot', name: '热卖' }],
  });
  // Legacy global table stays untouched and is not read by showcase APIs.
  assert.deepEqual((await h.db.query(
    'SELECT id,columns FROM card_app.visitor_showcase_settings ORDER BY id')).rows, [{
    id: 1, columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }],
  }]);

  // Legacy tags stay read-only and writes are frozen with a clear 403.
  const tagA = { id: 'tag-runtime-1', name: 'Alpha' };
  await h.db.query(`INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES($1,'tag',$2,$3)`,
    [merchantA.id, tagA.id, tagA.name]);
  await expectError(() => s.store.mobileSaveTag(tokenA, null, ' Alpha '), 'tag_write_disabled', 403);
  await expectError(() => s.store.mobileSaveTag(tokenA, null, '   '), 'tag_write_disabled', 403);
  await expectError(() => s.store.mobileSaveTag(tokenA, tagA.id, 'Beta'), 'tag_write_disabled', 403);
  await expectError(() => s.store.mobileSaveTag('bad-token', null, 'Alpha'), 'mobile_session_required', 401);

  const productMedia = await s.store.mobileUploadMedia(tokenA, { kind: 'image', bytes: PNG });
  const homeMedia = await s.store.mobileUploadMedia(tokenA, { kind: 'image', bytes: PNG });
  const qrMedia = await s.store.mobileUploadMedia(tokenA, { kind: 'image', bytes: PNG });
  const hiddenMedia = await s.store.mobileUploadMedia(tokenA, { kind: 'image', bytes: PNG });
  const factoryVideo = await s.store.mobileUploadMedia(tokenA, {
    kind: 'video', bytes: MP4, contentType: 'video/mp4', posterBytes: PNG,
  });
  const factoryImage = await s.store.mobileUploadMedia(tokenA, { kind: 'image', bytes: PNG });
  const silentVideo = await s.store.mobileUploadMedia(tokenA, { kind: 'video', bytes: MP4, contentType: 'video/mp4' });
  const p1 = await s.store.mobileSaveProduct(tokenA, null, {
    name: ' 款式一 ', description: ' 描述一 ', categoryId: '', mediaIds: [productMedia.id], tagIds: [tagA.id],
  });
  const hidden = await s.store.mobileSaveProduct(tokenA, null, {
    name: '隐藏款', description: '描述隐藏', categoryId: '', mediaIds: [hiddenMedia.id], tagIds: [tagA.id],
  });
  await s.store.mobileSaveContact(tokenA, {
    schemaVersion: 2, name: '联系人甲', phone: '13800000000', address: '合成地址',
    qrMediaId: qrMedia.id, wechatId: 'wx-runtime-a',
  });
  const homeA = await s.store.mobileGetHome(tokenA);
  const afterHero = await s.store.mobileSaveHomeModule(tokenA, 'hero', {
    expectedDataVersion: homeA.dataVersion,
    module: { ...homeA.home.modules.hero, enabled: true, name: '品牌A',
      englishName: 'Brand A', slogan: '口号', description: '品牌简介', mediaIds: [homeMedia.id] },
  });
  const factorySaved = await s.store.mobileSaveHomeModule(tokenA, 'factory', {
    expectedDataVersion: afterHero.dataVersion,
    module: { enabled: true, title: '工厂实力', description: '合成工厂', mediaIds: [factoryVideo.id, factoryImage.id] },
  });
  assert.deepEqual(factorySaved.home.modules.factory.mediaIds, [factoryVideo.id, factoryImage.id]);
  await expectError(() => s.store.mobileSaveHomeModule(tokenA, 'factory', {
    expectedDataVersion: factorySaved.dataVersion,
    module: { enabled: true, title: '工厂实力', description: '', mediaIds: [factoryVideo.id, silentVideo.id] },
  }), 'business_rpc_invalid', 400);
  await expectError(() => s.store.mobileSaveHomeModule(tokenA, 'factory', {
    expectedDataVersion: factorySaved.dataVersion,
    module: { enabled: true, title: '工厂实力', description: '', mediaIds: [factoryVideo.id, factoryImage.id, homeMedia.id, qrMedia.id] },
  }), 'invalid_input', 400);
  const savedShowcase = {
    version: 2,
    columns: {
      new: { mode: 'selected', productIds: [p1.product.id] },
      hot: { mode: 'selected', productIds: [] },
    },
  };
  const savedCard = await s.store.mobileSaveVisitorCard(tokenA, {
    posterStyle: 'gallery', showcase: savedShowcase,
  });
  assert.equal(savedCard.posterStyle, 'gallery');
  assert.deepEqual(savedCard.showcase, savedShowcase);
  assert.deepEqual(savedCard.tags, [
    { id: 'new', name: '上新', count: 1 },
    { id: 'hot', name: '热卖', count: 0 },
  ]);
  await expectError(() => s.store.mobileSaveVisitorCard(tokenA, {}), 'invalid_input', 400);
  await expectError(() => s.store.mobileSaveVisitorCard(tokenA, { posterStyle: 'huge' }), 'invalid_input', 400);
  await expectError(() => s.store.mobileSaveVisitorCard(tokenA, {
    showcase: { mode: 'selected', tabs: [{ tagId: tagA.id, hiddenProductIds: [] }] },
  }), 'invalid_input', 400);
  await expectError(() => s.store.mobileSaveVisitorCard(tokenA, {
    showcase: { version: 2, columns: { new: { mode: 'selected', productIds: ['missing'] }, hot: { mode: 'selected', productIds: [] } } },
  }), 'invalid_input', 400);
  await expectError(() => s.store.mobileSaveVisitorCard(tokenA, {
    showcase: { version: 2, columns: { new: { mode: 'all', productIds: ['mp'] }, hot: { mode: 'selected', productIds: [] } } },
  }), 'invalid_input', 400);
  const savedQuestionnaire = await s.store.mobileSaveVisitorQuestionnaire(tokenA, { enabled: true, fields: CUSTOM_FIELDS });
  assert.deepEqual(savedQuestionnaire.questionnaire, { enabled: true, fields: CUSTOM_FIELDS });
  await expectError(() => s.store.mobileSaveVisitorQuestionnaire(tokenA, {
    enabled: true, fields: [{ id: 'a', label: 'Same', required: true }, { id: 'b', label: 'same', required: false }],
  }), 'visitor_questionnaire_invalid', 400);
  assert.deepEqual((await s.store.mobileListTags(tokenA)).items, [{ id: tagA.id, name: 'Alpha', count: 2 }]);
  assert.deepEqual((await s.store.mobileListTags(tokenB)).items, []);

  // Public reads are realtime and only expose visible products/media.
  const overview = await publicCall(() => s.store.getVisitorOverview(cardA0.slug));
  assert.ok(h.requests.some(r => r.path.endsWith('/card_visitor_v1_read')
    && r.params?.p_args?.operation === 'overview'));
  assert.equal(overview.slug, cardA0.slug);
  assert.equal(overview.posterStyle, 'gallery');
  assert.equal(overview.merchantName, '品牌A');
  assert.deepEqual(overview.tags, [
    { id: 'new', name: '上新', count: 1 },
    { id: 'hot', name: '热卖', count: 0 },
  ]);
  assert.deepEqual(overview.assets.find(asset => asset.id === factoryVideo.id), {
    id: factoryVideo.id, kind: 'video', contentType: 'video/mp4', bytes: MP4.length, hasPoster: true,
  });
  assert.deepEqual(overview.assets.find(asset => asset.id === factoryImage.id), {
    id: factoryImage.id, kind: 'image', contentType: 'image/png', bytes: PNG.length, hasPoster: false,
  });
  assert.equal(overview.assets.some(asset => asset.id === hiddenMedia.id), false);
  assert.equal(overview.contactLocked, true);
  assert.deepEqual(overview.questionnaire, { enabled: true, fields: CUSTOM_FIELDS });
  const overviewB = await publicCall(() => s.store.getVisitorOverview(cardB.slug));
  assert.deepEqual(overviewB.tags, [
    { id: 'new', name: 'B上新', count: 0 },
    { id: 'hot', name: 'B热卖', count: 0 },
  ]);
  const products = await publicCall(() => s.store.listVisitorProducts(cardA0.slug, { limit: 10 }));
  assert.equal(products.tagId, 'new');
  assert.equal(products.total, 1);
  assert.deepEqual(products.items.map(item => item.id), [p1.product.id]);
  assert.equal(products.items[0].name, '款式一');
  assert.deepEqual(products.items[0].tagIds, [tagA.id]);
  const emptyProducts = await publicCall(() => s.store.listVisitorProducts(cardA0.slug, { tagId: 'hot' }));
  assert.equal(emptyProducts.tagId, 'hot');
  assert.equal(emptyProducts.total, 0);
  assert.deepEqual(emptyProducts.items, []);
  await expectError(() => s.store.listVisitorProducts(cardA0.slug, { unknown: '1' }), 'invalid_input', 400);
  await expectError(() => s.store.listVisitorProducts(cardA0.slug, { tagId: 'missing-tag' }), 'invalid_input', 400);
  await expectError(() => s.store.listVisitorProducts(cardA0.slug, { tagId: tagA.id }), 'invalid_input', 400);
  const locked = await publicCall(() => s.store.getVisitorContact(cardA0.slug, null));
  assert.deepEqual(locked, { locked: true, questionnaire: { enabled: true, fields: CUSTOM_FIELDS } });
  const media = await publicCall(() => s.store.getVisitorMedia(cardA0.slug, productMedia.id, null));
  assert.deepEqual(media.content, PNG);
  assert.equal(media.bytes, PNG.length);
  assert.equal(media.contentType, 'image/png');
  assert.deepEqual((await publicCall(() => s.store.getVisitorMedia(cardA0.slug, homeMedia.id, null))).content, PNG);
  assert.deepEqual(await publicCall(() => s.store.getVisitorMedia(cardA0.slug, factoryVideo.id, null)),
    { contentType: 'video/mp4', bytes: MP4.length, content: MP4 });
  assert.deepEqual(await publicCall(() => s.store.getVisitorMediaPoster(cardA0.slug, factoryVideo.id, null)),
    { contentType: 'image/png', bytes: PNG.length, content: PNG });
  await expectError(() => s.store.getVisitorMediaPoster(cardA0.slug, factoryImage.id, null), 'visitor_media_not_found', 404);
  await expectError(() => s.store.getVisitorMediaPoster(cardA0.slug, silentVideo.id, null), 'visitor_media_not_found', 404);
  assert.deepEqual(await s.store.mobileGetMediaPoster(tokenA, factoryVideo.id),
    { contentType: 'image/png', bytes: PNG.length, content: PNG });
  await expectError(() => s.store.getVisitorMedia(cardA0.slug, hiddenMedia.id, null), 'visitor_media_not_found', 404);
  await expectError(() => s.store.getVisitorMedia(cardA0.slug, qrMedia.id, null), 'visitor_media_not_found', 404);
  // Cross-tenant reads and bad tokens stay opaque.
  await expectError(() => s.store.getVisitorMedia(cardB.slug, qrMedia.id, null), 'visitor_media_not_found', 404);
  await expectError(() => s.store.getVisitorMedia(cardA0.slug, 'bad/media', null), 'visitor_media_not_found', 404);

  // Invalid answers rejected before any write.
  await expectError(() => s.store.submitVisitorQuestionnaire(cardA0.slug, { answers: { name: '王五' } }),
    'visitor_questionnaire_invalid', 400);
  await expectError(() => s.store.submitVisitorQuestionnaire(cardA0.slug, { answers: { name: '王五', channel: '展会', extra: 'x' } }),
    'visitor_questionnaire_invalid', 400);
  await expectError(() => s.store.submitVisitorQuestionnaire(cardA0.slug, { answers: {}, extra: 1 }),
    'invalid_input', 400);

  // Notification settings: only WeCom mode allowed, bind + test via fake fetch.
  assert.equal((await s.store.mobileGetNotificationSettings(tokenA)).status, 'unconfigured');
  await expectError(() => s.store.mobileSaveNotificationSettings(tokenA, {
    mode: 'simulated', enabled: true, groupName: '模拟',
  }), 'invalid_notification_settings', 400);
  const webhookKey = 'synthetic-runtime-not-a-real-key-123456';
  const webhookUrl = `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${webhookKey}`;
  await expectError(() => s.store.mobileSaveNotificationSettings(tokenA, {
    mode: 'wecom', enabled: true, groupName: '合成通知群', webhookUrl, revision: null,
  }), 'invalid_notification_settings', 400);
  const bound = await s.store.mobileSaveNotificationSettings(tokenA, {
    mode: 'wecom', enabled: false, groupName: '合成通知群', webhookUrl, revision: null,
  });
  assert.equal(bound.mode, 'wecom');
  assert.equal(bound.status, 'unverified');
  assert.equal(bound.enabled, false);
  assert.equal(bound.canBindWeCom, true);
  const tested = await s.store.mobileTestNotification(tokenA, bound.revision);
  assert.equal(tested.status, 'verified');
  assert.equal(tested.lastTestResult, 'succeeded');
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].url, webhookUrl);
  assert.equal(deliveries[0].method, 'POST');
  assert.equal(deliveries[0].body.msgtype, 'text');
  assert.match(deliveries[0].body.text.content, /名片工具 · 群通知测试/);
  assert.match(deliveries[0].body.text.content, /通道已连通/);
  assert.ok(!deliveries[0].body.text.content.includes('小程序'));
  const enabled = await s.store.mobileSaveNotificationSettings(tokenA, {
    mode: 'wecom', enabled: true, groupName: '合成通知群', revision: tested.revision,
  });
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.status, 'verified');
  assert.notEqual(enabled.revision, tested.revision);
  assert.equal((await s.store.mobileGetNotificationSettings(tokenA)).revision, enabled.revision);
  // Other tenant has no notification binding.
  assert.equal((await s.store.mobileGetNotificationSettings(tokenB)).status, 'unconfigured');

  // Without notification enabled in a fresh tenant, submit writes only lead + unlock.
  const unconfiguredSubmit = await s.store.submitVisitorQuestionnaire(cardB.slug, { answers: {
    name: '乙客户', wechat: 'wx-b', channel: '门店',
  } });
  assert.equal(unconfiguredSubmit.unlocked, true);
  assert.match(unconfiguredSubmit.token, VISITOR_TOKEN_PATTERN);
  assert.equal((await h.db.query("SELECT count(*)::int AS n FROM card_app.notification_outbox WHERE kind='lead'")).rows[0].n, 0);

  const otherMedia = await s.store.mobileUploadMedia(tokenB, { kind: 'image', bytes: PNG });
  const otherProduct = await s.store.mobileSaveProduct(tokenB, null, {
    name: '别家款', description: '别家描述', categoryId: '', mediaIds: [otherMedia.id], tagIds: [],
  });
  await expectError(() => s.store.submitVisitorQuestionnaire(cardA0.slug, {
    answers: { name: '王五', channel: '展会' }, favoriteProductIds: 'not-an-array',
  }), 'invalid_input', 400);
  const submitted = await s.store.submitVisitorQuestionnaire(cardA0.slug, {
    answers: { name: ' 王五 ', wechat: ' wx-syn ', channel: ' 展会 ', company: ' 合成公司 ' },
    favoriteProductIds: [otherProduct.product.id, p1.product.id, 'missing-product', 'bad id', p1.product.id],
  });
  assert.equal(submitted.unlocked, true);
  assert.match(submitted.token, VISITOR_TOKEN_PATTERN);
  assert.equal(Date.parse(submitted.expiresAt) >= clock + VISITOR_UNLOCK_LIFETIME_MS, true);
  assert.deepEqual(submitted.contact, {
    name: '联系人甲', phone: '13800000000', address: '合成地址', wechatId: 'wx-runtime-a', qrMediaId: qrMedia.id,
  });
  const unlockToken = submitted.token;
  assert.deepEqual(await publicCall(() => s.store.getVisitorContact(cardA0.slug, unlockToken)),
    { locked: false, contact: submitted.contact });
  assert.deepEqual(await publicCall(() => s.store.getVisitorContact(cardB.slug, unlockToken)),
    { locked: true, questionnaire: { enabled: true, fields: cardB.questionnaire.fields } });
  assert.deepEqual((await publicCall(() => s.store.getVisitorMedia(cardA0.slug, qrMedia.id, unlockToken))).content, PNG);
  await expectError(() => s.store.getVisitorMedia(cardA0.slug, qrMedia.id, 'A'.repeat(43)), 'visitor_media_not_found', 404);
  await expectError(() => s.store.getVisitorMedia(cardB.slug, qrMedia.id, unlockToken), 'visitor_media_not_found', 404);

  const outboxRows = await h.db.query(
    `SELECT id,visitor_lead_id,lead_id,state,mode,payload FROM card_app.notification_outbox WHERE kind='lead' ORDER BY id`,
  );
  assert.equal(outboxRows.rows.length, 1);
  assert.equal(outboxRows.rows[0].visitor_lead_id, outboxRows.rows[0].id.slice('lead:'.length));
  assert.equal(outboxRows.rows[0].lead_id, null);
  assert.equal(outboxRows.rows[0].state, 'pending');
  assert.equal(outboxRows.rows[0].mode, 'wecom');
  clock += 60_000;
  await worker(() => s.store.drainNotifications());
  await worker(() => s.store.drainNotifications());
  const leadDeliveries = deliveries.filter(item => item.body.text.content.includes('赵六') || item.body.text.content.includes('王五'));
  assert.equal(leadDeliveries.length, 1);
  assert.equal(leadDeliveries[0].url, webhookUrl);
  const message = leadDeliveries[0].body.text.content;
  assert.match(message, /品牌A/);
  assert.match(message, /公司名称：合成公司/);
  assert.match(message, /采购渠道：展会/);
  assert.match(message, /您的称呼：王五/);
  assert.ok(!message.includes('来访目的'));
  assert.ok(!message.includes('留言内容'));
  assert.ok(!message.includes('补充信息'));
  assert.ok(!message.includes('未填写'));
  assert.match(message, /意向款式：款式一$/);
  assert.ok(!message.includes('别家款'));
  assert.ok(!message.includes('missing-product'));
  assert.equal((await h.db.query(
    `SELECT state,payload FROM card_app.notification_outbox WHERE visitor_lead_id IS NOT NULL`,
  )).rows[0].state, 'delivered');

  // Hidden/archived/disabled rules stay realtime through the runtime extension.
  await s.store.mobileSaveProduct(tokenA, p1.product.id, {
    name: '款式一', description: '描述一', categoryId: '', mediaIds: [productMedia.id], tagIds: [tagA.id],
  });
  await s.store.mobileSetProductArchived(tokenA, p1.product.id, true);
  assert.equal((await publicCall(() => s.store.listVisitorProducts(cardA0.slug, {}))).total, 0);
  await expectError(() => s.store.getVisitorMedia(cardA0.slug, productMedia.id, null), 'visitor_media_not_found', 404);
  await s.store.mobileSetProductArchived(tokenA, p1.product.id, false);
  assert.equal((await publicCall(() => s.store.listVisitorProducts(cardA0.slug, {}))).total, 1);
  await s.store.mobileSaveVisitorCard(tokenA, { accessEnabled: false });
  await expectError(() => s.store.getVisitorOverview(cardA0.slug), 'visitor_card_not_found', 404);
  await expectError(() => s.store.getVisitorMedia(cardA0.slug, productMedia.id, unlockToken), 'visitor_card_not_found', 404);
  await s.store.mobileSaveVisitorCard(tokenA, { accessEnabled: true });
  assert.equal((await publicCall(() => s.store.getVisitorOverview(cardA0.slug))).slug, cardA0.slug);
  assert.deepEqual((await s.store.mobileGetVisitorCard(tokenA)).showcase, savedShowcase);
  // Token expires after seven days.
  clock += VISITOR_UNLOCK_LIFETIME_MS + 60_000;
  assert.equal((await publicCall(() => s.store.getVisitorContact(cardA0.slug, unlockToken))).locked, true);
  await expectError(() => s.store.getVisitorMedia(cardA0.slug, qrMedia.id, unlockToken), 'visitor_media_not_found', 404);

  // Restart persistence: close runtime, open a fresh one on the same database and private bucket.
  await s.close();
  const s2 = await h.createServices({ wecomFetch: fakeFetch });
  const adminLogin2 = await s2.adminAuth.login({
    username: h.environment.ADMIN_USERNAME, password: h.environment.ADMIN_PASSWORD,
  });
  assert.ok(adminLogin2.token);
  const cardAfterRestart = await s2.store.mobileGetVisitorCard(tokenA);
  assert.equal(cardAfterRestart.slug, cardA0.slug);
  assert.equal(cardAfterRestart.posterStyle, 'gallery');
  assert.deepEqual(cardAfterRestart.showcase, savedShowcase);
  assert.deepEqual(cardAfterRestart.tags, [
    { id: 'new', name: '上新', count: 1 },
    { id: 'hot', name: '热卖', count: 0 },
  ]);
  assert.deepEqual(cardAfterRestart.questionnaire, { enabled: true, fields: CUSTOM_FIELDS });
  assert.equal(cardAfterRestart.accessEnabled, true);
  const overviewAfterRestart = await s2.runRequest({ kind: 'public' }, () => s2.store.getVisitorOverview(cardA0.slug));
  assert.equal(overviewAfterRestart.slug, cardA0.slug);
  const productAfterRestart = await s2.runRequest({ kind: 'public' }, () => s2.store.listVisitorProducts(cardA0.slug, {}));
  assert.equal(productAfterRestart.total, 1);
  const mediaAfterRestart = await s2.runRequest({ kind: 'public' }, () => s2.store.getVisitorMedia(cardA0.slug, productMedia.id, null));
  assert.deepEqual(mediaAfterRestart.content, PNG);
  const settingsAfter = await s2.store.mobileGetNotificationSettings(tokenA);
  assert.equal(settingsAfter.status, 'verified');
  assert.equal(settingsAfter.revision, enabled.revision);
  assert.equal((await s2.store.mobileListTags(tokenA)).items[0].count, 2);
  const leadsAfter = await h.db.query('SELECT count(*)::int AS n FROM card_app.visitor_h5_leads');
  assert.equal(leadsAfter.rows[0].n, 2);
  const unlocksAfter = await h.db.query('SELECT count(*)::int AS n FROM card_app.visitor_h5_unlocks');
  assert.equal(unlocksAfter.rows[0].n, 2);
  assert.equal((await s2.runRequest({ kind: 'public' }, () => s2.store.getVisitorContact(cardA0.slug, unlockToken))).locked, true);
  assert.equal(deliveries.filter(item => item.body.text.content.includes('名片工具 · 新留言')).length, 1);
  assert.equal(deliveries.every(item => item.url.startsWith('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=')), true);
  assert.equal(h.objects.size >= 4, true);
});
