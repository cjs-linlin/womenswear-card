import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const { fitFrame, panFrame, zoomFrame, sourceRect, requestImageCrop, INTRO_MEDIA_RATIO, LEGACY_INTRO_MEDIA_RATIO } = createRequire(import.meta.url)('../../src/miniprogram/lib/image-crop');
const { createMediaControl } = createRequire(import.meta.url)('../../src/miniprogram/lib/media-upload');
const near = (a, b) => assert.ok(Math.abs(a - b) < .00001, a + ' ~= ' + b);
const turn = () => new Promise(resolve => setImmediate(resolve));

function mountCrop() {
  const require = createRequire(import.meta.url);
  const previousPage = globalThis.Page;
  let definition;
  globalThis.Page = page => { definition = page; };
  try {
    delete require.cache[require.resolve('../../src/miniprogram/pages/media/crop.js')];
    require('../../src/miniprogram/pages/media/crop.js');
  } finally {
    if (previousPage === undefined) delete globalThis.Page; else globalThis.Page = previousPage;
  }
  return { ...definition, data: { ...definition.data }, setData(update) { Object.assign(this.data, update); } };
}

test('lifting one finger after pinching preserves the crop scale and continues panning from the current position', () => {
  const require = createRequire(import.meta.url);
  const previousPage = globalThis.Page;
  let definition;
  globalThis.Page = page => { definition = page; };
  try {
    delete require.cache[require.resolve('../../src/miniprogram/pages/media/crop.js')];
    require('../../src/miniprogram/pages/media/crop.js');
  } finally {
    if (previousPage === undefined) delete globalThis.Page;
    else globalThis.Page = previousPage;
  }
  const page = { ...definition, data: { ...definition.data }, setData(update) { Object.assign(this.data, update); } };
  page.frame = fitFrame(1200, 1800, 344, 106.5);
  const event = (...points) => ({ touches: points.map(([pageX, pageY]) => ({ pageX, pageY })) });
  page.touchStart(event([120, 300], [220, 300]));
  page.touchMove(event([90, 300], [250, 300]));
  const pinched = { ...page.frame };
  near(pinched.zoom, 1.6);
  page.touchEnd(event([90, 300]));
  assert.deepEqual(page.frame, pinched);
  page.touchMove(event([100, 305]));
  near(page.frame.zoom, pinched.zoom);
  near(page.frame.x, pinched.x + 10);
  near(page.frame.y, pinched.y + 5);

  // Rebase from the current frame even if the host omits an intermediate touchend.
  const panned = { ...page.frame };
  page.touchMove(event([100, 305], [200, 305]));
  assert.deepEqual(page.frame, panned);
  page.touchMove(event([90, 305], [210, 305]));
  near(page.frame.zoom, pinched.zoom * 1.2);
  const finalFrame = { ...page.frame };
  page.touchEnd(event());
  page.touchMove(event([10, 10]));
  assert.deepEqual(page.frame, finalFrame);
  page.touchStart(event([100, 300]));
  page.touchCancel();
  page.touchMove(event([130, 300]));
  assert.deepEqual(page.frame, finalFrame);
});

test('portrait and landscape crops cover the full banner and clamp dragging to real image pixels', () => {
  for (const [width, height] of [[1200, 1800], [3000, 600]]) {
    const frame = fitFrame(width, height, 344, 106.5);
    assert.ok(frame.displayWidth >= frame.width && frame.displayHeight >= frame.height);
    for (const [x, y] of [[10000, 10000], [-10000, -10000]]) {
      const moved = panFrame(frame, x, y);
      const source = sourceRect(moved);
      assert.ok(source.x >= 0 && source.y >= 0);
      assert.ok(source.x + source.width <= width + .00001);
      assert.ok(source.y + source.height <= height + .00001);
      near(source.width / source.height, 688 / 213);
    }
    const before = sourceRect(frame);
    const after = sourceRect(zoomFrame(frame, 2));
    near(before.x + before.width / 2, after.x + after.width / 2);
    near(before.y + before.height / 2, after.y + after.height / 2);
    near(after.width, before.width / 2);
  }
});

test('crop requests use 3:4 by default, accept both business ratios and measure returned files rather than trusting size:0', async t => {
  let navigation, source, measured;
  globalThis.wx = {
    navigateTo(options) { navigation = options; options.success({ eventChannel: { emit(_name, data) { source = data; } } }); },
    getFileInfo(options) { measured = options.filePath; options.success({ size: 65432 }); },
  };
  t.after(() => { delete globalThis.wx; });
  assert.equal(INTRO_MEDIA_RATIO, 3 / 4);
  assert.equal(LEGACY_INTRO_MEDIA_RATIO, 3 / 2);
  for (const [value, expected] of [[undefined, .75], ['3:4', .75], ['16:9', 16 / 9], [1.5, 1.5]]) {
    const pending = requestImageCrop({ tempFilePath: 'original.jpg', size: 0, sourceMediaId: 'original-source' }, undefined, { ratio: value });
    assert.equal(source.ratio, expected);
    navigation.events.imageCropped({ tempFilePath: 'crop.jpg', size: 0 });
    const file = await pending;
    assert.equal(file.size, 65432);
    assert.equal(file.sourceMediaId, 'original-source');
    assert.equal(measured, 'crop.jpg');
  }
  await assert.rejects(requestImageCrop({ tempFilePath: 'source.jpg' }, undefined, { ratio: Infinity }), /比例/);
});

test('crop cancellation stays cancelled if an earlier completed crop reports its size late', async t => {
  let navigation, pendingSize;
  const control = createMediaControl();
  globalThis.getCurrentPages = () => [];
  globalThis.wx = {
    navigateTo(options) { navigation = options; },
    getFileInfo(options) { pendingSize = options; },
  };
  t.after(() => { delete globalThis.wx; delete globalThis.getCurrentPages; });
  const result = requestImageCrop({ tempFilePath: 'source.jpg' }, control);
  navigation.events.imageCropped({ tempFilePath: 'crop.jpg' });
  control.cancel();
  assert.equal(await result, null);
  pendingSize.success({ size: 100 });
  await turn();
});

test('crop page locks portrait/landscape viewports to the available stage and never enlarges a small selection', async t => {
  let emitted, exported, fileBytes, navigations = 0;
  const page = mountCrop();
  globalThis.wx = {
    getWindowInfo: () => ({ windowWidth: 390, windowHeight: 680, statusBarHeight: 44 }),
    getImageInfo: options => options.success({ width: 300, height: 400 }),
    getFileInfo: options => { fileBytes = options.filePath; options.success({ size: 22000 }); },
    canvasToTempFilePath: options => { exported = options; options.success({ tempFilePath: 'crop-small.jpg' }); },
    navigateBack() { navigations++; },
  };
  t.after(() => { page.onUnload(); delete globalThis.wx; });
  for (const ratio of ['3:4', '16:9']) {
    page.finished = false;
    page.getOpenerEventChannel = () => ({ once(_name, callback) { callback({ src: 'small.jpg', ratio, title: '裁切' }); }, emit(_name, data) { emitted = data; } });
    page.onLoad();
    await turn();
    const expected = ratio === '3:4' ? .75 : 16 / 9;
    near(page.frame.width / page.frame.height, expected);
    assert.ok(page.frame.height <= 428);
    const rect = sourceRect(page.frame);
    const canvas = {
      createImage: () => ({ set src(_value) { queueMicrotask(() => this.onload()); } }),
      getContext: () => ({ fillRect() {}, drawImage() {} }),
    };
    page.createSelectorQuery = () => ({ select: () => ({ fields: () => ({ exec: callback => callback([{ node: canvas }]) }) }) });
    await page.confirm();
    assert.ok(exported.canvas.width <= rect.width);
    assert.ok(exported.canvas.height <= rect.height);
    assert.equal(exported.quality, .8);
    near(exported.canvas.width / exported.canvas.height, expected);
    assert.equal(emitted.size, 22000);
    assert.equal(fileBytes, 'crop-small.jpg');
    assert.equal(page.data.error, '');
    page.onUnload();
  }
  assert.equal(navigations, 2);
});

test('crop export is withheld when the real output size cannot be read', async t => {
  const page = mountCrop();
  let emissions = 0, removed = [];
  globalThis.wx = {
    getFileInfo: options => options.fail(),
    getFileSystemManager: () => ({ unlink(options) { removed.push(options.filePath); } }),
    canvasToTempFilePath: options => options.success({ tempFilePath: 'unreadable-crop.jpg' }),
  };
  t.after(() => { delete globalThis.wx; });
  page.live = true; page.ratio = .75; page.data.src = 'source.jpg';
  page.frame = fitFrame(1200, 1600, 300, 400);
  page.channel = { emit() { emissions++; } };
  const canvas = { createImage: () => ({ set src(_value) { queueMicrotask(() => this.onload()); } }), getContext: () => ({ fillRect() {}, drawImage() {} }) };
  page.createSelectorQuery = () => ({ select: () => ({ fields: () => ({ exec: callback => callback([{ node: canvas }]) }) }) });
  await page.confirm();
  assert.equal(emissions, 0);
  assert.match(page.data.error, /失败/);
  assert.equal(page.data.saving, false);
  assert.deepEqual(removed, ['unreadable-crop.jpg']);
});
