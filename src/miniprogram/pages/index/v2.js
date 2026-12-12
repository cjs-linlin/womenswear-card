const { readConfig, getHome } = require('../../lib/ui2-api');
const { configForV2, navigationTabsV2, brandHeaderText } = require('../../lib/ui-config');
module.exports = {
  async loadUiConfig() {
    if (!this.data.workspace) return;
    const epoch = this.workspaceEpoch; const merchantId = this.merchantId; const sessionToken = this.sessionToken;
    try {
      const [record, homeRecord] = await Promise.all([readConfig({ merchantId, sessionToken }), getHome({ merchantId, sessionToken })]);
      if (!this.currentWorkspace(epoch, merchantId, sessionToken)) return;
      this.ownerUiConfig = record.config || record.uiConfig || record;
      const uiConfig = configForV2({ uiConfig: this.ownerUiConfig }, this.sceneType);
      this.setData({ uiConfig, brandHeaderText: brandHeaderText(uiConfig, homeRecord.home), tabs: navigationTabsV2(uiConfig, true) });
    } catch (error) {
      if (this.currentWorkspace(epoch, merchantId, sessionToken)) this.handleAccessError(error);
    }
  },
  onHomeContentChange() { return this.loadUiConfig(); },
  onHomePreview(event) {
    const { draft, homeRecord, uiConfig } = event.detail || {};
    if (!draft || !homeRecord || !this.data.workspace || this.homePreviewNavigating) return;
    const context = { merchantId: this.merchantId, sessionToken: this.sessionToken, source: 'home', draft, homeRecord, uiConfig: uiConfig || this.data.uiConfig };
    this.homePreviewNavigating = true;
    wx.navigateTo({ url: '/pages/card/index?mode=preview',
      success: ({ eventChannel }) => eventChannel.emit('cardPreview', context),
      fail: () => { if (this.data.workspace) wx.showToast?.({ title: '预览暂时无法打开', icon: 'none' }); },
      complete: () => { this.homePreviewNavigating = false; } });
  },
};
