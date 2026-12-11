const { uiActionMethods } = require('../../lib/ui-action');
const { navigationMetrics } = require('../../lib/navigation');
const { fitFrame, panFrame, zoomFrame, sourceRect } = require('../../lib/image-crop');
const { IMAGE_POLICY, normalizeCropRatio, cropOutputSize } = require('../../lib/media-policy');
const { actualFileSize, imageInfo, platformCall, removeTempFile } = require('../../lib/image-compress');
const { createMediaControl } = require('../../lib/media-upload');
const point = touch => ({ x: touch.pageX, y: touch.pageY });
const distance = touches => Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);

Page({
  ...uiActionMethods,
  data: { statusBarHeight: 0, navigationHeight: 48, title: '裁剪展示图', src: '', frame: null, ready: false, saving: false, error: '' },
  onLoad() {
    this.live = true;
    this.control = createMediaControl();
    this.channel = this.getOpenerEventChannel();
    this.setData(navigationMetrics());
    this.channel.once('cropSource', ({ src, ratio, title }) => {
      try { this.ratio = normalizeCropRatio(ratio); }
      catch { this.setData({ error: '图片裁剪比例无效。' }); return; }
      this.setData({ src, title });
      imageInfo(src, this.control).then(image => {
          if (!this.live) return;
          const windowInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
          if (!(image.width > 0 && image.height > 0)) { this.setData({ error: '图片无法读取，请重新选择。' }); return; }
          const availableHeight = Math.max(120, (windowInfo.windowHeight || 812) - this.data.statusBarHeight - this.data.navigationHeight - 160);
          const width = Math.min(Math.max(120, windowInfo.windowWidth - 48), availableHeight * this.ratio);
          this.frame = fitFrame(image.width, image.height, width, width / this.ratio);
          this.setData({ frame: this.frame, ready: true });
        }).catch(() => this.live && this.setData({ error: '图片无法读取，请重新选择。' }));
    });
  },
  onUnload() { this.live = false; this.control?.cancel(); if (!this.finished) this.channel?.emit('imageCropped', null); },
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
      const canvas = await platformCall(success => this.createSelectorQuery().select('#crop-canvas').fields({ node: true }).exec(result => success(result[0]?.node)), this.control, '裁剪画布读取失败');
      if (!canvas) throw new Error('无法完成裁剪，请重试。');
      const rect = sourceRect(this.frame);
      // Export only real selected pixels; a small or zoomed crop is never enlarged.
      const output = cropOutputSize(rect.width, rect.height, this.ratio);
      canvas.width = output.width;
      canvas.height = output.height;
      const image = canvas.createImage();
      await platformCall((success, fail) => { image.onload = success; image.onerror = fail; image.src = this.data.src; }, this.control, '裁剪图片读取失败');
      if (!this.live) return;
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
      const result = await platformCall((success, fail) => wx.canvasToTempFilePath({ canvas, fileType: 'jpg', quality: IMAGE_POLICY.maxQuality / 100, success, fail }),
        this.control, '图片裁剪失败', late => removeTempFile(late?.tempFilePath));
      let size;
      try { size = await actualFileSize(result.tempFilePath, this.control); }
      catch (error) { removeTempFile(result.tempFilePath); throw error; }
      if (!this.live) { removeTempFile(result.tempFilePath); return; }
      this.finished = true;
      this.channel.emit('imageCropped', { tempFilePath: result.tempFilePath, size });
      wx.navigateBack();
    } catch {
      if (this.live) this.setData({ error: '裁剪失败，请重试。' });
    } finally { if (this.live) this.setData({ saving: false }); }
  },
});
