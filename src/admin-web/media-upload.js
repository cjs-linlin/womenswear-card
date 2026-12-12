import './media-policy.js';
const policy = globalThis.CardMediaPolicy;

function cancelled(signal) { if (signal?.aborted) throw new DOMException('已取消', 'AbortError'); }
async function imageSource(file) {
  if (!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type) || !file.size || file.size > 64*1024*1024) throw new Error('请选择有效的图片文件。');
  const image = await createImageBitmap(file);
  if (!image.width || !image.height || image.width*image.height > 48_000_000) { image.close(); throw new Error('图片尺寸过大，请选择较小图片。'); }
  return image;
}
export async function compressImage(file, { signal, crop } = {}) {
  cancelled(signal);
  const image = await imageSource(file);
  try {
    cancelled(signal);
    const r = crop ?? {x:0,y:0,width:image.width,height:image.height};
    if (![r.x,r.y,r.width,r.height].every(Number.isFinite) || r.x<0 || r.y<0 || r.width<=0 || r.height<=0 || r.x+r.width>image.width+.01 || r.y+r.height>image.height+.01) throw new Error('裁切范围无效。');
    for (const attempt of policy.compressionAttempts(r.width,r.height)) {
      cancelled(signal);
      const canvas = document.createElement('canvas'); canvas.width=attempt.width; canvas.height=attempt.height;
      const context = canvas.getContext('2d');
      if(!context) throw new Error('当前浏览器无法处理图片。');
      context.fillStyle='#FFFFFF'; context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(image,r.x,r.y,r.width,r.height,0,0,canvas.width,canvas.height);
      const blob = await new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('压缩失败，请更换图片。')),'image/jpeg',attempt.quality/100));
      cancelled(signal);
      if(blob.size && blob.size<=policy.IMAGE_POLICY.maxBytes) return new File([blob],file.name.replace(/\.[^.]+$/,'')+'.jpg',{type:'image/jpeg',lastModified:file.lastModified});
    }
    throw new Error('图片压缩后仍超过 300 KB，请更换图片。');
  } finally { image.close(); }
}
export function prepareVideo(file, { signal } = {}) {
  cancelled(signal); policy.assertFileSize('video',file.size);
  if(!['video/mp4','video/quicktime'].includes(file.type)) throw new Error('请选择 MP4 或 MOV 视频。');
  return file;
}
export async function makeUploadForm(file, { kind='image', signal, crop } = {}) {
  const prepared=kind==='image'?await compressImage(file,{signal,crop}):prepareVideo(file,{signal});
  const body=new FormData(); body.append('kind',kind); body.append('file',prepared); return body;
}
