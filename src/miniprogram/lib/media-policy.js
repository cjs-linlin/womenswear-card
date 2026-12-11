(function (root, factory) {
  const policy = factory();
  if (typeof module === 'object' && module.exports) module.exports = policy;
  else root.CardMediaPolicy = policy;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const IMAGE_POLICY = Object.freeze({ maxBytes: 300 * 1024, maxWidth: 1200, minWidth: 1080, maxQuality: 80, minQuality: 75 });
  const VIDEO_MAX_BYTES = 16 * 1024 * 1024;
  // A default for the future server quota contract, not a client-side quota implementation.
  const DEFAULT_ACCOUNT_LIMIT_BYTES = 500 * 1024 * 1024;
  const CROP_RATIOS = Object.freeze({ portrait: 3 / 4, landscape: 16 / 9 });
  const DEFAULT_CROP_RATIO = CROP_RATIOS.portrait;

  function normalizeCropRatio(value = DEFAULT_CROP_RATIO) {
    const ratio = value === '3:4' ? CROP_RATIOS.portrait : value === '16:9' ? CROP_RATIOS.landscape : value;
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 0) throw new Error('图片裁剪比例无效。');
    return ratio;
  }

  function compressionAttempts(width, height) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) throw new Error('图片尺寸无法读取，请重新选择。');
    const dimensions = maxWidth => {
      const outputWidth = Math.min(Math.floor(width), maxWidth);
      return { width: outputWidth, height: Math.max(1, Math.min(Math.floor(height), Math.round(height * outputWidth / width))) };
    };
    const candidates = [
      { ...dimensions(IMAGE_POLICY.maxWidth), quality: IMAGE_POLICY.maxQuality },
      { ...dimensions(IMAGE_POLICY.maxWidth), quality: IMAGE_POLICY.minQuality },
      { ...dimensions(IMAGE_POLICY.minWidth), quality: IMAGE_POLICY.minQuality },
    ];
    return candidates.filter((candidate, index) => !candidates.slice(0, index).some(previous =>
      previous.width === candidate.width && previous.height === candidate.height && previous.quality === candidate.quality));
  }

  function cropOutputSize(width, height, value = DEFAULT_CROP_RATIO) {
    const ratio = normalizeCropRatio(value);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) throw new Error('图片裁剪尺寸无效。');
    const units = ratio === CROP_RATIOS.portrait ? [3, 4] : ratio === CROP_RATIOS.landscape ? [16, 9] : null;
    if (units) {
      const factor = Math.floor(Math.min(IMAGE_POLICY.maxWidth / units[0], width / units[0], height / units[1]) + 1e-8);
      if (!factor) throw new Error('裁剪区域过小，请重新选择。');
      return { width: factor * units[0], height: factor * units[1] };
    }
    const outputWidth = Math.max(1, Math.floor(Math.min(IMAGE_POLICY.maxWidth, width, height * ratio)));
    return { width: outputWidth, height: Math.max(1, Math.min(Math.floor(height), Math.round(outputWidth / ratio))) };
  }

  function assertFileSize(kind, actualBytes) {
    const limit = kind === 'image' ? IMAGE_POLICY.maxBytes : kind === 'video' ? VIDEO_MAX_BYTES : 0;
    if (!limit) throw new Error('请选择图片或视频。');
    if (!Number.isSafeInteger(actualBytes) || actualBytes <= 0) throw new Error('文件大小无法读取，请重新选择。');
    if (actualBytes > limit) throw new Error(kind === 'image' ? '图片压缩后仍超过 300 KB，请更换图片。' : '视频超过 16 MiB，请压缩后重试。');
    return actualBytes;
  }

  return Object.freeze({ IMAGE_POLICY, VIDEO_MAX_BYTES, DEFAULT_ACCOUNT_LIMIT_BYTES, CROP_RATIOS, DEFAULT_CROP_RATIO,
    normalizeCropRatio, compressionAttempts, cropOutputSize, assertFileSize });
});
