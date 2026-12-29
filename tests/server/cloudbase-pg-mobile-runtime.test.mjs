import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createUi3Database } from '../support/cloudbase-pg-ui3-harness.mjs';
import { RUNTIME_ENVIRONMENT } from '../support/cloudbase-pg-runtime-harness.mjs';
import {
  createCloudbasePgProductionClient, PRODUCTION_RPC_DESCRIPTORS,
} from '../../src/server/storage/cloudbase-pg/production-runtime.mjs';
import { createCloudbasePgRuntimeCore } from '../../src/server/storage/cloudbase-pg/business-runtime.mjs';
import { createMobileExtension } from '../../src/server/storage/cloudbase-pg/mobile-adapter.mjs';
import { createVisitorExtension } from '../../src/server/storage/cloudbase-pg/visitor-adapter.mjs';
import { createProductionMediaExtension } from '../../src/server/storage/cloudbase-pg/production-media-adapter.mjs';
import { decodeMobileError, MOBILE_ERROR_TUPLES } from '../../src/server/storage/cloudbase-pg/mobile-errors.mjs';
import { MOBILE_STORE_METHODS } from '../../src/server/storage/contracts.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';
import { BUSINESS_MEDIA_BUCKET, BUSINESS_MEDIA_PREFIX } from '../../src/server/storage/cloudbase-pg/blob-store.mjs';
import { businessDigest } from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import { COOKIE_NAME } from '../../src/server/storage/domain/admin-auth.mjs';
import { MOBILE_COOKIE_NAME, MOBILE_SESSION_TTL_MS } from '../../src/server/storage/domain/mobile-auth.mjs';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';

const MIGRATION_DIR = new URL('../../cloudbase/migrations/', import.meta.url);
const MOBILE_MIGRATION_FILES = Object.freeze([
  '20261214010000_card_mobile_identity.sql',
  '20261214011000_card_mobile_content_media.sql',
  '20261214012000_card_mobile_runtime.sql',
  '20261215010000_card_visitor_h5.sql',
  '20261216010000_card_visitor_showcase.sql',
  '20261217010000_card_visitor_merchant_columns.sql',
  '20261217020000_card_mobile_video.sql',
  '20261218010000_card_media_limit_and_featured_map.sql',
  '20261225010000_card_mobile_ai_quota.sql',
  '20261228010000_card_merchant_rename.sql',
  '20261229010000_card_mobile_ai_pipeline.sql',
  '20261229020000_card_mobile_ai_pipeline_concurrency.sql',
  '20261229030000_card_mobile_ai_pipeline_image_source.sql',
  '20261229040000_card_mobile_ai_pipeline_pose.sql',
]);
const ADMIN = Object.freeze({ username: 'synthetic-mobile-runtime-admin',
  password: 'Synthetic-mobile-runtime-password-2026!' });
const BASE_NOW = Date.parse('2026-12-15T04:00:00.000Z');
const APP = 'wxabcdef1234567890';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5QAAAABJRU5ErkJggg==', 'base64');
const MP4 = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d646174', 'hex');
const PW_A = 'Synthetic-mobile-A-2026!';
const PW_B = 'Synthetic-mobile-B-2026!';
const PW_C = 'Synthetic-mobile-C-2026!';
const PW_A_NEW = 'Synthetic-mobile-A-new-2026!';
const WRONG_PW = 'Wrong-mobile-password-2026!';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const AUTH_READ_OPS = new Set(['credentials.summary', 'login.prepare', 'session.get']);
const AUTH_WRITE_OPS = new Set(['credentials.set', 'login.commit', 'session.logout']);
const sortedKeys = value => Object.keys(value).sort();

async function expectError(fn, code, status, message) {
  let caught;
  try { await fn(); } catch (error) { caught = error; }
  assert.ok(caught, `expected error ${code}`);
  assert.equal(caught.code, code, caught.message);
  if (status !== undefined) assert.equal(caught.status, status, caught.message);
  if (message !== undefined) assert.equal(caught.message, message);
  return caught;
}

function createMobileTransport(db, requests, { afterSql } = {}) {
  const allowed = new Set(PRODUCTION_RPC_DESCRIPTORS.map(descriptor => descriptor.name));
  const prefix = `${RUNTIME_ENVIRONMENT.CARD_CLOUDBASE_BASE_URL}/v1/rdb/rest/rpc/`;
  return async (url, init = {}) => {
    const headers = new Headers(init.headers);
    if (headers.get('authorization') !== `Bearer ${RUNTIME_ENVIRONMENT.CLOUDBASE_APIKEY}`) {
      return Response.json({ code: 'INVALID_CREDENTIALS' }, { status: 401 });
    }
    const name = typeof url === 'string' && url.startsWith(prefix) ? url.slice(prefix.length) : '';
    if (init.method !== 'POST' || !allowed.has(name)) return Response.json({ code: 'DATABASE_PGRST202' }, { status: 404 });
    const parameters = JSON.parse(init.body);
    requests.push({ name, parameters });
    try {
      const value = (await db.transaction(async tx => {
        await tx.exec('SET LOCAL ROLE service_role');
        await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", ['service_role']);
        const hasRequest = Object.hasOwn(parameters, 'p_request');
        return (await tx.query(
          `SELECT public.${name}($1::jsonb,$2::jsonb${hasRequest ? ',$3::jsonb' : ''}) AS value`,
          [JSON.stringify(parameters.p_context), JSON.stringify(parameters.p_args),
            ...(hasRequest ? [JSON.stringify(parameters.p_request)] : [])],
        )).rows[0].value;
      }));
      const override = await afterSql?.({ name, parameters, value });
      if (override) return override;
      return Response.json(value);
    } catch (error) {
      const status = typeof error.code === 'string' && /^PT[45]\d{2}$/.test(error.code) ? Number(error.code.slice(2)) : 500;
      return Response.json({
        code: `DATABASE_${typeof error.code === 'string' ? error.code : 'UNKNOWN'}`,
        message: status === 500 ? 'Synthetic database failure.' : error.message,
      }, { status });
    }
  };
}

function createPrivateBlobStore(db, objects, hooks = {}) {
  const counts = { get: 0, range: 0 };
  const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  async function writeMetadata(ref, length) {
    const metadata = { size: length, contentLength: length, mimetype: ref.contentType };
    const existing = await db.query('SELECT id FROM storage.objects WHERE bucket_id=$1 AND name=$2',
      [BUSINESS_MEDIA_BUCKET, ref.objectKey]);
    if (existing.rows[0]) {
      await db.query('UPDATE storage.objects SET metadata=$1::jsonb WHERE id=$2',
        [JSON.stringify(metadata), existing.rows[0].id]);
    } else {
      await db.query(
        "INSERT INTO storage.objects(id,bucket_id,name,metadata,version,created_at) VALUES($1,$2,$3,$4::jsonb,'1',$5)",
        [randomUUID(), BUSINESS_MEDIA_BUCKET, ref.objectKey, JSON.stringify(metadata), new Date().toISOString()],
      );
    }
  }
  return Object.freeze({
    kind: 'cloudbase-pg-private', bucket: BUSINESS_MEDIA_BUCKET, prefix: BUSINESS_MEDIA_PREFIX,
    get getCount() { return counts.get; },
    get rangeCount() { return counts.range; },
    async put(ref, bytes, options = {}) {
      if (!Buffer.isBuffer(bytes) || options?.signal?.aborted) throw new Error('blob put failed');
      if (ref.bucket !== BUSINESS_MEDIA_BUCKET || typeof ref.objectKey !== 'string'
        || !ref.objectKey.startsWith(BUSINESS_MEDIA_PREFIX)
        || ref.bytes !== bytes.length || ref.sha256 !== sha256(bytes)) throw new Error('invalid blob ref');
      const stored = Buffer.from(bytes);
      objects.set(ref.objectKey, { bytes: stored, contentType: ref.contentType });
      await writeMetadata(ref, stored.length);
      return ref;
    },
    async get(ref, options = {}) {
      if (options?.signal?.aborted) throw new Error('blob get aborted');
      const row = objects.get(ref.objectKey);
      if (!row) throw new Error('blob missing');
      counts.get++;
      const result = { bytes: Buffer.from(row.bytes), contentType: row.contentType };
      await hooks.afterGet?.(ref, 'get');
      return result;
    },
    async getRange(ref, range) {
      const row = objects.get(ref.objectKey);
      if (!row) throw new Error('blob missing');
      counts.range++;
      const result = { bytes: Buffer.from(row.bytes.subarray(range.start, range.end + 1)),
        contentType: row.contentType, totalBytes: row.bytes.length, start: range.start, end: range.end };
      await hooks.afterGet?.(ref, 'range');
      return result;
    },
    async info(ref) {
      const row = objects.get(ref.objectKey);
      return row ? { size: row.bytes.length, contentType: row.contentType } : null;
    },
    async remove(ref) {
      objects.delete(ref.objectKey);
      await db.query('DELETE FROM storage.objects WHERE bucket_id=$1 AND name=$2', [BUSINESS_MEDIA_BUCKET, ref.objectKey]);
      return true;
    },
    async listPages() { return { objects: [], folders: [], hasNext: false, nextCursor: null }; },
    async hashUnknownObject() { return null; },
  });
}

async function createMobileRuntime(t, { afterSql, hooks, registerCleanup = true, visitor = false } = {}) {
  const db = await createUi3Database({ includeUi4: true });
  try {
    for (const file of MOBILE_MIGRATION_FILES) {
      await db.exec(await readFile(new URL(file, MIGRATION_DIR), 'utf8'));
    }
  } catch (error) { await db.close(); throw error; }
  let clock = BASE_NOW;
  const requests = [];
  const objects = new Map();
  const blobStore = createPrivateBlobStore(db, objects, hooks);
  const fetchImpl = createMobileTransport(db, requests, { afterSql });
  const client = createCloudbasePgProductionClient({ environment: RUNTIME_ENVIRONMENT, fetchImpl, timeoutMs: 30_000 });
  let capturedBus;
  let mediaControls;
  let runtime;
  try {
    runtime = await createCloudbasePgRuntimeCore({
      client, blobStore, adminConfiguration: ADMIN, now: () => clock,
    }, {
      production: false, mobile: true, ...(visitor ? { visitor: true } : {}),
      descriptors: PRODUCTION_RPC_DESCRIPTORS,
      extend(value, { runRequest }) {
        capturedBus = value;
        const media = createProductionMediaExtension(value, { blobStore, client });
        mediaControls = media.controls;
        const visitorExtension = visitor ? createVisitorExtension(value, { blobStore }) : null;
        return {
          extensions: [
            createMobileExtension(value, { blobStore, runRequest }),
            ...(visitorExtension ? [visitorExtension] : []),
          ],
          mediaControls: media.controls,
        };
      },
    });
  } catch (error) {
    await client.close?.();
    await db.close();
    throw error;
  }
  const adminLogin = await runtime.adminAuth.login({ username: ADMIN.username, password: ADMIN.password });
  const adminActor = runtime.httpActor({
    url: '/api/admin/merchants', headers: { cookie: `${COOKIE_NAME}=${adminLogin.token}` },
  });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try { await runtime.store.close(); }
    catch {}
    try { await runtime.adminAuth.close(); }
    catch {}
    await db.close();
  };
  if (registerCleanup && t) t.after(close);
  return {
    db, runtime, store: runtime.store, requests, objects, blobStore, fetchImpl, client, bus: capturedBus, mediaControls,
    adminLogin, adminActor, admin: fn => runtime.runRequest(adminActor, fn),
    public: fn => runtime.runRequest({ kind: 'public' }, fn),
    get clock() { return clock; }, advance(ms) { clock += ms; }, close,
    version: async id => Number((await db.query('SELECT data_version FROM card_app.merchants WHERE id=$1', [id])).rows[0].data_version),
  };
}

function mobileErrorPayload(code, messageKey = 'default', status = 400, codePrefix = 'DATABASE_PT') {
  return { status, payload: { code: `${codePrefix}${status}`,
    message: `CARD_ERROR_V1:${JSON.stringify({ code, messageKey })}` } };
}

test('mobile runtime composition, dual contexts, fetch envelopes and legacy rejection', async t => {
  const f = await createMobileRuntime(t);
  const { runtime, store, requests } = f;
  for (const name of MOBILE_STORE_METHODS) {
    assert.equal(typeof store[name], 'function', name);
    assert.ok(runtime.capabilities.implemented.includes(name), name);
  }
  assert.equal(MOBILE_STORE_METHODS.length, 44);

  let merchant;
  await f.admin(async () => {
    assert.deepEqual(f.bus.currentActor(), f.adminActor);
    merchant = await store.createMerchant('合成手机上下文商家');
  });
  assert.match(merchant.id, UUID_RE);
  assert.deepEqual(await f.admin(() => store.getMobileCredentialSummary(merchant.id)),
    { configured: false, phone: '', updatedAt: null });
  const password = 'Synthetic-mobile-runtime-T1!';
  const setSummary = await f.admin(() => store.setMobileCredentials(merchant.id, {
    phone: ' 13800000001 ', password,
  }));
  assert.equal(setSummary.configured, true);
  assert.equal(setSummary.phone, '13800000001');
  const login = await store.mobileLogin({ phone: '13800000001', password });
  const token = login.token;
  const digest = businessDigest(token);
  assert.equal(login.merchant.id, merchant.id);

  const publicHome = await store.mobileGetHome(token);
  assert.equal(publicHome.home.modules.hero.enabled, true);
  const explicitPublic = await f.public(async () => {
    assert.deepEqual(f.bus.currentActor(), { kind: 'public' });
    return await store.mobileGetSession(token);
  });
  assert.equal(explicitPublic.merchant.id, merchant.id);
  let uploaded;
  await runtime.runRequest({ kind: 'mobile', tokenDigest: digest }, async () => {
    assert.deepEqual(f.bus.currentActor(), { kind: 'mobile', tokenDigest: digest });
    assert.equal((await store.mobileGetSession(token)).merchant.id, merchant.id);
    assert.equal((await store.mobileGetHome(token)).schemaVersion, 2);
    assert.equal((await store.mobileListProducts(token, {})).total, 0);
    uploaded = await store.mobileUploadMedia(token, { kind: 'image', bytes: PNG, contentType: 'image/png' });
  });
  assert.equal(uploaded.kind, 'image');
  assert.equal(uploaded.bytes, PNG.length);

  const rejectStart = requests.length;
  const ambientActors = [
    f.adminActor,
    { kind: 'owner', appId: APP, tokenDigest: 'b'.repeat(64) },
    { kind: 'service' },
  ];
  for (const actor of ambientActors) {
    await expectError(() => runtime.runRequest(actor, () => store.mobileGetSession(token)),
      'mobile_session_required', 401);
    await expectError(() => runtime.runRequest(actor, () => store.mobileListProducts(token, {})),
      'mobile_session_required', 401);
  }
  const mismatch = { kind: 'mobile', tokenDigest: 'c'.repeat(64) };
  await expectError(() => runtime.runRequest(mismatch, () => store.mobileGetSession(token)),
    'mobile_session_required', 401);
  await expectError(() => runtime.runRequest(mismatch, () => store.mobileListProducts(token, {})),
    'mobile_session_required', 401);
  assert.equal(requests.length, rejectStart, 'refused contexts must not send RPCs');

  const invalidBefore = requests.length;
  await expectError(() => runtime.runRequest({ kind: 'mobile', tokenDigest: 'bad' }, () => 1),
    'business_rpc_invalid', 400);
  await expectError(() => runtime.runRequest(
    { kind: 'mobile', tokenDigest: 'a'.repeat(64), merchantId: merchant.id }, () => 1),
  'business_rpc_invalid', 400);
  assert.equal(requests.length, invalidBefore);

  const httpActor = (url, cookie) => runtime.httpActor(
    { url, headers: cookie === undefined ? {} : { cookie } }, { appId: APP });
  assert.deepEqual(httpActor('/api/mobile/products', `${MOBILE_COOKIE_NAME}=${token}`),
    { kind: 'mobile', tokenDigest: digest });
  assert.deepEqual(httpActor('/api/mobile', `${MOBILE_COOKIE_NAME}=${token}`),
    { kind: 'mobile', tokenDigest: digest });
  assert.deepEqual(httpActor('/api/mobile/products',
    `${MOBILE_COOKIE_NAME}=${token}; ${MOBILE_COOKIE_NAME}=${token}`), { kind: 'public' });
  assert.deepEqual(httpActor('/api/mobile/products', `${MOBILE_COOKIE_NAME}=bad`), { kind: 'public' });
  assert.deepEqual(httpActor('/api/mobile/products'), { kind: 'public' });
  assert.deepEqual(httpActor('/api/mobile/auth/login', `${MOBILE_COOKIE_NAME}=${token}`), { kind: 'public' });
  assert.deepEqual(httpActor('/api/mobilex/products', `${MOBILE_COOKIE_NAME}=${token}`), { kind: 'public' });
  assert.deepEqual(httpActor('/api/public/cards/old', `${MOBILE_COOKIE_NAME}=${token}`), { kind: 'public' });
  assert.deepEqual(httpActor('/api/merchants/merchant-a/company', `${MOBILE_COOKIE_NAME}=${token}`),
    { kind: 'public' });
  const ownerToken = randomBytes(32).toString('base64url');
  assert.deepEqual(runtime.httpActor({
    url: '/api/merchants/merchant-a/company',
    headers: { cookie: `${MOBILE_COOKIE_NAME}=${token}`, authorization: `Bearer ${ownerToken}` },
  }, { appId: APP }), { kind: 'owner', appId: APP, tokenDigest: businessDigest(ownerToken) });
  assert.deepEqual(httpActor(`/api/admin/merchants/${merchant.id}/mobile-credentials`,
    `${MOBILE_COOKIE_NAME}=${token}`), { kind: 'public' });
  assert.deepEqual(httpActor(`/api/admin/merchants/${merchant.id}/mobile-credentials`,
    `${COOKIE_NAME}=${f.adminLogin.token}; ${MOBILE_COOKIE_NAME}=${token}`), f.adminActor);

  const logoutInvalidStart = requests.length;
  assert.equal(await store.mobileLogout('bad'), undefined);
  assert.equal(requests.length, logoutInvalidStart);
  assert.equal(await store.mobileLogout(token), undefined);
  assert.equal(await store.mobileLogout(token), undefined);
  await expectError(() => store.mobileGetSession(token), 'mobile_session_required', 401);

  const authRequests = requests.filter(request => request.name === 'card_mobile_v1_auth');
  const seen = new Set();
  for (const request of authRequests) {
    const operation = request.parameters.p_args.operation;
    seen.add(operation);
    assert.deepEqual(sortedKeys(request.parameters), ['p_args', 'p_context', 'p_request']);
    if (AUTH_READ_OPS.has(operation)) {
      assert.equal(Object.hasOwn(request.parameters, 'p_request'), true);
      assert.equal(request.parameters.p_request, null);
      assert.equal(request.parameters.p_context.actor.kind,
        operation === 'credentials.summary' ? 'admin' : operation === 'login.prepare' ? 'public' : 'mobile');
      continue;
    }
    assert.ok(AUTH_WRITE_OPS.has(operation), operation);
    const envelope = request.parameters.p_request;
    assert.deepEqual(sortedKeys(envelope), ['canonicalText', 'issuedAtMs', 'requestHash', 'requestId']);
    assert.equal(envelope.requestHash, createHash('sha256').update(envelope.canonicalText).digest('hex'));
    assert.deepEqual(JSON.parse(envelope.canonicalText), {
      v: 1, operation: 'card_mobile_v1_auth', actor: request.parameters.p_context.actor,
      args: request.parameters.p_args, issuedAtMs: envelope.issuedAtMs,
    });
    assert.equal(request.parameters.p_context.actor.kind,
      operation === 'credentials.set' ? 'admin' : operation === 'login.commit' ? 'public' : 'mobile');
  }
  for (const operation of [...AUTH_READ_OPS, ...AUTH_WRITE_OPS]) assert.ok(seen.has(operation), operation);

  const setRequest = authRequests.find(request => request.parameters.p_args.operation === 'credentials.set');
  assert.deepEqual(sortedKeys(setRequest.parameters.p_args.input), ['epoch', 'merchantId', 'phone', 'verifier']);
  const commitRequest = authRequests.find(request => request.parameters.p_args.operation === 'login.commit');
  assert.deepEqual(sortedKeys(commitRequest.parameters.p_args.input),
    ['expectedEpoch', 'expectedVerifierDigest', 'phone', 'previousTokenDigest', 'tokenDigest']);
  assert.equal(JSON.stringify(commitRequest.parameters).includes(password), false);
  assert.equal(JSON.stringify(commitRequest.parameters).includes(token), false);
  assert.equal(JSON.stringify(commitRequest.parameters).includes(setRequest.parameters.p_args.input.verifier), false);
  assert.equal(JSON.stringify(requests).includes(password), false);

  const readRequests = requests.filter(request => request.name === 'card_mobile_v1_read');
  assert.ok(readRequests.length > 0);
  for (const request of readRequests) {
    assert.equal(Object.hasOwn(request.parameters, 'p_request'), false);
    assert.deepEqual(sortedKeys(request.parameters), ['p_args', 'p_context']);
    assert.equal(request.parameters.p_context.actor.kind, 'mobile');
  }
  const mediaRequests = requests.filter(request => request.name.startsWith('card_media_v2_'));
  assert.ok(mediaRequests.some(request => request.name === 'card_media_v2_stage'));
  assert.ok(mediaRequests.some(request => request.name === 'card_media_v2_commit'));
  for (const request of mediaRequests) {
    assert.equal(Object.hasOwn(request.parameters, 'p_request'), false);
    assert.deepEqual(sortedKeys(request.parameters), ['p_args', 'p_context']);
    assert.equal(request.parameters.p_context.actor.kind, 'mobile');
  }

  const legacyActor = { kind: 'mobile', tokenDigest: digest };
  const beforeLegacy = {
    merchants: (await f.db.query(
      "SELECT md5(COALESCE(string_agg(t::text,'||' ORDER BY t::text),'')) AS h FROM card_app.merchants t")).rows[0].h,
    operations: (await f.db.query('SELECT count(*)::int AS c FROM card_app.operation_requests')).rows[0].c,
  };
  await runtime.runRequest(legacyActor, async () => {
    await expectError(() => f.bus.read('card_content_v1_company_get', { merchantId: merchant.id }),
      'identity_rpc_invalid', 400);
    await expectError(() => f.bus.read('card_media_v1_owner_authorize', { merchantId: merchant.id }),
      'identity_rpc_invalid', 400);
    await expectError(() => f.bus.write('card_ui2_v1_command', {
      operation: 'home.module.save', merchantId: merchant.id, input: {},
    }), 'identity_rpc_invalid', 400);
  });
  assert.equal((await f.db.query(
    "SELECT md5(COALESCE(string_agg(t::text,'||' ORDER BY t::text),'')) AS h FROM card_app.merchants t")).rows[0].h,
  beforeLegacy.merchants);
  assert.equal((await f.db.query('SELECT count(*)::int AS c FROM card_app.operation_requests')).rows[0].c,
    beforeLegacy.operations);

  for (const tuple of MOBILE_ERROR_TUPLES) {
    const decoded = decodeMobileError(mobileErrorPayload(tuple.code, tuple.messageKey, tuple.status));
    assert.ok(decoded instanceof MerchantStoreError);
    assert.deepEqual([decoded.code, decoded.status, decoded.message], [tuple.code, tuple.status, tuple.message]);
  }
  const ptDecoded = decodeMobileError(mobileErrorPayload('mobile_session_required', 'default', 401, 'PT'));
  assert.equal(ptDecoded?.code, 'mobile_session_required');
  assert.equal(decodeMobileError(mobileErrorPayload('unknown_mobile_code', 'default', 400)), null);
  assert.equal(decodeMobileError(mobileErrorPayload('mobile_rpc_invalid', 'other', 400)), null);
  assert.equal(decodeMobileError(mobileErrorPayload('mobile_rpc_invalid', 'default', 401)), null);
  assert.equal(decodeMobileError({ status: 400, payload: { code: 'DATABASE_PT400',
    message: `CARD_ERROR_V1:${JSON.stringify({ code: 'mobile_rpc_invalid', messageKey: 'default', extra: 1 })}` } }), null);
  assert.equal(decodeMobileError({ status: 400, payload: { code: 'OTHER', message: 'CARD_ERROR_V1:{}' } }), null);

  const extraRequests = [];
  const extraClient = createCloudbasePgProductionClient({
    environment: RUNTIME_ENVIRONMENT,
    fetchImpl: createMobileTransport(f.db, extraRequests),
    timeoutMs: 30_000,
  });
  try {
    await expectError(() => createCloudbasePgRuntimeCore({
      client: extraClient, blobStore: f.blobStore, adminConfiguration: ADMIN, now: () => f.clock,
    }, {
      production: false, mobile: true, descriptors: PRODUCTION_RPC_DESCRIPTORS,
      extend(value, { runRequest }) {
        const full = createMobileExtension(value, { blobStore: f.blobStore, runRequest });
        const incomplete = { ...full.methods };
        delete incomplete.mobileGetHome;
        return { extensions: [{ methods: incomplete }] };
      },
    }), 'storage_configuration_error', 503);
  } finally {
    await extraClient.close?.();
  }
  const missingMemo = { ...f.bus };
  delete missingMemo.memo;
  const constructionStart = f.requests.length;
  assert.throws(() => createMobileExtension(missingMemo, { blobStore: f.blobStore, runRequest: async () => {} }),
    error => error.code === 'storage_backend_unavailable' && error.status === 503);
  assert.equal(f.requests.length, constructionStart);
  const withoutSignal = { ...f.bus };
  delete withoutSignal.currentSignal;
  const optionalSignal = createMobileExtension(withoutSignal, { blobStore: f.blobStore, runRequest: async () => {} });
  assert.equal(typeof optionalSignal.methods.mobileGetHome, 'function');
  assert.equal(f.requests.length, constructionStart);
});

test('mobile 28 methods keep SQLite DTO/error parity, hero, featured and 300 KiB policy', async t => {
  let dropCommit = false;
  const f = await createMobileRuntime(t, {
    afterSql: async ({ name }) => {
      if (!dropCommit || name !== 'card_media_v2_commit') return undefined;
      dropCommit = false;
      return Response.json({
        code: 'DATABASE_PT503',
        message: `CARD_ERROR_V1:${JSON.stringify({ code: 'blob_store_unavailable', messageKey: 'default' })}`,
      }, { status: 503 });
    },
  });
  const { store, db } = f;
  const a = await f.admin(() => store.createMerchant('合成手机商家A'));
  const b = await f.admin(() => store.createMerchant('合成手机商家B'));
  const c = await f.admin(() => store.createMerchant('合成手机商家C'));
  const snapshotTables = async tables => Object.fromEntries(await Promise.all(tables.map(async table => [
    table, (await db.query(`SELECT md5(COALESCE(string_agg(t::text,'||' ORDER BY t::text),'')) AS h, count(*)::int AS c FROM ${table} t`)).rows[0],
  ])));

  assert.deepEqual(await f.admin(() => store.getMobileCredentialSummary(a.id)),
    { configured: false, phone: '', updatedAt: null });
  await expectError(() => store.getMobileCredentialSummary(a.id), 'admin_session_required', 401);
  await expectError(() => f.public(() => store.getMobileCredentialSummary(a.id)), 'admin_session_required', 401);

  const setA = await f.admin(() => store.setMobileCredentials(a.id, { phone: ' 13800000001 ', password: PW_A }));
  assert.equal(setA.configured, true);
  assert.equal(setA.phone, '13800000001');
  assert.match(setA.updatedAt, ISO_RE);
  const setB = await f.admin(() => store.setMobileCredentials(b.id, { phone: '13900000002', password: PW_B }));
  assert.equal(setB.phone, '13900000002');
  const setC = await f.admin(() => store.setMobileCredentials(c.id, { phone: '13700000003', password: PW_C }));
  assert.equal(setC.phone, '13700000003');
  const credA = (await db.query(
    'SELECT phone,password_verifier,credential_epoch,updated_at FROM card_app.merchant_mobile_credentials WHERE merchant_id=$1',
    [a.id],
  )).rows[0];
  assert.equal(credA.phone, '13800000001');
  assert.match(credA.password_verifier, /^scrypt\$32768\$8\$3\$[A-Za-z0-9_-]{21}[AQgw]\$[A-Za-z0-9_-]{85}[AQgw]$/);
  assert.notEqual(credA.password_verifier, PW_A);
  assert.match(credA.credential_epoch, UUID_RE);
  assert.equal(credA.updated_at.getTime(), Date.parse(setA.updatedAt));
  assert.equal(JSON.stringify(credA).includes(PW_A), false);
  assert.equal(JSON.stringify(setA).includes(credA.password_verifier), false);
  const credB = (await db.query(
    'SELECT phone,password_verifier,credential_epoch,updated_at FROM card_app.merchant_mobile_credentials WHERE merchant_id=$1',
    [b.id],
  )).rows[0];
  await expectError(() => f.admin(() => store.setMobileCredentials(b.id, {
    phone: '13800000001', password: PW_B,
  })), 'mobile_phone_in_use', 409, '该手机号已用于其他账号。');
  const credBAfter = (await db.query(
    'SELECT phone,password_verifier,credential_epoch,updated_at FROM card_app.merchant_mobile_credentials WHERE merchant_id=$1',
    [b.id],
  )).rows[0];
  assert.deepEqual(credBAfter, credB);

  const loginA = await store.mobileLogin({ phone: ' 13800000001 ', password: PW_A });
  assert.match(loginA.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(loginA.expiresAt, new Date(BASE_NOW + MOBILE_SESSION_TTL_MS).toISOString());
  assert.deepEqual(sortedKeys(loginA), ['expiresAt', 'merchant', 'token']);
  assert.deepEqual(sortedKeys(loginA.merchant),
    ['aiFlatDailyLimit', 'enabled', 'expireAt', 'id', 'isExpired', 'name', 'sceneType', 'uiConfig']);
  assert.equal(loginA.merchant.id, a.id);
  const tokenA = loginA.token;
  const digestA = createHash('sha256').update(tokenA).digest('hex');
  const sessionA = (await db.query(
    'SELECT token_digest,merchant_id,credential_epoch,created_at,expires_at,revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1',
    [digestA],
  )).rows[0];
  assert.equal(sessionA.merchant_id, a.id);
  assert.equal(sessionA.credential_epoch, credA.credential_epoch);
  assert.equal(sessionA.created_at.getTime(), BASE_NOW);
  assert.equal(sessionA.expires_at.getTime(), BASE_NOW + MOBILE_SESSION_TTL_MS);
  assert.equal(sessionA.revoked_at, null);
  assert.equal(JSON.stringify(sessionA).includes(tokenA), false);
  const commitReq = f.requests.filter(request => request.name === 'card_mobile_v1_auth'
    && request.parameters.p_args.operation === 'login.commit').at(-1);
  assert.deepEqual(sortedKeys(commitReq.parameters.p_args.input),
    ['expectedEpoch', 'expectedVerifierDigest', 'phone', 'previousTokenDigest', 'tokenDigest']);
  assert.equal(JSON.stringify(commitReq.parameters).includes(PW_A), false);
  assert.equal(JSON.stringify(commitReq.parameters).includes(tokenA), false);
  assert.equal(JSON.stringify(commitReq.parameters).includes(credA.password_verifier), false);
  const prepareReq = f.requests.filter(request => request.name === 'card_mobile_v1_auth'
    && request.parameters.p_args.operation === 'login.prepare').at(-1);
  assert.deepEqual(sortedKeys(prepareReq.parameters.p_args.input), ['phone']);
  assert.equal(prepareReq.parameters.p_request, null);
  assert.equal(JSON.stringify(prepareReq.parameters).includes(PW_A), false);

  const loginB = await store.mobileLogin({ phone: '13900000002', password: PW_B });
  const tokenB = loginB.token;
  assert.equal(loginB.merchant.id, b.id);

  const extraLogin = await store.mobileLogin({ phone: '13800000001', password: PW_A });
  assert.equal(await store.mobileLogout(extraLogin.token), undefined);
  assert.equal(await store.mobileLogout(extraLogin.token), undefined);
  await expectError(() => store.mobileGetSession(extraLogin.token), 'mobile_session_required', 401);
  const invalidLogoutStart = f.requests.length;
  assert.equal(await store.mobileLogout('bad'), undefined);
  assert.equal(f.requests.length, invalidLogoutStart);
  assert.equal(await store.mobileLogout(tokenA), undefined);
  assert.equal(await store.mobileLogout(tokenA), undefined);
  await expectError(() => store.mobileGetSession(tokenA), 'mobile_session_required', 401);
  const loginA2 = await store.mobileLogin({ phone: '13800000001', password: PW_A });
  const activeTokenA = loginA2.token;

  const wrongStart = f.requests.length;
  await expectError(() => store.mobileLogin({ phone: '13800000001', password: WRONG_PW }),
    'mobile_login_failed', 401, '手机号或密码不正确。');
  const wrongRequests = f.requests.slice(wrongStart);
  assert.equal(wrongRequests.length, 1);
  assert.equal(wrongRequests[0].parameters.p_args.operation, 'login.prepare');
  const unknownStart = f.requests.length;
  await expectError(() => store.mobileLogin({ phone: '13700000009', password: PW_A }),
    'mobile_login_failed', 401, '手机号或密码不正确。');
  const unknownRequests = f.requests.slice(unknownStart);
  assert.equal(unknownRequests.length, 1);
  assert.equal(unknownRequests[0].parameters.p_args.operation, 'login.prepare');

  await f.admin(() => store.setMerchantEnabled(c.id, false));
  await expectError(() => store.mobileLogin({ phone: '13700000003', password: PW_C }),
    'merchant_disabled', 403, '账号工作台已停用。');
  await f.admin(() => store.setMerchantEnabled(c.id, true));
  await f.admin(() => store.updateMerchantConfig(c.id, { expireAt: new Date(f.clock + 1000).toISOString() }));
  f.advance(2000);
  await expectError(() => store.mobileLogin({ phone: '13700000003', password: PW_C }),
    'merchant_expired', 403, '账号已到期，请联系管理员。');

  const sessionNow = await store.mobileGetSession(activeTokenA);
  assert.equal(sessionNow.merchant.id, a.id);
  assert.equal(sessionNow.expiresAt, loginA2.expiresAt);

  const homeBefore = await store.mobileGetHome(activeTokenA);
  assert.equal(homeBefore.schemaVersion, 2);
  assert.equal(homeBefore.home.schemaVersion, 2);
  assert.equal(homeBefore.home.modules.hero.enabled, true);
  assert.ok(Array.isArray(homeBefore.assets));
  await db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE service_role');
    await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", ['service_role']);
    await tx.query(`UPDATE card_app.merchants SET profile = COALESCE(profile,'{}'::jsonb)
      || '{"home":{"modules":{"hero":{"enabled":false}}}}'::jsonb WHERE id=$1`, [a.id]);
  });
  assert.equal((await db.query(
    "SELECT profile#>'{home,modules,hero,enabled}' AS v FROM card_app.merchants WHERE id=$1", [a.id],
  )).rows[0].v, false);
  const homeProjected = await store.mobileGetHome(activeTokenA);
  assert.equal(homeProjected.home.modules.hero.enabled, true);
  const hiddenVersion = homeProjected.dataVersion;
  await expectError(() => store.mobileSaveHomeModule(activeTokenA, 'hero', {
    expectedDataVersion: hiddenVersion, module: { ...homeProjected.home.modules.hero, enabled: false },
  }), 'invalid_input', 400, '品牌门面必须显示。');
  await expectError(() => store.mobileSaveHomeLayout(activeTokenA, {
    expectedDataVersion: hiddenVersion,
    moduleOrder: homeProjected.home.moduleOrder,
    visibility: Object.fromEntries(homeProjected.home.moduleOrder.map(key =>
      [key, key === 'hero' ? false : homeProjected.home.modules[key].enabled])),
  }), 'invalid_input', 400, '品牌门面必须显示。');
  assert.equal((await store.mobileGetHome(activeTokenA)).dataVersion, hiddenVersion);

  const heroSaved = await store.mobileSaveHomeModule(activeTokenA, 'hero', {
    expectedDataVersion: hiddenVersion,
    module: { ...homeProjected.home.modules.hero, enabled: true,
      name: '手机品牌', englishName: 'Mobile Brand', slogan: '手机口号', description: '手机简介' },
  });
  assert.equal(heroSaved.home.modules.hero.enabled, true);
  assert.equal(heroSaved.home.modules.hero.name, '手机品牌');
  assert.equal(heroSaved.home.modules.hero.englishName, 'Mobile Brand');
  assert.equal(heroSaved.home.modules.hero.slogan, '手机口号');
  assert.equal(heroSaved.home.modules.hero.description, '手机简介');
  assert.equal(heroSaved.dataVersion, await f.version(a.id));
  assert.deepEqual((await db.query(
    "SELECT profile->>'name' AS name, profile->>'englishName' AS english_name, profile->>'slogan' AS slogan, profile->>'description' AS description FROM card_app.merchants WHERE id=$1",
    [a.id],
  )).rows[0], { name: '手机品牌', english_name: 'Mobile Brand', slogan: '手机口号', description: '手机简介' });
  const layoutOrder = ['business', 'hero', 'categories', 'featured', 'factory', 'cooperation'];
  const layoutSaved = await store.mobileSaveHomeLayout(activeTokenA, {
    expectedDataVersion: heroSaved.dataVersion,
    moduleOrder: layoutOrder,
    visibility: { hero: true, business: false, categories: true, featured: true, factory: false, cooperation: true },
  });
  assert.deepEqual(layoutSaved.home.moduleOrder, layoutOrder);
  assert.equal(layoutSaved.home.modules.business.enabled, false);
  assert.equal(layoutSaved.home.modules.hero.enabled, true);
  assert.equal(layoutSaved.dataVersion, await f.version(a.id));

  const contactInitial = await store.mobileGetContact(activeTokenA);
  assert.deepEqual(sortedKeys(contactInitial), ['address', 'assets', 'name', 'phone', 'qrMediaId', 'schemaVersion', 'wechatId']);
  assert.equal(contactInitial.schemaVersion, 2);
  await expectError(() => store.mobileSaveContact(activeTokenA, {
    schemaVersion: 1, name: '旧联系', phone: '13800138000', address: '', qrMediaId: '', wechatId: '',
  }), 'invalid_mobile_input', 400);
  await expectError(() => store.mobileSaveContact(activeTokenA, {
    schemaVersion: 2, name: '联系', phone: '13800138000', address: '', qrMediaId: '', wechatId: '', merchantId: 'x',
  }), 'invalid_mobile_input', 400);
  await expectError(() => store.mobileSaveContact(activeTokenA, {
    schemaVersion: 2, name: '联系人', phone: 'abc', address: '', qrMediaId: '', wechatId: '',
  }), 'invalid_input', 400, '请输入有效的联系电话。');
  const contactSaved = await store.mobileSaveContact(activeTokenA, {
    schemaVersion: 2, name: ' 手机联系人 ', phone: '13800138000', address: ' 手机地址 ',
    qrMediaId: '', wechatId: ' wx-mobile ',
  });
  assert.deepEqual(contactSaved, {
    name: '手机联系人', phone: '13800138000', address: '手机地址', qrMediaId: '',
    schemaVersion: 2, wechatId: 'wx-mobile', assets: [],
  });
  assert.deepEqual(await store.mobileGetContact(activeTokenA), contactSaved);
  assert.equal((await store.mobileGetHome(activeTokenA)).dataVersion, await f.version(a.id));

  const uploadedA = await store.mobileUploadMedia(activeTokenA, { kind: 'image', bytes: PNG, contentType: 'image/png' });
  assert.deepEqual(sortedKeys(uploadedA), ['bytes', 'contentType', 'hasPoster', 'id', 'kind']);
  assert.equal(uploadedA.kind, 'image');
  assert.equal(uploadedA.contentType, 'image/png');
  assert.equal(uploadedA.bytes, PNG.length);
  assert.equal(uploadedA.hasPoster, false);
  assert.match(uploadedA.id, UUID_RE);
  const mediaRead = await store.mobileGetMedia(activeTokenA, uploadedA.id);
  assert.deepEqual(mediaRead, { contentType: 'image/png', bytes: PNG.length, content: PNG });
  assert.equal(JSON.stringify(uploadedA).includes('objectKey'), false);
  assert.equal(JSON.stringify(mediaRead).includes('objectKey'), false);
  assert.equal(JSON.stringify(mediaRead).includes('bucket'), false);
  const stageReqA = f.requests.filter(request => request.name === 'card_media_v2_stage'
    && request.parameters.p_args.merchantId === a.id && request.parameters.p_args.mediaId === uploadedA.id).at(-1);
  assert.ok(stageReqA);
  const stageRowA = (await db.query(
    "SELECT result->>'principal' AS principal FROM card_app.operation_requests WHERE operation='card_media_v2_stage' AND request_id=$1",
    [stageReqA.parameters.p_args.operationId],
  )).rows[0];
  const mediaHash = async value => (await db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE service_role');
    await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", ['service_role']);
    return (await tx.query('SELECT card_app.media_v2_hash($1::jsonb) AS hash', [JSON.stringify(value)])).rows[0].hash;
  }));
  const activeDigest = createHash('sha256').update(activeTokenA).digest('hex');
  const mobilePrincipal = await mediaHash(['mobile', a.id, credA.credential_epoch, activeDigest]);
  assert.equal(stageRowA.principal, mobilePrincipal);
  assert.notEqual(stageRowA.principal, await mediaHash(['admin', credA.credential_epoch]));
  assert.notEqual(stageRowA.principal, await mediaHash([APP, 'synthetic-open']));
  const usage1 = await store.mobileGetMediaUsage(activeTokenA);
  assert.deepEqual(sortedKeys(usage1), ['availableBytes', 'limitBytes', 'reliable', 'reservedBytes', 'usedBytes']);
  assert.equal(usage1.usedBytes, PNG.length);
  assert.equal(usage1.reservedBytes, 0);
  assert.equal(usage1.limitBytes, 524288000);
  assert.equal(usage1.availableBytes, 524288000 - PNG.length);
  assert.equal(usage1.reliable, true);

  const bigPng = Buffer.concat([PNG, Buffer.alloc(307200 - PNG.length)]);
  assert.equal(bigPng.length, 307200);
  dropCommit = true;
  const bigAsset = await store.mobileUploadMedia(activeTokenA, { kind: 'image', bytes: bigPng, contentType: 'image/png' });
  assert.equal(bigAsset.bytes, 307200);
  assert.equal(bigAsset.contentType, 'image/png');
  assert.equal(dropCommit, false);
  assert.ok(f.requests.some(request => request.name === 'card_media_v2_stage'
    && !Object.hasOwn(request.parameters, 'p_request')));
  assert.ok(f.requests.some(request => request.name === 'card_media_v2_commit'
    && !Object.hasOwn(request.parameters, 'p_request')));
  assert.ok(f.requests.some(request => request.name === 'card_media_v2_reconcile'
    && !Object.hasOwn(request.parameters, 'p_request')));
  assert.equal((await db.query(
    'SELECT bytes FROM card_app.merchant_media WHERE merchant_id=$1 AND id=$2', [a.id, bigAsset.id],
  )).rows[0].bytes, 307200);

  const tooBigPng = Buffer.concat([PNG, Buffer.alloc(307201 - PNG.length)]);
  const beforeTooBig = {
    media: (await db.query('SELECT count(*)::int AS c FROM card_app.merchant_media WHERE merchant_id=$1', [a.id])).rows[0].c,
    operations: (await db.query('SELECT count(*)::int AS c FROM card_app.operation_requests')).rows[0].c,
    blobs: f.objects.size,
    version: await f.version(a.id),
  };
  await expectError(() => store.mobileUploadMedia(activeTokenA, {
    kind: 'image', bytes: tooBigPng, contentType: 'image/png',
  }), 'media_too_large', 413, '图片不能超过 300 KiB。');
  assert.deepEqual({
    media: (await db.query('SELECT count(*)::int AS c FROM card_app.merchant_media WHERE merchant_id=$1', [a.id])).rows[0].c,
    operations: (await db.query('SELECT count(*)::int AS c FROM card_app.operation_requests')).rows[0].c,
    blobs: f.objects.size,
    version: await f.version(a.id),
  }, beforeTooBig);

  const sourceAsset = await store.mobileUploadMedia(activeTokenA, {
    kind: 'image', data: PNG.toString('base64'), contentType: 'image/png', sourceMediaId: uploadedA.id,
  });
  assert.equal(sourceAsset.sourceMediaId, uploadedA.id);
  assert.equal(sourceAsset.bytes, PNG.length);
  await expectError(() => store.mobileUploadMedia(activeTokenA, {
    kind: 'image', bytes: PNG, contentType: 'image/png', sourceMediaId: 123,
  }), 'invalid_input', 400, '原始图片需要是文字。');
  await expectError(() => store.mobileUploadMedia(activeTokenA, {
    kind: 'image', bytes: Buffer.from('not an image'), contentType: 'image/png',
  }), 'unsupported_media', 415, '文件实际格式与声明不一致。');
  await expectError(() => store.mobileUploadMedia(activeTokenA, {
    kind: 'image', bytes: PNG, contentType: 'image/jpeg',
  }), 'unsupported_media', 415, '文件实际格式与声明不一致。');
  const widePng = Buffer.from(PNG);
  widePng.writeUInt32BE(1601, 16);
  await expectError(() => store.mobileUploadMedia(activeTokenA, {
    kind: 'image', bytes: widePng, contentType: 'image/png',
  }), 'unsupported_media', 415, '图片尺寸无效，请重新处理图片。');
  const edgeWebp = Buffer.alloc(64);
  edgeWebp.write('RIFF', 0, 'ascii'); edgeWebp.writeUInt32LE(56, 4); edgeWebp.write('WEBP', 8, 'ascii'); edgeWebp.write('VP8X', 12, 'ascii');
  edgeWebp.writeUIntLE(1599, 24, 3); edgeWebp.writeUIntLE(1199, 27, 3);
  const edgeUpload = await store.mobileUploadMedia(activeTokenA, { kind: 'image', bytes: edgeWebp, contentType: 'image/webp' });
  assert.equal(edgeUpload.contentType, 'image/webp');
  assert.equal(edgeUpload.bytes, edgeWebp.length);
  const kindStart = f.requests.length;
  await expectError(() => store.mobileUploadMedia(activeTokenA, { kind: 'audio', bytes: PNG }),
    'invalid_mobile_input', 400);
  await expectError(() => store.mobileUploadMedia(activeTokenA, {
    kind: 'video', bytes: PNG, contentType: 'video/mp4',
  }), 'unsupported_media', 415, '文件实际格式与声明不一致。');
  assert.equal(f.requests.length, kindStart + 1, 'only the session check reaches RPC before local validation');
  await expectError(() => store.mobileGetMedia(activeTokenA, 'bad id'),
    'media_not_found', 404, '媒体文件不存在。');
  const expectedUsed = Number((await db.query(
    'SELECT COALESCE(SUM(bytes),0) AS total FROM card_app.merchant_media WHERE merchant_id=$1', [a.id],
  )).rows[0].total);
  const usage = await store.mobileGetMediaUsage(activeTokenA);
  assert.equal(usage.usedBytes, expectedUsed);
  assert.equal(usage.reservedBytes, 0);
  assert.equal(usage.reliable, true);

  // Mobile video upload with poster: 18 MB cap, poster read, main video read and media control Range.
  const videoAsset = await store.mobileUploadMedia(activeTokenA, {
    kind: 'video', bytes: MP4, contentType: 'video/mp4', posterBytes: PNG,
  });
  assert.equal(videoAsset.kind, 'video');
  assert.equal(videoAsset.contentType, 'video/mp4');
  assert.equal(videoAsset.bytes, MP4.length);
  assert.equal(videoAsset.hasPoster, true);
  assert.match(videoAsset.id, UUID_RE);
  assert.deepEqual(await store.mobileGetMedia(activeTokenA, videoAsset.id),
    { contentType: 'video/mp4', bytes: MP4.length, content: MP4 });
  assert.deepEqual(await store.mobileGetMediaPoster(activeTokenA, videoAsset.id),
    { contentType: 'image/png', bytes: PNG.length, content: PNG });
  await expectError(() => store.mobileGetMediaPoster(activeTokenA, uploadedA.id), 'media_not_found', 404);
  await expectError(() => store.mobileGetMediaPoster(activeTokenA, 'bad id'), 'media_not_found', 404);
  const videoActor = { kind: 'mobile', tokenDigest: createHash('sha256').update(activeTokenA).digest('hex') };
  const videoResolved = await f.runtime.runRequest(videoActor, () => f.mediaControls.resolveMedia({
    method: 'mobileGetMediaPoster', args: [activeTokenA, videoAsset.id],
  }));
  assert.equal(videoResolved.contentType, 'image/png');
  assert.equal(videoResolved.bytes, PNG.length);
  const videoPosterRange = await f.runtime.runRequest(videoActor, () => f.mediaControls.readRange({
    method: 'mobileGetMediaPoster', args: [activeTokenA, videoAsset.id], range: { start: 0, end: 1 },
  }));
  assert.deepEqual(videoPosterRange.content, PNG.subarray(0, 2));
  const oversizedVideo = Buffer.concat([MP4, Buffer.alloc(18 * 1024 * 1024)]);
  await expectError(() => store.mobileUploadMedia(activeTokenA, {
    kind: 'video', bytes: oversizedVideo, contentType: 'video/mp4',
  }), 'media_too_large', 413, '视频不能超过 18 MB。');
  const silentVideo = await store.mobileUploadMedia(activeTokenA, {
    kind: 'video', bytes: MP4, contentType: 'video/mp4',
  });
  assert.equal(silentVideo.hasPoster, false);
  await expectError(() => store.mobileGetMediaPoster(activeTokenA, silentVideo.id), 'media_not_found', 404);

  const cat1 = await store.mobileSaveCategory(activeTokenA, null, ' 女装 ');
  assert.match(cat1.id, UUID_RE);
  assert.equal(cat1.name, '女装');
  assert.equal((await db.query(
    "SELECT name FROM card_app.catalog_terms WHERE merchant_id=$1 AND kind='category' AND id=$2", [a.id, cat1.id],
  )).rows[0].name, '女装');
  await expectError(() => store.mobileSaveCategory(activeTokenA, null, '女装'),
    'duplicate_term', 409, '已有同名分类。');
  assert.deepEqual(await store.mobileSaveCategory(activeTokenA, cat1.id, ' 连衣裙 '),
    { id: cat1.id, name: '连衣裙' });
  await expectError(() => store.mobileSaveCategory(activeTokenA, 'missing-cat', '改名'),
    'term_not_found', 404, '分类不存在。');
  await expectError(() => store.mobileSaveCategory(activeTokenA, null, '   '),
    'invalid_input', 400, '请输入分类名称。');
  const cat2 = await store.mobileSaveCategory(activeTokenA, null, 'Dress');
  assert.equal(cat2.name, 'Dress');
  await expectError(() => store.mobileSaveCategory(activeTokenA, null, 'dress'),
    'duplicate_term', 409, '已有同名分类。');
  const catList = await store.mobileListCategories(activeTokenA);
  assert.deepEqual(sortedKeys(catList), ['items']);
  assert.ok(catList.items.some(item => item.id === cat1.id && item.name === '连衣裙'));
  assert.ok(catList.items.some(item => item.id === cat2.id && item.name === 'Dress'));
  await db.query("INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES($1,'tag','tag-1','标签一')", [a.id]);

  const assetA = { id: uploadedA.id, kind: 'image', contentType: 'image/png', bytes: PNG.length, hasPoster: false };
  const productBody = (patch = {}) => ({
    name: '春季风衣', description: '基础描述', categoryId: cat1.id, mediaIds: [uploadedA.id], ...patch,
  });
  const createP1 = await store.mobileSaveProduct(activeTokenA, null,
    productBody({ name: ' 春季风衣 ', description: ' 基础描述 ' }));
  assert.match(createP1.product.id, UUID_RE);
  assert.deepEqual(createP1.product, {
    id: createP1.product.id, name: '春季风衣', sku: '', description: '基础描述', categoryId: cat1.id,
    tagIds: [], mediaIds: [uploadedA.id], archived: false, assets: [assetA], featured: false,
  });
  assert.equal(createP1.dataVersion, await f.version(a.id));
  const p1Id = createP1.product.id;
  const saveReq = f.requests.filter(request => request.name === 'card_mobile_v1_command'
    && request.parameters.p_args.operation === 'products.save').at(-1);
  assert.deepEqual(sortedKeys(saveReq.parameters.p_args.input), ['id', 'product', 'productId']);
  assert.deepEqual(sortedKeys(saveReq.parameters.p_args.input.product),
    ['categoryId', 'description', 'mediaIds', 'name']);
  assert.equal(saveReq.parameters.p_args.input.productId, null);

  const listAll = await store.mobileListProducts(activeTokenA, {});
  assert.deepEqual(sortedKeys(listAll), ['dataVersion', 'items', 'limit', 'page', 'total']);
  assert.equal(listAll.page, 1);
  assert.equal(listAll.limit, 20);
  assert.equal(listAll.total, 1);
  assert.equal(listAll.items[0].id, p1Id);
  assert.equal(listAll.items[0].featured, false);
  assert.equal(listAll.dataVersion, await f.version(a.id));
  const listFiltered = await store.mobileListProducts(activeTokenA, {
    q: ' 春季 ', categoryId: ` ${cat1.id} `, archived: '0', page: '1', limit: '10',
  });
  assert.equal(listFiltered.total, 1);
  assert.equal(listFiltered.page, 1);
  assert.equal(listFiltered.limit, 10);
  assert.equal(listFiltered.items[0].id, p1Id);
  const listReq = f.requests.filter(request => request.name === 'card_mobile_v1_read'
    && request.parameters.p_args.operation === 'products.list').at(-1);
  assert.deepEqual(listReq.parameters.p_args.input,
    { q: '春季', categoryId: cat1.id, archived: false, page: 1, limit: 10 });
  assert.equal(Object.hasOwn(listReq.parameters, 'p_request'), false);
  const listNumeric = await store.mobileListProducts(activeTokenA, { archived: '0', page: 1, limit: 1 });
  assert.equal(listNumeric.page, 1);
  assert.equal(listNumeric.limit, 1);
  assert.ok(listNumeric.items.length <= 1);
  const invalidListStart = f.requests.length;
  await expectError(() => store.mobileListProducts(activeTokenA, { merchantId: 'x' }),
    'invalid_mobile_input', 400);
  await expectError(() => store.mobileListProducts(activeTokenA, { archived: 'true' }),
    'invalid_mobile_input', 400);
  assert.equal(f.requests.length, invalidListStart);
  await expectError(() => store.mobileListProducts(activeTokenA, { page: '0' }),
    'invalid_input', 400, '页码不正确。');
  await expectError(() => store.mobileListProducts(activeTokenA, { limit: '101' }),
    'invalid_input', 400, '每页数量不正确。');
  await expectError(() => store.mobileListProducts(activeTokenA, { q: 123 }),
    'invalid_input', 400, '关键词需要是文字。');
  await expectError(() => store.mobileListProducts(activeTokenA, { categoryId: 'bad id' }),
    'invalid_input', 400, '分类不正确。');

  const gotP1 = await store.mobileGetProduct(activeTokenA, p1Id);
  assert.deepEqual(gotP1.product, createP1.product);
  assert.equal(gotP1.dataVersion, await f.version(a.id));
  await expectError(() => store.mobileGetProduct(activeTokenA, 'bad id'),
    'product_not_found', 404, '内容不存在。');
  await expectError(() => store.mobileGetProduct(activeTokenA, 'missing-product'),
    'product_not_found', 404, '内容不存在。');
  await expectError(() => store.mobileSaveProduct(activeTokenA, null, { ...productBody(), merchantId: 'x' }),
    'invalid_mobile_input', 400);
  await expectError(() => store.mobileSaveProduct(activeTokenA, null, productBody({ featured: 'yes' })),
    'invalid_mobile_input', 400);
  await expectError(() => store.mobileSaveProduct(activeTokenA, null, productBody({ name: '   ' })),
    'invalid_input', 400, '请输入内容名称。');
  await expectError(() => store.mobileSaveProduct(activeTokenA, 'missing-product', productBody()),
    'product_not_found', 404, '内容不存在。');

  const productGetCount = () => f.requests.filter(request => request.name === 'card_mobile_v1_read'
    && request.parameters.p_args.operation === 'products.get').length;
  const beforeSetMetaGets = productGetCount();
  const setMeta = await store.mobileSaveProduct(activeTokenA, p1Id, productBody({ sku: 'SKU-KEEP', tagIds: ['tag-1'] }));
  assert.equal(setMeta.product.sku, 'SKU-KEEP');
  assert.deepEqual(setMeta.product.tagIds, ['tag-1']);
  assert.equal(productGetCount(), beforeSetMetaGets);
  const setMetaReq = f.requests.filter(request => request.name === 'card_mobile_v1_command'
    && request.parameters.p_args.operation === 'products.save').at(-1);
  assert.deepEqual(sortedKeys(setMetaReq.parameters.p_args.input.product),
    ['categoryId', 'description', 'mediaIds', 'name', 'sku', 'tagIds']);
  const beforeUpdateGets = productGetCount();
  const updateStart = f.requests.length;
  const updatedP1 = await store.mobileSaveProduct(activeTokenA, p1Id, productBody({ name: '春季风衣二', description: '描述二' }));
  assert.equal(updatedP1.product.name, '春季风衣二');
  assert.equal(updatedP1.product.sku, 'SKU-KEEP');
  assert.deepEqual(updatedP1.product.tagIds, ['tag-1']);
  assert.equal(updatedP1.product.featured, false);
  assert.equal(updatedP1.dataVersion, await f.version(a.id));
  assert.equal(productGetCount(), beforeUpdateGets);
  assert.equal(f.requests.slice(updateStart).some(request => request.name === 'card_mobile_v1_read'
    && request.parameters.p_args.operation === 'products.get'), false);
  const updatedReq = f.requests.filter(request => request.name === 'card_mobile_v1_command'
    && request.parameters.p_args.operation === 'products.save').at(-1);
  assert.deepEqual(sortedKeys(updatedReq.parameters.p_args.input.product),
    ['categoryId', 'description', 'mediaIds', 'name']);
  const nullMeta = await store.mobileSaveProduct(activeTokenA, p1Id, productBody({ sku: null, tagIds: null }));
  assert.equal(nullMeta.product.sku, 'SKU-KEEP');
  assert.deepEqual(nullMeta.product.tagIds, ['tag-1']);
  const nullReq = f.requests.filter(request => request.name === 'card_mobile_v1_command'
    && request.parameters.p_args.operation === 'products.save').at(-1);
  assert.deepEqual(sortedKeys(nullReq.parameters.p_args.input.product),
    ['categoryId', 'description', 'mediaIds', 'name']);
  assert.equal(Object.hasOwn(nullReq.parameters.p_args.input.product, 'sku'), false);
  assert.equal(Object.hasOwn(nullReq.parameters.p_args.input.product, 'tagIds'), false);

  const featured = await store.mobileSaveProduct(activeTokenA, p1Id, productBody({
    name: '主打风衣', description: '1234567890123456789😀tail', featured: true,
  }));
  assert.equal(featured.product.featured, true);
  assert.equal(featured.product.sku, 'SKU-KEEP');
  assert.deepEqual(featured.product.tagIds, ['tag-1']);
  assert.equal(featured.dataVersion, await f.version(a.id));
  const linkRow = (await db.query(
    'SELECT item_id,product_id FROM card_app.mobile_featured_links WHERE merchant_id=$1 AND product_id=$2',
    [a.id, p1Id],
  )).rows[0];
  assert.ok(linkRow);
  assert.match(linkRow.item_id, UUID_RE);
  const homeWithFeatured = await store.mobileGetHome(activeTokenA);
  const featuredItem = homeWithFeatured.home.modules.featured.items.find(item => item.id === linkRow.item_id);
  assert.ok(featuredItem);
  assert.equal(featuredItem.title, '主打风衣');
  assert.equal(featuredItem.description, '1234567890123456789');
  assert.deepEqual(featuredItem.mediaIds, [uploadedA.id]);
  assert.equal(/[\uD800-\uDFFF]/.test(featuredItem.description), false);
  assert.equal(homeWithFeatured.dataVersion, await f.version(a.id));

  const featuredUpdated = await store.mobileSaveProduct(activeTokenA, p1Id, productBody({
    name: '主打更新', description: '1234567890123456789😀tail',
  }));
  assert.equal(featuredUpdated.product.featured, true);
  assert.equal(featuredUpdated.product.name, '主打更新');
  assert.equal(featuredUpdated.product.sku, 'SKU-KEEP');
  assert.equal((await store.mobileGetHome(activeTokenA)).home.modules.featured.items
    .find(item => item.id === linkRow.item_id).title, '主打更新');

  const unfeatured = await store.mobileSaveProduct(activeTokenA, p1Id, productBody({
    name: '主打更新', description: '1234567890123456789😀tail', featured: false,
  }));
  assert.equal(unfeatured.product.featured, false);
  assert.equal((await db.query(
    'SELECT count(*)::int AS c FROM card_app.mobile_featured_links WHERE merchant_id=$1 AND product_id=$2',
    [a.id, p1Id],
  )).rows[0].c, 0);
  assert.equal((await store.mobileGetHome(activeTokenA)).home.modules.featured.items
    .some(item => item.id === linkRow.item_id), false);

  const refeatured = await store.mobileSaveProduct(activeTokenA, p1Id, productBody({
    name: '主打更新', description: '描述', featured: true,
  }));
  assert.equal(refeatured.product.featured, true);
  const archived = await store.mobileSetProductArchived(activeTokenA, p1Id, true);
  assert.equal(archived.product.archived, true);
  assert.equal(archived.product.featured, false);
  assert.equal(archived.dataVersion, await f.version(a.id));
  assert.equal((await db.query('SELECT count(*)::int AS c FROM card_app.mobile_featured_links WHERE merchant_id=$1', [a.id])).rows[0].c, 0);
  assert.equal((await store.mobileGetHome(activeTokenA)).home.modules.featured.items.length, 0);
  const archivedList = await store.mobileListProducts(activeTokenA, { archived: '1', page: '1', limit: '10' });
  assert.equal(archivedList.items.some(item => item.id === p1Id && item.archived === true), true);
  const activeList = await store.mobileListProducts(activeTokenA, { archived: '0', page: '1', limit: '10' });
  assert.equal(activeList.items.some(item => item.id === p1Id), false);
  const unarchived = await store.mobileSetProductArchived(activeTokenA, p1Id, false);
  assert.equal(unarchived.product.archived, false);
  assert.equal(unarchived.product.featured, false);
  assert.equal((await db.query('SELECT count(*)::int AS c FROM card_app.mobile_featured_links WHERE merchant_id=$1', [a.id])).rows[0].c, 0);
  await expectError(() => store.mobileSetProductArchived(activeTokenA, p1Id, 'yes'),
    'invalid_input', 400, '内容状态不正确。');
  await expectError(() => store.mobileSetProductArchived(activeTokenA, 'bad id', true),
    'product_not_found', 404, '内容不存在。');

  await store.mobileSetProductArchived(activeTokenA, p1Id, true);
  const archivedSnapshot = await snapshotTables([
    'card_app.catalog_products', 'card_app.mobile_featured_links', 'card_app.merchants',
  ]);
  await expectError(() => store.mobileSaveProduct(activeTokenA, p1Id, productBody({
    name: '归档不可主打', description: '描述', featured: true,
  })), 'mobile_featured_unavailable', 409, '请先上架款式。');
  assert.deepEqual(await snapshotTables([
    'card_app.catalog_products', 'card_app.mobile_featured_links', 'card_app.merchants',
  ]), archivedSnapshot);
  assert.deepEqual((await db.query(
    'SELECT name,archived FROM card_app.catalog_products WHERE merchant_id=$1 AND id=$2', [a.id, p1Id],
  )).rows[0], { name: '主打更新', archived: true });
  await store.mobileSetProductArchived(activeTokenA, p1Id, false);

  const createP2 = await store.mobileSaveProduct(activeTokenA, null, productBody({
    name: '第二款', description: '第二描述', categoryId: '', featured: true,
  }));
  assert.equal(createP2.product.featured, true);
  assert.equal(createP2.product.categoryId, '');
  assert.equal(createP2.dataVersion, await f.version(a.id));
  assert.equal((await store.mobileGetHome(activeTokenA)).home.modules.featured.items.length, 1);
  const deletedP2 = await store.mobileDeleteProduct(activeTokenA, createP2.product.id);
  assert.deepEqual(deletedP2, { id: createP2.product.id, dataVersion: await f.version(a.id) });
  const p2Row = (await db.query(
    'SELECT deleted_at FROM card_app.catalog_products WHERE merchant_id=$1 AND id=$2', [a.id, createP2.product.id],
  )).rows[0];
  assert.notEqual(p2Row.deleted_at, null);
  assert.equal((await db.query('SELECT count(*)::int AS c FROM card_app.mobile_featured_links WHERE merchant_id=$1', [a.id])).rows[0].c, 0);
  assert.equal((await store.mobileGetHome(activeTokenA)).home.modules.featured.items.length, 0);
  await expectError(() => store.mobileGetProduct(activeTokenA, createP2.product.id),
    'product_not_found', 404, '内容不存在。');
  await expectError(() => store.mobileDeleteProduct(activeTokenA, createP2.product.id),
    'product_not_found', 404, '内容不存在。');

  await expectError(() => store.mobileDeleteCategory(activeTokenA, cat1.id),
    'category_in_use', 409, '这个分类仍有内容使用，请先调整内容分类。');
  const released = await store.mobileSaveProduct(activeTokenA, p1Id, productBody({
    name: '春季风衣二', description: '描述二', categoryId: '',
  }));
  assert.equal(released.product.categoryId, '');
  assert.equal(released.product.sku, 'SKU-KEEP');
  assert.deepEqual(released.product.tagIds, ['tag-1']);
  assert.deepEqual(await store.mobileDeleteCategory(activeTokenA, cat1.id), { id: cat1.id });
  const catListAfter = await store.mobileListCategories(activeTokenA);
  assert.equal(catListAfter.items.some(item => item.id === cat1.id), false);
  assert.equal(catListAfter.items.some(item => item.id === cat2.id), true);
  await expectError(() => store.mobileDeleteCategory(activeTokenA, 'missing-cat'),
    'term_not_found', 404, '分类不存在。');
  await expectError(() => store.mobileDeleteCategory(activeTokenA, 'bad id'),
    'term_not_found', 404);

  // Explicit clear values send sku/tagIds after trimming, unlike omitted/null which preserve.
  const clearBase = await store.mobileSaveProduct(activeTokenA, p1Id, productBody({
    name: '春季风衣二', description: '描述二', categoryId: '', sku: 'SKU-TEMP', tagIds: ['tag-1'],
  }));
  assert.equal(clearBase.product.sku, 'SKU-TEMP');
  assert.deepEqual(clearBase.product.tagIds, ['tag-1']);
  const clearedP1 = await store.mobileSaveProduct(activeTokenA, p1Id, productBody({
    name: '春季风衣二', description: '描述二', categoryId: '', sku: '   ', tagIds: [],
  }));
  assert.equal(clearedP1.product.sku, '');
  assert.deepEqual(clearedP1.product.tagIds, []);
  const clearedReq = f.requests.filter(request => request.name === 'card_mobile_v1_command'
    && request.parameters.p_args.operation === 'products.save').at(-1);
  assert.deepEqual(sortedKeys(clearedReq.parameters.p_args.input.product),
    ['categoryId', 'description', 'mediaIds', 'name', 'sku', 'tagIds']);
  assert.equal(clearedReq.parameters.p_args.input.product.sku, '');
  assert.deepEqual(clearedReq.parameters.p_args.input.product.tagIds, []);
  assert.deepEqual((await db.query(
    'SELECT sku,tag_ids FROM card_app.catalog_products WHERE merchant_id=$1 AND id=$2', [a.id, p1Id],
  )).rows[0], { sku: '', tag_ids: [] });
  const clearedAgain = await store.mobileSaveProduct(activeTokenA, p1Id, productBody({
    name: '春季风衣二', description: '描述二', categoryId: '', sku: '', tagIds: [],
  }));
  assert.equal(clearedAgain.product.sku, '');
  assert.deepEqual(clearedAgain.product.tagIds, []);
  const clearedAgainReq = f.requests.filter(request => request.name === 'card_mobile_v1_command'
    && request.parameters.p_args.operation === 'products.save').at(-1);
  assert.equal(clearedAgainReq.parameters.p_args.input.product.sku, '');
  assert.deepEqual(clearedAgainReq.parameters.p_args.input.product.tagIds, []);

  const homeLatest = await store.mobileGetHome(activeTokenA);
  const manualItems = Array.from({ length: 30 }, (_, index) => ({
    id: `manual-${index}`, title: `人工${index}`, description: '', mediaIds: [],
  }));
  const filled = await store.mobileSaveHomeModule(activeTokenA, 'featured', {
    expectedDataVersion: homeLatest.dataVersion, module: { enabled: true, items: manualItems },
  });
  assert.deepEqual(filled.home.modules.featured.items.map(item => item.id), manualItems.map(item => item.id));
  assert.equal(filled.dataVersion, await f.version(a.id));
  const fullTables = [
    'card_app.catalog_products', 'card_app.mobile_featured_links', 'card_app.merchants', 'card_app.operation_requests',
  ];
  const fullSnapshot = await snapshotTables(fullTables);
  await expectError(() => store.mobileSaveProduct(activeTokenA, null, productBody({
    name: '满额款', description: '', categoryId: '', featured: true,
  })), 'mobile_featured_full', 409, '主打款式已满，请先移除一项。');
  assert.deepEqual(await snapshotTables(fullTables), fullSnapshot);
  assert.equal((await db.query(
    "SELECT count(*)::int AS c FROM card_app.catalog_products WHERE merchant_id=$1 AND name=$2", [a.id, '满额款'],
  )).rows[0].c, 0);
  assert.equal((await store.mobileListProducts(activeTokenA, {})).total, 1);

  const bHomeBefore = await store.mobileGetHome(tokenB);
  assert.equal(bHomeBefore.home.modules.hero.name, '合成手机商家B');
  assert.equal(bHomeBefore.home.modules.featured.items.length, 0);
  await expectError(() => store.mobileGetProduct(tokenB, p1Id),
    'product_not_found', 404, '内容不存在。');
  await expectError(() => store.mobileGetMedia(tokenB, uploadedA.id),
    'media_not_found', 404, '媒体文件不存在。');
  await expectError(() => store.mobileDeleteProduct(tokenB, p1Id),
    'product_not_found', 404, '内容不存在。');
  await expectError(() => store.mobileSetProductArchived(tokenB, p1Id, true),
    'product_not_found', 404, '内容不存在。');
  await expectError(() => store.mobileDeleteCategory(tokenB, cat2.id),
    'term_not_found', 404, '分类不存在。');
  assert.equal((await store.mobileListProducts(tokenB, {})).total, 0);
  assert.equal((await store.mobileListCategories(tokenB)).items.length, 0);
  assert.equal((await store.mobileGetContact(tokenB)).name, '');
  const bHero = await store.mobileSaveHomeModule(tokenB, 'hero', {
    expectedDataVersion: bHomeBefore.dataVersion,
    module: { ...bHomeBefore.home.modules.hero, enabled: true,
      name: 'B品牌', englishName: 'B', slogan: 'B', description: 'B' },
  });
  assert.equal(bHero.home.modules.hero.name, 'B品牌');
  assert.equal((await store.mobileGetHome(activeTokenA)).home.modules.hero.name, '手机品牌');

  const resetSummary = await f.admin(() => store.setMobileCredentials(a.id, { phone: '13800000001', password: PW_A_NEW }));
  assert.equal(resetSummary.phone, '13800000001');
  const credA2 = (await db.query(
    'SELECT credential_epoch FROM card_app.merchant_mobile_credentials WHERE merchant_id=$1', [a.id],
  )).rows[0];
  assert.notEqual(credA2.credential_epoch, credA.credential_epoch);
  await expectError(() => store.mobileGetSession(activeTokenA), 'mobile_session_required', 401);
  await expectError(() => store.mobileGetMedia(activeTokenA, uploadedA.id), 'mobile_session_required', 401);
  assert.equal((await store.mobileGetSession(tokenB)).merchant.id, b.id);
  await expectError(() => store.mobileLogin({ phone: '13800000001', password: PW_A }),
    'mobile_login_failed', 401, '手机号或密码不正确。');
  const loginAReset = await store.mobileLogin({ phone: '13800000001', password: PW_A_NEW });
  assert.equal(loginAReset.merchant.id, a.id);
  assert.equal((await store.mobileGetSession(loginAReset.token)).merchant.id, a.id);

  const legacyUi2 = await f.admin(() => f.bus.read('card_ui2_v1_read', {
    operation: 'home.get', merchantId: a.id, input: {},
  }));
  assert.equal(legacyUi2.schemaVersion, 2);
  assert.equal(legacyUi2.operation, 'home.get');
  assert.equal(legacyUi2.value.home.modules.hero.name, '手机品牌');

  const expiryB = Date.parse(loginB.expiresAt);
  f.advance(expiryB - 5000 - f.clock);
  const nearExpiry = await store.mobileGetSession(tokenB);
  assert.equal(nearExpiry.expiresAt, loginB.expiresAt);
  assert.equal(nearExpiry.merchant.id, b.id);
  f.advance(10000);
  await expectError(() => store.mobileGetSession(tokenB), 'mobile_session_required', 401);
  const nowForRenewal = f.clock;
  const loginB2 = await store.mobileLogin({ phone: '13900000002', password: PW_B });
  assert.equal(loginB2.expiresAt, new Date(nowForRenewal + MOBILE_SESSION_TTL_MS).toISOString());
  assert.equal((await store.mobileGetSession(loginB2.token)).expiresAt, loginB2.expiresAt);

  const verifiers = (await db.query('SELECT password_verifier FROM card_app.merchant_mobile_credentials')).rows
    .map(row => row.password_verifier);
  const wireWithoutSet = JSON.stringify(f.requests.filter(request =>
    !(request.name === 'card_mobile_v1_auth' && request.parameters.p_args.operation === 'credentials.set')));
  for (const secret of [PW_A, PW_B, PW_C, PW_A_NEW, WRONG_PW, tokenA, tokenB, loginB2.token, ...verifiers]) {
    assert.equal(wireWithoutSet.includes(secret), false, 'sensitive value leaked into request records');
  }
  for (const value of [setA, setB, setC, loginA.merchant, loginB.merchant, sessionNow, homeBefore,
    homeProjected, heroSaved, layoutSaved, contactSaved, uploadedA, bigAsset, createP1, gotP1, featured,
    archived, deletedP2, filled, usage, legacyUi2]) {
    const text = JSON.stringify(value);
    assert.equal(text.includes('objectKey'), false);
    assert.equal(text.includes('"bucket"'), false);
    assert.equal(text.includes('password_verifier'), false);
    assert.equal(text.includes('"verifier"'), false);
  }
});

async function sendHttp(service, path, { method = 'GET', body, cookie, origin = service.url, headers = {} } = {}) {
  const response = await fetch(service.url + path, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(origin === null ? {} : { Origin: origin }),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  let data = null;
  if (bytes.length) { try { data = JSON.parse(bytes.toString('utf8')); } catch {} }
  return { status: response.status, data, bytes, headers: response.headers };
}

async function uploadForm(service, cookie, bytes, { kind = 'image', fields = {}, declaredType = 'image/png' } = {}) {
  const form = new FormData();
  form.set('kind', kind);
  form.set('file', new Blob([bytes], { type: declaredType }), 'upload.png');
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  const response = await fetch(`${service.url}/api/mobile/media/upload`, {
    method: 'POST', headers: { Cookie: cookie, Origin: service.url }, body: form,
  });
  const responseBytes = Buffer.from(await response.arrayBuffer());
  let data = null;
  if (responseBytes.length) { try { data = JSON.parse(responseBytes.toString('utf8')); } catch {} }
  return { status: response.status, data, bytes: responseBytes, headers: response.headers };
}

// The media route uses the production media controls (resolveMedia/readRange)
// plus store.mobileGetMedia; the legacy store fallback remains for callers that
// do not pass mediaControls (see mobile-merchant-http tests).
test('mobile HTTP bridge keeps cookie, admin, production media controls and legacy route boundaries', async t => {
  const revoke = { armed: false, kind: null, digest: null, fired: 0 };
  const f = await createMobileRuntime(null, {
    hooks: {
      async afterGet(ref, kind) {
        if (!revoke.armed || revoke.kind !== kind) return;
        revoke.armed = false;
        revoke.fired++;
        await f.db.transaction(async tx => {
          await tx.exec('SET LOCAL ROLE service_role');
          await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", ['service_role']);
          await tx.query('UPDATE card_app.merchant_mobile_sessions SET revoked_at=now() WHERE token_digest=$1', [revoke.digest]);
        });
      },
    },
  });
  assert.equal(typeof f.mediaControls?.resolveMedia, 'function');
  assert.equal(typeof f.mediaControls?.readRange, 'function');
  const filename = new URL('../../.tmp/step8b-mobile-runtime-never-opened.sqlite', import.meta.url)
    .pathname.replace(/^\/([A-Z]:)/, '$1');
  let service;
  try {
    service = await startLocalMerchantServer({
      filename, port: 0, adminConfiguration: ADMIN, authMode: 'wechat',
      wechatConfiguration: { appId: APP, appSecret: 'a'.repeat(32) },
      wechatFetch: async () => { throw new Error('No real wechat exchange allowed.'); },
      storeFactory: async () => f.store, adminAuthFactory: async () => f.runtime.adminAuth, storageContext: f.runtime,
    });
  } catch (error) {
    await f.close();
    throw error;
  }
  t.after(async () => {
    try { await service.close(); } finally { await f.close(); }
  });

  const adminLogin = await sendHttp(service, '/api/admin/auth/login', {
    method: 'POST', origin: service.url, body: { username: ADMIN.username, password: ADMIN.password },
  });
  assert.equal(adminLogin.status, 200);
  const adminCookie = adminLogin.headers.get('set-cookie')?.split(';')[0];
  assert.match(adminCookie ?? '', /^card_admin_session=[A-Za-z0-9_-]{43}$/);
  const adminHeaders = { cookie: adminCookie };
  const createA = await sendHttp(service, '/api/admin/merchants', {
    method: 'POST', cookie: adminCookie, origin: service.url, body: { name: '合成手机HTTP商家A' },
  });
  assert.equal(createA.status, 201);
  const createB = await sendHttp(service, '/api/admin/merchants', {
    method: 'POST', cookie: adminCookie, origin: service.url, body: { name: '合成手机HTTP商家B' },
  });
  assert.equal(createB.status, 201);
  const merchantA = createA.data;
  const merchantB = createB.data;
  assert.match(merchantA.id, UUID_RE);
  assert.match(merchantB.id, UUID_RE);

  const adminSummaryPath = `/api/admin/merchants/${merchantA.id}/mobile-credentials`;
  const initialSummary = await sendHttp(service, adminSummaryPath, { cookie: adminCookie, Origin: service.url });
  assert.equal(initialSummary.status, 200);
  assert.deepEqual(initialSummary.data, { configured: false, phone: '', updatedAt: null });
  const setA = await sendHttp(service, adminSummaryPath, {
    method: 'PUT', cookie: adminCookie, origin: service.url,
    body: { phone: ' 13800000001 ', password: PW_A },
  });
  assert.equal(setA.status, 200);
  assert.equal(setA.data.configured, true);
  assert.equal(setA.data.phone, '13800000001');
  assert.match(setA.data.updatedAt, ISO_RE);
  assert.equal(JSON.stringify(setA.data).includes(PW_A), false);
  assert.equal(JSON.stringify(setA.data).includes('verifier'), false);
  const setB = await sendHttp(service, `/api/admin/merchants/${merchantB.id}/mobile-credentials`, {
    method: 'PUT', cookie: adminCookie, origin: service.url,
    body: { phone: '13900000002', password: PW_B },
  });
  assert.equal(setB.status, 200);
  assert.equal(setB.data.phone, '13900000002');

  const wrong = await sendHttp(service, '/api/mobile/auth/login', {
    method: 'POST', origin: service.url, body: { phone: '13800000001', password: WRONG_PW },
  });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.data.error, { code: 'mobile_login_failed', message: '手机号或密码不正确。' });
  const unknown = await sendHttp(service, '/api/mobile/auth/login', {
    method: 'POST', origin: service.url, body: { phone: '13700000009', password: PW_A },
  });
  assert.equal(unknown.status, 401);
  assert.deepEqual(unknown.data.error, { code: 'mobile_login_failed', message: '手机号或密码不正确。' });

  const login = await sendHttp(service, '/api/mobile/auth/login', {
    method: 'POST', origin: service.url, body: { phone: '13800000001', password: PW_A },
  });
  assert.equal(login.status, 200);
  const loginCookies = login.headers.getSetCookie();
  assert.equal(loginCookies.length, 2);
  const mobileSetCookie = loginCookies[0];
  assert.match(mobileSetCookie,
    /^card_mobile_session=[A-Za-z0-9_-]{43}; Path=\/api; HttpOnly; SameSite=Strict; Max-Age=2592000; Expires=[^;]+$/);
  assert.equal(mobileSetCookie.includes('; Secure'), false);
  assert.match(loginCookies[1],
    /^card_mobile_session=; Path=\/api\/mobile; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT$/);
  const mobileToken = /^card_mobile_session=([A-Za-z0-9_-]{43});/.exec(mobileSetCookie)[1];
  const mobileCookie = `${MOBILE_COOKIE_NAME}=${mobileToken}`;
  assert.deepEqual(sortedKeys(login.data), ['expiresAt', 'merchant']);
  assert.equal(login.data.expiresAt, new Date(BASE_NOW + MOBILE_SESSION_TTL_MS).toISOString());
  assert.equal(JSON.stringify(login.data).includes(mobileToken), false);
  assert.equal(JSON.stringify(login.data).includes(PW_A), false);
  assert.equal(JSON.stringify(login.data).includes('verifier'), false);
  const loginB = await sendHttp(service, '/api/mobile/auth/login', {
    method: 'POST', origin: service.url, body: { phone: '13900000002', password: PW_B },
  });
  assert.equal(loginB.status, 200);
  const bToken = /^card_mobile_session=([A-Za-z0-9_-]{43});/.exec(loginB.headers.get('set-cookie'))[1];
  const cookieB = `${MOBILE_COOKIE_NAME}=${bToken}`;

  for (const badCookie of [undefined, `${mobileCookie}; ${mobileCookie}`, `${MOBILE_COOKIE_NAME}=bad`]) {
    const refused = await sendHttp(service, '/api/mobile/home', { cookie: badCookie });
    assert.equal(refused.status, 401);
    assert.equal(refused.data.error.code, 'mobile_session_required');
    const clearedCookies = refused.headers.getSetCookie();
    assert.equal(clearedCookies.length, 2);
    assert.match(clearedCookies[0],
      /^card_mobile_session=; Path=\/api; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT$/);
    assert.match(clearedCookies[1],
      /^card_mobile_session=; Path=\/api\/mobile; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT$/);
  }

  const homeRes = await sendHttp(service, '/api/mobile/home', { cookie: mobileCookie });
  assert.equal(homeRes.status, 200);
  assert.equal(homeRes.data.home.modules.hero.enabled, true);
  const versionBeforeHidden = homeRes.data.dataVersion;
  const hiddenHero = await sendHttp(service, '/api/mobile/home/hero', {
    method: 'PUT', cookie: mobileCookie, origin: service.url,
    body: { expectedDataVersion: versionBeforeHidden,
      module: { ...homeRes.data.home.modules.hero, enabled: false } },
  });
  assert.equal(hiddenHero.status, 400);
  assert.deepEqual(hiddenHero.data.error, { code: 'invalid_input', message: '品牌门面必须显示。' });
  const hiddenLayout = await sendHttp(service, '/api/mobile/home/layout', {
    method: 'PUT', cookie: mobileCookie, origin: service.url,
    body: { expectedDataVersion: versionBeforeHidden, moduleOrder: homeRes.data.home.moduleOrder,
      visibility: Object.fromEntries(homeRes.data.home.moduleOrder.map(key =>
        [key, key === 'hero' ? false : homeRes.data.home.modules[key].enabled])) },
  });
  assert.equal(hiddenLayout.status, 400);
  assert.deepEqual(hiddenLayout.data.error, { code: 'invalid_input', message: '品牌门面必须显示。' });
  assert.equal((await sendHttp(service, '/api/mobile/home', { cookie: mobileCookie })).data.dataVersion, versionBeforeHidden);

  const productsRes = await sendHttp(service, '/api/mobile/products?archived=0&limit=1', { cookie: mobileCookie });
  assert.equal(productsRes.status, 200);
  assert.deepEqual(sortedKeys(productsRes.data), ['dataVersion', 'items', 'limit', 'page', 'total']);
  assert.equal(productsRes.data.page, 1);
  assert.equal(productsRes.data.limit, 1);
  assert.equal(productsRes.data.total, 0);
  assert.deepEqual(productsRes.data.items, []);

  const contactBody = {
    schemaVersion: 2, name: 'HTTP联系人', phone: '13800138000', address: 'HTTP地址',
    qrMediaId: '', wechatId: 'http-wx',
  };
  const contactPut = await sendHttp(service, '/api/mobile/contact', {
    method: 'PUT', cookie: mobileCookie, origin: service.url, body: contactBody,
  });
  assert.equal(contactPut.status, 200);
  assert.equal(contactPut.data.name, 'HTTP联系人');
  assert.equal(contactPut.data.wechatId, 'http-wx');
  const contactGet = await sendHttp(service, '/api/mobile/contact', { cookie: mobileCookie });
  assert.equal(contactGet.status, 200);
  assert.equal(contactGet.data.name, 'HTTP联系人');
  assert.deepEqual(contactGet.data.assets, []);

  const bigPng = Buffer.concat([PNG, Buffer.alloc(307200 - PNG.length)]);
  const mediaCount = async () => (await f.db.query(
    'SELECT count(*)::int AS c FROM card_app.merchant_media WHERE merchant_id=$1', [merchantA.id],
  )).rows[0].c;
  const beforeUpload = await mediaCount();
  const uploaded = await uploadForm(service, mobileCookie, bigPng);
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  assert.deepEqual(sortedKeys(uploaded.data), ['bytes', 'contentType', 'hasPoster', 'id', 'kind']);
  assert.equal(uploaded.data.kind, 'image');
  assert.equal(uploaded.data.contentType, 'image/png');
  assert.equal(uploaded.data.bytes, 307200);
  assert.equal(uploaded.data.hasPoster, false);
  assert.equal(JSON.stringify(uploaded.data).includes('objectKey'), false);
  assert.equal(JSON.stringify(uploaded.data).includes('bucket'), false);
  const afterUpload = await mediaCount();
  assert.equal(afterUpload, beforeUpload + 1);

  const tooBig = Buffer.concat([PNG, Buffer.alloc(307201 - PNG.length)]);
  const tooBigRes = await uploadForm(service, mobileCookie, tooBig);
  assert.equal(tooBigRes.status, 413);
  assert.deepEqual(tooBigRes.data.error,
    { code: 'media_too_large', message: '图片不能超过 300 KiB。' });
  assert.equal(await mediaCount(), afterUpload);
  const extraField = await uploadForm(service, mobileCookie, PNG, { fields: { sourceMediaId: uploaded.data.id } });
  assert.equal(extraField.status, 400);
  assert.equal(extraField.data.error.code, 'invalid_mobile_input');
  assert.equal(await mediaCount(), afterUpload);
  const videoKind = await uploadForm(service, mobileCookie, PNG, { kind: 'video' });
  assert.equal(videoKind.status, 415);
  assert.equal(videoKind.data.error.code, 'unsupported_media');
  assert.equal(await mediaCount(), afterUpload);

  await f.db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE service_role');
    await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", ['service_role']);
    await tx.query(
      "INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES($1,'tag','tag-1','标签一')",
      [merchantA.id],
    );
  });
  const lastProductSave = () => f.requests.filter(request => request.name === 'card_mobile_v1_command'
    && request.parameters.p_args.operation === 'products.save').at(-1);
  const productPayload = patch => ({
    name: 'HTTP边界款', description: 'HTTP描述', categoryId: null, mediaIds: [uploaded.data.id], ...patch,
  });
  const httpProductCreate = await sendHttp(service, '/api/mobile/products', {
    method: 'POST', cookie: mobileCookie, origin: service.url,
    body: productPayload({ sku: 'SKU-HTTP', tagIds: ['tag-1'] }),
  });
  assert.equal(httpProductCreate.status, 201, JSON.stringify(httpProductCreate.data));
  const httpProductId = httpProductCreate.data.product.id;
  assert.equal(httpProductCreate.data.product.sku, 'SKU-HTTP');
  assert.deepEqual(httpProductCreate.data.product.tagIds, ['tag-1']);

  const putOmit = await sendHttp(service, `/api/mobile/products/${httpProductId}`, {
    method: 'PUT', cookie: mobileCookie, origin: service.url,
    body: productPayload({ description: '省略保留' }),
  });
  assert.equal(putOmit.status, 200, JSON.stringify(putOmit.data));
  assert.equal(putOmit.data.product.sku, 'SKU-HTTP');
  assert.deepEqual(putOmit.data.product.tagIds, ['tag-1']);
  assert.equal(Object.hasOwn(lastProductSave().parameters.p_args.input.product, 'sku'), false);
  assert.equal(Object.hasOwn(lastProductSave().parameters.p_args.input.product, 'tagIds'), false);

  const putNull = await sendHttp(service, `/api/mobile/products/${httpProductId}`, {
    method: 'PUT', cookie: mobileCookie, origin: service.url,
    body: productPayload({ description: 'null保留', sku: null, tagIds: null }),
  });
  assert.equal(putNull.status, 200, JSON.stringify(putNull.data));
  assert.equal(putNull.data.product.sku, 'SKU-HTTP');
  assert.deepEqual(putNull.data.product.tagIds, ['tag-1']);
  const nullProduct = lastProductSave().parameters.p_args.input.product;
  assert.equal(Object.hasOwn(nullProduct, 'sku'), false);
  assert.equal(Object.hasOwn(nullProduct, 'tagIds'), false);
  assert.deepEqual((await f.db.query(
    'SELECT sku,tag_ids FROM card_app.catalog_products WHERE merchant_id=$1 AND id=$2', [merchantA.id, httpProductId],
  )).rows[0], { sku: 'SKU-HTTP', tag_ids: ['tag-1'] });

  const putClear = await sendHttp(service, `/api/mobile/products/${httpProductId}`, {
    method: 'PUT', cookie: mobileCookie, origin: service.url,
    body: productPayload({ description: '清空', sku: '', tagIds: [] }),
  });
  assert.equal(putClear.status, 200, JSON.stringify(putClear.data));
  assert.equal(putClear.data.product.sku, '');
  assert.deepEqual(putClear.data.product.tagIds, []);
  const clearProduct = lastProductSave().parameters.p_args.input.product;
  assert.equal(Object.hasOwn(clearProduct, 'sku'), true);
  assert.equal(Object.hasOwn(clearProduct, 'tagIds'), true);
  assert.equal(clearProduct.sku, '');
  assert.deepEqual(clearProduct.tagIds, []);
  assert.deepEqual((await f.db.query(
    'SELECT sku,tag_ids FROM card_app.catalog_products WHERE merchant_id=$1 AND id=$2', [merchantA.id, httpProductId],
  )).rows[0], { sku: '', tag_ids: [] });

  const putWsBase = await sendHttp(service, `/api/mobile/products/${httpProductId}`, {
    method: 'PUT', cookie: mobileCookie, origin: service.url,
    body: productPayload({ description: '预设', sku: 'SKU-WS', tagIds: ['tag-1'] }),
  });
  assert.equal(putWsBase.status, 200, JSON.stringify(putWsBase.data));
  assert.equal(putWsBase.data.product.sku, 'SKU-WS');
  assert.deepEqual(putWsBase.data.product.tagIds, ['tag-1']);
  const putWsClear = await sendHttp(service, `/api/mobile/products/${httpProductId}`, {
    method: 'PUT', cookie: mobileCookie, origin: service.url,
    body: productPayload({ description: '空白清空', sku: '   ', tagIds: [] }),
  });
  assert.equal(putWsClear.status, 200, JSON.stringify(putWsClear.data));
  assert.equal(putWsClear.data.product.sku, '');
  assert.deepEqual(putWsClear.data.product.tagIds, []);
  const wsProduct = lastProductSave().parameters.p_args.input.product;
  assert.equal(wsProduct.sku, '');
  assert.deepEqual(wsProduct.tagIds, []);
  assert.deepEqual((await f.db.query(
    'SELECT sku,tag_ids FROM card_app.catalog_products WHERE merchant_id=$1 AND id=$2', [merchantA.id, httpProductId],
  )).rows[0], { sku: '', tag_ids: [] });

  const mediaPath = `/api/mobile/media/${uploaded.data.id}`;
  const mediaEtag = `"${createHash('sha256').update(bigPng).digest('hex')}"`;
  const blobCounts = () => ({ get: f.blobStore.getCount, range: f.blobStore.rangeCount });
  const mediaGetStart = f.requests.length;
  const mediaGet = await sendHttp(service, mediaPath, { cookie: mobileCookie });
  assert.equal(mediaGet.status, 200);
  assert.equal(mediaGet.headers.get('content-type'), 'image/png');
  assert.equal(mediaGet.headers.get('content-length'), '307200');
  assert.equal(mediaGet.headers.get('cache-control'), 'private, no-cache');
  assert.equal(mediaGet.headers.get('vary'), 'Cookie');
  assert.equal(mediaGet.headers.get('etag'), mediaEtag);
  assert.equal(mediaGet.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(mediaGet.headers.get('accept-ranges'), 'bytes');
  assert.deepEqual(mediaGet.bytes, bigPng);
  const mediaGetRequests = f.requests.slice(mediaGetStart);
  assert.equal(mediaGetRequests.filter(request => request.name === 'card_mobile_v1_read'
    && request.parameters.p_args.operation === 'media.ref').length, 2);
  assert.equal(mediaGetRequests.filter(request => request.name === 'card_mobile_v1_auth'
    && request.parameters.p_args.operation === 'session.get').length, 2);
  assert.equal(mediaGetRequests.some(request => request.name.startsWith('card_media_v2_')), false);

  const beforeHead = blobCounts();
  const headStart = f.requests.length;
  const mediaHead = await fetch(service.url + mediaPath, { method: 'HEAD', headers: { Cookie: mobileCookie } });
  assert.equal(mediaHead.status, 200);
  assert.equal(mediaHead.headers.get('content-type'), 'image/png');
  assert.equal(mediaHead.headers.get('content-length'), '307200');
  assert.equal(mediaHead.headers.get('cache-control'), 'private, no-cache');
  assert.equal(mediaHead.headers.get('vary'), 'Cookie');
  assert.equal(mediaHead.headers.get('etag'), mediaEtag);
  assert.equal((await mediaHead.arrayBuffer()).byteLength, 0);
  assert.deepEqual(blobCounts(), beforeHead);
  const headRequests = f.requests.slice(headStart);
  assert.equal(headRequests.filter(request => request.name === 'card_mobile_v1_read'
    && request.parameters.p_args.operation === 'media.ref').length, 1);
  assert.equal(headRequests.filter(request => request.name === 'card_mobile_v1_auth'
    && request.parameters.p_args.operation === 'session.get').length, 1);

  const before304 = blobCounts();
  for (const [method, extraHeaders] of [['GET', {}], ['HEAD', {}], ['GET', { Range: 'bytes=0-2' }]]) {
    const start304 = f.requests.length;
    const cached304 = await sendHttp(service, mediaPath, { method, cookie: mobileCookie,
      headers: { 'If-None-Match': mediaEtag, ...extraHeaders } });
    assert.equal(cached304.status, 304, method + JSON.stringify(extraHeaders));
    assert.equal(cached304.bytes.length, 0);
    assert.equal(cached304.headers.get('etag'), mediaEtag);
    assert.equal(cached304.headers.get('cache-control'), 'private, no-cache');
    assert.equal(cached304.headers.get('vary'), 'Cookie');
    assert.equal(cached304.headers.get('content-length'), null);
    assert.equal(cached304.headers.get('content-range'), null);
    const requests304 = f.requests.slice(start304);
    assert.equal(requests304.filter(request => request.name === 'card_mobile_v1_read'
      && request.parameters.p_args.operation === 'media.ref').length, 1);
    assert.equal(requests304.filter(request => request.name === 'card_mobile_v1_auth'
      && request.parameters.p_args.operation === 'session.get').length, 1);
    assert.equal(requests304.some(request => request.name.startsWith('card_media_v2_')), false);
    assert.deepEqual(blobCounts(), before304);
  }
  const wrongEtag = await sendHttp(service, mediaPath, { cookie: mobileCookie,
    headers: { 'If-None-Match': '"wrong"', Range: 'bytes=0-2' } });
  assert.equal(wrongEtag.status, 206);
  assert.equal(wrongEtag.headers.get('content-range'), 'bytes 0-2/307200');
  assert.equal(wrongEtag.headers.get('etag'), mediaEtag);
  assert.equal(wrongEtag.headers.get('cache-control'), 'private, no-cache');
  assert.equal(wrongEtag.headers.get('vary'), 'Cookie');
  assert.deepEqual(wrongEtag.bytes, bigPng.subarray(0, 3));

  const rangeRes = await fetch(service.url + mediaPath, {
    headers: { Cookie: mobileCookie, Range: 'bytes=0-2' },
  });
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get('content-range'), 'bytes 0-2/307200');
  assert.equal(rangeRes.headers.get('content-length'), '3');
  assert.equal(rangeRes.headers.get('cache-control'), 'private, no-cache');
  assert.equal(rangeRes.headers.get('vary'), 'Cookie');
  assert.equal(rangeRes.headers.get('etag'), mediaEtag);
  assert.equal(rangeRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
  assert.deepEqual(Buffer.from(await rangeRes.arrayBuffer()), bigPng.subarray(0, 3));

  const badRange = await fetch(service.url + mediaPath, {
    headers: { Cookie: mobileCookie, Range: 'bytes=10-2' },
  });
  assert.equal(badRange.status, 416);
  assert.equal(badRange.headers.get('content-range'), 'bytes */307200');
  assert.equal(badRange.headers.get('content-length'), '0');
  assert.equal(badRange.headers.get('cache-control'), 'no-store');
  assert.equal(badRange.headers.get('etag'), null);
  assert.equal(badRange.headers.get('vary'), null);
  assert.equal((await badRange.arrayBuffer()).byteLength, 0);

  const crossTenant = await sendHttp(service, mediaPath, { cookie: cookieB, headers: { 'If-None-Match': mediaEtag } });
  assert.equal(crossTenant.status, 404);
  assert.deepEqual(crossTenant.data.error, { code: 'media_not_found', message: '媒体文件不存在。' });
  assert.equal(crossTenant.headers.get('cache-control'), 'no-store');
  assert.equal(crossTenant.headers.get('etag'), null);
  const missingMedia = await sendHttp(service, `/api/mobile/media/${randomUUID()}`, { cookie: mobileCookie, headers: { 'If-None-Match': mediaEtag } });
  assert.equal(missingMedia.status, 404);
  assert.equal(missingMedia.data.error.code, 'media_not_found');
  assert.equal(missingMedia.headers.get('cache-control'), 'no-store');
  assert.equal(missingMedia.headers.get('etag'), null);

  const mediaSnapshot = async () => ({
    media: (await f.db.query('SELECT count(*)::int AS c FROM card_app.merchant_media WHERE merchant_id=$1', [merchantA.id])).rows[0].c,
    objects: (await f.db.query('SELECT count(*)::int AS c FROM storage.objects WHERE bucket_id=$1', ['card-business-private'])).rows[0].c,
  });
  const snapshotBeforeNegatives = await mediaSnapshot();

  // Authorization precedes Range validation: unauthenticated invalid ranges
  // return 401 and cross-tenant invalid ranges return 404, never 416.
  const beforePriority = blobCounts();
  const anonymousBadRange = await sendHttp(service, mediaPath, { headers: { Range: 'bytes=10-2', 'If-None-Match': mediaEtag } });
  assert.equal(anonymousBadRange.status, 401);
  assert.equal(anonymousBadRange.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(anonymousBadRange.headers.get('cache-control'), 'no-store');
  assert.equal(anonymousBadRange.headers.get('etag'), null);
  assert.equal(anonymousBadRange.data.error.code, 'mobile_session_required');
  assert.equal(anonymousBadRange.bytes.subarray(0, 4).equals(bigPng.subarray(0, 4)), false);
  const crossTenantRange = await sendHttp(service, mediaPath, { cookie: cookieB, headers: { Range: 'bytes=0-2', 'If-None-Match': mediaEtag } });
  assert.equal(crossTenantRange.status, 404);
  assert.deepEqual(crossTenantRange.data.error, { code: 'media_not_found', message: '媒体文件不存在。' });
  assert.equal(crossTenantRange.headers.get('cache-control'), 'no-store');
  assert.equal(crossTenantRange.headers.get('etag'), null);
  const crossTenantBadRange = await sendHttp(service, mediaPath, { cookie: cookieB, headers: { Range: 'bytes=10-2', 'If-None-Match': mediaEtag } });
  assert.equal(crossTenantBadRange.status, 404);
  assert.equal(crossTenantBadRange.data.error.code, 'media_not_found');
  assert.equal(crossTenantBadRange.headers.get('cache-control'), 'no-store');
  assert.equal(crossTenantBadRange.headers.get('etag'), null);
  const crossTenantHead = await fetch(service.url + mediaPath, { method: 'HEAD', headers: { Cookie: cookieB, 'If-None-Match': mediaEtag } });
  assert.equal(crossTenantHead.status, 404);
  assert.equal(crossTenantHead.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(crossTenantHead.headers.get('cache-control'), 'no-store');
  assert.equal(crossTenantHead.headers.get('etag'), null);
  assert.equal((await crossTenantHead.arrayBuffer()).byteLength, 0);
  assert.deepEqual(blobCounts(), beforePriority);

  // Resetting credentials and logging out invalidate old cookies for GET/HEAD/Range.
  const resetA = await sendHttp(service, adminSummaryPath, {
    method: 'PUT', cookie: adminCookie, origin: service.url,
    body: { phone: '13800000001', password: PW_A_NEW },
  });
  assert.equal(resetA.status, 200);
  assert.equal(resetA.data.configured, true);
  const beforeInvalid = blobCounts();
  const clearCookie = /^card_mobile_session=; Path=\/api; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT$/;
  const clearLegacyCookie = /^card_mobile_session=; Path=\/api\/mobile; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT$/;
  const assertClearedCookie = headers => {
    const cookies = headers.getSetCookie();
    assert.equal(cookies.length, 2);
    assert.match(cookies[0], clearCookie);
    assert.match(cookies[1], clearLegacyCookie);
  };
  const oldGet = await sendHttp(service, mediaPath, { cookie: mobileCookie, headers: { 'If-None-Match': mediaEtag } });
  assert.equal(oldGet.status, 401);
  assert.equal(oldGet.data.error.code, 'mobile_session_required');
  assertClearedCookie(oldGet.headers);
  assert.equal(oldGet.headers.get('cache-control'), 'no-store');
  assert.equal(oldGet.headers.get('etag'), null);
  assert.equal(oldGet.bytes.subarray(0, 4).equals(bigPng.subarray(0, 4)), false);
  const oldHead = await fetch(service.url + mediaPath, { method: 'HEAD', headers: { Cookie: mobileCookie, 'If-None-Match': mediaEtag } });
  assert.equal(oldHead.status, 401);
  assertClearedCookie(oldHead.headers);
  assert.equal(oldHead.headers.get('cache-control'), 'no-store');
  assert.equal(oldHead.headers.get('etag'), null);
  assert.equal((await oldHead.arrayBuffer()).byteLength, 0);
  const oldRange = await sendHttp(service, mediaPath, { cookie: mobileCookie, headers: { Range: 'bytes=0-2', 'If-None-Match': mediaEtag } });
  assert.equal(oldRange.status, 401);
  assert.equal(oldRange.data.error.code, 'mobile_session_required');
  assertClearedCookie(oldRange.headers);
  assert.equal(oldRange.headers.get('cache-control'), 'no-store');
  assert.equal(oldRange.headers.get('etag'), null);
  assert.equal(oldRange.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(oldRange.bytes.equals(bigPng.subarray(0, 3)), false);
  assert.deepEqual(blobCounts(), beforeInvalid);

  const loginAfterReset = await sendHttp(service, '/api/mobile/auth/login', {
    method: 'POST', origin: service.url, body: { phone: '13800000001', password: PW_A_NEW },
  });
  assert.equal(loginAfterReset.status, 200);
  const resetToken = /^card_mobile_session=([A-Za-z0-9_-]{43});/.exec(loginAfterReset.headers.get('set-cookie'))[1];
  const resetCookie = `${MOBILE_COOKIE_NAME}=${resetToken}`;
  const logoutRes = await sendHttp(service, '/api/mobile/auth/logout', {
    method: 'POST', cookie: resetCookie, origin: service.url,
  });
  assert.equal(logoutRes.status, 204);
  const loggedOutGet = await sendHttp(service, mediaPath, { cookie: resetCookie, headers: { 'If-None-Match': mediaEtag } });
  assert.equal(loggedOutGet.status, 401);
  assert.equal(loggedOutGet.data.error.code, 'mobile_session_required');
  assertClearedCookie(loggedOutGet.headers);
  assert.equal(loggedOutGet.headers.get('cache-control'), 'no-store');
  assert.equal(loggedOutGet.headers.get('etag'), null);
  const loggedOutHead = await fetch(service.url + mediaPath, { method: 'HEAD', headers: { Cookie: resetCookie, 'If-None-Match': mediaEtag } });
  assert.equal(loggedOutHead.status, 401);
  assertClearedCookie(loggedOutHead.headers);
  assert.equal(loggedOutHead.headers.get('cache-control'), 'no-store');
  assert.equal(loggedOutHead.headers.get('etag'), null);
  assert.equal((await loggedOutHead.arrayBuffer()).byteLength, 0);
  const loggedOutRange = await sendHttp(service, mediaPath, { cookie: resetCookie, headers: { Range: 'bytes=0-2', 'If-None-Match': mediaEtag } });
  assert.equal(loggedOutRange.status, 401);
  assert.equal(loggedOutRange.data.error.code, 'mobile_session_required');
  assert.equal(loggedOutRange.headers.get('cache-control'), 'no-store');
  assert.equal(loggedOutRange.headers.get('etag'), null);
  assert.equal(loggedOutRange.bytes.equals(bigPng.subarray(0, 3)), false);
  assert.deepEqual(blobCounts(), beforeInvalid);

  // Session revocation while the blob is being read: GET uses store.mobileGetMedia,
  // Range uses mediaControls.readRange; both must recheck session before bytes.
  const loginForRevoke = async () => {
    const loginRes = await sendHttp(service, '/api/mobile/auth/login', {
      method: 'POST', origin: service.url, body: { phone: '13800000001', password: PW_A_NEW },
    });
    assert.equal(loginRes.status, 200);
    const token = /^card_mobile_session=([A-Za-z0-9_-]{43});/.exec(loginRes.headers.get('set-cookie'))[1];
    return { token, cookie: `${MOBILE_COOKIE_NAME}=${token}`, digest: createHash('sha256').update(token).digest('hex') };
  };
  const revokeGetSession = await loginForRevoke();
  const beforeRevokeGet = blobCounts();
  revoke.armed = true; revoke.kind = 'get'; revoke.digest = revokeGetSession.digest;
  const revokedGet = await sendHttp(service, mediaPath, { cookie: revokeGetSession.cookie });
  assert.equal(revoke.armed, false);
  assert.equal(revoke.fired, 1);
  assert.equal(revokedGet.status, 401);
  assert.equal(revokedGet.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(revokedGet.data.error.code, 'mobile_session_required');
  assert.equal(revokedGet.bytes.subarray(0, 4).equals(bigPng.subarray(0, 4)), false);
  assert.equal(blobCounts().get, beforeRevokeGet.get + 1);
  assert.equal(blobCounts().range, beforeRevokeGet.range);
  assert.notEqual((await f.db.query(
    'SELECT revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [revokeGetSession.digest],
  )).rows[0].revoked_at, null);

  const revokeRangeSession = await loginForRevoke();
  const beforeRevokeRange = blobCounts();
  revoke.armed = true; revoke.kind = 'range'; revoke.digest = revokeRangeSession.digest;
  const revokedRange = await sendHttp(service, mediaPath, { cookie: revokeRangeSession.cookie, headers: { Range: 'bytes=0-2' } });
  assert.equal(revoke.armed, false);
  assert.equal(revoke.fired, 2);
  assert.equal(revokedRange.status, 401);
  assert.equal(revokedRange.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(revokedRange.data.error.code, 'mobile_session_required');
  assert.equal(revokedRange.bytes.equals(bigPng.subarray(0, 3)), false);
  assert.equal(revokedRange.headers.get('content-range'), null);
  assert.equal(blobCounts().range, beforeRevokeRange.range + 1);
  assert.equal(blobCounts().get, beforeRevokeRange.get);
  assert.notEqual((await f.db.query(
    'SELECT revoked_at FROM card_app.merchant_mobile_sessions WHERE token_digest=$1', [revokeRangeSession.digest],
  )).rows[0].revoked_at, null);
  assert.deepEqual(await mediaSnapshot(), snapshotBeforeNegatives);

  const adminWithMobileOnly = await sendHttp(service, adminSummaryPath, {
    cookie: mobileCookie, origin: service.url,
  });
  assert.equal(adminWithMobileOnly.status, 401);
  assert.equal(adminWithMobileOnly.data.error.code, 'admin_session_required');
  const adminWithBoth = await sendHttp(service, adminSummaryPath, {
    cookie: `${adminCookie}; ${mobileCookie}`, origin: service.url,
  });
  assert.equal(adminWithBoth.status, 200);
  assert.equal(adminWithBoth.data.configured, true);
  assert.equal(adminWithBoth.data.phone, '13800000001');
  const adminUnauth = await sendHttp(service, '/api/admin/merchants', { origin: service.url });
  assert.equal(adminUnauth.status, 401);
  assert.equal(adminUnauth.data.error.code, 'admin_session_required');

  const ownerWithMobile = await sendHttp(service, `/api/merchants/${merchantA.id}/company`, {
    cookie: mobileCookie, origin: service.url,
  });
  assert.equal(ownerWithMobile.status, 401);
  assert.equal(ownerWithMobile.data.error.code, 'merchant_session_required');
  const publicLegacy = await sendHttp(service, '/api/public/platform-contact', { cookie: mobileCookie });
  assert.equal(publicLegacy.status, 200);
  assert.equal(typeof publicLegacy.data, 'object');
  assert.equal(adminHeaders.cookie.startsWith(`card_admin_session=`), true);
});

test('PG mobile credentials accept custom 6–128 passwords and reject invalid inputs without changing stored verifier', async t => {
  const f = await createMobileRuntime(t);
  let merchant;
  await f.admin(async () => { merchant = await f.store.createMerchant('合成PG密码边界商家'); });
  const phone = '13800000161';
  const six = 'Ab1!xy';
  const set6 = await f.admin(() => f.store.setMobileCredentials(merchant.id, { phone, password: six }));
  assert.equal(set6.configured, true);
  assert.equal(set6.phone, phone);
  assert.match(set6.updatedAt, ISO_RE);
  assert.equal(JSON.stringify(set6).includes(six), false);
  const readVerifier = async () => (await f.db.query(
    'SELECT password_verifier FROM card_app.merchant_mobile_credentials WHERE merchant_id=$1', [merchant.id],
  )).rows[0].password_verifier;
  const verifier6 = await readVerifier();
  assert.match(verifier6, /^scrypt\$32768\$8\$3\$/);
  assert.equal(verifier6.includes(six), false);
  const login6 = await f.store.mobileLogin({ phone, password: six });
  assert.equal(login6.merchant.id, merchant.id);
  const token6 = login6.token;

  for (const password of ['12345', 'a'.repeat(129), '      ', 'abcde\x00f', 'abcde\x1ff', 'abcde\x7ff']) {
    await expectError(() => f.admin(() => f.store.setMobileCredentials(merchant.id, { phone, password })),
      'invalid_mobile_input', 400, '请检查填写内容。');
  }
  await expectError(() => f.admin(() => f.store.setMobileCredentials(merchant.id, {
    phone, password: 'abcdef', extra: true,
  })), 'invalid_mobile_input', 400, '请检查填写内容。');
  assert.equal(await readVerifier(), verifier6);
  assert.equal((await f.store.mobileLogin({ phone, password: six })).merchant.id, merchant.id);

  const eleven = 'Eleven-pass';
  const set11 = await f.admin(() => f.store.setMobileCredentials(merchant.id, { phone, password: eleven }));
  assert.equal(set11.configured, true);
  assert.equal(set11.phone, phone);
  assert.equal(JSON.stringify(set11).includes(eleven), false);
  const verifier11 = await readVerifier();
  assert.match(verifier11, /^scrypt\$32768\$8\$3\$/);
  assert.equal(verifier11.includes(eleven), false);
  assert.notEqual(verifier11, verifier6);
  await expectError(() => f.store.mobileGetSession(token6), 'mobile_session_required', 401);
  await expectError(() => f.store.mobileLogin({ phone, password: six }),
    'mobile_login_failed', 401, '手机号或密码不正确。');
  await expectError(() => f.store.mobileLogin({ phone, password: '12345' }),
    'invalid_mobile_input', 400, '请检查填写内容。');
  const login11 = await f.store.mobileLogin({ phone, password: eleven });
  assert.equal(login11.merchant.id, merchant.id);
});

test('mobile media controls reject ambient token and media id guards before any RPC or blob read', async t => {
  const f = await createMobileRuntime(t);
  let merchant;
  await f.admin(async () => { merchant = await f.store.createMerchant('合成媒体控制商家'); });
  await f.admin(() => f.store.setMobileCredentials(merchant.id, {
    phone: '13800000131', password: 'Synthetic-media-controls-2026!',
  }));
  const login = await f.store.mobileLogin({ phone: '13800000131', password: 'Synthetic-media-controls-2026!' });
  const token = login.token;
  const mobileActor = { kind: 'mobile', tokenDigest: createHash('sha256').update(token).digest('hex') };
  assert.equal(typeof f.mediaControls?.resolveMedia, 'function');
  assert.equal(typeof f.mediaControls?.readRange, 'function');
  const counts = () => ({ requests: f.requests.length, get: f.blobStore.getCount, range: f.blobStore.rangeCount });
  const assertRejected = async (actor, invoke, code, status) => {
    const before = counts();
    await expectError(() => f.runtime.runRequest(actor, invoke), code, status);
    assert.deepEqual(counts(), before);
  };
  const resolve = (actor, args) => () => f.mediaControls.resolveMedia({ method: 'mobileGetMedia', args });
  const range = (actor, args) => () => f.mediaControls.readRange({
    method: 'mobileGetMedia', args, range: { start: 0, end: 0 },
  });
  const mediaId = 'synthetic-media';
  for (const actor of [
    f.adminActor,
    { kind: 'owner', appId: APP, tokenDigest: 'b'.repeat(64) },
    { kind: 'service' },
    { kind: 'public' },
    { kind: 'mobile', tokenDigest: 'c'.repeat(64) },
  ]) {
    await assertRejected(actor, resolve(actor, [token, mediaId]), 'mobile_session_required', 401);
    await assertRejected(actor, range(actor, [token, mediaId]), 'mobile_session_required', 401);
  }
  for (const badToken of ['bad', '', 'a'.repeat(42), 'a'.repeat(44), 123, null]) {
    await assertRejected(mobileActor, resolve(mobileActor, [badToken, mediaId]), 'mobile_session_required', 401);
    await assertRejected(mobileActor, range(mobileActor, [badToken, mediaId]), 'mobile_session_required', 401);
  }
  for (const badMediaId of ['bad id', 'x'.repeat(129), 123, null, '']) {
    await assertRejected(mobileActor, resolve(mobileActor, [token, badMediaId]), 'media_not_found', 404);
    await assertRejected(mobileActor, range(mobileActor, [token, badMediaId]), 'media_not_found', 404);
  }
});

test('admin visitor showcase RPCs, frozen tag writes and v2 settings through the mobile runtime', async t => {
  const f = await createMobileRuntime(t, { visitor: true });
  const { store } = f;
  for (const name of ['getVisitorOverview', 'listVisitorProducts', 'getVisitorShowcase', 'saveVisitorShowcase']) {
    assert.equal(typeof store[name], 'function', name);
  }
  const merchant = await f.admin(() => store.createMerchant('合成展示商家'));
  const otherMerchant = await f.admin(() => store.createMerchant('合成展示商家B'));
  await f.admin(() => store.setMobileCredentials(merchant.id, { phone: '13800000401', password: PW_A }));
  const login = await store.mobileLogin({ phone: '13800000401', password: PW_A });
  const token = login.token;

  assert.deepEqual(await f.admin(() => store.getVisitorShowcase(merchant.id)), {
    columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }],
  });
  assert.deepEqual(await f.admin(() => store.getVisitorShowcase(otherMerchant.id)), {
    columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }],
  });
  await expectError(() => f.public(() => store.getVisitorShowcase(merchant.id)), 'admin_session_required', 401);
  await expectError(() => f.public(() => store.saveVisitorShowcase(merchant.id, {
    columns: [{ id: 'new', name: '其它' }, { id: 'hot', name: '热销' }],
  })), 'admin_session_required', 401);
  for (const badMerchantId of ['', 'bad id', 'x'.repeat(129), null, 123]) {
    await expectError(() => f.admin(() => store.getVisitorShowcase(badMerchantId)), 'merchant_not_found', 404);
    await expectError(() => f.admin(() => store.saveVisitorShowcase(badMerchantId, {
      columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }],
    })), 'merchant_not_found', 404);
  }
  await expectError(() => f.admin(() => store.getVisitorShowcase('merchant-missing')), 'merchant_not_found', 404);
  await expectError(() => f.admin(() => store.saveVisitorShowcase('merchant-missing', {
    columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }],
  })), 'merchant_not_found', 404);
  await expectError(() => f.admin(() => store.saveVisitorShowcase(merchant.id, {
    columns: [{ id: 'new', name: '新款' }],
  })), 'invalid_visitor_showcase', 400);
  await expectError(() => f.admin(() => store.saveVisitorShowcase(merchant.id, {
    columns: [{ id: 'new', name: '  ' }, { id: 'hot', name: '热销' }],
  })), 'visitor_showcase_name_invalid', 400);
  await expectError(() => f.admin(() => store.saveVisitorShowcase(merchant.id, {
    columns: [{ id: 'new', name: 'New' }, { id: 'hot', name: 'new' }],
  })), 'visitor_showcase_name_duplicate', 400);
  assert.deepEqual(await f.admin(() => store.saveVisitorShowcase(merchant.id, {
    columns: [{ id: 'new', name: ' 上新 ' }, { id: 'hot', name: '热卖' }],
  })), { columns: [{ id: 'new', name: '上新' }, { id: 'hot', name: '热卖' }] });
  assert.deepEqual(await f.admin(() => store.getVisitorShowcase(otherMerchant.id)), {
    columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }],
  });
  assert.ok(f.requests.some(request => request.name === 'card_visitor_v1_admin_get'
    && request.parameters.p_args.merchantId === merchant.id && Object.keys(request.parameters.p_args).join(',') === 'merchantId'));
  assert.ok(f.requests.some(request => request.name === 'card_visitor_v1_admin_save'
    && request.parameters.p_args.merchantId === merchant.id && Object.keys(request.parameters.p_args).sort().join(',') === 'columns,merchantId'));
  assert.deepEqual(await f.admin(() => store.saveVisitorShowcase(otherMerchant.id, {
    columns: [{ id: 'new', name: 'B上新' }, { id: 'hot', name: 'B热卖' }],
  })), { columns: [{ id: 'new', name: 'B上新' }, { id: 'hot', name: 'B热卖' }] });
  assert.deepEqual(await f.admin(() => store.getVisitorShowcase(merchant.id)), {
    columns: [{ id: 'new', name: '上新' }, { id: 'hot', name: '热卖' }],
  });
  assert.deepEqual((await f.db.query(
    'SELECT id,columns FROM card_app.visitor_showcase_settings ORDER BY id')).rows, [{
    id: 1, columns: [{ id: 'new', name: '新款' }, { id: 'hot', name: '热销' }],
  }]);

  const card0 = await store.mobileGetVisitorCard(token);
  assert.deepEqual(card0.showcase, {
    version: 2,
    columns: {
      new: { mode: 'all', productIds: [] },
      hot: { mode: 'all', productIds: [] },
    },
  });
  assert.deepEqual(card0.tags, [
    { id: 'new', name: '上新', count: 0 },
    { id: 'hot', name: '热卖', count: 0 },
  ]);

  // Legacy tag writes are frozen before any RPC or row mutation.
  const beforeTagRequests = f.requests.length;
  await expectError(() => store.mobileSaveTag(token, null, 'Alpha'), 'tag_write_disabled', 403);
  await expectError(() => store.mobileSaveTag(token, 'tag-1', 'Beta'), 'tag_write_disabled', 403);
  assert.equal(f.requests.length, beforeTagRequests);

  const uploaded = await store.mobileUploadMedia(token, { kind: 'image', bytes: PNG });
  const product = await store.mobileSaveProduct(token, null, {
    name: '款式一', description: '描述', categoryId: '', mediaIds: [uploaded.id],
  });
  const savedCard = await store.mobileSaveVisitorCard(token, {
    showcase: {
      version: 2,
      columns: {
        new: { mode: 'selected', productIds: [product.product.id] },
        hot: { mode: 'selected', productIds: [] },
      },
    },
  });
  assert.deepEqual(savedCard.showcase.columns.new, { mode: 'selected', productIds: [product.product.id] });
  assert.deepEqual(savedCard.tags, [
    { id: 'new', name: '上新', count: 1 },
    { id: 'hot', name: '热卖', count: 0 },
  ]);
  await expectError(() => store.mobileSaveVisitorCard(token, {
    showcase: { mode: 'selected', tabs: [] },
  }), 'invalid_input', 400);
  const overview = await f.public(() => store.getVisitorOverview(card0.slug));
  assert.deepEqual(overview.tags, [
    { id: 'new', name: '上新', count: 1 },
    { id: 'hot', name: '热卖', count: 0 },
  ]);
  const products = await f.public(() => store.listVisitorProducts(card0.slug, {}));
  assert.equal(products.tagId, 'new');
  assert.equal(products.total, 1);
  assert.deepEqual(products.items.map(item => item.id), [product.product.id]);
});

test('PG AI quota reserves atomically, refunds idempotently, isolates tenants and resets at Shanghai midnight', async t => {
  const f = await createMobileRuntime(t);
  const { store } = f;
  const jobA = 'mj-' + 'a'.repeat(32);
  const jobB = 'mj-' + 'b'.repeat(32);
  const jobC = 'mj-' + 'c'.repeat(32);
  const a = await f.admin(() => store.createMerchant('合成AI额度商家A'));
  const b = await f.admin(() => store.createMerchant('合成AI额度商家B'));
  await f.admin(() => store.setMobileCredentials(a.id, { phone: '13800000011', password: PW_A }));
  await f.admin(() => store.setMobileCredentials(b.id, { phone: '13900000012', password: PW_B }));
  assert.equal((await f.admin(() => store.getMerchant(a.id))).aiFlatDailyLimit, 0);
  for (const bad of [-1, 1000, 1.5, '5', true, null]) {
    let caught;
    try { await f.admin(() => store.updateMerchantConfig(a.id, { aiFlatDailyLimit: bad })); }
    catch (error) { caught = error; }
    assert.equal(caught?.code, 'invalid_input', String(bad));
  }
  assert.equal((await f.admin(() => store.getMerchant(a.id))).aiFlatDailyLimit, 0);
  assert.equal((await f.admin(() => store.updateMerchantConfig(a.id, { aiFlatDailyLimit: 2 }))).aiFlatDailyLimit, 2);
  assert.equal((await f.admin(() => store.getMerchant(a.id))).aiFlatDailyLimit, 2);
  for (const bad of ['', '   ', 'a'.repeat(101), null, 123]) {
    let caught;
    try { await f.admin(() => store.updateMerchantConfig(a.id, { name: bad })); }
    catch (error) { caught = error; }
    assert.equal(caught?.code, 'invalid_input', String(bad));
    assert.equal(caught?.status, 400, String(bad));
  }
  const renamed = await f.admin(() => store.updateMerchantConfig(a.id, { name: '  合成AI额度商家A改名  ' }));
  assert.equal(renamed.id, a.id);
  assert.equal(renamed.name, '合成AI额度商家A改名');
  assert.equal(renamed.aiFlatDailyLimit, 2);
  const afterRename = await f.admin(() => store.getMerchant(a.id));
  assert.equal(afterRename.id, a.id);
  assert.equal(afterRename.name, '合成AI额度商家A改名');
  assert.equal(afterRename.enabled, true);
  assert.equal(afterRename.sceneType, 'merchant');
  assert.equal(afterRename.aiFlatDailyLimit, 2);
  assert.equal((await f.admin(() => store.getMerchant(b.id))).name, '合成AI额度商家B');
  f.advance(Date.parse('2026-12-24T15:59:59.000Z') - f.clock);
  const tokenA = (await store.mobileLogin({ phone: '13800000011', password: PW_A })).token;
  const tokenB = (await store.mobileLogin({ phone: '13900000012', password: PW_B })).token;
  assert.equal((await store.mobileGetSession(tokenA)).merchant.aiFlatDailyLimit, 2);
  assert.deepEqual(await store.mobileGetAiQuota(tokenA),
    { enabled: true, dailyLimit: 2, usedToday: 0, remainingToday: 2 });
  assert.deepEqual(await store.mobileGetAiQuota(tokenB),
    { enabled: false, dailyLimit: 0, usedToday: 0, remainingToday: 0 });
  await expectError(() => store.mobileReserveAiFlatJob(tokenB), 'ai_quota_not_enabled', 403);

  const first = await store.mobileReserveAiFlatJob(tokenA);
  assert.match(first.reservationId, UUID_RE);
  assert.equal(first.quotaDate, '2026-12-24');
  assert.deepEqual(first.quota, { enabled: true, dailyLimit: 2, usedToday: 1, remainingToday: 1 });
  const second = await store.mobileReserveAiFlatJob(tokenA);
  assert.deepEqual(second.quota, { enabled: true, dailyLimit: 2, usedToday: 2, remainingToday: 0 });
  await expectError(() => store.mobileReserveAiFlatJob(tokenA), 'ai_quota_exhausted', 429);

  const attached = await store.mobileAttachAiFlatJob(tokenA, first.reservationId, jobA);
  assert.equal(attached.jobId, jobA);
  assert.equal(attached.state, 'reserved');
  assert.deepEqual(attached.quota, { enabled: true, dailyLimit: 2, usedToday: 2, remainingToday: 0 });
  assert.deepEqual(await store.mobileAttachAiFlatJob(tokenA, first.reservationId, jobA), attached);
  await expectError(() => store.mobileAttachAiFlatJob(tokenA, second.reservationId, jobA), 'ai_job_conflict', 409);
  await expectError(() => store.mobileAttachAiFlatJob(tokenA, first.reservationId, jobB), 'ai_job_conflict', 409);
  assert.equal((await store.mobileReleaseAiFlatJob(tokenA, first.reservationId)).refunded, false);

  const released = await store.mobileReleaseAiFlatJob(tokenA, second.reservationId);
  assert.equal(released.refunded, true);
  assert.deepEqual(released.quota, { enabled: true, dailyLimit: 2, usedToday: 1, remainingToday: 1 });
  assert.equal((await store.mobileReleaseAiFlatJob(tokenA, second.reservationId)).refunded, false);
  await expectError(() => store.mobileAttachAiFlatJob(tokenA, second.reservationId, jobB), 'ai_job_conflict', 409);

  assert.deepEqual(await store.mobileGetAiFlatJob(tokenA, jobA),
    { jobId: jobA, reservationId: first.reservationId, quotaDate: '2026-12-24', state: 'reserved' });
  const refunded = await store.mobileRefundAiFlatJob(tokenA, jobA);
  assert.equal(refunded.refunded, true);
  assert.deepEqual(refunded.quota, { enabled: true, dailyLimit: 2, usedToday: 0, remainingToday: 2 });
  assert.equal((await store.mobileRefundAiFlatJob(tokenA, jobA)).refunded, false);
  assert.equal((await store.mobileGetAiFlatJob(tokenA, jobA)).state, 'refunded');
  assert.equal((await store.mobileReleaseAiFlatJob(tokenA, first.reservationId)).refunded, false);

  await expectError(() => store.mobileGetAiFlatJob(tokenB, jobA), 'ai_job_not_found', 404);
  await expectError(() => store.mobileRefundAiFlatJob(tokenB, jobA), 'ai_job_not_found', 404);
  await expectError(() => store.mobileReleaseAiFlatJob(tokenB, first.reservationId), 'ai_reservation_not_found', 404);
  await expectError(() => store.mobileAttachAiFlatJob(tokenB, first.reservationId, jobC), 'ai_reservation_not_found', 404);
  assert.equal((await dbRow(f, 'SELECT state FROM card_app.merchant_ai_flat_jobs WHERE reservation_id=$1',
    [first.reservationId])).state, 'refunded');

  // Midnight in Asia/Shanghai (16:00 UTC) starts a fresh quota day.
  f.advance(1000);
  assert.deepEqual(await store.mobileGetAiQuota(tokenA),
    { enabled: true, dailyLimit: 2, usedToday: 0, remainingToday: 2 });
  const nextDay = await store.mobileReserveAiFlatJob(tokenA);
  assert.equal(nextDay.quotaDate, '2026-12-25');
  assert.deepEqual(nextDay.quota, { enabled: true, dailyLimit: 2, usedToday: 1, remainingToday: 1 });

  const aiRequests = f.requests.filter(request => request.name === 'card_mobile_v1_ai');
  assert.ok(aiRequests.length > 0);
  for (const request of aiRequests) {
    assert.deepEqual(sortedKeys(request.parameters), ['p_args', 'p_context', 'p_request']);
    assert.deepEqual(sortedKeys(request.parameters.p_args), ['input', 'operation']);
    assert.equal(Object.hasOwn(request.parameters.p_args.input, 'merchantId'), false);
    assert.equal(Object.hasOwn(request.parameters.p_args.input, 'quotaDate'), false);
  }
});

test('PG AI pipeline persists worker leases, drafts, redraws, publish pin state and media under mobile/service contexts', async t => {
  const f = await createMobileRuntime(t);
  const { store, runtime } = f;
  const a = await f.admin(() => store.createMerchant('合成流水线商家A'));
  const b = await f.admin(() => store.createMerchant('合成流水线商家B'));
  await f.admin(() => store.setMobileCredentials(a.id, { phone: '13800000021', password: PW_A }));
  await f.admin(() => store.setMobileCredentials(b.id, { phone: '13900000022', password: PW_B }));
  await f.admin(() => store.updateMerchantConfig(a.id, { aiFlatDailyLimit: 20 }));
  f.advance(Date.parse('2026-12-24T15:59:59.000Z') - f.clock);
  const tokenA = (await store.mobileLogin({ phone: '13800000021', password: PW_A })).token;
  const tokenB = (await store.mobileLogin({ phone: '13900000022', password: PW_B })).token;
  const video = await store.mobileUploadMedia(tokenA, { kind: 'video', bytes: MP4, contentType: 'video/mp4' });

  const created = await store.mobileCreateAiPipeline(tokenA, {
    sourceVideoMediaId: video.id, modelId: 'm-french',
  });
  assert.equal(created.pipeline.status, 'queued');
  assert.equal(created.pipeline.sceneId, 'studio');
  assert.equal(created.pipeline.poseId, null);
  assert.equal(created.pipeline.activePoseId, null);
  assert.equal(created.pipeline.product, null);
  assert.equal(created.pipeline.awaitingConfirm, false);
  assert.deepEqual(created.quota, { enabled: true, dailyLimit: 20, usedToday: 2, remainingToday: 18 });
  const pipelineId = created.pipeline.id;
  assert.match(pipelineId, UUID_RE);
  await expectError(() => store.mobileGetAiPipeline(tokenB, pipelineId), 'ai_pipeline_not_found', 404);
  await expectError(() => store.mobileCreateAiPipeline(tokenA, {
    sourceVideoMediaId: 'missing-video', modelId: 'm-french', sceneId: 'studio',
  }), 'invalid_mobile_input', 400);

  // Worker methods are service-only in the PG adapter.
  await expectError(() => store.aiPipelineClaimNext('worker-x', 60000), 'storage_backend_unavailable', 503);
  const category = await store.mobileSaveCategory(tokenA, null, '连衣裙');
  const pipelineCategories = await runtime.runWorker(() => store.aiPipelineCategories(a.id));
  assert.deepEqual(pipelineCategories, { items: [{ id: category.id, name: category.name }] });
  await expectError(() => store.aiPipelineCategories(a.id), 'storage_backend_unavailable', 503);
  const claim = await runtime.runWorker(() => store.aiPipelineClaimNext('worker-a', 60000));
  assert.equal(claim.claimed, true);
  assert.equal(claim.pipeline.id, pipelineId);
  assert.equal(claim.pipeline.leaseOwner, 'worker-a');
  assert.equal(claim.pipeline.attemptCount, 1);
  assert.match(claim.pipeline.flatReservationId, UUID_RE);
  assert.equal((await runtime.runWorker(() => store.aiPipelineClaimNext('worker-b', 60000))).claimed, false);
  assert.equal((await runtime.runWorker(() => store.aiPipelineHeartbeat(pipelineId, 'worker-a', 60000))).alive, true);
  assert.equal((await runtime.runWorker(() => store.aiPipelineHeartbeat(pipelineId, 'worker-b', 60000))).alive, false);
  await expectError(() => runtime.runWorker(() => store.aiPipelineUpdate(pipelineId, 'worker-b', { status: 'extracting' })),
    'ai_pipeline_conflict', 409);

  await runtime.runWorker(() => store.aiPipelineUpdate(pipelineId, 'worker-a', { status: 'extracting' }));
  const keyframes = [];
  for (let index = 0; index < 3; index += 1) {
    keyframes.push(await runtime.runWorker(() => store.aiPipelineImportImage(a.id, { bytes: PNG, contentType: 'image/png' })));
  }
  await runtime.runWorker(() => store.aiPipelineUpdate(pipelineId, 'worker-a', {
    status: 'flat_running', keyframeMediaIds: keyframes.map(item => item.id),
  }));
  const flatJob = 'mj-' + 'f'.repeat(32);
  const attached = await runtime.runWorker(() => store.aiPipelineAttachJob(pipelineId, 'worker-a', 'flat', flatJob));
  assert.equal(attached.pipeline.flatStudioJobId, flatJob);
  assert.deepEqual(await runtime.runWorker(() => store.aiPipelineAttachJob(pipelineId, 'worker-a', 'flat', flatJob)), attached);

  const flat = await runtime.runWorker(() => store.aiPipelineImportImage(a.id, { bytes: PNG, contentType: 'image/png' }));
  await runtime.runWorker(() => store.aiPipelineUpdate(pipelineId, 'worker-a', {
    status: 'copy_running', flatMediaId: flat.id,
  }));
  const draft = await runtime.runWorker(() => store.aiPipelineCreateDraftProduct(pipelineId, 'worker-a'));
  const productId = draft.pipeline.draftProductId;
  assert.match(productId, UUID_RE);
  assert.equal(draft.pipeline.product.name, 'AI 上新款');
  assert.equal(draft.pipeline.product.archived, true);
  assert.deepEqual(draft.pipeline.product.mediaIds, [flat.id]);
  assert.equal((await dbRow(f, 'SELECT archived FROM card_app.catalog_products WHERE id=$1', [productId])).archived, true);
  assert.deepEqual(await runtime.runWorker(() => store.aiPipelineCreateDraftProduct(pipelineId, 'worker-a')),
    draft);

  await runtime.runWorker(() => store.aiPipelineUpdate(pipelineId, 'worker-a', {
    generatedName: '法式针织开衫', generatedDescription: '柔软亲肤 #法式 #针织', generatedTags: ['法式', '针织'],
    categoryId: null, categoryConfidence: null,
  }));
  const copied = await runtime.runWorker(() => store.aiPipelineUpdateDraftProduct(pipelineId, 'worker-a', {
    name: '法式针织开衫', description: '柔软亲肤 #法式 #针织',
  }));
  assert.equal(copied.pipeline.product.name, '法式针织开衫');
  assert.equal(copied.pipeline.product.description, '柔软亲肤 #法式 #针织');

  const model = await runtime.runWorker(() => store.aiPipelineImportImage(a.id, { bytes: PNG, contentType: 'image/png' }));
  await runtime.runWorker(() => store.aiPipelineUpdate(pipelineId, 'worker-a', { status: 'model_running' }));
  await expectError(() => runtime.runWorker(() => store.aiPipelineUpdate(pipelineId, 'worker-a', { poseId: 'bad pose' })),
    'invalid_mobile_input', 400);
  const modelJob = 'mj-' + 'm'.repeat(32);
  assert.equal((await runtime.runWorker(() => store.aiPipelineAttachJob(pipelineId, 'worker-a', 'model', modelJob))).pipeline.modelStudioJobId, modelJob);
  const done = await runtime.runWorker(() => store.aiPipelineUpdate(pipelineId, 'worker-a', {
    status: 'pending_confirm', modelMediaId: model.id, poseId: 'pose-a',
  }));
  assert.equal(done.pipeline.status, 'pending_confirm');
  assert.equal(done.pipeline.poseId, 'pose-a');
  assert.equal(done.pipeline.activePoseId, null);
  assert.notEqual(done.pipeline.finishedAt, null);
  await runtime.runWorker(() => store.aiPipelineUpdateDraftProduct(pipelineId, 'worker-a', { mediaIds: [model.id, flat.id] }));
  const released = await runtime.runWorker(() => store.aiPipelineReleaseLease(pipelineId, 'worker-a'));
  assert.equal(released.released, true);
  assert.equal(released.pipeline.leaseOwner, null);

  const listed = await store.mobileListAiPipelines(tokenA);
  assert.equal(listed.items.length, 1);
  assert.equal(listed.items[0].awaitingConfirm, true);
  assert.deepEqual(listed.items[0].product.mediaIds, [model.id, flat.id]);
  assert.deepEqual((await store.mobileGetAiPipeline(tokenA, pipelineId)).pipeline.product.mediaIds, [model.id, flat.id]);

  // Fail a model redraw: old image/pose are kept and one quota is refunded.
  const redraw = await store.mobileRedrawAiPipeline(tokenA, pipelineId, { op: 'model', modelId: 'm-minimal' });
  assert.equal(redraw.pipeline.activeOp, 'model');
  assert.equal(redraw.pipeline.activeOpStatus, 'running');
  assert.equal(redraw.pipeline.activeModelId, 'm-minimal');
  assert.equal(redraw.pipeline.activeSceneId, 'studio');
  assert.equal(redraw.pipeline.activePoseId, null);
  assert.equal(redraw.pipeline.poseId, 'pose-a');
  assert.deepEqual(redraw.quota, { enabled: true, dailyLimit: 20, usedToday: 3, remainingToday: 17 });
  const redrawClaim = await runtime.runWorker(() => store.aiPipelineClaimNext('worker-r', 60000));
  assert.equal(redrawClaim.pipeline.id, pipelineId);
  const attemptedPose = await runtime.runWorker(() => store.aiPipelineUpdate(pipelineId, 'worker-r', { activePoseId: 'pose-b' }));
  assert.equal(attemptedPose.pipeline.activePoseId, 'pose-b');
  assert.equal(attemptedPose.pipeline.poseId, 'pose-a');
  const refunded = await runtime.runWorker(() => store.aiPipelineRefundReservation(pipelineId, 'worker-r', 'active', '模特图生成失败'));
  assert.equal(refunded.refunded, true);
  assert.deepEqual(refunded.quota, { enabled: true, dailyLimit: 20, usedToday: 2, remainingToday: 18 });
  assert.equal(refunded.pipeline.activeOpStatus, 'failed');
  assert.equal(refunded.pipeline.activeError, '模特图生成失败');
  assert.equal(refunded.pipeline.modelMediaId, model.id);
  assert.equal(refunded.pipeline.poseId, 'pose-a');
  assert.equal(refunded.pipeline.modelId, 'm-french');
  assert.deepEqual(refunded.pipeline.product.mediaIds, [model.id, flat.id]);
  await runtime.runWorker(() => store.aiPipelineReleaseLease(pipelineId, 'worker-r'));

  // Flat redraw keeps the existing model image and pose.
  const redrawFlat = await store.mobileRedrawAiPipeline(tokenA, pipelineId, { op: 'flat' });
  assert.equal(redrawFlat.pipeline.activeOp, 'flat');
  assert.equal(redrawFlat.pipeline.activePoseId, null);
  assert.equal((await runtime.runWorker(() => store.aiPipelineClaimNext('worker-f', 60000))).pipeline.id, pipelineId);
  const newFlat = await runtime.runWorker(() => store.aiPipelineImportImage(a.id, { bytes: PNG, contentType: 'image/png' }));
  const flatDone = await runtime.runWorker(() => store.aiPipelineUpdate(pipelineId, 'worker-f', {
    flatMediaId: newFlat.id, activeOp: null, activeOpStatus: null, activeReservationId: null,
    activeStudioJobId: null, activeModelId: null, activeSceneId: null, activePoseId: null,
  }));
  assert.equal(flatDone.pipeline.flatMediaId, newFlat.id);
  assert.equal(flatDone.pipeline.modelMediaId, model.id);
  assert.equal(flatDone.pipeline.poseId, 'pose-a');
  await runtime.runWorker(() => store.aiPipelineUpdateDraftProduct(pipelineId, 'worker-f', { mediaIds: [model.id, newFlat.id] }));
  await runtime.runWorker(() => store.aiPipelineReleaseLease(pipelineId, 'worker-f'));
  assert.deepEqual((await store.mobileGetAiPipeline(tokenA, pipelineId)).pipeline.product.mediaIds, [model.id, newFlat.id]);

  // Publishing clears pinning; re-archiving does not pin again and blocks redraw.
  await store.mobileSetProductArchived(tokenA, productId, false);
  assert.equal((await store.mobileListAiPipelines(tokenA)).items[0].awaitingConfirm, false);
  await store.mobileSetProductArchived(tokenA, productId, true);
  assert.equal((await store.mobileListAiPipelines(tokenA)).items[0].awaitingConfirm, false);
  await expectError(() => store.mobileRedrawAiPipeline(tokenA, pipelineId, { op: 'flat' }), 'ai_pipeline_conflict', 409);

  const readBack = await runtime.runWorker(() => store.aiPipelineGetMedia(a.id, newFlat.id));
  assert.equal(readBack.contentType, 'image/png');
  assert.equal(readBack.bytes, PNG.length);
  assert.deepEqual(readBack.content, PNG);

  // Image sources skip extraction state, persist nullable source and reuse uploaded ids.
  const imageOne = await store.mobileUploadMedia(tokenA, { kind: 'image', bytes: PNG, contentType: 'image/png' });
  const imageTwo = await store.mobileUploadMedia(tokenA, { kind: 'image', bytes: PNG, contentType: 'image/png' });
  const foreignImage = await store.mobileUploadMedia(tokenB, { kind: 'image', bytes: PNG, contentType: 'image/png' });
  for (const invalid of [
    { imageMediaIds: [video.id], modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [foreignImage.id], modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [imageOne.id, imageOne.id], modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [imageOne.id], sourceVideoMediaId: video.id, modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [], modelId: 'm-french', sceneId: 'studio' },
  ]) {
    await expectError(() => store.mobileCreateAiPipeline(tokenA, invalid), 'invalid_mobile_input', 400);
  }
  const imageCreated = await store.mobileCreateAiPipeline(tokenA, {
    imageMediaIds: [imageOne.id, imageTwo.id], modelId: 'm-french',
  });
  assert.equal(imageCreated.pipeline.status, 'flat_running');
  assert.equal(imageCreated.pipeline.sceneId, 'studio');
  assert.equal(imageCreated.pipeline.sourceVideoMediaId, null);
  assert.deepEqual(imageCreated.pipeline.keyframeMediaIds, [imageOne.id, imageTwo.id]);
  assert.equal(imageCreated.pipeline.flatMediaId, null);
  assert.deepEqual(imageCreated.quota, { enabled: true, dailyLimit: 20, usedToday: 5, remainingToday: 15 });
  const imageRow = await dbRow(f,
    'SELECT source_video_media_id,status,keyframe_media_ids FROM card_app.merchant_ai_pipelines WHERE id=$1',
    [imageCreated.pipeline.id]);
  assert.equal(imageRow.source_video_media_id, null);
  assert.equal(imageRow.status, 'flat_running');
  assert.deepEqual(imageRow.keyframe_media_ids, [imageOne.id, imageTwo.id]);
  const imageClaim = await runtime.runWorker(() => store.aiPipelineClaimNext('worker-image', 60000));
  assert.equal(imageClaim.claimed, true);
  assert.equal(imageClaim.pipeline.id, imageCreated.pipeline.id);
  assert.equal(imageClaim.pipeline.sourceVideoMediaId, null);
  assert.deepEqual(imageClaim.pipeline.keyframeMediaIds, [imageOne.id, imageTwo.id]);
  await runtime.runWorker(() => store.aiPipelineReleaseLease(imageCreated.pipeline.id, 'worker-image'));

  const retrySource = await store.mobileCreateAiPipeline(tokenA, {
    imageMediaIds: [imageOne.id], modelId: 'm-french',
  });
  const retryId = retrySource.pipeline.id;
  assert.equal((await runtime.runWorker(() => store.aiPipelineClaimNext('worker-retry', 60000))).pipeline.id, retryId);
  await runtime.runWorker(() => store.aiPipelineUpdate(retryId, 'worker-retry', {
    status: 'failed', failedStep: 'flat', errorCode: 'flat_failed', errorMessage: '失败', poseId: 'pose-old',
  }));
  await runtime.runWorker(() => store.aiPipelineReleaseLease(retryId, 'worker-retry'));
  const retried = await store.mobileRetryAiPipeline(tokenA, retryId);
  assert.equal(retried.pipeline.status, 'queued');
  assert.equal(retried.pipeline.poseId, 'pose-old');
  assert.equal(retried.pipeline.activePoseId, null);

  const pipelineRequests = f.requests.filter(request => request.name === 'card_mobile_v1_pipeline');
  assert.ok(pipelineRequests.length > 0);
  for (const request of pipelineRequests) {
    assert.deepEqual(sortedKeys(request.parameters), ['p_args', 'p_context', 'p_request']);
  }
});

async function dbRow(f, sql, params) {
  return (await f.db.query(sql, params)).rows[0];
}
