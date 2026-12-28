import { openDialog, closeDialog } from './ui-dialog.js';
import { confirmDialog } from './ui-dialog.js';
import { mountAccountConfig } from './account-config.js';
import { createContentBuilder } from './content-builder.js';
import { mountMerchantLogin } from './merchant-login.js';
// Keep these browser-side presets in sync with server/local-ui-config.mjs.
const UI_PRESETS = {
  merchant: {
    tabs: { company: '介绍', products: '展示', contact: '联系' },
    introModules: { intro: '关于我们', services: '主营业务', series: '主打款式', cases: '工厂实力', qualifications: '合作须知' },
    showcase: { showCode: true, codeLabel: '款号', codePlaceholder: '例如：C123', searchPlaceholder: '搜索款式名称或款号' },
    contact: { cardStyle: 'company', questionnaireMode: 'required' },
  },
  personal: {
    tabs: { company: '首页', products: '作品集', contact: '联系' },
    introModules: { intro: '关于我', services: '擅长领域', series: '精选作品', cases: '项目经历', qualifications: '合作流程' },
    showcase: { showCode: false, codeLabel: '编号', codePlaceholder: '选填', searchPlaceholder: '搜索作品名称或标签' },
    contact: { cardStyle: 'personal', questionnaireMode: 'off' },
  },
};
const CONFIG_TEXT_LIMITS = {
  tabs: { company: 20, products: 20, contact: 20 },
  introModules: { intro: 20, services: 20, series: 20, cases: 20, qualifications: 20 },
  showcase: { codeLabel: 20, codePlaceholder: 100, searchPlaceholder: 100 },
};
const sceneLabel = scene => scene === 'personal' ? '个人版' : '商贸版';
const accountDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
});

function sceneUiConfig(sceneType, raw = {}) {
  const preset = UI_PRESETS[sceneType === 'personal' ? 'personal' : 'merchant'];
  return Object.fromEntries(Object.entries(preset).map(([section, defaults]) => [section,
    Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, raw?.[section]?.[key] ?? value])),
  ]));
}

function uiConfigOverrides(sceneType, config) {
  const preset = sceneUiConfig(sceneType);
  const overrides = {};
  for (const [section, fields] of Object.entries(preset)) {
    for (const [key, value] of Object.entries(fields)) {
      if (config[section][key] === value) continue;
      (overrides[section] ??= {})[key] = config[section][key];
    }
  }
  return Object.keys(overrides).length ? overrides : null;
}

function expireAtDate(value) {
  if (!value) return '';
  // Use the same fixed UTC+8 boundary as the date picker, including early calendar years.
  const date = new Date(new Date(value).getTime() + 8 * 60 * 60 * 1000);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(accountDateFormatter.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`;
}

// A selected day is inclusive in Beijing time, independent of the browser's timezone.
function dateToExpireAt(value) {
  if (!value) return null;
  const date = new Date(value + 'T00:00:00.000Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime())
    || date.toISOString().slice(0, 10) !== value || value.startsWith('0000')) throw new Error('请选择有效日期。');
  return new Date(value + 'T23:59:59.999+08:00').toISOString();
}

function configTextError(value, maximum) {
  return !value.trim() ? '请输入文字。' : Array.from(value.trim()).length > maximum ? `最多 ${maximum} 字。` : '';
}

const byId = (id) => document.getElementById(id);
const accountConfig = mountAccountConfig();
const merchantLogin = mountMerchantLogin({ request, onUnauthorized: () => logout('登录已过期，请重新登录。') });
const contentBuilder = createContentBuilder({ request, onClose: () => refreshMerchants(), onUnauthorized: () => logout('登录已过期，请重新登录。'), onGoStudio: () => switchWorkspace('studio') });
const MERCHANTS_PER_PAGE = 10;
const AUDIT_PER_PAGE = 10;
const workspaces = ['merchants', 'studio', 'operations'];
const state = {
  admin: null,
  authenticated: false,
  authAvailability: 'checking',
  merchants: [],
  merchantPage: 0,
  merchantFilter: 'all',
  merchantsLoaded: false,
  merchantLoad: 'idle',
  merchantError: '',
  merchantErrorStatus: 0,
  permissionChange: null,
  rename: null,
  config: null,
  audit: [],
  auditPage: 0,
  auditCursors: [null],
  auditTotal: 0,
  auditNext: null,
  pending: false,
};
let authGeneration = 0;
let activeOperation = null;
let sessionCheckNeeded = false;
let authChannel;
try { authChannel = new BroadcastChannel('card-admin-auth'); } catch {}

const expiresFormatter = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Shanghai',
});
const operationsClock = new Intl.DateTimeFormat('zh-CN', {
  timeStyle: 'medium', timeZone: 'Asia/Shanghai',
});
const auditActions = {
  merchant_created: '开通账号',
  invite_issued: '发放开通码',
  merchant_disabled: '停用工作台',
  merchant_reactivated: '启用工作台',
  content_saved: '保存配置或资料',
  merchant_unbound: '解绑微信',
  preview_created: '生成只读预览',
  preview_revoked: '撤销只读预览',
};

class AdminRequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

class ObsoleteAdminRequest extends Error {}

function requireCurrentGeneration(generation) {
  if (generation !== authGeneration) throw new ObsoleteAdminRequest();
}

async function request(path, { method = 'GET', body } = {}) {
  const generation = authGeneration;
  const headers = {};
  const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(path, { method, headers, credentials: 'same-origin', body: body === undefined ? undefined : multipart ? body : JSON.stringify(body) });
  } catch {
    requireCurrentGeneration(generation);
    throw new AdminRequestError(0, '无法连接服务，请稍后重试。');
  }

  const data = await response.json().catch(() => null);
  requireCurrentGeneration(generation);
  if (!response.ok) {
    if (path.startsWith('/api/admin/auth/')) {
      const message = response.status === 401 && path.endsWith('/login') ? '账号或密码不正确。'
        : response.status === 403 ? '暂无后台访问权限。'
          : response.status === 429 ? '操作频繁，请稍后重试。'
            : response.status === 503 ? '登录服务未就绪，请联系管理员检查配置后重试。' : '登录服务暂不可用，请稍后重试。';
      throw new AdminRequestError(response.status, message);
    }
    if (response.status === 401) {
      throw new AdminRequestError(401, '登录已过期，请重新登录。');
    }
    throw new AdminRequestError(response.status, data?.error?.message || '请求失败，请重试。');
  }
  if (response.status === 204) return null;
  if (data === null) {
    throw new AdminRequestError(response.status, '服务返回的数据无法读取，请刷新后重试。');
  }
  return data;
}

function status(id, message = '', kind = '') {
  const element = byId(id);
  element.textContent = message;
  element.dataset.kind = kind;
  element.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  if (element.classList.contains('notice')) element.hidden = !message;
}

let toastTimer;
function hideToast() {
  const element = byId('toast');
  if (element) {
    element.classList.remove('visible');
    element.textContent = '';
  }
  if (typeof clearTimeout === 'function' && toastTimer !== undefined) clearTimeout(toastTimer);
  toastTimer = undefined;
}
function toast(message) {
  const element = byId('toast');
  if (!element || !message) return;
  hideToast();
  element.textContent = message;
  element.classList.add('visible');
  if (typeof setTimeout === 'function') {
    toastTimer = setTimeout(() => {
      element.classList.remove('visible');
      toastTimer = undefined;
    }, 2600);
  }
}

function merchantPath(merchant) {
  return `/api/admin/merchants/${encodeURIComponent(merchant.id)}`;
}

function permissionLabel(merchant) {
  return merchant.enabled ? '已开通' : '已停用';
}

function bindingLabel(merchant) {
  return merchant.bound ? '已绑定' : '待绑定';
}

function clearInvite() {
  byId('invite-result').hidden = true;
  byId('invite-code').value = '';
  byId('invite-expiry').textContent = '';
  status('invite-copy-status');
}

function pageCount(total, pageSize) {
  return Math.max(1, Math.ceil(total / pageSize));
}

function updatePagination(id, page, total, pageSize) {
  const pages = pageCount(total, pageSize);
  byId(id + '-pagination').hidden = pages === 1;
  byId(id + '-prev').disabled = state.pending || page <= 0;
  byId(id + '-next').disabled = state.pending || page >= pages - 1;
  byId(id + '-page-status').textContent = `第 ${page + 1} / ${pages} 页`;
  if (id === 'merchant') {
    byId('merchant-range').textContent = total ? `${page * pageSize + 1}–${Math.min((page + 1) * pageSize, total)} / ${total} 个` : '0 个';
    const pageIndexes = pages <= 5 ? new Set(Array.from({ length: pages }, (_, index) => index)) : new Set([0, pages - 1]);
    const first = Math.max(0, Math.min(page - 1, pages - 3));
    for (let index = first; index < Math.min(pages, first + 3); index += 1) pageIndexes.add(index);
    const pagination = [];
    let previous = -1;
    for (const index of [...pageIndexes].sort((a, b) => a - b)) {
      if (index - previous > 1) {
        const gap = document.createElement('span');
        gap.className = 'page-gap';
        gap.textContent = '…';
        gap.setAttribute('aria-hidden', 'true');
        pagination.push(gap);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = index + 1;
      button.id = 'merchant-page-' + index;
      button.disabled = state.pending;
      button.setAttribute('aria-label', `第 ${index + 1} 页`);
      if (index === page) button.setAttribute('aria-current', 'page');
      button.addEventListener('click', () => {
        state.merchantPage = index;
        renderMerchantList();
        byId('merchant-table-wrapper').scrollTop = 0;
        byId('merchant-page-' + index)?.focus({ preventScroll: true });
      });
      pagination.push(button);
      previous = index;
    }
    byId('merchant-pages').replaceChildren(...pagination);
  }
}

function renderAudit() {
  const names = new Map(state.merchants.map(merchant => [merchant.id, merchant.name]));
  const rows = state.audit.map(({ action, merchantId, at, occurredAt }) => {
    const row = document.createElement('tr');
    row.insertCell().textContent = auditActions[action] || '权限操作';
    row.insertCell().textContent = names.get(merchantId) || '账号';
    row.insertCell().textContent = expiresFormatter.format(new Date(at || occurredAt));
    return row;
  });
  byId('operations-audit-rows').replaceChildren(...rows);
  byId('operations-audit-table').hidden = rows.length === 0;
  byId('operations-empty-audit').hidden = rows.length > 0;
  updatePagination('audit', state.auditPage, state.auditTotal, AUDIT_PER_PAGE);
  byId('audit-next').disabled = state.pending || !state.auditNext;
}

async function loadAudit(page = 0) {
  const cursor = state.auditCursors[page];
  const result = await request('/api/admin/audit?limit=' + AUDIT_PER_PAGE + (cursor ? '&before=' + cursor : ''));
  state.auditPage = page; state.audit = result.items; state.auditTotal = result.total; state.auditNext = result.nextCursor;
  if (result.nextCursor) state.auditCursors[page + 1] = result.nextCursor;
  renderAudit();
}

function renderMetrics(list, items) {
  list.replaceChildren(...items.map(([label, value, warning]) => {
    const item = document.createElement('div');
    const term = document.createElement('dt');
    const measure = document.createElement('dd');
    term.textContent = label;
    measure.textContent = value;
    if (warning) item.classList.add('metric-warning');
    item.append(term, measure);
    return item;
  }));
}

function queueSummary(title, queue) {
  const { pending, retrying, sending, delivered, failed, unknown, cancelled, nextAttemptAt } = queue;
  const section = document.createElement('section');
  section.className = 'queue-channel';
  const heading = document.createElement('h4');
  heading.textContent = title;
  const summary = document.createElement('dl');
  summary.className = 'metric-grid queue-metrics';
  renderMetrics(summary, [
    ['待处理', pending + sending + retrying],
    ['已送达', delivered],
    ['失败或待核对', failed + unknown, failed + unknown > 0],
  ]);
  const details = document.createElement('details');
  details.className = 'queue-details';
  const toggle = document.createElement('summary');
  toggle.textContent = '队列明细';
  const breakdown = document.createElement('dl');
  breakdown.className = 'queue-breakdown';
  renderMetrics(breakdown, [
    ['待发送', pending], ['发送中', sending], ['等待重试', retrying],
    ['失败', failed], ['待核对', unknown], ['已取消', cancelled],
  ]);
  details.append(toggle, breakdown);
  if (nextAttemptAt) {
    const next = document.createElement('p');
    next.className = 'muted small';
    next.textContent = '下次可重试时间 ' + expiresFormatter.format(new Date(nextAttemptAt));
    details.append(next);
  }
  section.append(heading, summary, details);
  return section;
}

function renderOperations({ storage, notificationChannels, audit }) {
  const size = (bytes) => (bytes / 1048576).toFixed(2) + ' MB';
  renderMetrics(byId('operations-storage'), [
    ['数据库占用', size(storage.databaseBytes)],
    ['媒体文件大小', size(storage.mediaBytes)],
    ['媒体文件数', storage.mediaCount + ' 个'],
  ]);
  const channels = [];
  if (notificationChannels?.wecom) channels.push(queueSummary('WeCom 群机器人', notificationChannels.wecom));
  else {
    const unavailable = document.createElement('p');
    unavailable.className = 'muted small';
    unavailable.textContent = '通知状态暂不可用。';
    channels.push(unavailable);
  }
  byId('operations-notifications').replaceChildren(...channels);
  state.audit = [];
  state.auditPage = 0;
  renderAudit();
  byId('operations-updated').textContent = '更新于 ' + operationsClock.format(new Date());
  byId('operations-data').hidden = false;
}

function loadOperations() {
  void perform('operations-status', '正在读取运行状态…', async () => {
    renderOperations(await request('/api/admin/operations'));
    state.auditCursors = [null]; await loadAudit(0);
    status('operations-status');
  });
}

function switchWorkspace(id) {
  if (state.pending || !workspaces.includes(id)) return;
  if (id === 'studio') {
    const frame = byId('studio-frame');
    if (frame && (!frame.getAttribute('src') || frame.getAttribute('src') === 'about:blank')) frame.setAttribute('src', '/admin/studio/');
  }
  for (const workspace of workspaces) byId(workspace).hidden = workspace !== id;
  byId('admin-view').classList.toggle('workspace--studio', id === 'studio');
  for (const button of document.querySelectorAll('[data-workspace]')) {
    if (button.dataset.workspace === id) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  const focusTarget = id === 'merchants' ? 'admin-title' : id === 'operations' ? 'operations-title' : 'studio';
  byId(focusTarget).focus({ preventScroll: true });
  if (id === 'operations') loadOperations();
}

function rowAction(merchant, action, label, description, open) {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'merchant-' + action + '-' + merchant.id;
  button.className = 'row-action';
  button.dataset.action = action;
  button.textContent = label;
  button.setAttribute('aria-label', description);
  button.setAttribute('aria-haspopup', 'dialog');
  button.addEventListener('click', () => open(merchant));
  return button;
}

function createRow(merchant) {
  const row = document.createElement('tr');
  row.dataset.merchantId = merchant.id;
  row.dataset.enabled = String(merchant.enabled);
  row.dataset.expired = String(merchant.isExpired === true);

  row.insertCell().textContent = merchant.name;
  const binding = document.createElement('span');
  binding.className = merchant.bound ? 'binding' : 'binding unbound';
  binding.textContent = bindingLabel(merchant);
  row.insertCell().append(binding);
  const scene = document.createElement('span');
  scene.className = 'scene-tag';
  scene.textContent = sceneLabel(merchant.sceneType);
  row.insertCell().append(scene);
  const expiry = document.createElement('div');
  expiry.className = 'merchant-expiry number';
  const date = document.createElement('span');
  date.textContent = merchant.expireAt ? expireAtDate(merchant.expireAt) || '日期无效' : '永久有效';
  expiry.append(date);
  if (merchant.isExpired === true) {
    const expired = document.createElement('span');
    expired.className = 'status-label expired';
    expired.textContent = '已到期';
    expiry.append(expired);
  }
  row.insertCell().append(expiry);
  const usage = merchant.mediaUsage;
  row.insertCell().textContent = usage?.reliable === false ? '待核对' : usage ? `${(usage.usedBytes / 1048576).toFixed(1)} / ${(usage.limitBytes / 1048576).toFixed(0)} MB` : '—';
  const permission = document.createElement('span');
  permission.className = merchant.enabled ? 'status-label' : 'status-label inactive';
  permission.textContent = permissionLabel(merchant);
  row.insertCell().append(permission);

  const actions = document.createElement('div');
  actions.className = 'merchant-row-actions';
  actions.append(rowAction(merchant, 'build', '内容代建', `代建 ${merchant.name}`, item => contentBuilder.open(item)));
  actions.append(rowAction(merchant, 'config', '配置', `配置 ${merchant.name}`, openMerchantConfig));
  actions.append(rowAction(merchant, 'rename', '改名', `修改 ${merchant.name} 的账号名称`, openRenameMerchant));
  actions.append(rowAction(merchant, 'mobile-login', '登录凭证', `设置 ${merchant.name} 的登录凭证`, item => merchantLogin.open(item)));
  const verb = merchant.enabled ? '停用' : '启用';
  const permissionAction = rowAction(merchant, 'permission', verb, `${verb} ${merchant.name} 的工作台`, openPermissionChange);
  actions.append(permissionAction);
  row.insertCell().append(actions);
  return row;
}

function filteredMerchants() {
  const query = byId('merchant-search').value.trim().toLocaleLowerCase();
  return state.merchants.filter(merchant =>
    (!query || merchant.name.toLocaleLowerCase().includes(query)) &&
    (state.merchantFilter === 'all' || (state.merchantFilter === 'expiring' ? merchant.enabled && merchant.expireAt && new Date(merchant.expireAt).getTime() > Date.now() && new Date(merchant.expireAt).getTime() <= Date.now() + 30 * 86400000 : state.merchantFilter === 'enabled' ? merchant.enabled : !merchant.enabled)));
}

function renderMerchantState(visibleCount) {
  const loading = state.merchantLoad === 'loading' && !state.merchantsLoaded;
  const failed = Boolean(state.merchantError) && !state.merchantsLoaded;
  const filtered = state.merchants.length > 0;
  const show = loading || failed || visibleCount === 0;
  byId('merchant-state').hidden = !show;
  byId('merchant-state').setAttribute('aria-busy', String(loading));
  byId('merchant-state-title').textContent = loading ? '读取中…' : failed
    ? state.merchantErrorStatus === 403 ? '暂无查看权限' : '账号加载失败'
    : filtered ? '没有匹配的账号' : '暂无账号';
  byId('merchant-state-detail').textContent = failed ? state.merchantError : loading ? ''
    : filtered ? '试试其他名称或筛选条件。' : '开通后可发放开通码。';
  byId('merchant-retry').hidden = !failed || state.merchantErrorStatus === 403;
  byId('merchant-clear').hidden = loading || failed || !filtered;
  byId('merchant-empty-create').hidden = loading || failed || filtered;
  byId('merchant-table-wrapper').hidden = show;
  byId('merchant-table-wrapper').setAttribute('aria-busy', String(state.merchantLoad === 'loading'));
}

function renderMerchantList(merchants = filteredMerchants()) {
  state.merchantPage = Math.min(state.merchantPage, pageCount(merchants.length, MERCHANTS_PER_PAGE) - 1);
  const start = state.merchantPage * MERCHANTS_PER_PAGE;
  const visible = merchants.slice(start, start + MERCHANTS_PER_PAGE);

  renderMerchantState(visible.length);
  byId('merchant-rows').replaceChildren(...visible.map(createRow));

  refreshControls();
}

function showMerchants(merchants, focusId) {
  state.merchants = merchants;
  state.merchantsLoaded = true;
  state.merchantLoad = 'ready';
  state.merchantError = '';
  const enabledCount = merchants.filter((merchant) => merchant.enabled).length;
  byId('merchant-total').textContent = merchants.length;
  byId('count-all').textContent = merchants.length;
  byId('count-enabled').textContent = enabledCount;
  byId('count-disabled').textContent = merchants.length - enabledCount;
  byId('merchant-count').textContent = `${merchants.length} 个 · ${enabledCount} 个已开通 · ${merchants.length - enabledCount} 个已停用`;

  const filtered = filteredMerchants();
  const focusIndex = filtered.findIndex(merchant => merchant.id === focusId);
  if (focusIndex !== -1) state.merchantPage = Math.floor(focusIndex / MERCHANTS_PER_PAGE);
  renderMerchantList(filtered);
}

function refreshControls() {
  const pending = state.pending;
  const forbidden = state.merchantErrorStatus === 403 && !state.merchantsLoaded;
  const loginReady = state.authAvailability === 'ready';
  byId('login-fields').hidden = !loginReady;
  for (const id of ['admin-account', 'admin-password', 'login-submit']) byId(id).disabled = pending || !loginReady;
  byId('login-retry').hidden = loginReady || state.authAvailability === 'checking';
  byId('login-retry').disabled = pending;
  byId('create-merchant').disabled = pending || forbidden;
  byId('refresh-merchants').disabled = pending;
  byId('merchant-search').disabled = pending;
  byId('refresh-operations').disabled = pending;
  for (const id of workspaces) byId('toggle-' + id).disabled = pending;
  for (const button of document.querySelectorAll('[data-merchant-filter]')) {
    button.disabled = pending;
    button.setAttribute('aria-pressed', String(button.dataset.merchantFilter === state.merchantFilter));
  }
  for (const id of ['merchant-retry', 'merchant-clear', 'merchant-empty-create', 'merchant-name', 'merchant-expire-at', 'rename-merchant-name']) byId(id).disabled = pending;
  byId('create-scene-options').disabled = pending;
  updatePagination('merchant', state.merchantPage, filteredMerchants().length, MERCHANTS_PER_PAGE);
  updatePagination('audit', state.auditPage, state.auditTotal, AUDIT_PER_PAGE);
  byId('audit-next').disabled = pending || !state.auditNext;
  byId('logout').disabled = pending;
  byId('confirm-create').disabled = pending;
  byId('confirm-rename').disabled = pending;
  byId('confirm-permissions').disabled = pending;
  for (const id of ['create-merchant-dialog','permissions-dialog','rename-merchant-dialog','invite-dialog']) byId(id).setAttribute('aria-busy',String(pending));
  for (const row of byId('merchant-rows').rows) {
    row.querySelector('[data-action="permission"]').disabled = pending;
    row.querySelector('[data-action="config"]').disabled = pending;
    row.querySelector('[data-action="rename"]').disabled = pending;
  }
  for (const closeButton of document.querySelectorAll('[data-close]')) closeButton.disabled = pending;
  refreshConfigControls();
}

function setView(loggedIn) {
  state.authenticated = loggedIn;
  byId('login-view').hidden = loggedIn;
  byId('admin-view').hidden = !loggedIn;
  byId('logout').hidden = !loggedIn;
  byId('admin-nav').hidden = !loggedIn;
  const name = loggedIn ? state.admin?.displayName || '' : '';
  byId('admin-account-name').textContent = name;
  byId('admin-account-name').hidden = !name;
}

function logout(message = '', broadcast = false) {
  merchantLogin.clear();
  contentBuilder.close(); accountConfig.clear();
  authGeneration++;
  activeOperation = null;
  sessionCheckNeeded = false;
  state.pending = false;
  state.admin = null;
  state.authAvailability = 'ready';
  state.config = null;
  state.permissionChange = null;
  state.rename = null;
  hideToast();
  for (const dialog of document.querySelectorAll('dialog[open]')) closeDialog(dialog);
  byId('merchant-create-form').reset();
  byId('merchant-config-form').reset();
  byId('config-merchant-name').textContent = '';
  byId('config-fields').hidden = true;
  byId('config-scene-confirm').hidden = true;
  byId('config-retry').hidden = true;
  byId('config-dialog').setAttribute('aria-busy', 'false');
  byId('permissions-merchant-name').textContent = '';
  byId('permissions-preview').textContent = '';
  byId('merchant-rename-form').reset();
  byId('rename-merchant-current').textContent = '';
  byId('rename-merchant-name').value = '';
  byId('merchant-search').value = '';
  state.merchantPage = 0;
  state.merchantFilter = 'all';
  showMerchants([]);
  state.merchantsLoaded = false;
  state.merchantLoad = 'idle';
  state.merchantErrorStatus = 0;
  for (const id of ['merchant-total', 'count-all', 'count-enabled', 'count-disabled']) byId(id).textContent = '—';
  const studioFrame = byId('studio-frame');
  if (studioFrame) studioFrame.setAttribute('src', 'about:blank');
  byId('admin-view').classList.remove('workspace--studio');
  for (const id of workspaces) byId(id).hidden = id !== 'merchants';
  for (const button of document.querySelectorAll('[data-workspace]')) {
    if (button.dataset.workspace === 'merchants') button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  clearInvite();
  byId('invite-merchant-name').textContent = '';
  status('admin-status');
  for (const id of ['create-merchant-status', 'config-status', 'permission-change-status', 'rename-merchant-status', 'invite-status']) status(id);
  byId('operations-data').hidden = true;
  byId('operations-storage').replaceChildren();
  byId('operations-notifications').replaceChildren();
  state.audit = [];
  state.auditPage = 0;
  renderAudit();
  byId('operations-updated').textContent = '';
  status('operations-status');
  byId('login-form').reset();
  status('login-status', message, message ? 'error' : '');
  setView(false);
  refreshControls();
  if (broadcast) {
    try { authChannel?.postMessage({ type: 'logout' }); } catch {}
  }
  if (!byId('login-fields').hidden) byId('admin-account').focus();
}

async function perform(id, progress, action) {
  if (state.pending) return;
  const operation = {};
  activeOperation = operation;
  state.pending = true;
  refreshControls();
  status(id, progress);
  try {
    await action();
  } catch (error) {
    if (activeOperation !== operation || error instanceof ObsoleteAdminRequest) return;
    if (error instanceof AdminRequestError && error.status === 401 && state.authenticated) {
      logout('登录已过期，请重新登录。', true);
    } else {
      status(id, error instanceof AdminRequestError ? error.message : '操作失败，请重试。', 'error');
    }
  } finally {
    if (activeOperation === operation) {
      activeOperation = null;
      state.pending = false;
      refreshControls();
      if (sessionCheckNeeded && document.visibilityState !== 'hidden') {
        sessionCheckNeeded = false;
        void checkSession();
      }
    }
  }
}

function acceptAdmin(data) {
  if (!data?.admin || typeof data.admin.id !== 'string' || !data.admin.id.trim() ||
      typeof data.admin.displayName !== 'string' || !data.admin.displayName.trim()) {
    if (state.authenticated) logout();
    state.authAvailability = 'unavailable';
    status('login-status', '无法确认管理员身份，请稍后重试。', 'error');
    refreshControls();
    throw new AdminRequestError(502, '无法确认管理员身份，请稍后重试。');
  }
  authGeneration++;
  state.admin = { id: data.admin.id, displayName: data.admin.displayName };
  state.authAvailability = 'ready';
  status('login-status');
  setView(true);
}

async function checkSession() {
  if (state.pending) { sessionCheckNeeded = true; return; }
  sessionCheckNeeded = false;
  state.authAvailability = 'checking';
  await perform('login-status', '正在连接…', async () => {
    let data;
    try {
      data = await request('/api/admin/auth/session');
    } catch (error) {
      if (error instanceof ObsoleteAdminRequest) throw error;
      if (error instanceof AdminRequestError && error.status === 401) {
        logout(state.authenticated ? '登录已过期，请重新登录。' : '', state.authenticated);
        return;
      }
      state.authAvailability = 'unavailable';
      if (state.authenticated) {
        logout();
        state.authAvailability = 'unavailable';
        status('login-status', error instanceof AdminRequestError ? error.message : '无法确认登录状态，请重试。', 'error');
        refreshControls();
      }
      throw error;
    }
    acceptAdmin(data);
  });
  if (state.authenticated) refreshMerchants(true);
}

byId('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (state.authAvailability !== 'ready' || state.pending) return;
  const account = byId('admin-account').value.trim();
  const password = byId('admin-password').value;
  const generation = authGeneration;
  byId('admin-password').value = '';
  if (!account || !password) {
    status('login-status', '请输入账号和密码。', 'error');
    return;
  }
  await perform('login-status', '正在登录…', async () => {
    try {
      acceptAdmin(await request('/api/admin/auth/login', { method: 'POST', body: { username: account, password } }));
    } catch (error) {
      if ([0, 404, 405, 501, 502, 503, 504].includes(error.status)) state.authAvailability = 'unavailable';
      throw error;
    } finally {
      if (generation === authGeneration) byId('admin-password').value = '';
    }
    byId('admin-title').focus();
  });
  if (state.authenticated) refreshMerchants(true);
});

byId('login-retry').addEventListener('click', checkSession);
byId('logout').addEventListener('click', () => {
  const statusId = byId('operations').hidden ? 'admin-status' : 'operations-status';
  void perform(statusId, '正在退出…', async () => {
    await request('/api/admin/auth/logout', { method: 'POST', body: {} });
    logout('', true);
  });
});

if (authChannel) authChannel.onmessage = event => {
  if (event.data?.type === 'logout') logout('已在其他页面退出，请重新登录。');
};
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void checkSession();
});

for (const id of workspaces) {
  byId('toggle-' + id).addEventListener('click', () => switchWorkspace(id));
}
for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', () => {
    for (const choice of button.parentElement.querySelectorAll('[data-view]')) {
      choice.setAttribute('aria-pressed', String(choice === button));
      byId(choice.dataset.view).hidden = choice !== button;
    }
  });
}
byId('merchant-search').addEventListener('input', () => {
  state.merchantPage = 0;
  renderMerchantList();
});
for (const button of document.querySelectorAll('[data-merchant-filter]')) {
  button.addEventListener('click', () => {
    state.merchantFilter = button.dataset.merchantFilter;
    state.merchantPage = 0;
    renderMerchantList();
    byId('merchant-table-wrapper').scrollTop = 0;
  });
}
byId('merchant-clear').addEventListener('click', () => {
  state.merchantFilter = 'all';
  state.merchantPage = 0;
  byId('merchant-search').value = '';
  renderMerchantList();
  byId('merchant-search').focus();
});
for (const [action, turn] of [['prev', -1], ['next', 1]]) {
  byId('merchant-' + action).addEventListener('click', () => {
    state.merchantPage += turn;
    renderMerchantList();
    byId('merchant-table-wrapper').scrollTop = 0;
  });
  byId('audit-' + action).addEventListener('click', () => {
    if (state.pending || (turn > 0 && !state.auditNext) || (turn < 0 && state.auditPage <= 0)) return;
    void perform('operations-status', '正在读取操作记录…', async () => { await loadAudit(state.auditPage + turn); status('operations-status'); });
  });
}
byId('refresh-operations').addEventListener('click', loadOperations);

function refreshMerchants(initial = false) {
  if (state.pending) return;
  state.merchantLoad = 'loading';
  renderMerchantList();
  const statusId = state.merchantsLoaded ? 'admin-status' : 'merchant-state-detail';
  void perform(statusId, initial ? '' : '刷新中…', async () => {
    try {
      showMerchants(await request('/api/admin/merchants'));
      status(statusId, initial ? '' : '已刷新。');
    } catch (error) {
      if (error instanceof ObsoleteAdminRequest) throw error;
      state.merchantLoad = 'error';
      state.merchantError = error instanceof AdminRequestError ? error.message : '读取失败，请重试。';
      state.merchantErrorStatus = error.status || 0;
      renderMerchantList();
      if (state.merchantsLoaded) throw new AdminRequestError(error.status || 0, '刷新失败，当前显示上次数据。' + state.merchantError);
      throw error;
    }
  });
}

byId('refresh-merchants').addEventListener('click', () => refreshMerchants());
byId('merchant-retry').addEventListener('click', () => refreshMerchants(true));
byId('merchant-empty-create').addEventListener('click', () => byId('create-merchant').click());

const configTextInputs = [...document.querySelectorAll('[data-config-section]')];
for (const input of configTextInputs) {
  const maximum = CONFIG_TEXT_LIMITS[input.dataset.configSection][input.dataset.configKey];
  // Native maxlength counts UTF-16 units; validation below counts Unicode characters like the backend.
  input.maxLength = maximum * 2;
  input.addEventListener('input', () => validateConfigText(input));
}

function validateConfigText(input) {
  const maximum = CONFIG_TEXT_LIMITS[input.dataset.configSection][input.dataset.configKey];
  const message = configTextError(input.value, maximum);
  input.setCustomValidity(message);
  input.setAttribute('aria-invalid', String(Boolean(message)));
  return message;
}

function readConfigForm() {
  const config = sceneUiConfig(state.config.sceneType);
  for (const input of configTextInputs) config[input.dataset.configSection][input.dataset.configKey] = input.value.trim();
  config.showcase.showCode = byId('config-show-code').checked;
  config.contact.cardStyle = byId('config-card-style').value;
  config.contact.questionnaireMode = byId('config-questionnaire-mode').value;
  return config;
}

function refreshConfigRules() {
  const showCode = byId('config-show-code').checked;
  if (showCode) byId('config-code-details').open = true;
  byId('config-code-hint').hidden = showCode;
  const preview = {
    required: '先填写问卷，再显示联系方式。',
    optional: '直接显示联系方式，可自愿留言。',
    off: '直接显示联系方式，不显示问卷。',
  };
  byId('config-contact-preview').textContent = preview[byId('config-questionnaire-mode').value] || '';
}

function writeConfigForm(config) {
  for (const input of configTextInputs) {
    input.value = config[input.dataset.configSection][input.dataset.configKey];
    validateConfigText(input);
  }
  byId('config-show-code').checked = config.showcase.showCode;
  byId('config-code-details').open = config.showcase.showCode;
  byId('config-card-style').value = config.contact.cardStyle;
  byId('config-questionnaire-mode').value = config.contact.questionnaireMode;
  refreshConfigRules();
}

function refreshConfigControls() {
  const unavailable = state.pending || !state.config?.loaded;
  byId('config-dialog').setAttribute('aria-busy',String(unavailable));
  byId('config-fields').disabled = unavailable;
  byId('config-reset').disabled = unavailable;
  byId('config-save').disabled = unavailable || Boolean(state.config?.pendingScene);
  byId('config-retry').disabled = state.pending;
  refreshConfigRules();
}

async function loadMerchantConfig() {
  const id = state.config?.id;
  const generation = authGeneration;
  if (!id || state.pending) return;
  byId('config-retry').hidden = true;
  byId('config-dialog').setAttribute('aria-busy', 'true');
  await perform('config-status', '正在读取配置…', async () => {
    let detail;
    try { detail = await request(merchantPath({ id })); } catch (error) {
      if (error instanceof ObsoleteAdminRequest) throw error;
      byId('config-retry').hidden = false;
      throw error;
    }
    if (state.config?.id !== id) return;
    const sceneType = detail.sceneType === 'personal' ? 'personal' : 'merchant';
    state.config = { id, loaded: true, sceneType, expiryDirty: false, pendingScene: null };
    byId('config-merchant-name').textContent = detail.name;
    byId('config-scene-type').value = sceneType;
    byId('config-expire-at').value = expireAtDate(detail.expireAt);
    byId('config-expire-at').setCustomValidity('');
    byId('config-ai-flat-daily-limit').value = Number.isInteger(detail.aiFlatDailyLimit) ? detail.aiFlatDailyLimit : 0;
    writeConfigForm(sceneUiConfig(sceneType, detail.uiConfig));
    let loaded;
    try { loaded = await accountConfig.load(id, request); }
    catch (error) { if (state.config?.id === id) { state.config.loaded = false; byId('config-retry').hidden = false; } throw error; }
    if (loaded === false) return;
    if (state.config?.id !== id || !byId('config-dialog').open) return;
    byId('config-fields').hidden = false;
    status('config-status');
  });
  if (generation !== authGeneration) return;
  byId('config-dialog').setAttribute('aria-busy', 'false');
  if (state.config?.loaded) byId('config-scene-type').focus({ preventScroll: true });
}

function openMerchantConfig(merchant) {
  if (state.pending) return;
  state.config = { id: merchant.id, loaded: false, pendingScene: null };
  byId('merchant-config-form').reset();
  byId('config-fields').hidden = true;
  byId('config-scene-confirm').hidden = true;
  byId('config-retry').hidden = true;
  byId('config-merchant-name').textContent = merchant.name;
  openDialog(byId('config-dialog'));
  byId('config-dialog').querySelector('.config-scroll').scrollTop = 0;
  void loadMerchantConfig();
}

function applyScene(sceneType) {
  state.config.sceneType = sceneType;
  state.config.pendingScene = null;
  byId('config-scene-type').value = sceneType;
  byId('config-scene-confirm').hidden = true;
  writeConfigForm(sceneUiConfig(sceneType));
  accountConfig.reset();
  status('config-status', `已预填${sceneLabel(sceneType)}默认，保存后生效。`);
  refreshConfigControls();
}

byId('config-scene-type').addEventListener('change', () => {
  if (!state.config?.loaded || state.pending) return;
  const nextScene = byId('config-scene-type').value;
  const currentScene = state.config.sceneType;
  if (nextScene === currentScene) return;
  if (uiConfigOverrides(currentScene, readConfigForm()) === null) {
    applyScene(nextScene);
    return;
  }
  byId('config-scene-type').value = currentScene;
  state.config.pendingScene = nextScene;
  byId('config-scene-confirm-text').textContent = `切换为${sceneLabel(nextScene)}会替换自定义文案和开关。`;
  byId('config-scene-confirm').hidden = false;
  refreshConfigControls();
});
byId('config-keep-scene').addEventListener('click', () => {
  state.config.pendingScene = null;
  byId('config-scene-confirm').hidden = true;
  refreshConfigControls();
  byId('config-scene-type').focus();
});
byId('config-switch-scene').addEventListener('click', () => {
  if (state.config?.pendingScene) applyScene(state.config.pendingScene);
});
byId('config-reset').addEventListener('click', () => {
  if (state.config?.loaded) applyScene(state.config.sceneType);
});
byId('config-show-code').addEventListener('change', () => {
  if (!byId('config-show-code').checked) byId('config-code-details').open = false;
  refreshConfigRules();
});
byId('config-questionnaire-mode').addEventListener('change', refreshConfigRules);
byId('config-expire-at').addEventListener('input', () => {
  if (state.config) state.config.expiryDirty = true;
  byId('config-expire-at').setCustomValidity('');
});
byId('config-permanent').addEventListener('click', () => {
  byId('config-expire-at').value = '';
  byId('config-expire-at').setCustomValidity('');
  state.config.expiryDirty = true;
});
byId('config-retry').addEventListener('click', () => { void loadMerchantConfig(); });
byId('config-dialog').addEventListener('close', () => {
  // A queued close event from the previous opening must not clear a newly opened draft.
  if (byId('config-dialog').open) return;
  const id = state.config?.id;
  state.config = null;
  accountConfig.clear();
  status('config-status');
  if (id) byId('merchant-config-' + id)?.focus({ preventScroll: true });
});
let configBackdropDown = false;
function outsideConfigPanel(event) {
  const box = byId('config-dialog').getBoundingClientRect();
  return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
}
byId('config-dialog').addEventListener('pointerdown', event => {
  configBackdropDown = event.target === byId('config-dialog') && outsideConfigPanel(event);
});
byId('config-dialog').addEventListener('click', event => {
  if (configBackdropDown && event.target === byId('config-dialog') && outsideConfigPanel(event) && !state.pending) closeDialog(byId('config-dialog'));
  configBackdropDown = false;
});

byId('merchant-config-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!state.config?.loaded || state.config.pendingScene || state.pending) return;
  const form = byId('merchant-config-form');
  for (const input of configTextInputs) {
    if (validateConfigText(input) && byId('config-code-fields').contains(input)) byId('config-code-details').open = true;
  }
  const body = { sceneType: state.config.sceneType, uiConfig: uiConfigOverrides(state.config.sceneType, readConfigForm()),
    aiFlatDailyLimit: Number(byId('config-ai-flat-daily-limit').value) };
  if (state.config.expiryDirty) {
    try { body.expireAt = dateToExpireAt(byId('config-expire-at').value); } catch (error) {
      byId('config-expire-at').setCustomValidity(error.message);
    }
  }
  accountConfig.revealInvalid();
  if (!form.reportValidity()) {
    status('config-status', '请检查标记字段。', 'error');
    return;
  }
  const id = state.config.id;
  await perform('config-status', '正在保存配置…', async () => {
    accountConfig.validate();
    const updated = await request(merchantPath({ id }) + '/config', { method: 'PATCH', body });
    await accountConfig.save(readConfigForm());
    const localRows = state.merchants.map(row => row.id === id ? { ...row, ...updated } : row);
    let rows;
    try { rows = await request('/api/admin/merchants'); } catch (error) {
      if (error instanceof ObsoleteAdminRequest || (error instanceof AdminRequestError && error.status === 401)) throw error;
      showMerchants(localRows);
      closeDialog(byId('config-dialog'));
      status('admin-status', '配置已保存，列表刷新失败，请刷新。', 'error');
      return;
    }
    showMerchants(rows);
    closeDialog(byId('config-dialog'));
    status('admin-status', `已保存 ${updated.name} 的配置。`);
  });
  if (!byId('config-dialog').open) byId('merchant-config-' + id)?.focus({ preventScroll: true });
});

byId('create-merchant').addEventListener('click', () => {
  byId('merchant-create-form').reset();
  byId('merchant-expire-at').setCustomValidity('');
  status('create-merchant-status');
  openDialog(byId('create-merchant-dialog'));
});

byId('merchant-create-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const name = byId('merchant-name').value.trim();
  if (!name) {
    status('create-merchant-status', '请输入账号名称。', 'error');
    byId('merchant-name').focus();
    return;
  }
  const body = { name, sceneType: document.querySelector('#create-scene-options input:checked').value };
  try {
    if (byId('merchant-expire-at').value) body.expireAt = dateToExpireAt(byId('merchant-expire-at').value);
  } catch (error) {
    status('create-merchant-status', error.message, 'error');
    byId('merchant-expire-at').focus();
    return;
  }
  void perform('create-merchant-status', '正在开通账号…', async () => {
    const merchant = await request('/api/admin/merchants', { method: 'POST', body });
    byId('merchant-search').value = '';
    state.merchantFilter = 'all';
    showMerchants([...state.merchants, merchant], merchant.id);
    closeDialog(byId('create-merchant-dialog'));
    status('admin-status', `已开通 ${merchant.name}。`);
  });
});

function openRenameMerchant(merchant) {
  if (state.pending) return;
  state.rename = { id: merchant.id, name: merchant.name };
  byId('merchant-rename-form').reset();
  byId('rename-merchant-current').textContent = `当前名称：${merchant.name}`;
  byId('rename-merchant-name').value = merchant.name;
  status('rename-merchant-status');
  openDialog(byId('rename-merchant-dialog'));
  const input = byId('rename-merchant-name');
  input.focus({ preventScroll: true });
  input.select?.();
}

byId('rename-merchant-dialog').addEventListener('close', () => {
  if (byId('rename-merchant-dialog').open) return;
  state.rename = null;
  status('rename-merchant-status');
});

byId('merchant-rename-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const { id } = state.rename ?? {};
  const merchant = state.merchants.find(entry => entry.id === id);
  if (!merchant || state.pending) return;
  const name = byId('rename-merchant-name').value.trim();
  if (!name || name.length > 100) {
    status('rename-merchant-status', '账号名称不能为空，且不能超过 100 个字符。', 'error');
    byId('rename-merchant-name').focus();
    return;
  }
  if (name === merchant.name) {
    closeDialog(byId('rename-merchant-dialog'));
    return;
  }
  await perform('rename-merchant-status', '正在保存名称…', async () => {
    const updated = await request(merchantPath(merchant), { method: 'PATCH', body: { name } });
    const merged = { ...merchant, ...updated, name: updated.name };
    showMerchants(state.merchants.map(entry => entry.id === merchant.id ? merged : entry), merchant.id);
    closeDialog(byId('rename-merchant-dialog'));
    toast(`已将账号名称修改为「${merged.name}」`);
  });
  if (!byId('rename-merchant-dialog').open) byId('merchant-rename-' + id)?.focus({ preventScroll: true });
});

function openPermissionChange(merchant) {
  state.permissionChange = { id: merchant.id, enabled: !merchant.enabled };
  const action = merchant.enabled ? '停用' : '启用';
  byId('permissions-dialog-title').textContent = `${action}工作台`;
  byId('permissions-merchant-name').textContent = merchant.name;
  byId('permissions-preview').textContent = merchant.enabled
    ? '无法进入工作台、发布或同步名片；已有开通码同时停用。'
    : merchant.isExpired ? '账号已到期，启用后仍需续期。' : '恢复工作台访问及开通码发放。';
  byId('confirm-permissions').classList.toggle('danger', merchant.enabled);
  byId('confirm-permissions').textContent = `确认${action}`;
  status('permission-change-status');
  openDialog(byId('permissions-dialog'));
}

byId('permissions-dialog').addEventListener('close', () => {
  if (byId('permissions-dialog').open) return;
  state.permissionChange = null;
});

byId('permission-change-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const { id, enabled } = state.permissionChange ?? {};
  const merchant = state.merchants.find(entry => entry.id === id);
  if (!merchant) return;

  await perform('permission-change-status', '正在保存工作台权限…', async () => {
    const updatedMerchant = await request(merchantPath(merchant), {
      method: 'PATCH', body: { enabled },
    });
    showMerchants(state.merchants.map((entry) => entry.id === merchant.id ? { ...entry, ...updatedMerchant } : entry));
    closeDialog(byId('permissions-dialog'));
    status('admin-status', `${merchant.name} 的工作台现已${updatedMerchant.enabled ? '启用' : '停用'}。`);
  });
  if (!byId('permissions-dialog').open) byId('merchant-permission-' + id)?.focus();
});

function issueMerchantInvite(merchant) {
  // Legacy invite issuance stays backend-compatible; its row entry is intentionally hidden.
  if (!merchant.enabled || merchant.isExpired === true || state.pending) return;
  clearInvite();
  byId('invite-merchant-name').textContent = merchant.name;
  openDialog(byId('invite-dialog'));
  void perform('invite-status', '正在生成一次性开通码…', async () => {
    const invite = await request(`${merchantPath(merchant)}/invites`, { method: 'POST' });
    byId('invite-code').value = invite.code;
    byId('invite-expiry').textContent = `有效至 ${expiresFormatter.format(new Date(invite.expiresAt))}（北京时间）`;
    byId('invite-result').hidden = false;
    status('invite-status');
    status('admin-status', `已为 ${merchant.name} 发放一次性开通码。`);
  });
}

byId('invite-dialog').addEventListener('close', clearInvite);

for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => closeDialog(byId(button.dataset.close)));
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('cancel', (event) => {
    if (state.pending) event.preventDefault();
  });
}

const copyStatuses = {
  'invite-code': 'invite-copy-status',
};

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const input = byId(button.dataset.copy);
    const statusId = copyStatuses[input.id];
    if (!input.value) return;
    try {
      await navigator.clipboard.writeText(input.value);
      status(statusId, '已复制。');
    } catch {
      input.focus();
      input.select();
      status(statusId, '已选中，请按 Ctrl+C 复制。');
    }
  });
}

document.addEventListener('admin-session-expired', () => {
  if (state.authenticated) logout('登录已过期，请重新登录。', true);
});

setView(false);
void checkSession();
