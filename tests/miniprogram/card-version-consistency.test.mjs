import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { sceneFixture } from './scene-fixture.mjs';
import { mountPage, event, until, installWx, deferred } from './scene-harness.mjs';
import { resolveUiConfig } from '../../src/server/local-ui-config.mjs';

const ANSWERS = { businessType: '了解资料', requirement: '保留的有效草稿', contact: '合成联络' };
async function guest(t, mode) {
  const f = await sceneFixture(t), owner = await f.create('merchant');
  await f.patch(owner.merchant.id, { uiConfig: { contact: { questionnaireMode: mode } } });
  const seeded = await f.seed(owner);
  const network = f.bridge();
  const page = mountPage('pages/card/index.js');
  await page.onLoad({ card: seeded.published.card });
  t.after(() => page.onUnload());
  const setMode = async next => {
    await f.patch(owner.merchant.id, { uiConfig: { contact: { questionnaireMode: next } } });
    return owner.request(`/cards/templates/${seeded.template.id}/sync`, { method: 'POST' });
  };
  return { ...f, ...seeded, owner, page, network, setMode };
}

test('L/M: foreground off→required publication sync refreshes the entire card before showing the required entry', async t => {
  const f = await guest(t, 'off');
  const next = await f.setMode('required');
  assert.notEqual(next.revision, f.published.revision);
  // No onShow: the visitor has stayed in the foreground since the old off publication.
  f.page.selectTab(event({ tab: 'contact' }));
  await until(() => !f.page.data.contactLoading && f.page.data.contact !== null);
  assert.equal(f.page.data.contactError, '');
  assert.equal(f.page.data.card.revision, next.revision);
  assert.equal(f.page.data.contactRevision, next.revision);
  assert.equal(f.page.data.uiConfig.contact.questionnaireMode, 'required');
  assert.equal(f.page.data.contact.locked, true);
  f.page.revealContact();
  assert.equal(f.page.data.questionnaireOpen, true);
  assert.equal(f.network.calls.some(call => call.path.startsWith('/api/merchants/')), false);
  assert.equal(f.inspector.prepare('SELECT COUNT(*) AS n FROM card_leads').get().n, 0);
});

test('L/N: a foreground stale submission refreshes once, keeps compatible answers and requires a fresh explicit submission', async t => {
  const f = await guest(t, 'required');
  f.page.selectTab(event({ tab: 'contact' }));
  await f.page.refreshContact();
  f.page.revealContact();
  for (const [id, value] of Object.entries(ANSWERS)) f.page.setQuestionAnswer(id, value);
  await f.patch(f.owner.merchant.id, { uiConfig: { tabs: { company: '新的发布标题' } } });
  const next = await f.owner.request(`/cards/templates/${f.template.id}/sync`, { method: 'POST' });
  await f.page.submitQuestionnaire();
  assert.equal(f.page.data.card.revision, next.revision);
  assert.equal(f.page.data.contactRevision, next.revision);
  assert.equal(f.page.data.contact.locked, true);
  assert.equal(f.page.data.questionnaireOpen, true);
  assert.equal(f.page.data.answers.requirement, ANSWERS.requirement);
  assert.match(f.page.data.questionnaireError, /更新.*确认/);
  assert.equal(f.inspector.prepare('SELECT COUNT(*) AS n FROM card_leads').get().n, 0);
  assert.equal(f.network.calls.filter(call => new URL('http://isolated' + call.path).pathname.endsWith('/contact') && call.method === 'POST').length, 1);
  await f.page.submitQuestionnaire();
  assert.equal(f.page.data.contact.locked, false);
  assert.equal(f.inspector.prepare('SELECT COUNT(*) AS n FROM card_leads').get().n, 1);
});

test('L/M: stale required→off submissions refresh out of the questionnaire without making another POST', async t => {
  const f = await guest(t, 'required');
  f.page.selectTab(event({ tab: 'contact' })); await f.page.refreshContact();
  f.page.revealContact();
  for (const [id, value] of Object.entries(ANSWERS)) f.page.setQuestionAnswer(id, value);
  const next = await f.setMode('off');
  assert.notEqual(next.revision, f.published.revision);
  await f.page.submitQuestionnaire();
  assert.equal(f.page.data.card.revision, next.revision);
  assert.equal(f.page.data.contactRevision, next.revision);
  assert.equal(f.page.data.uiConfig.contact.questionnaireMode, 'off');
  assert.equal(f.page.data.questionnaireOpen, false);
  assert.equal(f.page.data.contact.locked, false);
  assert.deepEqual(f.page.data.questions, []);
  const before = f.network.calls.length;
  f.page.revealContact(); await f.page.submitQuestionnaire();
  assert.equal(f.network.calls.length, before);
  assert.equal(f.inspector.prepare('SELECT COUNT(*) AS n FROM card_leads').get().n, 0);
});

test('N: contact and QR endpoints reject an explicitly stale revision before returning any newer contact', async t => {
  const f = await guest(t, 'optional');
  const path = '/api/cards/' + f.published.card;
  const visitor = await f.http(path + '/visitor', { method: 'POST', status: 201 });
  await f.http(path + '/contact', { method: 'POST', token: visitor.token,
    body: { revision: f.published.revision, submissionKey: 'isolated_old_grant_123', answers: ANSWERS } });
  const next = await f.setMode('required');
  assert.equal((await f.http(path + '/contact?v=' + f.published.revision, { token: visitor.token, status: 409 })).error.code, 'card_revision_changed');
  assert.equal((await f.http(path + '/contact/qr?v=' + f.published.revision, { token: visitor.token, status: 409 })).error.code, 'card_revision_changed');
  const current = await f.http(path + '/contact?v=' + next.revision, { token: visitor.token });
  assert.equal(current.contact.locked, true);
  assert.equal((await f.http(path)).uiConfig.contact.questionnaireMode, 'required');
  await f.http(path + '/contact/qr?v=' + next.revision, { token: visitor.token, status: 403 });
});

test('P: content details use their own names or scene-specific fallbacks while whole-card preview remains distinct', async t => {
  const f = await guest(t, 'off');
  const product = mountPage('pages/catalog/product.js');
  product.getOpenerEventChannel = () => ({ once: (name, callback) => callback({
    merchantId: f.owner.merchant.id, sessionToken: f.owner.session.token, id: f.product.id, mode: 'view', uiConfig: resolveUiConfig('personal'),
  }), emit() {} });
  product.onLoad(); await until(() => !product.data.loading);
  assert.equal(product.data.pageTitle, f.product.name);
  product.edit(); assert.equal(product.data.pageTitle, '编辑内容');
  product.inputName(event({}, '  尚未保存的作品  ')); product.preview();
  assert.equal(product.data.pageTitle, '尚未保存的作品');
  product.setData({ draft: { ...product.data.draft, name: '   ' } }); product.switchMode('view');
  assert.equal(product.data.pageTitle, '内容详情', 'owner detail context has no reliable sceneType, so the fallback stays neutral');
  product.setData({ uiConfig: resolveUiConfig('merchant') }); product.switchMode('view');
  assert.equal(product.data.pageTitle, '内容详情');
  const wholeCard = await readFile(new URL('../../src/miniprogram/pages/card/index.wxml', import.meta.url), 'utf8');
  assert.ok(wholeCard.includes("previewName || '预览名片'"));
  product.onUnload();
});

test('L: a contact reply from another effective revision triggers bounded reconciliation and filters incompatible draft answers', async t => {
  installWx(t, () => ({}));
  const page = mountPage('pages/card/index.js');
  page.live = true; page.cardToken = 'z'.repeat(43); page.data.mode = 'guest';
  const company = { name: '合成资料', intro: { enabled: false, mediaIds: [] },
    services: { enabled: false, items: [] }, series: { enabled: false, items: [] },
    cases: { enabled: false, items: [] }, qualifications: { enabled: false, items: [] } };
  const projection = revision => ({ card: page.cardToken, revision, company, products: [], assets: [], contact: { locked: true }, uiConfig: resolveUiConfig('merchant') });
  page.applyProjection(projection('old-version'));
  page.setData({ selectedTab: 'contact', questionnaireOpen: true,
    questions: [
      { id: 'stable', type: 'text' }, { id: 'removed', type: 'text' }, { id: 'choice', type: 'select' },
      { id: 'multi', type: 'multiple' }, { id: 'changedType', type: 'select' },
    ],
    answers: { stable: '保留文本', removed: '应删除', choice: '旧选项', multi: ['仍可选', '已删除'], changedType: '曾经选项' } });
  let projections = 0, contacts = 0;
  page.getProjection = async () => { projections += 1; return projection('new-version'); };
  page.readContact = async () => { contacts += 1; return { revision: 'new-version', contact: { locked: true }, questions: [
    { id: 'stable', type: 'text', title: '仍适用', options: [] },
    { id: 'choice', type: 'select', title: '新选项', options: ['新选项'] },
    { id: 'multi', type: 'multiple', title: '多选', options: ['仍可选', '新增'] },
    { id: 'changedType', type: 'text', title: '含义已改变', options: [] },
  ] }; };
  await page.refreshContact();
  assert.equal(projections, 1);
  assert.equal(contacts, 2);
  assert.equal(page.data.card.revision, 'new-version');
  assert.deepEqual(page.data.answers, { stable: '保留文本', multi: ['仍可选'] });
  assert.equal(page.data.questionnaireOpen, true);
  assert.match(page.data.questionnaireError, /更新.*确认/);
  assert.equal(page.data.contactLoading, false);
});

function isolatedPage() {
  const page = mountPage('pages/card/index.js');
  page.live = true; page.cardToken = 'y'.repeat(43); page.data.mode = 'guest';
  const company = { name: '合成资料', intro: { enabled: false, mediaIds: [] },
    services: { enabled: false, items: [] }, series: { enabled: false, items: [] },
    cases: { enabled: false, items: [] }, qualifications: { enabled: false, items: [] } };
  const projection = (revision, mode = 'required') => ({ card: page.cardToken, revision, company, products: [], assets: [],
    contact: { locked: mode === 'required' }, uiConfig: resolveUiConfig('merchant', { contact: { questionnaireMode: mode } }) });
  page.applyProjection(projection('old-version'));
  return { page, projection };
}

test('L: repeated concurrent sync stops after one reconciliation and remains retryable', async t => {
  installWx(t, () => ({}));
  const { page, projection } = isolatedPage();
  let contacts = 0, projections = 0;
  page.getProjection = async () => { projections += 1; return projection('second-version'); };
  page.readContact = async () => { contacts += 1; return { revision: 'third-version', questions: [], contact: { locked: false, phone: '不可显示' } }; };
  await page.refreshContact();
  assert.equal(projections, 1); assert.equal(contacts, 2);
  assert.equal(page.data.contact, null);
  assert.equal(page.data.contactLoading, false);
  assert.match(page.data.contactError, /更新/);
  page.getProjection = async () => { projections += 1; return projection('third-version'); };
  await page.refreshContact();
  assert.equal(page.data.card.revision, 'third-version');
  assert.equal(page.data.contactError, '');
});

test('L/N: a QR version conflict clears its old unlocked display and reconciles before another private download', async t => {
  installWx(t, () => ({}));
  const { page, projection } = isolatedPage();
  page.applyProjection(projection('old-version', 'optional'));
  page.setData({ contact: { locked: false, phone: '旧公开电话', qrMediaId: 'old-qr' }, contactRevision: 'old-version' });
  let requestedPath, contacts = 0;
  page.downloadGuestMedia = async path => { requestedPath = path; const error = new Error('版本改变'); error.status = 409; throw error; };
  page.getProjection = async () => projection('new-version');
  page.readContact = async scope => {
    contacts += 1;
    if (scope.revision !== 'new-version') { const error = new Error('版本改变'); error.status = 409; throw error; }
    return { revision: 'new-version', questions: [], contact: { locked: true } };
  };
  await page.loadContactQr();
  assert.match(requestedPath, /\/contact\/qr\?v=old-version$/);
  assert.equal(page.data.card.revision, 'new-version');
  assert.equal(page.data.contact.locked, true);
  assert.equal(page.data.contactQrSrc, '');
});

test('L/N: a late successful old POST cannot unlock a newer publication or mark its questionnaire submitted', async t => {
  installWx(t, () => ({}));
  const { page, projection } = isolatedPage();
  page.setData({ selectedTab: 'contact', questionnaireOpen: true, contactRevision: 'old-version',
    questions: [{ id: 'q', title: '填写内容', type: 'text', options: [], required: true }], answers: { q: '原答案' } });
  const delayed = deferred();
  page.submitGuestContact = () => delayed.promise;
  const submitting = page.submitQuestionnaire();
  page.applyProjection(projection('new-version'), { refreshContact: false });
  delayed.resolve({ revision: 'old-version', questions: [], contact: { locked: false, phone: '迟到的旧电话' } });
  await submitting;
  assert.equal(page.data.card.revision, 'new-version');
  assert.equal(page.data.contact, null);
  assert.equal(page.data.contactSubmitted, false);
  assert.equal(page.data.contactSubmitting, false);
  assert.equal(page.data.contactQrSrc, '');
  assert.equal(page.data.answers.q, '原答案');
});

test('L/N: contact GET and automatic QR downloads share one recovery budget across the entire interaction', async t => {
  installWx(t, () => ({}));
  const { page, projection } = isolatedPage();
  page.applyProjection(projection('r0', 'optional'), { refreshContact: false });
  page.setData({ selectedTab: 'contact' });
  let currentRevision = 'r0', qrRequests = 0, projections = 0, contacts = 0;
  page.getProjection = async () => { projections += 1; return projection(currentRevision, 'optional'); };
  page.readContact = async scope => {
    contacts += 1;
    if (scope.revision !== currentRevision) { const error = new Error('名片已更新'); error.status = 409; throw error; }
    return { revision: currentRevision, questions: [], contact: { locked: false, phone: '合成电话', qrMediaId: 'qr' } };
  };
  page.downloadGuestMedia = async () => {
    qrRequests += 1; currentRevision = 'r' + qrRequests;
    if (qrRequests >= 6) page.live = false; // Only prevents a pre-fix infinite microtask loop; it cannot satisfy the assertions.
    const error = new Error('名片已更新'); error.status = 409; throw error;
  };
  await page.refreshContact();
  await until(() => !page.live || !!page.data.contactError);
  assert.equal(page.live, true, 'the product must stop retries without the test-only guard');
  assert.equal(qrRequests, 2);
  assert.equal(projections, 1);
  assert.equal(contacts, 2);
  assert.equal(page.data.contactLoading, false);
  assert.equal(page.data.contact, null);
  assert.match(page.data.contactError, /更新频繁.*重试/);
});

test('L: a late gallery-image failure from the old revision cannot place an error on its replacement', async t => {
  installWx(t, () => ({}));
  const { page, projection } = isolatedPage(), delayed = deferred();
  page.setData({ companyView: { services: [{ media: [{ id: 'old-image', kind: 'image' }] }] } });
  page.ensureMedia = () => delayed.promise;
  const reading = page.changeCompanyItemMedia({ currentTarget: { dataset: { section: 'services', index: 0 } }, detail: { current: 0 } });
  page.applyUpdatedPublication(projection('new-version'), { refreshContact: false });
  delayed.reject(new Error('old image request failed'));
  await reading;
  assert.equal(page.data.card.revision, 'new-version');
  assert.equal(page.data.mediaError, '');
});
