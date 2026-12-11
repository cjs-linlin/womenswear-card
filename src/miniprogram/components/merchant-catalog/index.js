const { uiActionMethods } = require('../../lib/ui-action');
const { request } = require('../../lib/api');
const { hydrateMedia } = require('../../lib/media');
const uiConfigs = require('../../lib/ui-config');
const resolveUiConfig = (...args) => (uiConfigs.resolveUiConfigV2 || uiConfigs.resolveUiConfig)(...args);
const { uiDialogData, uiDialogMethods, confirmModal } = require('../../lib/ui-dialog');

const PAGE_SIZE = 20;

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    merchantId: String,
    sessionToken: String,
    taxonomiesOnly: Boolean,
    uiConfig: Object,
    company: Object,
  },
  data: {
    ...uiDialogData,
    resolvedUiConfig: resolveUiConfig(),
    products: [], categories: [], tags: [], total: 0, page: 0,
    query: '', categoryId: '', tagId: '', archived: false, listState: 'loading', listError: '', paging: false,
    taxonomyError: '', manager: '', managerTitle: '', managerItems: [], managerId: '', managerName: '',
    managerError: '', managerBusy: false, filterTagEditing: false,
    filterKind: '', filterTitle: '', filterItems: [], filterId: '',
    categoryFocusId: '', tagFocusId: '',
    taxonomyLoading: true,
    statusFilter: false, productMenu: null, actionBusy: false,
  },

  observers: {
    uiConfig(value) { this.setData({ resolvedUiConfig: resolveUiConfig(undefined, value) }); },
    'merchantId, sessionToken'() {
      if (!this.active) return;
      this.sequence = (this.sequence || 0) + 1;
      this.taxonomySequence = (this.taxonomySequence || 0) + 1;
      clearTimeout(this.searchTimer);
      this.setData({ products: [], categories: [], tags: [], manager: '', productMenu: null, statusFilter: false, actionBusy: false, filterTagEditing: false,
        query: '', categoryId: '', tagId: '', archived: false });
      this.refresh();
    },
  },

  lifetimes: {
    attached() {
      this.active = true;
      this.sequence = 0;
      this.refresh();
    },
    detached() {
      this.disposeUiDialogs();
      this.active = false;
      clearTimeout(this.searchTimer);
      this.sequence = (this.sequence || 0) + 1;
    },
  },

  methods: {
    ...uiActionMethods,
    ...uiDialogMethods,
    identity() { return `${this.data.merchantId}/${this.data.sessionToken}`; },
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
      const identity = this.identity();
      const taxonomies = await this.loadTaxonomies();
      if (!this.active || identity !== this.identity()) return;
      if (!this.data.taxonomiesOnly) return this.loadProducts();
      if (taxonomies && this.taxonomiesChanged) {
        this.taxonomiesChanged = false;
        this.triggerEvent('taxonomychange', taxonomies);
      }
    },

    async loadTaxonomies() {
      const identity = this.identity();
      const sequence = this.taxonomySequence = (this.taxonomySequence || 0) + 1;
      const current = () => this.active && identity === this.identity() && sequence === this.taxonomySequence;
      this.setData({ taxonomyError: '', taxonomyLoading: true });
      try {
        const [categories, tags] = await Promise.all([this.api('/categories'), this.api('/tags')]);
        if (!current()) return;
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
        if (current() && !this.accessError(error)) this.setData({ taxonomyError: error.message });
      } finally {
        if (current()) this.setData({ taxonomyLoading: false });
      }
    },

    async loadProducts(append = false) {
      const { listState, paging, query, categoryId, tagId, archived, categories, tags, products, total } = this.data;
      if (append && (listState !== 'ready' || paging || products.length >= total)) return;
      const sequence = this.sequence = (this.sequence || 0) + 1;
      const identity = this.identity();
      const current = () => this.active && identity === this.identity() && sequence === this.sequence;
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
          return { id: item.id, name: item.name, sku: item.sku, archived: Boolean(item.archived),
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
      this.sequence = (this.sequence || 0) + 1;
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
    openStatusFilter() { wx.hideKeyboard?.(); this.showManager('tags'); this.setData({ statusFilter: true, filterTagEditing: false }); },
    closeStatusFilter() {
      if (this.data.managerBusy) return;
      this.setData({ statusFilter: false, manager: '', managerId: '', managerName: '', managerError: '', filterTagEditing: false });
    },
    selectStatus(event) {
      if (this.data.managerBusy) return;
      this.closeStatusFilter();
      this.setData({ archived: event.currentTarget.dataset.archived === true || event.currentTarget.dataset.archived === 'true' });
      return this.searchNow();
    },
    manageTags() { this.closeStatusFilter(); this.showManager('tags'); },
    openProductMenu(event) {
      const product = this.data.products.find(row => row.id === event.currentTarget.dataset.id);
      if (!product || this.data.actionBusy) return;
      this.setData({ productMenu: { id: product.id, title: product.name, variant: 'menu', items: this.data.archived
        ? [{ label: '恢复展示', action: 'restore' }, { label: '删除', action: 'delete' }]
        : [{ label: '编辑', action: 'edit' }, { label: '归档', action: 'archive' }, { label: '删除', action: 'delete' }] } });
    },
    closeProductMenu() { if (!this.data.actionBusy) this.setData({ productMenu: null }); },
    async productMenuAction(event) {
      const menu = this.data.productMenu;
      if (!menu || this.data.actionBusy) return;
      if (event.detail.action !== 'select') return this.closeProductMenu();
      const action = menu.items[event.detail.tapIndex]?.action;
      if (!action) return;
      this.setData({ productMenu: null });
      if (action === 'edit') return this.openProduct({ currentTarget: { dataset: { mode: 'edit', id: menu.id } } });
      const identity = this.identity();
      if (action === 'delete' && !(await confirmModal(this, { title: '删除款式？', content: `「${menu.title}」会从展示库移除，已发名片仍保留原内容。`, confirmText: '删除' }))) return;
      if (!this.active || identity !== this.identity() || this.data.actionBusy) return;
      this.setData({ actionBusy: true, listError: '' });
      try {
        await this.api(`/products/${encodeURIComponent(menu.id)}${action === 'delete' ? '' : '/status'}`, {
          method: action === 'delete' ? 'DELETE' : 'PATCH', ...(action === 'delete' ? {} : { data: { archived: action === 'archive' } }),
        });
        if (!this.active || identity !== this.identity()) return;
        this.triggerEvent('contentchange', { scope: 'catalog' });
        await this.loadProducts();
      } catch (error) { if (this.active && identity === this.identity() && !this.accessError(error)) this.setData({ listError: error.message }); }
      finally { if (this.active && identity === this.identity()) this.setData({ actionBusy: false }); }
    },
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
      const identity = this.identity();
      const current = () => this.active && identity === this.identity();
      this.navigating = true;
      wx.navigateTo({
        url: '/pages/catalog/product',
        events: {
          catalogUpdated: () => { if (current()) { this.triggerEvent('contentchange', { scope: 'catalog' }); this.refresh(); } },
          catalogCardsRequested: () => { if (current()) this.triggerEvent('opencards'); },
          catalogAccessError: (error) => { if (current()) this.accessError(error); },
          catalogEditState: (detail) => { if (current()) this.triggerEvent('editstate', detail); },
        },
        success: ({ eventChannel }) => eventChannel.emit('catalogProduct', { merchantId, sessionToken, mode, id: id || '', uiConfig: this.data.resolvedUiConfig }),
        fail: () => { if (current()) this.setData({ listError: '内容页面暂时无法打开，请重试。' }); },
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
    addFilterTag() {
      if (this.data.managerBusy) return;
      this.setData({ managerId: '', managerName: '', managerError: '', filterTagEditing: true });
    },

    renameManaged(event) {
      if (this.data.managerBusy) return;
      const { id } = event.currentTarget.dataset;
      if (this.data.manager === 'categories' && this.data.managerId === id) return this.resetManagerEdit();
      const row = this.data.managerItems.find((item) => item.id === id);
      if (row) this.setData({ managerId: row.id, managerName: row.name, managerError: '', filterTagEditing: this.data.statusFilter });
    },

    resetManagerEdit() { wx.hideKeyboard?.(); this.setData({ managerId: '', managerName: '', managerError: '', filterTagEditing: false }); },

    async changeManaged(path, method, data) {
      const identity = this.identity();
      this.setData({ managerBusy: true, managerError: '' });
      try {
        await this.api(path, { method, data });
        if (!this.active || identity !== this.identity()) return;
        this.taxonomiesChanged = this.data.taxonomiesOnly;
        this.resetManagerEdit();
        await this.refresh();
        if (this.active && identity === this.identity() && !this.data.taxonomiesOnly) this.triggerEvent('taxonomychange', { tags: this.data.tags });
      } catch (error) {
        if (this.active && identity === this.identity() && !this.accessError(error)) this.setData({ managerError: error.message });
      } finally {
        if (this.active && identity === this.identity()) this.setData({ managerBusy: false });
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
      const identity = this.identity();
      if (!manager || managerBusy) return;
      const row = this.data.managerItems.find((item) => item.id === event.currentTarget.dataset.id);
      if (!row) return;
      const accepted = await confirmModal(this, {
        title: `删除「${row.name}」？`,
        content: manager === 'categories' ? '已用到此分类的内容需要先改为其他分类。' : '内容会保留，并移除这个标签。',
        confirmText: '删除', confirmColor: '#242424',
      });
      if (accepted && this.active && identity === this.identity() && this.data.manager === manager && !this.data.managerBusy) {
        await this.changeManaged(`/${manager}/${encodeURIComponent(row.id)}`, 'DELETE');
      }
    },
  },
});
