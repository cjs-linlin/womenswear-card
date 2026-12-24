import { StorageConfigurationError } from '../errors.mjs';
import { markConfigurationRule } from '../../configuration-diagnostics.mjs';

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

// Self-host mode targets the local pg-gateway container on the Docker network.
// Only an explicit switch relaxes the fixed CloudBase host/credential shape;
// the override itself stays strict (scheme + host + optional port, no path).
const SELFHOST_BASE_URL = /^(https?):\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::(\d{1,5}))?$/i;
const SELFHOST_TOKEN = /^[\x21-\x7e]{32,512}$/;

function selfhostBaseUrl(value) {
  if (typeof value !== 'string' || value.length > 200) return false;
  const match = SELFHOST_BASE_URL.exec(value);
  if (!match) return false;
  if (match[3] !== undefined) {
    const port = Number(match[3]);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) return false;
  }
  return true;
}

// This is syntax/role validation only. The gateway still verifies the signature
// and the target environment; decoding a JWT does not establish either fact.
export function parseCloudbasePgConfig(environment, options = {}) {
  let rule = 'PG_OPTIONS';
  try {
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error();
    const { now = Date.now } = options;
    rule = 'ENVIRONMENT_SHAPE';
    if (!environment || typeof environment !== 'object' || Array.isArray(environment) || typeof now !== 'function') throw new Error();
    rule = 'CARD_SELFHOST_MODE';
    const selfhostMode = environment.CARD_SELFHOST_MODE;
    if (selfhostMode !== undefined && selfhostMode !== '0' && selfhostMode !== '1') throw new Error();
    const selfhost = selfhostMode === '1';
    const envId = environment.CARD_CLOUDBASE_ENV_ID;
    const region = environment.CARD_CLOUDBASE_REGION;
    const baseUrl = environment.CARD_CLOUDBASE_BASE_URL;
    // Use the application field when explicitly configured. An invalid value
    // must fail validation rather than silently selecting another credential.
    const applicationApiKey = environment.CARD_CLOUDBASE_APIKEY;
    const apiKey = applicationApiKey === undefined ? environment.CLOUDBASE_APIKEY : applicationApiKey;
    rule = 'CARD_CLOUDBASE_ENV_ID';
    if (envId !== ENV_ID) throw new Error();
    rule = 'CARD_CLOUDBASE_REGION';
    if (region !== REGION) throw new Error();
    rule = 'CARD_CLOUDBASE_BASE_URL';
    if (selfhost) {
      if (!selfhostBaseUrl(baseUrl)) throw new Error();
    } else if (baseUrl !== BASE_URL) throw new Error();
    rule = 'CLOUDBASE_APIKEY_FORMAT';
    if (typeof apiKey !== 'string' || !apiKey || Buffer.byteLength(apiKey, 'utf8') > 8192
      || /[\s\x00-\x1f\x7f]/u.test(apiKey)) throw new Error();
    if (selfhost) {
      // The pg-gateway compares this shared token in constant time.
      if (!SELFHOST_TOKEN.test(apiKey)) throw new Error();
      return Object.freeze({ envId, region, baseUrl, apiKey, selfhost: true });
    }
    const segments = apiKey.split('.');
    if (segments.length !== 3 || segments.some(segment => !segment)) throw new Error();
    segments.forEach(decodeSegment);
    const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decodeSegment(segments[1])));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error();
    rule = 'CLOUDBASE_APIKEY_ROLE';
    if (payload.role !== 'service_role') throw new Error();
    if (Object.hasOwn(payload, 'exp')) {
      rule = 'CLOUDBASE_APIKEY_EXPIRY';
      const time = now();
      if (!Number.isSafeInteger(payload.exp) || !Number.isFinite(time) || payload.exp <= time / 1000) throw new Error();
    }
    return Object.freeze({ envId, region, baseUrl, apiKey });
  } catch {
    throw markConfigurationRule(new StorageConfigurationError(), rule);
  }
}
