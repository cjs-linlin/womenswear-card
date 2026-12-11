const { uiActionMethods } = require('../../lib/ui-action');
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { jobs: Array },
  methods: {
    ...uiActionMethods,
    retry(event) { this.triggerEvent('retry', { id: event.currentTarget.dataset.id }); },
    remove(event) { this.triggerEvent('remove', { id: event.currentTarget.dataset.id }); },
    cancel(event) { this.triggerEvent('cancel', { id: event.currentTarget.dataset.id }); },
  },
});
