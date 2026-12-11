const { uiActionMethods } = require('../../lib/ui-action');
const { albumModel } = require('../../lib/catalog-model-v2');

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { products: { type: Array, value: [] }, groups: { type: Array, value: [] },
    showTabs: { type: Boolean, value: true }, groupId: String, query: String,
    likes: { type: Object, value: {} }, showCode: { type: Boolean, value: true }, limit: { type: Number, value: 0 } },
  data: { album: { products: [], groups: [], showTabs: false, activeGroupId: '' } },
  observers: { 'products, groups, showTabs, groupId, query, likes, showCode, limit'() { this.rebuild(); } },
  lifetimes: { attached() { this.rebuild(); } },
  methods: {
    ...uiActionMethods,
    rebuild() {
      const album = albumModel(this.data);
      const limit = this.data.limit;
      if (Number.isSafeInteger(limit) && limit > 0) album.products = album.products.slice(0, limit);
      this.setData({ album });
    },
    openDetail(event) { this.triggerEvent('opendetail', { id: event.currentTarget.dataset.id }); },
    toggleFavorite(event) { this.triggerEvent('togglefavorite', { id: event.currentTarget.dataset.id }); },
    changeGroup(event) { this.triggerEvent('changegroup', { id: event.currentTarget.dataset.id }); },
    search(event) { this.triggerEvent('search', { query: event.detail.value }); },
    openContact() { this.triggerEvent('opencontact'); },
  },
});
