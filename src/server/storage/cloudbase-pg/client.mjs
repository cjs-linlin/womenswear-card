import { performance } from 'node:perf_hooks';
import { StorageConfigurationError } from '../errors.mjs';
import { parseCloudbasePgConfig } from './config.mjs';
import { createRpcRegistry, isRpcName } from './rpc-registry.mjs';
import {
  ERROR_PROTOCOL_PREFIX, controlledRequestId, createBackendUnavailableError, decodeBusinessError,
} from './error-protocol.mjs';
import { decodeIdentityError } from './identity-errors.mjs';
import { decodeApplicationError } from './business-errors.mjs';
import { decodeRuntimeError } from './runtime-errors.mjs';

const ERROR_RESPONSE_BYTES = 16 * 1024;
const RETRY_STATUSES = new Set([408, 429, 502, 503, 504]);
const RESPONSE_LIMIT = Symbol('response_limit');
const PROTOCOL = Symbol('protocol');
const nativeRemoveEventListener = EventTarget.prototype.removeEventListener;

function removeAbortListener(signal, listener) {
  if (signal === undefined) return;
  try { signal.removeEventListener('abort', listener); }
  catch {
    // A caller may override the instance method or its getter. Cleanup must
    // preserve the outcome and still remove the actual EventTarget listener.
    try { Reflect.apply(nativeRemoveEventListener, signal, ['abort', listener]); }
    catch { /* Cleanup diagnostics never cross the controlled error boundary. */ }
  }
}

function serializeArguments(args) {
  const visiting = new Set();
  function copy(value) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) throw PROTOCOL;
      return value;
    }
    if (!value || typeof value !== 'object' || visiting.has(value)) throw PROTOCOL;
    const array = Array.isArray(value);
    if (array && Object.getPrototypeOf(value) !== Array.prototype) throw PROTOCOL;
    if (!array && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw PROTOCOL;
    visiting.add(value);
    try {
      const properties = Object.getOwnPropertyDescriptors(value);
      if (Object.getOwnPropertySymbols(value).length) throw PROTOCOL;
      if (array) {
        const length = value.length;
        if (Object.keys(properties).length !== length + 1) throw PROTOCOL;
        const result = [];
        for (let index = 0; index < length; index += 1) {
          const property = properties[index];
          if (!property || !Object.hasOwn(property, 'value') || !property.enumerable) throw PROTOCOL;
          result.push(copy(property.value));
        }
        return result;
      }
      const result = Object.create(null);
      for (const [key, property] of Object.entries(properties)) {
        if (!Object.hasOwn(property, 'value') || !property.enumerable) throw PROTOCOL;
        result[key] = copy(property.value);
      }
      return result;
    } finally {
      visiting.delete(value);
    }
  }
  try {
    if (!args || typeof args !== 'object' || Array.isArray(args)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(args))) throw PROTOCOL;
    return JSON.stringify(copy(args));
  } catch {
    throw new StorageConfigurationError();
  }
}

function cancellableSleep(milliseconds, { signal }) {
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => { clearTimeout(timer); removeAbortListener(signal, onAbort); };
    const onAbort = () => { cleanup(); reject(createBackendUnavailableError('cancelled')); };
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => { cleanup(); resolve(); }, milliseconds);
  });
}

function cancelReader(reader, complete = false) {
  const release = () => { try { reader.releaseLock(); } catch { /* A pending read is released after cancellation. */ } };
  if (!complete) {
    try { Promise.resolve(reader.cancel()).then(release, release); } catch { /* Cleanup never exposes backend errors. */ }
  }
  release();
}

function cancelResponse(response) {
  try { Promise.resolve(response?.body?.cancel()).catch(() => {}); } catch { /* Late responses are discarded. */ }
}

function createBudget(timeoutMs, clock, signal) {
  const controller = new AbortController();
  let failure;
  let rejectInterruption;
  let timer;
  let deadline;
  const interruption = new Promise((resolve, reject) => { rejectInterruption = reject; });
  // The budget may expire before a race is installed (for example pre-cancel).
  interruption.catch(() => {});
  function stop(reason) {
    if (!failure) {
      failure = createBackendUnavailableError(reason);
      controller.abort();
      rejectInterruption(failure);
    }
  }
  function time() {
    let value;
    try { value = clock(); } catch { stop('protocol'); throw failure; }
    if (!Number.isFinite(value)) { stop('protocol'); throw failure; }
    return value;
  }
  const onAbort = () => stop('cancelled');
  try {
    deadline = time() + timeoutMs;
    timer = setTimeout(() => stop('timeout'), timeoutMs);
    if (signal?.aborted) stop('cancelled');
    else signal?.addEventListener('abort', onAbort, { once: true });
  } catch {
    clearTimeout(timer);
    removeAbortListener(signal, onAbort);
    throw failure ?? createBackendUnavailableError('protocol');
  }
  return {
    signal: controller.signal,
    get failure() { return failure; },
    check() {
      if (!failure && time() >= deadline) stop('timeout');
      if (failure) throw failure;
    },
    remaining() {
      this.check();
      return deadline - time();
    },
    async race(pending, onLate) {
      const observed = Promise.resolve(pending).then(value => {
        try { this.check(); } catch { /* The interruption promise carries the same controlled failure. */ }
        if (failure) {
          try { onLate?.(value); } catch { /* Cleanup is best effort and has no public diagnostics. */ }
          throw failure;
        }
        return value;
      });
      // Attach rejection handlers even when the budget expired while an injected
      // operation was being created. Its late rejection must remain observed.
      try { this.check(); } catch { /* Race the interruption instead of abandoning pending. */ }
      return Promise.race([observed, interruption]);
    },
    dispose() {
      clearTimeout(timer);
      removeAbortListener(signal, onAbort);
    },
  };
}

async function readBody(response, budget, maximum) {
  const declared = response.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maximum)) throw RESPONSE_LIMIT;
  if (response.body === null) return '';
  if (!response.body || typeof response.body.getReader !== 'function') throw PROTOCOL;
  const reader = response.body.getReader();
  let complete = false;
  try {
    const chunks = [];
    let length = 0;
    for (;;) {
      const chunk = await budget.race(Promise.resolve().then(() => { budget.check(); return reader.read(); }));
      budget.check();
      if (!chunk || typeof chunk !== 'object' || typeof chunk.done !== 'boolean') throw PROTOCOL;
      if (chunk.done) { complete = true; break; }
      if (!(chunk.value instanceof Uint8Array)) throw PROTOCOL;
      length += chunk.value.byteLength;
      if (length > maximum) throw RESPONSE_LIMIT;
      // Do not retain a caller-owned buffer that can change after read().
      chunks.push(Buffer.from(chunk.value));
    }
    try { return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, length)); }
    catch { throw PROTOCOL; }
  } finally {
    cancelReader(reader, complete);
  }
}

function parseJson(text) {
  return JSON.parse(text, (key, value) => {
    if (typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) throw PROTOCOL;
    return value;
  });
}

function failureOutcome(reason, requestId, retryable = false, retryAfterMs = 100) {
  return { error: createBackendUnavailableError(reason, requestId), retryable, retryAfterMs };
}

// The body has already been fully read and parsed. Scan its flat JSON frame
// separately so duplicate decoded keys cannot disappear through JSON.parse.
function uniqueFlatErrorKeys(text) {
  let index = 0;
  const keys = new Set();
  const whitespace = () => { while (' \t\r\n'.includes(text[index]) && index < text.length) index += 1; };
  function string() {
    const start = index;
    if (text[index++] !== '"') throw PROTOCOL;
    while (index < text.length) {
      const character = text[index++];
      if (character === '\\') index += 1;
      else if (character === '"') return JSON.parse(text.slice(start, index));
    }
    throw PROTOCOL;
  }
  try {
    whitespace();
    if (text[index++] !== '{') return false;
    for (;;) {
      whitespace();
      const key = string();
      if (keys.has(key)) return false;
      keys.add(key);
      whitespace();
      if (text[index++] !== ':') return false;
      whitespace();
      if (text[index] === '"') string();
      else if (text.slice(index, index + 4) === 'null') index += 4;
      else return false;
      whitespace();
      const delimiter = text[index++];
      if (delimiter === '}') { whitespace(); return index === text.length; }
      if (delimiter !== ',') return false;
    }
  } catch { return false; }
}

function isPoolAcquisitionFailure(status, value, text) {
  if (status !== 504 || !value || typeof value !== 'object' || Array.isArray(value)
    || value.code !== 'DATABASE_PGRST003' || typeof value.message !== 'string' || !value.message.trim()
    || value.message.trimStart().startsWith(ERROR_PROTOCOL_PREFIX)
    || Object.keys(value).some(key => !['code', 'message', 'requestId', 'details', 'hint'].includes(key))) return false;
  if (Object.hasOwn(value, 'requestId') && controlledRequestId(value.requestId) === undefined) return false;
  for (const key of ['details', 'hint']) {
    if (Object.hasOwn(value, key) && value[key] !== null
      && (typeof value[key] !== 'string' || Buffer.byteLength(value[key], 'utf8') > ERROR_RESPONSE_BYTES)) return false;
  }
  return uniqueFlatErrorKeys(text);
}

async function attempt({ fetchImpl, url, headers, body, descriptor, budget, businessErrorDecoder }) {
  let response;
  try {
    response = await budget.race(Promise.resolve().then(() => {
      budget.check();
      return fetchImpl(url, { method: 'POST', headers, body, redirect: 'error', signal: budget.signal });
    }), cancelResponse);
  } catch {
    if (budget.failure) throw budget.failure;
    return failureOutcome('network', undefined, true);
  }
  let status;
  let requestId;
  let contentType;
  let retryAfter;
  try {
    status = response.status;
    if (!Number.isInteger(status) || status < 200 || status > 599 || status === 206 || response.redirected) throw PROTOCOL;
    requestId = controlledRequestId(response.headers.get('x-request-id'));
    contentType = response.headers.get('content-type');
    retryAfter = response.headers.get('retry-after');
    if (status !== 204 && (typeof contentType !== 'string' || contentType.split(';', 1)[0].trim().toLowerCase() !== 'application/json')) throw PROTOCOL;
  } catch {
    cancelResponse(response);
    return failureOutcome('protocol');
  }
  const success = status < 300;
  let text;
  try {
    text = await readBody(response, budget, success ? descriptor.maxResponseBytes : ERROR_RESPONSE_BYTES);
  } catch (error) {
    cancelResponse(response);
    if (budget.failure) throw budget.failure;
    if (error === RESPONSE_LIMIT) return failureOutcome('response_limit', requestId);
    if (error === PROTOCOL) return failureOutcome('protocol', requestId);
    return failureOutcome('network', requestId, success || RETRY_STATUSES.has(status));
  }
  let value;
  try {
    if (status === 204) {
      if (!descriptor.allow204 || text !== '') throw PROTOCOL;
      value = undefined;
    } else {
      value = parseJson(text);
    }
    budget.check();
  } catch {
    if (budget.failure) throw budget.failure;
    return failureOutcome('protocol', requestId);
  }
  if (!success) {
    const businessError = businessErrorDecoder({ status, payload: value });
    if (businessError) return { error: businessError, retryable: false };
    if (!value || typeof value !== 'object' || Array.isArray(value)) return failureOutcome('protocol', requestId);
    requestId = controlledRequestId(value.requestId) ?? requestId;
    if ((Object.hasOwn(value, 'code') && typeof value.code !== 'string')
      || (Object.hasOwn(value, 'message') && typeof value.message !== 'string')) return failureOutcome('protocol', requestId);
    if (['MISSING_CREDENTIALS', 'INVALID_CREDENTIALS'].includes(value.code)) return failureOutcome('credentials', requestId);
    if (isPoolAcquisitionFailure(status, value, text)) {
      let retryAfterMs = 100;
      if (typeof retryAfter === 'string' && /^\d+(?:\.\d+)?$/.test(retryAfter.trim())) retryAfterMs = Number(retryAfter) * 1000;
      return { ...failureOutcome('protocol', requestId, false, retryAfterMs), poolAcquisition: true };
    }
    if ((typeof value.code === 'string' && /^(?:DATABASE_|PT)/.test(value.code))
      || (typeof value.message === 'string' && value.message.startsWith(ERROR_PROTOCOL_PREFIX))) return failureOutcome('protocol', requestId);
    let retryAfterMs = 100;
    if (typeof retryAfter === 'string' && /^\d+(?:\.\d+)?$/.test(retryAfter.trim())) retryAfterMs = Number(retryAfter) * 1000;
    return failureOutcome('protocol', requestId, RETRY_STATUSES.has(status), retryAfterMs);
  }
  if ((value === null && !descriptor.allowNull) || (Array.isArray(value) && !descriptor.allowArray)
    || (value !== undefined && value !== null && typeof value !== 'object' && !descriptor.allowScalar)) return failureOutcome('protocol', requestId);
  try {
    const valid = await budget.race(Promise.resolve().then(() => { budget.check(); return descriptor.validateResult(value); }));
    budget.check();
    if (valid !== true) return failureOutcome('protocol', requestId);
    return { value };
  } catch {
    if (budget.failure) throw budget.failure;
    return failureOutcome('protocol', requestId);
  }
}

export function createCloudbasePgClient(options = {}) {
  let environment, fetchImpl, rpcDescriptors, timeoutMs, clock, sleep, businessErrorDecoder, maxRequestBytes, poolAcquisitionRetries;
  try {
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw PROTOCOL;
    ({ environment = process.env, fetchImpl = globalThis.fetch, rpcDescriptors,
      timeoutMs = 5000, clock = () => performance.now(), sleep = cancellableSleep,
      businessErrorDecoder = decodeBusinessError, maxRequestBytes = Infinity, poolAcquisitionRetries = 0 } = options);
  } catch {
    throw new StorageConfigurationError();
  }
  const configuration = parseCloudbasePgConfig(environment);
  const registry = createRpcRegistry(rpcDescriptors);
  if (typeof fetchImpl !== 'function' || typeof clock !== 'function' || typeof sleep !== 'function'
    || ![decodeBusinessError, decodeIdentityError, decodeApplicationError, decodeRuntimeError].includes(businessErrorDecoder)
    || !Number.isSafeInteger(poolAcquisitionRetries) || poolAcquisitionRetries < 0 || poolAcquisitionRetries > 2
    || !(maxRequestBytes === Infinity || Number.isSafeInteger(maxRequestBytes) && maxRequestBytes > 0)
    || !Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw new StorageConfigurationError();
  const headers = Object.freeze({
    Authorization: `Bearer ${configuration.apiKey}`,
    'Content-Type': 'application/json', Accept: 'application/json',
  });
  return Object.freeze({
    async rpc(name, args, options = {}) {
      let descriptor;
      let signal;
      try {
        if (!isRpcName(name) || !Object.hasOwn(registry, name)) throw PROTOCOL;
        if (!options || typeof options !== 'object' || Array.isArray(options)
          || Object.keys(options).some(key => key !== 'signal')) throw PROTOCOL;
        signal = options.signal;
        if (signal !== undefined && !(signal instanceof AbortSignal)) throw PROTOCOL;
        descriptor = registry[name];
      } catch {
        throw new StorageConfigurationError();
      }
      const budget = createBudget(timeoutMs, clock, signal);
      let publicError;
      try {
        budget.check();
        let body;
        try {
          body = serializeArguments(args);
          if (Buffer.byteLength(body, 'utf8') > maxRequestBytes) throw createBackendUnavailableError('protocol');
        }
        catch (error) { publicError = error; throw error; }
        budget.check();
        const safeReadRetries = descriptor.retry === 'safe-read' ? 1 : 0;
        const attempts = Math.min(3, 1 + safeReadRetries + poolAcquisitionRetries);
        let poolRetries = 0, readRetries = 0;
        for (let index = 0; index < attempts; index += 1) {
          budget.check();
          const outcome = await attempt({
            fetchImpl, url: `${configuration.baseUrl}/v1/rdb/rest/rpc/${descriptor.name}`,
            headers, body, descriptor, budget, businessErrorDecoder,
          });
          budget.check();
          if (!outcome.error) return outcome.value;
          publicError = outcome.error;
          const mayRetry = outcome.poolAcquisition ? poolRetries < poolAcquisitionRetries
            : outcome.retryable && readRetries < safeReadRetries;
          if (!mayRetry || index + 1 === attempts || outcome.retryAfterMs > 1000
            || !Number.isFinite(outcome.retryAfterMs) || budget.remaining() <= outcome.retryAfterMs) throw publicError;
          if (outcome.poolAcquisition) poolRetries += 1;
          else readRetries += 1;
          await budget.race(Promise.resolve().then(() => { budget.check(); return sleep(outcome.retryAfterMs, { signal: budget.signal }); }));
          budget.check();
        }
      } catch (error) {
        if (budget.failure) throw budget.failure;
        if (error === publicError) throw publicError;
        throw createBackendUnavailableError('protocol');
      } finally {
        budget.dispose();
      }
    },
  });
}
