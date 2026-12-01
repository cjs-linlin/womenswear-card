import { createContentRules } from '../domain/content.mjs';
import { StorageConfigurationError } from '../errors.mjs';

export function createProductionContentExtension(bus, { query } = {}) {
  if (!query || typeof query.content !== 'function' || query.capability !== undefined && query.capability !== 'linear-v2') throw new StorageConfigurationError();
  const rules = createContentRules();
  const merchant = value => rules.requiredText(value, 128, '账号 ID');
  const methods = {
    async listTerms(merchantId, type) { return { items: await query.content(merchant(merchantId), 'terms_list', { type }) }; },
    async listProductIds(merchantId, input, options) { return (await query.content(merchant(merchantId), 'product_ids', { filter: rules.filter(input, options) })).map(row => row.id); },
    listSelectedProducts(merchantId, categoryId, productIds, limit) {
      return query.content(merchant(merchantId), 'selected_products', { categoryId: productIds.length ? rules.id(categoryId, '分类', false) : '', productIds,
        limit: Math.min(limit ?? productIds.length, productIds.length) });
    },
    listCategoryCounts(merchantId) { return query.content(merchant(merchantId), 'category_counts', {}); },
  };
  return Object.freeze({ methods: Object.freeze(methods) });
}
