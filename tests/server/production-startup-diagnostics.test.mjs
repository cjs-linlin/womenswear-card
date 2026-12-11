import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createStartupDiagnostics, describeStartupFailure, markStartupFailure } from '../../src/server/startup-diagnostics.mjs';
import { runProductionCli, startProductionMerchantServer } from '../../src/server/production-server.mjs';
import { createProductionHarness } from '../support/cloudbase-pg-production-harness.mjs';

const SYNTHETIC_SECRET = 'synthetic-secret-must-never-appear';
const BASE = 'https://synthetic-gateway.invalid';
const bucketPath = '/v1/storages/bucket/card-business-private';
const rpcPath = '/v1/rdb/rest/rpc/';

test('diagnostics preserve the first stage, allow only enumerated error fields and never invoke error getters', () => {
  const error = Object.assign(new Error(SYNTHETIC_SECRET), { code: 'storage_backend_unavailable', reason: 'network' });
  Object.defineProperty(error, 'cause', { get() { throw Error('Getter must not run'); } });
  markStartupFailure(error, 'private-bucket', { operation: 'bucket-read', status: 403 });
  assert.equal(markStartupFailure(error, 'storage-factory'), error);
  assert.deepEqual(describeStartupFailure(error), {
    stage: 'private-bucket', operation: 'bucket-read', upstreamStatus: 403,
    code: 'storage_backend_unavailable', reason: 'network',
  });
  const unsafe = { code: SYNTHETIC_SECRET, reason: SYNTHETIC_SECRET, message: SYNTHETIC_SECRET, stack: SYNTHETIC_SECRET };
  markStartupFailure(unsafe, SYNTHETIC_SECRET, { operation: SYNTHETIC_SECRET, status: SYNTHETIC_SECRET, transportCode: SYNTHETIC_SECRET });
  assert.deepEqual(describeStartupFailure(unsafe), { stage: 'unclassified', code: 'unclassified' });
  const getter = Object.defineProperties({}, { code: { get() { throw Error(SYNTHETIC_SECRET); } }, reason: { get() { throw Error(SYNTHETIC_SECRET); } } });
  assert.deepEqual(describeStartupFailure(getter), { stage: 'unclassified', code: 'unclassified' });
  assert.deepEqual(describeStartupFailure(SYNTHETIC_SECRET), { stage: 'unclassified', code: 'unclassified' });
});

test('startup fetch observation preserves arguments and response identity without reading bodies or retaining URLs', async () => {
  const diagnostic = createStartupDiagnostics();
  diagnostic.enter('pg-readiness');
  const response = new Response(SYNTHETIC_SECRET, { status: 401 });
  const init = { method: 'POST', headers: { Authorization: SYNTHETIC_SECRET }, body: SYNTHETIC_SECRET };
  const target = BASE + rpcPath + 'card_runtime_v2_query?never-log=' + SYNTHETIC_SECRET;
  const fetchImpl = diagnostic.wrapFetch(async (...args) => {
    assert.deepEqual(args, [target, init]); return response;
  });
  assert.equal(await fetchImpl(target, init), response);
  assert.equal(response.bodyUsed, false);
  const error = Error(SYNTHETIC_SECRET);
  diagnostic.annotate(error);
  assert.deepEqual(describeStartupFailure(error), { stage: 'pg-readiness', operation: 'pg-readiness', upstreamStatus: 401, code: 'unclassified' });
  assert.equal(JSON.stringify(describeStartupFailure(error)).includes(SYNTHETIC_SECRET), false);
  assert.equal(diagnostic.wrapFetch(123), 123);
});

test('startup fetch captures only known transport causes, then stops recording after success', async () => {
  const diagnostic = createStartupDiagnostics();
  diagnostic.enter('private-bucket');
  const providerError = new TypeError(SYNTHETIC_SECRET, { cause: Object.assign(Error(SYNTHETIC_SECRET), { code: 'ENOTFOUND' }) });
  const wrapped = diagnostic.wrapFetch(async () => { throw providerError; });
  await assert.rejects(wrapped(BASE + bucketPath), error => error === providerError);
  const masked = Error(SYNTHETIC_SECRET);
  diagnostic.annotate(masked);
  assert.deepEqual(describeStartupFailure(masked), {
    stage: 'private-bucket', operation: 'bucket-read', transportCode: 'ENOTFOUND', code: 'unclassified',
  });
  diagnostic.stop();
  await assert.rejects(wrapped(BASE + bucketPath), error => error === providerError);
  const afterStop = Error(SYNTHETIC_SECRET);
  diagnostic.annotate(afterStop);
  assert.deepEqual(describeStartupFailure(afterStop), { stage: 'private-bucket', code: 'unclassified' });
});

test('CLI prints the original failure plus safe diagnostic and exits one without leaking an arbitrary Error', async () => {
  const errors = [], warnings = [], processImpl = new EventEmitter();
  const failure = Object.assign(Error(SYNTHETIC_SECRET), { code: SYNTHETIC_SECRET });
  markStartupFailure(failure, 'administrator-bootstrap', { operation: 'administrator-read', status: 403 });
  await runProductionCli({ startServer: async () => { throw failure; }, processImpl,
    logger: { log() {}, error: line => errors.push(line), warn: line => warnings.push(line) } });
  assert.deepEqual(errors, ['生产服务启动失败，请检查部署配置与存储状态。']);
  assert.equal(warnings.length, 1);
  assert.deepEqual(JSON.parse(warnings[0].slice('生产启动诊断 v2 '.length)), {
    stage: 'administrator-bootstrap', operation: 'administrator-read', upstreamStatus: 403, code: 'unclassified',
  });
  assert.equal(JSON.stringify([errors, warnings]).includes(SYNTHETIC_SECRET), false);
  assert.equal(processImpl.exitCode, 1);
  assert.equal(processImpl.listenerCount('SIGTERM'), 0);
});

test('real production entry classifies configuration failure before storage or network construction', async () => {
  let factoryCalls = 0;
  await assert.rejects(startProductionMerchantServer({ environment: {}, storageServicesFactory: async () => { factoryCalls++; } }), error => {
    assert.deepEqual(describeStartupFailure(error), { stage: 'configuration', code: 'production_configuration_error', check: 'NODE_ENV' });
    return true;
  });
  assert.equal(factoryCalls, 0);
});

for (const [name, path, stage, operation, status] of [
  ['private bucket authorization', bucketPath, 'private-bucket', 'bucket-read', 403],
  ['readiness authentication', rpcPath + 'card_ui2_v1_read', 'pg-readiness', 'pg-readiness', 401],
  ['administrator read authorization', rpcPath + 'card_identity_v1_admin_credentials_get', 'administrator-bootstrap', 'administrator-read', 403],
  ['administrator configure authorization', rpcPath + 'card_identity_v1_admin_credentials_configure', 'administrator-bootstrap', 'administrator-configure', 403],
]) test('production runtime identifies ' + name + ' without provider text or partially creating administrator credentials', async t => {
  const h = await createProductionHarness(t, { beforeFetch: event => {
    if (event.path === path) return Response.json({ code: status === 401 ? 'INVALID_CREDENTIALS' : 'SYNTHETIC_DENIED', message: SYNTHETIC_SECRET }, { status });
  } });
  await assert.rejects(h.createServices(), error => {
    const detail = describeStartupFailure(error);
    assert.equal(detail.stage, stage);
    assert.equal(detail.operation, operation);
    assert.equal(detail.upstreamStatus, status);
    assert.equal(JSON.stringify(detail).includes(SYNTHETIC_SECRET), false);
    return true;
  });
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_admin.admin_credentials')).rows[0].n, 0);
});

test('production bucket transport failure survives existing storage masking as a safe network category', async t => {
  const h = await createProductionHarness(t, { beforeFetch: event => {
    if (event.path === bucketPath) throw new TypeError(SYNTHETIC_SECRET, { cause: { code: 'ENOTFOUND', message: SYNTHETIC_SECRET } });
  } });
  await assert.rejects(h.createServices(), error => {
    assert.deepEqual(describeStartupFailure(error), {
      stage: 'private-bucket', operation: 'bucket-read', transportCode: 'ENOTFOUND',
      code: 'storage_backend_unavailable', reason: 'protocol',
    });
    return true;
  });
});
