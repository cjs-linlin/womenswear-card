import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';

const webhook = key => 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=' + key;

test('merchant WeCom settings verify a recipient before sending, persist encrypted, and isolate versions and merchants', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-wecom-'));
  const filename = join(directory, 'merchants.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  const key = randomBytes(32).toString('base64url');
  const firstAddress = webhook('synthetic-merchant-first-group');
  const newAddress = webhook('synthetic-merchant-replacement');
  const otherAddress = webhook('synthetic-merchant-other-group');
  const deliveries = [];
  let service;
  let allowTest = false;
  const wecomFetch = async (address, init) => {
    const { text: { content } } = JSON.parse(init.body);
    assert.equal(init.redirect, 'manual');
    deliveries.push({ address, content });
    return Response.json({ errcode: allowTest ? 0 : 40014, errmsg: firstAddress });
  };
  const start = (wecomEncryptionKey = key) => startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development',
    filename, adminToken, port: 0, wecomEncryptionKey, wecomFetch,
  });
  t.after(async () => {
    await service?.close();
    for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  service = await start();

  async function request(path, { token, method = 'GET', body, status = 200 } = {}) {
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetchAsFixtureAdmin(service.url + path, {
      headers, method, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, [method, path, result.error?.code].join(' '));
    assert.doesNotMatch(JSON.stringify(result), /qyapi\.weixin\.qq\.com|synthetic-merchant-(first|other|replacement)/);
    return result;
  }
  const admin = (path, options) => request(path, { token: adminToken, ...options });
  const login = async (openId) => (await admin('/api/dev/sessions', {
    method: 'POST', body: { openId }, status: 201,
  })).token;
  async function merchant(name, openId) {
    const { id } = await admin('/api/admin/merchants', { body: { name }, method: 'POST', status: 201 });
    const { code } = await admin('/api/admin/merchants/' + id + '/invites', { method: 'POST', status: 201 });
    const token = await login(openId);
    await request('/api/dev/invite/redemptions', { token, method: 'POST', body: { code } });
    const settingsPath = '/api/merchants/' + id + '/company/notifications';
    const call = (path, options) => request(path, { token: result.token, ...options });
    const result = {
      token, id, settingsPath, call,
      get: () => call(settingsPath),
      patch: (body, status) => call(settingsPath, { method: 'PUT', body, status }),
      test: (revision, status) => call(settingsPath + '/test', { method: 'POST', body: { revision }, status }),
    };
    return result;
  }

  async function makeCard(merchant, name) {
    const path = '/api/merchants/' + merchant.id + '/cards/templates';
    const template = await merchant.call(path, { method: 'POST', body: { name }, status: 201 });
    return '/api/cards/' + (await merchant.call(path + '/' + template.id + '/publish', { method: 'POST' })).card;
  }
  async function submit(card, requirement) {
    const { token } = await request(card + '/visitor', { method: 'POST', status: 201 });
    const { revision, questions } = await request(card + '/contact');
    const answers = { businessType: questions.find(question => question.id === 'businessType').options[0], requirement };
    const body = { revision, answers, submissionKey: randomBytes(18).toString('base64url') };
    const send = () => request(card + '/contact', { token, method: 'POST', body });
    const results = await Promise.all([send(), send()]);
    assert.ok(results.every(result => result.contact.locked === false));
  }
  const change = (config, extra) => ({
    mode: 'wecom', revision: config.revision, enabled: false, groupName: config.groupName, ...extra,
  });

  const first = await merchant('通知联调甲', 'wecom-notification-first');
  const other = await merchant('通知联调乙', 'wecom-notification-other');
  const initial = await first.get();
  assert.equal(initial.canBindWeCom, true);
  assert.equal(initial.mode, 'simulated');
  await first.patch(change(initial, { webhookUrl: 'https://example.invalid/robot' }), 400);
  assert.equal(deliveries.length, 0);
  const bound = await first.patch(change(initial, { webhookUrl: firstAddress, groupName: '联调群甲' }));
  assert.equal(bound.mode, 'wecom');
  assert.equal(bound.status, 'unverified');
  assert.equal(bound.enabled, false);
  assert.equal(deliveries.length, 0, 'saving a binding does not send a message');
  await first.patch(change(bound, { enabled: true }), 409);
  await first.patch({ groupName: '旧版访客端', enabled: true }, 409);
  await first.call(other.settingsPath, { method: 'PUT', body: change(bound, { webhookUrl: firstAddress }), status: 403 });
  await first.call(other.settingsPath + '/test', { method: 'POST', body: { revision: bound.revision }, status: 403 });
  await first.test(null, 409);
  assert.equal((await first.test(bound.revision)).lastTestResult, 'failed');
  await first.patch(change(bound, { enabled: true }), 409);

  const firstCard = await makeCard(first, '合成名片甲');
  await submit(firstCard, '绑定未开启时的需求');
  assert.equal((await first.get()).delivery.pending, 0);
  assert.equal(deliveries.length, 1, 'disabled notification does not dispatch leads');
  allowTest = true;
  assert.equal((await first.test(bound.revision)).lastTestResult, 'succeeded');
  assert.ok(deliveries.every(item => item.address === firstAddress && item.content.includes('测试')));
  const active = await first.patch(change(bound, { enabled: true }));
  assert.equal(active.enabled, true);
  await other.patch(change(await other.get(), { webhookUrl: otherAddress }));

  await service.close();
  service = await start();
  first.token = await login('wecom-notification-first');
  assert.equal((await first.get()).revision, active.revision);
  assert.ok(!(await readFile(filename)).includes(Buffer.from(firstAddress)), 'SQLite must not contain the plaintext address');

  await submit(firstCard, '需要核对一份资料');
  for (let i = 0; i < 100 && !(await first.get()).delivery.delivered; i += 1) await delay(25);
  assert.equal((await first.get()).delivery.delivered, 1);
  const lead = deliveries.filter(item => item.content.includes('需要核对一份资料'));
  assert.equal(lead.length, 1);
  assert.equal(lead[0].address, firstAddress);
  assert.match(lead[0].content, /合成名片甲/);
  const operations = await admin('/api/admin/operations');
  assert.equal(operations.notificationChannels.wecom.delivered, 1);
  assert.equal(operations.notificationChannels.simulated.delivered, 0);

  const replaced = await first.patch(change(active, { webhookUrl: newAddress, groupName: '联调新群甲' }));
  assert.equal(replaced.enabled, false);
  assert.equal(replaced.lastTestResult, null);
  await first.patch(change(active, { enabled: true }), 409);
  await first.test(active.revision, 409);
  await first.test(replaced.revision);
  assert.equal(deliveries.at(-1).address, newAddress);
  const reenabled = await first.patch(change(replaced, { enabled: true }));
  const paused = await first.patch(change(reenabled));
  assert.equal(paused.enabled, false);
  assert.equal(paused.lastTestResult, 'succeeded');
  await submit(firstCard, '暂停后的需求');
  assert.equal(deliveries.some(item => item.content.includes('暂停后的需求')), false);
});
