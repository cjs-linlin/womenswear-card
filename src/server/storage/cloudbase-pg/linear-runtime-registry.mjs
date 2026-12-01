import { canonicalJson } from '../domain/cards.mjs';
import { CARD_RPC_DESCRIPTORS } from './card-registry.mjs';
import { isContentProduct, isContentAsset } from './content-registry.mjs';
import { isRuntimeJson, isRuntimePage, isRuntimeVersion, isRuntimeCursor, isRuntimeOperation, RUNTIME_PAGE_BYTES } from './runtime-registry.mjs';

export const LINEAR_PRODUCT_WINDOW = 128;
export const LINEAR_ASSET_WINDOW = 8192;
export const LINEAR_READ_BUDGET_MS = 50000;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (v, required) => object(v) && Object.keys(v).length === required.length && required.every(key => Object.hasOwn(v, key));
const count = v => Number.isSafeInteger(v) && v >= 0;
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const old = name => CARD_RPC_DESCRIPTORS.find(d => d.name === 'card_cards_v1_' + name).validateResult;
export const LINEAR_MIGRATION_VERSIONS = Object.freeze(['20261130093226','20261130113000','20261130120000','20261130121000','20261130122000','20261130123000','20261130124000','20261201090000','20261201091000','20261201093000','20261201100000','20261201100100','20261201120000']);
export const PROJECTION_MIGRATION_VERSIONS = Object.freeze([...LINEAR_MIGRATION_VERSIONS,'20261201123000']);
export const READ_BUDGET_MIGRATION_VERSIONS = Object.freeze([...PROJECTION_MIGRATION_VERSIONS,'20261201130000']);
export const COMMIT_MIGRATION_VERSIONS = Object.freeze([...READ_BUDGET_MIGRATION_VERSIONS,'20261201133000']);
export const GATEWAY_BUDGET_MIGRATION_VERSIONS = Object.freeze([...COMMIT_MIGRATION_VERSIONS,'20261201140000']);
export const LOCK_BUDGET_MIGRATION_VERSIONS = Object.freeze([...GATEWAY_BUDGET_MIGRATION_VERSIONS,'20261201143000']);
export const TEMPLATE_VISIBILITY_MIGRATION_VERSIONS = Object.freeze([...LOCK_BUDGET_MIGRATION_VERSIONS,'20261201150000']);
const inherited = new Set(['media_inspect','owner_manifest','owner_groups','owner_group_products','owner_profile_items','owner_profile_assets','owner_categories','owner_tags','content_terms','content_product_ids','content_category_counts','public_section_items']);
export const LINEAR_DATASETS = Object.freeze([...inherited,'readiness','content_manifest','content_selected_products','owner_products','owner_template_summaries','owner_template_detail','public_manifest','public_products','public_assets']);
export function isLinearPage(v) {
  if (!isRuntimeJson(v) || !keys(v,['v','dataset','version','window','items','after','done']) || v.v !== 2 || !LINEAR_DATASETS.includes(v.dataset)
    || !isRuntimeVersion(v.version) || !Array.isArray(v.items) || v.items.length > 16384 || typeof v.done !== 'boolean'
    || v.done !== (v.after === null) || !v.done && !v.items.length || Buffer.byteLength(JSON.stringify(v)) > RUNTIME_PAGE_BYTES) return false;
  const ds = v.dataset;
  if (['content_selected_products','owner_products','public_products','public_assets'].includes(ds)) {
    const cap = ds === 'public_assets' ? LINEAR_ASSET_WINDOW : LINEAR_PRODUCT_WINDOW;
    if (!keys(v.window,['start','count']) || !count(v.window.start)
      || !Number.isSafeInteger(v.window.count) || v.window.count < 1 || v.window.count > cap || v.items.length > v.window.count) return false;
    if (ds === 'content_selected_products' || ds === 'owner_products') return isRuntimeCursor('content_selected_products',v.after)
      && v.items.every(row => keys(row,['key','value']) && isRuntimeCursor('content_selected_products',row.key) && row.key !== null && isContentProduct(row.value) && row.key[1] === row.value.id);
    return isRuntimeCursor(ds,v.after) && v.items.every(row => keys(row,['ordinal','value']) && count(row.ordinal)
      && row.ordinal > v.window.start && row.ordinal <= v.window.start + v.window.count && (ds === 'public_products' ? old('public_view')({kind:'product',value:row.value}) : isContentAsset(row.value) && !Object.hasOwn(row.value,'sourceMediaId')));
  }
  if (v.window !== null) return false;
  if (inherited.has(ds)) { const {window: ignored,...legacy} = v; return isRuntimePage({...legacy,v:1}); }
  if (ds === 'readiness') return same(v.version,{kind:'readiness'}) && v.after === null && v.items.length === 1
    && keys(v.items[0],['ready','migrations','rpcCount']) && v.items[0].ready === true && v.items[0].rpcCount === 78
    && (same(v.items[0].migrations,LINEAR_MIGRATION_VERSIONS)||same(v.items[0].migrations,PROJECTION_MIGRATION_VERSIONS)||same(v.items[0].migrations,READ_BUDGET_MIGRATION_VERSIONS)||same(v.items[0].migrations,COMMIT_MIGRATION_VERSIONS)||same(v.items[0].migrations,GATEWAY_BUDGET_MIGRATION_VERSIONS)||same(v.items[0].migrations,LOCK_BUDGET_MIGRATION_VERSIONS)||same(v.items[0].migrations,TEMPLATE_VISIBILITY_MIGRATION_VERSIONS));
  if (ds === 'content_manifest') return v.version.kind === 'content' && v.after === null && v.items.length === 1
    && keys(v.items[0],['dataVersion']) && v.items[0].dataVersion === v.version.dataVersion;
  if (ds === 'owner_template_summaries') return isRuntimeCursor('owner_templates',v.after) && v.items.every(row => keys(row,['id','name','companyName','productCount','moduleCount','coverMediaId','sentCount'])
    && old('template_save')({...row,sections:{intro:{selected:false},services:{itemIds:[],limit:null},series:{itemIds:[],limit:null},cases:{itemIds:[],limit:null},qualifications:{itemIds:[],limit:null}},categories:[]}));
  if (ds === 'owner_template_detail') return v.after === null && v.items.length === 1 && old('template_save')(v.items[0]);
  if (ds === 'public_manifest') return v.after === null && v.items.length === 1 && (old('public_view')({kind:'product',value:v.items[0]}) || old('public_view')({kind:'section',value:v.items[0]})
    || keys(v.items[0],['value','productTotal','assetTotal']) && count(v.items[0].productTotal) && v.items[0].productTotal <= 20000 && count(v.items[0].assetTotal) && v.items[0].assetTotal <= 181520
      && v.items[0].productTotal === v.items[0].value.productCount && old('public_view')({kind:'card',value:{...v.items[0].value,products:[],assets:[],productCount:0}}));
  return false;
}
export const LINEAR_RUNTIME_RPC_DESCRIPTORS = Object.freeze([
  Object.freeze({name:'card_runtime_v2_query',effect:'read',retry:'safe-read',maxResponseBytes:8*1024*1024,allow204:false,allowNull:false,allowArray:false,allowScalar:false,validateResult:isLinearPage}),
  Object.freeze({name:'card_cards_v3_prepare',effect:'write',retry:'none',maxResponseBytes:1024*1024,allow204:false,allowNull:false,allowArray:false,allowScalar:false,validateResult:v=>isRuntimeOperation(v) && v.state!=='unresolved'}),
]);
