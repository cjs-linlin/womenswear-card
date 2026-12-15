import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { initializeLocalCards, localCards } from '../../src/server/local-cards.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';
import { createBusinessBus } from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import { decodeApplicationError } from '../../src/server/storage/cloudbase-pg/business-errors.mjs';
import { createCardExtension } from '../../src/server/storage/cloudbase-pg/card-adapter.mjs';
import { CARD_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/card-registry.mjs';
import { createContentExtension } from '../../src/server/storage/cloudbase-pg/content-adapter.mjs';
import { CONTENT_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/content-registry.mjs';
import { createCardRules, canonicalJson, snapshotFromSource, publicationIdentity, publicationFingerprint } from '../../src/server/storage/domain/cards.mjs';
import { resolveUiConfig } from '../../src/server/local-ui-config.mjs';
import { CARD_CATALOG_SQL, CARD_RPC_CONTRACT, CARD_HELPER_CONTRACT, validateCardCatalog } from '../../src/server/storage/cloudbase-pg/card-schema-contract.mjs';
import { createBusinessHarness } from '../support/cloudbase-pg-business-harness.mjs';

const { PGlite } = await import(pathToFileURL(process.env.CARD_PGLITE_MODULE
  ?? fileURLToPath(new URL('../../.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url))));
const migrations = await Promise.all(['20261130093226_card_foundation', '20261130113000_card_identity',
  '20261130120000_card_business_shared', '20261130121000_card_content', '20261130122000_card_cards'].map(async name =>
  await readFile(new URL(`../../cloudbase/migrations/${name}.sql`, import.meta.url), 'utf8')));
const NOW = Date.parse('2026-11-30T00:00:00.123Z');
const APP = 'wx0000000000000001';
const sha = value => createHash('sha256').update(value).digest('hex');
const TOKEN = sha('card-synthetic-owner');
const OWNER = Object.freeze({ kind: 'owner', appId: APP, tokenDigest: TOKEN });
const PUB = Object.freeze({ kind: 'public' });
const DESCRIPTORS = [...CARD_RPC_DESCRIPTORS, ...CONTENT_RPC_DESCRIPTORS];
const BODY = Object.freeze({ name: '私密模板', sections: { intro: { selected: true }, series: { itemIds: ['series1'] },
  cases: { itemIds: ['case1'] }, qualifications: { itemIds: ['qr-only'] } }, categories: [{ categoryId: 'cat', productIds: ['prodA', 'prodB'], limit: 1 }] });
const normalized = createCardRules(MerchantStoreError).normalizeTemplate(BODY);

async function fixture(t, { installCards = true } = {}) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claim.role',true),'') $$;
    GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role; GRANT EXECUTE ON FUNCTION auth.role() TO anon,authenticated,service_role;`);
  for (const sql of migrations.slice(0, installCards ? 5 : 4)) await db.exec(sql);
  const profile = { name: '展示名称', englishName: 'Name', slogan: '标语', description: '公开介绍', intro: { enabled: true, title: '', mediaIds: ['intro', 'qr'] },
    services: { enabled: true, items: [] }, series: { enabled: true, title: '作品😀', items: [{ id: 'series1', title: '系列一', description: '', mediaIds: ['image'] }] },
    cases: { enabled: true, title: '', items: [{ id: 'case1', title: '案例一', description: '说明', mediaIds: ['image'] }] },
    qualifications: { enabled: true, items: [{ id: 'qr-only', title: '私有图', description: '', mediaIds: ['qr'] }] } };
  const contact = { name: '合成联系人', phone: '13812345678', address: '合成地址', qrMediaId: 'qr' };
  await db.query(`INSERT INTO card_app.merchants(id,name,profile,contact,scene_type,ui_config) VALUES('m','管理名称',$1::jsonb,$2::jsonb,'merchant',$3::jsonb)`,
    [JSON.stringify(profile), JSON.stringify(contact), JSON.stringify({ tabs: { company: '自定' }, contact: { questionnaireMode: 'required' } })]);
  await db.query(`INSERT INTO card_app.wechat_identities(app_id,open_id,merchant_id) VALUES($1,'openid','m');`, [APP]);
  await db.query(`INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at) VALUES($1,$2,'openid',to_timestamp($3/1000.0),to_timestamp(($3+3600000)/1000.0))`, [TOKEN, APP, NOW]);
  const bytes = Buffer.from('synthetic bytes');
  const ref = id => ({ bucket: 'test-bucket', objectKey: `synthetic/${id}`, bytes: bytes.length, contentType: 'image/png', sha256: sha(bytes) });
  for (const id of ['intro', 'image', 'qr']) await db.query(`INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,objects) VALUES($1,'m','image','image/png',$2,$3::jsonb)`, [id, bytes.length, JSON.stringify({ main: ref(id) })]);
  await db.exec(`INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES('m','category','cat','分类'),('m','tag','tag','标签');
    INSERT INTO card_app.catalog_products(id,merchant_id,name,sku,description,category_id,media_ids,tag_ids,created_at)
      VALUES('prodA','m','产品A','A','A说明','cat','["image","qr"]','["tag"]','2026-11-29'),('prodB','m','产品B','B','','cat','["image"]','[]','2026-11-28');`);
  await db.exec("SET ROLE service_role; SET request.jwt.claim.role='service_role';");
  const client = { async rpc(name, params) {
    const args = [JSON.stringify(params.p_context), JSON.stringify(params.p_args)];
    if (params.p_request) args.push(JSON.stringify(params.p_request));
    try { return (await db.query(`SELECT public.${name}($1::jsonb,$2::jsonb${params.p_request ? ',$3::jsonb' : ''}) AS value`, args)).rows[0].value; }
    catch (error) {
      const decoded = decodeApplicationError({ status: Number(error.code?.slice(2)), payload: { code: error.code, message: error.message } });
      if (decoded) throw decoded;
      throw error;
    }
  } };
  const b = createBusinessBus({ client, descriptors: DESCRIPTORS, now: () => NOW, blobStore: { async get() { return { bytes, contentType: 'image/png' }; } } });
  t.after(() => b.close());
  const cards = createCardExtension(b.bus).methods, content = createContentExtension(b.bus).methods;
  const run = fn => b.runWithContext({ actor: OWNER }, fn);
  const pub = fn => b.runWithContext({ actor: PUB }, fn);
  const control = async (sql, params = []) => { await db.exec('RESET ROLE'); try { return await db.query(sql, params); }
    finally { await db.exec("SET ROLE service_role; SET request.jwt.claim.role='service_role';"); } };
  return { db, b, cards, content, run, pub, control, profile, contact, ref, bytes };
}

test('Card immutable increment compiles in real PostgreSQL and every function guards service role first', async t => {
  const f = await fixture(t);
  const rows = (await f.control(`SELECT n.nspname AS schema,p.proname AS name,pg_get_function_identity_arguments(p.oid) AS args,pg_get_functiondef(p.oid) AS def,p.prosecdef,p.provolatile,p.proconfig
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.proname ~ '^(cards_v1_|card_cards_v1_)' ORDER BY p.proname`)).rows;
  assert.equal(rows.filter(r => r.schema === 'public').length, 8);
  assert.deepEqual(validateCardCatalog((await f.control(CARD_CATALOG_SQL)).rows[0].catalog), []);
  for (const row of rows) {
    assert.match(row.def, /BEGIN\s+PERFORM card_app\.assert_service_role\(\);/);
    assert.equal(row.prosecdef, false);
    assert.deepEqual(row.proconfig, ['search_path=pg_catalog, pg_temp']);
  }
  assert.equal((await f.control("SELECT count(*)::integer AS n FROM card_meta.schema_migrations WHERE version='20261130122000' AND name='card_cards' AND application_table_count=21")).rows[0].n, 1);
  await assert.rejects(() => f.control(migrations[4]), /CARD_CARDS_OBJECT_COLLISION/);
});

test('Card live template detail, preview and publication preserve selection order, titles, QR stripping and frozen data', async t => {
  const f = await fixture(t);
  const template = await f.run(() => f.cards.saveTemplate('m', null, BODY));
  assert.equal(template.productCount, 1);
  assert.deepEqual(template.categories[0].productIds, ['prodA', 'prodB']);
  assert.equal(template.name, BODY.name);
  assert.deepEqual(template.sections.qualifications.itemIds, ['qr-only']);
  const preview = await f.run(() => f.cards.previewCard('m', BODY));
  assert.equal(preview.company.series.title, '作品😀');
  assert.equal(preview.company.cases.title, '');
  assert.equal(preview.company.qualifications.items.length, 0);
  assert.equal(preview.company.intro.title, '');
  assert.equal(preview.uiConfig.tabs.company, '自定');
  assert.equal(preview.contact.locked, true);
  assert.ok(preview.assets.every(a => a.id !== 'qr' && !Object.hasOwn(a, 'sourceMediaId')));
  assert.deepEqual((await f.control('SELECT count(*)::integer AS n FROM card_app.card_publications')).rows, [{ n: 0 }]);
  const publication = await f.run(() => f.cards.publishCard('m', template.id));
  assert.equal(publication.title, '展示名称');
  assert.deepEqual(await f.run(() => f.cards.publishCard('m', template.id)), publication);
  const card = await f.pub(() => f.cards.readPublishedCard(publication.card));
  assert.deepEqual(card, { card: publication.card, revision: publication.revision, ...preview });
  const blob = await f.pub(() => f.cards.readPublishedMedia(publication.card, 'image'));
  assert.equal(blob.bytes, f.bytes.length); assert.ok(Buffer.isBuffer(blob.content)); assert.deepEqual(blob.content, f.bytes);
  await assert.rejects(() => f.pub(() => f.cards.readPublishedMedia(publication.card, 'qr')), e => e.code === 'media_not_found' && e.status === 404);
  await assert.rejects(() => f.pub(() => f.cards.readPublishedCard(publication.card, 'wrong')), e => e.code === 'card_not_found' && e.status === 404);
  await assert.rejects(() => f.pub(() => f.cards.getPublishedLeadContext(publication.card, 'wrong')), e => e.code === 'card_revision_changed' && e.status === 409);
  await f.run(() => f.content.saveCompany('m', { name: '新资料', description: '新简介' }));
  assert.equal((await f.run(() => f.cards.getTemplate('m', template.id))).companyName, '新资料');
  assert.equal((await f.pub(() => f.cards.readPublishedCard(publication.card))).company.name, '展示名称');
  assert.equal((await f.run(() => f.cards.refreshTemplate('m', template.id))).companyName, '新资料');
  assert.equal((await f.pub(() => f.cards.readPublishedCard(publication.card))).company.name, '展示名称');
  const updated = await f.run(() => f.cards.syncCards('m', template.id));
  assert.equal(updated.updated, 1); assert.notEqual(updated.revision, publication.revision);
  assert.equal((await f.pub(() => f.cards.readPublishedCard(publication.card))).company.name, '新资料');
  await f.control("UPDATE card_app.merchants SET enabled=false,expire_at='2000-01-01' WHERE id='m'");
  assert.equal((await f.pub(() => f.cards.readPublishedCard(publication.card))).revision, updated.revision);
  assert.equal((await f.pub(() => f.cards.getPublishedLeadContext(publication.card))).contact.phone, f.contact.phone);
});

test('Card SQL independently rejects forged canonical data and stale source, keeps no-active sync revision-free', async t => {
  const f = await fixture(t);
  const template = await f.run(() => f.cards.saveTemplate('m', null, BODY));
  const ownerArgs = { merchantId: 'm', mode: 'publish', templateId: template.id, draft: null };
  const input = (await f.run(() => f.b.bus.read('card_cards_v1_owner_inputs', ownerArgs))).items[0];
  const text = publicationIdentity(input.publication.snapshot, input.publication.contact, input.publication.questions, input.publication.cardName);
  const args = { merchantId: 'm', templateId: template.id, expectedDataVersion: input.dataVersion, expectedTemplateVersion: input.templateVersion,
    canonicalText: text, fingerprint: publicationFingerprint(text), revisionId: randomUUID(), card: 'C'.repeat(43) };
  const forged = JSON.parse(text); forged[0].company.name = '伪造';
  const canonicalText = canonicalJson(forged);
  await assert.rejects(() => f.run(() => f.b.bus.write('card_cards_v1_publish', { ...args, canonicalText, fingerprint: publicationFingerprint(canonicalText) })), e => e.code === 'business_rpc_invalid');
  await f.run(() => f.content.saveCompany('m', { name: '变更', description: '' }));
  await assert.rejects(() => f.run(() => f.b.bus.write('card_cards_v1_publish', args)), e => e.code === 'business_source_changed');
  assert.deepEqual(await f.run(() => f.cards.syncCards('m', template.id)), { updated: 0, revision: null });
  assert.equal((await f.control('SELECT count(*)::integer AS n FROM card_app.card_publications')).rows[0].n, 0);
});

test('Card SQL source resolver agrees with the original SQLite resolver on the same bounded source', async t => {
  const f = await fixture(t);
  const source = (await f.db.query('SELECT card_app.content_v1_source($1,$2::jsonb) AS value', ['m', JSON.stringify({ ...normalized, categories: normalized.categories.map(c => ({ ...c, limit: null })) })])).rows[0].value;
  const pg = (await f.db.query('SELECT card_app.cards_v1_snapshot($1,$2::jsonb) AS value', ['m', JSON.stringify(normalized)])).rows[0].value;
  assert.deepEqual(pg, snapshotFromSource(normalized, source));
  const sqlite = new DatabaseSync(':memory:'); t.after(() => sqlite.close());
  sqlite.exec('CREATE TABLE merchants(id TEXT PRIMARY KEY); INSERT INTO merchants(id) VALUES(\'m\');');
  initializeLocalCards(sqlite);
  const content = { getProfile: () => source.profile, getContact: () => ({ ...source.contact, assets: [] }), getQuestionnaire: () => ({ questions: source.questions }),
    listTerms: (_m, type) => ({ items: (type === 'categories' ? source.categories : source.tags).filter(c => c.id) }),
    listSelectedProducts: (_m, cat, ids, limit) => source.products.filter(p => p.categoryId === cat && ids.includes(p.id)).slice(0, limit ?? ids.length),
    listProductIds: (_m, query, options) => source.products.filter(p => p.categoryId === query.categoryId && (!options.productIds || options.productIds.includes(p.id))).map(p => p.id) };
  const cards = localCards(sqlite, { transaction: fn => fn(), content, getMerchant: () => ({ sceneType: 'merchant', uiConfig: source.merchant.uiConfig }), StoreError: MerchantStoreError, now: () => NOW });
  assert.deepEqual(cards.previewCard('m', BODY), pg.snapshot);
  const template = cards.saveTemplate('m', null, BODY);
  const card = cards.publishCard('m', template.id);
  assert.deepEqual(cards.readPublishedCard(card.card), { card: card.card, revision: card.revision, ...pg.snapshot });
  assert.equal(sqlite.prepare('SELECT fingerprint FROM card_publications WHERE id=?').get(card.revision).fingerprint,
    publicationFingerprint(publicationIdentity(pg.snapshot, pg.contact, pg.questions, pg.cardName)));
});

test('Card legacy equal revisions keep both fingerprints and prefer the earliest original active link', async t => {
  const f = await fixture(t);
  const template = await f.run(() => f.cards.saveTemplate('m', null, BODY));
  const input = (await f.run(() => f.b.bus.read('card_cards_v1_owner_inputs', { merchantId: 'm', mode: 'publish', templateId: template.id, draft: null }))).items[0];
  const p = input.publication;
  const canonicalText = publicationIdentity(p.snapshot, p.contact, p.questions, p.cardName);
  const fingerprint = publicationFingerprint(canonicalText);
  for (const [id, legacy, card, createdAt] of [['legacy-first', 'old-fingerprint-a', 'A'.repeat(43), '2026-11-28'], ['legacy-second', 'old-fingerprint-b', 'B'.repeat(43), '2026-11-29']]) {
    await f.control(`INSERT INTO card_app.card_publications(id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,canonical_text,canonical_fingerprint)
      VALUES($1,'m',$2,$3,$4::jsonb,$5::jsonb,$6,$7)`, [id, template.id, legacy, JSON.stringify(p.snapshot), JSON.stringify({ contact: p.contact, questions: p.questions, cardName: p.cardName }), canonicalText, fingerprint]);
    await f.control(`INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at) VALUES($1,'m',$2,$3,$4::timestamptz)`, [card, template.id, id, createdAt]);
  }
  const publication = await f.run(() => f.cards.publishCard('m', template.id));
  assert.equal(publication.card, 'A'.repeat(43)); assert.equal(publication.revision, 'legacy-first');
  assert.equal((await f.control('SELECT count(*)::integer AS n FROM card_app.card_publications')).rows[0].n, 2);
  assert.deepEqual((await f.control('SELECT id,fingerprint FROM card_app.card_publications ORDER BY id')).rows,
    [{ id: 'legacy-first', fingerprint: 'old-fingerprint-a' }, { id: 'legacy-second', fingerprint: 'old-fingerprint-b' }]);
  const index = (await f.control("SELECT indexdef FROM pg_indexes WHERE schemaname='card_app' AND indexname='card_publications_canonical_idx'")).rows;
  assert.equal(index.length, 1);
  assert.doesNotMatch(index[0].indexdef, /UNIQUE/);
});

test('Card v2 fingerprint collision rejects different full contents without modifying the old publication', async t => {
  const f = await fixture(t);
  const template = await f.run(() => f.cards.saveTemplate('m', null, BODY));
  const p = (await f.run(() => f.b.bus.read('card_cards_v1_owner_inputs', { merchantId: 'm', mode: 'publish', templateId: template.id, draft: null }))).items[0].publication;
  const valid = publicationIdentity(p.snapshot, p.contact, p.questions, p.cardName);
  const changed = structuredClone(p.snapshot); changed.company.name = '旧损坏内容';
  const wrong = publicationIdentity(changed, p.contact, p.questions, p.cardName);
  await f.control(`INSERT INTO card_app.card_publications(id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,canonical_text,canonical_fingerprint)
    VALUES('conflicting','m',$1,$2,$3::jsonb,$4::jsonb,$5,$6)`, [template.id, publicationFingerprint(valid), JSON.stringify(changed),
    JSON.stringify({ contact: p.contact, questions: p.questions, cardName: p.cardName }), wrong, publicationFingerprint(wrong)]);
  await assert.rejects(() => f.run(() => f.cards.publishCard('m', template.id)), e => e.code === 'card_revision_conflict' && e.status === 500);
  assert.equal((await f.control('SELECT count(*)::integer AS n FROM card_app.shared_cards')).rows[0].n, 0);
});

test('Card selection retains temporarily unavailable references; product cap precedes QR filtering; sync changes active pointers only', async t => {
  const f = await fixture(t);
  const template = await f.run(() => f.cards.saveTemplate('m', null, BODY));
  const original = (await f.control('SELECT selection FROM card_app.card_templates WHERE id=$1', [template.id])).rows[0].selection;
  const old = await f.run(() => f.cards.publishCard('m', template.id));
  await f.control(`INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,active,created_at) VALUES($1,'m',$2,$3,false,'2026-11-20')`, ['I'.repeat(43), template.id, old.revision]);
  await f.run(() => f.content.setProductArchived('m', 'prodA', true));
  assert.deepEqual((await f.run(() => f.cards.refreshTemplate('m', template.id))).categories[0].productIds, ['prodB']);
  assert.deepEqual((await f.control('SELECT selection FROM card_app.card_templates WHERE id=$1', [template.id])).rows[0].selection, original);
  await f.run(() => f.content.setProductArchived('m', 'prodA', false));
  await f.control(`UPDATE card_app.catalog_products SET media_ids='["qr"]' WHERE id='prodA'`);
  await f.control(`UPDATE card_app.merchants SET data_version=data_version+1 WHERE id='m'`);
  const preview = await f.run(() => f.cards.previewCard('m', BODY));
  assert.deepEqual(preview.products, []);
  const synced = await f.run(() => f.cards.syncCards('m', template.id));
  assert.equal(synced.updated, 1);
  const pointers = (await f.control('SELECT card,revision_id,active FROM card_app.shared_cards ORDER BY active')).rows;
  assert.deepEqual(pointers, [{ card: 'I'.repeat(43), revision_id: old.revision, active: false }, { card: old.card, revision_id: synced.revision, active: true }]);
});

test('Card same-envelope replay is stable, remains owner-authorized, and revision source versions fence late writes', async t => {
  const f = await fixture(t);
  const envelope = f.b.newEnvelope();
  const run = fn => f.b.runWithContext({ actor: OWNER, envelope }, fn);
  const first = await run(() => f.cards.saveTemplate('m', null, BODY));
  assert.deepEqual(await run(() => f.cards.saveTemplate('m', null, BODY)), first);
  assert.equal((await f.control('SELECT count(*)::integer AS n FROM card_app.card_templates')).rows[0].n, 1);
  const pubEnvelope = f.b.newEnvelope();
  const pub = fn => f.b.runWithContext({ actor: OWNER, envelope: pubEnvelope }, fn);
  const shared = await pub(() => f.cards.publishCard('m', first.id));
  assert.deepEqual(await pub(() => f.cards.publishCard('m', first.id)), shared);
  await f.control("UPDATE card_app.wechat_sessions SET revoked_at='2026-11-30' WHERE token_digest=$1", [TOKEN]);
  await assert.rejects(() => pub(() => f.cards.publishCard('m', first.id)), e => e.code === 'merchant_session_required');
  assert.equal((await f.control('SELECT count(*)::integer AS n FROM card_app.shared_cards')).rows[0].n, 1);
});

test('Card migration is atomic on late failure and every actual helper/RPC rejects missing service role before null arguments', async t => {
  const f = await fixture(t, { installCards: false });
  const failing = migrations[4].replace('  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)',
    "  RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='SYNTHETIC_CARD_END_FAILURE';\n  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)");
  await assert.rejects(() => f.control(failing), /SYNTHETIC_CARD_END_FAILURE/);
  assert.equal((await f.control("SELECT count(*)::integer AS n FROM pg_proc WHERE proname ~ '^(cards_v1_|card_cards_v1_)'")).rows[0].n, 0);
  await f.control(migrations[4]);
  await f.db.exec('RESET ROLE');
  for (const claim of ['', 'anon', 'authenticated']) {
    await f.db.query("SELECT set_config('request.jwt.claim.role',$1,false)", [claim]);
    for (const fn of [...CARD_HELPER_CONTRACT, ...CARD_RPC_CONTRACT]) {
      const args = fn.arguments.split(',').map(a => `NULL::${a.trim().replace(/^p_\w+\s+/, '')}`).join(',');
      await assert.rejects(() => f.db.query(`SELECT ${fn.schema}.${fn.name}(${args})`), e => e.code === '42501' && e.message === 'CARD_ROLE_REQUIRED');
    }
  }
  for (const role of ['anon', 'authenticated']) {
    const privileged = (await f.db.query(`SELECT count(*)::integer AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE p.proname ~ '^(cards_v1_|card_cards_v1_)' AND has_function_privilege($1,p.oid,'EXECUTE')`, [role])).rows[0].n;
    assert.equal(privileged, 0);
  }
});

test('Card 20000 selected IDs and maximum positive safeInteger cap pass the real SQL transport without truncation', async t => {
  const f = await fixture(t);
  const body = { name: '大选择', sections: { intro: { selected: true } }, categories: [{ categoryId: 'cat',
    productIds: ['prodA', ...Array.from({ length: 19999 }, (_, i) => 'selected' + i)], limit: Number.MAX_SAFE_INTEGER }] };
  assert.ok(Buffer.byteLength(canonicalJson(body), 'utf8') > 128 * 1024);
  const template = await f.run(() => f.cards.saveTemplate('m', null, body));
  assert.equal(template.productCount, 1);
  assert.deepEqual(template.categories[0].productIds, ['prodA']);
  const stored = (await f.control('SELECT selection FROM card_app.card_templates WHERE id=$1', [template.id])).rows[0].selection;
  assert.equal(stored.categories[0].productIds.length, 20000);
  assert.equal(stored.categories[0].limit, Number.MAX_SAFE_INTEGER);
  const published = await f.run(() => f.cards.publishCard('m', template.id));
  assert.equal((await f.pub(() => f.cards.readPublishedCard(published.card))).products.length, 1);
});

test('Card contact, questionnaire, template name and effective UI each create a new immutable tuple while old links retain their data', async t => {
  const f = await fixture(t);
  const template = await f.run(() => f.cards.saveTemplate('m', null, BODY));
  const original = await f.run(() => f.cards.publishCard('m', template.id));
  await f.run(() => f.content.saveContact('m', { ...f.contact, name: '第二联系人' }));
  const contactChanged = await f.run(() => f.cards.publishCard('m', template.id));
  assert.notEqual(contactChanged.revision, original.revision);
  assert.equal((await f.pub(() => f.cards.getPublishedLeadContext(original.card))).contact.name, f.contact.name);
  await f.run(() => f.content.saveQuestionnaire('m', { questions: [{ id: 'testQ', type: 'text', title: '新问题', required: false }] }));
  const questionsChanged = await f.run(() => f.cards.publishCard('m', template.id));
  assert.notEqual(questionsChanged.revision, contactChanged.revision);
  await f.run(() => f.cards.saveTemplate('m', template.id, { ...BODY, name: '新模板名称' }));
  const nameChanged = await f.run(() => f.cards.publishCard('m', template.id));
  assert.notEqual(nameChanged.revision, questionsChanged.revision);
  await f.control(`UPDATE card_app.merchants SET scene_type='personal',ui_config='{"contact":{"questionnaireMode":"off"}}',data_version=data_version+1 WHERE id='m'`);
  const uiChanged = await f.run(() => f.cards.publishCard('m', template.id));
  assert.notEqual(uiChanged.revision, nameChanged.revision);
  const publicCard = await f.pub(() => f.cards.readPublishedCard(uiChanged.card));
  assert.equal(publicCard.sceneType, 'personal'); assert.equal(publicCard.uiConfig.contact.questionnaireMode, 'off');
  assert.equal(publicCard.contact.locked, false); assert.equal(publicCard.contact.name, '第二联系人');
  assert.equal((await f.pub(() => f.cards.readPublishedCard(original.card))).contact.locked, true);
  assert.equal((await f.pub(() => f.cards.getPublishedLeadContext(original.card))).cardName, BODY.name);
});

test('Card no-active sync ignores broken live source in both the lightweight Node path and the SQL early return', async t => {
  const f = await fixture(t);
  const template = await f.run(() => f.cards.saveTemplate('m', null, BODY));
  await f.control("DELETE FROM card_app.merchant_media WHERE id='image'");
  await assert.rejects(() => f.run(() => f.cards.getTemplate('m', template.id)), e => e.code === 'invalid_input');
  const inputs = await f.run(() => f.b.bus.read('card_cards_v1_owner_inputs', { merchantId: 'm', mode: 'sync', templateId: template.id, draft: null }));
  assert.equal(inputs.items[0].source, null); assert.equal(inputs.items[0].publication, null);
  assert.deepEqual(await f.run(() => f.cards.syncCards('m', template.id)), { updated: 0, revision: null });
  const args = { merchantId: 'm', templateId: template.id, expectedDataVersion: 0, expectedTemplateVersion: 0,
    canonicalText: '[]', fingerprint: publicationFingerprint('[]'), revisionId: randomUUID() };
  assert.deepEqual(await f.run(() => f.b.bus.write('card_cards_v1_sync', args)), { updated: 0, revision: null });
  assert.equal((await f.control('SELECT count(*)::integer AS n FROM card_app.card_publications')).rows[0].n, 0);
});

test('Card maximum legal profile capacities survive real PG save, preview, publish, public read and section detail', async t => {
  const f = await fixture(t);
  let nextMedia = 0;
  const mediaIds = [];
  const takeMedia = count => Array.from({ length: count }, () => { const id = 'capacity' + nextMedia++; mediaIds.push(id); return id; });
  const profile = { name: '名'.repeat(100), englishName: 'E'.repeat(100), slogan: '介'.repeat(160), description: '述'.repeat(1000),
    intro: { enabled: true, title: '😀'.repeat(20), mediaIds: takeMedia(20) } };
  const sections = { intro: { selected: true } };
  for (const [section, cap] of [['services', 9], ['series', 20], ['cases', 20], ['qualifications', 1]]) {
    profile[section] = { enabled: true, title: '😀'.repeat(20), items: Array.from({ length: 30 }, (_, i) => ({
      id: section + i, title: '题'.repeat(100), description: '述'.repeat(1000), mediaIds: takeMedia(cap),
    })) };
    sections[section] = { itemIds: profile[section].items.map(item => item.id) };
  }
  assert.equal(mediaIds.length, 1520);
  const productMedia = takeMedia(9);
  await f.control(`INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,objects)
    SELECT id,'m','image','image/png',$2::bigint,pg_catalog.jsonb_build_object('main',pg_catalog.jsonb_build_object(
      'bucket','test-bucket','objectKey','capacity/'||id,'contentType','image/png','bytes',$2::bigint,'sha256',$3::text))
    FROM pg_catalog.jsonb_array_elements_text($1::jsonb) ids(id)`, [JSON.stringify(mediaIds), f.bytes.length, sha(f.bytes)]);
  const savedProfile = await f.run(() => f.content.saveProfile('m', profile));
  assert.equal(savedProfile.slogan.length, 160); assert.equal(savedProfile.assets.length, 1520);
  await f.run(() => f.content.saveProduct('m', 'prodA', { name: '品'.repeat(100), sku: 'S'.repeat(80), description: '述'.repeat(1000),
    categoryId: 'cat', tagIds: ['tag'], mediaIds: productMedia }));
  const body = { name: '模'.repeat(100), sections, categories: [{ categoryId: 'cat', productIds: ['prodA'] }] };
  const template = await f.run(() => f.cards.saveTemplate('m', null, body));
  assert.equal(template.moduleCount, 7); assert.equal(template.productCount, 1);
  const preview = await f.run(() => f.cards.previewCard('m', body));
  assert.equal(preview.company.slogan.length, 160); assert.equal(preview.company.intro.mediaIds.length, 20);
  assert.equal(preview.assets.length, 1529); assert.equal(preview.products[0].mediaIds.length, 9);
  const published = await f.run(() => f.cards.publishCard('m', template.id));
  const publicCard = await f.pub(() => f.cards.readPublishedCard(published.card));
  assert.deepEqual(publicCard, { card: published.card, revision: published.revision, ...preview });
  for (const [section, cap] of [['services', 9], ['series', 20], ['cases', 20], ['qualifications', 1]]) {
    assert.equal(publicCard.company[section].items.length, 30);
    assert.ok(publicCard.company[section].items.every(item => item.mediaIds.length === cap));
    assert.equal(Array.from(publicCard.company[section].title).length, 20);
    const item = await f.pub(() => f.cards.findPublishedSectionItem(published.card, section, profile[section].items[0].id));
    assert.deepEqual(item, profile[section].items[0]);
  }
});

async function publishReplayFixture(t, options) {
  const h = await createBusinessHarness(t, { now: () => NOW, ...options });
  const merchantId = 'r7-' + randomUUID();
  await h.db.query(`INSERT INTO card_app.merchants(id,name,profile) VALUES($1,'R7合成账号',$2::jsonb)`, [merchantId, JSON.stringify({ name: '原资料', description: '' })]);
  await h.db.query(`INSERT INTO card_app.wechat_identities(app_id,open_id,merchant_id) VALUES($1,'r7-open',$2)`, [APP, merchantId]);
  await h.db.query(`INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at) VALUES($1,$2,'r7-open',to_timestamp($3::double precision/1000.0),to_timestamp(($3::double precision+3600000)/1000.0))`, [TOKEN, APP, NOW]);
  const owner = fn => h.runRequest(OWNER, fn);
  const template = await owner(() => h.store.saveTemplate(merchantId, null, { name: 'R7模板' }));
  return { ...h, merchantId, template, owner };
}

test('Card an unknown committed publish followed by a source edit replays only the original hash and does not rebuild', async t => {
  let dropped = false;
  const h = await publishReplayFixture(t, { afterRpc(name) {
    if (name === 'card_cards_v1_publish' && !dropped) { dropped = true; throw new Error('SYNTHETIC_R7_LOST_RESPONSE'); }
  } });
  const envelope = h.newEnvelope();
  const publish = () => h.runWithContext({ actor: OWNER, envelope }, () => h.store.publishCard(h.merchantId, h.template.id));
  await assert.rejects(publish, e => e.code === 'storage_backend_unavailable' && e.status === 503);
  await h.runWithContext({ actor: OWNER, envelope: h.newEnvelope() }, () => h.store.saveCompany(h.merchantId, { name: '另一信封新资料', description: '' }));
  await assert.rejects(publish, e => e.code === 'business_source_changed' && e.status === 409);
  const calls = h.requests.filter(request => request.name === 'card_cards_v1_publish');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].parameters.p_request.requestHash, calls[1].parameters.p_request.requestHash);
  assert.equal(calls[0].parameters.p_request.canonicalText, calls[1].parameters.p_request.canonicalText);
  assert.deepEqual(calls[0].parameters.p_args, calls[1].parameters.p_args);
  assert.equal(h.requests.filter(request => request.name === 'card_cards_v1_owner_inputs').length, 1);
  assert.equal((await h.db.query('SELECT count(*)::integer AS n FROM card_app.card_publications')).rows[0].n, 1);
  assert.equal((await h.db.query('SELECT count(*)::integer AS n FROM card_app.shared_cards')).rows[0].n, 1);
});

test('Card definite source conflicts without an unknown result rebuild at most once', async t => {
  let h, conflicts = 0;
  h = await publishReplayFixture(t, { async beforeRpc(name) {
    if (name !== 'card_cards_v1_publish') return;
    conflicts += 1;
    await h.runWithContext({ actor: OWNER, envelope: h.newEnvelope() }, () => h.store.saveCompany(h.merchantId, { name: '并发资料' + conflicts, description: '' }));
  } });
  await assert.rejects(h.owner(() => h.store.publishCard(h.merchantId, h.template.id)), e => e.code === 'business_source_changed' && e.status === 409);
  const calls = h.requests.filter(request => request.name === 'card_cards_v1_publish');
  assert.equal(calls.length, 2); assert.equal(conflicts, 2);
  assert.notEqual(calls[0].parameters.p_request.requestHash, calls[1].parameters.p_request.requestHash);
  assert.equal(h.requests.filter(request => request.name === 'card_cards_v1_owner_inputs').length, 2);
  assert.equal((await h.db.query('SELECT count(*)::integer AS n FROM card_app.card_publications')).rows[0].n, 0);
});
