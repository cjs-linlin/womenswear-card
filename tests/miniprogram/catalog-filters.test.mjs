import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';

const require = createRequire(import.meta.url);
const PHOTO = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=';

test('catalog quick filters, full sheets, management return and archive view share the same server filters', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-filter-'));
  const filename = join(directory, 'merchants.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  const service = await startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development', filename, adminToken, port: 0 });
  let component;
  t.after(async () => {
    if (component) { component.active = false; clearTimeout(component.searchTimer); }
    delete globalThis.wx;
    delete globalThis.Component;
    await service.close();
    for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  async function api(path, body, method = 'POST', token = adminToken) {
    const response = await fetchAsFixtureAdmin(service.url + path, {
      method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.ok(response.ok, method + ' ' + path);
    return response.json();
  }
  const merchant = await api('/api/admin/merchants', { name: 'Filter test' });
  const session = await api('/api/dev/sessions', { openId: 'filter-test' });
  const invite = await api('/api/admin/merchants/' + merchant.id + '/invites', {});
  await api('/api/dev/invite/redemptions', { code: invite.code }, 'POST', session.token);
  const base = '/api/merchants/' + merchant.id + '/catalog';
  const create = (path, body) => api(base + path, body, 'POST', session.token);
  const outer = await create('/categories', { name: '外套' });
  const shirt = await create('/categories', { name: '上衣' });
  const spring = await create('/tags', { name: '春季' });
  const sale = await create('/tags', { name: '热销' });
  const image = await api('/api/merchants/' + merchant.id + '/media', { kind: 'image', data: PHOTO }, 'POST', session.token);
  const add = (name, sku, categoryId, tagIds) => create('/products', { name, sku, categoryId, tagIds, mediaIds: [image.id] });
  const first = await add('春季外套', 'SPRING-01', outer.id, [spring.id]);
  const second = await add('热销外套', 'HOT-02', outer.id, [sale.id]);
  await add('春季上衣', 'SPRING-03', shirt.id, [spring.id]);
  let definition;
  globalThis.Component = value => { definition = value; };
  const apiModule = require('../../src/miniprogram/lib/api.js');
  // Use the real request adapter against this isolated server without changing the project origin.
  globalThis.wx = {
    getDeviceInfo: () => ({ platform: 'devtools' }), hideKeyboard() {},
    request(options) {
      const url = new URL(options.url);
      fetch(service.url + url.pathname + url.search, {
        method: options.method, headers: options.header,
        body: options.data === undefined ? undefined : JSON.stringify(options.data),
      }).then(async response => options.success({ statusCode: response.status, data: await response.json() })).catch(options.fail);
    },
    downloadFile(options) { options.success({ statusCode: 200, tempFilePath: 'test-cover.png' }); },
  };
  assert.ok(apiModule.developmentApi());
  require('../../src/miniprogram/components/merchant-catalog/index.js');
  component = {
    ...definition.methods, active: true, sequence: 0,
    data: { ...structuredClone(definition.data), merchantId: merchant.id, sessionToken: session.token, taxonomiesOnly: false },
    setData(update) {
      for (const [path, value] of Object.entries(update)) {
        const keys = path.replace(/\[(\d+)\]/g, '.$1').split('.');
        let target = this.data;
        for (const key of keys.slice(0, -1)) target = target[key];
        target[keys.at(-1)] = value;
      }
    },
    triggerEvent() {},
  };
  const event = id => ({ currentTarget: { dataset: { id } } });
  await component.refresh();
  assert.equal(component.data.total, 3);
  await component.selectCategory(event(outer.id));
  assert.equal(component.data.total, 2);
  await component.selectTag(event(spring.id));
  assert.deepEqual(component.data.products.map(item => item.id), [first.id]);
  component.inputSearch({ detail: { value: 'SPRING-03' } });
  await component.searchNow();
  assert.equal(component.data.total, 0);
  await component.selectCategory(event(''));
  assert.equal(component.data.tagId, spring.id);
  assert.equal(component.data.query, 'SPRING-03');
  assert.equal(component.data.total, 1);
  await component.clearQuery();
  assert.equal(component.data.total, 2);
  component.showFilter('tags');
  assert.equal(component.data.filterId, spring.id);
  assert.equal(component.data.filterItems.length, 3);
  component.manageFilter();
  assert.equal(component.data.manager, 'tags');
  component.closeManager();
  assert.equal(component.data.filterKind, 'tags');
  await component.applyFilter(event(sale.id));
  assert.equal(component.data.filterKind, '');
  assert.deepEqual(component.data.products.map(item => item.id), [second.id]);
  await api(base + '/products/' + second.id + '/status', { archived: true }, 'PATCH', session.token);
  await component.toggleArchived();
  assert.equal(component.data.archived, true);
  assert.deepEqual(component.data.products.map(item => item.id), [second.id]);
  await component.clearFilters();
  assert.equal(component.data.archived, true);
  assert.equal(component.data.total, 1);
  await api(base + '/products/' + second.id + '/status', { archived: false }, 'PATCH', session.token);
  await component.toggleArchived();
  assert.equal(component.data.total, 3);
});
