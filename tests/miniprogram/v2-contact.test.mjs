import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { installWx, mountComponent, setData, event, deferred, until } from './scene-harness.mjs';
const require = createRequire(import.meta.url);
const { contactData, contactMethods } = require('../../src/miniprogram/pages/card/contact.js');
const { visibleQuestions } = require('../../src/miniprogram/lib/questionnaire.js');
function page() {
  return { ...contactMethods, live: true, cardToken: 'synthetic-card', contactEpoch: Symbol(), setData,
    data: { ...structuredClone(contactData), mode: 'guest', uiConfig: { contact: { questionnaireMode: 'required' } },
      card: { schemaVersion: 2, revision: 'rev-one', company: { name: '合成商家' }, products: [{ id: 'p1', sku: ' C123 ', name: '款式一' }, { id: 'p2', sku: 'C124', name: '款式二' }] } },
    guestPath(suffix) { return '/api/cards/synthetic-card' + suffix; } };
}
const questions = [
  { id: 'customerName', title: '客户称呼', type: 'text', required: true, visible: true, options: [] },
  { id: 'contact', title: '手机 / 微信号', type: 'text', required: true, visible: true, options: [] },
  { id: 'hidden', title: '隐藏字段', type: 'text', required: true, visible: false, options: [] },
];
test('v2 visibility filters controls and validation while v1 published required rules stay intact', t => {
  installWx(t, () => ({})); const p = page();
  assert.equal(visibleQuestions(questions, 1).length, 3);
  p.applyContactResult({ revision: 'rev-one', questionnaireSchemaVersion: 2, contact: { locked: true }, questions });
  assert.deepEqual(p.data.questions.map(q => q.id), ['customerName', 'contact']);
  p.revealContact(); p.setQuestionAnswer('customerName', '合成称呼');
  return p.submitQuestionnaire().then(() => assert.match(p.data.questionnaireError, /手机/));
});
test('v1 optional contact still submits and a notification failure never undoes the persisted unlock', async t => {
  installWx(t, () => ({})); const p = page();
  p.applyContactResult({ revision: 'rev-one', questions: [{ id: 'contact', title: '联系方式', type: 'text', required: false, options: [] },
    { id: 'message', title: '留言', type: 'text', required: true, options: [] }], contact: { locked: true } });
  p.revealContact(); p.setQuestionAnswer('message', '合成留言');
  let body; p.submitGuestContact = async data => { body = data; return { revision: 'rev-one', questions: [], contact: { locked: false, phone: 'synthetic-phone' }, notification: { status: 'failed' } }; };
  await p.submitQuestionnaire(); assert.deepEqual(body.answers, { message: '合成留言' });
  assert.equal(p.data.contact.locked, false); assert.equal(p.data.contactSubmitted, true);
});
test('explicit inquiry can reopen the questionnaire after an earlier unlock without sending a lead automatically', t => {
  const { calls } = installWx(t, () => ({})); const p = page();
  p.applyContactResult({ revision: 'rev-one', questionnaireSchemaVersion: 2, questions, contact: { locked: false, phone: 'synthetic-phone' } }, true);
  p.setIntentProducts(['p2']); p.revealContact();
  assert.equal(p.data.questionnaireOpen, true); assert.deepEqual(p.data.intentProductIds, ['p2']); assert.equal(calls.length, 0);
});
test('questionnaire multiple-choice chips update answers and selected appearance on every tap', t => {
  installWx(t, () => ({})); const p = page();
  p.applyContactResult({ revision: 'rev-one', questionnaireSchemaVersion: 2, contact: { locked: true }, questions: [
    { id: 'purpose', title: '合作目的', type: 'multiple', required: false, visible: true, options: ['样衣咨询', '批发合作'] }, questions[1],
  ] });
  p.chooseQuestionTag(event({ id: 'purpose', value: '样衣咨询' }));
  assert.deepEqual(p.data.answers.purpose, ['样衣咨询']);
  assert.deepEqual(p.data.questions[0].checkboxOptions.map(option => option.checked), [true, false]);
  p.chooseQuestionTag(event({ id: 'purpose', value: '批发合作' }));
  assert.deepEqual(p.data.questions[0].checkboxOptions.map(option => option.checked), [true, true]);
  p.chooseQuestionTag(event({ id: 'purpose', value: '样衣咨询' }));
  assert.deepEqual(p.data.answers.purpose, ['批发合作']);
  assert.deepEqual(p.data.questions[0].checkboxOptions.map(option => option.checked), [false, true]);
});
test('locked card presentation drops all private fields and never substitutes phone for wechat', t => {
  installWx(t, () => ({})); const c = mountComponent('components/contact-card/index.js');
  // Properties observers sanitize before rendering even if a caller supplies an unsafe object.
  let definition; globalThis.Component = value => { definition = value; };
  delete require.cache[require.resolve('../../src/miniprogram/components/contact-card/index.js')];
  require('../../src/miniprogram/components/contact-card/index.js');
  definition.properties.view.observer.call(c, { locked: true, companyName: '合成品牌', phone: 'private-phone', address: 'private-address', wechatId: 'private-wechat', qrSrc: 'private-qr' });
  assert.deepEqual(c.data.cardView, { locked: true, companyName: '合成品牌', englishName: '', maskedPhone: '' });
  definition.properties.view.observer.call(c, { locked: false, phone: 'synthetic-phone', wechatId: '' });
  let copied = false; c.triggerEvent = () => { copied = true; }; c.copyWechat(); assert.equal(copied, false);
});
test('intent IDs are effective snapshot products and changing intent reissues idempotency key', async t => {
  installWx(t, () => ({})); const p = page();
  p.applyContactResult({ revision: 'rev-one', questionnaireSchemaVersion: 2, contact: { locked: true }, questions });
  p.revealContact(); p.setQuestionAnswer('customerName', '合成称呼'); p.setQuestionAnswer('contact', '合成联系');
  p.setIntentProducts(['p1', 'outside', 'p1']);
  assert.deepEqual(p.data.intentProductIds, ['p1']); assert.equal(p.data.intentProducts[0].sku, 'C123');
  const attempts = []; p.submitGuestContact = async body => { attempts.push(structuredClone(body)); throw new Error('synthetic-network-failure'); };
  await p.submitQuestionnaire(); await p.submitQuestionnaire();
  assert.equal(attempts[0].submissionKey, attempts[1].submissionKey);
  p.setIntentProducts(['p2']); await p.submitQuestionnaire();
  assert.notEqual(attempts[1].submissionKey, attempts[2].submissionKey);
  assert.deepEqual(attempts[2].intentProductIds, ['p2']); assert.equal('intentProducts' in attempts[2], false);
});
test('preview unlock reads owner contact and performs no lead POST or notification', async t => {
  const { calls } = installWx(t, call => ({ phone: '13800000000', wechatId: '', name: '合成联系' }));
  const p = page(); p.data.mode = 'preview'; p.previewContext = { merchantId: 'synthetic-owner', sessionToken: 'synthetic-session' };
  p.data.card.revision = 'preview'; p.applyContactResult({ revision: 'preview', questionnaireSchemaVersion: 2, questions, contact: { locked: true } });
  p.revealContact(); p.setQuestionAnswer('customerName', '合成称呼'); p.setQuestionAnswer('contact', '合成联系');
  await p.submitQuestionnaire();
  assert.equal(p.data.contact.locked, false); assert.equal(calls.length, 1); assert.equal(calls[0].method, 'GET');
  assert.match(calls[0].path, /company\/contact/); assert.equal(p.data.contactCardView.wechatId, '');
});
test('owner contact uses v2 wechat field and questionnaire saves forced contact plus real restricted mode CAS', async t => {
  let version = 3; const { calls } = installWx(t, call => {
    if (call.path.endsWith('/ui-config')) return { schemaVersion: 2, dataVersion: version, config: { contact: { questionnaireMode: 'required' } } };
    if (call.path.endsWith('/contact/mode')) return { schemaVersion: 2, dataVersion: ++version, config: { contact: { questionnaireMode: call.data.questionnaireMode } } };
    if (call.path.endsWith('/questionnaire')) { if (call.method === 'PUT') version++; return { schemaVersion: call.data?.schemaVersion || 1, questions: call.data?.questions || [{ id: 'contact', title: '联系方式', type: 'text', required: false, options: [] }] }; }
    return { name: '合成联系', phone: '13800000000', wechatId: '', ...(call.data || {}) };
  });
  const c = mountComponent('components/merchant-contact/index.js', { merchantId: 'synthetic-owner', sessionToken: 'synthetic-session', company: { name: '合成商家' } }); c.live = true;
  await c.loadContact(); c.editContact(); c.inputContact(event({ field: 'wechatId' }, 'separate-wechat')); await c.saveContact();
  assert.equal(calls.find(call => call.method === 'PUT').data.schemaVersion, 2);
  assert.equal(c.data.contact.wechatId, 'separate-wechat');
  c.editQuestions(); c.selectUnlockMode(event({ mode: 'off' })); await c.saveQuestions();
  const saved = calls.find(call => call.path.endsWith('/questionnaire') && call.method === 'PUT');
  const contact = saved.data.questions.find(q => q.id === 'contact');
  assert.equal(saved.data.schemaVersion, 2); assert.equal(contact.type, 'text'); assert.equal(contact.required, true); assert.equal(contact.visible, true);
  assert.equal(saved.data.questions.find(q => q.id === 'customerName').required, false);
  const mode = calls.find(call => call.path.endsWith('/contact/mode'));
  assert.deepEqual(mode.data, { expectedDataVersion: 4, questionnaireMode: 'off' }); assert.equal(c.data.savedMode, 'off');
  assert.equal(c.data.feedback, '');
});
test('owner QR media queue retries failed uploads and preserves the whole QR with measured compression', async t => {
  installWx(t, () => ({})); const c = mountComponent('components/merchant-contact/index.js', { merchantId: 'synthetic-owner', sessionToken: 'synthetic-session' }); c.live = true;
  t.after(() => c.mediaQueue?.dispose());
  let chosen, upload; wx.chooseMedia = options => { chosen = options; };
  const files = new Map([['/synthetic-qr', { width: 900, height: 900, type: 'png' }]]); const sizes = new Map([['/synthetic-qr', 600000]]); let compression;
  wx.getImageInfo = options => options.success(files.get(options.src));
  wx.getFileInfo = options => options.success({ size: sizes.get(options.filePath) });
  wx.createOffscreenCanvas = options => ({ ...options, createImage: () => ({ set src(value) { queueMicrotask(() => this.onload()); } }),
    getContext: () => ({ fillRect() {}, drawImage(...args) { compression = args.slice(1); } }) });
  wx.canvasToTempFilePath = options => { files.set('/small-qr', { width: 900, height: 900, type: 'jpeg' }); sizes.set('/small-qr', 1000); options.success({ tempFilePath: '/small-qr' }); };
  wx.env = { USER_DATA_PATH: '/isolated' };
  wx.getFileSystemManager = () => ({
    readFile(options) { options.success({ data: Uint8Array.from([0xff, 0xd8, 0xff]).buffer }); },
    copyFile(options) { files.set(options.destPath, { ...files.get(options.srcPath) }); sizes.set(options.destPath, sizes.get(options.srcPath)); options.success({}); },
    unlink() {},
  });
  wx.uploadFile = options => { upload = options; return { onProgressUpdate() {}, abort() {} }; };
  const pending = c.selectQr(); chosen.success({ tempFiles: [{ tempFilePath: '/synthetic-qr' }] });
  await until(() => Boolean(upload)); upload.fail({ errMsg: 'timeout' }); await pending;
  assert.equal(c.data.mediaJobs[0].state, 'failed'); assert.equal(c.data.uploading, false);
  const retry = c.retryMediaUpload({ detail: { id: c.data.mediaJobs[0].id } }); await until(() => c.data.mediaJobs[0].state === 'uploading');
  upload.success({ statusCode: 201, data: JSON.stringify({ id: 'synthetic-qr-id' }) }); await retry;
  assert.equal(c.data.mediaJobs.length, 0); assert.equal(c.data.draft.qrMediaId, 'synthetic-qr-id');
  assert.deepEqual(compression, [0, 0, 900, 900]); assert.ok(sizes.get('/small-qr') <= 300 * 1024);
});
test('notification mount only reads and toggle never carries a webhook or changes group binding', async t => {
  const settings = { mode: 'wecom', enabled: true, status: 'verified', revision: 'synthetic-binding', canBindWeCom: true, lastTestResult: 'succeeded', groupName: '合成群' };
  const { calls } = installWx(t, call => ({ status: 200, body: call.method === 'PUT' ? { ...settings, enabled: call.data.enabled } : settings }));
  const c = mountComponent('components/merchant-notification/index.js', { merchantId: 'synthetic-owner', sessionToken: 'synthetic-session' });
  c.lifetimes.attached.call(c); await until(() => !c.data.busy);
  assert.equal(calls.length, 1); assert.equal(calls[0].method, 'GET');
  await c.toggleDelivery(); assert.equal(calls.at(-1).data.enabled, false); assert.equal('webhookUrl' in calls.at(-1).data, false);
  assert.equal(c.data.config.groupName, '合成群'); assert.equal(calls.some(call => call.path.endsWith('/test')), false);
});
test('owner mode conflicts retain drafts and never retry or send notification tests implicitly', async t => {
  const { calls } = installWx(t, call => {
    if (call.path.endsWith('/questionnaire')) return { schemaVersion: 2, questions: call.data.questions };
    if (call.path.endsWith('/ui-config')) return { schemaVersion: 2, dataVersion: 8, config: { contact: { questionnaireMode: 'required' } } };
    if (call.path.endsWith('/contact/mode')) return { status: 409, body: { error: { message: 'synthetic-conflict' } } };
    throw new Error('Unexpected request');
  });
  const c = mountComponent('components/merchant-contact/index.js', { merchantId: 'synthetic-owner', sessionToken: 'synthetic-session' }); c.live = true;
  c.setData({ questions, savedMode: 'required' }); c.editQuestions(); c.selectUnlockMode(event({ mode: 'off' }));
  await c.saveQuestions();
  assert.equal(c.data.mode, 'editQuestions'); assert.equal(c.data.draftMode, 'off'); assert.match(c.data.draftError, /重新保存/);
  assert.equal(calls.filter(call => call.path.endsWith('/contact/mode')).length, 1);
  assert.equal(calls.some(call => call.path.includes('notifications')), false);
});
test('owner preserves customer name required and visible settings and permits changing its visibility', t => {
  installWx(t, () => ({})); const c = mountComponent('components/merchant-contact/index.js'); c.live = true;
  c.setData({ questions: [{ id: 'customerName', title: '称呼', type: 'text', required: false, visible: false, options: [] }, questions[1]] });
  c.editQuestions(); const index = c.data.draftQuestions.findIndex(question => question.id === 'customerName');
  assert.equal(c.data.draftQuestions[index].required, false); assert.equal(c.data.draftQuestions[index].visible, false);
  c.toggleQuestionVisible(event({ index })); assert.equal(c.data.draftQuestions[index].visible, true);
  const contact = c.data.draftQuestions.findIndex(question => question.id === 'contact');
  c.toggleQuestionVisible(event({ index: contact })); assert.equal(c.data.draftQuestions[contact].visible, true);
});
test('late owner and notification replies cannot cross an account or session change', async t => {
  const delayed = deferred(); installWx(t, async () => delayed.promise);
  const c = mountComponent('components/merchant-notification/index.js', { merchantId: 'synthetic-owner', sessionToken: 'old-session' }); c.live = true;
  const work = c.load(); c.setData({ sessionToken: 'new-session', busy: 'new-session-busy' });
  delayed.resolve({ mode: 'wecom', enabled: true, groupName: 'old-private-group' }); await work;
  assert.equal(c.data.config, null); assert.equal(c.data.busy, 'new-session-busy');
});
