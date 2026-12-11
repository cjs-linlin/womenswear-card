const { uiActionMethods } = require('../../lib/ui-action');
function assetFor(media, id) {
  const value = media?.[id];
  return typeof value === 'string' ? { id, kind: 'image', src: value, posterSrc: '' } : { id, kind: 'image', src: '', posterSrc: '', ...value };
}
function present(view, media) {
  const decorate = row => ({ ...row, assets: (row.mediaIds || []).map(id => assetFor(media, id)), items: (row.items || []).map(item => ({ ...item, assets: (item.mediaIds || []).map(id => assetFor(media, id)) })) });
  return { modules: (view?.modules || []).map(decorate), legacySections: (view?.legacySections || []).map(decorate) };
}
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { view: Object, media: Object },
  data: { modules: [], legacySections: [], featuredIndex: 0, query: '', factoryVideoId: '' },
  observers: { 'view,media'(view, media) { const result = present(view, media); const featured = result.modules.find(row => row.id === 'featured');
    const factory = result.modules.find(row => row.id === 'factory' && row.enabled);
    this.setData({ ...result, featuredIndex: Math.min(this.data.featuredIndex, Math.max(0, (featured?.items.length || 1) - 1)),
      factoryVideoId: factory?.assets.some(asset => asset.id === this.data.factoryVideoId && asset.kind === 'video') ? this.data.factoryVideoId : '' }); } },
  methods: {
    ...uiActionMethods,
    openMedia(event) { const id = event.currentTarget.dataset.id; if (id) this.triggerEvent('openmedia', { id }); },
    playFactory(event) {
      const id = event.currentTarget.dataset.id;
      const asset = this.data.modules.find(row => row.id === 'factory' && row.enabled)?.assets.find(asset => asset.id === id);
      if (asset?.kind !== 'video') return this.openMedia(event);
      this.setData({ factoryVideoId: id });
      this.triggerEvent('playfactory', { id });
    },
    openDetail(event) { const { module: moduleId, id: itemId } = event.currentTarget.dataset; if (moduleId && itemId) this.triggerEvent('opendetail', { moduleId, itemId }); },
    catalog() { this.triggerEvent('opencatalog', {}); },
    contact() { this.triggerEvent('opencontact', {}); },
    queryInput(event) { this.setData({ query: event.detail.value }); },
    search() { this.triggerEvent('search', { query: this.data.query.trim() }); },
    featuredChanged(event) { this.setData({ featuredIndex: event.detail.current || 0 }); },
  },
});
