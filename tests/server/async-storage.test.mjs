import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { MerchantStoreError as LegacyMerchantStoreError, openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import {
  ADMIN_AUTH_ASYNC_METHODS, ADMIN_AUTH_SYNC_METHODS, MERCHANT_STORE_METHODS, MOBILE_STORE_METHODS, STORAGE_CAPABILITIES, UI2_STORE_METHODS, UI3_STORE_METHODS, VISITOR_STORE_METHODS,
  createAsyncAdminAuth, createAsyncMerchantStore,
} from '../../src/server/storage/contracts.mjs';
import { createAdminAuth, createStore, resolveStorageBackend } from '../../src/server/storage/create-store.mjs';
import { MerchantStoreError, StorageConfigurationError } from '../../src/server/storage/errors.mjs';

const executeFile = promisify(execFile);
const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');
const TIME = Date.parse('2026-11-30T02:00:00Z');
const LOCAL_OPTIONS = { now: () => TIME, authMode: 'development', platformContactDefaults: {} };
const USERNAME = 'async-contract-admin';
const PASSWORD = 'async-contract-synthetic-password';
const LOGIN = { username: USERNAME, password: PASSWORD };
const configurationError = error => error instanceof StorageConfigurationError && error.status === 503;
const closedError = error => error instanceof MerchantStoreError && error.code === 'storage_closed' && error.status === 503;
const adminError = status => error => error?.name === 'AdminAuthError' && error.status === status;
const request = token => ({ headers: { cookie: 'card_admin_session=' + token, host: '127.0.0.1' }, socket: {}, method: 'GET' });
const turn = () => new Promise(setImmediate);

function deferred() {
  let fulfill, reject;
  const promise = new Promise((yes, no) => { fulfill = yes; reject = no; });
  return { promise, resolve: fulfill, reject };
}

async function temporaryDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), 'card-async-storage-'));
  t.after(async () => {
    const target = resolve(directory);
    assert.ok(target.startsWith(resolve(tmpdir()) + sep));
    await rm(target, { recursive: true, force: true });
  });
  return directory;
}

function providerWith(methods) {
  return Object.fromEntries([...methods, 'close'].map(name => [name, () => undefined]));
}

async function captureError(operation) {
  try { await operation(); }
  catch (error) { return error; }
  assert.fail('expected the operation to reject');
}

test('async SQLite factory preserves a business write/read and returns Promises', async t => {
  const store = await createStore({ environment: {}, filename: ':memory:' });
  t.after(() => store.close());
  const pending = store.createMerchant('异步契约合成账号');
  assert.ok(pending instanceof Promise);
  const merchant = await pending;
  assert.deepEqual(await store.getMerchant(merchant.id), merchant);
});

test('capability contract covers every original public method and exposes no database objects', async t => {
  const provider = openLocalMerchantStore(':memory:', LOCAL_OPTIONS);
  const facade = createAsyncMerchantStore(provider);
  t.after(() => facade.close());
  const original = Object.keys(provider).sort();
  assert.deepEqual(Object.keys(STORAGE_CAPABILITIES), [
    'Merchant', 'Content', 'Media', 'Card', 'Lead', 'Notification', 'Platform', 'Operations',
  ]);
  assert.equal(new Set(MERCHANT_STORE_METHODS).size, MERCHANT_STORE_METHODS.length);
  const currentMethods = [...MERCHANT_STORE_METHODS, ...UI2_STORE_METHODS, ...UI3_STORE_METHODS, ...MOBILE_STORE_METHODS, ...VISITOR_STORE_METHODS];
  assert.equal(new Set(currentMethods).size, currentMethods.length);
  assert.deepEqual([...currentMethods, 'close'].sort(), original);
  assert.deepEqual(Object.keys(facade).sort(), original);
  assert.ok(Object.values(facade).every(value => typeof value === 'function'));
  assert.strictEqual(LegacyMerchantStoreError, MerchantStoreError);
});

test('all explicit business commands preserve arguments, provider receiver and result identity as Promises', async () => {
  const provider = providerWith(MERCHANT_STORE_METHODS);
  provider.database = { mustStayPrivate: true };
  provider.prepare = () => assert.fail('SQL is not a business capability');
  const argument = { reference: true };
  for (const name of MERCHANT_STORE_METHODS) {
    provider[name] = function (...args) {
      assert.strictEqual(this, provider, name);
      assert.deepEqual(args, [argument, undefined, 7], name);
      return argument;
    };
  }
  const facade = createAsyncMerchantStore(provider);
  for (const name of MERCHANT_STORE_METHODS) {
    const pending = facade[name].call({ unrelatedReceiver: true }, argument, undefined, 7);
    assert.ok(pending instanceof Promise, name);
    assert.strictEqual(await pending, argument, name);
  }
  assert.equal(facade.database, undefined);
  assert.equal(facade.prepare, undefined);
  await facade.close();
});

test('a business error keeps its original type, fields and identity through rejection', async t => {
  const raw = openLocalMerchantStore(':memory:', LOCAL_OPTIONS);
  const facade = createAsyncMerchantStore(raw);
  t.after(() => facade.close());
  const synchronous = await captureError(() => raw.getMerchant('synthetic-missing-merchant'));
  const asynchronous = await captureError(() => facade.getMerchant('synthetic-missing-merchant'));
  assert.ok(asynchronous instanceof MerchantStoreError);
  for (const key of ['name', 'code', 'status', 'message']) assert.equal(asynchronous[key], synchronous[key], key);
  const sentinel = new MerchantStoreError('synthetic_conflict', 409, '合成冲突');
  raw.getMerchant = () => { throw sentinel; };
  const pending = facade.getMerchant('ignored');
  assert.ok(pending instanceof Promise);
  assert.strictEqual(await captureError(() => pending), sentinel);
});

test('SQLite business data, private grants, media and platform settings match the unchanged synchronous API after reopen', async t => {
  const directory = await temporaryDirectory(t);
  const filename = join(directory, 'new-parent', 'business.sqlite');
  const store = await createStore({ backend: 'sqlite', environment: {}, filename, options: LOCAL_OPTIONS });
  t.after(() => store.close());
  const merchant = await store.createMerchant('契约往返合成账号', { sceneType: 'merchant' });
  const invite = await store.issueInvite(merchant.id);
  assert.deepEqual(await store.redeemInvite('async-synthetic-owner', invite.code), {
    merchantId: merchant.id, openId: 'async-synthetic-owner',
  });
  const image = await store.uploadMedia(merchant.id, { kind: 'image', bytes: PHOTO });
  const profile = await store.saveProfile(merchant.id, {
    name: '契约资料名称', description: '只有临时库保存的合成简介', intro: { enabled: true, mediaIds: [image.id] },
  });
  const contact = await store.saveContact(merchant.id, {
    name: '合成联系人', phone: '10012345678', address: '合成地址', qrMediaId: image.id,
  });
  const category = await store.saveTerm(merchant.id, 'categories', null, '合成分类');
  const product = await store.saveProduct(merchant.id, null, {
    name: '合成内容', sku: 'ASYNC-1', categoryId: category.id, mediaIds: [image.id],
  });
  const selection = {
    name: '异步契约名片', sections: { intro: { selected: true } },
    categories: [{ categoryId: category.id, productIds: [product.id], limit: null }],
  };
  const template = await store.saveTemplate(merchant.id, null, selection);
  const published = await store.publishCard(merchant.id, template.id);
  const snapshot = await store.readPublishedCard(published.card);
  assert.equal(snapshot.company.description, profile.description);
  assert.equal(snapshot.contact.locked, true);
  const visitor = await store.createCardVisitor(published.card);
  const { questions } = await store.getQuestionnaire(merchant.id);
  const unlocked = await store.submitCardContact(published.card, visitor.token, {
    revision: published.revision, submissionKey: 'async-contract-submit-1',
    answers: { businessType: questions.find(question => question.id === 'businessType').options[0], requirement: '合成需求', contact: '' },
  });
  assert.equal(unlocked.contact.phone, contact.phone);
  assert.equal(unlocked.contact.locked, false);
  const qr = await store.uploadPlatformContactQr({ kind: 'image', bytes: PHOTO });
  const platform = await store.savePlatformContact({
    wechatId: 'async_synthetic', phone: '10012345678', note: '合成开通说明', qrAssetId: qr.id,
  });
  const media = await store.getMedia(merchant.id, image.id);
  const platformMedia = await store.getPlatformContactQr(qr.id, { publicOnly: true });
  const operations = await store.getAdminOperations();
  await store.close();

  const legacy = openLocalMerchantStore(filename, LOCAL_OPTIONS);
  try {
    assert.equal(legacy.getMerchant(merchant.id) instanceof Promise, false);
    assert.deepEqual(legacy.getMerchant(merchant.id), merchant);
    assert.deepEqual(legacy.findMerchantForIdentity('async-synthetic-owner'), merchant);
    assert.deepEqual(legacy.getProfile(merchant.id), profile);
    assert.deepEqual(legacy.getProduct(merchant.id, product.id), product);
    assert.deepEqual(legacy.readPublishedCard(published.card), snapshot);
    assert.deepEqual(legacy.getCardContact(published.card, visitor.token, published.revision), unlocked);
    assert.deepEqual(legacy.getMedia(merchant.id, image.id), media);
    assert.deepEqual(legacy.readCardContactQr(published.card, visitor.token, published.revision), media);
    assert.deepEqual(legacy.getPlatformContact(), platform);
    assert.deepEqual(legacy.getPlatformContactQr(qr.id, { publicOnly: true }), platformMedia);
    assert.deepEqual(legacy.getAdminOperations(), operations);
  } finally { legacy.close(); }
  const reopened = await createStore({ environment: {}, filename, options: LOCAL_OPTIONS });
  try {
    assert.deepEqual(await reopened.readPublishedCard(published.card), snapshot);
    assert.deepEqual(await reopened.getCardContact(published.card, visitor.token, published.revision), unlocked);
  } finally { await reopened.close(); }
});

test('close waits for delayed reads and notification drains, rejects new work and closes once', async () => {
  const read = deferred(), drain = deferred(), releaseClose = deferred();
  const provider = providerWith(MERCHANT_STORE_METHODS);
  let closeCalls = 0;
  provider.getMerchant = () => read.promise;
  provider.drainNotifications = () => drain.promise;
  provider.close = async function () {
    assert.strictEqual(this, provider);
    closeCalls++;
    return await releaseClose.promise;
  };
  const facade = createAsyncMerchantStore(provider);
  const pendingRead = facade.getMerchant('synthetic');
  const pendingDrain = facade.drainNotifications();
  const closing = facade.close();
  assert.strictEqual(facade.close(), closing);
  assert.ok(closing instanceof Promise);
  let closed = false;
  closing.then(() => { closed = true; });
  await assert.rejects(facade.listMerchants(), closedError);
  await turn();
  assert.equal(closeCalls, 0);
  read.resolve({ id: 'synthetic' });
  assert.deepEqual(await pendingRead, { id: 'synthetic' });
  await turn();
  assert.equal(closeCalls, 0);
  drain.resolve('synthetic-drain-result');
  assert.equal(await pendingDrain, 'synthetic-drain-result');
  await turn();
  assert.equal(closeCalls, 1);
  assert.equal(closed, false);
  releaseClose.resolve('synthetic-close-result');
  assert.equal(await closing, 'synthetic-close-result');
  assert.strictEqual(facade.close(), closing);
  assert.equal(closeCalls, 1);
  await assert.rejects(facade.getMerchant('synthetic'), closedError);
});

test('a rejected in-flight operation still releases the provider exactly once and preserves both errors', async () => {
  const operation = deferred();
  const businessError = new MerchantStoreError('synthetic_failure', 409, '合成操作失败');
  const closeError = new Error('synthetic close failure');
  const provider = providerWith(MERCHANT_STORE_METHODS);
  let closes = 0;
  provider.saveCompany = () => operation.promise;
  provider.close = () => { closes++; throw closeError; };
  const facade = createAsyncMerchantStore(provider);
  const pending = facade.saveCompany('synthetic', {});
  const result = captureError(() => pending);
  const closing = facade.close();
  const closed = captureError(() => closing);
  operation.reject(businessError);
  assert.strictEqual(await result, businessError);
  assert.strictEqual(await closed, closeError);
  assert.strictEqual(facade.close(), closing);
  assert.equal(closes, 1);
  await assert.rejects(facade.getCompany('synthetic'), closedError);
});

test('SQLite shutdown waits until an actual simulated notification drain persists delivery', async t => {
  const directory = await temporaryDirectory(t);
  const filename = join(directory, 'business.sqlite');
  const entered = deferred(), delivery = deferred();
  const store = await createStore({ environment: {}, filename, options: {
    ...LOCAL_OPTIONS, sendNotification: async () => { entered.resolve(); return await delivery.promise; },
  } });
  t.after(() => store.close());
  const merchant = await store.createMerchant('通知等待合成账号');
  await store.saveContact(merchant.id, { phone: '10012345678' });
  await store.saveNotificationSettings(merchant.id, { enabled: true, groupName: '合成模拟群' });
  const template = await store.saveTemplate(merchant.id, null, { name: '通知等待名片' });
  const card = await store.publishCard(merchant.id, template.id);
  const visitor = await store.createCardVisitor(card.card);
  const { questions } = await store.getQuestionnaire(merchant.id);
  await store.submitCardContact(card.card, visitor.token, {
    revision: card.revision, submissionKey: 'async-notification-submit-1',
    answers: { businessType: questions.find(question => question.id === 'businessType').options[0], requirement: '合成通知需求', contact: '' },
  });
  const draining = store.drainNotifications();
  await entered.promise;
  const closing = store.close();
  let finished = false;
  closing.then(() => { finished = true; });
  await turn();
  assert.equal(finished, false);
  delivery.resolve({ outcome: 'delivered' });
  await draining;
  await closing;
  const reopened = await createStore({ environment: {}, filename, options: LOCAL_OPTIONS });
  try {
    assert.deepEqual((await reopened.getNotificationSettings(merchant.id)).delivery, {
      pending: 0, delivered: 1, failed: 0, unknown: 0,
    });
  } finally { await reopened.close(); }
});

test('backend selection uses the explicit value, then environment, then SQLite and rejects empty or unknown values', async () => {
  assert.equal(resolveStorageBackend({ environment: {} }), 'sqlite');
  assert.equal(resolveStorageBackend({ environment: { CARD_STORAGE_BACKEND: 'cloudbase-pg' } }), 'cloudbase-pg');
  assert.equal(resolveStorageBackend({ backend: 'sqlite', environment: { CARD_STORAGE_BACKEND: 'cloudbase-pg' } }), 'sqlite');
  assert.equal(resolveStorageBackend({ backend: 'cloudbase-pg', environment: { CARD_STORAGE_BACKEND: 'sqlite' } }), 'cloudbase-pg');
  for (const backend of ['', ' ', 'SQLITE', 'postgresql', null, false, 1, 'synthetic-secret-backend']) {
    const error = await captureError(() => createStore({ backend, environment: {}, filename: ':memory:' }));
    assert.ok(configurationError(error));
    assert.equal(error.code, 'storage_configuration_error');
    assert.ok(!error.message.includes(String(backend)) || backend === '');
    assert.throws(() => resolveStorageBackend({ environment: { CARD_STORAGE_BACKEND: backend } }), configurationError);
  }
  const store = await createStore({ backend: 'sqlite', environment: { CARD_STORAGE_BACKEND: 'cloudbase-pg' }, filename: ':memory:', options: LOCAL_OPTIONS });
  await store.close();
});

test('invalid SQLite filenames fail with a controlled error before creating directories', async t => {
  const directory = await temporaryDirectory(t);
  for (const filename of [undefined, null, '', '   ', 1, {}, join(directory, 'missing', 'bad\0.sqlite')]) {
    await assert.rejects(createStore({ environment: {}, filename }), configurationError);
  }
  assert.deepEqual(await readdir(directory), []);
});

test('unknown and CloudBase selections reject before SQLite/transport imports and cause no file or network side effects', async t => {
  const directory = await temporaryDirectory(t);
  const loader = join(directory, 'blocked-modules.mjs');
  await writeFile(loader, `
    export async function resolve(specifier, context, nextResolve) {
      if (['node:sqlite', 'node:net', 'node:tls', 'node:http', 'node:https', 'sqlite', 'net', 'tls', 'http', 'https'].includes(specifier)
        || specifier.startsWith('@cloudbase/')) throw new Error('forbidden storage or network module loaded');
      return nextResolve(specifier, context);
    }
  `, 'utf8');
  const factory = new URL('../../src/server/storage/create-store.mjs', import.meta.url).href;
  const missing = join(directory, 'must-stay-missing');
  const script = `
    import assert from 'node:assert/strict';
    import { createStore, createAdminAuth, resolveStorageBackend } from ${JSON.stringify(factory)};
    let networkCalls = 0;
    globalThis.fetch = () => { networkCalls++; throw new Error('forbidden network'); };
    assert.equal(resolveStorageBackend(), 'sqlite');
    for (const backend of ['cloudbase-pg', '', 'synthetic-secret-backend']) {
      const expected = backend === 'cloudbase-pg' ? 'storage_backend_unavailable' : 'storage_configuration_error';
      const environment = { CARD_STORAGE_BACKEND: backend };
      const options = { get now() { throw new Error('SQLite options were read'); } };
      const configuration = { get username() { throw new Error('admin configuration was read'); } };
      for (const explicit of [true, false]) {
        const selection = explicit ? { backend, environment: {} } : { environment };
        await assert.rejects(createStore({ ...selection, filename: ${JSON.stringify(join(missing, 'business.sqlite'))}, options }),
          error => error.code === expected && error.status === 503 && !error.message.includes('synthetic-secret'));
        await assert.rejects(createAdminAuth({ ...selection, businessFilename: ${JSON.stringify(join(missing, 'business.sqlite'))}, configuration }),
          error => error.code === expected && error.status === 503);
      }
    }
    assert.equal(networkCalls, 0);
    console.log('fail-closed checks passed');
  `;
  const result = await executeFile(process.execPath, [
    '--experimental-loader', pathToFileURL(loader).href, '--input-type=module', '--eval', script,
  ], { env: { SystemRoot: process.env.SystemRoot, TEMP: tmpdir(), TMP: tmpdir(), NODE_ENV: 'test' }, windowsHide: true });
  assert.match(result.stdout, /fail-closed checks passed/);
  await assert.rejects(stat(missing), { code: 'ENOENT' });
  assert.deepEqual(await readdir(directory), ['blocked-modules.mjs']);
});

test('disabled admin facade preserves synchronous HTTP errors, asynchronous 503/401 and creates no auth database', async t => {
  const directory = await temporaryDirectory(t);
  const businessFilename = join(directory, 'must-stay-missing', 'business.sqlite');
  const auth = await createAdminAuth({ backend: 'sqlite', environment: {
    ADMIN_USERNAME: USERNAME, ADMIN_PASSWORD: PASSWORD,
    ADMIN_SESSION_DB_PATH: join(directory, 'must-stay-missing', 'auth.sqlite'),
  }, configuration: {}, businessFilename });
  assert.equal(auth.enabled, false);
  assert.equal('setCookie' in auth, false);
  assert.equal(auth.readToken(request('')), '');
  assert.equal(auth.checkOrigin(request('')), undefined);
  assert.throws(() => auth.checkLoginAttempt(request('')), adminError(503));
  const unavailable = auth.login(LOGIN);
  assert.ok(unavailable instanceof Promise);
  await assert.rejects(unavailable, adminError(503));
  await assert.rejects(auth.requireSession(request('')), adminError(401));
  const revoked = auth.revoke('synthetic-token');
  assert.ok(revoked instanceof Promise);
  await revoked;
  assert.match(auth.clearCookie(request('')), /Max-Age=0/);
  const closing = auth.close();
  assert.strictEqual(auth.close(), closing);
  await closing;
  await assert.rejects(auth.requireSession(request('')), closedError);
  assert.deepEqual(await readdir(directory), []);
});

test('administrator facade preserves synchronous HTTP helpers and waits for durable asynchronous access', async () => {
  const login = deferred();
  const provider = { ...providerWith(ADMIN_AUTH_ASYNC_METHODS), enabled: true };
  const argument = {};
  for (const name of ADMIN_AUTH_SYNC_METHODS) {
    provider[name] = function (value) { assert.strictEqual(this, provider); assert.strictEqual(value, argument); return argument; };
  }
  provider.login = function (value) { assert.strictEqual(this, provider); assert.strictEqual(value, argument); return login.promise; };
  let closes = 0;
  provider.close = () => { closes++; };
  const auth = createAsyncAdminAuth(provider);
  for (const name of ADMIN_AUTH_SYNC_METHODS) assert.strictEqual(auth[name](argument), argument, name);
  const pending = auth.login(argument);
  const closing = auth.close();
  await turn();
  assert.equal(closes, 0);
  login.resolve(argument);
  assert.strictEqual(await pending, argument);
  await closing;
  assert.equal(closes, 1);
  await assert.rejects(auth.revoke('synthetic'), closedError);
});

test('independent admin session calls return Promises, shutdown waits for login and logout stays revoked after reopen', async t => {
  const directory = await temporaryDirectory(t);
  const businessFilename = join(directory, 'business-must-not-be-created.sqlite');
  const sessionFilename = join(directory, 'auth.sqlite');
  const environment = { ADMIN_USERNAME: USERNAME, ADMIN_PASSWORD: PASSWORD, ADMIN_SESSION_DB_PATH: sessionFilename };
  const open = () => createAdminAuth({ environment, businessFilename, now: () => TIME });
  const first = await open();
  t.after(() => first.close());
  const login = first.login(LOGIN);
  assert.ok(login instanceof Promise);
  const closing = first.close();
  const session = await login;
  await closing;
  const second = await open();
  t.after(() => second.close());
  const authorized = second.requireSession(request(session.token));
  assert.ok(authorized instanceof Promise);
  assert.equal((await authorized).admin.id, USERNAME);
  assert.match(second.setCookie(session.token, session.expiresAt, request('')), /HttpOnly; SameSite=Lax/);
  const revoke = second.revoke(session.token);
  assert.ok(revoke instanceof Promise);
  await revoke;
  await assert.rejects(second.requireSession(request(session.token)), adminError(401));
  await second.close();
  const third = await open();
  try { await assert.rejects(third.requireSession(request(session.token)), adminError(401)); }
  finally { await third.close(); }
  await assert.rejects(stat(businessFilename), { code: 'ENOENT' });
});
