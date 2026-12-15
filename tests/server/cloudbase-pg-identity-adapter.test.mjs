import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { AdminAuthError as LocalAdminAuthError } from '../../src/server/local-admin-auth.mjs';
import { MERCHANT_STORE_METHODS } from '../../src/server/storage/contracts.mjs';
import { MerchantStoreError, StorageConfigurationError } from '../../src/server/storage/errors.mjs';
import { AdminAuthError } from '../../src/server/storage/domain/admin-auth.mjs';
import { UiConfigError } from '../../src/server/local-ui-config.mjs';
import { createCloudbasePgClient } from '../../src/server/storage/cloudbase-pg/client.mjs';
import { createCloudbasePgIdentityClient, createCloudbasePgIdentityFixture } from '../../src/server/storage/cloudbase-pg/identity-adapter.mjs';
import { ADMIN_ERROR_TUPLES, IDENTITY_ERROR_TUPLES, decodeIdentityError } from '../../src/server/storage/cloudbase-pg/identity-errors.mjs';
import { BUSINESS_ERROR_TUPLES, decodeBusinessError } from '../../src/server/storage/cloudbase-pg/error-protocol.mjs';
import { IDENTITY_RPC_DESCRIPTORS, createIdentityRpcRegistry } from '../../src/server/storage/cloudbase-pg/identity-registry.mjs';
import { RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/rpc-registry.mjs';
import { createIdentityHarness } from '../support/cloudbase-pg-identity-harness.mjs';

const appA = 'wx1111111111111111', appB = 'wx2222222222222222';
const digest = value => createHash('sha256').update(value).digest('hex');
const adminActor = { kind: 'admin', tokenDigest: 'a'.repeat(64), epoch: 'A'.repeat(43) };
const rawMerchant = overrides => ({ id: 'historical-text-id', name: '合成账号', enabled: true, sceneType: 'merchant', expireAtMs: null, uiConfig: null, ...overrides });
const errorCode = (code, status, Constructor = MerchantStoreError) => error => error instanceof Constructor && error.code === code && error.status === status;
const cookie = token => ({ headers: { cookie: `card_admin_session=${token}` }, socket: {} });
const tick = () => new Promise(setImmediate);

test('identity registry freezes 19 exact capabilities while the production registry remains empty', () => {
  assert.equal(IDENTITY_RPC_DESCRIPTORS.length, 19);
  assert.deepEqual(RPC_DESCRIPTORS, []);
  const registry = createIdentityRpcRegistry();
  assert.ok(Object.isFrozen(registry));
  for (const descriptor of IDENTITY_RPC_DESCRIPTORS) {
    assert.equal(descriptor.retry, 'none');
    assert.ok(Object.isFrozen(descriptor));
    assert.ok(Object.isFrozen(registry[descriptor.name]));
    assert.match(descriptor.name, /^card_identity_v1_[a-z_]+$/);
  }
  assert.equal(registry.card_identity_v1_merchant_get.validateResult(rawMerchant()), true);
  assert.equal(registry.card_identity_v1_merchant_get.validateResult(rawMerchant({ secret: 'unexpected' })), false);
  assert.equal(registry.card_identity_v1_merchant_get.validateResult(rawMerchant({ expireAtMs: Number.MAX_SAFE_INTEGER + 1 })), false);
  assert.equal(registry.card_identity_v1_merchant_get.validateResult(rawMerchant({ uiConfig: { unknown: {} } })), false);
});

test('identity decoder extends the whitelist with the same administrator constructor and no raw messages', () => {
  assert.equal(AdminAuthError, LocalAdminAuthError);
  assert.equal(BUSINESS_ERROR_TUPLES.length, 201);
  assert.equal(ADMIN_ERROR_TUPLES.length, 7);
  assert.equal(IDENTITY_ERROR_TUPLES.length, 3);
  for (const tuple of [...ADMIN_ERROR_TUPLES, ...IDENTITY_ERROR_TUPLES]) {
    const input = { status: tuple.status, payload: { code: `DATABASE_PT${tuple.status}`,
      message: `CARD_ERROR_V1:${JSON.stringify({ code: tuple.code, messageKey: tuple.messageKey })}` } };
    const error = decodeIdentityError(input);
    assert.equal(error.constructor, ADMIN_ERROR_TUPLES.includes(tuple) ? AdminAuthError : MerchantStoreError);
    assert.equal(error.message, tuple.message);
    assert.equal(error.code, tuple.code);
    assert.equal(error.status, tuple.status);
    assert.equal(decodeBusinessError(input), null);
    assert.equal(decodeIdentityError({ ...input, status: tuple.status + 1 }), null);
    assert.equal(decodeIdentityError({ ...input, payload: { ...input.payload, message: input.payload.message.replace('"default"', '"unknown"') } }), null);
    assert.equal(decodeIdentityError({ ...input, payload: { ...input.payload, message: input.payload.message.replace('}', ',"raw":"SYNTHETIC"}') } }), null);
  }
  for (const input of [null, [], false, {}, { status: 401, payload: { code: 'DATABASE_PT401', message: 'SYNTHETIC raw SQL' } }]) {
    assert.equal(decodeIdentityError(input), null);
  }
});

test('fixture retains all 66 methods, reports exactly 15 implemented and refuses every remaining capability', async t => {
  let calls = 0;
  const f = await createCloudbasePgIdentityFixture({ client: { async rpc() { calls++; } } });
  t.after(f.close);
  assert.equal(f.capabilities.total, 66);
  assert.equal(f.capabilities.implemented.length, 15);
  assert.equal(f.capabilities.unimplemented.length, 51);
  assert.ok(MERCHANT_STORE_METHODS.every(name => typeof f.store[name] === 'function'));
  for (const name of f.capabilities.unimplemented) await assert.rejects(f.store[name](), errorCode('storage_capability_unimplemented', 503));
  await assert.rejects(f.store.getMerchantDetails('id'), errorCode('storage_capability_unimplemented', 503));
  await assert.rejects(f.store.issueInvite('id'), errorCode('storage_capability_unimplemented', 503));
  assert.equal(calls, 0);
  assert.equal(f.adminAuth.enabled, false);
  assert.equal(Object.hasOwn(f.adminAuth, 'setCookie'), false);
  await assert.rejects(f.adminAuth.login({}), errorCode('admin_configuration_error', 503, AdminAuthError));
});

test('Node preserves UiConfigError, merchant validation and invalid-session short circuit before RPC', async t => {
  let calls = 0;
  const f = await createCloudbasePgIdentityFixture({ client: { async rpc() { calls++; } } });
  t.after(f.close);
  await assert.rejects(f.store.createMerchant(''), errorCode('invalid_input', 400));
  await assert.rejects(f.store.createMerchant('valid', { sceneType: 'wrong' }), error => error instanceof UiConfigError);
  await assert.rejects(f.store.createMerchant('valid', { expireAt: '2026-02-30T00:00:00Z' }), error => error instanceof UiConfigError);
  await assert.rejects(f.store.updateMerchantConfig('id', {}), error => error instanceof UiConfigError);
  await assert.rejects(f.store.updateMerchantConfig('id', { uiConfig: { showcase: { showCode: 1 } } }), error => error instanceof UiConfigError);
  await assert.rejects(f.store.setMerchantEnabled('id', 1), errorCode('invalid_input', 400));
  await assert.rejects(f.store.issueInvite('id', { appId: 'wrong' }), errorCode('invalid_input', 400));
  await assert.rejects(f.store.createWechatSession(appA, 'open', 1000), errorCode('wechat_configuration_error', 503));
  assert.equal(await f.store.getWechatSession(appA, 'bad'), null);
  assert.equal(await f.store.getWechatSession(appA, {}), null);
  await assert.rejects(f.store.redeemWechatInvite(appA, 'bad', ''), errorCode('invalid_invite', 400));
  await assert.rejects(f.store.redeemWechatInvite(appA, 'bad', 'code'), errorCode('merchant_session_required', 401));
  assert.equal(calls, 0);
});

test('canonical envelopes replay identical write bytes, refresh nowMs and retain original generated ID', async t => {
  let now = 10_000;
  const calls = [];
  const f = await createCloudbasePgIdentityFixture({ now: () => now, client: { async rpc(name, params) {
    calls.push({ name, params });
    return rawMerchant({ id: params.p_args.id, name: params.p_args.name, sceneType: params.p_args.sceneType,
      expireAtMs: params.p_args.expireAtMs, uiConfig: params.p_args.uiConfig });
  } } });
  t.after(f.close);
  const envelope = f.newEnvelope();
  const perform = () => f.runWithContext({ actor: adminActor, envelope }, () => f.store.createMerchant(' 合成 ', {
    sceneType: 'personal', expireAt: '2026-11-30T12:00:00+08:00', uiConfig: { tabs: { company: '个人页' } },
  }));
  const first = await perform();
  now += 100;
  const second = await perform();
  assert.deepEqual(second, first);
  assert.equal(first.id, envelope.entityId);
  assert.equal(first.expireAt, '2026-11-30T04:00:00.000Z');
  assert.equal(first.uiConfig.tabs.company, '个人页');
  assert.equal(first.uiConfig.tabs.products, '作品集');
  assert.deepEqual(calls[0].params.p_request, calls[1].params.p_request);
  assert.equal(calls[1].params.p_context.nowMs, 10_100);
  assert.ok(Number.isSafeInteger(calls[0].params.p_context.clockSampleMs));
  assert.ok(calls[1].params.p_context.clockSampleMs >= calls[0].params.p_context.clockSampleMs);
  assert.ok(calls[0].params.p_context.clockSampleMs > calls[0].params.p_context.nowMs);
  const { canonicalText, requestHash } = calls[0].params.p_request;
  assert.equal(requestHash, digest(canonicalText));
  const canonical = JSON.parse(canonicalText);
  assert.deepEqual(Object.keys(canonical), ['v', 'operation', 'actor', 'args', 'issuedAtMs']);
  assert.deepEqual(canonical.args, calls[0].params.p_args);
  assert.equal(canonical.operation, calls[0].name);
  assert.equal(canonicalText.includes(envelope.token), false);
  assert.equal(canonicalText.includes(envelope.inviteCode), false);
  assert.equal(Object.hasOwn(canonical, 'clockSampleMs'), false);
});

test('AsyncLocalStorage isolates concurrent and nested actors without a latest-login cache', async t => {
  const calls = [];
  const f = await createCloudbasePgIdentityFixture({ client: { async rpc(name, params) { calls.push(params); return rawMerchant(); } } });
  t.after(f.close);
  const other = { ...adminActor, tokenDigest: 'b'.repeat(64) };
  await Promise.all([
    f.runWithContext({ actor: adminActor }, async () => { await tick(); await f.store.getMerchant('historical-text-id'); }),
    f.runWithContext({ actor: other }, async () => { await f.store.getMerchant('historical-text-id'); await tick(); }),
  ]);
  assert.deepEqual(new Set(calls.map(call => call.p_context.actor.tokenDigest)), new Set([adminActor.tokenDigest, other.tokenDigest]));
  await f.runWithContext({ actor: adminActor }, async () => {
    await f.runWithContext({ actor: other }, () => f.store.getMerchant('historical-text-id'));
    await f.store.getMerchant('historical-text-id');
  });
  await f.store.getMerchant('historical-text-id');
  assert.equal(calls.at(-2).p_context.actor.tokenDigest, adminActor.tokenDigest);
  assert.deepEqual(calls.at(-1).p_context.actor, { kind: 'public' });
});

test('merchant expiry display advances the injected logical clock by actual transport elapsed time', async t => {
  const f = await createCloudbasePgIdentityFixture({ now: () => 0, client: { async rpc() {
    await new Promise(resolve => setTimeout(resolve, 50));
    return rawMerchant({ expireAtMs: 25 });
  } } });
  t.after(f.close);
  const result = await f.store.getMerchant('historical-text-id');
  assert.equal(result.expireAt, '1970-01-01T00:00:00.025Z');
  assert.equal(result.isExpired, true);
});

test('owner token methods derive actor from exact app/token and reject conflicting supplied actor', async t => {
  const token = 'B'.repeat(43);
  const calls = [];
  const f = await createCloudbasePgIdentityFixture({ client: { async rpc(name, params) {
    calls.push(params);
    if (name.endsWith('owner_session_get')) return { appId: appA, openId: 'synthetic_open', expiresAtMs: 20_000, merchant: null };
    return {};
  } } });
  t.after(f.close);
  const session = await f.store.getWechatSession(appA, token);
  assert.equal(session.expiresAt, 20_000);
  assert.deepEqual(calls[0].p_context.actor, { appId: appA, kind: 'owner', tokenDigest: digest(token) });
  assert.equal(JSON.stringify(calls).includes(token), false);
  await assert.rejects(f.runWithContext({ actor: adminActor }, () => f.store.getWechatSession(appA, token)), errorCode('merchant_session_required', 401));
  await assert.rejects(f.runWithContext({ actor: { kind: 'owner', appId: appB, tokenDigest: digest(token) } },
    () => f.store.revokeWechatSession(appA, token)), errorCode('merchant_session_required', 401));
  assert.equal(calls.length, 1);
});

test('session creation and invite issue return only the original envelope secrets and exact expiry types', async t => {
  let now = 1000;
  const calls = [];
  const f = await createCloudbasePgIdentityFixture({ now: () => now, client: { async rpc(name, params) {
    calls.push({ name, params });
    return { expiresAtMs: params.p_args.expiresAtMs, ...(name.endsWith('owner_session_create') ? { merchant: null } : {}) };
  } } });
  t.after(f.close);
  const envelope = f.newEnvelope();
  now = 2000;
  const signed = await f.runWithContext({ actor: { kind: 'service' }, envelope }, () => f.store.createWechatSession(appA, 'synthetic_open', 5000));
  assert.equal(signed.token, envelope.token);
  assert.equal(signed.expiresAt, new Date(6000).toISOString());
  const invite = await f.runWithContext({ actor: adminActor, envelope }, () => f.store.issueInvite('historical-text-id', { appId: appA }));
  assert.equal(invite.code, envelope.inviteCode);
  assert.equal(invite.expiresAt, new Date(1000 + 86_400_000).toISOString());
  assert.equal(calls[0].params.p_args.tokenDigest, digest(envelope.token));
  assert.equal(calls[1].params.p_args.codeDigest, digest(envelope.inviteCode));
  assert.equal(JSON.stringify(calls).includes(envelope.token), false);
  assert.equal(JSON.stringify(calls).includes(envelope.inviteCode), false);
});

test('adapter validates transport shapes, limits decoder injection and sanitizes unknown failures', async t => {
  for (const value of [rawMerchant({ token: 'SYNTHETIC' }), rawMerchant({ expireAtMs: Number.MAX_SAFE_INTEGER + 1 }), null]) {
    const f = await createCloudbasePgIdentityFixture({ client: { async rpc() { return value; } } });
    t.after(f.close);
    await assert.rejects(f.store.getMerchant('id'), errorCode('storage_backend_unavailable', 503, StorageConfigurationError));
  }
  const f = await createCloudbasePgIdentityFixture({ client: { async rpc() { throw new Error('SYNTHETIC SECRET SQL'); } } });
  t.after(f.close);
  await assert.rejects(f.store.getMerchant('id'), error => error.code === 'storage_backend_unavailable' && !String(error).includes('SYNTHETIC'));
  const environment = { CARD_CLOUDBASE_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438', CARD_CLOUDBASE_REGION: 'ap-shanghai',
    CARD_CLOUDBASE_BASE_URL: 'https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com',
    CLOUDBASE_APIKEY: ['{}', '{"role":"service_role"}', 'synthetic'].map(value => Buffer.from(value).toString('base64url')).join('.') };
  assert.throws(() => createCloudbasePgClient({ environment, businessErrorDecoder: () => new Error('unsafe') }), errorCode('storage_configuration_error', 503, StorageConfigurationError));
  const client = createCloudbasePgIdentityClient({ environment, fetchImpl: async () => Response.json({ code: 'DATABASE_PT401',
    message: 'CARD_ERROR_V1:{"code":"admin_session_required","messageKey":"default"}' }, { status: 401 }) });
  await assert.rejects(client.rpc('card_identity_v1_merchant_get', {}), errorCode('admin_session_required', 401, AdminAuthError));
});

test('close waits for accepted work, closes the shared client once and preserves admin closed errors', async () => {
  let release, closes = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const f = await createCloudbasePgIdentityFixture({ client: { async rpc() { await gate; return rawMerchant(); },
    close() { closes++; } } });
  const pending = f.store.getMerchant('id');
  const closing = f.close();
  assert.equal(f.store.close(), closing);
  const adminClosing = f.adminAuth.close();
  await assert.rejects(f.store.getMerchant('id'), errorCode('storage_closed', 503));
  await assert.rejects(f.adminAuth.requireSession(cookie('A'.repeat(43))), errorCode('admin_store_unavailable', 503, AdminAuthError));
  assert.equal(closes, 0);
  release();
  await pending;
  await closing;
  await adminClosing;
  assert.equal(closes, 1);
});

test('invalid fixture construction and administrator transport errors never expose supplied diagnostics', async t => {
  for (const options of [null, [], { get client() { throw new Error('SYNTHETIC SECRET'); } }]) {
    await assert.rejects(createCloudbasePgIdentityFixture(options), errorCode('storage_configuration_error', 503, StorageConfigurationError));
  }
  assert.throws(() => createCloudbasePgIdentityClient({ get environment() { throw new Error('SYNTHETIC SECRET'); } }),
    errorCode('storage_configuration_error', 503, StorageConfigurationError));
  await assert.rejects(createCloudbasePgIdentityFixture({ client: { async rpc() { throw new Error('SYNTHETIC SECRET'); } },
    adminConfiguration: { username: 'synthetic', password: 'Synthetic-transport-password' } }),
  error => errorCode('admin_store_unavailable', 503, AdminAuthError)(error) && !String(error).includes('SYNTHETIC'));
  const f = await createCloudbasePgIdentityFixture({ client: { async rpc() {}, close() { throw new Error('SYNTHETIC SECRET'); } } });
  await assert.rejects(f.adminAuth.close(), errorCode('admin_store_unavailable', 503, AdminAuthError));
  t.after(async () => { try { await f.close(); } catch { /* Already asserted controlled close failure. */ } });
});

test('actual in-memory PostgreSQL keeps admin epochs, sessions, replay and all stored results free of raw secrets', async t => {
  const harness = await createIdentityHarness(t);
  let failLoginTransport = false;
  const client = { rpc(name, args) {
    if (failLoginTransport && name === 'card_identity_v1_admin_session_create') throw new StorageConfigurationError('storage_backend_unavailable');
    return harness.client.rpc(name, args);
  } };
  let now = Date.parse('2026-11-30T12:00:00Z');
  const configuration = { username: 'synthetic_adapter_admin', password: 'Synthetic-adapter-password-B4',
    publicOrigin: 'https://synthetic.invalid', sessionTtlMs: 60_000 };
  const first = await createCloudbasePgIdentityFixture({ client, adminConfiguration: configuration, now: () => now });
  t.after(first.close);
  const signed = await first.adminAuth.login({ account: configuration.username, password: configuration.password });
  assert.equal(typeof signed.expiresAt, 'number');
  assert.equal((await first.adminAuth.requireSession(cookie(signed.token))).admin.id, configuration.username);
  const loginEnvelope = first.newEnvelope();
  const replayLogin = previousToken => first.runWithContext({ actor: { kind: 'service' }, envelope: loginEnvelope },
    () => first.adminAuth.login({ account: configuration.username, password: configuration.password }, previousToken));
  await replayLogin('');
  await assert.rejects(replayLogin('C'.repeat(43)), errorCode('idempotency_conflict', 409));
  failLoginTransport = true;
  await assert.rejects(first.adminAuth.login({ account: configuration.username, password: configuration.password }),
    errorCode('admin_store_unavailable', 503, AdminAuthError));
  failLoginTransport = false;
  const { rows: [{ epoch }] } = await harness.db.query('SELECT credential_epoch AS epoch FROM card_admin.admin_credentials');
  const admin = (fn, envelope) => first.runWithContext({ actor: { kind: 'admin', tokenDigest: digest(signed.token), epoch }, ...(envelope ? { envelope } : {}) }, fn);
  const envelope = first.newEnvelope();
  const created = await admin(() => first.store.createMerchant('合成账号'), envelope);
  assert.deepEqual(await admin(() => first.store.createMerchant('合成账号'), envelope), created);
  await assert.rejects(admin(() => first.store.createMerchant('合成不同参数'), envelope), errorCode('idempotency_conflict', 409));
  const owner = await first.runWithContext({ actor: { kind: 'service' } }, () => first.store.createWechatSession(appA, 'synthetic_adapter_open', 60_000));
  const invite = await admin(() => first.store.issueInvite(created.id, { appId: appA }));
  assert.deepEqual(await first.store.redeemWechatInvite(appA, owner.token, invite.code), { merchantId: created.id });
  assert.equal((await first.store.getWechatSession(appA, owner.token)).merchant.id, created.id);
  const second = await createCloudbasePgIdentityFixture({ client: harness.client, adminConfiguration: configuration, now: () => now });
  t.after(second.close);
  await second.adminAuth.revoke(signed.token);
  await assert.rejects(first.adminAuth.requireSession(cookie(signed.token)), errorCode('admin_session_required', 401, AdminAuthError));
  const storage = (await harness.db.query(`SELECT jsonb_build_object(
    'credentials',(SELECT jsonb_agg(c) FROM card_admin.admin_credentials c),
    'sessions',(SELECT jsonb_agg(s) FROM card_app.wechat_sessions s),
    'invites',(SELECT jsonb_agg(i) FROM card_app.activation_invites i),
    'operations',(SELECT jsonb_agg(o) FROM card_app.operation_requests o)) AS value`)).rows[0].value;
  const stored = JSON.stringify(storage);
  for (const secret of [signed.token, owner.token, invite.code, configuration.password]) assert.equal(stored.includes(secret), false);
  assert.ok(storage.operations.every(row => !Object.hasOwn(row, 'canonical_text')));
  const rotated = await createCloudbasePgIdentityFixture({ client: harness.client,
    adminConfiguration: { ...configuration, password: configuration.password + '-rotated' }, now: () => now });
  t.after(rotated.close);
  await assert.rejects(first.adminAuth.login({ username: configuration.username, password: configuration.password }), errorCode('admin_store_unavailable', 503, AdminAuthError));
  now += 60_001;
  assert.equal(await first.store.getWechatSession(appA, owner.token), null);
});

test('actual PostgreSQL credential rotation during an in-flight KDF rejects the stale login before issuing a session', async t => {
  const harness = await createIdentityHarness(t);
  const configuration = { username: 'synthetic_kdf_admin', password: 'Synthetic-kdf-password-B4' };
  const stale = await createCloudbasePgIdentityFixture({ client: harness.client, adminConfiguration: configuration });
  t.after(stale.close);
  const { hashAdminPassword } = await import('../../src/server/storage/domain/admin-auth.mjs');
  const passwordHash = await hashAdminPassword(configuration.password + '-rotated');
  const pending = stale.adminAuth.login({ username: configuration.username, password: configuration.password });
  const rejected = assert.rejects(pending, errorCode('admin_store_unavailable', 503, AdminAuthError));
  const current = await createCloudbasePgIdentityFixture({ client: harness.client,
    adminConfiguration: { username: configuration.username, passwordHash } });
  t.after(current.close);
  await rejected;
  assert.equal((await harness.db.query('SELECT count(*)::integer AS count FROM card_admin.admin_sessions')).rows[0].count, 0);
  const signed = await current.adminAuth.login({ username: configuration.username, password: configuration.password + '-rotated' });
  assert.equal((await current.adminAuth.requireSession(cookie(signed.token))).admin.id, configuration.username);
  await assert.rejects(stale.adminAuth.requireSession(cookie(signed.token)), errorCode('admin_session_required', 401, AdminAuthError));
});

test('actual PostgreSQL rejects owner reads and administrator writes that expire while waiting for transport', async t => {
  const harness = await createIdentityHarness(t);
  let delayedOperation;
  const client = createCloudbasePgIdentityClient({ environment: harness.environment, timeoutMs: 30_000,
    fetchImpl: async (url, options) => {
      if (url.endsWith(`/${delayedOperation}`)) {
        delayedOperation = undefined;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      return harness.fetchImpl(url, options);
    } });
  const f = await createCloudbasePgIdentityFixture({ client,
    adminConfiguration: { username: 'synthetic_expiry_admin', password: 'Synthetic-expiry-password-B4', sessionTtlMs: 100 } });
  t.after(f.close);
  const owner = await f.runWithContext({ actor: { kind: 'service' } }, () => f.store.createWechatSession(appA, 'synthetic_short_owner', 100));
  delayedOperation = 'card_identity_v1_owner_session_get';
  assert.equal(await f.store.getWechatSession(appA, owner.token), null);
  const signed = await f.adminAuth.login({ username: 'synthetic_expiry_admin', password: 'Synthetic-expiry-password-B4' });
  const { rows: [{ epoch }] } = await harness.db.query('SELECT credential_epoch AS epoch FROM card_admin.admin_credentials');
  delayedOperation = 'card_identity_v1_merchant_create';
  await assert.rejects(f.runWithContext({ actor: { kind: 'admin', tokenDigest: digest(signed.token), epoch } },
    () => f.store.createMerchant('不应被过期会话创建')), errorCode('admin_session_required', 401, AdminAuthError));
  assert.equal((await harness.db.query('SELECT count(*)::integer AS count FROM card_app.merchants')).rows[0].count, 0);
});

test('identity fixture accepts exact mobile actor and rejects malformed shapes before any RPC', async t => {
  let calls = 0;
  const f = await createCloudbasePgIdentityFixture({ client: { async rpc() { calls++; throw new Error('unexpected rpc'); } } });
  t.after(f.close);
  const actor = { kind: 'mobile', tokenDigest: 'a'.repeat(64) };
  assert.equal(f.runWithContext({ actor }, () => 42), 42);
  for (const invalid of [
    { kind: 'mobile', tokenDigest: 'a'.repeat(63) },
    { kind: 'mobile', tokenDigest: 'A'.repeat(64) },
    { kind: 'mobile', tokenDigest: 'g'.repeat(64) },
    { kind: 'mobile' },
    { kind: 'mobile', tokenDigest: 123 },
    { kind: 'mobile', tokenDigest: 'a'.repeat(64), merchantId: 'merchant-x' },
    { kind: 'mobile', tokenDigest: 'a'.repeat(64), epoch: 'x' },
    { kind: 'mobile', tokenDigest: 'a'.repeat(64), role: 'admin' },
  ]) {
    assert.throws(() => f.runWithContext({ actor: invalid }, () => 1), errorCode('identity_rpc_invalid', 400));
  }
  assert.equal(calls, 0);
});
