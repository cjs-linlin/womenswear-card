import { MerchantStoreError } from '../errors.mjs';
import { createCardRules, canonicalJson, HOME_SECTIONS, collectPublicMediaIds } from '../domain/cards.mjs';
import { createLeadRules } from '../domain/leads.mjs';
import { ui2Read, ui2Command } from './ui2-client.mjs';
import { isCardSnapshot } from './card-registry.mjs';
import { CONTENT_RPC_DESCRIPTORS, isContentProduct } from './content-registry.mjs';
import { resolveUiConfig, resolveUiConfigV2 } from '../../local-ui-config.mjs';
import { isEngagementQuestions } from './engagement-registry.mjs';

export const UI2_CARDS_READ_OPERATIONS=Object.freeze(['cards.templateList','cards.templateGet','cards.preview','cards.ownerInput','cards.publicView','cards.contactPrepare','cards.contactGet']);
export const UI2_CARDS_COMMAND_OPERATIONS=Object.freeze(['cards.templateSave','cards.templateRefresh','cards.templateDelete','cards.contactSubmit']);
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const keys=(v,required,optional=[])=>object(v)&&required.every(key=>Object.hasOwn(v,key))&&Object.keys(v).every(key=>required.includes(key)||optional.includes(key));
const text=(v,max=128)=>typeof v==='string'&&v.length<=max;
const id=v=>text(v)&&/^[\w-]{1,128}$/.test(v);
const count=v=>Number.isSafeInteger(v)&&v>=0;
const ids=v=>Array.isArray(v)&&v.length<=20000&&v.every(id)&&new Set(v).size===v.length;
const rules=createCardRules(MerchantStoreError);
const publicProduct=v=>keys(v,['id','name','sku','description','categoryId','categoryName','mediaIds','tagNames'])&&id(v.id)&&text(v.name,100)&&text(v.sku,80)&&text(v.description,1000)&&text(v.categoryId)&&text(v.categoryName,40)&&ids(v.mediaIds)&&v.mediaIds.length<=9&&Array.isArray(v.tagNames)&&v.tagNames.length<=30&&v.tagNames.every(x=>text(x,40));
const locked=v=>keys(v,['locked','maskedPhone'])&&v.locked===true&&text(v.maskedPhone,40);
const unlocked=v=>keys(v,['locked','maskedPhone','name','phone','address','qrMediaId'],['wechatId'])&&v.locked===false&&text(v.maskedPhone,40)&&text(v.name,100)&&text(v.phone,40)&&text(v.address,240)&&text(v.qrMediaId)&&(!Object.hasOwn(v,'wechatId')||text(v.wechatId,80));
const questions=v=>isEngagementQuestions(v)||Array.isArray(v)&&v.length<=20&&new Set(v.map(q=>q?.id)).size===v.length&&v.every(q=>keys(q,['id','title','type','required','visible','placeholder','options'])&&typeof q.visible==='boolean'&&isEngagementQuestions([Object.fromEntries(Object.entries(q).filter(([key])=>key!=='visible'))]));
const groups=v=>Array.isArray(v)&&v.length<=3&&v.every(g=>keys(g,['id','name','productIds'])&&text(g.id)&&text(g.name,40)&&ids(g.productIds));
const same=(a,b)=>canonicalJson(a)===canonicalJson(b);
const asset=v=>keys(v,['id','kind','contentType','bytes','hasPoster'])&&id(v.id)&&['image','video'].includes(v.kind)&&text(v.contentType,100)&&count(v.bytes)&&typeof v.hasPoster==='boolean';
const moduleItem=(v,kind)=>keys(v,['id','title'],kind==='business'?['icon']:kind==='cooperation'?['description']:['description','mediaIds'])&&id(v.id)&&text(v.title,100)&&(kind!=='business'||text(v.icon,80))&&(kind==='business'||text(v.description,kind==='cooperation'?1000:20))&&(['business','cooperation'].includes(kind)||ids(v.mediaIds)&&v.mediaIds.length<=1);
const homeModule=(v,kind)=>{
 if(kind==='hero')return keys(v,['enabled','name','englishName','slogan','description','mediaIds'])&&v.enabled===true&&text(v.name,100)&&text(v.englishName,100)&&text(v.slogan,160)&&text(v.description,1000)&&ids(v.mediaIds)&&v.mediaIds.length<=3;
 if(kind==='factory')return keys(v,['enabled','title','description','mediaIds'])&&typeof v.enabled==='boolean'&&text(v.title,100)&&text(v.description,60)&&ids(v.mediaIds)&&v.mediaIds.length<=3;
 return keys(v,['enabled','items'])&&typeof v.enabled==='boolean'&&Array.isArray(v.items)&&v.items.length<=(kind==='business'?6:30)&&v.items.every(item=>moduleItem(item,kind))&&new Set(v.items.map(i=>i.id)).size===v.items.length;
};
const legacy=v=>{
 if(!keys(v,[],['description','intro','services','series','cases','qualifications']))return false;
 const base={company:{name:'',englishName:'',slogan:'',description:v.description??'',intro:v.intro??{enabled:false,mediaIds:[]},...Object.fromEntries(['services','series','cases','qualifications'].map(key=>[key,v[key]??{enabled:false,items:[]}]))},products:[],assets:[],contact:{locked:true,maskedPhone:''},productCount:0,moduleCount:0,sceneType:'merchant',uiConfig:resolveUiConfig('merchant',{})};
 return isCardSnapshot(base);
};
const home=v=>keys(v,['schemaVersion','moduleOrder','modules'],['legacy'])&&v.schemaVersion===2&&Array.isArray(v.moduleOrder)&&v.moduleOrder.length<=6&&v.moduleOrder.includes('hero')&&new Set(v.moduleOrder).size===v.moduleOrder.length&&object(v.modules)&&v.moduleOrder.every(key=>HOME_SECTIONS.includes(key)&&homeModule(v.modules[key],key))&&Object.keys(v.modules).every(key=>v.moduleOrder.includes(key))&&(!Object.hasOwn(v,'legacy')||legacy(v.legacy));
export const isUi2CardSnapshot=v=>{
 if(v?.schemaVersion!==2){
  if(!object(v)||!object(v.contact))return false;
  const {wechatId,...contact}=v.contact;
  if(wechatId!==undefined&&!text(wechatId,80))return false;
  return same(resolveUiConfig(v.sceneType,v.uiConfig),v.uiConfig)&&isCardSnapshot({...v,contact},true);
 }
 return keys(v,['schemaVersion','company','products','contact','assets','productCount','moduleCount','sceneType','uiConfig','publicGroups','showTabs'])
  &&keys(v.company,['name','englishName','slogan','home'])&&text(v.company.name,100)&&text(v.company.englishName,100)&&text(v.company.slogan,160)
  &&home(v.company.home)
  &&Array.isArray(v.products)&&v.products.length<=20000&&v.products.every(publicProduct)&&new Set(v.products.map(p=>p.id)).size===v.products.length
  &&Array.isArray(v.assets)&&v.assets.length<=182000&&v.assets.every(asset)
  &&(locked(v.contact)||unlocked(v.contact))&&v.productCount===v.products.length&&count(v.moduleCount)&&v.moduleCount<=8&&['merchant','personal'].includes(v.sceneType)&&same(resolveUiConfigV2(v.sceneType,v.uiConfig),v.uiConfig)&&groups(v.publicGroups)&&v.showTabs===(v.publicGroups.length>1)
  &&v.publicGroups.every(g=>g.productIds.every(id=>v.products.some(p=>p.id===id))) && new Set(v.assets.map(a=>a.id)).size===v.assets.length && same([...collectPublicMediaIds({company:v.company,products:v.products})].sort(),v.assets.map(a=>a.id).sort());
};
const summary=(v,detail=false)=>{
 if(!keys(v,['id','name','companyName','productCount','moduleCount','coverMediaId','sentCount'],['schemaVersion','sections','categories','publicGroupSelections','displayLimit','publicGroups','showTabs']))return false;
 if(v.schemaVersion!==undefined&&v.schemaVersion!==2)return false;
 if(!id(v.id)||!text(v.name,100)||!text(v.companyName,100)||!count(v.productCount)||!count(v.moduleCount)||!text(v.coverMediaId)||!count(v.sentCount))return false;
 if(v.schemaVersion===2&&(!groups(v.publicGroups)||v.showTabs!==(v.publicGroups.length>1)))return false;
 if(detail){try{const body=v.schemaVersion===2?{schemaVersion:2,name:v.name,sections:v.sections,publicGroupSelections:v.publicGroupSelections,displayLimit:v.displayLimit}:{name:v.name,sections:v.sections,categories:v.categories};return canonicalJson(rules.normalizeTemplate(body))===canonicalJson(body);}catch{return false;}}
 return true;
};
export function validateUi2CardsResult(operation,value){
 switch(operation){
  case 'cards.templateList':return keys(value,['items'])&&Array.isArray(value.items)&&value.items.every(v=>summary(v));
  case 'cards.templateGet':return summary(value,true);
  case 'cards.preview':return isUi2CardSnapshot(value)&&locked(value.contact);
  case 'cards.ownerInput':{
   if(!keys(value,['template','templateVersion','dataVersion','source'])||!object(value.template)||!count(value.templateVersion)||!count(value.dataVersion))return false;
   try{const {id:templateId,...template}=value.template;if(!id(templateId)||!same(rules.normalizeTemplate(template),template))return false;}catch{return false;}
   const source=value.source,term=t=>keys(t,['id','name'])&&text(t.id)&&text(t.name,40);
   if(!keys(source,['merchant','profile','contact','questions','questionnaireSchemaVersion','home','homeAssets','categories','tags','products']))return false;
   return keys(source.merchant,['id','sceneType','uiConfig','dataVersion'])&&id(source.merchant.id)&&count(source.merchant.dataVersion)&&same(resolveUiConfigV2(source.merchant.sceneType,source.merchant.uiConfig),source.merchant.uiConfig)
    &&CONTENT_RPC_DESCRIPTORS.find(d=>d.name==='card_content_v1_profile_get').validateResult(source.profile)&&keys(source.contact,['name','phone','address','qrMediaId','wechatId'])&&unlocked({...source.contact,locked:false,maskedPhone:''})
    &&questions(source.questions)&&[1,2].includes(source.questionnaireSchemaVersion)&&home(source.home)&&Array.isArray(source.homeAssets)&&source.homeAssets.every(asset)&&Array.isArray(source.categories)&&source.categories.every(term)&&Array.isArray(source.tags)&&source.tags.every(term)&&Array.isArray(source.products)&&source.products.every(isContentProduct);
  }
  case 'cards.publicView':{
   if(object(value)&&Object.hasOwn(value,'card')){const{card,revision,...snapshot}=value;return id(card)&&id(revision)&&isUi2CardSnapshot(snapshot);}
   return publicProduct(value)||moduleItem(value,'business')||moduleItem(value,'cooperation')||keys(value,['id','title','description','mediaIds'])&&id(value.id)&&text(value.title,100)&&text(value.description,1000)&&ids(value.mediaIds);
  }
  case 'cards.contactPrepare':return keys(value,['revision','questions','questionnaireSchemaVersion'])&&id(value.revision)&&questions(value.questions)&&[1,2].includes(value.questionnaireSchemaVersion);
  case 'cards.contactGet':return keys(value,['revision','questions','contact','questionnaireSchemaVersion'])&&id(value.revision)&&questions(value.questions)&&[1,2].includes(value.questionnaireSchemaVersion)&&(locked(value.contact)||unlocked(value.contact));
  case 'cards.templateSave':case 'cards.templateRefresh':return keys(value,['id'])&&id(value.id);
  case 'cards.templateDelete':return keys(value,['id','deleted'])&&id(value.id)&&value.deleted===true;
  case 'cards.contactSubmit':return keys(value,['submitted','revision'])&&value.submitted===true&&id(value.revision);
  default:return undefined;
 }
}
export function createUi2CardExtension(bus){
 const read=(op,m,input={})=>ui2Read(bus,op,m,input),command=(op,m,input={})=>ui2Command(bus,op,m,input);
 const visitor=token=>({present:token!==undefined,digest:typeof token==='string'&&/^[\w-]{43}$/.test(token)?bus.digest(token):null});
 const view=(kind,card,version,id=null,section=null)=>read('cards.publicView',null,{kind,card,version:version??null,id,section});
 const methods={
  listTemplates:merchantId=>read('cards.templateList',merchantId),
  getTemplate:(merchantId,templateId)=>read('cards.templateGet',merchantId,{templateId}),
  async saveTemplate(merchantId,templateId,body){const envelope=bus.newEnvelope(),id=templateId||bus.id(envelope,'template');await command('cards.templateSave',merchantId,{id,create:!templateId,value:rules.normalizeTemplate(body)});return methods.getTemplate(merchantId,id);},
  async refreshTemplate(merchantId,templateId){await command('cards.templateRefresh',merchantId,{id:templateId});return methods.getTemplate(merchantId,templateId);},
  deleteTemplate:(merchantId,id)=>command('cards.templateDelete',merchantId,{id}),
  previewCard:(merchantId,body)=>read('cards.preview',merchantId,{draft:rules.normalizeTemplate(body,{draft:true})}),
  readPublishedCard:(card,version)=>view('card',card,version),
  findPublishedProduct:(card,id,version)=>view('product',card,version,id),
  findPublishedSectionItem:(card,section,id,version)=>view('section',card,version,id,section),
  getCardContact:(card,token,expectedRevision=null)=>read('cards.contactGet',null,{card,visitor:visitor(token),expectedRevision}),
  async submitCardContact(card,token,{revision,submissionKey,answers,intentProductIds=[]}){
   const args={card,visitor:visitor(token),revision:typeof revision==='string'?revision:null,submissionKey:typeof submissionKey==='string'?submissionKey:null};
   const prepared=await read('cards.contactPrepare',null,args),normalized=createLeadRules().readAnswers(prepared.questions,answers,prepared.questionnaireSchemaVersion);
   if(!ids(intentProductIds))throw new MerchantStoreError('invalid_card_answers',400,'意向款式不正确。');
   await command('cards.contactSubmit',null,{...args,answers:normalized,intentProductIds,leadId:bus.id(bus.newEnvelope(),'lead')});
   return methods.getCardContact(card,token,revision);
  },
 };
 return Object.freeze({methods:Object.freeze(methods)});
}
