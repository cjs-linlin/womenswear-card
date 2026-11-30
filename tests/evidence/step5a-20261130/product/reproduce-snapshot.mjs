import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { startLocalMerchantServer } from '../../../../src/server/local-server.mjs';

const outputDirectory = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { configFor, moduleTitle, navigationTabs } = require('../../../../src/miniprogram/lib/ui-config.js');
const temporaryDirectory = await mkdtemp(join(tmpdir(), 'step5a-product-snapshot-'));
const filename = join(temporaryDirectory, 'synthetic.sqlite');
const adminToken = randomBytes(32).toString('base64url');
let time = Date.parse('2026-11-30T04:00:00Z');
let notificationCalls = 0;
const log = [];
const states = {};
const server = await startLocalMerchantServer({
  filename, port: 0, adminToken, authMode: 'development', now: () => time,
  sendNotification: async () => { notificationCalls += 1; throw new Error('Synthetic notification transport must remain unused'); },
  wecomFetch: async () => { throw new Error('External WeCom transport prohibited'); },
  wechatFetch: async () => { throw new Error('External WeChat transport prohibited'); },
});
const database = new DatabaseSync(filename);
let sequence = 0;
let cleanupComplete = false;
const roles = new Map([[adminToken, 'synthetic-admin']]);
const scrub = value => JSON.parse(JSON.stringify(value, (key, item) =>
  key === 'token' && typeof item === 'string' ? '<synthetic-token-withheld>' : item));
async function http(label, path, { method = 'GET', token, body, status = 200, binary = false } = {}) {
  const start = Date.now();
  const response = await fetch(server.url + path, {
    method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
  const content = binary ? Buffer.from(await response.arrayBuffer()) : await response.json();
  const observed = binary ? { bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') } : scrub(content);
  log.push({ sequence: ++sequence, label, request: { method, path, authorization: token ? roles.get(token) || 'synthetic-visitor' : 'anonymous', ...(body === undefined ? {} : { body: scrub(body) }) },
    response: { status: response.status, body: observed }, durationMs: Date.now() - start });
  assert.equal(response.status, status, `${label}: ${response.status} ${JSON.stringify(observed)}`);
  return content;
}
const admin = (label, path, options = {}) => http(label, path, { token: adminToken, ...options });
const patch = (id, body) => admin('admin-config', `/api/admin/merchants/${id}/config`, { method: 'PATCH', body });
const getRevision = id => {
  const row = database.prepare('SELECT * FROM card_publications WHERE id = ?').get(id);
  return { ...row, snapshot: JSON.parse(row.snapshot), private: database.prepare('SELECT * FROM card_contact_revisions WHERE revision_id = ?').get(id) };
};
const getTemplateRow = id => database.prepare('SELECT * FROM card_templates WHERE id = ?').get(id);
const effective = value => {
  const cfg = configFor(value);
  return { tabs: navigationTabs(cfg).map(({ label }) => label), titles: Object.fromEntries(['intro', 'services', 'series', 'cases', 'qualifications'].map(key => [key, moduleTitle(value.company, key, cfg)])),
    showCode: cfg.showcase.showCode, questionnaireMode: cfg.contact.questionnaireMode,
    description: value.company.description, explicitServiceTitle: value.company.services.title,
    serviceItem: value.company.services.items[0]?.title, product: value.products[0], contact: value.contact };
};
async function createOwner() {
  const account = await admin('create-merchant', '/api/admin/merchants', { method: 'POST', body: { name: '第5步A合成账号', sceneType: 'merchant' }, status: 201 });
  const invite = await admin('create-invite', `/api/admin/merchants/${account.id}/invites`, { method: 'POST', status: 201 });
  const session = await admin('create-dev-session', '/api/dev/sessions', { method: 'POST', body: { openId: 'step5a_' + account.id }, status: 201 });
  roles.set(session.token, 'synthetic-owner');
  await http('redeem-invite', '/api/dev/invite/redemptions', { token: session.token, method: 'POST', body: { code: invite.code } });
  return { account, request: (label, path, options = {}) => http(label, `/api/merchants/${account.id}` + path, { token: session.token, ...options }) };
}
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=';
try {
  const owner = await createOwner();
  const account = owner.account;
  const image = await owner.request('seed-public-image', '/media', { method: 'POST', body: { kind: 'image', data: png }, status: 201 });
  const qr1 = await owner.request('seed-private-qr1', '/media', { method: 'POST', body: { kind: 'image', data: png }, status: 201 });
  const qr2 = await owner.request('seed-private-qr2', '/media', { method: 'POST', body: { kind: 'image', data: png }, status: 201 });
  const profile = version => ({ name: `合成名片V${version}`, englishName: 'SYNTHETIC', slogan: '隔离审查', description: `简介V${version}`,
    intro: { enabled: true, title: '', mediaIds: [image.id] },
    services: { enabled: true, title: `显式模块V${version}`, items: [{ id: 'service', title: `条目V${version}`, description: `条目正文V${version}`, mediaIds: [image.id] }] },
    series: { enabled: true, items: [{ id: 'series', title: `系列V${version}`, description: `系列正文V${version}`, mediaIds: [image.id] }] },
    cases: { enabled: true, items: [] }, qualifications: { enabled: true, items: [] } });
  const contact = version => ({ name: `联系人V${version}`, phone: version === 1 ? '10123456789' : '10987654321', address: `地址V${version}`, qrMediaId: version === 1 ? qr1.id : qr2.id });
  const question = version => ({ questions: [{ id: `q${version}`, title: `必答题V${version}`, type: 'text', required: true, placeholder: '', options: [] }] });
  await owner.request('seed-profile-v1', '/company/profile', { method: 'PUT', body: profile(1) });
  await owner.request('seed-contact-v1', '/company/contact', { method: 'PUT', body: contact(1) });
  await owner.request('seed-questions-v1', '/company/questionnaire', { method: 'PUT', body: question(1) });
  const category = await owner.request('seed-category', '/catalog/categories', { method: 'POST', body: { name: '合成分类' }, status: 201 });
  const productBody = version => ({ name: `作品V${version}`, sku: `SKU-V${version}`, description: `作品正文V${version}`, categoryId: category.id, tagIds: [], mediaIds: [image.id] });
  const product = await owner.request('seed-product-v1', '/catalog/products', { method: 'POST', body: productBody(1), status: 201 });
  const selection = { name: '合成模板', sections: { intro: { selected: true }, services: { itemIds: ['service'], limit: null }, series: { itemIds: ['series'], limit: null } },
    categories: [{ categoryId: category.id, productIds: [product.id], limit: null }] };
  const template = await owner.request('save-template-v1', '/cards/templates', { method: 'POST', body: selection, status: 201 });
  const tpath = `/cards/templates/${template.id}`;
  const A = await owner.request('publish-A-v1', tpath + '/publish', { method: 'POST' });
  const apath = '/api/cards/' + A.card;
  const aRead = label => http(label, apath);
  const aContact = (label, options = {}) => http(label, apath + '/contact', options);
  const visitor1 = (await http('A-create-visitor1', apath + '/visitor', { method: 'POST', status: 201 })).token;
  const submit = (label, token, revision, answers, status = 200) => aContact(label, { method: 'POST', token, body: { revision, submissionKey: 'step5a_synthetic_submit_' + sequence, answers }, status });
  states.initial = { A, card: await aRead('A-initial-read'), contact: await aContact('A-initial-contact'), publication: getRevision(A.revision), template: getTemplateRow(template.id) };
  states.initial.effective = effective(states.initial.card);
  await submit('A-required-empty-rejected', visitor1, A.revision, {}, 400);
  states.initial.successfulSubmission = await submit('A-required-valid-submission', visitor1, A.revision, { q1: '合成回答V1' });
  await http('A-QR-anonymous-rejected', apath + '/contact/qr', { status: 401 });
  await http('A-private-QR-public-media-rejected', apath + '/media/' + qr1.id, { status: 404 });

  const configV2 = { tabs: { company: '新首页', products: '新作品', contact: '新联系' },
    introModules: { intro: '新简介默认', services: '新服务默认', series: '新系列默认', cases: '新案例默认', qualifications: '新资料默认' },
    showcase: { showCode: false, codeLabel: '新编号', searchPlaceholder: '搜索新版作品' }, contact: { cardStyle: 'personal', questionnaireMode: 'optional' } };
  await patch(account.id, { sceneType: 'personal', uiConfig: configV2 });
  states.configOnly = { workbench: await owner.request('workbench-config-v2', '/company/profile'),
    template: await owner.request('template-config-only-get', tpath), preview: await owner.request('template-config-only-preview', '/cards/preview', { method: 'POST', body: selection }),
    card: await aRead('A-after-config-no-sync'), contact: await aContact('A-config-optional-contact-anonymous'), publication: getRevision(A.revision), templateRow: getTemplateRow(template.id) };
  states.configOnly.effective = effective(states.configOnly.card);
  states.configOnly.anonymousQr = await http('A-config-optional-QR-anonymous', apath + '/contact/qr', { binary: true });
  states.configOnly.republish = await owner.request('publish-after-config-only', tpath + '/publish', { method: 'POST' });
  states.configOnly.refresh = await owner.request('refresh-config-only', tpath + '/refresh', { method: 'POST' });
  states.configOnly.afterRefresh = await aRead('A-after-config-only-refresh');
  states.configOnly.sync = await owner.request('sync-config-only', tpath + '/sync', { method: 'POST' });
  states.configOnly.afterSync = await aRead('A-after-config-only-sync');
  await patch(account.id, { uiConfig: { ...configV2, contact: { ...configV2.contact, questionnaireMode: 'off' } } });
  states.off = { card: await aRead('A-off-card'), contact: await aContact('A-off-contact'), submission: await submit('A-off-submit-rejected', visitor1, A.revision, { q1: '原问题答案' }, 409) };
  await patch(account.id, { uiConfig: { ...configV2, contact: { ...configV2.contact, questionnaireMode: 'required' } } });
  states.requiredAgain = { card: await aRead('A-required-again-card'), contact: await aContact('A-required-again-anonymous-contact') };

  await owner.request('update-profile-v2', '/company/profile', { method: 'PUT', body: profile(2) });
  await owner.request('update-contact-v2', '/company/contact', { method: 'PUT', body: contact(2) });
  await owner.request('update-questions-v2', '/company/questionnaire', { method: 'PUT', body: question(2) });
  await owner.request('update-product-v2', '/catalog/products/' + product.id, { method: 'PUT', body: productBody(2) });
  states.contentNoRefresh = { templateRow: getTemplateRow(template.id), template: await owner.request('template-after-content-edit-no-refresh', tpath),
    preview: await owner.request('template-preview-after-content-edit-no-refresh', '/cards/preview', { method: 'POST', body: selection }),
    card: await aRead('A-content-edit-no-sync'), contact: await aContact('A-content-edit-no-sync-contact') };
  states.contentNoRefresh.effective = effective(states.contentNoRefresh.card);
  const C = await owner.request('publish-C-before-refresh', tpath + '/publish', { method: 'POST' });
  states.newPublish = { C, card: await http('C-read-before-refresh', '/api/cards/' + C.card), contact: await http('C-contact-before-refresh', '/api/cards/' + C.card + '/contact'), publication: getRevision(C.revision) };
  states.newPublish.effective = effective(states.newPublish.card);
  states.contentNoRefresh.AAfterNewPublish = await aRead('A-after-C-publish');
  const visitor2 = (await http('A-create-visitor2', apath + '/visitor', { method: 'POST', status: 201 })).token;
  states.contentNoRefresh.newQuestionsRejected = await submit('A-still-rejects-q2-before-sync', visitor2, A.revision, { q2: 'V2答案' }, 400);
  states.contentNoRefresh.oldQuestionsAccepted = await submit('A-still-accepts-q1-before-sync', visitor2, A.revision, { q1: 'V1答案仍生效' });
  states.contentNoRefresh.oldQrAvailableWithGrant = await http('A-old-qr-remains-with-grant', apath + '/contact/qr', { token: visitor2, binary: true });
  await http('A-new-product-media-outside-scope', apath + '/media/' + qr2.id, { status: 404 });
  const snapshotBeforeRefresh = getRevision(A.revision);
  states.contentRefresh = { result: await owner.request('refresh-content-v2', tpath + '/refresh', { method: 'POST' }),
    card: await aRead('A-after-content-refresh'), templateRow: getTemplateRow(template.id),
    preview: await owner.request('preview-after-content-refresh', '/cards/preview', { method: 'POST', body: selection }) };
  states.contentRefresh.publicationUnchanged = JSON.stringify(getRevision(A.revision)) === JSON.stringify(snapshotBeforeRefresh);
  states.contentRefresh.effective = effective(states.contentRefresh.card);
  states.contentSync = { result: await owner.request('sync-content-v2', tpath + '/sync', { method: 'POST' }),
    card: await aRead('A-after-content-sync'), contact: await aContact('A-after-content-sync-contact') };
  states.contentSync.effective = effective(states.contentSync.card);
  states.contentSync.oldRevisionSubmission = await submit('A-old-revision-submit-rejected-after-sync', visitor2, A.revision, { q1: '旧答案' }, 409);
  states.contentSync.oldGrantContact = await aContact('A-old-grant-does-not-unlock-new-revision', { token: visitor2 });
  await http('A-old-grant-QR-rejected-after-sync', apath + '/contact/qr', { token: visitor2, status: 403 });
  await http('A-old-version-read-rejected', apath + '?v=' + A.revision, { status: 404 });
  states.contentSync.newSubmission = await submit('A-new-revision-submit-valid', visitor2, states.contentSync.card.revision, { q2: 'V2答案' });

  const secondOwner = await createOwner();
  states.scope = { wrongOwner: await secondOwner.request('wrong-owner-template-not-found', tpath, { status: 404 }) };
  const otherTemplate = await secondOwner.request('other-owner-template', '/cards/templates', { method: 'POST', body: { name: '隔离他人名片' }, status: 201 });
  const otherCard = await secondOwner.request('other-owner-publish', `/cards/templates/${otherTemplate.id}/publish`, { method: 'POST' });
  states.scope.wrongCardVisitor = await http('wrong-card-visitor-rejected', '/api/cards/' + otherCard.card + '/contact', { token: visitor2, status: 401 });

  await admin('disable-owner', `/api/admin/merchants/${account.id}`, { method: 'PATCH', body: { enabled: false } });
  states.disabled = { owner: await owner.request('disabled-workbench-blocked', '/company/profile', { status: 403 }),
    card: await aRead('disabled-existing-card-readable'), contact: await aContact('disabled-existing-contact-state') };
  await admin('reenable-owner', `/api/admin/merchants/${account.id}`, { method: 'PATCH', body: { enabled: true } });
  await patch(account.id, { expireAt: new Date(time - 1).toISOString() });
  states.expired = { owner: await owner.request('expired-workbench-blocked', '/company/profile', { status: 403 }),
    card: await aRead('expired-existing-card-readable'), contact: await aContact('expired-existing-contact-state') };

  states.storage = { merchant: database.prepare('SELECT id, scene_type, expire_at, ui_config FROM merchants WHERE id = ?').get(account.id),
    templateColumns: database.prepare('PRAGMA table_info(card_templates)').all().map(row => row.name),
    publicationColumns: database.prepare('PRAGMA table_info(card_publications)').all().map(row => row.name),
    AInitialPublication: getRevision(A.revision), CPublication: getRevision(C.revision),
    leads: database.prepare('SELECT card, revision_id, answers, question_snapshot FROM card_leads ORDER BY submitted_at, id').all(),
    notifications: database.prepare('SELECT count(*) AS n FROM notification_outbox').get() };
  states.contracts = {
    workbenchLatestConfig: states.configOnly.workbench.uiConfig.tabs.company === '新首页',
    oldCardConfigFrozenWithoutSync: JSON.stringify(states.initial.card.uiConfig) === JSON.stringify(states.configOnly.card.uiConfig),
    oldCardRevisionUnchangedOnConfigOnly: A.revision === states.configOnly.card.revision,
    configOnlyPublishNewRevision: A.revision !== states.configOnly.republish.revision,
    configInPublicationSnapshot: Object.hasOwn(states.storage.AInitialPublication.snapshot, 'uiConfig'),
    templateStoresContentSnapshot: states.storage.templateColumns.includes('snapshot'),
    oldContentFrozenBeforeSync: states.contentNoRefresh.card.company.description === '简介V1',
    oldExplicitTitleFrozenBeforeSync: states.contentNoRefresh.card.company.services.title === '显式模块V1',
    oldContactFrozenBeforeSync: states.contentNoRefresh.oldQuestionsAccepted.contact.phone === contact(1).phone,
    oldQuestionsFrozenBeforeSync: states.contentNoRefresh.contact.questions[0].id === 'q1',
    refreshPreservesOldRevisionAndContents: states.contentRefresh.card.revision === A.revision && states.contentRefresh.publicationUnchanged,
    syncUpdatesOldCardToV2: states.contentSync.card.company.description === '简介V2' && states.contentSync.contact.questions[0].id === 'q2',
    newPublishUsesLatestUnsyncedContent: states.newPublish.card.company.description === '简介V2',
    disabledOwnerBlocked: states.disabled.owner.error.code === 'merchant_access_denied',
    expiredOwnerBlocked: states.expired.owner.error.code === 'merchant_access_denied',
    disabledExistingCardReadable: states.disabled.card.revision === C.revision,
    expiredExistingCardReadable: states.expired.card.revision === C.revision,
    noNotificationsSent: notificationCalls === 0,
  };
} catch (error) {
  states.runError = { name: error.name, message: error.message, stack: error.stack };
  process.exitCode = 1;
} finally {
  database.close();
  await server.close();
  const resolvedDirectory = resolve(temporaryDirectory);
  assert.ok(resolvedDirectory.startsWith(resolve(tmpdir()) + '\\') || resolvedDirectory.startsWith(resolve(tmpdir()) + '/'));
  assert.ok(resolvedDirectory.includes('step5a-product-snapshot-'));
  for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
  await rmdir(temporaryDirectory);
  cleanupComplete = true;
  await writeFile(join(outputDirectory, 'http-log.json'), JSON.stringify({ runtime: process.version, synthetic: true, serverUrl: server.url, requests: log }, null, 2), 'utf8');
  await writeFile(join(outputDirectory, 'snapshot-results.json'), JSON.stringify({ runtime: process.version, synthetic: true, serverUrl: server.url, temporaryDirectory, cleanupComplete, notificationCalls, ...states }, null, 2), 'utf8');
  console.log(JSON.stringify({ requests: log.length, cleanupComplete, notificationCalls, error: states.runError, contracts: states.contracts }, null, 2));
}
