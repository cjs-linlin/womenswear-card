import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';

const QR = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');

test('M5 validates published questions, atomically grants private contacts and isolates replay, revisions and visitors', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-leads-'));
  const filename = join(directory, 'test.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  let time = Date.now();
  const start = () => startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development', filename, adminToken, port: 0, now: () => time });
  let service = await start();
  const inspector = new DatabaseSync(filename);
  t.after(async () => {
    try {
      inspector.close();
      await service?.close();
    } finally {
      for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(filename + suffix, { force: true });
      await rmdir(directory);
    }
  });

  async function request(path, { method = 'GET', token, body, status = 200 } = {}) {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetchAsFixtureAdmin(service.url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = response.headers.get('content-type').includes('application/json')
      ? await response.json()
      : Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, status, method + ' ' + path + ' ' + (result.error?.code ?? ''));
    return result;
  }

  const admin = (path, body) => request(path, { method: 'POST', token: adminToken, body, status: 201 });
  async function setupMerchant(name, openId) {
    const { id } = await admin('/api/admin/merchants', { name });
    const { code } = await admin('/api/admin/merchants/' + id + '/invites');
    const { token } = await admin('/api/dev/sessions', { openId });
    await request('/api/dev/invite/redemptions', { token, method: 'POST', body: { code } });
    return (path, options = {}) => request('/api/merchants/' + id + path, { token, ...options });
  }

  const merchant = await setupMerchant('测试资料', 'lead-merchant-a');
  const otherMerchant = await setupMerchant('另一测试资料', 'lead-merchant-b');
  const contactPath = '/company/contact';
  const questionnairePath = '/company/questionnaire';
  const qr = await merchant('/media', { method: 'POST', body: { kind: 'image', data: QR.toString('base64') }, status: 201 });
  const contact = { name: '合成联系人', phone: '10123456789', address: '测试合成完整地址', qrMediaId: qr.id };
  await merchant(contactPath, { method: 'PUT', body: contact });
  await merchant('/company/profile', { method: 'PUT', body: { name: '测试资料', intro: { enabled: true, mediaIds: [qr.id] } } });
  const questions = (await merchant(questionnairePath)).questions;
  const template = await merchant('/cards/templates', {
    method: 'POST', body: { name: '测试名片来源', sections: { intro: { selected: true } } }, status: 201,
  });
  const templatePath = '/cards/templates/' + template.id;
  const card = await merchant(templatePath + '/publish', { method: 'POST' });
  const otherTemplate = await otherMerchant('/cards/templates', { method: 'POST', body: { name: '另一测试名片' }, status: 201 });
  const otherCard = await otherMerchant('/cards/templates/' + otherTemplate.id + '/publish', { method: 'POST' });
  const cardPath = '/api/cards/' + card.card;
  const publicContact = cardPath + '/contact';
  const qrPath = publicContact + '/qr';
  const otherPublicContact = '/api/cards/' + otherCard.card + '/contact';
  const createVisitor = () => request(cardPath + '/visitor', { method: 'POST', status: 201 });
  const publicBefore = await request(cardPath);

  const locked = { revision: card.revision, questions, contact: { locked: true, maskedPhone: '101****6789' } };
  assert.deepEqual(await request(publicContact), locked);
  assert.deepEqual(publicBefore.contact, locked.contact);
  for (const value of Object.values(contact)) assert.ok(!JSON.stringify(publicBefore).includes(value));
  await request(qrPath, { status: 401 });
  await request(cardPath + '/media/' + qr.id, { status: 404 });

  const { token } = await createVisitor();
  const { token: newRecipient } = await createVisitor();
  const tokenDigest = createHash('sha256').update(token).digest('hex');
  assert.equal(inspector.prepare('SELECT token_digest FROM card_visitors WHERE token_digest = ?').get(token), undefined);
  assert.equal(inspector.prepare('SELECT card FROM card_visitors WHERE token_digest = ?').get(tokenDigest).card, card.card);
  assert.deepEqual(await request(publicContact, { token }), locked);
  await request(qrPath, { token, status: 403 });
  await request(otherPublicContact, { token, status: 401 });
  await request(publicContact, { token: 'a'.repeat(43), status: 401 });

  const answers = { businessType: questions.find(({ id }) => id === 'businessType').options[0], requirement: '  合成留言内容  ', contact: '' };
  const body = { revision: card.revision, submissionKey: 'lead-m5-test-submit-1', answers };
  const submit = (payload, status = 200) => request(publicContact, { method: 'POST', token, body: payload, status });
  const leadCount = () => inspector.prepare('SELECT COUNT(*) AS total FROM card_leads').get().total;
  await request(publicContact, { method: 'POST', body, status: 401 });
  await submit({ ...body, revision: 'stale' }, 409);
  await submit({ ...body, answers: {} }, 400);
  await submit({ ...body, answers: { ...answers, businessType: 'invalid option' } }, 400);
  await submit({ ...body, answers: { ...answers, bad: '' } }, 400);
  await submit({ ...body, answers: { ...answers, requirement: 'a'.repeat(1001) } }, 400);
  assert.equal(leadCount(), 0);

  inspector.exec(`
    CREATE TRIGGER test_lead_rollback BEFORE INSERT ON card_contact_grants
    BEGIN SELECT RAISE(ABORT, 'synthetic grant write failure'); END
  `);
  await submit(body, 500);
  assert.equal(leadCount(), 0);
  assert.deepEqual(await request(publicContact, { token }), locked);
  inspector.exec('DROP TRIGGER test_lead_rollback');

  const unlocked = { ...locked, contact: { ...locked.contact, locked: false, ...contact } };
  const racingSubmissions = await Promise.all([submit(body), submit(body)]);
  assert.deepEqual(racingSubmissions, [unlocked, unlocked]);
  assert.deepEqual(await submit({ ...body, submissionKey: 'lead-m5-test-submit-2' }), unlocked);
  await submit({ ...body, answers: { ...answers, requirement: '不同内容' } }, 409);
  assert.equal(leadCount(), 1);
  const lead = inspector.prepare('SELECT answers, question_snapshot, revision_id FROM card_leads').get();
  assert.deepEqual(JSON.parse(lead.answers), { businessType: answers.businessType, requirement: '合成留言内容' });
  assert.deepEqual(JSON.parse(lead.question_snapshot), questions);
  assert.equal(lead.revision_id, card.revision);
  assert.deepEqual(await request(publicContact, { token }), unlocked);
  assert.deepEqual(await request(qrPath, { token }), QR);
  assert.deepEqual(await request(publicContact, { token: newRecipient }), locked);
  await request(qrPath, { token: newRecipient, status: 403 });

  const nextQuestions = questions.map((question) => question.id === 'requirement' ? { ...question, title: '新版需求题' } : question);
  const fabrics = { id: 'fabrics', title: '所需面料', type: 'multiple', required: true, placeholder: '', options: ['棉麻', '羊毛'] };
  nextQuestions.push(fabrics);
  await merchant(questionnairePath, {
    method: 'PUT', body: { questions: [...nextQuestions.slice(0, -1), { ...fabrics, options: ['棉麻', '棉麻'] }] }, status: 400,
  });
  await merchant(questionnairePath, { method: 'PUT', body: { questions: nextQuestions } });
  const nextContact = { ...contact, address: '新版测试地址' };
  await merchant(contactPath, { method: 'PUT', body: nextContact });
  assert.deepEqual(await request(publicContact, { token }), unlocked);
  assert.deepEqual(await request(cardPath), publicBefore);
  const sync = await merchant(templatePath + '/sync', { method: 'POST' });
  assert.equal(sync.updated, 1);
  assert.notEqual(sync.revision, card.revision);
  assert.deepEqual(await request(publicContact, { token }), { ...locked, revision: sync.revision, questions: nextQuestions });
  await submit(body, 409);
  const nextBody = { ...body, revision: sync.revision };
  await submit(nextBody, 400);
  await submit({ ...nextBody, answers: { ...answers, fabrics: '羊毛' } }, 400);
  await submit({ ...nextBody, answers: { ...answers, fabrics: ['羊毛', '无效选项'] } }, 400);
  await submit({ ...nextBody, answers: { ...answers, fabrics: ['羊毛', '羊毛'] } }, 400);
  const nextAnswer = { ...answers, fabrics: ['羊毛', '棉麻'] };
  const nextUnlocked = await submit({ ...nextBody, answers: nextAnswer });
  assert.equal(nextUnlocked.contact.address, nextContact.address);
  assert.deepEqual(await submit({ ...nextBody, answers: { ...nextAnswer, fabrics: ['棉麻', '羊毛'] } }), nextUnlocked);
  const nextLead = inspector.prepare('SELECT answers FROM card_leads WHERE revision_id = ?').get(sync.revision);
  assert.deepEqual(JSON.parse(nextLead.answers).fabrics, fabrics.options);
  assert.equal(leadCount(), 2);

  await service.close();
  inspector.prepare('DELETE FROM card_contact_revisions WHERE revision_id = ?').run(otherCard.revision);
  service = await start();
  assert.equal((await request(otherPublicContact)).contact.locked, true);
  assert.equal(inspector.prepare('SELECT card_name FROM card_contact_revisions WHERE revision_id = ?').get(otherCard.revision).card_name, otherTemplate.name);
  assert.equal((await request(publicContact, { token })).contact.address, nextContact.address);
  assert.deepEqual(await request(qrPath, { token }), QR);

  time += 7 * 24 * 60 * 60 * 1000;
  await request(publicContact, { token, status: 401 });
  await request(qrPath, { token, status: 401 });
  assert.equal((await request(publicContact)).contact.locked, true);
});
