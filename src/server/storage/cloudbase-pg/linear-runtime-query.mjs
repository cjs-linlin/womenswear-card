import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import { StorageConfigurationError, MerchantStoreError } from '../errors.mjs';
import { canonicalJson, DETAIL_SECTIONS } from '../domain/cards.mjs';
import { CARD_RPC_DESCRIPTORS } from './card-registry.mjs';
import { copyBusinessJson } from './business-bus.mjs';
import { isRuntimeJson } from './runtime-registry.mjs';
import { LINEAR_PRODUCT_WINDOW, LINEAR_ASSET_WINDOW, LINEAR_READ_BUDGET_MS } from './linear-runtime-registry.mjs';
import { isPublicReadCompatibleLinearPage } from './public-read-registry.mjs';
import { runtimeError } from './runtime-errors.mjs';
import { createBackendUnavailableError } from './error-protocol.mjs';

const same = (a,b) => canonicalJson(a) === canonicalJson(b);
const protocol = () => createBackendUnavailableError('protocol');
const timeout = () => createBackendUnavailableError('timeout');
const cancelled = () => createBackendUnavailableError('cancelled');
const invalid = () => new MerchantStoreError('business_rpc_invalid',400,'业务存储请求格式不正确。');
const bytesCompare = (a,b) => Buffer.compare(Buffer.from(a),Buffer.from(b));
const keyCompare = (a,b) => a[0] === b[0] ? bytesCompare(b[1],a[1]) : a[0] < b[0] ? 1 : -1;
function progresses(dataset,next,previous) {
  if(previous===null)return true;
  if(['content_selected_products','owner_products','content_product_ids'].includes(dataset))return keyCompare(next,previous)>0;
  if(dataset==='owner_template_summaries')return next[0]<previous[0]||next[0]===previous[0]&&bytesCompare(next[1],previous[1])>0;
  for(let i=0;i<next.length;i++){
    const a=next[i],b=previous[i],order=typeof a==='number'?a-b:a===null?b===null?0:1:b===null?-1:bytesCompare(a,b);
    if(order)return order>0;
  }
  return false;
}
const unique = (rows,key = x=>x.id) => { const seen=new Set(); for(const row of rows) { const id=key(row); if(seen.has(id)) throw protocol(); seen.add(id); } };
async function all(tasks) { const results=await Promise.allSettled(tasks); const bad=results.find(x=>x.status==='rejected'); if(bad) throw bad.reason; return results.map(x=>x.value); }
function freezeJson(value) {
  if(value && typeof value==='object') { for(const item of Object.values(value)) freezeJson(item); Object.freeze(value); }
  return value;
}
function emptyPreviewDraft() {
  return {name:'',sections:{intro:{selected:false},...Object.fromEntries(DETAIL_SECTIONS.map(section=>[section,{itemIds:[],limit:null}]))},categories:[]};
}

// One queue and one abortable deadline span all datasets/windows of a logical read.
// Retried client RPCs inherit this signal, including backoff and queued time.
export function createLinearRuntimeQuery({bus,timeoutMs=LINEAR_READ_BUDGET_MS,concurrency=2,compactPreview=false}={}) {
  if(!bus || typeof bus.callRuntime!=='function' || !Number.isSafeInteger(timeoutMs) || timeoutMs<1 || timeoutMs>LINEAR_READ_BUDGET_MS
    || !Number.isSafeInteger(concurrency) || concurrency<1 || concurrency>4 || typeof compactPreview!=='boolean') throw new StorageConfigurationError();
  const scopes=new AsyncLocalStorage();
  function createWork() {
    const controller=new AbortController(), end=performance.now()+timeoutMs, queue=[],pending=new Set();
    let active=0, failure=null;
    const fail=error=>{ failure??=error; controller.abort(failure); for(const job of pending) job.reject(failure); pending.clear(); queue.length=0; };
    const check=()=>{ if(failure) throw failure; if(bus.currentSignal?.()?.aborted) {fail(cancelled());throw failure;} if(controller.signal.aborted || performance.now()>=end) { fail(timeout()); throw failure; } };
    const pump=()=>{ while(active<concurrency && queue.length && !failure) {
      const job=queue.shift(); try {check();} catch(error) {job.reject(error); break;}
      active++; Promise.resolve().then(job.fn).then(job.resolve,error=>{fail(error);job.reject(error);}).finally(()=>{active--;pump();});
    }};
    const timer=setTimeout(()=>fail(timeout()),timeoutMs);
    const outer=bus.currentSignal?.(),onAbort=()=>fail(cancelled());
    if(outer?.aborted)onAbort();else outer?.addEventListener('abort',onAbort,{once:true});
    return {controller,check,fail,schedule(fn){check();return new Promise((resolve,reject)=>{const job={fn,resolve(value){pending.delete(job);resolve(value);},reject(error){pending.delete(job);reject(error);}};pending.add(job);queue.push(job);pump();});},close(){clearTimeout(timer);outer?.removeEventListener('abort',onAbort);}};
  }
  async function work(fn) {
    const existing=scopes.getStore(); if(existing) {existing.check();try{return await fn(existing);}catch(error){existing.fail(error);throw error;}}
    const state=createWork();
    try {return await scopes.run(state,async()=>{state.check();const result=await fn(state);state.check();return result;});}
    catch(error){state.fail(error);throw error;} finally{state.close();}
  }
  function withReadScope(fn) {
    if(typeof fn!=='function')throw invalid();
    return work(state=>fn(Object.freeze({signal:state.controller.signal,check:state.check,schedule:state.schedule})));
  }
  async function page(dataset,selector,version=null,window=null,after=null) {
    return work(async state=>{
      const result=await state.schedule(()=>bus.callRuntime('card_runtime_v2_query',{dataset,selector,version,window,after},{signal:state.controller.signal}));
      state.check();
      if(!isPublicReadCompatibleLinearPage(result) || result.dataset!==dataset || !same(result.window,window) || version!==null && !same(result.version,version)) throw protocol();
      const kind=dataset==='readiness'||dataset==='media_inspect'?dataset:dataset==='owner_products'?'content':dataset.split('_')[0];
      if(result.version.kind!==kind || ['owner','content'].includes(kind)&&result.version.merchantId!==selector.merchantId
        || kind==='owner'&&result.version.templateId!==(selector.templateId??null) || kind==='public'&&(result.version.card!==selector.card||selector.version!==null&&result.version.revision!==selector.version)) throw protocol();
      let previous=after, checkedKey=false;
      for(const row of result.items) {
        let key=null;
        if(['content_selected_products','owner_products'].includes(dataset)) key=row.key;
        else if(['public_products','public_assets'].includes(dataset)) key=[row.ordinal];
        else if(['owner_groups'].includes(dataset)) key=[row.ordinal];
        else if(dataset==='owner_group_products') key=[row.groupOrdinal,row.ordinal];
        else if(['owner_profile_items','public_section_items'].includes(dataset)) key=[DETAIL_SECTIONS.indexOf(row.section)+1,row.ordinal];
        else if(['owner_categories','owner_tags','content_terms','content_category_counts'].includes(dataset))key=[dataset==='owner_categories'&&row.id===''?null:row.name.replace(/[A-Z]/g,x=>x.toLowerCase()),row.id];
        if(key) {
          checkedKey=true;
          if(previous && !progresses(dataset,key,previous)) throw protocol();
          previous=key;
        }
      }
      if(checkedKey && result.after!==null && previous!==null && !same(result.after,previous)) throw protocol();
      if(result.after!==null && !progresses(dataset,result.after,after)) throw protocol();
      if(result.after!==null && ['content_product_ids','owner_template_summaries'].includes(dataset)&&result.after[1]!==result.items.at(-1).id)throw protocol();
      if(result.after!==null && dataset==='owner_profile_assets'&&result.after[0]!==((after?.[0]??0)+result.items.length))throw protocol();
      return result;
    });
  }
  async function read(dataset,selector,version=null,window=null) {
    return work(async()=>{
      const items=[];let frozen=version,after=null;
      do {const p=await page(dataset,selector,frozen,window,after);frozen??=p.version;items.push(...p.items);after=p.after;} while(after!==null);
      return {items,version:frozen};
    });
  }
  async function selected(merchantId,categoryId,rawIds,limit,version=null,dataset='content_selected_products') {
    if(!isRuntimeJson(rawIds) || !Array.isArray(rawIds) || rawIds.some(id=>typeof id!=='string')
      || limit!==null && (!Number.isSafeInteger(limit)||limit<0||limit>2147483647)) throw invalid();
    const ids=[...new Set(rawIds)], cap=Math.min(limit??ids.length,ids.length);
    if(!version) version=(await read('content_manifest',{merchantId,args:{}})).version;
    const jobs=[];
    for(let start=0;start<ids.length;start+=LINEAR_PRODUCT_WINDOW) {
      const chunk=ids.slice(start,start+LINEAR_PRODUCT_WINDOW), allowed=new Set(chunk);
      jobs.push((async()=>{ const rows=(await read(dataset,{merchantId,args:{categoryId,productIds:chunk,limit:Math.min(cap,chunk.length)}},version,{start,count:chunk.length})).items;
        if(rows.some(row=>!allowed.has(row.value.id)||row.value.categoryId!==categoryId)||rows.length>Math.min(cap,chunk.length)) throw protocol();
        unique(rows,x=>x.value.id);return rows;})());
    }
    const rows=(await all(jobs)).flat().sort((a,b)=>keyCompare(a.key,b.key)); unique(rows,x=>x.value.id);
    return rows.slice(0,cap);
  }
  async function content(merchantId,operation,args) {
    return work(async()=>{
      if(operation==='selected_products') return (await selected(merchantId,args.categoryId,args.productIds,args.limit??null)).map(row=>row.value);
      const datasets={terms_list:'content_terms',product_ids:'content_product_ids',category_counts:'content_category_counts'};
      if(!Object.hasOwn(datasets,operation)) throw protocol();
      const rows=(await read(datasets[operation],{merchantId,operation,args})).items;unique(rows);return rows;
    });
  }
  async function templateDetail(merchantId,templateId) {
    return work(async()=>{const r=await read('owner_template_detail',{merchantId,templateId});if(r.items.length!==1)throw protocol();return r.items[0];});
  }
  async function templateSummaries(merchantId) {
    return work(async()=>{const selector={merchantId,templateId:null}, r=await read('owner_template_summaries',selector);unique(r.items);
      await page('owner_template_summaries',selector,r.version);return {items:r.items};});
  }
  async function ownerInput(merchantId,mode,templateId=null,draft=null,expected=null) {
    return work(async()=>{
      // Capture before the first await. Only this request-private value may be
      // used for the first/last complete SQL validation and derived selectors.
      const compact=compactPreview&&mode==='preview',fixedDraft=compact?freezeJson(copyBusinessJson(draft)):draft;
      const selector={merchantId,mode,templateId,draft:fixedDraft}, first=await read('owner_manifest',selector);
      if(first.items.length!==1)throw protocol();const root=first.items[0],version=first.version;
      if(expected&&(root.dataVersion!==expected.dataVersion||root.templateVersion!==expected.templateVersion))throw runtimeError('runtime_page_changed');
      if(compact&&(root.name!==fixedDraft.name||!same(root.sections,fixedDraft.sections)))throw protocol();
      const template={id:root.id,name:root.name,sections:root.sections,categories:[]};
      if(mode==='sync'&&root.sentCount===0)return {template,templateVersion:root.templateVersion,dataVersion:root.dataVersion,sentCount:0,source:null};
      if(!root.profileRoot||!root.contact||!root.questions)throw protocol();
      const contentVersion={kind:'content',merchantId,dataVersion:root.dataVersion};
      let profileItems,profileAssets,categories,tags;
      if(compact) {
        template.categories=fixedDraft.categories.map(group=>({categoryId:group.categoryId,productIds:[...group.productIds],limit:group.limit}));
        const profileSelector={...selector,draft:emptyPreviewDraft()},categoryDraft=emptyPreviewDraft();
        categoryDraft.categories=fixedDraft.categories.map(group=>({categoryId:group.categoryId,productIds:[],limit:group.limit}));
        const values=await all([
          read('owner_profile_items',profileSelector,version),read('owner_profile_assets',profileSelector,version),
          read('owner_categories',{...selector,draft:categoryDraft},version),
          read('content_terms',{merchantId,operation:'terms_list',args:{type:'tags'}},contentVersion),
        ]);
        [profileItems,profileAssets,categories,tags]=values.map(x=>x.items);
      } else {
        const datasets=['owner_groups','owner_group_products','owner_profile_items','owner_profile_assets','owner_categories','owner_tags'];
        const values=await all(datasets.map(ds=>read(ds,selector,version)));
        const [groups,groupProducts,...sourceRows]=values.map(x=>x.items);
        [profileItems,profileAssets,categories,tags]=sourceRows;
        for(const [index,row] of groups.entries()){if(row.ordinal!==index+1)throw protocol();template.categories.push({categoryId:row.categoryId,productIds:[],limit:row.limit});}
        for(const row of groupProducts){const group=template.categories[row.groupOrdinal-1];if(!group||row.ordinal!==group.productIds.length+1)throw protocol();group.productIds.push(row.productId);}
      }
      unique(template.categories,row=>row.categoryId);for(const group of template.categories)unique(group.productIds,x=>x);
      const profile={...root.profileRoot,assets:profileAssets};
      for(const row of profileItems){const items=profile[row.section].items;if(row.ordinal!==items.length+1)throw protocol();items.push(row.item);}
      const selection=new Map(template.categories.map(group=>[group.categoryId,group]));
      const productRows=await all(categories.map(category=>selected(merchantId,category.id,selection.get(category.id)?.productIds??[],null,contentVersion,'owner_products')));
      const products=productRows.flatMap(rows=>rows.map(row=>row.value));
      if(compact) {const usedTags=new Set();for(const product of products)for(const id of product.tagIds)usedTags.add(id);tags=tags.filter(tag=>usedTags.has(tag.id));}
      unique(profile.assets);unique(categories);unique(tags);unique(products);
      // Owner template writes do not increment merchant data_version, so this
      // final owner fence is required even though each product window is pinned.
      await page('owner_manifest',selector,version);
      return {template,templateVersion:root.templateVersion,dataVersion:root.dataVersion,sentCount:root.sentCount,
        source:{merchant:root.merchant,profile,contact:root.contact,questions:root.questions,categories,products,tags}};
    });
  }
  async function publicView(kind,card,revision,id=null,section=null) {
    return work(async()=>{
      const selector={card,version:revision??null,kind,id,section}, first=await read('public_manifest',selector);
      if(first.items.length!==1)throw protocol();let result=first.items[0];
      if(kind==='card') {
        const {value,productTotal,assetTotal}=result;result=value;
        const ordinalJobs=(dataset,total,size)=>Array.from({length:Math.ceil(total/size)},(_,index)=>(async()=>{
          const start=index*size,count=Math.min(size,total-start),rows=(await read(dataset,selector,first.version,{start,count})).items;
          if(rows.length!==count||rows.some((row,j)=>row.ordinal!==start+j+1))throw protocol();return rows.map(row=>row.value);
        })());
        const [sections,products,assets]=await all([
          read('public_section_items',selector,first.version),all(ordinalJobs('public_products',productTotal,LINEAR_PRODUCT_WINDOW)),all(ordinalJobs('public_assets',assetTotal,LINEAR_ASSET_WINDOW)),
        ]);
        for(const row of sections.items){const items=result.company[row.section].items;if(row.ordinal!==items.length+1)throw protocol();items.push(row.item);}
        result.products=products.flat();result.assets=assets.flat();unique(result.products);unique(result.assets);
      }
      const validate=CARD_RPC_DESCRIPTORS.find(d=>d.name==='card_cards_v1_public_view').validateResult;
      if(!validate({kind,value:result}))throw protocol();return result;
    });
  }
  async function checkReadiness(){const rows=(await read('readiness',{})).items;if(rows.length!==1)throw protocol();return rows[0];}
  return Object.freeze({capability:'linear-v2',withReadScope,page,read,ownerInput,templateDetail,templateSummaries,publicView,content,checkReadiness});
}
