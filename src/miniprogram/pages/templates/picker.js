const { uiActionMethods } = require('../../lib/ui-action');
const { navigationMetrics } = require('../../lib/navigation');
const { downloadMedia } = require('../../lib/media');
const { merchantCards, limitForm, submitLimit } = require('./model');
const { resolveUiConfig } = require('../../lib/ui-config');

const pageSize = 20;

Page({
  ...uiActionMethods,
  data: {
    uiConfig: resolveUiConfig(),
    statusBarHeight: 0, navigationHeight: 48, navigationPadding: 90,
    category: null, items: [], matches: [], selectedCount: 0, displayCount: 0, total: 0, page: 1,
    loading: true, paging: false, loadError: '', queryText: '', filter: 'all', allSelected: false,
    limit: null, limitLabel: '全部', limitDialog: null,
  },

  onLoad() {
    this.active = true;
    this.version = 0;
    this.setData(navigationMetrics());
    this.channel = this.getOpenerEventChannel();
    this.channel?.once?.('chooseProducts', ({ merchantId, sessionToken, category, config, uiConfig }) => {
      this.merchantId = merchantId;
      this.sessionToken = sessionToken;
      this.categoryId = category.id;
      this.selected = new Set(config.productIds);
      this.setData({ category, uiConfig: resolveUiConfig(undefined, uiConfig) });
      this.updateCounts(config.limit);
      this.load();
    });
    this.routeTimer = setTimeout(() => {
      if (this.active && !this.merchantId) this.setData({ loading: false, loadError: '请先从名片模板选择内容分类。' });
    }, 1000);
  },

  onUnload() {
    this.active = false;
    clearTimeout(this.searchTimer);
    clearTimeout(this.routeTimer);
    if (this.selected && !this.sent && !this.accessDenied) this.emitSelection();
  },

  api(path, options) { return merchantCards(this.merchantId, this.sessionToken, path, options); },

  accessError(error) {
    if (error.status !== 401 && error.status !== 403) return false;
    this.accessDenied = true;
    this.channel?.emit('pickerAccessError', { status: error.status, message: error.message });
    this.setData({ loadError: error.message });
    return true;
  },

  queryFor(query) {
    return 'categoryId=' + encodeURIComponent(this.categoryId) + '&q=' + encodeURIComponent(query);
  },

  async load(append = false) {
    if (!this.merchantId || (append && (this.data.loading || this.data.paging || this.data.items.length >= this.data.total))) return;
    const version = append ? this.version : ++this.version;
    const query = this.data.queryText.trim();
    const { filter } = this.data;
    const selectedOnly = filter === 'selected';
    const page = append ? this.data.page + 1 : 1;
    const base = this.queryFor(query);
    const params = base + '&page=' + page + '&limit=' + pageSize;
    this.setData(append ? { paging: true, loadError: '' } : {
      loading: true, paging: false, loadError: '', items: [], page: 1, matches: [], total: 0,
    });
    try {
      const [products, matching] = await Promise.all([
        this.api('/options/products?' + params, selectedOnly ? { method: 'POST', data: { productIds: [...this.selected] } } : {}),
        append ? { ids: this.data.matches } : this.api('/options/product-ids?' + base),
      ]);
      if (!this.active || version !== this.version) return;
      if (!query && !append) {
        const available = new Set(matching.ids);
        this.selected = new Set([...this.selected].filter(id => available.has(id)));
        this.setData({ 'category.total': available.size });
      }
      const next = products.items.map(product => ({
        id: product.id, name: product.name, sku: product.sku, selected: this.selected.has(product.id),
        coverId: product.mediaIds?.[0] || '', cover: '',
      }));
      const current = append ? this.data.items.length : 0;
      this.setData({
        items: append ? [...this.data.items, ...next] : next, page, total: products.total, matches: matching.ids,
        loading: false, paging: false,
      });
      this.updateCounts();
      this.loadCovers(next, current, version);
    } catch (error) {
      if (this.active && version === this.version && !this.accessError(error)) this.setData({ loadError: error.message });
    } finally {
      if (this.active && version === this.version) this.setData({ loading: false, paging: false });
    }
  },

  async loadCovers(items, start, version) {
    for (let offset = 0; this.active && version === this.version && offset < items.length; offset += 4) {
      await Promise.all(items.slice(offset, offset + 4).map(async (item, index) => {
        if (!item.coverId) return;
        const position = start + offset + index;
        try {
          const source = await downloadMedia(this.merchantId, this.sessionToken, item.coverId);
          if (this.active && version === this.version && this.data.items[position]?.id === item.id) {
            this.setData({ ['items[' + position + '].cover']: source });
          }
        } catch (error) { if (this.active && version === this.version) this.accessError(error); }
      }));
    }
  },

  imageError(event) {
    const { index, id } = event.currentTarget.dataset;
    if (this.data.items[index]?.id === id) this.setData({ ['items[' + index + '].cover']: '' });
  },

  inputSearch(event) {
    this.setData({ queryText: event.detail.value, matches: [], allSelected: false, loading: true });
    clearTimeout(this.searchTimer);
    this.version += 1;
    this.searchTimer = setTimeout(() => this.load(), 250);
  },

  search() { clearTimeout(this.searchTimer); return this.load(); },

  selectFilter(event) {
    const { filter } = event.currentTarget.dataset;
    if (filter === this.data.filter) return;
    this.setData({ filter });
    this.search();
  },

  more() { return this.load(true); },

  updateCounts(limit = this.data.limit) {
    const count = this.selected.size;
    const { matches } = this.data;
    this.setData({
      selectedCount: count, displayCount: limit === null ? count : Math.min(limit, count), limit,
      limitLabel: limit === null ? '全部' : '最多 ' + limit + ' 项',
      allSelected: matches.length > 0 && matches.every(id => this.selected.has(id)),
    });
  },

  syncSelection() {
    if (this.data.filter === 'selected') this.load();
    else this.setData({ items: this.data.items.map(item => ({ ...item, selected: this.selected.has(item.id) })) });
    this.updateCounts();
  },

  toggleItem(event) {
    const { id } = event.currentTarget.dataset;
    if (!this.data.items.some(item => item.id === id)) return;
    if (this.selected.has(id)) this.selected.delete(id);
    else this.selected.add(id);
    this.syncSelection();
  },

  toggleAll() {
    if (this.data.loading || !this.data.matches.length) return;
    const { matches, allSelected } = this.data;
    for (const id of matches) {
      if (allSelected) this.selected.delete(id);
      else this.selected.add(id);
    }
    this.syncSelection();
  },

  openLimit() { this.setData({ limitDialog: limitForm('category', '', this.data.limit, '项') }); },
  closeLimit() { this.setData({ limitDialog: null }); },
  keepLimitOpen() {},
  selectLimitMode(event) { this.setData({ 'limitDialog.mode': event.currentTarget.dataset.mode, 'limitDialog.error': '' }); },
  inputLimit(event) { this.setData({ 'limitDialog.value': event.detail.value, 'limitDialog.mode': 'max', 'limitDialog.error': '' }); },

  confirmLimit() {
    try {
      this.updateCounts(submitLimit(this.data.limitDialog));
      this.closeLimit();
    } catch (error) {
      this.setData({ 'limitDialog.error': error.message });
    }
  },

  emitSelection() {
    this.sent = true;
    this.channel.emit('categoryPicked', { categoryId: this.categoryId, productIds: [...this.selected], limit: this.data.limit });
  },

  done() {
    if (this.selected && !this.sent && !this.accessDenied) this.emitSelection();
    wx.navigateBack();
  },
});
