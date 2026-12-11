import assert from 'node:assert/strict';
import { createHash, randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { resolveUiConfig } from '../../src/server/local-ui-config.mjs';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=';
const ANSWERS = { businessType: '了解资料', requirement: '隔离回归留言', contact: '合成联络' };
const oldFingerprint = (snapshot, contact, questions, name) => createHash('sha256')
  .update(JSON.stringify([snapshot, contact, questions, name])).digest('hex');

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'card-snapshots-'));
  const filename = join(directory, 'isolated.sqlite');
  let store = openLocalMerchantStore(filename);
  const inspector = new DatabaseSync(filename);
  t.after(async () => {
    inspector.close(); store?.close();
    for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  return { get store() { return store; }, inspector,
    reopen() { store?.close(); store = null; store = openLocalMerchantStore(filename); },
  };
}

function seed(store, options = {}) {
  const merchant = store.createMerchant('隔离合成名片', options);
  const media = store.uploadMedia(merchant.id, { kind: 'image', data: PNG });
  const qr = store.uploadMedia(merchant.id, { kind: 'image', data: PNG });
  const company = store.saveProfile(merchant.id, { name: merchant.name, description: '发布版正文',
    intro: { enabled: true, mediaIds: [media.id] },
    services: { enabled: true, title: '显式模块标题', items: [{ id: 'service', title: '自选内容', mediaIds: [] }] },
  });
  const contact = { name: '发布版联系人', phone: '13800000000', address: '发布版地址', qrMediaId: qr.id };
  store.saveContact(merchant.id, contact);
  const product = store.saveProduct(merchant.id, null, { name: '合成作品', sku: 'KEEP-01', mediaIds: [media.id] });
  const template = store.saveTemplate(merchant.id, null, { name: '合成模板',
    sections: { intro: { selected: true }, services: { itemIds: ['service'] } },
    categories: [{ categoryId: '', productIds: [product.id] }],
  });
  const published = store.publishCard(merchant.id, template.id);
  return { merchant, company, contact, qr, product, template, published };
}

test('A–E: account scene, tab, module, SKU and questionnaire edits leave the published configuration and rules immutable', async t => {
  for (const [label, patch] of [
    ['scene', { sceneType: 'personal', uiConfig: null }],
    ['tabs', { uiConfig: { tabs: { company: '新的导航' } } }],
    ['modules', { uiConfig: { introModules: { intro: '新的简介标题', services: '新默认业务' } } }],
    ['code', { uiConfig: { showcase: { showCode: false, codeLabel: '项目号' } } }],
    ['mode', { uiConfig: { contact: { questionnaireMode: 'off' } } }],
  ]) await t.test(label, async child => {
    const f = await fixture(child), { merchant, template, published } = seed(f.store);
    const before = f.store.readPublishedCard(published.card, null);
    assert.equal(before.sceneType, 'merchant');
    assert.deepEqual(before.uiConfig, resolveUiConfig('merchant'));
    f.store.updateMerchantConfig(merchant.id, patch);
    const profile = f.store.getProfile(merchant.id);
    assert.deepEqual(profile.uiConfig, f.store.getMerchant(merchant.id).uiConfig);
    assert.deepEqual(f.store.readPublishedCard(published.card, null), before);
    assert.equal(f.store.getCardContact(published.card).contact.locked, true);
    assert.equal(f.store.readPublishedCard(published.card, null).uiConfig.contact.questionnaireMode, 'required');
    assert.equal(before.company.services.title, '显式模块标题');
    assert.equal(f.store.previewCard(merchant.id, f.store.getTemplate(merchant.id, template.id)).uiConfig.tabs.company, profile.uiConfig.tabs.company);
  });
});

test('F–J: config-only publications, unchanged reuse, template refresh and scoped sent-card sync retain their distinct link semantics', async t => {
  const f = await fixture(t), a = seed(f.store), foreign = seed(f.store, { sceneType: 'personal' });
  const original = f.store.readPublishedCard(a.published.card, null);
  const template2 = f.store.saveTemplate(a.merchant.id, null, { name: '另一模板', sections: { intro: { selected: true } } });
  const card2 = f.store.publishCard(a.merchant.id, template2.id);
  const secondBefore = f.store.readPublishedCard(card2.card, null);
  const foreignBefore = f.store.readPublishedCard(foreign.published.card, null);
  assert.deepEqual(f.store.publishCard(a.merchant.id, a.template.id), a.published);
  f.store.updateMerchantConfig(a.merchant.id, { uiConfig: { tabs: { company: '自定义导航' }, showcase: { showCode: false } } });
  const selectionBefore = f.inspector.prepare('SELECT selection FROM card_templates WHERE id = ?').get(a.template.id).selection;
  f.store.refreshTemplate(a.merchant.id, a.template.id);
  assert.equal(f.inspector.prepare('SELECT selection FROM card_templates WHERE id = ?').get(a.template.id).selection, selectionBefore);
  assert.deepEqual(f.store.readPublishedCard(a.published.card, null), original);
  const next = f.store.publishCard(a.merchant.id, a.template.id);
  assert.notEqual(next.revision, a.published.revision);
  assert.notEqual(next.card, a.published.card);
  assert.deepEqual(f.store.readPublishedCard(a.published.card, null), original);
  assert.deepEqual(f.store.publishCard(a.merchant.id, a.template.id), next);
  // Semantically identical raw JSON with a different key order must reuse the link/revision.
  f.store.updateMerchantConfig(a.merchant.id, { uiConfig: { showcase: { showCode: false }, tabs: { company: '自定义导航' } } });
  assert.deepEqual(f.store.publishCard(a.merchant.id, a.template.id), next);
  const synced = f.store.syncCards(a.merchant.id, a.template.id);
  assert.equal(synced.updated, 1);
  assert.equal(synced.revision, next.revision);
  const changed = f.store.readPublishedCard(a.published.card, null);
  assert.equal(changed.revision, next.revision);
  assert.equal(changed.uiConfig.tabs.company, '自定义导航');
  assert.equal(changed.uiConfig.showcase.showCode, false);
  assert.equal(changed.products[0].sku, 'KEEP-01');
  assert.equal(changed.company.services.title, '显式模块标题');
  assert.deepEqual(changed.company, original.company);
  assert.deepEqual(f.store.syncCards(a.merchant.id, a.template.id), { updated: 0, revision: next.revision });
  assert.deepEqual(f.store.readPublishedCard(card2.card, null), secondBefore);
  assert.deepEqual(f.store.readPublishedCard(foreign.published.card, null), foreignBefore);
  // Restoring defaults alone still leaves old links frozen; a subsequent sync is a real update.
  f.store.updateMerchantConfig(a.merchant.id, { uiConfig: null });
  assert.equal(f.store.readPublishedCard(a.published.card, null).uiConfig.showcase.showCode, false);
  assert.equal(f.store.syncCards(a.merchant.id, a.template.id).updated, 2);
  assert.equal(f.store.readPublishedCard(a.published.card, null).uiConfig.showcase.showCode, true);
  assert.equal(f.store.readPublishedCard(a.published.card, null).company.services.title, '显式模块标题');
});

test('K: startup leaves legacy snapshot bytes, private revisions, hashes and share tokens unchanged; missing config is projected only when read', async t => {
  const f = await fixture(t), a = seed(f.store);
  const original = f.store.readPublishedCard(a.published.card, null);
  const row = f.inspector.prepare('SELECT * FROM card_publications WHERE id = ?').get(a.published.revision);
  const legacy = JSON.parse(row.snapshot);
  delete legacy.uiConfig; delete legacy.sceneType;
  const details = f.inspector.prepare('SELECT * FROM card_contact_revisions WHERE revision_id = ?').get(row.id);
  f.inspector.prepare('UPDATE card_publications SET snapshot = ?, fingerprint = ? WHERE id = ?')
    .run(JSON.stringify(legacy), oldFingerprint(legacy, JSON.parse(details.profile), JSON.parse(details.questions), details.card_name), row.id);
  const preserved = f.inspector.prepare('SELECT * FROM card_publications WHERE id = ?').get(row.id);
  const shares = f.inspector.prepare('SELECT * FROM shared_cards ORDER BY card').all();
  f.store.updateMerchantConfig(a.merchant.id, { sceneType: 'personal', uiConfig: { tabs: { company: '当前账号标题' } } });
  f.reopen(); f.reopen();
  const projected = f.store.readPublishedCard(a.published.card, null);
  assert.equal(projected.revision, row.id);
  assert.equal(projected.sceneType, 'merchant', 'absent historical scene uses the frozen legacy default, not the current account');
  assert.deepEqual(projected.uiConfig, resolveUiConfig('merchant'));
  assert.deepEqual(projected.company, original.company);
  assert.deepEqual(projected.products, original.products);
  assert.deepEqual(f.inspector.prepare('SELECT * FROM card_publications WHERE id = ?').get(row.id), preserved);
  assert.deepEqual(f.inspector.prepare('SELECT * FROM card_contact_revisions WHERE revision_id = ?').get(row.id), details);
  assert.deepEqual(f.inspector.prepare('SELECT * FROM shared_cards ORDER BY card').all(), shares);
  assert.equal(f.inspector.prepare('SELECT COUNT(*) AS n FROM card_publications').get().n, 1);
  const next = f.store.publishCard(a.merchant.id, a.template.id);
  assert.notEqual(next.revision, row.id, 'an explicit publication may create a version containing the current config');
  assert.notEqual(next.card, a.published.card);
  assert.deepEqual(f.store.readPublishedCard(a.published.card, null), projected, 'publishing does not synchronize an old share');
  assert.deepEqual(f.store.publishCard(a.merchant.id, a.template.id), next);
  f.store.updateMerchantConfig(a.merchant.id, { sceneType: 'merchant', uiConfig: null });
  f.reopen();
  for (let i = 0; i < 4; i++) assert.deepEqual(f.store.readPublishedCard(a.published.card, null), projected);
  assert.deepEqual(f.inspector.prepare('SELECT * FROM card_publications WHERE id = ?').get(row.id), preserved);
  assert.deepEqual(f.inspector.prepare('SELECT * FROM card_contact_revisions WHERE revision_id = ?').get(row.id), details);
  assert.deepEqual(f.inspector.prepare('SELECT * FROM shared_cards WHERE card = ?').get(a.published.card), shares[0]);
  assert.equal(f.inspector.prepare('SELECT COUNT(*) AS n FROM card_publications').get().n, 2);
});

test('K/G: equivalent legacy JSON key orders remain byte-identical on restart and explicit publication creates an independent reusable revision', async t => {
  const f = await fixture(t), a = seed(f.store);
  const row = f.inspector.prepare('SELECT * FROM card_publications WHERE id = ?').get(a.published.revision);
  const body = JSON.parse(row.snapshot); delete body.uiConfig; delete body.sceneType;
  const details = f.inspector.prepare('SELECT * FROM card_contact_revisions WHERE revision_id = ?').get(row.id);
  const args = [JSON.parse(details.profile), JSON.parse(details.questions), details.card_name];
  f.inspector.prepare('UPDATE card_publications SET snapshot = ?, fingerprint = ? WHERE id = ?')
    .run(JSON.stringify(body), oldFingerprint(body, ...args), row.id);
  const reordered = Object.fromEntries(Object.entries(body).reverse());
  const otherRevision = randomUUID(), otherCard = randomBytes(32).toString('base64url');
  f.inspector.prepare('INSERT INTO card_publications (id, template_id, snapshot, fingerprint) VALUES (?, ?, ?, ?)')
    .run(otherRevision, a.template.id, JSON.stringify(reordered), oldFingerprint(reordered, ...args));
  f.inspector.prepare('INSERT INTO card_contact_revisions (revision_id, profile, questions, card_name) VALUES (?, ?, ?, ?)')
    .run(otherRevision, details.profile, details.questions, details.card_name);
  const time = f.inspector.prepare('SELECT created_at FROM shared_cards WHERE card = ?').get(a.published.card).created_at;
  f.inspector.prepare('INSERT INTO shared_cards (card, template_id, revision_id, created_at) VALUES (?, ?, ?, ?)')
    .run(otherCard, a.template.id, otherRevision, time + 1);
  const before = f.inspector.prepare('SELECT * FROM card_publications ORDER BY id').all();
  const privateBefore = f.inspector.prepare('SELECT * FROM card_contact_revisions ORDER BY revision_id').all();
  const sharesBefore = f.inspector.prepare('SELECT * FROM shared_cards ORDER BY card').all();
  f.reopen(); f.reopen();
  const first = f.store.readPublishedCard(a.published.card, null), second = f.store.readPublishedCard(otherCard, null);
  assert.equal(first.revision, row.id); assert.equal(second.revision, otherRevision);
  assert.deepEqual(first.company, second.company); assert.deepEqual(first.uiConfig, resolveUiConfig('merchant'));
  assert.deepEqual(f.inspector.prepare('SELECT * FROM card_publications ORDER BY id').all(), before);
  assert.deepEqual(f.inspector.prepare('SELECT * FROM card_contact_revisions ORDER BY revision_id').all(), privateBefore);
  assert.deepEqual(f.inspector.prepare('SELECT * FROM shared_cards ORDER BY card').all(), sharesBefore);
  const next = f.store.publishCard(a.merchant.id, a.template.id);
  assert.ok(![row.id, otherRevision].includes(next.revision));
  assert.deepEqual(f.store.publishCard(a.merchant.id, a.template.id), next);
  assert.equal(f.inspector.prepare('SELECT COUNT(*) AS n FROM card_publications').get().n, 3);
  assert.equal(f.inspector.prepare('SELECT COUNT(*) AS n FROM shared_cards').get().n, 3);
  for (const historical of before) assert.deepEqual(f.inspector.prepare('SELECT * FROM card_publications WHERE id = ?').get(historical.id), historical);
  for (const share of sharesBefore) assert.deepEqual(f.inspector.prepare('SELECT * FROM shared_cards WHERE card = ?').get(share.card), share);
});

test('K: partial historical config is projected without UPDATE, so an aborting snapshot trigger cannot prevent startup', async t => {
  const f = await fixture(t), a = seed(f.store, { sceneType: 'personal' });
  const other = f.store.saveTemplate(a.merchant.id, null, { name: '第二模板' });
  f.store.publishCard(a.merchant.id, other.id);
  const rows = f.inspector.prepare('SELECT * FROM card_publications ORDER BY id').all();
  for (const row of rows) {
    const snapshot = JSON.parse(row.snapshot);
    snapshot.uiConfig = { tabs: { company: '可追溯旧标题' } };
    f.inspector.prepare('UPDATE card_publications SET snapshot = ? WHERE id = ?').run(JSON.stringify(snapshot), row.id);
  }
  f.store.updateMerchantConfig(a.merchant.id, { uiConfig: { tabs: { company: '不覆盖旧标题', contact: '当前账号联系' } } });
  const before = f.inspector.prepare('SELECT * FROM card_publications ORDER BY id').all();
  const privateBefore = f.inspector.prepare('SELECT * FROM card_contact_revisions ORDER BY revision_id').all();
  const sharesBefore = f.inspector.prepare('SELECT * FROM shared_cards ORDER BY card').all();
  f.inspector.exec(`CREATE TRIGGER isolated_config_failure BEFORE UPDATE ON card_publications
    BEGIN SELECT RAISE(ABORT, 'startup must not UPDATE historical publications'); END`);
  assert.doesNotThrow(() => f.reopen());
  const result = f.store.readPublishedCard(a.published.card, null);
  assert.equal(result.sceneType, 'personal');
  assert.equal(result.uiConfig.tabs.company, '可追溯旧标题');
  assert.equal(result.uiConfig.tabs.contact, '联系', 'missing fields use the frozen preset, not the current account override');
  assert.equal(result.uiConfig.contact.questionnaireMode, 'off');
  assert.deepEqual(result.company, JSON.parse(before.find(row => row.id === a.published.revision).snapshot).company);
  f.reopen();
  assert.deepEqual(f.inspector.prepare('SELECT * FROM card_publications ORDER BY id').all(), before);
  assert.deepEqual(f.inspector.prepare('SELECT * FROM card_contact_revisions ORDER BY revision_id').all(), privateBefore);
  assert.deepEqual(f.inspector.prepare('SELECT * FROM shared_cards ORDER BY card').all(), sharesBefore);
  assert.deepEqual(f.inspector.prepare('PRAGMA foreign_key_check').all(), []);
});

test('K: malformed legacy revisions remain unmodified and fail closed when read while healthy shares and startup stay available', async t => {
  for (const [label, snapshotValue, privateValue] of [
    ['invalid JSON', '{', undefined], ['array', '[]', undefined], ['missing company', '{}', undefined],
    ['JSON string', '"invalid-snapshot"', undefined], ['invalid private profile', undefined, '[]'],
  ]) await t.test(label, async child => {
    const f = await fixture(child), a = seed(f.store), b = seed(f.store);
    for (const card of [a.published, b.published]) {
      const row = f.inspector.prepare('SELECT snapshot FROM card_publications WHERE id = ?').get(card.revision);
      const value = JSON.parse(row.snapshot); delete value.uiConfig; delete value.sceneType;
      f.inspector.prepare('UPDATE card_publications SET snapshot = ? WHERE id = ?').run(JSON.stringify(value), card.revision);
    }
    if (snapshotValue !== undefined) f.inspector.prepare('UPDATE card_publications SET snapshot = ? WHERE id = ?').run(snapshotValue, b.published.revision);
    if (privateValue !== undefined) f.inspector.prepare('UPDATE card_contact_revisions SET profile = ? WHERE revision_id = ?').run(privateValue, b.published.revision);
    const before = f.inspector.prepare('SELECT * FROM card_publications ORDER BY id').all();
    const privateBefore = f.inspector.prepare('SELECT * FROM card_contact_revisions ORDER BY revision_id').all();
    const sharesBefore = f.inspector.prepare('SELECT * FROM shared_cards ORDER BY card').all();
    assert.doesNotThrow(() => f.reopen());
    assert.equal(f.store.readPublishedCard(a.published.card, null).revision, a.published.revision);
    for (const read of [
      () => f.store.readPublishedCard(b.published.card, null),
      () => f.store.getPublishedLeadContext(b.published.card),
      () => f.store.readPublishedMedia(b.published.card, b.company.assets[0].id, null),
    ]) assert.throws(read, { code: 'card_not_found', status: 404 });
    assert.deepEqual(f.inspector.prepare('SELECT * FROM card_publications ORDER BY id').all(), before);
    assert.deepEqual(f.inspector.prepare('SELECT * FROM card_contact_revisions ORDER BY revision_id').all(), privateBefore);
    assert.deepEqual(f.inspector.prepare('SELECT * FROM shared_cards ORDER BY card').all(), sharesBefore);
  });
});

test('M–O: all contact modes and QR grants follow the effective revision, while disabled/expired public sharing keeps its historical contract', async t => {
  const f = await fixture(t), a = seed(f.store);
  const token = f.store.createCardVisitor(a.published.card).token;
  const submit = revision => f.store.submitCardContact(a.published.card, token, { revision, submissionKey: 'isolated_submission_123', answers: ANSWERS });
  submit(a.published.revision);
  assert.equal(f.store.getCardContact(a.published.card, token).contact.locked, false);
  assert.ok(f.store.readCardContactQr(a.published.card, token).content.length);
  const originalLead = f.inspector.prepare('SELECT * FROM card_leads').all();
  for (const mode of ['optional', 'off', 'required']) {
    f.store.updateMerchantConfig(a.merchant.id, { uiConfig: { contact: { questionnaireMode: mode } } });
    const { revision } = f.store.syncCards(a.merchant.id, a.template.id);
    const projection = f.store.readPublishedCard(a.published.card, null);
    const contact = f.store.getCardContact(a.published.card, token);
    assert.equal(projection.revision, revision);
    assert.equal(contact.revision, revision);
    assert.equal(projection.uiConfig.contact.questionnaireMode, mode);
    assert.equal(contact.contact.locked, mode === 'required' && revision !== a.published.revision);
    if (mode === 'off') {
      assert.deepEqual(contact.questions, []);
      assert.throws(() => submit(revision), { code: 'card_questionnaire_disabled' });
    } else if (mode === 'optional') {
      assert.equal(submit(revision).contact.locked, false);
    }
  }
  // A changed required version must reject the old grant, stale answers and direct private QR reads.
  f.store.updateMerchantConfig(a.merchant.id, { uiConfig: { tabs: { company: '另一强制版本' } } });
  const required = f.store.syncCards(a.merchant.id, a.template.id);
  assert.equal(f.store.getCardContact(a.published.card, token).contact.locked, true);
  assert.throws(() => f.store.readCardContactQr(a.published.card, token), { code: 'card_contact_locked' });
  assert.throws(() => submit(a.published.revision), { code: 'card_revision_changed' });
  assert.equal(submit(required.revision).contact.locked, false);
  assert.deepEqual(f.inspector.prepare('SELECT * FROM card_leads WHERE revision_id = ?').all(a.published.revision), originalLead);
  const beforeDisabled = f.store.readPublishedCard(a.published.card, null);
  f.store.setMerchantEnabled(a.merchant.id, false);
  assert.deepEqual(f.store.readPublishedCard(a.published.card, null), beforeDisabled);
  assert.equal(f.store.getCardContact(a.published.card, token).contact.locked, false);
  f.store.updateMerchantConfig(a.merchant.id, { expireAt: '2000-01-01T00:00:00Z' });
  assert.deepEqual(f.store.readPublishedCard(a.published.card, null), beforeDisabled);
});
