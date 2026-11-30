// 独立测试补证；仅复用隔离 fixture 和当前 WCC，不修改正式源码。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { sceneFixture } from '../../miniprogram/scene-fixture.mjs';
import { mountPage, mountComponent, installWx, event } from '../../miniprogram/scene-harness.mjs';
import { resolveUiConfig } from '../../../src/server/local-ui-config.mjs';

const wcc = { window: { __webview_engine_version__: 0.02 }, console };
vm.createContext(wcc);
vm.runInContext(await readFile(new URL('../../../.tmp/miniprogram-scenes-20261129/build/wxml.js', import.meta.url), 'utf8'), wcc);
function nodes(path, data) {
  const result = [];
  function visit(node) {
    if (node && typeof node === 'object') {
      result.push(node);
      for (const child of node.children || []) visit(child);
    }
  }
  visit(wcc.$gwx(path)(data, {}, {}));
  return result;
}
const byId = (items, id) => items.find(node => node.attr?.id === id);
const text = items => items.flatMap(node => node.children || []).filter(value => typeof value === 'string').join(' ');
const counts = f => ({
  leads: f.inspector.prepare('SELECT COUNT(*) AS n FROM card_leads').get().n,
  outbox: f.inspector.prepare('SELECT COUNT(*) AS n FROM notification_outbox').get().n,
});
const answer = q => q.type === 'multiple' ? [q.options[0]] : q.type === 'select' ? q.options[0] : '隔离测试填写';

test('independent: off still permits owner question editing, management preview and notification entry without a lead or notification', async t => {
  const f = await sceneFixture(t), owner = await f.create('personal');
  const { company } = await f.seed(owner);
  const { calls } = f.bridge();
  const component = mountComponent('components/merchant-contact/index.js', {
    merchantId: owner.merchant.id, sessionToken: owner.session.token, company, uiConfig: resolveUiConfig('personal'),
  });
  component.live = true;
  await component.loadContact();
  assert.equal(component.data.error, '');
  assert.ok(component.data.questions.length > 0);
  const initialCount = component.data.questions.length;
  const management = nodes('components/merchant-contact/index.wxml', component.data);
  for (const id of ['contact-edit', 'questionnaire-preview', 'questionnaire-edit', 'contact-notification']) assert.ok(byId(management, id), id);
  component.editQuestions();
  component.inputQuestion(event({ index: 0, field: 'title' }, '独立复验问题'));
  await component.saveQuestions();
  assert.equal(component.data.draftError, '');
  await component.loadContact();
  assert.equal(component.data.questions.length, initialCount);
  assert.equal(component.data.questions[0].title, '独立复验问题');
  component.previewQuestions();
  for (const question of component.data.previewQuestionsList) component.data.previewValues[question.id] = answer(question);
  const before = calls.length;
  component.submitPreview();
  assert.equal(component.data.previewSubmitted, true);
  assert.equal(calls.length, before);
  assert.deepEqual(counts(f), { leads: 0, outbox: 0 });
  component.closeQuestionPreview();
  component.openNotification();
  assert.equal(component.data.mode, 'notification');
  assert.ok(nodes('components/merchant-contact/index.wxml', component.data).some(node => node.tag === 'wx-merchant-notification'));
  component.lifetimes.detached.call(component);
});

test('independent: required owner preview simulates submission, preserves editor context and publishes only through the share handler', async t => {
  const f = await sceneFixture(t), owner = await f.create('merchant');
  const { template, published } = await f.seed(owner);
  const { calls } = f.bridge();
  const page = mountPage('pages/card/index.js');
  t.after(() => page.onUnload());
  let receive;
  page.getOpenerEventChannel = () => ({ once: (_name, callback) => { receive = callback; }, emit() {} });
  page.onLoad({ mode: 'preview' });
  await receive({ merchantId: owner.merchant.id, sessionToken: owner.session.token, templateId: template.id });
  page.selectTab(event({ tab: 'contact' }));
  await page.refreshContact();
  assert.equal(page.data.contact.locked, true);
  page.revealContact();
  for (const question of page.data.questions) page.setQuestionAnswer(question.id, answer(question));
  await page.submitQuestionnaire();
  assert.equal(page.data.questionnaireError, '');
  assert.equal(page.data.contact.locked, false);
  assert.deepEqual(counts(f), { leads: 0, outbox: 0 });
  const previewNodes = nodes('pages/card/index.wxml', page.data);
  assert.ok(byId(previewNodes, 'guest-preview-edit'));
  assert.ok(byId(previewNodes, 'guest-preview-share'));
  assert.equal(page.data.tabs.length, 3);
  let navigation;
  globalThis.wx.navigateTo = options => {
    navigation = { url: options.url };
    options.success({ eventChannel: { emit: (name, data) => Object.assign(navigation, { name, data }) } });
    options.complete();
  };
  page.editTemplate();
  assert.equal(navigation.url, '/pages/templates/editor');
  assert.equal(navigation.data.templateId, template.id);
  const shared = await page.onShareAppMessage().promise;
  assert.match(shared.path, /^\/pages\/card\/index\?card=[A-Za-z0-9_-]{43}$/);
  assert.ok(calls.some(call => call.path.endsWith('/publish') && call.method === 'POST'));
  assert.equal(calls.some(call => call.path.startsWith('/api/cards/')), false);
  assert.deepEqual(counts(f), { leads: 0, outbox: 0 });
  assert.equal((await f.http('/api/cards/' + published.card)).company.name, owner.merchant.name);
});

test('independent: WCC renders configured SKU and placeholders in catalog, product editor/detail, picker and guest list/detail; guest has no owner controls', async t => {
  installWx(t, () => ({}));
  const product = { id: 'p', name: '隔离内容', sku: 'KEEP-SKU', labels: '标签保留', categoryId: 'cat', mediaIds: [] };
  for (const showCode of [false, true]) {
    const uiConfig = resolveUiConfig('personal', { showcase: { showCode, codeLabel: '项目号', codePlaceholder: '输入项目号', searchPlaceholder: '搜索自定义内容' } });
    const catalog = mountComponent('components/merchant-catalog/index.js', { uiConfig });
    catalog.setData({ listState: 'ready', taxonomyLoading: false, products: [product], total: 1 });
    const catalogNodes = nodes('components/merchant-catalog/index.wxml', catalog.data);
    assert.equal(text(catalogNodes).includes(product.sku), showCode);
    assert.ok(text(catalogNodes).includes('标签保留'));
    assert.ok(catalogNodes.some(node => node.attr?.placeholder === uiConfig.showcase.searchPlaceholder));
    const editor = mountPage('pages/catalog/product.js');
    editor.setData({ loading: false, draft: product, uiConfig });
    let rendered = nodes('pages/catalog/product.wxml', editor.data);
    assert.equal(Boolean(byId(rendered, 'product-sku')), showCode);
    if (showCode) assert.equal(byId(rendered, 'product-sku').attr.placeholder, '输入项目号');
    editor.setData({ mode: 'view' });
    rendered = nodes('pages/catalog/product.wxml', editor.data);
    assert.equal(text(rendered).includes(product.sku), showCode);
    assert.equal(editor.data.draft.sku, product.sku);
    const picker = mountPage('pages/templates/picker.js');
    picker.setData({ loading: false, category: { id: 'cat', name: '合成分类', total: 1 }, items: [product], total: 1, uiConfig });
    const pickerNodes = nodes('pages/templates/picker.wxml', picker.data);
    assert.equal(text(pickerNodes).includes(product.sku), showCode);
    assert.equal(byId(pickerNodes, 'picker-search').attr.placeholder, uiConfig.showcase.searchPlaceholder);
    const guest = mountPage('pages/card/index.js');
    guest.setData({ mode: 'guest', uiConfig, selectedTab: 'products', products: [product], filterCount: 1,
      card: { company: { name: '合成资料' }, productCount: 1 }, companyView: {} });
    let guestNodes = nodes('pages/card/index.wxml', guest.data);
    assert.equal(text(guestNodes).includes(product.sku), showCode);
    assert.equal(byId(guestNodes, 'guest-search').attr.placeholder, uiConfig.showcase.searchPlaceholder);
    for (const id of ['guest-preview-edit', 'guest-preview-share', 'questionnaire-edit', 'contact-notification']) assert.equal(byId(guestNodes, id), undefined);
    guest.setData({ detailKind: 'product', detail: product });
    guestNodes = nodes('pages/card/index.wxml', guest.data);
    assert.equal(text(guestNodes).includes(product.sku), showCode);
    assert.equal(Boolean(byId(guestNodes, 'guest-copy-sku')), showCode);
    guest.editTemplate();
    guest.setData({ detailKind: '', selectedTab: 'contact', contact: { locked: false, phone: '13800000000' },
      questionnaireOpen: true, questions: [{ id: 'stale', title: '旧题目', type: 'text', required: true }] });
    const contactNodes = nodes('pages/card/index.wxml', guest.data);
    for (const id of ['guest-optional-questionnaire', 'guest-view-contact', 'guest-questionnaire', 'guest-submit-questionnaire']) assert.equal(byId(contactNodes, id), undefined);
    assert.equal(byId(contactNodes, 'guest-preview-edit'), undefined);
    assert.equal(byId(contactNodes, 'guest-preview-share'), undefined);
    guest.setData({ mode: 'preview' });
    const previewContactNodes = nodes('pages/card/index.wxml', guest.data);
    for (const id of ['guest-optional-questionnaire', 'guest-view-contact', 'guest-questionnaire', 'guest-submit-questionnaire']) assert.equal(byId(previewContactNodes, id), undefined);
  }
});
