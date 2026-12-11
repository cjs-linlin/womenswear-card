const {uiDialogData,uiDialogMethods,showModal,showActionSheet,disposeUiDialogs}=require('../../lib/ui-dialog');
const {businessIcons}=require('../../lib/icons');
const {requestImageCrop}=require('../../lib/image-crop');
const {createMediaQueue}=require('../../lib/media-upload');
Page({
  data:{...uiDialogData,icons:businessIcons,message:'仅测试本机公共组件，不连接真实账号。',jobs:[],ratio:'3:4'},
  ...uiDialogMethods,
  onLoad(){this.queue=createMediaQueue({merchantId:'phase1',token:'fixture-only',onChange:s=>this.setData({jobs:s.jobs}),onUploaded:a=>this.setData({message:'本机接收成功：'+a.bytes+' 字节'}),onError:e=>this.setData({message:e.message}),prepareFile:(file,kind,control)=>kind==='image'&&this.data.ratio?requestImageCrop(file,control,{ratio:this.data.ratio,title:'固定比例裁切'}):file});},
  onUnload(){this.queue.dispose();disposeUiDialogs(this);},
  modal(){showModal(this,{title:'归档这条内容？',content:'本示例不更改资料，仅验证确认与取消。',confirmText:'确认'}).then(r=>this.setData({message:r.confirm?'已确认（示例）':'已取消'}));},
  asyncModal(){showModal(this,{title:'异步确认',content:'确认后等待一秒；期间按钮与遮罩不可重复操作。',beforeConfirm:()=>new Promise(r=>setTimeout(r,1000))});},
  sheet(){showActionSheet(this,{title:'选择操作',itemList:['预览','编辑','取消示例']}).then(r=>this.setData({message:r.confirm?'已选第 '+(r.tapIndex+1)+' 项':'已取消'}));},
  portrait(){this.setData({ratio:'3:4'});this.queue.choose('image',1);},
  landscape(){this.setData({ratio:'16:9'});this.queue.choose('image',1);},
  video(){this.queue.choose('video',1);},
  qr(){this.setData({ratio:''});this.queue.choose('image',1);},
  retry(event){this.queue.retry(event.detail.id);},
  remove(event){this.queue.remove(event.detail.id);},
  cancel(event){this.queue.cancel(event.detail.id);},
});
