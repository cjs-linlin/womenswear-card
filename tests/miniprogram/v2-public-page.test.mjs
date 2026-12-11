import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mountPage, installWx, event, until, deferred } from './scene-harness.mjs';
import { sceneFixture } from './scene-fixture.mjs';
const require = createRequire(import.meta.url);
const { homePreviewProjection } = require('../../src/miniprogram/pages/card/v2');
const { resolveUiConfigV2 } = require('../../src/miniprogram/lib/ui-config');

function projection(patch = {}) {
  return { schemaVersion: 2, revision: 'revision-one', uiConfig: resolveUiConfigV2('merchant'),
    company: { name: '合成品牌', home: { schemaVersion: 2, moduleOrder: ['hero'], modules: { hero: { enabled: true, name: '合成品牌', mediaIds: ['hero'] } } } },
    assets: [{ id: 'hero', kind: 'image' }, { id: 'cover', kind: 'image' }, { id: 'detail', kind: 'image' }],
    products: [{ id: 'p1', name: '合成款式', sku: ' S01 ', mediaIds: ['cover', 'detail'], tagNames: [] }],
    contact: { locked: true }, publicGroups: [{ id: 'g1', name: '当季', productIds: ['p1'] }], showTabs: false, ...patch };
}
function page() {
  const p = mountPage('pages/card/index.js'); p.live = true; p.publicationEpoch = Symbol(); p.cardToken = 'a'.repeat(43); p.data.mode = 'guest'; return p;
}
test('v2 owner config unwraps the API envelope, preserves subtitles/groups and ignores late account reads', async t => {
  const pending = deferred();
  installWx(t, () => pending.promise);
  const p = mountPage('pages/index/index.js'); p.live = true; p.workspaceEpoch = Symbol(); p.merchantId = 'one'; p.sessionToken = 'old'; p.data.workspace = true;
  const reading = p.loadUiConfig(); p.merchantId = 'two'; p.sessionToken = 'new';
  pending.resolve({ schemaVersion: 2, dataVersion: 2, config: { tabs: { company: '旧账户' } } }); await reading;
  assert.notEqual(p.data.uiConfig.tabs.company, '旧账户');
  const config = { tabs: { company: '定制介绍' }, showcase: { showCode: false }, homeModules: { business: { subtitleEn: 'CUSTOM ENGLISH' } }, catalogPublicGroups: [{ id: 'current', name: '当季', enabled: true, order: 0 }] };
  installWx(t, () => ({ schemaVersion: 2, dataVersion: 3, config })); await p.loadUiConfig();
  assert.equal(p.data.uiConfig.tabs.company, '定制介绍'); assert.equal(p.data.uiConfig.showcase.showCode, false);
  assert.equal(p.data.uiConfig.homeModules.business.subtitleEn, 'CUSTOM ENGLISH'); assert.equal(p.data.uiConfig.catalogPublicGroups[0].name, '当季');
});
test('v2 landing downloads only published home images; catalog detail images remain on demand', async t => {
  const { calls } = installWx(t, () => ({})); const p = page(); p.applyProjection(projection());
  await p.loadCompanyCovers();
  assert.deepEqual(calls.filter(call => call.method === 'DOWNLOAD').map(call => call.path.split('/').pop()), ['hero']);
  // Album covers wait for the album tab, and detail images wait for detail entry.
  assert.equal(calls.some(call => call.path.includes('/detail')), false);
  assert.deepEqual(p.data.homeView.moduleOrder, ['hero']); assert.equal(p.data.companyView, null);
  assert.equal(p.data.tabs[1].label, '画册'); assert.equal(p.data.contactCardView.locked, true);
  p.onUnload();
});
test('v2 favorites persist per frozen card revision, copy only visible codes and consult from the same contact tab', async t => {
  const { storage } = installWx(t, () => ({})); const p = page(); p.applyProjection(projection());
  p.toggleLike(event({ id: 'p1' })); assert.deepEqual(p.getFavoriteProducts().map(row => row.id), ['p1']);
  let copied; wx.setClipboardData = options => { copied = options.data; }; p.copyFavoriteCodes(); assert.equal(copied, 'S01');
  p.setData({ selectedTab: 'contact', detailKind: 'product', detail: p.data.card.products[0] });
  p.refreshContact = async () => {}; p.consultDetail();
  assert.equal(p.data.detailKind, ''); assert.equal(p.data.questionnaireOpen, true); assert.deepEqual(p.data.intentProductIds, ['p1']);
  p.closeQuestionnaire(); p.applyProjection(projection({ revision: 'revision-two' }));
  assert.deepEqual(p.getFavoriteProducts(), []); assert.equal(storage.size, 2);
  p.setData({ uiConfig: resolveUiConfigV2('personal') }); copied = undefined; p.copyFavoriteCodes(); assert.equal(copied, undefined); p.onUnload();
});
test('home draft preview remains local, read-only, allowlisted and never publishes or creates a lead', async t => {
  const { calls } = installWx(t, () => assert.fail('No remote API expected'));
  const context = { source: 'home', merchantId: 'one', sessionToken: 'private-token', draft: { schemaVersion: 2, name: '预览' },
    uiConfig: resolveUiConfigV2(), homeRecord: { home: projection().company.home, assets: [{ id: 'hero', kind: 'image', src: '/isolated/hero.jpg', internalNote: 'private' }], internalNote: 'private' } };
  const p = page(); p.data.mode = 'preview'; p.previewContext = context; p.data.homePreview = true;
  const result = await p.getProjection(); assert.deepEqual(result, homePreviewProjection(context)); assert.equal(JSON.stringify(result).includes('private'), false);
  p.applyProjection(result); p.v2Contact(); p.v2Unlock();
  assert.equal(p.data.questionnaireOpen, false); assert.equal(calls.length, 0); assert.equal(p.data.canShare, false); p.onUnload();
});
test('v2 guest follows the real isolated publish/contact contract and template deletion preserves its old link', async t => {
  const f = await sceneFixture(t), owner = await f.create('merchant'), seed = await f.seed(owner);
  await owner.request('/company/questionnaire', { method: 'PUT', body: { schemaVersion: 2, questions: [{ id: 'contact', title: '联系方式', type: 'text', required: true, visible: true, placeholder: '手机或微信', options: [] }] } });
  const sections = Object.fromEntries(['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'].map(id => [id, { selected: id === 'hero' }]));
  const template = await owner.request('/cards/templates', { method: 'POST', status: 201, body: { schemaVersion: 2, name: '全新名片', sections, publicGroupSelections: [{ groupId: '', productIds: [seed.product.id] }], displayLimit: 1 } });
  const published = await owner.request(`/cards/templates/${template.id}/publish`, { method: 'POST' });
  const { calls } = f.bridge(); const p = mountPage('pages/card/index.js'); await p.onLoad({ card: published.card });
  assert.equal(p.data.error, ''); assert.equal(p.data.card.schemaVersion, 2); assert.deepEqual(p.data.homeView.moduleOrder, ['hero']);
  p.toggleLike(event({ id: seed.product.id })); p.v2Contact(); await p.refreshContact(); p.v2Unlock();
  assert.equal(p.data.contact.locked, true); await p.submitQuestionnaire(); assert.match(p.data.questionnaireError, /联系方式/);
  p.setQuestionAnswer('contact', 'synthetic-wechat'); await p.submitQuestionnaire();
  assert.equal(p.data.contact.locked, false); assert.equal(p.data.contactCardView.wechatId, '');
  assert.equal(f.inspector.prepare('SELECT COUNT(*) AS n FROM card_leads').get().n, 1);
  assert.equal(calls.some(call => call.path.includes('/api/merchants/')), false);
  await owner.request(`/cards/templates/${template.id}`, { method: 'DELETE' });
  assert.equal((await f.http('/api/cards/' + published.card)).revision, published.revision); p.onUnload();
});
