import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { aiQuotaDate } from '../../src/server/storage/domain/mobile-ai.mjs';

const password = 'Synthetic-mobile-ai-2026!';
const jobA = 'mj-' + 'a'.repeat(32);
const jobB = 'mj-' + 'b'.repeat(32);
const jobC = 'mj-' + 'c'.repeat(32);
const code = expected => error => error?.code === expected;

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'mobile-ai-storage-'));
  const filename = join(directory, 'isolated.sqlite');
  let clock = Date.parse('2026-12-24T15:59:59.000Z'); // 23:59:59 in Asia/Shanghai
  let store = openLocalMerchantStore(filename, { now: () => clock, authMode: 'development' });
  t.after(async () => {
    store?.close();
    for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  const merchant = store.createMerchant('合成AI额度商家');
  await store.setMobileCredentials(merchant.id, { phone: '13800000001', password });
  const session = await store.mobileLogin({ phone: '13800000001', password });
  const other = store.createMerchant('合成AI额度商家B');
  await store.setMobileCredentials(other.id, { phone: '13900000002', password });
  const otherSession = await store.mobileLogin({ phone: '13900000002', password });
  return {
    get store() { return store; }, merchant, other, token: session.token, otherToken: otherSession.token,
    clock: () => clock, advance: ms => { clock += ms; },
    reopen() { store.close(); store = openLocalMerchantStore(filename, { now: () => clock, authMode: 'development' }); },
  };
}

test('AI quota is disabled by default, validates admin limits and persists across reopen', async t => {
  const f = await fixture(t);
  assert.equal(f.store.getMerchant(f.merchant.id).aiFlatDailyLimit, 0);
  assert.deepEqual(f.store.mobileGetAiQuota(f.token),
    { enabled: false, dailyLimit: 0, usedToday: 0, remainingToday: 0 });
  assert.throws(() => f.store.mobileReserveAiFlatJob(f.token), code('ai_quota_not_enabled'));
  for (const bad of [-1, 1000, 1.5, '5', true, null]) {
    assert.throws(() => f.store.updateMerchantConfig(f.merchant.id, { aiFlatDailyLimit: bad }), code('invalid_input'));
  }
  assert.equal(f.store.getMerchant(f.merchant.id).aiFlatDailyLimit, 0);
  const updated = f.store.updateMerchantConfig(f.merchant.id, { aiFlatDailyLimit: 2 });
  assert.equal(updated.aiFlatDailyLimit, 2);
  f.reopen();
  assert.equal(f.store.getMerchant(f.merchant.id).aiFlatDailyLimit, 2);
  assert.deepEqual(f.store.mobileGetAiQuota(f.token),
    { enabled: true, dailyLimit: 2, usedToday: 0, remainingToday: 2 });
  assert.deepEqual(f.store.mobileGetAiQuota(f.otherToken),
    { enabled: false, dailyLimit: 0, usedToday: 0, remainingToday: 0 });
});

test('AI reservations enforce daily limits, attach/release/refund idempotency and tenant isolation', async t => {
  const f = await fixture(t);
  f.store.updateMerchantConfig(f.merchant.id, { aiFlatDailyLimit: 2 });
  const first = f.store.mobileReserveAiFlatJob(f.token);
  assert.match(first.reservationId, /^[0-9a-f-]{36}$/);
  assert.equal(first.quotaDate, '2026-12-24');
  assert.deepEqual(first.quota, { enabled: true, dailyLimit: 2, usedToday: 1, remainingToday: 1 });
  const second = f.store.mobileReserveAiFlatJob(f.token);
  assert.deepEqual(second.quota, { enabled: true, dailyLimit: 2, usedToday: 2, remainingToday: 0 });
  assert.throws(() => f.store.mobileReserveAiFlatJob(f.token), code('ai_quota_exhausted'));

  // Attach binds a Studio job to a reservation; conflicts never move it to another row.
  const attached = f.store.mobileAttachAiFlatJob(f.token, first.reservationId, jobA);
  assert.equal(attached.jobId, jobA);
  assert.equal(attached.state, 'reserved');
  assert.deepEqual(f.store.mobileAttachAiFlatJob(f.token, first.reservationId, jobA),
    { ...attached, quota: { enabled: true, dailyLimit: 2, usedToday: 2, remainingToday: 0 } });
  assert.throws(() => f.store.mobileAttachAiFlatJob(f.token, second.reservationId, jobA), code('ai_job_conflict'));
  assert.throws(() => f.store.mobileAttachAiFlatJob(f.token, first.reservationId, jobB), code('ai_job_conflict'));
  const releaseAttached = f.store.mobileReleaseAiFlatJob(f.token, first.reservationId);
  assert.equal(releaseAttached.refunded, false);
  assert.deepEqual(releaseAttached.quota, { enabled: true, dailyLimit: 2, usedToday: 2, remainingToday: 0 });

  // Unattached reservation can be released once; retry is an idempotent no-op.
  const released = f.store.mobileReleaseAiFlatJob(f.token, second.reservationId);
  assert.equal(released.refunded, true);
  assert.deepEqual(released.quota, { enabled: true, dailyLimit: 2, usedToday: 1, remainingToday: 1 });
  const releasedAgain = f.store.mobileReleaseAiFlatJob(f.token, second.reservationId);
  assert.equal(releasedAgain.refunded, false);
  assert.throws(() => f.store.mobileAttachAiFlatJob(f.token, second.reservationId, jobB), code('ai_job_conflict'));
  assert.throws(() => f.store.mobileReleaseAiFlatJob(f.token, '00000000-0000-4000-8000-000000000000'), code('ai_reservation_not_found'));

  // Job lookup and failure refund are idempotent and restore quota.
  assert.deepEqual(f.store.mobileGetAiFlatJob(f.token, jobA),
    { jobId: jobA, reservationId: first.reservationId, quotaDate: '2026-12-24', state: 'reserved' });
  const refunded = f.store.mobileRefundAiFlatJob(f.token, jobA);
  assert.equal(refunded.refunded, true);
  assert.deepEqual(refunded.quota, { enabled: true, dailyLimit: 2, usedToday: 0, remainingToday: 2 });
  assert.equal(f.store.mobileRefundAiFlatJob(f.token, jobA).refunded, false);
  assert.equal(f.store.mobileGetAiFlatJob(f.token, jobA).state, 'refunded');
  assert.equal(f.store.mobileReleaseAiFlatJob(f.token, first.reservationId).refunded, false);

  // Cross-tenant access stays not found and never alters tenant A rows.
  for (const call of [
    () => f.store.mobileGetAiFlatJob(f.otherToken, jobA),
    () => f.store.mobileRefundAiFlatJob(f.otherToken, jobA),
  ]) assert.throws(call, code('ai_job_not_found'));
  for (const call of [
    () => f.store.mobileReleaseAiFlatJob(f.otherToken, first.reservationId),
    () => f.store.mobileAttachAiFlatJob(f.otherToken, first.reservationId, jobC),
  ]) assert.throws(call, code('ai_reservation_not_found'));
  assert.throws(() => f.store.mobileReserveAiFlatJob(f.otherToken), code('ai_quota_not_enabled'));
  assert.equal(f.store.mobileGetAiFlatJob(f.token, jobA).state, 'refunded');
});

test('AI quota resets at Asia/Shanghai midnight using fixed UTC boundaries', async t => {
  assert.equal(aiQuotaDate(Date.parse('2026-12-24T15:59:59.999Z')), '2026-12-24');
  assert.equal(aiQuotaDate(Date.parse('2026-12-24T16:00:00.000Z')), '2026-12-25');
  const f = await fixture(t);
  f.store.updateMerchantConfig(f.merchant.id, { aiFlatDailyLimit: 1 });
  const before = f.store.mobileReserveAiFlatJob(f.token);
  assert.equal(before.quotaDate, '2026-12-24');
  assert.throws(() => f.store.mobileReserveAiFlatJob(f.token), code('ai_quota_exhausted'));
  f.advance(1000); // 2026-12-25 00:00:00 Asia/Shanghai
  assert.deepEqual(f.store.mobileGetAiQuota(f.token),
    { enabled: true, dailyLimit: 1, usedToday: 0, remainingToday: 1 });
  const after = f.store.mobileReserveAiFlatJob(f.token);
  assert.equal(after.quotaDate, '2026-12-25');
  assert.deepEqual(after.quota, { enabled: true, dailyLimit: 1, usedToday: 1, remainingToday: 0 });
  assert.throws(() => f.store.mobileGetAiFlatJob(f.token, jobA), code('ai_job_not_found'));
});
