const { uiActionMethods } = require('../../lib/ui-action');
const { request } = require('../../lib/api');
const { navigationMetrics } = require('../../lib/navigation');
const { configFor } = require('../../lib/ui-config');
const { v2EditorData, v2EditorMethods } = require('./v2-editor');
const { setDisplayLimit } = require('./model-v2');
const {
  templateModules, merchantCards, cleanDraft, changeCategory, categoryConfig, selectorKey, selectionState,
  confirmModal, openCardPreview, limitForm, submitLimit,
} = require('./model');

function blankDraft(company) {
  return {
    name: '',
    sections: { intro: { selected: Boolean(company.intro?.enabled && (company.description || company.intro.mediaIds.length)) } },
    categories: [],
  };
}

function countVisible(selected, limit) {
  return limit === null ? selected : Math.min(selected, limit);
}

const { uiDialogData, uiDialogMethods } = require('../../lib/ui-dialog');

Page({
  ...uiActionMethods,
  data: {
    ...uiDialogData,
    ...v2EditorData,
    uiConfig: configFor(null),
    statusBarHeight: 0, navigationHeight: 48, navigationPadding: 90,
    loading: true, canReload: false, loadError: '', formError: '', busy: false, saving: false,
    tab: 'home', draft: null, moduleRows: [], categoryRows: [], moduleCount: 2, selectionCount: 0, displayCount: 0,
    limitDialog: null, nameFocused: false,
  },

  ...uiDialogMethods,
  ...v2EditorMethods,

  onLoad() {
    this.active = true;
    this.expanded = new Set(['series']);
    this.setData(navigationMetrics());
    this.channel = this.getOpenerEventChannel();
    this.channel?.once?.('templateEditor', ({ merchantId, sessionToken, templateId, returnDepth }) => {
      this.merchantId = merchantId;
      this.sessionToken = sessionToken;
      this.templateId = templateId;
      this.returnDepth = returnDepth === 2 ? 2 : 1;
      this.setData({ canReload: true });
      this.load();
    });
    this.routeTimer = setTimeout(() => {
      if (this.active && !this.merchantId) this.setData({ loading: false, loadError: '请从工作台的名片栏目进入。' });
    }, 1000);
  },

  onUnload() { this.disposeUiDialogs(); this.active = false; this.v2Scope = null; clearTimeout(this.routeTimer); clearTimeout(this.v2SearchTimer); clearTimeout(this.v2CountTimer); },

  api(path, options) { return merchantCards(this.merchantId, this.sessionToken, path, options); },

  accessError(error) {
    if (error.status !== 401 && error.status !== 403) return false;
    this.channel?.emit('templateAccessError', { status: error.status, message: error.message });
    this.setData({ loadError: error.message, canReload: false });
    return true;
  },

  async load() {
    if (!this.merchantId) return;
    const scope = this.editorLoadScope = Symbol();
    this.setData({ loading: true, loadError: '', formError: '' });
    try {
      const saved = this.templateId ? await this.api('/templates/' + encodeURIComponent(this.templateId)) : null;
      if (!this.active || scope !== this.editorLoadScope) return;
      if (!saved || saved.schemaVersion === 2) { await this.loadV2(saved); return; }
      this.v2Scope = null;
      this.setData({ v2: false });
      const [company, categories] = await Promise.all([
        request('/api/merchants/' + encodeURIComponent(this.merchantId) + '/company/profile', { token: this.sessionToken }),
        this.api('/options/categories'),
      ]);
      if (!this.active || scope !== this.editorLoadScope) return;
      this.company = company;
      this.setData({ uiConfig: configFor(company) });
      this.categories = categories.items;
      const draft = saved ? cleanDraft(saved) : blankDraft(company);
      this.baseline = JSON.stringify(draft);
      this.renderDraft(draft);
    } catch (error) {
      if (this.active && scope === this.editorLoadScope && !this.accessError(error)) this.setData({ loadError: error.message });
    } finally {
      if (this.active && scope === this.editorLoadScope) this.setData({ loading: false });
    }
  },

  renderDraft(draft = this.data.draft) {
    if (draft?.schemaVersion === 2) return this.renderV2Draft(draft);
    const { company } = this;
    let moduleCount = 2;
    const moduleRows = templateModules(company, this.data.uiConfig).map(({ key, label }) => {
      const config = draft.sections[key] || { itemIds: [], limit: null };
      const section = company[key];
      const intro = key === 'intro';
      const items = intro ? [] : section.items.filter(item => item.title && (key !== 'qualifications' || item.mediaIds.length));
      const available = section.enabled && (intro ? Boolean(company.description || section.mediaIds.length) : items.length > 0);
      const expanded = available && !intro && this.expanded.has(key);
      const selectedIds = new Set(config.itemIds || []);
      const selectedCount = available ? (intro ? Number(Boolean(config.selected)) : items.filter(item => selectedIds.has(item.id)).length) : 0;
      if (selectedCount) moduleCount += 1;
      return {
        key, label, available, expanded, intro, selectedCount, total: intro ? 1 : items.length,
        state: selectionState(selectedCount, intro ? 1 : items.length),
        limit: config.limit ?? null, limitLabel: config.limit == null ? '全部' : '最多 ' + config.limit + ' 个',
        items: expanded ? items.map(item => ({ id: item.id, title: item.title, selected: selectedIds.has(item.id) })) : [],
      };
    }).filter(row => row.available);
    let selectionCount = 0;
    let displayCount = 0;
    const categoryRows = this.categories.map(category => {
      const { productIds, limit } = categoryConfig(draft, category.id);
      const selectedCount = Math.min(category.total, productIds.length);
      const visibleCount = countVisible(selectedCount, limit);
      selectionCount += selectedCount;
      displayCount += visibleCount;
      return {
        ...category, selector: selectorKey(category.id), state: selectionState(selectedCount, category.total), selectedCount, visibleCount,
        limitLabel: limit === null ? '全部' : '最多 ' + limit + ' 项',
      };
    });
    this.setData({ draft, moduleRows, categoryRows, moduleCount, selectionCount, displayCount });
  },

  nameInput(event) { this.setData({ 'draft.name': event.detail.value, formError: '' }); },
  focusName() { this.setData({ nameFocused: true }); },
  blurName() { this.setData({ nameFocused: false }); },

  selectTab(event) { this.setData({ tab: event.currentTarget.dataset.tab, formError: '' }); },

  toggleModule(event) {
    if (this.data.saving) return;
    const { key } = event.currentTarget.dataset;
    const row = this.data.moduleRows.find(item => item.key === key);
    if (!row?.available) return;
    const { draft } = this.data;
    const full = row.state === 'checked';
    const selected = row.intro ? { selected: !full } : {
      itemIds: full ? [] : this.company[key].items.filter(item => key !== 'qualifications' || item.mediaIds.length).map(item => item.id),
      limit: row.limit,
    };
    if (!full && !row.intro) this.expanded.add(key);
    this.renderDraft({ ...draft, sections: { ...draft.sections, [key]: selected } });
  },

  expandModule(event) {
    const { key } = event.currentTarget.dataset;
    const row = this.data.moduleRows.find(item => item.key === key);
    if (!row?.available) return;
    if (row.intro) {
      this.toggleModule(event);
      return;
    }
    if (this.expanded.has(key)) this.expanded.delete(key);
    else this.expanded.add(key);
    this.renderDraft();
  },

  toggleModuleItem(event) {
    if (this.data.saving) return;
    const { key, id } = event.currentTarget.dataset;
    const row = this.data.moduleRows.find(item => item.key === key);
    if (!row?.items.some(item => item.id === id)) return;
    const { draft } = this.data;
    const previous = draft.sections[key] || { itemIds: [], limit: null };
    const itemIds = previous.itemIds.includes(id) ? previous.itemIds.filter(item => item !== id) : [...previous.itemIds, id];
    this.renderDraft({ ...draft, sections: { ...draft.sections, [key]: { ...previous, itemIds } } });
  },

  async selectCategory(event) {
    if (this.data.busy || this.data.saving) return;
    const { id } = event.currentTarget.dataset;
    const category = this.data.categoryRows.find(item => item.id === id);
    if (!category?.total) return;
    this.setData({ busy: true, formError: '' });
    try {
      const { ids } = category.state === 'checked' ? { ids: [] } :
        await this.api('/options/product-ids?categoryId=' + encodeURIComponent(id));
      if (this.active) {
        const config = categoryConfig(this.data.draft, id);
        this.renderDraft(changeCategory(this.data.draft, { ...config, productIds: ids }));
      }
    } catch (error) {
      if (this.active && !this.accessError(error)) this.setData({ formError: error.message });
    } finally {
      if (this.active) this.setData({ busy: false });
    }
  },

  openPicker(event) {
    if (this.navigating || this.data.busy || this.data.saving) return;
    const { id } = event.currentTarget.dataset;
    const category = this.categories.find(item => item.id === id);
    if (!category) return;
    this.navigating = true;
    wx.navigateTo({
      url: '/pages/templates/picker',
      events: {
        categoryPicked: config => {
          if (this.active && config.categoryId === id) this.renderDraft(changeCategory(this.data.draft, config));
        },
        pickerAccessError: error => { if (this.active) this.accessError(error); },
      },
      success: ({ eventChannel }) => eventChannel.emit('chooseProducts', {
        merchantId: this.merchantId, sessionToken: this.sessionToken, category, config: categoryConfig(this.data.draft, id), uiConfig: this.data.uiConfig,
      }),
      fail: () => this.setData({ formError: '无法打开选项页，请重试。' }),
      complete: () => { this.navigating = false; },
    });
  },

  openLimit(event) {
    if (this.data.saving) return;
    const { scope, key } = event.currentTarget.dataset;
    const limit = scope === 'section' ? (this.data.draft.sections[key]?.limit ?? null) : categoryConfig(this.data.draft, key).limit;
    this.setData({ limitDialog: limitForm(scope, key, limit, scope === 'section' ? '个' : '项') });
  },

  closeLimit() { this.setData({ limitDialog: null }); },
  keepLimitOpen() {},
  selectLimitMode(event) { this.setData({ 'limitDialog.mode': event.currentTarget.dataset.mode, 'limitDialog.error': '' }); },
  inputLimit(event) { this.setData({ 'limitDialog.value': event.detail.value, 'limitDialog.mode': 'max', 'limitDialog.error': '' }); },

  confirmLimit() {
    const { limitDialog, draft } = this.data;
    try {
      const limit = submitLimit(limitDialog);
      if (limitDialog.scope === 'section') {
        const { key } = limitDialog;
        const previous = draft.sections[key] || { itemIds: [] };
        this.renderDraft({ ...draft, sections: { ...draft.sections, [key]: { ...previous, limit } } });
      } else {
        this.renderDraft(changeCategory(draft, { ...categoryConfig(draft, limitDialog.key), limit }));
      }
      this.closeLimit();
    } catch (error) {
      this.setData({ 'limitDialog.error': error.message });
    }
  },

  async back() {
    if (this.data.busy || this.data.saving || this.data.v2Selecting) return;
    const unsaved = this.data.draft && JSON.stringify(this.data.draft) !== this.baseline;
    if (unsaved && !(await confirmModal(this, { title: '放弃修改？', content: '返回后将保留上一次保存的模板。', confirmText: '放弃' }))) return;
    wx.navigateBack();
  },

  draftForSubmit() {
    const { draft } = this.data;
    if (draft?.schemaVersion === 2) {
      try {
        const value = setDisplayLimit(draft, this.data.v2LimitText);
        if (!value.name.trim()) throw new Error('请填写名片名称。');
        return cleanDraft({ ...value, name: value.name.trim() });
      } catch (error) { this.setData({ formError: error.message }); return null; }
    }
    const name = draft.name.trim();
    if (!name) {
      this.setData({ formError: '请填写模板名称。' });
      return null;
    }
    return { ...draft, name };
  },

  preview() {
    if (this.data.busy || this.data.saving || this.data.v2Selecting) return;
    const draft = this.draftForSubmit();
    if (!draft) return;
    this.setData({ formError: '' });
    const unsaved = !this.templateId || JSON.stringify(draft) !== this.baseline;
    openCardPreview(this, {
      merchantId: this.merchantId, sessionToken: this.sessionToken, templateId: this.templateId,
      draft: unsaved ? draft : undefined, fromEditor: true,
    }, {
      cardAccessError: error => { if (this.active) this.accessError(error); },
    });
  },

  async save() {
    if (this.data.busy || this.data.saving || this.data.v2Selecting) return;
    const draft = this.draftForSubmit();
    if (!draft) return;
    this.setData({ saving: true, formError: '' });
    const scope = { merchantId: this.merchantId, sessionToken: this.sessionToken, templateId: this.templateId, load: this.editorLoadScope };
    const current = () => this.active && scope.merchantId === this.merchantId && scope.sessionToken === this.sessionToken && scope.templateId === this.templateId && scope.load === this.editorLoadScope;
    try {
      const path = this.templateId ? '/templates/' + encodeURIComponent(this.templateId) : '/templates';
      const saved = await this.api(path, { method: this.templateId ? 'PUT' : 'POST', data: draft });
      if (!current()) return;
      this.channel.emit('templateSaved', saved);
      wx.navigateBack({ delta: this.returnDepth });
    } catch (error) {
      if (current() && !this.accessError(error)) this.setData({ formError: error.message });
    } finally {
      if (current()) this.setData({ saving: false });
    }
  },
});
