const { uiActionMethods } = require('../../lib/ui-action');
const { downloadMedia } = require('../../lib/media');
const { pendingCardShare, cardShareMessage } = require('../../lib/card-share');
const { merchantCards, confirmModal, openCardPreview } = require('../../pages/templates/model');
const { uiDialogData, uiDialogMethods, showActionSheet } = require('../../lib/ui-dialog');

function summaryText(item) {
  const names = (item.publicGroups || []).filter(group => group.productIds?.length).map(group => group.name).filter(Boolean);
  return '含 ' + (Number(item.productCount) || 0) + ' 款' + (names.length ? ' · ' + names.join(' / ') : '');
}

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { merchantId: String, sessionToken: String },
  data: { ...uiDialogData, items: [], loading: true, loadError: '', formError: '', feedback: '', syncing: '', syncKind: '', publishing: '', syncMenu: null },

  lifetimes: {
    attached() {
      this.active = true;
      this.generation = 0;
      this.load();
    },
    detached() { this.disposeUiDialogs(); this.active = false; },
  },

  observers: {
    'merchantId, sessionToken'() {
      if (!this.active) return;
      this.actorEpoch = Symbol();
      this.cancelUiDialogs();
      this.setData({ items: [], syncing: '', syncKind: '', publishing: '', syncMenu: null, feedback: '', formError: '' });
      this.load();
    },
  },

  methods: {
    ...uiActionMethods,
    ...uiDialogMethods,
    ownerScope() { return { merchantId: this.data.merchantId, token: this.data.sessionToken, epoch: this.actorEpoch }; },
    currentOwner(scope) { return this.active && this.data.merchantId === scope.merchantId && this.data.sessionToken === scope.token && this.actorEpoch === scope.epoch; },
    api(path, options) { return merchantCards(this.data.merchantId, this.data.sessionToken, path, options); },

    accessError(error) {
      if (error.status !== 401 && error.status !== 403) return false;
      this.triggerEvent('accesserror', { status: error.status, message: error.message });
      return true;
    },

    async load() {
      const generation = ++this.generation;
      const scope = this.ownerScope();
      this.setData({ loading: true, loadError: '' });
      try {
        const { items } = await this.api('/templates');
        if (!this.currentOwner(scope) || generation !== this.generation) return;
        this.setData({ items: items.map(item => ({ ...item, summary: summaryText(item) })) });
        const { merchantId, sessionToken } = this.data;
        for (let offset = 0; offset < items.length; offset += 4) {
          await Promise.all(items.slice(offset, offset + 4).map(async (item, index) => {
            if (!this.currentOwner(scope) || generation !== this.generation) return;
            // The list summary is deliberately small. Detail supplies the actual
            // nonempty published group names, rather than inferring live groups.
            try { if (typeof item.productCount === 'number') {
              const detail = await this.api('/templates/' + encodeURIComponent(item.id));
              if (this.currentOwner(scope) && generation === this.generation && detail?.id === item.id) this.setData({ ['items[' + (offset + index) + '].summary']: summaryText(detail) });
            }
            } catch (error) { if (this.currentOwner(scope) && generation === this.generation) this.accessError(error); }
            if (!item.coverMediaId || !this.currentOwner(scope) || generation !== this.generation) return;
            try {
              const cover = await downloadMedia(merchantId, sessionToken, item.coverMediaId);
              if (this.currentOwner(scope) && generation === this.generation) this.setData({ ['items[' + (offset + index) + '].cover']: cover });
            } catch (error) { if (this.currentOwner(scope) && generation === this.generation) this.accessError(error); }
          }));
        }
      } catch (error) {
        if (this.currentOwner(scope) && generation === this.generation && !this.accessError(error)) this.setData({ loadError: error.message });
      } finally {
        if (this.currentOwner(scope) && generation === this.generation) this.setData({ loading: false });
      }
    },

    editor(event) { this.openEditor(event.currentTarget.dataset.id || ''); },

    openEditor(id) {
      if (this.navigating || this.data.syncing || this.data.publishing) return;
      const { merchantId, sessionToken } = this.data;
      const scope = this.ownerScope();
      this.navigating = true;
      this.setData({ formError: '', feedback: '' });
      wx.navigateTo({
        url: '/pages/templates/editor',
        events: {
          templateSaved: () => { if (this.currentOwner(scope)) this.onTemplateSaved(); },
          templateAccessError: error => { if (this.currentOwner(scope)) this.accessError(error); },
        },
        success: ({ eventChannel }) => eventChannel.emit('templateEditor', { merchantId, sessionToken, templateId: id }),
        fail: () => { if (this.currentOwner(scope)) this.setData({ formError: '无法打开模板编辑，请重试。' }); },
        complete: () => { this.navigating = false; },
      });
    },

    onTemplateSaved() {
      if (!this.active) return;
      this.setData({ feedback: '', formError: '' });
      this.load();
    },

    preview(event) {
      if (this.data.syncing || this.data.publishing) return;
      const templateId = event.currentTarget.dataset.id;
      const { merchantId, sessionToken } = this.data;
      const scope = this.ownerScope();
      this.setData({ formError: '' });
      openCardPreview(this, { merchantId, sessionToken, templateId }, {
        cardTemplateSaved: () => { if (this.currentOwner(scope)) this.onTemplateSaved(); },
        cardPublished: () => {
          if (this.currentOwner(scope)) this.load();
        },
        cardAccessError: error => { if (this.currentOwner(scope)) this.accessError(error); },
      });
    },

    openSyncMenu(event) {
      if (!this.active || this.data.syncMenu || this.data.syncing || this.data.publishing) return;
      const item = this.data.items.find(item => item.id === event.currentTarget.dataset.id);
      if (!item) return;
      this.setData({ syncMenu: { id: item.id, name: item.name } });
      showActionSheet(this, {
        title: '更新同步',
        itemList: [
          { label: '更新已发名片', description: '已转发给客户的旧链接将同步显示最新内容' },
          { label: '仅更新当前模板', description: '仅刷新待发模板范围，不影响已发出的旧名片' },
        ],
        success: ({ tapIndex }) => this.chooseSyncAction({ currentTarget: { dataset: { kind: tapIndex === 0 ? 'sent' : 'current' } } }),
        fail: () => this.closeSyncMenu(),
      });
    },

    closeSyncMenu() {
      if (this.data.uiDialog?.kind === 'sheet') this.onUiDialogAction({ detail: { id: this.data.uiDialog.id, action: 'cancel' } });
      this.setData({ syncMenu: null });
    },

    chooseSyncAction(event) {
      const { syncMenu, syncing, publishing } = this.data;
      const { kind } = event.currentTarget.dataset;
      if (!this.active || !syncMenu || syncing || publishing || !['sent', 'current'].includes(kind)) return;
      this.closeSyncMenu();
      if (!this.data.items.some(item => item.id === syncMenu.id)) {
        this.setData({ formError: '模板已更新，请重新选择。' });
        return;
      }
      const target = { currentTarget: { dataset: { id: syncMenu.id } } };
      return kind === 'sent' ? this.sync(target) : this.refreshCurrent(target);
    },

    buildShareMessage(event) {
      const id = event.target?.dataset?.id;
      if (!id || !this.data.items.some(item => item.id === id) || this.data.publishing || this.data.syncing) {
        return cardShareMessage(null);
      }
      this.setData({ publishing: id, feedback: '', formError: '' });
      const scope = this.ownerScope();
      const result = this.api('/templates/' + encodeURIComponent(id) + '/publish', { method: 'POST' });
      result.then(() => { if (this.currentOwner(scope)) this.load(); }, () => {}).finally(() => {
        if (this.currentOwner(scope)) this.setData({ publishing: '' });
      });
      return pendingCardShare(result, error => {
        if (this.currentOwner(scope) && !this.accessError(error)) this.setData({ formError: error.message });
      });
    },

    async refreshCurrent(event) {
      if (this.data.syncing || this.data.publishing) return;
      const id = event.currentTarget.dataset.id;
      if (!this.data.items.some(item => item.id === id)) return;
      const scope = this.ownerScope();
      this.setData({ syncing: id, syncKind: 'current', feedback: '', formError: '' });
      try {
        await this.api('/templates/' + encodeURIComponent(id) + '/refresh', { method: 'POST' });
        if (this.currentOwner(scope)) {
          await this.load();
          wx.showToast?.({ title: '当前名片已更新', icon: 'success' });
        }
      } catch (error) {
        if (this.currentOwner(scope) && !this.accessError(error)) this.setData({ formError: error.message });
      } finally {
        if (this.currentOwner(scope)) this.setData({ syncing: '', syncKind: '' });
      }
    },

    async sync(event) {
      if (this.data.syncing || this.data.publishing) return;
      const id = event.currentTarget.dataset.id;
      if (!this.data.items.some(item => item.id === id)) return;
      const scope = this.ownerScope();
      this.setData({ syncing: id, syncKind: 'sent', feedback: '', formError: '' });
      try {
        const confirmed = await confirmModal(this, {
          title: '同步到已发名片',
          content: '该模板仍有效的旧链接会显示最新已保存的模板及当前资料。',
          confirmText: '同步',
        });
        if (!confirmed || !this.currentOwner(scope)) return;
        const result = await this.api('/templates/' + encodeURIComponent(id) + '/sync', { method: 'POST' });
        if (this.currentOwner(scope)) {
          const feedback = result.updated
            ? '已同步 ' + result.updated + ' 张名片，访客使用原链接即可查看。'
            : '暂无需要同步的已发名片。';
          this.setData({ feedback });
          this.load();
        }
      } catch (error) {
        if (this.currentOwner(scope) && !this.accessError(error)) this.setData({ formError: error.message });
      } finally {
        if (this.currentOwner(scope)) this.setData({ syncing: '', syncKind: '' });
      }
    },
  },
});
