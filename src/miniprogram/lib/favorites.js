// Device-local IDs only. A publication revision is its own immutable collection.
const keyFor = (card, revision) => 'card-favorites:v2:' + encodeURIComponent(String(card || '')) + ':' + encodeURIComponent(String(revision || ''));
const validIds = products => new Set((Array.isArray(products) ? products : []).map(item => item?.id).filter(id => typeof id === 'string' && id));
function intersect(ids, products) {
  const available = validIds(products);
  return [...new Set((Array.isArray(ids) ? ids : []).filter(id => typeof id === 'string' && available.has(id)))];
}
function readFavorites(card, revision, products) {
  if (!card || !revision) return [];
  try { return intersect(wx.getStorageSync(keyFor(card, revision)), products); } catch { return []; }
}
function writeFavorites(card, revision, ids) {
  if (card && revision) { try { wx.setStorageSync(keyFor(card, revision), ids); } catch {} }
  return ids;
}
function toggleFavorite(card, revision, id, products) {
  if (!card || !revision) return [];
  const ids = readFavorites(card, revision, products);
  if (!validIds(products).has(id)) return ids;
  return writeFavorites(card, revision, ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id]);
}
function clearFavorites(card, revision) {
  if (card && revision) { try { wx.removeStorageSync(keyFor(card, revision)); } catch {} }
  return [];
}
function reconcileFavorites(card, revision, products) { return !card || !revision ? [] : writeFavorites(card, revision, readFavorites(card, revision, products)); }
function favoriteSkus(products, showCode) {
  if (!showCode) return [];
  return [...new Set((Array.isArray(products) ? products : []).map(item => typeof item?.sku === 'string' ? item.sku.trim() : '').filter(Boolean))];
}
module.exports = { readFavorites, toggleFavorite, clearFavorites, reconcileFavorites, favoriteSkus };
