import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLocalMerchantServer, createMerchantHttpHandler } from '../../src/server/local-server.mjs';
import { createProductionHarness } from '../support/cloudbase-pg-production-harness.mjs';
import { FIXTURE_ADMIN_USERNAME, FIXTURE_ADMIN_PASSWORD } from '../support/admin-fixture.mjs';

const APP = 'wx1234567890abcdef';
const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5QAAAABJRU5ErkJggg==', 'base64');
const NOTE = 'synthetic-private-operations-note';
const PHONE = '13800000000';
const WECHAT = 'synthetic-private-wechat';
const QUESTION = { id: 'contact', title: '联系方式', type: 'text', required: true, visible: true, placeholder: '手机或微信', options: [] };

async function fixture(t, kind, { beforeFetch } = {}) {
  let clock = Date.now(), origin, adminOrigin, server, harness, local, directory;
  const now = () => clock;
  let username = FIXTURE_ADMIN_USERNAME, password = FIXTURE_ADMIN_PASSWORD;
  t.after(async () => {
    if (server?.listening) { server.closeAllConnections(); await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
    await local?.close();
    await harness?.close();
    if (directory) await rm(directory, { recursive: true, force: true });
  });
  if (kind === 'sqlite') {
    directory = await mkdtemp(join(tmpdir(), 'card-ui2-http-'));
    local = await startLocalMerchantServer({ filename: join(directory, 'business.sqlite'), port: 0, now,
      storageEnvironment: {}, authMode: 'wechat',
      adminConfiguration: { username, password, sessionFilename: ':memory:' },
      wechatConfiguration: { appId: APP, appSecret: 'a'.repeat(32) },
      wechatFetch: async () => Response.json({ openid: 'synthetic-http-owner' }),
      sendNotification: async () => ({ delivered: true }),
      wecomFetch: async () => { throw Error('Real notification forbidden'); },
    });
    origin = adminOrigin = local.url;
  } else {
    harness = await createProductionHarness(undefined, { now, beforeFetch });
    const services = await harness.createServices({ authMode: 'wechat', sendNotification: async () => ({ delivered: true }) });
    username = harness.environment.ADMIN_USERNAME; password = harness.environment.ADMIN_PASSWORD;
    adminOrigin = harness.environment.ADMIN_PUBLIC_ORIGIN;
    server = createServer(createMerchantHttpHandler({ store: services.store, adminAuth: services.adminAuth,
      now, storageContext: services, mediaControls: services.mediaControls, publicationControls: services.publicationControls,
      wechat: { appId: APP, exchange: async () => ({ openId: 'synthetic-http-owner' }) },
    }));
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  async function request(path, { method = 'GET', body, cookie, token, status = 200, originHeader = adminOrigin, headers = {}, binary = false } = {}) {
    const response = await fetch(origin + path, { method, headers: {
      ...(originHeader === null ? {} : { Origin: originHeader }), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers,
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    const value = binary ? Buffer.from(await response.arrayBuffer()) : method === 'HEAD' || response.status === 204 ? null : await response.json();
    assert.equal(response.status, status, `${kind} ${method} ${path}: ${binary ? '<bytes>' : JSON.stringify(value)}`);
    return { value, headers: response.headers };
  }
  const login = await request('/api/admin/auth/login', { method: 'POST', body: { username, password } });
  assert.match(login.headers.get('set-cookie'), /HttpOnly/i);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (path, options) => (await request(path, options)).value;
  const admin = (path, options = {}) => call(path, { cookie, ...options });
  const merchant = await admin('/api/admin/merchants', { method: 'POST', body: { name: '合成HTTP验收' }, status: 201 });
  const invite = await admin(`/api/admin/merchants/${merchant.id}/invites`, { method: 'POST', status: 201 });
  const session = await call('/api/auth/wechat', { method: 'POST', body: { code: 'synthetic-http-code' } });
  await call('/api/auth/invite', { method: 'POST', token: session.token, body: { code: invite.code } });
  const owner = (suffix, options = {}) => call(`/api/merchants/${merchant.id}/${suffix}`, { token: session.token, ...options });
  const contentPath = `/api/admin/merchants/${merchant.id}/content`;
  return { kind, request, call, admin, owner, cookie, session, id: merchant.id, contentPath,
    advance(ms) { clock += ms; }, harness };
}

test('UI2 production contact HTTP retries pre-execution pool misses with one immutable write and one durable effect', async t => {
  let misses = 2;
  const isContact = event => event.path === '/v1/rdb/rest/rpc/card_ui2_v1_command' && event.params?.p_args?.operation === 'contact.save';
  const h = await fixture(t, 'pglite', { beforeFetch: event => {
    if (isContact(event) && misses-- > 0) return Response.json({ code: 'DATABASE_PGRST003', message: 'Timed out acquiring connection from connection pool.' }, { status: 504 });
  } });
  const before = await h.admin(h.contentPath);
  const saved = await h.owner('company/contact', { method: 'PUT', body: { schemaVersion: 2, name: '重试联系人', phone: PHONE, wechatId: WECHAT } });
  assert.equal(saved.wechatId, WECHAT);
  const attempts = h.harness.requests.filter(isContact);
  assert.equal(attempts.length, 3);
  assert.deepEqual(attempts.map(event => event.params), Array(3).fill(attempts[0].params));
  assert.equal((await h.admin(h.contentPath)).dataVersion, before.dataVersion + 1);
  const requestId = attempts[0].params.p_request.requestId;
  assert.equal((await h.harness.db.query('SELECT count(*)::int n FROM card_app.operation_requests WHERE request_id=$1', [requestId])).rows[0].n, 1);
});

function assertPrivateAbsent(value) {
  const json = JSON.stringify(value);
  for (const secret of [NOTE, PHONE, WECHAT, 'internalNote', 'internalOperationsNote']) assert.equal(json.includes(secret), false, secret);
}

for (const kind of ['sqlite', 'pglite']) {
  test(`UI2 ${kind} real HTTP authentication, content, previews, publication and unbind`, async t => {
    const h = await fixture(t, kind), { owner, admin, call, request, contentPath } = h;
    await t.test('administrator Cookie/Origin, owner scope, CAS and durable partial batch receipts', async () => {
      await call(contentPath, { status: 401 });
      await call(contentPath, { token: h.session.token, status: 401 });
      await admin(contentPath, { originHeader: 'https://attacker.invalid', status: 403 });
      await owner('company/home', { token: undefined, cookie: h.cookie, status: 401 });
      const other = await admin('/api/admin/merchants', { method: 'POST', body: { name: '另一合成账号' }, status: 201 });
      await call(`/api/merchants/${other.id}/company/home`, { token: h.session.token, status: 403 });
      const initial = await admin(contentPath);
      const body = { requestKey: 'http_note_0001', clientItemId: 'one', expectedDataVersion: initial.dataVersion, resource: 'internalNote', payload: { text: NOTE } };
      const receipt = await admin(contentPath + '/save', { method: 'PUT', body });
      assert.ok(receipt.dataVersion > initial.dataVersion);
      assert.deepEqual(await admin(contentPath + '/save', { method: 'PUT', body }), receipt);
      await admin(contentPath + '/save', { method: 'PUT', body: { ...body, payload: { text: 'different' } }, status: 409 });
      await admin(contentPath + '/save', { method: 'PUT', body: { ...body, requestKey: 'http_note_stale' }, status: 409 });
      const batch = await admin(contentPath + '/batch', { method: 'POST', body: { items: [
        { ...body, requestKey: 'http_note_0002', clientItemId: 'two', expectedDataVersion: receipt.dataVersion },
        { ...body, requestKey: 'http_note_0003', clientItemId: 'three', expectedDataVersion: receipt.dataVersion },
      ] } });
      assert.deepEqual(batch.items.map(x => x.ok), [true, false]);
      assert.equal(batch.items[1].error.status, 409);
      const status = await admin(contentPath + '/batch/status', { method: 'POST', body: { requestKeys: ['http_note_0002', 'http_note_0003'] } });
      assert.equal(status.items[0].receipt.saved, true); assert.equal(status.items[1].receipt, null);
      assert.equal((await admin(contentPath)).internalNote, NOTE);
      assertPrivateAbsent(await owner('company/home'));
      assertPrivateAbsent(await call('/api/auth/session', { token: h.session.token }));
      const all = await admin(`/api/admin/audit?merchantId=${h.id}&limit=100`);
      const first = await admin(`/api/admin/audit?merchantId=${h.id}&limit=2`);
      assert.ok(first.nextCursor);
      const rest = await admin(`/api/admin/audit?merchantId=${h.id}&limit=100&before=${first.nextCursor}`);
      assert.deepEqual([...first.items, ...rest.items], all.items);
      assert.equal(first.total, all.items.length);
      await admin('/api/admin/audit?limit=101', { status: 400 });
      const current = await admin(contentPath);
      await admin(contentPath + '/save', { method: 'PUT', body: { requestKey: 'http_config_0001',
        expectedDataVersion: current.dataVersion, resource: 'uiConfig', payload: { homeModules: { business: { subtitleEn: 'CUSTOM BUSINESS' } } } } });
      assert.equal((await call('/api/auth/session', { token: h.session.token })).merchant.id, h.id);
      assert.equal((await admin(contentPath)).uiConfig.config.homeModules.business.subtitleEn, 'CUSTOM BUSINESS');
    });
    await t.test('single-module CAS preserves unrelated modules and rejects stale or forged writes', async () => {
      const initial = await owner('company/home');
      const module = { enabled: true, items: [{ id: 'business-http', title: 'HTTP业务', icon: 'factory' }] };
      const updated = await owner('company/home/business', { method: 'PUT', body: { expectedDataVersion: initial.dataVersion, module } });
      assert.deepEqual(updated.home.modules.hero, initial.home.modules.hero);
      assert.equal(updated.home.modules.business.items[0].title, 'HTTP业务');
      await owner('company/home/business', { method: 'PUT', body: { expectedDataVersion: initial.dataVersion, module: { enabled: true, items: [] } }, status: 409 });
      await owner('company/home/business', { method: 'PUT', body: { expectedDataVersion: updated.dataVersion, module: { ...module, subtitleEn: 'forged' } }, status: 400 });
      assert.deepEqual(await owner('company/home'), updated);
    });

    const image = await owner('media', { method: 'POST', status: 201, body: { kind: 'image', data: PHOTO.toString('base64') } });
    const excludedImage = await owner('media', { method: 'POST', status: 201, body: { kind: 'image', data: PHOTO.toString('base64') } });
    const qr = await owner('media', { method: 'POST', status: 201, body: { kind: 'image', data: PHOTO.toString('base64') } });
    await owner('company/profile', { method: 'PUT', body: { name: 'HTTP品牌', intro: { mediaIds: [image.id] } } });
    await owner('company/contact', { method: 'PUT', body: { schemaVersion: 2, name: '合成联系人', phone: PHONE, wechatId: WECHAT, qrMediaId: qr.id } });
    await owner('company/questionnaire', { method: 'PUT', body: { schemaVersion: 2, questions: [QUESTION] } });
    const product = await owner('catalog/products', { method: 'POST', status: 201, body: { schemaVersion: 2, name: '入选款', sku: 'HTTP-1', mediaIds: [image.id] } });
    const excluded = await owner('catalog/products', { method: 'POST', status: 201, body: { schemaVersion: 2, name: '截断款', sku: 'HTTP-2', mediaIds: [excludedImage.id] } });
    const template = { schemaVersion: 2, name: 'HTTP名片', sections: { hero: { selected: true } }, publicGroupSelections: [{ groupId: '', productIds: [product.id, excluded.id] }], displayLimit: 1 };

    await t.test('preview GET/HEAD/media is frozen, scoped, read-only, revocable and expiring', async () => {
      const dataVersion = (await admin(contentPath)).dataVersion;
      const credential = await admin(contentPath + '/previews', { method: 'POST', status: 201, body: { expectedDataVersion: dataVersion, template, ttlSeconds: 60 } });
      const path = '/api/content-previews/' + credential.token;
      const preview = await call(path);
      assertPrivateAbsent(preview); assert.equal(Object.hasOwn(preview.snapshot, 'contact'), false);
      assert.deepEqual(preview.snapshot.products.map(p => p.id), [product.id]);
      await request(path, { method: 'HEAD' });
      assert.deepEqual((await request(`${path}/media/${image.id}`, { binary: true })).value, PHOTO);
      await request(`${path}/media/${excludedImage.id}`, { status: 404 });
      await request(`${path}/media/${qr.id}`, { status: 404 });
      await call(path, { method: 'POST', body: {}, status: 404 });
      await owner('company/home/business', { method: 'PUT', token: credential.token, body: { expectedDataVersion: dataVersion, module: { enabled: true, items: [] } }, status: 401 });
      await call(contentPath + '/save', { method: 'PUT', token: credential.token, body: {}, status: 401 });
      await owner('company/profile', { method: 'PUT', body: { name: '更新HTTP品牌' } });
      assert.deepEqual(await call(path), preview);
      await admin(contentPath + '/previews/' + credential.id, { method: 'DELETE' });
      await call(path, { status: 404 }); await request(`${path}/media/${image.id}`, { status: 404 });
      const next = await admin(contentPath + '/previews', { method: 'POST', status: 201, body: { expectedDataVersion: (await admin(contentPath)).dataVersion, template, ttlSeconds: 60 } });
      h.advance(61000);
      await call(next.url, { status: 404 }); await request(`${next.url}/media/${image.id}`, { status: 404 });
    });
    await t.test('publication final selection/media, required contact, durable unlock, template tombstone', async pt => {
      const saved = await owner('cards/templates', { method: 'POST', status: 201, body: template });
      const prepare = await owner(`cards/templates/${saved.id}/operations`, { method: 'POST', body: { operation: 'publish' } });
      const headers = prepare.mode === 'direct' ? {} : { 'Idempotency-Key': prepare.operationId, 'X-Card-Operation-Issued-At': String(prepare.issuedAtMs), 'X-Card-Operation-Hash': prepare.intentHash };
      const publication = await owner(`cards/templates/${saved.id}/publish`, { method: 'POST', headers });
      const path = '/api/cards/' + publication.card;
      const published = await call(path);
      assertPrivateAbsent(published); assert.deepEqual(published.products.map(p => p.id), [product.id]);
      assert.equal((await call(`${path}/products/${product.id}`)).id, product.id);
      await pt.test('excluded product detail is denied', async () => { await call(`${path}/products/${excluded.id}`, { status: 404 }); });
      assert.deepEqual((await request(`${path}/media/${image.id}`, { binary: true })).value, PHOTO);
      await pt.test('excluded image and private QR are denied', async () => {
        await request(`${path}/media/${excludedImage.id}`, { status: 404 });
        await request(`${path}/media/${qr.id}`, { status: 404 });
      });
      const visitor = await call(path + '/visitor', { method: 'POST', status: 201 });
      const locked = await call(path + '/contact', { token: visitor.token });
      assert.equal(locked.contact.locked, true); assertPrivateAbsent(locked);
      const submission = { revision: publication.revision, submissionKey: 'http_submission_0001', answers: {}, intentProductIds: [product.id] };
      await call(path + '/contact', { method: 'POST', token: visitor.token, body: submission, status: 400 });
      assert.equal((await call(path + '/contact', { token: visitor.token })).contact.locked, true);
      await call(path + '/contact', { method: 'POST', token: visitor.token, body: { ...submission, answers: { contact: 'synthetic-visitor' }, intentProductIds: [excluded.id] }, status: 400 });
      const submitted = await call(path + '/contact', { method: 'POST', token: visitor.token, body: { ...submission, answers: { contact: 'synthetic-visitor' } } });
      assert.equal(submitted.contact.locked, false); assert.equal(submitted.contact.wechatId, WECHAT);
      assert.equal((await call(path + '/contact', { token: visitor.token })).contact.locked, false);
      await owner('cards/templates/' + saved.id, { method: 'DELETE' });
      assert.deepEqual(await call(path), published);
      await owner('cards/templates/' + saved.id, { status: 404 });
      await owner('catalog/products/' + excluded.id, { method: 'DELETE' });
      await owner('catalog/products/' + excluded.id, { status: 404 });
      await owner('catalog/products/' + product.id, { method: 'DELETE' });
      await owner('catalog/products/' + product.id, { status: 404 });
      assert.equal((await owner('catalog/products')).items.some(p => p.id === product.id || p.id === excluded.id), false);
      assert.deepEqual(await call(path), published);
      assert.equal((await call(`${path}/products/${product.id}`)).id, product.id);
      assert.deepEqual((await request(`${path}/media/${image.id}`, { binary: true })).value, PHOTO);
    });
    await t.test('explicit unbind revokes old WeChat session while preserving account content', async () => {
      const before = await admin(contentPath);
      assert.equal((await admin(`/api/admin/merchants/${h.id}/unbind`, { method: 'POST', body: { appId: APP } })).unbound, true);
      await call('/api/auth/session', { token: h.session.token, status: 401 });
      await owner('company/home', { status: 401 });
      await owner('company/home/business', { method: 'PUT', body: { expectedDataVersion: before.dataVersion, module: { enabled: true, items: [] } }, status: 401 });
      assert.deepEqual(await admin(contentPath), before);
    });
    if (kind === 'pglite') assert.ok(h.harness.requests.some(r => r.path.startsWith('/v1/rdb/rest/rpc/card_ui2_')), 'production RPC factory actually exercised');
  });
}
