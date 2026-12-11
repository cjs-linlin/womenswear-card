function isChoiceQuestion(type) {
  return type === 'select' || type === 'multiple';
}

function selectedOptions(options, value) {
  return Array.isArray(value) ? options.filter((option) => value.includes(option)) : [];
}

function checkboxOptions(options, selected) {
  return options.map((option) => ({ label: option, checked: selected.includes(option) }));
}

function hasAnswer(value) {
  return Array.isArray(value) ? value.length > 0 : typeof value === 'string' && value.trim() !== '';
}

// v1 does not have visibility and keeps its published required rules.
function orderedQuestions(questions) {
  const order = ['businessType', 'purpose', 'customerName', 'name', 'contact', 'company', 'requirement', 'message', 'quantity', 'extra'];
  const rank = id => { const index = order.indexOf(id); return index < 0 ? order.length : index; };
  return [...(Array.isArray(questions) ? questions : [])].sort((a, b) => rank(a.id) - rank(b.id));
}
function visibleQuestions(questions, schemaVersion = 1) {
  return orderedQuestions(questions).filter(question => schemaVersion !== 2 || question.visible !== false);
}

const questionMenuMethods = {
  showQuestionMenu(question, value) {
    if (this.data.questionMenu || question?.type !== 'select' || !question.options.length) return;
    const options = question.options.map(label => ({ label, value: label }));
    const selected = options.findIndex(option => option.value === value);
    if (!question.required) options.push({ label: '不填写', value: '' });
    wx.hideKeyboard?.();
    this.setData({
      questionMenu: {
        id: question.id, title: question.title, options, selected,
        height: Math.min(options.length, 5) * 88,
        scrollTo: selected < 0 ? '' : 'question-menu-row-' + selected,
      },
    });
  },

  chooseQuestionOption(event) {
    const index = Number(event.currentTarget.dataset.index);
    const menu = this.data.questionMenu;
    if (Number.isInteger(index) && menu?.options[index]) {
      this.setData({ 'questionMenu.selected': index });
    }
  },

  closeQuestionMenu() { this.setData({ questionMenu: null }); },

  confirmQuestionMenu() {
    const menu = this.data.questionMenu;
    const option = menu?.options[menu.selected];
    if (!option) return;
    this.closeQuestionMenu();
    this.applyQuestionChoice(menu.id, option.value);
  },
};

module.exports = { isChoiceQuestion, selectedOptions, checkboxOptions, hasAnswer, visibleQuestions, orderedQuestions, questionMenuMethods };
