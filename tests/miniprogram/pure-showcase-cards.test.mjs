import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = path => readFileSync(new URL('../../src/miniprogram/' + path, import.meta.url), 'utf8');
const componentSource = source('components/merchant-cards/index.js');
const shareSource = source('lib/card-share.js');
const posterSource = source('lib/share-poster.js');
const event = id => ({ target: { dataset: { id } }, currentTarget: { dataset: { id } } });
function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
function fixture() {
  const calls = [], native = [];
  let definition;
  let api = async path => path.endsWith('/home')
    ? { home: { modules: { hero: { name: '品牌', slogan: '真实简介' } } } }
    : { items: [{ id: 'one', name: '名片', companyName: '品牌', productCount: 3, coverMediaId: 'cover' }] };
  let downloader = async () => '/download/cover';
  let poster = async () => '/poster.jpg';
  const share = { exports: {} };
  vm.runInNewContext(shareSource, { module: share });
  const wx = {
    saveImageToPhotosAlbum(options) { native.push('save'); options.success(); },
    previewImage(options) { native.push('preview'); options.success(); },
  };
  vm.runInNewContext(componentSource, {
    Component(value) { definition = value; }, wx, Symbol,
    require(name) {
      if (name.endsWith('/ui-action')) return { uiActionMethods: {} };
      if (name.endsWith('/api')) return { request: (...args) => { calls.push(args); return api(...args); } };
      if (name.endsWith('/media')) return { downloadMedia: (...args) => downloader(...args) };
      if (name.endsWith('/card-share')) return share.exports;
      if (name.endsWith('/share-poster')) return {
        createSharePoster: (...args) => poster(...args),
        posterCall(run, message, current) {
          return new Promise((resolve, reject) => {
            if (!current()) return reject(Object.assign(new Error('cancelled'), { code: 'poster_scope_ended' }));
            run(resolve, error => reject(Object.assign(new Error(message), { errMsg: error.errMsg })));
          });
        },
      };
      throw new Error('Unexpected dependency: ' + name);
    },
  });
  const instance = {
    data: { ...structuredClone(definition.data), merchantId: 'merchant-a', sessionToken: 'token-a' },
    active: true, actorEpoch: Symbol(), generation: 0, events: [],
    setData(patch) {
      for (const [key, value] of Object.entries(patch)) {
        const match = /^items\[(\d+)\]\.(.*)$/.exec(key);
        if (match) this.data.items[+match[1]][match[2]] = value;
        else this.data[key] = value;
      }
    },
    triggerEvent(name, detail) { this.events.push({ name, detail }); },
    ...definition.methods,
  };
  return { instance, calls, native, wx, definition,
    setApi(value) { api = value; }, setDownload(value) { downloader = value; }, setPoster(value) { poster = value; } };
}
function switchOwner(instance) {
  instance.data.merchantId = 'merchant-b';
  instance.data.sessionToken = 'token-b';
  instance.actorEpoch = Symbol();
  instance.data.items = [];
  instance.data.formError = '';
  instance.data.posterBusy = '';
  instance.data.publishing = '';
  instance.posterCache = null;
}

test('名片列表仅读取已有模板及封面，不自动发布、生成或保存海报', async () => {
  const h = fixture();
  await h.instance.load();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0][0], '/api/merchants/merchant-a/cards/templates');
  assert.equal(h.calls[0][1].method, undefined);
  assert.equal(h.instance.data.items[0].cover, '/download/cover');
  assert.equal(h.instance.data.items[0].summary, '含 3 款');
  assert.equal(h.native.length, 0);
});

test('旧商家的列表结果不会写入新商家', async () => {
  const h = fixture(), pending = deferred();
  h.setApi(() => pending.promise);
  const loading = h.instance.load();
  switchOwner(h.instance);
  pending.resolve({ items: [{ id: 'old', name: '旧模板' }] });
  await loading;
  assert.equal(h.instance.data.items.length, 0);
  assert.equal(h.instance.data.loading, true);
});

test('旧商家的列表鉴权错误不会退出新商家', async () => {
  const h = fixture(), pending = deferred();
  h.setApi(() => pending.promise);
  const loading = h.instance.load();
  switchOwner(h.instance);
  pending.reject(Object.assign(new Error('old forbidden'), { status: 403 }));
  await loading;
  assert.equal(h.instance.events.length, 0);
  assert.equal(h.instance.data.loadError, '');
});

test('旧商家的封面鉴权错误不会退出新商家', async () => {
  const h = fixture(), download = deferred(), started = deferred();
  h.setDownload(() => { started.resolve(); return download.promise; });
  const loading = h.instance.load();
  await started.promise;
  switchOwner(h.instance);
  download.reject(Object.assign(new Error('old forbidden'), { status: 403 }));
  await loading;
  assert.equal(h.instance.events.length, 0);
});

test('一键转发沿用发布协议并返回真实名片路径', async () => {
  const h = fixture(), pending = deferred();
  await h.instance.load();
  h.setApi(() => pending.promise);
  const share = h.instance.buildShareMessage(event('one'));
  assert.equal(h.calls.at(-1)[0], '/api/merchants/merchant-a/cards/templates/one/publish');
  assert.equal(h.calls.at(-1)[1].method, 'POST');
  pending.resolve({ card: 'public-one', title: '名片' });
  assert.equal((await share.promise).path, '/pages/card/index?card=public-one');
  assert.equal(h.instance.data.publishing, '');
});

test('当前商家转发失败可见并解除忙碌状态', async () => {
  const h = fixture();
  await h.instance.load();
  h.setApi(async () => { throw new Error('share failed'); });
  await h.instance.buildShareMessage(event('one')).promise;
  assert.equal(h.instance.data.formError, 'share failed');
  assert.equal(h.instance.data.publishing, '');
});

test('切换商家后迟到分享不返回旧商家名片', async () => {
  const h = fixture(), pending = deferred();
  await h.instance.load();
  h.setApi(() => pending.promise);
  const share = h.instance.buildShareMessage(event('one'));
  switchOwner(h.instance);
  pending.resolve({ card: 'old-card' });
  assert.equal((await share.promise).path, '/pages/card/index');
  assert.equal(h.instance.data.formError, '');
});

test('切换商家后迟到分享鉴权错误不影响新商家', async () => {
  const h = fixture(), pending = deferred();
  await h.instance.load();
  h.setApi(() => pending.promise);
  const share = h.instance.buildShareMessage(event('one'));
  switchOwner(h.instance);
  pending.reject(Object.assign(new Error('old forbidden'), { status: 403 }));
  await share.promise;
  assert.equal(h.instance.events.length, 0);
  assert.equal(h.instance.data.formError, '');
});

test('点击预览后才读取品牌并生成海报，同商家可复用海报', async () => {
  const h = fixture();
  let rendered = 0;
  h.setPoster(async (owner, item) => { rendered++; assert.equal(item.description, '真实简介'); return '/poster.jpg'; });
  await h.instance.load();
  assert.equal(rendered, 0);
  await h.instance.previewPoster(event('one'));
  await h.instance.previewPoster(event('one'));
  assert.deepEqual(h.native, ['preview', 'preview']);
  assert.equal(rendered, 1);
  assert.equal(h.calls.filter(([path]) => path.endsWith('/company/home')).length, 1);
});

test('相册拒绝给出权限提示并清理海报缓存，允许下次重试', async () => {
  const h = fixture();
  await h.instance.load();
  h.wx.saveImageToPhotosAlbum = options => options.fail({ errMsg: 'saveImageToPhotosAlbum:fail auth deny' });
  await h.instance.savePoster(event('one'));
  assert.match(h.instance.data.formError, /相册权限/);
  assert.equal(h.instance.data.posterBusy, '');
  assert.equal(h.instance.posterCache, null);
});

test('切换商家后迟到品牌读取不会继续生成或保存海报', async () => {
  const h = fixture(), pending = deferred();
  await h.instance.load();
  h.setApi(() => pending.promise);
  h.setPoster(async () => assert.fail('stale poster generation'));
  const operation = h.instance.savePoster(event('one'));
  switchOwner(h.instance);
  pending.resolve({ home: { modules: {} } });
  await operation;
  assert.equal(h.native.length, 0);
  assert.equal(h.instance.posterCache, null);
});

test('切换商家后迟到海报不会触发原生预览', async () => {
  const h = fixture(), pending = deferred(), started = deferred();
  await h.instance.load();
  h.setPoster(() => { started.resolve(); return pending.promise; });
  const operation = h.instance.previewPoster(event('one'));
  await started.promise;
  switchOwner(h.instance);
  pending.resolve('/old-poster.jpg');
  await operation;
  assert.equal(h.native.length, 0);
  assert.equal(h.instance.data.formError, '');
});

test('查看自己的展厅仅向父页发送只读导航事件', () => {
  const h = fixture();
  h.instance.viewShowroom();
  assert.equal(h.instance.events[0].name, 'viewshowroom');
  assert.equal(h.calls.length, 0);
});

function canvasFixture(onExport) {
  const painted = [];
  const context = {
    fillRect() {}, drawImage() {},
    measureText(text) { return { width: Array.from(text).length * 30 }; },
    fillText(text, x, y) { painted.push({ text, x, y }); },
  };
  const canvas = { getContext() { return context; }, createImage() { return { width: 500, height: 700, set src(value) { this.onload(); } }; } };
  const component = { createSelectorQuery() { return { select() { return this; }, fields() { return this; }, exec(callback) { callback([{ node: canvas }]); } }; } };
  const module = { exports: {} };
  vm.runInNewContext(posterSource, { module, setTimeout, clearTimeout, wx: { canvasToTempFilePath: onExport } });
  return { createSharePoster: module.exports.createSharePoster, component, painted };
}

test('本地Canvas海报按尺寸导出，长文案截断且保留真实转发提示', async () => {
  const h = canvasFixture((options, owner) => {
    assert.equal(owner, h.component);
    assert.equal(options.destWidth, 720);
    assert.equal(options.destHeight, 1120);
    options.success({ tempFilePath: '/rendered.jpg' });
  });
  const path = await h.createSharePoster(h.component, { cover: '/cover.jpg', brand: '品牌'.repeat(80), title: '标题'.repeat(80), description: '介绍'.repeat(800) }, () => true);
  assert.equal(path, '/rendered.jpg');
  assert.ok(h.painted.some(row => row.text === '请通过微信转发的名片卡片打开'));
  assert.equal(h.painted.filter(row => row.y === 706).length, 1);
  assert.ok(h.painted.filter(row => row.y < 1010).every(row => Array.from(row.text).length <= 20));
});

test('迟到Canvas导出以取消结束，无法作为新商家海报使用', async () => {
  const exported = deferred();
  let current = true;
  const h = canvasFixture(options => exported.resolve(options));
  const rendering = h.createSharePoster(h.component, { title: '名片' }, () => current);
  const options = await exported.promise;
  current = false;
  options.success({ tempFilePath: '/late.jpg' });
  await assert.rejects(rendering, error => error.code === 'poster_scope_ended');
});
