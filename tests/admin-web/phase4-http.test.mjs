import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fixture } from '../support/ui3-http-fixture.mjs';
import { AdminContentSession } from '../../src/admin-web/admin-api.js';

for (const kind of ['sqlite', 'pglite']) test(`P4 ${kind} admin resources, scoped media/tag/catalog, private notes, cursor audit and preview contracts`, async t => {
  const h = await fixture(t, kind);
  const request = async (path, { method = 'GET', body } = {}) => {
    const response = await fetch(h.origin + path, { method, headers: { Cookie: h.cookie, Origin: kind === 'sqlite' ? h.origin : h.harness.environment.ADMIN_PUBLIC_ORIGIN, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const value = await response.json(); if (!response.ok) throw Object.assign(new Error(value.error?.message), { status: response.status }); return value;
  };
  const session = new AdminContentSession(h.id, request); const initial = await session.load();
  assert.equal(initial.mediaUsage.limitBytes, 500 * 1048576);
  const config = structuredClone(initial.uiConfig.config); config.homeModules.business.subtitleEn = 'OPERATIONS'; config.navBrandTitle = '阶段4顶部抬头'; config.catalogPublicGroups = [{ id: 'phase4_group', name: '精选', enabled: true, order: 0 }];
  await session.write('uiConfig', config);
  await session.write('internalNote', { text: 'PHASE4_PRIVATE_NOTE_NEVER_PUBLIC' });
  await session.write('home.module', { moduleId: 'hero', module: { enabled: true, name: '阶段4合成品牌', englishName: 'LOCAL', slogan: '隔离验收', description: '', mediaIds: [] } });
  const home = await h.owner('company/home'); assert.equal(home.home.modules.hero.name, '阶段4合成品牌'); assert.ok(!JSON.stringify(home).includes('PHASE4_PRIVATE_NOTE'));
  const ownerConfig = await h.owner('company/ui-config'); assert.equal(ownerConfig.config.homeModules.business.subtitleEn, 'OPERATIONS'); assert.equal(ownerConfig.config.navBrandTitle, '阶段4顶部抬头'); assert.ok(!JSON.stringify(ownerConfig).includes('PHASE4_PRIVATE_NOTE'));
  const tag = await request(session.path('/catalog/tags'), { method: 'POST', body: { name: '阶段4标签' } });
  assert.ok((await request(session.path('/catalog/tags'))).items.some(item => item.id === tag.id));
  const source = await readFile(new URL('../fixtures/v2/jpeg-72x72.jpg', import.meta.url));
  const media = await h.admin(session.path('/media'), { method: 'POST', body: { kind: 'image', contentType: 'image/jpeg', data: source.toString('base64') }, status: 201 });
  const read = await h.request(session.mediaUrl(media.id), { cookie: h.cookie, binary: true }); assert.deepEqual(read.value, source);
  await h.request(session.mediaUrl(media.id), { status: 401 });
  await session.load();
  let lose = true; const receipts = [];
  const unstable = new AdminContentSession(h.id, async (path, options) => { const value = await request(path, options); if (options?.body?.resource === 'product') { receipts.push(value); if (lose) { lose = false; throw Object.assign(new Error('lost response'), { status: 0 }); } } return value; });
  await unstable.load(); const product = { product: { schemaVersion: 2, name: '阶段4款式', sku: 'P4-001', description: '', tagIds: [tag.id], mediaIds: [media.id] } };
  await assert.rejects(unstable.write('product', product), /lost response/); const saved = await unstable.write('product', product); assert.equal(saved.id, receipts[0].id); assert.equal(receipts.length, 2);
  const catalog = await request(session.path('/catalog/products')); assert.equal(catalog.items.filter(row => row.name === '阶段4款式').length, 1);
  assert.equal((await h.owner('catalog/products')).items.find(row => row.id === saved.id).name, '阶段4款式');
  const first = await request('/api/admin/audit?limit=2'); assert.equal(first.items.length, 2); assert.ok(first.nextCursor);
  const second = await request('/api/admin/audit?limit=2&before=' + first.nextCursor); assert.ok(second.items.every(row => !first.items.some(other => other.id === row.id)));
  const merchants = await h.admin('/api/admin/merchants'); assert.ok(merchants.find(row => row.id === h.id).mediaUsage.usedBytes > 0);
  await h.admin(`/api/admin/merchants/${h.id}`, { method: 'PATCH', body: { enabled: false } });
  assert.equal((await h.admin('/api/admin/merchants')).find(row => row.id === h.id).enabled, false);
  assert.equal((await session.loadSettings()).internalNote, 'PHASE4_PRIVATE_NOTE_NEVER_PUBLIC');
  const blockedOwner = await fetch(`${h.origin}/api/merchants/${h.id}/company/home`, { headers: { Authorization: 'Bearer ' + h.session.token } }); assert.ok([401,403].includes(blockedOwner.status)); await blockedOwner.arrayBuffer();
  await h.admin(`/api/admin/merchants/${h.id}`, { method: 'PATCH', body: { enabled: true } });
  await session.load(); const template = { schemaVersion: 2, name: '只读预览', sections: {}, publicGroupSelections: [], displayLimit: null };
  const preview = await request(session.path('/previews'), { method: 'POST', body: { expectedDataVersion: session.data.dataVersion, template } });
  const publicPreview = await h.call(preview.url); assert.ok(!JSON.stringify(publicPreview).includes('PHASE4_PRIVATE_NOTE'));
  await request(session.path('/previews/' + preview.id), { method: 'DELETE' }); await h.call(preview.url, { status: 404 });
  const beforeConfigAudit = await request('/api/admin/audit?limit=1');
  await h.admin(`/api/admin/merchants/${h.id}/config`, { method: 'PATCH', body: { uiConfig: { tabs: { company: '配置审计验证' } } } });
  assert.equal((await session.loadSettings()).uiConfig.config.navBrandTitle, '阶段4顶部抬头');
  const afterConfigAudit = await request('/api/admin/audit?limit=1'); assert.equal(afterConfigAudit.total, beforeConfigAudit.total + 1); assert.equal(afterConfigAudit.items[0].action, 'content_saved');
  for (const file of ['admin-api.js','account-config.js','content-builder.js','catalog-batch.js','home-preview.js','qr-code.js','readonly-preview.js','content-builder.css','preview.html','ui-kit/ui-kit.css','ui-kit/tokens.css','ui-kit/components.css','ui-kit/loaders.css','ui-kit/assets/fonts/Inter-latin-1.woff2','assets/fonts/cormorant-garamond.ttf']) {
    const response = await fetch(h.origin + '/admin/' + file); assert.equal(response.status, 200, file); const bytes = Buffer.from(await response.arrayBuffer()); const original = await readFile(new URL('../../src/admin-web/' + file, import.meta.url)); assert.equal(createHash('sha256').update(bytes).digest('hex'), createHash('sha256').update(original).digest('hex'), file);
  }
  assert.equal((await fetch(h.origin + '/admin/../../.private/credentials')).status, 404);
});
