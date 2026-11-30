import { MerchantStoreError } from '../errors.mjs';

// Identical field rules to the local provider, without importing its media or
// database implementation. Saving is replacement, including omitted values.
export function createPlatformContactRules(defaults = {}) {
  const invalid = message => { throw new MerchantStoreError('invalid_platform_contact', 400, message); };
  function text(value, maximum, label) {
    if (typeof value !== 'string') invalid(`${label}格式不正确。`);
    const result = value.trim();
    if (Array.from(result).length > maximum || /[\x00-\x1f\x7f]/.test(result)) invalid(`${label}最多 ${maximum} 字。`);
    return result;
  }
  function fields(input) {
    const wechatId = text(input.wechatId ?? '', 64, '微信号');
    const phone = text(input.phone ?? '', 30, '联系电话');
    const note = text(input.note ?? '', 100, '引导说明');
    if (wechatId && !/^[A-Za-z0-9_-]+$/.test(wechatId)) invalid('微信号仅支持字母、数字、下划线和短横线。');
    if (phone && !/^\+?[0-9][0-9 ()-]{3,27}[0-9]$/.test(phone)) invalid('请填写有效的联系电话。');
    return { wechatId, phone, note };
  }
  const fallback = { wechatId: '', phone: '', note: '添加微信获取开通码' };
  for (const key of Object.keys(fallback)) {
    try { fallback[key] = fields({ [key]: defaults[key] ?? fallback[key] })[key]; }
    catch { /* Invalid optional defaults do not make contact unavailable. */ }
  }
  return Object.freeze({
    normalize(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)
        || Object.keys(input).some(key => !['wechatId', 'phone', 'qrAssetId', 'note'].includes(key))) {
        invalid('联系方式配置格式不正确。');
      }
      const values = fields(input);
      const qrAssetId = input.qrAssetId === undefined || input.qrAssetId === null || input.qrAssetId === ''
        ? null : text(input.qrAssetId, 128, '二维码');
      return { ...values, qrAssetId };
    },
    project(result, publicOnly = false) {
      const { wechatId, phone, note, qrAssetId = null } = result.saved
        ? result.contact : { ...fallback, qrAssetId: null };
      return { wechatId, phone,
        qrUrl: qrAssetId ? `/api/public/platform-contact/qr/${encodeURIComponent(qrAssetId)}` : '',
        note, ...(publicOnly ? {} : { qrAssetId }) };
    },
  });
}
