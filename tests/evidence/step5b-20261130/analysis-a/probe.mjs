import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLocalMerchantStore } from '../../../../src/server/local-merchant-store.mjs';
import { resolveUiConfig } from '../../../../src/server/local-ui-config.mjs';
import { mountPage } from '../../../miniprogram/scene-harness.mjs';

const directory = await mkdtemp(join(fileURLToPath(new URL('.', import.meta.url)), 'isolated-'));
const filename = join(directory, 'analysis.sqlite');
const store = openLocalMerchantStore(filename);
const db = new DatabaseSync(filename);
const canonical = value => value === null || typeof value !== 'object' ? JSON.stringify(value)
  : Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
    : '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
const result = { scope: 'New isolated SQLite only; no HTTP listener, existing service, GUI, WeChat or notification delivery.', checks: {} };
try {
  const account = store.createMerchant('合成分析 A');
  const template = store.saveTemplate(account.id, null, { name: '合成模板' });
  const published = store.publishCard(account.id, template.id);
  const before = store.readPublishedCard(published.card, null);
  const stored = db.prepare('SELECT * FROM card_publications WHERE id = ?').get(published.revision);
  assert.equal(JSON.parse(stored.snapshot).uiConfig, undefined);
  store.updateMerchantConfig(account.id, { sceneType: 'personal' });
  const after = store.readPublishedCard(published.card, null);
  const republished = store.publishCard(account.id, template.id);
  assert.equal(before.uiConfig.contact.questionnaireMode, 'required');
  assert.equal(after.uiConfig.contact.questionnaireMode, 'off');
  assert.equal(republished.revision, published.revision);
  assert.equal(republished.card, published.card);
  result.checks.liveConfigMissingSnapshot = { reproduced: true, before: 'required', after: 'off', sameRevision: true, sameCard: true };

  const legacy = JSON.parse(stored.snapshot);
  const reordered = Object.fromEntries(Object.entries(legacy).reverse());
  const duplicate = randomUUID();
  db.prepare('INSERT INTO card_publications (id, template_id, fingerprint, snapshot) VALUES (?, ?, ?, ?)')
    .run(duplicate, template.id, 'legacy-key-order-alias-' + duplicate, JSON.stringify(reordered));
  db.prepare('INSERT INTO card_contact_revisions SELECT ?, profile, questions, card_name FROM card_contact_revisions WHERE revision_id = ?')
    .run(duplicate, published.revision);
  const cfg = { sceneType: 'personal', uiConfig: resolveUiConfig('personal') };
  const frozen1 = { ...legacy, ...cfg }, frozen2 = { ...reordered, ...cfg };
  const contact = db.prepare('SELECT * FROM card_contact_revisions WHERE revision_id = ?').get(published.revision);
  const semantic1 = hash([frozen1, JSON.parse(contact.profile), JSON.parse(contact.questions), contact.card_name]);
  const semantic2 = hash([frozen2, JSON.parse(contact.profile), JSON.parse(contact.questions), contact.card_name]);
  assert.equal(semantic1, semantic2);
  db.exec('BEGIN IMMEDIATE');
  let collision;
  try {
    db.prepare('UPDATE card_publications SET fingerprint = ? WHERE id = ?').run(semantic1, published.revision);
    db.prepare('UPDATE card_publications SET fingerprint = ? WHERE id = ?').run(semantic2, duplicate);
  } catch (error) { collision = error.message; }
  db.exec('ROLLBACK');
  assert.match(collision, /UNIQUE constraint failed/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM card_publications WHERE template_id = ?').get(template.id).n, 2);
  result.checks.naiveCanonicalRehashCollision = { reproduced: true, sameSemanticHash: true, error: collision, bothLegacyIdsRetainedAfterRollback: true };

  const originalRows = db.prepare('SELECT * FROM card_publications ORDER BY id').all();
  const simulateConfigBackfill = () => {
    let updated = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of db.prepare('SELECT id, snapshot FROM card_publications ORDER BY id').all()) {
        const snapshot = JSON.parse(row.snapshot);
        if (snapshot.uiConfig && snapshot.sceneType) continue;
        const current = store.getMerchant(account.id);
        db.prepare('UPDATE card_publications SET snapshot = ? WHERE id = ?')
          .run(JSON.stringify({ ...snapshot, sceneType: current.sceneType, uiConfig: current.uiConfig }), row.id);
        updated += 1;
      }
      db.exec('COMMIT');
      return updated;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const laterId = originalRows.at(-1).id;
  db.exec(`CREATE TRIGGER simulate_migration_error BEFORE UPDATE OF snapshot ON card_publications WHEN NEW.id = '${laterId}' BEGIN SELECT RAISE(ABORT, 'synthetic migration rollback'); END;`);
  assert.throws(simulateConfigBackfill, /synthetic migration rollback/);
  assert.deepEqual(db.prepare('SELECT * FROM card_publications ORDER BY id').all(), originalRows);
  db.exec('DROP TRIGGER simulate_migration_error');
  assert.equal(simulateConfigBackfill(), 2);
  const migratedRows = db.prepare('SELECT * FROM card_publications ORDER BY id').all();
  assert.equal(simulateConfigBackfill(), 0);
  store.updateMerchantConfig(account.id, { sceneType: 'merchant' });
  assert.equal(simulateConfigBackfill(), 0);
  assert.deepEqual(db.prepare('SELECT * FROM card_publications ORDER BY id').all(), migratedRows);
  for (const [index, row] of migratedRows.entries()) {
    const { uiConfig, sceneType, ...body } = JSON.parse(row.snapshot);
    assert.equal(sceneType, 'personal');
    assert.deepEqual(uiConfig, resolveUiConfig('personal'));
    assert.equal(row.fingerprint, originalRows[index].fingerprint);
    assert.deepEqual(body, JSON.parse(originalRows[index].snapshot));
  }
  const equivalent = migratedRows.filter(row => hash([JSON.parse(row.snapshot), JSON.parse(contact.profile), JSON.parse(contact.questions), contact.card_name]) === semantic1);
  assert.equal(equivalent.length, 2);
  assert.equal(db.prepare('SELECT revision_id FROM shared_cards WHERE card = ?').get(published.card).revision_id, published.revision);
  result.checks.proposedBackfillModel = { modelOnly: true, firstRunWrites: 2, repeatedRunWrites: 0,
    sameRowsAfterAccountChanges: true, legacyFingerprintsAndIdsPreserved: true, bodyUnchanged: true,
    newPublications: 0, equivalentLegacyCandidatesFound: 2, faultInjectionRollback: true };

  globalThis.wx = {};
  const page = mountPage('pages/card/index.js');
  page.live = true;
  page.cardToken = published.card;
  page.setData({ mode: 'guest', uiConfig: resolveUiConfig('personal'), card: { revision: published.revision } });
  page.resetContactView();
  const questions = store.getQuestionnaire(account.id).questions;
  page.applyContactResult({ revision: 'different-published-revision', questions, contact: { locked: true, maskedPhone: '' } });
  assert.equal(page.questionnaireMode(), 'off');
  assert.equal(page.data.questions.length, 0);
  assert.equal(page.data.contact.locked, true);
  result.checks.staleForegroundOffMode = { reproduced: true, staleMode: 'off', serverContactLocked: true, visibleQuestions: 0 };

  page.setData({ mode: 'guest', uiConfig: resolveUiConfig('merchant'), answers: { businessType: '了解资料', requirement: '未提交草稿' }, questionnaireOpen: true, selectedTab: 'contact' });
  page.applyProjection({ revision: 'new-revision', company: before.company, products: [], assets: [], uiConfig: resolveUiConfig('merchant') });
  page.applyContactResult({ revision: 'new-revision', questions, contact: { locked: true, maskedPhone: '' } });
  assert.equal(page.data.answers.requirement, '未提交草稿');
  assert.equal(page.data.questionnaireOpen, true);
  result.checks.existingDraftPreservationBuildingBlock = { reproduced: true, compatibleAnswerRetained: true, questionnaireStillOpen: true };
  result.completed = true;
} finally {
  db.close();
  store.close();
  await writeFile(new URL('probe-results.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
}
process.stdout.write(JSON.stringify(result, null, 2) + '\n');
