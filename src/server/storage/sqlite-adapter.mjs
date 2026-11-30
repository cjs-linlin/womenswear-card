import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createAsyncAdminAuth, createAsyncMerchantStore } from './contracts.mjs';
import { StorageConfigurationError } from './errors.mjs';

function validateFilename(filename) {
  if (typeof filename !== 'string' || !filename.trim() || filename.includes('\0')) {
    throw new StorageConfigurationError();
  }
}

export async function createSqliteStore({ filename, options = {} } = {}) {
  validateFilename(filename);
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new StorageConfigurationError();
  // The factory selects SQLite before reaching this adapter. Invalid filenames
  // and the explicit in-memory database never create a parent directory.
  if (filename !== ':memory:') {
    try { await mkdir(dirname(resolve(filename)), { recursive: true }); }
    catch { throw new StorageConfigurationError(); }
  }
  const { openLocalMerchantStore } = await import('../local-merchant-store.mjs');
  return createAsyncMerchantStore(openLocalMerchantStore(filename, options));
}

export async function createSqliteAdminAuth({
  environment = process.env, configuration, businessFilename, now,
} = {}) {
  const { openLocalAdminAuth, readAdminConfiguration } = await import('../local-admin-auth.mjs');
  const settings = configuration === undefined ? readAdminConfiguration(environment) : configuration;
  const provider = await openLocalAdminAuth({ configuration: settings, businessFilename, now });
  return createAsyncAdminAuth(provider);
}
