const { uiActionMethods } = require('../../lib/ui-action');
const { developmentApi, request } = require('../../lib/api');
const { navigationMetrics } = require('../../lib/navigation');
const { downloadMedia } = require('../../lib/media');
const { cardShareMessage, pendingCardShare } = require('../../lib/card-share');
const { contactData, contactMethods } = require('./contact');
const { makeCompanyView } = require('../enterprise/model');
const { configFor, navigationTabs, configForV2, navigationTabsV2, brandHeaderText } = require('../../lib/ui-config');
const { v2Data, v2Methods, homePreviewProjection } = require('./v2');
const { cleanDraft } = require('../templates/model');
const { uiDialogData, uiDialogMethods, showModal } = require('../../lib/ui-dialog');

const tabs = navigationTabs();
const pageSize = 12;

function publicMedia(path, token) {
  const origin = developmentApi();
  if (!origin) return Promise.reject(new Error('暂时无法加载，请稍后重试。'));
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: origin + path,
      ...(token ? { header: { Authorization: 'Bearer ' + token } } : {}),
      timeout: 30000,
      success(result) {
        if (result.statusCode === 200 && result.tempFilePath) resolve(result.tempFilePath);
        else {
          const error = new Error('图片或视频暂时无法读取，请重试。');
          error.status = result.statusCode;
          reject(error);
        }
      },
      fail() { reject(new Error('读取媒体失败，请检查网络后重试。')); },
    });
  });
}

function categoryRows(products) {
  const rows = new Map();
  for (const product of products) {
    const key = product.categoryId;
    const row = rows.get(key);
    if (row) row.count += 1;
    else rows.set(key, { id: key, name: product.categoryName || '未分类', count: 1 });
  }
  return [...rows.values()];
}

Page({
  ...uiActionMethods,
  data: {
    ...uiDialogData,
    statusBarHeight: 0, navigationHeight: 48, navigationPadding: 90,
    tabs, selectedTab: 'company', mode: 'legacy',
    uiConfig: configFor(null),
    brandHeaderText: '', card: null, companyView: null, introIndex: 0, selectedService: 0, scrollTop: 0,
    loading: false, error: '', retryable: false, mediaError: '',
    previewName: '', draftPreview: false, canShare: false, shareFeedback: '',
    inlineVideoId: '', inlineVideoSrc: '',
    categories: [], categoryId: null, products: [], filterCount: 0, query: '', limit: pageSize, likes: {},
    detail: null, detailKind: '', detailTitle: '', detailError: '', detailLoading: false,
    photos: [], activePhoto: 0, video: null, videoPlaying: false, savingPhoto: false,
    ...contactData,
    ...v2Data,
  },

  ...contactMethods,
  ...uiDialogMethods,
  ...v2Methods,

  onLoad(options = {}) {
    this.live = true;
    this.publicationEpoch = Symbol();
    this.resetContactView();
    this.setData(navigationMetrics());
    if (options.mode === 'preview') return this.waitForPreview();
    const card = typeof options.card === 'string' ? options.card.trim() : '';
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(card)) {
      this.setData({ error: '请从微信收到的名片链接打开。' });
      return;
    }
    this.cardToken = card;
    this.setData({ mode: card.length === 43 ? 'guest' : 'legacy' });
    if (this.data.mode === 'guest') this.restoreVisitor();
    return this.loadCard();
  },

  async onShow() {
    if (this.data.mode === 'preview' && this.previewContext && this.data.card && !this.data.loading && !this.checkingPublication) {
      this.checkingPublication = true;
      try { await this.loadCard(); } finally { this.checkingPublication = false; }
      return;
    }
    const revision = this.data.card?.revision;
    if (this.data.mode !== 'guest' || !revision || this.checkingPublication || this.data.loading) return;
    this.checkingPublication = true;
    const epoch = this.publicationEpoch;
    const cardToken = this.cardToken;
    if (this.data.selectedTab === 'contact') this.hideUnlockedContact();
    try {
      const latest = await this.getProjection();
      if (!this.live || this.publicationEpoch !== epoch || this.cardToken !== cardToken || this.data.card?.revision !== revision) return;
      if (latest.revision === revision) {
        this.applyLiveConfig(latest);
        if (this.data.selectedTab === 'contact') await this.refreshContact();
        return;
      }
      this.applyUpdatedPublication(latest);
      const updatedScope = this.contactScope();
      if (this.data.selectedTab === 'contact') await this.refreshContact();
      if (this.currentContact(updatedScope) && !this.data.contactError) this.notifyPublicationChange();
    } catch (error) {
      if (this.live && this.publicationEpoch === epoch && this.cardToken === cardToken && this.data.card?.revision === revision && error.status === 404) {
        this.resetCardView();
        this.showCardError(error);
      }
    } finally {
      this.checkingPublication = false;
    }
  },

  onUnload() {
    this.disposeUiDialogs();
    this.live = false;
    this.publicationEpoch = Symbol();
    this.contactEpoch = Symbol();
    clearTimeout(this.previewTimer);
  },

  waitForPreview() {
    this.setData({ mode: 'preview', loading: true });
    this.channel = this.getOpenerEventChannel?.();
    const unavailable = () => {
      if (this.live) this.setData({ loading: false, error: '请从工作台的名片模板打开预览。' });
    };
    if (!this.channel?.once) return unavailable();
    this.previewTimer = setTimeout(unavailable, 5000);
    this.channel.once('cardPreview', (context) => {
      clearTimeout(this.previewTimer);
      if (!context?.merchantId || !context.sessionToken || (!context.templateId && !context.draft)) return unavailable();
      this.previewContext = context;
      this.setData({ loading: false, homePreview: context.source === 'home', draftPreview: Boolean(context.draft), canShare: Boolean(context.templateId && !context.draft && context.source !== 'home') });
      return this.loadCard();
    });
  },

  merchantPath(suffix) {
    return '/api/merchants/' + encodeURIComponent(this.previewContext.merchantId) + '/cards' + suffix;
  },

  guestPath(suffix = '', revision) {
    const path = '/api/cards/' + encodeURIComponent(this.cardToken) + suffix;
    return revision ? path + '?v=' + encodeURIComponent(revision) : path;
  },

  async getProjection() {
    const { mode } = this.data;
    if (mode === 'legacy') return request('/api/dev/cards/' + encodeURIComponent(this.cardToken));
    if (mode === 'guest') return request(this.guestPath());

    if (this.previewContext.source === 'home') return homePreviewProjection(this.previewContext);

    const { draft, templateId, sessionToken } = this.previewContext;
    const template = draft || await request(this.merchantPath('/templates/' + encodeURIComponent(templateId)), { token: sessionToken });
    // Read DTOs include summary metadata that the strict write contract rejects.
    const data = cleanDraft(template);
    const projection = await request(this.merchantPath('/preview'), { method: 'POST', token: sessionToken, data });
    return { ...projection, previewName: data.name };
  },

  resetCardView() {
    this.stopInlineVideo();
    this.detailView = null;
    this.setData({
      error: '', retryable: false, detail: null, detailKind: '', detailLoading: false,
      photos: [], video: null, videoPlaying: false, mediaError: '', shareFeedback: '',
    });
  },

  showCardError(error) {
    this.media = null;
    this.downloads = null;
    this.resetContactView();
    const unavailable = error.status === 404;
    const expired = '名片已失效，请联系分享者。';
    this.setData({ brandHeaderText: '', card: null, companyView: null, uiConfig: configFor(null), tabs: navigationTabs(), error: unavailable ? expired : error.message, retryable: !unavailable });
    if (this.data.mode !== 'legacy') wx.hideShareMenu?.({ menus: ['shareAppMessage'] });
  },

  applyProjection(card, { refreshContact = true } = {}) {
    const uiConfig = card.schemaVersion === 2 ? configForV2(card) : configFor(card);
    card = { ...card, assets: Array.isArray(card.assets) ? card.assets : [], products: Array.isArray(card.products) ? card.products : [], uiConfig };
    this.media = new Map(card.assets.map(asset => [asset.id, asset]));
    this.downloads = new Map();
    const sameCard = !this.data.card?.card || !card.card || this.data.card.card === card.card;
    this.resetContactView({ preserveDraft: sameCard && uiConfig.contact.questionnaireMode !== 'off' && this.data.selectedTab === 'contact' });
    this.setData({
      card, uiConfig, brandHeaderText: brandHeaderText(uiConfig, card.company), tabs: card.schemaVersion === 2 ? navigationTabsV2(uiConfig) : navigationTabs(uiConfig), companyView: this.buildCompany(card), homeView: this.v2HomeView(card), homeMedia: Object.fromEntries(this.media), categories: card.schemaVersion === 2 ? [] : categoryRows(card.products),
      publicGroupId: '',
      categoryId: null, limit: pageSize, introIndex: 0, selectedService: 0,
      previewName: card.previewName || '', query: '',
    });
    this.updateContactCardView();
    if (card.schemaVersion === 2) this.rebuildFavoriteState();
    if (this.data.mode === 'guest' || this.data.canShare) wx.showShareMenu?.({ menus: ['shareAppMessage'] });
    else wx.hideShareMenu?.({ menus: ['shareAppMessage'] });
    this.filterProducts();
    this.loadCompanyCovers();
    if (refreshContact && this.data.selectedTab === 'contact' && !this.data.homePreview) this.refreshContact();
  },

  applyUpdatedPublication(projection, options) {
    this.resetCardView();
    this.applyProjection(projection, options);
    this.resetScroll();
  },

  applyLiveConfig(projection) {
    // A guest revision is immutable. Only a new publication may replace its configuration.
    const source = this.data.mode === 'guest' ? this.data.card : projection;
    const uiConfig = source.schemaVersion === 2 ? configForV2(source) : configFor(source);
    const previousMode = this.data.uiConfig.contact.questionnaireMode;
    const changedMode = previousMode !== uiConfig.contact.questionnaireMode;
    // 同版刷新保留浏览状态；owner 预览依然读取实时配置。
    if (changedMode) this.resetContactView();
    const card = { ...this.data.card, uiConfig, contact: projection.contact };
    const changes = { card, uiConfig, brandHeaderText: brandHeaderText(uiConfig, source.company), tabs: card.schemaVersion === 2 ? navigationTabsV2(uiConfig) : navigationTabs(uiConfig), companyView: this.buildCompany(card), homeView: this.v2HomeView(card) };
    this.setData(changes);
    this.updateContactCardView();
  },

  async loadCard() {
    if (this.data.loading) return;
    this.resetCardView();
    this.setData({ loading: true });
    const epoch = this.publicationEpoch;
    const cardToken = this.cardToken;
    try {
      const card = await this.getProjection();
      if (!this.live || this.publicationEpoch !== epoch || this.cardToken !== cardToken) return;
      if (this.data.mode === 'legacy') {
        this.setData({ card, brandHeaderText: brandHeaderText(configFor(card), card.company || card) });
        return;
      }
      this.applyProjection(card);
    } catch (error) {
      if (this.live && this.publicationEpoch === epoch && this.cardToken === cardToken) this.showCardError(error);
    } finally {
      if (this.live && this.publicationEpoch === epoch && this.cardToken === cardToken) this.setData({ loading: false });
    }
  },

  buildCompany(card = this.data.card) {
    if (card.schemaVersion === 2) return null;
    return makeCompanyView(card.company, Object.fromEntries(this.media || []), configFor(card));
  },

  downloadGuestMedia(path, token) {
    return publicMedia(path, token);
  },

  async ensureMedia(id) {
    const assets = this.media;
    const downloads = this.downloads;
    const asset = assets?.get(id);
    if (!asset) throw new Error('此媒体不在本张名片的展示范围内。');
    if (asset.src) return asset.src;
    if (downloads.has(id)) return downloads.get(id);
    const fetch = this.data.mode === 'guest'
      ? publicMedia(this.guestPath('/media/' + encodeURIComponent(id), this.data.card.revision))
      : downloadMedia(this.previewContext.merchantId, this.previewContext.sessionToken, id);
    const pending = fetch.then(src => {
      assets.set(id, { ...asset, src });
      return src;
    }).finally(() => downloads.delete(id));
    downloads.set(id, pending);
    return pending;
  },

  async loadImages(ids) {
    const unique = [...new Set(ids)].filter(id => this.media?.get(id)?.kind === 'image');
    for (let from = 0; from < unique.length; from += 4) {
      await Promise.allSettled(unique.slice(from, from + 4).map(id => this.ensureMedia(id)));
    }
  },

  async loadCompanyCovers() {
    if (this.data.card?.schemaVersion === 2) return this.loadV2HomeMedia();
    const current = this.media;
    const { companyView } = this.data;
    const ids = companyView.introMedia.filter(asset => asset.kind === 'image').map(asset => asset.id);
    const entries = companyView.services.concat(...companyView.groups.map(group => group.items));
    await this.loadImages(ids.concat(entries.map(entry => entry.mediaIds[0])));
    await Promise.allSettled(companyView.introMedia.filter(asset => asset.kind === 'video' && asset.hasPoster).map(async asset => {
      const posterSrc = this.data.mode === 'guest'
        ? await publicMedia(this.guestPath('/media/' + encodeURIComponent(asset.id) + '/poster', this.data.card.revision))
        : await downloadMedia(this.previewContext.merchantId, this.previewContext.sessionToken, asset.id, true);
      if (this.live && this.media === current) this.media.set(asset.id, { ...this.media.get(asset.id), posterSrc });
    }));
    if (this.live && this.media === current) this.setData({ companyView: this.buildCompany() });
  },

  resetScroll() {
    this.setData({ scrollTop: this.data.scrollTop === 0 ? 0.1 : 0 });
  },

  selectTab(event) {
    const id = event.currentTarget.dataset.tab;
    if (this.data.questionnaireOpen) return;
    if (tabs.some(tab => tab.id === id) && (id !== this.data.selectedTab || this.data.detailKind)) {
      this.stopInlineVideo();
      if (this.data.detailKind) this.detailView = null;
      this.setData({ selectedTab: id, detail: null, detailKind: '', detailLoading: false, photos: [], mediaError: '', detailError: '' });
      if (id === 'products' && this.data.mode !== 'legacy') this.filterProducts();
      if (id === 'contact' && this.data.mode !== 'legacy' && !this.data.homePreview) {
        this.hideUnlockedContact();
        this.refreshContact();
        if (this.data.card?.schemaVersion === 2) this.loadFavoriteCovers();
      }
      this.resetScroll();
    }
  },

  changeCompanySlide({ detail }) {
    this.stopInlineVideo();
    this.setData({ introIndex: detail.current });
    this.loadLegacyVideoCover(detail.current);
  },

  selectCompanySlide(event) {
    this.stopInlineVideo();
    this.setData({ introIndex: Number(event.currentTarget.dataset.index) });
    this.loadLegacyVideoCover(Number(event.currentTarget.dataset.index));
  },

  async loadLegacyVideoCover(index) {
    const asset = this.data.companyView?.introMedia[index];
    if (!asset || asset.kind !== 'video' || asset.posterSrc || asset.src) return;
    const current = this.media;
    try {
      await this.ensureMedia(asset.id);
      if (this.live && current === this.media) this.setData({ companyView: this.buildCompany() });
    } catch { /* Keep the play button available for an explicit retry. */ }
  },

  selectService(event) {
    this.setData({ selectedService: Number(event.currentTarget.dataset.index) });
  },

  selectPhoto(event) {
    const index = Number(event.currentTarget.dataset.index);
    if (index >= 0 && index < this.data.photos.length) this.setData({ activePhoto: index });
  },

  changePhoto({ detail }) {
    this.setData({ activePhoto: detail.current });
  },

  productRows(products) {
    return products.map(product => ({ ...product, cover: this.media?.get(product.mediaIds?.[0])?.src || '' }));
  },

  filterProducts() {
    if (this.data.card?.schemaVersion === 2) return this.v2FilterProducts();
    const { card, categoryId, query, limit } = this.data;
    const keyword = query.trim().toLowerCase();
    const matches = card.products.filter(product => (categoryId === null || product.categoryId === categoryId)
      && (!keyword || [product.name, product.sku, ...(product.tagNames || [])].some(label => (label || '').toLowerCase().includes(keyword))));
    const shown = matches.slice(0, limit);
    this.setData({ products: this.productRows(shown), filterCount: matches.length });
    if (this.data.selectedTab !== 'products') return;
    const assets = this.media;
    const filter = this.coverFilter = Symbol();
    return this.loadImages(shown.map(product => product.mediaIds[0])).then(() => {
      if (this.live && assets === this.media && filter === this.coverFilter) this.setData({ products: this.productRows(shown) });
    });
  },

  inputSearch(event) {
    this.setData({ query: event.detail.value, limit: pageSize });
    this.filterProducts();
  },

  selectCategory(event) {
    const { id, all } = event.currentTarget.dataset;
    this.setData({ categoryId: all ? null : id, limit: pageSize });
    this.filterProducts();
  },

  moreProducts() {
    this.setData({ limit: this.data.limit + pageSize });
    return this.filterProducts();
  },

  toggleLike(event) {
    const { id } = event.currentTarget.dataset;
    if (this.data.card?.schemaVersion === 2) return this.v2ToggleFavorite(id);
    if (!this.data.card?.products?.some(product => product.id === id)) return;
    this.setData({ likes: { ...this.data.likes, [id]: !this.data.likes[id] } });
  },

  showCompanyDetail(event) {
    // Enterprise pictures stay on the current page.
  },

  async changeCompanyItemMedia(event) {
    const { section, index } = event.currentTarget.dataset;
    const asset = this.data.companyView?.[section]?.[Number(index)]?.media[Number(event.detail.current)];
    if (!asset || asset.src) return;
    const current = this.media;
    try {
      await this.ensureMedia(asset.id);
      if (this.live && current === this.media) this.setData({ companyView: this.buildCompany() });
    } catch {
      if (this.live && current === this.media) this.setData({ mediaError: '图片暂时无法读取，请稍后再试。' });
    }
  },

  openProduct(event) {
    const { id } = event.currentTarget.dataset;
    const product = this.data.card?.products?.find(item => item.id === id);
    if (!product) return;
    const title = typeof product.name === 'string' && product.name.trim()
      ? product.name.trim() : (this.data.card.sceneType === 'personal' ? '作品详情' : '内容详情');
    return this.loadDetail('product', title, product, '/products/' + encodeURIComponent(id));
  },

  async loadDetail(kind, title, item, suffix) {
    const token = this.detailView = Symbol();
    this.setData({
      detailKind: kind, detailTitle: title, detail: null, detailError: '', detailLoading: true,
      activePhoto: 0, photos: [], mediaError: '',
    });
    if (kind !== 'service') this.resetScroll();
    try {
      const detail = this.data.mode === 'guest' ? await request(this.guestPath(suffix, this.data.card.revision)) : item;
      if (!this.live || token !== this.detailView) return;
      const ids = detail.mediaIds;
      const detailTitle = kind === 'product' && typeof detail.name === 'string' && detail.name.trim() ? detail.name.trim() : title;
      const update = () => this.setData({ detail, detailTitle, photos: ids.map(id => this.media.get(id)).filter(Boolean) });
      update();
      await this.loadImages(ids);
      if (this.live && token === this.detailView) update();
    } catch (error) {
      if (!this.live || token !== this.detailView) return;
      const detailError = error.status === 404 || error.status === 409
        ? '展示内容已更新或失效，请重新打开名片。' : error.message;
      this.setData({ detailError });
    } finally {
      if (this.live && token === this.detailView) this.setData({ detailLoading: false });
    }
  },

  async previewCompanyMedia(event) {
    const { id } = event.currentTarget.dataset;
    const media = this.media;
    const asset = media?.get(id);
    if (asset?.kind === 'image') return;
    if (!asset || this.openingMedia) return;
    this.openingMedia = true;
    this.setData({ mediaError: '' });
    try {
      const src = await this.ensureMedia(id);
      if (!this.live || this.media !== media || !this.data.card) return;
      if (asset.kind === 'video') {
        this.stopInlineVideo();
        this.setData({ companyView: this.buildCompany(), inlineVideoId: id, inlineVideoSrc: src });
        return;
      }
      this.setData({ companyView: this.buildCompany() });
      const urls = this.data.companyView.introMedia.filter(item => item.kind === 'image' && item.src).map(item => item.src);
      this.openImages(src, urls);
    } catch (error) {
      if (this.live && this.media === media && this.data.card) this.setData({ mediaError: error.message });
    } finally {
      this.openingMedia = false;
    }
  },

  async previewDetailPhoto(event) {
    const id = event.currentTarget.dataset.id || this.data.photos[this.data.activePhoto]?.id;
    if (!id) return;
    const current = this.detailView;
    this.setData({ mediaError: '' });
    try {
      const src = await this.ensureMedia(id);
      if (!this.live || current !== this.detailView) return;
      const photos = this.data.photos.map(asset => this.media.get(asset.id));
      this.setData({ photos });
      this.openImages(src, photos.filter(asset => asset.src).map(asset => asset.src));
    } catch (error) {
      if (this.live && current === this.detailView) this.setData({ mediaError: error.message });
    }
  },

  openImages(current, urls) {
    wx.previewImage({
      current, urls: urls.includes(current) ? urls : [...urls, current],
      fail: () => { if (this.live) this.setData({ mediaError: '暂时无法打开图片，请重试。' }); },
    });
  },

  videoPlay() { this.setData({ videoPlaying: true }); },

  onHide() { this.stopInlineVideo(); },
  stopInlineVideo() {
    if (this.data.inlineVideoId) wx.createVideoContext?.('company-inline-video', this)?.stop();
    this.setData({ inlineVideoId: '', inlineVideoSrc: '' });
  },
  inlineVideoPlay() { this.setData({ mediaError: '' }); },
  inlineVideoError() {
    this.stopInlineVideo();
    showModal(this, { title: '播放失败', content: '视频暂时无法播放，请重试。', showCancel: false });
  },

  videoError() {
    this.setData({ videoPlaying: false, mediaError: '视频播放失败，请返回后重试。' });
  },

  copySku() {
    if (!this.data.uiConfig.showcase.showCode) return;
    const value = this.data.detail?.sku;
    if (value) wx.setClipboardData({ data: value });
  },

  async savePhoto() {
    const asset = this.data.photos[this.data.activePhoto];
    if (!asset || this.data.savingPhoto) return;
    this.setData({ savingPhoto: true, mediaError: '' });
    try {
      const filePath = await this.ensureMedia(asset.id);
      if (!this.live) return;
      await new Promise((resolve, reject) => wx.saveImageToPhotosAlbum({
        filePath, success: resolve, fail: reject,
      }));
      if (this.live) wx.showToast({ title: '已保存到相册', icon: 'success' });
    } catch (error) {
      if (!this.live) return;
      const message = error.errMsg || error.message || '';
      if (/auth|permission|denied/i.test(message)) {
        this.setData({ mediaError: '请在微信设置中允许保存到相册，然后重试。' });
      } else if (!/cancel/i.test(message)) {
        this.setData({ mediaError: '图片保存失败，请重试。' });
      }
    } finally {
      if (this.live) this.setData({ savingPhoto: false });
    }
  },

  back() {
    if (this.data.questionMenu) return this.closeQuestionMenu();
    if (this.data.detailKind === 'service') return this.closeServiceDetail();
    if (this.data.questionnaireOpen) {
      this.closeQuestionnaire();
    } else if (this.data.video) {
      this.setData({ video: null, videoPlaying: false, mediaError: '' });
    } else if (this.data.detailKind) {
      this.detailView = null;
      this.setData({ detail: null, detailKind: '', detailLoading: false, detailError: '', photos: [], mediaError: '' });
    } else if (this.data.mode === 'preview') wx.navigateBack();
    this.resetScroll();
  },

  closeServiceDetail() {
    if (this.data.detailKind !== 'service') return;
    this.detailView = null;
    this.setData({ detail: null, detailKind: '', detailLoading: false, detailError: '', photos: [], mediaError: '' });
  },

  editTemplate() {
    if (this.data.mode !== 'preview' || !this.previewContext || this.editNavigating) return;
    const { merchantId, sessionToken, templateId, fromEditor } = this.previewContext;
    this.editNavigating = true;
    const fail = () => this.setData({ shareFeedback: '编辑页暂时无法打开，请重试。' });
    const complete = () => { this.editNavigating = false; };
    if (fromEditor) {
      wx.navigateBack({ fail, complete });
      return;
    }
    wx.navigateTo({
      url: '/pages/templates/editor',
      events: {
        templateSaved: () => this.channel?.emit('cardTemplateSaved'),
        templateAccessError: error => this.channel?.emit('cardAccessError', error),
      },
      success: ({ eventChannel }) => eventChannel.emit('templateEditor', { merchantId, sessionToken, templateId, returnDepth: 2 }),
      fail,
      complete,
    });
  },

  onShareAppMessage() {
    const { card, mode, canShare } = this.data;
    if (!card) return cardShareMessage();
    if (mode === 'guest' || mode === 'legacy') {
      return cardShareMessage({ card: this.cardToken, title: card.company?.name || card.name });
    }
    if (!canShare) return cardShareMessage();
    const { templateId, sessionToken } = this.previewContext;
    const suffix = '/templates/' + encodeURIComponent(templateId) + '/publish';
    this.setData({ shareFeedback: '' });
    const published = request(this.merchantPath(suffix), { token: sessionToken, method: 'POST' }).then(result => {
      if (this.live) this.channel?.emit('cardPublished');
      return result;
    });
    return pendingCardShare(
      published,
      error => { if (this.live) this.setData({ shareFeedback: error.message || '暂时无法生成名片，请重试。' }); },
    );
  },
});

