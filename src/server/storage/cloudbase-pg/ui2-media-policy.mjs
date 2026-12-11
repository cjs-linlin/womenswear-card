import { MerchantStoreError } from '../errors.mjs';
import { detectMedia } from '../../local-merchant-content.mjs';

export const UI2_IMAGE_BYTES = 300 * 1024;
export const UI2_VIDEO_BYTES = 16 * 1024 * 1024;
const fail = (code, status, message) => { throw new MerchantStoreError(code, status, message); };

function material(input, bufferKey, dataKey) {
  if (Buffer.isBuffer(input[bufferKey])) return input[bufferKey];
  const value = input[dataKey];
  if (typeof value !== 'string' || !value || value.length > Math.ceil(UI2_VIDEO_BYTES / 3) * 4
    || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) fail('invalid_input', 400, '文件数据格式不正确。');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) fail('invalid_input', 400, '文件数据格式不正确。');
  return bytes;
}

// Read actual encoded dimensions; picker-supplied width/height are untrusted.
export function ui2ImageDimensions(bytes, type = detectMedia(bytes)) {
  if (type === 'image/png' && bytes.length >= 33 && bytes.toString('ascii', 12, 16) === 'IHDR') return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (type === 'image/gif' && bytes.length >= 13) return [bytes.readUInt16LE(6), bytes.readUInt16LE(8)];
  if (type === 'image/webp' && bytes.length >= 30) {
    const format = bytes.toString('ascii', 12, 16);
    if (format === 'VP8X') return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
    if (format === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) return [bytes.readUInt16LE(26) & 16383, bytes.readUInt16LE(28) & 16383];
    if (format === 'VP8L' && bytes[20] === 0x2f) { const n = bytes.readUInt32LE(21); return [(n & 16383) + 1, ((n >>> 14) & 16383) + 1]; }
  }
  if (type === 'image/jpeg') {
    let at = 2;
    while (at + 4 <= bytes.length) {
      if (bytes[at++] !== 0xff) return null;
      while (bytes[at] === 0xff) at++;
      const marker = bytes[at++];
      if (marker === 0xda || marker === 0xd9) return null;
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (at + 2 > bytes.length) return null;
      const size = bytes.readUInt16BE(at);
      if (size < 2 || at + size > bytes.length) return null;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && size >= 8) return [bytes.readUInt16BE(at + 5), bytes.readUInt16BE(at + 3)];
      at += size;
    }
  }
  return null;
}

function validateImage(bytes, type) {
  if (bytes.length > UI2_IMAGE_BYTES) fail('media_too_large', 413, '图片不能超过 300 KiB。');
  const dimensions = ui2ImageDimensions(bytes, type);
  // Small originals remain small; 1200px is the maximum processed width.
  if (!dimensions || !dimensions.every(n => Number.isSafeInteger(n) && n > 0 && n <= 65535) || dimensions[0] > 1200) fail('unsupported_media', 415, '图片尺寸无效，请重新处理图片。');
}

export function validateUi2MediaUpload(input) {
  if (input?.schemaVersion !== undefined && ![1, 2].includes(input.schemaVersion)) fail('invalid_input', 400, '媒体版本无效。');
  if (input?.schemaVersion !== 2) return true;
  const bytes = material(input, 'bytes', 'data'), type = detectMedia(bytes);
  if (!type || input.kind && !type.startsWith(`${input.kind}/`) || input.contentType && input.contentType !== type) fail('unsupported_media', 415, '文件实际格式与声明不一致。');
  if (!bytes.length || bytes.length > UI2_VIDEO_BYTES) fail('media_too_large', 413, '视频不能超过 16 MiB。');
  if (type.startsWith('image/')) validateImage(bytes, type);
  if (input.posterBytes !== undefined || input.posterData !== undefined) {
    const poster = material(input, 'posterBytes', 'posterData'), posterType = detectMedia(poster);
    if (!['video/mp4', 'video/quicktime'].includes(type) || !posterType?.startsWith('image/')) fail('unsupported_media', 415, '视频封面格式无效。');
    validateImage(poster, posterType);
  }
  return true;
}
