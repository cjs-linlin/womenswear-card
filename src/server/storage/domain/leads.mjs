import { MerchantStoreError } from '../errors.mjs';

export const LOCAL_CONTACT_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ANSWER_LENGTH = 1000;

export function contactProjection({ revision, questions, maskedPhone, contact, uiConfig }, unlocked) {
  return {
    revision,
    questions: uiConfig.contact.questionnaireMode === 'off' ? [] : questions,
    contact: unlocked
      ? { locked: false, maskedPhone, ...contact }
      : { locked: true, maskedPhone },
  };
}


export function createLeadRules({ StoreError = MerchantStoreError } = {}) {
  function readAnswers(questions, value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new StoreError('invalid_card_answers', 400, '请填写留言内容。');
    }
    const supported = new Set(questions.map(({ id }) => id));
    if (Object.keys(value).some((id) => !supported.has(id))) {
      throw new StoreError('invalid_card_answers', 400, '答案中有当前问卷未包含的题目。');
    }
    const normalized = [];
    for (const question of questions) {
      const { id, title, type, required, options } = question;
      let answer;
      if (type === 'multiple') {
        const selected = Object.hasOwn(value, id) ? value[id] : [];
        if (!Array.isArray(selected) || selected.length > options.length
          || new Set(selected).size !== selected.length || selected.some((option) => !options.includes(option))) {
          throw new StoreError('invalid_card_option', 400, '请从「' + title + '」的可用选项中选择。');
        }
        answer = options.filter((option) => selected.includes(option));
      } else {
        const text = Object.hasOwn(value, id) ? value[id] : '';
        if (typeof text !== 'string' || text.length > MAX_ANSWER_LENGTH) {
          throw new StoreError('invalid_card_answer', 400, '请检查「' + title + '」的内容，最多可填写 1000 字。');
        }
        answer = text.trim();
        if (type === 'select' && answer && !options.includes(answer)) {
          throw new StoreError('invalid_card_option', 400, '请从「' + title + '」的可用选项中选择。');
        }
      }
      if (!answer.length) {
        if (required && id !== 'contact') throw new StoreError('card_answer_required', 400, '请填写「' + title + '」。');
        continue;
      }
      normalized.push([id, answer]);
    }
    return Object.fromEntries(normalized);
  }


  return Object.freeze({ readAnswers });
}
