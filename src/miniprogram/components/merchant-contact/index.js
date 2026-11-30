const { request } = require('../../lib/api');
const { createMediaQueue, downloadMedia } = require('../../lib/media');
const { isChoiceQuestion, selectedOptions, checkboxOptions, hasAnswer, questionMenuMethods } = require('../../lib/questionnaire');
const { resolveUiConfig } = require('../../lib/ui-config');

const questionTypes = [
  { id: 'select', label: '单选' },
  { id: 'multiple', label: '多选' },
  { id: 'text', label: '填空' },
];
const defaultQuestionIds = new Set(['businessType', 'requirement', 'quantity', 'contact']);
const maxQuestions = 20;
const maxOptions = 30;
const modeTitles = {
  editContact: '编辑联系方式',
  editQuestions: '编辑联系问卷',
  notification: '留言通知',
};

function contactDraft(contact) {
  return { name: contact.name || '', phone: contact.phone || '', address: contact.address || '', qrMediaId: contact.qrMediaId || '' };
}

function prepareQuestions(questions) {
  return questions.map((question) => ({
    ...question,
    options: [...question.options],
    removable: !defaultQuestionIds.has(question.id),
  }));
}

Component({
  options: { styleIsolation: 'apply-shared' },

  properties: {
    merchantId: String,
    sessionToken: String,
    company: Object,
    uiConfig: Object,
  },

  data: {
    resolvedUiConfig: resolveUiConfig(),
    mode: 'browse', loading: true, saving: false, uploading: false,
    mediaJobs: [], mediaChoosing: false,
    error: '', draftError: '', feedback: '', qrSrc: '', draftQrSrc: '', qrError: '',
    contact: null, draft: {}, questions: [], draftQuestions: [],
    questionTypes, maxQuestions, maxOptions, activeQuestion: 0,
    previewValues: {}, previewSubmitted: false,
    previewQuestionsList: [], previewOpen: false, previewError: '', questionMenu: null,
  },

  lifetimes: {
    attached() {
      this.live = true;
      this.loadContact();
    },
    detached() { this.live = false; this.mediaQueue?.dispose(); },
  },

  observers: {
    uiConfig(value) { this.setData({ resolvedUiConfig: resolveUiConfig(undefined, value) }); },
    mode(value) {
      if (value === 'browse') {
        this.mediaQueue?.dispose();
        this.mediaQueue = null;
        this.setData({ uploading: false, mediaChoosing: false, mediaJobs: [] });
      }
      if (this.live) this.triggerEvent('editstate', { active: value !== 'browse', title: modeTitles[value] || '' });
    },
  },

  methods: {
    ...questionMenuMethods,

    endpoint(kind, options = {}) {
      return request(`/api/merchants/${encodeURIComponent(this.data.merchantId)}/company/${kind}`, {
        token: this.data.sessionToken, ...options,
      });
    },

    accessError(error) {
      if (error.status !== 401 && error.status !== 403) return false;
      this.triggerEvent('accesserror', { status: error.status, message: error.message });
      return true;
    },

    async loadContact() {
      this.setData({ loading: true, error: '', qrError: '' });
      try {
        const [profile, survey] = await Promise.all([this.endpoint('contact'), this.endpoint('questionnaire')]);
        if (!this.live) return;
        this.setData({ contact: contactDraft(profile), qrSrc: '', questions: survey.questions });
        if (profile.qrMediaId) {
          try {
            const qrSrc = await downloadMedia(this.data.merchantId, this.data.sessionToken, profile.qrMediaId);
            if (this.live) this.setData({ qrSrc });
          } catch (error) {
            if (this.live && !this.accessError(error)) this.setData({ qrError: '无法读取二维码，请重新加载。' });
          }
        }
      } catch (error) {
        if (this.live && !this.accessError(error)) this.setData({ error: error.message });
      } finally {
        if (this.live) this.setData({ loading: false });
      }
    },

    editContact() {
      this.setData({ mode: 'editContact', draft: { ...this.data.contact }, draftQrSrc: this.data.qrSrc, draftError: '', feedback: '' });
    },

    editQuestions() {
      this.setData({ mode: 'editQuestions', draftQuestions: prepareQuestions(this.data.questions), activeQuestion: 0, draftError: '', feedback: '' });
    },

    inputContact(event) {
      const field = event.currentTarget.dataset.field;
      this.setData({ [`draft.${field}`]: event.detail.value, draftError: '' });
    },

    async selectQr() {
      if (this.data.saving || this.data.uploading) return;
      if (this.data.mediaJobs.length) { this.setData({ draftError: '请先重试或移除未完成的文件。' }); return; }
      this.setData({ draftError: '' });
      if (!this.mediaQueue) this.mediaQueue = createMediaQueue({
        merchantId: this.data.merchantId, token: this.data.sessionToken,
        onChange: state => { if (this.live) this.setData({ uploading: state.choosing || state.uploading, mediaChoosing: state.choosing, mediaJobs: state.jobs }); },
        onUploaded: media => { if (this.live) this.setData({ 'draft.qrMediaId': media.id, draftQrSrc: media.src }); },
        onError: error => { if (this.live && !this.accessError(error)) this.setData({ draftError: error.message }); },
      });
      return this.mediaQueue.choose('image');
    },

    retryMediaUpload(event) { this.setData({ draftError: '' }); return this.mediaQueue?.retry(event.detail.id); },
    removeMediaUpload(event) { this.mediaQueue?.remove(event.detail.id); this.setData({ draftError: '' }); },
    cancelMediaUpload(event) { this.mediaQueue?.cancel(event.detail.id); },
    cancelMediaSelection() { this.mediaQueue?.cancelSelection(); },

    removeQr() { this.setData({ 'draft.qrMediaId': '', draftQrSrc: '' }); },

    showQrError() { this.setData({ qrSrc: '', qrError: '无法显示二维码，请重试或重新上传。' }); },

    previewQr(event) {
      const src = event.currentTarget.dataset.src;
      if (src) wx.previewImage({ urls: [src], current: src });
    },

    copyPhone() {
      const number = this.data.contact.phone;
      if (number) wx.setClipboardData({ data: number });
    },

    callPhone() {
      const number = this.data.contact.phone;
      if (number) wx.makePhoneCall({ phoneNumber: number });
    },

    async saveContact() {
      if (this.data.mediaJobs.length) { this.setData({ draftError: '请先重试或移除未完成的文件。' }); return; }
      if (this.data.saving || this.data.uploading) return;
      if (!this.data.draft.phone.trim()) {
        this.setData({ draftError: '请输入联系电话。' });
        return;
      }
      this.setData({ saving: true, draftError: '' });
      try {
        const profile = await this.endpoint('contact', { method: 'PUT', data: this.data.draft });
        if (this.live) this.setData({
          contact: contactDraft(profile), qrSrc: this.data.draftQrSrc, qrError: '',
          mode: 'browse', feedback: '联系资料已保存。',
        });
      } catch (error) {
        if (this.live && !this.accessError(error)) this.setData({ draftError: error.message });
      } finally {
        if (this.live) this.setData({ saving: false });
      }
    },

    selectQuestionTab(event) {
      this.setData({ activeQuestion: Number(event.currentTarget.dataset.index), draftError: '' });
    },

    addQuestion() {
      const { draftQuestions, saving } = this.data;
      if (saving || draftQuestions.length >= maxQuestions) return;
      const id = 'question-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
      const question = { id, title: '', type: 'text', required: false, placeholder: '', options: [], removable: true };
      this.setData({ draftQuestions: [...draftQuestions, question], activeQuestion: draftQuestions.length, draftError: '' });
    },

    removeQuestion() {
      const { draftQuestions, activeQuestion, saving } = this.data;
      if (saving || draftQuestions.length <= 1 || !draftQuestions[activeQuestion]?.removable) return;
      const next = draftQuestions.filter((_, index) => index !== activeQuestion);
      this.setData({ draftQuestions: next, activeQuestion: Math.min(activeQuestion, next.length - 1), draftError: '' });
    },

    inputQuestion(event) {
      const { index, field } = event.currentTarget.dataset;
      this.setData({ [`draftQuestions[${index}].${field}`]: event.detail.value, draftError: '' });
    },

    changeQuestionType(event) {
      const { index, type } = event.currentTarget.dataset;
      const question = this.data.draftQuestions[index];
      if (!question || !questionTypes.some((kind) => kind.id === type)) return;
      const nextType = type === 'text' && question.type === 'textarea' ? 'textarea' : type;
      const options = isChoiceQuestion(nextType) && !question.options.length ? [''] : question.options;
      this.setData({ [`draftQuestions[${index}]`]: { ...question, type: nextType, options }, draftError: '' });
    },

    changeRequired(event) {
      const { index } = event.currentTarget.dataset;
      if (this.data.draftQuestions[index].id === 'contact') return;
      this.setData({ [`draftQuestions[${index}].required`]: event.detail.value });
    },

    inputOption(event) {
      const { index, option } = event.currentTarget.dataset;
      this.setData({ [`draftQuestions[${index}].options[${option}]`]: event.detail.value, draftError: '' });
    },

    changeOptions(event) {
      const { index, option } = event.currentTarget.dataset;
      const options = [...this.data.draftQuestions[index].options];
      if (option === undefined && options.length < maxOptions) options.push('');
      else if (option !== undefined) options.splice(Number(option), 1);
      this.setData({ [`draftQuestions[${index}].options`]: options, draftError: '' });
    },

    validatedDraftQuestions() {
      const questions = this.data.draftQuestions.map(({ removable, ...question }) => ({
        ...question,
        title: question.title.trim(),
        options: isChoiceQuestion(question.type) ? question.options.map((option) => option.trim()).filter(Boolean) : [],
      }));
      const invalid = questions.findIndex((question) => !question.title
        || (isChoiceQuestion(question.type) && (!question.options.length || new Set(question.options).size !== question.options.length)));
      if (invalid !== -1) {
        this.setData({
          activeQuestion: invalid,
          draftError: '请填写题目名称，并为选择题添加至少一个不重复的选项。',
        });
        return null;
      }
      return questions;
    },

    async saveQuestions() {
      if (this.data.saving) return;
      const questions = this.validatedDraftQuestions();
      if (!questions) return;
      this.setData({ saving: true, draftError: '' });
      try {
        const saved = await this.endpoint('questionnaire', { method: 'PUT', data: { questions } });
        if (this.live) {
          this.setData({ questions: saved.questions, mode: 'browse', feedback: '问卷设置已保存。' });
        }
      } catch (error) {
        if (this.live && !this.accessError(error)) this.setData({ draftError: error.message });
      } finally {
        if (this.live) this.setData({ saving: false });
      }
    },

    previewQuestions() {
      this.openQuestionPreview(this.data.questions);
    },

    previewDraftQuestions() {
      const questions = this.validatedDraftQuestions();
      if (questions) this.openQuestionPreview(questions);
    },

    openQuestionPreview(questions) {
      this.setData({
        previewOpen: true,
        previewQuestionsList: questions.map((question) => question.type === 'multiple'
          ? { ...question, checkboxOptions: checkboxOptions(question.options, []) }
          : question),
        previewValues: {}, previewError: '', previewSubmitted: false, questionMenu: null,
      });
    },

    closeQuestionPreview() { this.setData({ previewOpen: false, questionMenu: null }); },

    openQuestionMenu(event) {
      const { previewOpen, previewQuestionsList, previewValues } = this.data;
      if (!previewOpen) return;
      const { id } = event.currentTarget.dataset;
      this.showQuestionMenu(previewQuestionsList.find(question => question.id === id), previewValues[id]);
    },

    previewAnswer(event) {
      this.applyQuestionChoice(event.currentTarget.dataset.id, event.detail.value);
    },

    applyQuestionChoice(id, value) {
      if (typeof value !== 'string') return;
      this.setData({ [`previewValues.${id}`]: value, previewError: '', previewSubmitted: false });
    },

    previewMultiple(event) {
      const { index } = event.currentTarget.dataset;
      const question = this.data.previewQuestionsList[index];
      if (question?.type !== 'multiple') return;
      const value = selectedOptions(question.options, event.detail.value);
      this.setData({
        [`previewValues.${question.id}`]: value,
        [`previewQuestionsList[${index}].checkboxOptions`]: checkboxOptions(question.options, value),
        previewError: '',
        previewSubmitted: false,
      });
    },

    submitPreview() {
      const { previewQuestionsList, previewValues, questionMenu } = this.data;
      if (questionMenu) return;
      const missing = previewQuestionsList.find(question => question.required && !hasAnswer(previewValues[question.id]));
      this.setData({
        previewError: missing ? `请填写「${missing.title}」。` : '',
        previewSubmitted: !missing,
      });
    },

    openNotification() { this.setData({ mode: 'notification', feedback: '' }); },

    notificationAccessError(event) { this.accessError(event.detail); },

    goBack() {
      if (this.data.questionMenu) return this.closeQuestionMenu();
      if (this.data.previewOpen) {
        this.closeQuestionPreview();
      } else if (this.data.mode === 'notification') {
        this.selectComponent('#merchant-notification')?.done();
      } else {
        this.closeContactMode();
      }
    },

    closeContactMode() {
      if (this.data.saving || this.data.uploading) return;
      const { mode, draft, contact, draftQuestions, questions } = this.data;
      const unsaved = (mode === 'editContact' && JSON.stringify(draft) !== JSON.stringify(contact))
        || (mode === 'editQuestions' && JSON.stringify(draftQuestions) !== JSON.stringify(prepareQuestions(questions)));
      if (!unsaved) {
        this.setData({ mode: 'browse', draftError: '' });
        return;
      }
      wx.showModal({
        title: '放弃修改？', content: '返回后将继续使用上次保存的内容。',
        confirmText: '放弃修改', cancelText: '继续编辑',
        success: ({ confirm }) => { if (confirm && this.live) this.setData({ mode: 'browse', draftError: '' }); },
      });
    },
  },
});
