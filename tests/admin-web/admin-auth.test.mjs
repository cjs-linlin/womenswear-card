import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import {withUiDependencies,fixtureDialogs} from '../support/admin-ui-module-fixture.mjs';

const source = withUiDependencies(await readFile(new URL('../../src/admin-web/app.js', import.meta.url), 'utf8'));
const html = await readFile(new URL('../../src/admin-web/index.html', import.meta.url), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));
const plain = value => JSON.parse(JSON.stringify(value));
const json = (status, data) => ({ status, ok: status >= 200 && status < 300, json: async () => data });
const admin = { admin: { id: 'fixture-admin', displayName: '合成管理员' } };
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

// Run the served script, including its real event handlers, with a deliberately
// small DOM. Network races are controlled here; the companion browser test
// covers real cookies, native forms, layout and cross-tab notifications.
async function fixture() {
  const nodes = new Map(), channels = [], calls = [], documentListeners = new Map();
  let handler = async path => json(401, { error: { code: 'admin_required' } });
  const document = {
    visibilityState: 'visible',
    documentElement: { dataset: { localAdmin: 'true' } },
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, element(id));
      return nodes.get(id);
    },
    createElement: tag => element('', tag),
    querySelectorAll(selector) {
      if (selector === 'dialog' || selector === 'dialog[open]') {
        return ['invite-dialog', 'create-merchant-dialog', 'permissions-dialog', 'rename-merchant-dialog', 'config-dialog']
          .map(id => this.getElementById(id)).filter(node => selector === 'dialog' || node.open);
      }
      return [];
    },
    addEventListener(name, listener) { documentListeners.set(name, listener); },
  };
  function element(id = '', tag = '') {
    const listeners = new Map(), attributes = new Map();
    return {
      id, tagName: tag.toUpperCase(), value: '', textContent: '', hidden: false, disabled: false,
      open: false, checked: false, dataset: {}, children: [], listeners,
      classList: { contains: () => false, toggle() {}, add() {}, remove() {} },
      setAttribute: (name, value) => attributes.set(name, value),
      removeAttribute: name => attributes.delete(name),
      getAttribute: name => attributes.get(name),
      addEventListener(name, listener) { listeners.set(name, listener); },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      insertCell() { const cell = element('', 'td'); this.children.push(cell); return cell; },
      get rows() { return this.children; },
      querySelector() { return element(); },
      contains: () => false,
      setCustomValidity() {},
      focus() { document.activeElement = this; },
      reset() {
        if (id === 'login-form') {
          document.getElementById('admin-account').value = '';
          document.getElementById('admin-password').value = '';
        }
      },
      close() { this.open = false; listeners.get('close')?.({}); },
      showModal() { this.open = true; },
    };
  }
  class Channel {
    constructor(name) { this.name = name; this.messages = []; channels.push(this); }
    postMessage(message) { this.messages.push(plain(message)); }
  }
  const context = {
    ...fixtureDialogs,
    document, BroadcastChannel: Channel, navigator: { clipboard: { writeText: async () => {} } },
    fetch: async (path, options) => { calls.push({ path, options }); return handler(path, options); },
  };
  runInNewContext(source + '\nglobalThis.ui = { state, request, perform, logout, acceptAdmin, checkSession };', context);
  await flush();
  return {
    ui: context.ui, nodes, channels, calls, document,
    respond: callback => { handler = callback; },
    node: id => document.getElementById(id),
    submit: () => document.getElementById('login-form').listeners.get('submit')({ preventDefault() {} }),
    visible: () => documentListeners.get('visibilitychange')(),
  };
}

test('admin starts with the login form and submits username without a local-header bypass', async () => {
  const f = await fixture();
  assert.equal(f.ui.state.authenticated, false);
  assert.equal(f.node('login-view').hidden, false);
  assert.equal(f.node('login-fields').hidden, false);
  assert.equal(f.node('admin-view').hidden, true);
  assert.match(html, />管理后台登录<\/h1>/);
  assert.match(html, />用户名<\/label>/);
  assert.match(html, /id="logout" hidden>退出登录<\/button>/);
  const login = deferred();
  f.respond(path => path.endsWith('/login') ? login.promise : json(200, []));
  f.node('admin-account').value = ' fixture-admin ';
  f.node('admin-password').value = 'synthetic-password';
  const pending = f.submit();
  assert.equal(f.node('admin-password').value, '', 'clear the field before waiting for the response');
  assert.equal(f.node('login-submit').disabled, true);
  const request = f.calls.find(call => call.path.endsWith('/login'));
  assert.deepEqual(JSON.parse(request.options.body), { username: 'fixture-admin', password: 'synthetic-password' });
  assert.equal(request.options.credentials, 'same-origin');
  assert.equal(request.options.headers['X-Card-Local-Admin'], undefined);
  login.resolve(json(200, admin));
  await pending;
  await flush();
  assert.equal(f.ui.state.authenticated, true);
  assert.equal(f.node('logout').hidden, false);
  assert.equal(f.node('admin-password').value, '');
});

test('bad credentials, rate limiting and unavailable configuration remain recoverable', async () => {
  const f = await fixture();
  for (const [status, message] of [[401, '账号或密码不正确。'], [429, '操作频繁，请稍后重试。'],
    [503, '登录服务未就绪，请联系管理员检查配置后重试。']]) {
    f.respond(async () => json(status, { error: { message: 'private backend diagnostic' } }));
    f.node('admin-account').value = 'fixture-admin';
    f.node('admin-password').value = 'synthetic-password';
    await f.submit();
    assert.equal(f.node('admin-password').value, '');
    assert.equal(f.node('login-status').textContent, message);
    assert.equal(f.ui.state.authenticated, false);
  }
  assert.equal(f.node('login-retry').hidden, false);
  assert.equal(f.node('login-fields').hidden, true);
  f.respond(async () => json(401, {}));
  await f.ui.checkSession();
  assert.equal(f.node('login-fields').hidden, false);
  assert.equal(f.node('login-submit').disabled, false);
  f.ui.acceptAdmin(admin);
  f.respond(async () => json(503, {}));
  await f.ui.checkSession();
  assert.equal(f.ui.state.authenticated, false);
  assert.equal(f.node('login-retry').hidden, false);
  assert.equal(f.node('login-status').textContent, '登录服务未就绪，请联系管理员检查配置后重试。');
});

test('an expired business request clears account, invite, audit, configuration and dialog data', async () => {
  const f = await fixture();
  f.ui.acceptAdmin(admin);
  f.ui.state.merchants = [{ id: 'private-account', name: '合成资料', enabled: true }];
  f.ui.state.audit = [{ action: 'merchant_created', merchantId: 'private-account', at: Date.now() }];
  f.ui.state.config = { id: 'private-account', loaded: true };
  f.ui.state.permissionChange = { id: 'private-account' };
  f.node('invite-code').value = 'SYNTHETIC-CODE';
  f.node('config-merchant-name').textContent = '合成资料';
  f.node('operations-storage').append({ textContent: 'private metric' });
  f.node('operations-notifications').append({ textContent: 'private queue' });
  f.node('config-dialog').open = true;
  f.respond(async () => json(401, {}));
  await f.ui.perform('admin-status', '', () => f.ui.request('/api/admin/merchants'));
  assert.equal(f.ui.state.authenticated, false);
  assert.deepEqual(plain(f.ui.state.merchants), []);
  assert.deepEqual(plain(f.ui.state.audit), []);
  assert.equal(f.ui.state.config, null);
  assert.equal(f.ui.state.permissionChange, null);
  assert.equal(f.node('invite-code').value, '');
  assert.equal(f.node('config-merchant-name').textContent, '');
  assert.equal(f.node('config-dialog').open, false);
  assert.equal(f.node('operations-storage').children.length, 0);
  assert.equal(f.node('operations-notifications').children.length, 0);
  assert.equal(f.node('login-fields').hidden, false);
  assert.equal(f.node('login-submit').disabled, false, 'a 401 must not deadlock the login form');
  assert.deepEqual(f.channels[0].messages, [{ type: 'logout' }]);
});

test('late success and 401 responses cannot refill data, expire a new identity or unlock its operation', async () => {
  for (const status of [200, 401]) {
    const f = await fixture();
    f.ui.acceptAdmin(admin);
    const old = deferred(), current = deferred();
    f.respond(path => path === '/api/admin/old' ? old.promise : current.promise);
    let writes = 0;
    const oldOperation = f.ui.perform('admin-status', '旧请求', async () => {
      f.ui.state.merchants = await f.ui.request('/api/admin/old');
      writes++;
    });
    f.ui.logout();
    f.ui.acceptAdmin({ admin: { id: 'new-admin', displayName: '新身份' } });
    const newOperation = f.ui.perform('admin-status', '新请求', () => f.ui.request('/api/admin/current'));
    old.resolve(json(status, [{ id: 'old-data' }]));
    await oldOperation;
    assert.equal(writes, 0);
    assert.equal(f.ui.state.admin.id, 'new-admin');
    assert.equal(f.ui.state.authenticated, true);
    assert.equal(f.ui.state.pending, true, 'the old finally must not unlock the current request');
    assert.equal(f.node('admin-status').textContent, '新请求');
    current.resolve(json(200, []));
    await newOperation;
    assert.equal(f.ui.state.pending, false);
    assert.deepEqual(plain(f.ui.state.merchants), []);
    assert.equal(f.calls.filter(call => call.path === '/api/admin/old').length, 1, 'never replay a request');
  }
});

test('cross-tab logout clears immediately and a deferred visibility check resumes after an operation', async () => {
  const f = await fixture();
  f.ui.acceptAdmin(admin);
  const operation = deferred();
  f.respond(path => path === '/api/admin/work' ? operation.promise : json(401, {}));
  const pending = f.ui.perform('admin-status', '', () => f.ui.request('/api/admin/work'));
  f.visible();
  assert.equal(f.calls.filter(call => call.path.endsWith('/session')).length, 1);
  operation.resolve(json(200, {}));
  await pending;
  await flush();
  assert.equal(f.calls.filter(call => call.path.endsWith('/session')).length, 2);
  assert.equal(f.ui.state.authenticated, false);
  f.ui.acceptAdmin(admin);
  f.channels[0].onmessage({ data: { type: 'logout' } });
  assert.equal(f.ui.state.authenticated, false);
  assert.equal(f.node('login-status').textContent, '已在其他页面退出，请重新登录。');
  assert.equal(f.node('login-submit').disabled, false);
});
