import { createHash } from 'node:crypto';
import { resolveUiConfig, resolveUiConfigV2 } from '../../local-ui-config.mjs';

export const DETAIL_SECTIONS = Object.freeze(['services', 'series', 'cases', 'qualifications']);
export const MAX_PRODUCT_SELECTION = 20000;
export const HOME_SECTIONS = Object.freeze(['hero','business','categories','featured','factory','cooperation']);

export function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function maskPhone(phone) {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  return digits.length > 7 ? digits.slice(0, 3) + '****' + digits.slice(-4) : '****';
}

// Object key order is not a version change; display/question/option array order is.
export function canonicalJson(value) {
  const ordered = item => Array.isArray(item) ? item.map(ordered)
    : isObject(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, ordered(item[key])])) : item;
  return JSON.stringify(ordered(value));
}

export const publicationIdentity = (snapshot, contact, questions, name, questionnaireSchemaVersion) => canonicalJson(questionnaireSchemaVersion === undefined ? [snapshot, contact, questions, name] : [snapshot, contact, questions, name, questionnaireSchemaVersion]);
export const publicationFingerprint = identity => 'v2:' + createHash('sha256').update(identity).digest('hex');

export function createCardRules(StoreError) {
  function invalid(message) {
    throw new StoreError('invalid_card_selection', 400, message);
  }

  function ids(value, maximum, label) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > maximum
      || value.some((id) => typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id))) {
      invalid(label + '选择不正确。');
    }
    return [...new Set(value)];
  }

  function limit(value) {
    if (value === undefined || value === null) return null;
    if (!Number.isSafeInteger(value) || value < 1) invalid('展示上限必须为正整数。');
    return value;
  }

  function normalizeTemplate(body, { draft = false } = {}) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if ((!draft && !name) || name.length > 100 || (body.name !== undefined && typeof body.name !== 'string')) {
      invalid('模板名称必填，且不能超过 100 个字符。');
    }
    if (body.schemaVersion !== undefined && body.schemaVersion !== 2) invalid('模板版本不正确。');
    if (body.schemaVersion === 2) {
      if (Object.keys(body).some(key => !['schemaVersion','name','sections','publicGroupSelections','displayLimit'].includes(key))) invalid('模板字段不正确。');
      const raw = body.sections ?? {};
      if (!isObject(raw) || Object.keys(raw).some(key => !HOME_SECTIONS.includes(key))) invalid('首页模块选择不正确。');
      const sections = Object.fromEntries(HOME_SECTIONS.map(id => {
        const value = raw[id] ?? { selected: true };
        if (!isObject(value) || Object.keys(value).some(key => key !== 'selected') || typeof value.selected !== 'boolean' || id === 'hero' && !value.selected) invalid('首页模块选择不正确。');
        return [id, { selected: value.selected }];
      }));
      const groups = body.publicGroupSelections ?? [];
      if (!Array.isArray(groups) || groups.length > 3) invalid('对外分组选择不正确。');
      const publicGroupSelections = groups.map(group => {
        if (!isObject(group) || Object.keys(group).some(key => !['groupId','productIds'].includes(key)) || typeof group.groupId !== 'string' || !/^[\w-]{0,128}$/.test(group.groupId)) invalid('对外分组选择不正确。');
        return {groupId:group.groupId,productIds:ids(group.productIds,MAX_PRODUCT_SELECTION,'内容')};
      });
      if (new Set(publicGroupSelections.map(group => group.groupId)).size !== groups.length || publicGroupSelections.reduce((sum,group)=>sum+group.productIds.length,0)>MAX_PRODUCT_SELECTION) invalid('对外分组选择不正确。');
      return {schemaVersion:2,name,sections,publicGroupSelections,displayLimit:limit(body.displayLimit)};
    }
    const rawSections = body.sections === undefined ? {} : body.sections;
    if (!isObject(rawSections)) invalid('介绍页内容配置不正确。');
    const intro = rawSections.intro === undefined ? {} : rawSections.intro;
    if (!isObject(intro) || (intro.selected !== undefined && typeof intro.selected !== 'boolean')) {
      invalid('简介选择不正确。');
    }
  const sections = { intro: { selected: intro.selected === true } };
    for (const section of DETAIL_SECTIONS) {
      const group = rawSections[section] === undefined ? {} : rawSections[section];
      if (!isObject(group)) invalid('介绍页内容选择不正确。');
      sections[section] = { itemIds: ids(group.itemIds, 30, '介绍页'), limit: limit(group.limit) };
    }
    const rawCategories = body.categories === undefined ? [] : body.categories;
    if (!Array.isArray(rawCategories) || rawCategories.length > 2000) invalid('内容分类选择不正确。');
    const categories = rawCategories.map((group) => {
      if (!isObject(group) || typeof group.categoryId !== 'string' || !/^[\w-]{0,128}$/.test(group.categoryId)) {
        invalid('内容分类选择不正确。');
      }
      return { categoryId: group.categoryId, productIds: ids(group.productIds, MAX_PRODUCT_SELECTION, '内容'), limit: limit(group.limit) };
    });
    if (new Set(categories.map((group) => group.categoryId)).size !== categories.length) invalid('内容分类出现重复。');
    if (categories.reduce((sum, group) => sum + group.productIds.length, 0) > MAX_PRODUCT_SELECTION) {
      invalid('每张本地测试名片最多勾选 20000 项内容。');
    }
    return { name, sections, categories };
  }

  return Object.freeze({ ids, limit, normalizeTemplate });
}

export function availableSectionItems(profile, section) {
    if (!profile[section].enabled) return [];
    return profile[section].items.filter((item) => section !== 'qualifications' || item.mediaIds.length > 0);
  }

export function canShowIntro(profile, privateQr) {
    return profile.intro.enabled && (Boolean(profile.description) || profile.intro.mediaIds.some((id) => id !== privateQr));
  }

export function resolvePublication(merchantId, template, context, listSelectedProducts) {
    if (template.schemaVersion === 2) return resolveV2Publication(merchantId,template,context,listSelectedProducts);
    const { profile, contact, privateContact, categories, tagNames, sceneType, uiConfig } = context;
    const { name, englishName, slogan } = profile;
    const privateQr = privateContact.qrMediaId;
    const publicMedia = (ids) => ids.filter((id) => id !== privateQr);
    const showIntro = template.sections.intro.selected && canShowIntro(profile, privateQr);
    const company = {
      name, englishName, slogan,
      description: showIntro ? profile.description : '',
      intro: { enabled: showIntro, mediaIds: showIntro ? publicMedia(profile.intro.mediaIds) : [],
        ...(profile.intro.title === undefined ? {} : { title: profile.intro.title }) },
    };
    const usedMedia = new Set(company.intro.mediaIds);
    let moduleCount = 2 + Number(showIntro);
    for (const section of DETAIL_SECTIONS) {
      const { itemIds, limit: cap } = template.sections[section];
      const selected = new Set(itemIds);
      const available = availableSectionItems(profile, section)
        .filter((item) => selected.has(item.id))
        .map((item) => ({ ...item, mediaIds: publicMedia(item.mediaIds) }))
        .filter((item) => section !== 'qualifications' || item.mediaIds.length);
      const items = available.slice(0, cap ?? available.length);
      company[section] = { enabled: items.length > 0, items,
        ...(profile[section].title === undefined ? {} : { title: profile[section].title }) };
      moduleCount += Number(items.length > 0);
      for (const item of items) for (const id of item.mediaIds) usedMedia.add(id);
    }

    const assetMap = new Map(profile.assets.map((asset) => [asset.id, asset]));
    const products = [];
    const selections = new Map(template.categories.map((group) => [group.categoryId, group]));
    for (const category of categories) {
      const selection = selections.get(category.id);
      if (!selection?.productIds.length) continue;
      const selected = listSelectedProducts(merchantId, category.id, selection.productIds, selection.limit);
      for (const product of selected) {
        const { id, name, sku, description, categoryId, tagIds, assets } = product;
        const mediaIds = publicMedia(product.mediaIds);
        if (!mediaIds.length) continue;
        for (const asset of assets) {
          if (asset.id === privateQr) continue;
          assetMap.set(asset.id, asset);
          usedMedia.add(asset.id);
        }
        products.push({
          id, name, sku, description, categoryId, categoryName: category.name, mediaIds,
          tagNames: tagIds.map((tagId) => tagNames.get(tagId)).filter(Boolean),
        });
      }
    }
    const assets = [...usedMedia].map((id) => {
      const { sourceMediaId, ...asset } = assetMap.get(id);
      return asset;
    });
    return { company, products, contact, assets, productCount: products.length, moduleCount, sceneType, uiConfig };
  }


// Bounded source DTO is assembled in one SQL snapshot. Product order and limits
// have already been applied per category by Content's private source helper.
export function snapshotFromSource(template, source) {
  const { profile, contact, categories, tags, products, merchant } = source;
  const context = { profile, privateContact: contact, contact: { maskedPhone: maskPhone(contact.phone), locked: true },
    categories, tagNames: new Map(tags.map(tag => [tag.id, tag.name])), sceneType: merchant.sceneType,
    uiConfig: template.schemaVersion === 2 ? resolveUiConfigV2(merchant.sceneType,merchant.uiConfig) : resolveUiConfig(merchant.sceneType, merchant.uiConfig), home:source.home, homeAssets:source.homeAssets ?? profile.assets };
  const snapshot = resolvePublication(merchant.id, template, context,
    (_merchantId, categoryId, _ids, limit) => {
      const selected = products.filter(product => (template.schemaVersion === 2 || product.categoryId === categoryId) && _ids.includes(product.id));
      return selected.slice(0, limit ?? selected.length);
    });
  return { snapshot, contact, questions: source.questions, cardName: template.name, dataVersion: merchant.dataVersion, ...(source.questionnaireSchemaVersion === undefined ? {} : {questionnaireSchemaVersion:source.questionnaireSchemaVersion}) };
}

export function publicProjection(snapshot, privateContact) {
  return { ...snapshot, contact: snapshot.uiConfig.contact.questionnaireMode === 'required'
    ? snapshot.contact : { ...privateContact, maskedPhone: maskPhone(privateContact.phone), locked: false } };
}

export function pickerSearch(query) {
  return { categoryId: query.categoryId ?? '', q: query.q, page: query.page, limit: query.limit };
}

export function templateSummary(template, snapshot, sentCount) {
  const { name, id } = template;
  const { company, products, assets, productCount, moduleCount } = snapshot;
  const preferredImage = company.series?.items[0]?.mediaIds[0] || company.cases?.items[0]?.mediaIds[0] || products[0]?.mediaIds[0];
  return { id, name, companyName: company.name, productCount, moduleCount,
    coverMediaId: preferredImage || assets.find(asset => asset.kind === 'image')?.id || '', sentCount };
}

export function templateDetail(template, source, snapshot, sentCount) {
  if (template.schemaVersion === 2) return {...templateSummary(template,snapshot,sentCount),schemaVersion:2,sections:template.sections,publicGroupSelections:template.publicGroupSelections,displayLimit:template.displayLimit,publicGroups:snapshot.publicGroups,showTabs:snapshot.showTabs};
  const sections = { intro: { selected: template.sections.intro.selected && canShowIntro(source.profile, source.contact.qrMediaId) } };
  for (const section of DETAIL_SECTIONS) {
    const selected = new Set(template.sections[section].itemIds);
    const itemIds = availableSectionItems(source.profile, section).filter(item => selected.has(item.id)).map(item => item.id);
    sections[section] = { itemIds, limit: template.sections[section].limit };
  }
  const categoryIds = new Set(source.categories.map(item => item.id));
  const categories = template.categories.filter(entry => categoryIds.has(entry.categoryId)).map(entry => ({ ...entry,
    productIds: source.products.filter(product => product.categoryId === entry.categoryId).map(product => product.id) }));
  return { ...templateSummary(template, snapshot, sentCount), sections, categories };
}


export function collectPublicMediaIds(value, result = new Set()) {
  if (Array.isArray(value)) for (const item of value) collectPublicMediaIds(item,result);
  else if (isObject(value)) for (const [key,item] of Object.entries(value)) {
    if (key === 'mediaIds' && Array.isArray(item)) { for (const id of item) if(typeof id === 'string') result.add(id); }
    else if (['mediaId','videoMediaId','coverMediaId','posterMediaId'].includes(key) && typeof item === 'string' && item) result.add(item);
    else if (typeof item === 'object') collectPublicMediaIds(item,result);
  }
  return result;
}

export function resolveV2Publication(merchantId, template, context, listSelectedProducts) {
  const {profile,privateContact,contact,tagNames,sceneType,uiConfig} = context;
  const home = context.home ?? {schemaVersion:2,moduleOrder:HOME_SECTIONS,modules:{}};
  const moduleOrder = (home.moduleOrder ?? HOME_SECTIONS).filter(id => HOME_SECTIONS.includes(id));
  const modules = Object.fromEntries(moduleOrder.filter(id => id === 'hero' || template.sections[id]?.selected && home.modules?.[id]?.enabled !== false)
    .map(id => [id, stripPrivateQr(home.modules?.[id] ?? {enabled:true},privateContact.qrMediaId)]));
  const company = {name:profile.name,englishName:profile.englishName,slogan:profile.slogan,home:{schemaVersion:2,moduleOrder:Object.keys(modules),modules,...(home.legacy ? {legacy:publicLegacy(home.legacy,template,modules,privateContact.qrMediaId)} : {})}};
  const configured = (uiConfig.catalogPublicGroups ?? []).filter(group=>group.enabled).sort((a,b)=>a.order-b.order);
  const groups = configured.length ? configured : [{id:'',name:'未分组',enabled:true,order:0}];
  const selections = new Map(template.publicGroupSelections.map(group=>[group.groupId,group.productIds]));
  const selectedIds = [...new Set(groups.flatMap(group=>selections.get(group.id) ?? []))];
  const candidates = listSelectedProducts(merchantId,null,selectedIds,null);
  const byId = new Map(candidates.filter(product=>!product.archived && !product.deletedAt && !product.deleted_at).map(product=>[product.id,product]));
  const products = [], used = new Set(), privateQr = privateContact.qrMediaId;
  const assetMap = new Map([...(context.homeAssets ?? []),...profile.assets].map(asset=>[asset.id,asset]));
  for (const group of groups) for (const id of selections.get(group.id) ?? []) {
    if (used.has(id) || template.displayLimit !== null && products.length >= template.displayLimit) continue;
    const product = byId.get(id); if (!product) continue;
    const mediaIds = product.mediaIds.filter(id=>id!==privateQr); if (!mediaIds.length) continue;
    used.add(id);
    for(const asset of product.assets ?? []) assetMap.set(asset.id,asset);
    products.push({id:product.id,name:product.name,sku:product.sku,description:product.description,categoryId:product.categoryId ?? '',categoryName:group.name,mediaIds,tagNames:product.tagIds.map(id=>tagNames.get(id)).filter(Boolean)});
  }
  const publicGroups = groups.map(group=>({id:group.id,name:group.name,productIds:(selections.get(group.id) ?? []).filter(id=>used.has(id))})).filter(group=>group.productIds.length);
  const mediaIds = collectPublicMediaIds(company);
  for(const product of products) for(const id of product.mediaIds) mediaIds.add(id);
  mediaIds.delete(privateQr);
  const assets = [...mediaIds].sort().map(id=>assetMap.get(id)).filter(Boolean).map(({sourceMediaId,...asset})=>asset);
  return {schemaVersion:2,company,products,contact,assets,productCount:products.length,moduleCount:2+Object.keys(modules).length,sceneType,uiConfig,publicGroups,showTabs:publicGroups.length>1};
}

export function publicLegacy(legacy,template,modules,privateQr) {
  const mapping={description:'hero',intro:'hero',services:'business',series:'featured',cases:'factory',qualifications:'cooperation'};
  const clean=value=>stripPrivateQr(value,privateQr);
  return Object.fromEntries(Object.entries(legacy).filter(([key,value])=>mapping[key] && Object.hasOwn(modules,mapping[key]) && (key==='description'||value?.enabled!==false)).map(([key,value])=>[key,clean(value)]));
}

export function stripPrivateQr(value,privateQr) {
 return Array.isArray(value)?value.map(item=>stripPrivateQr(item,privateQr)):isObject(value)?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,key==='mediaIds'&&Array.isArray(item)?item.filter(id=>id!==privateQr):stripPrivateQr(item,privateQr)])):value;
}
