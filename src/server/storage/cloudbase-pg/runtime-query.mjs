import { performance } from 'node:perf_hooks';
import { StorageConfigurationError } from '../errors.mjs';
import { canonicalJson, DETAIL_SECTIONS } from '../domain/cards.mjs';
import { CARD_RPC_DESCRIPTORS } from './card-registry.mjs';
import { isRuntimePage, isRuntimeCursor } from './runtime-registry.mjs';
import { runtimeError } from './runtime-errors.mjs';
import { createBackendUnavailableError } from './error-protocol.mjs';

const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const protocol = () => createBackendUnavailableError('protocol');
const c = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
function cursorAfter(dataset, next, previous) {
  if (!isRuntimeCursor(dataset, next) || next === null) return false;
  if (previous === null) return true;
  const compare = (a, b) => typeof a === 'number' ? Math.sign(a - b) : a === null ? b === null ? 0 : 1 : b === null ? -1 : c(a, b);
  for (let i = 0; i < next.length; i++) {
    const order = compare(next[i], previous[i]);
    if (!order) continue;
    const reverse = dataset === 'owner_templates' && i === 0
      || dataset === 'owner_products' && i > 0 || ['content_product_ids', 'content_selected_products'].includes(dataset);
    return reverse ? order < 0 : order > 0;
  }
  return false;
}
function unique(items, key = item => item.id) {
  const seen = new Set();
  for (const item of items) { const id = key(item); if (seen.has(id)) throw protocol(); seen.add(id); }
}
function rowKey(dataset, value) {
  if (dataset === 'owner_groups') return [value.ordinal];
  if (dataset === 'owner_group_products') return [value.groupOrdinal, value.ordinal];
  if (['owner_profile_items', 'public_section_items'].includes(dataset)) return [DETAIL_SECTIONS.indexOf(value.section) + 1, value.ordinal];
  if (['owner_categories', 'owner_tags', 'content_terms', 'content_category_counts'].includes(dataset)) {
    return [dataset === 'owner_categories' && value.id === '' ? null : value.name.replace(/[A-Z]/g, letter => letter.toLowerCase()), value.id];
  }
  return null;
}

// Only the bus can attach the current trusted actor and sampled clock. There is
// no public fallback actor or direct client path in this facade.
export function createRuntimeQuery({ bus, timeoutMs = 60 * 60 * 1000 } = {}) {
  if (!bus || typeof bus.callRuntime !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new StorageConfigurationError();
  const deadline = () => performance.now() + timeoutMs;
  const checkTime = end => { if (performance.now() > end) throw createBackendUnavailableError('timeout'); };
  async function page(dataset, selector, version = null, after = null, end = deadline()) {
    checkTime(end);
    const result = await bus.callRuntime('card_runtime_v1_query', { dataset, selector, version, after });
    checkTime(end);
    if (!isRuntimePage(result) || result.dataset !== dataset || version !== null && !same(result.version, version)
      || result.after !== null && !cursorAfter(dataset, result.after, after)) throw protocol();
    const kind = ['readiness', 'media_inspect'].includes(dataset) ? dataset : dataset.split('_')[0];
    if (result.version.kind !== kind || ['owner', 'content'].includes(kind) && result.version.merchantId !== selector.merchantId
      || kind === 'owner' && result.version.templateId !== selector.templateId
      || kind === 'public' && (result.version.card !== selector.card || selector.version !== null && result.version.revision !== selector.version)) throw protocol();
    let previous = after;
    for (const item of result.items) {
      const key = rowKey(dataset, item);
      if (key !== null) { if (!cursorAfter(dataset, key, previous)) throw protocol(); previous = key; }
    }
    if (result.after !== null) {
      const last = result.items.at(-1), key = rowKey(dataset, last);
      if (key !== null && !same(result.after, key)) throw protocol();
      if (['owner_products', 'owner_templates', 'content_product_ids', 'content_selected_products'].includes(dataset) && result.after.at(-1) !== last.id) throw protocol();
      if (['owner_profile_assets', 'public_assets', 'public_products'].includes(dataset) && result.after[0] !== (after?.[0] ?? 0) + result.items.length) throw protocol();
    }
    return result;
  }
  async function* pages(dataset, selector, version = null, end = deadline()) {
    let after = null, frozenVersion = version;
    do {
      const current = await page(dataset, selector, frozenVersion, after, end);
      frozenVersion ??= current.version;
      yield current;
      after = current.after;
    } while (after !== null);
  }
  async function read(dataset, selector, version = null, end = deadline()) {
    const items = [];
    let frozen = version;
    for await (const current of pages(dataset, selector, version, end)) { frozen ??= current.version; items.push(...current.items); }
    return { items, version: frozen };
  }
  async function ownerInput(merchantId, mode, templateId = null, draft = null, expected = null, end = deadline()) {
    const selector = { merchantId, mode, templateId, draft };
    const manifestPage = await read('owner_manifest', selector, null, end);
    if (manifestPage.items.length !== 1) throw protocol();
    const root = manifestPage.items[0], version = manifestPage.version;
    if (expected && (root.dataVersion !== expected.dataVersion || root.templateVersion !== expected.templateVersion)) throw runtimeError('runtime_page_changed');
    const template = { id: root.id, name: root.name, sections: root.sections, categories: [] };
    if (mode === 'sync' && root.sentCount === 0) return { template, templateVersion: root.templateVersion, dataVersion: root.dataVersion, sentCount: 0, source: null };
    if (!root.profileRoot || !root.contact || !root.questions) throw protocol();
    const groups = (await read('owner_groups', selector, version, end)).items;
    for (const [index, row] of groups.entries()) {
      if (row.ordinal !== index + 1) throw protocol();
      template.categories.push({ categoryId: row.categoryId, productIds: [], limit: row.limit });
    }
    for await (const current of pages('owner_group_products', selector, version, end)) {
      for (const row of current.items) {
        const group = template.categories[row.groupOrdinal - 1];
        if (!group || row.ordinal !== group.productIds.length + 1) throw protocol();
        group.productIds.push(row.productId);
      }
    }
    unique(template.categories, row => row.categoryId);
    for (const group of template.categories) unique(group.productIds, value => value);
    const profile = { ...root.profileRoot, assets: [] };
    for await (const current of pages('owner_profile_items', selector, version, end)) {
      for (const row of current.items) {
        const items = profile[row.section].items;
        if (row.ordinal !== items.length + 1) throw protocol();
        items.push(row.item);
      }
    }
    profile.assets = (await read('owner_profile_assets', selector, version, end)).items;
    unique(profile.assets);
    const categories = (await read('owner_categories', selector, version, end)).items;
    const products = (await read('owner_products', selector, version, end)).items;
    const tags = (await read('owner_tags', selector, version, end)).items;
    unique(categories); unique(products); unique(tags);
    return { template, templateVersion: root.templateVersion, dataVersion: root.dataVersion, sentCount: root.sentCount,
      source: { merchant: root.merchant, profile, contact: root.contact, questions: root.questions, categories, products, tags } };
  }
  async function* templateInputs(merchantId) {
    const selector = { merchantId, mode: 'list', templateId: null, draft: null }, end = deadline();
    const seen = new Set();
    for await (const current of pages('owner_templates', selector, null, end)) {
      for (const row of current.items) {
        if (seen.has(row.id)) throw protocol(); seen.add(row.id);
        const input = await ownerInput(merchantId, 'get', row.id, null,
          { dataVersion: current.version.dataVersion, templateVersion: row.templateVersion }, end);
        // Includes sentCount and template insert/delete changes, even where the
        // merchant's business data version did not move.
        await page('owner_templates', selector, current.version, current.after, end);
        yield input;
      }
    }
  }
  async function publicView(kind, card, revision, id = null, section = null) {
    const selector = { card, version: revision ?? null, kind, id, section }, end = deadline();
    const first = await read('public_manifest', selector, null, end);
    if (first.items.length !== 1) throw protocol();
    const result = first.items[0];
    if (kind === 'card') {
      for await (const current of pages('public_section_items', selector, first.version, end)) {
        for (const row of current.items) {
          const items = result.company[row.section].items;
          if (row.ordinal !== items.length + 1) throw protocol();
          items.push(row.item);
        }
      }
      result.products = (await read('public_products', selector, first.version, end)).items;
      result.assets = (await read('public_assets', selector, first.version, end)).items;
      unique(result.products); unique(result.assets);
    }
    const validator = CARD_RPC_DESCRIPTORS.find(d => d.name === 'card_cards_v1_public_view').validateResult;
    if (!validator({ kind, value: result })) throw protocol();
    return result;
  }
  async function content(merchantId, operation, args) {
    const datasets = { terms_list: 'content_terms', product_ids: 'content_product_ids', selected_products: 'content_selected_products', category_counts: 'content_category_counts' };
    if (!Object.hasOwn(datasets, operation)) throw protocol();
    const result = (await read(datasets[operation], { merchantId, operation, args })).items;
    unique(result);
    return result;
  }
  async function checkReadiness() {
    const result = await read('readiness', {});
    if (result.items.length !== 1) throw protocol();
    return result.items[0];
  }
  return Object.freeze({ page, pages, read, ownerInput, templateInputs, publicView, content, checkReadiness });
}
