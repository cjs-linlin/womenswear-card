import { createContentRules } from '../domain/content.mjs';
import { CONTENT_OPERATIONS } from './content-registry.mjs';

export function createContentExtension(bus) {
  const rules = createContentRules();
  const merchant = value => rules.requiredText(value, 128, '账号 ID');
  const read = (operation, args) => bus.read(CONTENT_OPERATIONS[operation].name, args);
  const write = (operation, args, envelope = bus.newEnvelope()) => bus.write(CONTENT_OPERATIONS[operation].name, args, { envelope });
  const writingRules = envelope => createContentRules({ makeId: label => bus.id(envelope, label) });
  const methods = {
    getCompany(merchantId) { return read('company_get', { merchantId: merchant(merchantId) }); },
    saveCompany(merchantId, input) { return write('company_save', { merchantId: merchant(merchantId), company: rules.company(input) }); },
    getProfile(merchantId) { return read('profile_get', { merchantId: merchant(merchantId) }); },
    saveProfile(merchantId, body) {
      const envelope = bus.newEnvelope();
      return write('profile_save', { merchantId: merchant(merchantId), profile: writingRules(envelope).profile(body) }, envelope);
    },
    getContact(merchantId) { return read('contact_get', { merchantId: merchant(merchantId) }); },
    saveContact(merchantId, body) { return write('contact_save', { merchantId: merchant(merchantId), contact: rules.contact(body) }); },
    getQuestionnaire(merchantId) { return read('questionnaire_get', { merchantId: merchant(merchantId) }); },
    saveQuestionnaire(merchantId, body) {
      const envelope = bus.newEnvelope();
      return write('questionnaire_save', { merchantId: merchant(merchantId), questionnaire: writingRules(envelope).questionnaire(body) }, envelope);
    },
    listTerms(merchantId, type) { return read('terms_list', { merchantId: merchant(merchantId), type }); },
    saveTerm(merchantId, type, termId, value) {
      const name = rules.termName(type, value), envelope = bus.newEnvelope();
      return write('term_save', { merchantId: merchant(merchantId), type, termId: termId || null, id: termId || bus.id(envelope, 'term'), name }, envelope);
    },
    deleteTerm(merchantId, type, termId) { return write('term_delete', { merchantId: merchant(merchantId), type, termId }); },
    listProducts(merchantId, query, options) {
      const page = rules.queryNumber(query.page, 1, 1000000, '页码');
      const limit = rules.queryNumber(query.limit, 20, 100, '每页数量');
      return read('products_list', { merchantId: merchant(merchantId), filter: rules.filter(query, options), page, limit });
    },
    getProduct(merchantId, productId) { return read('product_get', { merchantId: merchant(merchantId), productId }); },
    saveProduct(merchantId, productId, body) {
      const product = rules.product(body), envelope = bus.newEnvelope();
      return write('product_save', { merchantId: merchant(merchantId), productId: productId || null, id: productId || bus.id(envelope, 'product'), product }, envelope);
    },
    setProductArchived(merchantId, productId, archived) {
      if (typeof archived !== 'boolean') rules.invalid('内容状态不正确。');
      return write('product_archive', { merchantId: merchant(merchantId), productId, archived });
    },
    listProductIds(merchantId, query, options) { return read('product_ids', { merchantId: merchant(merchantId), filter: rules.filter(query, options) }); },
    listSelectedProducts(merchantId, categoryId, productIds, limit) {
      return read('selected_products', { merchantId: merchant(merchantId), categoryId: productIds.length ? rules.id(categoryId, '分类', false) : '', productIds, limit: Math.min(limit ?? productIds.length, productIds.length) });
    },
    listCategoryCounts(merchantId) { return read('category_counts', { merchantId: merchant(merchantId) }); },
    countUncategorizedProducts(merchantId) { return read('uncategorized_count', { merchantId: merchant(merchantId) }); },
  };
  return Object.freeze({ methods: Object.freeze(methods) });
}
