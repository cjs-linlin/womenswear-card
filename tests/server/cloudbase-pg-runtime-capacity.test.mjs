import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID, randomBytes } from 'node:crypto';
import { canonicalJson, publicationIdentity, publicationFingerprint, snapshotFromSource } from '../../src/server/storage/domain/cards.mjs';
import { RUNTIME_CATALOG_SQL, validateRuntimeCatalog, RUNTIME_CAPACITY_VERSION, RUNTIME_CAPACITY_FUNCTION_NAMES, RUNTIME_MIGRATION_CONTRACT } from '../../src/server/storage/cloudbase-pg/runtime-schema-contract.mjs';
import { RUNTIME_PAGE_BYTES, RUNTIME_PAGE_ITEMS } from '../../src/server/storage/cloudbase-pg/runtime-registry.mjs';
import { createRuntimeDatabase, createRuntimeHarness, seedRuntimeOwner, runtimeTemplate } from '../support/cloudbase-pg-runtime-harness.mjs';
import { capacitySeedSql, capacityId } from '../cloud/cloudbase-pg-capacity.mjs';

const service = (db, fn) => db.transaction(async tx => { await tx.exec("SET LOCAL ROLE service_role;SET LOCAL request.jwt.claim.role='service_role'"); return fn(tx); });

test('capacity overlay is exact, preserves nine-migration verification, and never accepts a missing marker or mixed body', async t => {
  const legacy = await createRuntimeDatabase(); t.after(() => legacy.close());
  assert.deepEqual(validateRuntimeCatalog((await legacy.query(RUNTIME_CATALOG_SQL)).rows[0].catalog), []);
  const db = await createRuntimeDatabase({ includeCapacity: true }); t.after(() => db.close());
  const raw = (await db.query(RUNTIME_CATALOG_SQL)).rows[0].catalog;
  assert.deepEqual(validateRuntimeCatalog(raw), []);
  assert.equal(raw.businessPublicFunctions.length, 76); assert.equal(raw.functions.length, 106); assert.equal(raw.ledger.length, 10);
  assert.deepEqual(raw.ledger.map(row => row.version), RUNTIME_MIGRATION_CONTRACT.map(row => row.version));
  const overlays = [...raw.functions, ...raw.businessPublicFunctions].filter(row => RUNTIME_CAPACITY_FUNCTION_NAMES.includes(row.name));
  assert.equal(overlays.length, 6); assert.ok(overlays.every(row => canonicalJson(row.config) === canonicalJson(['search_path=pg_catalog, pg_temp', 'plan_cache_mode=force_generic_plan'])));
  for (const mutate of [
    value => { value.ledger = value.ledger.filter(row => row.version !== RUNTIME_CAPACITY_VERSION); },
    value => { value.functions.find(row => row.name === 'cards_v2_snapshot').definition += '\n-- drift'; },
    value => { value.functions.find(row => row.name === 'cards_v2_canonical').config = ['search_path=pg_catalog, pg_temp']; },
    value => { value.functions.find(row => row.name === 'cards_v1_revision').definition += '\n-- old drift'; },
    value => { value.functions.push({ ...value.functions.find(row => row.name === 'cards_v2_snapshot'), arguments: 'p_merchant_id text' }); },
  ]) { const copy = structuredClone(raw); mutate(copy); assert.notDeepEqual(validateRuntimeCatalog(copy), []); }
});

test('capacity native scalar encoding is byte-identical to original Node rules across escapes, integers and six scene modes', async t => {
  const h = await createRuntimeHarness(t, { includeCapacity: true });
  const cases = [null, true, false, 0, -0, 1, -1, 9007199254740991, -9007199254740991, '', '\"\\/\b\t\n\f\r', '中文😀\ue000\u2028\u2029',
    ...Array.from({ length: 31 }, (_, i) => String.fromCharCode(i + 1)), { name: '😀', title: '', options: [null, 'a', true], assets: [{ id: 'a', bytes: 67, hasPoster: false }] }];
  for (const value of cases) {
    const result = await service(h.db, async tx => (await tx.query('SELECT card_app.runtime_v1_canonical_value($1::jsonb) text', [JSON.stringify(value)])).rows[0].text);
    assert.equal(result ?? 'null', canonicalJson(value));
  }
  for (const value of [{ 非ASCII: 1 }, { '1': true }, [1.25], { bytes: 9007199254740992 }]) {
    await assert.rejects(service(h.db, tx => tx.query('SELECT card_app.runtime_v1_canonical_value($1::jsonb)', [JSON.stringify(value)])), error => error.code === 'PT400');
  }
  await seedRuntimeOwner(h); const saved = await h.run(() => h.store.saveTemplate(h.merchantId, '', runtimeTemplate()));
  for (const scene of ['merchant', 'personal']) for (const mode of ['required', 'optional', 'off']) {
    await service(h.db, tx => tx.query('UPDATE card_app.merchants SET scene_type=$2,ui_config=$3::jsonb,data_version=data_version+1 WHERE id=$1', [h.merchantId, scene, JSON.stringify({ contact: { questionnaireMode: mode } })]));
    const input = await h.run(() => h.query.ownerInput(h.merchantId, 'get', saved.id)), { id: ignored, ...template } = input.template;
    const expected = snapshotFromSource(template, input.source), text = publicationIdentity(expected.snapshot, expected.contact, expected.questions, expected.cardName);
    const actual = await service(h.db, async tx => (await tx.query('SELECT value,card_app.cards_v2_canonical(value) text FROM (SELECT card_app.cards_v2_snapshot($1,$2::jsonb) value) q', [h.merchantId, JSON.stringify(template)])).rows[0]);
    assert.deepEqual(actual.value, expected); assert.equal(actual.text, text);
  }
  assert.equal((await h.db.query("SELECT current_setting('plan_cache_mode') mode")).rows[0].mode, 'auto');
});

test('capacity small-row pages use the 16384 candidate bound and preserve all results and exact cursor progress', async t => {
  const h = await createRuntimeHarness(t, { includeCapacity: true }); await seedRuntimeOwner(h);
  await h.db.query(`INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) SELECT $1,'tag','q'||lpad(i::text,5,'0'),'Q'||lpad(i::text,5,'0') FROM generate_series(1,20000) i`, [h.merchantId]);
  const selector = { merchantId: h.merchantId, operation: 'terms_list', args: { type: 'tags' } };
  const first = await h.run(() => h.query.page('content_terms', selector));
  assert.equal(first.items.length, 16384); assert.equal(first.done, false); assert.ok(Buffer.byteLength(JSON.stringify(first)) <= RUNTIME_PAGE_BYTES);
  const second = await h.run(() => h.query.page('content_terms', selector, first.version, first.after));
  assert.equal(second.items.length, 3617); assert.equal(second.done, true);
  assert.equal(new Set([...first.items, ...second.items].map(row => row.id)).size, 20001);
  assert.equal(RUNTIME_PAGE_ITEMS, 16384); assert.equal(RUNTIME_PAGE_BYTES, 4 * 1024 * 1024);
  assert.equal((await h.service(() => h.query.checkReadiness())).migrations.at(-1), RUNTIME_CAPACITY_VERSION);
});

test('capacity medium complete metadata flow matches original canonical and persists through the unchanged revision function', async t => {
  const pageBytes = [];
  const h = await createRuntimeHarness(t, { includeCapacity: true, afterRpc(name, args, result) {
    if (name === 'card_runtime_v1_query') pageBytes.push(Buffer.byteLength(JSON.stringify(result)));
  } });
  h.merchantId = randomUUID(); await seedRuntimeOwner(h, { productCount: 0 });
  const prefix = 'cd1_' + randomBytes(9).toString('hex'), count = 1000, mediaCount = 1520 + 9 * count;
  await h.db.query('UPDATE card_app.merchants SET name=$2 WHERE id=$1', [h.merchantId, prefix]);
  const seed = capacitySeedSql({ prefix, merchantId: h.merchantId }).replace('generate_series(1,181520)', `generate_series(1,${mediaCount})`).replace('generate_series(1,20000)', `generate_series(1,${count})`);
  await service(h.db, tx => tx.exec(seed));
  await h.db.exec('ANALYZE card_app.merchant_media;ANALYZE card_app.catalog_products;ANALYZE card_app.catalog_terms;ANALYZE card_app.merchants;');
  const sections = { intro: { selected: true } };
  for (const key of ['services', 'series', 'cases', 'qualifications']) sections[key] = { itemIds: Array.from({ length: 30 }, (_, i) => capacityId(prefix, key, i + 1)), limit: null };
  const saved = await h.run(() => h.store.saveTemplate(h.merchantId, '', { name: '完整中样', sections, categories: [{ categoryId: capacityId(prefix, 'c', 1), productIds: Array.from({ length: count }, (_, i) => capacityId(prefix, 'p', i + 1)), limit: null }] }));
  assert.equal(saved.productCount, count); assert.equal(saved.categories[0].productIds.length, count);
  const input = await h.run(() => h.query.ownerInput(h.merchantId, 'get', saved.id)), { id: ignored, ...template } = input.template;
  const expected = snapshotFromSource(template, input.source), canonical = publicationIdentity(expected.snapshot, expected.contact, expected.questions, expected.cardName);
  const fingerprint = publicationFingerprint(canonical), e = h.runtime.newEnvelope();
  const prepared = await h.run(() => h.bus.callRuntime('card_cards_v2_prepare', { merchantId: h.merchantId, templateId: saved.id, operation: 'publish', operationId: e.requestId,
    issuedAtMs: e.issuedAtMs, expectedDataVersion: input.dataVersion, expectedTemplateVersion: input.templateVersion, fingerprint, revisionId: h.bus.id(e, 'revision'), card: e.token }));
  const handle = { operationId: prepared.operationId, issuedAtMs: prepared.issuedAtMs, expiresAtMs: prepared.expiresAtMs, intentHash: prepared.intentHash };
  const result = await h.run(() => h.controls.runWithPublicationOperation(handle, () => h.store.publishCard(h.merchantId, saved.id)));
  const stored = (await h.db.query('SELECT canonical_fingerprint,octet_length(canonical_text) bytes FROM card_app.card_publications WHERE id=$1', [result.revision])).rows[0];
  assert.equal(stored.canonical_fingerprint, fingerprint); assert.equal(stored.bytes, Buffer.byteLength(canonical));
  const card = await h.pub(() => h.store.readPublishedCard(result.card));
  assert.equal(card.productCount, count); assert.equal(card.assets.length, mediaCount); assert.deepEqual(card.products, expected.snapshot.products);
  assert.deepEqual(await h.run(() => h.controls.runWithPublicationOperation(handle, () => h.store.publishCard(h.merchantId, saved.id))), result);
  assert.ok(pageBytes.some(bytes => bytes > 1024 * 1024)); assert.ok(pageBytes.every(bytes => bytes <= 4 * 1024 * 1024));
  assert.equal((await h.db.query("SELECT current_setting('plan_cache_mode') mode")).rows[0].mode, 'auto');
});
