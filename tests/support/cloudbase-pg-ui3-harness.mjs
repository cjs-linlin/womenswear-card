import { readFile } from 'node:fs/promises';
import { createUi2Database } from './cloudbase-pg-ui2-harness.mjs';
import { UI3_MIGRATION_FILES } from '../../src/server/storage/cloudbase-pg/ui3-owner-bridge.mjs';
import { UI4_MIGRATION_FILES } from '../../src/server/storage/cloudbase-pg/ui4-admin-bridge.mjs';
import { MOBILE_MIGRATION_FILES } from '../../src/server/storage/cloudbase-pg/mobile-runtime-bridge.mjs';

export async function createUi3Database({ includeUi3 = true, includeUi4 = false, includeMobile = false, includeMobileRuntime = includeMobile, ...options } = {}) {
  const db = await createUi2Database(options);
  try {
    if (includeUi3) for (const name of UI3_MIGRATION_FILES) await db.exec(await readFile(new URL('../../cloudbase/migrations/' + name, import.meta.url), 'utf8'));
    if (includeUi4) for (const name of UI4_MIGRATION_FILES) await db.exec(await readFile(new URL('../../cloudbase/migrations/' + name, import.meta.url), 'utf8'));
    if (includeMobile) for (const name of MOBILE_MIGRATION_FILES.slice(0, includeMobileRuntime === false ? 2 : MOBILE_MIGRATION_FILES.length)) await db.exec(await readFile(new URL('../../cloudbase/migrations/' + name, import.meta.url), 'utf8'));
    return db;
  } catch (error) { await db.close(); throw error; }
}
