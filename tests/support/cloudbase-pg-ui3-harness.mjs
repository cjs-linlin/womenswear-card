import { readFile } from 'node:fs/promises';
import { createUi2Database } from './cloudbase-pg-ui2-harness.mjs';
import { UI3_MIGRATION_FILES } from '../../src/server/storage/cloudbase-pg/ui3-owner-bridge.mjs';

export async function createUi3Database({ includeUi3 = true, ...options } = {}) {
  const db = await createUi2Database(options);
  try {
    if (includeUi3) for (const name of UI3_MIGRATION_FILES) await db.exec(await readFile(new URL('../../cloudbase/migrations/' + name, import.meta.url), 'utf8'));
    return db;
  } catch (error) { await db.close(); throw error; }
}
