import { StorageConfigurationError } from './errors.mjs';
const pgServices = new WeakSet();

export function resolveStorageBackend({ backend, environment = process.env } = {}) {
  let selected = backend;
  if (selected === undefined) {
    if (!environment || typeof environment !== 'object' || Array.isArray(environment)) {
      throw new StorageConfigurationError();
    }
    const configured = environment.CARD_STORAGE_BACKEND;
    selected = configured === undefined ? 'sqlite' : configured;
  }
  if (selected !== 'sqlite' && selected !== 'cloudbase-pg') throw new StorageConfigurationError();
  return selected;
}

function requireAvailableBackend(backend, environment) {
  if (backend !== 'cloudbase-pg') return;
  // Keep the unconfigured path closed before options/configuration getters,
  // provider imports, filesystem creation or any network side effect.
  if (!environment || environment.CARD_CLOUDBASE_PG_ENABLED !== '1'
    || ['CARD_CLOUDBASE_ENV_ID', 'CARD_CLOUDBASE_REGION', 'CARD_CLOUDBASE_BASE_URL', 'CLOUDBASE_APIKEY',
      'CARD_CLOUDBASE_STORAGE_BUCKET'].some(key => {
        if (key === 'CLOUDBASE_APIKEY') {
          const applicationApiKey = environment.CARD_CLOUDBASE_APIKEY;
          if (applicationApiKey !== undefined) return typeof applicationApiKey !== 'string' || !applicationApiKey;
        }
        return typeof environment[key] !== 'string' || !environment[key];
      })) {
    throw new StorageConfigurationError('storage_backend_unavailable');
  }
}

export async function createStore({ backend, environment = process.env, filename, options = {}, services } = {}) {
  const selected = resolveStorageBackend({ backend, environment });
  requireAvailableBackend(selected, environment);
  if (selected === 'cloudbase-pg') {
    const bundle = services ?? await createStorageServices({ backend: selected, environment, options });
    if (!pgServices.has(bundle)) throw new StorageConfigurationError();
    return bundle.store;
  }
  const { createSqliteStore } = await import('./sqlite-adapter.mjs');
  return createSqliteStore({ filename, options });
}

export async function createAdminAuth({
  backend, environment = process.env, configuration, businessFilename, now, services,
} = {}) {
  const selected = resolveStorageBackend({ backend, environment });
  requireAvailableBackend(selected, environment);
  if (selected === 'cloudbase-pg') {
    const bundle = services ?? await createStorageServices({ backend: selected, environment,
      adminConfiguration: configuration, options: { ...(now ? { now } : {}) } });
    if (!pgServices.has(bundle)) throw new StorageConfigurationError();
    return bundle.adminAuth;
  }
  const { createSqliteAdminAuth } = await import('./sqlite-adapter.mjs');
  return createSqliteAdminAuth({ environment, configuration, businessFilename, now });
}

// The server constructs this bundle once so both factories project the same
// client, request context, administrator epoch and shutdown lifecycle.
export async function createStorageServices({ backend, environment = process.env, filename, adminConfiguration, options = {} } = {}) {
  const selected = resolveStorageBackend({ backend, environment });
  requireAvailableBackend(selected, environment);
  if (selected === 'cloudbase-pg') {
    const { createCloudbasePgProductionRuntime } = await import('./cloudbase-pg/production-runtime.mjs');
    const bundle = await createCloudbasePgProductionRuntime({ environment, adminConfiguration, options });
    pgServices.add(bundle);
    return bundle;
  }
  const store = await createStore({ backend: selected, environment, filename, options });
  let adminAuth;
  try { adminAuth = await createAdminAuth({ backend: selected, environment, configuration: adminConfiguration,
    businessFilename: filename, now: options.now }); }
  catch (error) { await store.close(); throw error; }
  let closing;
  return Object.freeze({ store, adminAuth, ready: true,
    close: () => closing ??= (async () => { try { await adminAuth.close(); } finally { await store.close(); } })(),
  });
}
