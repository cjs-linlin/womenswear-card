import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { sceneFixture } from './scene-fixture.mjs';
import { mountComponent, mountPage, installWx, event, deferred, until } from './scene-harness.mjs';

const { productPayload, albumModel, matchingProductIds } = createRequire(import.meta.url)('../../src/miniprogram/lib/catalog-model-v2');
const productPage = () => {
  const page = mountPage('pages/catalog/product.js');
  Object.assign(page, { active: true, sequence: 0, merchantId: 'owner', sessionToken: 'token', mediaById: {}, channel: { emit() {} } });
  page.setData({ loading: false, draft: { name: '保留草稿', sku: 'KEEP', description: '面料说明', categoryId: 'legacy', tagIds: ['tag'], mediaIds: [] } });
  return page;
};

test('v2 catalog save omits category and retains old category, SKU, media and published snapshot through restore/delete', async t => {
  const f = await sceneFixture(t), owner = await f.create('merchant'), seed = await f.seed(owner);
  const bridge = f.bridge();
  const page = productPage();
  Object.assign(page, { merchantId: owner.merchant.id, sessionToken: owner.session.token, initialMode: 'edit' });
  page.setData({ id: seed.product.id });
  await page.reload();
  page.inputName(event({}, '新名称'));
  await page.save();
  const write = bridge.calls.find(call => call.method === 'PUT' && call.path.includes('/catalog/products/'));
  assert.equal(write.data.schemaVersion, 2);
  assert.equal(Object.hasOwn(write.data, 'categoryId'), false);
  const saved = await owner.request('/catalog/products/' + seed.product.id);
  assert.equal(saved.categoryId, seed.category.id);
  assert.equal(saved.sku, seed.product.sku);
  assert.deepEqual(saved.mediaIds, seed.product.mediaIds);
  const component = mountComponent('components/merchant-catalog/index.js', { merchantId: owner.merchant.id, sessionToken: owner.session.token });
  component.active = true; component.sequence = 0;
  t.after(() => { page.onUnload(); component.lifetimes.detached.call(component); });
  await component.refresh();
  component.openProductMenu(event({ id: seed.product.id }));
  assert.deepEqual(component.data.productMenu.items.map(item => item.action), ['edit', 'archive', 'delete']);
  await component.productMenuAction({ detail: { action: 'select', tapIndex: 1 } });
  assert.equal(component.data.products.length, 0);
  await component.selectStatus(event({ archived: true }));
  assert.deepEqual(component.data.products.map(row => row.id), [saved.id]);
  component.openProductMenu(event({ id: saved.id }));
  assert.deepEqual(component.data.productMenu.items.map(item => item.action), ['restore', 'delete']);
  await component.productMenuAction({ detail: { action: 'select', tapIndex: 0 } });
  assert.equal(component.data.products.length, 0);
  await owner.request('/catalog/products/' + saved.id + '/status', { method: 'PATCH', body: { archived: true } });
  await component.loadProducts();
  component.openProductMenu(event({ id: saved.id }));
  const deleting = component.productMenuAction({ detail: { action: 'select', tapIndex: 1 } });
  assert.ok(component.data.uiDialog);
  await component.onUiDialogAction({ detail: { id: component.data.uiDialog.id, action: 'confirm' } });
  await deleting;
  assert.equal(component.data.products.length, 0);
  await owner.request('/catalog/products/' + saved.id, { status: 404 });
  const published = await f.http('/api/cards/' + seed.published.card);
  assert.equal(published.products[0].id, saved.id);
  assert.equal(published.products[0].name, seed.product.name);
});

test('catalog late old-account lists and product saves cannot overwrite the current owner or navigate', async t => {
  installWx(t, () => ({}));
  const component = mountComponent('components/merchant-catalog/index.js', { merchantId: 'one', sessionToken: 'first' });
  component.active = true; component.sequence = 0;
  const old = deferred();
  component.api = () => old.promise;
  const loading = component.loadProducts();
  component.setData({ merchantId: 'two', sessionToken: 'second', products: [{ id: 'current' }] });
  old.resolve({ items: [{ id: 'stale', name: '旧资料', mediaIds: [], tagIds: [], assets: [] }], total: 1 });
  await loading;
  assert.deepEqual(component.data.products, [{ id: 'current' }]);
  const page = productPage(), saving = deferred(); let navigated = 0;
  globalThis.wx.navigateBack = () => navigated++;
  page.setData({ 'draft.mediaIds': ['photo'] });
  page.api = () => saving.promise;
  const pending = page.save();
  page.merchantId = 'new-owner'; page.sessionToken = 'new-token';
  saving.resolve({ id: 'stale-save' }); await pending;
  assert.equal(page.data.id, ''); assert.equal(navigated, 0);
  page.onUnload(); component.lifetimes.detached.call(component);
});

test('catalog selection is cropped 3:4 before bounded compression; failed retry/cancel/recrop retains all form fields', async t => {
  let failUpload = true;
  const wx = installWx(t, call => {
    assert.equal(call.method, 'POST');
    if (failUpload) return { status: 500, body: { error: { message: '合成上传失败' } } };
    return { status: 201, body: { id: 'uploaded', kind: 'image' } };
  });
  const bytes = await readFile(new URL('../fixtures/v2/jpeg-72x72.jpg', import.meta.url));
  wx.media.files.set('/source.jpg', { width: 2400, height: 3200, type: 'jpeg', bytes: Buffer.alloc(500000), jpegBytes: bytes });
  wx.media.files.set('/crop.jpg', { width: 1200, height: 1600, type: 'jpeg', bytes: Buffer.alloc(400000), jpegBytes: bytes });
  globalThis.wx.chooseMedia = options => options.success({ tempFiles: [{ tempFilePath: '/source.jpg' }] });
  let cropOptions, cancelCrop = false;
  globalThis.wx.navigateTo = options => {
    options.success({ eventChannel: { emit(_name, source) { cropOptions = source; } } });
    queueMicrotask(() => options.events.imageCropped(cancelCrop ? null : { tempFilePath: '/crop.jpg' }));
  };
  const page = productPage();
  const draft = structuredClone(page.data.draft);
  await page.addPhoto();
  assert.equal(cropOptions.ratio, 3 / 4);
  assert.equal(cropOptions.src, '/source.jpg');
  assert.equal(page.data.mediaJobs[0].state, 'failed');
  assert.deepEqual(page.data.draft, draft);
  assert.ok(wx.media.processed.every(file => file.sourcePath === '/crop.jpg' && file.bytes <= 300 * 1024 && file.width / file.height === .75 && file.quality >= 75));
  assert.equal(page.data.uploading, false);
  failUpload = false;
  await page.retryMediaUpload({ detail: { id: page.data.mediaJobs[0].id } });
  assert.deepEqual(page.data.draft, { ...draft, mediaIds: ['uploaded'] });
  assert.equal(page.data.mediaJobs.length, 0);
  cancelCrop = true;
  await page.recropPhoto(event({ id: 'uploaded' }));
  assert.equal(cropOptions.ratio, .75);
  assert.deepEqual(page.data.draft, { ...draft, mediaIds: ['uploaded'] });
  page.removePhoto(event({ id: 'uploaded' }));
  assert.deepEqual(page.data.draft, draft);
  await page.addPhoto();
  assert.deepEqual(page.data.draft, draft);
  page.onUnload();
});

test('album uses only final public products, hides one group and blank/disabled codes, and preserves frozen archived rows', async () => {
  const products = [{ id: 'frozen', name: '旧发布款', sku: 'C1', archived: true, categoryId: 'legacy' }, { id: 'blank', name: '无款号', sku: '' }];
  const groups = [{ id: 'visible', name: '精选', productIds: ['frozen', 'outside'] }, { id: 'empty', name: '空组', productIds: ['outside'] }];
  const model = albumModel({ products, groups, showCode: true });
  assert.equal(model.showTabs, false);
  assert.deepEqual(model.products.map(row => row.id), ['frozen', 'blank']);
  assert.deepEqual(model.products.map(row => row.showCode), [true, false]);
  assert.deepEqual(model.groups[0].productIds, ['frozen']);
  assert.ok(albumModel({ products, groups, showCode: false }).products.every(row => !row.showCode));
  assert.equal(albumModel({ products, groups: [...groups, { id: 'second', name: '更多', productIds: ['blank'] }] }).showTabs, true);
  assert.deepEqual(productPayload({ ...products[0], tagIds: [], mediaIds: ['photo'] }), { schemaVersion: 2, name: '旧发布款', sku: 'C1', description: '', tagIds: [], mediaIds: ['photo'] });
  const markup = await readFile(new URL('../../src/miniprogram/pages/catalog/product.wxml', import.meta.url), 'utf8');
  assert.doesNotMatch(markup, /主分类|product-category|categorySheet/);
  const styles = await readFile(new URL('../../src/miniprogram/components/showcase-view/index.wxss', import.meta.url), 'utf8');
  assert.match(styles, /repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(styles, /padding-bottom: 133\.333333%/);
});

test('duplicate selection and save while crop is pending are blocked, and crop replies after unload cannot append media', async t => {
  const wx = installWx(t, () => ({ id: 'late-upload' }));
  globalThis.getCurrentPages = () => [];
  t.after(() => { delete globalThis.getCurrentPages; });
  wx.media.files.set('/source.jpg', { width: 1200, height: 1600, type: 'jpeg', bytes: Buffer.alloc(1000) });
  let pickerCalls = 0, crop;
  globalThis.wx.chooseMedia = options => { pickerCalls++; options.success({ tempFiles: [{ tempFilePath: '/source.jpg' }] }); };
  globalThis.wx.navigateTo = options => { crop = options; options.success({ eventChannel: { emit() {} } }); };
  const page = productPage(), before = structuredClone(page.data.draft);
  const first = page.addPhoto();
  await until(() => crop);
  await page.addPhoto(); await page.save();
  assert.equal(pickerCalls, 1); assert.equal(wx.calls.length, 0);
  page.onUnload();
  crop.events.imageCropped({ tempFilePath: '/source.jpg' });
  await first;
  assert.deepEqual(page.data.draft, before); assert.equal(wx.calls.length, 0);
});

test('matching IDs traverses every filtered page without category options and cancellation discards old results', async () => {
  const calls = [];
  const api = async path => { calls.push(path); return { items: Array.from({ length: calls.length === 1 ? 100 : 2 }, (_, i) => ({ id: `p${(calls.length - 1) * 100 + i}` })), total: 102 }; };
  const ids = await matchingProductIds(api, { query: '冬 款', tagId: 'tag/1' });
  assert.equal(ids.length, 102);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(path => path.includes('q=%E5%86%AC%20%E6%AC%BE') && path.includes('tagId=tag%2F1') && !path.includes('category')));
  assert.equal(await matchingProductIds(api, { isCurrent: () => false }), null);
});

test('album page window retains all public group tabs and changes only the selected group window', () => {
  const products = Array.from({ length: 25 }, (_, index) => ({ id: `p${index}`, name: `款式${index}`, sku: `S${index}` }));
  const groups = [{ id: 'first', name: '当季', productIds: products.slice(0, 20).map(row => row.id) },
    { id: 'second', name: '经典', productIds: products.slice(20).map(row => row.id) }];
  const view = mountComponent('components/showcase-view/index.js', { products, groups, showTabs: true, groupId: 'first', limit: 12 });
  view.rebuild();
  assert.equal(view.data.album.showTabs, true);
  assert.deepEqual(view.data.album.groups.map(row => row.id), ['first', 'second']);
  assert.deepEqual(view.data.album.products.map(row => row.id), products.slice(0, 12).map(row => row.id));
  view.setData({ limit: 24 }); view.rebuild();
  assert.equal(view.data.album.products.length, 20);
  view.setData({ groupId: 'second', limit: 2 }); view.rebuild();
  assert.equal(view.data.album.showTabs, true);
  assert.deepEqual(view.data.album.products.map(row => row.id), ['p20', 'p21']);
  view.setData({ limit: 0 }); view.rebuild();
  assert.equal(view.data.album.products.length, 5);
  assert.equal(products.length, 25);
  assert.equal(groups[0].productIds.length, 20);
});
