const { uiActionMethods } = require('../../lib/ui-action');
const api = require('../../lib/ui2-api');
const { moduleDraft, moduleMeta, makeHomeView, moveItem, newItemId, copyProduct, assertModule, copy, HOME_MODULE_IDS } = require('../../lib/home-model');
const { createHomeSaveController } = require('../../lib/home-save-controller');
const { createMediaQueue, hydrateMedia, downloadMedia } = require('../../lib/media');
const { requestImageCrop } = require('../../lib/image-crop');
const { businessIcons, iconSource } = require('../../lib/icons');
const { configForV2 } = require('../../lib/ui-config');
const { navigationMetrics } = require('../../lib/navigation');
const { uiDialogData, uiDialogMethods, showActionSheet, showModal, confirmModal } = require('../../lib/ui-dialog');

function previewDraft() { return { schemaVersion: 2, name: '首页预览', sections: Object.fromEntries(HOME_MODULE_IDS.map(id => [id, { selected: true }])), publicGroupSelections: [], displayLimit: null }; }
function createHomeEditor(routeModule) {
  return {
    ...uiActionMethods,
    data: { ...uiDialogData, iconPickerOpen: false, iconPickerKey: '', moduleId: routeModule, itemPage: routeModule === 'item', title: '', statusBarHeight: 0, navigationHeight: 48, navigationPadding: 90, loading: true, canReload: false, error: '', conflict: false, saving: false, draft: null, rows: [], mediaTiles: [], media: {}, choosing: false, uploading: false, uploadJobs: [], queueFailed: false, mediaRefreshing: false, legacySections: [], showLegacy: false, draggingId: '' },
    ...uiDialogMethods,
    onLoad() {
      this.active = true; this.generation = 1; this.setData(navigationMetrics());
      this.channel = this.getOpenerEventChannel?.();
      this.channel?.once?.(routeModule === 'item' ? 'homeItemEditor' : 'homeEditor', payload => this.initialize(payload));
      this.routeTimer = setTimeout(() => { if (this.active && !this.context) this.setData({ loading: false, error: '请从首页内容管理进入编辑。' }); }, 1000);
    },
    onUnload() { this.iconPickerScope = null; this.active = false; this.generation++; this.controller?.dispose(); this.queue?.dispose(); this.disposeUiDialogs(); clearTimeout(this.routeTimer); },
    async initialize(payload) {
      if (this.context || !payload?.merchantId || !payload?.sessionToken) return;
      const moduleId = routeModule === 'item' ? payload.moduleId : routeModule;
      if (!HOME_MODULE_IDS.includes(moduleId) || (routeModule === 'item' && !['categories', 'featured'].includes(moduleId))) { this.setData({ loading: false, error: '编辑入口无效。' }); return; }
      this.context = { merchantId: payload.merchantId, sessionToken: payload.sessionToken }; this.moduleId = moduleId;
      this.initialPayload = payload; this.editingItemId = payload.item?.id || '';
      this.setData({ moduleId, canReload: true, title: routeModule === 'item' ? '编辑单条图文项' : '编辑' + moduleMeta(moduleId).title });
      this.createQueue(); await this.load();
    },
    accessError(error) {
      if (![401, 403].includes(error.status)) return false;
      this.channel?.emit('homeAccessError', { status: error.status, message: error.message });
      this.setData({ error: error.message, canReload: false }); return true;
    },
    async load() {
      if (!this.context || !this.active) return;
      if (this.controller?.state().pending) return this.retry();
      const gen = this.generation; this.setData({ loading: true, error: '' });
      try {
        const [remote, configuration] = await Promise.all([this.initialPayload.record || api.getHome(this.context), api.readConfig(this.context)]);
        if (!this.active || gen !== this.generation) return;
        this.uiConfig = configForV2({ uiConfig: configuration.config });
        this.controller?.dispose(); this.record = copy(remote);
        this.assets = Object.fromEntries((remote.assets || []).map(asset => [asset.id, asset]));
        this.controller = createHomeSaveController({ read: () => api.getHome(this.context), select: value => moduleDraft(value.home, this.moduleId),
          write: (version, module) => api.saveHomeModule(this.context, this.moduleId, { expectedDataVersion: version, module }),
          onState: state => { if (this.active && gen === this.generation) { this.record = state.record || this.record; this.render(state); } },
          onAccessError: error => { if (this.active && gen === this.generation) this.accessError(error); },
        });
        this.controller.start(remote);
        if (routeModule === 'item') {
          const desired = copy(this.initialPayload.draft || moduleDraft(remote.home, this.moduleId));
          this.itemDraft = copy(this.initialPayload.item || { id: newItemId(), title: '', description: '', mediaIds: [] });
          this.editingItemId = this.itemDraft.id;
          if (!desired.items.some(row => row.id === this.itemDraft.id)) desired.items.push(copy(this.itemDraft));
          this.controller.setDesired(desired, { save: false });
        }
        this.initialPayload = { ...this.initialPayload, record: null, draft: null, item: null };
        this.render(this.controller.state());
        const view = makeHomeView(remote.home, {}, this.uiConfig);
        this.setData({ legacySections: view.legacySections });
        await this.hydrate(remote.assets || [], gen);
      } catch (error) { if (this.active && gen === this.generation) { this.accessError(error); this.setData({ error: error.message || '加载失败，请重试。' }); } }
      finally { if (this.active && gen === this.generation) this.setData({ loading: false }); }
    },
    async hydrate(assets, gen = this.generation) {
      try {
        const media = await hydrateMedia(this.context.merchantId, this.context.sessionToken, assets);
        if (!this.active || gen !== this.generation) return;
        this.setData({ media: { ...this.data.media, ...media } }); this.render(this.controller.state());
      } catch (error) { if (this.active && gen === this.generation) { this.accessError(error); this.setData({ error: error.message }); } }
    },
    render(state) {
      if (!state.desired || !this.active) return;
      const module = state.desired;
      const draft = routeModule === 'item' ? module.items.find(row => row.id === this.editingItemId) || this.itemDraft : module;
      if (!draft) return;
      const tiles = (draft.mediaIds || []).map((id, index) => ({ id, index, kind: this.assets?.[id]?.kind || this.data.media[id]?.kind || 'image', src: this.data.media[id]?.posterSrc || this.data.media[id]?.src || '', isCover: index === 0 }));
      const rows = (module.items || []).map(row => ({ ...row, iconSrc: iconSource(row.icon), cover: this.data.media[row.mediaIds?.[0]]?.src || '' }));
      this.setData({ draft: copy(draft), rows, mediaTiles: tiles, saving: state.saving, conflict: state.conflict, error: state.error || this.localError || '' });
    },
    updateModule(module) { this.localError = ''; this.controller.setDesired(module, { save: false }); },
    fieldInput(event) {
      const field = event.currentTarget.dataset.field;
      if (!['name', 'englishName', 'slogan', 'description', 'title'].includes(field) || !this.controller) return;
      const module = copy(this.controller.state().desired), value = event.detail.value;
      if (routeModule === 'item') { const item = module.items.find(row => row.id === this.editingItemId); if (item) item[field] = value; }
      else module[field] = value;
      this.updateModule(module);
    },
    rowInput(event) {
      const { id, field } = event.currentTarget.dataset; if (!['title', 'description'].includes(field)) return;
      const module = copy(this.controller.state().desired), row = module.items.find(item => item.id === id); if (!row) return;
      row[field] = event.detail.value; this.updateModule(module);
    },
    addRow() {
      const module = copy(this.controller.state().desired), limit = this.moduleId === 'business' ? 6 : 30;
      if (module.items.length >= limit) return;
      module.items.push({ id: newItemId(), title: '', ...(this.moduleId === 'business' ? { icon: 'pen-tool' } : { description: '' }) });
      this.updateModule(module);
    },
    async removeRow(event) {
      const id = event.currentTarget.dataset.id;
      if (!await confirmModal(this, { title: '删除这条内容？', confirmText: '删除' })) return;
      const module = copy(this.controller.state().desired); module.items = module.items.filter(row => row.id !== id); this.updateModule(module);
    },
    chooseIcon(event) {
      if (!this.active || this.data.saving || !this.controller) return;
      const id = String(event.currentTarget.dataset.id ?? ''), row = this.controller.state().desired.items?.find(item => String(item.id) === id);
      if (!row || this.moduleId !== 'business') return;
      this.iconPickerScope = { id, generation: this.generation };
      this.setData({ iconPickerOpen: true, iconPickerKey: row.icon || 'pen-tool' });
    },
    closeIconPicker() { this.iconPickerScope = null; this.setData({ iconPickerOpen: false }); },
    confirmIconPicker(event) {
      const scope = this.iconPickerScope, key = event.detail.key;
      if (!this.active || !scope || scope.generation !== this.generation || !businessIcons.some(icon => icon.key === key) || this.data.saving) return;
      const module = copy(this.controller.state().desired), row = module.items.find(item => item.id === scope.id);
      if (row) { row.icon = key; this.updateModule(module); }
      this.closeIconPicker();
    },
    reorderRows(from, to) { const module = copy(this.controller.state().desired); module.items = moveItem(module.items, from, to); this.updateModule(module); },
    dragStart(event) { if (!event.touches?.[0]) return; this.drag = { id: event.currentTarget.dataset.id, y: event.touches[0].clientY, delta: 0 }; this.setData({ draggingId: this.drag.id }); },
    dragMove(event) { if (this.drag && event.touches?.[0]) this.drag.delta = event.touches[0].clientY - this.drag.y; },
    dragCancel() { this.drag = null; this.setData({ draggingId: '' }); },
    dragEnd() {
      const drag = this.drag; this.drag = null; this.setData({ draggingId: '' }); if (!drag || Math.abs(drag.delta) < 20) return;
      this.suppressSortTap = true; const rows = this.controller.state().desired.items, from = rows.findIndex(row => row.id === drag.id);
      const width = wx.getWindowInfo?.().windowWidth || 420, height = this.moduleId === 'business' ? 88 : 156;
      this.reorderRows(from, Math.max(0, Math.min(rows.length - 1, from + Math.round(drag.delta / (height * width / 420)))));
    },
    async sortRows(event) {
      if (this.suppressSortTap) { this.suppressSortTap = false; return; }
      const index = this.controller.state().desired.items.findIndex(row => row.id === event.currentTarget.dataset.id), count = this.data.rows.length;
      const result = await showActionSheet(this, { title: '调整内容位置', itemList: [{ label: '上移', disabled: index === 0 }, { label: '下移', disabled: index === count - 1 }] });
      if (result.confirm) this.reorderRows(index, index + (result.tapIndex === 0 ? -1 : 1));
    },
    openItem(event) {
      const id = event?.currentTarget?.dataset?.id;
      const module = this.controller.state().desired;
      if (!id && module.items.length >= 30) return;
      const item = id ? module.items.find(row => row.id === id) : { id: newItemId(), title: '', description: '', mediaIds: [] };
      if (!item) return;
      wx.navigateTo({ url: '/pages/home/item', events: {
        homeItemSaved: ({ record }) => { if (this.active) { this.controller.start(record); this.record = copy(record); this.channel?.emit('homeSaved', { scope: 'home', dataVersion: record.dataVersion }); this.assets = { ...this.assets, ...Object.fromEntries((record.assets || []).map(asset => [asset.id, asset])) }; this.hydrate(record.assets || []); } },
        homeAccessError: error => { if (this.active) this.accessError(error); },
      }, success: result => result.eventChannel.emit('homeItemEditor', { ...this.context, moduleId: this.moduleId, item: copy(item), draft: copy(module), record: copy(this.record) }), fail: () => { if (this.active) this.setData({ error: '无法打开图文编辑，请重试。' }); } });
    },
    async importProduct(page = 1, query = '') {
      if (this.data.rows.length >= 30) return;
      const gen = this.generation;
      try {
        const result = await api.ownerRequest(this.context, 'catalog/products?page=' + page + '&limit=20' + (query ? '&q=' + encodeURIComponent(query) : ''));
        if (!this.active || gen !== this.generation) return;
        const items = result.items || [], hasNext = page * 20 < result.total;
        const actions = [...items.map(item => ({ label: item.name || item.title, description: item.sku || '' })), ...(hasNext ? [{ label: '下一页' }] : []), { label: '搜索展示库' }];
        const selected = await showActionSheet(this, { title: '从展示库导入', itemList: actions }); if (!selected.confirm || !this.active) return;
        if (selected.tapIndex === items.length && hasNext) return this.importProduct(page + 1, query);
        if (selected.tapIndex >= items.length) { const search = await showModal(this, { title: '搜索展示库', editable: true, placeholderText: '输入名称或款号', content: query, confirmText: '搜索' }); if (search.confirm) return this.importProduct(1, search.content.trim()); return; }
        const product = items[selected.tapIndex], item = copyProduct(product);
        const image = product.assets?.find(asset => asset.kind === 'image' && product.mediaIds?.includes(asset.id));
        item.mediaIds = image ? [image.id] : [];
        const module = copy(this.controller.state().desired); module.items.push(item); this.updateModule(module);
        if (image) { this.assets[image.id] = image; await this.hydrate([image], gen); }
      } catch (error) { if (this.active && gen === this.generation) { this.accessError(error); this.setData({ error: error.message || '展示库读取失败，请重试。' }); } }
    },
    importFromLibrary() { return this.importProduct(); },
    createQueue() {
      const gen = this.generation;
      this.queue = createMediaQueue({ merchantId: this.context.merchantId, token: this.context.sessionToken,
        prepareFile: (file, kind, control) => kind === 'image' ? requestImageCrop(file, control, { ratio: this.moduleId === 'factory' ? 16 / 9 : 3 / 4, title: '调整展示区域' }) : file,
        onChange: state => { if (this.active && gen === this.generation) this.setData({ choosing: state.choosing, uploading: state.uploading, uploadJobs: state.jobs, queueFailed: state.jobs.some(job => job.state === 'failed') }); },
        onError: (error, job) => {
          if (!this.active || gen !== this.generation) return;
          this.accessError(error);
          if (!job) { this.localError = error.message || '媒体处理失败，请重试。'; this.render(this.controller.state()); }
        },
        onUploaded: (asset, job) => {
          if (!this.active || gen !== this.generation) return;
          this.assets[asset.id] = asset; this.setData({ media: { ...this.data.media, [asset.id]: asset } });
          const module = copy(this.controller.state().desired), target = routeModule === 'item' ? module.items.find(row => row.id === this.editingItemId) : module;
          if (job.replaceId) target.mediaIds = target.mediaIds.map(id => id === job.replaceId ? asset.id : id);
          else if (this.replaceFactory || routeModule === 'item') target.mediaIds = [asset.id];
          else target.mediaIds.push(asset.id);
          this.replaceFactory = false; this.updateModule(module);
          // Every upload increments the account version. Save waits for this chain.
          this.setData({ mediaRefreshing: true });
          this.mediaVersionRefresh = Promise.resolve(this.mediaVersionRefresh).catch(() => {}).then(() => this.controller.refreshVersion()).then(() => { if (this.active && gen === this.generation) this.setData({ mediaRefreshing: false }); }).catch(error => { if (this.active && gen === this.generation) { this.accessError(error); this.localError = error.message; this.setData({ error: error.message, mediaRefreshing: false }); } throw error; });
          this.mediaVersionRefresh.catch(() => {});
        },
      });
    },
    async addMedia(event) {
      if (this.data.uploading || this.data.choosing) return;
      const kind = event?.currentTarget?.dataset?.kind || 'image', current = this.data.draft?.mediaIds || [], max = routeModule === 'item' ? 1 : 3;
      if (this.moduleId === 'factory') {
        const mixed = current.some(id => (this.assets[id]?.kind || 'image') !== kind) || (kind === 'video' && current.length);
        if (mixed && !await confirmModal(this, { title: kind === 'video' ? '改用工厂视频？' : '改用工厂图片？', content: '当前模块的素材将被新素材替换。', confirmText: '继续' })) return;
        this.replaceFactory = Boolean(mixed);
      }
      if (current.length >= max && routeModule !== 'item' && !this.replaceFactory) return;
      return this.queue.choose(kind, kind === 'video' || routeModule === 'item' ? 1 : max - (this.replaceFactory ? 0 : current.length));
    },
    retryUpload(event) { return this.queue.retry(event.currentTarget.dataset.id); },
    removeUpload(event) { this.queue.remove(event.currentTarget.dataset.id); },
    cancelUpload(event) { this.queue.cancel(event.currentTarget.dataset.id); },
    removeMedia(event) {
      const id = event.currentTarget.dataset.id, module = copy(this.controller.state().desired), target = routeModule === 'item' ? module.items.find(row => row.id === this.editingItemId) : module;
      target.mediaIds = target.mediaIds.filter(value => value !== id); this.updateModule(module);
    },
    async mediaMenu(event) {
      const id = event.currentTarget.dataset.id, list = this.data.draft.mediaIds, index = list.indexOf(id), video = this.assets[id]?.kind === 'video';
      const result = await showActionSheet(this, { title: '调整媒体', itemList: [{ label: '设为封面', disabled: index === 0 }, { label: '前移', disabled: index === 0 }, { label: '后移', disabled: index === list.length - 1 }, { label: '重新裁切', disabled: video }] });
      if (!result.confirm || !this.active) return;
      if (result.tapIndex === 3) {
        try { const path = await downloadMedia(this.context.merchantId, this.context.sessionToken, id); if (!this.active) return; const file = await requestImageCrop({ tempFilePath: path, sourceMediaId: id }, null, { ratio: this.moduleId === 'factory' ? 16 / 9 : 3 / 4 }); if (this.active && file) await this.queue.add('image', file, { replaceId: id }); } catch (error) { if (this.active) { this.accessError(error); this.setData({ error: error.message }); } }
        return;
      }
      const module = copy(this.controller.state().desired), target = routeModule === 'item' ? module.items.find(row => row.id === this.editingItemId) : module;
      target.mediaIds = moveItem(target.mediaIds, index, result.tapIndex === 0 ? 0 : index + (result.tapIndex === 1 ? -1 : 1)); this.updateModule(module);
    },
    async save() {
      if (!this.controller || this.data.uploading || this.data.choosing || this.data.queueFailed) return;
      try {
        await this.mediaVersionRefresh;
        assertModule(this.moduleId, this.controller.state().desired, this.assets); this.localError = '';
        if (this.controller.state().error || this.controller.state().conflict) return this.retry();
        await this.controller.save();
        const state = this.controller.state(); if (!this.active || state.error || state.pending) return;
        const event = routeModule === 'item' ? 'homeItemSaved' : 'homeSaved';
        this.channel?.emit(event, { scope: 'home', dataVersion: state.record.dataVersion, ...(routeModule === 'item' ? { record: state.record } : {}) });
        wx.navigateBack();
      } catch (error) { if (this.active) { this.accessError(error); this.localError = error.message; this.setData({ error: error.message }); } }
    },
    async retry() {
      if (!this.controller) return this.load();
      if (this.data.uploading || this.data.choosing || this.data.queueFailed) return;
      try {
        assertModule(this.moduleId, this.controller.state().desired, this.assets);
        const conflict = this.controller.state().conflict;
        if (conflict && !await confirmModal(this, { title: '保存当前模块草稿？', content: '其他位置对本模块的修改将被当前草稿替换。', confirmText: '保存草稿' })) return;
        this.localError = ''; await this.controller.retry({ overwrite: conflict });
      } catch (error) { if (this.active) this.setData({ error: error.message }); }
    },
    preview() {
      if (!this.controller) return;
      const homeRecord = copy(this.record); homeRecord.home.modules[this.moduleId] = copy(this.controller.state().desired);
      homeRecord.assets = Object.values(this.assets || {});
      wx.navigateTo({ url: '/pages/card/index?mode=preview', events: { previewAccessError: error => { if (this.active) this.accessError(error); } }, success: result => result.eventChannel.emit('cardPreview', { ...this.context, source: 'home', draft: previewDraft(), homeRecord, uiConfig: this.uiConfig }), fail: () => { if (this.active) this.setData({ error: '预览暂时无法打开，请重试。' }); } });
    },
    toggleLegacy() { this.setData({ showLegacy: !this.data.showLegacy }); },
    async goBack() { if (this.controller?.state().pending && !await confirmModal(this, { title: '离开当前编辑？', content: '本页未保存的内容将不再保留。', confirmText: '离开' })) return; wx.navigateBack(); },
  };
}
module.exports = { createHomeEditor, previewDraft };
