import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';
import { installWx } from './scene-harness.mjs';

export async function sceneFixture(t, { wecomEncryptionKey, wecomFetch } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'mini-scenes-'));
  const filename = join(directory, 'test.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  let time = Date.now();
  const service = await startLocalMerchantServer({ ...adminTestOptions(adminToken), filename, port: 0, adminToken, authMode: 'development', now: () => time, wecomEncryptionKey, wecomFetch });
  const inspector = new DatabaseSync(filename);
  t.after(async () => {
    inspector.close();
    await service.close();
    for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  async function http(path, { method = 'GET', token, body, status = 200 } = {}) {
    const response = await fetchAsFixtureAdmin(service.url + path, { method,
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const result = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(result.error || {})}`);
    return result;
  }
  const admin = (path, options = {}) => http(path, { token: adminToken, ...options });
  const patch = (id, body) => admin(`/api/admin/merchants/${id}/config`, { method: 'PATCH', body });
  async function create(sceneType, name = '隔离合成资料') {
    const merchant = await admin('/api/admin/merchants', { method: 'POST', status: 201, body: { name, ...(sceneType ? { sceneType } : {}) } });
    const { code } = await admin(`/api/admin/merchants/${merchant.id}/invites`, { method: 'POST', status: 201 });
    const session = await admin('/api/dev/sessions', { method: 'POST', status: 201, body: { openId: 'fixture_' + merchant.id } });
    await http('/api/dev/invite/redemptions', { method: 'POST', token: session.token, body: { code } });
    const request = (path, options = {}) => http(`/api/merchants/${merchant.id}` + path, { token: session.token, ...options });
    return { merchant, session: { ...session, merchant }, request };
  }
  async function seed(owner) {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=';
    const image = await owner.request('/media', { method: 'POST', status: 201, body: { kind: 'image', data: png } });
    const company = await owner.request('/company/profile', { method: 'PUT', body: {
      name: owner.merchant.name, englishName: 'SAMPLE', slogan: '合成标语', description: '发布版简介',
      intro: { enabled: true, title: '', mediaIds: [] },
      services: { enabled: true, title: '发布版模块', items: [{ id: 'service-item', title: '合成内容', description: '内容说明', mediaIds: [] }] },
      series: { enabled: true, items: [{ id: 'series-item', title: '合成作品', description: '作品说明', mediaIds: [] }] },
      cases: { enabled: true, items: [] }, qualifications: { enabled: true, items: [] },
    } });
    await owner.request('/company/contact', { method: 'PUT', body: { name: '发布版联系人', phone: '13800000000', address: '发布版地址' } });
    const category = await owner.request('/catalog/categories', { method: 'POST', status: 201, body: { name: '合成分类' } });
    const product = await owner.request('/catalog/products', { method: 'POST', status: 201, body: {
      name: '发布版作品', sku: 'ORIGINAL-01', description: '合成作品说明', categoryId: category.id, tagIds: [], mediaIds: [image.id],
    } });
    const template = await owner.request('/cards/templates', { method: 'POST', status: 201, body: {
      name: '合成名片', sections: { intro: { selected: true }, services: { itemIds: ['service-item'], limit: null }, series: { itemIds: ['series-item'], limit: null } },
      categories: [{ categoryId: category.id, productIds: [product.id], limit: null }],
    } });
    const published = await owner.request(`/cards/templates/${template.id}/publish`, { method: 'POST' });
    return { company, category, product, template, published };
  }
  function bridge() {
    return installWx(t, async call => {
      const response = await fetch(service.url + call.path, { method: call.method,
        headers: { ...(call.token ? { Authorization: 'Bearer ' + call.token } : {}), 'Content-Type': 'application/json' },
        body: call.data === undefined ? undefined : JSON.stringify(call.data) });
      return { status: response.status, body: await response.json() };
    });
  }
  return { inspector, http, admin, patch, create, seed, bridge, advance: delta => { time += delta; }, now: () => time };
}
