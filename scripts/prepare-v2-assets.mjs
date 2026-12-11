import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
const business = ['pen-tool','scissors','factory','truck','badge-check','sliders-horizontal','boxes','shirt','ruler','package','gem','swatch-book','handshake','warehouse','shopping-bag','tags','palette','layers','pencil-ruler','sparkles'];
const operations = ['pencil','chevron-left','x','plus','search','check','trash-2','ellipsis','sliders-horizontal','grip-vertical','image','upload','crop','phone','copy','heart','archive','eye','send'];
async function get(url) { const response = await fetch(url, { signal: AbortSignal.timeout(30000) }); if (!response.ok) throw new Error(`${response.status}: ${url}`); return Buffer.from(await response.arrayBuffer()); }
async function put(path, bytes) { const file = new URL(path, root); await mkdir(new URL('./',file),{recursive:true}); await writeFile(file,bytes); return {path,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}; }
const files=[];
const font={name:'CormorantGaramond[wght].ttf',download_url:'https://raw.githubusercontent.com/google/fonts/main/ofl/cormorantgaramond/CormorantGaramond%5Bwght%5D.ttf'};
const fontBytes=await get(font.download_url);
if(fontBytes.readUInt32BE(0)!==0x00010000)throw new Error('Invalid TTF');
const fontPath='src/admin-web/assets/fonts/cormorant-garamond.ttf';
await put(fontPath,fontBytes);
const fontAbsolute=fileURLToPath(new URL(fontPath,root));
const subset=spawnSync('python',['-m','fontTools.subset',fontAbsolute,'--unicodes=U+0000-024F,U+2000-206F,U+20AC','--output-file='+fontAbsolute],{encoding:'utf8'});
if(subset.status!==0)throw new Error('FontTools subsetting failed: '+subset.stderr);
files.push(await put(fontPath,await readFile(fontAbsolute)));
files.push(await put('src/admin-web/assets/fonts/OFL.txt',await get('https://raw.githubusercontent.com/google/fonts/main/ofl/cormorantgaramond/OFL.txt')));
const tag='0.468.0';
const license=await get(`https://raw.githubusercontent.com/lucide-icons/lucide/${tag}/LICENSE`);
files.push(await put('src/miniprogram/assets/lucide/LICENSE.txt',license));
files.push(await put('src/admin-web/assets/lucide/LICENSE.txt',license));
for(const name of [...new Set([...business,...operations])]) {
  const source=(await get(`https://raw.githubusercontent.com/lucide-icons/lucide/${tag}/icons/${name}.svg`)).toString('utf8');
  if(!source.includes('<svg')||!source.includes('stroke-width="2"'))throw new Error('Unexpected official SVG: '+name);
  const svg=Buffer.from(source.replace('stroke-width="2"','stroke-width="1.5"').replace('stroke="currentColor"','stroke="#18181B"'));
  files.push(await put(`src/miniprogram/assets/lucide/${name}.svg`,svg));
  files.push(await put(`src/admin-web/assets/lucide/${name}.svg`,svg));
}
await put('src/admin-web/assets/manifest.json',Buffer.from(JSON.stringify({fontSource:font.download_url,fontLicense:'OFL-1.1',lucideTag:tag,lucideSource:'https://github.com/lucide-icons/lucide',iconStrokeWidth:1.5,businessIcons:business,files},null,2)+'\n'));
console.log(JSON.stringify({font:font.name,files:files.length,businessIcons:business.length}));
