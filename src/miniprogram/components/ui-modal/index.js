const { uiActionMethods } = require('../../lib/ui-action');
Component({
  properties: { dialog: { type: Object, value: null } },
  methods: {
    ...uiActionMethods,
    keepOpen() {},
    action(event) {
      const dialog = this.data.dialog;
      if (!dialog || dialog.busy) return;
      this.triggerEvent('action', { id: dialog.id, action: event.currentTarget.dataset.action });
    },
    input(event) { this.triggerEvent('action', { id: this.data.dialog.id, action: 'input', value: event.detail.value }); },
    sheetAction(event) { this.triggerEvent('action', event.detail); },
  },
});
