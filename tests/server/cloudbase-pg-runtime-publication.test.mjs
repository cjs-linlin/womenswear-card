import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createProductionCardExtension } from '../../src/server/storage/cloudbase-pg/production-card-adapter.mjs';
import { createRuntimeQuery } from '../../src/server/storage/cloudbase-pg/runtime-query.mjs';
import { createRuntimeHarness, seedRuntimeOwner, runtimeTemplate, RUNTIME_NOW, RUNTIME_OWNER } from '../support/cloudbase-pg-runtime-harness.mjs';

async function saved(h, body = runtimeTemplate()) { return h.run(() => h.store.saveTemplate(h.merchantId, '', body)); }
const commit = (h, templateId, handle, operation = 'publish') => h.run(() => h.controls.runWithPublicationOperation(handle,
  () => operation === 'sync' ? h.store.syncCards(h.merchantId, templateId) : h.store.publishCard(h.merchantId, templateId)));

test('durable publication replays its first full result after source change, subsequent sync and process reconstruction', async t => {
  const h = await createRuntimeHarness(t); await seedRuntimeOwner(h); const template = await saved(h);
  const handle = await h.run(() => h.controls.prepare(h.merchantId, template.id, 'publish'));
  const [first, repeated] = await Promise.all([commit(h, template.id, handle), commit(h, template.id, handle)]);
  assert.deepEqual(repeated, first);
  await h.db.query("UPDATE card_app.merchants SET profile=jsonb_set(profile,'{name}','\"新来源\"'),data_version=data_version+1 WHERE id=$1", [h.merchantId]);
  const synced = await h.run(() => h.store.syncCards(h.merchantId, template.id)); assert.equal(synced.updated, 1); assert.notEqual(synced.revision, first.revision);
  assert.deepEqual(await commit(h, template.id, handle), first);
  const restarted = createProductionCardExtension(h.bus, { query: createRuntimeQuery({ bus: h.bus }) });
  const recovered = await h.run(() => restarted.controls.recover(h.merchantId, template.id, 'publish', handle));
  assert.equal(recovered.state, 'committed'); assert.deepEqual(recovered.result, first);
  await h.db.query(`INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at) VALUES($1,$2,'runtime-open',$3,$4)`, ['b'.repeat(64), RUNTIME_OWNER.appId, new Date(RUNTIME_NOW), new Date(RUNTIME_NOW + 86400000)]);
  assert.deepEqual((await h.runtime.runWithContext({ actor: { ...RUNTIME_OWNER, tokenDigest: 'b'.repeat(64) } },
    () => restarted.controls.recover(h.merchantId, template.id, 'publish', handle))).result, first);
  await h.db.query('UPDATE card_app.merchants SET enabled=false WHERE id=$1', [h.merchantId]);
  await assert.rejects(h.run(() => restarted.controls.recover(h.merchantId, template.id, 'publish', handle)), error => error.status === 403);
});

test('abort and commit share a fence; missing recover remains unresolved; foreign hashes and actions conflict', async t => {
  const h = await createRuntimeHarness(t); await seedRuntimeOwner(h); const template = await saved(h);
  const handle = await h.run(() => h.controls.prepare(h.merchantId, template.id, 'publish'));
  assert.equal((await h.run(() => h.controls.abort(h.merchantId, template.id, 'publish', handle))).state, 'aborted');
  await assert.rejects(commit(h, template.id, handle), error => error.code === 'runtime_operation_sealed');
  assert.equal((await h.db.query('SELECT count(*)::int n FROM card_app.shared_cards')).rows[0].n, 0);
  await assert.rejects(h.run(() => h.controls.recover(h.merchantId, template.id, 'sync', handle)), error => error.code === 'idempotency_conflict');
  await assert.rejects(h.run(() => h.controls.recover(h.merchantId, template.id, 'publish', { ...handle, intentHash: 'f'.repeat(64) })), error => error.code === 'idempotency_conflict');
  assert.deepEqual(await h.run(() => h.controls.recover(h.merchantId, template.id, 'publish', { ...handle, operationId: randomUUID() })), { state: 'unresolved' });
  const good = await h.run(() => h.controls.prepare(h.merchantId, template.id, 'publish'));
  const first = await commit(h, template.id, good);
  assert.deepEqual((await h.run(() => h.controls.abort(h.merchantId, template.id, 'publish', good))).result, first);
});

test('unknown committed response is reconciled without new intent or publication', async t => {
  let lost = false;
  const h = await createRuntimeHarness(t, { afterRpc(name) { if (name === 'card_cards_v2_commit' && !lost) { lost = true; throw new Error('synthetic response loss'); } } });
  await seedRuntimeOwner(h); const template = await saved(h);
  const result = await h.run(() => h.store.publishCard(h.merchantId, template.id)); assert.ok(result.card);
  assert.equal(h.requests.filter(value => value.name === 'card_cards_v2_prepare').length, 1);
  assert.equal(h.requests.filter(value => value.name === 'card_cards_v2_commit').length, 1);
  assert.equal(h.requests.filter(value => value.name === 'card_cards_v2_recover').length, 1);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM card_app.operation_requests WHERE operation='card_cards_v2_intent'")).rows[0].n, 1);
});

test('prepare retries freeze the first intent and source conflicts leave no revision or share', async t => {
  const h = await createRuntimeHarness(t); await seedRuntimeOwner(h); const template = await saved(h);
  const seed = { operationId: randomUUID(), issuedAtMs: RUNTIME_NOW };
  const first = await h.run(() => h.controls.prepare(h.merchantId, template.id, 'publish', seed));
  await h.db.query('UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=$1', [h.merchantId]);
  const repeated = await h.run(() => h.controls.prepare(h.merchantId, template.id, 'publish', seed)); assert.deepEqual(repeated, first);
  await assert.rejects(commit(h, template.id, first), error => error.code === 'business_source_changed');
  assert.equal((await h.db.query('SELECT count(*)::int n FROM card_app.card_publications')).rows[0].n, 0);
  assert.equal((await h.run(() => h.controls.recover(h.merchantId, template.id, 'publish', first))).state, 'prepared');
  await h.run(() => h.controls.abort(h.merchantId, template.id, 'publish', first));
  const fresh = await h.run(() => h.controls.prepare(h.merchantId, template.id, 'publish')); await commit(h, template.id, fresh);
  const rows = (await h.db.query("SELECT result,octet_length(result::text) bytes FROM card_app.operation_requests WHERE operation='card_cards_v2_intent'")).rows;
  assert.ok(rows.every(row => row.bytes < 8192 && !JSON.stringify(row.result).includes('canonicalText') && !JSON.stringify(row.result).includes('合成联系人')));
});

test('sync without active shares does not read unrelated damaged profile data', async t => {
  const h = await createRuntimeHarness(t); await seedRuntimeOwner(h); const template = await saved(h);
  await h.db.query("UPDATE card_app.merchants SET profile='{\"name\":null}',data_version=data_version+1 WHERE id=$1", [h.merchantId]);
  const result = await h.run(() => h.store.syncCards(h.merchantId, template.id)); assert.deepEqual(result, { updated: 0, revision: null });
  const queries = h.requests.filter(value => value.name === 'card_runtime_v1_query').slice(-1);
  assert.equal(queries[0].parameters.p_args.dataset, 'owner_manifest');
});

test('late transaction failure rolls revision, share and committed result back together', async t => {
  const h = await createRuntimeHarness(t); await seedRuntimeOwner(h); const template = await saved(h);
  const handle = await h.run(() => h.controls.prepare(h.merchantId, template.id, 'publish'));
  await h.db.exec(`CREATE FUNCTION public.runtime_test_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.operation='card_cards_v2_intent' AND NEW.result->>'state'='committed' THEN PERFORM card_app.business_v1_raise_error('business_source_changed','default'); END IF; RETURN NEW; END $$;
    CREATE TRIGGER runtime_test_failure BEFORE UPDATE ON card_app.operation_requests FOR EACH ROW EXECUTE FUNCTION public.runtime_test_failure();`);
  await assert.rejects(commit(h, template.id, handle), error => error.code === 'business_source_changed');
  assert.equal((await h.db.query('SELECT count(*)::int n FROM card_app.card_publications')).rows[0].n, 0);
  assert.equal((await h.db.query('SELECT count(*)::int n FROM card_app.shared_cards')).rows[0].n, 0);
  assert.equal((await h.run(() => h.controls.recover(h.merchantId, template.id, 'publish', handle))).state, 'prepared');
});

test('24-hour commit age and 48-hour terminal retention prevent resurrection after sweep', async t => {
  let now = RUNTIME_NOW;
  const h = await createRuntimeHarness(t, { now: () => now }); await seedRuntimeOwner(h); const template = await saved(h);
  const handle = await h.run(() => h.controls.prepare(h.merchantId, template.id, 'publish'));
  now += 86400000;
  await assert.rejects(commit(h, template.id, handle), error => error.code === 'runtime_operation_expired');
  assert.deepEqual(await h.service(() => h.controls.sweep()), { sealed: 1, removed: 0 });
  assert.equal((await h.run(() => h.controls.recover(h.merchantId, template.id, 'publish', handle))).state, 'aborted');
  now += 86400000;
  assert.deepEqual(await h.service(() => h.controls.sweep()), { sealed: 0, removed: 1 });
  assert.deepEqual(await h.run(() => h.controls.recover(h.merchantId, template.id, 'publish', handle)), { state: 'unresolved' });
  await assert.rejects(commit(h, template.id, handle), error => error.code === 'runtime_operation_expired');
  await assert.rejects(h.run(() => h.controls.prepare(h.merchantId, template.id, 'publish', { operationId: handle.operationId, issuedAtMs: handle.issuedAtMs })), error => error.code === 'runtime_operation_expired');
});

test('template small receipt survives response loss and same-envelope replay without recomputing v1 inputs', async t => {
  let lost = false;
  const h = await createRuntimeHarness(t, { afterRpc(name) { if (name === 'card_cards_v2_template_write' && !lost) { lost = true; throw new Error('lost'); } } });
  await seedRuntimeOwner(h); const envelope = h.runtime.newEnvelope();
  const run = fn => h.runtime.runWithContext({ actor: RUNTIME_OWNER, envelope }, fn);
  await assert.rejects(run(() => h.store.saveTemplate(h.merchantId, '', runtimeTemplate())));
  const result = await run(() => h.store.saveTemplate(h.merchantId, '', runtimeTemplate())); assert.ok(result.id);
  assert.equal((await h.db.query('SELECT version FROM card_app.card_templates')).rows[0].version, 0);
  assert.ok(h.requests.filter(value => value.name === 'card_cards_v2_template_write').every(value => value.parameters.p_request));
  assert.ok(h.requests.every(value => !['card_cards_v1_owner_inputs', 'card_cards_v1_template_save', 'card_cards_v1_template_refresh', 'card_cards_v1_publish', 'card_cards_v1_sync'].includes(value.name)));
});

test('production v2 publication reuses equivalent active legacy revision and its historical link', async t => {
  const h = await createRuntimeHarness(t); await seedRuntimeOwner(h); const template = await saved(h);
  const original = await h.run(() => h.store.publishCard(h.merchantId, template.id));
  await h.db.query("UPDATE card_app.card_publications SET fingerprint='legacy-synthetic' WHERE id=$1", [original.revision]);
  const repeated = await h.run(() => h.store.publishCard(h.merchantId, template.id));
  assert.deepEqual(repeated, original);
  assert.equal((await h.db.query('SELECT count(*)::int n FROM card_app.card_publications')).rows[0].n, 1);
});

test('sync updates every active link atomically and replays the first update count', async t => {
  const h = await createRuntimeHarness(t); await seedRuntimeOwner(h); const template = await saved(h);
  const published = await h.run(() => h.store.publishCard(h.merchantId, template.id));
  await h.db.query(`INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at)
    SELECT $1,merchant_id,template_id,revision_id,created_at FROM card_app.shared_cards WHERE card=$2`, ['z'.repeat(43), published.card]);
  await h.db.query('UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=$1', [h.merchantId]);
  const handle = await h.run(() => h.controls.prepare(h.merchantId, template.id, 'sync'));
  // A source version alone does not change canonical content or an existing revision.
  const result = await commit(h, template.id, handle, 'sync'); assert.deepEqual(result, { updated: 0, revision: published.revision });
  await h.db.query("UPDATE card_app.merchants SET profile=jsonb_set(profile,'{name}','\"第二版\"'),data_version=data_version+1 WHERE id=$1", [h.merchantId]);
  const next = await h.run(() => h.controls.prepare(h.merchantId, template.id, 'sync'));
  const changed = await commit(h, template.id, next, 'sync'); assert.equal(changed.updated, 2);
  assert.deepEqual(await commit(h, template.id, next, 'sync'), changed);
  const revisions = (await h.db.query('SELECT DISTINCT revision_id FROM card_app.shared_cards WHERE active')).rows;
  assert.deepEqual(revisions, [{ revision_id: changed.revision }]);
});
