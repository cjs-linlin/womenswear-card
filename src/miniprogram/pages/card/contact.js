const { request } = require('../../lib/api');
const { downloadMedia } = require('../../lib/media');
const { isChoiceQuestion, selectedOptions, checkboxOptions, visibleQuestions, questionMenuMethods } = require('../../lib/questionnaire');
const { resolveUiConfig } = require('../../lib/ui-config');

const visitorKey = (card) => 'contact-visitor:' + card;
const tokenPattern = /^[A-Za-z0-9_-]{20,128}$/;
const answerFor = (answers, id) => Object.prototype.hasOwnProperty.call(answers, id) ? answers[id] : '';
const RECOVERY_BUDGET = Symbol();
const recoveryBudget = value => value?.[RECOVERY_BUDGET] ? value : { [RECOVERY_BUDGET]: true, remaining: 1 };

function prepareQuestions(questions, previous, previousTypes) {
  const answers = [];
  const controls = questions.map(question => {
    const old = previousTypes?.has(question.id) && previousTypes.get(question.id) !== question.type
      ? '' : answerFor(previous, question.id);
    if (question.type === 'multiple') {
      const selected = selectedOptions(question.options, old);
      if (selected.length) answers.push([question.id, selected]);
      return { ...question, checkboxOptions: checkboxOptions(question.options, selected) };
    }
    const options = question.type === 'select' ? question.options : [];
    const placeholder = question.placeholder || (question.type === 'select' ? '请选择' : '请输入');
    const value = typeof old === 'string' && (!options.length || options.includes(old)) ? old : '';
    if (value) answers.push([question.id, value]);
    return { ...question, placeholder };
  });
  return { questions: controls, answers: Object.fromEntries(answers) };
}

const contactData = {
  contact: null, contactRevision: '', contactLoading: false, contactError: '',
  contactQrSrc: '', contactQrError: '', contactSubmitting: false,
  questionnaireOpen: false, questions: [], answers: {}, questionnaireError: '', questionMenu: null,
  contactSubmitted: false,
  questionnaireSchemaVersion: 1, contactCardView: { locked: true }, intentProductIds: [], intentProducts: [],
};

const contactMethods = {
  ...questionMenuMethods,
  questionnaireMode() { return resolveUiConfig(undefined, this.data.uiConfig).contact.questionnaireMode; },

  contactScope() { return { epoch: this.contactEpoch, card: this.cardToken, revision: this.data.card?.revision,
    publicationEpoch: this.publishEpoch, merchantId: this.previewContext?.merchantId, sessionToken: this.previewContext?.sessionToken }; },
  currentContact(scope) { return this.live && this.contactEpoch === scope.epoch && this.cardToken === scope.card
    && this.data.card?.revision === scope.revision && this.publishEpoch === scope.publicationEpoch
    && this.previewContext?.merchantId === scope.merchantId && this.previewContext?.sessionToken === scope.sessionToken; },
  updateContactCardView() {
    const contact = this.data.contact || this.data.card?.contact || {};
    const company = this.data.card?.company || {};
    const locked = contact.locked !== false;
    const view = { locked, companyName: company.name || '', englishName: company.englishName || '' };
    this.setData({ contactCardView: locked ? { ...view, maskedPhone: contact.maskedPhone || '' }
      : { ...view, name: contact.name || '', phone: contact.phone || '', address: contact.address || '',
        wechatId: contact.wechatId || '', qrSrc: this.data.contactQrSrc || '' } });
  },
  setIntentProducts(ids) {
    const products = Array.isArray(this.data.card?.products) ? this.data.card.products : [];
    const requested = new Set(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []);
    const chosen = products.filter(product => requested.has(product.id));
    const intentProductIds = [...new Set(chosen.map(product => product.id))];
    if (JSON.stringify(intentProductIds) !== JSON.stringify(this.data.intentProductIds)) this.pendingSubmission = null;
    const showCode = resolveUiConfig(undefined, this.data.uiConfig).showcase.showCode;
    this.setData({ intentProductIds, intentProducts: chosen.map(product => ({ id: product.id,
      title: product.name || '', sku: showCode && typeof product.sku === 'string' ? product.sku.trim() : '' })) });
  },
  chooseQuestionTag(event) {
    const { id, value } = event.currentTarget.dataset;
    const question = this.data.questions.find(question => question.id === id);
    if (!question || !isChoiceQuestion(question.type) || !question.options.includes(value)) return;
    if (question.type === 'multiple') {
      const previous = selectedOptions(question.options, this.data.answers[id]);
      this.setQuestionAnswer(id, previous.includes(value) ? previous.filter(item => item !== value) : [...previous, value]);
    } else this.setQuestionAnswer(id, value);
  },
  assertContactVersion(result) {
    if (this.data.mode === 'guest' && result.revision !== this.data.card?.revision) {
      const error = new Error('名片已更新，请重新查看。');
      error.status = 409;
      throw error;
    }
  },
  notifyPublicationChange() {
    if (this.data.questionnaireOpen && this.questionnaireMode() !== 'off') {
      this.setData({ questionnaireError: '名片信息已更新，请确认答案后重新提交。' });
    } else {
      wx.showToast?.({ title: '名片已更新', icon: 'none' });
    }
  },
  async reconcileContactPublication(scope) {
    // Never query owner data. Discard old unlocked data before requesting the current public version.
    this.hideUnlockedContact();
    const projection = await this.getProjection();
    if (!this.currentContact(scope)) return null;
    if (projection.revision !== this.data.card.revision) this.applyUpdatedPublication(projection, { refreshContact: false });
    else this.applyLiveConfig(projection);
    return this.contactScope();
  },
  requireSubmissionScope(scope) {
    if (!this.currentContact(scope)) throw new Error('名片已更新，请重新打开。');
    if (this.questionnaireMode() === 'off') {
      const error = new Error('问卷已关闭。');
      error.status = 409;
      throw error;
    }
  },
  restoreVisitor() {
    try {
      const saved = wx.getStorageSync?.(visitorKey(this.cardToken));
      this.visitorToken = typeof saved === 'string' && tokenPattern.test(saved) ? saved : '';
    } catch {
      this.visitorToken = '';
    }
  },

  saveVisitor(token) {
    this.visitorToken = token;
    try {
      if (token) wx.setStorageSync?.(visitorKey(this.cardToken), token);
      else wx.removeStorageSync?.(visitorKey(this.cardToken));
    } catch {
      // The visitor remains usable in memory if device storage is unavailable.
    }
  },

  resetContactView({ preserveDraft = false } = {}) {
    this.contactEpoch = Symbol();
    this.contactRead = null;
    this.pendingSubmission = null;
    const { questionnaireOpen, answers, questions } = this.data;
    if (!preserveDraft) this.draftQuestionTypes = null;
    else if (questions.length) this.draftQuestionTypes = new Map(questions.map(question => [question.id, question.type]));
    this.setData({
      ...contactData,
      questionnaireOpen: preserveDraft && questionnaireOpen,
      answers: preserveDraft ? answers : {},
    });
    this.updateContactCardView();
  },

  hideUnlockedContact() {
    if (this.data.mode === 'guest' && this.data.contact?.locked === false) {
      this.setData({ contact: null, contactRevision: '', contactQrSrc: '', contactQrError: '' });
      this.updateContactCardView();
    }
  },

  async readContact(scope = this.contactScope()) {
    if (this.data.mode === 'preview') {
      const { merchantId, sessionToken } = this.previewContext;
      const mode = this.questionnaireMode();
      const { questions, schemaVersion = 1 } = mode === 'off' ? { questions: [] }
        : await request('/api/merchants/' + encodeURIComponent(merchantId) + '/company/questionnaire', { token: sessionToken });
      let contact = this.data.card.contact;
      // Older preview APIs return only a locked publication summary. Changing
      // its flag cannot produce public fields; use the authenticated owner read.
      if (mode !== 'required' && contact?.locked !== false) {
        contact = { ...await request('/api/merchants/' + encodeURIComponent(merchantId) + '/company/contact?schemaVersion=2', { token: sessionToken }), locked: false };
      }
      return { revision: 'preview', questions, questionnaireSchemaVersion: schemaVersion, contact: mode === 'required' ? { locked: true, maskedPhone: this.data.card.contact?.maskedPhone }
        : contact };
    }
    const path = this.guestPath('/contact', scope.revision);
    const token = this.visitorToken;
    try {
      return await request(path, { token });
    } catch (error) {
      if (error.status !== 401 || !token) throw error;
      if (!this.currentContact(scope)) throw error;
      if (this.visitorToken === token) this.saveVisitor('');
      return request(path);
    }
  },

  refreshContact(recovery) {
    if (this.data.mode === 'legacy' || !this.data.card || this.data.contactSubmitting) return;
    if (this.data.mode === 'preview' && this.data.contact?.locked === false && this.questionnaireMode() === 'required') return;
    if (this.contactRead) return this.contactRead;
    const budget = recoveryBudget(recovery);
    let scope = this.contactScope();
    this.setData({ contactLoading: true, contactError: '', questionMenu: null });
    const work = (async () => {
      let changed = false;
      try {
        let result;
        try {
          result = await this.readContact(scope);
          if (!this.currentContact(scope)) return;
          this.assertContactVersion(result);
        } catch (error) {
          if (!this.currentContact(scope)) return;
          if (error.status !== 409 || this.data.mode !== 'guest') throw error;
          if (!budget.remaining) throw new Error('名片更新频繁，请重试。');
          budget.remaining -= 1;
          const refreshed = await this.reconcileContactPublication(scope);
          if (!refreshed) return;
          scope = refreshed;
          changed = true;
          this.contactRead = work;
          this.setData({ contactLoading: true });
          // One bounded retry. A second simultaneous sync becomes a visible, retryable error.
          result = await this.readContact(scope);
          if (!this.currentContact(scope)) return;
          this.assertContactVersion(result);
        }
        this.applyContactResult(result, false, budget);
        if (changed) this.notifyPublicationChange();
      } catch (error) {
        if (this.currentContact(scope)) {
          this.setData({ contact: null, contactQrSrc: '', contactQrError: '', contactError: error.message });
          this.updateContactCardView();
        }
      }
    })().finally(() => {
      if (this.contactRead === work) this.contactRead = null;
      if (this.currentContact(scope)) this.setData({ contactLoading: false });
    });
    this.contactRead = work;
    return work;
  },

  applyContactResult({ revision, questions, contact, questionnaireSchemaVersion = 1 }, submitted = false, recovery) {
    this.assertContactVersion({ revision });
    const current = this.data.contact;
    const mode = this.questionnaireMode();
    const unlocked = contact.locked === false;
    const sameQr = unlocked && this.data.contactRevision === revision && current?.qrMediaId === contact.qrMediaId;
    const closed = mode === 'off' || submitted || (mode === 'required' && unlocked);
    const previousTypes = this.draftQuestionTypes || new Map(this.data.questions.map(question => [question.id, question.type]));
    const draft = prepareQuestions(mode === 'off' ? [] : visibleQuestions(questions, questionnaireSchemaVersion), closed ? {} : this.data.answers, previousTypes);
    this.draftQuestionTypes = null;
    if (closed || this.data.contactRevision !== revision) this.pendingSubmission = null;
    this.setData({
      ...draft, contact, contactRevision: revision, contactError: '', questionnaireError: '', questionMenu: null,
      contactQrSrc: sameQr ? this.data.contactQrSrc : '', contactQrError: '',
      questionnaireOpen: !closed && this.data.questionnaireOpen,
      contactSubmitted: submitted || (this.data.contactRevision === revision && this.data.contactSubmitted),
      questionnaireSchemaVersion,
    });
    this.updateContactCardView();
    if (unlocked && contact.qrMediaId && !this.data.contactQrSrc) this.loadContactQr(recoveryBudget(recovery));
  },

  revealContact() {
    const mode = this.questionnaireMode();
    if (mode === 'off' || this.data.contactSubmitting) return;
    this.setData({ questionnaireOpen: true, questionnaireError: '' });
    if (!this.data.intentProductIds.length && typeof this.currentIntentProductIds === 'function') this.setIntentProducts(this.currentIntentProductIds());
    if (!this.data.contactRevision || this.data.contactError) return this.refreshContact();
  },

  closeQuestionnaire() {
    if (!this.data.contactSubmitting) this.setData({ questionnaireOpen: false, questionMenu: null });
  },

  openQuestionMenu(event) {
    const { questionnaireOpen, contactSubmitting, contactLoading, questions, answers } = this.data;
    if (!questionnaireOpen || contactSubmitting || contactLoading) return;
    const { id } = event.currentTarget.dataset;
    this.showQuestionMenu(questions.find(question => question.id === id), answerFor(answers, id));
  },

  applyQuestionChoice(id, value) { this.setQuestionAnswer(id, value); },

  inputQuestion(event) {
    const question = this.data.questions[Number(event.currentTarget.dataset.index)];
    if (question && !isChoiceQuestion(question.type)) this.setQuestionAnswer(question.id, event.detail.value);
  },

  selectMultipleQuestion(event) {
    if (this.data.contactSubmitting) return;
    const index = Number(event.currentTarget.dataset.index);
    const question = this.data.questions[index];
    if (question?.type !== 'multiple') return;
    const selected = selectedOptions(question.options, event.detail.value);
    this.setData({ [`questions[${index}].checkboxOptions`]: checkboxOptions(question.options, selected) });
    this.setQuestionAnswer(question.id, selected);
  },

  setQuestionAnswer(id, value) {
    if (this.data.contactSubmitting) return;
    if (answerFor(this.data.answers, id) !== value) this.pendingSubmission = null;
    const index = this.data.questions.findIndex(question => question.id === id);
    const question = this.data.questions[index];
    const choices = question && isChoiceQuestion(question.type)
      ? { [`questions[${index}].checkboxOptions`]: checkboxOptions(question.options, Array.isArray(value) ? value : [value]) } : {};
    this.setData({ answers: { ...this.data.answers, [id]: value }, questionnaireError: '', ...choices });
  },

  async createVisitor(scope = this.contactScope()) {
    this.requireSubmissionScope(scope);
    const { token } = await request(this.guestPath('/visitor'), { method: 'POST' });
    if (typeof token !== 'string' || !tokenPattern.test(token)) throw new Error('暂时无法建立访客会话，请重试。');
    this.requireSubmissionScope(scope);
    this.saveVisitor(token);
    return token;
  },

  async submitGuestContact(data, scope = this.contactScope()) {
    this.requireSubmissionScope(scope);
    const path = this.guestPath('/contact');
    const token = this.visitorToken || await this.createVisitor(scope);
    this.requireSubmissionScope(scope);
    try {
      return await request(path, { method: 'POST', token, data });
    } catch (error) {
      if (error.status !== 401) throw error;
      this.requireSubmissionScope(scope);
      if (this.visitorToken === token) this.saveVisitor('');
      const renewed = await this.createVisitor(scope);
      this.requireSubmissionScope(scope);
      return request(path, { method: 'POST', token: renewed, data });
    }
  },

  async submitQuestionnaire() {
    const { contactSubmitting, questionnaireOpen, contactLoading, contactError, contactRevision, questions, questionMenu } = this.data;
    if (this.questionnaireMode() === 'off' || contactSubmitting || !questionnaireOpen || contactLoading || contactError || !contactRevision || !questions.length || questionMenu) return;
    const answers = [];
    for (const { id, required, title } of questions) {
      const answer = answerFor(this.data.answers, id);
      const value = Array.isArray(answer) ? answer : answer.trim();
      if (required && !value.length) {
        this.setData({ questionnaireError: '请填写「' + title + '」。' });
        return;
      }
      if (value.length) answers.push([id, value]);
    }
    const scope = this.contactScope();
    const budget = recoveryBudget();
    this.setData({ contactSubmitting: true, questionnaireError: '' });
    let stale = false;
    try {
      if (this.data.mode === 'preview') {
        const { merchantId, sessionToken } = this.previewContext;
        const contact = await request('/api/merchants/' + encodeURIComponent(merchantId) + '/company/contact?schemaVersion=2', { token: sessionToken });
        if (this.currentContact(scope)) {
          this.applyContactResult({ revision: contactRevision, questions, questionnaireSchemaVersion: this.data.questionnaireSchemaVersion, contact: { ...contact, locked: false } }, true);
        }
        return;
      }
      this.pendingSubmission ??= {
        revision: contactRevision,
        submissionKey: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12).padEnd(10, '0')
          + Math.random().toString(36).slice(2, 12).padEnd(10, '0'),
        answers: Object.fromEntries(answers),
        intentProductIds: (this.data.card?.products || []).filter(product => this.data.intentProductIds.includes(product.id)).map(product => product.id),
      };
      const result = await this.submitGuestContact(this.pendingSubmission, scope);
      if (this.currentContact(scope)) this.applyContactResult(result, true, budget);
    } catch (error) {
      if (this.currentContact(scope)) {
        stale = error.status === 409;
        this.setData({ questionnaireError: error.message });
      }
    } finally {
      if (this.currentContact(scope)) this.setData({ contactSubmitting: false });
    }
    if (stale) {
      let refreshedScope;
      try {
        budget.remaining -= 1;
        refreshedScope = await this.reconcileContactPublication(scope);
        if (!refreshedScope) return;
      } catch (error) {
        if (this.currentContact(scope)) this.setData({ contactError: error.message });
        return;
      }
      await this.refreshContact(budget);
      if (this.currentContact(refreshedScope) && !this.data.contactError) this.notifyPublicationChange();
    }
  },

  async loadContactQr(recovery) {
    const { contact, contactRevision } = this.data;
    if (contact?.locked !== false || !contact.qrMediaId) return;
    const scope = this.contactScope();
    const budget = recoveryBudget(recovery);
    this.setData({ contactQrError: '' });
    try {
      const src = this.data.mode === 'guest'
        ? await this.downloadGuestMedia(this.guestPath('/contact/qr', contactRevision), this.visitorToken)
        : await downloadMedia(this.previewContext.merchantId, this.previewContext.sessionToken, contact.qrMediaId);
      if (this.currentContact(scope) && this.data.contactRevision === contactRevision
        && this.data.contact?.locked === false && this.data.contact.qrMediaId === contact.qrMediaId) {
        this.setData({ contactQrSrc: src });
        this.updateContactCardView();
      }
    } catch (error) {
      if (this.currentContact(scope) && this.data.contactRevision === contactRevision && this.data.contact?.locked === false) {
        if (this.data.mode === 'guest' && error.status === 409) {
          this.hideUnlockedContact();
          if (!budget.remaining) {
            this.setData({ contactError: '名片更新频繁，请重试。' });
            return;
          }
          budget.remaining -= 1;
          try {
            await this.contactRead;
            if (!this.currentContact(scope)) return;
            const refreshed = await this.reconcileContactPublication(scope);
            if (!refreshed) return;
            await this.refreshContact(budget);
            if (this.currentContact(refreshed) && !this.data.contactError) this.notifyPublicationChange();
          } catch (failure) {
            if (this.currentContact(scope)) this.setData({ contactError: failure.message });
          }
        } else if (this.data.mode === 'guest' && (error.status === 401 || error.status === 403)) {
          this.hideUnlockedContact();
          this.setData({ contactError: '解锁状态已失效，请重新查看联系方式。' });
        } else {
          this.setData({ contactQrError: '二维码暂时无法读取，请重试。' });
        }
      }
    }
  },

  openContactQr() {
    if (this.data.contact?.locked === false && this.data.contactQrSrc) {
      this.openImages(this.data.contactQrSrc, [this.data.contactQrSrc]);
    }
  },

  copyContactPhone() {
    const { contact } = this.data;
    if (contact?.locked === false && contact.phone) wx.setClipboardData({ data: contact.phone });
  },

  copyContactWechat() {
    const { contact } = this.data;
    if (contact?.locked === false && contact.wechatId) wx.setClipboardData({ data: contact.wechatId });
  },

  callContactPhone() {
    const { contact, mode } = this.data;
    if (contact?.locked !== false || !contact.phone) return;
    if (mode === 'preview') {
      wx.showToast({ title: '预览时不拨号', icon: 'none' });
      return;
    }
    wx.makePhoneCall({ phoneNumber: contact.phone.replace(/[^\d+]/g, '') });
  },
};

module.exports = { contactData, contactMethods };
