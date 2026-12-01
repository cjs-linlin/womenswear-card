import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRuntimeQuery } from '../../src/server/storage/cloudbase-pg/runtime-query.mjs';
import { isRuntimeJson, isRuntimePage, RUNTIME_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/runtime-registry.mjs';
import { createRuntimeHarness, seedRuntimeOwner, runtimeTemplate } from '../support/cloudbase-pg-runtime-harness.mjs';

test('large valid sources, group IDs and selected products cross byte-bounded pages without applying template cap to source', async t => {
  const sizes = [], datasets = new Map();
  const h = await createRuntimeHarness(t, { afterRpc(name, args, result) {
    if (name === 'card_runtime_v1_query') { sizes.push(Buffer.byteLength(JSON.stringify(result))); datasets.set(args.p_args.dataset, (datasets.get(args.p_args.dataset) ?? 0) + 1); }
  } });
  const { ids } = await seedRuntimeOwner(h, { productCount: 2100 });
  await h.db.query('UPDATE card_app.catalog_products SET description=$1 WHERE merchant_id=$2', ['\u0001'.repeat(1000), h.merchantId]);
  const body = runtimeTemplate({ categories: [{ categoryId: 'cat', productIds: ids, limit: 1 }] });
  const detail = await h.run(() => h.store.saveTemplate(h.merchantId, '', body));
  assert.equal(detail.categories[0].productIds.length, 2100); assert.equal(detail.productCount, 1);
  const source = await h.run(() => h.query.ownerInput(h.merchantId, 'get', detail.id));
  assert.equal(source.source.products.length, 2100); assert.equal(source.template.categories[0].productIds.length, 2100);
  const selected = await h.run(() => h.store.listSelectedProducts(h.merchantId, 'cat', ids, null)); assert.equal(selected.length, 2100);
  const productIds = await h.run(() => h.store.listProductIds(h.merchantId, {})); assert.equal(productIds.length, 2100);
  const pickerIds = await h.run(() => h.store.listPickerProductIds(h.merchantId, { categoryId: 'cat' })); assert.equal(pickerIds.ids.length, 2100);
  assert.ok(datasets.get('owner_group_products') >= 4); assert.ok(datasets.get('owner_products') > 4); assert.ok(datasets.get('content_selected_products') > 1);
  assert.ok(sizes.every(size => size <= 1048576)); assert.ok(sizes.some(size => size > 524288));
  assert.ok(h.requests.every(value => !['card_content_v1_product_ids', 'card_content_v1_selected_products', 'card_cards_v1_owner_inputs'].includes(value.name)));
});

test('owner source changes between pages reject the whole operation', async t => {
  let mutate = false;
  const h = await createRuntimeHarness(t, { afterRpc: async (name, args, result) => {
    if (mutate && name === 'card_runtime_v1_query' && args.p_args.dataset === 'owner_products' && !result.done) {
      mutate = false; await h.db.query('UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=$1', [h.merchantId]);
    }
  } });
  const { ids } = await seedRuntimeOwner(h, { productCount: 2100 });
  const detail = await h.run(() => h.store.saveTemplate(h.merchantId, '', runtimeTemplate({ categories: [{ categoryId: 'cat', productIds: ids }] })));
  mutate = true;
  await assert.rejects(h.run(() => h.query.ownerInput(h.merchantId, 'get', detail.id)), error => error.code === 'runtime_page_changed');
});

test('template list visibility rejects a sent-count change even when data/template versions stay unchanged', async t => {
  let mutate = false;
  const h = await createRuntimeHarness(t, { afterRpc: async (name, args) => {
    if (mutate && name === 'card_runtime_v1_query' && args.p_args.dataset === 'owner_products') {
      mutate = false;
      await h.db.query('UPDATE card_app.shared_cards SET active=false WHERE merchant_id=$1', [h.merchantId]);
    }
  } });
  await seedRuntimeOwner(h); const detail = await h.run(() => h.store.saveTemplate(h.merchantId, '', runtimeTemplate()));
  await h.run(() => h.store.publishCard(h.merchantId, detail.id)); mutate = true;
  await assert.rejects(h.run(() => h.store.listTemplates(h.merchantId)), error => error.code === 'runtime_page_changed');
});

test('public assembly returns original DTOs and rejects revocation between pages', async t => {
  let revoke = false, card;
  const h = await createRuntimeHarness(t, { afterRpc: async (name, args) => {
    if (revoke && name === 'card_runtime_v1_query' && args.p_args.dataset === 'public_manifest') {
      revoke = false; await h.db.query('UPDATE card_app.shared_cards SET active=false WHERE card=$1', [card]);
    }
  } });
  await seedRuntimeOwner(h); const detail = await h.run(() => h.store.saveTemplate(h.merchantId, '', runtimeTemplate()));
  const published = await h.run(() => h.store.publishCard(h.merchantId, detail.id)); card = published.card;
  const result = await h.pub(() => h.store.readPublishedCard(card)); assert.equal(result.products.length, 1); assert.equal(result.revision, published.revision);
  assert.deepEqual(result.assets.map(asset => asset.id), ['intro', 'photo']);
  assert.equal((await h.pub(() => h.store.findPublishedProduct(card, 'prod'))).id, 'prod');
  assert.equal((await h.pub(() => h.store.findPublishedSectionItem(card, 'series', 'item'))).id, 'item');
  revoke = true;
  await assert.rejects(h.pub(() => h.store.readPublishedCard(card)), error => error.code === 'card_not_found');
  assert.ok(h.requests.every(value => value.name !== 'card_cards_v1_public_view'));
});

test('terms and counts use pagination and preserve original return shapes', async t => {
  const h = await createRuntimeHarness(t); await seedRuntimeOwner(h);
  await h.db.query(`INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) SELECT $1,'tag','t'||i,'Tag '||lpad(i::text,5,'0') FROM generate_series(1,2100) i`, [h.merchantId]);
  const result = await h.run(() => h.store.listTerms(h.merchantId, 'tags')); assert.equal(result.items.length, 2101);
  assert.deepEqual(await h.run(() => h.store.listCategoryCounts(h.merchantId)), [{ id: 'cat', name: '分类', total: 1 }]);
  assert.deepEqual(await h.run(() => h.store.listPickerCategories(h.merchantId)), { items: [{ id: 'cat', name: '分类', total: 1 }] });
  assert.ok(h.requests.every(value => !['card_content_v1_terms_list', 'card_content_v1_category_counts'].includes(value.name)));
});

test('strict query protocol rejects extra fields, unsupported datasets, malformed cursors and cross-owner reads', async t => {
  const h = await createRuntimeHarness(t); await seedRuntimeOwner(h);
  const selector = { merchantId: h.merchantId, operation: 'terms_list', args: { type: 'tags' } };
  for (const args of [
    { dataset: 'content_terms', selector, version: null, after: null, extra: 1 },
    { dataset: 'unsupported', selector, version: null, after: null },
    { dataset: 'content_terms', selector: { ...selector, extra: 1 }, version: null, after: null },
    { dataset: 'content_terms', selector, version: null, after: ['a', 'b'] },
  ]) await assert.rejects(h.run(() => h.bus.callRuntime('card_runtime_v1_query', args)), error => error.code === 'business_rpc_invalid');
  const first = await h.run(() => h.query.page('content_terms', selector));
  await assert.rejects(h.run(() => h.query.page('content_terms', selector, first.version, ['a'])), error => error.code === 'business_rpc_invalid');
  await assert.rejects(h.pub(() => h.query.content(h.merchantId, 'terms_list', { type: 'tags' })), error => error.status === 401);
  await assert.rejects(h.run(() => h.query.content('other-owner', 'terms_list', { type: 'tags' })), error => error.code === 'merchant_not_found');
});

test('Node rejects accessors, foreign prototypes, unsafe integers, extra row fields and nonprogressing cursors', async () => {
  const accessor = {}; Object.defineProperty(accessor, 'x', { enumerable: true, get() { throw new Error('must never run'); } });
  assert.equal(isRuntimeJson(accessor), false); assert.equal(isRuntimeJson(Object.create({ x: 1 })), false); assert.equal(isRuntimeJson([,]), false); assert.equal(isRuntimeJson({ n: 9007199254740992 }), false);
  const value = { v: 1, dataset: 'content_terms', version: { kind: 'content', merchantId: 'm', dataVersion: 0 }, items: [{ id: 'a', name: 'A' }], after: ['a', 'a'], done: false };
  assert.equal(isRuntimePage(value), true); assert.equal(isRuntimePage({ ...value, items: [{ ...value.items[0], extra: true }] }), false);
  const query = createRuntimeQuery({ bus: { callRuntime: async () => structuredClone(value) } });
  await assert.rejects(query.read('content_terms', { merchantId: 'm', operation: 'terms_list', args: { type: 'tags' } }), error => error.status === 503);
  assert.equal(RUNTIME_RPC_DESCRIPTORS.find(value => value.name === 'card_runtime_v1_query').maxResponseBytes, 8 * 1024 * 1024);
});

test('production paging preserves old large cap values, duplicate selections and unbounded content selector length', async t => {
  const h = await createRuntimeHarness(t); await seedRuntimeOwner(h);
  const template = await h.run(() => h.store.saveTemplate(h.merchantId, '', runtimeTemplate({ sections: { intro: { selected: true }, series: { itemIds: ['item'], limit: Number.MAX_SAFE_INTEGER } },
    categories: [{ categoryId: 'cat', productIds: ['prod'], limit: Number.MAX_SAFE_INTEGER }] })));
  assert.equal(template.categories[0].limit, Number.MAX_SAFE_INTEGER); assert.equal(template.sections.series.limit, Number.MAX_SAFE_INTEGER);
  assert.equal((await h.run(() => h.store.publishCard(h.merchantId, template.id))).title, '展示😀名称');
  const productIds = [...Array.from({ length: 21000 }, (_, i) => `missing_${i}`), 'prod', 'prod'];
  assert.deepEqual((await h.run(() => h.store.listSelectedProducts(h.merchantId, 'cat', productIds, 2147483647))).map(value => value.id), ['prod']);
});
