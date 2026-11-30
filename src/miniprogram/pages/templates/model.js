const { request } = require('../../lib/api');
const { configuredModules } = require('../enterprise/model');

function templateModules(company, uiConfig) {
  return configuredModules(company, uiConfig).map(({ key, title }) => ({ key, label: title }));
}

function merchantCards(merchantId, token, path, options = {}) {
  return request('/api/merchants/' + encodeURIComponent(merchantId) + '/cards' + path, { ...options, token });
}

function cleanDraft(template) {
  return { name: template.name, sections: template.sections, categories: template.categories };
}

function changeCategory(draft, category) {
  const index = draft.categories.findIndex(item => item.categoryId === category.categoryId);
  const current = draft.categories[index];
  if (!current && !category.productIds.length && category.limit === null) return draft;
  if (current && current.limit === category.limit && current.productIds.length === category.productIds.length) {
    const picked = new Set(category.productIds);
    if (current.productIds.every(id => picked.has(id))) return draft;
  }
  const categories = [...draft.categories];
  if (current) categories[index] = category;
  else categories.push(category);
  return { ...draft, categories };
}

function categoryConfig(draft, categoryId) {
  return draft.categories.find(item => item.categoryId === categoryId) || { categoryId, limit: null, productIds: [] };
}

function selectorKey(categoryId) {
  return categoryId || 'uncategorized';
}

function selectionState(count, total) {
  if (count === 0) return '';
  return count === total ? 'checked' : 'mixed';
}

function confirmModal(options) {
  return new Promise(resolve => wx.showModal({
    ...options, success: ({ confirm }) => resolve(Boolean(confirm)), fail: () => resolve(false),
  }));
}

function openCardPreview(opener, options, events) {
  wx.navigateTo({
    url: '/pages/card/index?mode=preview', events,
    success: ({ eventChannel }) => eventChannel.emit('cardPreview', options),
    fail: () => opener.setData({ formError: '预览暂时无法打开，请重试。' }),
  });
}

function limitForm(scope, key, limit, unit) {
  return { scope, key, unit, mode: limit === null ? 'all' : 'max', value: limit === null ? '5' : String(limit), error: '' };
}

function submitLimit(form) {
  if (form.mode === 'all') return null;
  const value = String(form.value).trim();
  const limit = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('请输入有效的正整数。');
  }
  return limit;
}

module.exports = { templateModules, merchantCards, cleanDraft, changeCategory, categoryConfig, selectorKey, selectionState,
  confirmModal, openCardPreview, limitForm, submitLimit };
