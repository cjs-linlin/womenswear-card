const { uiActionMethods } = require('../../lib/ui-action');
const { businessIcons } = require('../../lib/icons');
Component({
  properties: { open: { type: Boolean, value: false }, selectedKey: String },
  data: { draftKey: '', icons: businessIcons },
  observers: { 'open,selectedKey'(open, selectedKey) { if (open) this.setData({ draftKey: selectedKey || '', icons: businessIcons }); } },
  methods: {
    ...uiActionMethods,
    keepOpen() {},
    select(event) { const key = event.currentTarget.dataset.key; if (businessIcons.some(icon => icon.key === key)) this.setData({ draftKey: key }); },
    close() { wx.hideKeyboard?.(); this.triggerEvent('close'); },
    confirm() { if (businessIcons.some(icon => icon.key === this.data.draftKey)) { wx.hideKeyboard?.(); this.triggerEvent('confirm', { key: this.data.draftKey }); } },
  },
});
