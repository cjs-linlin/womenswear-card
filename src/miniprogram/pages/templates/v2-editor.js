const { request } = require('../../lib/api');
const { readConfig, getHome } = require('../../lib/ui2-api');
const { downloadMedia } = require('../../lib/media');
const { blankDraftV2, cleanDraftV2, groupSelection, changeGroupSelection, setDisplayLimit, enabledGroups, uniqueSelection } = require('./model-v2');
const { matchingProductIds } = require('../../lib/catalog-model-v2');

const v2EditorData = { v2: false, v2Groups: [], activeGroupId: '', v2Products: [], v2Tags: [], v2Query: '', v2TagId: '',
  v2LimitText: '', limitFocused: false, v2Page: 0, v2Total: 0, v2Loading: false, v2Paging: false, v2AllState: '', v2Selecting: false };
const v2EditorMethods = {
  v2Catalog(path, options) { return request(`/api/merchants/${encodeURIComponent(this.merchantId)}/catalog${path}`, { ...options, token: this.sessionToken }); },
  async loadV2(saved) {
    const scope = this.v2Scope = Symbol();
    const context = { merchantId: this.merchantId, sessionToken: this.sessionToken };
    const [config, home, tags] = await Promise.all([readConfig(context), getHome(context), this.v2Catalog('/tags')]);
    if (!this.active || scope !== this.v2Scope) return;
    this.homeRecord = home; this.v2Config = config.config;
    const groups = enabledGroups(config.config), draft = saved ? cleanDraftV2(saved) : blankDraftV2(home.home);
    this.setData({ v2: true, uiConfig: config.config, v2Tags: tags.items || [], activeGroupId: groups[0].id });
    this.v2GroupDefinitions = groups; this.baseline = JSON.stringify(draft);
    this.renderV2Draft(draft); await this.loadV2Products(true);
  },
  renderV2Draft(draft = this.data.draft) {
    const groups = (this.v2GroupDefinitions || enabledGroups(this.v2Config)).map(group => ({ ...group, count: groupSelection(draft, group.id).length }));
    const selected = new Set(groupSelection(draft, this.data.activeGroupId));
    const products = this.data.v2Products.map(product => ({ ...product, selected: selected.has(product.id) }));
    const selectedCount = uniqueSelection(draft).length, currentCount = products.filter(product => product.selected).length;
    this.setData({ draft, v2Groups: groups, v2Products: products, selectionCount: selectedCount,
      displayCount: draft.displayLimit === null ? selectedCount : Math.min(selectedCount, draft.displayLimit),
      v2LimitText: draft.displayLimit === null ? '' : String(draft.displayLimit),
      v2AllState: products.length && currentCount === products.length ? 'checked' : currentCount ? 'mixed' : '' });
    this.refreshV2PreviewCount();
  },
  refreshV2PreviewCount() {
    clearTimeout(this.v2CountTimer); const draft = cleanDraftV2(this.data.draft), scope = this.v2Scope, key = JSON.stringify(draft);
    this.v2CountKey = key;
    this.v2CountTimer = setTimeout(async () => {
      try {
        const result = await this.api('/preview', { method: 'POST', data: { ...draft, name: draft.name || '名片预览' } });
        if (this.active && scope === this.v2Scope && this.v2CountKey === key) this.setData({ displayCount: result.productCount });
      } catch { /* The explicit save/preview surfaces validation errors; counting never erases a draft. */ }
    }, 180);
  },
  async loadV2Products(reset = false) {
    const scope = this.v2Scope, epoch = this.v2QueryEpoch = Symbol();
    const page = reset ? 1 : this.data.v2Page + 1;
    this.setData({ v2Loading: reset, v2Paging: !reset, formError: '' });
    const query = `?page=${page}&limit=20&q=${encodeURIComponent(this.data.v2Query)}&tagId=${encodeURIComponent(this.data.v2TagId)}`;
    try {
      const result = await this.v2Catalog('/products' + query);
      if (!this.active || scope !== this.v2Scope || epoch !== this.v2QueryEpoch) return;
      const products = reset ? result.items : [...this.data.v2Products, ...result.items.filter(item => !this.data.v2Products.some(previous => previous.id === item.id))];
      this.setData({ v2Products: products, v2Page: page, v2Total: result.total }); this.renderV2Draft();
      await Promise.allSettled(products.map(async (product, index) => {
        if (!product.mediaIds?.[0] || product.cover) return;
        const cover = await downloadMedia(this.merchantId, this.sessionToken, product.mediaIds[0]);
        if (this.active && scope === this.v2Scope && epoch === this.v2QueryEpoch) this.setData({ [`v2Products[${index}].cover`]: cover });
      }));
    } catch (error) { if (this.active && scope === this.v2Scope && epoch === this.v2QueryEpoch && !this.accessError(error)) this.setData({ formError: error.message }); }
    finally { if (this.active && scope === this.v2Scope && epoch === this.v2QueryEpoch) this.setData({ v2Loading: false, v2Paging: false }); }
  },
  changeV2Group(event) {
    if (this.data.saving || this.data.v2Selecting) return;
    const id = event.currentTarget.dataset.id;
    if (!this.data.v2Groups.some(group => group.id === id)) return;
    this.setData({ activeGroupId: id }); this.renderV2Draft();
  },
  inputV2Query(event) {
    this.setData({ v2Query: event.detail.value }); clearTimeout(this.v2SearchTimer);
    this.v2SearchTimer = setTimeout(() => { if (this.active) this.loadV2Products(true); }, 180);
  },
  selectV2Tag(event) { if (this.data.v2Selecting) return; this.setData({ v2TagId: event.currentTarget.dataset.id || '' }); return this.loadV2Products(true); },
  toggleV2Product(event) {
    if (this.data.saving || this.data.v2Selecting) return;
    const id = event.currentTarget.dataset.id;
    if (!this.data.v2Products.some(product => product.id === id)) return;
    const selected = groupSelection(this.data.draft, this.data.activeGroupId).includes(id);
    this.renderV2Draft(changeGroupSelection(this.data.draft, this.data.activeGroupId, [id], !selected));
  },
  async selectAllV2Current() {
    if (this.data.v2Selecting || this.data.saving) return;
    const scope = this.v2Scope, groupId = this.data.activeGroupId, query = this.data.v2Query, tagId = this.data.v2TagId;
    this.setData({ v2Selecting: true, formError: '' });
    try {
      const ids = await matchingProductIds(this.v2Catalog.bind(this), { query, tagId, archived: false,
        isCurrent: () => this.active && scope === this.v2Scope && groupId === this.data.activeGroupId && query === this.data.v2Query && tagId === this.data.v2TagId });
      if (!this.active || scope !== this.v2Scope || groupId !== this.data.activeGroupId || query !== this.data.v2Query || tagId !== this.data.v2TagId) return;
      const selected = new Set(groupSelection(this.data.draft, groupId));
      this.renderV2Draft(changeGroupSelection(this.data.draft, groupId, ids, !ids.length || !ids.every(id => selected.has(id))));
    } catch (error) { if (this.active && scope === this.v2Scope && !this.accessError(error)) this.setData({ formError: error.message }); }
    finally { if (this.active && scope === this.v2Scope) this.setData({ v2Selecting: false }); }
  },
  inputV2Limit(event) {
    this.setData({ v2LimitText: event.detail.value, formError: '' });
    try { const draft = setDisplayLimit(this.data.draft, event.detail.value); this.setData({ draft }); this.refreshV2PreviewCount(); }
    catch (error) { this.setData({ formError: error.message }); }
  },
  focusV2Limit() { this.setData({ limitFocused: true }); },
  blurV2Limit() { this.setData({ limitFocused: false }); },
  moreV2Products() { if (!this.data.v2Paging && !this.data.v2Loading && this.data.v2Products.length < this.data.v2Total) return this.loadV2Products(); },
};
module.exports = { v2EditorData, v2EditorMethods };
