import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const context={window:{__webview_engine_version__:0.02},console};vm.createContext(context);vm.runInContext(await readFile('D:/AI-Workspace/.archive/plain-card-20261128/build/visual-wxml.js','utf8'),context);
const root={workspace:true,selectedTab:'contact',company:{name:'示例账号',englishName:'EXAMPLE'},tabs:[]};
const tree=context.$gwx('pages/index/index.wxml')(root,{},{});
function scan(node){if(node?.tag==='wx-merchant-contact')console.log(JSON.stringify(node,null,2));for(const child of node?.children||[])scan(child);}scan(tree);
