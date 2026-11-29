import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

const modulePath = process.env.CARD_PGLITE_MODULE;
const postgres = modulePath
  ? await import(pathToFileURL(resolve(modulePath)))
  : await import('@electric-sql/pglite').catch((error) => {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || !error.message.includes("Cannot find package '@electric-sql/pglite'")) throw error;
  });
const migration = await readFile(new URL('../../src/server/cloud/001-card-stage.sql', import.meta.url), 'utf8');
const digest = value => createHash('sha256').update(value).digest('hex');
const merchantA = '10000000-0000-4000-8000-000000000001';
const merchantB = '10000000-0000-4000-8000-000000000002';
const templateA = '20000000-0000-4000-8000-000000000001';
const templateB = '20000000-0000-4000-8000-000000000002';
const binding = '30000000-0000-4000-8000-000000000001';

const questions = [
  { id: 'businessType', type: 'select', required: true, options: ['测试'] },
  { id: 'requirement', type: 'textarea', required: true },
  { id: 'contact', type: 'text', required: false },
  { id: 'materials', type: 'multiple', required: false, options: ['棉麻', '羊毛'] },
];

function runtime(db) {
  return {
    redeem: async (app, openId, invitation) => (
      await db.query('SELECT card_stage.redeem_invite($1,$2,$3) AS merchant_id', [app, openId, digest(invitation)])
    ).rows[0].merchant_id,
    publish: async (actor, merchant, template, name, contact, card) => (
      await db.query('SELECT * FROM card_stage.publish_or_sync($1,$2,$3,$4,$5,$6,$7,$8)', [
        'verified-app', actor, merchant, template, JSON.stringify({ name }), JSON.stringify(contact),
        JSON.stringify(questions), card ? digest(card) : null,
      ])
    ).rows[0],
    visit: (card, guest) => db.query('SELECT card_stage.create_visitor($1,$2)', [digest(card), digest(guest)]),
    lead: async (card, guest, revision, answers, key = 'staging-submission-a') => (
      await db.query('SELECT * FROM card_stage.submit_lead($1,$2,$3,$4,$5)', [
        digest(card), digest(guest), revision, key, JSON.stringify(answers),
      ])
    ).rows[0],
    contact: async (card, guest) => (
      await db.query('SELECT card_stage.read_granted_contact($1,$2) AS contact', [digest(card), digest(guest)])
    ).rows[0].contact,
  };
}

async function count(db, table) {
  assert.match(table, /^[a-z_]+$/);
  return (await db.query('SELECT count(*)::int AS count FROM card_stage.' + table)).rows[0].count;
}

test('PostgreSQL bootstrap isolates roles and tests critical staging transactions', {
  skip: postgres ? false : 'Install PGlite or set CARD_PGLITE_MODULE to run the PostgreSQL stage test.',
}, async t => {
  const db = new postgres.PGlite();
  t.after(async () => db.close());
  await db.exec(migration);
  await db.query('INSERT INTO card_stage.merchant (id,name) VALUES ($1,$2),($3,$4)', [merchantA, '测试使用者 A', merchantB, '测试使用者 B']);
  await db.query('INSERT INTO card_stage.template (merchant_id,id) VALUES ($1,$2),($3,$4)', [merchantA, templateA, merchantB, templateB]);
  await db.query('INSERT INTO card_stage.notification_binding (merchant_id,id,enabled) VALUES ($1,$2,true)', [merchantA, binding]);
  await db.query('INSERT INTO card_stage.invite (code_digest,merchant_id,expires_at) VALUES '
    + '($1,$2,clock_timestamp()+ interval \'1 day\'),($3,$2,clock_timestamp()+ interval \'1 day\'),'
    + '($4,$5,clock_timestamp()+ interval \'1 day\'),($6,$5,clock_timestamp()- interval \'1 day\')',
  [digest('synthetic-a'), merchantA, digest('synthetic-extra'), digest('synthetic-b'), merchantB, digest('synthetic-expired')]);

  await db.exec('CREATE ROLE anonymous_stage; CREATE ROLE card_stage_runtime;'
    + 'GRANT USAGE ON SCHEMA card_stage TO anonymous_stage, card_stage_runtime;'
    + 'GRANT SELECT ON card_stage.merchant TO anonymous_stage;'
    + 'GRANT EXECUTE ON FUNCTION card_stage.redeem_invite(text,text,text),'
    + ' card_stage.publish_or_sync(text,text,uuid,uuid,jsonb,jsonb,jsonb,text),'
    + ' card_stage.create_visitor(text,text),card_stage.submit_lead(text,text,uuid,text,jsonb),'
    + ' card_stage.read_granted_contact(text,text) TO card_stage_runtime;');
  const api = runtime(db);
  await db.exec('SET ROLE anonymous_stage');
  assert.equal(await count(db, 'merchant'), 0, 'RLS denies rows even when a table grant is present');
  await assert.rejects(api.redeem('verified-app','fake','synthetic-a'), { code: '42501' });
  await assert.rejects(api.contact('synthetic-card','synthetic-guest'), { code: '42501' });
  await db.exec('RESET ROLE; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA card_stage TO anonymous_stage; SET ROLE anonymous_stage');
  await assert.rejects(api.redeem('verified-app','fake','synthetic-a'), /card_stage_runtime_required/);
  await assert.rejects(api.publish('actor-a', merchantA, templateA, '未授权', {}, 'none'), /card_stage_runtime_required/);
  await assert.rejects(api.visit('synthetic-card-a', 'synthetic-guest'), /card_stage_runtime_required/);
  await assert.rejects(api.lead('synthetic-card-a', 'synthetic-guest', templateA, {}), /card_stage_runtime_required/);
  await assert.rejects(api.contact('synthetic-card','synthetic-guest'), /card_stage_runtime_required/);

  await db.exec('SET ROLE card_stage_runtime');
  await assert.rejects(count(db, 'merchant'), { code: '42501' });
  await assert.rejects(api.redeem('verified-app','expired-actor','synthetic-expired'), /invalid_invite/);
  assert.equal(await api.redeem('verified-app','actor-a','synthetic-a'), merchantA);
  await assert.rejects(api.redeem('verified-app','second-actor','synthetic-a'), /invalid_invite/);
  await assert.rejects(api.redeem('verified-app','actor-a','synthetic-extra'), /identity_already_bound/);
  assert.equal(await api.redeem('different-app','actor-a','synthetic-extra'), merchantA);
  assert.equal(await api.redeem('verified-app','actor-b','synthetic-b'), merchantB);
  await assert.rejects(api.publish('actor-b', merchantA, templateA, '禁止', {}, 'forbidden-card'), /merchant_forbidden/);
  await assert.rejects(api.publish('actor-a', merchantA, templateB, '禁止', {}, 'cross-template'), /template_not_found/);
  const oldContact = { phone: 'TEST-OLD' };
  const first = await api.publish('actor-a', merchantA, templateA, '版本一', oldContact, 'synthetic-card-a');
  const duplicate = await api.publish('actor-a', merchantA, templateA, '版本一', oldContact, 'synthetic-card-a');
  assert.deepEqual(duplicate, first);
  const other = await api.publish('actor-b', merchantB, templateB, '另一家', {}, 'synthetic-card-b');
  const updatedContact = { phone: 'TEST-NEW' };
  const second = await api.publish('actor-a', merchantA, templateA, '版本二', updatedContact, 'synthetic-card-new');
  assert.notEqual(first.revision_id, second.revision_id);
  await assert.rejects(api.publish('actor-b', merchantB, templateB, '冲突回滚', {}, 'synthetic-card-a'), /card_digest_conflict/);

  await api.visit('synthetic-card-a', 'guest-a');
  assert.equal(await api.contact('synthetic-card-a', 'guest-a'), null);
  assert.equal(await api.contact('synthetic-card-b', 'guest-a'), null);
  await assert.rejects(api.lead('synthetic-card-a', 'guest-a', first.revision_id, { businessType: '测试' }), /required_answer_missing/);
  await assert.rejects(api.lead('synthetic-card-a', 'guest-a', first.revision_id,
    { businessType: '未允许', requirement: '合成需求' }), /invalid_answers/);
  await assert.rejects(api.lead('synthetic-card-a', 'guest-a', first.revision_id,
    { businessType: '测试', requirement: '合成需求', materials: ['棉麻', '棉麻'] }), /invalid_answers/);

  await db.exec('RESET ROLE');
  assert.equal(await count(db, 'publication'), 3, 'collision rolls back the new publication as well');
  await db.exec('ALTER TABLE card_stage.notification_outbox ADD CONSTRAINT synthetic_outbox_failure CHECK (false) NOT VALID');
  await db.exec('SET ROLE card_stage_runtime');
  const answers = { businessType: '测试', requirement: ' 合成需求 ', contact: '', materials: ['羊毛', '棉麻'] };
  await assert.rejects(api.lead('synthetic-card-a', 'guest-a', first.revision_id, answers), { code: '23514' });
  assert.equal(await api.contact('synthetic-card-a', 'guest-a'), null);
  await db.exec('RESET ROLE');
  assert.equal(await count(db, 'lead'), 0);
  assert.equal(await count(db, 'contact_grant'), 0);
  await db.exec('ALTER TABLE card_stage.notification_outbox DROP CONSTRAINT synthetic_outbox_failure; SET ROLE card_stage_runtime');

  const lead = await api.lead('synthetic-card-a', 'guest-a', first.revision_id, answers);
  assert.deepEqual(await api.lead('synthetic-card-a', 'guest-a', first.revision_id, answers), lead);
  assert.deepEqual(await api.lead('synthetic-card-a', 'guest-a', first.revision_id,
    { ...answers, materials: ['棉麻', '羊毛'] }), lead);
  await assert.rejects(api.lead('synthetic-card-a', 'guest-a', first.revision_id, { ...answers, requirement: '更新' }), /submission_key_reused/);
  assert.deepEqual(await api.contact('synthetic-card-a', 'guest-a'), oldContact, 'ordinary publish leaves old release and grant intact');
  assert.equal(await api.contact('synthetic-card-a', 'independent-guest'), null);

  await db.exec('RESET ROLE');
  assert.equal(await count(db, 'notification_outbox'), 1);
  await assert.rejects(db.query('UPDATE card_stage.shared_card SET revision_id = $1 WHERE id = $2',
    [other.revision_id, first.card_id]), { code: '23503' });
  await db.exec('ALTER TABLE card_stage.shared_card ADD CONSTRAINT synthetic_sync_failure CHECK (false) NOT VALID');
  await db.exec('SET ROLE card_stage_runtime');
  await assert.rejects(api.publish('actor-a', merchantA, templateA, '故障同步', updatedContact, null), { code: '23514' });
  assert.deepEqual(await api.contact('synthetic-card-a', 'guest-a'), oldContact);
  await db.exec('RESET ROLE');
  assert.equal(await count(db, 'publication'), 3, 'failed synchronization leaves no orphan release');
  await db.exec('ALTER TABLE card_stage.shared_card DROP CONSTRAINT synthetic_sync_failure');
  await db.exec('SET ROLE card_stage_runtime');
  const result = await api.publish('actor-a', merchantA, templateA, '版本二', updatedContact, null);
  assert.equal(result.updated, 1);
  assert.equal(result.revision_id, second.revision_id);
  assert.equal(await api.contact('synthetic-card-a', 'guest-a'), null, 'active revision changes require a matching grant');
  await assert.rejects(api.lead('synthetic-card-a', 'guest-a', first.revision_id, answers), /card_revision_changed/);
  await api.lead('synthetic-card-a', 'guest-a', second.revision_id, answers);
  assert.deepEqual(await api.contact('synthetic-card-a', 'guest-a'), updatedContact);
  await db.exec('RESET ROLE');
  assert.equal(await count(db, 'notification_outbox'), 2);
  assert.equal((await db.query('SELECT revision_id FROM card_stage.shared_card WHERE id = $1', [other.card_id])).rows[0].revision_id, other.revision_id);
  await db.exec("UPDATE card_stage.contact_grant SET expires_at = clock_timestamp() - interval '1 day'");
  await db.exec('SET ROLE card_stage_runtime');
  assert.equal(await api.contact('synthetic-card-a', 'guest-a'), null);
});
