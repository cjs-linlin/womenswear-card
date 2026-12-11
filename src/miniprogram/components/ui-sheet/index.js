const { uiActionMethods } = require('../../lib/ui-action');
Component({
  options: { multipleSlots: true },
  properties: { dialog: { type: Object, value: null } },
  methods: {
    ...uiActionMethods,
    keepOpen() {},
    action(event) {
      const dialog = this.data.dialog;
      if (!dialog || dialog.busy) return;
      const { action, index } = event.currentTarget.dataset;
      this.triggerEvent('action', { id: dialog.id, action, ...(action === 'select' ? { tapIndex: Number(index) } : {}) });
    },
  },
});
