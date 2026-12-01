import { AsyncLocalStorage } from 'node:async_hooks';
import { MerchantStoreError, StorageConfigurationError } from '../errors.mjs';
import { createCardRules, snapshotFromSource, publicationIdentity, publicationFingerprint, templateSummary, templateDetail, publicProjection,
  pickerSearch, MAX_PRODUCT_SELECTION } from '../domain/cards.mjs';
import { createContentRules } from '../domain/content.mjs';
import { CONTENT_OPERATIONS } from './content-registry.mjs';
import { copyBusinessJson } from './business-bus.mjs';
import { isRuntimeJson, RUNTIME_CANONICAL_BYTES } from './runtime-registry.mjs';
import { runtimeError } from './runtime-errors.mjs';

const invalid = () => new MerchantStoreError('business_rpc_invalid', 400, '业务存储请求格式不正确。');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function handleValue(value) {
  if (!isRuntimeJson(value) || !value || Array.isArray(value) || Object.keys(value).some(key => !['operationId', 'issuedAtMs', 'expiresAtMs', 'intentHash'].includes(key))
    || !uuid.test(value.operationId) || !Number.isSafeInteger(value.issuedAtMs) || Math.abs(value.issuedAtMs) > 8_640_000_000_000_000
    || typeof value.intentHash !== 'string' || !/^[0-9a-f]{64}$/.test(value.intentHash)
    || value.expiresAtMs !== undefined && value.expiresAtMs !== value.issuedAtMs + 86400000) throw invalid();
  return Object.freeze({ operationId: value.operationId, issuedAtMs: value.issuedAtMs, intentHash: value.intentHash,
    ...(value.expiresAtMs === undefined ? {} : { expiresAtMs: value.expiresAtMs }) });
}

export function createProductionCardExtension(bus, { query } = {}) {
  if (!query || typeof bus?.callRuntime !== 'function') throw new StorageConfigurationError();
  if (query.capability !== undefined && (query.capability !== 'linear-v2'
    || !['ownerInput','templateDetail','templateSummaries','publicView','content'].every(name=>typeof query[name]==='function'))) throw new StorageConfigurationError();
  const rules = createCardRules(MerchantStoreError), contentRules = createContentRules(), operations = new AsyncLocalStorage();
  const publication = input => { const { id: ignored, ...template } = input.template; return snapshotFromSource(template, input.source); };
  async function prepare(merchantId, templateId, operation, seed = null) {
    if (!['publish', 'sync'].includes(operation)) throw invalid();
    const envelope = bus.newEnvelope();
    if (seed !== null && (!isRuntimeJson(seed) || Object.keys(seed).sort().join(',') !== 'issuedAtMs,operationId'
      || !uuid.test(seed.operationId) || !Number.isSafeInteger(seed.issuedAtMs))) throw invalid();
    if (query.capability === 'linear-v2') {
      const result = await bus.callRuntime('card_cards_v3_prepare', {merchantId,templateId,operation,
        operationId:seed?.operationId??envelope.requestId,issuedAtMs:seed?.issuedAtMs??envelope.issuedAtMs,
        revisionId:bus.id(envelope,'revision'),card:operation==='sync'?null:envelope.token});
      return handleValue({operationId:result.operationId,issuedAtMs:result.issuedAtMs,expiresAtMs:result.expiresAtMs,intentHash:result.intentHash});
    }
    const input = await query.ownerInput(merchantId, operation, templateId);
    let fingerprint = null;
    if (operation !== 'sync' || input.sentCount !== 0) {
      const value = publication(input), text = publicationIdentity(value.snapshot, value.contact, value.questions, value.cardName);
      if (Buffer.byteLength(text) > RUNTIME_CANONICAL_BYTES) throw invalid();
      fingerprint = publicationFingerprint(text);
    }
    const result = await bus.callRuntime('card_cards_v2_prepare', { merchantId, templateId, operation,
      operationId: seed?.operationId ?? envelope.requestId, issuedAtMs: seed?.issuedAtMs ?? envelope.issuedAtMs,
      expectedDataVersion: input.dataVersion, expectedTemplateVersion: input.templateVersion, fingerprint,
      revisionId: bus.id(envelope, 'revision'), card: operation === 'sync' ? null : envelope.token });
    return handleValue({ operationId: result.operationId, issuedAtMs: result.issuedAtMs, expiresAtMs: result.expiresAtMs, intentHash: result.intentHash });
  }
  const argsFor = (merchantId, templateId, operation, value) => {
    if (!['publish', 'sync'].includes(operation)) throw invalid();
    const handle = handleValue(value);
    return { merchantId, templateId, operation, operationId: handle.operationId, issuedAtMs: handle.issuedAtMs, intentHash: handle.intentHash };
  };
  const recover = (merchantId, templateId, operation, value) => bus.callRuntime('card_cards_v2_recover', argsFor(merchantId, templateId, operation, value));
  const abort = (merchantId, templateId, operation, value) => bus.callRuntime('card_cards_v2_abort', argsFor(merchantId, templateId, operation, value));
  async function commit(merchantId, templateId, operation) {
    const handle = operations.getStore() ?? await prepare(merchantId, templateId, operation);
    try { return await bus.callRuntime('card_cards_v2_commit', argsFor(merchantId, templateId, operation, handle)); }
    catch (error) {
      if (error instanceof MerchantStoreError && error.status >= 400 && error.status < 500) throw error;
      // Unknown outcomes are reconciled against this persisted intent only.
      // A prepared/unresolved result never starts a second publication.
      try { const state = await recover(merchantId, templateId, operation, handle); if (state.state === 'committed') return state.result; } catch { /* retain the original controlled failure */ }
      throw error;
    }
  }
  const methods = {
    async listTemplates(merchantId) {
      if (query.capability === 'linear-v2') return query.templateSummaries(merchantId);
      const items = [];
      for await (const input of query.templateInputs(merchantId)) items.push(templateSummary(input.template, publication(input).snapshot, input.sentCount));
      return { items };
    },
    async getTemplate(merchantId, templateId) {
      if (query.capability === 'linear-v2') return query.templateDetail(merchantId,templateId);
      const input = await query.ownerInput(merchantId, 'get', templateId); return templateDetail(input.template, input.source, publication(input).snapshot, input.sentCount);
    },
    async saveTemplate(merchantId, templateId, body) {
      const value = rules.normalizeTemplate(body), envelope = bus.newEnvelope();
      const result = await bus.callRuntime('card_cards_v2_template_write', { action: 'save', merchantId, id: templateId || bus.id(envelope, 'template'), create: !templateId, value }, { envelope });
      return methods.getTemplate(merchantId, result.id);
    },
    async refreshTemplate(merchantId, templateId) {
      const result = await bus.callRuntime('card_cards_v2_template_write', { action: 'refresh', merchantId, id: templateId }, { envelope: bus.newEnvelope() });
      return methods.getTemplate(merchantId, result.id);
    },
    async previewCard(merchantId, body) {
      const preview = async () => {
        const draft = rules.normalizeTemplate(copyBusinessJson(body), { draft: true });
        const input = await query.ownerInput(merchantId, 'preview', null, draft);
        const value = publication(input); return publicProjection(value.snapshot, value.contact);
      };
      return typeof query.withReadScope === 'function' ? query.withReadScope(preview) : preview();
    },
    publishCard: (merchantId, templateId) => commit(merchantId, templateId, 'publish'),
    syncCards: (merchantId, templateId) => commit(merchantId, templateId, 'sync'),
    async listPickerCategories(merchantId) {
      const items = await query.content(merchantId, 'category_counts', {}), total = await bus.read(CONTENT_OPERATIONS.uncategorized_count.name, { merchantId });
      return { items: total ? [...items, { id: '', name: '未分类', total }] : items };
    },
    async listPickerProductIds(merchantId, input) { const filter = contentRules.filter(pickerSearch(input), { exactCategory: true }); return { ids: (await query.content(merchantId, 'product_ids', { filter })).map(row => row.id) }; },
    async listPickerProducts(merchantId, input, body = {}) {
      const productIds = body.productIds === undefined ? undefined : rules.ids(body.productIds, MAX_PRODUCT_SELECTION, '内容'), selected = pickerSearch(input);
      return bus.read(CONTENT_OPERATIONS.products_list.name, { merchantId,
        filter: contentRules.filter(selected, { exactCategory: true, productIds }), page: contentRules.queryNumber(selected.page, 1, 1000000, '页码'), limit: contentRules.queryNumber(selected.limit, 20, 100, '每页数量') });
    },
    readPublishedCard: (card, version) => query.publicView('card', card, version),
    findPublishedProduct: (card, productId, version) => query.publicView('product', card, version, productId),
    findPublishedSectionItem: (card, section, itemId, version) => query.publicView('section', card, version, itemId, section),
  };
  const controls = Object.freeze({ prepare, recover, abort,
    runWithPublicationOperation(value, work) { if (typeof work !== 'function') throw invalid(); return operations.run(handleValue(value), work); },
    sweep: (limit = 100) => bus.callRuntime('card_runtime_v1_sweep', { limit }),
  });
  return Object.freeze({ methods: Object.freeze(methods), controls });
}
