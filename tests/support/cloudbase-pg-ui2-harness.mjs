import { readFile } from 'node:fs/promises';
import { createPublicReadDatabase } from './cloudbase-pg-public-read-harness.mjs';
import { UI2_MIGRATION_FILES } from '../../src/server/storage/cloudbase-pg/ui2-registry.mjs';

export async function createUi2Database({ includeUi2 = true, ...options } = {}) {
  const db = await createPublicReadDatabase(options);
  try {
    if (includeUi2) for (const name of UI2_MIGRATION_FILES) await db.exec(await readFile(new URL('../../cloudbase/migrations/' + name, import.meta.url), 'utf8'));
    return db;
  } catch (error) { await db.close(); throw error; }
}
