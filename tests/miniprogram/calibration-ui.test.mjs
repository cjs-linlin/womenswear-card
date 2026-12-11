import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir, readFile, mkdtemp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { mountPage, mountComponent, installWx, event, until } from './scene-harness.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url)), mini = join(root, 'src/miniprogram');
const require = createRequire(import.meta.url);
const { businessIcons } = require('../../src/miniprogram/lib/icons');
const { navigationMetrics } = require('../../src/miniprogram/lib/navigation');
const compiler = 'D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec/wcc.exe';
async function walk(dir) { return (await Promise.all((await readdir(dir, { withFileTypes: true })).map(row => row.isDirectory() ? walk(join(dir, row.name)) : join(dir, row.name)))).flat(); }
let compiled;
async function context() {
  if (compiled) return compiled;
  const temporary = await mkdtemp(join(tmpdir(), 'mini-calibration-'));
  try {
    const files = (await walk(mini)).filter(path => path.endsWith('.wxml'));
    const output = join(temporary, 'wxml.js');
    const result = spawnSync(compiler, ['-d', '-o', output, ...files.map(path => relative(mini, path).replaceAll('\\', '/'))], { cwd: mini, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    compiled = { window: { __webview_engine_version__: .02 }, console }; vm.createContext(compiled);
    vm.runInContext(await readFile(output, 'utf8'), compiled); return compiled;
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
const nodes = node => node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(nodes)] : [];
const text = node => node == null ? '' : typeof node === 'object' ? (node.children || []).map(text).join('') : String(node);
const attr = (node, key) => node.attr?.[key] ?? node.attr?.[key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())];
const domEvent = node => ({ currentTarget: { dataset: Object.fromEntries(Object.entries(node.attr || {}).filter(([key]) => key.startsWith('data-')).map(([key, value]) => [key.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), value])) }, detail: {} });

test('navigation metrics preserve the real capsule center for different status bars and capsule gaps', t => {
  installWx(t, () => ({}));
  for (const [status, gap, height, width] of [[44, 4, 32, 390], [20, 8, 32, 320], [59, 6, 32, 430]]) {
    wx.getWindowInfo = () => ({ statusBarHeight: status, windowWidth: width });
    wx.getMenuButtonBoundingClientRect = () => ({ top: status + gap, height, left: width - 109 });
    const metrics = navigationMetrics();
    assert.equal(metrics.statusBarHeight + metrics.navigationHeight / 2, status + gap + height / 2);
    assert.ok(metrics.navigationPadding >= 109);
  }
});

test('actual icon picker WCC tree contains only 20 accessible Lucide images without search or visible labels', async t => {
  installWx(t, () => ({})); const c = await context();
  const picker = mountComponent('components/business-icon-picker/index.js', { open: true, selectedKey: 'pen-tool' });
  picker.observers['open,selectedKey'].call(picker, true, 'pen-tool');
  const events = []; picker.triggerEvent = (...args) => events.push(args);
  const tree = () => nodes(c.$gwx('components/business-icon-picker/index.wxml')(picker.data, {}, {}));
  const options = tree().filter(node => String(attr(node, 'class')).split(/\s+/).includes('icon-option'));
  assert.equal(options.length, businessIcons.length); assert.equal(options.length, 20);
  for (const option of options) {
    const icon = businessIcons.find(icon => icon.key === attr(option, 'data-key'));
    assert.ok(icon); assert.equal(text(option), ''); assert.equal(attr(option, 'aria-label'), icon.label);
    assert.ok(nodes(option).some(node => String(attr(node, 'src')).endsWith('/lucide/' + icon.key + '.svg')));
  }
  const factory = options.find(node => attr(node, 'data-key') === 'factory'); picker.onUiAction(domEvent(factory));
  assert.equal(picker.data.draftKey, 'factory'); assert.deepEqual(events, []);
  assert.ok(tree().some(node => attr(node, 'data-key') === 'factory' && String(attr(node, 'class')).includes('is-selected')));
  picker.close(); assert.deepEqual(events, [['close']]);
  picker.observers['open,selectedKey'].call(picker, true, 'pen-tool'); assert.equal(picker.data.draftKey, 'pen-tool');
  picker.onUiAction(domEvent(factory)); picker.confirm(); assert.deepEqual(events.at(-1), ['confirm', { key: 'factory' }]);
  assert.ok(!tree().some(node => node.tag === 'wx-input'));
  assert.equal(picker.data.icons.length, 20);
  for (const icon of businessIcons) assert.match(await readFile(join(mini, icon.src.slice(1)), 'utf8'), /stroke-width="1.5"/);
});

test('owner icon confirmation targets a stable row ID after reorder and ignores canceled or unloaded scopes', t => {
  installWx(t, () => ({})); const p = mountPage('pages/home/business.js');
  p.active = true; p.generation = 3; p.moduleId = 'business';
  let desired = { enabled: true, items: [{ id: 'one', title: '业务一', icon: 'pen-tool' }, { id: 'two', title: '业务二', icon: 'truck' }] };
  p.controller = { state: () => ({ desired }), setDesired(value) { desired = value; }, dispose() {} };
  p.chooseIcon(event({ id: 'one' })); desired = { ...desired, items: [...desired.items].reverse() };
  p.confirmIconPicker({ detail: { key: 'factory' } });
  assert.equal(desired.items.find(row => row.id === 'one').icon, 'factory'); assert.equal(desired.items.find(row => row.id === 'two').icon, 'truck');
  p.chooseIcon(event({ id: 'two' })); p.closeIconPicker(); p.confirmIconPicker({ detail: { key: 'gem' } }); assert.equal(desired.items.find(row => row.id === 'two').icon, 'truck');
  p.chooseIcon(event({ id: 'two' })); p.onUnload(); p.confirmIconPicker({ detail: { key: 'gem' } }); assert.equal(desired.items.find(row => row.id === 'two').icon, 'truck');
});

test('a real queued factory transport failure renders exactly once and never overwrites a distinct CAS error', async t => {
  const platform = installWx(t, () => ({})); const c = await context(); const p = mountPage('pages/home/factory.js');
  p.active = true; p.generation = 4; p.moduleId = 'factory'; p.context = { merchantId: 'synthetic-owner', sessionToken: 'synthetic-token' }; p.assets = {};
  const desired = { enabled: true, title: '合成工厂', description: '', mediaIds: [] };
  const state = { desired, error: '', saving: false, conflict: false };
  p.controller = { state: () => state, dispose() {} }; p.setData({ loading: false, draft: desired });
  wx.getFileInfo = options => options.success({ size: 1000 });
  platform.media.files.set('/synthetic/factory.mp4', { bytes: await readFile(new URL('../fixtures/v2/video-72x72.mp4', import.meta.url)), type: 'video' });
  wx.uploadFile = options => { queueMicrotask(() => options.success({ statusCode: 415, data: JSON.stringify({ error: { message: '文件实际格式与声明不一致', code: 'unsupported_media' } }) })); return { onProgressUpdate() {}, abort() {} }; };
  p.createQueue(); t.after(() => p.onUnload());
  await p.queue.add('video', { tempFilePath: '/synthetic/factory.mp4' });
  await until(() => p.data.uploadJobs.some(row => row.state === 'failed'));
  p.render(state); const output = () => text(c.$gwx('pages/home/factory.wxml')(p.data, {}, {}));
  assert.equal(output().split('文件实际格式与声明不一致').length - 1, 1); assert.equal(p.data.error, '');
  state.error = '资料版本冲突，请重试'; p.render(state);
  assert.equal(p.data.error, '资料版本冲突，请重试'); assert.match(output(), /资料版本冲突/); assert.equal(output().split('文件实际格式与声明不一致').length - 1, 1);
});

test('factory picker and crop failures before a job exists stay visible once while user cancellation stays silent', async t => {
  installWx(t, () => ({})); const c = await context();
  for (const mode of ['permission', 'crop', 'cancel']) {
    const p = mountPage('pages/home/factory.js');
    p.active = true; p.generation = 9; p.moduleId = 'factory'; p.context = { merchantId: 'synthetic-owner', sessionToken: 'synthetic-token' }; p.assets = {};
    const state = { desired: { enabled: true, title: '合成工厂', description: '', mediaIds: [] }, error: '', saving: false, conflict: false };
    p.controller = { state: () => state, dispose() {} }; p.setData({ loading: false }); p.render(state); p.createQueue();
    wx.chooseMedia = options => mode === 'crop' ? options.success({ tempFiles: [{ tempFilePath: '/synthetic/picked.png' }] }) : options.fail({ errMsg: mode === 'cancel' ? 'chooseMedia:fail cancel' : 'chooseMedia:fail auth deny' });
    wx.navigateTo = options => options.fail({ errMsg: 'navigateTo:fail synthetic crop failure' });
    try {
      await p.queue.choose('image'); assert.equal(p.data.uploadJobs.length, 0);
      if (mode === 'cancel') { assert.equal(p.data.error, ''); assert.ok(!p.localError); }
      else {
        const message = mode === 'permission' ? '无法打开相册或相机，请检查微信的照片权限后重试。' : '无法打开裁剪，请重试。';
        assert.equal(p.data.error, message);
        const rendered = text(c.$gwx('pages/home/factory.wxml')(p.data, {}, {})); assert.equal(rendered.split(message).length - 1, 1);
        state.error = '合成资料版本冲突'; p.render(state); assert.equal(p.data.error, state.error);
      }
    } finally { p.onUnload(); }
  }
});

test('empty-state source no longer mounts the old 3D card or company illustration while keeping the login brand asset', async () => {
  const templates = (await walk(mini)).filter(path => path.endsWith('.wxml'));
  for (const path of templates) assert.doesNotMatch(await readFile(path, 'utf8'), /src=["'][^"']*(?:card-empty|company-empty|empty-card|template-empty)[^"']*\.png["']/, relative(mini, path));
  const cards = await readFile(join(mini, 'components/merchant-cards/index.wxml'), 'utf8'); assert.match(cards, /<ui-empty\b/);
  assert.match(await readFile(join(mini, 'pages/index/index.wxml'), 'utf8'), /login-mark\.png/);
});
