import {
  api,
  assetImageUrl,
  assetThumbUrl,
  historyImageUrl,
  historyThumbUrl,
  refImageUrl,
  refThumbUrl,
  uploadVideoFile,
} from './api.js';
import { esc, modalShell, toast } from './ui.js';

const STANDARD_SIZES = [
  { id: '1:1', label: '1:1 · 2048×2048' },
  { id: '4:3', label: '4:3 · 2048×1536' },
  { id: '3:4', label: '3:4 · 1536×2048' },
  { id: '16:9', label: '16:9 · 2560×1440' },
  { id: '9:16', label: '9:16 · 1440×2560' },
];
const CUSTOM_SIZE = 'custom';
const MAX_REFS = 14;
const MAX_VIDEO_BYTES = 300 * 1024 * 1024;
const VIDEO_EXTENSIONS = ['mp4', 'mov', 'webm'];
const FRAME_COUNT_MIN = 12;
const FRAME_COUNT_MAX = 30;
const FRAME_COUNT_DEFAULT = 20;

const SUBMIT_COOLDOWN_MS = 800;
const POLL_INTERVAL_MS = 700;
const FILTER_ALL = 'all';
const FILTER_IMPORTED = 'imported';

let state = null;
const ui = {
  selCat: '',
  view: 'session',
  presetFilter: FILTER_ALL, // 中栏第二行预设筛选（仅筛历史图，不改左栏当前预设）
  task: null,
  promptOpen: false,
  jobs: [],          // 活跃任务（queued / preparing / running）
  failedJobs: [],    // 近期失败任务卡（含 task 快照，可重试/装回左栏/忽略）
  submitting: false, // 提交中 + 0.8s 防手滑双击
  pollTimer: null,
  pollErrors: 0,
  tickTimer: null,
  modal: null,
  flashRef: null,
  rightMode: 'assets',
};
let pendingAssetFile = null;
let uploadPreviewUrl = null;
let dragIdx = null;

const frameUi = {
  session: null,
  pack: null,
  selected: new Set(),
  packSelected: new Set(),
  pendingFile: null,
  targetFrames: FRAME_COUNT_DEFAULT,
  stage: '',
  uploadProgress: 0,
  busy: false,
  aiRunning: false,
  aiError: '',
  error: '',
  packName: '',
  garmentPrompt: '',
  lightbox: null,
};

/* ---------- 工具 ---------- */
function channelName(id) {
  const found = (state?.channelMeta || []).find((c) => c.id === id);
  return found ? found.name : id || '';
}

function assetById(id) {
  return (state?.assets || []).find((a) => a.id === id) || null;
}

function historyById(id) {
  return (state?.history || []).find((item) => item.id === id) || null;
}

function currentSession() {
  const sessions = state?.sessions || [];
  return sessions.find((s) => s.id === state.currentSessionId) || sessions[0] || { id: '', name: '会话 1' };
}

function sessionName(id) {
  const found = (state?.sessions || []).find((s) => s.id === id);
  return found ? found.name : '历史会话';
}

function fmtTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function getPreset(id) {
  return (state?.presets || []).find((p) => p.id === id) || null;
}

function isCustomSize(size) {
  return !STANDARD_SIZES.some((s) => s.id === size);
}

function channelDefaultModel(id) {
  const configured = state?.settings?.channels?.[id]?.model;
  if (configured && configured.trim()) return configured.trim();
  return state?.channelDefaults?.[id]?.model || '';
}

function resolvedChannel(task) {
  const preset = task.presetId ? getPreset(task.presetId) : null;
  return task.channelOverride || (preset && preset.channelOverride) || state.settings.globalChannel;
}

function resolvedModel(task) {
  const preset = task.presetId ? getPreset(task.presetId) : null;
  if (task.modelOverride) return task.modelOverride;
  const chId = resolvedChannel(task);
  if (task.channelOverride) return channelDefaultModel(chId);
  if (preset && preset.modelOverride) return preset.modelOverride;
  if (preset && preset.channelOverride && preset.channelOverride !== state.settings.globalChannel) {
    return channelDefaultModel(preset.channelOverride);
  }
  return state.settings.globalModel || '';
}

function isDirty() {
  return !!(ui.task && ui.task.prompt !== ui.task.baselinePrompt);
}

function refKey(kind, sourceId) {
  return `${kind}:${sourceId}`;
}

function refIsMissing(ref) {
  if (ref.kind === 'asset') return !(state.assets || []).some((a) => a.id === ref.sourceId);
  if (ref.kind === 'history') return !(state.history || []).some((h) => h.id === ref.sourceId);
  return false;
}

function refPreviewUrl(ref) {
  if (ref.snapshotUrl) return ref.snapshotUrl;
  if (ref.kind === 'asset') return assetThumbUrl(ref.sourceId);
  if (ref.kind === 'history') return historyThumbUrl(ref.sourceId);
  if (ref.kind === 'local') return refThumbUrl(ref.sourceId);
  return '';
}

function refThumbForReplicate(ref) {
  if (ref.missing && ref.snapshotUrl) return ref.snapshotUrl;
  if (ref.kind === 'asset') return assetThumbUrl(ref.sourceId);
  if (ref.kind === 'history') return historyThumbUrl(ref.sourceId);
  if (ref.kind === 'local') return ref.snapshotUrl || refThumbUrl(ref.sourceId);
  return ref.snapshotUrl || '';
}

function refThumbByKind(kind, sourceId) {
  if (kind === 'asset') return assetThumbUrl(sourceId);
  if (kind === 'history') return historyThumbUrl(sourceId);
  if (kind === 'local') return refThumbUrl(sourceId);
  return '';
}

/* ---------- 生成任务（并发池）辅助 ---------- */
function isActiveStatus(status) {
  return status === 'queued' || status === 'preparing' || status === 'running';
}

function sortByCreated(jobs) {
  return [...jobs].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

function jobLabel(job) {
  const s = (job && job.summary) || {};
  return s.presetName || '生成任务';
}

function jobStatusLabel(job, now = Date.now()) {
  if (!job) return '';
  if (job.status === 'queued') {
    return '排队中' + (job.queuePosition ? ' · 第 ' + job.queuePosition + ' 位' : '');
  }
  const created = new Date(job.createdAt || '').getTime();
  const waited = Number.isNaN(created) ? 0 : Math.max(0, Math.floor((now - created) / 1000));
  if (job.status === 'preparing') return '准备中 · 已等待 ' + waited + 's';
  return '生成中 · 已等待 ' + waited + 's';
}

function jobsSignature(active, failed) {
  return JSON.stringify([
    active.map((j) => [j.id, j.status, j.queuePosition || 0, j.message || '']),
    failed.map((j) => [j.id, j.error || '']),
  ]);
}

/* ---------- 渲染：顶栏 ---------- */
function renderTopbar() {
  const settings = state.settings;
  document.getElementById('topbar').innerHTML =
    '<div class="brand"><span class="brand-mark">生</span><span class="brand-name">生图工作台</span><span class="brand-sub">' + (state.cloudMode ? '云端工作台' : '本地工作台') + '</span></div>'
    + '<div class="topbar-mid">全局默认：' + esc(channelName(settings.globalChannel)) + ' · ' + esc(settings.globalModel || '未设置模型') + '</div>'
    + '<div class="topbar-actions">'
    + '<button class="btn" data-act="open-video-frames">视频抽帧</button>'
    + '<button class="btn" data-act="open-presets">预设管理</button>'
    + '<button class="btn" data-act="open-settings">设置</button>'
    + '</div>';
  const issueRoot = document.getElementById('issue-root');
  if (state.issues && state.issues.length) {
    issueRoot.innerHTML = '<div class="issue-banner" role="alert">文件异常：' + esc(state.issues[0].file || '') + ' · ' + esc(state.issues[0].message || '') + '</div>';
  } else {
    issueRoot.innerHTML = '';
  }
}

/* ---------- 渲染：左栏（提交即解锁：仅 0.8s 防手滑期间禁用生成按钮） ---------- */
function renderLeft() {
  const el = document.getElementById('left');
  const task = ui.task;
  const busy = ui.submitting;
  if (!task) {
    el.innerHTML =
      '<div class="panel-head"><h2>当前出图</h2><button class="btn" data-act="open-preset-picker">+ 新增出图</button></div>'
      + '<div class="left-empty">'
      + '<button class="dashed-add" data-act="open-preset-picker" aria-label="选择出图预设">+</button>'
      + '<p>点击 + 选择出图预设开始</p>'
      + '<p class="muted-sm">预设会自动带入默认提示词与尺寸，可拖入或粘贴参考图</p>'
      + '</div>';
    return;
  }
  const preset = task.presetId ? getPreset(task.presetId) : null;
  const custom = isCustomSize(task.size);
  const defaultChLabel = task.channelOverride
    ? '默认 · 跟随预设/全局'
    : (preset && preset.channelOverride
      ? '默认 · 预设覆盖（' + channelName(preset.channelOverride) + '）'
      : '默认 · 跟随全局');
  const chOptions = '<option value="">' + esc(defaultChLabel) + '</option>' + (state.channelMeta || []).map((c) =>
    '<option value="' + c.id + '"' + (task.channelOverride === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>'
  ).join('');
  const sizeOptions = STANDARD_SIZES.map((s) =>
    '<option value="' + s.id + '"' + (!custom && task.size === s.id ? ' selected' : '') + '>' + esc(s.label) + '</option>'
  ).join('') + '<option value="' + CUSTOM_SIZE + '"' + (custom ? ' selected' : '') + '>自定义…</option>';
  const customSizeField = custom
    ? '<div class="field span2"><label for="size-custom-input">自定义尺寸（原样透传给渠道）</label>'
      + '<input id="size-custom-input" class="input" maxlength="64" value="' + esc(task.size) + '" placeholder="例如：3000x2000 或任意渠道尺寸"></div>'
    : '';
  const model = resolvedModel(task);

  let refsHtml;
  if (task.refs.length) {
    refsHtml = '<div class="refs-grid">' + task.refs.map((ref, i) => {
      const missing = ref.missing || refIsMissing(ref);
      return '<div class="ref-slot' + (ui.flashRef === ref.key ? ' flash' : '') + (missing ? ' missing' : '') + '"'
        + ' draggable="true" data-ref-id="' + esc(ref.key) + '" data-idx="' + i + '">'
        + '<button class="ref-thumb-btn" data-act="ref-zoom" data-id="' + esc(ref.key) + '" aria-label="放大 图' + (i + 1) + '" title="点击放大"><img src="' + esc(ref.thumb || refPreviewUrl(ref)) + '" alt=""></button>'
        + '<div class="ref-info"><span class="ref-num">图' + (i + 1) + '</span>'
        + '<div class="ref-label">' + esc(ref.label || '参考图') + '</div>'
        + '<div class="ref-source">' + esc(ref.source || '本地图') + (missing ? ' · 已删除' : '') + '</div></div>'
        + '<div class="ref-acts">'
        + '<button class="ref-zoom" data-act="ref-zoom" data-id="' + esc(ref.key) + '">放大</button>'
        + '<button class="ref-del" data-act="ref-remove" data-id="' + esc(ref.key) + '" aria-label="移除 图' + (i + 1) + '">×</button>'
        + '</div>'
        + '</div>';
    }).join('') + '</div>';
  } else {
    refsHtml = '<div class="refs-empty">拖入图片或直接粘贴图片<br>也可点击中栏历史图、右栏资产加入参考</div>';
  }

  let promptEditor = '';
  if (ui.promptOpen) {
    promptEditor = '<div class="prompt-editor">'
      + '<div class="section-head"><span class="stitle">提示词 <span class="tag warn" id="prompt-dirty"' + (isDirty() ? '' : ' hidden') + '>已修改</span></span>'
      + '<span class="prompt-hint">修改仅影响当前任务</span></div>'
      + '<textarea id="prompt-input" placeholder="输入本次出图的提示词…">' + esc(task.prompt) + '</textarea>'
      + '<div class="prompt-tools">'
      + '<button class="btn small" data-act="restore-prompt">恢复默认模板</button>'
      + '<span class="prompt-hint">' + (preset ? '' : '当前预设已删除，恢复将还原为最初内容') + '</span>'
      + '</div></div>';
  }

  el.innerHTML =
    '<div class="panel-head"><h2>当前出图</h2><button class="btn" data-act="open-preset-picker">+ 新增出图</button></div>'
    + '<div class="left-body">'
    + '<div class="preset-strip"><span class="pname">' + esc(task.presetName || '未命名') + '</span>'
    + (task.presetDeleted ? '<span class="tag danger">预设已删除</span>' : '<span class="tag blue">预设</span>')
    + '<span class="tag size-tag">' + esc(task.size || '自定义') + '</span></div>'
    + '<div class="params-grid">'
    + '<div class="field"><label for="size-select">尺寸 / 比例</label><select id="size-select" class="input">' + sizeOptions + '</select></div>'
    + '<div class="field"><label for="channel-select">渠道</label><select id="channel-select" class="input">' + chOptions + '</select></div>'
    + customSizeField
    + '<div class="field span2"><label for="model-input">模型 ID（可自由填写）</label><input id="model-input" class="input" value="' + esc(model) + '" placeholder="输入或透传任意模型 ID"></div>'
    + '</div>'
    + '<div><div class="section-head"><span class="stitle">参考图 <span class="counter">' + task.refs.length + ' / ' + MAX_REFS + '</span></span>'
    + '<button class="btn small" data-act="pick-local-refs">+ 本地图片</button></div>' + refsHtml + '</div>'
    + '</div>'
    + '<div class="left-foot">'
    + promptEditor
    + '<div class="footer-row">'
    + '<button class="btn ghost" data-act="toggle-prompt">' + (ui.promptOpen ? '收起提示词 ▾' : '展开提示词 ▴') + '</button>'
    + '<button class="btn primary" id="gen-btn" data-act="generate"' + (busy ? ' disabled' : '') + '>' + (busy ? '提交中…' : '生成') + '</button>'
    + '</div>'
    + '</div>';
}

/* ---------- 渲染：中栏 ---------- */
function renderMiddle() {
  const el = document.getElementById('middle');
  // 第一行「当前会话 / 全部历史」控范围，第二行预设 Tab 控预设类型（叠加筛选）
  const viewItems = (state.history || []).filter((item) =>
    ui.view === 'all' ? true : item.sessionId === state.currentSessionId
  );
  const presets = state.presets || [];
  const presetIds = new Set(presets.map((p) => p.id));
  if (ui.presetFilter !== FILTER_ALL && ui.presetFilter !== FILTER_IMPORTED && !presetIds.has(ui.presetFilter)) {
    ui.presetFilter = FILTER_ALL;
  }
  const hasImported = viewItems.some((item) => item.kind === 'imported');
  if (ui.presetFilter === FILTER_IMPORTED && !hasImported) ui.presetFilter = FILTER_ALL;
  const items = viewItems.filter((item) => {
    if (ui.presetFilter === FILTER_ALL) return true;
    if (ui.presetFilter === FILTER_IMPORTED) return item.kind === 'imported';
    return item.kind !== 'imported' && item.presetId === ui.presetFilter;
  });
  const countByPreset = new Map();
  let importedCount = 0;
  for (const item of viewItems) {
    if (item.kind === 'imported') importedCount += 1;
    else if (item.presetId) countByPreset.set(item.presetId, (countByPreset.get(item.presetId) || 0) + 1);
  }
  const filterChip = (id, label, count) =>
    '<button class="cat-chip' + (ui.presetFilter === id ? ' on' : '') + '" data-act="filter-preset" data-id="' + esc(id) + '">'
    + esc(label) + '<span class="chip-count">' + count + '</span></button>';
  const filterChips = filterChip(FILTER_ALL, '全部', viewItems.length)
    + presets.map((p) => filterChip(p.id, p.name, countByPreset.get(p.id) || 0)).join('')
    + (importedCount ? filterChip(FILTER_IMPORTED, '导入原图', importedCount) : '');
  const activeFilterName = ui.presetFilter === FILTER_ALL ? ''
    : ui.presetFilter === FILTER_IMPORTED ? '导入原图'
      : ((presets.find((p) => p.id === ui.presetFilter) || {}).name || '');
  const cards = items.map((item) => {
    const refText = item.kind === 'imported' ? '本地原图' : (item.refs.length ? '参考 ' + item.refs.length + ' 张' : '无参考图');
    return '<article class="hist-card" data-act="hist-zoom" data-id="' + esc(item.id) + '" tabindex="0">'
      + '<div class="thumb-wrap"><img src="' + esc(historyThumbUrl(item.id)) + '" alt="' + esc(item.presetName) + '" loading="lazy">'
      + (item.kind === 'imported' ? '<span class="tag thumb-tag">导入原图</span>' : '')
      + '<button class="thumb-add" data-act="hist-add" data-id="' + esc(item.id) + '" aria-label="添加为参考图：' + esc(item.presetName) + '" title="添加为参考图">+</button>'
      + '</div>'
      + '<div class="card-meta"><div class="card-title">' + esc(item.presetName) + '</div>'
      + '<div class="card-sub">' + esc(fmtTime(item.createdAt)) + ' · ' + esc(refText) + '</div>'
      + (ui.view === 'all' ? '<div class="card-sub">' + esc(sessionName(item.sessionId)) + '</div>' : '')
      + '</div>'
      + '<div class="card-actions">'
      + '<button class="btn" data-act="hist-add" data-id="' + esc(item.id) + '">添加</button>'
      + '<button class="btn" data-act="hist-params" data-id="' + esc(item.id) + '">参数</button>'
      + (item.kind === 'generated' ? '<button class="btn" data-act="hist-replicate" data-id="' + esc(item.id) + '">复刻</button>' : '')
      + '<button class="btn" data-act="hist-download" data-id="' + esc(item.id) + '">下载</button>'
      + '</div></article>';
  }).join('');
  const placeholders = ui.jobs.map((job) => {
    const s = job.summary || {};
    return '<div class="placeholder-card skeleton" data-job-card="' + esc(job.id) + '">'
      + '<div class="placeholder-thumb"></div>'
      + '<div class="placeholder-title">' + esc(s.presetName || '生成任务') + (s.size ? ' · ' + esc(s.size) : '') + '</div>'
      + '<span class="placeholder-status" data-job-elapsed="' + esc(job.id) + '">' + esc(jobStatusLabel(job)) + '</span>'
      + '<button class="btn small" data-act="job-cancel" data-id="' + esc(job.id) + '">取消</button>'
      + '</div>';
  }).join('');
  const failedCards = ui.failedJobs.map((job) => {
    const s = job.summary || {};
    return '<div class="failed-card" data-job-failed="' + esc(job.id) + '">'
      + '<div class="failed-head"><span class="placeholder-title">' + esc(s.presetName || '生成任务') + (s.size ? ' · ' + esc(s.size) : '') + '</span>'
      + '<button class="btn small" data-act="job-dismiss" data-id="' + esc(job.id) + '">忽略</button></div>'
      + '<div class="failed-error">' + esc(job.error || '生成失败，请稍后重试。') + '</div>'
      + '<div class="failed-actions">'
      + '<button class="btn small primary" data-act="job-retry" data-id="' + esc(job.id) + '">重试</button>'
      + '<button class="btn small" data-act="job-restore" data-id="' + esc(job.id) + '">参数装回左栏</button>'
      + '</div></div>';
  }).join('');
  const hasPending = ui.jobs.length > 0 || ui.failedJobs.length > 0;
  let body;
  if (!items.length && !hasPending) {
    const emptyTitle = activeFilterName
      ? (ui.view === 'all' ? '' : '当前会话中') + '「' + activeFilterName + '」还没有图片'
      : (ui.view === 'all' ? '还没有历史图片' : '当前会话还没有图片');
    const emptyHint = activeFilterName
      ? '点击上方「全部」或切换其他预设可查看其余历史图'
      : '在左栏选择预设并点击「生成」，或点击右上角「导入原图」作为起点';
    body = '<div class="hist-empty"><div class="empty-icon">▣</div><p>' + esc(emptyTitle) + '</p>'
      + '<p class="muted-sm">' + esc(emptyHint) + '</p></div>';
  } else {
    body = '<div class="hist-grid">' + placeholders + failedCards + cards + '</div>';
  }
  el.innerHTML =
    '<div class="panel-head"><h2>历史图</h2>'
    + '<div class="seg"><button class="' + (ui.view === 'session' ? 'on' : '') + '" data-act="view-session">当前会话</button>'
    + '<button class="' + (ui.view === 'all' ? 'on' : '') + '" data-act="view-all">全部历史</button></div>'
    + '<div class="head-actions"><button class="btn small" data-act="new-session">新建会话</button><button class="btn small" data-act="import-original">导入原图</button></div>'
    + '</div>'
    + '<div class="hist-filter" role="tablist" aria-label="按预设筛选历史图">' + filterChips + '</div>'
    + body;
}

/* ---------- 渲染：右栏 ---------- */
function renderRight() {
  const categories = state.categories || [];
  const packs = state.framePacks || [];
  const packMode = ui.rightMode === 'framePacks';
  const chips = categories.map((c) =>
    '<button class="cat-chip' + (!packMode && ui.selCat === c ? ' on' : '') + '" data-act="sel-cat" data-id="' + esc(c) + '">' + esc(c) + '</button>'
  ).join('') + '<button class="cat-chip vf-pack-chip' + (packMode ? ' on' : '') + '" data-act="open-frame-packs">抽帧包<span class="chip-count">' + packs.length + '</span></button>';
  let toolbar;
  let grid;
  if (packMode) {
    toolbar = '<span class="cname">抽帧包 · ' + packs.length + ' 个</span><button class="btn small" data-act="open-video-frames">+ 视频抽帧</button>';
    if (!packs.length) {
      grid = '<div class="empty-state"><div class="empty-icon">▤</div><p>还没有抽帧包</p><p class="muted-sm">点击上方「+ 视频抽帧」上传视频，AI 挑图后保存即可在这里复用</p><button class="btn small" data-act="open-video-frames">+ 视频抽帧</button></div>';
    } else {
      grid = '<div class="asset-grid">' + packs.map((pack) =>
        '<div class="asset-card vf-pack-card">'
        + '<button class="asset-thumb" data-act="open-pack-detail" data-id="' + esc(pack.id) + '" aria-label="打开抽帧包：' + esc(pack.name) + '" title="打开抽帧包"><img src="' + esc(pack.coverThumbUrl || '') + '" alt="' + esc(pack.name) + '" loading="lazy"></button>'
        + '<div class="asset-name">' + esc(pack.name) + '</div>'
        + '<div class="vf-pack-meta">' + pack.frameCount + ' 帧' + (pack.video && pack.video.durationSec ? ' · ' + esc(String(pack.video.durationSec)) + 's' : '') + '</div>'
        + '<div class="asset-actions">'
        + '<button class="btn" data-act="open-pack-detail" data-id="' + esc(pack.id) + '">打开</button>'
        + '<button class="btn" data-act="pack-add-refs" data-id="' + esc(pack.id) + '">填入</button>'
        + '<button class="btn" data-act="pack-delete" data-id="' + esc(pack.id) + '">删除</button>'
        + '</div></div>'
      ).join('') + '</div>';
    }
  } else {
    const assets = (state.assets || []).filter((a) => a.category === ui.selCat);
    toolbar = '<span class="cname">' + esc(ui.selCat || '未分类') + '</span><button class="btn small" data-act="open-asset-upload">上传资产</button>';
    if (!assets.length) {
      grid = '<div class="empty-state"><div class="empty-icon">◫</div><p>「' + esc(ui.selCat || '未分类') + '」暂无资产</p><p class="muted-sm">点击上方「上传资产」添加常用模特、背景或风格参考</p></div>';
    } else {
      grid = '<div class="asset-grid">' + assets.map((a) =>
        '<div class="asset-card">'
        + '<button class="asset-thumb" data-act="asset-zoom" data-id="' + esc(a.id) + '" aria-label="放大查看：' + esc(a.name) + '" title="点击放大"><img src="' + esc(assetThumbUrl(a.id)) + '" alt="' + esc(a.name) + '" loading="lazy"></button>'
        + '<button class="thumb-add" data-act="asset-add" data-id="' + esc(a.id) + '" aria-label="添加为参考图：' + esc(a.name) + '" title="添加为参考图">+</button>'
        + '<div class="asset-name">' + esc(a.name) + '</div>'
        + '<div class="asset-actions"><button class="btn" data-act="asset-add" data-id="' + esc(a.id) + '">添加</button><button class="btn" data-act="asset-manage" data-id="' + esc(a.id) + '">管理</button></div>'
        + '</div>'
      ).join('') + '</div>';
    }
  }
  document.getElementById('right').innerHTML =
    '<div class="panel-head"><h2>资产库</h2><button class="btn small" data-act="open-cat-manage">管理分类</button></div>'
    + '<div class="cat-row">' + chips + '</div>'
    + '<div class="asset-toolbar">' + toolbar + '</div>'
    + grid;
}

/* ---------- 弹窗：预设 ---------- */
function presetFormBody(editing) {
  const preset = editing === 'new' ? null : getPreset(editing);
  const isCustom = preset ? isCustomSize(preset.size) : false;
  const sizeOptions = STANDARD_SIZES.map((s) =>
    '<option value="' + s.id + '"' + (preset && preset.size === s.id ? ' selected' : '') + '>' + esc(s.label) + '</option>'
  ).join('') + '<option value="' + CUSTOM_SIZE + '"' + (isCustom ? ' selected' : '') + '>自定义…</option>';
  const channels = '<option value="">跟随全局默认</option>' + (state.channelMeta || []).map((c) =>
    '<option value="' + c.id + '"' + (preset && preset.channelOverride === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>'
  ).join('');
  return '<div class="form-row"><label for="pm-name">预设名称</label><input id="pm-name" class="input" maxlength="30" value="' + esc(preset ? preset.name : '') + '" placeholder="例如：白底精修图"></div>'
    + '<div class="form-row"><label for="pm-prompt">默认提示词模板</label><textarea id="pm-prompt" class="input" placeholder="输入该预设默认使用的提示词…">' + esc(preset ? preset.prompt : '') + '</textarea></div>'
    + '<div class="form-grid">'
    + '<div class="form-row"><label for="pm-size">默认尺寸 / 比例</label><select id="pm-size" class="input">' + sizeOptions + '</select></div>'
    + '<div class="form-row" id="pm-size-custom-wrap"' + (isCustom ? '' : ' hidden') + '><label for="pm-size-custom">自定义尺寸（原样透传）</label><input id="pm-size-custom" class="input" maxlength="64" value="' + esc(isCustom && preset ? preset.size : '') + '" placeholder="例如：3000x2000 或任意渠道尺寸"></div>'
    + '</div>'
    + '<div class="form-grid">'
    + '<div class="form-row"><label for="pm-channel">默认渠道（选填，留空跟随全局）</label><select id="pm-channel" class="input">' + channels + '</select></div>'
    + '<div class="form-row"><label for="pm-model">默认模型 ID（选填，跟随所选渠道）</label><input id="pm-model" class="input" maxlength="256" value="' + esc(preset ? preset.modelOverride : '') + '" placeholder="留空使用渠道默认模型"></div>'
    + '</div>'
    + '<p class="form-hint">自定义尺寸不会在本地做格式限制，将原样传给渠道判断。</p>';
}

function renderPresetPicker() {
  const opts = state.presets.map((p) => {
    const ch = p.channelOverride ? '预设覆盖 · ' + channelName(p.channelOverride) : '跟随全局';
    return '<button class="preset-opt" data-act="pick-preset" data-id="' + esc(p.id) + '">'
      + '<span class="pn"><span>' + esc(p.name) + '</span><span class="tag">' + esc(p.size) + '</span></span>'
      + '<span class="pp">' + esc(p.prompt || '（空模板，自由输入提示词）') + '</span>'
      + '<span class="pm">' + (p.channelOverride ? '<span class="tag blue">' + esc(ch) + '</span>' : '<span class="tag">' + esc(ch) + '</span>') + '</span>'
      + '</button>';
  }).join('');
  return modalShell('选择出图类型（预设）',
    '<div class="preset-list">' + opts + '</div>',
    '<span class="muted-sm">选择后将清空左栏当前任务，带入该预设的默认提示词与尺寸</span>'
    + '<span class="spacer"></span><button class="btn" data-act="open-presets">预设管理</button><button class="btn" data-act="close-modal">取消</button>', 'wide');
}

function renderPresetModal(modal) {
  if (modal.editing) {
    const editing = modal.editing === 'new' ? null : getPreset(modal.editing);
    return modalShell(editing ? '编辑预设' : '新增预设',
      presetFormBody(modal.editing),
      '<span></span><div class="inline-row"><button class="btn" data-act="pm-cancel">取消</button><button class="btn primary" data-act="pm-save">保存预设</button></div>');
  }
  const rows = state.presets.map((p) =>
    '<div class="manage-row"><div class="mr-main"><div class="mr-name">' + esc(p.name) + '</div>'
    + '<div class="mr-sub">' + esc(p.size) + ' · ' + (p.channelOverride ? '覆盖 ' + esc(channelName(p.channelOverride)) : '跟随全局')
    + ' · ' + esc(p.prompt ? p.prompt.slice(0, 26) + (p.prompt.length > 26 ? '…' : '') : '空模板') + '</div></div>'
    + '<div class="mr-actions"><button class="btn small" data-act="pm-edit" data-id="' + esc(p.id) + '">编辑</button>'
    + '<button class="btn small danger" data-act="pm-delete" data-id="' + esc(p.id) + '">删除</button></div></div>'
  ).join('');
  return modalShell('预设管理',
    '<div class="manage-list">' + rows + '</div><p class="form-hint">修改或删除预设不影响已有历史记录的参数快照；尺寸支持自定义并原样透传给渠道。</p>',
    '<button class="btn" data-act="pm-add">+ 新增预设</button><span class="spacer"></span><button class="btn primary" data-act="close-modal">完成</button>', 'wide');
}

/* ---------- 弹窗：设置 ---------- */
function merchantFlatPresetInfo(selectedId) {
  const presets = state.presets || [];
  if (selectedId) {
    const found = presets.find((p) => p.id === selectedId);
    if (!found) return { ok: false, text: '已选预设不存在或已被删除，请重新选择。' };
    return { ok: true, text: '当前绑定：' + found.name + ' · ' + found.size + (found.channelOverride ? ' · 覆盖 ' + channelName(found.channelOverride) : ' · 跟随全局默认渠道') };
  }
  const auto = presets.find((p) => String(p.name || '').includes('平拍'));
  if (!auto) return { ok: false, text: '未显式指定，且没有名称含「平拍」的预设，商家端提交会失败。' };
  return { ok: true, text: '未显式指定，当前自动匹配：' + auto.name + ' · ' + auto.size };
}

function merchantModelPresetInfo(selectedId) {
  const presets = state.presets || [];
  if (selectedId) {
    const found = presets.find((p) => p.id === selectedId);
    if (!found) return { ok: false, text: '已选预设不存在或已被删除，请重新选择。' };
    return { ok: true, text: '当前绑定：' + found.name + ' · 固定 3:4 输出' + (found.channelOverride ? ' · 覆盖 ' + channelName(found.channelOverride) : ' · 跟随全局默认渠道') };
  }
  const auto = presets.find((p) => String(p.name || '').includes('模特'));
  if (!auto) return { ok: false, text: '未显式指定，且没有名称含「模特」的预设，商家端提交会失败。' };
  return { ok: true, text: '未显式指定，当前自动匹配：' + auto.name + ' · 固定 3:4 输出' };
}

function renderSettingsModal() {
  const settings = state.settings;
  const channelOptions = (selected) => (state.channelMeta || []).map((c) =>
    '<option value="' + c.id + '"' + (c.id === selected ? ' selected' : '') + '>' + esc(c.name) + '</option>'
  ).join('');
  const channelBlocks = (state.channelMeta || []).map((c) => {
    const conf = settings.channels[c.id] || { endpoint: '', model: '' };
    const hasKey = !!(settings.hasKey && settings.hasKey[c.id]);
    return '<div class="settings-channel">'
      + '<div class="settings-channel-head"><span class="name">' + esc(c.name) + '</span>'
      + '<span class="key-status">' + (hasKey ? '<span class="tag ok">Key 已配置</span><button class="btn small" data-act="clear-key" data-id="' + c.id + '">清除</button>' : '<span class="tag">Key 未配置</span>') + '</span></div>'
      + '<div class="form-row"><label for="set-endpoint-' + c.id + '">接口地址</label><input id="set-endpoint-' + c.id + '" class="input" maxlength="2048" value="' + esc(conf.endpoint) + '" placeholder="https://…"></div>'
      + '<div class="form-row"><label for="set-model-' + c.id + '">渠道默认模型 ID（左栏临时切换该渠道时使用）</label><input id="set-model-' + c.id + '" class="input" maxlength="256" value="' + esc(conf.model || '') + '" placeholder="留空使用默认模型"></div>'
      + '<div class="form-row"><label for="set-key-' + c.id + '">API Key（' + (hasKey ? '已保存，留空保持不变' : '可选，保存后加密存储') + '）</label><input id="set-key-' + c.id + '" class="input" type="password" autocomplete="new-password" placeholder="' + (hasKey ? '留空不修改' : '输入 API Key') + '"></div>'
      + '<div class="probe-row"><button class="btn small" data-act="probe-channel" data-id="' + c.id + '">测试连接</button><span class="probe-result" data-probe-result="' + c.id + '"></span></div>'
      + '</div>';
  }).join('');
  const dataDirRow = state.cloudMode
    ? '<div class="data-dir-row"><input id="settings-data-dir" class="input" readonly value="云端持久化卷（服务端数据目录）" aria-label="数据目录"><span class="tag">云端模式</span></div>'
    : '<div class="data-dir-row"><input id="settings-data-dir" class="input" readonly value="' + esc(state.dataDir) + '" aria-label="数据目录路径"><button class="btn" data-act="open-data-dir">打开数据目录</button></div>';
  const secretLabel = state.secretBackend === 'dpapi'
    ? 'Windows DPAPI 加密保存'
    : (state.secretBackend === 'fernet' ? '服务端 Fernet 加密保存（主密钥来自 ST_SECRET_KEY）' : '服务端加密保存');
  const secretNote = state.secretsAvailable === false
    ? ' 当前环境不支持可用的密钥加密后端，无法保存密钥。'
    : '';
  const body =
    '<div class="modal-section-title">数据目录</div>'
    + dataDirRow
    + '<div class="divider"></div>'
    + '<div class="modal-section-title">生图渠道（全局默认）</div>'
    + '<div class="form-grid">'
    + '<div class="form-row"><label for="set-global-channel">默认渠道</label><select id="set-global-channel" class="input">' + channelOptions(settings.globalChannel) + '</select></div>'
    + '<div class="form-row"><label for="set-global-model">默认模型 ID（自由填写）</label><input id="set-global-model" class="input" maxlength="256" value="' + esc(settings.globalModel) + '" placeholder="例如：gpt-image-2"></div>'
    + '</div>'
    + '<div class="form-grid">'
    + '<div class="form-row"><label for="set-max-concurrent">并发生成上限（1–4）</label><input id="set-max-concurrent" class="input" type="number" min="1" max="4" step="1" value="' + esc(String(settings.maxConcurrentJobs ?? 3)) + '"></div>'
    + '<div class="form-row"><label for="set-openai-timeout">自定义 OpenAI 兼容生图超时（秒，60–600）</label><input id="set-openai-timeout" class="input" type="number" min="60" max="600" step="10" value="' + esc(String(settings.openaiTimeoutSeconds ?? 360)) + '"></div>'
    + '</div>'
    + '<p class="form-hint">超出并发生成上限的新任务会自动排队（显示「排队中」），有空位即自动开始；超时仅作用于自定义 OpenAI 兼容渠道的生图请求。</p>'
    + '<div class="divider"></div>'
    + '<div class="modal-section-title">商家端平拍预设</div>'
    + (() => {
      const selectedId = settings.merchantFlatPresetId || '';
      const info = merchantFlatPresetInfo(selectedId);
      const options = '<option value="">自动匹配名称含「平拍」的预设</option>'
        + (state.presets || []).map((p) => '<option value="' + esc(p.id) + '"' + (p.id === selectedId ? ' selected' : '') + '>' + esc(p.name) + ' · ' + esc(p.size) + '</option>').join('');
      return '<div class="form-row"><label for="set-merchant-flat-preset">商家端一键平拍使用的预设</label><select id="set-merchant-flat-preset" class="input">' + options + '</select></div>'
        + '<p class="form-hint" id="set-merchant-flat-hint"><span class="tag ' + (info.ok ? 'ok' : 'warn') + '">' + (info.ok ? '已生效' : '需配置') + '</span> ' + esc(info.text) + '</p>'
        + '<p class="form-hint">手机商家端只能使用该预设的提示词、尺寸与渠道，服务端不接受前端覆盖参数。</p>';
    })()
    + (() => {
      const selectedId = settings.merchantModelPresetId || '';
      const info = merchantModelPresetInfo(selectedId);
      const options = '<option value="">自动匹配名称含「模特」的预设</option>'
        + (state.presets || []).map((p) => '<option value="' + esc(p.id) + '"' + (p.id === selectedId ? ' selected' : '') + '>' + esc(p.name) + ' · ' + esc(p.size) + '</option>').join('');
      return '<div class="form-row"><label for="set-merchant-model-preset">商家端模特图使用的预设</label><select id="set-merchant-model-preset" class="input">' + options + '</select></div>'
        + '<p class="form-hint" id="set-merchant-model-hint"><span class="tag ' + (info.ok ? 'ok' : 'warn') + '">' + (info.ok ? '已生效' : '需配置') + '</span> ' + esc(info.text) + '</p>'
        + '<p class="form-hint">模特图固定 3:4 输出；预设提供服务端提示词、渠道与模型，服务端不接受前端覆盖参数。</p>';
    })()
    + '<div class="divider"></div>'
    + '<div class="modal-section-title">识图 / 文案 AI（独立配置）</div>'
    + '<p class="form-hint">用于 AI 写名称（返回名称、卖点与 2~4 个标签）以及视频抽帧 AI 挑图；接口地址/模型/Key 留空时回退下方旧辅助配置。</p>'
    + '<div class="form-grid">'
    + '<div class="form-row"><label for="set-vision-endpoint">接口地址（OpenAI 兼容，自动拼接 /chat/completions）</label><input id="set-vision-endpoint" class="input" maxlength="2048" value="' + esc(settings.visionEndpoint || '') + '" placeholder="https://api.openai.com/v1"></div>'
    + '<div class="form-row"><label for="set-vision-model">识图模型 ID</label><input id="set-vision-model" class="input" maxlength="256" value="' + esc(settings.visionModel || '') + '" placeholder="例如：gpt-4o-mini / qwen-vl-max"></div>'
    + '</div>'
    + '<div class="form-row"><label for="set-vision-key">识图 AI API Key（' + (settings.hasVisionApiKey ? '已保存，留空保持不变' : '可选，保存后加密存储') + '）</label><input id="set-vision-key" class="input" type="password" autocomplete="new-password" placeholder="' + (settings.hasVisionApiKey ? '留空不修改' : '输入识图 AI 的 API Key') + '"></div>'
    + '<div class="probe-row"><span class="key-status">' + (settings.hasVisionApiKey ? '<span class="tag ok">Key 已配置</span><button class="btn small" data-act="clear-vision-key">清除</button>' : '<span class="tag">Key 未配置</span>') + '</span>'
    + '<button class="btn small" data-act="probe-vision">测试连接</button><span class="probe-result" data-probe-result="vision"></span></div>'
    + '<p class="form-hint">独立保存，与生图渠道 Key 互不影响，页面不回显明文。</p>'
    + '<div class="divider"></div>'
    + '<div class="modal-section-title">兼容旧配置（可选）</div>'
    + '<div class="form-grid">'
    + '<div class="form-row"><label for="set-helper-channel">提示词辅助渠道（备用）</label><select id="set-helper-channel" class="input">' + channelOptions(settings.helperChannel) + '</select></div>'
    + '<div class="form-row"><label for="set-helper-model">辅助模型 ID</label><input id="set-helper-model" class="input" maxlength="256" value="' + esc(settings.helperModel) + '" placeholder="未配置识图 AI 时回退使用"></div>'
    + '</div>'
    + '<div class="form-row"><label for="set-helper-endpoint">辅助接口地址（OpenAI 兼容，自动拼接 /chat/completions）</label><input id="set-helper-endpoint" class="input" maxlength="2048" value="' + esc(settings.helperEndpoint || '') + '" placeholder="https://api.openai.com/v1"></div>'
    + '<div class="divider"></div>'
    + '<div class="modal-section-title">渠道配置与密钥</div>'
    + channelBlocks
    + '<p class="security-note">API Key 使用' + esc(secretLabel) + '，文件权限 600，页面不回显明文，不写入日志、导出或版本库。' + secretNote + '测试连接只调用 /models 探针，不会触发生成或计费。</p>';
  return modalShell('设置', body,
    '<span></span><div class="inline-row"><button class="btn" data-act="close-modal">取消</button><button class="btn primary" data-act="settings-save">保存设置</button></div>', 'wide');
}

/* ---------- 弹窗：分类 / 资产 / 历史参数 / 确认 / 灯箱 ---------- */
function renderCategoryModal() {
  const total = state.categories.length;
  const rows = state.categories.map((c, i) => {
    const count = state.assets.filter((a) => a.category === c).length;
    const lastOne = total <= 1;
    const blocked = count > 0 || lastOne;
    const title = count > 0 ? '分类下还有资产，请先移动或删除资产' : (lastOne ? '至少保留 1 个分类' : '');
    return '<div class="cat-manage-row"><input class="input" id="cat-name-' + i + '" value="' + esc(c) + '" maxlength="20" aria-label="分类名称">'
      + '<button class="btn small" data-act="cat-rename" data-idx="' + i + '">保存</button>'
      + '<button class="btn small danger" data-act="cat-delete" data-id="' + esc(c) + '" data-count="' + count + '"' + (blocked ? ' disabled' : '') + (title ? ' title="' + esc(title) + '"' : '') + '>删除</button></div>';
  }).join('');
  return modalShell('管理分类',
    '<div class="manage-list">' + rows + '</div>'
    + '<p class="form-hint">分类下仍有资产，或只剩最后一个分类时不能删除（至少保留 1 个分类）。</p>'
    + '<div class="cat-manage-row"><input class="input" id="cat-new" maxlength="20" placeholder="输入新分类名称"><button class="btn" data-act="cat-add">+ 添加分类</button></div>',
    '<span></span><button class="btn primary" data-act="close-modal">完成</button>');
}

function renderAssetUploadModal() {
  const options = state.categories.map((c) =>
    '<option value="' + esc(c) + '"' + (c === ui.selCat ? ' selected' : '') + '>' + esc(c) + '</option>'
  ).join('');
  return modalShell('上传资产',
    '<div class="opt-row"><div><div class="ot">选择图片</div><div class="os">支持 PNG / JPEG / WEBP，单张不超过 30 MiB</div></div><button class="btn" data-act="pick-asset-file">选择文件</button><input id="up-file" type="file" accept="image/png,image/jpeg,image/webp" hidden></div>'
    + '<div class="upload-preview" id="up-preview">尚未选择图片</div>'
    + '<div class="form-row"><label for="up-name">资产名称</label><input id="up-name" class="input" maxlength="40" placeholder="例如：模特 D · 全身"></div>'
    + '<div class="form-row"><label for="up-cat">所属分类</label><select id="up-cat" class="input">' + options + '</select></div>',
    '<span></span><div class="inline-row"><button class="btn" data-act="close-modal">取消</button><button class="btn primary" data-act="asset-upload-save">上传</button></div>');
}

function renderAssetManageModal(asset) {
  const options = state.categories.map((c) =>
    '<option value="' + esc(c) + '"' + (c === asset.category ? ' selected' : '') + '>' + esc(c) + '</option>'
  ).join('');
  return modalShell('管理资产',
    '<img class="param-thumb" src="' + esc(assetImageUrl(asset.id)) + '" alt="' + esc(asset.name) + '">'
    + '<div class="form-row"><label for="am-name">资产名称</label><input id="am-name" class="input" maxlength="40" value="' + esc(asset.name) + '"></div>'
    + '<div class="form-row"><label for="am-cat">所属分类</label><select id="am-cat" class="input">' + options + '</select></div>'
    + '<p class="form-hint">原始尺寸 ' + asset.width + ' × ' + asset.height + ' · 内容不可变，修改名称或分类不影响已保存的图片文件。</p>',
    '<button class="btn danger" data-act="am-delete" data-id="' + esc(asset.id) + '">删除资产</button><span class="spacer"></span>'
    + '<button class="btn" data-act="close-modal">取消</button><button class="btn primary" data-act="am-save" data-id="' + esc(asset.id) + '">保存</button>');
}

function renderParamsModal(item) {
  const refList = item.refs.length
    ? '<div class="ref-preview-list">' + item.refs.map((r, i) => {
        const img = refPreviewUrl(r) || '';
        return '<div class="rp">' + (img ? '<img src="' + esc(img) + '" alt="">' : '')
          + '<span>图' + (i + 1) + ' · ' + esc(r.source || '参考图') + ' · ' + esc(r.label || '')
          + (r.missing ? ' <span class="tag danger">已删除</span>' : '') + '</span></div>';
      }).join('') + '</div>'
    : '<span class="muted-sm">无参考图</span>';
  return modalShell(item.kind === 'imported' ? '导入原图 · 参数' : '历史图 · 参数',
    '<img class="param-thumb" src="' + esc(historyThumbUrl(item.id)) + '" alt="' + esc(item.presetName) + '">'
    + '<dl class="param-list">'
    + '<dt>预设</dt><dd>' + esc(item.presetName) + '</dd>'
    + '<dt>时间</dt><dd>' + esc(fmtTime(item.createdAt)) + ' · ' + esc(sessionName(item.sessionId)) + '</dd>'
    + (item.kind === 'imported' ? '' : '<dt>渠道 / 模型</dt><dd>' + esc(channelName(item.channelId)) + ' · ' + esc(item.model) + '</dd>')
    + '<dt>尺寸</dt><dd>' + esc(item.size) + '</dd>'
    + '<dt>参考图</dt><dd>' + refList + '</dd>'
    + '</dl>'
    + (item.kind === 'imported' ? '' : '<div class="modal-section-title">提示词</div><div class="param-block">' + esc(item.prompt || '（空）') + '</div>')
    + '<span class="muted-sm">参数为生成当时的快照，不随预设后续修改而变化；删除仅移除本条历史记录并把图片移入 trash。</span>',
    '<button class="btn danger" data-act="hist-delete" data-id="' + esc(item.id) + '">删除</button><span class="spacer"></span>'
    + (item.kind === 'generated' ? '<button class="btn" data-act="hist-replicate" data-id="' + esc(item.id) + '">复刻参数</button>' : '')
    + '<button class="btn primary" data-act="close-modal">关闭</button>', 'wide');
}

function renderLightbox(modal) {
  if (modal.kind === 'ref') {
    const ref = ui.task && ui.task.refs.find((r) => r.key === modal.id);
    if (!ref) return '';
    const src = ref.missing && ref.snapshotUrl ? ref.snapshotUrl
      : ref.kind === 'asset' ? assetImageUrl(ref.sourceId)
        : ref.kind === 'history' ? historyImageUrl(ref.sourceId)
          : (ref.snapshotUrl || refImageUrl(ref.sourceId));
    return '<div class="overlay dark" data-act="backdrop"><div class="lightbox" data-act="noop">'
      + '<button class="lightbox-close" data-act="close-modal" aria-label="关闭大图">×</button>'
      + '<img class="lightbox-img" src="' + esc(src) + '" alt="' + esc(ref.label || '参考图') + '">'
      + '<div class="lightbox-bar"><span class="lb-title">' + esc(ref.label || '参考图') + '</span><span>' + esc(ref.source || '本地图') + '</span>'
      + '<button class="btn" data-act="close-modal">关闭</button>'
      + '</div></div></div>';
  }
  if (modal.kind === 'history') {
    const item = historyById(modal.id);
    if (!item) return '';
    return '<div class="overlay dark" data-act="backdrop"><div class="lightbox" data-act="noop">'
      + '<button class="lightbox-close" data-act="close-modal" aria-label="关闭大图">×</button>'
      + '<img class="lightbox-img" src="' + esc(historyImageUrl(item.id)) + '" alt="' + esc(item.presetName) + '">'
      + '<div class="lightbox-bar"><span class="lb-title">' + esc(item.presetName) + '</span><span>'
      + esc(fmtTime(item.createdAt)) + ' · ' + esc(item.size) + ' · ' + esc(item.refs.length ? '参考 ' + item.refs.length + ' 张' : '无参考图') + '</span>'
      + '<button class="btn primary" data-act="lightbox-use" data-kind="history" data-id="' + esc(item.id) + '">作为参考图</button>'
      + '<button class="btn" data-act="hist-download" data-id="' + esc(item.id) + '">下载</button>'
      + '<button class="btn" data-act="close-modal">关闭</button>'
      + '</div></div></div>';
  }
  const asset = assetById(modal.id);
  if (!asset) return '';
  return '<div class="overlay dark" data-act="backdrop"><div class="lightbox" data-act="noop">'
    + '<button class="lightbox-close" data-act="close-modal" aria-label="关闭大图">×</button>'
    + '<img class="lightbox-img" src="' + esc(assetImageUrl(asset.id)) + '" alt="' + esc(asset.name) + '">'
    + '<div class="lightbox-bar"><span class="lb-title">' + esc(asset.name) + '</span><span>' + esc(asset.category) + ' · ' + asset.width + ' × ' + asset.height + '</span>'
    + '<button class="btn primary" data-act="lightbox-use" data-kind="asset" data-id="' + esc(asset.id) + '">作为参考图</button>'
    + '<button class="btn" data-act="close-modal">关闭</button>'
    + '</div></div></div>';
}

function renderConfirm(modal) {
  return modalShell(modal.title || '确认',
    '<p class="modal-text">' + esc(modal.text) + '</p>',
    '<span></span><div class="inline-row"><button class="btn" data-act="close-modal">取消</button><button class="btn primary" data-act="confirm-modal">' + esc(modal.confirmLabel || '确定') + '</button></div>', 'narrow');
}

/* ---------- 弹窗：视频抽帧 / 抽帧包 ---------- */
function vfCurrentFrames() {
  if (frameUi.pack) return frameUi.pack.frames || [];
  if (frameUi.session) return frameUi.session.frames || [];
  return [];
}

function vfCurrentSelection() {
  return frameUi.pack ? frameUi.packSelected : frameUi.selected;
}

function vfPickFor(frame) {
  if (frameUi.pack) {
    return frame.category ? { category: frame.category, reason: frame.reason || '' } : null;
  }
  const picks = (frameUi.session && frameUi.session.aiPick && frameUi.session.aiPick.picks) || [];
  return picks.find((item) => item.index === frame.index) || null;
}

function vfOrderedFrames() {
  const frames = vfCurrentFrames();
  if (frameUi.pack) return frames;
  const picks = (frameUi.session && frameUi.session.aiPick && frameUi.session.aiPick.picks) || [];
  const order = new Map(picks.map((item, i) => [item.index, i]));
  return [...frames].sort((a, b) => {
    const oa = order.has(a.index) ? order.get(a.index) : 9999;
    const ob = order.has(b.index) ? order.get(b.index) : 9999;
    return oa === ob ? a.index - b.index : oa - ob;
  });
}

function vfCardHtml(frame, selection) {
  const pick = vfPickFor(frame);
  const selected = selection.has(frame.index);
  const num = frame.index + 1;
  const time = Number(frame.timeSec || 0).toFixed(1);
  const toggleAct = frameUi.pack ? 'vf-pack-toggle' : 'vf-toggle';
  return '<div class="vf-card' + (selected ? ' on' : '') + (pick ? ' picked' : '') + '" data-frame-index="' + frame.index + '">'
    + '<button class="vf-check" data-act="' + toggleAct + '" data-idx="' + frame.index + '" aria-pressed="' + selected + '" aria-label="' + (selected ? '取消选择' : '选择') + '第 ' + num + ' 帧">' + (selected ? '✓' : '') + '</button>'
    + '<button class="vf-thumb-btn" data-act="vf-zoom" data-idx="' + frame.index + '" title="点击放大"><img src="' + esc(frame.thumbUrl) + '" alt="第 ' + num + ' 帧" loading="lazy"></button>'
    + '<div class="vf-card-meta"><div class="vf-frame-no">帧 ' + num + ' · ' + time + 's</div>'
    + (pick ? '<div class="vf-pick-row"><span class="tag blue">' + esc(pick.category || '已选') + '</span>'
      + (pick.reason ? '<span class="vf-reason" title="' + esc(pick.reason) + '">' + esc(pick.reason) + '</span>' : '') + '</div>' : '')
    + '</div></div>';
}

function vfUploadHtml() {
  const busy = frameUi.busy;
  let dropContent;
  if (frameUi.pendingFile) {
    const file = frameUi.pendingFile;
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    dropContent = '<div class="vf-file"><span class="vf-file-icon">▶</span><div><div class="vf-file-name">' + esc(file.name) + '</div>'
      + '<div class="muted-sm">' + mb + ' MB · 点击可重新选择视频</div></div></div>';
  } else {
    dropContent = '<div class="vf-drop-icon">▶</div>'
      + '<p>点击选择视频，或将视频拖拽到此处 / 直接 Ctrl+V 粘贴</p>'
      + '<p class="muted-sm">支持 MP4 / MOV / WebM，单文件不超过 300 MiB</p>';
  }
  let stageHtml = '';
  if (frameUi.stage) {
    const stageText = frameUi.stage === 'uploading' ? '正在上传视频… ' + frameUi.uploadProgress + '%' : '上传完成，正在解码并均匀抽帧…';
    const progressAttrs = frameUi.stage === 'uploading' ? ' max="100" value="' + frameUi.uploadProgress + '"' : '';
    stageHtml = '<div class="vf-progress"><progress id="vf-progress"' + progressAttrs + '></progress>'
      + '<span id="vf-progress-text" class="vf-progress-text">' + esc(stageText) + '</span></div>';
  }
  return '<div class="vf-dropzone' + (busy ? ' busy' : '') + '" id="vf-dropzone" data-act="pick-video-file" tabindex="0" role="button" aria-label="选择视频文件">' + dropContent + '</div>'
    + '<input id="hidden-video-file" type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" hidden>'
    + '<div class="vf-options"><div class="form-row"><label for="vf-target">抽帧数量（' + FRAME_COUNT_MIN + '–' + FRAME_COUNT_MAX + '，默认 ' + FRAME_COUNT_DEFAULT + '）</label>'
    + '<input id="vf-target" class="input" type="number" min="' + FRAME_COUNT_MIN + '" max="' + FRAME_COUNT_MAX + '" step="1" value="' + esc(String(frameUi.targetFrames)) + '"' + (busy ? ' disabled' : '') + '></div>'
    + '<p class="form-hint">按视频时长均匀分段，每段自动选取拉普拉斯方差最清晰的 1 帧；高清原帧留作生图参考，长边 768px 压缩帧用于 AI 识图。</p></div>'
    + stageHtml
    + (frameUi.error ? '<div class="vf-error" role="alert">' + esc(frameUi.error) + '</div>' : '');
}

function vfSessionHtml() {
  const session = frameUi.session;
  const frames = vfOrderedFrames();
  const picks = (session.aiPick && session.aiPick.picks) || [];
  const video = session.video || {};
  const summary = [String(video.durationSec ?? 0) + 's', String(video.width ?? 0) + '×' + String(video.height ?? 0), '共 ' + session.frames.length + ' 帧'].join(' · ');
  return '<div class="vf-summary"><div class="vf-summary-main"><strong>' + esc(session.filename || '视频') + '</strong>'
    + '<span class="muted-sm">' + esc(summary) + '</span></div>'
    + '<span class="vf-count">已选 ' + frameUi.selected.size + ' 帧</span></div>'
    + (picks.length
      ? '<div class="vf-note">AI 已挑选 ' + picks.length + ' 帧，已自动置顶并勾选（' + esc(picks.map((p) => p.category).join(' / ')) + '）；可继续手动勾选或取消。</div>'
      : '<div class="vf-note">可点击「AI 挑图」自动挑选 5~6 张，也可直接在下方手动勾选任意帧。</div>')
    + (frameUi.aiError ? '<div class="vf-error" role="alert">' + esc(frameUi.aiError) + '</div>' : '')
    + (frameUi.aiRunning ? '<div class="vf-note vf-ai-running">AI 正在识别全部压缩帧并挑选最佳画面，请稍候…</div>' : '')
    + '<div class="vf-toolbar"><input id="vf-pack-name" class="input" maxlength="60" placeholder="抽帧包名称（可选，默认按视频名自动生成）" value="' + esc(frameUi.packName) + '"' + (frameUi.busy ? ' disabled' : '') + '></div>'
    + '<div class="vf-grid">' + frames.map((frame) => vfCardHtml(frame, frameUi.selected)).join('') + '</div>'
    + '<div class="vf-prompt-box"><label for="vf-garment-prompt">服装客观描述（garmentPrompt）</label>'
    + '<textarea id="vf-garment-prompt" class="input" rows="3" placeholder="AI 挑图后自动提取，可手动补充或修改"' + (frameUi.busy ? ' disabled' : '') + '>' + esc(frameUi.garmentPrompt) + '</textarea></div>';
}

function vfPackHtml() {
  const pack = frameUi.pack;
  const video = pack.video || {};
  const summary = ['保存于 ' + fmtTime(pack.createdAt), pack.frames.length + ' 帧' + (video.durationSec ? ' · ' + video.durationSec + 's' : '')].join(' · ');
  return '<div class="vf-summary"><div class="vf-summary-main"><strong>' + esc(pack.name) + '</strong>'
    + '<span class="muted-sm">' + esc(summary) + '</span></div>'
    + '<span class="vf-count">已选 ' + frameUi.packSelected.size + ' 帧</span></div>'
    + '<div class="vf-note">抽帧包已持久化保存，可反复复用；勾选后点击「填入当前参考图」把高清原帧送入左栏参考图槽位。</div>'
    + '<div class="vf-grid">' + pack.frames.map((frame) => vfCardHtml(frame, frameUi.packSelected)).join('') + '</div>'
    + (pack.garmentPrompt ? '<div class="vf-prompt-box"><label>服装客观描述（garmentPrompt）</label><div class="param-block">' + esc(pack.garmentPrompt) + '</div></div>' : '');
}

function renderVideoFramesModal() {
  if (frameUi.pack) {
    return modalShell('抽帧包 · ' + (frameUi.pack.name || ''), vfPackHtml(),
      '<button class="btn danger" data-act="pack-delete" data-id="' + esc(frameUi.pack.id) + '">删除抽帧包</button><span class="spacer"></span>'
      + '<button class="btn" data-act="close-modal">关闭</button>'
      + '<button class="btn primary" data-act="vf-pack-fill"' + (frameUi.packSelected.size ? '' : ' disabled') + '>填入当前参考图</button>', 'wide vf-modal');
  }
  if (frameUi.session) {
    const picks = (frameUi.session.aiPick && frameUi.session.aiPick.picks) || [];
    const aiLabel = frameUi.aiRunning ? 'AI 挑图中…' : (picks.length ? '重新 AI 挑图' : 'AI 挑图');
    const disabled = frameUi.busy || frameUi.aiRunning;
    return modalShell('视频抽帧 → AI 挑图', vfSessionHtml(),
      '<button class="btn" data-act="vf-ai-pick"' + (disabled ? ' disabled' : '') + '>' + esc(aiLabel) + '</button>'
      + '<button class="btn" data-act="vf-save-pack"' + (disabled || !frameUi.selected.size ? ' disabled' : '') + '>保存抽帧包</button>'
      + '<span class="spacer"></span>'
      + '<button class="btn" data-act="close-modal">关闭</button>'
      + '<button class="btn primary" data-act="vf-save-fill"' + (disabled || !frameUi.selected.size ? ' disabled' : '') + '>保存并填入参考图</button>', 'wide vf-modal');
  }
  return modalShell('视频抽帧 → AI 挑图', vfUploadHtml(),
    '<span class="muted-sm">视频仅用于抽帧，处理完成后立即删除原视频</span><span class="spacer"></span>'
    + '<button class="btn" data-act="close-modal">取消</button>'
    + '<button class="btn primary" data-act="vf-start-extract"' + (frameUi.busy || !frameUi.pendingFile ? ' disabled' : '') + '>'
    + esc(frameUi.busy ? '处理中…' : '开始抽帧') + '</button>', 'wide vf-modal');
}

function renderFrameLightbox() {
  if (!frameUi.lightbox) return '';
  const frame = frameUi.lightbox.frame;
  const num = frame.index + 1;
  return '<div class="overlay dark frame-lightbox" data-act="vf-lightbox-backdrop"><div class="lightbox" data-act="noop">'
    + '<button class="lightbox-close" data-act="vf-lightbox-close" aria-label="关闭大图">×</button>'
    + '<img class="lightbox-img" src="' + esc(frame.originalUrl) + '" alt="第 ' + num + ' 帧">'
    + '<div class="lightbox-bar"><span class="lb-title">帧 ' + num + '</span><span>'
    + Number(frame.timeSec || 0).toFixed(1) + 's · ' + esc(String(frame.width || 0)) + ' × ' + esc(String(frame.height || 0)) + '</span>'
    + '<button class="btn" data-act="vf-lightbox-close">关闭</button></div></div></div>';
}

function renderModal() {
  const root = document.getElementById('modal-root');
  const modal = ui.modal;
  if (!modal) { root.innerHTML = ''; return; }
  let html = '';
  if (modal.type === 'presetPicker') html = renderPresetPicker();
  else if (modal.type === 'presetManage') html = renderPresetModal(modal);
  else if (modal.type === 'settings') html = renderSettingsModal();
  else if (modal.type === 'categoryManage') html = renderCategoryModal();
  else if (modal.type === 'assetUpload') html = renderAssetUploadModal();
  else if (modal.type === 'videoFrames') html = renderVideoFramesModal();
  else if (modal.type === 'assetManage') {
    const asset = assetById(modal.id);
    html = asset ? renderAssetManageModal(asset) : '';
  } else if (modal.type === 'params') {
    const item = historyById(modal.id);
    html = item ? renderParamsModal(item) : '';
  } else if (modal.type === 'lightbox') html = renderLightbox(modal);
  else if (modal.type === 'confirm') html = renderConfirm(modal);
  if (modal.type === 'videoFrames') html += renderFrameLightbox();
  root.innerHTML = html;
}

function render() {
  if (!state) return;
  renderTopbar();
  renderLeft();
  renderMiddle();
  renderRight();
  renderModal();
}

function cleanupUploadPreview() {
  if (uploadPreviewUrl) {
    try { URL.revokeObjectURL(uploadPreviewUrl); } catch { /* ignore */ }
    uploadPreviewUrl = null;
  }
  pendingAssetFile = null;
}

function closeModal() {
  cleanupUploadPreview();
  frameUi.lightbox = null;
  ui.modal = null;
  render();
}

/* ---------- 数据加载与通用操作 ---------- */
async function refresh() {
  state = await api.getState();
  if (!state.categories.includes(ui.selCat)) ui.selCat = state.categories[0] || '';
  render();
}

async function run(task, successMessage) {
  try {
    await task();
    if (successMessage) toast(successMessage);
    return true;
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error));
    return false;
  }
}

/* ---------- 参考图 ---------- */
function flashRefSlot(key) {
  ui.flashRef = key;
  render();
  setTimeout(() => {
    if (ui.flashRef === key) {
      ui.flashRef = null;
      render();
    }
  }, 900);
}

function addRefFromItem(ref) {
  if (!ui.task) { toast('请先点击 + 选择出图类型'); return; }
  const key = refKey(ref.kind, ref.sourceId);
  const index = ui.task.refs.findIndex((item) => item.key === key);
  if (index >= 0) {
    flashRefSlot(key);
    toast('已在参考图中（图' + (index + 1) + '）');
    return;
  }
  if (ui.task.refs.length >= MAX_REFS) { toast('参考图最多 ' + MAX_REFS + ' 张'); return; }
  ui.task.refs.push({ ...ref, key });
  render();
}

async function addRefFromFiles(fileList, sourceLabel) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  if (!ui.task) { toast('请先点击 + 选择出图类型'); return; }
  for (const file of files) {
    if (ui.task.refs.length >= MAX_REFS) { toast('参考图最多 ' + MAX_REFS + ' 张'); break; }
    if (!file.type || !file.type.startsWith('image/')) { toast('仅支持图片文件'); continue; }
    const form = new FormData();
    form.append('file', file, file.name || 'paste.png');
    try {
      const { ref } = await api.uploadRef(form);
      const label = (file.name || '粘贴图片').replace(/\.[^.]+$/, '').slice(0, 24) || '粘贴图片';
      addRefFromItem({
        kind: 'local',
        sourceId: ref.id,
        label,
        source: sourceLabel,
        thumb: refThumbUrl(ref.id),
      });
    } catch (error) {
      toast(error instanceof Error ? error.message : '参考图上传失败');
    }
  }
}

function reorderRef(from, to) {
  if (!ui.task) return;
  if (Number.isNaN(from) || Number.isNaN(to) || from === to) return;
  const refs = ui.task.refs;
  if (from < 0 || from >= refs.length || to < 0 || to >= refs.length) return;
  const [item] = refs.splice(from, 1);
  refs.splice(to, 0, item);
  render();
}

/* ---------- 任务与预设 ---------- */
function applyPreset(presetId) {
  const preset = getPreset(presetId);
  if (!preset) { toast('预设不存在'); return; }
  ui.task = {
    presetId: preset.id,
    presetName: preset.name,
    presetDeleted: false,
    prompt: preset.prompt,
    baselinePrompt: preset.prompt,
    size: preset.size,
    customSize: isCustomSize(preset.size) ? preset.size : '',
    channelOverride: '',
    modelOverride: '',
    refs: [],
  };
  ui.promptOpen = false;
  ui.modal = null;
  render();
  toast('已新建「' + preset.name + '」出图任务');
}

function openPresetPicker() {
  ui.modal = { type: 'presetPicker' };
  render();
}

function pickPreset(presetId) {
  if (isDirty()) {
    ui.modal = {
      type: 'confirm',
      title: '切换出图类型',
      text: '当前提示词已修改但尚未生成，选择新预设会丢弃这些修改。',
      confirmLabel: '丢弃并新建',
      action: 'applyPreset',
      payload: presetId,
    };
    render();
    return;
  }
  applyPreset(presetId);
}

function restorePrompt() {
  if (!ui.task) return;
  const preset = ui.task.presetId ? getPreset(ui.task.presetId) : null;
  ui.task.prompt = preset ? preset.prompt : ui.task.baselinePrompt;
  render();
  toast('已恢复默认提示词模板');
}

/* ---------- 生成任务：提交、轮询、占位卡读秒、失败卡 ---------- */
const submittedPrompts = new Map();

function setSubmitState(on) {
  const btn = document.getElementById('gen-btn');
  if (!btn) return;
  btn.disabled = on;
  btn.textContent = on ? '提交中…' : '生成';
}

function stopJobPolling() {
  if (ui.pollTimer) {
    clearTimeout(ui.pollTimer);
    ui.pollTimer = null;
  }
}

function ensureTicker() {
  if (ui.tickTimer) return;
  if (!ui.jobs.length) return;
  ui.tickTimer = setInterval(() => {
    if (!ui.jobs.length) {
      clearInterval(ui.tickTimer);
      ui.tickTimer = null;
      return;
    }
    const now = Date.now();
    document.querySelectorAll('[data-job-elapsed]').forEach((node) => {
      const job = ui.jobs.find((j) => j.id === node.getAttribute('data-job-elapsed'));
      if (job) node.textContent = jobStatusLabel(job, now);
    });
  }, 1000);
}

function hasActiveJobs() {
  return ui.jobs.length > 0;
}

async function refreshStateSilent() {
  // 只刷新顶栏/中栏/右栏，不重绘左栏，避免用户在左栏输入时被抢焦点
  try {
    state = await api.getState();
    if (!state.categories.includes(ui.selCat)) ui.selCat = state.categories[0] || '';
    renderTopbar();
    renderMiddle();
    renderRight();
  } catch {
    renderMiddle();
  }
}

async function applyJobsSnapshot(jobs, { fromPoll = false } = {}) {
  const active = sortByCreated(jobs.filter((j) => isActiveStatus(j.status)));
  const failed = jobs.filter((j) => j.status === 'failed');
  const finished = ui.jobs.filter((old) => !active.some((j) => j.id === old.id));
  let anySuccess = false;
  const toasts = [];
  const extraFailed = [];
  if (fromPoll && finished.length) {
    for (const old of finished) {
      const sentPrompt = submittedPrompts.get(old.id);
      submittedPrompts.delete(old.id);
      try {
        const { job } = await api.getJob(old.id);
        if (job.status === 'succeeded') {
          anySuccess = true;
          toasts.push('生成完成，已加入中栏历史图池');
          // 左栏仍是提交时的同一提示词 → 清除「已修改」标记
          if (sentPrompt !== undefined && ui.task && ui.task.prompt === sentPrompt) {
            ui.task.baselinePrompt = ui.task.prompt;
            const badge = document.getElementById('prompt-dirty');
            if (badge) badge.hidden = !isDirty();
          }
        } else if (job.status === 'failed') {
          toasts.push('「' + jobLabel(job) + '」生成失败，可重试或装回左栏');
          if (!failed.some((f) => f.id === job.id)) extraFailed.push(job);
        }
      } catch { /* 单条状态查询失败不影响其他任务 */ }
    }
  }
  const nextFailed = [...failed, ...extraFailed];
  const before = jobsSignature(ui.jobs, ui.failedJobs);
  ui.jobs = active;
  ui.failedJobs = nextFailed;
  const after = jobsSignature(ui.jobs, ui.failedJobs);
  if (anySuccess) await refreshStateSilent();
  else if (before !== after || (fromPoll && finished.length)) renderMiddle();
  ensureTicker();
  toasts.forEach((message) => toast(message));
  if (hasActiveJobs()) scheduleJobPoll();
  else stopJobPolling();
}

function scheduleJobPoll(delay = POLL_INTERVAL_MS) {
  stopJobPolling();
  if (!hasActiveJobs()) return;
  ui.pollTimer = setTimeout(async () => {
    ui.pollTimer = null;
    if (!hasActiveJobs()) return;
    try {
      const { jobs } = await api.listJobs();
      ui.pollErrors = 0;
      await applyJobsSnapshot(jobs, { fromPoll: true });
    } catch (error) {
      ui.pollErrors += 1;
      if (ui.pollErrors <= 5 && hasActiveJobs()) {
        scheduleJobPoll(1000);
        return;
      }
      toast('无法获取生成状态，请刷新页面重试');
    }
  }, delay);
}

async function recoverJobs() {
  // 刷新/重启页面后恢复：中栏占位卡 + 读秒 + 近期失败卡
  try {
    const { jobs } = await api.listJobs();
    await applyJobsSnapshot(jobs, { fromPoll: false });
  } catch { /* 恢复失败不阻断工作台主流程 */ }
}

function cooldownSubmit() {
  // 拿到 jobId 后仅约 0.8s 防手滑双击，随后左栏立即解锁
  setTimeout(() => {
    ui.submitting = false;
    setSubmitState(false);
  }, SUBMIT_COOLDOWN_MS);
}

async function submitPayload(payload, message) {
  const { job } = await api.generate(payload);
  submittedPrompts.set(job.id, payload.prompt || '');
  if (!ui.jobs.some((j) => j.id === job.id)) {
    ui.jobs = sortByCreated([...ui.jobs, job]);
  }
  renderMiddle();
  ensureTicker();
  scheduleJobPoll(400);
  if (message) toast(message);
  return job;
}

async function generate() {
  if (ui.submitting || !ui.task) return;
  const task = ui.task;
  if (!task.prompt.trim()) {
    ui.promptOpen = true;
    render();
    toast('请先输入提示词');
    return;
  }
  if (!task.size || !task.size.trim()) {
    toast('请选择或输入尺寸');
    return;
  }
  if (task.refs.some((ref) => ref.missing || refIsMissing(ref))) {
    toast('有参考图的源素材已删除，请移除后再生成');
    return;
  }
  const chId = resolvedChannel(task);
  const model = resolvedModel(task);
  if (!chId || !model) {
    toast('请先在设置中配置生图渠道与模型');
    return;
  }
  const payload = {
    presetId: task.presetId,
    presetName: task.presetName,
    prompt: task.prompt,
    size: task.size,
    channelOverride: task.channelOverride,
    modelOverride: task.modelOverride,
    refs: task.refs.map((ref) => ({ kind: ref.kind, sourceId: ref.sourceId, label: ref.label, source: ref.source })),
  };
  ui.submitting = true;
  setSubmitState(true);
  try {
    await submitPayload(payload, '已提交生成任务，可继续装配下一张');
    cooldownSubmit();
  } catch (error) {
    ui.submitting = false;
    setSubmitState(false);
    toast('无法开始生成：' + (error instanceof Error ? error.message : '提交生成任务失败'));
  }
}

function findFailedJob(jobId) {
  return ui.failedJobs.find((job) => job.id === jobId) || null;
}

function upsertFailedJob(job) {
  if (!job || job.status !== 'failed') return;
  if (!ui.failedJobs.some((f) => f.id === job.id)) {
    ui.failedJobs = [...ui.failedJobs, job];
  }
}

async function cancelJob(jobId) {
  try {
    const { job } = await api.cancelJob(jobId);
    submittedPrompts.delete(jobId);
    ui.jobs = ui.jobs.filter((j) => j.id !== jobId);
    if (job.status === 'succeeded') {
      await refreshStateSilent();
      toast('生成完成，已加入中栏历史图池');
    } else {
      if (job.status === 'failed') upsertFailedJob(job);
      renderMiddle();
      toast('已取消生成');
    }
    if (hasActiveJobs()) scheduleJobPoll(400);
    else stopJobPolling();
  } catch (error) {
    toast(error instanceof Error ? error.message : '取消生成失败');
  }
}

function jobPayload(job) {
  const task = job.task || {};
  return {
    presetId: task.presetId || null,
    presetName: task.presetName || '未命名预设',
    prompt: task.prompt || '',
    size: task.size || '',
    channelOverride: task.channelOverride || '',
    modelOverride: task.modelOverride || '',
    refs: (task.refs || []).map((ref) => ({
      kind: ref.kind,
      sourceId: ref.sourceId,
      label: ref.label,
      source: ref.source,
    })),
  };
}

async function retryJob(jobId) {
  const job = findFailedJob(jobId);
  if (!job || !job.task) { toast('缺少任务参数，无法重试'); return; }
  if (ui.submitting) return;
  ui.submitting = true;
  try {
    // 旧失败卡已在服务端标记忽略，刷新后不再出现
    await api.dismissJob(jobId).catch(() => {});
    ui.failedJobs = ui.failedJobs.filter((f) => f.id !== jobId);
    await submitPayload(jobPayload(job), '已重新提交「' + jobLabel(job) + '」');
    cooldownSubmit();
  } catch (error) {
    ui.submitting = false;
    renderMiddle();
    toast('重试提交失败：' + (error instanceof Error ? error.message : '未知错误'));
  }
}

function restoreJobToLeft(jobId) {
  const job = findFailedJob(jobId);
  if (!job || !job.task) return;
  const task = job.task;
  const preset = (task.presetId && getPreset(task.presetId)) || null;
  const refs = (task.refs || []).map((ref) => ({
    key: refKey(ref.kind, ref.sourceId),
    kind: ref.kind,
    sourceId: ref.sourceId,
    label: ref.label,
    source: ref.source,
    thumb: refThumbByKind(ref.kind, ref.sourceId),
  }));
  ui.task = {
    presetId: preset ? preset.id : (task.presetId || null),
    presetName: preset ? preset.name : (task.presetName || '未命名预设'),
    presetDeleted: !preset,
    prompt: task.prompt || '',
    baselinePrompt: task.prompt || '',
    size: task.size || '1:1',
    customSize: isCustomSize(task.size || '1:1') ? task.size : '',
    channelOverride: task.channelOverride || '',
    modelOverride: task.modelOverride || '',
    refs,
  };
  ui.promptOpen = false;
  ui.modal = null;
  render();
  const missingCount = refs.filter((ref) => refIsMissing(ref)).length;
  if (missingCount) toast('已装回左栏；有 ' + missingCount + ' 张参考图的源素材已删除，请移除后再生成');
  else toast('已把失败任务参数装回左栏，可修改后重新生成');
}

async function dismissJob(jobId) {
  try {
    await api.dismissJob(jobId);
    ui.failedJobs = ui.failedJobs.filter((f) => f.id !== jobId);
    renderMiddle();
  } catch (error) {
    toast(error instanceof Error ? error.message : '忽略失败任务失败');
  }
}

/* ---------- 预设保存 ---------- */
async function savePreset() {
  const name = (document.getElementById('pm-name').value || '').trim();
  if (!name) { toast('请输入预设名称'); return; }
  const prompt = document.getElementById('pm-prompt').value || '';
  const sizeSelect = document.getElementById('pm-size').value;
  const customInput = document.getElementById('pm-size-custom');
  const size = sizeSelect === CUSTOM_SIZE ? (customInput.value || '').trim() : sizeSelect;
  if (!size) { toast('请输入自定义尺寸'); return; }
  const channelOverride = document.getElementById('pm-channel').value;
  const modelOverride = (document.getElementById('pm-model').value || '').trim();
  const payload = { name, prompt, size, channelOverride, modelOverride };
  const editingId = ui.modal.editing;
  await run(async () => {
    if (editingId === 'new') await api.createPreset(payload);
    else await api.updatePreset(editingId, payload);
    if (editingId !== 'new' && ui.task && ui.task.presetId === editingId) ui.task.presetName = name;
    ui.modal = { type: 'presetManage' };
    await refresh();
  }, '预设已保存');
}

/* ---------- 设置保存 ---------- */
async function saveSettings() {
  const endpointUpdates = {};
  for (const channel of state.channelMeta) {
    const endpoint = document.getElementById('set-endpoint-' + channel.id);
    const model = document.getElementById('set-model-' + channel.id);
    endpointUpdates[channel.id] = {
      endpoint: endpoint ? endpoint.value.trim() : '',
      model: model ? model.value.trim() : '',
    };
  }
  const maxConcurrentJobs = Number(document.getElementById('set-max-concurrent').value);
  const openaiTimeoutSeconds = Number(document.getElementById('set-openai-timeout').value);
  if (!Number.isInteger(maxConcurrentJobs) || maxConcurrentJobs < 1 || maxConcurrentJobs > 4) {
    toast('并发生成上限需为 1–4 的整数');
    return;
  }
  if (!Number.isInteger(openaiTimeoutSeconds) || openaiTimeoutSeconds < 60 || openaiTimeoutSeconds > 600) {
    toast('自定义 OpenAI 兼容生图超时需为 60–600 的整数秒');
    return;
  }
  const payload = {
    globalChannel: document.getElementById('set-global-channel').value,
    globalModel: (document.getElementById('set-global-model').value || '').trim(),
    helperChannel: document.getElementById('set-helper-channel').value,
    helperModel: (document.getElementById('set-helper-model').value || '').trim(),
    helperEndpoint: (document.getElementById('set-helper-endpoint')?.value || '').trim(),
    merchantFlatPresetId: (document.getElementById('set-merchant-flat-preset')?.value || ''),
    merchantModelPresetId: (document.getElementById('set-merchant-model-preset')?.value || ''),
    visionEndpoint: (document.getElementById('set-vision-endpoint')?.value || '').trim(),
    visionModel: (document.getElementById('set-vision-model')?.value || '').trim(),
    maxConcurrentJobs,
    openaiTimeoutSeconds,
    channels: endpointUpdates,
  };
  const visionKey = (document.getElementById('set-vision-key')?.value || '').trim();
  const keys = state.channelMeta.map((channel) => ({
    channel: channel.id,
    key: (document.getElementById('set-key-' + channel.id)?.value || '').trim(),
  })).filter((item) => item.key);
  const saved = await run(async () => {
    await api.updateSettings(payload);
    for (const item of keys) await api.setSecret(item.channel, item.key);
    if (visionKey) await api.setVisionKey(visionKey);
    await refresh();
  });
  if (saved) {
    ui.modal = null;
    render();
    toast((keys.length || visionKey) ? '设置与密钥已保存' : '设置已保存');
  }
}

/* ---------- 历史图操作 ---------- */
function replicateItem(item) {
  const preset = (item.presetId && getPreset(item.presetId)) || state.presets.find((p) => p.name === item.presetName) || null;
  const refs = (item.refs || []).map((ref) => ({
    key: refKey(ref.kind, ref.sourceId),
    kind: ref.kind,
    sourceId: ref.sourceId,
    label: ref.label,
    source: ref.source,
    thumb: refThumbForReplicate(ref),
    missing: !!ref.missing,
    snapshotUrl: ref.snapshotUrl || '',
  }));
  ui.task = {
    presetId: preset ? preset.id : null,
    presetName: item.presetName,
    presetDeleted: !preset,
    prompt: item.prompt,
    baselinePrompt: item.prompt,
    size: item.size || '1:1',
    customSize: isCustomSize(item.size || '1:1') ? item.size : '',
    channelOverride: item.explicitChannelOverride || item.channelId || '',
    modelOverride: item.explicitModelOverride || item.model || '',
    refs,
  };
  ui.promptOpen = false;
  ui.modal = null;
  render();
  const missingCount = refs.filter((ref) => ref.missing).length;
  if (missingCount) toast('已回填历史参数；有 ' + missingCount + ' 张参考图的源素材已删除，请移除后再生成');
  else toast('已回填历史参数，点击「生成」即可复刻');
}

function downloadItem(item) {
  if (!item) return;
  const ext = (item.file || '').split('.').pop() || 'png';
  const anchor = document.createElement('a');
  anchor.href = historyImageUrl(item.id);
  anchor.download = '生图工作台_' + (item.presetName || '图片') + '_' + fmtTime(item.createdAt).replace(/[ :]/g, '-') + '.' + ext;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  toast('已开始下载到本地');
}

async function importOriginalFile(file) {
  if (!file || !file.type || !file.type.startsWith('image/')) { toast('仅支持图片文件'); return; }
  const form = new FormData();
  form.append('file', file, file.name || 'import.png');
  await run(async () => {
    await api.importOriginal(form);
    ui.view = 'session';
    await refresh();
  }, '已导入原图到当前会话');
}

/* ---------- 视频抽帧 / 抽帧包操作 ---------- */
function resetFrameUi() {
  frameUi.session = null;
  frameUi.pack = null;
  frameUi.selected = new Set();
  frameUi.packSelected = new Set();
  frameUi.pendingFile = null;
  frameUi.targetFrames = FRAME_COUNT_DEFAULT;
  frameUi.stage = '';
  frameUi.uploadProgress = 0;
  frameUi.busy = false;
  frameUi.aiRunning = false;
  frameUi.aiError = '';
  frameUi.error = '';
  frameUi.packName = '';
  frameUi.garmentPrompt = '';
  frameUi.lightbox = null;
}

function openVideoFrames() {
  resetFrameUi();
  ui.modal = { type: 'videoFrames' };
  render();
}

async function openFramePackDetail(packId) {
  try {
    const { pack } = await api.getFramePack(packId);
    resetFrameUi();
    frameUi.pack = pack;
    frameUi.packSelected = new Set((pack.frames || []).map((frame) => frame.index));
    ui.modal = { type: 'videoFrames' };
    render();
  } catch (error) {
    toast(error instanceof Error ? error.message : '打开抽帧包失败');
  }
}

function vfSelectFile(file) {
  if (!file || frameUi.busy) return;
  const rawName = String(file.name || '');
  const ext = rawName.includes('.') ? rawName.split('.').pop().toLowerCase() : '';
  const type = String(file.type || '').toLowerCase();
  const typeExt = type === 'video/quicktime' ? 'mov' : (type === 'video/webm' ? 'webm' : (type === 'video/mp4' ? 'mp4' : ''));
  let normalized = file;
  if (!VIDEO_EXTENSIONS.includes(ext)) {
    if (!typeExt) { toast('仅支持 MP4 / MOV / WebM 视频'); return; }
    normalized = new File([file], 'pasted.' + typeExt, { type: file.type || 'video/' + typeExt });
  }
  if (normalized.size > MAX_VIDEO_BYTES) { toast('视频文件不能超过 300 MiB'); return; }
  frameUi.pendingFile = normalized;
  frameUi.error = '';
  frameUi.stage = '';
  frameUi.uploadProgress = 0;
  renderModal();
}

function vfUpdateProgressDom() {
  const progress = document.getElementById('vf-progress');
  const text = document.getElementById('vf-progress-text');
  if (text) {
    text.textContent = frameUi.stage === 'uploading'
      ? '正在上传视频… ' + frameUi.uploadProgress + '%'
      : '上传完成，正在解码并均匀抽帧…';
  }
  if (!progress) return;
  if (frameUi.stage === 'uploading') {
    progress.setAttribute('max', '100');
    progress.value = frameUi.uploadProgress;
  } else {
    progress.removeAttribute('value');
  }
}

async function vfStartExtract() {
  if (frameUi.busy || !frameUi.pendingFile) {
    if (!frameUi.pendingFile) toast('请先选择视频文件');
    return;
  }
  const targetInput = document.getElementById('vf-target');
  const targetFrames = Number(targetInput ? targetInput.value : frameUi.targetFrames);
  if (!Number.isInteger(targetFrames) || targetFrames < FRAME_COUNT_MIN || targetFrames > FRAME_COUNT_MAX) {
    toast('抽帧数量需为 ' + FRAME_COUNT_MIN + '–' + FRAME_COUNT_MAX + ' 的整数');
    return;
  }
  frameUi.targetFrames = targetFrames;
  const file = frameUi.pendingFile;
  frameUi.busy = true;
  frameUi.stage = 'uploading';
  frameUi.uploadProgress = 0;
  frameUi.error = '';
  frameUi.aiError = '';
  renderModal();
  try {
    const data = await uploadVideoFile(file, targetFrames, {
      onProgress: (percent) => {
        frameUi.uploadProgress = percent;
        if (percent >= 100 && frameUi.stage === 'uploading') frameUi.stage = 'extracting';
        vfUpdateProgressDom();
      },
    });
    frameUi.session = data.session;
    frameUi.selected = new Set();
    frameUi.garmentPrompt = (data.session.aiPick && data.session.aiPick.garmentPrompt) || '';
    frameUi.packName = '';
    frameUi.pendingFile = null;
    frameUi.busy = false;
    frameUi.stage = '';
    frameUi.uploadProgress = 0;
    renderModal();
    toast('已抽取 ' + data.session.frames.length + ' 帧，可点击「AI 挑图」或手动勾选');
  } catch (error) {
    frameUi.busy = false;
    frameUi.stage = '';
    frameUi.uploadProgress = 0;
    frameUi.error = error instanceof Error ? error.message : String(error);
    renderModal();
    toast(frameUi.error);
  }
}

function vfToggle(index) {
  if (!frameUi.session) return;
  if (frameUi.selected.has(index)) frameUi.selected.delete(index);
  else frameUi.selected.add(index);
  renderModal();
}

function vfPackToggle(index) {
  if (!frameUi.pack) return;
  if (frameUi.packSelected.has(index)) frameUi.packSelected.delete(index);
  else frameUi.packSelected.add(index);
  renderModal();
}

function vfZoom(index) {
  const frame = vfCurrentFrames().find((item) => item.index === index);
  if (!frame) return;
  frameUi.lightbox = { frame };
  renderModal();
}

async function vfAiPick() {
  if (!frameUi.session || frameUi.busy || frameUi.aiRunning) return;
  frameUi.aiRunning = true;
  frameUi.aiError = '';
  renderModal();
  try {
    const data = await api.pickVideoFrames(frameUi.session.id);
    const nextSession = data.session || frameUi.session;
    const picks = data.picks || (nextSession.aiPick && nextSession.aiPick.picks) || [];
    frameUi.session = nextSession;
    frameUi.selected = new Set(picks.map((item) => item.index));
    frameUi.garmentPrompt = data.garmentPrompt || (nextSession.aiPick && nextSession.aiPick.garmentPrompt) || '';
    frameUi.aiRunning = false;
    renderModal();
    toast('AI 已挑选 ' + picks.length + ' 帧并置顶，可手动调整');
  } catch (error) {
    frameUi.aiRunning = false;
    frameUi.aiError = error instanceof Error ? error.message : String(error);
    renderModal();
    toast(frameUi.aiError);
  }
}

function appendLocalRefs(refs) {
  let added = 0;
  let skipped = 0;
  for (const ref of refs || []) {
    if (!ref || !ref.id) continue;
    if (!ui.task) break;
    if (ui.task.refs.length >= MAX_REFS) break;
    const key = refKey('local', ref.id);
    if (ui.task.refs.some((item) => item.key === key)) { skipped += 1; continue; }
    ui.task.refs.push({
      key,
      kind: 'local',
      sourceId: ref.id,
      label: ref.label || '抽帧包帧',
      source: ref.source || '抽帧包',
      thumb: ref.thumbUrl || refThumbUrl(ref.id),
    });
    added += 1;
  }
  return { added, skipped };
}

async function fillRefsFromSavedPack(pack, indices, { fromModal = false } = {}) {
  if (!ui.task) { toast('请先在左栏点击 + 选择出图类型，再填入参考图'); return { added: 0, skipped: 0 }; }
  const slots = MAX_REFS - ui.task.refs.length;
  if (slots <= 0) { toast('参考图已达上限（' + MAX_REFS + ' 张），请先移除部分参考图'); return { added: 0, skipped: 0 }; }
  const source = Array.isArray(indices) ? indices : (pack.frames || []).map((frame) => frame.index);
  if (!source.length) { toast('请至少勾选 1 帧'); return { added: 0, skipped: 0 }; }
  const chosen = source.slice(0, slots);
  const truncated = source.length > chosen.length;
  try {
    const { refs } = await api.fillRefsFromFramePack(pack.id, chosen);
    const { added, skipped } = appendLocalRefs(refs);
    if (fromModal) ui.modal = null;
    await refresh();
    if (added) {
      flashRefSlot(ui.task.refs[ui.task.refs.length - 1].key);
      toast('已填入 ' + added + ' 张参考图' + (truncated ? '（已取前 ' + chosen.length + ' 帧，上限 ' + MAX_REFS + ' 张）' : ''));
    } else {
      toast(skipped ? '所选帧已在参考图中' : '未填入参考图');
    }
    return { added, skipped };
  } catch (error) {
    toast(error instanceof Error ? error.message : '填入参考图失败');
    return { added: 0, skipped: 0 };
  }
}

async function vfFillFromPack() {
  if (!frameUi.pack) return;
  const indices = [...frameUi.packSelected].sort((a, b) => a - b);
  if (!indices.length) { toast('请至少勾选 1 帧'); return; }
  await fillRefsFromSavedPack(frameUi.pack, indices, { fromModal: true });
}

async function vfSavePack({ fill = false } = {}) {
  if (!frameUi.session || frameUi.busy || frameUi.aiRunning) return;
  if (!frameUi.selected.size) { toast('请至少勾选 1 帧'); return; }
  if (fill) {
    if (!ui.task) { toast('请先在左栏点击 + 选择出图类型，再使用「保存并填入参考图」'); return; }
    if (ui.task.refs.length >= MAX_REFS) { toast('参考图已达上限（' + MAX_REFS + ' 张），请先移除部分参考图'); return; }
  }
  const allIndices = [...frameUi.selected].sort((a, b) => a - b);
  const garmentPrompt = String(document.getElementById('vf-garment-prompt')?.value ?? frameUi.garmentPrompt).trim();
  const name = String(document.getElementById('vf-pack-name')?.value ?? frameUi.packName).trim();
  frameUi.garmentPrompt = garmentPrompt;
  frameUi.packName = name;
  frameUi.busy = true;
  renderModal();
  let pack = null;
  try {
    const saved = await api.saveFramePack({
      sessionId: frameUi.session.id,
      name,
      selectedIndices: allIndices,
      garmentPrompt,
    });
    pack = saved.pack;
  } catch (error) {
    frameUi.busy = false;
    renderModal();
    toast(error instanceof Error ? error.message : '保存抽帧包失败');
    return;
  }
  if (!fill) {
    frameUi.busy = false;
    await refresh();
    renderModal();
    toast('抽帧包已保存到资产库');
    return;
  }
  const slots = Math.max(0, MAX_REFS - ui.task.refs.length);
  // 保存时按 allIndices 顺序写入抽帧包，包内帧编号即 0..N-1；按剩余槽位取前 N 个包内帧。
  const fillIndices = Array.from({ length: Math.min(slots, allIndices.length) }, (_, i) => i);
  try {
    const { refs } = await api.fillRefsFromFramePack(pack.id, fillIndices);
    const { added, skipped } = appendLocalRefs(refs);
    frameUi.busy = false;
    ui.modal = null;
    await refresh();
    if (added) {
      flashRefSlot(ui.task.refs[ui.task.refs.length - 1].key);
      const truncated = fillIndices.length < allIndices.length;
      toast('已保存抽帧包并填入 ' + added + ' 张参考图' + (truncated ? '（已取前 ' + fillIndices.length + ' 帧，上限 ' + MAX_REFS + ' 张）' : ''));
    } else {
      toast('抽帧包已保存' + (skipped ? '，所选帧已在参考图中' : ''));
    }
  } catch (error) {
    frameUi.busy = false;
    await refreshStateSilent();
    renderModal();
    toast('抽帧包已保存，但填入参考图失败：' + (error instanceof Error ? error.message : String(error)));
  }
}

/* ---------- 事件处理 ---------- */
async function handleAction(act, el) {
  const id = el.getAttribute('data-id');
  switch (act) {
    case 'noop': return;
    case 'backdrop': if (ui.modal) closeModal(); return;
    case 'close-modal': closeModal(); return;
    case 'open-presets': ui.modal = { type: 'presetManage' }; render(); return;
    case 'open-settings': ui.modal = { type: 'settings' }; render(); return;
    case 'open-video-frames': openVideoFrames(); return;
    case 'pick-video-file': {
      const input = document.getElementById('hidden-video-file');
      if (input && !frameUi.busy) input.click();
      return;
    }
    case 'vf-start-extract': await vfStartExtract(); return;
    case 'vf-toggle': vfToggle(Number(el.getAttribute('data-idx'))); return;
    case 'vf-pack-toggle': vfPackToggle(Number(el.getAttribute('data-idx'))); return;
    case 'vf-zoom': vfZoom(Number(el.getAttribute('data-idx'))); return;
    case 'vf-lightbox-close':
    case 'vf-lightbox-backdrop':
      frameUi.lightbox = null;
      renderModal();
      return;
    case 'vf-ai-pick': await vfAiPick(); return;
    case 'vf-save-pack': await vfSavePack({ fill: false }); return;
    case 'vf-save-fill': await vfSavePack({ fill: true }); return;
    case 'vf-pack-fill': await vfFillFromPack(); return;
    case 'open-frame-packs': ui.rightMode = 'framePacks'; render(); return;
    case 'open-pack-detail': await openFramePackDetail(id); return;
    case 'pack-add-refs': {
      const pack = (state.framePacks || []).find((item) => item.id === id);
      if (pack) await fillRefsFromSavedPack(pack);
      return;
    }
    case 'pack-delete': {
      const pack = frameUi.pack && frameUi.pack.id === id
        ? frameUi.pack
        : (state.framePacks || []).find((item) => item.id === id);
      ui.modal = {
        type: 'confirm',
        title: '删除抽帧包',
        text: '删除抽帧包「' + (pack ? pack.name : '') + '」？抽帧文件会移入数据目录的 trash 子目录，删除后无法再从资产库复用。',
        confirmLabel: '删除',
        action: 'deleteFramePack',
        payload: id,
      };
      render();
      return;
    }
    case 'clear-vision-key':
      ui.modal = {
        type: 'confirm',
        title: '清除识图 AI 密钥',
        text: '清除识图 / 文案 AI 已保存的 API Key？清除后 AI 写名称与视频抽帧挑图将无法调用该配置。',
        confirmLabel: '清除',
        action: 'clearVisionKey',
      };
      render();
      return;
    case 'open-preset-picker': openPresetPicker(); return;
    case 'pick-preset': pickPreset(id); return;
    case 'pm-add': ui.modal = { type: 'presetManage', editing: 'new' }; render(); return;
    case 'pm-edit': ui.modal = { type: 'presetManage', editing: id }; render(); return;
    case 'pm-cancel': ui.modal = { type: 'presetManage' }; render(); return;
    case 'pm-save': await savePreset(); return;
    case 'pm-delete': {
      const preset = getPreset(id);
      ui.modal = { type: 'confirm', title: '删除预设', text: '删除预设「' + (preset ? preset.name : '') + '」？已有历史记录中的参数快照不受影响。', confirmLabel: '删除', action: 'deletePreset', payload: id };
      render(); return;
    }
    case 'confirm-modal': {
      const modal = ui.modal;
      if (!modal) return;
      ui.modal = null;
      if (modal.action === 'applyPreset') applyPreset(modal.payload);
      else if (modal.action === 'deletePreset') {
        await run(async () => {
          await api.deletePreset(modal.payload);
          if (ui.task && ui.task.presetId === modal.payload) { ui.task.presetId = null; ui.task.presetDeleted = true; }
          ui.modal = { type: 'presetManage' };
          await refresh();
        }, '预设已删除');
      } else if (modal.action === 'deleteAsset') {
        await run(async () => { await api.deleteAsset(modal.payload); await refresh(); }, '资产已删除');
      } else if (modal.action === 'deleteCategory') {
        await run(async () => { await api.deleteCategory(modal.payload); ui.modal = { type: 'categoryManage' }; await refresh(); }, '分类已删除');
      } else if (modal.action === 'deleteHistory') {
        await run(async () => {
          await api.deleteHistory(modal.payload);
          await refresh();
        }, '历史记录已删除');
      } else if (modal.action === 'clearKey') {
        await run(async () => { await api.setSecret(modal.payload, ''); ui.modal = { type: 'settings' }; await refresh(); }, '已清除该渠道密钥');
      } else if (modal.action === 'clearVisionKey') {
        await run(async () => { await api.setVisionKey(''); ui.modal = { type: 'settings' }; await refresh(); }, '已清除识图 AI 密钥');
      } else if (modal.action === 'deleteFramePack') {
        await run(async () => {
          await api.deleteFramePack(modal.payload);
          frameUi.pack = null;
          ui.modal = null;
          await refresh();
        }, '抽帧包已删除');
      }
      return;
    }
    case 'open-data-dir':
      await run(async () => { await api.openDataDirectory(); }, '已打开数据目录');
      return;
    case 'probe-channel': {
      const channelId = id;
      const endpoint = (document.getElementById('set-endpoint-' + channelId)?.value || '').trim();
      const keyInput = document.getElementById('set-key-' + channelId)?.value || '';
      const resultEl = document.querySelector('[data-probe-result="' + channelId + '"]');
      el.disabled = true;
      if (resultEl) { resultEl.className = 'probe-result'; resultEl.textContent = '正在测试连接…'; }
      try {
        const { result } = await api.probeChannel({ channel: channelId, endpoint, apiKey: keyInput.trim() });
        if (resultEl) {
          const cls = result.status === 'ok' ? 'ok' : (result.status === 'reachable_untested' ? 'warn' : 'fail');
          resultEl.className = 'probe-result ' + cls;
          resultEl.textContent = result.message;
        }
        toast(result.status === 'ok' ? '连接正常' : result.message);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (resultEl) { resultEl.className = 'probe-result fail'; resultEl.textContent = message; }
        toast(message);
      } finally {
        el.disabled = false;
      }
      return;
    }
    case 'probe-vision': {
      const endpoint = (document.getElementById('set-vision-endpoint')?.value || '').trim();
      const keyInput = document.getElementById('set-vision-key')?.value || '';
      const resultEl = document.querySelector('[data-probe-result="vision"]');
      el.disabled = true;
      if (resultEl) { resultEl.className = 'probe-result'; resultEl.textContent = '正在测试连接…'; }
      try {
        const { result } = await api.probeVision({ endpoint, apiKey: keyInput.trim() });
        if (resultEl) {
          const cls = result.status === 'ok' ? 'ok' : (result.status === 'reachable_untested' ? 'warn' : 'fail');
          resultEl.className = 'probe-result ' + cls;
          resultEl.textContent = result.message;
        }
        toast(result.status === 'ok' ? '连接正常' : result.message);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (resultEl) { resultEl.className = 'probe-result fail'; resultEl.textContent = message; }
        toast(message);
      } finally {
        el.disabled = false;
      }
      return;
    }
    case 'settings-save': await saveSettings(); return;
    case 'clear-key': {
      const name = channelName(id);
      ui.modal = { type: 'confirm', title: '清除密钥', text: '清除「' + name + '」已保存的 API Key？', confirmLabel: '清除', action: 'clearKey', payload: id };
      render(); return;
    }
    case 'toggle-prompt':
      if (!ui.task) return;
      ui.promptOpen = !ui.promptOpen;
      render(); return;
    case 'generate': await generate(); return;
    case 'job-cancel': await cancelJob(id); return;
    case 'job-retry': await retryJob(id); return;
    case 'job-restore': restoreJobToLeft(id); return;
    case 'job-dismiss': await dismissJob(id); return;
    case 'restore-prompt': restorePrompt(); return;
    case 'pick-local-refs':
      if (!ui.task) { toast('请先点击 + 选择出图类型'); return; }
      document.getElementById('hidden-ref-file').click(); return;
    case 'ref-remove': {
      if (!ui.task) return;
      ui.task.refs = ui.task.refs.filter((ref) => ref.key !== id);
      render(); return;
    }
    case 'view-session': ui.view = 'session'; render(); return;
    case 'view-all': ui.view = 'all'; render(); return;
    case 'filter-preset': ui.presetFilter = id; render(); return;
    case 'new-session':
      await run(async () => { await api.createSession(); ui.view = 'session'; await refresh(); }, '已新建会话');
      return;
    case 'import-original':
      document.getElementById('hidden-import-file').click(); return;
    case 'ref-zoom': ui.modal = { type: 'lightbox', kind: 'ref', id }; render(); return;
    case 'hist-add': {
      const item = historyById(id);
      if (item) addRefFromItem({ kind: 'history', sourceId: item.id, label: item.presetName, source: '历史图', thumb: historyThumbUrl(item.id) });
      return;
    }
    case 'hist-zoom': ui.modal = { type: 'lightbox', kind: 'history', id }; render(); return;
    case 'hist-params': ui.modal = { type: 'params', id }; render(); return;
    case 'hist-replicate': {
      const item = historyById(id);
      if (item) replicateItem(item);
      return;
    }
    case 'hist-download': {
      const item = historyById(id);
      if (item) downloadItem(item);
      return;
    }
    case 'hist-delete': {
      const item = historyById(id);
      ui.modal = {
        type: 'confirm',
        title: '删除历史记录',
        text: '删除「' + (item ? item.presetName : '') + '」这条历史记录？图片文件会移入数据目录的 trash 子目录，且无法再从历史图池复用。',
        confirmLabel: '删除',
        action: 'deleteHistory',
        payload: id,
      };
      render(); return;
    }
    case 'lightbox-use': {
      const kind = el.getAttribute('data-kind');
      ui.modal = null;
      if (kind === 'history') {
        const item = historyById(id);
        if (item) addRefFromItem({ kind: 'history', sourceId: item.id, label: item.presetName, source: '历史图', thumb: historyThumbUrl(item.id) });
      } else {
        const asset = assetById(id);
        if (asset) addRefFromItem({ kind: 'asset', sourceId: asset.id, label: asset.name, source: '资产库', thumb: assetThumbUrl(asset.id) });
      }
      render(); return;
    }
    case 'sel-cat': ui.selCat = id; ui.rightMode = 'assets'; render(); return;
    case 'open-cat-manage': ui.modal = { type: 'categoryManage' }; render(); return;
    case 'cat-rename': {
      const index = Number(el.getAttribute('data-idx'));
      const oldName = state.categories[index];
      const newName = (document.getElementById('cat-name-' + index).value || '').trim();
      if (!newName) { toast('分类名称不能为空'); return; }
      await run(async () => {
        await api.renameCategory(oldName, newName);
        ui.selCat = ui.selCat === oldName ? newName : ui.selCat;
        ui.modal = { type: 'categoryManage' };
        await refresh();
      }, '分类已重命名');
      return;
    }
    case 'cat-delete': {
      if (state.categories.length <= 1) { toast('至少保留 1 个分类，不能删除最后一个分类'); return; }
      if (Number(el.getAttribute('data-count')) > 0) { toast('该分类下还有资产，请先移动或删除'); return; }
      ui.modal = { type: 'confirm', title: '删除分类', text: '删除空分类「' + id + '」？', confirmLabel: '删除', action: 'deleteCategory', payload: id };
      render(); return;
    }
    case 'cat-add': {
      const input = document.getElementById('cat-new');
      const name = (input.value || '').trim();
      if (!name) { toast('请输入分类名称'); return; }
      await run(async () => { await api.createCategory(name); ui.selCat = name; ui.modal = { type: 'categoryManage' }; await refresh(); }, '已添加分类「' + name + '」');
      return;
    }
    case 'open-asset-upload':
      cleanupUploadPreview();
      ui.modal = { type: 'assetUpload' };
      render(); return;
    case 'pick-asset-file': {
      const input = document.getElementById('up-file');
      if (input) input.click();
      return;
    }
    case 'asset-upload-save': {
      const name = (document.getElementById('up-name').value || '').trim();
      const category = document.getElementById('up-cat').value;
      if (!pendingAssetFile) { toast('请先选择图片'); return; }
      if (!name) { toast('请输入资产名称'); return; }
      const form = new FormData();
      form.append('file', pendingAssetFile, pendingAssetFile.name);
      form.append('name', name);
      form.append('category', category);
      await run(async () => {
        await api.uploadAsset(form);
        cleanupUploadPreview();
        ui.selCat = category;
        ui.modal = null;
        await refresh();
        toast('已上传到「' + category + '」');
      });
      return;
    }
    case 'asset-add': {
      const asset = assetById(id);
      if (asset) addRefFromItem({ kind: 'asset', sourceId: asset.id, label: asset.name, source: '资产库', thumb: assetThumbUrl(asset.id) });
      return;
    }
    case 'asset-zoom': ui.modal = { type: 'lightbox', kind: 'asset', id }; render(); return;
    case 'asset-manage': ui.modal = { type: 'assetManage', id }; render(); return;
    case 'am-save': {
      const name = (document.getElementById('am-name').value || '').trim();
      const category = document.getElementById('am-cat').value;
      if (!name) { toast('请输入资产名称'); return; }
      await run(async () => {
        await api.updateAsset(id, { name, category });
        ui.selCat = category;
        ui.modal = null;
        await refresh();
        toast('资产已保存');
      });
      return;
    }
    case 'am-delete': {
      const asset = assetById(id);
      ui.modal = { type: 'confirm', title: '删除资产', text: '删除资产「' + (asset ? asset.name : '') + '」？图片文件会移入数据目录的 trash 子目录，删除后无法再从资产库插入。', confirmLabel: '删除资产', action: 'deleteAsset', payload: id };
      render(); return;
    }
    default: return;
  }
}

document.addEventListener('click', (event) => {
  const el = event.target.closest('[data-act]');
  if (!el || el.disabled) return;
  void handleAction(el.getAttribute('data-act'), el).catch((error) => toast(error instanceof Error ? error.message : String(error)));
});

document.addEventListener('input', (event) => {
  const target = event.target;
  if (!target || !target.id) return;
  if (target.id === 'vf-target') {
    const value = Number(target.value);
    if (Number.isInteger(value)) frameUi.targetFrames = value;
    return;
  }
  if (target.id === 'vf-pack-name') {
    frameUi.packName = target.value;
    return;
  }
  if (target.id === 'vf-garment-prompt') {
    frameUi.garmentPrompt = target.value;
    return;
  }
  if (!ui.task) return;
  if (target.id === 'prompt-input') {
    ui.task.prompt = target.value;
    const badge = document.getElementById('prompt-dirty');
    if (badge) badge.hidden = !isDirty();
  } else if (target.id === 'model-input') {
    ui.task.modelOverride = target.value.trim();
  } else if (target.id === 'size-custom-input') {
    ui.task.size = target.value.trim();
    ui.task.customSize = target.value;
    const tag = document.querySelector('.size-tag');
    if (tag) tag.textContent = ui.task.size || '自定义';
  }
});

document.addEventListener('change', (event) => {
  const target = event.target;
  if (!target || !target.id) return;
  if (target.id === 'size-select' && ui.task) {
    const value = target.value;
    if (value === CUSTOM_SIZE) {
      if (!isCustomSize(ui.task.size)) ui.task.size = ui.task.customSize || '';
    } else {
      if (isCustomSize(ui.task.size)) ui.task.customSize = ui.task.size;
      ui.task.size = value;
    }
    render();
  } else if (target.id === 'size-custom-input' && ui.task) {
    ui.task.size = target.value.trim();
    ui.task.customSize = target.value;
    render();
  } else if (target.id === 'channel-select' && ui.task) {
    ui.task.channelOverride = target.value;
    ui.task.modelOverride = '';
    render();
  } else if (target.id === 'model-input' && ui.task) {
    ui.task.modelOverride = target.value.trim();
    render();
  } else if (target.id === 'set-merchant-flat-preset') {
    const wrap = document.getElementById('set-merchant-flat-hint');
    if (wrap) {
      const info = merchantFlatPresetInfo(target.value || '');
      wrap.innerHTML = '<span class="tag ' + (info.ok ? 'ok' : 'warn') + '">' + (info.ok ? '已生效' : '需配置') + '</span> ' + esc(info.text);
    }
  } else if (target.id === 'set-merchant-model-preset') {
    const wrap = document.getElementById('set-merchant-model-hint');
    if (wrap) {
      const info = merchantModelPresetInfo(target.value || '');
      wrap.innerHTML = '<span class="tag ' + (info.ok ? 'ok' : 'warn') + '">' + (info.ok ? '已生效' : '需配置') + '</span> ' + esc(info.text);
    }
  } else if (target.id === 'pm-size') {
    const wrap = document.getElementById('pm-size-custom-wrap');
    if (wrap) wrap.hidden = target.value !== CUSTOM_SIZE;
  } else if (target.id === 'up-file') {
    const file = target.files && target.files[0];
    if (!file) return;
    cleanupUploadPreview();
    pendingAssetFile = file;
    const nameInput = document.getElementById('up-name');
    if (nameInput && !nameInput.value.trim()) nameInput.value = file.name.replace(/\.[^.]+$/, '').slice(0, 30);
    const preview = document.getElementById('up-preview');
    if (preview) {
      uploadPreviewUrl = URL.createObjectURL(file);
      preview.innerHTML = '<img src="' + uploadPreviewUrl + '" alt="预览">';
    }
  } else if (target.id === 'hidden-ref-file') {
    const files = Array.from(target.files || []);
    target.value = '';
    void addRefFromFiles(files, '本地图');
  } else if (target.id === 'hidden-import-file') {
    const file = target.files && target.files[0];
    target.value = '';
    if (file) void importOriginalFile(file);
  } else if (target.id === 'hidden-video-file') {
    const file = target.files && target.files[0];
    target.value = '';
    if (file) vfSelectFile(file);
  }
});

/* 拖拽：参考图调序 + 左栏拖入本地图片 */
document.addEventListener('dragstart', (event) => {
  const slot = event.target.closest && event.target.closest('.ref-slot');
  if (!slot) return;
  dragIdx = Number(slot.getAttribute('data-idx'));
  try {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', 'ref:' + dragIdx);
  } catch { /* ignore */ }
  slot.classList.add('dragging');
});

document.addEventListener('dragend', (event) => {
  const slot = event.target.closest && event.target.closest('.ref-slot');
  if (slot) slot.classList.remove('dragging');
  document.querySelectorAll('.ref-slot.drag-over').forEach((node) => node.classList.remove('drag-over'));
  dragIdx = null;
});

document.addEventListener('dragover', (event) => {
  const left = event.target.closest && event.target.closest('#left');
  if (!left) return;
  event.preventDefault();
  const slot = event.target.closest('.ref-slot');
  document.querySelectorAll('.ref-slot.drag-over').forEach((node) => { if (node !== slot) node.classList.remove('drag-over'); });
  if (slot && dragIdx !== null) slot.classList.add('drag-over');
});

document.addEventListener('drop', (event) => {
  const left = event.target.closest && event.target.closest('#left');
  if (!left) return;
  event.preventDefault();
  document.querySelectorAll('.ref-slot.drag-over').forEach((node) => node.classList.remove('drag-over'));
  if (event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files.length) {
    void addRefFromFiles(event.dataTransfer.files, '本地图');
    return;
  }
  const slot = event.target.closest('.ref-slot');
  if (slot && dragIdx !== null) {
    const to = Number(slot.getAttribute('data-idx'));
    const from = dragIdx;
    dragIdx = null;
    reorderRef(from, to);
  }
});

/* 剪贴板粘贴：视频抽帧弹窗内粘贴视频；其他场景粘贴图片作为参考图 */
window.addEventListener('paste', (event) => {
  const files = Array.from((event.clipboardData && event.clipboardData.files) || []);
  const videoFiles = files.filter((file) => {
    const type = String(file.type || '').toLowerCase();
    const name = String(file.name || '').toLowerCase();
    return type.startsWith('video/') || /\.(mp4|mov|webm)$/.test(name);
  });
  if (videoFiles.length && ui.modal && ui.modal.type === 'videoFrames' && !frameUi.session && !frameUi.pack && !frameUi.busy) {
    event.preventDefault();
    vfSelectFile(videoFiles[0]);
    return;
  }
  const images = files.filter((file) => file.type && file.type.startsWith('image/'));
  if (!images.length) return;
  event.preventDefault();
  void addRefFromFiles(images, '粘贴');
});

/* 视频抽帧弹窗：拖拽视频到上传区 */
document.addEventListener('dragover', (event) => {
  const zone = event.target.closest && event.target.closest('#vf-dropzone');
  if (!zone || frameUi.busy) return;
  event.preventDefault();
  zone.classList.add('dragover');
});

document.addEventListener('dragleave', (event) => {
  const zone = event.target.closest && event.target.closest('#vf-dropzone');
  if (!zone) return;
  if (!zone.contains(event.relatedTarget)) zone.classList.remove('dragover');
});

document.addEventListener('drop', (event) => {
  const zone = event.target.closest && event.target.closest('#vf-dropzone');
  if (!zone) return;
  event.preventDefault();
  zone.classList.remove('dragover');
  const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
  if (file && !frameUi.busy) vfSelectFile(file);
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && frameUi.lightbox) {
    event.preventDefault();
    frameUi.lightbox = null;
    renderModal();
    return;
  }
  if (event.key === 'Escape' && ui.modal) {
    event.preventDefault();
    closeModal();
    return;
  }
  if ((event.key === 'Enter' || event.key === ' ') && event.target && event.target.matches && event.target.matches('#vf-dropzone')) {
    event.preventDefault();
    event.target.click();
    return;
  }
  if ((event.key === 'Enter' || event.key === ' ') && event.target && event.target.matches && event.target.matches('.hist-card')) {
    event.preventDefault();
    event.target.click();
  }
});

async function boot() {
  try {
    await refresh();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    document.getElementById('left').innerHTML =
      '<div class="empty-state"><p>工作台连接失败</p><p class="muted-sm">' + esc(message) + '</p><button class="btn" onclick="location.reload()">重新连接</button></div>';
    return;
  }
  // 刷新/重启后恢复中栏占位卡（读秒）与近期失败卡
  await recoverJobs();
}

void boot();
