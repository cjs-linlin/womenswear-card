import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createUi3Database } from '../support/cloudbase-pg-ui3-harness.mjs';
import { UI4_MIGRATION_FILE, UI4_MIGRATION_FILES, UI4_MIGRATION_VERSIONS, UI4_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/ui4-admin-bridge.mjs';
test('UI4 additive admin bridge is repeatable, preserves tables and enforces its exact readiness vector', async t => {
  const db = await createUi3Database({ includeUi4: true }); t.after(() => db.close());
  const before = await db.query("SELECT version,name FROM card_meta.schema_migrations ORDER BY version");
  for (const name of UI4_MIGRATION_FILES) await db.exec(await readFile(new URL('../../cloudbase/migrations/' + name, import.meta.url), 'utf8'));
  assert.deepEqual((await db.query("SELECT version,name FROM card_meta.schema_migrations ORDER BY version")).rows, before.rows);
  assert.deepEqual(before.rows.map(row => row.version), UI4_MIGRATION_VERSIONS);
  const descriptor = UI4_RPC_DESCRIPTORS.find(row => row.effect === 'read');
  const value = { schemaVersion: 2, operation: 'readiness', value: { migrations: [...UI4_MIGRATION_VERSIONS], ready: true, rpcCount: 81, tableCount: 24 } };
  assert.equal(descriptor.validateResult(value), true); value.value.migrations.pop(); assert.equal(descriptor.validateResult(value), false);
  const definition = (await db.query("SELECT pg_get_functiondef('card_app.ui2_authorize(jsonb,text,boolean)'::regprocedure) AS definition")).rows[0].definition;
  assert.match(definition, /identity_v1_admin/); assert.match(definition, /merchant_disabled/); assert.match(definition, /merchant_expired/);
});
