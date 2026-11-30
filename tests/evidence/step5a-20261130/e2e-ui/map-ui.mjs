// Visualizes actual E2E Page/Component state with current WCC nodes/WXSS in a NEW headless browser.
// Mapping is static; handler/HTTP interactions are proven separately in e2e.mjs. Not native WeChat.
import { readFile,writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join,dirname,resolve,sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { mountComponent } from '../../../miniprogram/scene-harness.mjs';
import { launchHeadlessBrowser } from '../../plain-card-20261128/visual-headless-helper.mjs';
const project=fileURLToPath(new URL('../../../../',import.meta.url));
const mini=join(project,'src/miniprogram'),output=fileURLToPath(new URL('./',import.meta.url));
const states=JSON.parse(await readFile(join(output,'runtime-states.json'),'utf8'));
const context={window:{__webview_engine_version__:0.02},console};vm.createContext(context);const compiled=await readFile(join(output,'build/wxml.js'),'utf8');vm.runInContext(compiled,context);
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const rpx=(text,width)=>text.replace(/(-?[\d.]+)rpx/g,(_,value)=>Number(value)*width/750+'px');
const components=Object.fromEntries(['merchant-catalog','merchant-contact','merchant-cards','merchant-notification','media-uploads'].map(key=>['wx-'+key,{key,path:`components/${key}/index.wxml`,instance:mountComponent(`components/${key}/index.js`)}]));
async function stylesheet(filename,seen=new Set()){const absolute=resolve(filename);if(seen.has(absolute))return '';seen.add(absolute);let css=await readFile(absolute,'utf8');for(const m of [...css.matchAll(/@import\s+['"]([^'"]+)['"];?/g)])css=css.replace(m[0],await stylesheet(join(dirname(absolute),m[1]),seen));return css;}
const styles={};for(const pagePath of new Set(Object.values(states).map(s=>s.pagePath))){styles[pagePath]=(await Promise.all(['app.wxss',pagePath+'.wxss',...Object.values(components).map(c=>c.path.replace('.wxml','.wxss'))].map(f=>stylesheet(join(mini,f))))).join('\n').replace(/(^|[\s,}])page(?=[\s,{:.>\[])/g,'$1.mini-page').replace(/(^|[\s,}])text(?=[\s,{:.>\[])/g,'$1span').replace(/(^|[\s,}])image(?=[\s,{:.>\[])/g,'$1img');}
function html(node,state,width){
 if(node==null)return '';if(typeof node!=='object')return escape(node);
 if(node.tag==='virtual')return (node.children||[]).map(n=>html(n,state,width)).join('');
 const component=components[node.tag];if(component){const data={...structuredClone(component.instance.data),...(state.components[component.key]||{})};return context.$gwx(component.path)(data,{},{}).children.map(n=>html(n,state,width)).join('');}
 const name=node.tag?.replace(/^wx-/,'')||'view',tag=name==='page'?'div':name==='image'?'img':name==='text'?'span':name;
 const attrs={...node.attr};if(name==='page')attrs.class='mini-page';let attributes='',inline=[];
 if(name==='scroll-view')inline.push(attrs['scroll-x']||attrs.scrollX?'overflow-x:auto;overflow-y:hidden':'overflow-y:auto;overflow-x:hidden');
 for(let[key,value]of Object.entries(attrs)){if(/^(bind|catch|session|merchant|uiConfig)/i.test(key)||value==null||value===false)continue;
  if(key==='ariaRole')key='role';else key=key.replace(/[A-Z]/g,l=>'-'+l.toLowerCase());
  if(key==='style'){inline.push(rpx(String(value),width));continue;}if(key==='mode'){if(value==='aspectFit')inline.push('object-fit:contain');continue;}
  if(name==='textarea'&&key==='value')continue;if(value===true&&['disabled','checked','hidden'].includes(key))attributes+=' '+key;else if(typeof value!=='object')attributes+=` ${key}="${escape(value)}"`;
 }
 if(inline.length)attributes+=` style="${escape(inline.join(';'))}"`;let children=(node.children||[]).map(n=>html(n,state,width)).join('');if(name==='textarea')children=escape(attrs.value||'');return ['img','input'].includes(tag)?`<${tag}${attributes}>`:`<${tag}${attributes}>${children}</${tag}>`;
}
const server=createServer(async(request,response)=>{try{const url=new URL(request.url,'http://127.0.0.1');if(url.pathname==='/favicon.ico'){response.writeHead(204);return response.end();}
 if(url.pathname.startsWith('/scene/')){const name=url.pathname.slice(7),width=Number(url.searchParams.get('width')||390),state=states[name];if(!state)throw new Error('Unknown scene');const tree=context.$gwx(state.pagePath+'.wxml')(state.root,{},{});response.setHeader('Content-Type','text/html;charset=utf-8');return response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>网页映射 · 非微信原生</title><style>html,body{margin:0;height:100%}view,scroll-view,root-portal{display:block}img{display:inline-block;object-fit:cover}button,input,textarea{font:inherit}button{border:0;background:transparent;padding:0}input,textarea{padding:0;border:0;background:transparent}swiper{display:block;overflow:hidden}swiper-item{display:block;width:100%;height:100%}swiper-item:not(:first-child){display:none}${rpx(styles[state.pagePath],width)}</style><body class="mini-page">${html(tree,state,width)}<div style="position:fixed;right:4px;top:4px;font:10px sans-serif;color:#777;pointer-events:none;z-index:9999;background:white">网页映射 · 非微信原生</div></body></html>`);}
 const filename=resolve(mini,'.'+url.pathname);if(!filename.startsWith(resolve(mini)+sep))throw new Error('Outside assets');response.setHeader('Content-Type',filename.endsWith('.png')?'image/png':'application/octet-stream');response.end(await readFile(filename));
}catch(error){response.writeHead(500);response.end(error.message);}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser,tab;const results=[];
try{browser=await launchHeadlessBrowser();tab=await browser.newPage();await tab.call('Network.setBlockedURLs',{urls:['https://*','http://127.0.0.1:8787/*','http://localhost:8787/*']});
 for(const name of Object.keys(states))for(const width of [390,430]){await tab.setViewport(width,844);await tab.navigate(`http://127.0.0.1:${server.address().port}/scene/${name}?width=${width}`);await tab.evaluate('Promise.all([...document.images].map(i=>i.decode().catch(()=>{})))');const metrics=await tab.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,buttons:[...document.querySelectorAll('button')].map(e=>{const b=e.getBoundingClientRect();return {text:e.textContent.trim(),width:b.width,height:b.height};}),overflow:[...document.querySelectorAll('body *')].filter(e=>{const s=getComputedStyle(e),b=e.getBoundingClientRect();return s.position!=='fixed'&&b.width&&b.left<-.5||s.position!=='fixed'&&b.width&&b.right>innerWidth+.5;}).slice(0,12).map(e=>({tag:e.tagName,className:e.className,text:e.textContent.slice(0,80)}))}));const file=`mini-${name}-${width}-web-map.png`;await tab.screenshot(join(output,file));results.push({name,file,kind:'E2E actual runtime state + WCC/WXSS webpage mapping, NOT native WeChat',...metrics});console.log(file);}
}finally{await browser?.close();await new Promise(r=>server.close(r));await writeFile(join(output,'ui-map-results.json'),JSON.stringify({compiledSha256:createHash('sha256').update(compiled).digest('hex'),method:'Current WCC nodes/WXSS + actual captured E2E state; static browser mapping; no IDE or native runtime',results,exceptions:tab?.exceptions},null,2));}
