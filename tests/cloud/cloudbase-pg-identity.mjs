// Manual, synthetic cloud fixture. Never included in the offline *.test suite.
// Cloud cleanup is a separate, bounded management operation performed by the
// orchestrator from the exact manifest written even when an assertion fails.
import assert from 'node:assert/strict';
import { createHash, randomBytes as cryptoBytes, randomUUID as cryptoUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import {
  createCloudbasePgIdentityClient, createCloudbasePgIdentityFixture,
} from '../../src/server/storage/cloudbase-pg/identity-adapter.mjs';
import { AdminAuthError } from '../../src/server/storage/domain/admin-auth.mjs';
import { MerchantStoreError, StorageConfigurationError } from '../../src/server/storage/errors.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = resolve(root, '.tmp/step8b4-identity-20261130');
const digest = value => createHash('sha256').update(value).digest('hex');
const appA = 'wx1111111111111111';
const appB = 'wx2222222222222222';
const quote = value => `'${value.replaceAll("'", "''")}'`;
const values = entries => entries.length ? `ARRAY[${entries.map(quote).join(',')}]::text[]` : 'ARRAY[]::text[]';

export function identityCleanupSql(manifest) {
  const ids = values(manifest.uuids);
  const digests = values(manifest.digests);
  const users = values(manifest.adminUsernames);
  const identities = manifest.identities.map(({ appId, openId }) => `(${quote(appId)},${quote(openId)})`).join(',');
  const ownIdentities = identities ? `(app_id,open_id) IN (${identities})` : 'false';
  const contacts = manifest.platformContacts ?? (manifest.platformContact === undefined ? [] : [manifest.platformContact]);
  const allowedContacts = contacts.length ? `ARRAY[${contacts.map(contact => quote(JSON.stringify(contact)) + '::jsonb').join(',')}]::jsonb[]` : null;
  return `-- Exact synthetic run ${manifest.runId}; no TRUNCATE, CASCADE, or unknown rows.
DO $identity_fixture_cleanup$
BEGIN
  IF EXISTS (SELECT 1 FROM card_app.merchants WHERE id=ANY(${ids}) AND name NOT LIKE ${quote(manifest.prefix + '%')}) THEN
    RAISE EXCEPTION 'CARD_FIXTURE_MERCHANT_OWNERSHIP_MISMATCH';
  END IF;
  IF EXISTS (SELECT 1 FROM card_admin.admin_credentials WHERE id=1 AND username<>ALL(${users})) THEN
    RAISE EXCEPTION 'CARD_FIXTURE_ADMIN_OWNERSHIP_MISMATCH';
  END IF;
  ${allowedContacts === null ? '' : `IF EXISTS (SELECT 1 FROM card_app.system_settings WHERE id=1 AND (auth_kind<>'wechat' OR qr_asset_id IS NOT NULL OR platform_contact IS NULL OR NOT(platform_contact=ANY(${allowedContacts})))) THEN
    RAISE EXCEPTION 'CARD_FIXTURE_PLATFORM_OWNERSHIP_MISMATCH';
  END IF;`}
  DELETE FROM card_app.operation_requests WHERE request_id=ANY(${ids});
  DELETE FROM card_admin.admin_sessions WHERE token_digest=ANY(${digests});
  DELETE FROM card_admin.admin_credentials WHERE id=1 AND username=ANY(${users});
  ${allowedContacts === null ? '' : `DELETE FROM card_app.system_settings WHERE id=1 AND qr_asset_id IS NULL AND platform_contact=ANY(${allowedContacts}) AND auth_kind='wechat';`}
  DELETE FROM card_app.wechat_sessions WHERE token_digest=ANY(${digests});
  DELETE FROM card_app.activation_invites WHERE code_digest=ANY(${digests}) AND merchant_id=ANY(${ids});
  DELETE FROM card_app.wechat_identities WHERE ${ownIdentities};
  DELETE FROM card_app.admin_audit WHERE merchant_id=ANY(${ids});
  DELETE FROM card_app.merchants WHERE id=ANY(${ids}) AND name LIKE ${quote(manifest.prefix + '%')};
END
$identity_fixture_cleanup$;
`;
}

function safeError(error) {
  return {
    name: ['AssertionError', 'AdminAuthError', 'MerchantStoreError', 'StorageConfigurationError'].includes(error?.name) ? error.name : 'ControlledFixtureFailure',
    ...(typeof error?.code === 'string' && /^[a-z_]{1,64}$/.test(error.code) ? { code: error.code } : {}),
    ...(Number.isInteger(error?.status) ? { status: error.status } : {}),
  };
}

export async function runCloudIdentityFixture(options = {}) {
  const output = options.outputDirectory ?? resolve(root, '.tmp/step8b4-identity-20261130');
  mkdirSync(output, { recursive: true });
  const runId = cryptoUUID();
  const prefix = `b4_${runId.replaceAll('-', '').slice(0, 18)}`;
  const manifest = { runId, prefix, uuids: [], digests: [], identities: [], adminUsernames: [], merchantIds: [], platformContacts: [], createdAt: new Date().toISOString() };
  const report = { runId, target: 'ethnic-takin-d0ggi8k3n6caca438', mode: options.transport ? 'offline_memory_fixture' : 'live_http', passed: [], failed: null, cleanup: 'pending_management_cleanup', rpc: {} };
  const uuidSet = new Set(), digestSet = new Set();
  const persist = () => {
    manifest.uuids = [...uuidSet];
    manifest.digests = [...digestSet];
    writeFileSync(resolve(output, 'cloud-fixture-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    writeFileSync(resolve(output, 'cloud-fixture-cleanup.sql'), identityCleanupSql(manifest), 'utf8');
    writeFileSync(resolve(output, 'cloud-fixture-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  };
  const randomUUID = () => { const value = cryptoUUID(); uuidSet.add(value); persist(); return value; };
  const randomBytes = size => { const value = cryptoBytes(size); digestSet.add(digest(value.toString('base64url'))); persist(); return value; };
  let stage = 'configuration';
  const passed = name => { report.passed.push(name); persist(); };
  const expectError = async (fn, code, status, Constructor = MerchantStoreError) => {
    await assert.rejects(fn, error => error instanceof Constructor && error.code === code && error.status === status);
  };
  let clockOffset = 0;
  const now = () => Date.now() + clockOffset;
  const fixtures = [];
  const latencies = [];
  let droppedOperation;
  persist();
  try {
    // No secret reaches a diagnostic. A malformed file is handled by the
    // outer controlled failure, without its contents or parser message.
    const environment = options.environment ?? JSON.parse(readFileSync(resolve(root, '.private/cloudbase-pg-verification.json'), 'utf8'));
    assert.equal(environment.CARD_CLOUDBASE_ENV_ID, report.target);
    const transport = options.transport ?? createCloudbasePgIdentityClient({ environment, timeoutMs: 15000 });
    const credentialFetch = options.fetchImpl ?? globalThis.fetch;
    const client = Object.freeze({
      async rpc(name, args) {
        const started = performance.now();
        let outcome = 'ok';
        try {
          const result = await transport.rpc(name, args);
          if (name === droppedOperation) {
            droppedOperation = undefined;
            throw new StorageConfigurationError('storage_backend_unavailable');
          }
          return result;
        } catch (error) {
          outcome = Number.isInteger(error?.status) ? String(error.status) : 'controlled_error';
          throw error;
        } finally {
          latencies.push({ name, milliseconds: +(performance.now() - started).toFixed(2), outcome });
        }
      },
    });
    const configuration = {
      username: `${prefix}_admin`, password: `Synthetic-${cryptoBytes(24).toString('base64url')}`,
      publicOrigin: 'https://b4-fixture.invalid', sessionTtlMs: 3600000,
    };
    manifest.adminUsernames.push(configuration.username);
    const defaults = { wechatId: 'synthetic_default', phone: '+86 13800138000', note: '合成默认引导' };
    const makeFixture = async config => {
      const f = await createCloudbasePgIdentityFixture({ client, adminConfiguration: config, platformContactDefaults: defaults, now, randomUUID, randomBytes });
      fixtures.push(f);
      return f;
    };
    stage = 'admin_configuration';
    const fixture = await makeFixture(configuration);
    const { store, adminAuth } = fixture;
    const service = (fn, envelope) => fixture.runWithContext({ actor: { kind: 'service' }, ...(envelope ? { envelope } : {}) }, fn);
    const request = (token = '', method = 'GET') => ({ method, socket: { remoteAddress: '127.0.0.1', encrypted: false }, headers: {
      host: 'b4-fixture.invalid', origin: configuration.publicOrigin, ...(token ? { cookie: `card_admin_session=${token}` } : {}),
    } });
    await expectError(() => adminAuth.login({ username: configuration.username, password: 'synthetic-wrong-password' }), 'invalid_admin_credentials', 401, AdminAuthError);
    const signed = await adminAuth.login({ username: configuration.username, password: configuration.password });
    assert.equal(typeof signed.expiresAt, 'number');
    assert.equal((await adminAuth.requireSession(request(signed.token))).admin.id, configuration.username);
    const credential = await client.rpc('card_identity_v1_admin_credentials_get', { p_context: { actor: { kind: 'service' }, nowMs: now(), clockSampleMs: Date.now() }, p_args: {} });
    let adminActor = { kind: 'admin', tokenDigest: digest(signed.token), epoch: credential.epoch };
    const admin = (fn, envelope) => fixture.runWithContext({ actor: adminActor, ...(envelope ? { envelope } : {}) }, fn);
    const owner = (appId, token, fn, envelope) => fixture.runWithContext({ actor: { kind: 'owner', appId, tokenDigest: digest(token) }, ...(envelope ? { envelope } : {}) }, fn);
    const loginRequest = request('', 'POST');
    adminAuth.checkLoginAttempt(loginRequest);
    assert.match(adminAuth.setCookie(signed.token, signed.expiresAt, loginRequest), /HttpOnly/);
    assert.match(adminAuth.setCookie(signed.token, signed.expiresAt, loginRequest), /Secure/);
    assert.equal(adminAuth.readToken({ ...loginRequest, headers: { ...loginRequest.headers, cookie: `card_admin_session=${signed.token}; card_admin_session=${signed.token}` } }), '');
    assert.throws(() => adminAuth.checkOrigin({ ...loginRequest, headers: { ...loginRequest.headers, origin: 'https://other-fixture.invalid' } }), error => error instanceof AdminAuthError && error.code === 'admin_origin_denied');
    passed('管理员登录、摘要会话、Cookie/Origin 与独立错误类型');

    stage = 'merchant_configuration';
    const createEnvelope = fixture.newEnvelope();
    const expiry = new Date(now() + 172800000).toISOString();
    const merchant = await admin(() => store.createMerchant(`${prefix}_中文账号`, { sceneType: 'personal', expireAt: expiry, uiConfig: {
      tabs: { company: '我的中文首页' }, introModules: { services: '自定义模块标题' }, contact: { questionnaireMode: 'optional' },
    } }), createEnvelope);
    manifest.merchantIds.push(merchant.id); persist();
    assert.equal(merchant.sceneType, 'personal');
    assert.equal(merchant.expireAt, expiry);
    assert.equal(merchant.uiConfig.introModules.services, '自定义模块标题');
    const updated = await admin(() => store.updateMerchantConfig(merchant.id, { sceneType: 'merchant', uiConfig: { showcase: { showCode: false }, tabs: { products: '中文目录' } } }));
    assert.equal(updated.expireAt, expiry);
    assert.equal(updated.uiConfig.tabs.products, '中文目录');
    assert.equal(updated.uiConfig.introModules.services, '主营业务');
    assert.equal(updated.uiConfig.showcase.showCode, false);
    const other = await admin(() => store.createMerchant(`${prefix}_A账号`));
    manifest.merchantIds.push(other.id); persist();
    const list = await admin(() => store.listWechatMerchants(appA));
    assert.deepEqual(list.map(m => m.id), [other.id, merchant.id]);
    assert.ok(list.every(m => m.bound === false));
    assert.equal((await admin(() => store.getMerchantDetails(merchant.id, { appId: appA }))).bound, false);
    assert.deepEqual(await admin(() => store.getMerchant(merchant.id)), updated);
    passed('商户建档、中文嵌套 JSONB、scene/expiry/UI 稀疏替换与 C 排序');

    stage = 'unbound_sessions';
    const createOwner = async (name, appId = appA) => {
      const openId = `${prefix}_${name}`;
      manifest.identities.push({ appId, openId }); persist();
      return service(() => store.createWechatSession(appId, openId, 3600000));
    };
    const sessions = await Promise.all(Array.from({ length: 8 }, (_, i) => createOwner(`race_${i}`)));
    assert.ok(sessions.every(s => s.merchant === null && typeof s.expiresAt === 'string'));
    assert.equal((await store.getWechatSession(appA, sessions[0].token)).merchant, null);
    assert.equal(await store.getWechatSession(appB, sessions[0].token), null);
    assert.equal(await store.getWechatSession(appA, 'bad-format'), null);
    passed('未绑定微信身份、会话类型、无效 token 与 AppID 隔离');

    stage = 'same_code_concurrency';
    const invite = await admin(() => store.issueInvite(merchant.id, { appId: appA }));
    manifest.raceInviteDigest = digest(invite.code); persist();
    const envelopes = sessions.map(() => fixture.newEnvelope());
    const started = performance.now();
    const redemptions = await Promise.allSettled(sessions.map((s, index) => owner(appA, s.token,
      () => store.redeemWechatInvite(appA, s.token, invite.code), envelopes[index])));
    const winners = redemptions.map((result, index) => ({ result, index })).filter(entry => entry.result.status === 'fulfilled');
    assert.equal(winners.length, 1);
    const winner = winners[0].index;
    for (const [index, result] of redemptions.entries()) {
      if (index === winner) assert.deepEqual(result.value, { merchantId: merchant.id });
      else assert.ok(result.reason instanceof MerchantStoreError && result.reason.code === 'invalid_invite' && result.reason.status === 400);
      const session = await store.getWechatSession(appA, sessions[index].token);
      assert.equal(session.merchant?.id ?? null, index === winner ? merchant.id : null);
    }
    report.concurrency = { contenders: 8, success: 1, rejected: 7, rejection: { code: 'invalid_invite', status: 400 }, milliseconds: +(performance.now() - started).toFixed(2) };
    manifest.raceWinner = { appId: appA, openId: `${prefix}_race_${winner}`, merchantId: merchant.id }; persist();
    const winnerToken = sessions[winner].token;
    assert.deepEqual(await owner(appA, winnerToken, () => store.redeemWechatInvite(appA, winnerToken, invite.code), envelopes[winner]), { merchantId: merchant.id });
    await expectError(() => store.redeemWechatInvite(appA, winnerToken, invite.code), 'identity_already_bound', 409);
    const spare = await admin(() => store.issueInvite(merchant.id, { appId: appA }));
    await expectError(() => owner(appA, winnerToken, () => store.redeemWechatInvite(appA, winnerToken, spare.code), envelopes[winner]), 'idempotency_conflict', 409);
    const cross = await createOwner('cross_app', appB);
    await expectError(() => store.redeemWechatInvite(appB, cross.token, spare.code), 'invalid_invite', 400);
    passed('8 并发核销严格 1 成功、7 个原有 400，身份无半绑定；同信封重放/异参冲突');

    stage = 'same_identity_concurrency';
    const sameIdentity = await createOwner('same_identity');
    const sameCodes = await Promise.all([admin(() => store.issueInvite(other.id, { appId: appA })), admin(() => store.issueInvite(merchant.id, { appId: appA }))]);
    const sameResults = await Promise.allSettled(sameCodes.map(code => store.redeemWechatInvite(appA, sameIdentity.token, code.code)));
    assert.equal(sameResults.filter(r => r.status === 'fulfilled').length, 1);
    const loser = sameResults.findIndex(r => r.status === 'rejected');
    assert.ok(sameResults[loser].reason.code === 'identity_already_bound' && sameResults[loser].reason.status === 409);
    manifest.unusedInviteDigest = digest(sameCodes[loser].code); persist();
    report.sameIdentityConcurrency = { contenders: 2, success: 1, rejected: 1, rejection: { code: 'identity_already_bound', status: 409 } };
    passed('同一微信抢两枚不同商户码：1 成功、1 个 409，败方码留待只读核验');

    stage = 'revoke_disable_expire';
    await store.revokeWechatSession(appA, winnerToken);
    assert.equal(await store.getWechatSession(appA, winnerToken), null);
    await expectError(() => owner(appA, winnerToken, () => store.redeemWechatInvite(appA, winnerToken, invite.code), envelopes[winner]), 'merchant_session_required', 401);
    const freshBound = await service(() => store.createWechatSession(appA, `${prefix}_race_${winner}`, 3600000));
    assert.equal(freshBound.merchant.id, merchant.id);
    await owner(appA, freshBound.token, async () => {
      assert.equal((await store.getMerchant(merchant.id)).id, merchant.id);
      await expectError(() => store.getMerchant(other.id), 'merchant_not_found', 404);
    });
    await admin(() => store.setMerchantEnabled(merchant.id, false));
    assert.equal(await store.getWechatSession(appA, freshBound.token), null);
    await expectError(() => service(() => store.createWechatSession(appA, `${prefix}_race_${winner}`, 3600000)), 'merchant_disabled', 403);
    await admin(() => store.setMerchantEnabled(merchant.id, false));
    await admin(() => store.setMerchantEnabled(merchant.id, true));
    assert.equal(await store.getWechatSession(appA, freshBound.token), null);
    const afterEnable = await service(() => store.createWechatSession(appA, `${prefix}_race_${winner}`, 3600000));
    await admin(() => store.updateMerchantConfig(merchant.id, { expireAt: new Date(now() - 1000).toISOString() }));
    await expectError(() => store.getWechatSession(appA, afterEnable.token), 'merchant_expired', 403);
    await expectError(() => admin(() => store.issueInvite(merchant.id, { appId: appA })), 'merchant_expired', 403);
    await admin(() => store.updateMerchantConfig(merchant.id, { expireAt: null, uiConfig: null }));
    assert.equal((await store.getWechatSession(appA, afterEnable.token)).merchant.isExpired, false);
    await admin(() => store.revokeMerchantWechatSessions(merchant.id));
    assert.equal(await store.getWechatSession(appA, afterEnable.token), null);
    passed('撤销后重放 401、停用撤销不复活、到期 403、owner 归属 404');

    stage = 'platform_and_audit';
    assert.equal((await admin(() => store.getPlatformContact())).wechatId, defaults.wechatId);
    const savedContact = { wechatId: 'synthetic_b4', phone: '+86 13800138000', note: prefix, qrAssetId: null };
    manifest.platformContact = { wechatId: savedContact.wechatId, phone: savedContact.phone, note: savedContact.note };
    manifest.platformContacts.push(manifest.platformContact); persist();
    assert.equal((await admin(() => store.savePlatformContact(savedContact))).note, prefix);
    await expectError(() => admin(() => store.savePlatformContact({ qrAssetId: `${prefix}_missing` })), 'invalid_platform_contact', 400);
    assert.equal((await admin(() => store.getPlatformContact())).note, prefix);
    const publicContact = await fixture.runWithContext({ actor: { kind: 'public' } }, () => store.getPlatformContact({ publicOnly: true }));
    assert.equal(Object.hasOwn(publicContact, 'qrAssetId'), false);
    assert.equal(publicContact.wechatId, 'synthetic_b4');
    manifest.platformContact = { wechatId: '', phone: '', note: '' };
    manifest.platformContacts.push(manifest.platformContact); persist();
    const cleared = await admin(() => store.savePlatformContact({}));
    assert.equal(cleared.wechatId, '');
    assert.equal((await admin(() => store.getPlatformContact())).note, '');
    const operations = await admin(() => store.getAdminOperations());
    assert.ok(operations.audit.some(a => a.action === 'merchant_created' && a.merchantId === merchant.id));
    assert.ok(operations.audit.some(a => a.action === 'invite_issued' && a.merchantId === merchant.id));
    assert.equal(operations.audit.filter(a => a.action === 'merchant_disabled' && a.merchantId === merchant.id).length, 1);
    assert.ok(operations.audit.every(a => Object.keys(a).sort().join(',') === 'action,at,merchantId'));
    assert.ok(Number.isSafeInteger(operations.storage.databaseBytes) && operations.storage.databaseBytes >= 0);
    passed('平台默认/替换/保存空、不存在 QR 回滚、公开投影及真实审计持久化');

    stage = 'lost_response_replay';
    const lostEnvelope = fixture.newEnvelope();
    droppedOperation = 'card_identity_v1_merchant_create';
    await expectError(() => admin(() => store.createMerchant(`${prefix}_响应丢失`), lostEnvelope), 'storage_backend_unavailable', 503);
    const recovered = await admin(() => store.createMerchant(`${prefix}_响应丢失`), lostEnvelope);
    manifest.merchantIds.push(recovered.id); persist();
    assert.equal(recovered.id, lostEnvelope.entityId);
    assert.equal((await admin(() => store.listWechatMerchants(appA))).filter(m => m.id === recovered.id).length, 1);
    passed('真实提交后模拟响应丢失，原信封显式重放仅一份账号与审计');

    stage = 'admin_logout_rotation_expiry';
    await adminAuth.revoke(signed.token);
    await expectError(() => adminAuth.requireSession(request(signed.token)), 'admin_session_required', 401, AdminAuthError);
    await expectError(() => admin(() => store.createMerchant(`${prefix}_中文账号`, { sceneType: 'personal', expireAt: expiry, uiConfig: {
      tabs: { company: '我的中文首页' }, introModules: { services: '自定义模块标题' }, contact: { questionnaireMode: 'optional' },
    } }), createEnvelope), 'admin_session_required', 401, AdminAuthError);
    const second = await makeFixture(configuration);
    const secondLogin = await second.adminAuth.login({ account: configuration.username, password: configuration.password });
    const rotated = await makeFixture({ ...configuration, sessionTtlMs: 1800000 });
    await expectError(() => second.adminAuth.requireSession(request(secondLogin.token)), 'admin_session_required', 401, AdminAuthError);
    await expectError(() => second.adminAuth.login({ username: configuration.username, password: configuration.password }), 'admin_store_unavailable', 503, AdminAuthError);
    const rotatedLogin = await rotated.adminAuth.login({ username: configuration.username, password: configuration.password });
    assert.equal((await rotated.adminAuth.requireSession(request(rotatedLogin.token))).admin.id, configuration.username);
    clockOffset = 3600001;
    await expectError(() => rotated.adminAuth.requireSession(request(rotatedLogin.token)), 'admin_session_required', 401, AdminAuthError);
    assert.equal(await store.getWechatSession(appB, cross.token), null);
    clockOffset = 0;
    passed('管理员退出、旧 epoch/factory 拒绝、policy 轮换与管理员/微信绝对过期');

    stage = 'gateway_credentials';
    const url = `${environment.CARD_CLOUDBASE_BASE_URL}/v1/rdb/rest/rpc/card_identity_v1_admin_credentials_get`;
    const body = JSON.stringify({ p_context: { actor: { kind: 'service' }, nowMs: now(), clockSampleMs: Date.now() }, p_args: {} });
    const parts = environment.CLOUDBASE_APIKEY.split('.');
    parts[2] = (parts[2][0] === 'a' ? 'b' : 'a') + parts[2].slice(1);
    for (const authorization of [undefined, `Bearer ${parts.join('.')}`]) {
      const response = await credentialFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) }, body, redirect: 'error', signal: AbortSignal.timeout(10000) });
      assert.equal(response.status, 401);
      const denied = await response.json();
      assert.ok(['MISSING_CREDENTIALS', 'INVALID_CREDENTIALS'].includes(denied.code));
    }
    passed('新 RPC 缺失/错误服务端 Key 均由网关明确 401 拒绝');
    report.validLowPrivilegeJwt = 'not_available_not_live_verified';
  } catch (error) {
    report.failed = { stage, ...safeError(error) };
  } finally {
    // Every Promise.allSettled above has fully settled before this block. close
    // drains any accepted work; management cleanup must run even on failure.
    await Promise.allSettled(fixtures.map(fixture => fixture.close()));
    const sorted = latencies.map(entry => entry.milliseconds).sort((a, b) => a - b);
    report.rpc = { calls: sorted.length, p50Ms: sorted.length ? sorted[Math.ceil(sorted.length * .5) - 1] : null,
      p95Ms: sorted.length ? sorted[Math.ceil(sorted.length * .95) - 1] : null, maxMs: sorted.at(-1) ?? null };
    report.rpcOutcomes = Object.fromEntries([...new Set(latencies.map(l => l.outcome))].map(outcome => [outcome, latencies.filter(l => l.outcome === outcome).length]));
    persist();
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 3 || process.argv[2] !== '--run-cloud-identity') {
    console.error('Explicit --run-cloud-identity is required; private credentials are never auto-loaded.');
    process.exitCode = 2;
  } else {
    const report = await runCloudIdentityFixture();
    console.log(JSON.stringify(report));
    if (report.failed) process.exitCode = 1;
  }
}
