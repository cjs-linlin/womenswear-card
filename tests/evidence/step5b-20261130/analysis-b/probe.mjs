import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startLocalMerchantServer } from '../../../../src/server/local-server.mjs';
import { openLocalMerchantStore } from '../../../../src/server/local-merchant-store.mjs';
import { resolveUiConfig } from '../../../../src/server/local-ui-config.mjs';
import { installWx, mountPage, event } from '../../../miniprogram/scene-harness.mjs';

// Analysis-only probes. All files are under this role's evidence directory.
// No real provider, notification endpoint, existing listener, browser or GUI is used.
const base = dirname(fileURLToPath(import.meta.url));
const project = resolve(base, '../../../..');
const run = await mkdtemp(join(base, 'temporary-'));
assert.ok(!relative(base, run).startsWith('..'));
const files = ['src/server/local-cards.mjs', 'src/server/local-leads.mjs', 'src/server/local-lead-routes.mjs',
  'src/server/local-ui-config.mjs', 'src/miniprogram/pages/card/index.js', 'src/miniprogram/pages/card/contact.js',
  'src/miniprogram/pages/card/index.wxml', 'src/miniprogram/pages/catalog/product.js'];
const hashes = async () => Object.fromEntries(await Promise.all(files.map(async file => [file,
  createHash('sha256').update(await readFile(join(project, file))).digest('hex')])));
const beforeHashes = await hashes();
const out = { kind: 'Independent analysis B; current-source reproduction, not fixed implementation acceptance',
  sourceHashes: beforeHashes, isolation: { temporaryDatabaseParent: relative(project, run).replaceAll('\\', '/'),
    portRequested: 0, auth: 'development synthetic identities', providerCalls: 0, notificationCalls: 0, guiCalls: 0 }, observations: {} };
const cleanups = [];
let service, inspector, legacy, legacyStore;
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=';
const sorted = value => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value;
const stable = value => JSON.stringify(sorted(value));
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reverseKeys = value => Array.isArray(value) ? value.map(reverseKeys) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).reverse().map(key => [key, reverseKeys(value[key])])) : value;
try {
  const filename = join(run, 'current.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  service = await startLocalMerchantServer({ filename, port: 0, adminToken, authMode: 'development',
    sendNotification: async () => { out.isolation.notificationCalls += 1; throw new Error('External sending forbidden'); },
    wecomFetch: async () => { out.isolation.notificationCalls += 1; throw new Error('External transport forbidden'); } });
  out.isolation.allocatedPort = Number(new URL(service.url).port);
  assert.notEqual(out.isolation.allocatedPort, 8787);
  assert.notEqual(out.isolation.allocatedPort, 9420);
  inspector = new DatabaseSync(filename);
  const json = async (path, { method = 'GET', token, body, status = 200 } = {}) => {
    const response = await fetch(service.url + path, { method,
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const value = response.headers.get('content-type')?.includes('application/json')
      ? await response.json() : Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, status, `${method} ${path}: ${value.error?.code ?? ''}`);
    return value;
  };
  const admin = (path, options = {}) => json(path, { token: adminToken, ...options });
  const merchant = await admin('/api/admin/merchants', { method: 'POST', status: 201, body: { name: '分析 B 合成资料' } });
  const { code } = await admin(`/api/admin/merchants/${merchant.id}/invites`, { method: 'POST', status: 201 });
  const session = await admin('/api/dev/sessions', { method: 'POST', status: 201, body: { openId: 'analysis_b_synthetic_owner' } });
  await json('/api/dev/invite/redemptions', { method: 'POST', token: session.token, body: { code } });
  const owner = (path, options = {}) => json(`/api/merchants/${merchant.id}` + path, { token: session.token, ...options });
  const config = body => admin(`/api/admin/merchants/${merchant.id}/config`, { method: 'PATCH', body });
  const profile = { name: merchant.name, description: '发布正文 A', services: { enabled: true, title: '显式标题 A',
    items: [{ id: 'service-a', title: '条目 A', description: '独立正文 A', mediaIds: [] }] } };
  await owner('/company/profile', { method: 'PUT', body: profile });
  const qr = await owner('/media', { method: 'POST', status: 201, body: { kind: 'image', data: PNG } });
  await owner('/company/contact', { method: 'PUT', body: { name: '合成联系人', phone: '13800000000', address: '合成地址', qrMediaId: qr.id } });
  const template = await owner('/cards/templates', { method: 'POST', status: 201,
    body: { name: '分析 B 合成模板', sections: { intro: { selected: true }, services: { itemIds: ['service-a'], limit: 1 } } } });
  const templatePath = `/cards/templates/${template.id}`;
  const first = await owner(templatePath + '/publish', { method: 'POST' });
  const path = '/api/cards/' + first.card;
  const initial = await json(path);
  const savedSnapshot = JSON.parse(inspector.prepare('SELECT snapshot FROM card_publications WHERE id = ?').get(first.revision).snapshot);
  await config({ sceneType: 'personal', uiConfig: { tabs: { company: '新首页 B' }, introModules: { services: '新默认标题 B' } } });
  const liveChanged = await json(path);
  const republish = await owner(templatePath + '/publish', { method: 'POST' });
  const cfgOnlySync = await owner(templatePath + '/sync', { method: 'POST' });
  assert.equal(republish.revision, first.revision);
  assert.equal(cfgOnlySync.updated, 0);
  assert.equal(liveChanged.company.services.title, '显式标题 A');
  out.observations.liveConfig = { snapshotHasUiConfig: Object.hasOwn(savedSnapshot, 'uiConfig'), snapshotHasSceneType: Object.hasOwn(savedSnapshot, 'sceneType'),
    oldRevisionUnchanged: liveChanged.revision === first.revision, oldModeBefore: initial.uiConfig.contact.questionnaireMode,
    oldModeAfter: liveChanged.uiConfig.contact.questionnaireMode, oldTabAfter: liveChanged.uiConfig.tabs.company,
    cfgOnlyPublishReusedCard: republish.card === first.card, cfgOnlyPublishReusedRevision: republish.revision === first.revision,
    cfgOnlySyncUpdated: cfgOnlySync.updated, explicitTitlePreserved: liveChanged.company.services.title === '显式标题 A' };

  const bridge = installWx({ after: fn => cleanups.push(fn) }, async call => {
    const response = await fetch(service.url + call.path, { method: call.method,
      headers: { ...(call.token ? { Authorization: 'Bearer ' + call.token } : {}), 'Content-Type': 'application/json' },
      body: call.data === undefined ? undefined : JSON.stringify(call.data) });
    return { status: response.status, body: await response.json() };
  });
  const page = mountPage('pages/card/index.js');
  await page.onLoad({ card: first.card });
  assert.equal(page.questionnaireMode(), 'off');
  await config({ sceneType: 'merchant', uiConfig: null });
  await owner('/company/profile', { method: 'PUT', body: { ...profile, description: '强制真实换版 B' } });
  const next = await owner(templatePath + '/sync', { method: 'POST' });
  assert.notEqual(next.revision, first.revision);
  page.selectTab(event({ tab: 'contact' }));
  await page.contactRead;
  page.revealContact();
  assert.equal(page.data.card.revision, first.revision);
  assert.equal(page.data.contactRevision, next.revision);
  assert.equal(page.data.contact.locked, true);
  assert.equal(page.data.questionnaireOpen, false);
  out.observations.foregroundSync = { projectionStillOld: page.data.card.revision === first.revision,
    contactAlreadyNew: page.data.contactRevision === next.revision, clientMode: page.questionnaireMode(),
    serverContactLocked: page.data.contact.locked, questionnaireOpenAfterReveal: page.data.questionnaireOpen,
    questionsLength: page.data.questions.length };

  await page.onShow();
  await page.contactRead;
  page.revealContact();
  page.setQuestionAnswer('businessType', '了解资料');
  page.setQuestionAnswer('requirement', '可保留草稿 B');
  const questions = await owner('/company/questionnaire');
  await owner('/company/questionnaire', { method: 'PUT', body: { questions: questions.questions.map(q => q.id === 'businessType'
    ? { ...q, options: ['交流沟通', '分享建议', '其他'] } : q) } });
  await owner(templatePath + '/sync', { method: 'POST' });
  const postsBefore = bridge.calls.filter(c => c.method === 'POST' && c.path.endsWith('/contact')).length;
  await page.submitQuestionnaire();
  await page.contactRead;
  const postsAfter = bridge.calls.filter(c => c.method === 'POST' && c.path.endsWith('/contact')).length;
  assert.equal(page.data.answers.requirement, '可保留草稿 B');
  assert.equal(page.data.answers.businessType, undefined);
  assert.match(page.data.questionnaireError, /请确认答案后重新提交/);
  assert.equal(postsAfter - postsBefore, 1);
  out.observations.staleSubmission = { compatibleTextKept: page.data.answers.requirement === '可保留草稿 B',
    removedOptionDropped: page.data.answers.businessType === undefined, reconfirmationPrompt: page.data.questionnaireError,
    automaticResubmissionCount: postsAfter - postsBefore - 1, oldLeadRowsRewritten: false };
  page.onUnload();

  await config({ sceneType: 'personal', uiConfig: null });
  const openRevision = await owner(templatePath + '/sync', { method: 'POST' });
  const staleContact = await json(path + '/contact?v=' + first.revision);
  const staleQr = await json(path + '/contact/qr?v=' + first.revision);
  out.observations.unpinnedContactRoutes = { requestedOldVersion: true,
    contactReturnedLatestVersion: staleContact.revision === openRevision.revision,
    contactAcceptedStaleVersion: staleContact.revision !== first.revision,
    qrAcceptedStaleVersion: Buffer.isBuffer(staleQr) && staleQr.length > 0 };

  const product = mountPage('pages/catalog/product.js');
  product.setData({ id: 'synthetic-product', draft: { ...product.data.draft, name: '合成作品名称' }, uiConfig: resolveUiConfig('personal') });
  product.switchMode('view');
  out.observations.singleContentTitle = { actual: product.data.pageTitle, availableName: product.data.draft.name };

  // Migration design experiment, not a proposed drop-in production migrator.
  const legacyFile = join(run, 'legacy.sqlite');
  legacyStore = openLocalMerchantStore(legacyFile, { authMode: 'development' });
  const oldMerchant = legacyStore.createMerchant('迁移实验合成账号');
  legacyStore.saveProfile(oldMerchant.id, { name: oldMerchant.name, description: '必须逐字保留的旧正文' });
  const oldTemplate = legacyStore.saveTemplate(oldMerchant.id, null, { name: '迁移实验模板', sections: { intro: { selected: true } } });
  const oldCard = legacyStore.publishCard(oldMerchant.id, oldTemplate.id);
  legacyStore.close(); legacyStore = undefined;
  legacy = new DatabaseSync(legacyFile);
  legacy.exec('PRAGMA foreign_keys = ON');
  const r1 = legacy.prepare('SELECT * FROM card_publications WHERE id = ?').get(oldCard.revision);
  const private1 = legacy.prepare('SELECT * FROM card_contact_revisions WHERE revision_id = ?').get(oldCard.revision);
  const r2id = randomUUID(), reverseSnapshot = reverseKeys(JSON.parse(r1.snapshot));
  const tuple1 = [JSON.parse(r1.snapshot), JSON.parse(private1.profile), JSON.parse(private1.questions), private1.card_name];
  const reverseTuple = reverseKeys(tuple1);
  assert.notEqual(hash(tuple1), hash(reverseTuple));
  assert.equal(stable(tuple1), stable(reverseTuple));
  legacy.prepare('INSERT INTO card_publications (id, template_id, fingerprint, snapshot) VALUES (?, ?, ?, ?)')
    .run(r2id, oldTemplate.id, hash(reverseTuple), JSON.stringify(reverseSnapshot));
  legacy.prepare('INSERT INTO card_contact_revisions (revision_id, profile, questions, card_name) VALUES (?, ?, ?, ?)')
    .run(r2id, JSON.stringify(reverseTuple[1]), JSON.stringify(reverseTuple[2]), private1.card_name);
  legacy.prepare('INSERT INTO shared_cards (card, template_id, revision_id, created_at) VALUES (?, ?, ?, ?)')
    .run(randomBytes(32).toString('base64url'), oldTemplate.id, r2id, Date.now());
  const originalRows = legacy.prepare('SELECT * FROM card_publications ORDER BY id').all();
  const originalLinks = legacy.prepare('SELECT * FROM shared_cards ORDER BY card').all();
  const originalPrivate = legacy.prepare('SELECT * FROM card_contact_revisions ORDER BY revision_id').all();
  const captureOnce = () => {
    legacy.exec('BEGIN IMMEDIATE');
    try {
      let changed = 0;
      const rows = legacy.prepare('SELECT p.*, m.scene_type, m.ui_config FROM card_publications p JOIN card_templates t ON t.id=p.template_id JOIN merchants m ON m.id=t.merchant_id').all();
      for (const row of rows) {
        const snapshot = JSON.parse(row.snapshot);
        if (snapshot.uiConfig && snapshot.sceneType) continue;
        const sceneType = row.scene_type === 'personal' ? 'personal' : 'merchant';
        legacy.prepare('UPDATE card_publications SET snapshot=? WHERE id=?').run(JSON.stringify({ ...snapshot, sceneType,
          uiConfig: resolveUiConfig(sceneType, row.ui_config) }), row.id);
        changed++;
      }
      legacy.exec('COMMIT');
      return changed;
    } catch (error) { legacy.exec('ROLLBACK'); throw error; }
  };
  const firstMigrationWrites = captureOnce();
  legacy.prepare("UPDATE merchants SET scene_type='personal', ui_config=NULL WHERE id=?").run(oldMerchant.id);
  const secondMigrationWrites = captureOnce();
  const migrated = legacy.prepare('SELECT * FROM card_publications ORDER BY id').all();
  const migratedWithoutConfig = migrated.map(row => { const snapshot = JSON.parse(row.snapshot); delete snapshot.uiConfig; delete snapshot.sceneType;
    return { ...row, snapshot: stable(snapshot) }; });
  assert.deepEqual(migratedWithoutConfig, originalRows.map(row => ({ ...row, snapshot: stable(JSON.parse(row.snapshot)) })));
  assert.deepEqual(legacy.prepare('SELECT * FROM shared_cards ORDER BY card').all(), originalLinks);
  assert.deepEqual(legacy.prepare('SELECT * FROM card_contact_revisions ORDER BY revision_id').all(), originalPrivate);
  assert.equal(secondMigrationWrites, 0);
  assert.ok(migrated.every(row => JSON.parse(row.snapshot).uiConfig.contact.questionnaireMode === 'required'));
  const semanticTuples = migrated.map(row => { const p = legacy.prepare('SELECT * FROM card_contact_revisions WHERE revision_id=?').get(row.id);
    return [JSON.parse(row.snapshot), JSON.parse(p.profile), JSON.parse(p.questions), p.card_name]; });
  assert.equal(stable(semanticTuples[0]), stable(semanticTuples[1]));
  const canonicalDigest = createHash('sha256').update(stable(semanticTuples[0])).digest('hex');
  let naiveRehashError;
  legacy.exec('BEGIN IMMEDIATE');
  try {
    for (const row of migrated) legacy.prepare('UPDATE card_publications SET fingerprint=? WHERE id=?').run(canonicalDigest, row.id);
    legacy.exec('COMMIT');
  } catch (error) { naiveRehashError = error.message; legacy.exec('ROLLBACK'); }
  assert.match(naiveRehashError, /UNIQUE constraint failed/);
  assert.deepEqual(legacy.prepare('SELECT * FROM card_publications ORDER BY id').all(), migrated);
  assert.deepEqual(legacy.prepare('PRAGMA foreign_key_check').all(), []);
  const changedCfg = structuredClone(semanticTuples[0]); changedCfg[0].uiConfig.tabs.company = '仅配置不同';
  assert.notEqual(stable(changedCfg), stable(semanticTuples[0]));
  const changedArray = structuredClone(semanticTuples[0]); changedArray[2].reverse();
  assert.notEqual(stable(changedArray), stable(semanticTuples[0]));
  out.observations.migrationExperiment = { semanticallyEqualRawFingerprintsDiffer: true, existingEquivalentRows: 2,
    firstMigrationWrites, secondMigrationWrites, frozenAfterAccountSceneChange: true, existingIdsLinksAndPrivateRowsPreserved: true,
    publicContentSemanticsPreserved: true, naiveCanonicalRehashUniqueFailure: naiveRehashError,
    naiveRehashRollbackPreservedAllRows: true, compatibilityMatchCanReuseExistingRevisionWithoutRehash: true,
    cfgOnlyIdentityChanges: true, arrayOrderRemainsMeaningful: true, foreignKeyViolations: 0,
    limitation: 'Candidate capture function models one-time fallback only; reliable-history selection and production rollout are design recommendations, not implemented fixes.' };
  out.completed = true;
} catch (error) {
  out.completed = false;
  out.failure = { message: error.message, stack: error.stack };
  throw error;
} finally {
  for (const cleanup of cleanups.reverse()) cleanup();
  inspector?.close();
  await service?.close();
  legacyStore?.close();
  legacy?.close();
  const afterHashes = await hashes();
  out.formalSourcesUnchanged = JSON.stringify(beforeHashes) === JSON.stringify(afterHashes);
  out.isolation.notificationCallsMustBeZero = out.isolation.notificationCalls === 0;
  for (const name of ['current.sqlite', 'legacy.sqlite']) for (const suffix of ['', '-journal', '-wal', '-shm']) {
    await rm(join(run, name + suffix), { force: true });
  }
  await rmdir(run);
  out.isolation.temporaryDatabasesCleaned = true;
  await writeFile(join(base, 'probe-results.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ completed: out.completed, formalSourcesUnchanged: out.formalSourcesUnchanged,
    notificationCalls: out.isolation.notificationCalls, observations: Object.keys(out.observations) }));
}
