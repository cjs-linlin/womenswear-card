import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes as nodeRandomBytes, randomUUID as nodeRandomUUID, timingSafeEqual } from 'node:crypto';
import { MERCHANT_STORE_METHODS } from '../contracts.mjs';
import { MerchantStoreError, StorageConfigurationError } from '../errors.mjs';
import {
  AdminAuthError, COOKIE_NAME, TOKEN_PATTERN, sessionRequired, storeUnavailable,
  digest, verifyPassword, validateAdminConfiguration, hashAdminPassword, validateAdminLogin,
  readToken, cookieAttributes, checkOrigin, disabledAuth, createAdminLoginGuards,
} from '../domain/admin-auth.mjs';
import { createPlatformContactRules } from '../domain/platform-contact.mjs';
import { UiConfigError, validateExpireAt, validateSceneType, validateUiConfig, resolveUiConfig } from '../../local-ui-config.mjs';
import { validateAiFlatDailyLimit } from '../domain/mobile-ai.mjs';
import { createCloudbasePgClient } from './client.mjs';
import { createBackendUnavailableError } from './error-protocol.mjs';
import { ADMIN_ERROR_TUPLES, IDENTITY_ERROR_TUPLES, decodeIdentityError } from './identity-errors.mjs';
import { IDENTITY_OPERATIONS, IDENTITY_RPC_DESCRIPTORS, createIdentityRpcRegistry } from './identity-registry.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGEST = /^[0-9a-f]{64}$/;
const APP_ID = /^wx[0-9a-f]{16}$/;
const SERVICE = Object.freeze({ kind: 'service' });
const PUBLIC = Object.freeze({ kind: 'public' });
const IMPLEMENTED = Object.freeze([
  'getMerchant', 'getMerchantDetails', 'createMerchant', 'updateMerchantConfig', 'setMerchantEnabled',
  'issueInvite', 'createWechatSession', 'getWechatSession', 'redeemWechatInvite', 'revokeWechatSession',
  'revokeMerchantWechatSessions', 'listWechatMerchants', 'getPlatformContact', 'savePlatformContact', 'getAdminOperations',
]);
const invalidRpc = () => new MerchantStoreError('identity_rpc_invalid', 400, '身份存储请求格式不正确。');
const unsupported = () => new MerchantStoreError('storage_capability_unimplemented', 503, '该存储能力尚未实现。');
const ownerRequired = () => new MerchantStoreError('merchant_session_required', 401, '登录已过期，请重新登录。');
const wechatConfiguration = () => new MerchantStoreError('wechat_configuration_error', 503, '登录服务暂不可用，请稍后重试。');
const validTime = value => Number.isSafeInteger(value) && Math.abs(value) <= 8_640_000_000_000_000;
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

// Copy only JSON data properties; do not execute accessors, toJSON or prototype
// coercions while deriving a request hash. Sorted nested keys make replay stable.
function copyJson(value, visiting = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)
    && (!Number.isInteger(value) || Number.isSafeInteger(value))) return value;
  if (!value || typeof value !== 'object' || visiting.has(value)
    || Object.getOwnPropertySymbols(value).length) throw invalidRpc();
  const array = Array.isArray(value);
  if (array ? Object.getPrototypeOf(value) !== Array.prototype : !plain(value)) throw invalidRpc();
  const descriptors = Object.getOwnPropertyDescriptors(value);
  visiting.add(value);
  try {
    if (array) {
      if (Object.keys(descriptors).length !== value.length + 1) throw invalidRpc();
      const result = [];
      for (let index = 0; index < value.length; index++) {
        const property = descriptors[index];
        if (!property || !property.enumerable || !Object.hasOwn(property, 'value')) throw invalidRpc();
        result.push(copyJson(property.value, visiting));
      }
      return result;
    }
    const result = {};
    for (const key of Object.keys(descriptors).sort()) {
      const property = descriptors[key];
      if (!property.enumerable || !Object.hasOwn(property, 'value')) throw invalidRpc();
      Object.defineProperty(result, key, { value: copyJson(property.value, visiting), enumerable: true, writable: true, configurable: true });
    }
    return result;
  } finally { visiting.delete(value); }
}

function actorCopy(value) {
  const actor = copyJson(value);
  if (!plain(actor) || typeof actor.kind !== 'string') throw invalidRpc();
  const fields = actor.kind === 'admin' ? ['epoch', 'kind', 'tokenDigest']
    : actor.kind === 'owner' ? ['appId', 'kind', 'tokenDigest']
    : actor.kind === 'mobile' ? ['kind', 'tokenDigest'] : ['kind'];
  if (Object.keys(actor).length !== fields.length || !fields.every(key => Object.hasOwn(actor, key))
    || !['admin', 'owner', 'service', 'public', 'mobile'].includes(actor.kind)) throw invalidRpc();
  if (['admin', 'owner', 'mobile'].includes(actor.kind) && (typeof actor.tokenDigest !== 'string' || !DIGEST.test(actor.tokenDigest))) throw invalidRpc();
  if (actor.kind === 'admin' && !TOKEN_PATTERN.test(actor.epoch)) throw invalidRpc();
  if (actor.kind === 'owner' && (typeof actor.appId !== 'string' || !APP_ID.test(actor.appId))) throw invalidRpc();
  return Object.freeze(actor);
}

function requiredText(value, maximum, label) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (!result || result.length > maximum) throw new MerchantStoreError('invalid_input', 400,
    `${label}不能为空，且不能超过 ${maximum} 个字符。`);
  return result;
}

function requireAppId(value) {
  if (typeof value !== 'string' || !APP_ID.test(value)) {
    throw new MerchantStoreError('invalid_input', 400, '小程序账号配置无效。');
  }
  return value;
}

export function createCloudbasePgIdentityClient(options = {}) {
  try {
    if (!plain(options)) throw new StorageConfigurationError();
    return createCloudbasePgClient({ ...options, rpcDescriptors: IDENTITY_RPC_DESCRIPTORS, businessErrorDecoder: decodeIdentityError });
  } catch { throw new StorageConfigurationError(); }
}

export async function createCloudbasePgIdentityFixture(options = {}) {
  let client, adminConfiguration, platformContactDefaults, now, randomBytes, randomUUID;
  try {
    if (!plain(options)) throw new StorageConfigurationError();
    ({ client, adminConfiguration = {}, platformContactDefaults = {}, now = Date.now,
      randomBytes = nodeRandomBytes, randomUUID = nodeRandomUUID } = options);
    if (!client || typeof client.rpc !== 'function' || typeof now !== 'function'
      || typeof randomBytes !== 'function' || typeof randomUUID !== 'function'
      || !plain(platformContactDefaults)) throw new StorageConfigurationError();
  } catch { throw new StorageConfigurationError(); }
  let settings;
  try { settings = validateAdminConfiguration(adminConfiguration); }
  catch (error) { if (error instanceof AdminAuthError) throw error; throw new StorageConfigurationError(); }
  const contacts = createPlatformContactRules(platformContactDefaults);
  const contexts = new AsyncLocalStorage();
  const registry = createIdentityRpcRegistry();
  const active = new Set();
  let closing = false, closePromise;
  let loginGuards;

  function time() {
    let value;
    try { value = now(); } catch { throw new StorageConfigurationError(); }
    if (!validTime(value)) throw new StorageConfigurationError();
    return value;
  }

  function randomToken(bytes) {
    let value;
    try {
      const raw = randomBytes(bytes);
      if (!Buffer.isBuffer(raw) || raw.length !== bytes) throw new Error();
      value = raw.toString('base64url');
    } catch { throw new StorageConfigurationError(); }
    return value;
  }

  function newEnvelope() {
    let requestId, entityId;
    try { requestId = randomUUID(); entityId = randomUUID(); }
    catch { throw new StorageConfigurationError(); }
    if (typeof requestId !== 'string' || !UUID.test(requestId) || typeof entityId !== 'string' || !UUID.test(entityId)) {
      throw new StorageConfigurationError();
    }
    return Object.freeze({ requestId, issuedAtMs: time(), entityId, token: randomToken(32), inviteCode: randomToken(16) });
  }

  function envelopeForWrite() {
    const original = contexts.getStore()?.envelope ?? newEnvelope();
    const envelope = copyJson(original);
    if (Object.keys(envelope).length !== 5
      || !['requestId', 'issuedAtMs', 'entityId', 'token', 'inviteCode'].every(key => Object.hasOwn(envelope, key))
      || typeof envelope.requestId !== 'string' || !UUID.test(envelope.requestId)
      || typeof envelope.entityId !== 'string' || !UUID.test(envelope.entityId) || !validTime(envelope.issuedAtMs)
      || typeof envelope.token !== 'string' || !TOKEN_PATTERN.test(envelope.token)
      || typeof envelope.inviteCode !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(envelope.inviteCode)) throw invalidRpc();
    return envelope;
  }

  function runWithContext(context, fn) {
    if (!plain(context) || Object.keys(context).some(key => !['actor', 'envelope'].includes(key))
      || typeof fn !== 'function') throw invalidRpc();
    const actor = actorCopy(context.actor);
    return contexts.run(Object.freeze({ actor, ...(context.envelope === undefined ? {} : { envelope: context.envelope }) }), fn);
  }

  function ownerActor(appId, token) {
    const actor = actorCopy({ kind: 'owner', appId, tokenDigest: digest(token) });
    const supplied = contexts.getStore()?.actor;
    if (supplied && JSON.stringify(supplied) !== JSON.stringify(actor)) throw ownerRequired();
    return actor;
  }

  async function invoke(operation, input, { actor = contexts.getStore()?.actor ?? PUBLIC, envelope } = {}) {
    const specification = IDENTITY_OPERATIONS[operation];
    const args = copyJson(input);
    const safeActor = actorCopy(actor);
    const clockSampleMs = Date.now();
    const nowMs = time();
    const params = { p_context: { actor: safeActor, nowMs, clockSampleMs }, p_args: args };
    if (specification.effect === 'write') {
      envelope ??= envelopeForWrite();
      const canonicalText = JSON.stringify({ v: 1, operation: specification.name, actor: safeActor, args, issuedAtMs: envelope.issuedAtMs });
      params.p_request = { requestId: envelope.requestId, issuedAtMs: envelope.issuedAtMs,
        canonicalText, requestHash: digest(canonicalText) };
    }
    try {
      const result = await client.rpc(specification.name, params);
      if (registry[specification.name].validateResult(result) !== true) throw createBackendUnavailableError('protocol');
      const projectedNowMs = nowMs + Math.max(0, Date.now() - clockSampleMs);
      if (!validTime(projectedNowMs)) throw createBackendUnavailableError('protocol');
      return { result: copyJson(result), nowMs: projectedNowMs, envelope };
    } catch (error) {
      if (error instanceof MerchantStoreError || error instanceof AdminAuthError) throw error;
      throw createBackendUnavailableError('protocol');
    }
  }

  async function adminInvoke(operation, args, options = {}) {
    try { return await invoke(operation, args, { ...options, actor: SERVICE }); }
    catch (error) {
      if (error?.constructor === AdminAuthError && ADMIN_ERROR_TUPLES.some(tuple => error.code === tuple.code
        && error.status === tuple.status && error.message === tuple.message)) throw error;
      const conflict = IDENTITY_ERROR_TUPLES.find(tuple => tuple.code === 'idempotency_conflict');
      if (error?.constructor === MerchantStoreError && error.code === conflict.code
        && error.status === conflict.status && error.message === conflict.message) throw error;
      throw storeUnavailable();
    }
  }

  function projectMerchant(raw, nowMs) {
    const { expireAtMs, uiConfig, aiFlatDailyLimit = 0, ...merchant } = raw;
    return { ...merchant, expireAt: expireAtMs === null ? null : new Date(expireAtMs).toISOString(),
      isExpired: expireAtMs !== null && expireAtMs <= nowMs, uiConfig: resolveUiConfig(raw.sceneType, uiConfig),
      aiFlatDailyLimit: Number.isSafeInteger(aiFlatDailyLimit) && aiFlatDailyLimit >= 0 && aiFlatDailyLimit <= 999
        ? aiFlatDailyLimit : 0 };
  }

  const implementations = {
    async getMerchant(merchantId) {
      const { result, nowMs } = await invoke('merchant_get', { merchantId: requiredText(merchantId, 128, '账号 ID'), withBound: false, appId: null });
      if (Object.hasOwn(result, 'bound')) throw createBackendUnavailableError('protocol');
      return projectMerchant(result, nowMs);
    },
    async getMerchantDetails(merchantId, { appId } = {}) {
      if (appId === undefined) throw unsupported();
      const { result, nowMs } = await invoke('merchant_get', { merchantId: requiredText(merchantId, 128, '账号 ID'), withBound: true, appId: requireAppId(appId) });
      if (!Object.hasOwn(result, 'bound')) throw createBackendUnavailableError('protocol');
      return projectMerchant(result, nowMs);
    },
    async listWechatMerchants(appId) {
      const { result, nowMs } = await invoke('merchant_list', { appId: requireAppId(appId) });
      return result.map(raw => projectMerchant(raw, nowMs));
    },
    async createMerchant(name, { sceneType = 'merchant', expireAt = null, uiConfig = null } = {}) {
      const merchantName = requiredText(name, 100, '账号名称');
      const scene = validateSceneType(sceneType);
      const expiry = validateExpireAt(expireAt);
      const values = { name: merchantName, sceneType: scene,
        expireAtMs: expiry === null ? null : Date.parse(expiry), uiConfig: validateUiConfig(uiConfig) };
      const envelope = envelopeForWrite();
      const { result, nowMs } = await invoke('merchant_create', { id: envelope.entityId, ...values }, { envelope });
      return projectMerchant(result, nowMs);
    },
    async updateMerchantConfig(merchantId, input) {
      const id = requiredText(merchantId, 128, '账号 ID');
      if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length
        || Object.keys(input).some(key => !['sceneType', 'expireAt', 'uiConfig', 'aiFlatDailyLimit', 'name'].includes(key))) {
        throw new UiConfigError('请提供有效的账号配置字段。');
      }
      const patch = {};
      if (Object.hasOwn(input, 'name')) patch.name = requiredText(input.name, 100, '账号名称');
      if (Object.hasOwn(input, 'sceneType')) patch.sceneType = validateSceneType(input.sceneType);
      if (Object.hasOwn(input, 'expireAt')) { const expiry = validateExpireAt(input.expireAt); patch.expireAtMs = expiry === null ? null : Date.parse(expiry); }
      if (Object.hasOwn(input, 'uiConfig')) patch.uiConfig = validateUiConfig(input.uiConfig);
      if (Object.hasOwn(input, 'aiFlatDailyLimit')) patch.aiFlatDailyLimit = validateAiFlatDailyLimit(input.aiFlatDailyLimit);
      const { result, nowMs } = await invoke('merchant_configure', { merchantId: id, patch });
      return projectMerchant(result, nowMs);
    },
    async setMerchantEnabled(merchantId, enabled) {
      const id = requiredText(merchantId, 128, '账号 ID');
      if (typeof enabled !== 'boolean') throw new MerchantStoreError('invalid_input', 400, '开通状态必须为布尔值。');
      const { result, nowMs } = await invoke('merchant_set_enabled', { merchantId: id, enabled });
      return projectMerchant(result, nowMs);
    },
    async issueInvite(merchantId, { appId } = {}) {
      const id = requiredText(merchantId, 128, '账号 ID');
      if (appId === undefined) throw unsupported();
      requireAppId(appId);
      const envelope = envelopeForWrite();
      const expiresAtMs = envelope.issuedAtMs + 86_400_000;
      if (!validTime(expiresAtMs)) throw invalidRpc();
      const { result } = await invoke('invite_issue', { merchantId: id, appId,
        codeDigest: digest(envelope.inviteCode), expiresAtMs }, { envelope });
      return { code: envelope.inviteCode, expiresAt: new Date(result.expiresAtMs).toISOString() };
    },
    async createWechatSession(appId, openId, ttlMs) {
      if (typeof appId !== 'string' || !APP_ID.test(appId) || typeof openId !== 'string'
        || !/^[A-Za-z0-9_-]{1,128}$/.test(openId) || !Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 86_400_000) throw wechatConfiguration();
      if (contexts.getStore()?.actor.kind !== 'service') throw wechatConfiguration();
      const envelope = envelopeForWrite();
      const expiresAtMs = envelope.issuedAtMs + ttlMs;
      if (!validTime(expiresAtMs)) throw wechatConfiguration();
      const { result, nowMs } = await invoke('owner_session_create', { appId, openId, ttlMs,
        tokenDigest: digest(envelope.token), expiresAtMs }, { actor: SERVICE, envelope });
      return { token: envelope.token, expiresAt: new Date(result.expiresAtMs).toISOString(),
        merchant: result.merchant === null ? null : projectMerchant(result.merchant, nowMs) };
    },
    async getWechatSession(appId, token) {
      if (typeof token !== 'string' || !TOKEN_PATTERN.test(token) || typeof appId !== 'string' || !APP_ID.test(appId)) return null;
      const actor = ownerActor(appId, token);
      const { result, nowMs } = await invoke('owner_session_get', { appId, tokenDigest: actor.tokenDigest }, { actor });
      if (result === null) return null;
      return { appId: result.appId, openId: result.openId, expiresAt: result.expiresAtMs,
        merchant: result.merchant === null ? null : projectMerchant(result.merchant, nowMs) };
    },
    async redeemWechatInvite(appId, token, code) {
      if (typeof code !== 'string' || !code.trim() || code.trim().length > 128) {
        throw new MerchantStoreError('invalid_invite', 400, '请输入有效开通码。');
      }
      if (typeof token !== 'string' || !TOKEN_PATTERN.test(token) || typeof appId !== 'string' || !APP_ID.test(appId)) throw ownerRequired();
      const actor = ownerActor(appId, token);
      const { result } = await invoke('invite_redeem', { appId, tokenDigest: actor.tokenDigest, codeDigest: digest(code.trim()) }, { actor });
      return result;
    },
    async revokeWechatSession(appId, token) {
      if (typeof token !== 'string' || !TOKEN_PATTERN.test(token) || typeof appId !== 'string' || !APP_ID.test(appId)) throw ownerRequired();
      const actor = ownerActor(appId, token);
      await invoke('owner_session_revoke', { appId, tokenDigest: actor.tokenDigest }, { actor });
    },
    async revokeMerchantWechatSessions(merchantId) {
      await invoke('owner_sessions_revoke', { merchantId: requiredText(merchantId, 128, '账号 ID') });
    },
    async getPlatformContact({ publicOnly = false } = {}) {
      if (typeof publicOnly !== 'boolean') throw invalidRpc();
      const { result } = await invoke('platform_contact_get', { publicOnly });
      return contacts.project(result, publicOnly);
    },
    async savePlatformContact(input) {
      const { result } = await invoke('platform_contact_save', contacts.normalize(input));
      return contacts.project(result);
    },
    async getAdminOperations() {
      const { result } = await invoke('admin_operations_get', {});
      const projectQueue = queue => ({ ...queue, nextAttemptAt: queue.nextAttemptAt === null ? null : new Date(queue.nextAttemptAt).toISOString() });
      return { storage: result.storage, notifications: projectQueue(result.notifications),
        notificationChannels: Object.fromEntries(Object.entries(result.notificationChannels).map(([name, queue]) => [name, projectQueue(queue)])),
        audit: result.audit.map(row => ({ ...row, at: new Date(row.at).toISOString() })) };
    },
  };

  let adminProvider;
  if (!settings.enabled) adminProvider = disabledAuth();
  else {
    let existing;
    try { ({ result: existing } = await adminInvoke('admin_credentials_get', {})); }
    catch (error) { throw error instanceof AdminAuthError ? error : storeUnavailable(); }
    const source = settings.password === undefined ? 'hash' : 'password';
    const policy = [settings.publicOrigin ?? null, settings.sessionTtlMs];
    let unchanged = existing !== null && existing.username === settings.username && existing.source === source
      && JSON.stringify(existing.policy) === JSON.stringify(policy);
    try {
      if (unchanged) unchanged = source === 'hash' ? existing.verifier === settings.passwordHash
        : await verifyPassword(settings.password, existing.verifier);
    } catch { throw storeUnavailable(); }
    const verifier = unchanged ? existing.verifier : settings.passwordHash ?? await hashAdminPassword(settings.password);
    const epoch = unchanged ? existing.epoch : randomToken(32);
    if (!unchanged) {
      await adminInvoke('admin_credentials_configure', { expectedEpoch: existing?.epoch ?? null, newEpoch: epoch,
        username: settings.username, verifier, source, policy });
    }
    const admin = Object.freeze({ id: settings.username, displayName: settings.username });
    loginGuards = createAdminLoginGuards(settings, time);
    adminProvider = {
      enabled: true, readToken,
      checkOrigin: request => checkOrigin(settings, request),
      checkLoginAttempt: request => loginGuards.checkLoginAttempt(request),
      async login(input, previousToken = '') {
        const { username, password } = validateAdminLogin(input);
        let passwordMatches;
        try { passwordMatches = await loginGuards.derive(() => verifyPassword(password, verifier)); }
        catch (error) { if (error instanceof AdminAuthError) throw error; throw storeUnavailable(); }
        const accountMatches = timingSafeEqual(Buffer.from(digest(username), 'hex'), Buffer.from(digest(settings.username), 'hex'));
        if (!accountMatches || !passwordMatches) throw new AdminAuthError(401, 'invalid_admin_credentials', '账号或密码不正确。');
        const envelope = envelopeForWrite();
        const expiresAtMs = envelope.issuedAtMs + settings.sessionTtlMs;
        if (!validTime(expiresAtMs)) throw storeUnavailable();
        const { result } = await adminInvoke('admin_session_create', { expectedEpoch: epoch,
          tokenDigest: digest(envelope.token), previousDigest: typeof previousToken === 'string' && TOKEN_PATTERN.test(previousToken) ? digest(previousToken) : null,
          expiresAtMs }, { envelope });
        if (result.admin.id !== admin.id) throw storeUnavailable();
        return { token: envelope.token, expiresAt: result.expiresAtMs, admin };
      },
      async requireSession(request) {
        const token = readToken(request);
        if (!token) throw sessionRequired();
        const { result } = await adminInvoke('admin_session_get', { expectedEpoch: epoch, tokenDigest: digest(token) });
        if (result === null) throw sessionRequired();
        if (result.admin.id !== admin.id) throw storeUnavailable();
        return { admin, expiresAt: new Date(result.expiresAtMs).toISOString() };
      },
      async revoke(token) {
        if (typeof token === 'string' && TOKEN_PATTERN.test(token)) await adminInvoke('admin_session_revoke', { tokenDigest: digest(token) });
      },
      setCookie(token, expiresAt, request) {
        return `${COOKIE_NAME}=${token}; ${cookieAttributes(settings, request)}; Max-Age=${Math.max(0, Math.ceil((expiresAt - time()) / 1000))}`;
      },
      clearCookie(request) {
        return `${COOKIE_NAME}=; ${cookieAttributes(settings, request)}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
      },
    };
  }

  function track(operation, admin = false) {
    if (closing) return Promise.reject(admin ? storeUnavailable() : new MerchantStoreError('storage_closed', 503, '存储已关闭。'));
    const pending = Promise.resolve().then(operation);
    active.add(pending);
    pending.then(() => active.delete(pending), () => active.delete(pending));
    return pending;
  }

  function close() {
    if (!closePromise) {
      closing = true;
      closePromise = (async () => {
        await Promise.allSettled([...active]);
        loginGuards?.close();
        try { await client.close?.(); }
        catch { throw createBackendUnavailableError('protocol'); }
      })();
    }
    return closePromise;
  }

  const store = Object.fromEntries(MERCHANT_STORE_METHODS.map(name => [name, (...args) => track(() => {
    if (!Object.hasOwn(implementations, name)) throw unsupported();
    return implementations[name](...args);
  })]));
  store.close = close;
  let adminClosePromise;
  const adminAuth = { ...adminProvider, close() {
    adminClosePromise ??= close().catch(() => { throw storeUnavailable(); });
    return adminClosePromise;
  } };
  for (const name of ['login', 'requireSession', 'revoke']) adminAuth[name] = (...args) => track(() => adminProvider[name](...args), true);
  const capabilities = Object.freeze({ implemented: IMPLEMENTED,
    unimplemented: Object.freeze(MERCHANT_STORE_METHODS.filter(name => !IMPLEMENTED.includes(name))), total: MERCHANT_STORE_METHODS.length });
  return Object.freeze({ store: Object.freeze(store), adminAuth: Object.freeze(adminAuth), runWithContext, newEnvelope, capabilities, close });
}
