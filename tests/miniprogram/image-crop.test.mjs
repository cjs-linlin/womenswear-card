import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const { fitFrame, panFrame, zoomFrame, sourceRect } = createRequire(import.meta.url)('../../src/miniprogram/lib/image-crop');
const near = (a, b) => assert.ok(Math.abs(a - b) < .00001, a + ' ~= ' + b);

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
