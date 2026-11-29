const { navigationMetrics } = require('../../lib/navigation');
const { fitFrame, panFrame, zoomFrame, sourceRect } = require('../../lib/image-crop');
const point = touch => ({ x: touch.pageX, y: touch.pageY });
const distance = touches => Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);

Page({
  data: { statusBarHeight: 0, navigationHeight: 48, title: '裁剪展示图', src: '', frame: null, ready: false, saving: false, error: '' },
  onLoad() {
    this.live = true;
    this.channel = this.getOpenerEventChannel();
    this.setData(navigationMetrics());
    this.channel.once('cropSource', ({ src, ratio, title }) => {
      this.ratio = ratio;
      this.setData({ src, title });
      wx.getImageInfo({
        src,
        success: image => {
          if (!this.live) return;
          const windowInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
          const width = Math.max(200, windowInfo.windowWidth - 48);
          this.frame = fitFrame(image.width, image.height, width, width / ratio);
          this.setData({ frame: this.frame, ready: true });
        },
        fail: () => this.live && this.setData({ error: '图片无法读取，请重新选择。' }),
      });
    });
  },
  onUnload() { this.live = false; if (!this.finished) this.channel?.emit('imageCropped', null); },
  updateFrame(frame) { this.frame = frame; this.setData({ frame }); },
  touchStart(event) {
    if (!this.frame || this.data.saving || !event.touches.length) return;
    this.gesture = { frame: this.frame, start: point(event.touches[0]), touchCount: Math.min(event.touches.length, 2), distance: event.touches.length > 1 ? distance(event.touches) : 0 };
  },
  touchMove(event) {
    if (!this.gesture || this.data.saving || !event.touches.length) return;
    if (Math.min(event.touches.length, 2) !== this.gesture.touchCount) { this.touchStart(event); return; }
    const { frame, start } = this.gesture;
    if (event.touches.length > 1) {
      if (!this.gesture.distance) { this.touchStart(event); return; }
      this.updateFrame(zoomFrame(frame, frame.zoom * distance(event.touches) / this.gesture.distance));
    } else {
      const current = point(event.touches[0]);
      this.updateFrame(panFrame(frame, frame.x + current.x - start.x, frame.y + current.y - start.y));
    }
  },
  touchEnd(event) {
    this.gesture = null;
    if (event.touches.length) this.touchStart(event);
  },
  touchCancel() { this.gesture = null; },
  cancel() { if (!this.data.saving) wx.navigateBack(); },
  async confirm() {
    if (!this.frame || this.data.saving) return;
    this.setData({ saving: true, error: '' });
    try {
      const canvas = await new Promise(resolve => this.createSelectorQuery().select('#crop-canvas').fields({ node: true }).exec(result => resolve(result[0]?.node)));
      if (!canvas) throw new Error('无法完成裁剪，请重试。');
      canvas.width = 1376;
      canvas.height = Math.round(1376 / this.ratio);
      const image = canvas.createImage();
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = this.data.src; });
      const rect = sourceRect(this.frame);
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
      const result = await new Promise((resolve, reject) => wx.canvasToTempFilePath({ canvas, fileType: 'jpg', quality: .9, success: resolve, fail: reject }));
      if (!this.live) return;
      this.finished = true;
      this.channel.emit('imageCropped', { tempFilePath: result.tempFilePath });
      wx.navigateBack();
    } catch {
      if (this.live) this.setData({ error: '裁剪失败，请重试。' });
    } finally { if (this.live) this.setData({ saving: false }); }
  },
});
