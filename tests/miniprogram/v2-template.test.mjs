import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { mountPage, mountComponent, installWx, event, deferred, until } from './scene-harness.mjs';
import { fixture } from '../support/ui3-http-fixture.mjs';
const require = createRequire(import.meta.url);
const model = require('../../src/miniprogram/pages/templates/model-v2.js');
const groups = [{ id: 'new', name: '当季新款', enabled: true, order: 0 }, { id: 'classic', name: '经典常青', enabled: true, order: 1 }];
const config = { catalogPublicGroups: groups, showcase: { showCode: true, codeLabel: 'NO.', searchPlaceholder: '搜索款式或款号' } };
const home = { schemaVersion: 2, moduleOrder: ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'], modules: { hero: { enabled: true } } };
function editor(t) {
  const p = mountPage('pages/templates/editor.js'); p.active = true; p.merchantId = 'synthetic-owner'; p.sessionToken = 'synthetic-session';
  p.channel = { emit() {} }; t.after(() => p.onUnload()); return p;
}

for (const kind of ['sqlite', 'pg']) test(`v2 editor preview and create/update round-trip strict ${kind} APIs with zero/ungrouped selections and blank/numeric limits`, async t => {
  const f = await fixture(t, kind);
  const { calls } = installWx(t, async call => {
    const response = await fetch(f.origin + call.path, { method: call.method,
      headers: { Authorization: 'Bearer ' + call.token, 'Content-Type': 'application/json' },
      body: call.data === undefined ? undefined : JSON.stringify(call.data) });
    return { status: response.status, body: await response.json() };
  });
  const home = await f.owner('company/home');
  const config = await f.owner('company/ui-config');
  const image = await f.owner('media', { method: 'POST', status: 201, body: { kind: 'image', contentType: 'image/jpeg',
    data: (await readFile(new URL('../fixtures/v2/jpeg-72x72.jpg', import.meta.url))).toString('base64') } });
  const product = await f.owner('catalog/products', { method: 'POST', status: 201,
    body: { name: '合成未分类款式', sku: 'T-001', description: '', categoryId: '', tagIds: [], mediaIds: [image.id] } });
  const groupId = model.enabledGroups(config.config)[0].id;
  const cases = [
    { selections: [], text: '', limit: null, count: 0 },
    { selections: [{ groupId: '', productIds: [] }], text: '2', limit: 2, count: 0 },
    { selections: [{ groupId, productIds: [product.id] }], text: '1', limit: 1, count: 1 },
  ];
  for (const [index, value] of cases.entries()) {
    const p = editor(t); p.merchantId = f.id; p.sessionToken = f.session.token;
    p.setData({ v2: true, draft: { ...model.blankDraftV2(home.home), name: '预览回归' + index,
      publicGroupSelections: value.selections, id: 'redundant-id', productCount: 999 }, v2LimitText: value.text });
    p.baseline = '';
    let previewContext, saved;
    wx.navigateTo = options => options.success({ eventChannel: { emit(_name, context) { previewContext = context; } } });
    p.channel = { emit(name, value) { assert.equal(name, 'templateSaved'); saved = value; } };
    p.preview();
    const card = mountPage('pages/card/index.js'); card.live = true; card.publicationEpoch = Symbol();
    card.previewContext = previewContext; card.setData({ mode: 'preview' }); t.after(() => card.onUnload());
    await card.loadCard(); assert.equal(card.data.error, ''); assert.equal(card.data.card.schemaVersion, 2);
    assert.equal(card.data.card.productCount, value.count); assert.equal(card.data.tabs.length, 3);
    await p.save(); assert.equal(p.data.formError, ''); assert.ok(saved.id);
    const responseDto = await f.owner('cards/templates/' + saved.id);
    const rejected = await f.owner('cards/preview', { method: 'POST', body: responseDto, status: 400 }); // Original failure: read-only metadata.
    assert.match(rejected.error.message, /模板字段不正确/);
    p.templateId = saved.id; p.baseline = JSON.stringify(p.draftForSubmit());
    p.preview(); assert.equal(previewContext.draft, undefined, 'unchanged editor takes the saved-template GET path');
    card.previewContext = previewContext; await card.loadCard();
    assert.equal(card.data.error, ''); assert.equal(card.data.card.productCount, value.count);
    p.nameInput(event({}, '更新名片' + index)); await p.save(); assert.equal(p.data.formError, '');
    card.previewContext = { merchantId: f.id, sessionToken: f.session.token, templateId: saved.id };
    await card.loadCard(); assert.equal(card.data.error, ''); assert.equal(card.data.previewName, '更新名片' + index);
    const writes = calls.filter(call => call.method !== 'GET' && /\/cards\/(preview|templates)/.test(call.path));
    for (const call of writes) {
      assert.deepEqual(Object.keys(call.data).sort(), ['displayLimit', 'name', 'publicGroupSelections', 'schemaVersion', 'sections']);
      assert.ok(call.data.displayLimit === null || Number.isSafeInteger(call.data.displayLimit));
    }
    assert.equal(p.draftForSubmit().displayLimit, value.limit);
  }
});
test('v2 total limit never truncates selections and duplicate cross-group membership stays explicit', () => {
  let draft = model.blankDraftV2(home);
  draft = model.changeGroupSelection(draft, 'new', ['p1', 'p2', 'p2'], true);
  draft = model.changeGroupSelection(draft, 'classic', ['p2', 'p3'], true);
  draft = model.setDisplayLimit(draft, '1');
  assert.deepEqual(model.groupSelection(draft, 'new'), ['p1', 'p2']);
  assert.deepEqual(model.groupSelection(draft, 'classic'), ['p2', 'p3']);
  assert.deepEqual(model.uniqueSelection(draft), ['p1', 'p2', 'p3']);
  assert.equal(model.cleanDraftV2(draft).displayLimit, 1);
  assert.equal(model.setDisplayLimit(draft, '').displayLimit, null);
  for (const value of ['0', '-1', '1.5', '9007199254740992']) assert.throws(() => model.setDisplayLimit(draft, value));
  assert.equal(model.enabledGroups({ catalogPublicGroups: [] })[0].id, '');
});
test('new template loads only v2 home/config/tag catalog paths, preserving the hero and schema', async t => {
  const { calls } = installWx(t, call => {
    if (call.path.endsWith('/ui-config')) return { schemaVersion: 2, dataVersion: 1, config };
    if (call.path.endsWith('/home')) return { schemaVersion: 2, home };
    if (call.path.endsWith('/tags')) return { items: [{ id: 'tag-new', name: '新款' }] };
    if (call.path.includes('/catalog/products')) return { items: [], total: 0 };
    throw new Error('Unexpected legacy endpoint');
  });
  const p = editor(t); await p.load();
  assert.equal(p.data.v2, true); assert.equal(p.data.draft.schemaVersion, 2); assert.equal(p.data.draft.sections.hero.selected, true);
  assert.deepEqual(p.data.v2Groups.map(group => group.id), ['new', 'classic']);
  assert.equal(calls.some(call => /profile|options\/categories/.test(call.path)), false);
});
test('select all traverses every matching page and keeps its query, tag, active group and other group selections', async t => {
  const products = Array.from({ length: 135 }, (_, i) => ({ id: 'p' + i, name: '合成款式' + i, sku: 'S' + i, mediaIds: [] }));
  const { calls } = installWx(t, call => {
    if (call.path.endsWith('/ui-config')) return { schemaVersion: 2, dataVersion: 1, config };
    if (call.path.endsWith('/home')) return { schemaVersion: 2, home };
    if (call.path.endsWith('/tags')) return { items: [] };
    if (call.path.includes('/catalog/products')) { const params = new URL('http://synthetic' + call.path).searchParams;
      const page = Number(params.get('page')), limit = Number(params.get('limit')); return { items: products.slice((page - 1) * limit, page * limit), total: products.length }; }
    if (call.path.endsWith('/preview')) return { productCount: 2 };
    throw new Error('Unexpected request');
  });
  const p = editor(t); await p.loadV2(); p.setData({ v2Query: '合成', v2TagId: 'tag-new' });
  p.renderV2Draft(model.changeGroupSelection(p.data.draft, 'classic', ['p0'], true));
  p.inputV2Limit(event({}, '2')); await p.selectAllV2Current();
  assert.equal(model.groupSelection(p.data.draft, 'new').length, 135); assert.deepEqual(model.groupSelection(p.data.draft, 'classic'), ['p0']);
  assert.equal(p.data.draft.displayLimit, 2); assert.equal(p.data.selectionCount, 135);
  const allPages = calls.filter(call => call.path.includes('limit=100'));
  assert.equal(allPages.length, 2); assert.ok(allPages.every(call => call.path.includes('tagId=tag-new') && decodeURIComponent(call.path).includes('q=合成')));
  await p.selectAllV2Current(); assert.deepEqual(model.groupSelection(p.data.draft, 'new'), []); assert.deepEqual(model.groupSelection(p.data.draft, 'classic'), ['p0']);
});
test('late filtering results and select-all completion cannot replace a newer query', async t => {
  installWx(t, () => ({})); const p = editor(t), pending = deferred();
  p.v2Scope = Symbol(); p.v2Config = config; p.v2GroupDefinitions = groups;
  p.setData({ v2: true, draft: model.blankDraftV2(home), activeGroupId: 'new' });
  p.v2Catalog = path => path.includes('q=old') ? pending.promise : Promise.resolve({ items: [{ id: 'new-only', name: '新结果' }], total: 1 });
  p.setData({ v2Query: 'old' }); const old = p.loadV2Products(true);
  p.setData({ v2Query: 'new' }); await p.loadV2Products(true);
  pending.resolve({ items: [{ id: 'old-private', name: '旧结果' }], total: 1 }); await old;
  assert.deepEqual(p.data.v2Products.map(product => product.id), ['new-only']);
});
test('v1 saved templates stay on legacy sections/categories and never receive a v2 projection', async t => {
  const legacy = { id: 'legacy', name: '旧模板', sections: { intro: { selected: false } }, categories: [] };
  const company = { name: '合成品牌', description: '', intro: { enabled: false, mediaIds: [] }, services: { enabled: false, items: [] }, series: { enabled: false, items: [] }, cases: { enabled: false, items: [] }, qualifications: { enabled: false, items: [] } };
  const { calls } = installWx(t, call => call.path.endsWith('/templates/legacy') ? legacy : call.path.endsWith('/profile') ? company : { items: [] });
  const p = editor(t); p.templateId = 'legacy'; await p.load();
  assert.equal(p.data.v2, false); assert.equal(p.data.draft.schemaVersion, undefined);
  assert.deepEqual(p.data.draft.categories, []); assert.equal(calls.some(call => call.path.endsWith('/ui-config')), false);
});
test('v2 preview carries the same unsaved schema and save sends the full selection without publishing', async t => {
  const { calls } = installWx(t, call => ({ ...call.data, id: 'synthetic-template' }));
  const p = editor(t), emitted = []; let preview;
  wx.navigateTo = options => options.success({ eventChannel: { emit(name, value) { preview = { name, value }; } } });
  p.channel = { emit(...args) { emitted.push(args); } };
  let draft = model.changeGroupSelection(model.blankDraftV2(home), 'new', ['one', 'two', 'three'], true); draft.name = '合成模板';
  p.setData({ v2: true, draft, v2LimitText: '1' }); p.baseline = '';
  p.preview(); assert.equal(preview.name, 'cardPreview'); assert.equal(preview.value.draft.schemaVersion, 2); assert.equal(preview.value.draft.publicGroupSelections[0].productIds.length, 3);
  await p.save(); assert.equal(calls.length, 1); assert.equal(calls[0].path, '/api/merchants/synthetic-owner/cards/templates');
  assert.equal(calls[0].data.displayLimit, 1); assert.equal(calls[0].data.publicGroupSelections[0].productIds.length, 3);
  assert.equal('categories' in calls[0].data, false); assert.equal(emitted[0][0], 'templateSaved');
});
test('template list body opens the current template preview without owner writes and secondary actions remain white', async t => {
  const { calls } = installWx(t, () => ({ items: [] }));
  const c = mountComponent('components/merchant-cards/index.js', { merchantId: 'synthetic-owner', sessionToken: 'synthetic-session' }); c.active = true;
  let preview; wx.navigateTo = options => options.success({ eventChannel: { emit(name, value) { preview = { name, value }; } } });
  c.setData({ items: [{ id: 'current', name: '合成模板' }] }); c.preview(event({ id: 'current' }));
  assert.equal(preview.value.templateId, 'current'); assert.equal(calls.length, 0);
  const markup = await readFile(new URL('../../src/miniprogram/components/merchant-cards/index.wxml', import.meta.url), 'utf8');
  assert.match(markup, /id="template-view-\{\{item.id\}\}"[^>]*data-ui-handler="preview"/);
  for (const id of ['template-share', 'template-update']) { const button = markup.split(/<(?:view|button)/).find(fragment => fragment.startsWith(' id="' + id)); assert.doesNotMatch(button.split('>')[0], /primary/); }
});
test('template list and save ignore owner responses after session replacement', async t => {
  const pending = deferred(); installWx(t, () => pending.promise);
  const c = mountComponent('components/merchant-cards/index.js', { merchantId: 'synthetic-owner', sessionToken: 'old-session' }); c.active = true; c.generation = 0;
  const load = c.load(); c.setData({ sessionToken: 'new-session', items: [{ id: 'new' }], loading: true });
  pending.resolve({ items: [{ id: 'old-private', name: '旧账户模板' }] }); await load;
  assert.deepEqual(c.data.items, [{ id: 'new' }]); assert.equal(c.data.loading, true);
});
test('same template-list instance cancels old confirmation and can open a fresh sync menu after session replacement', async t => {
  const { calls } = installWx(t, call => call.path.endsWith('/templates') ? { items: [{ id: 'new-template', name: '新会话模板' }] } : { id: 'new-template' });
  const c = mountComponent('components/merchant-cards/index.js', { merchantId: 'synthetic-owner', sessionToken: 'old-session' }); c.active = true; c.generation = 0;
  t.after(() => c.lifetimes.detached.call(c)); c.setData({ items: [{ id: 'old-template', name: '旧模板' }] });
  c.openSyncMenu(event({ id: 'old-template' }));
  const oldDialogId = c.data.uiDialog.id;
  const oldSync = c.chooseSyncAction(event({ kind: 'sent' }));
  assert.equal(c.data.uiDialog.kind, 'modal');
  c.setData({ sessionToken: 'new-session' }); c.observers['merchantId, sessionToken'].call(c);
  await oldSync; await until(() => !c.data.loading);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
  c.openSyncMenu(event({ id: 'new-template' }));
  assert.equal(c.data.uiDialog.kind, 'sheet'); assert.notEqual(c.data.uiDialog.id, oldDialogId);
  assert.equal(c.data.syncMenu.id, 'new-template');
  const newDialogId = c.data.uiDialog.id;
  await c.onUiDialogAction({ detail: { id: oldDialogId, action: 'select', tapIndex: 0 } });
  assert.equal(c.data.uiDialog.id, newDialogId); assert.equal(calls.filter(call => call.method === 'POST').length, 0);
  await c.onUiDialogAction({ detail: { id: c.data.uiDialog.id, action: 'select', tapIndex: 1 } });
  await until(() => !c.data.syncing && !c.data.loading);
  const posts = calls.filter(call => call.method === 'POST');
  assert.equal(posts.length, 1); assert.equal(posts[0].token, 'new-session'); assert.match(posts[0].path, /new-template\/refresh$/);
});
test('an old in-flight template operation cannot clear or fail the new session scope', async t => {
  const pending = deferred();
  const { calls } = installWx(t, call => call.method === 'POST' ? pending.promise : { items: [{ id: 'new-template', name: '新模板' }] });
  const c = mountComponent('components/merchant-cards/index.js', { merchantId: 'synthetic-owner', sessionToken: 'old-session' }); c.active = true; c.generation = 0;
  const errors = []; c.triggerEvent = (...args) => errors.push(args); t.after(() => c.lifetimes.detached.call(c));
  c.setData({ items: [{ id: 'old-template', name: '旧模板' }] }); const oldWork = c.refreshCurrent(event({ id: 'old-template' }));
  c.setData({ sessionToken: 'new-session' }); c.observers['merchantId, sessionToken'].call(c);
  await until(() => !c.data.loading); c.setData({ syncing: 'new-session-busy' });
  pending.resolve({ status: 401, body: { error: { message: '旧会话已失效' } } }); await oldWork;
  assert.equal(c.data.items[0].id, 'new-template'); assert.equal(c.data.syncing, 'new-session-busy');
  assert.equal(c.data.formError, ''); assert.deepEqual(errors, []); assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  c.openSyncMenu(event({ id: 'new-template' })); assert.equal(c.data.uiDialog, null, 'new operation busy guard still applies');
  c.setData({ syncing: '' }); c.openSyncMenu(event({ id: 'new-template' })); assert.equal(c.data.uiDialog.kind, 'sheet');
});
