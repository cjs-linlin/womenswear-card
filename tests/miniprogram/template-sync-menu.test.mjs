import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mountComponent, installWx, event, deferred, until } from './scene-harness.mjs';
import { sceneFixture } from './scene-fixture.mjs';

const items = [{ id: 'A', name: '模板甲' }, { id: 'B', name: '模板乙' }];
function mount() {
  const component = mountComponent('components/merchant-cards/index.js', { merchantId: 'isolated', sessionToken: 'isolated-token' });
  component.active = true; component.generation = 0;
  component.setData({ items: structuredClone(items), loading: false });
  return component;
}

test('sync menu opens and dismisses without requests and dispatches the selected template to the original methods', async t => {
  const { calls } = installWx(t, () => { throw new Error('no request expected'); });
  const c = mount(), selected = [];
  c.refreshCurrent = input => selected.push(['current', input.currentTarget.dataset.id]);
  c.sync = input => selected.push(['sent', input.currentTarget.dataset.id]);
  c.openSyncMenu(event({ id: 'B' }));
  assert.deepEqual(c.data.syncMenu, { id: 'B', name: '模板乙' });
  c.closeSyncMenu();
  assert.equal(c.data.syncMenu, null);
  assert.equal(calls.length, 0);
  for (const kind of ['current', 'sent']) {
    c.openSyncMenu(event({ id: 'B' }));
    await c.chooseSyncAction(event({ kind }));
    assert.equal(c.data.syncMenu, null);
  }
  assert.deepEqual(selected, [['current', 'B'], ['sent', 'B']]);
  assert.equal(calls.length, 0);
});

test('only-current choice keeps the refresh route, selected ID, POST payload and success toast', async t => {
  const { calls } = installWx(t, call => call.path.endsWith('/templates') ? { items } : { id: 'B' });
  const c = mount(), toasts = [];
  wx.showToast = value => toasts.push(value);
  wx.showModal = () => { throw new Error('refresh must not ask to update old links'); };
  c.openSyncMenu(event({ id: 'B' }));
  await c.chooseSyncAction(event({ kind: 'current' }));
  assert.deepEqual(calls.map(({ path, method, data }) => ({ path, method, data })), [
    { path: '/api/merchants/isolated/cards/templates/B/refresh', method: 'POST', data: undefined },
    { path: '/api/merchants/isolated/cards/templates', method: 'GET', data: undefined },
  ]);
  assert.deepEqual(toasts, [{ title: '当前名片已更新', icon: 'success' }]);
  assert.equal(c.data.syncMenu, null);
  assert.equal(c.data.syncing, '');
});

test('sent choice retains confirmation, cancel semantics and both original result messages', async t => {
  let updated = 2;
  const { calls } = installWx(t, call => call.path.endsWith('/templates') ? { items } : { updated });
  const c = mount();
  wx.showModal = () => assert.fail('Use the custom confirmation');
  c.openSyncMenu(event({ id: 'A' }));
  const cancelled = c.chooseSyncAction(event({ kind: 'sent' }));
  const { title, content, confirmText, id } = c.data.uiDialog;
  assert.deepEqual({ title, content, confirmText }, { title: '同步到已发名片', content: '该模板仍有效的旧链接会显示最新已保存的模板及当前资料。', confirmText: '同步' });
  await c.onUiDialogAction({ detail: { id, action: 'cancel' } });
  await cancelled;
  assert.equal(calls.length, 0);
  assert.equal(c.data.syncMenu, null);
  assert.equal(c.data.syncing, '');
  for (const [count, message] of [[2, '已同步 2 张名片，访客使用原链接即可查看。'], [0, '暂无需要同步的已发名片。']]) {
    updated = count;
    c.openSyncMenu(event({ id: 'A' }));
    const syncing = c.chooseSyncAction(event({ kind: 'sent' }));
    await c.onUiDialogAction({ detail: { id: c.data.uiDialog.id, action: 'confirm' } });
    await syncing;
    await until(() => !c.data.loading);
    assert.equal(c.data.feedback, message);
  }
  assert.equal(calls.filter(call => call.method === 'POST').length, 2);
  assert.equal(calls.filter(call => call.method === 'POST').every(call => call.path.endsWith('/templates/A/sync') && call.data === undefined), true);
});

test('busy, removed, invalid and detached menu contexts cannot invoke a wrong operation; access errors retain the original event', async t => {
  const { calls } = installWx(t, () => ({ status: 403, body: { error: { message: '账号不可用。' } } }));
  const c = mount(), errors = [];
  c.triggerEvent = (...args) => errors.push(args);
  c.setData({ publishing: 'A' });
  c.openSyncMenu(event({ id: 'B' }));
  assert.equal(c.data.syncMenu, null);
  c.setData({ publishing: '' });
  c.openSyncMenu(event({ id: 'missing' }));
  assert.equal(c.data.syncMenu, null);
  c.openSyncMenu(event({ id: 'B' }));
  await c.chooseSyncAction(event({ kind: 'invalid' }));
  assert.equal(calls.length, 0);
  c.setData({ items: [items[0]] });
  await c.chooseSyncAction(event({ kind: 'current' }));
  assert.equal(calls.length, 0);
  assert.match(c.data.formError, /重新选择/);
  c.setData({ items: structuredClone(items) });
  c.openSyncMenu(event({ id: 'B' }));
  await c.chooseSyncAction(event({ kind: 'current' }));
  assert.deepEqual(errors, [['accesserror', { status: 403, message: '账号不可用。' }]]);
  c.openSyncMenu(event({ id: 'B' }));
  c.lifetimes.detached.call(c);
  await c.chooseSyncAction(event({ kind: 'current' }));
  assert.equal(calls.length, 1);
});

test('a double selection or reopening the sheet cannot duplicate an in-flight refresh', async t => {
  const pending = deferred();
  const { calls } = installWx(t, call => call.method === 'POST' ? pending.promise : { items });
  const c = mount();
  c.openSyncMenu(event({ id: 'B' }));
  const saving = c.chooseSyncAction(event({ kind: 'current' }));
  c.openSyncMenu(event({ id: 'A' }));
  await c.chooseSyncAction(event({ kind: 'sent' }));
  assert.equal(c.data.syncMenu, null);
  assert.equal(c.data.syncing, 'B');
  pending.resolve({ id: 'B' });
  await saving;
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
});

test('the chooser refreshes only the current template, and confirmed sent-sync updates only that template old links', async t => {
  const f = await sceneFixture(t), owner = await f.create('merchant');
  const { company, template, published } = await f.seed(owner);
  const second = await owner.request('/cards/templates', { method: 'POST', status: 201,
    body: { name: '另一模板', sections: template.sections, categories: template.categories } });
  const otherPublished = await owner.request('/cards/templates/' + second.id + '/publish', { method: 'POST' });
  await owner.request('/company/profile', { method: 'PUT', body: { ...company, description: '本轮新资料' } });
  f.bridge();
  wx.showModal = () => assert.fail('Use the custom confirmation');
  const c = mountComponent('components/merchant-cards/index.js', { merchantId: owner.merchant.id, sessionToken: owner.session.token });
  c.active = true; c.generation = 0;
  await c.load();
  c.openSyncMenu(event({ id: template.id }));
  await c.chooseSyncAction(event({ kind: 'current' }));
  assert.equal((await f.http('/api/cards/' + published.card)).revision, published.revision);
  assert.equal((await f.http('/api/cards/' + otherPublished.card)).revision, otherPublished.revision);
  c.openSyncMenu(event({ id: template.id }));
  const syncing = c.chooseSyncAction(event({ kind: 'sent' }));
  await c.onUiDialogAction({ detail: { id: c.data.uiDialog.id, action: 'confirm' } });
  await syncing;
  await until(() => !c.data.loading);
  const current = await f.http('/api/cards/' + published.card);
  assert.notEqual(current.revision, published.revision);
  assert.equal(current.company.description, '本轮新资料');
  assert.equal((await f.http('/api/cards/' + otherPublished.card)).revision, otherPublished.revision);
  c.lifetimes.detached.call(c);
});
