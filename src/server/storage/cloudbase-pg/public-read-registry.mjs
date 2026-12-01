import {CARD_RPC_DESCRIPTORS} from './card-registry.mjs';
import {isRuntimeJson,isRuntimePage,RUNTIME_RPC_DESCRIPTORS} from './runtime-registry.mjs';
import {isLinearPage,LINEAR_RUNTIME_RPC_DESCRIPTORS,TEMPLATE_VISIBILITY_MIGRATION_VERSIONS} from './linear-runtime-registry.mjs';

export const PUBLIC_READ_VERSION='20261201153000';
export const PUBLIC_READ_RESPONSE_BYTES=400*1024*1024;
export const PUBLIC_READ_SQL_RESULT_BYTES=PUBLIC_READ_RESPONSE_BYTES-64*1024;
export const PUBLIC_READ_MIGRATION_VERSIONS=Object.freeze([...TEMPLATE_VISIBILITY_MIGRATION_VERSIONS,PUBLIC_READ_VERSION]);
const legacyRuntimeVersions=Object.freeze(TEMPLATE_VISIBILITY_MIGRATION_VERSIONS.slice(0,10));
const sameVersions=(value,expected)=>Array.isArray(value)&&value.length===expected.length&&value.every((entry,index)=>entry===expected[index]);
const keys=(v,names)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===names.length&&names.every(name=>Object.hasOwn(v,name));

// The frozen validators retain their exact historical readiness contracts.
// Only the exact new marker is translated, on a clone, to a supported fixture.
function compatibleReadiness(value,validate,migrations,rpcCount) {
  if(!isRuntimeJson(value)||!Array.isArray(value.items)||value.items.length!==1)return false;
  const item=value.items[0];
  if(!keys(item,['ready','migrations','rpcCount'])||item.ready!==true||item.rpcCount!==79||!sameVersions(item.migrations,PUBLIC_READ_MIGRATION_VERSIONS))return false;
  const copy=structuredClone(value);
  copy.items[0]={ready:true,migrations:[...migrations],rpcCount};
  return validate(copy);
}
function compatiblePage(value,validate,migrations,rpcCount) {
  const field=value!==null&&typeof value==='object'?Object.getOwnPropertyDescriptor(value,'dataset'):null;
  if(!field||!Object.hasOwn(field,'value')||field.value!=='readiness')return validate(value);
  if(!isRuntimeJson(value))return false;
  return Array.isArray(value.items?.[0]?.migrations)&&value.items[0].migrations.includes(PUBLIC_READ_VERSION)
    ?compatibleReadiness(value,validate,migrations,rpcCount):validate(value);
}
export function isPublicReadCompatibleLinearPage(value) {
  return compatiblePage(value,isLinearPage,TEMPLATE_VISIBILITY_MIGRATION_VERSIONS,78);
}
export function isPublicReadCompatibleRuntimePage(value) {
  return compatiblePage(value,isRuntimePage,legacyRuntimeVersions,76);
}
const whole= CARD_RPC_DESCRIPTORS.find(value=>value.name==='card_cards_v1_public_view').validateResult;
export const isPublicReadResult=value=>value!==null&&typeof value==='object'
  &&Object.getOwnPropertyDescriptor(value,'kind')?.value==='card'&&whole(value);
const replace=(descriptors,name,validateResult)=>Object.freeze({...descriptors.find(value=>value.name===name),validateResult});
export const PUBLIC_READ_RPC_DESCRIPTORS=Object.freeze([
  replace(RUNTIME_RPC_DESCRIPTORS,'card_runtime_v1_query',isPublicReadCompatibleRuntimePage),
  replace(LINEAR_RUNTIME_RPC_DESCRIPTORS,'card_runtime_v2_query',isPublicReadCompatibleLinearPage),
  Object.freeze({name:'card_cards_v4_public_read',effect:'read',retry:'safe-read',maxResponseBytes:PUBLIC_READ_RESPONSE_BYTES,
    allow204:false,allowNull:false,allowArray:false,allowScalar:false,validateResult:isPublicReadResult}),
]);
