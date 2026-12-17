import { createUi2ContentRules } from './ui2-content-rules.mjs';
import { createContentRules } from '../domain/content.mjs';
import { validateUiConfigV2 } from '../../local-ui-config.mjs';
import { ui2Read, ui2Command } from './ui2-client.mjs';
import { isContentAsset, CONTENT_RPC_DESCRIPTORS } from './content-registry.mjs';
export const UI2_CONTENT_READ_OPERATIONS = Object.freeze(['home.get','contact.get','questionnaire.get','config.get','profile.get','company.get']);
export const UI2_CONTENT_COMMAND_OPERATIONS = Object.freeze(['home.module.save','home.layout.save','contact.save','questionnaire.save','config.save','product.save','product.delete','profile.save','company.save']);
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const keys=(v,required,optional=[])=>object(v)&&required.every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>[...required,...optional].includes(k));
const mediaIds=value=>{if(Array.isArray(value))return value.flatMap(mediaIds);if(!object(value))return [];return Object.entries(value).flatMap(([key,item])=>key==='mediaIds'?item:mediaIds(item));};
const count=v=>Number.isSafeInteger(v)&&v>=0;
const resourceMap=v=>object(v)&&Object.entries(v).every(([key,id])=>typeof key==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(key)&&typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id));
const equal=(a,b)=>JSON.stringify(sort(a))===JSON.stringify(sort(b));
const sort=v=>Array.isArray(v)?v.map(sort):object(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sort(v[k])])):v;
const rules=createUi2ContentRules();
export function validateUi2ContentResult(operation,value) {
  if(UI2_CONTENT_COMMAND_OPERATIONS.includes(operation))return keys(value,['saved','dataVersion'],['id'])&&value.saved===true&&count(value.dataVersion)&&(!Object.hasOwn(value,'id')||typeof value.id==='string'&&value.id.length>0);
  if(!UI2_CONTENT_READ_OPERATIONS.includes(operation))return undefined;
  try {
    if(operation==='home.get') {
      if(!keys(value,['schemaVersion','dataVersion','home','assets'],['featuredProductIds'])||value.schemaVersion!==2||!count(value.dataVersion)||!Array.isArray(value.assets)||!value.assets.every(isContentAsset)||Object.hasOwn(value,'featuredProductIds')&&!resourceMap(value.featuredProductIds))return false;
      const home=value.home;if(!keys(home,['schemaVersion','moduleOrder','modules'],['legacy'])||home.schemaVersion!==2||!keys(home.modules,['hero','business','categories','featured','factory','cooperation']))return false;
      rules.order(home.moduleOrder);
      // Legacy values may exceed new write limits; brand fields remain fully readable.
      for(const [id,module] of Object.entries(home.modules)) {if(id==='hero'){if(!module.enabled||!keys(module,['enabled','name','englishName','slogan','description','mediaIds'])||![module.name,module.englishName,module.slogan,module.description].every(v=>typeof v==='string')||!Array.isArray(module.mediaIds)||module.mediaIds.length>3||module.mediaIds.some(id=>typeof id!=='string'||!/^[-\w]{1,128}$/.test(id))||new Set(module.mediaIds).size!==module.mediaIds.length)return false;}else if(!equal(rules.module(id,module),module))return false;}
      if(home.legacy&&!keys(home.legacy,[],['description','intro','services','series','cases','qualifications']))return false;
      const referenced=[...new Set(mediaIds(home))];
      return referenced.every(id=>typeof id==='string')&&equal([...referenced].sort(),value.assets.map(row=>row.id).sort());
    }
    if(operation==='contact.get')return keys(value,['schemaVersion','name','phone','address','qrMediaId','wechatId','assets'])&&value.schemaVersion===2&&[value.name,value.phone,value.address,value.qrMediaId,value.wechatId].every(v=>typeof v==='string')&&value.wechatId.length<=80&&Array.isArray(value.assets)&&value.assets.every(isContentAsset)&&value.assets.every(asset=>asset.kind==='image')&&equal(value.assets.map(asset=>asset.id),value.qrMediaId?[value.qrMediaId]:[]);
    if(operation==='questionnaire.get')return equal(createContentRules().questionnaire(value),value);
    if(operation==='config.get')return keys(value,['schemaVersion','dataVersion','config'])&&value.schemaVersion===2&&count(value.dataVersion)&&equal(validateUiConfigV2(value.config),value.config);
    if(operation==='company.get')return keys(value,['merchantId','name','description'])&&[value.merchantId,value.name,value.description].every(v=>typeof v==='string')&&value.merchantId.length>0&&value.name.length>0&&value.name.length<=100&&value.description.length<=1000;
    return CONTENT_RPC_DESCRIPTORS.find(row=>row.name==='card_content_v1_profile_get').validateResult(value);
  } catch {return false;}
}
export function createUi2ContentExtension(bus) {
  const merchant=id=>rules.requiredText(id,128,'账号ID');
  const read=(op,id,input={})=>ui2Read(bus,op,merchant(id),input);
  const command=(op,id,input)=>ui2Command(bus,op,merchant(id),input);
  const methods={
    getHome:id=>read('home.get',id),
    async saveHomeModule(id,moduleId,body) {const input=rules.moduleSave(body);await command('home.module.save',id,{moduleId,expectedDataVersion:input.expectedDataVersion,module:rules.module(moduleId,input.module)});return read('home.get',id);},
    async saveHomeLayout(id,body) {await command('home.layout.save',id,rules.layout(body));return read('home.get',id);},
    getContactV2:id=>read('contact.get',id),
    async saveContact(id,body) {await command('contact.save',id,{contact:rules.contact(body)});return body.schemaVersion===2?read('contact.get',id):legacyContact(await read('contact.get',id));},
    getQuestionnaire:id=>read('questionnaire.get',id),
    async saveQuestionnaire(id,body) {const envelope=bus.newEnvelope();const input=createContentRules({makeId:label=>bus.id(envelope,label)}).questionnaire(body);await command('questionnaire.save',id,{questionnaire:input});return read('questionnaire.get',id);},
    getUiConfigV2:id=>read('config.get',id),
    async saveUiConfigV2(id,body) {rules.shape(body,['expectedDataVersion','config']);await command('config.save',id,{expectedDataVersion:rules.version(body.expectedDataVersion),config:validateUiConfigV2(body.config)});return read('config.get',id);},
    async deleteProduct(id,productId) {await command('product.delete',id,{productId:rules.id(productId,'内容ID')});return {id:productId};},
    async saveProduct(id,productId,body) {const product=rules.product(body),envelope=bus.newEnvelope();if(body.schemaVersion===2&&product.categoryId)rules.invalid('新版本仅支持标签。');const resultId=productId||bus.id(envelope,'product');await command('product.save',id,{productId:productId||null,id:resultId,product,tagOnly:body.schemaVersion===2,preserveCategory:Boolean(productId&&!Object.hasOwn(body,'categoryId'))});return bus.read('card_content_v1_product_get',{merchantId:merchant(id),productId:resultId});},
  };
  return Object.freeze({methods:Object.freeze(methods)});
}
function legacyContact(value) {const {schemaVersion,wechatId,...legacy}=value;return legacy;}
