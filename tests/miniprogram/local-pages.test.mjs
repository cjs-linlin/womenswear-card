import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';
import { installMediaFiles } from './scene-harness.mjs';

const require = createRequire(import.meta.url);
// JPEG encoding of the existing 72x72 guest-image fixture at quality 80. The
// wx mock exports real JPEG bytes; native codec behavior remains a device check.
const jpegFixture = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCABIAEgDASIAAhEBAxEB/8QAGwABAAMBAQEBAAAAAAAAAAAAAAQFBgMCAQj/xAAyEAABAwIBCgQHAAMAAAAAAAABAAIDBBESBSElMTVBUWSBsQaRosEjMkRScYLwIkLh/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/APyoi9wxumlbGz5nGwWhhoqWmhvI1jvufJb31IM2i0mj+V9KaP5X0oM2i0mj+V9KaP5X0oM2i0mj+V9KTUVLUw3jaxt/lfH/AM1oM2i9zRuhldG8f5NNiiCTkjaMXXsVN8QE2gFzY4jbyULJG0YuvYqZ4h+n/b2QV9HSvqpcDMwHzOOoBT3ZFOE4ZwTuBbb3Tw+RinFxchpt5q2Y14ke5z8TDbC21sPH8oMrJG6KRzJGlrhmIK8KZlYg5QmIIIzDN+AoaArnw+TacXNhhNvNUyuPD31H6+6CHlfaMvTsETK+0ZenYIgZI2jF17FTPEP0/wC3soeSNoxdexVvlCjNXLAL4Y23xHfuzBBVZKppZpxIxxYxhzvHYK/mYZInMa8sJFg4awuNRNDQUwsAAMzGDf8A3FVFPlSZlSXykvjdraN34QRKiB9PKY5RYjyI4hdqCifVuNjgjGtxF8/BXk0MFdA0k4mnO1zdYSomhoKYWAAGZjBv/uKCjr6J9I4XOOM6nAWz8FN8PfUfr7qfTzQ19MbgEHM9h3f3Fc8n0ZpJZxfFG7DhO/frQVGV9oy9OwRMr7Rl6dgiBkjaMXXsVfVlQ2lgMjwTuAG8rMQyOhlbIz5mm4WhhraWph+I5jfuZJb31oKConfUSmSQ3cfIDgFyWk0fyvpTR/K+lBSUdbLS4hHYtP8Aq7VfiudRO+olMkhuT5AcAr/R/K+lNH8r6UFBTzvp5RJEbEeRHArS0dSyqhEjLjcQdxXHR/K+lfJq2lpofhuY77WR29tSCoyvtGXp2CKNNI6aV0jzdzjcog8IiICIiAiIgIiICIiD/9k=', 'base64');

test('registered WeChat pages and components include valid configuration', async () => {
  const appRoot = new URL('../../src/miniprogram/', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('app.json', appRoot), 'utf8'));
  const visited = new Set();
  async function checkConfig(file, component) {
    if (visited.has(file.href)) return;
    visited.add(file.href);
    const config = JSON.parse(await readFile(file, 'utf8'));
    assert.ok(config && typeof config === 'object' && !Array.isArray(config), `${file.pathname} must be a JSON object`);
    if (component) assert.equal(config.component, true, `${file.pathname} must register a component`);
    for (const path of Object.values(config.usingComponents ?? {})) {
      const reference = path.startsWith('/') ? new URL(`${path.slice(1)}.json`, appRoot) : new URL(`${path}.json`, file);
      await checkConfig(reference, true);
    }
  }
  for (const page of manifest.pages) await checkConfig(new URL(`${page}.json`, appRoot), false);
});

test('share parameters use the stable guest route and a packaged image', async () => {
  const { cardShareMessage, pendingCardShare } = require('../../src/miniprogram/lib/card-share.js');
  const identifier = 'test-token_123';
  const message = cardShareMessage({ card: identifier, title: '测试资料', path: '/pages/index/index' });
  assert.deepEqual(message, {
    title: '测试资料',
    path: '/pages/card/index?card=test-token_123',
    imageUrl: '/assets/card-dark.png',
  });
  const pending = pendingCardShare(Promise.resolve({ card: identifier, title: '测试资料' }));
  assert.equal(pending.path, '/pages/card/index');
  assert.deepEqual(await pending.promise, message);

  let reported;
  const expected = new Error('本地模拟发布失败');
  const failure = pendingCardShare(Promise.reject(expected), error => { reported = error; });
  assert.deepEqual(await failure.promise, cardShareMessage());
  assert.equal(reported, expected);
  assert.deepEqual(cardShareMessage(null), cardShareMessage());
  assert.deepEqual(cardShareMessage({ card: 'invalid&next=/pages/index/index', title: '内部模板' }), cardShareMessage());
});

function mountPage(path) {
  let definition;
  globalThis.Page = (page) => { definition = page; };
  delete require.cache[require.resolve(path)];
  require(path);
  return {
    ...definition,
    data: structuredClone(definition.data),
    setData(changes) { Object.assign(this.data, changes); },
  };
}

function input(page, method, value) {
  page[method]({ detail: { value } });
}

test('a retained guest page refreshes its publication when shown again', async (t) => {
  t.after(() => {
    delete globalThis.Page;
    delete globalThis.wx;
  });
  const card = 'a'.repeat(43);
  const company = { name: '旧名称', intro: { enabled: false, mediaIds: [] } };
  let projection = {
    card, revision: 'original', company, contact: { maskedPhone: '', locked: true }, assets: [],
    products: [
      { id: 'old-product', name: '旧款', sku: 'OLD', categoryId: '', tagNames: [], mediaIds: [] },
    ],
    productCount: 1,
  };
  globalThis.wx = {
    getDeviceInfo: () => ({ platform: 'devtools' }),
    getWindowInfo: () => ({ statusBarHeight: 44 }),
    request({ url, success }) {
      assert.equal(new URL(url).pathname, '/api/cards/' + card);
      success({ statusCode: projection ? 200 : 404, data: projection });
    },
  };
  const page = mountPage('../../src/miniprogram/pages/card/index.js');
  await page.onLoad({ card });
  page.selectTab({ currentTarget: { dataset: { tab: 'products' } } });
  input(page, 'inputSearch', '旧款');
  await page.onShow();
  assert.equal(page.data.query, '旧款');
  assert.equal(page.data.products[0].id, 'old-product');

  projection = { ...projection, revision: 'updated', company: { ...company, name: '新名称' }, products: [], productCount: 0 };
  await page.onShow();
  assert.equal(page.data.selectedTab, 'products');
  assert.equal(page.data.card.revision, 'updated');
  assert.equal(page.data.companyView.name, '新名称');
  assert.deepEqual(page.data.products, []);

  projection = null;
  await page.onShow();
  assert.equal(page.data.card, null);
  assert.match(page.data.error, /名片已失效/);
});

test('guest videos hydrate the authorized poster and play in the existing company region', async t => {
  t.after(() => { delete globalThis.wx; delete globalThis.Page; });
  const card = 'V'.repeat(43);
  const paths = [];
  const projection = {
    card, revision: 'video-revision', company: { name: 'Video company', intro: { enabled: true, mediaIds: ['clip'] } },
    assets: [{ id: 'clip', kind: 'video', hasPoster: true }], products: [], productCount: 0,
    contact: { maskedPhone: '', locked: true },
  };
  let stops = 0;
  globalThis.wx = {
    getDeviceInfo: () => ({ platform: 'devtools' }), getWindowInfo: () => ({ statusBarHeight: 44 }),
    request: options => options.success({ statusCode: 200, data: projection }),
    downloadFile(options) { paths.push(options.url); options.success({ statusCode: 200, tempFilePath: options.url.endsWith('poster?v=video-revision') ? 'clip.jpg' : 'clip.mp4' }); },
    createVideoContext: () => ({ stop() { stops++; } }),
  };
  const page = mountPage('../../src/miniprogram/pages/card/index.js');
  await page.onLoad({ card });
  await page.loadCompanyCovers();
  assert.equal(page.data.companyView.introMedia[0].posterSrc, 'clip.jpg');
  await page.previewCompanyMedia({ currentTarget: { dataset: { id: 'clip' } } });
  assert.equal(page.data.inlineVideoSrc, 'clip.mp4');
  assert.equal(page.data.inlineVideoId, 'clip');
  assert.equal(page.data.video, null);
  assert.ok(paths.every(path => path.includes('/api/cards/' + card + '/media/clip')));
  page.changeCompanySlide({ detail: { current: 0 } });
  assert.equal(page.data.inlineVideoId, '');
  assert.equal(stops, 1);
});

test('the company editor recovers from cancelled or stalled media operations', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => {
    delete globalThis.Page;
    delete globalThis.wx;
  });
  let picker;
  let fileRead;
  let reads = 0;
  let uploads = 0;
  globalThis.wx = {
    getDeviceInfo: () => ({ platform: 'devtools' }),
    chooseMedia(options) { picker = options; },
    getFileSystemManager: () => ({ readFile(options) { fileRead = options; reads++; } }),
    request({ method }) {
      assert.equal(method, 'POST');
      uploads++;
    },
  };
  const media = installMediaFiles(wx, { 'test.png': { bytes: jpegFixture, width: 72, height: 72, type: 'jpeg' } }, { interceptReads: false });
  const page = mountPage('../../src/miniprogram/pages/index/index.js');
  page.sessionToken = 'local-test';
  page.merchantId = 'test-company';
  page.setData({ company: { name: '测试资料', description: '' } });
  page.editCompany();
  const enterIntro = () => page.enterCompanyModule({ currentTarget: { dataset: { key: 'intro' } } });
  const selectImage = () => page.uploadCompanyMedia({ currentTarget: { dataset: { kind: 'image' } } });
  const image = { tempFiles: [{ tempFilePath: 'test.png', size: 128 }] };
  enterIntro();
  const dismissFailure = async (operation, message) => {
    for (let turn = 0; turn < 20 && !page.data.uiDialog; turn++) await new Promise(resolve => setImmediate(resolve));
    const dialog = page.data.uiDialog;
    assert.ok(dialog, 'The failed operation must open the shared error dialog');
    assert.match(dialog.content, message);
    await page.onUiDialogAction({ detail: { id: dialog.id, action: 'cancel' } });
    await operation;
    assert.equal(page.data.uiDialog, null);
    assert.equal(page.data.saveError, '');
  };

  const cancelled = selectImage();
  assert.equal(page.data.choosingMedia, true);
  assert.equal(page.data.uploadBusy, false);
  const activePicker = picker;
  await selectImage();
  assert.equal(picker, activePicker);
  picker.fail({ errMsg: 'chooseMedia:fail cancel' });
  await cancelled;
  assert.equal(page.data.choosingMedia, false);
  assert.equal(page.data.saveError, '');

  const leftEditor = selectImage();
  page.finishCompanyModule();
  assert.equal(page.data.choosingMedia, false);
  assert.equal(page.data.editorMode, 'overview');
  enterIntro();
  picker.success(image);
  await leftEditor;
  assert.equal(reads, 0);
  assert.equal(page.data.uploadBusy, false);

  const selectionTimeout = selectImage();
  t.mock.timers.tick(120000);
  await dismissFailure(selectionTimeout, /文件选择超时/);
  assert.equal(page.data.choosingMedia, false);
  assert.equal(page.data.uploadBusy, false);

  const readTimeout = selectImage();
  picker.success(image);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1);
  assert.equal(media.processed.length, 1);
  assert.notEqual(media.processed[0].tempFilePath, 'test.png');
  assert.equal(page.data.choosingMedia, false);
  assert.equal(page.data.uploadBusy, true);
  t.mock.timers.tick(15000);
  await dismissFailure(readTimeout, /读取文件超时/);
  assert.equal(page.data.uploadBusy, false);

  const uploadTimeout = selectImage();
  picker.success(image);
  await new Promise(resolve => setImmediate(resolve));
  fileRead.success({ data: 'test-media' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(uploads, 1);
  t.mock.timers.tick(46000);
  await dismissFailure(uploadTimeout, /上传超时/);
  assert.equal(page.data.uploadBusy, false);
});

test('company upload errors use a concise dialog and clear the failed item after dismissal', async t => {
  t.after(() => { delete globalThis.wx; delete globalThis.Page; });
  globalThis.wx = { showModal() { assert.fail('Business dialogs must use the shared custom layer'); } };
  const page = mountPage('../../src/miniprogram/pages/index/index.js');
  const removed = [];
  const queue = { remove: id => removed.push(id), retry: () => assert.fail('Unsupported formats must be reselected') };
  const shown = page.presentUploadError(Object.assign(new Error('请上传 JPEG、PNG、WebP、GIF 图片或 MP4 视频。'), { status: 415 }), { id: 'bad-video', kind: 'video' }, queue);
  const modal = page.data.uiDialog;
  assert.equal(modal.title, '上传失败');
  assert.equal(modal.content, '视频格式不支持，请换一个视频。');
  assert.equal(modal.showCancel, false);
  assert.equal(page.data.saveError, '');
  await page.onUiDialogAction({ detail: { id: modal.id, action: 'confirm' } });
  await shown;
  assert.deepEqual(removed, ['bad-video']);
});

test('page authentication contracts preserve real local invitation, company and guest operations with an isolated identity adapter', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-mini-'));
  const filename = join(directory, 'merchants.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  let service;
  t.after(async () => {
    delete globalThis.Page;
    delete globalThis.wx;
    try {
      if (service) await service.close();
    } finally {
      for (const suffix of ['', '-wal', '-shm', '-journal']) {
        await rm(filename + suffix, { force: true });
      }
      await rmdir(directory);
    }
  });

  service = await startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development', filename, adminToken, port: 0 });
  const requests = [];
  let platform = 'devtools';
  let cropOpens = 0;
  let cancelCrop = false;
  let identityToken = '';
  let identityCode = 'expired-code';
  globalThis.wx = {
    login({ success }) { success({ code: identityCode }); },
    getDeviceInfo: () => ({ platform }),
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getWindowInfo: () => ({ statusBarHeight: 44, windowWidth: 390 }),
    getMenuButtonBoundingClientRect: () => ({ left: 302, top: 50, height: 32 }),
    navigateTo(options) {
      cropOpens++;
      assert.equal(options.url, '/pages/media/crop');
      options.success({ eventChannel: { emit(name, value) {
        assert.equal(name, 'cropSource');
        options.events.imageCropped(cancelCrop ? null : { tempFilePath: value.src });
      } } });
    },
    chooseMedia({ mediaType, success }) {
      const [kind] = mediaType;
      success({ tempFiles: [{ tempFilePath: kind === 'video' ? 'sample.mp4' : 'guest-image.png' }] });
    },
    getFileSystemManager: () => ({
      readFile({ filePath, encoding, success, fail }) {
        if (filePath === 'sample.mp4') {
          const videoHeader = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d646174', 'hex');
          success({ data: videoHeader.toString(encoding) });
          return;
        }
        readFile(new URL('../../src/miniprogram/assets/' + (filePath === 'downloaded-image.png' ? 'guest-image.png' : filePath), import.meta.url), encoding).then(data => success({ data }), fail);
      },
    }),
    downloadFile({ url, header, success, fail }) {
      fetch(service.url + new URL(url).pathname, { headers: header }).then(async (response) => {
        await response.arrayBuffer();
        success({ statusCode: response.status, tempFilePath: 'downloaded-image.png' });
      }).catch(fail);
    },
    request(options) {
      const { pathname } = new URL(options.url);
      requests.push({ pathname, authenticated: Boolean(options.header.Authorization) });
      // The page uses the future formal authentication contract. This isolated
      // adapter supplies a synthetic identity; all business data still reaches
      // the actual local server. It is not a real WeChat identity validation.
      if (pathname === '/api/auth/wechat' && options.data.code !== 'valid-code') {
        queueMicrotask(() => options.success({ statusCode: 401, data: {} }));
        return;
      }
      const exchanging = pathname === '/api/auth/wechat';
      if (exchanging) assert.deepEqual(options.data, { code: 'valid-code' });
      const mappedPath = exchanging || pathname === '/api/auth/session' ? '/api/dev/session'
        : pathname === '/api/auth/invite' ? '/api/dev/invite/redemptions' : pathname;
      fetch(service.url + mappedPath, {
        method: exchanging ? 'GET' : options.method,
        headers: exchanging ? { Authorization: 'Bearer ' + identityToken } : options.header,
        body: exchanging || options.data === undefined ? undefined : JSON.stringify(options.data),
      }).then(async (response) => {
        const data = await response.json();
        options.success({ statusCode: response.status, data: exchanging
          ? { ...data, token: identityToken, expiresAt: new Date(Date.now() + 3600000).toISOString() } : data });
      }).catch(options.fail);
    },
  };
  const sourceBytes = await readFile(new URL('../../src/miniprogram/assets/guest-image.png', import.meta.url));
  const media = installMediaFiles(wx, {
    'guest-image.png': { bytes: sourceBytes, width: 72, height: 72, type: 'png', jpegBytes: jpegFixture },
    'downloaded-image.png': { bytes: sourceBytes, width: 72, height: 72, type: 'png', jpegBytes: jpegFixture },
    'sample.mp4': { bytes: Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d646174', 'hex') },
  });

  async function admin(path, data, expectedStatus = 201, method = 'POST') {
    const response = await fetchAsFixtureAdmin(service.url + path, {
      method,
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal(response.status, expectedStatus);
    return response.json();
  }

  const merchantPath = '/api/admin/merchants';
  const merchant = await admin(merchantPath, { name: '测试账号甲' });
  const { code } = await admin(`${merchantPath}/${merchant.id}/invites`);
  const { token } = await admin('/api/dev/sessions', { openId: 'mini-test-a' });
  identityToken = token;

  const storePage = mountPage('../../src/miniprogram/pages/index/index.js');
  await storePage.onLoad();
  assert.equal(storePage.data.navigationHeight, 44);
  await storePage.login();
  assert.match(storePage.data.loginError, /暂时无法登录/);
  assert.equal(storePage.data.workspace, false);

  identityCode = 'valid-code';
  await storePage.login();
  assert.equal(storePage.data.inviteOpen, true);
  input(storePage, 'inputInvite', 'invalid-code');
  await storePage.bindInvite();
  assert.match(storePage.data.inviteError, /开通码无效/);
  input(storePage, 'inputInvite', code);
  await storePage.bindInvite();
  assert.equal(storePage.data.inviteOpen, false);
  assert.equal(storePage.data.workspace, true);
  assert.equal(storePage.data.company.name, merchant.name);
  assert.equal(storePage.data.companyView.hasContent, false);

  storePage.editCompany();
  input(storePage, 'inputName', '  ');
  await storePage.saveCompany();
  assert.match(storePage.data.saveError, /请输入名称/);
  input(storePage, 'inputName', '本地资料');
  input(storePage, 'inputDescription', '这段文字已经从原生页面保存。');
  storePage.enterCompanyModule({ currentTarget: { dataset: { key: 'intro' } } });
  assert.equal(storePage.data.canAddEditorMedia, true);
  storePage.openCompanyMediaMenu();
  assert.equal(storePage.data.companyMediaMenuOpen, true);
  storePage.goCompanyBack();
  assert.equal(storePage.data.companyMediaMenuOpen, false);
  assert.equal(storePage.data.editorMode, 'intro');
  storePage.openCompanyMediaMenu();
  await storePage.uploadCompanyMedia({ currentTarget: { dataset: { kind: 'video' } } });
  assert.equal(storePage.data.companyMediaMenuOpen, false);
  await storePage.uploadCompanyMedia({ currentTarget: { dataset: { kind: 'image' } } });
  assert.ok(media.processed.length > 0);
  assert.ok(media.processed.every(file => file.bytes === jpegFixture.length && file.bytes <= 300 * 1024 && file.width <= 72));
  assert.equal(storePage.data.choosingMedia, false);
  assert.equal(storePage.data.uploadBusy, false);
  assert.equal(storePage.data.saveError, '');
  storePage.finishCompanyModule();
  storePage.enterCompanyModule({ currentTarget: { dataset: { key: 'services' } } });
  storePage.addEditorItem();
  storePage.changeEditorItem({ currentTarget: { dataset: { field: 'title' } }, detail: { value: '相关内容' } });
  const imageSelection = { currentTarget: { dataset: { kind: 'image' } } };
  await storePage.uploadCompanyMedia(imageSelection);
  await storePage.uploadCompanyMedia(imageSelection);
  assert.equal(storePage.data.editingMedia.length, 2);
  assert.equal(cropOpens, 0, 'Uploading no longer forces a crop page');
  const originalServiceImage = storePage.data.editingMedia[0].id;
  cancelCrop = true;
  await storePage.editCompanyImage({ currentTarget: { dataset: { id: originalServiceImage } } });
  assert.equal(storePage.data.editingMedia[0].id, originalServiceImage);
  cancelCrop = false;
  await storePage.editCompanyImage({ currentTarget: { dataset: { id: originalServiceImage } } });
  assert.equal(cropOpens, 2);
  assert.equal(storePage.data.editingMedia.length, 2);
  assert.notEqual(storePage.data.editingMedia[0].id, originalServiceImage);
  assert.equal(storePage.data.editingMedia[0].sourceMediaId, originalServiceImage);
  storePage.finishCompanyModule();
  await storePage.saveCompany();
  assert.equal(storePage.data.editing, false);
  assert.equal(storePage.data.company.name, '本地资料');
  assert.equal(storePage.data.company.intro.mediaIds.length, 2);
  assert.equal(storePage.data.feedback, '');

  const secondStorePage = mountPage('../../src/miniprogram/pages/index/index.js');
  await secondStorePage.onLoad();
  await secondStorePage.login();
  assert.deepEqual(secondStorePage.data.company, storePage.data.company);
  assert.equal(secondStorePage.data.companyView.hasContent, true);
  assert.deepEqual(secondStorePage.data.companyView.introMedia.map(asset => asset.kind), ['image', 'video']);
  assert.equal(secondStorePage.data.companyView.introMedia[0].src, 'downloaded-image.png');
  const videoAsset = secondStorePage.data.companyView.introMedia.find(asset => asset.kind === 'video');
  await secondStorePage.previewCompanyMedia({ currentTarget: { dataset: { id: videoAsset.id } } });
  assert.equal(secondStorePage.data.inlineVideoId, videoAsset.id);
  assert.equal(secondStorePage.data.videoPreview, null);
  secondStorePage.changeCompanySlide({ detail: { current: 0 } });
  assert.equal(secondStorePage.data.inlineVideoId, '');
  const serviceItem = secondStorePage.data.companyView.services[0];
  assert.equal(serviceItem.media.length, 2);
  assert.equal(serviceItem.cover.id, serviceItem.mediaIds[0]);
  secondStorePage.showCompanyDetail({ currentTarget: { dataset: { section: 'services', index: 0 } } });
  assert.equal(secondStorePage.data.detail, null);
  await secondStorePage.changeCompanyItemMedia({ currentTarget: { dataset: { section: 'services', index: 0 } }, detail: { current: 1 } });
  assert.equal(secondStorePage.data.companyView.services[0].media.length, 2);
  assert.equal(secondStorePage.data.companyView.services[0].media[0].sourceMediaId, originalServiceImage);
  secondStorePage.editCompany();
  secondStorePage.enterCompanyModule({ currentTarget: { dataset: { key: 'services' } } });
  await secondStorePage.editCompanyImage({ currentTarget: { dataset: { id: secondStorePage.data.editingMedia[0].id } } });
  assert.equal(secondStorePage.data.editingMedia[0].sourceMediaId, originalServiceImage);
  secondStorePage.finishCompanyModule();
  await secondStorePage.saveCompany();

  const guestPage = mountPage('../../src/miniprogram/pages/card/index.js');
  await guestPage.onLoad({ card: 'unknown-card' });
  assert.match(guestPage.data.error, /已失效/);
  const { card } = await admin('/api/dev/cards', { merchantId: merchant.id });
  await guestPage.onLoad({ card });
  assert.deepEqual(guestPage.data.card, { name: '本地资料', description: '这段文字已经从原生页面保存。' });
  assert.deepEqual(requests.at(-1), { pathname: `/api/dev/cards/${card}`, authenticated: false });

  await admin(`${merchantPath}/${merchant.id}`, { enabled: false }, 200, 'PATCH');
  await secondStorePage.loadCompany();
  assert.equal(secondStorePage.data.workspace, false);
  assert.equal(secondStorePage.data.company, null);
  assert.match(secondStorePage.data.loginError, /请联系平台管理员/);

  platform = 'ios';
  const physicalPage = mountPage('../../src/miniprogram/pages/index/index.js');
  await physicalPage.onLoad();
  const requestCount = requests.length;
  await physicalPage.login();
  assert.equal(physicalPage.data.workspace, false);
  // Physical development previews now reach the service and must still reject
  // the disabled merchant, rather than stopping at an empty API origin.
  assert.match(physicalPage.data.loginError, /工作台已停用/);
  assert.equal(requests.length, requestCount + 1);
  assert.deepEqual(requests.at(-1), { pathname: '/api/auth/wechat', authenticated: false });
});
