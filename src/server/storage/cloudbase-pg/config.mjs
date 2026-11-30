import { StorageConfigurationError } from '../errors.mjs';

const ENV_ID = 'ethnic-takin-d0ggi8k3n6caca438';
const REGION = 'ap-shanghai';
const BASE_URL = `https://${ENV_ID}.api.tcloudbasegateway.com`;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

function decodeSegment(segment) {
  if (!BASE64URL.test(segment) || segment.length % 4 === 1) throw new Error();
  const bytes = Buffer.from(segment, 'base64url');
  if (bytes.toString('base64url') !== segment) throw new Error();
  return bytes;
}

// This is syntax/role validation only. The gateway still verifies the signature
// and the target environment; decoding a JWT does not establish either fact.
export function parseCloudbasePgConfig(environment, options = {}) {
  try {
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error();
    const { now = Date.now } = options;
    if (!environment || typeof environment !== 'object' || Array.isArray(environment) || typeof now !== 'function') throw new Error();
    const envId = environment.CARD_CLOUDBASE_ENV_ID;
    const region = environment.CARD_CLOUDBASE_REGION;
    const baseUrl = environment.CARD_CLOUDBASE_BASE_URL;
    const apiKey = environment.CLOUDBASE_APIKEY;
    if (envId !== ENV_ID || region !== REGION || baseUrl !== BASE_URL) throw new Error();
    if (typeof apiKey !== 'string' || !apiKey || Buffer.byteLength(apiKey, 'utf8') > 8192
      || /[\s\x00-\x1f\x7f]/u.test(apiKey)) throw new Error();
    const segments = apiKey.split('.');
    if (segments.length !== 3 || segments.some(segment => !segment)) throw new Error();
    segments.forEach(decodeSegment);
    const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decodeSegment(segments[1])));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.role !== 'service_role') throw new Error();
    if (Object.hasOwn(payload, 'exp')) {
      const time = now();
      if (!Number.isSafeInteger(payload.exp) || !Number.isFinite(time) || payload.exp <= time / 1000) throw new Error();
    }
    return Object.freeze({ envId, region, baseUrl, apiKey });
  } catch {
    throw new StorageConfigurationError();
  }
}
