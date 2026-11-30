import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';

const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');
const MP4_HEADER_SAMPLE = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d646174', 'hex');

test('M3 media, company profile, paginated catalog and questionnaires persist with tenant isolation', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-content-'));
  const filename = join(directory, 'merchants.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  let service;
  t.after(async () => {
    try {
      await service?.close();
    } finally {
      for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(filename + suffix, { force: true });
      await rmdir(directory);
    }
  });

  const legacy = new DatabaseSync(filename);
  try {
    legacy.exec(`
      CREATE TABLE merchants (id TEXT PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE company_profiles (
        merchant_id TEXT PRIMARY KEY REFERENCES merchants(id), name TEXT NOT NULL, description TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO merchants (id, name) VALUES ('legacy-merchant', '账号甲');
      INSERT INTO company_profiles (merchant_id, name, description) VALUES ('legacy-merchant', '已保存资料', '旧版简介');
    `);
  } finally {
    legacy.close();
  }
  const start = () => startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development', adminToken, filename, port: 0 });
  service = await start();

  async function request(path, { method = 'GET', token, body, status = 200 } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetchAsFixtureAdmin(service.url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    assert.equal(response.status, status, `${method} ${path}`);
    if (response.headers.get('content-type').includes('application/json')) return response.json();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { mime: response.headers.get('content-type'), bytes: Buffer.from(await response.arrayBuffer()) };
  }

  const admin = (path, body, status = 201, method = 'POST') => request(path, { method, token: adminToken, body, status });
  const authenticate = async (merchantId, openId) => {
    const { token } = await admin('/api/dev/sessions', { openId });
    const { code } = await admin(`/api/admin/merchants/${merchantId}/invites`);
    await request('/api/dev/invite/redemptions', { method: 'POST', token, body: { code } });
    return token;
  };
  const merchantId = 'legacy-merchant';
  const other = await admin('/api/admin/merchants', { name: '账号乙' });
  const base = `/api/merchants/${merchantId}`;
  const otherBase = `/api/merchants/${other.id}`;
  let token = await authenticate(merchantId, 'local-content-a');
  const otherToken = await authenticate(other.id, 'local-content-b');
  const merchantRequest = (path, options) => request(base + path, { token, ...options });
  const create = (path, body) => merchantRequest(path, { method: 'POST', body, status: 201 });
  const update = (path, body) => merchantRequest(path, { method: 'PUT', body });

  const previous = await merchantRequest('/company/profile');
  assert.equal(previous.name, '已保存资料');
  assert.equal(previous.description, '旧版简介');
  assert.deepEqual(previous.intro.mediaIds, []);
  assert.equal(previous.englishName, '');
  const photo = await create('/media', { kind: 'image', data: PHOTO.toString('base64') });
  const video = await create('/media', { kind: 'video', data: MP4_HEADER_SAMPLE.toString('base64'), contentType: 'video/mp4' });
  assert.equal(photo.contentType, 'image/png');
  assert.deepEqual(await merchantRequest(`/media/${photo.id}`), { mime: 'image/png', bytes: PHOTO });
  assert.deepEqual(await merchantRequest(`/media/${video.id}`), { mime: 'video/mp4', bytes: MP4_HEADER_SAMPLE });
  await request(`${base}/media/${photo.id}`, { status: 401 });
  await request(`${base}/media/${photo.id}`, { token: otherToken, status: 403 });
  await request(`${otherBase}/media/${photo.id}`, { token: otherToken, status: 404 });
  await merchantRequest('/media', { method: 'POST', body: { kind: 'image', data: 'bad base64' }, status: 400 });
  await merchantRequest('/media', {
    method: 'POST', body: { kind: 'image', data: Buffer.from('<svg/>').toString('base64') }, status: 415,
  });
  await merchantRequest('/media', {
    method: 'POST', body: { kind: 'image', data: PHOTO.toString('base64'), contentType: 'image/jpeg' }, status: 415,
  });
  const foreignPhoto = await request(otherBase + '/media', {
    method: 'POST', token: otherToken, body: { kind: 'image', data: PHOTO.toString('base64') }, status: 201,
  });

  const module = (title) => ({ enabled: true, items: [{ title, description: '测试说明', mediaIds: [photo.id] }] });
  const newProfile = {
    ...previous,
    name: '更新的名称',
    englishName: 'Updated Brand',
    slogan: '整理与分享资料',
    intro: { enabled: true, mediaIds: [video.id, photo.id] },
    services: module('资料分享'),
    series: module('春装系列'),
    cases: module('项目展示'),
    qualifications: module('资料样例'),
  };
  await merchantRequest('/company/profile', {
    method: 'PUT', body: { ...newProfile, intro: { enabled: true, mediaIds: [foreignPhoto.id] } }, status: 400,
  });
  assert.equal((await merchantRequest('/company')).name, previous.name);
  const saved = await update('/company/profile', newProfile);
  assert.deepEqual(saved.intro.mediaIds, [photo.id, video.id]);
  assert.equal(saved.series.items[0].title, '春装系列');
  assert.ok(saved.series.items[0].id);
  assert.deepEqual(await merchantRequest('/company'), { merchantId, name: saved.name, description: saved.description });
  assert.deepEqual(await merchantRequest('/company/profile'), saved);
  assert.equal(saved.assets.length, 2);
  const { card } = await admin('/api/dev/cards', { merchantId });
  assert.deepEqual(await request(`/api/dev/cards/${card}`), { name: saved.name, description: saved.description });

  const contact = { name: '测试联系人', phone: '+86 755-23232323', address: '测试地址', qrMediaId: photo.id };
  assert.deepEqual(await merchantRequest('/company/contact'), { name: '', phone: '', address: '', qrMediaId: '', assets: [] });
  await merchantRequest('/company/contact', { method: 'PUT', body: { ...contact, phone: '' }, status: 400 });
  await merchantRequest('/company/contact', { method: 'PUT', body: { ...contact, qrMediaId: video.id }, status: 400 });
  const savedContact = await update('/company/contact', contact);
  assert.deepEqual(await merchantRequest('/company/contact'), savedContact);
  assert.deepEqual(savedContact.assets, [photo]);
  await request(otherBase + '/company/contact', { token, status: 403 });
  const questionnaire = await merchantRequest('/company/questionnaire');
  assert.equal(questionnaire.questions.length, 4);
  questionnaire.questions[0].options.push('电商选择内容');
  questionnaire.questions[3].required = true;
  const invalidQuestions = [{ ...questionnaire.questions[0], options: [] }];
  await merchantRequest('/company/questionnaire', { method: 'PUT', body: { questions: invalidQuestions }, status: 400 });
  const savedQuestions = await update('/company/questionnaire', questionnaire);
  assert.equal(savedQuestions.questions[3].required, false);
  assert.ok(savedQuestions.questions[0].options.includes('电商选择内容'));

  const category = await create('/catalog/categories', { name: '外套' });
  const tag = await create('/catalog/tags', { name: '新品精选' });
  const renamed = await update(`/catalog/categories/${category.id}`, { name: '女士外套' });
  assert.equal(renamed.name, '女士外套');
  assert.deepEqual(await merchantRequest('/catalog/categories'), { items: [renamed] });
  await merchantRequest('/catalog/tags', { method: 'POST', body: { name: tag.name }, status: 409 });
  await request(otherBase + `/catalog/tags/${tag.id}`, { method: 'PUT', token: otherToken, body: { name: '隔离' }, status: 404 });
  const productInput = { name: '测试内容', categoryId: category.id, tagIds: [tag.id], mediaIds: [photo.id] };
  await merchantRequest('/catalog/products', { method: 'POST', body: { ...productInput, mediaIds: [] }, status: 400 });
  await merchantRequest('/catalog/products', { method: 'POST', body: { ...productInput, mediaIds: [foreignPhoto.id] }, status: 400 });
  let first;
  for (let index = 0; index < 65; index++) {
    const result = await create('/catalog/products', { ...productInput, sku: `M3-${index}` });
    first ??= result;
  }
  const pageOne = await merchantRequest('/catalog/products?limit=30');
  const pageTwo = await merchantRequest('/catalog/products?page=2&limit=30');
  const pageThree = await merchantRequest('/catalog/products?page=3&limit=30');
  assert.deepEqual([pageOne.items.length, pageTwo.items.length, pageThree.items.length], [30, 30, 5]);
  assert.equal(pageOne.total, 65);
  assert.equal(new Set([...pageOne.items, ...pageTwo.items, ...pageThree.items].map((product) => product.id)).size, 65);
  assert.equal((await merchantRequest(`/catalog/products?categoryId=${category.id}&tagId=${tag.id}&q=新品精选`)).total, 65);
  assert.equal((await merchantRequest('/catalog/products?q=m3-64')).total, 1);
  await request(otherBase + `/catalog/products/${first.id}`, { token: otherToken, status: 404 });
  await merchantRequest(`/catalog/categories/${category.id}`, { method: 'DELETE', status: 409 });
  const product = await update(`/catalog/products/${first.id}`, { ...first, name: '第二次修改', description: '更新内容信息' });
  assert.equal(product.name, '第二次修改');
  await merchantRequest(`/catalog/tags/${tag.id}`, { method: 'DELETE' });
  assert.deepEqual((await merchantRequest(`/catalog/products/${first.id}`)).tagIds, []);
  await merchantRequest(`/catalog/products/${first.id}/status`, { method: 'PATCH', body: { archived: true } });
  assert.equal((await merchantRequest('/catalog/products')).total, 64);
  assert.deepEqual((await merchantRequest('/catalog/products?archived=1')).items.map((item) => item.id), [first.id]);

  await service.close();
  service = undefined;
  service = await start();
  token = (await admin('/api/dev/sessions', { openId: 'local-content-a' })).token;
  assert.deepEqual(await merchantRequest('/company/profile'), saved);
  assert.deepEqual(await merchantRequest('/company/contact'), savedContact);
  assert.deepEqual(await merchantRequest('/company/questionnaire'), savedQuestions);
  assert.deepEqual(await merchantRequest(`/media/${photo.id}`), { mime: 'image/png', bytes: PHOTO });
  assert.equal((await merchantRequest('/catalog/products')).total, 64);
  assert.equal((await merchantRequest('/catalog/products?archived=1')).total, 1);
  assert.equal((await merchantRequest(`/catalog/products/${first.id}`)).description, '更新内容信息');
});
