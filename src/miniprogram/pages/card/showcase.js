const { uiActionMethods } = require('../../lib/ui-action');
const { developmentApi, request } = require('../../lib/api');
const { navigationMetrics } = require('../../lib/navigation');
const { downloadMedia } = require('../../lib/media');
const { cardShareMessage } = require('../../lib/card-share');
const { loginWithWeChat, restoreMerchantSession, redeemMerchantInvite, clearMerchantSession } = require('../../lib/auth');
const { showroomDemo } = require('../../lib/showroom-demo');
const { loadOwnerShowroom } = require('../../lib/showroom-owner');
const { contactData, contactMethods } = require('./contact');
const { makeCompanyView } = require('../enterprise/model');
const { configFor, navigationTabs, configForV2, navigationTabsV2, brandHeaderText } = require('../../lib/ui-config');
const { v2Data, v2Methods } = require('./v2');
const { uiDialogData, uiDialogMethods, showModal } = require('../../lib/ui-dialog');
const pageSize = 12;
function publicMedia(path, token) {
  const origin = developmentApi();
  if (!origin) return Promise.reject(new Error('暂时无法加载，请稍后重试。'));
  return new Promise((resolve, reject) => wx.downloadFile({
    url: origin + path, ...(token ? { header: { Authorization: 'Bearer ' + token } } : {}), timeout: 30000,
    success(result) {
      if (result.statusCode === 200 && result.tempFilePath) resolve(result.tempFilePath);
      else reject(Object.assign(new Error('图片或视频暂时无法读取，请重试。'), { status: result.statusCode }));
    }, fail() { reject(new Error('读取媒体失败，请检查网络后重试。')); },
  }));
}
function categoryRows(products) {
  const rows = new Map();
  for (const product of products) {
    const key = product.categoryId || '';
    const row = rows.get(key);
    if (row) row.count += 1;
    else rows.set(key, { id: key, name: product.categoryName || '未分类', count: 1 });
  }
  return [...rows.values()];
}
function createShowcasePage({ merchantEntry = false } = {}) {
  return {
  ...uiActionMethods, ...contactMethods, ...uiDialogMethods, ...v2Methods,
  data: {
    ...uiDialogData, ...contactData, ...v2Data,
    statusBarHeight: 0, navigationHeight: 48, navigationPadding: 90,
    merchantEntry, tabs: navigationTabsV2(null, merchantEntry), selectedTab: 'company', mode: 'demo',
    uiConfig: configForV2(null), brandHeaderText: '', card: null, companyView: null, introIndex: 0, selectedService: 0, scrollTop: 0,
    loading: false, error: '', retryable: false, mediaError: '', inlineVideoId: '', inlineVideoSrc: '',
    categories: [], categoryId: null, products: [], filterCount: 0, query: '', limit: pageSize, likes: {},
    detail: null, detailKind: '', detailTitle: '', detailError: '', detailLoading: false,
    photos: [], activePhoto: 0, video: null, videoPlaying: false,
    authBusy: false, loggedIn: false, activeMerchantId: '', activeSessionToken: '', inviteCode: '', loginError: '', inviteError: '',
  },
  onLoad(options = {}) {
    this.live = true; this.publicationEpoch = Symbol(); this.authEpoch = Symbol();
    this.setData(navigationMetrics()); this.resetContactView();
    if (Object.prototype.hasOwnProperty.call(options, 'card')) {
      const card = typeof options.card === 'string' ? options.card.trim() : '';
      this.setData({ merchantEntry: false, mode: 'guest', tabs: navigationTabsV2(null) });
      if (!/^[A-Za-z0-9_-]{43}$/.test(card)) {
        this.setData({ error: '名片链接无效，请从收到的名片重新打开。' }); return;
      }
      this.cardToken = card; this.restoreVisitor(); return this.loadCard();
    }
    this.cardToken = ''; this.applyProjection(showroomDemo());
    return merchantEntry ? this.restoreLogin() : undefined;
  },
  async onShow() {
    if (!this.hasShown) { this.hasShown = true; return; }
    if (this.data.mode === 'owner' && !this.data.authBusy) return this.loadCard();
    const revision = this.data.card?.revision;
    if (this.data.mode !== 'guest' || !revision || this.checkingPublication || this.data.loading) return;
    const scope = this.showroomScope(); this.checkingPublication = true;
    if (this.data.selectedTab === 'contact') this.hideUnlockedContact();
    try {
      const latest = await this.getProjection(scope);
      if (!this.currentShowroom(scope) || this.data.card?.revision !== revision) return;
      if (latest.revision === revision) this.applyLiveConfig(latest);
      else { this.applyUpdatedPublication(latest, { refreshContact: false }); this.notifyPublicationChange(); }
      if (this.data.selectedTab === 'contact') await this.refreshContact();
    } catch (error) {
      if (this.currentShowroom(scope) && error.status === 404) { this.resetCardView(); this.showCardError(error); }
    } finally { this.checkingPublication = false; }
  },
  onUnload() {
    this.disposeUiDialogs(); this.live = false; this.publicationEpoch = Symbol(); this.authEpoch = Symbol(); this.contactEpoch = Symbol();
    this.ownerContext = null; this.sessionToken = ''; this.detailView = null;
  },
  showroomTabs(uiConfig, schemaVersion = 2) {
    return schemaVersion === 2 ? navigationTabsV2(uiConfig, this.data.merchantEntry) : navigationTabs(uiConfig, this.data.merchantEntry);
  },
  showroomScope() { return { epoch: this.publicationEpoch, mode: this.data.mode, token: this.cardToken, owner: this.ownerContext }; },
  currentShowroom(scope) {
    return this.live && this.publicationEpoch === scope.epoch && this.data.mode === scope.mode
      && this.cardToken === scope.token && this.ownerContext === scope.owner;
  },
  guestPath(suffix = '', revision) {
    const path = '/api/cards/' + encodeURIComponent(this.cardToken) + suffix;
    return revision ? path + '?v=' + encodeURIComponent(revision) : path;
  },
  getProjection(scope = this.showroomScope()) {
    if (scope.mode === 'guest') return request(this.guestPath());
    if (scope.mode === 'owner' && scope.owner) return loadOwnerShowroom(scope.owner, () => this.currentShowroom(scope));
    return Promise.resolve(showroomDemo());
  },
  resetCardView() {
    this.stopInlineVideo();
    this.detailView = null;
    this.setData({
      error: '', retryable: false, detail: null, detailKind: '', detailLoading: false,
      photos: [], video: null, videoPlaying: false, mediaError: '',
    });
  },

  showCardError(error) {
    this.media = null; this.downloads = null; this.resetContactView();
    const unavailable = error.status === 404;
    const uiConfig = configForV2(null);
    this.setData({ brandHeaderText: '', card: null, companyView: null, homeView: null, products: [], albumProducts: [], favoriteProducts: [], likes: {},
      uiConfig, tabs: this.showroomTabs(uiConfig), error: unavailable ? '名片已失效，请联系分享者。' : (error.message || '暂时无法读取展厅。'), retryable: !unavailable });
  },

  applyProjection(card, { refreshContact = true } = {}) {
    if (!card || typeof card !== 'object' || !card.company || typeof card.company !== 'object'
      || this.data.mode === 'guest' && (typeof card.revision !== 'string' || !card.revision)) throw new Error('展厅内容暂时无法读取。');
    const uiConfig = card.schemaVersion === 2 ? configForV2(card) : configFor(card);
    card = { ...card, assets: Array.isArray(card.assets) ? card.assets : [], products: Array.isArray(card.products) ? card.products : [], uiConfig };
    this.media = new Map(card.assets.map(asset => [asset.id, asset])); this.downloads = new Map();
    this.resetContactView();
    this.setData({ card, uiConfig, brandHeaderText: brandHeaderText(uiConfig, card.company), tabs: this.showroomTabs(uiConfig, card.schemaVersion === 2 ? 2 : 1),
      companyView: this.buildCompany(card), homeView: this.v2HomeView(card), homeMedia: Object.fromEntries(this.media),
      categories: card.schemaVersion === 2 ? [] : categoryRows(card.products), publicGroupId: '', categoryId: null,
      limit: pageSize, introIndex: 0, selectedService: 0, query: '', error: '', retryable: false });
    this.updateContactCardView(); this.rebuildFavoriteState();
    wx.showShareMenu?.({ menus: ['shareAppMessage'] });
    this.filterProducts(); this.loadCompanyCovers();
    if (refreshContact && this.data.selectedTab === 'contact') this.refreshContact();
  },

  applyUpdatedPublication(projection, options) {
    this.resetCardView();
    this.applyProjection(projection, options);
    this.resetScroll();
  },

  applyLiveConfig(projection) {
    // A public revision is frozen. Do not merge live private settings into it.
    const card = this.data.mode === 'guest' ? this.data.card : projection;
    const uiConfig = card.schemaVersion === 2 ? configForV2(card) : configFor(card);
    this.setData({ card, uiConfig, brandHeaderText: brandHeaderText(uiConfig, card.company), tabs: this.showroomTabs(uiConfig, card.schemaVersion === 2 ? 2 : 1) });
    this.updateContactCardView();
  },

  async loadCard() {
    if (!this.live || this.data.loading) return;
    const scope = this.showroomScope();
    this.resetCardView(); this.setData({ loading: true, error: '' });
    try {
      const card = await this.getProjection(scope);
      if (this.currentShowroom(scope) && card) this.applyProjection(card);
    } catch (error) {
      if (!this.currentShowroom(scope)) return;
      if (scope.mode === 'owner' && [401, 403].includes(error.status)) this.resetLogin('登录已失效，请重新登录。');
      else this.showCardError(error);
    } finally { if (this.currentShowroom(scope)) this.setData({ loading: false }); }
  },

  buildCompany(card = this.data.card) {
    if (card.schemaVersion === 2) return null;
    return makeCompanyView(card.company, Object.fromEntries(this.media || []), configFor(card));
  },

  downloadGuestMedia(path, token) {
    return publicMedia(path, token);
  },

  async ensureMedia(id, poster = false) {
    if (!this.live) throw new Error('页面已关闭。');
    const assets = this.media, downloads = this.downloads, asset = assets?.get(id);
    if (!asset) throw new Error('此媒体不在当前展厅的展示范围内。');
    const field = poster ? 'posterSrc' : 'src', key = id + (poster ? ':poster' : '');
    if (asset[field]) return asset[field];
    if (downloads.has(key)) return downloads.get(key);
    const scope = this.showroomScope();
    const fetch = scope.mode === 'guest'
      ? publicMedia(this.guestPath('/media/' + encodeURIComponent(id) + (poster ? '/poster' : ''), this.data.card.revision))
      : scope.mode === 'owner' && scope.owner
        ? downloadMedia(scope.owner.merchantId, scope.owner.sessionToken, id, poster)
        : Promise.reject(new Error('示例图片暂时无法读取。'));
    const pending = fetch.then(src => {
      if (this.currentShowroom(scope) && assets === this.media) assets.set(id, { ...assets.get(id), [field]: src });
      return src;
    }).finally(() => downloads.delete(key));
    downloads.set(key, pending); return pending;
  },

  async loadImages(ids) {
    const scope = this.showroomScope(), media = this.media;
    const unique = [...new Set(ids)].filter(id => this.media?.get(id)?.kind === 'image');
    for (let from = 0; from < unique.length; from += 4) {
      if (!this.currentShowroom(scope) || this.media !== media) return;
      await Promise.allSettled(unique.slice(from, from + 4).map(id => this.ensureMedia(id)));
    }
  },

  async loadCompanyCovers() {
    if (this.data.card?.schemaVersion === 2) return this.loadV2HomeMedia();
    const current = this.media, scope = this.showroomScope(), companyView = this.data.companyView;
    if (!companyView) return;
    const ids = companyView.introMedia.filter(asset => asset.kind === 'image').map(asset => asset.id);
    const entries = companyView.services.concat(...companyView.groups.map(group => group.items));
    await this.loadImages(ids.concat(entries.map(entry => entry.mediaIds[0])));
    if (!this.currentShowroom(scope) || this.media !== current) return;
    await Promise.allSettled(companyView.introMedia.filter(asset => asset.kind === 'video' && asset.hasPoster).map(asset => this.ensureMedia(asset.id, true)));
    if (this.live && this.media === current) this.setData({ companyView: this.buildCompany() });
  },

  resetScroll() {
    this.setData({ scrollTop: this.data.scrollTop === 0 ? 0.1 : 0 });
  },

  selectTab(event) {
    const id = event.currentTarget.dataset.tab;
    if (!this.data.tabs.some(tab => tab.id === id) || id === this.data.selectedTab && !this.data.detailKind && !this.data.video) return;
    this.stopInlineVideo(); this.detailView = null;
    this.setData({ selectedTab: id, detail: null, detailKind: '', detailLoading: false, video: null, videoPlaying: false, photos: [], mediaError: '', detailError: '' });
    if (id === 'products' && this.data.card) this.filterProducts();
    if (id === 'contact' && this.data.card) {
      this.hideUnlockedContact(); this.refreshContact();
      if (this.data.card.schemaVersion === 2) this.loadFavoriteCovers();
    }
    this.resetScroll();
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
    if (!this.live) return;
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
    if (!this.live) return;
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
    if (!this.live || !this.data.uiConfig.showcase.showCode) return;
    const value = this.data.detail?.sku;
    if (value) wx.setClipboardData({ data: value });
  },



  back() {
    if (this.data.detailKind === 'service') return this.closeServiceDetail();
    if (this.data.video) this.setData({ video: null, videoPlaying: false, mediaError: '' });
    else if (this.data.detailKind) {
      this.detailView = null;
      this.setData({ detail: null, detailKind: '', detailLoading: false, detailError: '', photos: [], mediaError: '' });
    }
    this.resetScroll();
  },

  closeServiceDetail() {
    if (this.data.detailKind !== 'service') return;
    this.detailView = null;
    this.setData({ detail: null, detailKind: '', detailLoading: false, detailError: '', photos: [], mediaError: '' });
  },

  currentAuth(epoch) { return this.live && this.authEpoch === epoch && this.data.merchantEntry; },
  async restoreLogin() {
    const epoch = this.authEpoch; this.setData({ authBusy: true });
    try {
      const session = await restoreMerchantSession(() => this.currentAuth(epoch));
      if (session && this.currentAuth(epoch)) await this.acceptSession(session, epoch);
    } catch (error) { if (this.currentAuth(epoch)) this.setData({ loginError: error.message }); }
    finally { if (this.currentAuth(epoch)) this.setData({ authBusy: false }); }
  },
  async login() {
    if (!this.live || !this.data.merchantEntry || this.data.authBusy) return;
    const epoch = this.authEpoch = Symbol(); this.setData({ authBusy: true, loginError: '', inviteError: '' });
    try {
      const session = await loginWithWeChat(() => this.currentAuth(epoch));
      if (this.currentAuth(epoch)) await this.acceptSession(session, epoch);
    } catch (error) { if (this.currentAuth(epoch)) this.setData({ loginError: error.message }); }
    finally { if (this.currentAuth(epoch)) this.setData({ authBusy: false }); }
  },
  async acceptSession(session, epoch = this.authEpoch) {
    if (!this.currentAuth(epoch)) return;
    const merchant = session.merchant;
    if (merchant?.enabled === false || merchant?.isExpired === true) return this.resetLogin('展厅已停用或到期，请联系管理员。');
    this.sessionToken = session.token;
    this.setData({ loggedIn: true, loginError: '', inviteError: '' });
    if (merchant) return this.enterWorkspace(merchant.id, merchant, epoch);
  },
  inputInvite(event) { this.setData({ inviteCode: event.detail.value, inviteError: '' }); },
  async bindInvite() {
    if (!this.live || !this.data.merchantEntry || !this.data.loggedIn || !this.sessionToken || this.data.authBusy || this.data.activeMerchantId) return;
    const code = this.data.inviteCode.trim();
    if (!code) { this.setData({ inviteError: '请输入开通码。' }); return; }
    const epoch = this.authEpoch, token = this.sessionToken;
    this.setData({ authBusy: true, inviteError: '' });
    try {
      const result = await redeemMerchantInvite(token, code);
      if (!this.currentAuth(epoch) || token !== this.sessionToken) return;
      if (typeof result?.merchantId !== 'string' || !/^[\w-]{1,128}$/.test(result.merchantId)) throw new Error('暂时无法开通，请重试。');
      // Re-read the verified session after binding; never trust an arbitrary merchant id.
      const verified = await restoreMerchantSession(() => this.currentAuth(epoch));
      if (!this.currentAuth(epoch) || token !== this.sessionToken) return;
      if (!verified?.merchant || verified.merchant.id !== result.merchantId) throw new Error('账号信息已更新，请重新登录。');
      await this.acceptSession(verified, epoch);
    } catch (error) {
      if (!this.currentAuth(epoch)) return;
      if ([401, 403, 409].includes(error.status)) this.resetLogin('登录已失效，请重新登录。');
      else this.setData({ inviteError: error.message || '暂时无法开通，请重试。' });
    } finally { if (this.currentAuth(epoch)) this.setData({ authBusy: false }); }
  },
  async enterWorkspace(merchantId, merchant, epoch = this.authEpoch) {
    if (!this.currentAuth(epoch)) return;
    this.stopInlineVideo(); this.publicationEpoch = Symbol(); this.detailView = null;
    this.media = new Map(); this.downloads = new Map();
    this.ownerContext = { merchantId, sessionToken: this.sessionToken, sceneType: merchant?.sceneType };
    this.cardToken = ''; this.visitorToken = '';
    this.setData({ mode: 'owner', activeMerchantId: merchantId, activeSessionToken: this.sessionToken, inviteCode: '', inviteError: '',
      card: null, companyView: null, homeView: null, homeMedia: {}, products: [], albumProducts: [], likes: {}, favoriteProducts: [],
      loading: false, error: '', detail: null, detailKind: '', photos: [], video: null });
    this.resetContactView(); return this.loadCard();
  },
  resetLogin(message = '') {
    if (!this.data.merchantEntry) return;
    this.authEpoch = Symbol(); this.publicationEpoch = Symbol(); this.ownerContext = null; this.sessionToken = ''; this.visitorToken = ''; this.detailView = null;
    clearMerchantSession(); this.stopInlineVideo();
    this.setData({ mode: 'demo', loggedIn: false, activeMerchantId: '', activeSessionToken: '', inviteCode: '', loginError: message, inviteError: '',
      authBusy: false, loading: false, detail: null, detailKind: '', video: null, photos: [], likes: {} });
    this.applyProjection(showroomDemo());
  },
  logout() { this.resetLogin(); },
  onCardsAccessError(event) {
    if (!this.live || !this.data.merchantEntry || !this.ownerContext) return;
    const merchantId = event.currentTarget?.dataset?.merchantId;
    if (merchantId && merchantId !== this.data.activeMerchantId) return;
    if ([401, 403].includes(event.detail?.status)) this.resetLogin('登录已失效，请重新登录。');
  },
  showOwnShowroom() { this.selectTab({ currentTarget: { dataset: { tab: 'company' } } }); },
  onShareAppMessage(event) {
    if (this.data.merchantEntry && this.data.selectedTab === 'cards' && this.data.activeMerchantId) {
      const message = this.selectComponent?.('#merchant-cards')?.buildShareMessage?.(event);
      if (message) return message;
    }
    return this.data.mode === 'guest' && this.data.card
      ? cardShareMessage({ card: this.cardToken, title: this.data.card.company?.name }) : cardShareMessage();
  },
  };
}
module.exports = { createShowcasePage };
