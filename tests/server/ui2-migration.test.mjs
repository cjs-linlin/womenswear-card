import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { createPublicReadDatabase } from '../support/cloudbase-pg-public-read-harness.mjs';
import { seedRuntimeOwner, RUNTIME_NOW, RUNTIME_OWNER } from '../support/cloudbase-pg-runtime-harness.mjs';
import { UI2_MIGRATION_FILES } from '../../src/server/storage/cloudbase-pg/ui2-registry.mjs';
import { createProductionHarness } from '../support/cloudbase-pg-production-harness.mjs';
import { createCardRules } from '../../src/server/storage/domain/cards.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';

test('UI2 additive migration preserves populated v1 publication bytes, tokens, invites, expiry, bindings and queued jobs', async t => {
  const db = await createPublicReadDatabase(); t.after(() => db.close()); const merchantId = 'legacy-invariants';
  await seedRuntimeOwner({ db, merchantId });
  await db.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
  const expiry = new Date(RUNTIME_NOW + 86400000 + 1234).toISOString();
  await db.query('UPDATE card_app.merchants SET expire_at=$2 WHERE id=$1', [merchantId, expiry]);
  for (const [digest, used] of [['a'.repeat(64), null], ['b'.repeat(64), new Date(RUNTIME_NOW - 1111)]])
    await db.query("INSERT INTO card_app.activation_invites VALUES($1,$2,'wechat',$3,$4,$5)", [digest, merchantId, RUNTIME_OWNER.appId, new Date(RUNTIME_NOW + 3600000), used]);
  await db.query("INSERT INTO card_app.notification_settings(merchant_id,binding_id,mode,enabled,rate_key,secret,settings) VALUES($1,'legacy-binding','wecom',false,'legacy-rate',$2,$3::jsonb)", [merchantId, Buffer.alloc(48, 19), JSON.stringify({ groupName: '合成旧群', revision: 'old-revision', testReceipt: 'preserved' })]);
  await db.query("INSERT INTO card_app.notification_outbox(id,merchant_id,binding_id,kind,mode,state,attempts,available_at,payload) VALUES('legacy-job',$1,'legacy-binding','test','wecom','unknown',1,$2,$3::jsonb)", [merchantId, new Date(RUNTIME_NOW), JSON.stringify({ text: '旧通知合成内容', groupName: '合成旧群' })]);
  const templateId = randomUUID(), template = createCardRules(MerchantStoreError).normalizeTemplate({ name: '旧分享', sections: { intro: { selected: true } }, categories: [{ categoryId: 'cat', productIds: ['prod'], limit: null }] });
  await db.query('INSERT INTO card_app.card_templates(id,merchant_id,name,selection,updated_at) VALUES($1,$2,$3,$4::jsonb,$5)', [templateId, merchantId, template.name, JSON.stringify(template), new Date(RUNTIME_NOW)]);
  const context = { actor: RUNTIME_OWNER, nowMs: RUNTIME_NOW, clockSampleMs: Date.now() };
  const call = (name, input) => db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE service_role'); await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
    return (await tx.query(`SELECT public.${name}($1::jsonb,$2::jsonb) value`, [JSON.stringify(context), JSON.stringify(input)])).rows[0].value;
  });
  const operationId = randomUUID();
  const prepared = await call('card_cards_v3_prepare', { merchantId, templateId, operation: 'publish', operationId, issuedAtMs: RUNTIME_NOW, revisionId: randomUUID(), card: randomBytes(32).toString('base64url') });
  await call('card_cards_v2_commit', { merchantId, templateId, operation: 'publish', operationId, issuedAtMs: RUNTIME_NOW, intentHash: prepared.intentHash });
  const tables = ['card_publications', 'shared_cards', 'activation_invites', 'wechat_identities', 'wechat_sessions', 'notification_settings', 'notification_outbox'];
  const snapshot = async () => Object.fromEntries(await Promise.all(tables.map(async name => [name, (await db.query(`SELECT row_to_json(r)::text value FROM card_app.${name} r ORDER BY row_to_json(r)::text`)).rows.map(row => row.value)])));
  const before = await snapshot();
  assert.ok(tables.every(name => before[name].length > 0));
  assert.equal(JSON.parse((await db.query('SELECT canonical_text FROM card_app.card_publications')).rows[0].canonical_text).length, 4);
  for (const file of UI2_MIGRATION_FILES) await db.exec(await readFile(new URL('../../cloudbase/migrations/' + file, import.meta.url), 'utf8'));
  assert.deepEqual(await snapshot(), before);
  assert.equal((await db.query('SELECT expire_at FROM card_app.merchants WHERE id=$1', [merchantId])).rows[0].expire_at.toISOString(), expiry);
  // Compatibility reads are pure too; no startup or reader is allowed to rewrite publications.
  await db.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query('SELECT card_app.ui2_content_home($1)', [merchantId]);
  assert.deepEqual(await snapshot(), before);
});

test('UI2 production readiness rejects missing migrations, low-role grants, unexpected functions and changed table names', async t => {
  for (const mutation of [
    "DELETE FROM card_meta.schema_migrations WHERE version='20261211100000'",
    "UPDATE card_meta.schema_migrations SET name='card_ui2_wrong' WHERE version='20261211100000'",
    'GRANT EXECUTE ON FUNCTION public.card_ui2_v1_read(jsonb,jsonb) TO anon',
    "CREATE FUNCTION card_app.ui2_unexpected() RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$BEGIN END$$",
    'ALTER TABLE card_app.ui2_content_previews RENAME TO ui2_renamed_previews',
    'ALTER FUNCTION public.card_ui2_v1_command(jsonb,jsonb,jsonb) RESET lock_timeout',
    'ALTER FUNCTION public.card_content_v1_profile_save(jsonb,jsonb,jsonb) RESET statement_timeout',
  ]) {
    const h = await createProductionHarness(t); await h.db.exec(mutation);
    await assert.rejects(h.createServices(), e => e.status === 400 || e.status === 503);
    assert.equal((await h.db.query('SELECT count(*)::int n FROM card_admin.admin_credentials')).rows[0].n, 0);
    await h.close();
  }
});
