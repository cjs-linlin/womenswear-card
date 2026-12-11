import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { resolveUiConfig as serverConfig } from '../../src/server/local-ui-config.mjs';
import { mountPage, mountComponent, installWx, event, deferred, until } from './scene-harness.mjs';

const require = createRequire(import.meta.url);
const { resolveUiConfig, resolveUiConfigV2, configFor, navigationTabs } = require('../../src/miniprogram/lib/ui-config.js');
const { makeDraft, makeCompanyView, configuredModules } = require('../../src/miniprogram/pages/enterprise/model.js');
const company = () => ({ name: '合成资料', englishName: 'SAMPLE', slogan: '合成简介', description: '已有正文',
  intro: { enabled: true, mediaIds: [] }, services: { enabled: true, items: [] }, series: { enabled: true, items: [] },
  cases: { enabled: true, items: [] }, qualifications: { enabled: true, items: [] }, assets: [] });
const projection = (uiConfig, extra = {}) => ({ revision: 'same-revision', company: company(), uiConfig,
  contact: { locked: true, maskedPhone: '138****0000' }, assets: [], products: [], productCount: 0, ...extra });

test('mini defaults and per-field validation match the server schema, including legacy and malformed configurations', () => {
  const inputs = [undefined, null, '', '{}', 'invalid', [], true, { unknown: {} },
    { tabs: { company: '  自定义  ', products: '名'.repeat(21), contact: '🪪'.repeat(20) },
      introModules: { intro: '', services: '🪪'.repeat(21) }, showcase: { showCode: 'false', codeLabel: '编码', codePlaceholder: 'x'.repeat(101) },
      contact: { cardStyle: 'unknown', questionnaireMode: 'optional' } },
    JSON.parse('{"__proto__":{"tabs":{"company":"污染"}},"tabs":{"__proto__":"污染","company":"首页"}}'),
    Object.create({ tabs: { company: '不可信原型' } }),
  ];
  for (const scene of [undefined, '', 'unknown', 'merchant', 'personal']) {
    for (const raw of inputs) assert.deepEqual(resolveUiConfig(scene, raw), serverConfig(scene, raw));
  }
  const first = resolveUiConfig('personal');
  first.tabs.company = '不可污染默认';
  assert.deepEqual(resolveUiConfig('personal'), serverConfig('personal'));
  assert.equal(configFor(null).contact.questionnaireMode, 'required');
  assert.deepEqual(configFor({ uiConfig: serverConfig('personal') }), serverConfig('personal'));
  assert.deepEqual(navigationTabs(first).map(tab => tab.id), ['company', 'products', 'contact']);
  assert.deepEqual(navigationTabs(null, true).map(tab => tab.id), ['company', 'products', 'contact', 'cards']);
});

test('section titles survive a full profile draft, including explicit blanks, and all views share title precedence', () => {
  const original = company();
  original.intro.title = '';
  original.services.title = '  手工标题  ';
  original.series.items = [{ id: 'item', title: '旧作品', description: '', mediaIds: [] }];
  original.qualifications.items = [{ id: 'hidden-empty', title: '缺图材料', mediaIds: [] }];
  const config = resolveUiConfig('personal', { introModules: { series: '我的精选' } });
  const draft = makeDraft(original);
  assert.equal(draft.intro.title, '');
  assert.equal(draft.services.title, original.services.title);
  assert.equal(Object.hasOwn(draft.series, 'title'), false);
  draft.series.items[0].mediaIds.push('new');
  assert.deepEqual(original.series.items[0].mediaIds, []);
  const view = makeCompanyView(original, {}, config);
  assert.equal(view.titles.intro, '关于我');
  assert.equal(view.titles.services, '手工标题');
  assert.equal(view.groups[0].title, '我的精选');
  assert.deepEqual(view.qualifications, []);
  assert.equal(view.description, '已有正文');
  assert.deepEqual(configuredModules(original, config).map(module => module.title), Object.values(view.titles));
  assert.equal(makeCompanyView({ name: '旧卡' }).name, '旧卡');
});

test('workbench ignores late profile responses across accounts and clears configuration on access loss', async t => {
  const delayed = deferred();
  installWx(t, call => call.path.includes('/old/') ? delayed.promise : company());
  const page = mountPage('pages/index/index.js');
  page.live = true;
  page.sessionToken = 'old-token';
  const oldLoad = page.enterWorkspace('old', { sceneType: 'personal', uiConfig: resolveUiConfig('personal') });
  await until(() => page.data.companyLoading);
  page.sessionToken = 'new-token';
  await page.enterWorkspace('new', { sceneType: 'merchant' });
  assert.equal(page.data.tabs[0].label, '介绍');
  delayed.resolve({ ...company(), name: '不得回填', uiConfig: resolveUiConfig('personal') });
  await oldLoad;
  assert.equal(page.data.company.name, '合成资料');
  assert.equal(page.data.activeMerchantId, 'new');
  assert.equal(page.data.uiConfig.contact.questionnaireMode, 'required');
  await page.acceptSession({ token: 'expired', merchant: { id: 'new', enabled: true, isExpired: true } });
  assert.equal(page.data.workspace, false);
  assert.equal(page.data.company, null);
  assert.equal(page.data.uiConfig.tabs.company, '介绍');
  assert.match(page.data.loginError, /到期/);
});

test('same-revision refresh keeps its configuration and browsing state; a new publication invalidates unlocked contact and QR', async t => {
  installWx(t, () => ({}));
  const page = mountPage('pages/card/index.js');
  page.live = true;
  page.cardToken = 'a'.repeat(43);
  page.data.mode = 'guest';
  page.applyProjection(projection(resolveUiConfig('merchant')));
  page.setData({ query: 'SKU', categoryId: 'category', limit: 36, scrollTop: 800, introIndex: 1,
    contact: { locked: false, phone: '旧电话' }, contactQrSrc: '旧二维码', questionnaireOpen: true, answers: { q: '旧草稿' } });
  const oldEpoch = page.contactEpoch;
  page.applyLiveConfig(projection(resolveUiConfig('personal'), { contact: { locked: false, phone: '发布版电话' } }));
  assert.deepEqual([page.data.query, page.data.categoryId, page.data.limit, page.data.scrollTop, page.data.introIndex], ['SKU', 'category', 36, 800, 1]);
  assert.equal(page.data.tabs[0].label, '介绍', 'a same-revision reply cannot silently switch scene configuration');
  assert.equal(page.contactEpoch, oldEpoch);
  page.applyProjection(projection(resolveUiConfig('personal'), { revision: 'personal-publication', contact: { locked: false, phone: '发布版电话' } }));
  assert.equal(page.data.tabs[0].label, '首页');
  assert.equal(page.data.card.contact.phone, '发布版电话');
  assert.equal(page.data.contact, null);
  assert.equal(page.data.contactQrSrc, '');
  assert.equal(page.data.questionnaireOpen, false);
  assert.notEqual(page.contactEpoch, oldEpoch);
  page.applyProjection(projection(null, { revision: 'legacy-fallback' }));
  assert.equal(page.data.uiConfig.contact.questionnaireMode, 'required');
});

test('late media success, 401 and 403 cannot replace or sign out another workbench or clear its busy state', async t => {
  installWx(t, () => company());
  for (const method of ['loadLegacyVideoCover', 'changeCompanyItemMedia', 'previewCompanyMedia']) {
    for (const statusCode of [200, 401, 403]) {
      const page = mountPage('pages/index/index.js');
      page.live = true;
      page.sessionToken = 'old-token';
      await page.enterWorkspace('old', { sceneType: 'personal' });
      const asset = { id: method + '-' + statusCode, kind: method === 'changeCompanyItemMedia' ? 'image' : 'video' };
      page.setData({ companyMedia: { [asset.id]: asset }, companyView: { ...page.data.companyView, introMedia: [asset], services: [{ media: [asset] }] } });
      let waiting;
      globalThis.wx.downloadFile = options => { waiting = options; return { abort() {} }; };
      const argument = method === 'loadLegacyVideoCover' ? 0 : method === 'changeCompanyItemMedia'
        ? { currentTarget: { dataset: { section: 'services', index: 0 } }, detail: { current: 0 } }
        : event({ id: asset.id, context: 'detail' });
      const pending = page[method](argument);
      assert.ok(waiting, method + ' must start a media request');
      page.sessionToken = 'new-token';
      await page.enterWorkspace('new', { sceneType: 'merchant' });
      page.setData({ openingMedia: true }); // Represents another operation in the new workspace.
      waiting.success({ statusCode, tempFilePath: '/old-media.png' });
      await pending;
      assert.equal(page.data.workspace, true, `${method}/${statusCode}`);
      assert.equal(page.data.activeMerchantId, 'new');
      assert.equal(page.data.companyMedia[asset.id], undefined);
      assert.equal(page.data.openingMedia, true);
      assert.equal(page.data.uiConfig.tabs.company, '介绍');
    }
  }
});

test('optional questionnaire retains voluntary draft while direct contact is unlocked; off guards direct submission', async t => {
  const { calls } = installWx(t, () => ({}));
  const page = mountPage('pages/card/index.js');
  page.live = true;
  page.cardToken = 'b'.repeat(43);
  page.data.mode = 'guest';
  page.applyProjection(projection(resolveUiConfig('merchant', { contact: { questionnaireMode: 'optional' } })));
  const result = { revision: 'same-revision', questions: [{ id: 'q', title: '需求', type: 'text', options: [], required: true }], contact: { locked: false, phone: '13800000000' } };
  page.applyContactResult(result);
  page.revealContact();
  page.setQuestionAnswer('q', '保留草稿');
  page.applyContactResult(result);
  assert.equal(page.data.questionnaireOpen, true);
  assert.equal(page.data.answers.q, '保留草稿');
  page.applyContactResult(result, true);
  assert.equal(page.data.questionnaireOpen, false);
  assert.equal(page.data.contactSubmitted, true);
  page.applyProjection(projection(resolveUiConfig('personal'), { revision: 'off-publication' }));
  page.setData({ questionnaireOpen: true, contactRevision: 'same-revision', questions: result.questions });
  await page.submitQuestionnaire();
  page.revealContact();
  assert.equal(calls.length, 0);
});

test('a submission rejected after publication sync keeps the draft and asks the guest to review updated questions', async t => {
  installWx(t, () => ({}));
  const page = mountPage('pages/card/index.js');
  page.live = true;
  page.cardToken = 's'.repeat(43);
  page.data.mode = 'guest';
  page.applyProjection(projection(resolveUiConfig('merchant')));
  page.setData({ selectedTab: 'contact', questionnaireOpen: true, contactRevision: 'same-revision',
    questions: [{ id: 'q', title: '旧问题', type: 'text', options: [], required: true }], answers: { q: '原答案' } });
  page.submitGuestContact = async () => { const error = new Error('问卷已更新'); error.status = 409; throw error; };
  page.getProjection = async () => projection(resolveUiConfig('merchant'), { revision: 'new-revision' });
  page.readContact = async () => ({ revision: 'new-revision', questions: [{ id: 'q', title: '新问题', type: 'text', options: [], required: true }], contact: { locked: true } });
  await page.submitQuestionnaire();
  assert.equal(page.data.card.revision, 'new-revision');
  assert.equal(page.data.questionnaireOpen, true);
  assert.equal(page.data.questions[0].title, '新问题');
  assert.equal(page.data.answers.q, '原答案');
  assert.match(page.data.questionnaireError, /信息已更新.*确认答案/);
});

test('waiting for a visitor must not send an off-mode POST or store a token under another card', async t => {
  const delayed = deferred();
  const { calls, storage } = installWx(t, call => call.path.endsWith('/visitor') ? delayed.promise : {});
  const page = mountPage('pages/card/index.js');
  page.live = true;
  page.cardToken = 'c'.repeat(43);
  page.data.mode = 'guest';
  page.applyProjection(projection(resolveUiConfig('merchant')));
  const pending = page.submitGuestContact({ revision: 'same-revision', answers: {} });
  const rejected = assert.rejects(pending, /更新|关闭/);
  await until(() => calls.length === 1);
  page.applyProjection(projection(resolveUiConfig('personal'), { revision: 'off-publication' }));
  page.cardToken = 'd'.repeat(43);
  delayed.resolve({ token: 'v'.repeat(43) });
  await rejected;
  assert.equal(calls.filter(call => call.path.endsWith('/contact') && call.method === 'POST').length, 0);
  assert.equal(storage.size, 0);
});

test('late contact, expired visitor retry and QR downloads cannot cross a card generation', async t => {
  const response = deferred();
  const { calls, storage } = installWx(t, () => response.promise);
  const page = mountPage('pages/card/index.js');
  page.live = true;
  page.cardToken = 'e'.repeat(43);
  page.visitorToken = 'x'.repeat(43);
  page.data.mode = 'guest';
  page.applyProjection(projection(resolveUiConfig('merchant')));
  const reading = page.refreshContact();
  await until(() => calls.length === 1);
  page.cardToken = 'f'.repeat(43);
  page.resetContactView();
  response.resolve({ status: 401, body: { error: { message: '过期' } } });
  await reading;
  assert.equal(calls.length, 1);
  assert.equal(storage.size, 0);
  assert.equal(page.data.contact, null);
  const download = deferred();
  page.downloadGuestMedia = () => download.promise;
  page.setData({ contact: { locked: false, qrMediaId: 'old-qr' }, contactRevision: 'same-revision' });
  const qr = page.loadContactQr();
  page.resetContactView();
  download.resolve('/must-not-be-shown.png');
  await qr;
  assert.equal(page.data.contactQrSrc, '');
});

test('preview requires owner event-channel context and uses three tabs; off preview does not fetch a questionnaire', async t => {
  const { calls } = installWx(t, () => ({}));
  const denied = mountPage('pages/card/index.js');
  await denied.onLoad({ mode: 'preview' });
  assert.equal(denied.data.card, null);
  assert.match(denied.data.error, /工作台/);
  denied.onUnload();
  const page = mountPage('pages/card/index.js');
  page.live = true;
  page.data.mode = 'preview';
  page.previewContext = { merchantId: 'owner', sessionToken: 'owner-session' };
  page.applyProjection(projection(resolveUiConfig('personal'), { contact: { locked: false, phone: '13800000000' } }));
  await page.refreshContact();
  page.revealContact();
  await page.submitQuestionnaire();
  assert.equal(page.data.contact.phone, '13800000000');
  assert.equal(page.data.questionnaireOpen, false);
  assert.equal(calls.length, 0);
  assert.equal(page.data.tabs.length, 3);
});

test('catalog context, product editor and template picker receive one configuration without dropping SKU', async t => {
  installWx(t, () => ({}));
  const config = resolveUiConfig('personal');
  const catalog = mountComponent('components/merchant-catalog/index.js', { merchantId: 'owner', sessionToken: 'session', uiConfig: config });
  let context;
  globalThis.wx.navigateTo = options => { options.success({ eventChannel: { emit: (name, data) => { context = data; } } }); options.complete(); };
  catalog.openProduct(event({ mode: 'view', id: 'content' }));
  assert.deepEqual(context.uiConfig, resolveUiConfigV2('personal'));
  const product = mountPage('pages/catalog/product.js');
  product.getOpenerEventChannel = () => ({ once: (name, callback) => callback(context) });
  product.reload = () => {};
  product.onLoad();
  product.setData({ 'draft.sku': 'KEEP-001' });
  assert.equal(product.data.uiConfig.showcase.showCode, false);
  assert.equal(product.data.draft.sku, 'KEEP-001');
  const picker = mountPage('pages/templates/picker.js');
  picker.getOpenerEventChannel = () => ({ once: (name, callback) => callback({ ...context, category: { id: 'cat' }, config: { productIds: [], limit: null } }) });
  picker.load = () => {};
  picker.onLoad();
  assert.equal(picker.data.uiConfig.showcase.showCode, false);
  assert.equal(picker.data.uiConfig.showcase.searchPlaceholder, config.showcase.searchPlaceholder);
  picker.accessDenied = true;
  picker.onUnload();
});
