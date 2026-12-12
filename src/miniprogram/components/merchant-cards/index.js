const { uiActionMethods } = require('../../lib/ui-action');
const { request } = require('../../lib/api');
const { downloadMedia } = require('../../lib/media');
const { pendingCardShare, cardShareMessage } = require('../../lib/card-share');
const { createSharePoster, posterCall } = require('../../lib/share-poster');

function summaryText(item) {
  return '含 ' + (Number(item.productCount) || 0) + ' 款';
}

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { merchantId: String, sessionToken: String },
  data: { items: [], loading: true, loadError: '', formError: '', feedback: '', publishing: '', posterBusy: '', posterAction: '' },

  lifetimes: {
    attached() {
      this.active = true;
      this.generation = 0;
      this.actorEpoch = Symbol();
      this.load();
    },
    detached() {
      this.active = false;
      this.actorEpoch = Symbol();
      this.posterCache = null;
    },
  },

  observers: {
    'merchantId, sessionToken'() {
      if (!this.active) return;
      this.actorEpoch = Symbol();
      this.posterCache = null;
      this.setData({ items: [], publishing: '', posterBusy: '', posterAction: '', feedback: '', formError: '', loadError: '' });
      this.load();
    },
  },

  methods: {
    ...uiActionMethods,
    ownerScope() { return { merchantId: this.data.merchantId, token: this.data.sessionToken, epoch: this.actorEpoch }; },
    currentOwner(scope) { return this.active && this.data.merchantId === scope.merchantId && this.data.sessionToken === scope.token && this.actorEpoch === scope.epoch; },
    ownerRequest(scope, path, options = {}) {
      return request('/api/merchants/' + encodeURIComponent(scope.merchantId) + path, { ...options, token: scope.token });
    },

    accessError(error) {
      if (error.status !== 401 && error.status !== 403) return false;
      this.triggerEvent('accesserror', { status: error.status, message: error.message });
      return true;
    },

    async load() {
      const generation = ++this.generation;
      const scope = this.ownerScope();
      const current = () => this.currentOwner(scope) && generation === this.generation;
      this.setData({ loading: true, loadError: '' });
      if (!scope.merchantId || !scope.token) {
        this.setData({ items: [], loading: false });
        return;
      }
      try {
        const result = await this.ownerRequest(scope, '/cards/templates');
        if (!current()) return;
        const items = (Array.isArray(result?.items) ? result.items : []).map(item => ({ ...item, summary: summaryText(item), cover: '' }));
        this.setData({ items });
        for (let offset = 0; offset < items.length; offset += 4) {
          await Promise.all(items.slice(offset, offset + 4).map(async (item, index) => {
            if (!item.coverMediaId || !current()) return;
            try {
              const cover = await downloadMedia(scope.merchantId, scope.token, item.coverMediaId);
              if (current()) this.setData({ ['items[' + (offset + index) + '].cover']: cover });
            } catch (error) {
              if (current()) this.accessError(error);
            }
          }));
          if (!current()) return;
        }
      } catch (error) {
        if (current() && !this.accessError(error)) this.setData({ loadError: error.message || '名片暂时无法读取，请稍后重新进入。' });
      } finally {
        if (current()) this.setData({ loading: false });
      }
    },

    viewShowroom() {
      if (this.active && !this.data.publishing && !this.data.posterBusy) this.triggerEvent('viewshowroom');
    },

    buildShareMessage(event) {
      const id = event?.target?.dataset?.id || event?.currentTarget?.dataset?.id;
      const scope = this.ownerScope();
      if (!this.active || !scope.merchantId || !scope.token || !id || !this.data.items.some(item => item.id === id) || this.data.publishing || this.data.posterBusy) {
        return cardShareMessage(null);
      }
      this.setData({ publishing: id, feedback: '', formError: '' });
      const result = this.ownerRequest(scope, '/cards/templates/' + encodeURIComponent(id) + '/publish', { method: 'POST' })
        .then(card => {
          if (!this.currentOwner(scope)) throw new Error('登录状态已变更，请重新选择名片。');
          return card;
        }).finally(() => {
          if (this.currentOwner(scope)) this.setData({ publishing: '' });
        });
      return pendingCardShare(result, error => {
        if (this.currentOwner(scope) && !this.accessError(error)) this.setData({ formError: error.message || '转发暂时不可用，请稍后重试。' });
      });
    },

    previewPoster(event) { return this.openPoster(event, 'preview'); },
    savePoster(event) { return this.openPoster(event, 'save'); },

    async openPoster(event, action) {
      const id = event?.currentTarget?.dataset?.id;
      const item = this.data.items.find(row => row.id === id);
      const scope = this.ownerScope();
      if (!this.active || !scope.merchantId || !scope.token || !item || this.data.publishing || this.data.posterBusy) return;
      const current = () => this.currentOwner(scope);
      this.setData({ posterBusy: id, posterAction: action, formError: '', feedback: '' });
      try {
        let path = this.posterCache?.id === id ? this.posterCache.path : '';
        if (!path) {
          const record = await this.ownerRequest(scope, '/company/home');
          if (!current()) return;
          const hero = record?.home?.modules?.hero || {};
          let cover = item.cover;
          if (!cover && item.coverMediaId) cover = await downloadMedia(scope.merchantId, scope.token, item.coverMediaId);
          if (!current()) return;
          path = await createSharePoster(this, {
            cover, brand: item.companyName || hero.name, title: item.name,
            description: hero.slogan || hero.description || item.summary,
          }, current);
          if (!current()) return;
          this.posterCache = { id, path };
        }
        if (!current()) return;
        if (action === 'save') {
          await posterCall((success, fail) => wx.saveImageToPhotosAlbum({ filePath: path, success, fail }), '海报保存失败，请稍后重试。', current);
          if (current()) this.setData({ feedback: '海报已保存到相册。' });
        } else {
          await posterCall((success, fail) => wx.previewImage({ current: path, urls: [path], success, fail }), '海报预览失败，请稍后重试。', current);
        }
      } catch (error) {
        if (current() && error.code !== 'poster_scope_ended' && !this.accessError(error)) {
          this.posterCache = null;
          const denied = /auth deny|auth denied|authorize|permission|deny|denied/i.test(error.errMsg || '');
          const cancelled = /cancel/i.test(error.errMsg || '');
          const message = denied && action === 'save' ? '未获得相册权限，请在微信设置中允许保存到相册后重试。'
            : cancelled ? '已取消海报操作。' : error.message || '海报暂时不可用，请稍后重试。';
          this.setData({ formError: message });
        }
      } finally {
        if (current()) this.setData({ posterBusy: '', posterAction: '' });
      }
    },
  },
});
