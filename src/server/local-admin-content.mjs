import { randomBytes, randomUUID } from 'node:crypto';
import { adminWrite, batchInput, pagination, previewInput, previewDigest, readonlyPreview, shape, writeDigest, invalid, adminCatalogInput } from './storage/domain/admin-content.mjs';
import { MerchantStoreError } from './storage/errors.mjs';

export function initializeLocalAdminContent(database) {
  if (!database.prepare('PRAGMA table_info(merchants)').all().some(row => row.name === 'internal_note'))
    database.exec("ALTER TABLE merchants ADD COLUMN internal_note TEXT NOT NULL DEFAULT ''");
  database.exec(`CREATE TABLE IF NOT EXISTS ui2_admin_requests (
    merchant_id TEXT NOT NULL REFERENCES merchants(id), request_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL, receipt TEXT NOT NULL, PRIMARY KEY(merchant_id,request_key));
    CREATE TABLE IF NOT EXISTS ui2_content_previews (
      id TEXT PRIMARY KEY, token_digest TEXT NOT NULL UNIQUE, merchant_id TEXT NOT NULL REFERENCES merchants(id),
      data_version INTEGER NOT NULL, snapshot TEXT NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER);`);
}

export function localAdminContent(database, { transaction, now, store, operations, quota }) {
  const conflict = () => { throw new MerchantStoreError('business_source_changed', 409, '资料已更新，请重新读取。'); };
  const currentVersion = merchantId => {
    store.getMerchant(merchantId);
    return Number(database.prepare('SELECT data_version FROM merchants WHERE id=?').get(merchantId).data_version);
  };
  function adminGetContent(merchantId) {
    const dataVersion = currentVersion(merchantId);
    return { schemaVersion: 2, dataVersion, company: store.getCompany(merchantId), profile: store.getProfile(merchantId),
      home: store.getHome(merchantId), contact: store.getContactV2(merchantId), questionnaire: store.getQuestionnaire(merchantId),
      uiConfig: store.getUiConfigV2(merchantId), mediaUsage: quota.getMediaUsage(merchantId),
      internalNote: database.prepare('SELECT internal_note AS note FROM merchants WHERE id=?').get(merchantId).note };
  }
  function adminSaveContent(merchantId, input) {
    const body = adminWrite(input), hash = writeDigest(body);
    return transaction(() => {
      currentVersion(merchantId);
      const previous = database.prepare('SELECT payload_hash AS hash,receipt FROM ui2_admin_requests WHERE merchant_id=? AND request_key=?').get(merchantId, body.requestKey);
      if (previous) {
        if (previous.hash !== hash) throw new MerchantStoreError('idempotency_conflict', 409, '请求标识已用于其他资料。');
        return JSON.parse(previous.receipt);
      }
      if (currentVersion(merchantId) !== body.expectedDataVersion) conflict();
      let result;
      switch (body.resource) {
        case 'company': result = store.saveCompany(merchantId, body.payload); break;
        case 'profile': result = store.saveProfile(merchantId, body.payload); break;
        case 'contact': result = store.saveContact(merchantId, body.payload); break;
        case 'questionnaire': result = store.saveQuestionnaire(merchantId, body.payload); break;
        case 'home.module': {
          shape(body.payload, ['moduleId', 'module']);
          result = store.saveHomeModule(merchantId, body.payload.moduleId, { expectedDataVersion: body.expectedDataVersion, module: body.payload.module }); break;
        }
        case 'home.layout': result = store.saveHomeLayout(merchantId, { ...body.payload, expectedDataVersion: body.expectedDataVersion }); break;
        case 'product': {
          shape(body.payload, ['product'], ['productId']);
          result = store.saveProduct(merchantId, body.payload.productId ?? null, body.payload.product); break;
        }
        case 'uiConfig': result = store.saveUiConfigV2(merchantId, { expectedDataVersion: body.expectedDataVersion, config: body.payload }, { administrator: true }); break;
        case 'internalNote': {
          shape(body.payload, ['text']);
          if (typeof body.payload.text !== 'string' || body.payload.text.length > 2000) invalid();
          database.prepare('UPDATE merchants SET internal_note=?,data_version=data_version+1 WHERE id=?').run(body.payload.text, merchantId); break;
        }
        case 'mediaLimit': {
          shape(body.payload, ['limitBytes']); quota.setMediaLimit(merchantId, body.payload.limitBytes); break;
        }
      }
      const receipt = { saved: true, requestKey: body.requestKey, dataVersion: currentVersion(merchantId),
        ...(body.clientItemId ? { clientItemId: body.clientItemId } : {}), ...(result?.id ? { id: result.id } : {}) };
      database.prepare('INSERT INTO ui2_admin_requests VALUES(?,?,?,?)').run(merchantId, body.requestKey, hash, JSON.stringify(receipt));
      operations.recordAdminOperation('content_saved', merchantId);
      return receipt;
    });
  }
  function adminBatchContent(merchantId, input) {
    return { items: batchInput(input).map(item => {
      try { return { ...adminSaveContent(merchantId, item), ok: true }; }
      catch (error) {
        if (!(error instanceof MerchantStoreError) && !Number.isInteger(error?.status)) throw error;
        return { clientItemId: item.clientItemId, requestKey: item.requestKey, ok: false,
          error: { code: error.code, status: error.status, message: error.message } };
      }
    }) };
  }
  function adminBatchStatus(merchantId, input) {
    shape(input, ['requestKeys']); currentVersion(merchantId);
    if (!Array.isArray(input.requestKeys) || input.requestKeys.length > 50 || input.requestKeys.some(key => typeof key !== 'string' || key.length > 128)) invalid();
    return { items: input.requestKeys.map(key => {
      const row = database.prepare('SELECT receipt FROM ui2_admin_requests WHERE merchant_id=? AND request_key=?').get(merchantId, key);
      return { requestKey: key, receipt: row ? JSON.parse(row.receipt) : null };
    }) };
  }
  function adminUnbindMerchant(merchantId, input = {}) {
    shape(input, [], ['appId']);
    if (input.appId !== undefined && (typeof input.appId !== 'string' || !/^wx[0-9a-f]{16}$/.test(input.appId))) invalid();
    return transaction(() => {
      store.getMerchant(merchantId);
      const params = input.appId ? [merchantId, input.appId] : [merchantId];
      const scope = `merchant_id=?${input.appId ? ' AND app_id=?' : ''}`;
      database.prepare(`UPDATE wechat_sessions SET revoked_at=? WHERE EXISTS(SELECT 1 FROM wechat_identities i
        WHERE i.app_id=wechat_sessions.app_id AND i.open_id=wechat_sessions.open_id AND ${scope.replace('merchant_id', 'i.merchant_id').replace('AND app_id', 'AND i.app_id')})`).run(now(), ...params);
      const count = database.prepare(`UPDATE wechat_identities SET merchant_id=NULL WHERE ${scope}`).run(...params).changes;
      if (!input.appId) database.prepare('DELETE FROM merchant_users WHERE merchant_id=?').run(merchantId);
      operations.recordAdminOperation('merchant_unbound', merchantId);
      return { unbound: true, identityCount: Number(count) };
    });
  }
  function createContentPreview(merchantId, input) {
    const body = previewInput(input);
    return transaction(() => {
      if (currentVersion(merchantId) !== body.expectedDataVersion) conflict();
      const snapshot = readonlyPreview(store.previewCard(merchantId, body.template));
      const token = randomBytes(32).toString('base64url'), id = randomUUID(), expiresAt = now() + body.ttlSeconds * 1000;
      database.prepare('INSERT INTO ui2_content_previews(id,token_digest,merchant_id,data_version,snapshot,expires_at) VALUES(?,?,?,?,?,?)')
        .run(id, previewDigest(token), merchantId, body.expectedDataVersion, JSON.stringify(snapshot), expiresAt);
      operations.recordAdminOperation('preview_created', merchantId);
      return { id, token, draftVersion: body.expectedDataVersion, expiresAt: new Date(expiresAt).toISOString(), url: `/api/content-previews/${token}` };
    });
  }
  function revokeContentPreview(merchantId, previewId) {
    return transaction(() => {
      store.getMerchant(merchantId);
      database.prepare('UPDATE ui2_content_previews SET revoked_at=coalesce(revoked_at,?) WHERE merchant_id=? AND id=?').run(now(), merchantId, previewId);
      operations.recordAdminOperation('preview_revoked', merchantId);
      return { revoked: true };
    });
  }
  function preview(token) {
    const row = database.prepare('SELECT * FROM ui2_content_previews WHERE token_digest=? AND revoked_at IS NULL AND expires_at>?').get(previewDigest(token), now());
    if (!row) throw new MerchantStoreError('preview_not_found', 404, '预览已失效。');
    store.getCompany(row.merchant_id);
    return row;
  }
  function readContentPreview(token) {
    const row = preview(token);
    return { schemaVersion: 2, draftVersion: row.data_version, expiresAt: new Date(row.expires_at).toISOString(), snapshot: JSON.parse(row.snapshot) };
  }
  function readContentPreviewMedia(token, mediaId, { poster = false } = {}) {
    const row = preview(token), snapshot = JSON.parse(row.snapshot), asset = snapshot.assets?.find(item => item.id === mediaId);
    if (!asset || poster && !asset.hasPoster) throw new MerchantStoreError('media_not_found', 404, '媒体文件不存在。');
    return poster ? store.getMediaPoster(row.merchant_id, mediaId) : store.getMedia(row.merchant_id, mediaId);
  }
  return { adminGetContent, adminSaveContent, adminBatchContent, adminBatchStatus, adminUnbindMerchant,
    adminCatalog(merchantId, input) {
      const value = adminCatalogInput(input); store.getMerchant(merchantId);
      if (value.kind === 'settings') return { schemaVersion: 2, dataVersion: currentVersion(merchantId), uiConfig: store.getUiConfigV2(merchantId), mediaUsage: quota.getMediaUsage(merchantId), internalNote: database.prepare('SELECT internal_note AS note FROM merchants WHERE id=?').get(merchantId).note };
      if (value.kind === 'tags') return store.listTerms(merchantId, 'tags');
      if (value.kind === 'tag.save') { const existing = store.listTerms(merchantId, 'tags').items.find(row => row.name.toLocaleLowerCase() === value.name.toLocaleLowerCase()); return existing || store.saveTerm(merchantId, 'tags', null, value.name); }
      if (value.kind === 'media') return value.poster ? store.getMediaPoster(merchantId, value.mediaId) : store.getMedia(merchantId, value.mediaId);
      return store.listProducts(merchantId, { page: String(value.page), limit: String(value.limit), q: value.q, archived: value.archived ? '1' : '0' });
    },
    createContentPreview, revokeContentPreview, readContentPreview, readContentPreviewMedia,
    listAdminAudit: input => operations.listAdminAudit(pagination(input)) };
}
