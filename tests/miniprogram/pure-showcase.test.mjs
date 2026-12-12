import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir, readFile, access, mkdir } from 'node:fs/promises';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { installWx, mountPage, mountComponent, event, deferred, until } from './scene-harness.mjs';

// All identities and contacts in this file are synthetic. installWx intercepts
// every native request; the runner additionally blocks non-loopback TCP.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const mini = join(root, 'src/miniprogram');
const require = createRequire(import.meta.url);
const cardToken = 's'.repeat(43);
const sessionToken = 'owner-session-'.padEnd(43, 'x');
const expiresAt = '2099-01-01T00:00:00.000Z';
const read = path => readFile(join(mini, path), 'utf8');
async function filesIn(directory) {
  return (await Promise.all((await readdir(directory, { withFileTypes: true }))
    .filter(entry => !entry.name.includes('.private'))
    .map(entry => entry.isDirectory() ? filesIn(join(directory, entry.name)) : join(directory, entry.name)))).flat();
}
const sourceFiles = () => filesIn(mini).then(files => files.filter(path => /\.(?:js|json|wxml|wxss)$/.test(path)));
const tick = () => new Promise(done => setImmediate(done));
const jsonCopy = value => JSON.parse(JSON.stringify(value));
let compiled;
const wccWarnings = [];
async function wccRender(path, data) {
  if (!compiled) {
    const destination = join(root, 'tests/evidence/v2-pure-showcase/wcc-contract.js');
    await mkdir(dirname(destination), { recursive: true });
    const inputs = (await sourceFiles()).filter(file => file.endsWith('.wxml')).map(file => relative(mini, file).replaceAll('\\', '/'));
    const result = spawnSync('D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec/wcc.exe', ['-d', '-o', destination, ...inputs], { cwd: mini, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    compiled = { window: { __webview_engine_version__: 0.02 }, console: { ...console, warn: (...args) => wccWarnings.push(args.join(' ')) } };
    vm.createContext(compiled); vm.runInContext(await readFile(destination, 'utf8'), compiled);
  }
  // WCC deliberately rejects objects with a foreign realm constructor. Put the
  // Page data in its own VM realm so object component properties are preserved.
  const vmData = vm.runInContext('JSON.parse(' + JSON.stringify(JSON.stringify(data)) + ')', compiled);
  return compiled.$gwx(path)(vmData, {}, {});
}
const nodes = node => node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(nodes)] : [node];
const attribute = (node, key) => node?.attr?.[key] ?? node?.attr?.[key.replace(/-([a-z])/g, (_, character) => character.toUpperCase())];

test('正式小程序只注册两条展示路由，编辑上传页面和相关原生能力从包中移除', async () => {
  const app = JSON.parse(await read('app.json'));
  assert.deepEqual(app.pages, ['pages/index/index', 'pages/card/index']);
  const files = await sourceFiles();
  const violations = [];
  for (const file of files) {
    const path = relative(mini, file).replaceAll('\\', '/');
    const text = await readFile(file, 'utf8');
    if (/^pages\/(?:templates|media|home)\//.test(path) || /(?:editor|upload|crop)\.(?:js|json|wxml|wxss)$/.test(path)) violations.push(path + ': authoring file');
    if (/\bwx\s*\.\s*(?:chooseMedia|chooseImage|chooseVideo|uploadFile)\b|<\s*(?:web-view|textarea|form)\b|form-type\s*=\s*["']submit/i.test(text)) violations.push(path + ': authoring native API or form');
    if (path.endsWith('.wxml') && /(?:编辑|上传|新建|保存修改|批量录入|添加标签|删除模板|同步名片)/.test(text)) violations.push(path + ': authoring UI');
  }
  assert.deepEqual(violations, []);
});

test('正式包页面、组件与WXML/WXSS引用完整，搜索和开通码之外没有文本输入', async () => {
  const files = await sourceFiles();
  const app = JSON.parse(await read('app.json'));
  for (const page of app.pages) for (const extension of ['.js', '.json', '.wxml', '.wxss']) await access(join(mini, page + extension));
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    if (file.endsWith('.json')) {
      for (const target of Object.values(JSON.parse(text).usingComponents || {})) {
        const base = target.startsWith('/') ? join(mini, target.slice(1)) : resolve(dirname(file), target);
        for (const extension of ['.js', '.json', '.wxml', '.wxss']) await access(base + extension);
      }
    }
    if (/\.(?:wxml|wxss)$/.test(file)) {
      for (const match of text.matchAll(/(?:<(?:include|import)\b[^>]*\bsrc=["']([^"']+)["']|@import\s+["']([^"']+)["'])/g)) {
        const target = match[1] || match[2];
        await access(target.startsWith('/') ? join(mini, target.slice(1)) : resolve(dirname(file), target));
      }
    }
    if (file.endsWith('.wxml')) for (const [input] of text.matchAll(/<input\b[^>]*>/g)) assert.match(input, /search|invite|开通码/i, relative(mini, file) + ': unexpected input');
  }
});

test('API拒绝内容写入和访客表单请求，合法读取、登录绑定和已有发布仍可调用', async t => {
  const { calls } = installWx(t, () => ({ ok: true }));
  const { request } = require('../../src/miniprogram/lib/api');
  const blocked = [
    ['/api/merchants/one/company/profile', 'PUT', {}],
    ['/api/merchants/one/cards/templates', 'POST', {}],
    ['/api/merchants/one/cards/templates/t1', 'DELETE'],
    ['/api/merchants/one/cards/templates/t1/sync', 'POST'],
    ['/api/merchants/one/cards/templates/t1/refresh', 'POST'],
    ['/api/cards/' + cardToken + '/visitor', 'POST'],
    ['/api/cards/' + cardToken + '/contact', 'POST', { answers: {} }],
    ['/api/merchants/one/cards/templates/t1/publish', 'POST', { name: 'injected' }],
    ['/api/merchants/one/cards/templates/t1/operations', 'POST', { operation: 'sync' }],
  ];
  for (const [path, method, data] of blocked) await assert.rejects(request(path, { method, data, token: sessionToken }), /内容管理|后台/);
  assert.equal(calls.length, 0, 'blocked actions must not dispatch a native request');
  for (const [path, method, data] of [
    ['/api/cards/' + cardToken, 'GET'],
    ['/api/cards/' + cardToken + '/media/m1', 'HEAD'],
    ['/api/auth/wechat', 'POST', { code: 'synthetic-code' }],
    ['/api/auth/invite', 'POST', { code: 'SYNTHETIC' }],
    ['/api/merchants/one/cards/templates/t1/publish', 'POST'],
  ]) await request(path, { method, data, token: sessionToken });
  assert.equal(calls.length, 5);
});

test('分享载荷只包含公开card参数，拒绝非法标识且不带会话或商家身份', () => {
  const { cardShareMessage } = require('../../src/miniprogram/lib/card-share');
  const message = cardShareMessage({ card: cardToken, title: '合成展厅', sessionToken, merchantId: 'one' });
  assert.match(message.path, new RegExp('\\?card=' + cardToken + '$'));
  assert.equal(JSON.stringify(message).includes(sessionToken), false);
  assert.equal(/session|authorization|merchantId/i.test(JSON.stringify(message)), false);
  const malformed = cardShareMessage({ card: '../../private?token=' + sessionToken });
  assert.equal(malformed.path.includes('?'), false);
});

test('实际WCC首页品类为横滑条，四个品类均可到达详情事件且不会触发编辑', async t => {
  installWx(t, () => assert.fail('component must not request data'));
  const items = Array.from({ length: 4 }, (_, i) => ({ id: 'c' + i, title: '合成品类' + i, mediaIds: [] }));
  const component = mountComponent('components/home-view/index.js');
  const view = { modules: [{ id: 'categories', enabled: true, title: '生产品类', items }] };
  component.observers['view,media'].call(component, view, {});
  const tree = nodes(await wccRender('components/home-view/index.wxml', component.data));
  const strip = tree.find(node => attribute(node, 'class') === 'category-strip');
  assert.ok(strip, 'actual WCC tree must render a category scroll view');
  assert.equal(attribute(strip, 'scroll-x'), true);
  const cards = tree.filter(node => String(attribute(node, 'class')).includes('category-card'));
  assert.equal(cards.length, 4);
  const events = [];
  component.triggerEvent = (name, detail) => events.push({ name, detail });
  for (const card of cards) component.onUiAction(event({ uiHandler: attribute(card, 'data-ui-handler'), module: attribute(card, 'data-module'), id: attribute(card, 'data-id') }));
  assert.deepEqual(events, items.map(row => ({ name: 'opendetail', detail: { moduleId: 'categories', itemId: row.id } })));
  const css = await read('components/home-view/index.wxss');
  assert.match(css, /\.category-strip\s*\{[^}]*white-space:\s*nowrap/);
  assert.match(css, /\.category-card\s*\{[^}]*display:\s*inline-block/);
});

function merchantCards() {
  const component = mountComponent('components/merchant-cards/index.js', { merchantId: 'one', sessionToken });
  component.lifetimes.attached.call(component);
  return component;
}
const templateItem = { id: 't1', name: '合成名片', companyName: '合成商家', productCount: 2, coverMediaId: '' };
function installPosterCanvas(component) {
  const drawn = [], exports = [], previews = [], saves = [];
  const context = { fillRect() {}, drawImage() {}, measureText: text => ({ width: Array.from(text).length * 16 }), fillText: text => drawn.push(text) };
  const canvas = { getContext: () => context, createImage: () => ({ width: 600, height: 900, set src(_path) { queueMicrotask(() => this.onload()); } }) };
  component.createSelectorQuery = () => ({ select: () => ({ fields: () => ({ exec: callback => callback([{ node: canvas }]) }) }) });
  wx.canvasToTempFilePath = options => { exports.push({ width: options.canvas.width, height: options.canvas.height, fileType: options.fileType }); options.success({ tempFilePath: '/isolated/showcase-poster.jpg' }); };
  wx.previewImage = options => { previews.push(options); options.success?.({}); };
  wx.saveImageToPhotosAlbum = options => { saves.push(options); options.success?.({}); };
  return { drawn, exports, previews, saves };
}

test('名片组件只读列表后转发已有模板，未知模板不能发布且身份变更拦截迟到分享', async t => {
  const pending = deferred(); let delayPublish = false;
  const { calls } = installWx(t, call => {
    if (call.method === 'GET' && call.path.endsWith('/cards/templates')) return { items: [templateItem] };
    if (call.method === 'POST' && call.path.endsWith('/t1/publish')) return delayPublish ? pending.promise : { card: cardToken, title: templateItem.name };
    assert.fail('Unexpected request: ' + call.method + ' ' + call.path);
  });
  const component = merchantCards(); await until(() => !component.data.loading);
  assert.equal(component.data.items[0].summary, '含 2 款');
  const unknown = component.buildShareMessage(event({ id: 'missing' })); assert.equal(unknown.promise, undefined);
  const message = await component.buildShareMessage(event({ id: 't1' })).promise;
  assert.equal(message.path, '/pages/card/index?card=' + cardToken);
  assert.equal(calls.filter(row => row.method === 'POST').length, 1);
  delayPublish = true;
  const late = component.buildShareMessage(event({ id: 't1' })).promise;
  await tick();
  component.setData({ merchantId: 'two', sessionToken: 'different-owner'.padEnd(43, 'z') });
  component.observers['merchantId, sessionToken'].call(component);
  pending.resolve({ card: 'o'.repeat(43), title: '旧身份名片' });
  const fallback = await late;
  assert.equal(fallback.path.includes('o'.repeat(43)), false);
  assert.equal(component.data.formError, '');
  assert.equal(calls.some(row => /\/sync|\/refresh|\/preview/.test(row.path)), false);
  component.lifetimes.detached.call(component);
});

test('名片海报只读已存资料并本地导出保存，文案不伪称扫码展厅且不包含会话', async t => {
  const { calls } = installWx(t, call => {
    if (call.path.endsWith('/cards/templates')) return { items: [templateItem] };
    if (call.path.endsWith('/company/home')) return { home: { modules: { hero: { name: '合成商家', slogan: '合成介绍' } } } };
    assert.fail('Unexpected poster request: ' + call.path);
  });
  const component = merchantCards(); await until(() => !component.data.loading);
  const canvas = installPosterCanvas(component);
  await component.previewPoster(event({ id: 't1' }));
  await component.savePoster(event({ id: 't1' }));
  assert.deepEqual(canvas.exports, [{ width: 720, height: 1120, fileType: 'jpg' }]);
  assert.equal(canvas.previews.length, 1); assert.equal(canvas.saves.length, 1);
  assert.equal(canvas.saves[0].filePath, '/isolated/showcase-poster.jpg');
  assert.match(component.data.feedback, /保存/);
  assert.ok(canvas.drawn.includes(templateItem.name));
  assert.equal(/扫码|小程序码|展厅码|session|token/i.test(canvas.drawn.join(' ')), false);
  assert.equal(calls.every(row => row.method === 'GET'), true);
  component.lifetimes.detached.call(component);
});

test('名片海报读取中退出后不导出、不预览、不保存，也不回填旧身份状态', async t => {
  const pending = deferred();
  installWx(t, call => call.path.endsWith('/cards/templates') ? { items: [templateItem] } : pending.promise);
  const component = merchantCards(); await until(() => !component.data.loading);
  const canvas = installPosterCanvas(component);
  const action = component.previewPoster(event({ id: 't1' }));
  await tick(); component.lifetimes.detached.call(component);
  const state = jsonCopy(component.data);
  pending.resolve({ home: { modules: { hero: { name: '迟到商家' } } } });
  await action;
  assert.deepEqual(component.data, state);
  assert.deepEqual([canvas.exports.length, canvas.previews.length, canvas.saves.length], [0, 0, 0]);
});

test('海报相册权限拒绝给出可操作错误，重复点击只生成一次且不会调用发布', async t => {
  const home = deferred();
  const { calls } = installWx(t, call => call.path.endsWith('/cards/templates') ? { items: [templateItem] } : home.promise);
  const component = merchantCards(); await until(() => !component.data.loading);
  const canvas = installPosterCanvas(component);
  wx.saveImageToPhotosAlbum = options => options.fail({ errMsg: 'saveImageToPhotosAlbum:fail auth deny' });
  const first = component.savePoster(event({ id: 't1' }));
  const duplicate = component.savePoster(event({ id: 't1' }));
  home.resolve({ home: { modules: { hero: { name: '合成商家' } } } });
  await Promise.all([first, duplicate]);
  assert.equal(canvas.exports.length, 1);
  assert.match(component.data.formError, /相册权限.*微信设置/);
  assert.equal(component.data.feedback, '');
  assert.equal(component.data.posterBusy, '');
  assert.equal(calls.filter(call => call.path.endsWith('/company/home')).length, 1);
  assert.equal(calls.every(call => call.method === 'GET'), true);
  component.lifetimes.detached.call(component);
});

function publicProjection(schemaVersion = 2, patch = {}) {
  const products = [
    { id: 'p1', name: '合成衬衫', sku: 'C01', description: '合成说明', mediaIds: ['m1'], categoryId: 'shirts', categoryName: '衬衫', tagNames: ['棉'] },
    { id: 'p2', name: '合成外套', sku: 'C02', description: '', mediaIds: ['m2'], categoryId: 'coats', categoryName: '外套', tagNames: ['秋冬'] },
  ];
  const home = { schemaVersion: 2, moduleOrder: ['hero', 'categories'], modules: {
    hero: { enabled: true, name: '合成公开展厅', description: '合成介绍', mediaIds: ['hero'] },
    categories: { enabled: true, items: [{ id: 'c1', title: '合成品类', description: '品类介绍', mediaIds: ['m1'] }] },
  } };
  return { schemaVersion, revision: 'revision-one', sceneType: 'merchant',
    company: schemaVersion === 2 ? { name: '合成公开展厅', home } : { name: '合成旧展厅', description: '旧版介绍', intro: { enabled: true, mediaIds: ['hero'] } },
    uiConfig: { contact: { questionnaireMode: 'off' } },
    assets: ['hero', 'm1', 'm2'].map(id => ({ id, kind: 'image', src: '/isolated/' + id + '.jpg' })),
    products, productCount: products.length, contact: { locked: true, maskedPhone: '138****0000' },
    publicGroups: [{ id: 'g1', name: '上装', productIds: ['p1'] }, { id: 'g2', name: '外套', productIds: ['p2'] }], showTabs: true, ...patch };
}
function mountedPage(t, entry = 'pages/card/index.js') {
  const page = mountPage(entry);
  t.after(() => page.live && page.onUnload?.());
  return page;
}

test('根入口无参数显示完整官方示例，介绍/画册/详情/收藏/转发无需网络或微信登录', async t => {
  const { calls, storage } = installWx(t, () => assert.fail('bundled example must not request a service'));
  let logins = 0; wx.login = () => { logins++; };
  const p = mountedPage(t, 'pages/index/index.js'); await p.onLoad({}); await tick();
  assert.equal(p.data.mode, 'demo'); assert.equal(p.data.error, '');
  assert.ok(p.data.homeView.modules.some(row => row.id === 'hero'));
  assert.ok(p.data.homeView.modules.find(row => row.id === 'categories').items.length >= 3);
  assert.deepEqual(p.data.tabs.map(row => row.id), ['company', 'products', 'contact', 'cards']);
  p.selectTab(event({ tab: 'products' })); await tick();
  assert.ok(p.data.products.length >= 3);
  const product = p.data.products[0]; await p.openProduct(event({ id: product.id }));
  assert.equal(p.data.detail.id, product.id); assert.ok(p.data.photos[0].src.startsWith('/assets/'));
  p.toggleLike(event({ id: product.id })); assert.equal(p.data.likes[product.id], true);
  p.back(); assert.equal(p.data.detailKind, '');
  const share = p.onShareAppMessage(); assert.equal(share.path.includes('?'), false);
  p.selectTab(event({ tab: 'cards' }));
  assert.equal(logins, 0); assert.equal(p.data.loggedIn, false);
  assert.equal(calls.length, 0); assert.equal(storage.size, 0);
});

test('访客v2画册分组、搜索、版本详情、收藏重进和转发都只作用当前发布范围', async t => {
  const projection = publicProjection();
  const { calls } = installWx(t, call => {
    if (call.path === '/api/cards/' + cardToken) return projection;
    if (call.path === '/api/cards/' + cardToken + '/products/p2?v=revision-one') return projection.products[1];
    assert.fail('Unexpected public request: ' + call.path);
  });
  const p = mountedPage(t); await p.onLoad({ card: cardToken });
  assert.equal(p.data.mode, 'guest'); assert.equal(p.data.error, '');
  assert.deepEqual(p.data.tabs.map(row => row.id), ['company', 'products', 'contact']);
  p.selectTab(event({ tab: 'products' })); await p.v2Group({ detail: { id: 'g2' } });
  assert.deepEqual(p.data.products.map(row => row.id), ['p2']);
  await p.v2Search({ detail: { query: '不存在' } }); assert.equal(p.data.products.length, 0);
  await p.v2Search({ detail: { query: 'C02' } }); assert.deepEqual(p.data.products.map(row => row.id), ['p2']);
  await p.openProduct(event({ id: 'p2' })); assert.equal(p.data.detail.id, 'p2');
  p.toggleLike(event({ id: 'p2' })); p.toggleLike(event({ id: 'outside' }));
  assert.equal(p.data.likes.p2, true); assert.equal(p.data.likes.outside, undefined);
  let copied; wx.setClipboardData = options => { copied = options.data; };
  p.copyFavoriteCodes(); assert.equal(copied, 'C02');
  const message = p.onShareAppMessage(); assert.equal(message.path, '/pages/card/index?card=' + cardToken);
  p.onUnload();
  const again = mountedPage(t); await again.onLoad({ card: cardToken }); assert.equal(again.data.likes.p2, true);
  assert.equal(calls.every(call => call.method === 'GET'), true);
  assert.equal(calls.some(call => call.path.includes('/api/merchants/')), false);
});

test('schema1既有43位分享名片仍按公开投影展示、查详情和转发', async t => {
  const projection = publicProjection(1, { showTabs: false });
  const { calls } = installWx(t, call => call.path.includes('/products/p1') ? projection.products[0] : projection);
  const p = mountedPage(t); await p.onLoad({ card: cardToken });
  assert.equal(p.data.companyView.name, '合成旧展厅');
  p.selectTab(event({ tab: 'products' })); p.inputSearch(event({}, 'C01')); await tick();
  assert.deepEqual(p.data.products.map(row => row.id), ['p1']);
  await p.openProduct(event({ id: 'p1' })); assert.equal(p.data.detail.id, 'p1');
  assert.equal(p.onShareAppMessage().path, '/pages/card/index?card=' + cardToken);
  assert.equal(calls.some(call => call.path.startsWith('/api/dev/')), false);
  assert.equal(calls.every(call => call.method === 'GET'), true);
});

test('非法或缺损card参数显示无效链接，不回退示例、不登录、不访问服务', async t => {
  const { calls } = installWx(t, () => assert.fail('invalid links must never request'));
  for (const card of ['', 'short', 'a'.repeat(42), 'a'.repeat(44), '../' + cardToken, null, ['a']]) {
    const p = mountedPage(t); await p.onLoad({ card });
    assert.equal(p.data.card, null); assert.match(p.data.error, /无效/); assert.equal(p.data.mode, 'guest');
    p.onUnload();
  }
  assert.equal(calls.length, 0);
});

test('公开联系方式提供拨号、复制微信和受限QR下载，required投影不暴露字段或提交入口', async t => {
  let locked = false;
  const publicContact = { locked: false, name: '合成联系人', phone: '+86 138-0000-0000', wechatId: 'synthetic-wechat', address: '合成地址', qrMediaId: 'qr1' };
  const { calls } = installWx(t, call => {
    if (call.path === '/api/cards/' + cardToken) return publicProjection(2, { uiConfig: { contact: { questionnaireMode: locked ? 'required' : 'off' } } });
    if (call.path.includes('/contact?v=')) return { revision: 'revision-one', contact: locked ? { locked: true, maskedPhone: '138****0000' } : publicContact };
    assert.fail('Unexpected contact request: ' + call.path);
  });
  const copied = [], phones = [], previews = [];
  wx.setClipboardData = options => copied.push(options.data); wx.makePhoneCall = options => phones.push(options.phoneNumber); wx.previewImage = options => previews.push(options.current);
  const p = mountedPage(t); await p.onLoad({ card: cardToken }); p.selectTab(event({ tab: 'contact' }));
  await p.refreshContact(); await until(() => Boolean(p.data.contactQrSrc));
  p.copyContactPhone(); p.copyContactWechat(); p.callContactPhone(); p.openContactQr();
  assert.deepEqual(copied, [publicContact.phone, publicContact.wechatId]); assert.deepEqual(phones, ['+8613800000000']); assert.equal(previews.length, 1);
  assert.ok(calls.some(call => call.method === 'DOWNLOAD' && call.path.endsWith('/contact/qr')));
  p.onUnload(); locked = true;
  const required = mountedPage(t); await required.onLoad({ card: cardToken }); required.selectTab(event({ tab: 'contact' })); await required.refreshContact();
  await required.revealContact(); required.copyContactPhone(); required.copyContactWechat(); required.callContactPhone(); required.openContactQr();
  assert.equal(required.data.contactCardView.locked, true);
  assert.equal(JSON.stringify(required.data.contactCardView).includes(publicContact.wechatId), false);
  assert.equal(Object.hasOwn(required.data.contactCardView, 'phone'), false);
  assert.equal(required.submitQuestionnaire, undefined); assert.equal(required.data.questionnaireOpen, undefined);
  const tree = nodes(await wccRender('pages/card/index.wxml', required.data));
  const visibleText = tree.filter(row => typeof row === 'string').join(' ');
  assert.ok(tree.some(node => String(attribute(node, 'class')).includes('v2-contact-page')), 'contact include must produce a real contact page');
  assert.ok(tree.some(node => /contact-card$/.test(node?.tag || '') && attribute(node, 'view')?.locked === true), 'actual contact component receives a locked view');
  const contactTree = nodes(await wccRender('components/contact-card/index.wxml', { cardView: required.data.contactCardView }));
  assert.match(contactTree.filter(row => typeof row === 'string').join(' '), /联系方式尚未公开/);
  assert.deepEqual(wccWarnings, [], 'WCC imports and includes must resolve rather than silently rendering blank');
  assert.equal(visibleText.includes(publicContact.wechatId), false);
  assert.equal(tree.some(node => /textarea|input|form/.test(node?.tag || '')), false);
  assert.deepEqual([copied.length, phones.length, previews.length], [2, 1, 1]);
  assert.equal(calls.every(call => ['GET', 'DOWNLOAD'].includes(call.method)), true);
});

function ownerReply(call) {
  if (call.path.endsWith('/company/home')) return { dataVersion: 4, home: { schemaVersion: 2, moduleOrder: ['hero'], modules: { hero: { enabled: true, name: '合成自有展厅', mediaIds: [] } } }, assets: [] };
  if (call.path.endsWith('/company/ui-config')) return { dataVersion: 4, config: { contact: { questionnaireMode: 'off' } } };
  if (call.path.endsWith('/company/contact?schemaVersion=2')) return { name: '自有联系人', phone: '13800000000', wechatId: 'owner-wechat', qrMediaId: '', assets: [] };
  if (call.path.includes('/catalog/products?')) return { items: [{ id: 'own-product', name: '自有款式', sku: 'OWN-1', mediaIds: [], assets: [] }], total: 1 };
  assert.fail('Unexpected owner request: ' + call.method + ' ' + call.path);
}
const session = merchant => ({ token: sessionToken, expiresAt, merchant });
const enabledMerchant = { id: 'one', enabled: true, sceneType: 'merchant' };

test('微信登录和开通码绑定仅在名片Tab显式执行，绑定后重新验证身份并只读自有展厅', async t => {
  let bound = false, loginCalls = 0;
  const { calls } = installWx(t, call => {
    if (call.path === '/api/auth/wechat') return session(null);
    if (call.path === '/api/auth/invite') { bound = true; assert.deepEqual(call.data, { code: 'SYNTHETIC-CODE' }); return { merchantId: 'one' }; }
    if (call.path === '/api/auth/session') return { merchant: bound ? enabledMerchant : null };
    return ownerReply(call);
  });
  wx.login = options => { loginCalls++; options.success({ code: 'synthetic-login-code' }); };
  const p = mountedPage(t, 'pages/index/index.js'); await p.onLoad({});
  assert.equal(loginCalls, 0); assert.equal(calls.length, 0);
  p.selectTab(event({ tab: 'cards' })); await p.login();
  assert.equal(p.data.loggedIn, true); assert.equal(p.data.activeMerchantId, ''); assert.equal(p.data.mode, 'demo');
  p.inputInvite(event({}, ' SYNTHETIC-CODE ')); await p.bindInvite();
  assert.equal(p.data.activeMerchantId, 'one'); assert.equal(p.data.mode, 'owner');
  assert.equal(p.data.card.company.name, '合成自有展厅'); assert.equal(p.data.card.products[0].id, 'own-product');
  assert.equal(calls.filter(call => call.method !== 'GET').length, 2);
  assert.ok(calls.some(call => call.path === '/api/auth/session'));
  assert.ok(calls.filter(call => call.path.startsWith('/api/merchants/')).every(call => call.token === sessionToken && call.method === 'GET'));
  assert.equal(p.onShareAppMessage().path.includes(sessionToken), false);
});

test('缓存会话先由服务校验，禁用账号不读取自有资料，访客入口不恢复商家会话', async t => {
  const { calls, storage } = installWx(t, call => {
    if (call.path === '/api/auth/session') return { merchant: { ...enabledMerchant, enabled: false } };
    if (call.path === '/api/cards/' + cardToken) return publicProjection();
    assert.fail('Disabled identity must not read owner data: ' + call.path);
  });
  storage.set('enterprise-card:merchant-session:v1', { token: sessionToken, expiresAt });
  const p = mountedPage(t, 'pages/index/index.js'); await p.onLoad({});
  assert.equal(p.data.loggedIn, false); assert.equal(p.data.mode, 'demo');
  assert.equal(storage.has('enterprise-card:merchant-session:v1'), false);
  const guest = mountedPage(t); await guest.onLoad({ card: cardToken });
  assert.equal(calls.filter(call => call.path === '/api/auth/session').length, 1);
  assert.equal(calls.some(call => call.path.startsWith('/api/merchants/')), false);
});

test('退出登录后迟到的自有展厅读取不覆盖官方示例，页面卸载后迟到登录不启动读取', async t => {
  const pendingOwner = deferred(), pendingLogin = deferred(); let loginNumber = 0;
  const { calls } = installWx(t, call => {
    if (call.path === '/api/auth/wechat') return ++loginNumber === 1 ? session(enabledMerchant) : pendingLogin.promise;
    if (call.path.startsWith('/api/merchants/')) return pendingOwner.promise.then(() => ownerReply(call));
    assert.fail('Unexpected identity request: ' + call.path);
  });
  wx.login = options => options.success({ code: 'synthetic-login-code' });
  const p = mountedPage(t, 'pages/index/index.js'); await p.onLoad({});
  const signingIn = p.login(); await until(() => calls.some(call => call.path.endsWith('/company/home')));
  p.logout(); const name = p.data.card.company.name;
  pendingOwner.resolve(); await signingIn;
  assert.equal(p.data.mode, 'demo'); assert.equal(p.data.activeMerchantId, ''); assert.equal(p.data.card.company.name, name);
  const next = mountedPage(t, 'pages/index/index.js'); await next.onLoad({});
  const lateLogin = next.login(); await tick(); next.onUnload(); const data = jsonCopy(next.data), before = calls.length;
  pendingLogin.resolve(session(enabledMerchant)); await lateLogin;
  assert.deepEqual(next.data, data); assert.equal(calls.length, before);
});

test('访客详情和联系方式卸载后到达不会回填或触发拨号复制与新请求', async t => {
  const pendingDetail = deferred(), pendingContact = deferred();
  const { calls } = installWx(t, call => {
    if (call.path === '/api/cards/' + cardToken) return publicProjection();
    if (call.path.includes('/products/')) return pendingDetail.promise;
    if (call.path.includes('/contact?')) return pendingContact.promise;
    assert.fail('Unexpected late request: ' + call.path);
  });
  const p = mountedPage(t); await p.onLoad({ card: cardToken });
  const detail = p.openProduct(event({ id: 'p1' })); const contact = p.refreshContact(); await tick();
  p.onUnload(); const state = jsonCopy(p.data), count = calls.length;
  pendingDetail.resolve(publicProjection().products[0]); pendingContact.resolve({ revision: 'revision-one', contact: { locked: false, phone: '13800000000', wechatId: 'late-contact' } });
  await Promise.all([detail, contact]); assert.deepEqual(p.data, state); assert.equal(calls.length, count);
});

test('wx.login迟到发生在退出之后时不再交换code或复活缓存会话', async t => {
  const { calls, storage } = installWx(t, () => assert.fail('a cancelled login must not exchange its code'));
  let callback; wx.login = options => { callback = options; };
  const p = mountedPage(t, 'pages/index/index.js'); await p.onLoad({});
  const login = p.login(); p.logout();
  const state = jsonCopy(p.data); callback.success({ code: 'late-code' }); await login;
  assert.deepEqual(p.data, state); assert.equal(calls.length, 0); assert.equal(storage.size, 0);
});

test('登录POST迟到发生在退出之后时不写缓存、不进入自有展厅', async t => {
  const reply = deferred();
  const { calls, storage } = installWx(t, call => {
    assert.equal(call.path, '/api/auth/wechat'); return reply.promise;
  });
  wx.login = options => options.success({ code: 'synthetic-code' });
  const p = mountedPage(t, 'pages/index/index.js'); await p.onLoad({});
  const login = p.login(); await until(() => calls.length === 1); p.logout();
  const state = jsonCopy(p.data); reply.resolve(session(enabledMerchant)); await login;
  assert.deepEqual(p.data, state); assert.equal(storage.size, 0); assert.equal(calls.length, 1);
});

for (const lateStatus of [200, 401]) test(`旧会话GET校验迟到${lateStatus}不会覆盖或清除新登录身份缓存`, async t => {
  const oldReply = deferred(); const newToken = 'new-session-'.padEnd(43, 'n');
  const { calls, storage } = installWx(t, call => {
    if (call.path === '/api/auth/session') return oldReply.promise;
    if (call.path === '/api/auth/wechat') return { token: newToken, expiresAt, merchant: null };
    assert.fail('No stale owner read expected: ' + call.path);
  });
  storage.set('enterprise-card:merchant-session:v1', { token: sessionToken, expiresAt });
  wx.login = options => options.success({ code: 'new-login-code' });
  const old = mountedPage(t, 'pages/index/index.js'); const restoring = old.onLoad({});
  await until(() => calls.some(call => call.path === '/api/auth/session')); old.logout();
  const fresh = mountedPage(t, 'pages/index/index.js'); await fresh.onLoad({}); await fresh.login();
  assert.equal(storage.get('enterprise-card:merchant-session:v1').token, newToken);
  oldReply.resolve(lateStatus === 200 ? { merchant: enabledMerchant } : { status: 401, body: { error: { message: 'synthetic expired' } } });
  await restoring;
  assert.equal(storage.get('enterprise-card:merchant-session:v1').token, newToken);
  assert.equal(fresh.data.loggedIn, true); assert.equal(old.data.loggedIn, false); assert.equal(old.data.mode, 'demo');
  assert.equal(calls.some(call => call.path.startsWith('/api/merchants/')), false);
});

test('联系方式读取失败后保持锁态，不回退旧投影中的明文电话或微信', async t => {
  const { calls } = installWx(t, call => call.path.includes('/contact?')
    ? { status: 503, body: { error: { message: '合成暂时不可用' } } }
    : publicProjection(2, { contact: { locked: false, phone: '13800000000', wechatId: 'old-visible-contact' } }));
  const actions = []; wx.setClipboardData = options => actions.push(options); wx.makePhoneCall = options => actions.push(options); wx.previewImage = options => actions.push(options);
  const p = mountedPage(t); await p.onLoad({ card: cardToken }); p.selectTab(event({ tab: 'contact' })); await p.refreshContact();
  assert.equal(p.data.contactCardView.locked, true); assert.match(p.data.contactError, /不可用/);
  assert.equal(JSON.stringify(p.data.contactCardView).includes('old-visible-contact'), false);
  p.copyContactPhone(); p.copyContactWechat(); p.callContactPhone(); p.openContactQr();
  assert.equal(actions.length, 0); assert.equal(calls.some(call => call.method === 'DOWNLOAD'), false);
});

test('已失效的合法分享链接显示失效状态，不回退官方示例或读取商家接口', async t => {
  const { calls } = installWx(t, () => ({ status: 404, body: { error: { message: 'synthetic missing card' } } }));
  const p = mountedPage(t); await p.onLoad({ card: cardToken });
  assert.equal(p.data.card, null); assert.equal(p.data.homeView, null); assert.equal(p.data.mode, 'guest');
  assert.match(p.data.error, /失效/); assert.equal(p.data.retryable, false);
  assert.equal(calls.length, 1); assert.equal(calls[0].path, '/api/cards/' + cardToken);
});

test('名片Tab通过父入口转发已有模板，旧账号错误不能退出新身份，当前账号拒绝会回到安全示例', async t => {
  installWx(t, call => call.path === '/api/auth/wechat' ? session(enabledMerchant) : ownerReply(call));
  wx.login = options => options.success({ code: 'synthetic-code' });
  const p = mountedPage(t, 'pages/index/index.js'); await p.onLoad({}); await p.login();
  let forwarded; p.selectComponent = id => { assert.equal(id, '#merchant-cards'); return { buildShareMessage: received => { forwarded = received; return { path: '/pages/card/index?card=' + cardToken }; } }; };
  p.selectTab(event({ tab: 'cards' })); const nativeEvent = { from: 'button', target: { dataset: { id: 't1' } } };
  assert.equal(p.onShareAppMessage(nativeEvent).path, '/pages/card/index?card=' + cardToken); assert.equal(forwarded, nativeEvent);
  p.onCardsAccessError({ currentTarget: { dataset: { merchantId: 'older-account' } }, detail: { status: 401 } });
  assert.equal(p.data.activeMerchantId, 'one');
  p.onCardsAccessError({ currentTarget: { dataset: { merchantId: 'one' } }, detail: { status: 403 } });
  assert.equal(p.data.activeMerchantId, ''); assert.equal(p.data.mode, 'demo'); assert.equal(p.data.loggedIn, false);
  assert.ok(p.data.card.company.name.includes('示例'));
});
