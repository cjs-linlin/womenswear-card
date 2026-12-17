import { MerchantStoreError } from './local-merchant-store.mjs';

const MAX_BODY = 19 * 1024 * 1024 + 64 * 1024;

export async function readMultipartMedia(request) {
  const contentType = request.headers['content-type'] || '';
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) {
    request.resume();
    throw new MerchantStoreError('multipart_required', 415, '请使用文件上传接口。');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) {
      request.resume();
      throw new MerchantStoreError('media_too_large', 413, '文件超过上传大小限制。');
    }
    chunks.push(chunk);
  }
  let form;
  try {
    const body = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, size);
    chunks.length = 0;
    form = await new Request('http://localhost/media', {
      method: 'POST', headers: { 'Content-Type': contentType }, body,
    }).formData();
  } catch {
    throw new MerchantStoreError('invalid_upload', 400, '文件上传内容不完整，请重新上传。');
  }
  const file = form.get('file');
  const kind = form.get('kind');
  if (!['image', 'video'].includes(kind) || !file || typeof file.arrayBuffer !== 'function'
    || form.getAll('file').length !== 1 || form.getAll('kind').length !== 1
    || form.getAll('poster').length > 1
    || form.getAll('sourceMediaId').length > 1
    || [...form.keys()].some(key => !['file', 'kind', 'poster', 'sourceMediaId'].includes(key))) {
    throw new MerchantStoreError('invalid_upload', 400, '请选择一张图片或一个视频。');
  }
  const maximum = (kind === 'image' ? 5 : 18) * 1024 * 1024;
  if (!file.size || file.size > maximum) {
    throw new MerchantStoreError('media_too_large', 413, '图片限 5 MB，视频限 18 MB。');
  }
  // Detect the actual format in the store; native pickers may use a generic MIME type.
  const poster = form.get('poster');
  const encodedPoster = typeof poster === 'string';
  if (poster && (kind !== 'video' || (encodedPoster
    ? poster.length > 2 * 1024 * 1024 || poster.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(poster)
    : typeof poster.arrayBuffer !== 'function' || !poster.size || poster.size > 5 * 1024 * 1024))) {
    throw new MerchantStoreError('invalid_upload', 400, '视频封面无效，请重新选择。');
  }
  const posterBytes = poster ? Buffer.from(encodedPoster ? poster : await poster.arrayBuffer(), encodedPoster ? 'base64' : undefined) : undefined;
  if (encodedPoster && posterBytes.toString('base64') !== poster) throw new MerchantStoreError('invalid_upload', 400, '视频封面无效。');
  const sourceMediaId = form.get('sourceMediaId');
  if (sourceMediaId !== null && (typeof sourceMediaId !== 'string' || sourceMediaId.length > 128)) {
    throw new MerchantStoreError('invalid_upload', 400, '原始图片无效。');
  }
  // A generic picker MIME remains compatible; an explicit declaration must be
  // compared with the actual bytes by the existing image/video validator.
  const declaredType = typeof file.type === 'string' ? file.type.toLowerCase().trim() : '';
  return { kind, bytes: Buffer.from(await file.arrayBuffer()),
    ...(declaredType && declaredType !== 'application/octet-stream' ? { contentType: declaredType } : {}), ...(posterBytes ? { posterBytes } : {}),
    ...(sourceMediaId !== null ? { sourceMediaId } : {}) };
}
