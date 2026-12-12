import { randomBytes, randomUUID } from 'node:crypto';
import { adminWrite, batchInput, pagination, previewInput, previewDigest, shape, writeDigest, stableProductId, invalid, adminCatalogInput } from '../domain/admin-content.mjs';
import { CONTENT_RPC_DESCRIPTORS } from './content-registry.mjs';
import { createContentRules } from '../domain/content.mjs';
import { createUi2ContentRules } from './ui2-content-rules.mjs';
import { validateUiConfigV2 } from '../../local-ui-config.mjs';
import { ui2Read, ui2Command } from './ui2-client.mjs';
import { MerchantStoreError } from '../errors.mjs';
import { createCardRules } from '../domain/cards.mjs';

export const UI2_ADMIN_READ_OPERATIONS = Object.freeze(['admin.content.get', 'admin.batch.status', 'admin.audit', 'preview.read', 'preview.media', 'admin.catalog']);
export const UI2_ADMIN_COMMAND_OPERATIONS = Object.freeze(['admin.content.save', 'admin.unbind', 'preview.create', 'preview.revoke', 'admin.tag.save']);
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (v, required, optional = []) => object(v) && required.every(k => Object.hasOwn(v, k)) && Object.keys(v).every(k => [...required, ...optional].includes(k));
const count = v => Number.isSafeInteger(v) && v >= 0;
const receipt = v => keys(v, ['saved', 'requestKey', 'dataVersion'], ['id', 'clientItemId']) && v.saved === true && count(v.dataVersion)
  && typeof v.requestKey === 'string' && (!Object.hasOwn(v, 'id') || typeof v.id === 'string') && (!Object.hasOwn(v, 'clientItemId') || typeof v.clientItemId === 'string');
export function validateUi2AdminResult(op, value) {
  if (!UI2_ADMIN_READ_OPERATIONS.includes(op) && !UI2_ADMIN_COMMAND_OPERATIONS.includes(op)) return undefined;
  if (op === 'admin.tag.save') return keys(value, ['id','name']) && typeof value.id === 'string' && typeof value.name === 'string';
  if (op === 'admin.catalog') return keys(value, ['schemaVersion','dataVersion','uiConfig','mediaUsage','internalNote']) && value.schemaVersion === 2 && count(value.dataVersion) && object(value.uiConfig) && object(value.mediaUsage) && typeof value.internalNote === 'string'
    || CONTENT_RPC_DESCRIPTORS.find(row => row.name === 'card_content_v1_terms_list').validateResult(value)
    || CONTENT_RPC_DESCRIPTORS.find(row => row.name === 'card_content_v1_products_list').validateResult(value)
    || validateUi2AdminResult('preview.media', value);
  if (op === 'admin.content.save') return receipt(value);
  if (op === 'admin.unbind') return keys(value, ['unbound', 'identityCount']) && value.unbound === true && count(value.identityCount);
  if (op === 'preview.revoke') return keys(value, ['revoked']) && value.revoked === true;
  if (op === 'preview.create') return keys(value, ['id', 'draftVersion', 'expiresAt']) && typeof value.id === 'string' && count(value.draftVersion) && typeof value.expiresAt === 'string';
  if (op === 'preview.read') return keys(value, ['schemaVersion', 'draftVersion', 'expiresAt', 'snapshot']) && value.schemaVersion === 2 && count(value.draftVersion) && typeof value.expiresAt === 'string' && object(value.snapshot)
    && !['contact', 'privateContact', 'questions', 'internalNote'].some(k => Object.hasOwn(value.snapshot, k));
  if (op === 'preview.media') return keys(value, ['ref']) && keys(value.ref, ['bucket', 'objectKey', 'bytes', 'contentType', 'sha256'])
    && [value.ref.bucket, value.ref.objectKey, value.ref.contentType, value.ref.sha256].every(v => typeof v === 'string') && count(value.ref.bytes) && value.ref.bytes > 0;
  if (op === 'admin.batch.status') return keys(value, ['items']) && Array.isArray(value.items) && value.items.length <= 50
    && value.items.every(v => keys(v, ['requestKey', 'receipt']) && typeof v.requestKey === 'string' && (v.receipt === null || receipt(v.receipt)));
  if (op === 'admin.audit') return keys(value, ['items', 'total', 'nextCursor']) && count(value.total)
    && (value.nextCursor === null || Number.isSafeInteger(value.nextCursor) && value.nextCursor > 0)
    && Array.isArray(value.items) && value.items.length <= 100 && value.items.every(v => keys(v, ['id', 'action', 'merchantId', 'at'])
      && Number.isSafeInteger(v.id) && v.id > 0 && [v.action, v.merchantId, v.at].every(x => typeof x === 'string'));
  return keys(value, ['schemaVersion', 'dataVersion', 'company', 'profile', 'home', 'contact', 'questionnaire', 'uiConfig', 'mediaUsage', 'internalNote'])
    && value.schemaVersion === 2 && count(value.dataVersion) && typeof value.internalNote === 'string'
    && ['company', 'profile', 'home', 'contact', 'questionnaire', 'uiConfig', 'mediaUsage'].every(k => object(value[k]));
}

function commandInput(merchantId, body) {
  const rules = createContentRules(), home = createUi2ContentRules(), version = body.expectedDataVersion;
  switch (body.resource) {
    case 'company': return ['company.save', { expectedDataVersion: version, company: rules.company(body.payload) }];
    case 'profile': return ['profile.save', { expectedDataVersion: version, profile: rules.profile(body.payload) }];
    case 'contact': return ['contact.save', { contact: rules.contact(body.payload) }];
    case 'questionnaire': return ['questionnaire.save', { questionnaire: rules.questionnaire(body.payload) }];
    case 'home.module': shape(body.payload, ['moduleId', 'module']); return ['home.module.save', { moduleId: body.payload.moduleId, expectedDataVersion: version, module: home.module(body.payload.moduleId, body.payload.module) }];
    case 'home.layout': return ['home.layout.save', home.layout({ ...body.payload, expectedDataVersion: version })];
    case 'uiConfig': return ['config.save', { expectedDataVersion: version, config: validateUiConfigV2(body.payload) }];
    case 'product': {
      shape(body.payload, ['product'], ['productId']);
      const productId = body.payload.productId || null;
      return ['product.save', { productId, id: productId || stableProductId(merchantId, body.requestKey), product: rules.product(body.payload.product),
        preserveCategory: Boolean(productId && !Object.hasOwn(body.payload.product, 'categoryId')), tagOnly: body.payload.product.schemaVersion === 2 }];
    }
    case 'internalNote': shape(body.payload, ['text']); if (typeof body.payload.text !== 'string' || body.payload.text.length > 2000) invalid(); return ['internalNote.save', body.payload];
    case 'mediaLimit': shape(body.payload, ['limitBytes']); if (!Number.isSafeInteger(body.payload.limitBytes) || body.payload.limitBytes < 1) invalid(); return ['mediaLimit.save', body.payload];
  }
}

export function createUi2AdminExtension(bus) {
  const read = (op, merchantId, input = {}) => ui2Read(bus, op, merchantId, input);
  async function adminSaveContent(merchantId, input) {
    const body = adminWrite(input), [operation, payload] = commandInput(merchantId, body);
    return ui2Command(bus, 'admin.content.save', merchantId, { requestKey: body.requestKey, expectedDataVersion: body.expectedDataVersion,
      clientItemId: body.clientItemId ?? null, payloadHash: writeDigest(body), operation, payload });
  }
  return { methods: {
    async adminCatalog(merchantId, input) {
      const value = adminCatalogInput(input);
      if (value.kind === 'tag.save') return ui2Command(bus, 'admin.tag.save', merchantId, { name: value.name, id: randomUUID() });
      const result = await read('admin.catalog', merchantId, value);
      if (value.kind !== 'media') return result;
      const media = await bus.readBlob(result.ref);
      return { contentType: media.contentType, bytes: media.bytes.length, content: media.bytes };
    },
    adminGetContent: merchantId => read('admin.content.get', merchantId), adminSaveContent,
    async adminBatchContent(merchantId, input) {
      const items = [];
      for (const row of batchInput(input)) {
        try { items.push({ ...await adminSaveContent(merchantId, row), ok: true }); }
        catch (error) { if (!(error instanceof MerchantStoreError)) throw error; items.push({ clientItemId: row.clientItemId, requestKey: row.requestKey, ok: false,
          error: { code: error.code, status: error.status, message: error.message } }); }
      }
      return { items };
    },
    adminBatchStatus(merchantId, input) { shape(input, ['requestKeys']); if (!Array.isArray(input.requestKeys) || input.requestKeys.length > 50 || input.requestKeys.some(key => typeof key !== 'string' || key.length > 128)) invalid(); return read('admin.batch.status', merchantId, input); },
    adminUnbindMerchant(merchantId, input = {}) { shape(input, [], ['appId']); if (input.appId !== undefined && (typeof input.appId !== 'string' || !/^wx[0-9a-f]{16}$/.test(input.appId))) invalid(); return ui2Command(bus, 'admin.unbind', merchantId, { appId: input.appId ?? null }); },
    listAdminAudit(input) { const { merchantId, ...page } = pagination(input); return read('admin.audit', merchantId, page); },
    async createContentPreview(merchantId, input) {
      const body = previewInput(input), token = randomBytes(32).toString('base64url');
      const result = await ui2Command(bus, 'preview.create', merchantId, { ...body, template: createCardRules(MerchantStoreError).normalizeTemplate(body.template, { draft: true }), id: randomUUID(), tokenDigest: previewDigest(token) });
      return { ...result, token, url: `/api/content-previews/${token}` };
    },
    revokeContentPreview: (merchantId, id) => ui2Command(bus, 'preview.revoke', merchantId, { id }),
    readContentPreview: token => read('preview.read', null, { tokenDigest: previewDigest(token) }),
    async readContentPreviewMedia(token, mediaId, { poster = false } = {}) {
      const { ref } = await read('preview.media', null, { tokenDigest: previewDigest(token), mediaId, poster });
      const media = await bus.readBlob(ref);
      return { contentType: media.contentType, bytes: media.bytes.length, content: media.bytes };
    },
  } };
}
