const { uiActionMethods } = require('../../lib/ui-action');
const { request } = require('../../lib/api');
const { createMediaQueue, downloadMedia } = require('../../lib/media');
const { isChoiceQuestion, selectedOptions, checkboxOptions, hasAnswer, visibleQuestions, orderedQuestions, questionMenuMethods } = require('../../lib/questionnaire');
const { readConfig, getContact, saveContactMode } = require('../../lib/ui2-api');
const { resolveUiConfig } = require('../../lib/ui-config');
const { uiDialogData, uiDialogMethods, showModal } = require('../../lib/ui-dialog');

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
  return { name: contact.name || '', phone: contact.phone || '', address: contact.address || '', qrMediaId: contact.qrMediaId || '', wechatId: contact.wechatId || '' };
}

function prepareQuestions(questions) {
  return questions.map((question) => ({
    ...question,
    options: [...(question.options || [])],
    removable: !defaultQuestionIds.has(question.id),
  }));
}

function editableQuestions(questions) {
  const result = prepareQuestions(questions).map(question => ({ ...question, visible: question.visible !== false }));
  if (!result.some(question => question.id === 'customerName')) result.splice(1, 0, { id: 'customerName', title: '客户称呼', type: 'text', required: false, visible: true, options: [], placeholder: '怎么称呼您', removable: false });
  if (!result.some(question => question.id === 'company')) result.push({ id: 'company', title: '公司 / 店铺名', type: 'text', required: false, visible: false, options: [], placeholder: '公司或店铺名称', removable: false });
  if (!result.some(question => question.id === 'contact')) result.push({ id: 'contact', title: '手机 / 微信号', type: 'text', required: true, visible: true, options: [], placeholder: '手机号或微信号', removable: false });
  return orderedQuestions(result).map(question => question.id === 'contact' ? { ...question, type: 'text', required: true, visible: true, removable: false, options: [] } : question);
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
    ...uiDialogData,
    resolvedUiConfig: resolveUiConfig(),
    mode: 'browse', loading: true, saving: false, uploading: false,
    mediaJobs: [], mediaChoosing: false,
    error: '', draftError: '', feedback: '', qrSrc: '', draftQrSrc: '', qrError: '',
    contact: null, draft: {}, questions: [], draftQuestions: [],
    schemaVersion: 2, questionnaireSchemaVersion: 1, dataVersion: 0, contactCardView: { locked: false },
    draftMode: 'required', savedMode: 'required', purposeTagsOpen: false, tagDraft: '', tagOptions: [], tagError: '',
    questionTypes, maxQuestions, maxOptions, activeQuestion: 0,
    previewValues: {}, previewSubmitted: false,
    previewQuestionsList: [], previewOpen: false, previewError: '', questionMenu: null,
  },

  lifetimes: {
    attached() {
      this.live = true;
      this.loadContact();
    },
    detached() { this.tagOwnerScope = null; this.tagQuestionId = null; this.disposeUiDialogs(); this.live = false; this.mediaQueue?.dispose(); },
  },

  observers: {
    'merchantId, sessionToken'() {
      if (!this.live) return;
      this.tagOwnerScope = null; this.tagQuestionId = null;
      this.mediaQueue?.dispose(); this.mediaQueue = null;
      this.setData({ contact: null, qrSrc: '', draft: {}, draftQrSrc: '', questions: [], draftQuestions: [], mode: 'browse',
        saving: false, uploading: false, mediaChoosing: false, mediaJobs: [], previewOpen: false, purposeTagsOpen: false, tagOptions: [], tagDraft: '', tagError: '' });
      this.loadContact();
    },
    uiConfig(value) { this.setData({ resolvedUiConfig: resolveUiConfig(undefined, value) }); },
    company() { if (this.live) this.updateCardView(); },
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
    ...uiActionMethods,
    ...uiDialogMethods,
    ...questionMenuMethods,

    ownerContext() { return { merchantId: this.data.merchantId, sessionToken: this.data.sessionToken }; },
    ownerScope() { return { merchantId: this.data.merchantId, token: this.data.sessionToken, epoch: this.loadEpoch }; },
    currentOwner(scope) { return this.live && scope.merchantId === this.data.merchantId && scope.token === this.data.sessionToken && scope.epoch === this.loadEpoch; },
    updateCardView() {
      const contact = this.data.contact || {};
      this.setData({ contactCardView: { locked: false, companyName: this.data.company?.name || '', englishName: this.data.company?.englishName || '',
        ...contact, qrSrc: this.data.qrSrc || '' } });
    },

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
      this.loadEpoch = Symbol();
      const scope = this.ownerScope();
      this.setData({ loading: true, error: '', qrError: '' });
      try {
        const [profile, survey, config] = await Promise.all([getContact(this.ownerContext()), this.endpoint('questionnaire'), readConfig(this.ownerContext())]);
        if (!this.currentOwner(scope)) return;
        const mode = config.config.contact.questionnaireMode;
        this.setData({ contact: contactDraft(profile), qrSrc: '', questions: survey.questions, questionnaireSchemaVersion: survey.schemaVersion || 1,
          dataVersion: config.dataVersion, resolvedUiConfig: resolveUiConfig(undefined, config.config), savedMode: mode, draftMode: mode });
        this.updateCardView();
        if (profile.qrMediaId) {
          try {
            const qrSrc = await downloadMedia(this.data.merchantId, this.data.sessionToken, profile.qrMediaId);
            if (this.currentOwner(scope)) { this.setData({ qrSrc }); this.updateCardView(); }
          } catch (error) {
            if (this.currentOwner(scope) && !this.accessError(error)) this.setData({ qrError: '无法读取二维码，请重新加载。' });
          }
        }
      } catch (error) {
        if (this.currentOwner(scope) && !this.accessError(error)) this.setData({ error: error.message });
      } finally {
        if (this.currentOwner(scope)) this.setData({ loading: false });
      }
    },

    editContact() {
      this.setData({ mode: 'editContact', draft: { ...this.data.contact }, draftQrSrc: this.data.qrSrc, draftError: '', feedback: '' });
    },

    editQuestions() {
      this.setData({ mode: 'editQuestions', draftQuestions: editableQuestions(this.data.questions), draftMode: this.data.savedMode, activeQuestion: 0, draftError: '', feedback: '' });
    },
    selectUnlockMode(event) {
      if (this.data.saving || !['required', 'off'].includes(event.currentTarget.dataset.mode)) return;
      this.setData({ draftMode: event.currentTarget.dataset.mode, draftError: '' });
    },
    toggleQuestionVisible(event) {
      const index = Number(event.currentTarget.dataset.index), question = this.data.draftQuestions[index];
      if (!question || question.id === 'contact' || this.data.saving) return;
      this.setData({ [`draftQuestions[${index}].visible`]: !question.visible, draftError: '' });
    },
    editPurposeTags(event) {
      if (!this.live || this.data.saving) return;
      const index = Number(event.currentTarget.dataset.index), question = this.data.draftQuestions[index];
      if (!question || !isChoiceQuestion(question.type)) return;
      this.tagQuestionId = question.id;
      this.tagOwnerScope = this.ownerScope();
      this.setData({ purposeTagsOpen: true, activeQuestion: index, tagDraft: '', tagOptions: [...question.options], tagError: '' });
    },
    tagEditorCurrent() { return this.data.purposeTagsOpen && this.tagOwnerScope && this.currentOwner(this.tagOwnerScope); },
    inputPurposeTags(event) { if (this.tagEditorCurrent()) this.setData({ tagDraft: event.detail.value, tagError: '' }); },
    addPurposeTag() {
      if (!this.tagEditorCurrent() || this.data.saving) return false;
      const value = this.data.tagDraft.trim();
      if (!value || value.length > 80 || this.data.tagOptions.length >= maxOptions || this.data.tagOptions.includes(value)) {
        this.setData({ tagError: !value ? '请输入标签。' : value.length > 80 ? '标签最多80字。' : this.data.tagOptions.includes(value) ? '这个标签已存在。' : '最多30个标签。' }); return false;
      }
      this.setData({ tagOptions: [...this.data.tagOptions, value], tagDraft: '', tagError: '' }); return true;
    },
    removePurposeTag(event) {
      if (!this.tagEditorCurrent() || this.data.saving) return;
      const index = Number(event.currentTarget.dataset.index);
      this.setData({ tagOptions: this.data.tagOptions.filter((_, itemIndex) => itemIndex !== index), tagError: '' });
    },
    closePurposeTags() { this.tagOwnerScope = null; this.tagQuestionId = null; this.setData({ purposeTagsOpen: false, tagDraft: '', tagError: '' }); },
    savePurposeTags() {
      if (!this.tagEditorCurrent() || this.data.saving || (this.data.tagDraft.trim() && !this.addPurposeTag())) return;
      const options = [...this.data.tagOptions], index = this.data.draftQuestions.findIndex(question => question.id === this.tagQuestionId);
      if (index < 0) return this.closePurposeTags();
      if (!options.length) { this.setData({ tagError: '请保留至少一个标签。' }); return; }
      this.setData({ [`draftQuestions[${index}].options`]: options, draftError: '' }); this.closePurposeTags();
    },

    inputContact(event) {
      const field = event.currentTarget.dataset.field;
      this.setData({ [`draft.${field}`]: event.detail.value, draftError: '' });
    },

    async selectQr() {
      if (this.data.saving || this.data.uploading) return;
      if (this.data.mediaJobs.length) { this.setData({ draftError: '请先重试或移除未完成的文件。' }); return; }
      this.setData({ draftError: '' });
      const scope = this.ownerScope();
      if (!this.mediaQueue) this.mediaQueue = createMediaQueue({
        merchantId: this.data.merchantId, token: this.data.sessionToken,
        onChange: state => { if (this.currentOwner(scope)) this.setData({ uploading: state.choosing || state.uploading, mediaChoosing: state.choosing, mediaJobs: state.jobs }); },
        onUploaded: media => { if (this.currentOwner(scope)) this.setData({ 'draft.qrMediaId': media.id, draftQrSrc: media.src }); },
        onError: error => { if (this.currentOwner(scope) && !this.accessError(error)) this.setData({ draftError: error.message }); },
      });
      return this.mediaQueue.choose('image');
    },

    retryMediaUpload(event) { this.setData({ draftError: '' }); return this.mediaQueue?.retry(event.detail.id); },
    removeMediaUpload(event) { this.mediaQueue?.remove(event.detail.id); this.setData({ draftError: '' }); },
    cancelMediaUpload(event) { this.mediaQueue?.cancel(event.detail.id); },
    cancelMediaSelection() { this.mediaQueue?.cancelSelection(); },

    removeQr() { this.setData({ 'draft.qrMediaId': '', draftQrSrc: '' }); },

    showQrError() { this.setData({ qrSrc: '', qrError: '无法显示二维码，请重试或重新上传。' }); this.updateCardView(); },
    previewSavedQr() { if (this.data.qrSrc) wx.previewImage({ urls: [this.data.qrSrc], current: this.data.qrSrc }); },

    previewQr(event) {
      const src = event.currentTarget.dataset.src;
      if (src) wx.previewImage({ urls: [src], current: src });
    },

    copyPhone() {
      const number = this.data.contact.phone;
      if (number) wx.setClipboardData({ data: number });
    },
    copyWechat() { if (this.data.contact?.wechatId) wx.setClipboardData({ data: this.data.contact.wechatId }); },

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
      const scope = this.ownerScope();
      try {
        const profile = await this.endpoint('contact', { method: 'PUT', data: { ...this.data.draft, schemaVersion: 2 } });
        if (this.currentOwner(scope)) { this.setData({
          contact: contactDraft(profile), qrSrc: this.data.draftQrSrc, qrError: '',
          mode: 'browse', feedback: '',
        }); this.updateCardView(); this.triggerEvent('contentchange', { scope: 'contact' }); }
      } catch (error) {
        if (this.currentOwner(scope) && !this.accessError(error)) this.setData({ draftError: error.message });
      } finally {
        if (this.currentOwner(scope)) this.setData({ saving: false });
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
        ...(question.id === 'contact' ? { type: 'text', required: true, visible: true } : {}),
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
      const scope = this.ownerScope();
      try {
        const saved = await this.endpoint('questionnaire', { method: 'PUT', data: { schemaVersion: 2, questions } });
        if (!this.currentOwner(scope)) return;
        // Saving questions advances the global version. Read that version before the
        // restricted mode CAS; never send the owner-editable form as a UI config.
        const config = await readConfig(this.ownerContext());
        if (!this.currentOwner(scope)) return;
        const updated = this.data.draftMode !== config.config.contact.questionnaireMode
          ? await saveContactMode(this.ownerContext(), { expectedDataVersion: config.dataVersion, questionnaireMode: this.data.draftMode }) : config;
        if (this.currentOwner(scope)) {
          this.setData({ questions: saved.questions, questionnaireSchemaVersion: 2, mode: 'browse', feedback: '',
            dataVersion: updated.dataVersion, savedMode: updated.config.contact.questionnaireMode,
            resolvedUiConfig: resolveUiConfig(undefined, updated.config) });
          this.triggerEvent('contentchange', { scope: 'contact', dataVersion: updated.dataVersion });
        }
      } catch (error) {
        if (this.currentOwner(scope) && !this.accessError(error)) this.setData({ draftError: error.status === 409 ? '资料已更新，请保留当前修改并重新保存。' : error.message });
      } finally {
        if (this.currentOwner(scope)) this.setData({ saving: false });
      }
    },

    previewQuestions() {
      this.openQuestionPreview(visibleQuestions(this.data.questions, this.data.questionnaireSchemaVersion));
    },

    previewDraftQuestions() {
      const questions = this.validatedDraftQuestions();
      if (questions) this.openQuestionPreview(visibleQuestions(questions, 2));
    },

    openQuestionPreview(questions) {
      this.setData({
        previewOpen: true,
        previewQuestionsList: questions.map((question) => isChoiceQuestion(question.type)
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
    previewTag(event) {
      const { index, value } = event.currentTarget.dataset;
      const question = this.data.previewQuestionsList[index];
      if (!question || !isChoiceQuestion(question.type) || !question.options.includes(value)) return;
      const selected = selectedOptions(question.options, this.data.previewValues[question.id]);
      const answer = question.type === 'select' ? value : selected.includes(value) ? selected.filter(option => option !== value) : [...selected, value];
      this.applyQuestionChoice(question.id, answer);
      this.setData({ [`previewQuestionsList[${index}].checkboxOptions`]: checkboxOptions(question.options, Array.isArray(answer) ? answer : [answer]) });
    },

    applyQuestionChoice(id, value) {
      if (typeof value !== 'string' && !Array.isArray(value)) return;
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
      if (this.data.purposeTagsOpen) return this.closePurposeTags();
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
        || (mode === 'editQuestions' && (JSON.stringify(draftQuestions) !== JSON.stringify(editableQuestions(questions)) || this.data.draftMode !== this.data.savedMode));
      if (!unsaved) {
        this.setData({ mode: 'browse', draftError: '' });
        return;
      }
      showModal(this, {
        title: '放弃修改？', content: '返回后将继续使用上次保存的内容。',
        confirmText: '放弃修改', cancelText: '继续编辑',
        success: ({ confirm }) => { if (confirm && this.live) this.setData({ mode: 'browse', draftError: '' }); },
      });
    },
  },
});
