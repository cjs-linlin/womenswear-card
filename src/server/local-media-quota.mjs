import { MerchantStoreError } from './storage/errors.mjs';
import { validateUi2MediaUpload } from './storage/cloudbase-pg/ui2-media-policy.mjs';

export const DEFAULT_MEDIA_LIMIT_BYTES = 500 * 1024 * 1024;

// SQLite serializes writers. Enforcing the aggregate at the actual BLOB write
// also covers callers which bypass uploadMedia; source links have no BLOB.
export function installLocalMediaQuota(database, { StoreError = MerchantStoreError, getMerchant } = {}) {
  if (!database.prepare('PRAGMA table_info(merchants)').all().some(row => row.name === 'media_limit_bytes')) {
    database.exec(`ALTER TABLE merchants ADD COLUMN media_limit_bytes INTEGER NOT NULL DEFAULT ${DEFAULT_MEDIA_LIMIT_BYTES} CHECK(media_limit_bytes >= 0)`);
  }
  const total = `(SELECT COALESCE(SUM(length(content)),0) FROM merchant_media WHERE merchant_id=NEW.merchant_id)
    +(SELECT COALESCE(SUM(length(content)),0) FROM merchant_media_posters WHERE merchant_id=NEW.merchant_id)`;
  for (const [table, key] of [['merchant_media', 'id'], ['merchant_media_posters', 'media_id']]) {
    for (const action of ['INSERT', 'UPDATE']) {
      const prior = action === 'UPDATE' ? `-COALESCE((SELECT length(content) FROM ${table} WHERE ${key}=OLD.${key} AND merchant_id=NEW.merchant_id),0)` : '';
      database.exec(`CREATE TRIGGER IF NOT EXISTS ui2_quota_${table}_${action.toLowerCase()} BEFORE ${action} ON ${table}
        BEGIN
          SELECT CASE WHEN typeof(NEW.content)<>'blob' OR length(NEW.content)<1 OR length(NEW.content)>18874368 THEN RAISE(ABORT,'UI2_MEDIA_BYTES_INVALID') END;
          SELECT CASE WHEN (${total}${prior}+length(NEW.content)) > (SELECT media_limit_bytes FROM merchants WHERE id=NEW.merchant_id)
            THEN RAISE(ABORT,'UI2_MEDIA_QUOTA_EXCEEDED') END;
        END;`);
    }
  }
  const mapError = error => {
    if (error?.message?.includes('UI2_MEDIA_QUOTA_EXCEEDED')) return new StoreError('quota_exceeded', 413, '媒体空间不足，请清理后重试。');
    if (error?.message?.includes('UI2_MEDIA_BYTES_INVALID')) return new StoreError('media_too_large', 413, '文件超过上传大小限制。');
    return error;
  };
  function getMediaUsage(merchantId) {
    getMerchant?.(merchantId);
    const merchant = database.prepare('SELECT media_limit_bytes AS limitBytes FROM merchants WHERE id=?').get(merchantId);
    if (!merchant) throw new StoreError('merchant_not_found', 404, '账号不存在。');
    const usedBytes = Number(database.prepare(`SELECT
      (SELECT COALESCE(SUM(length(content)),0) FROM merchant_media WHERE merchant_id=?)
      +(SELECT COALESCE(SUM(length(content)),0) FROM merchant_media_posters WHERE merchant_id=?) AS bytes`).get(merchantId, merchantId).bytes);
    return { usedBytes, reservedBytes: 0, limitBytes: merchant.limitBytes, availableBytes: Math.max(0, merchant.limitBytes - usedBytes), reliable: true };
  }
  function setMediaLimit(merchantId, limitBytes) {
    if (!Number.isSafeInteger(limitBytes) || limitBytes < 1) throw new StoreError('invalid_input', 400, '媒体空间额度无效。');
    getMerchant?.(merchantId);
    const result = database.prepare('UPDATE merchants SET data_version=data_version+CASE WHEN media_limit_bytes<>? THEN 1 ELSE 0 END,media_limit_bytes=? WHERE id=?').run(limitBytes, limitBytes, merchantId);
    if (!result.changes) throw new StoreError('merchant_not_found', 404, '账号不存在。');
    return getMediaUsage(merchantId);
  }
  function wrapUploadMedia(uploadMedia) {
    return (merchantId, input) => {
      validateUi2MediaUpload(input);
      try { return uploadMedia(merchantId, input); } catch (error) { throw mapError(error); }
    };
  }
  return Object.freeze({ getMediaUsage, setMediaLimit, wrapUploadMedia, mapError });
}
