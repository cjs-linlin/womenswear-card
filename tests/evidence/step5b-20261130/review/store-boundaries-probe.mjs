import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLocalMerchantStore } from '../../../../src/server/local-merchant-store.mjs';
import { resolveUiConfig } from '../../../../src/server/local-ui-config.mjs';

const directory = await mkdtemp(join(tmpdir(), 'step5b-independent-store-'));
const filename = join(directory, 'review-only.sqlite');
let store = openLocalMerchantStore(filename);
const db = new DatabaseSync(filename);
const checks = [];
const record = (name, body) => { body(); checks.push({ name, passed: true }); };
const reopen = () => { store?.close(); store = null; store = openLocalMerchantStore(filename); };
try {
  const merchant = store.createMerchant('隔离合成资料');
  store.saveProfile(merchant.id, { name: '合成历史正文', description: '保留正文', intro: { enabled: true, mediaIds: [] } });
  store.saveContact(merchant.id, { name: '合成历史联系人', phone: '00000000000', address: '合成地址' });
  const template = store.saveTemplate(merchant.id, null, { name: '合成模板',
    sections: { intro: { selected: true }, services: { itemIds: ['temporarily-missing'], limit: 3 } },
    categories: [{ categoryId: 'missing-category', productIds: ['missing-product'], limit: 4 }] });
  const original = store.publishCard(merchant.id, template.id);
  const publishedRow = db.prepare('SELECT * FROM card_publications WHERE id = ?').get(original.revision);
  const originalSnapshot = JSON.parse(publishedRow.snapshot);
  const legacy = { ...originalSnapshot, uiConfig: { tabs: { company: '可靠旧标题' },
    contact: { adminSecret: 'must-not-be-public' }, adminPolicy: { webhook: 'must-not-be-public' } } };
  delete legacy.sceneType;
  db.prepare('UPDATE card_publications SET fingerprint = ?, snapshot = ? WHERE id = ?')
    .run('legacy-review-key', JSON.stringify(legacy), original.revision);
  store.updateMerchantConfig(merchant.id, { sceneType: 'personal', uiConfig: { tabs: { contact: '迁移时联系' } } });
  store.setMerchantEnabled(merchant.id, false);
  store.updateMerchantConfig(merchant.id, { expireAt: '2000-01-01T00:00:00Z' });
  const privateBefore = db.prepare('SELECT * FROM card_contact_revisions ORDER BY revision_id').all();
  reopen();
  record('Migration of disabled/expired legacy cards retains history and allows only public schema fields', () => {
    const projection = store.readPublishedCard(original.card, null);
    assert.equal(projection.revision, original.revision);
    assert.equal(projection.sceneType, 'personal');
    assert.deepEqual(projection.uiConfig, resolveUiConfig('personal', { tabs: { company: '可靠旧标题', contact: '迁移时联系' } }));
    assert.deepEqual(projection.company, originalSnapshot.company);
    assert.deepEqual(db.prepare('SELECT * FROM card_contact_revisions ORDER BY revision_id').all(), privateBefore);
    assert.equal(JSON.stringify(projection).includes('must-not-be-public'), false);
  });
  db.exec("CREATE TRIGGER no_repeated_publication_update BEFORE UPDATE ON card_publications BEGIN SELECT RAISE(ABORT, 'unexpected repeat migration'); END");
  reopen();
  record('Repeated startup plus repeated public GET perform zero publication updates or new revisions', () => {
    for (let i = 0; i < 5; i++) store.readPublishedCard(original.card, null);
    assert.equal(db.prepare('SELECT count(*) AS n FROM card_publications').get().n, 1);
    assert.equal(db.prepare('SELECT fingerprint FROM card_publications').get().fingerprint, 'legacy-review-key');
  });
  db.exec('DROP TRIGGER no_repeated_publication_update');
  record('Disabled owner operations remain blocked while legacy public reads stay available', () => {
    assert.throws(() => store.refreshTemplate(merchant.id, template.id), { code: 'merchant_disabled' });
  });
  store.setMerchantEnabled(merchant.id, true);
  store.updateMerchantConfig(merchant.id, { expireAt: null });
  record('Refresh preserves unavailable selection IDs and caps, without touching publication or card rows', () => {
    const before = db.prepare('SELECT selection FROM card_templates WHERE id = ?').get(template.id).selection;
    const publications = db.prepare('SELECT * FROM card_publications ORDER BY id').all();
    const cards = db.prepare('SELECT * FROM shared_cards ORDER BY card').all();
    store.refreshTemplate(merchant.id, template.id);
    assert.equal(db.prepare('SELECT selection FROM card_templates WHERE id = ?').get(template.id).selection, before);
    assert.deepEqual(db.prepare('SELECT * FROM card_publications ORDER BY id').all(), publications);
    assert.deepEqual(db.prepare('SELECT * FROM shared_cards ORDER BY card').all(), cards);
  });
  record('Canonical legacy match prefers the earliest active link and preserves all legacy keys/IDs', () => {
    // Match the current generated scene/config by removing only the reliable custom tab.
    const canonical = JSON.parse(db.prepare('SELECT snapshot FROM card_publications WHERE id = ?').get(original.revision).snapshot);
    canonical.uiConfig = store.getMerchant(merchant.id).uiConfig;
    db.prepare('UPDATE card_publications SET snapshot = ? WHERE id = ?').run(JSON.stringify(canonical), original.revision);
    const details = db.prepare('SELECT * FROM card_contact_revisions WHERE revision_id = ?').get(original.revision);
    const secondRevision = randomUUID();
    const reordered = Object.fromEntries(Object.entries(canonical).reverse());
    db.prepare('INSERT INTO card_publications(id, template_id, fingerprint, snapshot) VALUES (?, ?, ?, ?)')
      .run(secondRevision, template.id, 'legacy-other-key', JSON.stringify(reordered));
    db.prepare('INSERT INTO card_contact_revisions(revision_id, profile, questions, card_name) VALUES (?, ?, ?, ?)')
      .run(secondRevision, details.profile, details.questions, details.card_name);
    const card = randomBytes(32).toString('base64url');
    const oldTime = db.prepare('SELECT created_at FROM shared_cards WHERE card = ?').get(original.card).created_at;
    db.prepare('INSERT INTO shared_cards(card, template_id, revision_id, created_at) VALUES (?, ?, ?, ?)')
      .run(card, template.id, secondRevision, oldTime - 1);
    const result = store.publishCard(merchant.id, template.id);
    assert.equal(result.revision, secondRevision);
    assert.equal(result.card, card);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM card_publications').get().n, 2);
    assert.equal(db.prepare('SELECT fingerprint FROM card_publications WHERE id = ?').get(original.revision).fingerprint, 'legacy-review-key');
  });
  record('An existing v2 key with a different payload fails explicitly and does not create a replacement link', () => {
    store.updateMerchantConfig(merchant.id, { uiConfig: { tabs: { company: '新版本' } } });
    const fresh = store.publishCard(merchant.id, template.id);
    const row = db.prepare('SELECT * FROM card_publications WHERE id = ?').get(fresh.revision);
    assert.match(row.fingerprint, /^v2:[a-f0-9]{64}$/);
    const corrupt = JSON.parse(row.snapshot); corrupt.company.description = 'synthetic-conflicting-payload';
    db.prepare('UPDATE card_publications SET snapshot = ? WHERE id = ?').run(JSON.stringify(corrupt), fresh.revision);
    const before = db.prepare('SELECT COUNT(*) AS n FROM shared_cards').get().n;
    assert.throws(() => store.publishCard(merchant.id, template.id), { code: 'card_revision_conflict', status: 500 });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM shared_cards').get().n, before);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  });
  await writeFile(new URL('./store-boundaries-results.json', import.meta.url), JSON.stringify({ checks }, null, 2) + '\n');
  console.log(JSON.stringify({ checks }, null, 2));
} finally {
  db.close(); store?.close();
  for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(filename + suffix, { force: true });
  await rmdir(directory);
}
