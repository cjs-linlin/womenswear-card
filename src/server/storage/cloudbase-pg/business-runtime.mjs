import { AsyncLocalStorage } from 'node:async_hooks';
import { MERCHANT_STORE_METHODS, UI2_STORE_METHODS, UI3_STORE_METHODS, MOBILE_STORE_METHODS, VISITOR_STORE_METHODS } from '../contracts.mjs';
import { MerchantStoreError, StorageConfigurationError } from '../errors.mjs';
import { TOKEN_PATTERN, storeUnavailable } from '../domain/admin-auth.mjs';
import { readMobileToken } from '../domain/mobile-auth.mjs';
import { createCloudbasePgClient } from './client.mjs';
import { createCloudbasePgIdentityFixture } from './identity-adapter.mjs';
import { createBusinessBus, businessDigest } from './business-bus.mjs';
import { businessError, decodeApplicationError } from './business-errors.mjs';
import { BUSINESS_RPC_DESCRIPTORS } from './business-registry.mjs';
import { createContentExtension } from './content-adapter.mjs';
import { createCardExtension } from './card-adapter.mjs';
import { createEngagementExtension } from './engagement-adapter.mjs';
import { createMediaExtension } from './media-adapter.mjs';
import { createBackendUnavailableError } from './error-protocol.mjs';

const POLICY = Object.freeze(['listMerchants', 'redeemInvite', 'findMerchantForIdentity']);
const BYTE_METHODS = Object.freeze(['uploadMedia', 'getMedia', 'getMediaPoster', 'uploadPlatformContactQr',
  'getPlatformContactQr', 'readPublishedMedia', 'readCardContactQr', 'adminCatalog',
  'mobileUploadMedia', 'mobileGetMedia', 'mobileGetMediaPoster', 'getVisitorMedia', 'getVisitorMediaPoster',
  'aiPipelineGetMedia', 'aiPipelineImportImage']);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const closed = () => new MerchantStoreError('storage_closed', 503, '存储已关闭。');

export function createCloudbasePgBusinessClient(options = {}) {
  try {
    if (!plain(options)) throw new StorageConfigurationError();
    return createCloudbasePgClient({ ...options, rpcDescriptors: BUSINESS_RPC_DESCRIPTORS, businessErrorDecoder: decodeApplicationError });
  } catch { throw new StorageConfigurationError(); }
}

// Deliberately not reachable from the production factories. It must be injected
// explicitly, and never creates a network sender or a real object-storage bucket.
export async function createCloudbasePgBusinessFixture(options = {}) {
  return createCloudbasePgRuntimeCore(options);
}

// Shared composition machinery. Production supplies its concrete providers and
// versioned extensions through a separate, fail-closed entry point.
export async function createCloudbasePgRuntimeCore(options = {}, composition = {}) {
  let client, adminConfiguration, platformContactDefaults, now, randomBytes, randomUUID, blobStore, credentials, sendNotification;
  try {
    if (!plain(options)) throw new StorageConfigurationError();
    ({ client, adminConfiguration = {}, platformContactDefaults = {}, now = Date.now,
      randomBytes, randomUUID, blobStore, credentials, sendNotification } = options);
    if (!client || typeof client.rpc !== 'function' || typeof now !== 'function'
      || sendNotification !== undefined && typeof sendNotification !== 'function') throw new StorageConfigurationError();
  } catch { throw new StorageConfigurationError(); }
  const accepted = new AsyncLocalStorage(), tasks = new Set(), senders = new Set();
  let closing = false, closePromise, epoch = null, worker, busRuntime;
  const remember = (set, promise) => {
    set.add(promise);
    promise.then(() => set.delete(promise), () => set.delete(promise));
    return promise;
  };
  function track(fn, admin = false) {
    // Nested operations of a previously accepted request must be allowed to
    // finish after close starts; unrelated new callers are refused immediately.
    if (closing && accepted.getStore()?.active !== true) return Promise.reject(admin ? storeUnavailable() : closed());
    const ticket = { active: true };
    const pending = accepted.run(ticket, () => Promise.resolve().then(fn));
    pending.then(() => { ticket.active = false; }, () => { ticket.active = false; });
    return remember(tasks, pending);
  }
  const proxy = Object.freeze({
    async rpc(name, parameters, requestOptions) {
      const scopeSignal = busRuntime?.currentSignal(), budgetSignal = requestOptions?.signal;
      const signal = scopeSignal && budgetSignal && scopeSignal !== budgetSignal
        ? AbortSignal.any([scopeSignal, budgetSignal]) : scopeSignal ?? budgetSignal;
      const result = await client.rpc(name, parameters, signal === undefined ? requestOptions : { ...requestOptions, signal });
      if (name === 'card_identity_v1_admin_credentials_get' && result !== null
        && typeof result?.epoch === 'string' && TOKEN_PATTERN.test(result.epoch)) epoch = result.epoch;
      if (name === 'card_identity_v1_admin_credentials_configure'
        && typeof parameters?.p_args?.newEpoch === 'string' && TOKEN_PATTERN.test(parameters.p_args.newEpoch)) epoch = parameters.p_args.newEpoch;
      return result;
    }, close() {},
  });
  const identity = await createCloudbasePgIdentityFixture({ client: proxy, adminConfiguration,
    platformContactDefaults, now, ...(randomBytes ? { randomBytes } : {}), ...(randomUUID ? { randomUUID } : {}) });
  const runtime = createBusinessBus({ client, descriptors: composition.descriptors ?? BUSINESS_RPC_DESCRIPTORS, now, blobStore,
    ...(randomBytes ? { randomBytes } : {}), ...(randomUUID ? { randomUUID } : {}) });
  busRuntime = runtime;
  const sender = sendNotification === undefined ? undefined : (...args) => remember(senders, Promise.resolve().then(() => sendNotification(...args)));
  const extensions = [createContentExtension(runtime.bus), createCardExtension(runtime.bus),
    createEngagementExtension(runtime.bus, { credentials, sendNotification: sender }), createMediaExtension(runtime.bus, { blobStore })];
  const engagement = extensions[2];
  const implementations = Object.fromEntries(identity.capabilities.implemented.map(name => [name, (...args) => identity.store[name](...args)]));
  for (const extension of extensions) for (const [name, method] of Object.entries(extension.methods)) {
    if (!MERCHANT_STORE_METHODS.includes(name) || Object.hasOwn(implementations, name)) throw new StorageConfigurationError();
    implementations[name] = method;
  }
  const ui2Implemented = new Set();
  const mobileImplemented = new Set();
  const visitorImplemented = new Set();
  if (composition.ui2 === true) for (const name of UI2_STORE_METHODS) implementations[name] = () => { throw new StorageConfigurationError(); };
  if (composition.ui3 === true) for (const name of UI3_STORE_METHODS) implementations[name] = () => { throw new StorageConfigurationError(); };
  if (composition.mobile === true) for (const name of MOBILE_STORE_METHODS) implementations[name] = () => { throw new StorageConfigurationError(); };
  if (composition.visitor === true) for (const name of VISITOR_STORE_METHODS) implementations[name] = () => { throw new StorageConfigurationError(); };
  function runWithContext(context, fn) {
    return track(() => runtime.runWithContext(context, () => {
      const identityContext = { ...context };
      delete identityContext.signal;
      return identity.runWithContext(identityContext, fn);
    }));
  }
  const runRequest = (actor, fn, { signal } = {}) => runWithContext({ actor, ...(signal === undefined ? {} : { signal }) }, fn);
  const runWorker = fn => runRequest({ kind: 'service' }, fn);
  const specialized = await composition.extend?.(runtime.bus, {
    runService: fn => track(() => runtime.runWithContext({ actor: { kind: 'service' } }, fn)),
    runRequest,
    engagement,
  }) ?? {};
  for (const extension of specialized.extensions ?? []) for (const [name, method] of Object.entries(extension.methods)) {
    if (typeof method !== 'function') throw new StorageConfigurationError();
    if (VISITOR_STORE_METHODS.includes(name)) {
      if (composition.visitor !== true) continue;
      if (!Object.hasOwn(implementations, name)) throw new StorageConfigurationError();
      implementations[name] = method;
      visitorImplemented.add(name);
      continue;
    }
    if (!Object.hasOwn(implementations, name)) throw new StorageConfigurationError();
    implementations[name] = method;
    if (UI2_STORE_METHODS.includes(name) || UI3_STORE_METHODS.includes(name)) ui2Implemented.add(name);
    if (MOBILE_STORE_METHODS.includes(name)) mobileImplemented.add(name);
  }
  if (MERCHANT_STORE_METHODS.some(name => !POLICY.includes(name) && !Object.hasOwn(implementations, name))
    || Object.keys(implementations).filter(name => MERCHANT_STORE_METHODS.includes(name)).length !== MERCHANT_STORE_METHODS.length - POLICY.length
    || composition.ui2 === true && UI2_STORE_METHODS.some(name => !ui2Implemented.has(name))
    || composition.ui3 === true && UI3_STORE_METHODS.some(name => !ui2Implemented.has(name))
    || composition.mobile === true && MOBILE_STORE_METHODS.some(name => !mobileImplemented.has(name))
    || composition.visitor === true && VISITOR_STORE_METHODS.some(name => !visitorImplemented.has(name))) throw new StorageConfigurationError();
  function close() {
    return closePromise ??= (async () => {
      closing = true;
      while (tasks.size || senders.size) await Promise.allSettled([...tasks, ...senders]);
      await runtime.close();
      try { await identity.close(); }
      finally {
        accepted.disable();
        try { await client.close?.(); } catch { throw createBackendUnavailableError('protocol'); }
      }
    })();
  }
  const storeMethods = [...MERCHANT_STORE_METHODS, ...(composition.ui2 === true ? UI2_STORE_METHODS : []),
    ...(composition.ui3 === true ? UI3_STORE_METHODS : []), ...(composition.mobile === true ? MOBILE_STORE_METHODS : []),
    ...(composition.visitor === true ? VISITOR_STORE_METHODS : [])];
  const store = Object.fromEntries(storeMethods.map(name => [name, (...args) => {
    if (composition.production === true && ['testNotification', 'drainNotifications'].includes(name)
      && composition.notificationSendingEnabled !== true) {
      return track(() => { throw new MerchantStoreError('notification_sending_disabled', 503, '通知发送尚未启用。'); });
    }
    if (name === 'drainNotifications') {
      if (worker) return worker;
      worker = track(() => implementations[name](...args)).finally(() => { worker = undefined; });
      return worker;
    }
    return track(() => {
      if (POLICY.includes(name) || ['issueInvite', 'getMerchantDetails'].includes(name) && args[1]?.appId === undefined) {
        throw businessError('development_auth_disabled');
      }
      return implementations[name](...args);
    });
  }]));
  store.close = close;
  let adminClosePromise;
  const adminAuth = { ...identity.adminAuth, close: () => adminClosePromise ??= close().catch(() => { throw storeUnavailable(); }) };
  for (const name of ['login', 'requireSession', 'revoke']) adminAuth[name] = (...args) => track(() => identity.adminAuth[name](...args), true);
  const capabilities = Object.freeze({ total: storeMethods.length, implemented: Object.freeze(storeMethods.filter(name => !POLICY.includes(name))),
    policyUnsupported: POLICY, unimplemented: Object.freeze([]), byteMethods: BYTE_METHODS,
    blobStoreInjected: Boolean(blobStore), productionEnabled: composition.production === true,
    privateCloudStorageVerified: composition.production === true });
  // This helper is only for an isolated server adapter: callers cannot supply
  // actor/epoch via JSON or headers. Public routes always remain public even
  // when a stale owner Authorization header accompanies an old shared link.
  function httpActor(request, { appId } = {}) {
    const path = typeof request?.url === 'string' ? request.url.split('?')[0] : '';
    if (path.startsWith('/api/admin/') || path === '/api/admin') {
      const token = identity.adminAuth.readToken(request);
      return token && epoch ? { kind: 'admin', tokenDigest: businessDigest(token), epoch } : { kind: 'public' };
    }
    if (path === '/api/mobile/auth/login') return { kind: 'public' };
    if (path === '/api/mobile' || path.startsWith('/api/mobile/')) {
      const token = readMobileToken(request);
      return token ? { kind: 'mobile', tokenDigest: businessDigest(token) } : { kind: 'public' };
    }
    if (/^\/api\/(merchants\/|auth\/(session|invite|logout)(?:$|\/))/.test(path)) {
      const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request?.headers?.authorization ?? '')?.[1];
      if (token && typeof appId === 'string') return { kind: 'owner', appId, tokenDigest: businessDigest(token) };
    }
    return { kind: 'public' };
  }
  const controls = {};
  for (const name of ['publicationControls', 'mediaControls']) if (specialized[name]) {
    controls[name] = Object.freeze(Object.fromEntries(Object.entries(specialized[name]).map(([key, method]) => {
      if (typeof method !== 'function') throw new StorageConfigurationError();
      return [key, (...args) => track(() => method(...args))];
    })));
  }
  return Object.freeze({ store: Object.freeze(store), adminAuth: Object.freeze(adminAuth), capabilities,
    runWithContext, runRequest, runWorker, newEnvelope: runtime.newEnvelope, httpActor, close, ...controls });
}
