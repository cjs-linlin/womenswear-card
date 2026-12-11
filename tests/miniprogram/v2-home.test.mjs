import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const model = require('../../src/miniprogram/lib/home-model');
const { createHomeSaveController } = require('../../src/miniprogram/lib/home-save-controller');
const { createHomeEditor } = require('../../src/miniprogram/pages/home/editor');
const clone = value => JSON.parse(JSON.stringify(value));
const turn = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
function record(version = 1) { return { schemaVersion: 2, dataVersion: version, home: { schemaVersion: 2, moduleOrder: [...model.HOME_MODULE_IDS], modules: { hero: { enabled: true, name: '品牌', englishName: 'BRAND', slogan: '', description: '', mediaIds: [] }, business: { enabled: true, items: [] }, categories: { enabled: true, items: [] }, featured: { enabled: true, items: [] }, factory: { enabled: false, title: '', description: '', mediaIds: [] }, cooperation: { enabled: false, items: [] } } }, assets: [] }; }
function controller(options = {}) {
  let remote = record(), writes = [], saved = [], states = [];
  const select = value => model.moduleDraft(value.home, 'business');
  const subject = createHomeSaveController({ select, read: async () => clone(remote), write: async (version, module) => { writes.push({ version, module: clone(module) }); remote.home.modules.business = clone(module); remote.dataVersion++; return clone(remote); }, onSaved: value => saved.push(value), onState: value => states.push(value), ...options });
  subject.start(remote);
  return { subject, writes, saved, states, get remote() { return remote; }, set remote(value) { remote = value; } };
}
const business = title => ({ enabled: true, items: [{ id: 'one', title, icon: 'scissors' }] });

test('home model writes only current module DTO, retaining legacy read-only without truncation', () => {
  const remote = record();
  remote.home.legacy = { description: '旧简介'.repeat(700), intro: { enabled: true, mediaIds: Array.from({ length: 20 }, (_, n) => 'image-' + n) }, services: { enabled: true, title: '旧业务', items: Array.from({ length: 9 }, (_, n) => ({ id: 's' + n, title: '旧项' + n, description: '长说明'.repeat(100), mediaIds: ['a' + n, 'b' + n] })) } };
  const original = JSON.stringify(remote), view = model.makeHomeView(remote.home);
  assert.equal(view.hero.mediaIds.length, 20);
  assert.equal(view.legacySections[0].description, remote.home.legacy.description);
  assert.equal(view.legacySections[1].items.length, 9);
  assert.equal(view.legacySections[1].items[8].mediaIds.length, 2);
  const draft = model.moduleDraft(remote.home, 'business'); assert.deepEqual(draft, { enabled: true, items: [] });
  draft.items.push({ id: 'new', title: '新业务', icon: 'pen-tool' });
  assert.equal(JSON.stringify(remote), original);
  assert.ok(!JSON.stringify(draft).includes('legacy'));
  assert.ok(!JSON.stringify(view).includes('sessionToken'));
});
test('home view preserves supplied scope and configured subtitles, hero fixed visible, factory content title', () => {
  const remote = record(); remote.home.modules.hero.enabled = false; remote.home.modules.factory = { enabled: true, title: '真实工厂标题', description: '简述', mediaIds: [] };
  remote.home.moduleOrder = ['factory', 'hero', 'business']; remote.home.legacy = { qualifications: { enabled: false, items: [{ id: 'x', title: '不可见', mediaIds: ['secret'] }] } };
  const view = model.makeHomeView(remote.home, {}, { homeModules: { business: { titleZh: '能力', subtitleEn: 'CAPABILITIES' } } });
  assert.equal(view.hero.enabled, true); assert.equal(view.modules[0].title, '真实工厂标题');
  assert.equal(view.modules.find(row => row.id === 'business').englishTitle, 'CAPABILITIES');
  assert.deepEqual(view.moduleOrder, ['factory', 'hero', 'business']); assert.equal(view.legacySections.length, 0);
  assert.ok(!view.modules.some(row => ['categories', 'featured', 'cooperation'].includes(row.id)));
});
test('hero-only published home never restores modules absent from its published scope', () => {
  const remote = record(), home = { schemaVersion: 2, moduleOrder: ['hero'], modules: { hero: remote.home.modules.hero } };
  const view = model.makeHomeView(home, {}, { homeModules: { factory: { defaultVisible: true, titleZh: '不可补入的工厂' }, business: { defaultVisible: true } } });
  assert.deepEqual(view.moduleOrder, ['hero']); assert.deepEqual(view.modules.map(row => row.id), ['hero']); assert.equal(view.hero.enabled, true);
  assert.ok(!JSON.stringify(view).includes('不可补入的工厂'));
  assert.deepEqual(model.layoutDraft(home).moduleOrder, model.HOME_MODULE_IDS, 'owner management retains six independent layout slots');
});
test('public home honors disabled modules and missing module records without adding defaults', () => {
  const remote = record(); remote.home.modules.business = { enabled: false, items: [{ id: 'b', title: '隐藏业务', icon: 'scissors' }] };
  remote.home.modules.factory = { enabled: false, title: '隐藏工厂', description: '隐藏简述', mediaIds: ['factory-image'] };
  remote.home.moduleOrder = ['hero', 'business', 'factory', 'cooperation']; delete remote.home.modules.cooperation;
  const view = model.makeHomeView(remote.home);
  assert.deepEqual(view.moduleOrder, ['hero', 'business', 'factory']); assert.deepEqual(view.modules.filter(row => row.enabled).map(row => row.id), ['hero']);
  assert.deepEqual(model.makeHomeView({ schemaVersion: 2, moduleOrder: [], modules: {} }).modules, []);
  assert.equal(model.makeHomeView({ schemaVersion: 2, moduleOrder: [], modules: {} }).hero, null);
});
test('home DTO exact rules reject excessive business, image counts, factory mixed video and UTF16 overflow', () => {
  assert.throws(() => model.assertModule('business', { enabled: true, items: Array.from({ length: 7 }, (_, i) => ({ id: 'x' + i, title: '业务', icon: '' })) }));
  assert.throws(() => model.assertModule('hero', { ...record().home.modules.hero, enabled: false }));
  assert.throws(() => model.assertModule('factory', { enabled: true, title: '', description: '', mediaIds: ['v', 'i'] }, { v: { kind: 'video' }, i: { kind: 'image' } }));
  assert.throws(() => model.assertModule('categories', { enabled: true, items: [{ id: 'a', title: '品类', description: '😀'.repeat(11), mediaIds: [] }] }));
  assert.deepEqual(model.assertModule('business', business('打版')), business('打版'));
});
test('home featured import is a new independent copy; source product untouched', () => {
  const source = { id: 'product-1', name: '白衬衫', description: '库内说明', sku: 'P001', mediaIds: ['image-1', 'image-2'] }, before = clone(source);
  const item = model.copyProduct(source); item.title = '首页白衬衫'; item.mediaIds.push('new-image');
  assert.notEqual(item.id, source.id); assert.deepEqual(source, before); assert.deepEqual(Object.keys(item).sort(), ['description', 'id', 'mediaIds', 'title']);
});
test('CAS coalesces rapid local changes, single inflight and late acknowledgment never covers newer intent', async () => {
  const first = deferred(), second = deferred(), calls = []; const original = record();
  const { subject } = controller({ write(version, value) { calls.push({ version, value }); return calls.length === 1 ? first.promise : second.promise; } });
  const a = subject.setDesired(business('A')); await turn();
  subject.setDesired(business('B')); subject.setDesired(business('C')); await turn(); assert.equal(calls.length, 1);
  const r1 = clone(original); r1.dataVersion = 2; r1.home.modules.business = business('A'); first.resolve(r1); await turn();
  assert.equal(calls.length, 2); assert.equal(calls[1].value.items[0].title, 'C'); assert.equal(calls[1].version, 2);
  assert.equal(subject.state().desired.items[0].title, 'C');
  const r2 = clone(r1); r2.dataVersion = 3; r2.home.modules.business = business('C'); second.resolve(r2); await a;
  assert.equal(subject.state().pending, false); assert.equal(subject.state().confirmed.items[0].title, 'C');
});
test('CAS repeated same-tick layout toggles and moves send final intent with mandatory hero', async () => {
  const remote = record(); let calls = 0;
  const subject = createHomeSaveController({ read: async () => clone(remote), select: value => model.layoutDraft(value.home), write: async (version, value) => { calls++; remote.home = model.withLayout(remote.home, value); remote.dataVersion++; return clone(remote); } });
  subject.start(remote); const layout = model.layoutDraft(remote.home); layout.visibility.categories = false;
  subject.setDesired(layout); layout.visibility.categories = true; layout.moduleOrder = model.moveItem(layout.moduleOrder, 1, 4); await subject.setDesired(layout);
  assert.equal(calls, 1); assert.equal(subject.state().desired.visibility.hero, true); assert.equal(subject.state().pending, false);
});
test('CAS global version changed by media safely rereads and replays unchanged module once', async () => {
  let remote = record(8), count = 0;
  const { subject } = controller({ read: async () => clone(remote), write: async (version, value) => { if (++count === 1) throw Object.assign(new Error('版本冲突'), { status: 409 }); assert.equal(version, 8); remote.home.modules.business = clone(value); remote.dataVersion = 9; return clone(remote); } });
  await subject.setDesired(business('新业务')); assert.equal(count, 2); assert.equal(subject.state().error, ''); assert.equal(subject.state().pending, false);
});
test('CAS target conflict preserves latest draft and requires explicit overwrite', async () => {
  let remote = record(5), writes = 0; remote.home.modules.business = business('其他位置');
  const { subject } = controller({ read: async () => clone(remote), write: async (version, value) => { writes++; if (writes === 1) throw Object.assign(new Error('版本冲突'), { status: 409 }); assert.equal(version, 5); remote.dataVersion++; remote.home.modules.business = clone(value); return clone(remote); } });
  await subject.setDesired(business('当前草稿')); assert.equal(subject.state().conflict, true); assert.equal(subject.state().desired.items[0].title, '当前草稿');
  await subject.save(); assert.equal(writes, 1); await subject.retry(); assert.equal(writes, 1);
  await subject.retry({ overwrite: true }); assert.equal(writes, 2); assert.equal(subject.state().pending, false);
});
test('CAS response lost after server commit reconciles before retry, no duplicate write', async () => {
  let remote = record(), writes = 0;
  const { subject } = controller({ read: async () => clone(remote), write: async (version, value) => { writes++; remote.home.modules.business = clone(value); remote.dataVersion++; throw new Error('连接中断'); } });
  await subject.setDesired(business('已提交')); assert.equal(subject.state().pending, true); await subject.retry();
  assert.equal(writes, 1); assert.equal(subject.state().pending, false); assert.equal(subject.state().record.dataVersion, 2);
});
test('CAS media refresh updates global version without replacing unsaved module draft', async () => {
  const remote = record(6), calls = [];
  const { subject } = controller({ read: async () => clone(remote), write: async (version, module) => { calls.push(version); remote.dataVersion++; remote.home.modules.business = module; return clone(remote); } });
  subject.setDesired(business('上传后草稿'), { save: false }); await subject.refreshVersion(); assert.equal(subject.state().desired.items[0].title, '上传后草稿');
  await subject.save(); assert.deepEqual(calls, [6]);
});
test('CAS detects remote target changes during media refresh and keeps draft', async () => {
  const remote = record(9); remote.home.modules.business = business('其他客户端');
  const { subject } = controller({ read: async () => clone(remote) }); subject.setDesired(business('本地'), { save: false }); await subject.refreshVersion();
  assert.equal(subject.state().conflict, true); assert.equal(subject.state().desired.items[0].title, '本地');
});
test('CAS disposed account ignores late success, access errors and clears scope', async () => {
  const pending = deferred(); let access = 0, saved = 0, states = 0;
  const { subject } = controller({ write: () => pending.promise, onAccessError: () => access++, onSaved: () => saved++, onState: () => states++ });
  const active = subject.setDesired(business('旧账号')); await turn(); subject.dispose(); const previous = states;
  pending.reject(Object.assign(new Error('旧会话过期'), { status: 401 })); await active;
  assert.equal(access, 0); assert.equal(saved, 0); assert.equal(states, previous); assert.equal(subject.state().desired, undefined);
});
test('CAS access failure stops and preserves draft for owner recovery', async () => {
  let access; const { subject } = controller({ write: async () => { throw Object.assign(new Error('会话过期'), { status: 401 }); }, onAccessError: value => { access = value; } });
  await subject.setDesired(business('草稿')); assert.equal(access.status, 401); assert.equal(subject.state().pending, true); assert.equal(subject.state().saving, false);
});
test('CAS never accepts a response whose target changed after command but before response read', async () => {
  const remote = record(3); remote.home.modules.business = business('后续写入'); let saved = 0;
  const { subject } = controller({ write: async () => clone(remote), onSaved: () => saved++ });
  await subject.setDesired(business('当前草稿')); assert.equal(subject.state().conflict, true); assert.equal(subject.state().desired.items[0].title, '当前草稿'); assert.equal(saved, 0);
});
test('CAS accepts server text normalization without duplicate writes', async () => {
  const remote = record(2); remote.home.modules.business = business('业务'); let count = 0;
  const { subject } = controller({ write: async () => { count++; return clone(remote); } });
  await subject.setDesired(business('  业务  ')); assert.equal(count, 1); assert.equal(subject.state().pending, false); assert.equal(subject.state().desired.items[0].title, '业务');
});

function pageHarness(t, key, remote = record()) {
  const calls = [], navigation = [], channelEvents = [];
  const channel = { once() {}, emit: (name, data) => channelEvents.push({ name, data }) };
  globalThis.wx = {
    getWindowInfo: () => ({ statusBarHeight: 24, windowWidth: 420 }), getDeviceInfo: () => ({ platform: 'devtools' }), getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    request(options) { calls.push(options); const path = new URL(options.url).pathname; let body;
      if (path.endsWith('/company/ui-config')) body = { schemaVersion: 2, dataVersion: remote.dataVersion, config: {} };
      else if (path.endsWith('/company/home') && options.method === 'GET') body = clone(remote);
      else if (/\/company\/home\/[^/]+$/.test(path) && options.method === 'PUT') { const id = path.split('/').at(-1); remote.home.modules[id] = clone(options.data.module); remote.dataVersion++; body = clone(remote); }
      else throw Error('Unexpected request: ' + path);
      queueMicrotask(() => options.success({ statusCode: 200, data: body, header: {} })); return { abort() {} };
    },
    navigateBack() { navigation.push({ back: true }); }, navigateTo(options) { navigation.push(options); options.success?.({ eventChannel: channel }); },
    hideKeyboard() {},
  };
  const definition = createHomeEditor(key), page = { ...definition, data: clone(definition.data), setData(patch) { Object.assign(this.data, patch); }, getOpenerEventChannel: () => channel };
  page.onLoad(); t.after(() => { page.onUnload(); delete globalThis.wx; });
  return { page, remote, calls, navigation, channelEvents };
}
test('independent home editor saves exactly one module using CAS and no legacy or config writes', async t => {
  const h = pageHarness(t, 'business'); await h.page.initialize({ merchantId: 'merchant', sessionToken: 'session' });
  h.page.addRow(); const id = h.page.data.rows[0].id;
  h.page.rowInput({ currentTarget: { dataset: { id, field: 'title' } }, detail: { value: '新主营业务' } });
  await h.page.save(); const writes = h.calls.filter(call => call.method === 'PUT'); assert.equal(writes.length, 1);
  assert.ok(writes[0].url.endsWith('/company/home/business')); assert.equal(writes[0].data.expectedDataVersion, 1);
  assert.deepEqual(Object.keys(writes[0].data).sort(), ['expectedDataVersion', 'module']); assert.equal(h.navigation.at(-1).back, true);
  assert.equal(h.channelEvents.at(-1).name, 'homeSaved');
});
test('D2 saves complete parent module draft with item edits and retained ordering', async t => {
  const remote = record(); remote.home.modules.categories.items = [{ id: 'old', title: '旧项', description: '', mediaIds: [] }];
  const h = pageHarness(t, 'item', remote), desired = model.moduleDraft(remote.home, 'categories'); desired.items[0].title = '父页尚未保存的更名';
  await h.page.initialize({ merchantId: 'merchant', sessionToken: 'secret', moduleId: 'categories', record: clone(remote), draft: desired, item: { id: 'new', title: '', description: '', mediaIds: [] } });
  h.page.fieldInput({ currentTarget: { dataset: { field: 'title' } }, detail: { value: '子页新项' } }); await h.page.save();
  const payload = h.calls.find(call => call.method === 'PUT').data;
  assert.equal(payload.module.items.length, 2); assert.equal(payload.module.items[0].title, '父页尚未保存的更名'); assert.equal(payload.module.items[1].title, '子页新项');
  assert.equal(h.channelEvents.at(-1).name, 'homeItemSaved'); assert.equal(h.channelEvents.at(-1).data.record.dataVersion, 2);
});
test('hero preview forwards unsaved data and private context through event channel only', async t => {
  const h = pageHarness(t, 'hero'); await h.page.initialize({ merchantId: 'merchant', sessionToken: 'private-token' });
  h.page.fieldInput({ currentTarget: { dataset: { field: 'name' } }, detail: { value: '未保存名称' } }); h.page.preview();
  const nav = h.navigation.at(-1), payload = h.channelEvents.at(-1);
  assert.equal(nav.url, '/pages/card/index?mode=preview'); assert.ok(!nav.url.includes('private-token'));
  assert.equal(payload.name, 'cardPreview'); assert.equal(payload.data.homeRecord.home.modules.hero.name, '未保存名称');
  assert.equal(payload.data.source, 'home'); assert.ok(!('homeRecord' in payload.data.draft)); assert.equal(h.calls.filter(call => call.method === 'PUT').length, 0);
});
test('home view is a request-free component and emits minimal public content events', () => {
  let definition; globalThis.Component = value => { definition = value; };
  const file = require.resolve('../../src/miniprogram/components/home-view/index'); delete require.cache[file]; require(file); delete globalThis.Component;
  const events = [], instance = { data: { query: ' 白衬衫 ' }, triggerEvent: (name, detail) => events.push({ name, detail }) };
  definition.methods.openMedia.call(instance, { currentTarget: { dataset: { id: 'image' } } }); definition.methods.openDetail.call(instance, { currentTarget: { dataset: { module: 'featured', id: 'feature' } } }); definition.methods.search.call(instance);
  assert.deepEqual(events, [{ name: 'openmedia', detail: { id: 'image' } }, { name: 'opendetail', detail: { moduleId: 'featured', itemId: 'feature' } }, { name: 'search', detail: { query: '白衬衫' } }]);
  const source = fs.readFileSync(file, 'utf8'); assert.ok(!/require\([^)]*(?:api|media|auth)/.test(source)); assert.ok(!source.includes('sessionToken'));
});

function mediaHarness(h, files, settings = {}) {
  const ratios = [], uploads = [], compressed = [], measured = [];
  const generated = new Map();
  let failingPath = settings.failingPath || '';
  wx.chooseMedia = options => options.success({ tempFiles: files });
  wx.getFileInfo = options => { measured.push(options.filePath); options.success({ size: settings.bytes || 2048 }); };
  wx.getImageInfo = options => options.success(generated.get(options.src) || { width: 1600, height: 2200 });
  wx.compressImage = options => { compressed.push(options); if (failingPath && options.src.includes(failingPath)) options.fail({ errMsg: 'compression failed' }); else { const tempFilePath = options.src + '.compressed.jpg'; generated.set(tempFilePath, { width: options.compressedWidth, height: options.compressedHeight }); options.success({ tempFilePath }); } };
  wx.getFileSystemManager = () => ({ readFile(options) { options.success({ data: Uint8Array.from([0xff, 0xd8, 0xff]).buffer }); }, unlink() {} });
  wx.navigateTo = options => {
    if (options.url !== '/pages/media/crop') throw new Error('Unexpected route ' + options.url);
    options.success({ eventChannel: { emit(name, payload) { assert.equal(name, 'cropSource'); ratios.push(payload.ratio); options.events.imageCropped({ tempFilePath: payload.src + '.cropped.jpg' }); } } });
  };
  wx.uploadFile = options => {
    uploads.push(options); const asset = { id: 'uploaded-' + uploads.length, kind: options.formData.kind, size: 2048 };
    h.remote.assets.push(asset); h.remote.dataVersion++;
    queueMicrotask(() => options.success({ statusCode: 200, data: JSON.stringify(asset) })); return { onProgressUpdate() {}, abort() {} };
  };
  return { ratios, uploads, compressed, measured, recover() { failingPath = ''; } };
}
test('hero uses P1 queue with forced 3:4 crop and compression; upload refreshes CAS version before save', async t => {
  const h = pageHarness(t, 'hero'); await h.page.initialize({ merchantId: 'merchant', sessionToken: 'session' });
  const media = mediaHarness(h, [{ tempFilePath: '/brand.jpg' }]); await h.page.addMedia({ currentTarget: { dataset: { kind: 'image' } } }); await h.page.mediaVersionRefresh;
  assert.deepEqual(media.ratios, [3 / 4]); assert.equal(media.uploads.length, 1); assert.ok(media.uploads[0].filePath.endsWith('.cropped.jpg.compressed.jpg'));
  assert.equal(h.page.data.draft.mediaIds[0], 'uploaded-1'); await h.page.save();
  const saved = h.calls.find(call => call.method === 'PUT'); assert.equal(saved.data.expectedDataVersion, 2); assert.deepEqual(saved.data.module.mediaIds, ['uploaded-1']);
});
test('factory forced 16:9 images, partial upload failure retains successes and only failed job retries', async t => {
  const h = pageHarness(t, 'factory'); await h.page.initialize({ merchantId: 'merchant', sessionToken: 'session' });
  const media = mediaHarness(h, [{ tempFilePath: '/one.jpg' }, { tempFilePath: '/two.jpg' }], { failingPath: 'two' });
  await h.page.addMedia({ currentTarget: { dataset: { kind: 'image' } } }); await h.page.mediaVersionRefresh;
  assert.deepEqual(media.ratios, [16 / 9, 16 / 9]); assert.equal(media.uploads.length, 1); assert.equal(h.page.data.queueFailed, true); assert.deepEqual(h.page.data.draft.mediaIds, ['uploaded-1']);
  await h.page.save(); assert.equal(h.calls.filter(call => call.method === 'PUT').length, 0);
  media.recover(); await h.page.retryUpload({ currentTarget: { dataset: { id: h.page.data.uploadJobs[0].id } } }); await h.page.mediaVersionRefresh;
  assert.equal(media.uploads.length, 2); assert.deepEqual(h.page.data.draft.mediaIds, ['uploaded-1', 'uploaded-2']); assert.equal(h.page.data.queueFailed, false);
});
test('failed home compression never uploads original and preserves recoverable queue job', async t => {
  const h = pageHarness(t, 'hero'); await h.page.initialize({ merchantId: 'merchant', sessionToken: 'session' });
  const media = mediaHarness(h, [{ tempFilePath: '/broken.jpg' }], { failingPath: 'broken' }); await h.page.addMedia({ currentTarget: { dataset: { kind: 'image' } } });
  assert.equal(media.uploads.length, 0); assert.equal(h.page.data.uploadJobs[0].state, 'failed'); assert.deepEqual(h.page.data.draft.mediaIds, []);
});
test('factory rejects measured video over 16MiB before upload', async t => {
  const h = pageHarness(t, 'factory'); await h.page.initialize({ merchantId: 'merchant', sessionToken: 'session' });
  const media = mediaHarness(h, [{ tempFilePath: '/video.mp4', size: 1000 }], { bytes: 16 * 1024 * 1024 + 1 }); await h.page.addMedia({ currentTarget: { dataset: { kind: 'video' } } });
  assert.equal(media.uploads.length, 0); assert.ok(media.measured.includes('/video.mp4')); assert.match(h.page.data.uploadJobs[0].error, /16 MiB/); assert.equal(h.page.data.error, ''); assert.equal(h.page.data.queueFailed, true);
});

function managerHarness(t, request) {
  let definition; globalThis.Component = value => { definition = value; };
  const file = require.resolve('../../src/miniprogram/components/home-manager/index'); delete require.cache[file]; require(file); delete globalThis.Component;
  globalThis.wx = { getDeviceInfo: () => ({ platform: 'devtools' }), getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }), getWindowInfo: () => ({ windowWidth: 420 }), hideKeyboard() {}, request };
  const events = [], manager = { ...definition.methods, active: true, loadGeneration: 0, data: { ...clone(definition.data), merchantId: 'merchant', sessionToken: 'session', uiConfig: {} }, setData(patch) { Object.assign(this.data, patch); }, triggerEvent(name, data) { events.push({ name, data }); } };
  t.after(() => { definition.lifetimes.detached.call(manager); delete globalThis.wx; });
  return { manager, events };
}
test('home manager locks hero, silently saves merged visibility and provides accessible reorder actions', async t => {
  const remote = record(), writes = [];
  const { manager, events } = managerHarness(t, options => {
    if (options.method === 'PUT') { writes.push(clone(options.data)); remote.home = model.withLayout(remote.home, options.data); remote.dataVersion++; }
    queueMicrotask(() => options.success({ statusCode: 200, data: clone(remote) })); return {};
  });
  await manager.refresh(); assert.equal(manager.data.rows.length, 6);
  manager.toggle({ currentTarget: { dataset: { id: 'hero' } } }); assert.equal(writes.length, 0);
  manager.toggle({ currentTarget: { dataset: { id: 'business' } } }); await manager.toggle({ currentTarget: { dataset: { id: 'categories' } } });
  assert.equal(writes.length, 1); assert.equal(writes[0].visibility.hero, true); assert.equal(writes[0].visibility.business, false); assert.equal(writes[0].visibility.categories, false);
  const sort = manager.sortMenu({ currentTarget: { dataset: { id: 'business' } } });
  await manager.onUiDialogAction({ detail: { id: manager.data.uiDialog.id, action: 'select', tapIndex: 1 } }); await sort; await manager.controller.save();
  assert.equal(manager.data.rows[2].id, 'business'); assert.ok(events.every(event => !JSON.stringify(event).includes('session')));
  manager.preview(); assert.equal(events.at(-1).name, 'preview'); assert.equal(events.at(-1).data.draft.schemaVersion, 2); assert.equal(events.at(-1).data.homeRecord.home.moduleOrder[2], 'business');
});
test('home manager ignores stale account GET error and clears old confirmed/desired scope at logout', async t => {
  const requests = []; const { manager, events } = managerHarness(t, options => { requests.push(options); return {}; });
  const old = manager.refresh(); manager.data.merchantId = 'new-account'; manager.data.sessionToken = 'new-token'; const next = manager.refresh();
  requests[1].success({ statusCode: 200, data: record(5) }); await next;
  requests[0].success({ statusCode: 401, data: { error: { message: '旧账号失效' } } }); await old;
  assert.equal(events.length, 0); assert.equal(manager.controller.state().record.dataVersion, 5);
  manager.data.sessionToken = ''; await manager.refresh(); assert.deepEqual(manager.data.rows, []); assert.equal(manager.controller, null); assert.equal(manager.data.loading, false);
});
test('home manager cancels interrupted drag without mutating layout', async t => {
  const { manager } = managerHarness(t, options => { options.success({ statusCode: 200, data: record() }); return {}; }); await manager.refresh();
  const before = clone(manager.controller.state().desired.moduleOrder); manager.dragStart({ currentTarget: { dataset: { id: 'business' } }, touches: [{ clientY: 20 }] }); manager.dragMove({ touches: [{ clientY: 300 }] }); manager.dragCancel(); manager.dragEnd();
  assert.deepEqual(manager.controller.state().desired.moduleOrder, before);
});
