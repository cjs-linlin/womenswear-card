const { request } = require('../../lib/api');
const { makeHomeView, moduleDraft, moduleOrder } = require('../../lib/home-model');
const { configForV2 } = require('../../lib/ui-config');
const { albumModel } = require('../../lib/catalog-model-v2');
const favorites = require('../../lib/favorites');
const { showModal } = require('../../lib/ui-dialog');

const v2Data = { homeView: null, homeMedia: {}, albumProducts: [], publicGroupId: '', favoriteProducts: [], favoriteCodes: [], homePreview: false };
function homePreviewProjection(context) {
  const record = context.homeRecord || {};
  const source = record.home || {};
  const order = moduleOrder(source);
  const home = { schemaVersion: 2, moduleOrder: order, modules: Object.fromEntries(order.map(key => [key, moduleDraft(source, key)])) };
  // This is an owner-only, local projection, never a publication or a draft DTO.
  // Keep the read-only legacy projection without copying unknown/private fields.
  if (source.legacy) {
    const view = makeHomeView(source);
    home.legacy = Object.fromEntries(view.legacySections.map(row => [row.id, { enabled: true, title: row.title, description: row.description,
      mediaIds: row.mediaIds, items: row.items.map(item => ({ id: item.id, title: item.title, description: item.description, mediaIds: item.mediaIds })) }]));
  }
  const hero = home.modules.hero;
  return { schemaVersion: 2, revision: 'home-preview', previewName: '首页预览', sceneType: record.sceneType || 'enterprise',
    uiConfig: configForV2({ uiConfig: context.uiConfig }),
    company: { name: hero.name || record.name || '', englishName: hero.englishName || record.englishName || '', slogan: hero.slogan, home },
    assets: (record.assets || []).map(({ id, kind, hasPoster, src, posterSrc }) => ({ id, kind, hasPoster, ...(src ? { src } : {}), ...(posterSrc ? { posterSrc } : {}) })),
    contact: { locked: true }, products: [], productCount: 0, publicGroups: [], showTabs: false };
}
const v2Methods = {
  v2HomeView(card) { return card?.schemaVersion === 2 ? makeHomeView(card.company?.home, card.company, card.uiConfig) : null; },
  async loadV2HomeMedia() {
    const current = this.media;
    const ids = new Set();
    for (const row of [...(this.data.homeView?.modules || []), ...(this.data.homeView?.legacySections || [])]) {
      if (row.enabled === false) continue;
      for (const id of row.mediaIds || []) ids.add(id);
      for (const item of row.items || []) for (const id of item.mediaIds || []) ids.add(id);
    }
    const assets = [...ids].map(id => current?.get(id)).filter(Boolean);
    await this.loadImages(assets.filter(asset => asset.kind === 'image').map(asset => asset.id));
    await Promise.allSettled(assets.filter(asset => asset.kind === 'video' && asset.hasPoster).map(async asset => {
      const path = this.data.mode === 'guest' ? this.guestPath('/media/' + encodeURIComponent(asset.id) + '/poster', this.data.card.revision) : null;
      const posterSrc = path ? await this.downloadGuestMedia(path) : await require('../../lib/media').downloadMedia(this.previewContext.merchantId, this.previewContext.sessionToken, asset.id, true);
      if (this.live && this.media === current) current.set(asset.id, { ...current.get(asset.id), posterSrc });
    }));
    if (this.live && this.media === current) { this.setData({ homeMedia: Object.fromEntries(current) }); this.updateFavoritesView(); }
  },
  rebuildFavoriteState() {
    const card = this.data.card;
    const ids = this.data.mode === 'guest' ? favorites.reconcileFavorites(this.cardToken, card?.revision, card?.products) : Object.keys(this.data.likes).filter(id => this.data.likes[id] && card?.products.some(row => row.id === id));
    this.setData({ likes: Object.fromEntries(ids.map(id => [id, true])) });
    this.updateFavoritesView();
  },
  getFavoriteProducts() { return (this.data.card?.products || []).filter(row => this.data.likes[row.id]); },
  async loadFavoriteCovers() {
    const current = this.media;
    await this.loadImages(this.getFavoriteProducts().map(row => row.mediaIds?.[0]));
    if (this.live && this.media === current) this.updateFavoritesView();
  },
  currentIntentProductIds(detailId) { return [...new Set([...this.getFavoriteProducts().map(row => row.id), ...(detailId && this.data.card?.products.some(row => row.id === detailId) ? [detailId] : [])])]; },
  updateFavoritesView() {
    const products = this.productRows(this.getFavoriteProducts());
    this.setData({ favoriteProducts: products, favoriteCodes: favorites.favoriteSkus(products, this.data.uiConfig.showcase.showCode) });
  },
  copyFavoriteCodes() {
    const values = favorites.favoriteSkus(this.getFavoriteProducts(), this.data.uiConfig.showcase.showCode);
    if (values.length) wx.setClipboardData({ data: values.join('\n') });
  },
  async clearFavoriteProducts() {
    if (!this.getFavoriteProducts().length) return;
    const result = await showModal(this, { title: '清空收藏', content: '清空当前名片的收藏清单？', confirmText: '清空' });
    if (!result.confirm || !this.live) return;
    if (this.data.mode === 'guest') favorites.clearFavorites(this.cardToken, this.data.card.revision);
    this.setData({ likes: {} }); this.updateFavoritesView();
  },
  v2ToggleFavorite(id) {
    const card = this.data.card;
    if (!card?.products.some(row => row.id === id)) return;
    if (this.data.mode === 'guest') {
      const ids = favorites.toggleFavorite(this.cardToken, card.revision, id, card.products);
      this.setData({ likes: Object.fromEntries(ids.map(value => [value, true])) });
    } else this.setData({ likes: { ...this.data.likes, [id]: !this.data.likes[id] } });
    this.updateFavoritesView();
  },
  async removeFavoriteProduct(event) {
    const id = event.currentTarget.dataset.id, card = this.data.card;
    if (this.removingFavorite || !this.data.likes[id] || !card?.products.some(row => row.id === id)) return;
    const token = this.cardToken, epoch = this.publicationEpoch;
    const merchantId = this.previewContext?.merchantId, sessionToken = this.previewContext?.sessionToken;
    this.removingFavorite = true;
    try {
      const result = await showModal(this, { title: '取消收藏', content: '确认将该款式移出收藏清单？', cancelText: '取消', confirmText: '确认取消' });
      if (!result.confirm || !this.live || this.data.card !== card || this.cardToken !== token || this.publicationEpoch !== epoch
        || this.previewContext?.merchantId !== merchantId || this.previewContext?.sessionToken !== sessionToken || !this.data.likes[id]) return;
      this.v2ToggleFavorite(id);
    } finally { this.removingFavorite = false; }
  },
  v2FilterProducts() {
    const card = this.data.card;
    const album = albumModel({ products: card.products, groups: card.publicGroups, showTabs: card.showTabs,
      groupId: this.data.publicGroupId, query: this.data.query, showCode: this.data.uiConfig.showcase.showCode });
    const shown = album.products.slice(0, this.data.limit);
    this.setData({ publicGroupId: album.activeGroupId, products: this.productRows(shown), albumProducts: this.productRows(card.products), filterCount: album.products.length });
    if (this.data.selectedTab !== 'products') return;
    const current = this.media; const filter = this.coverFilter = Symbol();
    return this.loadImages(shown.map(row => row.mediaIds?.[0])).then(() => {
      if (this.live && this.media === current && this.coverFilter === filter) this.setData({ products: this.productRows(shown), albumProducts: this.productRows(card.products) });
    });
  },
  v2Search(event) { this.setData({ query: event.detail.query || '', limit: 12 }); return this.filterProducts(); },
  v2Group(event) { this.setData({ publicGroupId: event.detail.id || '', limit: 12 }); return this.filterProducts(); },
  v2Product(event) { return this.openProduct({ currentTarget: { dataset: { id: event.detail.id } } }); },
  v2Favorite(event) { return this.toggleLike({ currentTarget: { dataset: { id: event.detail.id } } }); },
  v2Catalog(event) { this.selectTab({ currentTarget: { dataset: { tab: 'products' } } }); if (event?.detail?.query) return this.v2Search(event); },
  v2Contact() { this.selectTab({ currentTarget: { dataset: { tab: 'contact' } } }); },
  v2Unlock() {
    if (this.data.homePreview) return wx.showToast?.({ title: '当前为首页内容预览', icon: 'none' });
    this.setIntentProducts(this.currentIntentProductIds()); return this.revealContact();
  },
  consultDetail() {
    const ids = this.currentIntentProductIds(this.data.detail?.id);
    this.v2Contact(); this.setIntentProducts(ids);
    if (!this.data.homePreview) return this.revealContact();
  },
  async v2PlayFactory(event) {
    const id = event.detail.id, current = this.media;
    if (current?.get(id)?.kind !== 'video') return;
    this.setData({ mediaError: '' });
    try {
      await this.ensureMedia(id);
      if (this.live && current === this.media) this.setData({ homeMedia: Object.fromEntries(current) });
    } catch (error) { if (this.live && current === this.media) this.setData({ mediaError: error.message }); }
  },
  async v2OpenMedia(event) {
    const id = event.detail.id; const current = this.media; const asset = current?.get(id);
    if (!asset) return;
    try {
      const src = await this.ensureMedia(id);
      if (!this.live || current !== this.media) return;
      if (asset.kind === 'video') { this.stopInlineVideo(); this.setData({ video: { id, src }, videoPlaying: false }); }
      else this.openImages(src, [...current.values()].filter(row => row.kind === 'image' && row.src).map(row => row.src));
    } catch (error) { if (this.live && current === this.media) this.setData({ mediaError: error.message }); }
  },
  v2HomeDetail(event) {
    const { moduleId, itemId } = event.detail;
    const module = this.data.homeView?.modules.find(row => row.id === moduleId) || this.data.homeView?.legacySections?.find(row => row.id === moduleId);
    const item = module?.items.find(row => row.id === itemId);
    // Frozen home items already form the whole public detail; never query live owner content.
    if (item) return this.loadHomeItemDetail(item, module.title);
  },
  async loadHomeItemDetail(item, title) {
    const scope = this.detailView = Symbol();
    this.setData({ detailKind: 'module', detailTitle: title || '', detail: item, detailLoading: false, detailError: '', photos: (item.mediaIds || []).map(id => this.media.get(id)).filter(Boolean), activePhoto: 0 });
    this.resetScroll(); await this.loadImages(item.mediaIds || []);
    if (this.live && this.detailView === scope) this.setData({ photos: (item.mediaIds || []).map(id => this.media.get(id)).filter(Boolean) });
  },
  async deleteTemplate() {
    const context = this.previewContext;
    if (this.data.mode !== 'preview' || !context?.templateId || context.draft || this.deletingTemplate) return;
    const scope = this.publicationEpoch;
    const result = await showModal(this, { title: '删除模板', content: '已发出的名片链接仍可查看。', confirmText: '删除' });
    if (!result.confirm || !this.live || scope !== this.publicationEpoch) return;
    this.deletingTemplate = true;
    try {
      await request(this.merchantPath('/templates/' + encodeURIComponent(context.templateId)), { method: 'DELETE', token: context.sessionToken });
      if (!this.live || scope !== this.publicationEpoch) return;
      this.channel?.emit('cardTemplateSaved'); wx.navigateBack();
    } catch (error) { if (this.live && scope === this.publicationEpoch) this.setData({ shareFeedback: error.message }); }
    finally { this.deletingTemplate = false; }
  },
};
module.exports = { v2Data, v2Methods, homePreviewProjection };
