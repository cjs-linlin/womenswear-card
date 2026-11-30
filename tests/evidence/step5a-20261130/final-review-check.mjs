// Final reviewer: in-memory synthetic store, actual Page/CJS handlers, no HTTP or native tools.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { openLocalMerchantStore } from '../../../src/server/local-merchant-store.mjs';
import { mountPage, installWx, event } from '../../miniprogram/scene-harness.mjs';

const project = fileURLToPath(new URL('../../../', import.meta.url));
const evidence = fileURLToPath(new URL('./', import.meta.url));
const json = async path => JSON.parse(await readFile(join(evidence, path), 'utf8'));
const require = createRequire(import.meta.url);
const git = (...args) => execFileSync('git', args, { cwd: project, encoding: 'utf8' }).trim();
const baseline = await json('source-baseline.json');
const e2e = await json('e2e-ui/e2e-results.json');
const technical = await json('technical/technical-results.json');
const product = await json('product/snapshot-results.json');
const drift = [];
for (const [path, expected] of Object.entries(baseline.sourceHashes)) {
  const actual = createHash('sha256').update(await readFile(join(project, path))).digest('hex');
  if (actual !== expected) drift.push(path);
}
const currentPaths = execFileSync('rg', ['--files', 'src'], { cwd: project, encoding: 'utf8' }).trim().split(/\r?\n/).map(x => x.replaceAll('\\', '/')).sort();
assert.deepEqual(currentPaths, Object.keys(baseline.sourceHashes).sort());
assert.deepEqual(drift, []);
const extra = Object.keys(e2e.version.sourceHashes).filter(path => !baseline.sourceHashes[path]);
assert.deepEqual(extra, ['src/miniprogram/project.private.config.json']);
assert.equal(git('check-ignore', extra[0]), extra[0]); // Do not read the private file.
assert.equal(technical.checks.length, 436);
assert.equal(technical.summary.failed, 0);
assert.equal(e2e.checks.length, 62);
assert.equal(e2e.httpLog.length, 94);
assert.equal(product.contracts.oldCardConfigFrozenWithoutSync, false);

let notifications = 0;
const store = openLocalMerchantStore(':memory:', {
  now: () => Date.parse('2026-11-30T03:00:00Z'),
  sendNotification: async () => { notifications++; throw new Error('No delivery allowed'); },
  wecomFetch: async () => { throw new Error('No network allowed'); },
});
const result = { method: 'Independent final reviewer; synthetic in-memory SQLite + current Page/CJS; no HTTP, provider, browser or IDE',
  candidate: { head: git('rev-parse', 'HEAD'), branch: git('branch', '--show-current'), sourceFiles: currentPaths.length, sourceDrift: drift,
    e2eHashSetExtra: extra, extraIsGitIgnored: true, privateFileRead: false },
  evidenceCounts: { technicalBehaviorAssertions: 436, e2eContractChecks: 62, e2eHttpCalls: 94 },
};
const cleanups = [];
let page;
try {
  const a = store.createMerchant('最终复核合成账号');
  store.saveProfile(a.id, { name: '最终复核合成账号', description: '正文V1', intro: { enabled: true, title: '', mediaIds: [] } });
  store.saveContact(a.id, { name: '合成联系人', phone: '10123456789', address: '合成地址', qrMediaId: null });
  store.saveQuestionnaire(a.id, { questions: [{ id: 'q1', title: '合成必答', type: 'text', required: true, options: [], placeholder: '' }] });
  const t = store.saveTemplate(a.id, null, { name: '最终复核模板', sections: { intro: { selected: true } } });
  const published = store.publishCard(a.id, t.id);
  const before = store.readPublishedCard(published.card, null);
  assert.equal(before.uiConfig.contact.questionnaireMode, 'required');
  assert.equal(store.getCardContact(published.card).contact.locked, true);
  store.updateMerchantConfig(a.id, { sceneType: 'personal', uiConfig: { tabs: { company: '最终复核新首页' }, contact: { questionnaireMode: 'off' }, showcase: { showCode: false } } });
  const after = store.readPublishedCard(published.card, null);
  const republished = store.publishCard(a.id, t.id);
  const sync = store.syncCards(a.id, t.id);
  assert.equal(after.revision, before.revision);
  assert.equal(after.uiConfig.tabs.company, '最终复核新首页');
  assert.equal(after.uiConfig.contact.questionnaireMode, 'off');
  assert.equal(after.company.description, '正文V1');
  assert.equal(store.getCardContact(published.card).contact.locked, false);
  assert.equal(republished.card, published.card);
  assert.equal(sync.updated, 0);
  result.snapshot = { sameRevision: true, changedWithoutSync: ['scene', 'tabs', 'showCode', 'questionnaireMode'], originalContentPreserved: true,
    anonymousContactOpened: true, configOnlyRepublishReusesCard: true, configOnlySyncUpdated: sync.updated };

  installWx({ after: fn => cleanups.push(fn) }, async call => {
    const path = '/api/cards/' + published.card;
    if (call.method === 'GET' && call.path === path) return { body: store.readPublishedCard(published.card, null) };
    if (call.method === 'GET' && call.path === path + '/contact') return { body: store.getCardContact(published.card, call.token) };
    throw new Error('Unexpected test request: ' + call.method + ' ' + call.path);
  });
  page = mountPage('pages/card/index.js');
  await page.onLoad({ card: published.card });
  assert.equal(page.data.uiConfig.contact.questionnaireMode, 'off');
  store.updateMerchantConfig(a.id, { uiConfig: { contact: { questionnaireMode: 'required' } } });
  page.selectTab(event({ tab: 'contact' }));
  await page.refreshContact();
  page.revealContact();
  assert.equal(page.data.contact.locked, true);
  assert.equal(page.data.uiConfig.contact.questionnaireMode, 'off');
  assert.equal(page.data.questionnaireOpen, false);
  result.foreground = { serverLocked: true, clientMode: 'off', questionnaireOpened: false };
  await page.onShow();
  page.revealContact();
  assert.equal(page.data.questionnaireOpen, true);
  result.foreground.onShowRecovers = true;
  page.onUnload(); page = null;

  const { pendingCardShare } = require('../../../src/miniprogram/lib/card-share.js');
  let reported = false;
  const fallback = await pendingCardShare(Promise.reject(new Error('Synthetic publish failure')), () => { reported = true; }).promise;
  page = mountPage('pages/card/index.js');
  await page.onLoad({});
  assert.equal(fallback.path, '/pages/card/index');
  assert.equal(reported, true);
  assert.match(page.data.error, /名片链接/);
  result.shareFailure = { path: fallback.path, cardParameter: false, errorReported: true, recipientRouteError: page.data.error, actualWechatSend: 'NOT_TESTED' };
  assert.equal(notifications, 0);
  result.notifications = notifications;
  result.completed = true;
} finally {
  page?.onUnload();
  for (const cleanup of cleanups) cleanup();
  store.close();
}
await writeFile(join(evidence, 'final-review-check-results.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
