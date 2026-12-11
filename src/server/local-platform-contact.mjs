import { randomUUID } from 'node:crypto';
import { detectMedia, IMAGE_BYTES } from './local-merchant-content.mjs';
import { validateUi2MediaUpload } from './storage/cloudbase-pg/ui2-media-policy.mjs';

// Merchant media has a mandatory merchant FK. Platform resources must not create
// a fake merchant or make an arbitrary merchant asset public.
export function initializeLocalPlatformContact(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS platform_media (
      id TEXT PRIMARY KEY NOT NULL,
      content_type TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      content BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS platform_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      wechat_id TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      qr_asset_id TEXT REFERENCES platform_media(id),
      note TEXT NOT NULL DEFAULT ''
    );
  `);
}

export function localPlatformContact(database, { transaction, StoreError, defaults }) {
  function invalid(message) { throw new StoreError('invalid_platform_contact', 400, message); }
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
  const environment = defaults ?? {
    wechatId: process.env.PLATFORM_WECHAT_ID ?? '',
    phone: process.env.PLATFORM_PHONE ?? '',
    note: process.env.PLATFORM_CONTACT_NOTE ?? '添加微信获取开通码',
  };
  const fallback = { wechatId: '', phone: '', note: '添加微信获取开通码' };
  for (const key of Object.keys(fallback)) {
    try { fallback[key] = fields({ [key]: environment[key] ?? fallback[key] })[key]; } catch { /* Ignore invalid optional environment defaults. */ }
  }
  function read() {
    const row = database.prepare('SELECT wechat_id AS wechatId, phone, qr_asset_id AS qrAssetId, note FROM platform_settings WHERE id = 1').get();
    return row ?? { ...fallback, qrAssetId: null };
  }
  function getPlatformContact({ publicOnly = false } = {}) {
    const { wechatId, phone, qrAssetId, note } = read();
    const qrUrl = qrAssetId ? `/api/public/platform-contact/qr/${encodeURIComponent(qrAssetId)}` : '';
    return { wechatId, phone, qrUrl, note, ...(publicOnly ? {} : { qrAssetId }) };
  }
  function savePlatformContact(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some(key => !['wechatId', 'phone', 'qrAssetId', 'note'].includes(key))) invalid('联系方式配置格式不正确。');
    const values = fields(input);
    const qrAssetId = input.qrAssetId === undefined || input.qrAssetId === null || input.qrAssetId === '' ? null : text(input.qrAssetId, 128, '二维码');
    return transaction(() => {
      if (qrAssetId && !database.prepare('SELECT id FROM platform_media WHERE id = ?').get(qrAssetId)) invalid('请选择已上传的平台二维码。');
      database.prepare(`INSERT INTO platform_settings (id, wechat_id, phone, qr_asset_id, note) VALUES (1, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET wechat_id = excluded.wechat_id, phone = excluded.phone, qr_asset_id = excluded.qr_asset_id, note = excluded.note`)
        .run(values.wechatId, values.phone, qrAssetId, values.note);
      return getPlatformContact();
    });
  }
  function uploadPlatformContactQr({ kind, bytes, data, contentType, posterBytes, sourceMediaId }) {
    if (kind !== 'image' || posterBytes !== undefined || sourceMediaId !== undefined) invalid('请选择二维码图片。');
    let raw = bytes;
    if (!Buffer.isBuffer(raw)) {
      if (typeof data !== 'string' || !data || data.length > Math.ceil(IMAGE_BYTES / 3) * 4) invalid('请选择不超过 5 MB 的二维码图片。');
      if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) invalid('图片数据格式不正确。');
      raw = Buffer.from(data, 'base64');
      if (raw.toString('base64') !== data) invalid('图片数据格式不正确。');
    }
    if (!raw.length || raw.length > IMAGE_BYTES) throw new StoreError('media_too_large', 413, '二维码图片不能超过 5 MB。');
    const type = detectMedia(raw);
    if (!type?.startsWith('image/') || (contentType && contentType !== type)) throw new StoreError('unsupported_media', 415, '请上传 JPEG、PNG、WebP 或 GIF 图片。');
    validateUi2MediaUpload({ schemaVersion: 2, kind: 'image', bytes: raw, contentType: type });
    const id = randomUUID();
    database.prepare('INSERT INTO platform_media (id, content_type, bytes, content) VALUES (?, ?, ?, ?)').run(id, type, raw.length, raw);
    return { id, kind: 'image', contentType: type, bytes: raw.length, previewUrl: `/api/admin/platform-contact/media/${id}` };
  }
  function getPlatformContactQr(id, { publicOnly = false } = {}) {
    // Only the currently saved QR can be read without an administrator session.
    if (publicOnly && read().qrAssetId !== id) throw new StoreError('media_not_found', 404, '二维码暂不可用。');
    const image = database.prepare('SELECT content_type AS contentType, bytes, content FROM platform_media WHERE id = ?').get(id);
    if (!image) throw new StoreError('media_not_found', 404, '二维码暂不可用。');
    return image;
  }
  return { getPlatformContact, savePlatformContact, uploadPlatformContactQr, getPlatformContactQr };
}
