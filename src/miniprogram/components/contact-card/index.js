const { uiActionMethods } = require('../../lib/ui-action');
function contactCardView(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) value = {};
  const locked = value.locked !== false;
  const view = { locked, companyName: value.companyName || '', englishName: value.englishName || '' };
  if (locked) return { ...view, maskedPhone: value.maskedPhone || '' };
  return { ...view, name: value.name || '', phone: value.phone || '', address: value.address || '',
    wechatId: value.wechatId || '', qrSrc: value.qrSrc || '' };
}
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { view: { type: Object, value: {}, observer(value) { this.setData({ cardView: contactCardView(value) }); } } },
  data: { cardView: contactCardView() },
  methods: {
    ...uiActionMethods,
    unlock() { if (this.data.cardView.locked) this.triggerEvent('unlock'); },
    copyPhone() { if (!this.data.cardView.locked && this.data.cardView.phone) this.triggerEvent('copyphone'); },
    callPhone() { if (!this.data.cardView.locked && this.data.cardView.phone) this.triggerEvent('callphone'); },
    copyWechat() { if (!this.data.cardView.locked && this.data.cardView.wechatId) this.triggerEvent('copywechat'); },
    previewQr() { if (!this.data.cardView.locked && this.data.cardView.qrSrc) this.triggerEvent('previewqr'); },
  },
});
module.exports = { contactCardView };
