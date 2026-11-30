import { MerchantStoreError } from '../errors.mjs';
import { createCardRules, snapshotFromSource, canonicalJson, publicationIdentity, publicationFingerprint,
  templateSummary, templateDetail, publicProjection, pickerSearch, MAX_PRODUCT_SELECTION } from '../domain/cards.mjs';
import { createContentRules } from '../domain/content.mjs';
import { CONTENT_OPERATIONS } from './content-registry.mjs';
import { CARD_OPERATIONS } from './card-registry.mjs';
export { CARD_OPERATIONS, CARD_RPC_DESCRIPTORS } from './card-registry.mjs';

const rules = createCardRules(MerchantStoreError);
const contentRules = createContentRules();
const invalid = () => new MerchantStoreError('business_rpc_invalid', 400, '业务存储请求格式不正确。');

export function createCardExtension(bus) {
  const read = (operation, args) => bus.read(CARD_OPERATIONS[operation].name, args);
  const write = (operation, args, envelope) => bus.write(CARD_OPERATIONS[operation].name, args, { envelope });
  async function inputs(merchantId, mode, templateId = null, draft = null) {
    return (await read('owner_inputs', { merchantId, mode, templateId, draft })).items;
  }
  function publication(input) {
    const { id: ignored, ...template } = input.template;
    const result = snapshotFromSource(template, input.source);
    if (canonicalJson(result) !== canonicalJson(input.publication)) throw invalid();
    return result;
  }
  async function publish(merchantId, templateId, sync) {
    const envelope = bus.newEnvelope();
    // Keep prepared bytes stable for an explicit same-envelope replay after an
    // unknown transport outcome. Only the definite pre-write source conflict
    // permits one fresh source read; transport failures never regenerate args.
    const material = typeof bus.memo === 'function'
      ? bus.memo(envelope, `cards:${sync ? 'sync' : 'publish'}:${merchantId}:${templateId}`, () => ({ args: null, conflicts: 0, uncertain: false }))
      : { args: null, conflicts: 0, uncertain: false };
    for (;;) {
      if (!material.args) {
        const [input] = await inputs(merchantId, sync ? 'sync' : 'publish', templateId);
        if (sync && input.sentCount === 0) return { updated: 0, revision: null };
        const current = publication(input);
        const canonicalText = publicationIdentity(current.snapshot, current.contact, current.questions, current.cardName);
        material.args = { merchantId, templateId, expectedDataVersion: input.dataVersion,
          expectedTemplateVersion: input.templateVersion, canonicalText, fingerprint: publicationFingerprint(canonicalText),
          revisionId: bus.id(envelope, 'revision'), ...(sync ? {} : { card: envelope.token }) };
      }
      try { return await write(sync ? 'sync' : 'publish', material.args, envelope); }
      catch (error) {
        const rejected = error instanceof MerchantStoreError && Number.isInteger(error.status) && error.status >= 400 && error.status < 500;
        if (!rejected) material.uncertain = true;
        // A later source conflict cannot prove that an earlier unknown attempt
        // did not commit. Once uncertain, preserve the original bytes forever.
        if (error?.code !== 'business_source_changed' || material.uncertain || material.conflicts >= 1) throw error;
        material.conflicts += 1;
        material.args = null;
      }
    }
  }
  async function publicView(kind, card, version, id = null, section = null) {
    return (await read('public_view', { kind, card, version: version ?? null, id, section })).value;
  }
  const methods = {
    async listTemplates(merchantId) {
      const rows = await inputs(merchantId, 'list');
      return { items: rows.map(input => templateSummary(input.template, publication(input).snapshot, input.sentCount)) };
    },
    async getTemplate(merchantId, templateId) {
      const [input] = await inputs(merchantId, 'get', templateId);
      return templateDetail(input.template, input.source, publication(input).snapshot, input.sentCount);
    },
    async saveTemplate(merchantId, templateId, body) {
      const value = rules.normalizeTemplate(body);
      const envelope = bus.newEnvelope();
      return await write('template_save', { merchantId, id: templateId || bus.id(envelope, 'template'), create: !templateId, value }, envelope);
    },
    async refreshTemplate(merchantId, templateId) {
      return await write('template_refresh', { merchantId, id: templateId }, bus.newEnvelope());
    },
    async previewCard(merchantId, body) {
      const draft = rules.normalizeTemplate(body, { draft: true });
      const [input] = await inputs(merchantId, 'preview', null, draft);
      const { snapshot, contact } = publication(input);
      return publicProjection(snapshot, contact);
    },
    publishCard: (merchantId, templateId) => publish(merchantId, templateId, false),
    syncCards: (merchantId, templateId) => publish(merchantId, templateId, true),
    async listPickerCategories(merchantId) {
      const items = await bus.read(CONTENT_OPERATIONS.category_counts.name, { merchantId });
      const total = await bus.read(CONTENT_OPERATIONS.uncategorized_count.name, { merchantId });
      return { items: total ? [...items, { id: '', name: '未分类', total }] : items };
    },
    async listPickerProducts(merchantId, query, body = {}) {
      const productIds = body.productIds === undefined ? undefined : rules.ids(body.productIds, MAX_PRODUCT_SELECTION, '内容');
      const selected = pickerSearch(query);
      const page = contentRules.queryNumber(selected.page, 1, 1000000, '页码');
      const limit = contentRules.queryNumber(selected.limit, 20, 100, '每页数量');
      const filter = contentRules.filter(selected, { exactCategory: true, productIds });
      return await bus.read(CONTENT_OPERATIONS.products_list.name, { merchantId, filter, page, limit });
    },
    async listPickerProductIds(merchantId, query) {
      const filter = contentRules.filter(pickerSearch(query), { exactCategory: true });
      return { ids: await bus.read(CONTENT_OPERATIONS.product_ids.name, { merchantId, filter }) };
    },
    readPublishedCard: (card, version) => publicView('card', card, version),
    findPublishedProduct: (card, productId, version) => publicView('product', card, version, productId),
    findPublishedSectionItem: (card, section, itemId, version) => publicView('section', card, version, itemId, section),
    async readPublishedMedia(card, mediaId, version, poster = false) {
      const { ref } = await read('media_ref', { card, mediaId, version: version ?? null, poster });
      const { bytes, contentType } = await bus.readBlob(ref);
      if (!Buffer.isBuffer(bytes)) throw invalid();
      return { contentType, bytes: bytes.length, content: bytes };
    },
    getPublishedLeadContext: (card, expectedRevision = null) => read('lead_context', { card, expectedRevision }),
  };
  return Object.freeze({ methods: Object.freeze(methods) });
}
