import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { installWx, mountPage, mountComponent, event } from './scene-harness.mjs';
const require = createRequire(import.meta.url);

test('the normal crop entry and its default both open a 3:2 viewport and export an exact 3:2 image', async t => {
  installWx(t, () => { throw new Error('no network'); });
  const { INTRO_MEDIA_RATIO, requestImageCrop } = require('../../src/miniprogram/lib/image-crop');
  assert.equal(INTRO_MEDIA_RATIO, 1.5);
  let options, cropSource, exported;
  wx.navigateTo = value => { options = value; value.success({ eventChannel: { emit: (_name, data) => { cropSource = data; } } }); };
  const result = requestImageCrop({ tempFilePath: '/synthetic/photo.jpg', sourceMediaId: 'private-original' });
  assert.equal(cropSource.ratio, 1.5);
  const page = mountPage('pages/media/crop.js');
  page.getOpenerEventChannel = () => ({ once: (_name, handler) => handler(cropSource), emit: (_name, data) => options.events.imageCropped(data) });
  wx.getWindowInfo = () => ({ windowWidth: 390, statusBarHeight: 44 });
  wx.getImageInfo = value => value.success({ width: 1200, height: 1800 });
  page.onLoad();
  assert.equal(page.data.frame.width / page.data.frame.height, 1.5);
  const canvas = { createImage: () => ({ set src(value) { queueMicrotask(() => this.onload()); } }), getContext: () => ({ fillRect() {}, drawImage() {} }) };
  page.createSelectorQuery = () => ({ select: () => ({ fields: () => ({ exec: handler => handler([{ node: canvas }]) }) }) });
  wx.canvasToTempFilePath = value => { exported = value.canvas; value.success({ tempFilePath: '/synthetic/cropped.jpg' }); };
  await page.confirm();
  assert.equal(exported.width / exported.height, 1.5);
  assert.equal((await result).sourceMediaId, 'private-original');
  page.onUnload();
});

test('catalog presentation separates category and every tag without changing search, filters or navigation payloads', async t => {
  installWx(t, () => ({ items: [{ id: 'p', name: '作品', sku: 'KEEP-01', categoryId: 'c', tagIds: ['t1', 't2', 't3'], mediaIds: [], assets: [] }], total: 1 }));
  const page = mountComponent('components/merchant-catalog/index.js');
  page.active = true; page.sequence = 0;
  page.setData({ merchantId: 'synthetic', sessionToken: 'synthetic-token', categories: [{ id: 'c', name: '设计' }],
    tags: [{ id: 't1', name: '标签一' }, { id: 't2', name: '标签二' }, { id: 't3', name: '标签三' }] });
  await page.loadProducts();
  assert.equal(page.data.products[0].categoryName, '设计');
  assert.deepEqual(page.data.products[0].tagNames, ['标签一', '标签二', '标签三'], 'presentation must not delete the third tag from data');
  let opened;
  wx.navigateTo = value => { value.success({ eventChannel: { emit: (_name, data) => { opened = data; } } }); value.complete(); };
  page.openProduct(event({ mode: 'edit', id: 'p' }));
  assert.equal(opened.mode, 'edit');
  assert.equal(opened.id, 'p');
  assert.equal(opened.merchantId, 'synthetic');
});

test('preview taxonomy changes retain the latest unsaved fields and selected tag names', t => {
  installWx(t, () => { throw new Error('no network'); });
  const page = mountPage('pages/catalog/product.js');
  page.mediaById = {};
  page.setData({ categories: [{ id: '', name: '未分类' }, { id: 'c', name: '项目' }], tags: [{ id: 't', name: '设计' }] });
  page.updateDraft({ name: '旧名', sku: 'KEEP', description: '旧说明', categoryId: 'c', tagIds: ['t'], mediaIds: [] });
  page.inputName(event({}, '最新草稿名'));
  page.inputDescription(event({}, '最新说明'));
  page.switchMode('view');
  assert.equal(page.data.draft.name, '最新草稿名');
  assert.equal(page.data.draft.description, '最新说明');
  assert.equal(page.data.draft.sku, 'KEEP');
  assert.equal(page.data.categoryName, '项目');
  assert.deepEqual(page.data.previewTagNames, ['设计']);
});

test('text-only intro choices keep explicit limits on all/select/preview/save while picker quantity remains independent', async t => {
  installWx(t, () => { throw new Error('no network'); });
  const page = mountPage('pages/templates/editor.js');
  page.active = true; page.expanded = new Set(['services']); page.categories = [];
  page.company = { description: '简介', assets: [], intro: { enabled: true, mediaIds: [] },
    services: { enabled: true, items: [{ id: 's1', title: '一', mediaIds: ['photo'] }, { id: 's2', title: '二', mediaIds: [] }] },
    series: { enabled: false, items: [] }, cases: { enabled: false, items: [] }, qualifications: { enabled: false, items: [] } };
  const draft = { name: '模板', sections: { intro: { selected: true }, services: { itemIds: ['s1', 's2'], limit: 1 } }, categories: [] };
  const before = structuredClone(draft);
  page.renderDraft(draft);
  page.toggleModule(event({ key: 'services' }));
  page.toggleModule(event({ key: 'services' }));
  assert.deepEqual(page.draftForSubmit(), before);
  let preview, submitted;
  wx.navigateTo = value => value.success({ eventChannel: { emit: (_name, data) => { preview = data.draft; } } });
  page.preview();
  assert.deepEqual(preview, before);
  page.api = async (_path, options) => { submitted = options.data; return { id: 'template', ...options.data }; };
  page.channel = { emit() {} };
  await page.save();
  assert.deepEqual(submitted, before);
  const picker = mountPage('pages/templates/picker.js');
  picker.selected = new Set(['p1', 'p2']);
  picker.setData({ loading: false, matches: ['p1', 'p2'], items: [{ id: 'p1' }, { id: 'p2' }] });
  picker.updateCounts(1);
  picker.toggleAll(); picker.toggleAll();
  assert.equal(picker.data.limit, 1);
  assert.equal(picker.data.selectedCount, 2);
  assert.equal(picker.data.displayCount, 1);
});
