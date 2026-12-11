import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { mountPage, mountComponent, installWx, event, deferred, until } from './scene-harness.mjs';

const require = createRequire(import.meta.url);
const { showModal, showActionSheet, confirmModal, uiDialogMethods, disposeUiDialogs } = require('../../src/miniprogram/lib/ui-dialog');

function owner(t) {
  const host = { ...uiDialogMethods, data: { uiDialog: null }, setData(value) { Object.assign(this.data, value); } };
  t.after(() => disposeUiDialogs(host));
  return host;
}
function respond(host, action, extra = {}) {
  return host.onUiDialogAction({ detail: { id: host.data.uiDialog?.id, action, ...extra } });
}
function noNativeDialogs(t, handler = () => ({})) {
  const bridge = installWx(t, handler);
  wx.showModal = wx.showActionSheet = () => assert.fail('Native business dialogs must not be invoked');
  return bridge;
}

test('modal callbacks, completion and promise preserve confirm/cancel and editable values without native calls', async t => {
  noNativeDialogs(t);
  const host = owner(t), calls = [];
  const pending = showModal(host, { title: '编辑', content: '原值', editable: true,
    success: value => calls.push(['success', value]), complete: value => calls.push(['complete', value]) });
  assert.equal(host.data.uiDialog.title, '编辑');
  await respond(host, 'input', { value: '新值' });
  await respond(host, 'confirm');
  assert.deepEqual(await pending, { errMsg: 'showModal:ok', confirm: true, cancel: false, content: '新值' });
  assert.equal(host.data.uiDialog, null);
  assert.deepEqual(calls.map(([name]) => name), ['success', 'complete']);
  assert.deepEqual(calls[0][1], calls[1][1]);
  const cancelled = confirmModal(host, { title: '放弃修改？' });
  await respond(host, 'cancel');
  assert.equal(await cancelled, false);
});

test('mask closure is configurable and a hidden older owner never handles the top layer', async t => {
  noNativeDialogs(t);
  const page = owner(t), nested = owner(t);
  const first = showModal(page, { title: '底层确认', maskClosable: false });
  const firstId = page.data.uiDialog.id;
  await respond(page, 'mask');
  assert.equal(page.data.uiDialog.id, firstId);
  const second = showModal(nested, { title: '上层确认' });
  assert.equal(page.data.uiDialog, null);
  await page.onUiDialogAction({ detail: { id: firstId, action: 'confirm' } });
  assert.equal(nested.data.uiDialog.title, '上层确认');
  await respond(nested, 'mask');
  assert.equal((await second).cancel, true);
  assert.equal(page.data.uiDialog.id, firstId);
  await respond(page, 'confirm');
  assert.equal((await first).confirm, true);
});

test('same-owner layers restore the previous prompt and ignore stale taps', async t => {
  noNativeDialogs(t);
  const host = owner(t);
  const first = showModal(host, { title: '第一层' });
  const firstId = host.data.uiDialog.id;
  const second = showModal(host, { title: '第二层' });
  const secondId = host.data.uiDialog.id;
  await host.onUiDialogAction({ detail: { id: firstId, action: 'confirm' } });
  assert.equal(host.data.uiDialog.id, secondId);
  await respond(host, 'cancel');
  await second;
  assert.equal(host.data.uiDialog.id, firstId);
  await respond(host, 'confirm');
  await first;
});

test('async confirmation blocks repeated taps and mask closure, keeps errors retryable and settles once', async t => {
  noNativeDialogs(t);
  const host = owner(t), task = deferred();
  let attempts = 0, completed = 0;
  const pending = showModal(host, { title: '保存', beforeConfirm() { attempts++; return attempts === 1 ? task.promise : true; }, success() { completed++; } });
  const saving = respond(host, 'confirm');
  assert.equal(host.data.uiDialog.busy, true);
  await respond(host, 'confirm');
  await respond(host, 'mask');
  assert.equal(attempts, 1);
  task.reject(new Error('合成网络失败'));
  await saving;
  assert.equal(host.data.uiDialog.busy, false);
  assert.equal(host.data.uiDialog.error, '合成网络失败');
  await respond(host, 'confirm');
  assert.equal((await pending).confirm, true);
  assert.equal(attempts, 2);
  assert.equal(completed, 1);
});

test('unloading settles all owner promises as cancelled, restores another owner and ignores late async success', async t => {
  noNativeDialogs(t);
  const page = owner(t), nested = owner(t), task = deferred(), calls = [];
  const behind = showModal(page, { title: '保留底层' });
  const pending = showModal(nested, { title: '异步确认', beforeConfirm: () => task.promise,
    success: () => assert.fail('Unloaded owner must not confirm'), fail: value => calls.push(value), complete: value => calls.push(value) });
  const confirming = respond(nested, 'confirm');
  disposeUiDialogs(nested);
  const result = await pending;
  assert.equal(result.cancel, true);
  assert.match(result.errMsg, /unloaded/);
  assert.equal(calls.length, 2);
  assert.equal(nested.data.uiDialog, null);
  assert.equal(page.data.uiDialog.title, '保留底层');
  task.resolve(true);
  await confirming;
  assert.equal(page.data.uiDialog.title, '保留底层');
  assert.equal((await showModal(nested, {})).cancel, true);
  await respond(page, 'cancel');
  await behind;
});

test('action sheet preserves selected index and routes dismissal to fail/complete, never to success', async t => {
  noNativeDialogs(t);
  const host = owner(t), cancelled = [];
  const chosen = showActionSheet(host, { itemList: ['编辑', { label: '不可用', disabled: true }, '归档'] });
  await respond(host, 'select', { tapIndex: 1 });
  assert.equal(host.data.uiDialog.kind, 'sheet');
  await respond(host, 'select', { tapIndex: 2 });
  assert.equal((await chosen).tapIndex, 2);
  const pending = showActionSheet(host, { itemList: ['编辑'], success: () => assert.fail('Cancel is not selection'),
    fail: value => cancelled.push(value), complete: value => cancelled.push(value) });
  await respond(host, 'mask');
  assert.equal((await pending).cancel, true);
  assert.equal(cancelled.length, 2);
  assert.match(cancelled[0].errMsg, /fail cancel/);
});

test('actual sync sheet selections use the existing current/sent routes and cannot hit native dialogs', async t => {
  const { calls } = noNativeDialogs(t, call => call.path.endsWith('/templates') ? { items: [{ id: 'A', name: '模板' }] } : { updated: 1 });
  const host = mountComponent('components/merchant-cards/index.js', { merchantId: 'isolated', sessionToken: 'token' });
  host.active = true; host.generation = 0;
  host.setData({ items: [{ id: 'A', name: '模板' }] });
  t.after(() => host.lifetimes.detached.call(host));
  host.openSyncMenu(event({ id: 'A' }));
  assert.equal(host.data.uiDialog.kind, 'sheet');
  await respond(host, 'select', { tapIndex: 1 });
  await until(() => !host.data.syncing);
  assert.equal(calls.filter(call => call.path.endsWith('/A/refresh')).length, 1);
  host.openSyncMenu(event({ id: 'A' }));
  await respond(host, 'select', { tapIndex: 0 });
  assert.equal(host.data.uiDialog.kind, 'modal');
  assert.equal(host.data.uiDialog.confirmText, '同步');
  assert.equal(calls.some(call => call.path.endsWith('/A/sync')), false);
  await respond(host, 'confirm');
  await until(() => !host.data.syncing);
  assert.equal(calls.filter(call => call.path.endsWith('/A/sync')).length, 1);
});

test('content back and nested taxonomy deletion keep their existing dirty checks and business requests', async t => {
  let backs = 0;
  const { calls } = noNativeDialogs(t, call => call.path.endsWith('/tags') ? { items: [] } : {});
  wx.navigateBack = () => { backs++; };
  const page = mountPage('pages/catalog/product.js');
  page.active = true; page.baseline = JSON.stringify({ name: '之前' });
  page.setData({ draft: { name: '已修改' }, loading: false });
  t.after(() => page.onUnload());
  const cancelled = page.back();
  await respond(page, 'mask');
  await cancelled;
  assert.equal(backs, 0);
  const leaving = page.back();
  await respond(page, 'confirm');
  await leaving;
  assert.equal(backs, 1);

  const nested = mountComponent('components/merchant-catalog/index.js', { merchantId: 'isolated', sessionToken: 'token', taxonomiesOnly: true });
  nested.active = true;
  nested.setData({ manager: 'tags', managerItems: [{ id: 'T', name: '标签' }] });
  t.after(() => nested.lifetimes.detached.call(nested));
  const deleting = nested.deleteManaged(event({ id: 'T' }));
  assert.equal(nested.data.manager, 'tags');
  assert.equal(nested.data.uiDialog.title, '删除「标签」？');
  await respond(nested, 'confirm');
  await deleting;
  assert.equal(calls.filter(call => call.path.endsWith('/catalog/tags/T') && call.method === 'DELETE').length, 1);
  assert.equal(nested.data.manager, 'tags');
});

test('all business dialog owners register/mount the shared renderer and custom components consume overlay taps/swipes', async () => {
  const hosts = ['pages/index/index', 'pages/card/index', 'pages/catalog/product', 'pages/templates/editor',
    'components/merchant-cards/index', 'components/merchant-catalog/index', 'components/merchant-contact/index', 'components/merchant-notification/index'];
  for (const host of hosts) {
    const source = suffix => new URL('../../src/miniprogram/' + host + suffix, import.meta.url);
    const markup = await readFile(source('.wxml'), 'utf8');
    const registration = JSON.parse(await readFile(source('.json'), 'utf8'));
    const code = await readFile(source('.js'), 'utf8');
    assert.equal(registration.usingComponents['ui-modal'], '/components/ui-modal/index');
    assert.match(markup, /<ui-modal dialog="\{\{uiDialog\}\}" bind:action="onUiDialogAction"/);
    assert.doesNotMatch(code, /wx\.(?:showModal|showActionSheet)/);
  }
  for (const name of ['ui-modal', 'ui-sheet']) {
    const markup = await readFile(new URL(`../../src/miniprogram/components/${name}/index.wxml`, import.meta.url), 'utf8');
    assert.match(markup, /root-portal/);
    assert.match(markup, /aria-role="dialog"/);
    assert.match(markup, /catchtouchmove="keepOpen"/);
    assert.match(markup, /catchtap="keepOpen"/);
    assert.match(markup, /data-action="mask" catchtap="action"/);
  }
});

test('generated labels omit required/optional suffixes and secondary actions keep a single dark primary per view', async () => {
  const source = name => readFile(new URL('../../src/miniprogram/' + name, import.meta.url), 'utf8');
  for (const name of ['pages/index/index.wxml', 'pages/card/index.wxml', 'pages/catalog/product.wxml',
    'components/merchant-contact/index.wxml', 'components/merchant-notification/index.wxml', 'pages/enterprise/model.js']) {
    assert.doesNotMatch(await source(name), /（(?:必填|选填)）|（\{\{item.required/);
  }
  for (const [file, id] of [['pages/index/index.wxml', 'add-company-item'],
    ['components/merchant-contact/index.wxml', 'questionnaire-edit'],
    ['components/merchant-cards/index.wxml', 'template-share-{{item.id}}'],
    ['components/merchant-catalog/index.wxml', 'catalog-taxonomy-done']]) {
    const markup = await source(file);
    const button = markup.split(/<(?:view|button)/).find(fragment => fragment.startsWith(' id="' + id + '"'));
    assert.ok(button, id);
    assert.doesNotMatch(button.split('>')[0], /class="[^"]*\b(?:primary|survey-primary)\b/);
  }
  const preview = await source('pages/card/index.wxml');
  assert.match(preview, /id="preview-exit"[^>]*>退出预览<\/view>/);
  assert.doesNotMatch(preview.split('id="guest-back"')[0].split('<view').at(-1), /mode === 'preview'/);
});
