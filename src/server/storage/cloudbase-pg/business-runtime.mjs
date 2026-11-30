import { AsyncLocalStorage } from 'node:async_hooks';
import { MERCHANT_STORE_METHODS } from '../contracts.mjs';
import { MerchantStoreError, StorageConfigurationError } from '../errors.mjs';
import { TOKEN_PATTERN, storeUnavailable } from '../domain/admin-auth.mjs';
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
  'getPlatformContactQr', 'readPublishedMedia', 'readCardContactQr']);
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
  let client, adminConfiguration, platformContactDefaults, now, randomBytes, randomUUID, blobStore, credentials, sendNotification;
  try {
    if (!plain(options)) throw new StorageConfigurationError();
    ({ client, adminConfiguration = {}, platformContactDefaults = {}, now = Date.now,
      randomBytes, randomUUID, blobStore, credentials, sendNotification } = options);
    if (!client || typeof client.rpc !== 'function' || typeof now !== 'function'
      || sendNotification !== undefined && typeof sendNotification !== 'function') throw new StorageConfigurationError();
  } catch { throw new StorageConfigurationError(); }
  const accepted = new AsyncLocalStorage(), tasks = new Set(), senders = new Set();
  let closing = false, closePromise, epoch = null, worker;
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
    async rpc(name, parameters) {
      const result = await client.rpc(name, parameters);
      if (name === 'card_identity_v1_admin_credentials_get' && result !== null
        && typeof result?.epoch === 'string' && TOKEN_PATTERN.test(result.epoch)) epoch = result.epoch;
      if (name === 'card_identity_v1_admin_credentials_configure'
        && typeof parameters?.p_args?.newEpoch === 'string' && TOKEN_PATTERN.test(parameters.p_args.newEpoch)) epoch = parameters.p_args.newEpoch;
      return result;
    }, close() {},
  });
  const identity = await createCloudbasePgIdentityFixture({ client: proxy, adminConfiguration,
    platformContactDefaults, now, ...(randomBytes ? { randomBytes } : {}), ...(randomUUID ? { randomUUID } : {}) });
  const runtime = createBusinessBus({ client, descriptors: BUSINESS_RPC_DESCRIPTORS, now, blobStore,
    ...(randomBytes ? { randomBytes } : {}), ...(randomUUID ? { randomUUID } : {}) });
  const sender = sendNotification === undefined ? undefined : (...args) => remember(senders, Promise.resolve().then(() => sendNotification(...args)));
  const extensions = [createContentExtension(runtime.bus), createCardExtension(runtime.bus),
    createEngagementExtension(runtime.bus, { credentials, sendNotification: sender }), createMediaExtension(runtime.bus, { blobStore })];
  const implementations = Object.fromEntries(identity.capabilities.implemented.map(name => [name, (...args) => identity.store[name](...args)]));
  for (const extension of extensions) for (const [name, method] of Object.entries(extension.methods)) {
    if (!MERCHANT_STORE_METHODS.includes(name) || Object.hasOwn(implementations, name)) throw new StorageConfigurationError();
    implementations[name] = method;
  }
  if (MERCHANT_STORE_METHODS.some(name => !POLICY.includes(name) && !Object.hasOwn(implementations, name))
    || Object.keys(implementations).length !== 63) throw new StorageConfigurationError();
  function runWithContext(context, fn) {
    return track(() => runtime.runWithContext(context, () => identity.runWithContext(context, fn)));
  }
  const runRequest = (actor, fn) => runWithContext({ actor }, fn);
  const runWorker = fn => runRequest({ kind: 'service' }, fn);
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
  const store = Object.fromEntries(MERCHANT_STORE_METHODS.map(name => [name, (...args) => {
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
  const capabilities = Object.freeze({ total: 66, implemented: Object.freeze(MERCHANT_STORE_METHODS.filter(name => !POLICY.includes(name))),
    policyUnsupported: POLICY, unimplemented: Object.freeze([]), byteMethods: BYTE_METHODS,
    blobStoreInjected: Boolean(blobStore), productionEnabled: false, privateCloudStorageVerified: false });
  // This helper is only for an isolated server adapter: callers cannot supply
  // actor/epoch via JSON or headers. Public routes always remain public even
  // when a stale owner Authorization header accompanies an old shared link.
  function httpActor(request, { appId } = {}) {
    const path = typeof request?.url === 'string' ? request.url.split('?')[0] : '';
    if (path.startsWith('/api/admin/') || path === '/api/admin') {
      const token = identity.adminAuth.readToken(request);
      return token && epoch ? { kind: 'admin', tokenDigest: businessDigest(token), epoch } : { kind: 'public' };
    }
    if (/^\/api\/(merchants\/|auth\/(session|invite|logout)(?:$|\/))/.test(path)) {
      const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request?.headers?.authorization ?? '')?.[1];
      if (token && typeof appId === 'string') return { kind: 'owner', appId, tokenDigest: businessDigest(token) };
    }
    return { kind: 'public' };
  }
  return Object.freeze({ store: Object.freeze(store), adminAuth: Object.freeze(adminAuth), capabilities,
    runWithContext, runRequest, runWorker, newEnvelope: runtime.newEnvelope, httpActor, close });
}
