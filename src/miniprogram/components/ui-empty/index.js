const { uiActionMethods } = require('../../lib/ui-action');
Component({
  properties: {
    title: { type: String, value: '暂无内容' }, description: String,
    image: { type: String, value: '/assets/lucide/image.svg' }, actionText: String,
  },
  methods: {
    ...uiActionMethods, action() { this.triggerEvent('action'); } },
});
