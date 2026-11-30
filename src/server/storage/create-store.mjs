import { StorageConfigurationError } from './errors.mjs';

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

function requireAvailableBackend(backend) {
  // Recognize the planned backend but fail closed before any provider import,
  // local directory/database creation or remote operation. Never fall back.
  if (backend === 'cloudbase-pg') throw new StorageConfigurationError('storage_backend_unavailable');
}

export async function createStore({ backend, environment = process.env, filename, options = {} } = {}) {
  requireAvailableBackend(resolveStorageBackend({ backend, environment }));
  const { createSqliteStore } = await import('./sqlite-adapter.mjs');
  return createSqliteStore({ filename, options });
}

export async function createAdminAuth({
  backend, environment = process.env, configuration, businessFilename, now,
} = {}) {
  requireAvailableBackend(resolveStorageBackend({ backend, environment }));
  const { createSqliteAdminAuth } = await import('./sqlite-adapter.mjs');
  return createSqliteAdminAuth({ environment, configuration, businessFilename, now });
}
