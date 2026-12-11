// Independent Phase 3 checker. It only compiles local source/candidate files.
import { readdir, mkdir, readFile, writeFile, cp, access } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import vm from 'node:vm';
const root = fileURLToPath(new URL('../', import.meta.url));
const mini = join(root, 'src/miniprogram');
const output = join(root, 'tests/evidence/v2-phase3-nine-fixes/compile');
const build = join(root, '.tmp/v2-phase3-nine-fixes/build');
const candidate = join(root, '.tmp/v2-phase3/acceptance');
await mkdir(output, { recursive: true }); await mkdir(build, { recursive: true });
async function walk(directory) { return (await Promise.all((await readdir(directory, { withFileTypes: true })).map(entry => entry.isDirectory() ? walk(join(directory, entry.name)) : join(directory, entry.name)))).flat(); }
const files = await walk(mini), results = [], references = [];
const sourceDigests = Object.fromEntries(await Promise.all(files.filter(path => /\.(?:js|json|wxml|wxss)$/.test(path)).map(async path => [relative(mini,path).replaceAll('\\','/'),createHash('sha256').update(await readFile(path)).digest('hex')])));
const binaries = 'D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec';
for (const [extension, binary, flags, destination] of [['.wxml', 'wcc.exe', ['-d'], 'wxml.js'], ['.wxss', 'wcsc.exe', ['-pc', '20'], 'wxss.js']]) {
  const inputs = files.filter(path => path.endsWith(extension)).map(path => relative(mini, path).replaceAll('\\', '/')).sort();
  const result = spawnSync(join(binaries, binary), [...flags, '-o', join(build, destination), ...inputs], { cwd: mini, encoding: 'utf8', windowsHide: true });
  results.push({ binary, count: inputs.length, status: result.status, stderr: result.stderr, error: result.error?.message });
}
for (const file of files.filter(path => path.endsWith('.js'))) { const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', windowsHide: true }); results.push({ file: relative(mini, file).replaceAll('\\', '/'), status: result.status, stderr: result.stderr }); }
const jsonFiles = files.filter(path => path.endsWith('.json'));
for (const file of jsonFiles) {
  const parsed = JSON.parse(await readFile(file, 'utf8'));
  for (const [name, target] of Object.entries(parsed.usingComponents || {})) {
    if (target.startsWith('plugin://')) continue;
    const base = target.startsWith('/') ? join(mini, target.slice(1)) : resolve(dirname(file), target);
    for (const extension of ['.json', '.js', '.wxml', '.wxss']) { await access(base + extension); references.push({ from: relative(mini, file), name, target: relative(mini, base + extension) }); }
  }
}
const app = JSON.parse(await readFile(join(mini, 'app.json'), 'utf8'));
const assetReferences=[],missingAssets=[];
for(const file of files.filter(path=>/\.(?:wxml|wxss|js)$/.test(path))){
  const source=await readFile(file,'utf8');
  for(const match of source.matchAll(/["'(](\/assets\/[^"'(){}\s]+\.(?:svg|png|jpe?g|webp|gif|woff2?))(?:["')?#])/gi)){
    const target=match[1];const row={from:relative(mini,file).replaceAll('\\','/'),target};assetReferences.push(row);
    try{await access(join(mini,target.slice(1)));}catch{missingAssets.push(row);}
  }
}
for (const page of app.pages) for (const extension of ['.js', '.json', '.wxml', '.wxss']) { await access(join(mini, page + extension)); references.push({ from: 'app.json', target: page + extension }); }
for (const file of files.filter(path => /\.(wxml|wxss)$/.test(path))) {
  const source = await readFile(file, 'utf8');
  for (const match of source.matchAll(/(?:<(?:include|import)\b[^>]*\bsrc=["']([^"']+)["']|@import\s+["']([^"']+)["'])/g)) { const target = match[1] || match[2]; const absolute = target.startsWith('/') ? join(mini, target.slice(1)) : resolve(dirname(file), target); await access(absolute); references.push({ from: relative(mini, file), target: relative(mini, absolute) }); }
}
// Resolve converted WXML actions against the actual Page/Component definitions,
// including the common home editor factory and shared imported WXML templates.
const bindings = [], missingBindings = [], unreachableBindings = [];
async function templatesFor(file, seen = new Set()) {
  if(seen.has(file))return [];seen.add(file);
  const source=await readFile(file,'utf8');const nested=[];
  for(const match of source.matchAll(/<(?:include|import)\b[^>]*\bsrc=["']([^"']+)["']/g)) nested.push(...await templatesFor(resolve(dirname(file),match[1]),seen));
  return [{file,source},...nested];
}
for(const owner of [...app.pages,...files.filter(path=>/[\\/]components[\\/].+[\\/]index\.js$/.test(path)).map(path=>relative(mini,path).replaceAll('\\','/').replace(/\.js$/,''))]) {
  let definition;const oldPage=globalThis.Page,oldComponent=globalThis.Component;
  try {
    globalThis.Page=value=>{definition=value;};globalThis.Component=value=>{definition=value;};
    const require=createRequire(join(mini,owner+'.js'));const path=require.resolve(join(mini,owner+'.js'));delete require.cache[path];require(path);
  } finally { globalThis.Page=oldPage;globalThis.Component=oldComponent; }
  const methods=definition?.methods||definition||{};
  for(const {file,source} of await templatesFor(join(mini,owner+'.wxml'))) for(const match of source.matchAll(/\bdata-ui-handler=["']([A-Za-z][A-Za-z0-9]*)["']/g)) {
    const row={owner,template:relative(mini,file).replaceAll('\\','/'),handler:match[1]};bindings.push(row);
    if(typeof methods.onUiAction!=='function'||typeof methods[row.handler]!=='function'){
      // The shared v1 display template also contains an owner-only edit action.
      // Public card always supplies editable:false. Prove the active WCC branch
      // actually renders the company but cannot emit that owner action.
      if(row.owner==='pages/card/index'&&row.template==='pages/enterprise/company-view.wxml'&&row.handler==='editCompany'){
        const ownerSource=await readFile(join(mini,'pages/card/index.wxml'),'utf8');
        const callSites=[...ownerSource.matchAll(/<template\b[^>]*is="company-view"[^>]*>/g)].map(match=>match[0]);
        const guarded=/\bwx:if="\{\{editable\}\}"[^>]*data-ui-handler="editCompany"/.test(source);
        const sandbox={window:{__webview_engine_version__:0.02},console};vm.createContext(sandbox);vm.runInContext(await readFile(join(build,'wxml.js'),'utf8'),sandbox);
        const require=createRequire(join(mini,'app.js'));const {makeCompanyView}=require('./pages/enterprise/model');
        const uiConfig=require('./lib/ui-config').configFor(null);
        const tree=sandbox.$gwx('pages/card/index.wxml')({...definition.data,mode:'guest',card:{company:{name:'Read-only binding probe'},products:[]},selectedTab:'company',uiConfig,companyView:makeCompanyView({name:'Read-only binding probe'})},{},{});
        const flatten=node=>node&&typeof node==='object'?[node,...(node.children||[]).flatMap(flatten)]:[node];const nodes=flatten(tree);
        const proof={guarded,allCallSitesReadOnly:callSites.length>0&&callSites.every(site=>/editable:\s*false/.test(site)),companyRendered:nodes.some(node=>node==='Read-only binding probe'),ownerActionCount:nodes.filter(node=>node?.attr?.['data-ui-handler']==='editCompany').length};
        if(proof.guarded&&proof.allCallSitesReadOnly&&proof.companyRendered&&proof.ownerActionCount===0){unreachableBindings.push({...row,proof});continue;}
      }
      missingBindings.push(row);
    }
  }
}
await mkdir(join(candidate, 'miniprogram'), { recursive: true });
await cp(mini, join(candidate, 'miniprogram'), { recursive: true, filter: path => !/[\\/]project(?:\.private)?\.config\.json$/.test(path) });
const apiFile = join(candidate, 'miniprogram/lib/api.js');
const originalApi = await readFile(apiFile, 'utf8');
if (!originalApi.includes("const API_ORIGIN = 'https://card.zisen.work';")) throw Error('Unexpected formal API origin; refusing candidate rewrite');
await writeFile(apiFile, originalApi.replace("const API_ORIGIN = 'https://card.zisen.work';", "const API_ORIGIN = 'http://127.0.0.1:18983';"));
const config = JSON.parse(await readFile(join(root, 'project.config.json'), 'utf8'));
const appid = config.appid; config.miniprogramRoot = 'miniprogram/'; config.projectname = '名片工具-阶段3隔离验收'; config.setting = { ...config.setting, urlCheck: false };
await writeFile(join(candidate, 'project.config.json'), JSON.stringify(config, null, 2));
await writeFile(join(candidate, '启动隔离验收.ps1'), `\uFEFFSet-Location -LiteralPath '${root.replaceAll("'", "''")}'\nnode scripts/start-v2-phase3-acceptance.mjs\n`);
await writeFile(join(candidate, 'README.txt'), '阶段3独立候选；正式源码、AppID及生产配置未改。先运行本目录“启动隔离验收.ps1”，再在微信开发者工具导入本目录并点击微信登录，即进入合成账号，无需导数据或填写开通码。仅副本API指向127.0.0.1:18983；服务使用专用隔离SQLite、本地媒体和假微信/企微，无真实账号、群消息或生产访问。脚本不会自动打开或接管应用。真机无法访问电脑loopback。WCC网页映射证据在tests/evidence/v2-phase3-nine-fixes/visual，它们不是微信原生或真机截图。\n');
const report = { passed: results.every(result => result.status === 0)&&missingBindings.length===0&&missingAssets.length===0, method: 'official offline WCC/WCSC; Node syntax; JSON, page/component/import references, literal local assets and real owner action handlers; not native WeChat', createdAt: new Date().toISOString(), sourceRoot: mini, sourceDigests, build, candidate, appidPreserved: appid === config.appid, pageCount: app.pages.length, jsonCount: jsonFiles.length, references: references.length,assetReferences,missingAssets, bindings,missingBindings,unreachableBindings,results };
await writeFile(join(output, 'checks.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: report.passed, compilers: results.slice(0, 2), javascript: results.length - 2, json: report.jsonCount, pages: report.pageCount, references: report.references, literalAssets:assetReferences.length,missingAssets,actionBindings:bindings.length,missingBindings,candidate }, null, 2));
if (!report.passed) process.exitCode = 1;

