const { uiActionMethods } = require('../../lib/ui-action');
const api = require('../../lib/ui2-api');
const { HOME_MODULE_IDS, moduleMeta, layoutDraft, withLayout, moveItem, copy } = require('../../lib/home-model');
const { createHomeSaveController } = require('../../lib/home-save-controller');
const { uiDialogData, uiDialogMethods, showActionSheet, confirmModal } = require('../../lib/ui-dialog');

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { merchantId: String, sessionToken: String, uiConfig: Object, company: Object },
  data: { ...uiDialogData, rows: [], loading: true, error: '', saving: false, conflict: false, draggingId: '' },
  observers: {
    'merchantId,sessionToken'(merchantId, sessionToken) { if (this.active && this.scope !== merchantId + '/' + sessionToken) this.refresh(); },
    uiConfig() { if (this.controller) this.render(this.controller.state()); },
  },
  lifetimes: {
    attached() { this.active = true; this.loadGeneration = 0; this.refresh(); },
    detached() { this.active = false; this.loadGeneration++; this.controller?.dispose(); this.disposeUiDialogs(); this.scope = ''; },
  },
  methods: {
    ...uiActionMethods,
    ...uiDialogMethods,
    context() { return { merchantId: this.data.merchantId, sessionToken: this.data.sessionToken }; },
    accessError(error) { if (![401, 403].includes(error.status)) return false; this.triggerEvent('accesserror', { status: error.status, message: error.message }); return true; },
    async load() { return this.refresh(); },
    async refresh() {
      const context = this.context();
      if (!this.active) return;
      if (!context.merchantId || !context.sessionToken) { this.scope = ''; this.loadGeneration++; this.controller?.dispose(); this.controller = null; this.setData({ rows: [], loading: false, error: '', saving: false, conflict: false }); return; }
      const scope = context.merchantId + '/' + context.sessionToken;
      if (this.scope === scope && this.controller?.state().pending) return;
      this.scope = scope; const generation = ++this.loadGeneration;
      this.controller?.dispose(); this.setData({ loading: true, error: '', rows: [], saving: false, conflict: false });
      const current = () => this.active && generation === this.loadGeneration;
      try {
        const record = await api.getHome(context); if (!current()) return;
        this.controller = createHomeSaveController({
          read: () => api.getHome(context), write: (version, layout) => api.saveHomeLayout(context, { expectedDataVersion: version, ...layout }),
          select: value => layoutDraft(value.home),
          onState: state => { if (current()) this.render(state); },
          onSaved: value => { if (current()) this.triggerEvent('contentchange', { scope: 'home', dataVersion: value.dataVersion }); },
          onAccessError: error => { if (current()) this.accessError(error); },
        });
        this.controller.start(record);
      } catch (error) { if (current()) { this.accessError(error); this.setData({ error: error.message || '首页加载失败，请重试。' }); } }
      finally { if (current()) this.setData({ loading: false }); }
    },
    render(state) {
      if (!state.desired || !this.active) return;
      this.setData({ rows: state.desired.moduleOrder.map(id => ({ ...moduleMeta(id, this.data.uiConfig), enabled: id === 'hero' || state.desired.visibility[id], locked: id === 'hero' })), error: state.error, saving: state.saving, conflict: state.conflict });
    },
    toggle(event) {
      const id = event.currentTarget.dataset.id;
      if (id === 'hero' || !HOME_MODULE_IDS.includes(id) || !this.controller) return;
      const layout = copy(this.controller.state().desired); layout.visibility[id] = !layout.visibility[id]; layout.visibility.hero = true;
      return this.controller.setDesired(layout);
    },
    reorder(from, to) {
      const layout = copy(this.controller?.state().desired); if (!layout) return;
      layout.moduleOrder = moveItem(layout.moduleOrder, from, to); return this.controller.setDesired(layout);
    },
    dragStart(event) {
      const id = event.currentTarget.dataset.id;
      const touch = event.touches?.[0]; if (!touch) return;
      this.drag = { id, startY: touch.clientY, delta: 0 }; this.setData({ draggingId: id });
    },
    dragMove(event) { if (this.drag && event.touches?.[0]) this.drag.delta = event.touches[0].clientY - this.drag.startY; },
    dragCancel() { this.drag = null; this.setData({ draggingId: '' }); },
    dragEnd() {
      const drag = this.drag; this.drag = null; this.setData({ draggingId: '' });
      if (!drag || Math.abs(drag.delta) < 20) return;
      this.suppressSortTap = true;
      const order = this.controller.state().desired.moduleOrder;
      const width = wx.getWindowInfo?.().windowWidth || 420;
      const from = order.indexOf(drag.id), shift = Math.round(drag.delta / (94 * width / 420));
      this.reorder(from, Math.max(0, Math.min(order.length - 1, from + shift)));
    },
    async sortMenu(event) {
      if (this.suppressSortTap) { this.suppressSortTap = false; return; }
      const id = event.currentTarget.dataset.id, order = this.controller?.state().desired?.moduleOrder;
      if (!order) return;
      const index = order.indexOf(id);
      const result = await showActionSheet(this, { title: '调整模块位置', itemList: [{ label: '上移', disabled: index === 0 }, { label: '下移', disabled: index === order.length - 1 }] });
      if (result.confirm) this.reorder(index, index + (result.tapIndex === 0 ? -1 : 1));
    },
    async retry() {
      if (!this.controller) return this.refresh();
      if (this.data.conflict && !await confirmModal(this, { title: '保存当前排序与显隐？', content: '其他位置的首页排序与显隐将被当前草稿替换。', confirmText: '保存草稿' })) return;
      return this.controller.retry({ overwrite: this.data.conflict });
    },
    async openEditor(event) {
      const moduleId = event.currentTarget.dataset.id; if (!HOME_MODULE_IDS.includes(moduleId)) return;
      await this.controller?.save();
      if (!this.active || this.controller?.state().error) return;
      const context = this.context(), scope = this.scope;
      wx.navigateTo({ url: '/pages/home/' + moduleId, events: {
        homeSaved: () => { if (this.active && this.scope === scope) this.refresh(); },
        homeAccessError: error => { if (this.active && this.scope === scope) this.accessError(error); },
      }, success: result => result.eventChannel.emit('homeEditor', { ...context, moduleId }), fail: () => { if (this.active) this.setData({ error: '无法打开编辑，请重试。' }); } });
    },
    preview() {
      const state = this.controller?.state(); if (!state?.record) return;
      this.triggerEvent('preview', { draft: { schemaVersion: 2, name: '首页预览', sections: Object.fromEntries(HOME_MODULE_IDS.map(id => [id, { selected: true }])), publicGroupSelections: [], displayLimit: null }, homeRecord: { ...copy(state.record), home: withLayout(state.record.home, state.desired) }, uiConfig: this.data.uiConfig });
    },
  },
});
