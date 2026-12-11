// Presentation only: products are the server's final published collection.
// Never expand this collection from a live catalog or a legacy category.
const list = value => Array.isArray(value) ? value : [];
const uniqueIds = value => [...new Set(list(value).filter(id => typeof id === 'string' && id))];

function productPayload(draft) {
  return { schemaVersion: 2, name: String(draft.name || '').trim(), sku: String(draft.sku || '').trim(),
    description: String(draft.description || ''), mediaIds: uniqueIds(draft.mediaIds), tagIds: uniqueIds(draft.tagIds) };
}

function albumModel({ products = [], groups = [], showTabs = true, groupId = '', query = '', likes = {}, showCode = true } = {}) {
  const seen = new Set();
  const published = list(products).filter(row => row && typeof row.id === 'string' && !seen.has(row.id) && seen.add(row.id));
  const ids = new Set(published.map(row => row.id));
  const publicGroups = list(groups).map(group => ({ id: group.id, name: group.name || '',
    productIds: uniqueIds(group.productIds).filter(id => ids.has(id)) })).filter(group => group.productIds.length);
  const selected = publicGroups.find(group => group.id === groupId) || publicGroups[0];
  const visibleGroups = showTabs && publicGroups.length > 1;
  const selectedIds = visibleGroups && selected ? new Set(selected.productIds) : null;
  const search = String(query || '').trim().toLocaleLowerCase();
  return { groups: publicGroups, showTabs: visibleGroups, activeGroupId: selected?.id || '',
    products: published.filter(row => !selectedIds || selectedIds.has(row.id)).filter(row => !search
      || [row.name, row.sku, ...list(row.tagNames)].some(value => String(value || '').toLocaleLowerCase().includes(search)))
      .map(row => ({ ...row, cover: row.cover || row.images?.[0]?.src || row.photos?.[0]?.src || row.assets?.find(asset => asset.id === row.mediaIds?.[0])?.src || '',
        showCode: Boolean(showCode && typeof row.sku === 'string' && row.sku.trim()), favorite: Boolean(likes[row.id]) })) };
}

// Caller supplies its authenticated catalog request. Filters are preserved on every page.
async function matchingProductIds(api, { query = '', tagId = '', archived = false, isCurrent = () => true } = {}) {
  const found = new Set();
  for (let page = 1; ; page++) {
    const parameters = [`page=${page}`, 'limit=100'];
    if (query.trim()) parameters.push(`q=${encodeURIComponent(query.trim())}`);
    if (tagId) parameters.push(`tagId=${encodeURIComponent(tagId)}`);
    if (archived) parameters.push('archived=1');
    const result = await api(`/products?${parameters.join('&')}`);
    if (!isCurrent()) return null;
    for (const row of list(result.items)) if (row?.id) found.add(row.id);
    if (!result.items?.length || page * 100 >= Number(result.total)) return [...found];
  }
}

module.exports = { productPayload, albumModel, matchingProductIds };
