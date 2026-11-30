import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { createWeComWebhookSender } from '../../src/server/local-notifications.mjs';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';

const endpoints = {
  merchants: '/api/admin/merchants',
  sessions: '/api/dev/sessions',
  redemption: '/api/dev/invite/redemptions',
};

async function waitFor(predicate) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const result = await predicate();
    if (result) return result;
    await sleep(40);
  }
  assert.fail('Notification did not reach the expected state');
}

test('merchant group settings and customer notifications reach a local receiver without leaking credentials or duplicating submissions', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-notifications-'));
  const filename = join(directory, 'merchants.sqlite');
  const deliveries = [];
  let now = Date.now();
  let service;
  const receiver = createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const delivery = JSON.parse(Buffer.concat(chunks).toString());
      deliveries.push(delivery);
      const attempts = deliveries.filter(previous => previous.id === delivery.id).length;
      let outcome = 'delivered';
      if (delivery.kind === 'lead' && delivery.message.includes('模拟明确失败') && attempts === 1) outcome = 'retry';
      if (delivery.kind === 'lead' && delivery.message.includes('模拟结果未知')) outcome = 'unknown';
      if (delivery.kind === 'lead' && delivery.message.includes('模拟变更群')) outcome = 'retry';
      if (delivery.kind === 'test' && delivery.destination.groupName === '模拟测试失败群') outcome = 'failed';
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ outcome }));
    } catch {
      response.writeHead(400).end();
    }
  });
  t.after(async () => {
    try {
      await service?.close();
      if (receiver.listening) await new Promise(resolve => receiver.close(resolve));
    } finally {
      for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(filename + suffix, { force: true });
      await rmdir(directory);
    }
  });
  await new Promise((resolve, reject) => {
    receiver.once('error', reject);
    receiver.listen(0, '127.0.0.1', resolve);
  });
  const receiverUrl = 'http://127.0.0.1:' + receiver.address().port + '/wecom-mock';
  const admin = randomBytes(32).toString('base64url');
  const start = () => startLocalMerchantServer({ ...adminTestOptions(admin), authMode: 'development',
    filename, adminToken: admin, port: 0, now: () => now,
    async sendNotification({ signal, ...delivery }) {
      const response = await fetch(receiverUrl, {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(delivery),
      });
      return response.json();
    },
  });
  service = await start();

  async function doRequest(path, { method = 'GET', token, body, status = 200 } = {}) {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetchAsFixtureAdmin(service.url + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, [method, path, result.error?.code].join(' '));
    return result;
  }

  async function login(openId) {
    return (await doRequest(endpoints.sessions, { method: 'POST', token: admin, body: { openId }, status: 201 })).token;
  }

  async function createMerchant(openId, name) {
    const merchant = await doRequest(endpoints.merchants, { method: 'POST', token: admin, body: { name }, status: 201 });
    const { code } = await doRequest(endpoints.merchants + '/' + merchant.id + '/invites', {
      method: 'POST', token: admin, status: 201,
    });
    const token = await login(openId);
    await doRequest(endpoints.redemption, { method: 'POST', token, body: { code } });
    return { ...merchant, token, config: '/api/merchants/' + merchant.id + '/company/notifications' };
  }

  async function makeCard(merchant, name) {
    const templates = '/api/merchants/' + merchant.id + '/cards/templates';
    const template = await doRequest(templates, { method: 'POST', token: merchant.token, body: { name }, status: 201 });
    const published = await doRequest(templates + '/' + template.id + '/publish', { method: 'POST', token: merchant.token });
    return '/api/cards/' + published.card;
  }

  async function visitorSubmission(cardPath, requirement, contact) {
    const { token } = await doRequest(cardPath + '/visitor', { method: 'POST', status: 201 });
    const { revision, questions } = await doRequest(cardPath + '/contact');
    const selected = questions.find(question => question.id === 'businessType').options[0];
    const answers = { businessType: selected, requirement };
    const submissionKey = randomBytes(18).toString('base64url');
    if (contact) answers.contact = contact;
    return () => doRequest(cardPath + '/contact', {
      method: 'POST', token, body: { revision, submissionKey, answers },
    });
  }

  const first = await createMerchant('notification-store-a', '测试通知账号 A');
  const second = await createMerchant('notification-store-b', '测试通知账号 B');
  const firstCard = await makeCard(first, '本地名片甲');
  const secondCard = await makeCard(second, '本地名片乙');
  const settings = (merchant) => doRequest(merchant.config, { token: merchant.token });
  const save = (merchant, groupName, enabled = true) => doRequest(merchant.config, {
    method: 'PUT', token: merchant.token, body: { enabled, groupName },
  });
  const testNotification = (merchant, status = 200) => doRequest(merchant.config + '/test', {
    method: 'POST', token: merchant.token, status,
  });
  assert.equal((await settings(first)).status, 'unconfigured');
  await testNotification(first, 409);
  await doRequest(first.config, { status: 401 });
  await doRequest(second.config, { token: first.token, status: 403 });
  await doRequest(second.config + '/test', { method: 'POST', token: first.token, status: 403 });
  await doRequest(first.config, {
    method: 'PUT', token: first.token, body: { enabled: true, groupName: '测试', webhook: 'invalid-local-injection' },
    status: 400,
  });

  assert.equal((await save(first, '模拟接收甲')).status, 'unverified');
  const verified = await testNotification(first);
  assert.equal(verified.mode, 'simulated');
  assert.equal(verified.status, 'verified');
  assert.equal(verified.lastTestResult, 'succeeded');
  assert.equal(verified.delivery.delivered, 0);
  assert.ok(verified.lastTestAt);
  assert.equal(deliveries[0].kind, 'test');
  assert.match(deliveries[0].message, /合成测试消息/);
  assert.equal(deliveries[0].destination.groupName, '模拟接收甲');
  assert.doesNotMatch(JSON.stringify(verified), /bindingId|merchantId|message|webhook/i);
  assert.equal((await save(first, '模拟接收甲')).status, 'verified');

  await save(second, '模拟测试失败群');
  const failed = await testNotification(second);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.lastTestResult, 'failed');

  const firstSend = await visitorSubmission(firstCard, '模拟明确失败，再重试', undefined);
  const parallel = await Promise.all([firstSend(), firstSend()]);
  assert.ok(parallel.every(result => result.contact.locked === false), 'delivery retry must not block the customer grant');
  await waitFor(() => deliveries.find(item => item.kind === 'lead' && item.message.includes('模拟明确失败')));
  const firstLead = deliveries.find(item => item.kind === 'lead' && item.message.includes('模拟明确失败'));
  assert.match(firstLead.message, /测试通知账号 A/);
  assert.match(firstLead.message, /本地名片甲/);
  assert.match(firstLead.message, /联系方式：未填写/);
  assert.match(firstLead.message, /未填写/);
  assert.equal(firstLead.destination.groupName, '模拟接收甲');
  assert.equal((await settings(first)).delivery.pending, 1);

  await service.close();
  service = undefined;
  now += 4000;
  service = await start();
  first.token = await login('notification-store-a');
  second.token = await login('notification-store-b');
  await waitFor(async () => (await settings(first)).delivery.delivered === 1);
  assert.equal(deliveries.filter(item => item.id === firstLead.id).length, 2, 'explicit temporary failure should retry once using the same id');

  const uncertain = await visitorSubmission(firstCard, '模拟结果未知', 'synthetic-id');
  await uncertain();
  await waitFor(async () => (await settings(first)).delivery.unknown === 1);
  const unknown = deliveries.find(item => item.kind === 'lead' && item.message.includes('模拟结果未知'));
  assert.match(unknown.message, /synthetic-id/);
  now += 30_000;
  const secondSend = await visitorSubmission(secondCard, '账号乙合成需求', null);
  await secondSend();
  await waitFor(async () => (await settings(second)).delivery.delivered === 1);
  assert.equal(deliveries.filter(item => item.id === unknown.id).length, 1, 'unknown outcomes must never auto-retry');
  assert.equal(deliveries.find(item => item.message.includes('账号乙合成需求')).destination.groupName, '模拟测试失败群');

  const cancellation = await visitorSubmission(firstCard, '模拟变更群', null);
  await cancellation();
  await waitFor(() => deliveries.find(item => item.message.includes('模拟变更群')));
  const oldJob = deliveries.find(item => item.message.includes('模拟变更群'));
  const changed = await save(first, '新模拟接收群');
  assert.equal(changed.status, 'unverified');
  assert.equal(changed.delivery.pending, 0);
  assert.equal(changed.delivery.delivered, 1);
  now += 30_000;
  await testNotification(first);
  assert.equal(deliveries.filter(item => item.id === oldJob.id).length, 1);
  assert.ok(deliveries.filter(item => item.destination.groupName === '新模拟接收群').every(item => item.kind === 'test'));

  await save(second, '模拟测试失败群', false);
  const disabled = await visitorSubmission(secondCard, '关闭后只保存需求', null);
  await disabled();
  assert.equal((await settings(second)).status, 'unconfigured');
  assert.equal(deliveries.filter(item => item.message.includes('关闭后只保存需求')).length, 0);
});

test('notification worker caps actual attempts per configuration window and shares expiry across reopen', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-notification-rate-'));
  const filename = join(directory, 'merchants.sqlite');
  let time = Date.now();
  const open = () => openLocalMerchantStore(filename, { now: () => time });
  let store = open();
  try {
    const merchant = store.createMerchant('通知频率测试');
    store.saveNotificationSettings(merchant.id, { enabled: true, groupName: '本机模拟群' });
    for (let index = 0; index < 20; index += 1) await store.testNotification(merchant.id);
    await assert.rejects(store.testNotification(merchant.id), { status: 429 });
    store.close();
    store = undefined;
    store = open();
    assert.equal(store.getNotificationSettings(merchant.id).status, 'verified');
    await assert.rejects(store.testNotification(merchant.id), { status: 429 });
    time += 60_000;
    assert.equal((await store.testNotification(merchant.id)).lastTestResult, 'succeeded');
  } finally {
    store?.close();
    for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  }
});

test('optional WeCom adapter sends only to the fixed webhook and suppresses ambiguous retries', async () => {
  const call = { destination: { bindingId: 'binding-version', merchantId: 'local-merchant' }, message: '合成测试', signal: AbortSignal.timeout(1000) };
  const source = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=synthetic-not-a-real-key';
  const attempts = [];
  let webhook = source;
  let response = new Response(JSON.stringify({ errcode: 0 }));
  const send = createWeComWebhookSender({
    async getWebhook(binding, merchant) {
      assert.equal(binding, call.destination.bindingId);
      assert.equal(merchant, call.destination.merchantId);
      return webhook;
    },
    async fetchImpl(url, options) {
      attempts.push({ url, options });
      if (response instanceof Error) throw response;
      return response;
    },
  });
  assert.deepEqual(await send(call), { outcome: 'delivered' });
  assert.equal(attempts[0].url, source);
  assert.equal(attempts[0].options.redirect, 'manual');
  assert.deepEqual(JSON.parse(attempts[0].options.body), { msgtype: 'text', text: { content: call.message } });

  for (const bad of [
    'http://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=synthetic-not-a-real-key',
    'https://qyapi.weixin.qq.com@evilhypothetical.invalid/cgi-bin/webhook/send?key=synthetic-not-a-real-key',
    source + '&extra=value', source + '#fragment', source.replace('/send', '/wrong'),
  ]) {
    webhook = bad;
    assert.deepEqual(await send(call), { outcome: 'failed' });
  }
  assert.equal(attempts.length, 1);

  webhook = source;
  response = new Response(JSON.stringify({ errcode: 45009 }));
  assert.deepEqual(await send(call), { outcome: 'retry' });
  response = new Response(null, { status: 429 });
  assert.deepEqual(await send(call), { outcome: 'retry' });
  response = new Response(null, { status: 503 });
  assert.deepEqual(await send(call), { outcome: 'unknown' });
  response = Error('Timeout after send');
  assert.deepEqual(await send(call), { outcome: 'unknown' });
});
