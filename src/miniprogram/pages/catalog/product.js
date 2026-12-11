const { uiActionMethods } = require('../../lib/ui-action');
const { request } = require('../../lib/api');
const { navigationMetrics } = require('../../lib/navigation');
const { createMediaQueue, createMediaControl, hydrateMedia } = require('../../lib/media');
const { requestImageCrop } = require('../../lib/image-crop');
const { productPayload } = require('../../lib/catalog-model-v2');
const uiConfigs = require('../../lib/ui-config');
const resolveUiConfig = (...args) => (uiConfigs.resolveUiConfigV2 || uiConfigs.resolveUiConfig)(...args);
const { uiDialogData, uiDialogMethods, confirmModal } = require('../../lib/ui-dialog');

const MAX_PHOTOS = 9;

function blankProduct() {
  return { name: '', sku: '', description: '', categoryId: '', tagIds: [], mediaIds: [] };
}

Page({
  ...uiActionMethods,
  data: {
    ...uiDialogData,
    uiConfig: resolveUiConfig(),
    statusBarHeight: 0, navigationHeight: 48, navigationPadding: 90,
    merchantId: '', sessionToken: '',
    mode: 'edit', pageTitle: '内容', id: '', archived: false, draftPreview: false,
    loading: true, loadingError: '', error: '', blocked: false,
    draft: blankProduct(), categories: [], categoryIndex: 0, categoryName: '', categorySheet: null,
    tags: [], selectedTags: {}, previewTagNames: [],
    photos: [], photoIndex: 0, maxPhotos: MAX_PHOTOS,
    uploading: false, saving: false, categoryCreating: false,
    mediaJobs: [], mediaChoosing: false,
    recropping: false,
  },

  ...uiDialogMethods,

  onLoad() {
    this.active = true;
    this.sequence = 0;
    this.mediaById = {};
    this.setData(navigationMetrics());
    this.channel = this.getOpenerEventChannel();
    if (!this.channel?.once) {
      this.setData({ loading: false, blocked: true, loadingError: '请从工作台的展示库进入。' });
      return;
    }
    this.channel.once('catalogProduct', ({ merchantId, sessionToken, mode, id, uiConfig }) => {
      this.merchantId = merchantId;
      this.sessionToken = sessionToken;
      this.initialMode = mode === 'view' ? 'view' : 'edit';
      this.setData({ id: id || '', merchantId, sessionToken, uiConfig: resolveUiConfig(undefined, uiConfig) });
      this.reload();
    });
  },

  onUnload() { this.active = false; this.sequence = (this.sequence || 0) + 1; this.disposeUiDialogs(); this.cropControl?.cancel(); this.mediaQueue?.dispose(); if (this.editStateSent) this.channel?.emit('catalogEditState', { active: false, title: '' }); },

  identity() { return `${this.merchantId}/${this.sessionToken}/${this.sequence || 0}`; },

  api(path, options) {
    return request(`/api/merchants/${encodeURIComponent(this.merchantId)}/catalog${path}`, {
      token: this.sessionToken, ...options,
    });
  },

  accessError(error) {
    if (error.status !== 401 && error.status !== 403) return false;
    this.mediaQueue?.dispose();
    this.mediaQueue = null;
    this.cropControl?.cancel();
    this.setData({ blocked: true, error: error.message, loadingError: error.message, categorySheet: null, uploading: false, mediaChoosing: false, mediaJobs: [] });
    this.channel?.emit('catalogAccessError', { status: error.status, message: error.message });
    return true;
  },

  async reload() {
    if (!this.merchantId || !this.sessionToken) return;
    this.sequence = (this.sequence || 0) + 1;
    const identity = this.identity();
    const current = () => this.active && identity === this.identity();
    this.cropControl?.cancel();
    this.mediaQueue?.dispose(); this.mediaQueue = null;
    const { id } = this.data;
    this.setData({ loading: true, loadingError: '', error: '', blocked: false, categorySheet: null, uploading: false, mediaChoosing: false, mediaJobs: [], recropping: false });
    try {
      const [categories, tags, stored] = await Promise.all([
        this.api('/categories'), this.api('/tags'), id ? this.api(`/products/${encodeURIComponent(id)}`) : blankProduct(),
      ]);
      if (!current()) return;
      const { name, sku, description, categoryId, tagIds, mediaIds } = stored;
      const draft = { name, sku, description, categoryId: categoryId || '', tagIds, mediaIds };
      const media = stored.assets?.length ? await hydrateMedia(this.merchantId, this.sessionToken, stored.assets) : {};
      if (!current()) return;
      this.mediaById = media;
      this.baseline = JSON.stringify(draft);
      this.setData({ categories: [{ id: '', name: '未分类' }, ...categories.items], tags: tags.items, archived: Boolean(stored.archived) });
      this.updateDraft(draft);
      this.switchMode(this.initialMode);
    } catch (error) {
      if (current() && !this.accessError(error)) this.setData({ loadingError: error.message });
    } finally {
      if (current()) this.setData({ loading: false });
    }
  },

  updateDraft(draft) {
    const photos = draft.mediaIds.map((id) => this.mediaById[id] || { id, src: '' });
    const categoryIndex = Math.max(0, this.data.categories.findIndex((item) => item.id === draft.categoryId));
    const categoryName = this.data.categories[categoryIndex]?.name || '';
    this.setData({
      draft, photos, categoryIndex, categoryName,
      selectedTags: Object.fromEntries(draft.tagIds.map((id) => [id, true])),
      previewTagNames: this.data.tags.filter(tag => draft.tagIds.includes(tag.id)).map(tag => tag.name),
      photoIndex: Math.min(this.data.photoIndex, Math.max(0, photos.length - 1)),
    });
  },

  inputName(event) { this.setData({ 'draft.name': event.detail.value, error: '' }); },
  inputSku(event) { this.setData({ 'draft.sku': event.detail.value, error: '' }); },
  inputDescription(event) { this.setData({ 'draft.description': event.detail.value, error: '' }); },

  openCategorySheet() {
    const { mode, loading, blocked, saving, categories, categoryIndex, categorySheet } = this.data;
    if (mode !== 'edit' || loading || blocked || saving || categorySheet || !categories.length) return;
    wx.hideKeyboard?.();
    this.setData({
      categorySheet: {
        choice: categoryIndex,
        initialRow: 'product-category-option-' + categoryIndex,
        height: Math.min(categories.length, 5) * 88,
        adding: false, name: '', error: '',
      },
    });
  },

  chooseCategory(event) {
    if (this.data.categoryCreating) return;
    const index = event.currentTarget.dataset.index;
    if (this.data.categorySheet && Number.isInteger(index) && this.data.categories[index]) {
      this.setData({ 'categorySheet.choice': index, 'categorySheet.adding': false, 'categorySheet.name': '', 'categorySheet.error': '' });
    }
  },

  closeCategorySheet() {
    if (this.data.categoryCreating) return;
    this.setData({ categorySheet: null });
  },

  addCategory() {
    if (!this.data.categorySheet || this.data.categoryCreating) return;
    this.setData({ 'categorySheet.adding': true, 'categorySheet.name': '', 'categorySheet.error': '' });
  },

  inputCategoryName(event) {
    if (!this.data.categorySheet || this.data.categoryCreating) return;
    this.setData({ 'categorySheet.name': event.detail.value, 'categorySheet.error': '' });
  },

  async createCategory() {
    const { categorySheet, categoryCreating, blocked, saving, mode } = this.data;
    if (!categorySheet?.adding || categoryCreating || blocked || saving || mode !== 'edit') return;
    const name = categorySheet.name.trim();
    if (!name) return this.setData({ 'categorySheet.error': '请输入分类名称。' });
    if (name.length > 40) return this.setData({ 'categorySheet.error': '分类名称不能超过 40 字。' });
    if (this.data.categories.some(item => item.id && item.name === name)) {
      return this.setData({ 'categorySheet.error': '已有同名分类。' });
    }
    this.setData({ categoryCreating: true, 'categorySheet.error': '' });
    try {
      const category = await this.api('/categories', { method: 'POST', data: { name } });
      if (!this.active) return;
      const categories = [...this.data.categories.filter(item => item.id !== category.id), category];
      this.setData({ categories, categorySheet: null });
      this.updateDraft({ ...this.data.draft, categoryId: category.id });
      this.channel?.emit('catalogUpdated');
    } catch (error) {
      if (!this.active || this.accessError(error)) return;
      // 其他编辑者可能刚创建了同名分类；保留输入，并刷新可选列表。
      if (error.status === 409) {
        try {
          const result = await this.api('/categories');
          if (!this.active) return;
          const previousId = this.data.categories[this.data.categorySheet.choice]?.id || '';
          const categories = [{ id: '', name: '未分类' }, ...result.items];
          this.setData({ categories, 'categorySheet.choice': Math.max(0, categories.findIndex(item => item.id === previousId)),
            'categorySheet.height': Math.min(categories.length, 5) * 88 });
          this.updateDraft(this.data.draft);
        } catch (refreshError) {
          if (!this.active || this.accessError(refreshError)) return;
        }
      }
      this.setData({ 'categorySheet.error': error.message });
    } finally {
      if (this.active) this.setData({ categoryCreating: false });
    }
  },

  confirmCategory() {
    if (this.data.categoryCreating) return;
    const { categories, categorySheet, draft } = this.data;
    if (!categorySheet) return;
    const category = categories[categorySheet.choice];
    if (category) this.updateDraft({ ...draft, categoryId: category.id });
    this.closeCategorySheet();
  },

  selectTag(event) {
    const { id } = event.currentTarget.dataset;
    const { draft } = this.data;
    const tagIds = draft.tagIds.includes(id) ? draft.tagIds.filter((selected) => selected !== id) : [...draft.tagIds, id];
    this.updateDraft({ ...draft, tagIds });
  },

  openTagManager() {
    if (this.data.saving || this.data.uploading) return;
    this.selectComponent('#product-taxonomy').showManager('tags');
  },

  taxonomyUpdated({ detail: { tags } }) {
    const tagIds = new Set(tags.map(({ id }) => id));
    const { draft } = this.data;
    const baseline = JSON.parse(this.baseline);
    baseline.tagIds = baseline.tagIds.filter((id) => tagIds.has(id));
    this.baseline = JSON.stringify(baseline);
    this.setData({ tags });
    this.updateDraft({ ...draft, tagIds: draft.tagIds.filter((id) => tagIds.has(id)) });
    this.channel?.emit('catalogUpdated');
  },

  taxonomyAccessError({ detail }) { this.accessError(detail); },

  addUploaded(media, replaceId) {
    if (!media?.length) return;
    const { draft } = this.data;
    for (const photo of media) this.mediaById[photo.id] = photo;
    const ids = replaceId ? draft.mediaIds.map(id => id === replaceId ? media[0].id : id) : [...draft.mediaIds, ...media.map(photo => photo.id)];
    this.updateDraft({ ...draft, mediaIds: [...new Set(ids)].slice(0, MAX_PHOTOS) });
  },

  ensureMediaQueue() {
    if (this.mediaQueue) return this.mediaQueue;
    const identity = this.identity();
    const current = () => this.active && identity === this.identity() && !this.data.blocked;
    this.mediaQueue = createMediaQueue({
      merchantId: this.merchantId, token: this.sessionToken,
      prepareFile: (file, kind, control) => kind === 'image'
        ? requestImageCrop(file, control, { ratio: 3 / 4, title: '调整款式图片' }) : Promise.reject(new Error('请选择图片。')),
      onChange: state => { if (current()) this.setData({ uploading: state.choosing || state.uploading || this.data.recropping, mediaChoosing: state.choosing, mediaJobs: state.jobs }); },
      onUploaded: (asset, context) => { if (current()) this.addUploaded([asset], context?.replaceId); },
      onError: error => { if (current() && !this.accessError(error)) this.setData({ error: error.message }); },
    });
    return this.mediaQueue;
  },

  async addPhoto() {
    const { uploading, saving, draft } = this.data;
    const remaining = MAX_PHOTOS - draft.mediaIds.length - this.data.mediaJobs.length;
    if (uploading || saving || this.data.blocked || this.data.recropping || remaining <= 0) return;
    this.setData({ error: '' });
    return this.ensureMediaQueue().choose('image', remaining);
  },

  async recropPhoto(event) {
    if (this.data.uploading || this.data.saving || this.data.blocked || this.data.recropping || this.data.mediaJobs.length) return;
    const photo = this.data.photos.find(row => row.id === event.currentTarget.dataset.id);
    if (!photo?.src) return;
    const identity = this.identity();
    const control = this.cropControl = createMediaControl();
    this.setData({ recropping: true, uploading: true, error: '' });
    try {
      const file = await requestImageCrop({ tempFilePath: photo.src, sourceMediaId: photo.id }, control, { ratio: 3 / 4, title: '调整款式图片' });
      if (!file || !this.active || identity !== this.identity() || control.cancelled) return;
      await this.ensureMediaQueue().add('image', file, { replaceId: photo.id });
    } catch (error) { if (this.active && identity === this.identity() && !error.cancelled && !this.accessError(error)) this.setData({ error: error.message }); }
    finally { if (this.active && identity === this.identity()) this.setData({ recropping: false, uploading: false }); }
  },

  retryMediaUpload(event) { this.setData({ error: '' }); return this.mediaQueue?.retry(event.detail.id); },
  removeMediaUpload(event) { this.mediaQueue?.remove(event.detail.id); this.setData({ error: '' }); },
  cancelMediaUpload(event) { this.mediaQueue?.cancel(event.detail.id); },
  cancelMediaSelection() { this.mediaQueue?.cancelSelection(); },

  removePhoto(event) {
    const { draft, saving } = this.data;
    if (saving) return;
    const { id } = event.currentTarget.dataset;
    this.updateDraft({ ...draft, mediaIds: draft.mediaIds.filter((value) => value !== id) });
  },

  slideChanged(event) { this.setData({ photoIndex: event.detail.current }); },
  selectPhoto(event) { this.setData({ photoIndex: Number(event.currentTarget.dataset.index) }); },

  openPhoto(event) {
    const { photos, photoIndex } = this.data;
    const index = event.currentTarget.dataset.index;
    const current = photos[index === undefined ? photoIndex : Number(index)]?.src;
    if (current) wx.previewImage({ current, urls: photos.map(({ src }) => src).filter(Boolean) });
  },

  switchMode(mode) {
    const name = typeof this.data.draft.name === 'string' ? this.data.draft.name.trim() : '';
    const pageTitle = mode === 'edit' ? (this.data.id ? '编辑内容' : '新增内容') : '款式详情';
    this.setData({ mode, pageTitle, draftPreview: false, photoIndex: 0, error: '', categorySheet: null });
    this.editStateSent = true;
    this.channel?.emit('catalogEditState', { active: mode === 'edit', title: pageTitle });
  },

  preview() {
    if (this.data.uploading || this.data.saving) return;
    if (this.data.mediaJobs.length) { this.setData({ error: '请先重试或移除未完成的图片。' }); return; }
    this.switchMode('view');
    this.setData({ draftPreview: true });
  },

  edit() { this.switchMode('edit'); },

  async back() {
    const { mode, saving, uploading, draftPreview, categorySheet } = this.data;
    if (categorySheet) return this.closeCategorySheet();
    if (saving || uploading) return;
    if (mode === 'view' && draftPreview) return this.switchMode('edit');
    const dirty = mode === 'edit' && this.baseline && JSON.stringify(this.data.draft) !== this.baseline;
    if (dirty && !(await confirmModal(this, { title: '放弃修改？', content: '离开后将保留上次保存的内容资料。', confirmText: '放弃修改' }))) return;
    wx.navigateBack();
  },

  save() {
    if (this.data.mediaJobs.length) { this.setData({ error: '请先重试或移除未完成的图片。' }); return; }
    return this.persistProduct();
  },

  async chooseForCard() {
    const { id, draft, draftPreview, archived, saving, uploading, blocked } = this.data;
    if (archived || saving || uploading || blocked) return;
    if (draftPreview && (!id || JSON.stringify(draft) !== this.baseline)) {
      const accepted = await confirmModal(this, {
        title: '先保存内容？', content: '保存后可以在名片模板中选择这项内容。', confirmText: '保存',
      });
      if (accepted && this.active) return this.persistProduct(true);
      return;
    }
    this.channel?.emit('catalogCardsRequested');
    wx.navigateBack();
  },

  async persistProduct(openCards = false) {
    if (this.data.mediaJobs.length) { this.setData({ error: '请先重试或移除未完成的图片。' }); return; }
    const { draft, saving, uploading, id, blocked } = this.data;
    if (saving || uploading || blocked) return;
    const name = draft.name.trim();
    if (!name) return this.setData({ error: '请输入款式名称。' });
    if (!draft.mediaIds.length) return this.setData({ error: '请至少添加一张款式图片。' });
    const identity = this.identity();
    this.setData({ saving: true, error: '' });
    try {
      const result = await this.api(`/products${id ? `/${encodeURIComponent(id)}` : ''}`, {
        method: id ? 'PUT' : 'POST', data: productPayload({ ...draft, name }),
      });
      if (!this.active || identity !== this.identity()) return;
      this.baseline = JSON.stringify(this.data.draft);
      this.setData({ id: result.id });
      this.channel?.emit(openCards ? 'catalogCardsRequested' : 'catalogUpdated');
      wx.navigateBack();
    } catch (error) {
      if (this.active && identity === this.identity() && !this.accessError(error)) this.setData({ error: error.message });
    } finally {
      if (this.active && identity === this.identity()) this.setData({ saving: false });
    }
  },

  async toggleArchive() {
    const { id, draft, blocked, saving, uploading, archived, draftPreview } = this.data;
    if (!id || blocked || saving || uploading || draftPreview) return;
    const identity = this.identity();
    const accepted = await confirmModal(this, {
      title: archived ? '恢复内容？' : '归档内容？',
      content: archived ? `恢复后可在新名片中选择「${draft.name}」。` : `归档后，新名片的可选内容中将隐藏「${draft.name}」。`,
      confirmText: archived ? '恢复' : '归档', confirmColor: '#242424',
    });
    if (!accepted || !this.active || identity !== this.identity() || this.data.saving) return;
    this.setData({ saving: true, error: '' });
    try {
      await this.api(`/products/${encodeURIComponent(id)}/status`, { method: 'PATCH', data: { archived: !archived } });
      if (!this.active || identity !== this.identity()) return;
      this.channel?.emit('catalogUpdated');
      wx.navigateBack();
    } catch (error) {
      if (this.active && identity === this.identity() && !this.accessError(error)) this.setData({ error: error.message });
    } finally {
      if (this.active && identity === this.identity()) this.setData({ saving: false });
    }
  },
});
