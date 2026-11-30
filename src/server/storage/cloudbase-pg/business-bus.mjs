import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes as nativeBytes, randomUUID as nativeUUID } from 'node:crypto';
import { MerchantStoreError, StorageConfigurationError } from '../errors.mjs';
import { AdminAuthError } from '../domain/admin-auth.mjs';
import { createBackendUnavailableError } from './error-protocol.mjs';
import { createRpcRegistry } from './rpc-registry.mjs';
import { businessError } from './business-errors.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const token = /^[A-Za-z0-9_-]{43}$/;
const digestPattern = /^[0-9a-f]{64}$/;
const appPattern = /^wx[0-9a-f]{16}$/;
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const validTime = value => Number.isSafeInteger(value) && Math.abs(value) <= 8_640_000_000_000_000;
export const businessDigest = value => createHash('sha256').update(value).digest('hex');

// Reject accessors, coercion hooks, holes and unsafe numbers before hashing or
// passing data to fetch. Recursive ordering is stable, arrays retain their order.
export function copyBusinessJson(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)
    && (!Number.isInteger(value) || Number.isSafeInteger(value))) return value;
  if (!value || typeof value !== 'object' || ancestors.has(value) || Object.getOwnPropertySymbols(value).length) throw businessError('business_rpc_invalid');
  const array = Array.isArray(value);
  if (array ? Object.getPrototypeOf(value) !== Array.prototype : !plain(value)) throw businessError('business_rpc_invalid');
  const properties = Object.getOwnPropertyDescriptors(value);
  ancestors.add(value);
  try {
    if (array) {
      if (Object.keys(properties).length !== value.length + 1) throw businessError('business_rpc_invalid');
      const result = [];
      for (let i = 0; i < value.length; i++) {
        const field = properties[i];
        if (!field || !field.enumerable || !Object.hasOwn(field, 'value')) throw businessError('business_rpc_invalid');
        result.push(copyBusinessJson(field.value, ancestors));
      }
      return result;
    }
    const result = {};
    for (const key of Object.keys(properties).sort()) {
      const field = properties[key];
      if (!field.enumerable || !Object.hasOwn(field, 'value')) throw businessError('business_rpc_invalid');
      Object.defineProperty(result, key, { value: copyBusinessJson(field.value, ancestors), enumerable: true, writable: true, configurable: true });
    }
    return result;
  } finally { ancestors.delete(value); }
}

function actorValue(value) {
  const actor = copyBusinessJson(value);
  if (!plain(actor)) throw businessError('business_rpc_invalid');
  const fields = Object.keys(actor).sort().join(',');
  if (['service', 'public'].includes(actor.kind) && fields === 'kind') return Object.freeze(actor);
  if (actor.kind === 'owner' && fields === 'appId,kind,tokenDigest' && appPattern.test(actor.appId)
    && typeof actor.tokenDigest === 'string' && digestPattern.test(actor.tokenDigest)) return Object.freeze(actor);
  if (actor.kind === 'admin' && fields === 'epoch,kind,tokenDigest' && typeof actor.epoch === 'string' && token.test(actor.epoch)
    && typeof actor.tokenDigest === 'string' && digestPattern.test(actor.tokenDigest)) return Object.freeze(actor);
  throw businessError('business_rpc_invalid');
}

function envelopeValue(value) {
  const e = copyBusinessJson(value);
  if (!plain(e) || Object.keys(e).sort().join(',') !== 'entityId,inviteCode,issuedAtMs,requestId,token'
    || typeof e.requestId !== 'string' || !uuid.test(e.requestId)
    || typeof e.entityId !== 'string' || !uuid.test(e.entityId) || !validTime(e.issuedAtMs)
    || typeof e.token !== 'string' || !token.test(e.token)
    || typeof e.inviteCode !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(e.inviteCode)) throw businessError('business_rpc_invalid');
  return e;
}

export function createBusinessBus({ client, descriptors, now = Date.now, randomBytes = nativeBytes,
  randomUUID = nativeUUID, blobStore } = {}) {
  if (!client || typeof client.rpc !== 'function' || typeof now !== 'function'
    || typeof randomBytes !== 'function' || typeof randomUUID !== 'function') throw new StorageConfigurationError();
  const registry = createRpcRegistry(descriptors);
  const scopes = new AsyncLocalStorage();
  const materials = new WeakMap();
  const inFlight = new Set();
  let closing = false, closePromise;
  function time() {
    let value;
    try { value = now(); } catch { throw new StorageConfigurationError(); }
    if (!validTime(value)) throw new StorageConfigurationError();
    return value;
  }
  function bytes(size) {
    const value = randomBytes(size);
    if (!Buffer.isBuffer(value) || value.length !== size) throw new StorageConfigurationError();
    return value.toString('base64url');
  }
  function freshEnvelope() {
    const e = { requestId: randomUUID(), issuedAtMs: time(), entityId: randomUUID(), token: bytes(32), inviteCode: bytes(16) };
    envelopeValue(e);
    return Object.freeze(e);
  }
  function envelope() {
    const e = scopes.getStore()?.envelope ?? freshEnvelope();
    envelopeValue(e);
    return e;
  }
  function withContext(context, fn) {
    if (!plain(context) || Object.keys(context).some(key => !['actor', 'envelope'].includes(key)) || typeof fn !== 'function') throw businessError('business_rpc_invalid');
    const actor = actorValue(context.actor);
    if (context.envelope !== undefined) envelopeValue(context.envelope);
    return scopes.run(Object.freeze({ actor, ...(context.envelope === undefined ? {} : { envelope: context.envelope }) }), fn);
  }
  function deriveId(e, label) {
    envelopeValue(e);
    if (typeof label !== 'string' || !label || label.length > 1024) throw businessError('business_rpc_invalid');
    const hash = businessDigest(`card-business-id-v1\0${e.entityId}\0${label}`);
    return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  }
  function memo(e, key, create) {
    const encoded = JSON.stringify(envelopeValue(e));
    if (typeof key !== 'string' || !key || key.length > 1024 || typeof create !== 'function') throw businessError('business_rpc_invalid');
    let cache = materials.get(e);
    if (!cache) { cache = { encoded, values: new Map() }; materials.set(e, cache); }
    if (cache.encoded !== encoded) throw businessError('business_rpc_invalid');
    if (!cache.values.has(key)) cache.values.set(key, create());
    return cache.values.get(key);
  }
  function track(fn) {
    if (closing) return Promise.reject(new MerchantStoreError('storage_closed', 503, '存储已关闭。'));
    const task = Promise.resolve().then(fn);
    inFlight.add(task);
    task.then(() => inFlight.delete(task), () => inFlight.delete(task));
    return task;
  }
  async function invoke(name, input, effect, suppliedEnvelope) {
    const descriptor = registry[name];
    if (!descriptor || descriptor.effect !== effect) throw new StorageConfigurationError();
    const args = copyBusinessJson(input);
    const actor = actorValue(scopes.getStore()?.actor ?? { kind: 'public' });
    const nowMs = time(), clockSampleMs = Date.now();
    if (!validTime(clockSampleMs) || clockSampleMs < 0) throw new StorageConfigurationError();
    const parameters = { p_context: { actor, nowMs, clockSampleMs }, p_args: args };
    if (effect === 'write') {
      const e = envelopeValue(suppliedEnvelope ?? envelope());
      const canonicalText = JSON.stringify(copyBusinessJson({ v: 1, operation: name, actor, args, issuedAtMs: e.issuedAtMs }));
      parameters.p_request = { requestId: e.requestId, issuedAtMs: e.issuedAtMs, canonicalText, requestHash: businessDigest(canonicalText) };
    }
    try {
      const result = await client.rpc(name, parameters);
      if (await descriptor.validateResult(result) !== true) throw createBackendUnavailableError('protocol');
      return copyBusinessJson(result);
    } catch (error) {
      if (error instanceof MerchantStoreError || error instanceof AdminAuthError) throw error;
      throw createBackendUnavailableError('protocol');
    }
  }
  async function readBlob(ref) {
    if (!blobStore || typeof blobStore.get !== 'function') throw businessError('blob_store_unavailable');
    if (!plain(ref) || typeof ref.bucket !== 'string' || !ref.bucket || typeof ref.objectKey !== 'string' || !ref.objectKey
      || !Number.isSafeInteger(ref.bytes) || ref.bytes < 1 || ref.bytes > 16 * 1024 * 1024
      || typeof ref.contentType !== 'string' || typeof ref.sha256 !== 'string' || !digestPattern.test(ref.sha256)) throw createBackendUnavailableError('protocol');
    try {
      const result = await blobStore.get(Object.freeze(copyBusinessJson(ref)));
      if (!result || !Buffer.isBuffer(result.bytes) || result.bytes.length !== ref.bytes
        || result.contentType !== ref.contentType || businessDigest(result.bytes) !== ref.sha256) throw createBackendUnavailableError('protocol');
      return { bytes: Buffer.from(result.bytes), contentType: result.contentType };
    } catch { throw createBackendUnavailableError('protocol'); }
  }
  const bus = Object.freeze({
    read: (name, args) => track(() => invoke(name, args, 'read')),
    write: (name, args, { envelope: e } = {}) => track(() => invoke(name, args, 'write', e)),
    newEnvelope: envelope, id: deriveId, digest: businessDigest, now: time,
    readBlob: ref => track(() => readBlob(ref)), memo,
  });
  const close = () => closePromise ??= (async () => { closing = true; await Promise.allSettled([...inFlight]); scopes.disable(); })();
  return Object.freeze({ bus, runWithContext: withContext, newEnvelope: freshEnvelope, close });
}
