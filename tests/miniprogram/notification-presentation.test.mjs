import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const componentPath = '../../src/miniprogram/components/merchant-notification/index.js';

function settings(changes = {}) {
  return { mode: 'wecom', enabled: false, status: 'unverified', revision: 'binding-1',
    canBindWeCom: true, groupName: '测试接收群', lastTestResult: null,
    delivery: { delivered: 0, pending: 0, failed: 0, unknown: 0 }, ...changes };
}

function mount(t, initial) {
  let definition;
  let response = initial;
  const calls = [];
  const events = [];
  globalThis.Component = value => { definition = value; };
  globalThis.wx = {
    getDeviceInfo: () => ({ platform: 'devtools' }),
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    request(options) {
      calls.push({ url: options.url, method: options.method, data: options.data });
      queueMicrotask(() => options.success({ statusCode: 200, data: structuredClone(response) }));
    },
  };
  delete require.cache[require.resolve(componentPath)];
  require(componentPath);
  const component = {
    ...definition.methods,
    data: { ...structuredClone(definition.data), merchantId: 'ui-test-merchant', sessionToken: 'ui-test-session' },
    live: true,
    setData(changes) { Object.assign(this.data, changes); },
    triggerEvent(name, detail) { events.push({ name, detail }); },
  };
  t.after(() => { delete globalThis.Component; delete globalThis.wx; });
  return { component, calls, events, respond(value) { response = value; } };
}

test('an enabled receiver stays enabled when its latest test fails or is unknown', async t => {
  const fixture = mount(t, settings({ enabled: true, status: 'failed', lastTestResult: 'failed' }));
  await fixture.component.load();
  assert.equal(fixture.component.data.stage, 'active');
  assert.match(fixture.component.data.statusLabel, /开启/);
  assert.match(fixture.component.data.testSummary, /测试失败/);
  fixture.respond(settings({ enabled: true, status: 'failed', lastTestResult: 'unknown' }));
  await fixture.component.load();
  assert.equal(fixture.component.data.stage, 'active');
  assert.match(fixture.component.data.testSummary, /待核对/);
});

test('unverified, failed and unknown receivers cannot enable notifications', async t => {
  const fixture = mount(t, settings());
  for (const [lastTestResult, expectedStage] of [[null, 'pending'], ['failed', 'failed'], ['unknown', 'unknown']]) {
    fixture.respond(settings({ lastTestResult, status: lastTestResult ? 'failed' : 'unverified' }));
    await fixture.component.load();
    assert.equal(fixture.component.data.stage, expectedStage);
    const before = fixture.calls.length;
    await fixture.component.toggleDelivery();
    assert.equal(fixture.calls.length, before, 'no enable request before a successful test');
  }
});

test('successful verification enables and pauses the same binding revision', async t => {
  const fixture = mount(t, settings({ status: 'verified', lastTestResult: 'succeeded' }));
  await fixture.component.load();
  assert.equal(fixture.component.data.stage, 'ready');
  fixture.respond(settings({ enabled: true, status: 'verified', lastTestResult: 'succeeded' }));
  await fixture.component.toggleDelivery();
  assert.equal(fixture.component.data.stage, 'active');
  assert.deepEqual(fixture.calls.at(-1).data, { mode: 'wecom', revision: 'binding-1', groupName: '测试接收群', enabled: true });
  fixture.respond(settings({ status: 'verified', lastTestResult: 'succeeded' }));
  await fixture.component.toggleDelivery();
  assert.equal(fixture.component.data.stage, 'ready');
  assert.equal(fixture.component.data.config.groupName, '测试接收群');
  assert.equal(fixture.calls.at(-1).data.enabled, false);
});

test('binding clears the address and help without losing the request contract', async t => {
  const fixture = mount(t, settings({ mode: 'simulated', status: 'unconfigured', revision: null }));
  await fixture.component.load();
  fixture.component.openBinding();
  fixture.component.toggleBindingHelp();
  fixture.component.editAddress({ detail: { value: ' https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=synthetic-ui-test ' } });
  fixture.component.editGroup({ detail: { value: ' 新接收群 ' } });
  fixture.respond(settings({ revision: 'binding-2', groupName: '新接收群' }));
  await fixture.component.saveBinding();
  assert.equal(fixture.calls.at(-1).method, 'PUT');
  assert.equal(fixture.calls.at(-1).data.webhookUrl, 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=synthetic-ui-test');
  assert.equal(fixture.calls.at(-1).data.enabled, false);
  assert.equal(fixture.component.data.webhookUrl, '');
  assert.equal(fixture.component.data.hasAddress, false);
  assert.equal(fixture.component.data.bindingHelpOpen, false);
  assert.equal(fixture.component.data.bindingOpen, false);
  assert.equal(fixture.component.data.stage, 'pending');
});

test('unavailable or unsupported environments do not expose writable actions', async t => {
  const fixture = mount(t, settings({ status: 'unavailable', canBindWeCom: false }));
  await fixture.component.load();
  assert.equal(fixture.component.data.stage, 'unavailable');
  assert.equal(fixture.component.data.canBind, false);
  const before = fixture.calls.length;
  fixture.component.openBinding();
  await fixture.component.testDelivery();
  await fixture.component.toggleDelivery();
  assert.equal(fixture.component.data.bindingOpen, false);
  assert.equal(fixture.calls.length, before);
});

test('legacy simulation receipts never appear as real group delivery or writable page actions', async t => {
  const fixture = mount(t, settings({ mode: 'simulated', enabled: true, status: 'verified', lastTestResult: 'succeeded',
    delivery: { delivered: 35, pending: 2, failed: 0, unknown: 1 } }));
  await fixture.component.load();
  assert.equal(fixture.component.data.stage, 'unbound');
  assert.match(fixture.component.data.statusLabel, /未绑定/);
  const before = fixture.calls.length;
  await fixture.component.testDelivery();
  await fixture.component.toggleDelivery();
  assert.equal(fixture.calls.length, before, 'legacy simulation must not use real-group write actions');
  assert.equal(fixture.component.data.hasDeliveryStats, false);
  assert.equal(fixture.component.data.feedback, '');
  assert.equal(fixture.component.data.stage, 'unbound');
});

test('nonzero delivery data remains visible while an empty history stays quiet', async t => {
  const fixture = mount(t, settings());
  await fixture.component.load();
  assert.equal(fixture.component.data.hasDeliveryStats, false);
  fixture.respond(settings({ delivery: { delivered: 0, pending: 0, failed: 0, unknown: 2 } }));
  await fixture.component.load();
  assert.equal(fixture.component.data.hasDeliveryStats, true);
  assert.equal(fixture.component.data.config.delivery.unknown, 2);
});
