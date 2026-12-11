import { openDialog, closeDialog } from './ui-dialog.js';
import { compressImage } from './media-upload.js';
import './media-policy.js';

export function fixedCrop(width,height,ratio='3:4',offsetX=0,offsetY=0,zoom=1) {
  const value=globalThis.CardMediaPolicy.normalizeCropRatio(ratio);
  const w=Math.min(width,height*value)/Math.max(1,zoom),h=w/value;
  return {x:Math.min(width-w,Math.max(0,(width-w)/2+offsetX)),y:Math.min(height-h,Math.max(0,(height-h)/2+offsetY)),width:w,height:h};
}
export async function openImageCrop(file,{ratio='3:4',signal}={}) {
  const image=await createImageBitmap(file);
  if(signal?.aborted){image.close();throw new DOMException('已取消','AbortError');}
  const dialog=document.createElement('dialog');dialog.className='crop-dialog';
  dialog.setAttribute('aria-label','裁切图片');
  dialog.innerHTML='<div class="crop-head"><h2>裁切图片</h2><span class="crop-ratio"></span></div><canvas class="crop-canvas" aria-label="拖动图片调整裁切位置"></canvas><label class="crop-zoom">缩放 <input type="range" min="1" max="3" step="0.01" value="1"></label><p class="status-message" role="alert"></p><div class="dialog-actions"><button type="button" class="button crop-cancel">取消</button><button type="button" class="button primary crop-confirm">完成裁切</button></div>';
  dialog.querySelector('.crop-ratio').textContent=ratio==='16:9'?'16:9':'3:4';
  const canvas=dialog.querySelector('canvas'),range=dialog.querySelector('input');
  canvas.width=600;canvas.height=Math.round(600/globalThis.CardMediaPolicy.normalizeCropRatio(ratio));
  let offsetX=0,offsetY=0,zoom=1,start,settled=false;
  let rect=fixedCrop(image.width,image.height,ratio);
  const draw=()=>{rect=fixedCrop(image.width,image.height,ratio,offsetX,offsetY,zoom);canvas.getContext('2d').drawImage(image,rect.x,rect.y,rect.width,rect.height,0,0,canvas.width,canvas.height);};
  draw();
  range.addEventListener('input',()=>{zoom=Number(range.value);draw();});
  canvas.addEventListener('pointerdown',event=>{start={x:event.clientX,y:event.clientY,ox:offsetX,oy:offsetY};canvas.setPointerCapture(event.pointerId);});
  canvas.addEventListener('pointermove',event=>{if(!start)return;const scale=rect.width/canvas.getBoundingClientRect().width;offsetX=start.ox-(event.clientX-start.x)*scale;offsetY=start.oy-(event.clientY-start.y)*scale;draw();});
  canvas.addEventListener('pointerup',()=>{start=null;});canvas.addEventListener('pointercancel',()=>{start=null;});
  document.body.append(dialog);openDialog(dialog);
  return new Promise((resolve,reject)=>{
    const finish=(error,result)=>{if(settled)return;settled=true;signal?.removeEventListener('abort',abort);closeDialog(dialog);image.close();dialog.remove();if(error)reject(error);else resolve(result);};
    const abort=()=>finish(new DOMException('已取消','AbortError'));
    signal?.addEventListener('abort',abort,{once:true});
    dialog.addEventListener('close',()=>finish(null,null));
    dialog.querySelector('.crop-cancel').onclick=()=>finish(null,null);
    dialog.querySelector('.crop-confirm').onclick=async()=>{
      dialog.setAttribute('aria-busy','true');dialog.querySelectorAll('button,input').forEach(el=>el.disabled=true);
      try{const result=await compressImage(file,{signal,crop:rect});finish(null,result);}
      catch(error){if(!settled)dialog.querySelector('[role="alert"]').textContent=error.message;}
      finally{if(!settled){dialog.setAttribute('aria-busy','false');dialog.querySelectorAll('button,input').forEach(el=>el.disabled=false);}}
    };
  });
}
