import { createContentRules } from '../domain/content.mjs';
import { MerchantStoreError } from '../errors.mjs';
export const HOME_MODULE_IDS = Object.freeze(['hero','business','categories','featured','factory','cooperation']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export function createUi2ContentRules({ StoreError = MerchantStoreError, makeId, allowHeroHidden = false } = {}) {
  const rules = createContentRules({ StoreError, makeId });
  const { invalid, text, ids, id, flag } = rules;
  function shape(value, required, optional = []) {
    if (!object(value) || required.some(key => !Object.hasOwn(value,key)) || Object.keys(value).some(key => ![...required,...optional].includes(key))) invalid('内容字段不正确。');
    return value;
  }
  function version(value) { if (!Number.isSafeInteger(value) || value < 0) invalid('资料版本不正确。'); return value; }
  function order(value) { if (!Array.isArray(value) || value.length !== 6 || new Set(value).size !== 6 || value.some(key => !HOME_MODULE_IDS.includes(key))) invalid('首页排序必须包含全部六个模块。'); return [...value]; }
  function module(key, value) {
    if (!HOME_MODULE_IDS.includes(key)) invalid('首页模块不存在。');
    shape(value,['enabled'],key==='hero'?['name','englishName','slogan','description','mediaIds']:key==='factory'?['title','description','mediaIds']:['items']);
    const enabled = flag(value.enabled,'模块启用',false);
    if(key==='hero') { if (!enabled && !allowHeroHidden) invalid('品牌门面必须显示。'); return {enabled,name:text(value.name,100,'名称',true),englishName:text(value.englishName,100,'英文名称'),slogan:text(value.slogan,20,'定位'),description:text(value.description,1000,'简介'),mediaIds:ids(value.mediaIds,3,'品牌图片')}; }
    if(key==='factory') return {enabled,title:text(value.title,100,'标题'),description:text(value.description,60,'简述'),mediaIds:ids(value.mediaIds,3,'工厂媒体')};
    if(!Array.isArray(value.items) || value.items.length>(key==='business'?6:30)) invalid('模块条目数量不正确。');
    const items=value.items.map(item=>{shape(item,['id','title'],key==='business'?['icon']:key==='cooperation'?['description']:['description','mediaIds']); const base={id:id(item.id,'条目'),title:text(item.title,100,'条目名称',true)};return key==='business'?{...base,icon:text(item.icon,80,'图标')}:key==='cooperation'?{...base,description:text(item.description,1000,'内容')}:{...base,description:text(item.description,20,'说明'),mediaIds:ids(item.mediaIds,1,'图片')};});
    if(new Set(items.map(item=>item.id)).size!==items.length) invalid('条目ID重复。');
    return {enabled,items};
  }
  function moduleSave(body) { shape(body,['expectedDataVersion','module']);return {expectedDataVersion:version(body.expectedDataVersion),module:body.module}; }
  function layout(body) {shape(body,['expectedDataVersion','moduleOrder','visibility']);shape(body.visibility,HOME_MODULE_IDS);const visibility={}; for(const key of HOME_MODULE_IDS)visibility[key]=flag(body.visibility[key],'模块显隐');if(!visibility.hero && !allowHeroHidden)invalid('品牌门面必须显示。');return {expectedDataVersion:version(body.expectedDataVersion),moduleOrder:order(body.moduleOrder),visibility};}
  return Object.freeze({...rules,shape,version,order,module,moduleSave,layout});
}
export function projectHome(profile, config={}, { allowHeroHidden = false } = {}) {
  const stored=profile.home;
  const defaults={hero:{enabled:true,mediaIds:[]},business:{enabled:true,items:[]},categories:{enabled:true,items:[]},featured:{enabled:true,items:[]},factory:{enabled:false,title:'',description:'',mediaIds:[]},cooperation:{enabled:false,items:[]}};
  const modules={};for(const key of HOME_MODULE_IDS)modules[key]={...defaults[key],enabled:config.homeModules?.[key]?.defaultVisible??defaults[key].enabled,...stored?.modules?.[key]};
  modules.hero={...modules.hero,enabled:allowHeroHidden ? modules.hero.enabled : true,name:profile.name||'',englishName:profile.englishName||'',slogan:profile.slogan||'',description:profile.description||''};
  const home={schemaVersion:2,moduleOrder:stored?.moduleOrder?[...stored.moduleOrder]:[...HOME_MODULE_IDS],modules};
  // Legacy material is exposed whole and read-only; a first v2 save never removes it.
  const legacy=Object.fromEntries(['description','intro','services','series','cases','qualifications'].filter(key=>Object.hasOwn(profile,key)).map(key=>[key,structuredClone(profile[key])]));
  if(Object.keys(legacy).length)home.legacy=legacy;
  return home;
}
export function homeMediaIds(home) { const ids=[];for(const module of Object.values(home.modules)){ids.push(...(module.mediaIds||[]));for(const item of module.items||[])ids.push(...(item.mediaIds||[]));}return [...new Set(ids)]; }
