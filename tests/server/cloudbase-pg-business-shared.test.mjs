import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { createBusinessBus, businessDigest } from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import { BUSINESS_EXTENSION_ERROR_TUPLES, decodeApplicationError } from '../../src/server/storage/cloudbase-pg/business-errors.mjs';
import { decodeBusinessError } from '../../src/server/storage/cloudbase-pg/error-protocol.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';

const descriptor = (name, effect) => ({ name, effect, retry: 'none', maxResponseBytes: 1024 * 1024,
  allow204: false, allowNull: false, allowArray: false, allowScalar: false,
  validateResult: value => value !== null && typeof value === 'object' && !Array.isArray(value) });
const descriptors = [descriptor('card_business_test_read', 'read'), descriptor('card_business_test_write', 'write')];
const actorA = { kind: 'owner', appId: 'wx1111111111111111', tokenDigest: 'a'.repeat(64) };
const actorB = { kind: 'admin', epoch: 'e'.repeat(43), tokenDigest: 'b'.repeat(64) };
const closed = error => error.code === 'storage_closed' && error.status === 503;

test('application decoder adds only exact finite tuples and keeps the old decoder closed', () => {
  for (const tuple of BUSINESS_EXTENSION_ERROR_TUPLES) {
    const payload = { code: `DATABASE_PT${tuple.status}`, message: 'CARD_ERROR_V1:' + JSON.stringify({ code: tuple.code, messageKey: tuple.messageKey }) };
    const error = decodeApplicationError({ status: tuple.status, payload });
    assert.equal(error.constructor, MerchantStoreError);
    assert.equal(error.code, tuple.code);
    assert.equal(error.message, tuple.message);
    assert.equal(decodeBusinessError({ status: tuple.status, payload }), null);
    assert.equal(decodeApplicationError({ status: tuple.status + 1, payload }), null);
    assert.equal(decodeApplicationError({ status: tuple.status, payload: { ...payload, message: payload.message.slice(0, -1) + ',"private":"secret"}' } }), null);
  }
  assert.equal(decodeApplicationError({ status: 400, payload: { code: 'DATABASE_PT400', message: 'CARD_ERROR_V1:{"code":"business_rpc_invalid","code":"business_rpc_invalid","messageKey":"default"}' } }), null);
});

test('business scopes isolate parallel actors, restore nested actors and preserve an explicit envelope', async () => {
  const calls = [];
  const control = createBusinessBus({ descriptors, client: { async rpc(name, parameters) {
    await new Promise(resolve => setImmediate(resolve));
    calls.push({ name, parameters });
    return { actor: parameters.p_context.actor, args: parameters.p_args };
  } } });
  const e = control.newEnvelope();
  await Promise.all([
    control.runWithContext({ actor: actorA, envelope: e }, async () => {
      assert.strictEqual(control.bus.newEnvelope(), e);
      await control.bus.write('card_business_test_write', { b: 2, a: 1 });
      await control.runWithContext({ actor: actorB }, () => control.bus.read('card_business_test_read', {}));
      const restored = await control.bus.read('card_business_test_read', {});
      assert.deepEqual(restored.actor, actorA);
    }),
    control.runWithContext({ actor: actorB }, () => control.bus.read('card_business_test_read', {})),
  ]);
  const wire = calls.find(call => call.name === 'card_business_test_write').parameters;
  assert.equal(wire.p_request.requestId, e.requestId);
  assert.equal(wire.p_request.requestHash, businessDigest(wire.p_request.canonicalText));
  assert.equal(wire.p_request.canonicalText.includes(e.token), false);
  assert.equal(wire.p_request.canonicalText.includes(e.inviteCode), false);
  assert.equal(typeof wire.p_context.clockSampleMs, 'number');
  assert.equal(control.bus.id(e, 'question:0'), control.bus.id(e, 'question:0'));
  assert.notEqual(control.bus.id(e, 'question:0'), control.bus.id(e, 'question:1'));
  let created = 0;
  assert.equal(control.bus.memo(e, 'sealed', () => ++created), 1);
  assert.equal(control.bus.memo(e, 'sealed', () => ++created), 1);
  await control.close();
});

test('business bus rejects accessors without running them, waits for in-flight work, and closes once', async () => {
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const control = createBusinessBus({ descriptors, client: { rpc: async () => { await waiting; return { ok: true }; } } });
  let getterCalls = 0;
  const input = Object.defineProperty({}, 'value', { enumerable: true, get() { getterCalls++; return 'unsafe'; } });
  await assert.rejects(control.bus.read('card_business_test_read', input), error => error.code === 'business_rpc_invalid');
  assert.equal(getterCalls, 0);
  const pending = control.bus.read('card_business_test_read', {});
  const closing = control.close();
  assert.strictEqual(control.close(), closing);
  await assert.rejects(control.bus.read('card_business_test_read', {}), closed);
  release();
  assert.deepEqual(await pending, { ok: true });
  await closing;
});

test('Blob reads return actual isolated bytes and reject missing or corrupt metadata', async () => {
  const bytes = Buffer.from('synthetic-private-object');
  const ref = { bucket: 'fixture-memory', objectKey: 'test/main', contentType: 'image/png', bytes: bytes.length, sha256: businessDigest(bytes) };
  const control = createBusinessBus({ descriptors, client: { rpc: async () => ({}) }, blobStore: { get: async () => ({ bytes, contentType: ref.contentType }) } });
  const result = await control.bus.readBlob(ref);
  assert.deepEqual(result.bytes, bytes);
  assert.notStrictEqual(result.bytes, bytes);
  await assert.rejects(control.bus.readBlob({ ...ref, sha256: '0'.repeat(64) }), error => error.code === 'storage_backend_unavailable');
  await control.close();
  const absent = createBusinessBus({ descriptors, client: { rpc: async () => ({}) } });
  await assert.rejects(absent.bus.readBlob(ref), error => error.code === 'blob_store_unavailable');
  await absent.close();
});

async function sharedDatabase(t) {
  const modulePath = process.env.CARD_PGLITE_MODULE ?? fileURLToPath(new URL('../../.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url));
  const { PGlite } = await import(pathToFileURL(modulePath));
  const db = new PGlite(); t.after(() => db.close());
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth; CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claim.role',true),'') $$; GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role; GRANT EXECUTE ON FUNCTION auth.role() TO anon,authenticated,service_role;");
  for (const file of ['20261130093226_card_foundation.sql', '20261130113000_card_identity.sql', '20261130120000_card_business_shared.sql']) {
    await db.exec(await readFile(new URL('../../cloudbase/migrations/' + file, import.meta.url), 'utf8'));
  }
  return db;
}

test('new SQL helper supports public-scoped requests beyond 128 KiB, hashes exact bytes and caches only references', async t => {
  const db = await sharedDatabase(t);
  const control = createBusinessBus({ descriptors, client: { rpc: async () => ({}) } });
  t.after(control.close);
  const e = control.newEnvelope();
  const ctx = { actor: { kind: 'public' }, nowMs: Date.now(), clockSampleMs: Date.now() };
  const op = 'card_business_test_write', args = { value: '中文'.repeat(30000) }, scope = 'business:visitor-create:test:' + businessDigest(e.token);
  const canonicalText = JSON.stringify({ v: 1, operation: op, actor: ctx.actor, args, issuedAtMs: e.issuedAtMs });
  assert.ok(Buffer.byteLength(canonicalText) > 131072);
  const request = { requestId: e.requestId, issuedAtMs: e.issuedAtMs, canonicalText, requestHash: businessDigest(canonicalText) };
  const service = fn => db.transaction(async tx => {
    await tx.exec("SET LOCAL ROLE service_role; SELECT set_config('request.jwt.claim.role','service_role',true);");
    return fn(tx);
  });
  const readRequest = (tx, r = request) => tx.query('SELECT card_app.business_v1_request($1::jsonb,$2,$3::jsonb,$4::jsonb,$5,2097152) AS value', [JSON.stringify(ctx), op, JSON.stringify(args), JSON.stringify(r), scope]);
  assert.equal((await service(tx => readRequest(tx))).rows[0].value, null);
  await service(tx => tx.query('SELECT card_app.business_v1_complete($1,$2,$3::jsonb,$4::jsonb,clock_timestamp())', [scope, op, JSON.stringify(request), '{"leadId":"synthetic-lead"}']));
  assert.deepEqual((await service(tx => readRequest(tx))).rows[0].value, { leadId: 'synthetic-lead' });
  await assert.rejects(service(tx => readRequest(tx, { ...request, requestHash: '0'.repeat(64) })), error => error.code === 'PT400');
  const another = { ...request, requestId: '10000000-0000-4000-a000-000000000001' };
  await assert.rejects(service(tx => tx.query('SELECT card_app.business_v1_complete($1,$2,$3::jsonb,$4::jsonb,clock_timestamp())', [scope, op, JSON.stringify(another), '{"answers":{"private":"value"}}'])), error => error.code === 'PT400');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_app.operation_requests')).rows[0].n, 1);
  await db.query('DELETE FROM card_app.operation_requests WHERE scope=$1 AND request_id=$2', [scope, request.requestId]);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM card_app.operation_requests')).rows[0].n, 0);
  await assert.rejects(db.transaction(async tx => {
    await tx.exec("SET LOCAL ROLE service_role; SELECT set_config('request.jwt.claim.role','anon',true);");
    await tx.query("SELECT card_app.business_v1_raise_error('business_rpc_invalid','default')");
  }), error => error.code === '42501');
});
