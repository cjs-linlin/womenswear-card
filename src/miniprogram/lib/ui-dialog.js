// Page / Component instances own their callbacks; only the top dialog renders.
// This deliberately does not replace or patch any wx API.
const stack = [];
const disposed = new WeakSet();
let nextId = 0;

const uiDialogData = { uiDialog: null };

function render(owners = new Set(stack.map(entry => entry.owner))) {
  const top = stack[stack.length - 1];
  for (const owner of owners) {
    if (!disposed.has(owner)) owner.setData({ uiDialog: top?.owner === owner ? { ...top.view } : null });
  }
}

function resultFor(entry, confirmed, extra = {}) {
  return { errMsg: entry.kind === 'sheet' ? 'showActionSheet:ok' : 'showModal:ok',
    confirm: confirmed, cancel: !confirmed, ...(entry.view.editable ? { content: entry.view.value } : {}), ...extra };
}

function finish(entry, result, failed = false) {
  const index = stack.indexOf(entry);
  if (index < 0) return;
  const owners = new Set(stack.map(item => item.owner));
  stack.splice(index, 1);
  render(owners);
  try {
    if (failed) entry.options.fail?.(result);
    else entry.options.success?.(result);
  } finally {
    try { entry.options.complete?.(result); } finally { entry.resolve(result); }
  }
}

function open(owner, kind, options = {}) {
  return new Promise(resolve => {
    if (disposed.has(owner)) {
      const result = { errMsg: (kind === 'sheet' ? 'showActionSheet' : 'showModal') + ':fail owner unloaded', cancel: true, confirm: false };
      try { options.fail?.(result); } finally { try { options.complete?.(result); } finally { resolve(result); } }
      return;
    }
    const id = ++nextId;
    const entry = { owner, kind, options, resolve, view: {
      id, kind, title: String(options.title || ''), content: String(options.content || ''),
      showCancel: options.showCancel !== false, confirmText: options.confirmText || '确定', cancelText: options.cancelText || '取消',
      maskClosable: options.maskClosable !== false, busy: false, error: '',
      editable: Boolean(options.editable), placeholderText: options.placeholderText || '', value: String(options.content || ''),
      items: (options.itemList || []).map((item, index) => typeof item === 'string' ? { label: item, index } : { ...item, index }),
    } };
    stack.push(entry);
    wx.hideKeyboard?.();
    render();
  });
}

function showModal(owner, options) { return open(owner, 'modal', options); }
function showActionSheet(owner, options) { return open(owner, 'sheet', options); }
function confirmModal(owner, options) { return showModal(owner, options).then(result => Boolean(result.confirm)); }

function disposeUiDialogs(owner) {
  const entries = stack.filter(entry => entry.owner === owner);
  // Mark first so an unload callback cannot open another layer on this owner.
  if (!disposed.has(owner)) owner.setData({ uiDialog: null });
  disposed.add(owner);
  for (const entry of entries) finish(entry, { errMsg: (entry.kind === 'sheet' ? 'showActionSheet' : 'showModal') + ':fail owner unloaded', cancel: true, confirm: false }, true);
}

function cancelUiDialogs(owner) {
  // A session change cancels outstanding work but leaves this mounted renderer reusable.
  for (const entry of stack.filter(entry => entry.owner === owner)) {
    finish(entry, { errMsg: (entry.kind === 'sheet' ? 'showActionSheet' : 'showModal') + ':fail context changed', cancel: true, confirm: false }, true);
  }
}

const uiDialogMethods = {
  keepUiLayer() {},
  async onUiDialogAction(event) {
    const entry = stack[stack.length - 1];
    const detail = event.detail || {};
    if (!entry || entry.owner !== this || detail.id !== entry.view.id || entry.view.busy) return;
    if (detail.action === 'input') {
      if (entry.view.editable) entry.view.value = String(detail.value ?? '');
      return;
    }
    if (detail.action === 'mask' && !entry.view.maskClosable) return;
    if (detail.action === 'cancel' || detail.action === 'mask') {
      const result = resultFor(entry, false);
      if (entry.kind === 'sheet') result.errMsg = 'showActionSheet:fail cancel';
      finish(entry, result, entry.kind === 'sheet');
      return;
    }
    if (detail.action !== 'confirm' && detail.action !== 'select') return;
    const selected = entry.kind === 'sheet' ? entry.view.items[detail.tapIndex] : null;
    if (entry.kind === 'sheet' && (!selected || selected.disabled)) return;
    const result = resultFor(entry, true, selected ? { tapIndex: selected.index } : {});
    if (entry.options.beforeConfirm) {
      entry.view.busy = true;
      entry.view.error = '';
      render();
      try {
        const accepted = await entry.options.beforeConfirm(result);
        if (!stack.includes(entry)) return;
        if (accepted === false) { entry.view.busy = false; render(); return; }
      } catch (error) {
        if (stack.includes(entry)) {
          entry.view.busy = false;
          entry.view.error = error.message || '操作失败，请重试。';
          render();
        }
        return;
      }
    }
    finish(entry, result);
  },
  disposeUiDialogs() { disposeUiDialogs(this); },
  cancelUiDialogs() { cancelUiDialogs(this); },
};

module.exports = { uiDialogData, uiDialogMethods, showModal, showActionSheet, confirmModal, disposeUiDialogs, cancelUiDialogs };
