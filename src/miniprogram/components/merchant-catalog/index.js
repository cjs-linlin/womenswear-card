const { request } = require('../../lib/api');
const { hydrateMedia } = require('../../lib/media');
const { resolveUiConfig } = require('../../lib/ui-config');

const PAGE_SIZE = 20;

function confirm(options) {
  return new Promise((resolve) => wx.showModal({
    ...options, success: ({ confirm }) => resolve(confirm), fail: () => resolve(false),
  }));
}

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    merchantId: String,
    sessionToken: String,
    taxonomiesOnly: Boolean,
    uiConfig: Object,
  },
  data: {
    resolvedUiConfig: resolveUiConfig(),
    products: [], categories: [], tags: [], total: 0, page: 0,
    query: '', categoryId: '', tagId: '', archived: false, listState: 'loading', listError: '', paging: false,
    taxonomyError: '', manager: '', managerTitle: '', managerItems: [], managerId: '', managerName: '',
    managerError: '', managerBusy: false,
    filterKind: '', filterTitle: '', filterItems: [], filterId: '',
    categoryFocusId: '', tagFocusId: '',
    taxonomyLoading: true,
  },

  observers: {
    uiConfig(value) { this.setData({ resolvedUiConfig: resolveUiConfig(undefined, value) }); },
  },

  lifetimes: {
    attached() {
      this.active = true;
      this.sequence = 0;
      this.refresh();
    },
    detached() {
      this.active = false;
      clearTimeout(this.searchTimer);
    },
  },

  methods: {
    api(path, options) {
      return request(`/api/merchants/${encodeURIComponent(this.data.merchantId)}/catalog${path}`, {
        token: this.data.sessionToken, ...options,
      });
    },

    accessError(error) {
      if (error.status !== 401 && error.status !== 403) return false;
      this.triggerEvent('accesserror', { status: error.status, message: error.message });
      return true;
    },

    async refresh() {
      if (!this.active || !this.data.merchantId || !this.data.sessionToken) return;
      const taxonomies = await this.loadTaxonomies();
      if (!this.active) return;
      if (!this.data.taxonomiesOnly) return this.loadProducts();
      if (taxonomies && this.taxonomiesChanged) {
        this.taxonomiesChanged = false;
        this.triggerEvent('taxonomychange', taxonomies);
      }
    },

    async loadTaxonomies() {
      this.setData({ taxonomyError: '', taxonomyLoading: true });
      try {
        const [categories, tags] = await Promise.all([this.api('/categories'), this.api('/tags')]);
        if (!this.active) return;
        const { categoryId, tagId, manager, filterKind } = this.data;
        const selectedCategory = categories.items.some(item => item.id === categoryId) ? categoryId : '';
        const selectedTag = tags.items.some(item => item.id === tagId) ? tagId : '';
        this.setData({
          categories: categories.items,
          tags: tags.items,
          categoryId: selectedCategory, tagId: selectedTag,
          categoryFocusId: selectedCategory ? 'quick-category-' + selectedCategory : 'quick-category-all',
          tagFocusId: selectedTag ? 'quick-tag-' + selectedTag : 'quick-tag-all',
          managerItems: (manager === 'categories' ? categories : tags).items,
          ...(filterKind ? {
            filterId: filterKind === 'categories' ? selectedCategory : selectedTag,
            filterItems: [{ id: '', name: filterKind === 'categories' ? '全部分类' : '全部标签' }, ...(filterKind === 'categories' ? categories.items : tags.items)],
          } : {}),
        });
        return { categories: categories.items, tags: tags.items };
      } catch (error) {
        if (this.active && !this.accessError(error)) this.setData({ taxonomyError: error.message });
      } finally {
        if (this.active) this.setData({ taxonomyLoading: false });
      }
    },

    async loadProducts(append = false) {
      const { listState, paging, query, categoryId, tagId, archived, categories, tags, products, total } = this.data;
      if (append && (listState !== 'ready' || paging || products.length >= total)) return;
      const sequence = ++this.sequence;
      const current = () => this.active && sequence === this.sequence;
      const page = append ? this.data.page + 1 : 1;
      const parameters = [`page=${page}`, `limit=${PAGE_SIZE}`];
      if (query.trim()) parameters.push(`q=${encodeURIComponent(query.trim())}`);
      if (categoryId) parameters.push(`categoryId=${encodeURIComponent(categoryId)}`);
      if (tagId) parameters.push(`tagId=${encodeURIComponent(tagId)}`);
      if (archived) parameters.push('archived=1');
      this.setData(append ? { paging: true, listError: '' } : {
        listState: 'loading', products: [], total: 0, page: 0, paging: true, listError: '',
      });
      try {
        const results = await this.api(`/products?${parameters.join('&')}`);
        if (!current()) return;
        const categoryNames = new Map(categories.map((item) => [item.id, item.name]));
        const tagNames = new Map(tags.map((item) => [item.id, item.name]));
        const covers = new Map();
        const rows = results.items.map((item) => {
          const coverId = item.mediaIds[0] || '';
          const cover = item.assets.find((asset) => asset.id === coverId);
          if (cover) covers.set(cover.id, cover);
          return { id: item.id, name: item.name, sku: item.sku,
            categoryName: categoryNames.get(item.categoryId) || '未分类',
            tagNames: [...new Set(item.tagIds.map(id => tagNames.get(id)).filter(Boolean))], coverId, cover: '' };
        });
        this.setData({ products: append ? [...products, ...rows] : rows, total: results.total, page, listState: 'ready' });
        if (covers.size) {
          const media = await hydrateMedia(this.data.merchantId, this.data.sessionToken, [...covers.values()]);
          if (current()) {
            const updates = {};
            const offset = append ? products.length : 0;
            rows.forEach((row, index) => {
              const cover = media[row.coverId];
              updates[`products[${offset + index}].cover`] = cover?.src || '';
              updates[`products[${offset + index}].coverError`] = Boolean(row.coverId && !cover?.src);
            });
            this.setData(updates);
          }
        }
      } catch (error) {
        if (current() && !this.accessError(error)) {
          this.setData({ listError: error.message, listState: append || this.data.listState === 'ready' ? 'ready' : 'error' });
        }
      } finally {
        if (current()) this.setData({ paging: false });
      }
    },

    inputSearch(event) {
      this.setData({ query: event.detail.value });
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => { if (this.active) this.loadProducts(); }, 300);
    },

    searchNow() {
      clearTimeout(this.searchTimer);
      return this.loadProducts();
    },

    searchConfirm() { return this.searchNow(); },

    selectTag(event) {
      const { id } = event.currentTarget.dataset;
      this.setData({ tagId: id, tagFocusId: id ? 'quick-tag-' + id : 'quick-tag-all' });
      return this.searchNow();
    },

    selectCategory(event) {
      const { id } = event.currentTarget.dataset;
      this.setData({ categoryId: id, categoryFocusId: id ? 'quick-category-' + id : 'quick-category-all' });
      return this.searchNow();
    },

    clearFilters() {
      this.setData({ query: '', tagId: '', categoryId: '', tagFocusId: '', categoryFocusId: '' });
      return this.searchNow();
    },

    clearQuery() { this.setData({ query: '' }); return this.searchNow(); },
    openFilter(event) { this.showFilter(event.currentTarget.dataset.kind); },
    showFilter(kind) {
      const category = kind === 'categories';
      if (!category && kind !== 'tags') return;
      wx.hideKeyboard?.();
      this.setData({
        filterKind: kind, filterTitle: category ? '分类' : '标签',
        filterId: category ? this.data.categoryId : this.data.tagId,
        filterItems: [{ id: '', name: category ? '全部分类' : '全部标签' }, ...(category ? this.data.categories : this.data.tags)],
      });
    },
    closeFilter() { this.setData({ filterKind: '' }); },
    applyFilter(event) {
      const category = this.data.filterKind === 'categories';
      this.closeFilter();
      return category ? this.selectCategory(event) : this.selectTag(event);
    },
    manageFilter() {
      const kind = this.data.filterKind;
      this.managerFromFilter = kind;
      this.closeFilter();
      this.showManager(kind);
    },

    toggleArchived() {
      this.setData({ archived: !this.data.archived });
      return this.searchNow();
    },

    nextPage() { return this.loadProducts(true); },

    openProduct(event) {
      if (this.navigating) return;
      const { mode, id } = event.currentTarget.dataset;
      const { merchantId, sessionToken } = this.data;
      this.navigating = true;
      wx.navigateTo({
        url: '/pages/catalog/product',
        events: {
          catalogUpdated: () => { if (this.active) this.refresh(); },
          catalogCardsRequested: () => { if (this.active) this.triggerEvent('opencards'); },
          catalogAccessError: (error) => { if (this.active) this.accessError(error); },
        },
        success: ({ eventChannel }) => eventChannel.emit('catalogProduct', { merchantId, sessionToken, mode, id: id || '', uiConfig: this.data.resolvedUiConfig }),
        fail: () => this.setData({ listError: '内容页面暂时无法打开，请重试。' }),
        complete: () => { this.navigating = false; },
      });
    },

    openManager(event) {
      this.showManager(event.currentTarget.dataset.kind);
    },

    showManager(manager) {
      const isCategory = manager === 'categories';
      this.setData({
        manager, managerTitle: isCategory ? '分类管理' : '标签管理',
        managerItems: isCategory ? this.data.categories : this.data.tags,
        managerId: '', managerName: '', managerError: '',
      });
      if (this.data.taxonomyError) this.refresh();
    },

    closeManager() {
      if (this.data.managerBusy) return;
      this.setData({ manager: '', managerId: '', managerName: '', managerError: '' });
      const from = this.managerFromFilter;
      this.managerFromFilter = '';
      if (from) this.showFilter(from);
    },

    keepManager() {},

    inputManager(event) { this.setData({ managerName: event.detail.value, managerError: '' }); },

    renameManaged(event) {
      if (this.data.managerBusy) return;
      const { id } = event.currentTarget.dataset;
      if (this.data.manager === 'categories' && this.data.managerId === id) return this.resetManagerEdit();
      const row = this.data.managerItems.find((item) => item.id === id);
      if (row) this.setData({ managerId: row.id, managerName: row.name, managerError: '' });
    },

    resetManagerEdit() { this.setData({ managerId: '', managerName: '', managerError: '' }); },

    async changeManaged(path, method, data) {
      this.setData({ managerBusy: true, managerError: '' });
      try {
        await this.api(path, { method, data });
        if (!this.active) return;
        this.taxonomiesChanged = this.data.taxonomiesOnly;
        this.resetManagerEdit();
        await this.refresh();
      } catch (error) {
        if (this.active && !this.accessError(error)) this.setData({ managerError: error.message });
      } finally {
        if (this.active) this.setData({ managerBusy: false });
      }
    },

    saveManaged() {
      const { manager, managerBusy, managerId, managerName } = this.data;
      if (!manager || managerBusy) return;
      const name = managerName.trim();
      if (!name) return this.setData({ managerError: manager === 'categories' ? '请输入分类名称。' : '请输入标签名称。' });
      const path = `/${manager}${managerId ? `/${encodeURIComponent(managerId)}` : ''}`;
      return this.changeManaged(path, managerId ? 'PUT' : 'POST', { name });
    },

    async deleteManaged(event) {
      const { manager, managerBusy } = this.data;
      if (!manager || managerBusy) return;
      const row = this.data.managerItems.find((item) => item.id === event.currentTarget.dataset.id);
      if (!row) return;
      const accepted = await confirm({
        title: `删除「${row.name}」？`,
        content: manager === 'categories' ? '已用到此分类的内容需要先改为其他分类。' : '内容会保留，并移除这个标签。',
        confirmText: '删除', confirmColor: '#242424',
      });
      if (accepted && this.active && this.data.manager === manager && !this.data.managerBusy) {
        await this.changeManaged(`/${manager}/${encodeURIComponent(row.id)}`, 'DELETE');
      }
    },
  },
});
