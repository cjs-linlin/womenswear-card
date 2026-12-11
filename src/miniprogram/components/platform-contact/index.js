const { uiActionMethods } = require('../../lib/ui-action');
const { request, developmentApi } = require('../../lib/api');

function qrAddress(path) {
  const origin = developmentApi();
  return origin && typeof path === 'string' && /^\/api\/public\/platform-contact\/qr\/[\w-]+$/.test(path) ? origin + path : '';
}

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {},
  data: { loading: true, error: '', actionError: '', qrError: false, contact: { wechatId: '', phone: '', qrUrl: '', note: '' }, hasContact: false },
  lifetimes: {
    attached() { this.live = true; this.generation = 0; this.load(); },
    detached() { this.live = false; this.generation++; },
  },
  methods: {
    ...uiActionMethods,
    async load() {
      const generation = this.generation = (this.generation || 0) + 1;
      this.setData({ loading: true, error: '', actionError: '', qrError: false });
      try {
        const result = await request('/api/public/platform-contact');
        if (!this.live || generation !== this.generation) return;
        const contact = {
          wechatId: typeof result.wechatId === 'string' ? result.wechatId : '',
          phone: typeof result.phone === 'string' ? result.phone : '',
          qrUrl: qrAddress(result.qrUrl), note: typeof result.note === 'string' ? result.note : '',
        };
        this.setData({ contact, hasContact: Boolean(contact.wechatId || contact.phone || contact.qrUrl) });
      } catch {
        if (this.live && generation === this.generation) this.setData({ error: '暂时无法读取联系方式，请稍后重试。' });
      } finally { if (this.live && generation === this.generation) this.setData({ loading: false }); }
    },
    close() { this.live = false; this.generation++; this.triggerEvent('close'); },
    keepOpen() {},
    qrFailed() { if (this.live) this.setData({ qrError: true }); },
    copy(event) {
      const key = event.currentTarget.dataset.kind;
      const data = ['wechatId', 'phone'].includes(key) ? this.data.contact[key] : '';
      if (!this.live || !data) return;
      this.setData({ actionError: '' });
      wx.setClipboardData({ data, fail: () => { if (this.live) this.setData({ actionError: '复制失败，请重试。' }); } });
    },
    call() {
      if (!this.live || !this.data.contact.phone) return;
      this.setData({ actionError: '' });
      wx.makePhoneCall({ phoneNumber: this.data.contact.phone.replace(/[ ()-]/g, ''), fail: error => {
        if (this.live && !/cancel/i.test(error.errMsg || '')) this.setData({ actionError: '暂时无法拨打，请复制号码联系。' });
      } });
    },
  },
});
