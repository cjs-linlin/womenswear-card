import { createHash } from 'node:crypto';
import { resolveUiConfig } from '../../local-ui-config.mjs';

export const DETAIL_SECTIONS = Object.freeze(['services', 'series', 'cases', 'qualifications']);
export const MAX_PRODUCT_SELECTION = 20000;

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

export const publicationIdentity = (snapshot, contact, questions, name) => canonicalJson([snapshot, contact, questions, name]);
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

export function resolvePublication(merchantId, template, { profile, contact, privateContact, categories, tagNames, sceneType, uiConfig }, listSelectedProducts) {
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
    uiConfig: resolveUiConfig(merchant.sceneType, merchant.uiConfig) };
  const snapshot = resolvePublication(merchant.id, template, context,
    (_merchantId, categoryId, _ids, limit) => {
      const selected = products.filter(product => product.categoryId === categoryId);
      return selected.slice(0, limit ?? selected.length);
    });
  return { snapshot, contact, questions: source.questions, cardName: template.name, dataVersion: merchant.dataVersion };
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
  const preferredImage = company.series.items[0]?.mediaIds[0] || company.cases.items[0]?.mediaIds[0] || products[0]?.mediaIds[0];
  return { id, name, companyName: company.name, productCount, moduleCount,
    coverMediaId: preferredImage || assets.find(asset => asset.kind === 'image')?.id || '', sentCount };
}

export function templateDetail(template, source, snapshot, sentCount) {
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
