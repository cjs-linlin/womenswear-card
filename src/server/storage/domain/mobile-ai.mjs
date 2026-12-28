import { MerchantStoreError } from '../errors.mjs';

export const AI_FLAT_DAILY_LIMIT_MAX = 999;
export const AI_FLAT_QUOTA_TIME_ZONE = 'Asia/Shanghai';

export const aiQuotaNotEnabled = () => new MerchantStoreError('ai_quota_not_enabled', 403, '当前账号尚未开通 AI 平拍额度。');
export const aiQuotaExhausted = () => new MerchantStoreError('ai_quota_exhausted', 429, '今日 AI 平拍额度已用完，请明天再试。');
export const aiJobNotFound = () => new MerchantStoreError('ai_job_not_found', 404, 'AI 平拍任务不存在。');
export const aiReservationNotFound = () => new MerchantStoreError('ai_reservation_not_found', 404, 'AI 平拍预留不存在。');
export const aiJobConflict = () => new MerchantStoreError('ai_job_conflict', 409, 'AI 平拍任务状态已变化，请刷新后重试。');

export function validateAiFlatDailyLimit(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > AI_FLAT_DAILY_LIMIT_MAX) {
    throw new MerchantStoreError('invalid_input', 400, `每日 AI 平拍额度需为 0–${AI_FLAT_DAILY_LIMIT_MAX} 的整数。`);
  }
  return value;
}

// Calendar date in Asia/Shanghai (UTC+8), independent of host timezone.
export function aiQuotaDate(timeMs = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: AI_FLAT_QUOTA_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(Number(timeMs)));
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  if (!/^\d{4}$/.test(value.year || '') || !/^\d{2}$/.test(value.month || '') || !/^\d{2}$/.test(value.day || '')) {
    throw new Error('无法计算额度日期。');
  }
  return `${value.year}-${value.month}-${value.day}`;
}

export function aiQuotaSummary(dailyLimit, usedToday) {
  const limit = Number(dailyLimit) || 0;
  const used = Math.max(0, Number(usedToday) || 0);
  return { enabled: limit > 0, dailyLimit: limit, usedToday: used, remainingToday: Math.max(0, limit - used) };
}
