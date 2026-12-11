import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const root=new URL('./web/',import.meta.url);
const allowed=new Set(['styles.css','ui-dialog.js','media-upload.js','media-policy.js','image-crop.js','icon-catalog.js','assets/fonts/cormorant-garamond.ttf']);
const server=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    if(path==='/api/merchants/phase1/media/upload'&&req.method==='POST'){
      let length=0;const chunks=[];for await(const part of req){length+=part.length;if(length>22*1024*1024)throw Error('请求过大');chunks.push(part);}
      const form=await new Request('http://127.0.0.1/',{method:'POST',headers:{'Content-Type':req.headers['content-type']},body:Buffer.concat(chunks)}).formData();
      const file=form.get('file'),kind=form.get('kind');const limit=kind==='image'?300*1024:kind==='video'?16*1024*1024:0;
      if(!file?.size||file.size>limit)throw Error('文件不符合本机验收上限');
      res.writeHead(201,{'Content-Type':'application/json'});res.end(JSON.stringify({id:'fixture-media',bytes:file.size,kind}));return;
    }
    if(path==='/'||path==='/admin/'){
      res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end(await readFile(new URL('./web.html',import.meta.url)));return;
    }
    const file=path.replace(/^\/admin\//,'');
    if(!allowed.has(file)&&!/^assets\/lucide\/[a-z-]+\.svg$/.test(file)){res.writeHead(404).end();return;}
    const bytes=await readFile(new URL(file,root));
    res.writeHead(200,{'Content-Type':file.endsWith('.ttf')?'font/ttf':file.endsWith('.css')?'text/css':file.endsWith('.svg')?'image/svg+xml':'text/javascript','Access-Control-Allow-Origin':'*'});res.end(bytes);
  }catch(error){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:error.message}}));}
});
server.listen(18981,'127.0.0.1',()=>console.log('阶段1隔离验收：http://127.0.0.1:18981；仅模拟接收媒体，不保存业务或发送通知。Ctrl+C停止。'));
