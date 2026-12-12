const { uiActionMethods } = require('../../lib/ui-action');
const { request } = require('../../lib/api');
const { loginWithWeChat, restoreMerchantSession, redeemMerchantInvite, clearMerchantSession } = require('../../lib/auth');
const { navigationMetrics } = require('../../lib/navigation');
const { createMediaQueue, createMediaControl, downloadMedia, hydrateMedia } = require('../../lib/media');
const { cardShareMessage } = require('../../lib/card-share');
const { makeCompanyView, makeDraft, mediaList, configuredModules } = require('../enterprise/model');
const { INTRO_MEDIA_RATIO, requestImageCrop } = require('../../lib/image-crop');
const { configFor, navigationTabs, configForV2, navigationTabsV2 } = require('../../lib/ui-config');
const v2Methods = require('./v2');
const { uiDialogData, uiDialogMethods, showModal } = require('../../lib/ui-dialog');

const tabs = navigationTabs(null, true);

Page({
  ...uiActionMethods,
  ...v2Methods,
  data: {
    ...uiDialogData,
    statusBarHeight: 0,
    navigationHeight: 48,
    navigationPadding: 90,
    workspace: false,
    inviteOpen: false,
    adminContactOpen: false,
    authBusy: false,
    inviteCode: '',
    loginError: '',
    inviteError: '',
    tabs,
    uiConfig: configFor(null),
    selectedTab: 'company',
    company: null,
    companyView: null,
    companyMedia: {},
    activeMerchantId: '',
    activeSessionToken: '',
    contactEditing: false,
    contactTitle: '',
    brandHeaderText: '',
    companyLoading: false,
    companyError: '',
    editing: false,
    editorMode: '',
    editorModule: null,
    companyDraft: null,
    editorRows: [],
    enabledModuleCount: 1,
    editorItems: [],
    editorTabs: [],
    editingItem: null,
    editingMedia: [],
    canAddEditorMedia: false,
    companyMediaMenuOpen: false,
    editorItemIndex: 0,
    descriptionLimit: 300,
    previewView: null,
    detail: null,
    videoPreview: null,
    videoPlaying: false,
    browseMediaIndex: 0,
    selectedService: 0,
    scrollPosition: 0,
    choosingMedia: false,
    uploadBusy: false,
    mediaJobs: [],
    visibleMediaJobs: [],
    inlineVideoId: '',
    inlineVideoSrc: '',
    openingMedia: false,
    mediaError: '',
    saveBusy: false,
    saveError: '',
    feedback: '',
  },

  ...uiDialogMethods,

  onLoad() {
    this.live = true;
    this.setData(navigationMetrics());
    wx.hideShareMenu?.({ menus: ['shareAppMessage', 'shareTimeline'] });
    return this.restoreLogin();
  },

  onShow() {
    if (this.data.workspace && !this.data.editing) { this.loadCompany(); this.loadUiConfig(); this.selectComponent?.('#home-manager')?.load?.(); }
  },

  onUnload() {
    this.disposeUiDialogs();
    this.live = false;
    this.mediaQueue?.dispose();
    this.mediaOperation = null;
  },

  onHide() { this.stopInlineVideo(); },

  stopInlineVideo() {
    if (this.data.inlineVideoId) wx.createVideoContext?.('company-inline-video', this)?.stop();
    this.setData({ inlineVideoId: '', inlineVideoSrc: '' });
  },

  onShareAppMessage(event) {
    if (event?.from === 'button' && this.data.workspace && this.data.selectedTab === 'cards') {
      const cards = this.selectComponent('#merchant-cards');
      const message = cards?.buildShareMessage?.(event);
      if (message) return message;
    }
    return cardShareMessage();
  },

  inputInvite(event) {
    this.setData({ inviteCode: event.detail.value, inviteError: '' });
  },

  async restoreLogin() {
    this.setData({ authBusy: true });
    try {
      const session = await restoreMerchantSession();
      if (this.live !== false && session) await this.acceptSession(session);
    } catch (error) {
      if (this.live !== false) this.setData({ loginError: error.message });
    } finally {
      if (this.live !== false) this.setData({ authBusy: false });
    }
  },

  async acceptSession(session) {
    const { merchant } = session;
    if (merchant?.enabled === false || merchant?.isExpired === true) {
      this.resetLogin(merchant.isExpired ? '工作台已到期，请联系管理员。' : '工作台已停用，请联系管理员。');
      return;
    }
    this.sessionToken = session.token;
    if (merchant) await this.enterWorkspace(merchant.id, merchant);
    else this.setData({ inviteOpen: true, inviteCode: '', inviteError: '' });
  },

  async login() {
    if (this.data.authBusy) return;
    this.setData({ authBusy: true, loginError: '' });
    try {
      const session = await loginWithWeChat();
      if (this.live !== false) await this.acceptSession(session);
    } catch (error) {
      if (this.live !== false) this.setData({ loginError: error.message });
    } finally {
      if (this.live !== false) this.setData({ authBusy: false });
    }
  },

  openAdminContact() {
    if (this.live === false || this.data.authBusy) return;
    wx.hideKeyboard?.();
    this.setData({ adminContactOpen: true });
  },

  closeAdminContact() { this.setData({ adminContactOpen: false }); },

  contactAdminError() {
    if (this.live === false) return;
    this.setData({ [this.data.inviteOpen ? 'inviteError' : 'loginError']: '暂时无法联系客服，请稍后重试。' });
  },

  async bindInvite() {
    if (this.data.authBusy || !this.data.inviteOpen) return;
    const code = this.data.inviteCode.trim();
    if (!code) {
      this.setData({ inviteError: '请输入开通码。' });
      return;
    }
    this.setData({ authBusy: true, inviteError: '' });
    try {
      const result = await redeemMerchantInvite(this.sessionToken, code);
      if (this.live === false) return;
      const merchantId = result?.merchantId;
      if (typeof merchantId !== 'string' || !/^[\w-]{1,128}$/.test(merchantId)) throw new Error('暂时无法开通，请稍后重试。');
      await this.enterWorkspace(merchantId);
    } catch (error) {
      if (this.live === false) return;
      if (error.status === 401) {
        this.resetLogin('登录已过期，请重新登录。');
      } else if (error.status === 409) {
        this.resetLogin('账号信息已更新，请重新登录。');
      } else if (error.status === 404 || error.status === 503) {
        this.setData({ inviteError: '暂时无法开通，请稍后重试。' });
      } else {
        this.setData({ inviteError: error.message });
      }
    } finally {
      if (this.live !== false) this.setData({ authBusy: false });
    }
  },

  closeInvite() {
    if (!this.data.authBusy) this.resetLogin();
  },

  async enterWorkspace(merchantId, merchant) {
    this.workspaceEpoch = Symbol();
    this.cancelCompanyMediaSelection();
    this.merchantId = merchantId;
    this.sceneType = merchant?.sceneType;
    this.ownerUiConfig = null;
    const uiConfig = configForV2(merchant);
    this.setData({
      workspace: true, inviteOpen: false, adminContactOpen: false, inviteCode: '', inviteError: '', selectedTab: 'company',
      activeMerchantId: merchantId, activeSessionToken: this.sessionToken, brandHeaderText: '',
      uiConfig, tabs: navigationTabs(uiConfig, true), company: null, companyView: null, companyMedia: {},
      companyLoading: false, companyError: '', editing: false, companyDraft: null, previewView: null,
      detail: null, videoPreview: null, saveBusy: false, contactEditing: false, contactTitle: '', openingMedia: false, mediaError: '',
    });
    await Promise.allSettled([this.loadCompany(), this.loadUiConfig()]);
  },

  profilePath() {
    return '/api/merchants/' + encodeURIComponent(this.merchantId) + '/company/profile';
  },

  async loadCompany() {
    if (!this.data.workspace || this.data.companyLoading) return;
    const epoch = this.workspaceEpoch;
    const { merchantId, sessionToken } = this;
    this.setData({ companyLoading: true, companyError: '' });
    try {
      const company = await request(this.profilePath(), { token: sessionToken });
      if (this.currentWorkspace(epoch, merchantId, sessionToken)) await this.applyCompany(company, epoch);
    } catch (error) {
      if (this.currentWorkspace(epoch, merchantId, sessionToken) && !this.handleAccessError(error)) this.setData({ companyError: error.message });
    } finally {
      if (this.currentWorkspace(epoch, merchantId, sessionToken)) this.setData({ companyLoading: false });
    }
  },

  currentWorkspace(epoch, merchantId = this.merchantId, sessionToken = this.sessionToken) {
    return this.live !== false && this.workspaceEpoch === epoch && this.merchantId === merchantId && this.sessionToken === sessionToken;
  },

  async applyCompany(company, epoch = this.workspaceEpoch) {
    const { merchantId, sessionToken } = this;
    const { companyMedia, selectedService, browseMediaIndex } = this.data;
    const assets = company.assets || [];
    const current = {};
    assets.forEach(asset => { current[asset.id] = companyMedia[asset.id] || asset; });
    const missing = assets.filter(asset => asset.kind === 'image' ? !current[asset.id].src : asset.hasPoster && !current[asset.id].posterSrc);
    const downloaded = missing.length ? await hydrateMedia(merchantId, sessionToken, missing) : {};
    if (!this.currentWorkspace(epoch, merchantId, sessionToken)) return;
    const media = { ...current, ...downloaded };
    const uiConfig = configForV2({ ...company, uiConfig: { ...(this.ownerUiConfig || {}), ...(company.uiConfig || {}) } }, this.sceneType);
    const companyView = makeCompanyView(company, media, uiConfig);
    this.setData({
      company, companyView, companyMedia: media, uiConfig, tabs: navigationTabs(uiConfig, true),
      selectedService: selectedService < companyView.services.length ? selectedService : 0,
      browseMediaIndex: browseMediaIndex < companyView.introMedia.length ? browseMediaIndex : 0,
    });
  },

  handleAccessError(error) {
    if (error.status === 401) {
      this.resetLogin('登录已过期，请重新登录。');
      return true;
    }
    if (error.status === 403) {
      this.resetLogin('当前身份无法进入这个工作台，请联系平台管理员。');
      return true;
    }
    return false;
  },

  resetLogin(message = '') {
    this.workspaceEpoch = Symbol();
    this.sceneType = undefined;
    this.ownerUiConfig = null;
    clearMerchantSession();
    this.cancelCompanyMediaSelection();
    this.sessionToken = '';
    this.merchantId = '';
    this.mediaOperation = null;
    this.setData({
      workspace: false, inviteOpen: false, selectedTab: 'company', editing: false,
      inviteCode: '', loginError: message, inviteError: '',
      activeMerchantId: '', activeSessionToken: '', brandHeaderText: '',
      contactEditing: false, contactTitle: '',
      company: null, companyView: null, companyMedia: {}, companyError: '',
      companyLoading: false, uiConfig: configFor(null), tabs: navigationTabs(null, true),
      companyDraft: null, previewView: null, editorMode: '', detail: null, videoPreview: null, videoPlaying: false,
      openingMedia: false,
      selectedService: 0, browseMediaIndex: 0, companyMediaMenuOpen: false, choosingMedia: false, uploadBusy: false,
      saveBusy: false, saveError: '', mediaError: '', feedback: '',
    });
  },

  selectTab(event) {
    this.showTab(event.currentTarget.dataset.tab);
  },

  showTab(id) {
    if (this.data.openingMedia) return;
    if (tabs.some((tab) => tab.id === id)) {
      this.stopInlineVideo();
      this.setData({
        selectedTab: id, detail: null, videoPreview: null, mediaError: '',
        contactEditing: false, contactTitle: '',
      });
      this.resetScroll();
      if (this.data.workspace) void this.loadUiConfig();
    }
  },

  onMerchantAccessError(event) {
    this.handleAccessError(event.detail);
  },

  openCardsFromCatalog() {
    this.showTab('cards');
  },

  onContactEditState(event) {
    const { active, title } = event.detail;
    this.setData({ contactEditing: Boolean(active), contactTitle: active ? (title || '') : '' });
    this.resetScroll();
  },

  goContactBack() {
    this.selectComponent('#merchant-contact')?.goBack();
  },

  resetScroll() {
    this.setData({ scrollPosition: this.data.scrollPosition === 0 ? 0.1 : 0 });
  },

  editCompany() {
    const { company, companyLoading, companyError } = this.data;
    if (!company || companyLoading || companyError) return;
    this.setData({
      editing: true, editorMode: 'overview', editorModule: null, descriptionLimit: Math.max(300, company.description.length),
      saveError: '', mediaError: '', feedback: '',
    });
    this.syncEditor(makeDraft(company));
    this.resetScroll();
  },

  syncEditor(draft = this.data.companyDraft) {
    const { companyMedia, editorMode, editorItemIndex, editorModule } = this.data;
    const section = draft[editorMode];
    const items = section?.items || [];
    const editingItem = items[editorItemIndex] || null;
    const introMedia = mediaList(draft.intro.mediaIds, companyMedia);
    const editingMedia = editorMode === 'intro' ? introMedia : mediaList(editingItem?.mediaIds || [], companyMedia);
    const configured = configuredModules(draft, this.data.uiConfig);
    const editorRows = configured.map(({ key, title }) => ({ key, title, enabled: draft[key].enabled }));
    this.setData({
      companyDraft: draft, editorRows, editingItem, editorItems: items, editorTabs: this.makeEditorTabs(items),
      editorModule: configured.find(module => module.key === editorMode) || null,
      enabledModuleCount: 1 + editorRows.filter(row => row.enabled).length,
      editingMedia,
      canAddEditorMedia: Boolean(editorModule?.mediaLimit && (editorModule.mediaLimit === 1 || editingMedia.length < editorModule.mediaLimit)),
    });
  },

  changeCompanyField(event) {
    this.setCompanyField(event.currentTarget.dataset.field, event.detail.value);
  },

  setCompanyField(field, value) {
    this.setData({
      companyDraft: { ...this.data.companyDraft, [field]: value },
      saveError: '',
    });
  },

  inputName(event) {
    this.setCompanyField('name', event.detail.value);
  },

  inputDescription(event) {
    this.setCompanyField('description', event.detail.value);
  },

  enterCompanyModule(event) {
    if (this.data.saveBusy) return;
    const { key } = event.currentTarget.dataset;
    const editorModule = configuredModules(this.data.companyDraft, this.data.uiConfig).find(module => module.key === key);
    this.setData({ editorMode: key, editorModule, editorItemIndex: 0, saveError: '', mediaError: '' });
    this.syncEditor();
    this.resetScroll();
  },

  toggleCompanyModule(event) {
    if (this.data.saveBusy) return;
    const { key } = event.currentTarget.dataset;
    const draft = this.data.companyDraft;
    this.syncEditor({ ...draft, [key]: { ...draft[key], enabled: !draft[key].enabled } });
  },

  previewCompany() {
    if (this.data.saveBusy) return;
    this.stopInlineVideo();
    const { companyDraft, companyMedia } = this.data;
    if (!companyDraft.name.trim()) {
      this.setData({ saveError: '请输入名称。' });
      return;
    }
    this.setData({
      editorMode: 'preview', previewView: makeCompanyView(companyDraft, companyMedia, this.data.uiConfig),
      browseMediaIndex: 0, selectedService: 0, saveError: '', mediaError: '',
    });
    this.resetScroll();
  },

  finishCompanyModule() {
    if (this.data.uploadBusy) return;
    if (this.data.mediaJobs.length) {
      this.setData({ saveError: '请先重试或移除未完成的文件。' });
      return;
    }
    if (this.data.editorMode === 'name' && !this.data.companyDraft.name.trim()) {
      this.setData({ saveError: '请输入名称。' });
      return;
    }
    this.returnToOverview();
  },

  returnToOverview() {
    this.cancelCompanyMediaSelection();
    this.setData({ editorMode: 'overview', editorModule: null, editorItemIndex: 0, previewView: null, companyMediaMenuOpen: false, saveError: '', mediaError: '' });
    this.syncEditor();
    this.resetScroll();
  },

  selectEditorItem(event) {
    if (this.data.uploadBusy) return;
    this.cancelCompanyMediaSelection();
    this.setData({ editorItemIndex: Number(event.currentTarget.dataset.index), saveError: '', mediaError: '' });
    this.syncEditor();
  },

  addEditorItem() {
    const { companyDraft, editorMode, editorItems, uploadBusy } = this.data;
    if (uploadBusy) return;
    this.cancelCompanyMediaSelection();
    if (editorItems.length >= 30) {
      this.setData({ saveError: '本模块最多保留 30 项。' });
      return;
    }
    this.setData({ editorItemIndex: editorItems.length, saveError: '', mediaError: '' });
    const items = [...editorItems, { id: '', title: '', description: '', mediaIds: [] }];
    this.syncEditor({ ...companyDraft, [editorMode]: { ...companyDraft[editorMode], items } });
  },

  removeEditorItem() {
    const { editorMode, editorModule, editorItemIndex, uploadBusy } = this.data;
    if (uploadBusy) return;
    this.cancelCompanyMediaSelection();
    showModal(this, {
      title: '删除此' + editorModule.noun + '？',
      content: '保存后将从本页移除此项。',
      confirmText: '删除',
      cancelText: '保留',
      success: ({ confirm }) => {
        if (!confirm) return;
        const draft = this.data.companyDraft;
        const items = draft[editorMode].items.filter((_, index) => index !== editorItemIndex);
        this.setData({ editorItemIndex: Math.max(0, Math.min(editorItemIndex, items.length - 1)), saveError: '', mediaError: '' });
        this.syncEditor({ ...draft, [editorMode]: { ...draft[editorMode], items } });
      },
    });
  },

  changeEditorItem(event) {
    const { field } = event.currentTarget.dataset;
    const { companyDraft, editorMode, editorItemIndex, editorItems, editingItem } = this.data;
    const items = [...editorItems];
    items[editorItemIndex] = { ...editingItem, [field]: event.detail.value };
    this.setData({
      companyDraft: { ...companyDraft, [editorMode]: { ...companyDraft[editorMode], items } },
      editorItems: items, editorTabs: this.makeEditorTabs(items), editingItem: items[editorItemIndex], saveError: '',
    });
  },

  makeEditorTabs(items) {
    const { editorMode, editorModule } = this.data;
    const noun = editorMode === 'services' ? '分类' : editorModule?.noun;
    return items.map(({ id, title }, index) => ({
      key: id || 'draft-' + index,
      title: title.trim() || '新' + noun + ' ' + (index + 1),
    }));
  },

  setEditorMedia(mediaIds) {
    const { companyDraft, editorMode, editorItems, editorItemIndex, editingItem } = this.data;
    const section = companyDraft[editorMode];
    if (editorMode === 'intro') {
      this.syncEditor({ ...companyDraft, intro: { ...section, mediaIds } });
      return;
    }
    const items = [...editorItems];
    items[editorItemIndex] = { ...editingItem, mediaIds };
    this.syncEditor({ ...companyDraft, [editorMode]: { ...section, items } });
  },

  applyEditorUpload(uploaded, replaceExisting, replaceId) {
    if (!uploaded.length) return;
    const { companyMedia, editingMedia } = this.data;
    const additions = {};
    uploaded.forEach(asset => { additions[asset.id] = asset; });
    this.setData({ companyMedia: { ...companyMedia, ...additions } });
    if (replaceId) {
      this.setEditorMedia(editingMedia.map(asset => asset.id === replaceId ? uploaded[0].id : asset.id));
      return;
    }
    const previous = replaceExisting ? [] : editingMedia.map(asset => asset.id);
    this.setEditorMedia([...previous, ...uploaded.map(asset => asset.id)]);
  },

  openCompanyMediaMenu() {
    if (this.data.editorMode !== 'intro' || !this.data.canAddEditorMedia || this.mediaOperation) return;
    wx.hideKeyboard?.();
    this.setData({ companyMediaMenuOpen: true });
  },

  closeCompanyMediaMenu() {
    this.setData({ companyMediaMenuOpen: false });
  },

  async uploadCompanyMedia(event) {
    const { kind } = event.currentTarget.dataset;
    const { editorMode, editorModule, editingItem, editingMedia } = this.data;
    if (this.mediaOperation || !editorModule?.mediaLimit || (editorMode !== 'intro' && !editingItem)) return;
    if (kind !== 'image' && !(editorMode === 'intro' && kind === 'video')) return;
    const replaceExisting = editorModule.mediaLimit === 1;
    const remaining = editorModule.mediaLimit - editingMedia.length - this.data.mediaJobs.length;
    const count = replaceExisting ? (this.data.mediaJobs.length ? 0 : 1) : Math.min(9, remaining);
    if (count < 1) {
      this.setData({ saveError: '请先移除不再使用的媒体，再添加新文件。' });
      return;
    }
    this.setData({ companyMediaMenuOpen: false, saveError: '', mediaError: '' });
    return this.getCompanyMediaQueue().choose(kind, kind === 'video' ? 1 : count);
  },

  getCompanyMediaQueue() {
    if (!this.mediaQueue) {
      const queue = createMediaQueue({
        merchantId: this.merchantId, token: this.sessionToken,
        onChange: state => {
          this.mediaOperation = state.choosing || state.uploading ? queue : null;
          this.setData({ choosingMedia: state.choosing, uploadBusy: state.uploading, mediaJobs: state.jobs,
            visibleMediaJobs: state.jobs.filter(job => job.state !== 'failed') });
        },
        onUploaded: (asset, job) => this.applyEditorUpload([asset], this.data.editorModule?.mediaLimit === 1, job?.replaceId),
        onError: (error, job) => this.presentUploadError(error, job, queue),
      });
      this.mediaQueue = queue;
    }
    return this.mediaQueue;
  },

  async editCompanyImage(event) {
    const { id } = event.currentTarget.dataset;
    const asset = this.data.companyMedia[id];
    if (!asset || asset.kind !== 'image' || this.mediaOperation || this.data.uploadBusy || this.data.editorMode === 'qualifications') return;
    const control = createMediaControl();
    this.imageCropControl = control;
    this.mediaOperation = control;
    this.setData({ choosingMedia: true, saveError: '' });
    const sourceId = asset.sourceMediaId || asset.id;
    const mode = this.data.editorMode;
    const itemIndex = this.data.editorItemIndex;
    const ratio = INTRO_MEDIA_RATIO;
    try {
      const src = sourceId === asset.id && asset.src ? asset.src : await downloadMedia(this.merchantId, this.sessionToken, sourceId);
      if (control.cancelled) return;
      const file = await requestImageCrop({ tempFilePath: src, sourceMediaId: sourceId }, control, { ratio, title: '调整展示区域' });
      if (!file || control.cancelled || mode !== this.data.editorMode || itemIndex !== this.data.editorItemIndex) return;
      this.mediaOperation = null;
      this.setData({ choosingMedia: false });
      await this.getCompanyMediaQueue().add('image', file, { replaceId: id });
    } catch (error) {
      if (!control.cancelled) await this.presentUploadError(error);
    } finally {
      if (this.imageCropControl === control) this.imageCropControl = null;
      if (this.mediaOperation === control) { this.mediaOperation = null; this.setData({ choosingMedia: false }); }
    }
  },

  retryMediaUpload(event) { this.setData({ saveError: '' }); return this.mediaQueue?.retry(event.detail.id); },
  removeMediaUpload(event) { this.mediaQueue?.remove(event.detail.id); this.setData({ saveError: '' }); },
  cancelMediaUpload(event) { this.mediaQueue?.cancel(event.detail.id); },

  cancelCompanyMediaSelection() {
    this.imageCropControl?.cancel();
    this.imageCropControl = null;
    this.mediaQueue?.dispose();
    this.mediaQueue = null;
    this.mediaOperation = null;
    this.setData({ choosingMedia: false, uploadBusy: false, mediaJobs: [], visibleMediaJobs: [] });
  },

  presentUploadError(error, job, queue) {
    if (this.handleAccessError(error)) return;
    if (error.cancelled) { if (job) queue?.remove(job.id); return; }
    this.setData({ saveError: '', mediaError: '' });
    const unsupported = error.status === 415 || error.code === 'unsupported_media';
    const content = unsupported ? (job?.kind === 'video' ? '视频格式不支持，请换一个视频。' : '图片格式不支持，请换一张图片。')
      : (error.message || '上传失败，请重试。').slice(0, 70);
    return new Promise(resolve => {
      const finish = retry => { if (job) { if (retry) queue?.retry(job.id); else queue?.remove(job.id); } resolve(); };
      showModal(this, {
        title: '上传失败', content, showCancel: Boolean(job && !unsupported),
        confirmText: job && !unsupported ? '重试' : '知道了', cancelText: '移除',
        success: result => finish(Boolean(job && !unsupported && result.confirm)),
        fail: () => finish(false),
      });
    });
  },

  removeCompanyMedia(event) {
    if (this.data.uploadBusy) return;
    const { id } = event.currentTarget.dataset;
    this.setEditorMedia(this.data.editingMedia.filter(asset => asset.id !== id).map(asset => asset.id));
    this.setData({ saveError: '', mediaError: '' });
  },

  changeCompanySlide(event) {
    this.stopInlineVideo();
    this.setData({ browseMediaIndex: event.detail.current });
    this.loadLegacyVideoCover(event.detail.current);
  },

  selectCompanySlide(event) {
    this.stopInlineVideo();
    this.setData({ browseMediaIndex: Number(event.currentTarget.dataset.index) });
    this.loadLegacyVideoCover(Number(event.currentTarget.dataset.index));
  },

  async loadLegacyVideoCover(index) {
    const { companyView, previewView } = this.data;
    const asset = (previewView || companyView)?.introMedia[index];
    if (!asset || asset.kind !== 'video' || asset.posterSrc || asset.src) return;
    const token = this.sessionToken;
    const merchantId = this.merchantId;
    const epoch = this.workspaceEpoch;
    try {
      const src = await downloadMedia(merchantId, token, asset.id);
      if (!this.currentWorkspace(epoch, merchantId, token)) return;
      const media = { ...this.data.companyMedia, [asset.id]: { ...asset, src } };
      const update = { companyMedia: media, companyView: makeCompanyView(this.data.company, media, this.data.uiConfig) };
      if (this.data.previewView) update.previewView = makeCompanyView(this.data.companyDraft, media, this.data.uiConfig);
      this.setData(update);
    } catch (error) { if (this.currentWorkspace(epoch, merchantId, token)) this.handleAccessError(error); }
  },

  selectService(event) {
    this.setData({ selectedService: Number(event.currentTarget.dataset.index) });
  },

  showCompanyDetail(event) {
    // Enterprise pictures stay on the current page.
  },

  async changeCompanyItemMedia(event) {
    const { section, index } = event.currentTarget.dataset;
    const view = this.data.editorMode === 'preview' ? this.data.previewView : this.data.companyView;
    const asset = view?.[section]?.[Number(index)]?.media[Number(event.detail.current)];
    if (!asset || asset.src || asset.kind !== 'image') return;
    const token = this.sessionToken;
    const merchantId = this.merchantId;
    const epoch = this.workspaceEpoch;
    try {
      const src = await downloadMedia(merchantId, token, asset.id);
      if (!this.currentWorkspace(epoch, merchantId, token)) return;
      const media = { ...this.data.companyMedia, [asset.id]: { ...asset, src } };
      const update = { companyMedia: media, companyView: makeCompanyView(this.data.company, media, this.data.uiConfig) };
      if (this.data.previewView) update.previewView = makeCompanyView(this.data.companyDraft, media, this.data.uiConfig);
      this.setData(update);
    } catch (error) {
      if (!this.currentWorkspace(epoch, merchantId, token)) return;
      if (!this.handleAccessError(error)) this.setData({ mediaError: '图片暂时无法读取，请稍后再试。' });
    }
  },

  async previewCompanyMedia(event) {
    const { id, context = 'intro' } = event.currentTarget.dataset;
    const current = this.data.companyMedia[id];
    if (current?.kind === 'image' && context === 'intro') return;
    if (!current || this.data.openingMedia) return;
    const token = this.sessionToken;
    const merchantId = this.merchantId;
    const epoch = this.workspaceEpoch;
    this.setData({ openingMedia: true, mediaError: '' });
    try {
      const src = current.src || await downloadMedia(merchantId, token, id);
      if (!this.currentWorkspace(epoch, merchantId, token)) return;
      if (!current.src) {
        const { company, companyDraft, companyMedia, detail } = this.data;
        const updated = { ...companyMedia, [id]: { ...current, src } };
        const changes = { companyMedia: updated, companyView: makeCompanyView(company, updated, this.data.uiConfig) };
        if (this.data.editorMode === 'preview') changes.previewView = makeCompanyView(companyDraft, updated, this.data.uiConfig);
        if (detail) {
          const media = mediaList(detail.mediaIds, updated);
          changes.detail = { ...detail, media, cover: media[0] || null };
        }
        this.setData(changes);
        if (this.data.editing) this.syncEditor();
      }
      if (current.kind === 'video') {
        if (context === 'intro') {
          this.stopInlineVideo();
          this.setData({ inlineVideoId: id, inlineVideoSrc: src });
          return;
        }
        this.setData({ videoPreview: { src }, videoPlaying: false });
        return;
      }
      const { detail, editingMedia, companyView, previewView } = this.data;
      const gallery = context === 'detail' ? (detail?.media || []) : context === 'editor' ? editingMedia : (previewView || companyView).introMedia;
      const urls = gallery.filter(asset => asset.kind === 'image' && asset.src).map(asset => asset.src);
      wx.previewImage({
        current: src, urls: urls.includes(src) ? urls : [...urls, src],
        fail: () => { if (this.currentWorkspace(epoch, merchantId, token)) this.setData({ mediaError: '无法放大这张图片，请重新打开。' }); },
      });
    } catch (error) {
      if (!this.currentWorkspace(epoch, merchantId, token)) return;
      if (!this.handleAccessError(error)) this.setData({ mediaError: error.message });
    } finally {
      if (this.currentWorkspace(epoch, merchantId, token)) this.setData({ openingMedia: false });
    }
  },

  videoPreviewError() {
    this.setData({ videoPlaying: false, mediaError: '视频播放失败，请返回后重试。' });
  },

  videoPreviewPlay() {
    this.setData({ videoPlaying: true });
  },

  inlineVideoPlay() { this.setData({ mediaError: '' }); },
  inlineVideoError() {
    this.stopInlineVideo();
    showModal(this, { title: '播放失败', content: '视频暂时无法播放，请重试。', showCancel: false });
  },

  goCompanyBack() {
    if (this.data.openingMedia) return;
    if (this.data.companyMediaMenuOpen) {
      this.closeCompanyMediaMenu();
      return;
    }
    if (this.data.videoPreview) {
      this.setData({ videoPreview: null, videoPlaying: false, mediaError: '' });
    } else if (this.data.detail) {
      this.setData({ detail: null, mediaError: '' });
    } else {
      this.cancelEdit();
    }
  },

  cancelEdit() {
    if (this.data.saveBusy || this.data.uploadBusy || this.data.openingMedia) return;
    if (this.data.editorMode !== 'overview') {
      this.returnToOverview();
      return;
    }
    const { company, companyDraft } = this.data;
    if (JSON.stringify(makeDraft(company)) === JSON.stringify(companyDraft)) {
      this.closeCompanyEditor();
      return;
    }
    showModal(this, {
      title: '放弃修改？',
      content: '返回后将继续显示上次保存的资料。',
      confirmText: '放弃修改',
      cancelText: '继续编辑',
      success: ({ confirm }) => {
        if (confirm) this.closeCompanyEditor();
      },
    });
  },

  closeCompanyEditor() {
    this.cancelCompanyMediaSelection();
    this.setData({ editing: false, companyDraft: null, editorMode: '', editorModule: null, previewView: null, companyMediaMenuOpen: false, saveError: '', mediaError: '' });
    this.resetScroll();
  },

  async saveCompany() {
    if (!this.data.editing || this.data.saveBusy || this.data.uploadBusy) return;
    if (this.data.mediaJobs.length) { this.setData({ saveError: '请先重试或移除未完成的文件。' }); return; }
    const draft = this.data.companyDraft;
    if (!draft.name.trim()) {
      this.setData({ saveError: '请输入名称。' });
      return;
    }
    const missingTitle = configuredModules(draft, this.data.uiConfig).slice(1).find(({ key }) => draft[key].items.some(item => !item.title.trim()));
    if (missingTitle) {
      this.setData({ saveError: '请填写' + missingTitle.title + '中新增条目的名称。' });
      return;
    }
    this.setData({ saveBusy: true, saveError: '' });
    const epoch = this.workspaceEpoch;
    const { merchantId, sessionToken } = this;
    try {
      const company = await request(this.profilePath(), {
        method: 'PUT', token: sessionToken, data: draft,
      });
      if (!this.currentWorkspace(epoch, merchantId, sessionToken)) return;
      await this.applyCompany(company, epoch);
      if (!this.currentWorkspace(epoch, merchantId, sessionToken)) return;
      this.closeCompanyEditor();
      this.setData({ feedback: '' });
      wx.showToast?.({ title: '已保存', icon: 'success' });
    } catch (error) {
      if (this.currentWorkspace(epoch, merchantId, sessionToken) && !this.handleAccessError(error)) this.setData({ saveError: error.message });
    } finally {
      if (this.currentWorkspace(epoch, merchantId, sessionToken)) this.setData({ saveBusy: false });
    }
  },

  keepSheetOpen() {},
});
