// 通用界面辅助：转义、Toast。
export function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function toast(message) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const node = document.createElement('div');
  node.className = 'toast';
  node.textContent = message;
  root.appendChild(node);
  setTimeout(() => { if (node.parentNode) node.parentNode.removeChild(node); }, 2600);
}

export function modalShell(title, body, footer = '', cls = '') {
  return '<div class="overlay" data-act="backdrop">'
    + '<div class="modal ' + cls + '" data-act="noop" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">'
    + '<div class="modal-head"><h3>' + esc(title) + '</h3><button class="icon-btn" data-act="close-modal" aria-label="关闭">×</button></div>'
    + '<div class="modal-body">' + body + '</div>'
    + (footer ? '<div class="modal-foot">' + footer + '</div>' : '')
    + '</div></div>';
}
