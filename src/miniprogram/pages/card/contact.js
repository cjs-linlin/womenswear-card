const { request } = require('../../lib/api');
const { downloadMedia } = require('../../lib/media');
const { isChoiceQuestion, selectedOptions, checkboxOptions, questionMenuMethods } = require('../../lib/questionnaire');

const visitorKey = (card) => 'contact-visitor:' + card;
const tokenPattern = /^[A-Za-z0-9_-]{20,128}$/;
const answerFor = (answers, id) => Object.prototype.hasOwnProperty.call(answers, id) ? answers[id] : '';

function prepareQuestions(questions, previous) {
  const answers = [];
  const controls = questions.map(question => {
    const old = answerFor(previous, question.id);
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
};

const contactMethods = {
  ...questionMenuMethods,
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
    const { questionnaireOpen, answers } = this.data;
    this.setData({
      ...contactData,
      questionnaireOpen: preserveDraft && questionnaireOpen,
      answers: preserveDraft ? answers : {},
    });
  },

  hideUnlockedContact() {
    if (this.data.mode === 'guest' && this.data.contact?.locked === false) {
      this.setData({ contact: null, contactRevision: '', contactQrSrc: '', contactQrError: '' });
    }
  },

  async readContact() {
    if (this.data.mode === 'preview') {
      const { merchantId, sessionToken } = this.previewContext;
      const { questions } = await request('/api/merchants/' + encodeURIComponent(merchantId) + '/company/questionnaire', { token: sessionToken });
      return { revision: 'preview', questions, contact: { locked: true } };
    }
    const path = this.guestPath('/contact');
    const token = this.visitorToken;
    try {
      return await request(path, { token });
    } catch (error) {
      if (error.status !== 401 || !token) throw error;
      if (this.visitorToken === token) this.saveVisitor('');
      return request(path);
    }
  },

  refreshContact() {
    if (this.data.mode === 'legacy' || !this.data.card || this.data.contactSubmitting) return;
    if (this.data.mode === 'preview' && this.data.contact?.locked === false) return;
    if (this.contactRead) return this.contactRead;
    const epoch = this.contactEpoch;
    this.setData({ contactLoading: true, contactError: '', questionMenu: null });
    const work = this.readContact().then(result => {
      if (this.live && this.contactEpoch === epoch) this.applyContactResult(result);
    }).catch(error => {
      if (this.live && this.contactEpoch === epoch) {
        this.setData({ contact: null, contactQrSrc: '', contactQrError: '', contactError: error.message });
      }
    }).finally(() => {
      if (this.contactRead === work) this.contactRead = null;
      if (this.live && this.contactEpoch === epoch) this.setData({ contactLoading: false });
    });
    this.contactRead = work;
    return work;
  },

  applyContactResult({ revision, questions, contact }) {
    const current = this.data.contact;
    const unlocked = contact.locked === false;
    const sameQr = unlocked && this.data.contactRevision === revision && current?.qrMediaId === contact.qrMediaId;
    const draft = prepareQuestions(questions, unlocked ? {} : this.data.answers);
    if (unlocked || this.data.contactRevision !== revision) this.pendingSubmission = null;
    this.setData({
      ...draft, contact, contactRevision: revision, contactError: '', questionnaireError: '', questionMenu: null,
      contactQrSrc: sameQr ? this.data.contactQrSrc : '', contactQrError: '',
      questionnaireOpen: !unlocked && this.data.questionnaireOpen,
    });
    if (unlocked && contact.qrMediaId && !this.data.contactQrSrc) this.loadContactQr();
  },

  revealContact() {
    if (this.data.contactSubmitting || this.data.contact?.locked === false) return;
    this.setData({ questionnaireOpen: true, questionnaireError: '' });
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
    this.setData({ answers: { ...this.data.answers, [id]: value }, questionnaireError: '' });
  },

  async createVisitor() {
    const { token } = await request(this.guestPath('/visitor'), { method: 'POST' });
    if (typeof token !== 'string' || !tokenPattern.test(token)) throw new Error('暂时无法建立访客会话，请重试。');
    if (!this.live) throw new Error('页面已关闭。');
    this.saveVisitor(token);
    return token;
  },

  async submitGuestContact(data) {
    const path = this.guestPath('/contact');
    const token = this.visitorToken || await this.createVisitor();
    try {
      return await request(path, { method: 'POST', token, data });
    } catch (error) {
      if (error.status !== 401) throw error;
      if (this.visitorToken === token) this.saveVisitor('');
      return request(path, { method: 'POST', token: await this.createVisitor(), data });
    }
  },

  async submitQuestionnaire() {
    const { contactSubmitting, questionnaireOpen, contactLoading, contactError, contactRevision, questions, questionMenu } = this.data;
    if (contactSubmitting || !questionnaireOpen || contactLoading || contactError || !contactRevision || !questions.length || questionMenu) return;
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
    const epoch = this.contactEpoch;
    this.setData({ contactSubmitting: true, questionnaireError: '' });
    let stale = false;
    try {
      if (this.data.mode === 'preview') {
        const { merchantId, sessionToken } = this.previewContext;
        const contact = await request('/api/merchants/' + encodeURIComponent(merchantId) + '/company/contact', { token: sessionToken });
        if (this.live && this.contactEpoch === epoch) {
          this.applyContactResult({ revision: contactRevision, questions, contact: { ...contact, locked: false } });
        }
        return;
      }
      this.pendingSubmission ??= {
        revision: contactRevision,
        submissionKey: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12).padEnd(10, '0')
          + Math.random().toString(36).slice(2, 12).padEnd(10, '0'),
        answers: Object.fromEntries(answers),
      };
      const result = await this.submitGuestContact(this.pendingSubmission);
      if (this.live && this.contactEpoch === epoch) this.applyContactResult(result);
    } catch (error) {
      if (this.live && this.contactEpoch === epoch) {
        stale = error.status === 409;
        this.setData({ questionnaireError: error.message });
      }
    } finally {
      if (this.live && this.contactEpoch === epoch) this.setData({ contactSubmitting: false });
    }
    if (stale) {
      await this.refreshContact();
      if (this.live && this.contactEpoch === epoch && this.data.questionnaireOpen && !this.data.contactError) {
        this.setData({ questionnaireError: '名片信息已更新，请确认答案后重新提交。' });
      }
    }
  },

  async loadContactQr() {
    const { contact, contactRevision } = this.data;
    if (contact?.locked !== false || !contact.qrMediaId) return;
    const epoch = this.contactEpoch;
    this.setData({ contactQrError: '' });
    try {
      const src = this.data.mode === 'guest'
        ? await this.downloadGuestMedia(this.guestPath('/contact/qr'), this.visitorToken)
        : await downloadMedia(this.previewContext.merchantId, this.previewContext.sessionToken, contact.qrMediaId);
      if (this.live && epoch === this.contactEpoch && this.data.contactRevision === contactRevision
        && this.data.contact?.locked === false && this.data.contact.qrMediaId === contact.qrMediaId) {
        this.setData({ contactQrSrc: src });
      }
    } catch (error) {
      if (this.live && epoch === this.contactEpoch && this.data.contactRevision === contactRevision && this.data.contact?.locked === false) {
        if (this.data.mode === 'guest' && (error.status === 401 || error.status === 403)) {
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
