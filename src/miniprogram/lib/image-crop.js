const { DEFAULT_CROP_RATIO, normalizeCropRatio } = require('./media-policy');
const { actualFileSize } = require('./image-compress');
const INTRO_MEDIA_RATIO = DEFAULT_CROP_RATIO;
const LEGACY_INTRO_MEDIA_RATIO = 3 / 2;

function clamp(value, minimum, maximum) { return Math.max(minimum, Math.min(maximum, value)); }

function fitFrame(imageWidth, imageHeight, width, height) {
  const scale = Math.max(width / imageWidth, height / imageHeight);
  const baseWidth = imageWidth * scale;
  const baseHeight = imageHeight * scale;
  return { width, height, imageWidth, imageHeight, baseWidth, baseHeight, zoom: 1,
    displayWidth: baseWidth, displayHeight: baseHeight, x: (width - baseWidth) / 2, y: (height - baseHeight) / 2 };
}

function panFrame(frame, x, y) {
  return { ...frame, x: clamp(x, frame.width - frame.displayWidth, 0), y: clamp(y, frame.height - frame.displayHeight, 0) };
}

function zoomFrame(frame, zoom, anchor = { x: frame.width / 2, y: frame.height / 2 }) {
  zoom = clamp(zoom, 1, 3);
  const ratio = zoom / frame.zoom;
  return panFrame({ ...frame, zoom, displayWidth: frame.baseWidth * zoom, displayHeight: frame.baseHeight * zoom },
    anchor.x - (anchor.x - frame.x) * ratio, anchor.y - (anchor.y - frame.y) * ratio);
}

function sourceRect(frame) {
  const scale = frame.displayWidth / frame.imageWidth;
  return { x: -frame.x / scale, y: -frame.y / scale, width: frame.width / scale, height: frame.height / scale };
}

function requestImageCrop(file, control, { ratio = DEFAULT_CROP_RATIO, title = '调整展示区域' } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let stop = () => {};
    const fail = error => { if (settled) return; settled = true; stop(); reject(error); };
    const finish = async result => {
      if (settled) return;
      if (!result) { settled = true; stop(); resolve(null); return; }
      try {
        const size = await actualFileSize(result.tempFilePath, control);
        if (settled) return;
        settled = true;
        stop();
        resolve({ ...file, tempFilePath: result.tempFilePath, size });
      } catch (error) { if (error.cancelled) finish(null); else fail(error); }
    };
    try { ratio = normalizeCropRatio(ratio); } catch (error) { fail(error); return; }
    stop = control?.listen(() => {
      finish(null);
      const pages = getCurrentPages();
      if (pages[pages.length - 1]?.route === 'pages/media/crop') wx.navigateBack();
    }) || stop;
    if (control?.cancelled) { finish(null); return; }
    wx.navigateTo({
      url: '/pages/media/crop',
      events: { imageCropped: finish },
      success: ({ eventChannel }) => eventChannel.emit('cropSource', { src: file.tempFilePath, ratio, title }),
      fail: () => fail(new Error('无法打开裁剪，请重试。')),
    });
  });
}

module.exports = { INTRO_MEDIA_RATIO, LEGACY_INTRO_MEDIA_RATIO, fitFrame, panFrame, zoomFrame, sourceRect, requestImageCrop };
