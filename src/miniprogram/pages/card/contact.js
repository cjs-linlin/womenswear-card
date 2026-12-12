const { request } = require('../../lib/api');
const { downloadMedia } = require('../../lib/media');
const visitorKey = card => 'contact-visitor:' + card;
const tokenPattern = /^[A-Za-z0-9_-]{20,128}$/;
const contactData = {
  contact: null, contactRevision: '', contactLoading: false, contactError: '',
  contactQrSrc: '', contactQrError: '', contactCardView: { locked: true },
};
const contactMethods = {
  contactScope() {
    return { epoch: this.contactEpoch, card: this.cardToken, revision: this.data.card?.revision,
      publicationEpoch: this.publicationEpoch, owner: this.ownerContext, mode: this.data.mode };
  },
  currentContact(scope) {
    return this.live && this.contactEpoch === scope.epoch && this.cardToken === scope.card
      && this.data.card?.revision === scope.revision && this.publicationEpoch === scope.publicationEpoch
      && this.ownerContext === scope.owner && this.data.mode === scope.mode;
  },
  updateContactCardView() {
    const contact = this.data.contact || this.data.card?.contact || {};
    const company = this.data.card?.company || {};
    const view = { locked: contact.locked !== false, companyName: company.name || '', englishName: company.englishName || '' };
    this.setData({ contactCardView: view.locked ? { ...view, maskedPhone: contact.maskedPhone || '' }
      : { ...view, name: contact.name || '', phone: contact.phone || '', address: contact.address || '',
        wechatId: contact.wechatId || '', qrSrc: this.data.contactQrSrc || '' } });
  },
  restoreVisitor() {
    try {
      const saved = wx.getStorageSync?.(visitorKey(this.cardToken));
      this.visitorToken = typeof saved === 'string' && tokenPattern.test(saved) ? saved : '';
    } catch { this.visitorToken = ''; }
  },
  clearVisitor() {
    this.visitorToken = '';
    try { wx.removeStorageSync?.(visitorKey(this.cardToken)); } catch { /* Storage is optional. */ }
  },
  resetContactView() {
    this.contactEpoch = Symbol();
    this.contactRead = null;
    this.setData({ ...contactData });
  },
  hideUnlockedContact() {
    if (this.data.mode === 'guest') {
      this.setData({ contact: { locked: true, maskedPhone: this.data.card?.contact?.maskedPhone || '' }, contactRevision: '', contactQrSrc: '', contactQrError: '' });
      this.updateContactCardView();
    }
  },
  assertContactVersion(result) {
    if (this.data.mode === 'guest' && result.revision !== this.data.card?.revision) {
      throw Object.assign(new Error('名片已更新，请重新查看。'), { status: 409 });
    }
  },
  notifyPublicationChange() { wx.showToast?.({ title: '名片已更新', icon: 'none' }); },
  async reconcileContactPublication(scope) {
    this.hideUnlockedContact();
    const projection = await this.getProjection();
    if (!this.currentContact(scope)) return null;
    if (projection.revision !== this.data.card.revision) this.applyUpdatedPublication(projection, { refreshContact: false });
    else this.applyLiveConfig(projection);
    return this.contactScope();
  },
  async readContact(scope = this.contactScope()) {
    // Only authenticated owners may see the already-loaded private projection.
    if (this.data.mode !== 'guest') return { revision: scope.revision, contact: this.data.card?.contact || { locked: true } };
    const path = this.guestPath('/contact', scope.revision), token = this.visitorToken;
    try { return await request(path, { token }); }
    catch (error) {
      if (error.status !== 401 || !token || !this.currentContact(scope)) throw error;
      if (this.visitorToken === token) this.clearVisitor();
      return request(path);
    }
  },
  refreshContact(recovery = 1) {
    if (!this.live || !this.data.card) return;
    if (this.contactRead) return this.contactRead;
    let scope = this.contactScope();
    this.setData({ contactLoading: true, contactError: '' });
    const work = (async () => {
      try {
        let result;
        try {
          result = await this.readContact(scope);
          if (!this.currentContact(scope)) return;
          this.assertContactVersion(result);
        } catch (error) {
          if (!this.currentContact(scope)) return;
          if (error.status !== 409 || this.data.mode !== 'guest' || recovery <= 0) throw error;
          const refreshed = await this.reconcileContactPublication(scope);
          if (!refreshed) return;
          scope = refreshed;
          this.contactRead = work;
          this.setData({ contactLoading: true });
          result = await this.readContact(scope);
          if (!this.currentContact(scope)) return;
          this.assertContactVersion(result);
          this.notifyPublicationChange();
        }
        this.applyContactResult(result, recovery);
      } catch (error) {
        if (this.currentContact(scope)) {
          this.setData({ contact: { locked: true }, contactQrSrc: '', contactQrError: '', contactError: error.message || '联系方式暂时无法读取。' });
          this.updateContactCardView();
        }
      }
    })().finally(() => {
      if (this.contactRead === work) this.contactRead = null;
      if (this.currentContact(scope)) this.setData({ contactLoading: false });
    });
    this.contactRead = work;
    return work;
  },
  applyContactResult({ revision, contact }, recovery = 1) {
    this.assertContactVersion({ revision });
    contact = contact && typeof contact === 'object' ? contact : { locked: true };
    const sameQr = contact.locked === false && this.data.contactRevision === revision && this.data.contact?.qrMediaId === contact.qrMediaId;
    this.setData({ contact, contactRevision: revision, contactError: '', contactQrSrc: sameQr ? this.data.contactQrSrc : '', contactQrError: '' });
    this.updateContactCardView();
    if (contact.locked === false && contact.qrMediaId && !this.data.contactQrSrc) this.loadContactQr(recovery);
  },
  async revealContact() {
    const scope = this.contactScope();
    await this.refreshContact();
    if (this.currentContact(scope) && this.data.contactCardView.locked) wx.showToast?.({ title: '联系方式尚未公开', icon: 'none' });
  },
  async loadContactQr(recovery = 1) {
    // WXML event objects are not retry budgets.
    recovery = typeof recovery === 'number' ? recovery : 1;
    const { contact, contactRevision } = this.data;
    if (!this.live || contact?.locked !== false || !contact.qrMediaId) return;
    const scope = this.contactScope();
    this.setData({ contactQrError: '' });
    try {
      const src = this.data.mode === 'guest'
        ? await this.downloadGuestMedia(this.guestPath('/contact/qr', contactRevision), this.visitorToken)
        : this.data.mode === 'owner' && this.ownerContext
          ? await downloadMedia(this.ownerContext.merchantId, this.ownerContext.sessionToken, contact.qrMediaId) : '';
      if (src && this.currentContact(scope) && this.data.contactRevision === contactRevision
        && this.data.contact?.locked === false && this.data.contact.qrMediaId === contact.qrMediaId) {
        this.setData({ contactQrSrc: src }); this.updateContactCardView();
      }
    } catch (error) {
      if (!this.currentContact(scope)) return;
      if (this.data.mode === 'guest' && [401, 403, 409].includes(error.status)) {
        this.hideUnlockedContact();
        if (error.status === 401 && this.visitorToken) this.clearVisitor();
        if (error.status === 409 && recovery > 0) {
          try {
            const refreshed = await this.reconcileContactPublication(scope);
            if (refreshed) await this.refreshContact(0);
          } catch (failure) { if (this.currentContact(scope)) this.setData({ contactError: failure.message }); }
        } else this.setData({ contactError: '联系方式暂时不可查看，请重新读取。' });
      } else this.setData({ contactQrError: '二维码暂时无法读取，请重试。' });
    }
  },
  openContactQr() {
    if (this.live && this.data.contact?.locked === false && this.data.contactQrSrc) this.openImages(this.data.contactQrSrc, [this.data.contactQrSrc]);
  },
  copyContactPhone() {
    const contact = this.data.contact;
    if (this.live && contact?.locked === false && contact.phone) wx.setClipboardData({ data: contact.phone });
  },
  copyContactWechat() {
    const contact = this.data.contact;
    if (this.live && contact?.locked === false && contact.wechatId) wx.setClipboardData({ data: contact.wechatId });
  },
  callContactPhone() {
    const contact = this.data.contact;
    if (this.live && contact?.locked === false && contact.phone) wx.makePhoneCall({ phoneNumber: contact.phone.replace(/[^\d+]/g, '') });
  },
};
module.exports = { contactData, contactMethods };
