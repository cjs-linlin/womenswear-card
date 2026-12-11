import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mountPage, installWx, event, deferred } from './scene-harness.mjs';
import { sceneFixture } from './scene-fixture.mjs';

function productPage() {
  const page = mountPage('pages/catalog/product.js');
  page.active = true;
  page.mediaById = {};
  page.merchantId = 'isolated-owner';
  page.sessionToken = 'isolated-token';
  page.events = [];
  page.channel = { emit: (...args) => page.events.push(args) };
  page.setData({ mode: 'edit', loading: false,
    categories: [{ id: '', name: '未分类' }, { id: 'old', name: '旧分类' }],
    draft: { name: '尚未保存的内容', sku: 'KEEP-123', description: '保留说明', categoryId: 'old', tagIds: ['tag'], mediaIds: ['photo'] },
    categoryIndex: 1, categoryName: '旧分类' });
  page.openCategorySheet();
  page.addCategory();
  return page;
}

test('category creation trims the name, selects the response and preserves the entire unsaved product', async t => {
  const wx = installWx(t, () => ({ status: 201, body: { id: 'new', name: '设计作品' } }));
  const page = productPage();
  const before = structuredClone(page.data.draft);
  page.inputCategoryName(event({}, '  设计作品  '));
  await page.createCategory();
  assert.deepEqual(wx.calls, [{ path: '/api/merchants/isolated-owner/catalog/categories', method: 'POST', data: { name: '设计作品' }, token: 'isolated-token' }]);
  assert.deepEqual(page.data.draft, { ...before, categoryId: 'new' });
  assert.equal(page.data.categoryName, '设计作品');
  assert.equal(page.data.categories.filter(item => item.id === 'new').length, 1);
  assert.equal(page.data.categorySheet, null);
  assert.equal(page.data.categoryCreating, false);
  assert.deepEqual(page.events, [['catalogUpdated']]);
  page.openCategorySheet();
  assert.equal(page.data.categories[page.data.categorySheet.choice].id, 'new');
});

test('category empty, overlong and exact duplicate names are rejected before any request', async t => {
  const wx = installWx(t, () => { throw new Error('must not request'); });
  const page = productPage();
  for (const [name, message] of [['   ', /请输入/], ['字'.repeat(41), /40/], [' 旧分类 ', /同名/]]) {
    page.inputCategoryName(event({}, name));
    await page.createCategory();
    assert.match(page.data.categorySheet.error, message);
    assert.equal(page.data.draft.categoryId, 'old');
  }
  assert.equal(wx.calls.length, 0);
});

test('category creation handles concurrent duplicates and refreshes choices without dropping typed input', async t => {
  const wx = installWx(t, call => call.method === 'POST'
    ? { status: 409, body: { error: { message: '已有同名分类。' } } }
    : { items: [{ id: 'old', name: '旧分类' }, { id: 'parallel', name: '并发分类' }] });
  const page = productPage();
  page.inputCategoryName(event({}, '并发分类'));
  await page.createCategory();
  assert.equal(wx.calls.length, 2);
  assert.equal(wx.calls[1].method, 'GET');
  assert.match(page.data.categorySheet.error, /同名/);
  assert.equal(page.data.categorySheet.name, '并发分类');
  assert.equal(page.data.categories.some(item => item.id === 'parallel'), true);
  assert.equal(page.data.draft.categoryId, 'old');
  assert.equal(page.data.categoryCreating, false);
  page.chooseCategory(event({ index: 2 }));
  assert.equal(page.data.categorySheet.adding, false, 'choosing an existing category restores the visible confirm action');
  page.confirmCategory();
  assert.equal(page.data.draft.categoryId, 'parallel');
});

test('category network failure retains form and draft for retry; busy submission cannot duplicate or close', async t => {
  const pending = deferred();
  const wx = installWx(t, () => pending.promise);
  const page = productPage();
  page.inputCategoryName(event({}, '新分类'));
  const saving = page.createCategory();
  await page.createCategory();
  page.closeCategorySheet();
  page.inputCategoryName(event({}, '覆盖'));
  page.chooseCategory(event({ index: 0 }));
  assert.equal(page.data.categorySheet.name, '新分类');
  assert.equal(page.data.categorySheet.choice, 1);
  assert.equal(page.data.categoryCreating, true);
  pending.reject(new Error('synthetic network loss'));
  await saving;
  assert.equal(wx.calls.length, 1);
  assert.match(page.data.categorySheet.error, /无法连接/);
  assert.equal(page.data.categorySheet.name, '新分类');
  assert.equal(page.data.draft.sku, 'KEEP-123');
  assert.equal(page.data.categoryCreating, false);
});

test('category access loss blocks editing and a late reply after unload cannot update the page', async t => {
  const pending = deferred();
  let response = { status: 403, body: { error: { message: '账号不可用。' } } };
  installWx(t, () => response);
  const blocked = productPage();
  blocked.inputCategoryName(event({}, '新分类'));
  await blocked.createCategory();
  assert.equal(blocked.data.blocked, true);
  assert.equal(blocked.data.categorySheet, null);
  assert.deepEqual(blocked.events, [['catalogAccessError', { status: 403, message: '账号不可用。' }]]);
  const page = productPage();
  response = pending.promise;
  page.inputCategoryName(event({}, '离开页面'));
  const saving = page.createCategory();
  page.onUnload();
  const before = structuredClone(page.data);
  pending.resolve({ status: 201, body: { id: 'late', name: '离开页面' } });
  await saving;
  assert.deepEqual(page.data, before);
  assert.deepEqual(page.events, []);
});

test('add and edit product pages create categories through the existing isolated API and retain SKU, tags and photos', async t => {
  const fixture = await sceneFixture(t);
  const owner = await fixture.create('personal');
  const other = await fixture.create('merchant', '另一隔离账号');
  const seeded = await fixture.seed(owner);
  fixture.bridge();
  for (const [id, newName] of [['', '新内容分类'], [seeded.product.id, '编辑内容分类']]) {
    const page = productPage();
    page.merchantId = owner.merchant.id;
    page.sessionToken = owner.session.token;
    page.initialMode = 'edit';
    page.setData({ id });
    await page.reload();
    page.setData({ 'draft.name': '保留作品', 'draft.sku': 'KEEP-SKU', 'draft.mediaIds': [seeded.company.assets[0]?.id || seeded.product.mediaIds[0]] });
    const before = structuredClone(page.data.draft);
    page.openCategorySheet();
    page.addCategory();
    page.inputCategoryName(event({}, ' ' + newName + ' '));
    await page.createCategory();
    assert.equal(page.data.categoryName, newName);
    const createdId = page.data.draft.categoryId;
    assert.deepEqual(page.data.draft, { ...before, categoryId: createdId });
    await page.persistProduct();
    assert.equal(page.data.error, '');
    const stored = await owner.request('/catalog/products/' + page.data.id);
    // V2 intentionally omits the legacy category from every product write.
    assert.equal(stored.categoryId, id ? seeded.product.categoryId : '');
    assert.equal(stored.sku, 'KEEP-SKU');
    assert.deepEqual(stored.mediaIds, before.mediaIds);
    page.onUnload();
  }
  assert.deepEqual((await other.request('/catalog/categories')).items, []);
});

test('template view filters disabled and empty modules without mutating hidden selections or their explicit titles', t => {
  installWx(t, () => { throw new Error('not needed'); });
  const page = mountPage('pages/templates/editor.js');
  page.company = { assets: [], description: '已有简介', intro: { enabled: true, mediaIds: [] },
    services: { enabled: true, title: '我的独立标题', items: [{ id: 'service', title: '内容', mediaIds: [] }] },
    series: { enabled: true, items: [] }, cases: { enabled: false, items: [{ id: 'case', title: '旧案例', mediaIds: [] }] },
    qualifications: { enabled: true, items: [{ id: 'empty-photo', title: '尚无资料图', mediaIds: [] }] } };
  page.categories = [];
  page.assets = {};
  page.expanded = new Set(['services']);
  const draft = { name: '独立模板', sections: { intro: { selected: true },
    services: { itemIds: ['service'], limit: 1 }, series: { itemIds: ['historical'], limit: null },
    cases: { itemIds: ['case'], limit: 2 }, qualifications: { itemIds: ['empty-photo'], limit: null } }, categories: [] };
  const before = structuredClone(draft);
  page.renderDraft(draft, false);
  assert.deepEqual(page.data.moduleRows.map(row => row.key), ['intro', 'services']);
  assert.equal(page.data.moduleRows[1].label, '我的独立标题');
  assert.deepEqual(page.draftForSubmit(), before);
  page.toggleModule(event({ key: 'services' }));
  assert.deepEqual(page.data.draft.sections.services.itemIds, []);
  page.toggleModule(event({ key: 'services' }));
  assert.deepEqual(page.data.draft.sections.services.itemIds, ['service']);
  assert.equal(page.data.draft.sections.services.limit, 1);
  assert.deepEqual(page.data.draft.sections.cases, before.sections.cases);
  assert.deepEqual(page.data.draft.sections.series, before.sections.series);
  page.company.cases.enabled = true;
  page.renderDraft(page.data.draft, false);
  assert.equal(page.data.moduleRows.find(row => row.key === 'cases').state, 'checked');
  assert.equal(page.data.moduleRows.find(row => row.key === 'cases').limit, 2);
  page.company.description = '';
  page.renderDraft(page.data.draft, false);
  assert.equal(page.data.moduleRows.some(row => row.key === 'intro'), false);
  assert.deepEqual(page.data.draft.sections.intro, { selected: true });
});
