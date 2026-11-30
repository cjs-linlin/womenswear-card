import assert from 'node:assert/strict';
import { mkdtemp, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { test } from 'node:test';
import { createStore, createAdminAuth } from '../../src/server/storage/create-store.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';
import { AdminAuthError } from '../../src/server/local-admin-auth.mjs';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { FIXTURE_ADMIN_USERNAME, FIXTURE_ADMIN_PASSWORD } from '../support/admin-fixture.mjs';

const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');

// Every persistence operation really settles on a later turn. A missing await
// must fail through the served API, rather than being hidden by synchronous SQLite.
function delayed(provider, methods, faults, events, label) {
  const result = { ...provider };
  for (const name of methods) {
    result[name] = async (...args) => {
      await pause(3);
      if (faults.has(name)) throw faults.get(name);
      const value = await provider[name](...args);
      if (name === 'close') events.push(label);
      return value;
    };
  }
  return result;
}

async function fixture(t, overrides = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'card-async-http-'));
  const faults = new Map(), events = [];
  const configuration = {
    username: FIXTURE_ADMIN_USERNAME,
    password: FIXTURE_ADMIN_PASSWORD,
    sessionFilename: ':memory:',
  };
  const options = {
    filename: join(directory, 'business.sqlite'), port: 0, authMode: 'development',
    adminConfiguration: configuration, storageEnvironment: {},
    wecomFetch: async () => { throw new Error('Real WeCom transport forbidden'); },
    storeFactory: async input => {
      const store = await createStore(input);
      return delayed(store, Object.keys(store).filter(key => typeof store[key] === 'function'), faults, events, 'store');
    },
    adminAuthFactory: async input => delayed(await createAdminAuth(input),
      ['login', 'requireSession', 'revoke', 'close'], faults, events, 'admin'),
    ...overrides,
  };
  let service;
  t.after(async () => { try { await service?.close(); } finally { await rm(directory, { recursive: true, force: true }); } });
  service = await startLocalMerchantServer(options);
  const origin = service.url;
  async function request(path, { method = 'GET', body, cookie, token, status = 200 } = {}) {
    const response = await fetch(origin + path, {
      method,
      headers: { Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(cookie ? { Cookie: cookie } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal(response.status, status, `${method} ${path}`);
    if (status === 204) return null;
    const value = await response.json();
    assert.ok(value && typeof value === 'object');
    return value;
  }
  const login = await fetch(origin + '/api/admin/auth/login', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: FIXTURE_ADMIN_USERNAME, password: FIXTURE_ADMIN_PASSWORD }),
  });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).admin.displayName, FIXTURE_ADMIN_USERNAME);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  return { directory, origin, request, cookie, faults, events, service };
}

test('delayed storage preserves the real owner, publication, questionnaire and administrator HTTP contracts', async t => {
  const f = await fixture(t);
  const admin = (path, options = {}) => f.request(path, { cookie: f.cookie, ...options });
  const merchant = await admin('/api/admin/merchants', { method: 'POST', body: { name: '异步合成账号' }, status: 201 });
  assert.equal(typeof merchant.id, 'string');
  const id = merchant.id;
  const invite = await admin(`/api/admin/merchants/${id}/invites`, { method: 'POST', status: 201 });
  assert.equal(typeof invite.code, 'string');
  const session = await admin('/api/dev/sessions', { method: 'POST', body: { openId: 'async-synthetic-owner' }, status: 201 });
  const owner = (suffix, options = {}) => f.request(`/api/merchants/${id}/${suffix}`, { token: session.token, ...options });
  await f.request('/api/dev/invite/redemptions', { method: 'POST', token: session.token, body: { code: invite.code } });
  assert.equal((await f.request('/api/dev/session', { token: session.token })).merchant.id, id);
  assert.equal((await admin('/api/admin/merchants'))[0].id, id);
  assert.equal((await admin(`/api/admin/merchants/${id}`)).bound, true);
  assert.ok(Array.isArray((await admin('/api/admin/operations')).audit));

  const image = await owner('media', { method: 'POST', status: 201, body: { kind: 'image', data: PHOTO.toString('base64') } });
  const qr = await owner('media', { method: 'POST', status: 201, body: { kind: 'image', data: PHOTO.toString('base64') } });
  await owner('company/profile', { method: 'PUT', body: { name: '异步资料', description: '合成资料',
    intro: { enabled: true, title: '自定简介', mediaIds: [] } } });
  await owner('company/contact', { method: 'PUT', body: { name: '测试联系', phone: '13800000000', address: '', qrMediaId: qr.id } });
  await owner('company/questionnaire', { method: 'PUT', body: { questions: [
    { id: 'purpose', title: '来访目的', type: 'text', required: true, options: [] },
  ] } });
  const category = await owner('catalog/categories', { method: 'POST', status: 201, body: { name: '合成分类' } });
  const product = await owner('catalog/products', { method: 'POST', status: 201, body: {
    name: '合成内容', sku: 'ASYNC-1', description: '', categoryId: category.id, tagIds: [], mediaIds: [image.id],
  } });
  assert.equal((await owner('catalog/products')).items[0].id, product.id);
  const template = await owner('cards/templates', { method: 'POST', status: 201, body: {
    name: '异步名片', sections: { intro: { selected: true } },
    categories: [{ categoryId: category.id, productIds: [product.id], limit: null }],
  } });
  const publication = await owner(`cards/templates/${template.id}/publish`, { method: 'POST' });
  assert.equal(typeof publication.card, 'string');
  const cardPath = '/api/cards/' + publication.card;
  const published = await f.request(cardPath);
  assert.equal(published.revision, publication.revision);
  assert.equal(published.company.intro.title, '自定简介');
  assert.equal(published.products[0].id, product.id);
  const media = await fetch(f.origin + `${cardPath}/media/${image.id}?v=${publication.revision}`);
  assert.equal(media.status, 200);
  assert.equal(media.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), PHOTO);

  const visitor = await f.request(cardPath + '/visitor', { method: 'POST', status: 201 });
  const contact = () => f.request(cardPath + '/contact?v=' + publication.revision, { token: visitor.token });
  assert.equal((await contact()).contact.locked, true);
  const answers = { revision: publication.revision, submissionKey: 'async_submission_0001', answers: { purpose: '合成留言' } };
  assert.equal((await f.request(cardPath + '/contact', { method: 'POST', token: visitor.token, body: answers })).contact.locked, false);
  const privateQr = await fetch(f.origin + cardPath + '/contact/qr?v=' + publication.revision,
    { headers: { Authorization: 'Bearer ' + visitor.token } });
  assert.equal(privateQr.status, 200);
  assert.deepEqual(Buffer.from(await privateQr.arrayBuffer()), PHOTO);

  await admin(`/api/admin/merchants/${id}/config`, { method: 'PATCH', body: { uiConfig: { contact: { questionnaireMode: 'off' } } } });
  assert.equal((await f.request(cardPath)).uiConfig.contact.questionnaireMode, 'required');
  await owner(`cards/templates/${template.id}/refresh`, { method: 'POST' });
  assert.equal((await f.request(cardPath)).revision, publication.revision);
  const synced = await owner(`cards/templates/${template.id}/sync`, { method: 'POST' });
  assert.equal(synced.updated, 1);
  assert.notEqual(synced.revision, publication.revision);
  assert.equal((await f.request(cardPath)).uiConfig.contact.questionnaireMode, 'off');
  assert.equal((await f.request(cardPath + '/contact?v=' + publication.revision, { status: 409 })).error.code, 'card_revision_changed');

  await admin('/api/admin/platform-contact', { method: 'PUT', body: { wechatId: 'synthetic_async', phone: '', note: '合成开通说明', qrAssetId: '' } });
  assert.equal((await f.request('/api/public/platform-contact')).wechatId, 'synthetic_async');
  assert.equal((await admin('/api/admin/platform-contact')).note, '合成开通说明');
  await admin('/api/admin/auth/logout', { method: 'POST', status: 204 });
  await admin('/api/admin/merchants', { status: 401 });
  await f.service.close();
  assert.deepEqual(f.events, ['admin', 'store'], 'service.close awaits both independent persistence stores');
});

test('asynchronous store and session rejections retain controlled errors and prevent unauthorized persistence calls', async t => {
  const f = await fixture(t);
  f.faults.set('getPlatformContact', new MerchantStoreError('async_store_unavailable', 503, '合成存储故障'));
  assert.deepEqual(await f.request('/api/public/platform-contact', { status: 503 }),
    { error: { code: 'async_store_unavailable', message: '合成存储故障' } });
  f.faults.set('requireSession', new AdminAuthError(401, 'admin_session_required', '合成会话失效'));
  assert.equal((await f.request('/api/admin/merchants', { cookie: f.cookie, status: 401 })).error.code, 'admin_session_required');
  f.faults.delete('requireSession');
  assert.deepEqual(await f.request('/api/admin/merchants', { cookie: f.cookie }), []);
});

test('unavailable cloud or invalid backend cannot create a SQLite database or start a local service', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'card-backend-refusal-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const backend of ['cloudbase-pg', 'unknown', '']) {
    const filename = join(directory, 'never-created', 'business.sqlite');
    await assert.rejects(startLocalMerchantServer({ filename, port: 0, authMode: 'development',
      adminConfiguration: {}, storageEnvironment: { CARD_STORAGE_BACKEND: backend } }),
    error => error.status === 503 && /^storage_/.test(error.code));
    await assert.rejects(access(join(directory, 'never-created')), { code: 'ENOENT' });
  }
});

test('an administrator-store startup failure waits for asynchronous business-store cleanup', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'card-async-cleanup-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let closed = false;
  const failure = new Error('synthetic administrator storage failure');
  await assert.rejects(startLocalMerchantServer({ filename: join(directory, 'business.sqlite'), port: 0,
    authMode: 'development', adminConfiguration: {}, storageEnvironment: {},
    storeFactory: async input => {
      const store = await createStore(input);
      return { ...store, close: async () => { await pause(5); await store.close(); closed = true; } };
    },
    adminAuthFactory: async () => { throw failure; },
  }), error => error === failure);
  assert.equal(closed, true);
});
