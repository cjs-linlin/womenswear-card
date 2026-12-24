import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { createPgGateway, loadRpcFunctions } from '../../src/server/selfhost/pg-gateway.mjs';
import { parseCloudbasePgConfig } from '../../src/server/storage/cloudbase-pg/config.mjs';
import { createCloudbasePgClient } from '../../src/server/storage/cloudbase-pg/client.mjs';
import { decodeRuntimeError } from '../../src/server/storage/cloudbase-pg/runtime-errors.mjs';
import { StorageConfigurationError } from '../../src/server/storage/errors.mjs';

// Mandatory gate: missing PGlite fails instead of skipping.
const modulePath = process.env.CARD_PGLITE_MODULE
  ?? fileURLToPath(new URL('../../.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url));
const { PGlite } = await import(pathToFileURL(modulePath));
const TOKEN = '0123456789abcdef0123456789abcdef0123456789abcdef';
const AUTH_SQL = await readFile(new URL('../../deploy/selfhost/pg-init/00-auth.sql', import.meta.url), 'utf8');
const STORAGE_SQL = await readFile(new URL('../../deploy/selfhost/pg-init/05-storage.sql', import.meta.url), 'utf8');
const STORAGE_SYNC_SQL = await readFile(new URL('../../deploy/selfhost/pg-init/20-storage-sync.sql', import.meta.url), 'utf8');

const descriptors = [
  { name: 'card_test_echo', effect: 'read', retry: 'none', maxResponseBytes: 1024 * 1024, allow204: false, allowNull: false, allowArray: false, allowScalar: false,
    validateResult: v => v !== null && typeof v === 'object' && !Array.isArray(v) },
  { name: 'card_test_write', effect: 'write', retry: 'none', maxResponseBytes: 1024 * 1024, allow204: false, allowNull: false, allowArray: false, allowScalar: false,
    validateResult: v => v !== null && typeof v === 'object' && !Array.isArray(v) },
  { name: 'card_test_fail', effect: 'write', retry: 'none', maxResponseBytes: 1024 * 1024, allow204: false, allowNull: false, allowArray: false, allowScalar: false,
    validateResult: v => v !== null && typeof v === 'object' },
  { name: 'card_test_rollback', effect: 'write', retry: 'none', maxResponseBytes: 1024 * 1024, allow204: false, allowNull: false, allowArray: false, allowScalar: false,
    validateResult: v => v !== null && typeof v === 'object' },
];

async function setup(t) {
  const db = new PGlite();
  await db.exec(AUTH_SQL);
  await db.exec(STORAGE_SQL);
  await db.exec(`
    CREATE TABLE public.gateway_test_rows (id text PRIMARY KEY);
    GRANT SELECT, INSERT, DELETE ON public.gateway_test_rows TO service_role;

    CREATE FUNCTION public.card_test_echo(p_context jsonb, p_args jsonb) RETURNS jsonb
      LANGUAGE sql STABLE AS $$
      SELECT jsonb_build_object('role', auth.role(), 'currentUser', current_user, 'sessionUser', session_user,
        'args', p_args, 'context', p_context)
    $$;
    REVOKE EXECUTE ON FUNCTION public.card_test_echo(jsonb, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.card_test_echo(jsonb, jsonb) TO service_role;

    CREATE FUNCTION public.card_test_write(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
      LANGUAGE sql STABLE AS $$
      SELECT jsonb_build_object('role', auth.role(), 'args', p_args, 'request', p_request)
    $$;
    REVOKE EXECUTE ON FUNCTION public.card_test_write(jsonb, jsonb, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.card_test_write(jsonb, jsonb, jsonb) TO service_role;

    CREATE FUNCTION public.card_test_fail(p_context jsonb, p_args jsonb) RETURNS jsonb
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION USING ERRCODE = 'PT409',
          MESSAGE = 'CARD_ERROR_V1:{"code":"business_source_changed","messageKey":"default"}';
      END
    $$;
    REVOKE EXECUTE ON FUNCTION public.card_test_fail(jsonb, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.card_test_fail(jsonb, jsonb) TO service_role;

    CREATE FUNCTION public.card_test_rollback(p_context jsonb, p_args jsonb) RETURNS jsonb
      LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO public.gateway_test_rows(id) VALUES ('should-roll-back');
        RAISE EXCEPTION USING ERRCODE = 'PT400',
          MESSAGE = 'CARD_ERROR_V1:{"code":"business_rpc_invalid","messageKey":"default"}';
      END
    $$;
    REVOKE EXECUTE ON FUNCTION public.card_test_rollback(jsonb, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.card_test_rollback(jsonb, jsonb) TO service_role;
  `);
  await db.exec(STORAGE_SYNC_SQL);
  const client = { async query(sql, params) { return db.query(sql, params); }, release() {} };
  const pool = { async connect() { return client; }, async query(sql, params) { return db.query(sql, params); } };
  const functions = await loadRpcFunctions(pool);
  const gateway = createPgGateway({ token: TOKEN, pool, functions, logger: { warn() {} } });
  const server = createServer((request, response) => { gateway.handle(request, response).catch(() => {}); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await db.close(); });
  const environment = {
    CARD_SELFHOST_MODE: '1', CARD_CLOUDBASE_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438',
    CARD_CLOUDBASE_REGION: 'ap-shanghai', CARD_CLOUDBASE_BASE_URL: baseUrl, CARD_CLOUDBASE_APIKEY: TOKEN,
  };
  const rpcClient = createCloudbasePgClient({ environment, rpcDescriptors: descriptors, businessErrorDecoder: decodeRuntimeError, timeoutMs: 10_000 });
  const post = (name, body, token = TOKEN) => fetch(`${baseUrl}/v1/rdb/rest/rpc/${name}`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { db, baseUrl, environment, rpcClient, post };
}

test('gateway rejects missing or invalid bearer tokens with 401 before touching the database', async t => {
  const h = await setup(t);
  const payload = { p_context: { a: 1 }, p_args: { operation: 'x' } };
  let response = await fetch(`${h.baseUrl}/v1/rdb/rest/rpc/card_test_echo`, { method: 'POST', body: JSON.stringify(payload) });
  assert.equal(response.status, 401);
  let body = await response.json();
  assert.equal(body.code, 'MISSING_CREDENTIALS');
  response = await fetch(`${h.baseUrl}/v1/rdb/rest/rpc/card_test_echo`, {
    method: 'POST', headers: { Authorization: `Bearer ${'x'.repeat(TOKEN.length)}` }, body: JSON.stringify(payload),
  });
  assert.equal(response.status, 401);
  body = await response.json();
  assert.equal(body.code, 'INVALID_CREDENTIALS');
  response = await fetch(`${h.baseUrl}/v1/rdb/rest/rpc/card_test_echo`, {
    method: 'POST', headers: { Authorization: `Basic ${TOKEN}` }, body: JSON.stringify(payload),
  });
  assert.equal(response.status, 401);
  // Tampered JWT-shaped CloudBase key must not be accepted either.
  const forged = ['{}', JSON.stringify({ role: 'service_role' }), 'sig'].map(v => Buffer.from(v).toString('base64url')).join('.');
  response = await h.post('card_test_echo', payload, forged);
  assert.equal(response.status, 401);
});

test('gateway runs each RPC in a transaction as service_role with request.jwt.claims and passes jsonb args', async t => {
  const h = await setup(t);
  const pContext = { actor: { kind: 'service' }, nowMs: 1766550000000, note: '中文上下文' };
  const pArgs = { operation: 'readiness', input: { nested: [1, 2, { k: '值' }] }, merchantId: null };
  const result = await h.rpcClient.rpc('card_test_echo', { p_context: pContext, p_args: pArgs });
  assert.equal(result.role, 'service_role', 'auth.role() must resolve to service_role');
  assert.equal(result.currentUser, 'service_role', 'SQL runs under SET LOCAL ROLE service_role');
  assert.equal(result.sessionUser, 'postgres', 'session user stays the gateway connection user');
  assert.deepEqual(result.args, pArgs);
  assert.deepEqual(result.context, pContext);

  const pRequest = { requestId: '11111111-1111-4111-8111-111111111111', issuedAtMs: 1766550000000, canonicalText: '{"v":1}', requestHash: '0'.repeat(64) };
  const write = await h.rpcClient.rpc('card_test_write', { p_context: pContext, p_args: pArgs, p_request: pRequest });
  assert.equal(write.role, 'service_role');
  assert.deepEqual(write.request, pRequest);
  const nullable = await h.rpcClient.rpc('card_test_write', { p_context: pContext, p_args: pArgs, p_request: null });
  assert.equal(nullable.request, null);
});

test('gateway maps PT business errors to the exact HTTP status and payload and rolls the transaction back', async t => {
  const h = await setup(t);
  const response = await h.post('card_test_fail', { p_context: {}, p_args: {} });
  assert.equal(response.status, 409);
  const payload = await response.json();
  assert.equal(payload.code, 'PT409');
  assert.equal(payload.message, 'CARD_ERROR_V1:{"code":"business_source_changed","messageKey":"default"}');
  assert.match(payload.requestId, /^[0-9a-f-]{36}$/);
  const decoded = decodeRuntimeError({ status: 409, payload });
  assert.equal(decoded?.code, 'business_source_changed');
  assert.equal(decoded?.status, 409);

  await assert.rejects(() => h.rpcClient.rpc('card_test_fail', { p_context: {}, p_args: {} }),
    error => error.code === 'business_source_changed' && error.status === 409);

  await assert.rejects(() => h.rpcClient.rpc('card_test_rollback', { p_context: {}, p_args: {} }),
    error => error.code === 'business_rpc_invalid' && error.status === 400);
  const rows = await h.db.query('SELECT count(*)::int AS n FROM public.gateway_test_rows');
  assert.equal(rows.rows[0].n, 0, 'the INSERT before the business error must be rolled back');
});

test('gateway rejects unknown, malformed and non-POST RPC requests without executing SQL', async t => {
  const h = await setup(t);
  let response = await h.post('card_not_defined', { p_context: {}, p_args: {} });
  assert.equal(response.status, 404);
  assert.equal((await response.json()).code, 'DATABASE_PGRST202');
  response = await h.post('pg_sleep', { p_context: {}, p_args: {} });
  assert.equal(response.status, 400);
  response = await h.post("card_test_echo'--", { p_context: {}, p_args: {} });
  assert.equal(response.status, 400);
  response = await h.post('card_test_echo%3Bdrop', { p_context: {}, p_args: {} });
  assert.equal(response.status, 400);
  response = await fetch(`${h.baseUrl}/v1/rdb/rest/rpc/card_test_echo`, { method: 'GET', headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal(response.status, 405);
  response = await fetch(`${h.baseUrl}/v1/rdb/rest/table/card_app.merchants`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: '{}' });
  assert.equal(response.status, 404);

  response = await h.post('card_test_echo', { p_args: {} });
  assert.equal(response.status, 400);
  response = await h.post('card_test_echo', { p_context: {}, p_args: {}, extra: 1 });
  assert.equal(response.status, 400);
  response = await h.post('card_test_echo', { p_context: {}, p_args: {}, p_request: { a: 1 } });
  assert.equal(response.status, 400, '2-arg RPC refuses a non-null p_request');
  response = await h.post('card_test_write', { p_context: {}, p_args: {} });
  assert.equal(response.status, 400, '3-arg RPC requires p_request key (null allowed)');
  response = await fetch(`${h.baseUrl}/v1/rdb/rest/rpc/card_test_echo`, {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: '{not-json',
  });
  assert.equal(response.status, 400);
});

test('internal storage-sync route mirrors upload metadata into storage.objects and enforces the service_role guard', async t => {
  const h = await setup(t);
  const sync = (body, token = TOKEN) => fetch(`${h.baseUrl}/internal/storage-sync`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const bucket = await h.db.query("SELECT id, public, file_size_limit FROM storage.buckets WHERE id='card-business-private'");
  assert.equal(bucket.rows[0].public, false);
  assert.equal(Number(bucket.rows[0].file_size_limit), 18 * 1024 * 1024);
  const objectKey = 'business/v1/merchant/m-1/asset-1/main';
  const put = await sync({ action: 'put', bucket: 'card-business-private', objectKey, bytes: 128, contentType: 'image/png',
    createdAtMs: Date.now(), id: '11111111-1111-4111-8111-111111111111' });
  assert.equal(put.status, 200);
  assert.deepEqual(await put.json(), { ok: true });
  let row = await h.db.query('SELECT metadata, created_at FROM storage.objects WHERE bucket_id=$1 AND name=$2', ['card-business-private', objectKey]);
  assert.equal(row.rows.length, 1);
  assert.deepEqual(row.rows[0].metadata, { size: 128, mimetype: 'image/png' });
  // Idempotent retry updates metadata without inserting a duplicate row.
  const retry = await sync({ action: 'put', bucket: 'card-business-private', objectKey, bytes: 256, contentType: 'image/jpeg',
    createdAtMs: Date.now(), id: '22222222-2222-4222-8222-222222222222' });
  assert.equal(retry.status, 200);
  row = await h.db.query(`SELECT count(*)::int AS n, min(metadata->>'size') AS size FROM storage.objects WHERE bucket_id=$1 AND name=$2`, ['card-business-private', objectKey]);
  assert.equal(row.rows[0].n, 1);
  assert.equal(row.rows[0].size, '256');
  // Missing/wrong token and invalid metadata are rejected.
  assert.equal((await sync({ action: 'delete', bucket: 'card-business-private', objectKey }, 'x'.repeat(TOKEN.length))).status, 401);
  assert.equal((await sync({ action: 'drop', bucket: 'card-business-private', objectKey })).status, 400);
  for (const args of [
    { action: 'put', bucket: 'other-bucket', objectKey, bytes: 1, contentType: 'image/png', createdAtMs: Date.now(), id: '33333333-3333-4333-8333-333333333333' },
    { action: 'put', bucket: 'card-business-private', objectKey: 'business/v1/merchant/../main', bytes: 1, contentType: 'image/png', createdAtMs: Date.now(), id: '33333333-3333-4333-8333-333333333333' },
    { action: 'put', bucket: 'card-business-private', objectKey, bytes: 0, contentType: 'image/png', createdAtMs: Date.now(), id: '33333333-3333-4333-8333-333333333333' },
  ]) {
    assert.equal((await sync(args)).status, 400);
  }
  const remove = await sync({ action: 'delete', bucket: 'card-business-private', objectKey });
  assert.equal(remove.status, 200);
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM storage.objects')).rows[0].n, 0);
  // The sync helper lives outside public.card_* (readiness asserts exact manifests).
  const publicCard = await h.db.query("SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~ '^card_'");
  assert.equal(publicCard.rows[0].n, 4, 'only the 4 test RPCs; the sync helper lives in the selfhost schema');
  // Without auth.role() = service_role the SQL helper itself refuses.
  await assert.rejects(() => h.db.query('SELECT selfhost.storage_sync_v1($1::jsonb)',
    [JSON.stringify({ action: 'delete', bucket: 'card-business-private', objectKey })]), error => error.code === '42501');
});

test('selfhost config mode is explicit and fail-closed; default CloudBase validation is unchanged', () => {
  const base = { CARD_CLOUDBASE_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438', CARD_CLOUDBASE_REGION: 'ap-shanghai' };
  const selfhost = parseCloudbasePgConfig({ ...base, CARD_SELFHOST_MODE: '1', CARD_CLOUDBASE_BASE_URL: 'http://pg-gateway:8080', CARD_CLOUDBASE_APIKEY: TOKEN });
  assert.deepEqual(selfhost, { envId: base.CARD_CLOUDBASE_ENV_ID, region: base.CARD_CLOUDBASE_REGION,
    baseUrl: 'http://pg-gateway:8080', apiKey: TOKEN, selfhost: true });
  assert.ok(Object.isFrozen(selfhost));

  const reject = environment => assert.throws(() => parseCloudbasePgConfig(environment), StorageConfigurationError);
  reject({ ...base, CARD_CLOUDBASE_BASE_URL: 'http://pg-gateway:8080', CARD_CLOUDBASE_APIKEY: TOKEN });
  reject({ ...base, CARD_SELFHOST_MODE: 'yes', CARD_CLOUDBASE_BASE_URL: 'http://pg-gateway:8080', CARD_CLOUDBASE_APIKEY: TOKEN });
  reject({ ...base, CARD_SELFHOST_MODE: '1', CARD_CLOUDBASE_BASE_URL: 'http://pg-gateway:8080/path', CARD_CLOUDBASE_APIKEY: TOKEN });
  reject({ ...base, CARD_SELFHOST_MODE: '1', CARD_CLOUDBASE_BASE_URL: 'ftp://pg-gateway', CARD_CLOUDBASE_APIKEY: TOKEN });
  reject({ ...base, CARD_SELFHOST_MODE: '1', CARD_CLOUDBASE_BASE_URL: 'http://pg-gateway:8080', CARD_CLOUDBASE_APIKEY: 'short' });
  reject({ ...base, CARD_SELFHOST_MODE: '1', CARD_CLOUDBASE_BASE_URL: 'http://pg-gateway:8080', CARD_CLOUDBASE_APIKEY: 'has space '.repeat(5) });
  reject({ ...base, CARD_SELFHOST_MODE: '1', CARD_CLOUDBASE_BASE_URL: 'http://pg-gateway:8080', CARD_CLOUDBASE_APIKEY: undefined });
});
