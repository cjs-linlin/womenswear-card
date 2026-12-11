const { uiActionMethods } = require('../../lib/ui-action');
const { developmentApi, request } = require('../../lib/api');
const { uiDialogData, uiDialogMethods, showModal } = require('../../lib/ui-dialog');

const stageLabels = {
  unbound: '未绑定', pending: '待测试', ready: '待开启', active: '已开启',
  failed: '测试失败', unknown: '待核对', unavailable: '不可用',
};

function notificationStage(config) {
  if (config.mode !== 'wecom') return 'unbound';
  if (config.status === 'unavailable') return 'unavailable';
  if (config.enabled) return 'active';
  if (config.lastTestResult === 'succeeded') return 'ready';
  if (config.lastTestResult === 'unknown') return 'unknown';
  return config.status === 'failed' ? 'failed' : 'pending';
}

function testSummary(config) {
  if (config.mode !== 'wecom' || config.status === 'unavailable') return '';
  if (config.lastTestResult === 'unknown') return config.enabled ? '测试待核对，通知仍开启。' : '请先核对群内消息。';
  if (config.lastTestResult === 'failed') return config.enabled ? '测试失败，通知仍开启。' : '发送失败，请重试。';
  return '';
}

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { merchantId: String, sessionToken: String },

  data: {
    ...uiDialogData,
    config: null, stage: 'unbound', statusLabel: '', testSummary: '', canBind: false, hasDeliveryStats: false,
    bindingOpen: false, bindingHelpOpen: false, groupName: '', webhookUrl: '', hasAddress: false,
    exampleOpen: false, busy: '', error: '', feedback: '',
  },

  lifetimes: {
    attached() { this.live = true; this.load(); },
    detached() { this.disposeUiDialogs(); this.live = false; },
  },
  observers: {
    'merchantId, sessionToken'() {
      if (!this.live) return;
      this.setData({config:null,canBind:false,bindingOpen:false,bindingHelpOpen:false,groupName:'',webhookUrl:'',hasAddress:false,busy:'',error:'',feedback:''});
      return this.load();
    },
  },

  methods: {
    ...uiActionMethods,
    ...uiDialogMethods,
    endpoint(suffix, options) {
      const id = encodeURIComponent(this.data.merchantId);
      return request(`/api/merchants/${id}/company/notifications${suffix}`, {
        ...options, token: this.data.sessionToken,
      });
    },

    async perform(action, suffix = '', options = {}) {
      if (this.data.busy) return;
      const scope = { merchantId: this.data.merchantId, sessionToken: this.data.sessionToken };
      const current = () => this.live && this.data.merchantId === scope.merchantId && this.data.sessionToken === scope.sessionToken;
      this.setData({ busy: action, error: '', feedback: '' });
      try {
        const config = await this.endpoint(suffix, options);
        if (!current()) return;
        const origin = developmentApi() || '';
        const canBind = Boolean(config.canBindWeCom && /^(https:\/\/|http:\/\/127\.0\.0\.1:\d+$)/.test(origin));
        const stage = notificationStage(config);
        let feedback = '';
        if (action === 'test' && config.lastTestResult === 'succeeded') feedback = '测试已发送。';
        if (action === 'pause') feedback = '已暂停。';
        this.setData({
          config, stage, statusLabel: stageLabels[stage], canBind, testSummary: testSummary(config),
          hasDeliveryStats: Boolean(config.mode === 'wecom' && config.delivery && Object.values(config.delivery).some(count => count > 0)),
          bindingOpen: false, bindingHelpOpen: false, groupName: '', webhookUrl: '', hasAddress: false,
          feedback,
        });
      } catch (error) {
        if (!current()) return;
        if (error.status === 401 || error.status === 403) {
          this.triggerEvent('accesserror', { status: error.status, message: error.message });
        } else {
          this.setData({ error: error.message });
        }
      } finally {
        if (current()) this.setData({ busy: '' });
      }
    },

    load() {
      if (this.data.bindingOpen) return;
      return this.perform('load');
    },

    openBinding() {
      if (!this.data.canBind || this.data.busy) return;
      this.setData({ bindingOpen: true, bindingHelpOpen: false, error: '', feedback: '' });
    },

    closeBinding() {
      if (this.data.busy) return;
      this.setData({ bindingOpen: false, bindingHelpOpen: false, groupName: '', webhookUrl: '', hasAddress: false, error: '' });
    },

    toggleBindingHelp() { this.setData({ bindingHelpOpen: !this.data.bindingHelpOpen }); },

    editGroup(event) { this.setData({ groupName: event.detail.value, error: '' }); },

    editAddress(event) {
      const webhookUrl = event.detail.value;
      this.setData({ webhookUrl, hasAddress: Boolean(webhookUrl.trim()), error: '' });
    },

    saveBinding() {
      const { config, webhookUrl, groupName, hasAddress, canBind, bindingOpen } = this.data;
      if (!canBind || !bindingOpen || !hasAddress) return;
      return this.perform('bind', '', {
        method: 'PUT',
        data: { mode: 'wecom', revision: config.revision, groupName: groupName.trim(), webhookUrl: webhookUrl.trim(), enabled: false },
      });
    },

    testDelivery() {
      const { config, canBind, bindingOpen } = this.data;
      if (!canBind || config?.mode !== 'wecom' || config.status === 'unavailable' || bindingOpen) return;
      return this.perform('test', '/test', { method: 'POST', data: { revision: config.revision } });
    },

    toggleDelivery() {
      const { config, canBind, bindingOpen } = this.data;
      if (!canBind || config?.mode !== 'wecom' || config.status === 'unavailable' || bindingOpen
        || (!config.enabled && config.lastTestResult !== 'succeeded')) return;
      return this.perform(config.enabled ? 'pause' : 'enable', '', {
        method: 'PUT',
        data: { mode: 'wecom', revision: config.revision, groupName: config.groupName, enabled: !config.enabled },
      });
    },

    toggleExample() { this.setData({ exampleOpen: !this.data.exampleOpen }); },

    done() {
      if (this.data.busy) return;
      if (!this.data.groupName.trim() && !this.data.hasAddress) {
        this.triggerEvent('done');
        return;
      }
      showModal(this, {
        title: '放弃修改？', content: '未保存的填写将丢失。',
        confirmText: '放弃修改', cancelText: '继续编辑',
        success: ({ confirm }) => { if (confirm && this.live) this.triggerEvent('done'); },
      });
    },
  },
});
