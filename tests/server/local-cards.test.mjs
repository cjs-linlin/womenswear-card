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

test('M4 publishes scoped immutable snapshots and atomically syncs only active cards for the chosen template', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-shares-'));
  const filename = join(directory, 'merchants.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  let time = Date.now();
  const start = () => startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development', adminToken, filename, port: 0, now: () => ++time });
  let service = await start();
  const inspector = new DatabaseSync(filename);
  t.after(async () => {
    try {
      inspector.close();
      await service?.close();
    } finally {
      for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(filename + suffix, { force: true });
      await rmdir(directory);
    }
  });

  async function json(path, { method = 'GET', token, body, status = 200 } = {}) {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetchAsFixtureAdmin(service.url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const value = response.headers.get('content-type').includes('application/json')
      ? await response.json()
      : Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, status, method + ' ' + path + ' ' + (value.error?.message ?? ''));
    return value;
  }

  const admin = (path, body, method = 'POST', status = 201) => json(path, { method, token: adminToken, body, status });
  async function merchant(name, openId) {
    const { id } = await admin('/api/admin/merchants', { name });
    const { code } = await admin('/api/admin/merchants/' + id + '/invites');
    const { token } = await admin('/api/dev/sessions', { openId });
    await json('/api/dev/invite/redemptions', { token, method: 'POST', body: { code } });
    const base = '/api/merchants/' + id;
    return {
      id, token, base,
      get: (path, status) => json(base + path, { token, status }),
      post: (path, body, status = 201) => json(base + path, { token, method: 'POST', body, status }),
      put: (path, body, status = 200) => json(base + path, { token, method: 'PUT', body, status }),
    };
  }
  const first = await merchant('访客可见的资料名', 'm4-first');
  const foreign = await merchant('另一家资料', 'm4-foreign');
  const upload = (merchant) => merchant.post('/media', { kind: 'image', data: PHOTO.toString('base64') });
  const oldIntro = await upload(first);
  const newIntro = await upload(first);
  const casePhoto = await upload(first);
  const excludedPhoto = await upload(first);
  const secondServicePhoto = await upload(first);
  const privateQr = await upload(first);
  const foreignPhoto = await upload(foreign);
  const foreignProduct = await foreign.post('/catalog/products', { name: '隔离款', mediaIds: [foreignPhoto.id] });

  const profile = await first.put('/company/profile', {
    name: '访客可见的资料名', englishName: 'Example Co', slogan: '合作',
    description: '简介旧版', intro: { enabled: true, mediaIds: [oldIntro.id] },
    services: { enabled: true, items: [{ title: '不选服务', mediaIds: [excludedPhoto.id, secondServicePhoto.id] }] },
    series: { enabled: true, items: [{ title: '第一系列', mediaIds: [casePhoto.id] }] },
    cases: { enabled: true, items: [{ title: '第一案例', mediaIds: [casePhoto.id] }, { title: '仅其他模板可见的案例', mediaIds: [excludedPhoto.id] }] },
    qualifications: { enabled: true, items: [{ title: '未上传资料图' }] },
  });
  await first.put('/company/contact', { phone: '13812345678', name: '私有联系人', address: '完整私密地址', qrMediaId: privateQr.id });

  const category = await first.post('/catalog/categories', { name: '裙装' });
  const tag = await first.post('/catalog/tags', { name: '精选' });
  const products = [];
  for (let i = 1; i <= 12; i++) {
    products.push(await first.post('/catalog/products', {
      name: '裙装 ' + i, sku: 'SK-' + String(i).padStart(2, '0'), categoryId: category.id, tagIds: [tag.id],
      mediaIds: [i === 1 ? excludedPhoto.id : casePhoto.id],
    }));
  }
  const hiddenProduct = await first.post('/catalog/products', { name: '未勾选裙装', categoryId: category.id, mediaIds: [excludedPhoto.id] });
  const blankProduct = await first.post('/catalog/products', { name: '未分类内容', mediaIds: [excludedPhoto.id] });

  assert.deepEqual((await first.get('/cards/options/categories')).items, [
    { id: category.id, name: category.name, total: 13 }, { id: '', name: '未分类', total: 1 },
  ]);
  assert.deepEqual((await first.get('/cards/options/product-ids?categoryId=')).ids, [blankProduct.id]);
  assert.equal((await first.get('/cards/options/products?categoryId=' + category.id + '&limit=5&page=2')).total, 13);
  const selectedOnly = await first.post(
    '/cards/options/products?categoryId=' + category.id + '&q=SK-12',
    { productIds: [products[0].id, products.at(-1).id, foreignProduct.id] }, 200,
  );
  assert.deepEqual(selectedOnly.items.map(({ id }) => id), [products.at(-1).id]);
  const matchingIds = await first.get('/cards/options/product-ids?categoryId=' + category.id + '&q=SK-');
  assert.deepEqual(matchingIds.ids, products.map(({ id }) => id).reverse());

  const selection = {
    name: '内部访客分组',
    sections: {
      intro: { selected: true },
      services: { itemIds: [], limit: null },
      series: { itemIds: [profile.series.items[0].id], limit: null },
      cases: { itemIds: profile.cases.items.map(({ id }) => id).reverse(), limit: 1 },
      qualifications: { itemIds: [profile.qualifications.items[0].id], limit: null },
    },
    categories: [{ categoryId: category.id, productIds: [...products.map(({ id }) => id), foreignProduct.id], limit: 5 }],
  };
  await first.post('/cards/templates', { ...selection, categories: [{ ...selection.categories[0], limit: 0 }] }, 400);
  await first.post('/cards/preview', { ...selection, sections: { services: null } }, 400);
  const template = await first.post('/cards/templates', selection);
  const templatePath = '/cards/templates/' + template.id;
  assert.equal(template.productCount, 5);
  assert.equal(template.moduleCount, 5);
  assert.equal(template.categories[0].productIds.length, 12);
  assert.equal(template.sentCount, 0);
  assert.deepEqual(await first.post(templatePath + '/sync', undefined, 200), { updated: 0, revision: null });
  assert.equal((await first.get('/cards/templates')).items[0].coverMediaId, casePhoto.id);
  assert.deepEqual(await first.get(templatePath), template);
  await json(first.base + templatePath, { status: 401 });
  await json(first.base + templatePath, { token: foreign.token, status: 403 });
  await foreign.get(templatePath, 404);

  const preview = await first.post('/cards/preview', selection, 200);
  assert.equal(preview.company.description, '简介旧版');
  assert.deepEqual(preview.products.map(({ id }) => id), products.slice(-5).map(({ id }) => id).reverse());
  assert.deepEqual(preview.company.cases.items.map(({ id }) => id), [profile.cases.items[0].id]);
  assert.equal(preview.company.services.enabled, false);
  assert.equal(preview.company.qualifications.enabled, false);
  assert.deepEqual(preview.contact, { maskedPhone: '138****5678', locked: true });
  assert.ok(!JSON.stringify(preview).includes('完整私密地址'));
  const publish = (path) => first.post(path + '/publish', undefined, 200);
  const publicPath = (published) => '/api/cards/' + published.card;
  const old = await publish(templatePath);
  assert.match(old.card, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(old.title, '访客可见的资料名');
  assert.equal(old.path, '/pages/card/index?card=' + old.card);
  assert.deepEqual(await publish(templatePath), old);
  const publicOld = publicPath(old);
  assert.deepEqual(await json(publicOld), { card: old.card, revision: old.revision, ...preview });
  assert.equal((await first.get(templatePath)).sentCount, 1);
  const detailFormat = '?v=' + old.revision;
  assert.deepEqual(await json(publicOld + '/products/' + products[11].id + detailFormat), preview.products[0]);
  assert.deepEqual(await json(publicOld + '/modules/cases/' + profile.cases.items[0].id + detailFormat), preview.company.cases.items[0]);
  assert.deepEqual(await json(publicOld + '/media/' + oldIntro.id + detailFormat), PHOTO);
  await json(publicOld + '/products/' + products[0].id, { status: 404 });
  await json(publicOld + '/products/' + hiddenProduct.id, { status: 404 });
  await json(publicOld + '/products/' + foreignProduct.id, { status: 404 });
  await json(publicOld + '/modules/cases/' + profile.cases.items[1].id, { status: 404 });
  for (const id of [excludedPhoto.id, secondServicePhoto.id, foreignPhoto.id, privateQr.id, newIntro.id]) {
    await json(publicOld + '/media/' + id, { status: 404 });
  }
  await json('/api/cards/' + randomBytes(32).toString('base64url'), { status: 404 });

  const another = await first.post('/cards/templates', {
    name: '另一个模板',
    sections: { services: { itemIds: [profile.services.items[0].id] }, cases: { itemIds: [profile.cases.items[1].id] } },
    categories: [{ categoryId: category.id, productIds: [hiddenProduct.id] }],
  });
  const anotherCard = await publish('/cards/templates/' + another.id);
  const anotherPath = publicPath(anotherCard);
  const anotherBefore = await json(anotherPath);
  assert.equal(anotherBefore.products[0].id, hiddenProduct.id);
  assert.deepEqual(await json(anotherPath + '/media/' + excludedPhoto.id), PHOTO);
  const serviceDetail = await json(anotherPath + '/modules/services/' + profile.services.items[0].id);
  assert.deepEqual(serviceDetail.mediaIds, [excludedPhoto.id, secondServicePhoto.id]);
  assert.deepEqual(await json(anotherPath + '/media/' + secondServicePhoto.id), PHOTO);
  await json(anotherPath + '/media/' + oldIntro.id, { status: 404 });

  const newestSelection = {
    ...selection,
    name: '保存后的内部名称',
    categories: [{ categoryId: category.id, productIds: [products[11].id, products[0].id], limit: 1 }],
  };
  const newProfile = {
    ...profile, name: '更新资料名', description: '简介新版',
    intro: { enabled: true, mediaIds: [newIntro.id] },
  };
  await first.put('/company/profile', newProfile);
  const editedProduct = { ...products[11], name: '新版款名', mediaIds: [newIntro.id] };
  await first.put('/catalog/products/' + editedProduct.id, editedProduct);
  await first.put(templatePath, newestSelection);
  const selectionBeforeRefresh = inspector.prepare('SELECT selection FROM card_templates WHERE id = ?').get(template.id).selection;
  const refreshed = await first.post(templatePath + '/refresh', undefined, 200);
  assert.equal(refreshed.id, template.id);
  assert.deepEqual(refreshed.sections, (await first.get(templatePath)).sections);
  assert.deepEqual(refreshed.categories, newestSelection.categories);
  assert.equal(inspector.prepare('SELECT selection FROM card_templates WHERE id = ?').get(template.id).selection, selectionBeforeRefresh);
  assert.equal((await first.get('/cards/templates')).items.length, 2);
  await json(first.base + templatePath + '/refresh', { token: foreign.token, method: 'POST', status: 403 });
  await foreign.post(templatePath + '/refresh', undefined, 404);
  assert.deepEqual(await json(publicOld), { card: old.card, revision: old.revision, ...preview });
  const fresh = await publish(templatePath);
  assert.notEqual(fresh.card, old.card);
  assert.notEqual(fresh.revision, old.revision);
  const freshPath = publicPath(fresh);
  const freshBefore = await json(freshPath);
  assert.equal(freshBefore.company.name, newProfile.name);
  assert.equal(freshBefore.products[0].name, editedProduct.name);
  await json(freshPath + '/media/' + oldIntro.id, { status: 404 });
  assert.deepEqual(await json(freshPath + '/media/' + newIntro.id), PHOTO);
  await json(publicOld + '/media/' + newIntro.id, { status: 404 });

  await first.put('/company/profile', { ...newProfile, description: '即将停用的发布版' });
  const inactive = await publish(templatePath);
  inspector.prepare('UPDATE shared_cards SET active = 0 WHERE card = ?').run(inactive.card);
  await json(publicPath(inactive), { status: 404 });
  await json(publicPath(inactive) + '/media/' + newIntro.id, { status: 404 });

  await json(first.base + '/catalog/products/' + editedProduct.id + '/status', {
    token: first.token, method: 'PATCH', body: { archived: true },
  });
  await first.put('/company/profile', { ...newProfile, description: '最后同步版' });
  const currentTemplate = await first.get(templatePath);
  assert.deepEqual(currentTemplate.categories[0].productIds, [products[0].id]);
  assert.equal(currentTemplate.sentCount, 2);
  const revisionCount = inspector.prepare('SELECT COUNT(*) AS n FROM card_publications').get().n;
  inspector.exec("CREATE TRIGGER simulate_sync_error BEFORE UPDATE OF revision_id ON shared_cards "
    + "WHEN OLD.card = '" + fresh.card + "' BEGIN SELECT RAISE(ABORT, 'synthetic rollback'); END");
  await first.post(templatePath + '/sync', undefined, 500);
  assert.equal(inspector.prepare('SELECT COUNT(*) AS n FROM card_publications').get().n, revisionCount);
  assert.equal((await json(publicOld)).revision, old.revision);
  assert.deepEqual(await json(freshPath), freshBefore);
  assert.deepEqual(await json(anotherPath), anotherBefore);
  inspector.exec('DROP TRIGGER simulate_sync_error');

  const synchronized = await first.post(templatePath + '/sync', undefined, 200);
  assert.equal(synchronized.updated, 2);
  for (const published of [old, fresh]) {
    const path = publicPath(published);
    const reopened = await json(path);
    assert.equal(reopened.card, published.card);
    assert.equal(reopened.revision, synchronized.revision);
    assert.equal(reopened.company.description, '最后同步版');
    assert.deepEqual(reopened.products.map(({ id }) => id), [products[0].id]);
    await json(path + '/products/' + editedProduct.id, { status: 404 });
    await json(path + '/media/' + oldIntro.id, { status: 404 });
    await json(path + '/media/' + newIntro.id + '?v=' + published.revision, { status: 404 });
    assert.deepEqual(await json(path + '/media/' + newIntro.id + '?v=' + synchronized.revision), PHOTO);
  }
  assert.deepEqual(await first.post(templatePath + '/sync', undefined, 200), { updated: 0, revision: synchronized.revision });
  assert.deepEqual(await json(anotherPath), anotherBefore);
  assert.equal(inspector.prepare('SELECT revision_id FROM shared_cards WHERE card = ?').get(inactive.card).revision_id, inactive.revision);
  await json(publicPath(inactive), { status: 404 });

  await admin('/api/admin/merchants/' + first.id, { enabled: false }, 'PATCH', 200);
  await first.post(templatePath + '/publish', undefined, 403);
  assert.equal((await json(publicOld)).revision, synchronized.revision);
  await service.close();
  service = null;
  service = await start();
  assert.equal((await json(publicOld)).revision, synchronized.revision);
  assert.deepEqual(await json(anotherPath), anotherBefore);
});
