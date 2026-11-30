import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createContentRules } from '../../src/server/storage/domain/content.mjs';
import { createContentExtension } from '../../src/server/storage/cloudbase-pg/content-adapter.mjs';
import { CONTENT_OPERATIONS, CONTENT_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/content-registry.mjs';
import { CONTENT_CATALOG_SQL, validateContentCatalog } from '../../src/server/storage/cloudbase-pg/content-schema-contract.mjs';
import { businessDigest, copyBusinessJson } from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import { createContentHarness, createContentSqlite, seedContentTerm, seedContentProduct,
  CONTENT_TEST_NOW, CONTENT_TEST_OWNER } from './cloudbase-pg-content-support.mjs';

const errorTuple = error => ({ code: error.code, status: error.status, message: error.message });
async function failsSame(left, right) {
  let a, b;
  try { await left(); } catch (error) { a = errorTuple(error); }
  try { await right(); } catch (error) { b = errorTuple(error); }
  assert.ok(a, 'SQLite must reject this case');
  assert.deepEqual(b, a);
}
async function pair(t) {
  const pg = await createContentHarness(t), sqlite = createContentSqlite(t);
  const both = async (method, ...args) => {
    const expected = sqlite.store[method](sqlite.merchantId, ...args);
    const actual = await pg.run(() => pg.store[method](pg.merchantId, ...args));
    // SQLite raw term/count rows have null prototypes; HTTP/JSON semantics are compared.
    assert.deepEqual(actual, JSON.parse(JSON.stringify(expected)), method);
    return actual;
  };
  const addMedia = async (id, options) => { sqlite.addMedia(id, options); await pg.addMedia(id, options); };
  const addTerm = async (id, name, type, merchant) => { sqlite.addTerm(id, name, type, merchant); await seedContentTerm(pg, id, name, type, merchant); };
  const addProduct = async (id, options) => { sqlite.addProduct(id, options); await seedContentProduct(pg, id, options); };
  return { pg, sqlite, both, addMedia, addTerm, addProduct };
}

test('Content default documents, sparse scene UI and company name remain independent of administrative name', async t => {
  const { pg, sqlite, both } = await pair(t);
  for (const method of ['getCompany', 'getProfile', 'getContact', 'getQuestionnaire']) await both(method);
  const raw = await pg.db.query('SELECT profile,questionnaire,ui_config FROM card_app.merchants WHERE id=$1', [pg.merchantId]);
  assert.deepEqual(raw.rows[0], { profile: { name: '独立资料名', description: '' }, questionnaire: null, ui_config: null });
  await both('saveCompany', { name: '  新资料名 ', description: '  保留两侧空格\n' });
  const profile = await both('getProfile');
  assert.equal(profile.description, '  保留两侧空格\n');
  assert.equal((await pg.db.query('SELECT name,data_version FROM card_app.merchants WHERE id=$1', [pg.merchantId])).rows[0].name, '后台账号名');
  await pg.db.transaction(async tx => {
    await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
    await tx.query(`UPDATE card_app.merchants SET scene_type='personal',ui_config=$2::jsonb WHERE id=$1`, [pg.merchantId, JSON.stringify({ tabs: { company: '自定首页' }, showcase: { showCode: true } })]);
  });
  const personal = await pg.run(() => pg.store.getProfile(pg.merchantId));
  assert.equal(personal.uiConfig.tabs.company, '自定首页');
  assert.equal(personal.uiConfig.contact.questionnaireMode, 'off');
  assert.deepEqual((await pg.db.query('SELECT ui_config FROM card_app.merchants WHERE id=$1', [pg.merchantId])).rows[0].ui_config,
    { tabs: { company: '自定首页' }, showcase: { showCode: true } });
  assert.equal(sqlite.store.getCompany(sqlite.merchantId).name, '新资料名');
});

test('Content profile assets preserve stable intro image/video order, module order, source and poster metadata', async t => {
  const { pg, both, addMedia } = await pair(t);
  await addMedia('source'); await addMedia('photo', { source: 'source' }); await addMedia('second'); await addMedia('movie', { kind: 'video', poster: true });
  const profile = await both('saveProfile', { name: ' 名片资料 ', description: '  简介  ', intro: { title: '😀'.repeat(20), mediaIds: ['movie', 'photo', 'second'] },
    services: { enabled: false, title: '', items: [{ id: 'item-a', title: ' 服务 ', mediaIds: ['source', 'photo'] }] },
    series: { items: [{ id: 'item-b', title: '作品', mediaIds: ['second'] }] } });
  assert.deepEqual(profile.intro.mediaIds, ['photo', 'second', 'movie']);
  assert.deepEqual(profile.assets.map(asset => asset.id), ['photo', 'second', 'movie', 'source']);
  assert.equal(profile.assets[0].sourceMediaId, 'source');
  assert.equal(profile.assets[2].hasPoster, true);
  assert.equal(profile.services.title, '');
  assert.equal(Object.hasOwn(profile.cases, 'title'), false);
  await both('getProfile');
  const source = await pg.db.transaction(async tx => {
    await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
    return (await tx.query('SELECT card_app.content_v1_source($1,$2::jsonb) AS value', [pg.merchantId, '[]'])).rows[0].value;
  });
  assert.deepEqual(source.profile, profile);
  assert.deepEqual(source.products, []);
  assert.deepEqual(source.categories, [{ id: '', name: '未分类' }]);
  assert.equal(source.merchant.dataVersion, 1);
  assert.equal(Object.hasOwn(source.contact, 'assets'), false);
});

test('Content pure normalizers preserve null/omission, UTF16 lengths, codepoint titles and exact Chinese errors', async t => {
  const { pg, sqlite, both } = await pair(t);
  await both('saveProfile', { name: '名', englishName: null, intro: null, cases: null });
  await both('saveQuestionnaire', { questions: [{ id: 'contact', title: '联系', type: 'text', required: true }, { id: 'multi', title: '选项', type: 'multiple', options: [' 甲 ', '乙'] }] });
  const invalids = [
    ['saveCompany', { name: '有效', description: null }], ['saveCompany', { name: '😀'.repeat(51) }],
    ['saveProfile', { name: '名', intro: { title: '😀'.repeat(21) } }], ['saveProfile', { name: '名', slogan: '😀'.repeat(81) }],
    ['saveProfile', { name: '名', intro: { title: null } }], ['saveProfile', { name: '名', services: { items: [{ title: '' }] } }],
    ['saveProfile', { name: '名', services: { items: [{ id: 'dup', title: '甲' }, { id: 'dup', title: '乙' }] } }],
    ['saveContact', { phone: 'abc' }], ['saveContact', { phone: '123', qrMediaId: null, address: 4 }],
    ['saveQuestionnaire', { questions: [] }], ['saveQuestionnaire', { questions: [{ id: 'x', title: '题', type: 'select', options: [' 甲', '甲 '] }] }],
    ['saveQuestionnaire', { questions: [{ id: 'x', title: '题', type: 'text', required: null }] }],
    ['saveProduct', null, { name: '内容', mediaIds: [] }], ['listProducts', { page: '1e2' }], ['listProducts', { limit: '101' }],
  ];
  for (const [method, ...args] of invalids) await failsSame(() => sqlite.store[method](sqlite.merchantId, ...args), () => pg.run(() => pg.store[method](pg.merchantId, ...args)));
  for (const value of [null, undefined, '', '0002', 2]) assert.equal(createContentRules().queryNumber(value, 1, 100, '页码'), value == null || value === '' ? 1 : 2);
});

test('Content ASCII NOCASE terms, literal search, tag order, product creation order and selected caps match SQLite', async t => {
  const { both, addMedia, addTerm, addProduct } = await pair(t);
  await addMedia('photo');
  for (const [id, name, type] of [['cat-z', 'Zulu', 'categories'], ['cat-a', 'apple', 'categories'], ['cat-u', 'Ä', 'categories'],
    ['tag-z', 'zeta', 'tags'], ['tag-a', 'Alpha', 'tags'], ['tag-upper', 'Ä', 'tags'], ['tag-lower', 'ä', 'tags']]) await addTerm(id, name, type);
  await both('listTerms', 'categories'); await both('listTerms', 'tags');
  await addProduct('prod-a', { name: '百分%和_线', categoryId: 'cat-a', tagIds: ['tag-z', 'tag-a'], createdAt: CONTENT_TEST_NOW });
  await addProduct('prod-z', { name: 'ASCII Shirt', sku: 'SKU-9', categoryId: 'cat-a', tagIds: ['tag-upper'], createdAt: CONTENT_TEST_NOW });
  await addProduct('prod-new', { name: '😀其他', tagIds: ['tag-lower'], createdAt: CONTENT_TEST_NOW + 1 });
  await addProduct('prod-archived', { categoryId: 'cat-a', archived: true });
  for (const query of [{}, { q: '%' }, { q: '_' }, { q: 'shirt' }, { q: 'SKU' }, { q: 'Ä' }, { q: 'ä' }, { q: 'alpha' }, { categoryId: 'cat-a' }, { tagId: 'tag-z' }, { archived: '1' }, { archived: true }, { page: '002', limit: 1 }]) {
    await both('listProducts', query); await both('listProductIds', query);
  }
  await both('listProducts', {}, { exactCategory: true });
  await both('listProducts', {}, { productIds: null });
  await both('listProductIds', {}, { productIds: null });
  await both('listProductIds', { categoryId: 'cat-a' }, { exactCategory: true, productIds: ['prod-a', 'prod-z'] });
  await both('getProduct', 'prod-a');
  const selected = await both('listSelectedProducts', 'cat-a', ['prod-a', 'prod-z', 'prod-archived'], 1);
  assert.equal(selected[0].id, 'prod-z');
  await both('listSelectedProducts', 'cat-a', ['prod-a', 'prod-z'], Number.MAX_SAFE_INTEGER);
  await both('listCategoryCounts'); await both('countUncategorizedProducts');
});

test('Content mutations check cross-owner media/category/tag references and roll back every late failure', async t => {
  const { pg, sqlite, both, addMedia, addTerm, addProduct } = await pair(t);
  await addMedia('photo'); await addMedia('movie', { kind: 'video' }); await addMedia('foreign-photo', { merchant: 'content-other' });
  await addTerm('cat', '分类'); await addTerm('tag', '标签', 'tags');
  await addTerm('foreign-cat', '乙分类', 'categories', 'content-other'); await addTerm('foreign-tag', '乙标签', 'tags', 'content-other');
  await addProduct('product', { categoryId: 'cat', tagIds: ['tag'] });
  await both('saveTerm', 'categories', 'cat', ' 新分类 ');
  await both('saveProduct', 'product', { name: '更新内容', sku: ' A ', description: ' 说明 ', mediaIds: ['photo'], tagIds: ['tag'], categoryId: 'cat' });
  const before = (await pg.db.query('SELECT data_version FROM card_app.merchants WHERE id=$1', [pg.merchantId])).rows[0].data_version;
  for (const input of [{ mediaIds: ['foreign-photo'] }, { mediaIds: ['movie'] }, { categoryId: 'foreign-cat' }, { tagIds: ['foreign-tag'] }]) {
    await failsSame(() => sqlite.store.saveProduct(sqlite.merchantId, 'product', { name: '恶意覆盖', mediaIds: ['photo'], ...input }),
      () => pg.run(() => pg.store.saveProduct(pg.merchantId, 'product', { name: '恶意覆盖', mediaIds: ['photo'], ...input })));
  }
  await failsSame(() => sqlite.store.saveContact(sqlite.merchantId, { phone: '123', qrMediaId: 'foreign-photo' }),
    () => pg.run(() => pg.store.saveContact(pg.merchantId, { phone: '123', qrMediaId: 'foreign-photo' })));
  await both('getProduct', 'product');
  assert.equal((await pg.db.query('SELECT data_version FROM card_app.merchants WHERE id=$1', [pg.merchantId])).rows[0].data_version, before);
  await both('setProductArchived', 'product', true);
  await failsSame(() => sqlite.store.deleteTerm(sqlite.merchantId, 'categories', 'cat'), () => pg.run(() => pg.store.deleteTerm(pg.merchantId, 'categories', 'cat')));
  await both('deleteTerm', 'tags', 'tag');
  assert.deepEqual((await both('getProduct', 'product')).tagIds, []);
  assert.deepEqual((await pg.db.query('SELECT tag_ids FROM card_app.catalog_products WHERE id=$1', ['product'])).rows[0].tag_ids, []);
  await failsSame(() => sqlite.store.saveTerm(sqlite.merchantId, 'categories', null, '新分类'), () => pg.run(() => pg.store.saveTerm(pg.merchantId, 'categories', null, '新分类')));
});

test('Content source selects only requested active products per category and honors the original safeInteger cap', async t => {
  const { pg, addMedia, addTerm, addProduct } = await pair(t);
  await addMedia('photo'); await addTerm('cat-a', 'alpha'); await addTerm('cat-z', 'Zulu');
  await addProduct('selected-a', { categoryId: 'cat-a' }); await addProduct('selected-z', { categoryId: 'cat-a' });
  await addProduct('wrong-category', { categoryId: 'cat-z' }); await addProduct('archived', { categoryId: 'cat-a', archived: true });
  await addProduct('unselected', { categoryId: 'cat-a', createdAt: CONTENT_TEST_NOW + 1 });
  const source = async categories => pg.db.transaction(async tx => {
    await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
    return (await tx.query('SELECT card_app.content_v1_source($1,$2::jsonb) AS value', [pg.merchantId, JSON.stringify({ categories })])).rows[0].value;
  });
  const selection = [{ categoryId: 'cat-a', productIds: ['selected-a', 'selected-z', 'wrong-category', 'archived'], limit: 1 }];
  assert.deepEqual((await source(selection)).products.map(product => product.id), ['selected-z']);
  assert.deepEqual((await source([{ ...selection[0], limit: Number.MAX_SAFE_INTEGER }])).products.map(product => product.id), ['selected-z', 'selected-a']);
  assert.deepEqual((await source([{ ...selection[0], limit: null }])).products.map(product => product.id), ['selected-z', 'selected-a']);
  assert.deepEqual((await source([])).products, []);
});

test('Content request envelopes reproduce generated item/question/entity IDs and replay does not repeat version writes', async t => {
  const h = await createContentHarness(t);
  const envelope = h.runtime.newEnvelope();
  const run = fn => h.runtime.runWithContext({ actor: CONTENT_TEST_OWNER, envelope }, fn);
  const body = { name: '资料', services: { items: [{ title: '无ID条目' }] } };
  const first = await run(() => h.store.saveProfile(h.merchantId, body));
  const second = await run(() => h.store.saveProfile(h.merchantId, body));
  assert.deepEqual(second, first);
  assert.equal(first.services.items[0].id, h.bus.id(envelope, 'services:0'));
  assert.equal((await h.db.query('SELECT data_version FROM card_app.merchants WHERE id=$1', [h.merchantId])).rows[0].data_version, 1);
  await assert.rejects(run(() => h.store.saveProfile(h.merchantId, { ...body, name: '异参' })), error => error.code === 'idempotency_conflict');
  const questionEnvelope = h.runtime.newEnvelope();
  const questionnaire = await h.runtime.runWithContext({ actor: CONTENT_TEST_OWNER, envelope: questionEnvelope },
    () => h.store.saveQuestionnaire(h.merchantId, { questions: [{ title: '无ID题目', type: 'text' }] }));
  assert.equal(questionnaire.questions[0].id, h.bus.id(questionEnvelope, 'question:0'));
  const cache = await h.db.query('SELECT result FROM card_app.operation_requests');
  assert.ok(cache.rows.every(row => Object.keys(row.result).every(key => ['merchantId', 'id', 'kind'].includes(key))));
  await h.db.query("UPDATE card_app.wechat_sessions SET revoked_at=$1 WHERE token_digest=$2", [new Date(CONTENT_TEST_NOW - 1), CONTENT_TEST_OWNER.tokenDigest]);
  await assert.rejects(run(() => h.store.saveProfile(h.merchantId, body)), error => error.code === 'merchant_session_required');
});

test('Content RPC rejects role/actor/ownership/configuration gates before serving synthetic data', async t => {
  const h = await createContentHarness(t);
  await assert.rejects(h.runtime.runWithContext({ actor: { kind: 'public' } }, () => h.store.getProfile(h.merchantId)), error => error.code === 'merchant_session_required');
  await assert.rejects(h.runtime.runWithContext({ actor: { kind: 'service' } }, () => h.store.getProfile(h.merchantId)), error => error.code === 'merchant_session_required');
  await assert.rejects(h.run(() => h.store.getProfile('content-other')), error => error.code === 'merchant_not_found');
  await h.db.query('UPDATE card_app.merchants SET enabled=false WHERE id=$1', [h.merchantId]);
  await assert.rejects(h.run(() => h.store.saveCompany(h.merchantId, { name: '拒绝' })), error => error.code === 'merchant_disabled');
  await h.db.transaction(async tx => {
    await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
    await tx.query('UPDATE card_app.merchants SET enabled=true,expire_at=$2 WHERE id=$1', [h.merchantId, new Date(CONTENT_TEST_NOW)]);
  });
  await assert.rejects(h.run(() => h.store.getQuestionnaire(h.merchantId)), error => error.code === 'merchant_expired');
  await assert.rejects(h.db.transaction(async tx => {
    await tx.query("SELECT set_config('request.jwt.claim.role','anon',true)");
    return tx.query('SELECT card_app.content_v1_source($1,$2::jsonb)', [h.merchantId, '[]']);
  }), error => error.message === 'CARD_ROLE_REQUIRED');
});

test('Content complete ACL, service guard, fixed paths and immutable migration ledger apply atomically', async t => {
  const h = await createContentHarness(t);
  const result = await h.db.query(`SELECT n.nspname AS schema,p.proname,p.prosecdef,p.proconfig,p.provolatile,pg_get_functiondef(p.oid) AS definition,
    has_function_privilege('anon',p.oid,'EXECUTE') AS anon,has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.proname ~ '^(card_content_v1_|content_v1_)' ORDER BY p.proname`);
  assert.equal(result.rows.length, 42);
  for (const row of result.rows) {
    assert.equal(row.prosecdef, false); assert.deepEqual(row.proconfig, ['search_path=pg_catalog, pg_temp']);
    assert.equal(row.anon, false); assert.equal(row.authenticated, false);
    assert.match(row.definition, /BEGIN\s+PERFORM card_app\.assert_service_role\(\);/);
    if (row.schema === 'public' && row.provolatile === 'v') assert.match(row.definition, /assert_service_role\(\);\s+PERFORM pg_catalog\.pg_advisory_xact_lock\(8042026113001::bigint\);\s+p_context:=card_app\.identity_v1_fresh_context/);
  }
  const before = (await h.db.query('SELECT count(*) FROM card_meta.schema_migrations')).rows[0].count;
  const sql = await readFile(new URL('../../cloudbase/migrations/20261130121000_card_content.sql', import.meta.url), 'utf8');
  await assert.rejects(h.db.exec(sql), error => error.message === 'CARD_CONTENT_OBJECT_COLLISION');
  assert.equal((await h.db.query('SELECT count(*) FROM card_meta.schema_migrations')).rows[0].count, before);
  assert.equal(Object.keys(CONTENT_OPERATIONS).length, 19);
  assert.equal(CONTENT_RPC_DESCRIPTORS.filter(descriptor => descriptor.allowScalar).length, 1);
  assert.equal(Object.keys(createContentExtension(h.bus).methods).length, 19);
  const catalog = (await h.db.query(CONTENT_CATALOG_SQL)).rows[0].catalog;
  assert.deepEqual(validateContentCatalog(catalog), []);
  const changed = structuredClone(catalog);
  changed.contentFunctions[0].definition += '\n-- drift';
  assert.ok(validateContentCatalog(changed).some(value => value.endsWith('.definition')));
});

test('Content late SQL failure rolls back source version, full document and idempotency together', async t => {
  const h = await createContentHarness(t);
  const actor = CONTENT_TEST_OWNER, envelope = h.runtime.newEnvelope();
  const operation = CONTENT_OPERATIONS.company_save.name;
  const args = { merchantId: h.merchantId, company: { name: '回滚标记', description: '不得持久化' } };
  const canonicalText = JSON.stringify(copyBusinessJson({ v: 1, operation, actor, args, issuedAtMs: envelope.issuedAtMs }));
  const request = { requestId: envelope.requestId, issuedAtMs: envelope.issuedAtMs, canonicalText, requestHash: businessDigest(canonicalText) };
  const context = { actor, nowMs: CONTENT_TEST_NOW, clockSampleMs: Date.now() };
  const before = (await h.db.query('SELECT profile,data_version FROM card_app.merchants WHERE id=$1', [h.merchantId])).rows[0];
  await assert.rejects(h.db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE service_role');
    await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
    await tx.query("SELECT set_config('content_fixture.context',$1,true),set_config('content_fixture.args',$2,true),set_config('content_fixture.request',$3,true)",
      [JSON.stringify(context), JSON.stringify(args), JSON.stringify(request)]);
    await tx.exec(`DO $late_failure$ BEGIN
      PERFORM public.card_content_v1_company_save(current_setting('content_fixture.context')::jsonb,current_setting('content_fixture.args')::jsonb,current_setting('content_fixture.request')::jsonb);
      IF NOT EXISTS(SELECT 1 FROM card_app.merchants WHERE id='content-owner' AND profile->>'name'='回滚标记' AND data_version=1)
        OR NOT EXISTS(SELECT 1 FROM card_app.operation_requests WHERE request_id=current_setting('content_fixture.request')::jsonb->>'requestId') THEN
        RAISE EXCEPTION 'FIXTURE_DID_NOT_OBSERVE_WRITES';
      END IF;
      RAISE EXCEPTION 'CONTENT_LATE_FAILURE';
    END $late_failure$;`);
  }), error => error.message === 'CONTENT_LATE_FAILURE');
  assert.deepEqual((await h.db.query('SELECT profile,data_version FROM card_app.merchants WHERE id=$1', [h.merchantId])).rows[0], before);
  assert.equal((await h.db.query('SELECT count(*) FROM card_app.operation_requests WHERE request_id=$1', [envelope.requestId])).rows[0].count, 0);
});
