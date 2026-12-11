import { MerchantStoreError } from '../errors.mjs';

export const CONTENT_MODULES = Object.freeze({ services: 9, series: 20, cases: 20, qualifications: 1 });
const QUESTION_TYPES = new Set(['select', 'multiple', 'textarea', 'text']);
export const DEFAULT_QUESTIONS = [
  { id: 'businessType', title: '来访目的', type: 'select', required: true, placeholder: '请选择来访目的', options: ['了解资料', '交流沟通', '分享建议', '其他'] },
  { id: 'requirement', title: '留言内容', type: 'textarea', required: true, placeholder: '写下想交流的内容', options: [] },
  { id: 'quantity', title: '补充信息', type: 'text', required: false, placeholder: '选填', options: [] },
  { id: 'contact', title: '联系方式', type: 'text', required: false, placeholder: '手机号或微信号', options: [] },
];

export function initialProfile() {
  return {
    englishName: '', slogan: '', intro: { enabled: true, mediaIds: [] },
    services: { enabled: true, items: [] }, series: { enabled: true, items: [] },
    cases: { enabled: false, items: [] }, qualifications: { enabled: false, items: [] },
  };
}

// The SQLite and PostgreSQL adapters share only pure input rules. UUID creation
// is injected so a PostgreSQL envelope can reproduce missing item/question IDs.
export function createContentRules({ StoreError = MerchantStoreError, makeId = () => { throw new TypeError('缺少条目 ID 生成器。'); } } = {}) {
  const invalid = message => { throw new StoreError('invalid_input', 400, message); };
  function text(value, maximum, label, required = false) {
    if (value === undefined || value === null) value = '';
    if (typeof value !== 'string') invalid(`${label}需要是文字。`);
    const trimmed = value.trim();
    if (required && !trimmed) invalid(`请输入${label}。`);
    if (trimmed.length > maximum) invalid(`${label}不能超过 ${maximum} 字。`);
    return trimmed;
  }
  function flag(value, label, fallback) {
    if (value === undefined) return fallback;
    if (typeof value !== 'boolean') invalid(`${label}状态不正确。`);
    return value;
  }
  function inputObject(value, fallback, label) {
    if (value === undefined || value === null) return fallback;
    if (typeof value !== 'object' || Array.isArray(value)) invalid(`${label}格式不正确。`);
    return value;
  }
  function id(value, label, required = true) {
    const normalized = text(value, 128, label, required);
    if (normalized && !/^[\w-]+$/.test(normalized)) invalid(`${label}不正确。`);
    return normalized;
  }
  function ids(value = [], maximum, label, required = false) {
    if (!Array.isArray(value) || value.length > maximum || (required && !value.length)) {
      invalid(required ? `请选择 1 至 ${maximum} 项${label}。` : `${label}最多可选 ${maximum} 项。`);
    }
    const entries = value.map(valueId => id(valueId, label));
    if (new Set(entries).size !== entries.length) invalid(`${label}存在重复项。`);
    return entries;
  }
  function moduleTitle(module) {
    if (module.title === undefined) return {};
    if (typeof module.title !== 'string') invalid('栏目标题需要是文字。');
    const title = module.title.trim();
    if (Array.from(title).length > 20) invalid('栏目标题不能超过 20 字。');
    return { title };
  }
  function contentItems(module, maximumImages, section = 'item') {
    const { items = [] } = module;
    if (!Array.isArray(items) || items.length > 30) invalid('每个模块最多保存 30 个条目。');
    const result = items.map((item, index) => ({
      id: id(item?.id, '条目', false) || makeId(`${section}:${index}`),
      title: text(item?.title, 100, '条目名称', true),
      description: text(item?.description, 1000, '条目说明'),
      mediaIds: ids(item?.mediaIds, maximumImages, '图片'),
    }));
    if (new Set(result.map(item => item.id)).size !== result.length) invalid('模块条目存在重复项。');
    return result;
  }
  function profile(body) {
    const defaults = initialProfile();
    const name = text(body.name, 100, '名称', true);
    const description = text(body.description, 1000, '简介');
    const intro = inputObject(body.intro, defaults.intro, '简介');
    const details = {
      englishName: text(body.englishName, 100, '英文名称'), slogan: text(body.slogan, 160, '简短介绍'),
      intro: { enabled: flag(intro.enabled, '简介', true), mediaIds: ids(intro.mediaIds, 20, '简介媒体'), ...moduleTitle(intro) },
    };
    for (const [key, maximum] of Object.entries(CONTENT_MODULES)) {
      const module = inputObject(body[key], defaults[key], '栏目');
      details[key] = { enabled: flag(module.enabled, '栏目启用', defaults[key].enabled), items: contentItems(module, maximum, key), ...moduleTitle(module) };
    }
    return { name, description, ...details };
  }
  function contact(body) {
    const result = {
      name: text(body.name, 100, '联系人'), phone: text(body.phone, 40, '联系电话', true),
      address: text(body.address, 240, '地址'), qrMediaId: id(body.qrMediaId, '联系二维码', false),
    };
    if (body.schemaVersion !== undefined && body.schemaVersion !== 2) invalid('联系方式版本不正确。');
    if (body.schemaVersion === 2) { result.schemaVersion = 2; result.wechatId = text(body.wechatId, 80, '微信号'); }
    if (!/^(?=.*\d)[0-9+()\-\s]+$/.test(result.phone)) invalid('请输入有效的联系电话。');
    return result;
  }
  function questionnaire(body) {
    const v2 = body.schemaVersion === 2;
    if (body.schemaVersion !== undefined && !v2) invalid('问卷版本不正确。');
    if (!Array.isArray(body.questions) || !body.questions.length || body.questions.length > 20) invalid('问卷需要 1 至 20 道题目。');
    const questions = body.questions.map((question, index) => {
      const questionId = id(question?.id, '题目 ID', false) || makeId(`question:${index}`);
      const type = question?.type;
      if (!QUESTION_TYPES.has(type)) invalid('请选择有效的题型。');
      let options = [];
      if (type === 'select' || type === 'multiple') {
        if (!Array.isArray(question.options) || !question.options.length || question.options.length > 30) invalid('选择题需要 1 至 30 个选项。');
        options = question.options.map(option => text(option, 80, '选项', true));
        if (new Set(options).size !== options.length) invalid('选择题选项存在重复。');
      }
      return { id: questionId, title: text(question.title, 100, '题目名称', true), type,
        required: questionId === 'contact' && !v2 ? false : flag(question.required, '必填', false),
        ...(v2 ? { visible: flag(question.visible, '显示', true) } : {}),
        placeholder: text(question.placeholder, 160, '输入提示'), options };
    });
    if (new Set(questions.map(question => question.id)).size !== questions.length) invalid('题目 ID 存在重复。');
    if (v2 && !questions.some(question => question.id === 'contact' && question.type === 'text' && question.required && question.visible)) invalid('新问卷必须包含显示且必填的联系方式。');
    return v2 ? { schemaVersion: 2, questions } : { questions };
  }
  function company(input) {
    const name = requiredText(input?.name, 100, '名称');
    const description = input.description === undefined ? '' : input.description;
    if (typeof description !== 'string' || description.length > 1000) invalid('简介必须为字符串，且不能超过 1000 个字符。');
    return { name, description };
  }
  function requiredText(value, maximum, label) {
    const normalized = typeof value === 'string' ? value.trim() : '';
    if (!normalized || normalized.length > maximum) invalid(`${label}不能为空，且不能超过 ${maximum} 个字符。`);
    return normalized;
  }
  function product(body) {
    if (body.schemaVersion !== undefined && body.schemaVersion !== 2) invalid('产品版本不正确。');
    if (body.schemaVersion === 2 && body.categoryId) invalid('新版本仅支持标签。');
    return { name: text(body.name, 100, '内容名称', true), sku: text(body.sku, 80, '编号'),
      description: text(body.description, 1000, '内容说明'), categoryId: id(body.categoryId, '分类', false) || null,
      tagIds: ids(body.tagIds, 30, '标签'), mediaIds: ids(body.mediaIds, 9, '内容图片', true) };
  }
  function queryNumber(value, fallback, maximum, label) {
    if (value === undefined || value === null || value === '') return fallback;
    const number = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < 1 || number > maximum) invalid(`${label}不正确。`);
    return number;
  }
  function filter(query, { exactCategory = false, productIds } = {}) {
    return { keyword: text(query.q, 100, '关键词'), categoryId: id(query.categoryId, '分类', false),
      tagId: id(query.tagId, '标签', false), archived: query.archived === '1', exactCategory: Boolean(exactCategory), productIds: productIds === undefined ? null : productIds === null ? [] : productIds };
  }
  function termName(type, value) { return text(value, 40, `${type === 'categories' ? '分类' : '标签'}名称`, true); }
  return Object.freeze({ invalid, text, flag, inputObject, id, ids, moduleTitle, contentItems, profile, contact, questionnaire,
    company, requiredText, product, queryNumber, filter, termName });
}
