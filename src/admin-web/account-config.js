import { AdminContentSession, homeIds, homeLabels, element, clone, newKey } from './admin-api.js';

const VISITOR_COLUMN_DEFAULTS = { new: '新款', hot: '热销' };
const VISITOR_COLUMN_MESSAGES = {
  new: '栏目一名称需为 1 到 20 个字符，且不能包含控制字符。',
  hot: '栏目二名称需为 1 到 20 个字符，且不能包含控制字符。',
};
const VISITOR_COLUMN_DUPLICATE = '两个栏目名称不能相同。';

function visitorColumnError(name, id) {
  const trimmed = name.trim();
  const length = Array.from(trimmed).length;
  return length < 1 || length > 20 || /[\x00-\x1f\x7f]/.test(trimmed) ? VISITOR_COLUMN_MESSAGES[id] : '';
}
function visitorColumnAsciiLower(value) {
  return value.replace(/[A-Z]/g, character => String.fromCharCode(character.charCodeAt(0) + 32));
}
function visitorColumnsFromResponse(response) {
  const columns = Array.isArray(response?.columns) ? response.columns : [];
  const names = new Map(columns.map(column => [column?.id, column?.name]));
  return {
    new: typeof names.get('new') === 'string' ? names.get('new') : VISITOR_COLUMN_DEFAULTS.new,
    hot: typeof names.get('hot') === 'string' ? names.get('hot') : VISITOR_COLUMN_DEFAULTS.hot,
  };
}

export function mountAccountConfig() {
  const fields = document.querySelector('#config-fields');
  const sections = [...fields.querySelectorAll(':scope > section')];
  sections.forEach((section, index) => { section.dataset.configPanel = index; section.id = `config-panel-${index}`; section.setAttribute('role', 'tabpanel'); });
  const tabs = element('div', { className: 'config-tabbar', role: 'tablist', 'aria-label': '账号配置分类' });
  const select = index => {
    sections.forEach((panel, i) => panel.hidden = i !== index);
    [...tabs.children].forEach((button, i) => { button.setAttribute('aria-selected', String(i === index)); button.tabIndex = i === index ? 0 : -1; });
  };
  ['场景与有效期', '导航与六模块', '展示与联系规则'].forEach((label, index) => {
    const button = element('button', { type: 'button', role: 'tab', id: `config-tab-${index}`, 'aria-controls': sections[index].id, onclick: () => select(index) }, label);
    sections[index].setAttribute('aria-labelledby', button.id); tabs.append(button);
  });
  tabs.onkeydown = event => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { event.preventDefault(); let index = [...tabs.children].indexOf(document.activeElement); index = event.key === 'Home' ? 0 : event.key === 'End' ? 2 : (index + (event.key === 'ArrowRight' ? 1 : 2)) % 3; select(index); tabs.children[index].focus(); } };
  fields.before(tabs); select(0);
  const extras = element('div', { className: 'config-v2-fields' });
  extras.innerHTML = '<div class="config-field"><label for="config-media-limit">单账号媒体上限（MB）</label><input id="config-media-limit" type="number" min="1" step="1" required></div><div class="config-field"><label for="config-ai-flat-daily-limit">每日 AI 平拍额度（次）</label><input id="config-ai-flat-daily-limit" type="number" min="0" max="999" step="1" required inputmode="numeric"><span class="muted small">0 表示未开通；常用 5 / 10 / 20，北京时间每日 00:00 重置</span></div><div class="config-field"><label for="config-internal-note">内部运营备注</label><textarea id="config-internal-note" maxlength="2000" rows="3"></textarea><span class="muted small">仅后台可见</span></div>';
  sections[0].append(extras);
  const brandField = element('div', { className: 'config-field config-brand-header' });
  brandField.append(element('label', { for: 'config-nav-brand-title' }, '顶部品牌抬头'), element('input', { id: 'config-nav-brand-title', maxlength: 80, placeholder: '留空使用英文品牌名或中文品牌名' }));
  sections[1].prepend(brandField);
  const moduleTable = element('div', { className: 'config-module-table', id: 'config-home-modules' });
  const moduleHead = element('div', { className: 'config-module-head config-module-row' });
  for (const label of ['首页模块','中文标题','英文副标','默认显示']) moduleHead.append(element('span', {}, label)); moduleTable.append(moduleHead);
  homeIds.forEach((id, index) => {
    const row = element('div', { className: 'config-module-row' });
    row.append(element('span', {}, homeLabels[index]), element('input', { id: `config-home-${id}-title`, 'aria-label': `${homeLabels[index]}中文标题`, maxlength: 20, required: true }), element('input', { id: `config-home-${id}-english`, 'aria-label': `${homeLabels[index]}英文副标`, maxlength: 80 }), element('input', { id: `config-home-${id}-visible`, type: 'checkbox', role: 'switch', 'aria-label': `${homeLabels[index]}默认显示`, disabled: id === 'hero' }));
    moduleTable.append(row);
  });
  // Keep the old five-module copy fields available for historical v1 links.
  const legacy = element('details', { className: 'config-legacy' }); legacy.append(element('summary', {}, '旧版首页文案'));
  const oldGrid = sections[1].querySelectorAll('.config-grid')[1]; if (oldGrid) legacy.append(oldGrid);
  sections[1].append(moduleTable, legacy);
  const groupBox = element('div', { className: 'config-public-groups', id: 'config-public-groups' });
  groupBox.append(element('h3', {}, '画册对外分组'));
  for (let i = 0; i < 3; i++) {
    const row = element('div', { className: 'config-group-row' });
    row.append(element('input', { id: `config-group-${i}-name`, maxlength: 40, placeholder: `分组 ${i + 1}`, 'aria-label': `对外分组 ${i + 1}名称` }), element('input', { id: `config-group-${i}-enabled`, type: 'checkbox', role: 'switch', 'aria-label': `显示对外分组 ${i + 1}` })); groupBox.append(row);
  }
  sections[2].append(groupBox);
  const visitorColumns = element('div', { className: 'config-visitor-columns', id: 'config-visitor-columns' });
  visitorColumns.append(element('h3', {}, '访客端展示栏目'));
  visitorColumns.append(element('p', { className: 'muted small' }, '仅对当前账号生效；访客端与商家预览显示此名称，商家端不可修改。'));
  const visitorColumnGrid = element('div', { className: 'config-grid' });
  const visitorNewField = element('div', { className: 'config-field' });
  visitorNewField.append(element('label', { for: 'config-visitor-column-new' }, '栏目一名称'), element('input', { id: 'config-visitor-column-new', maxlength: 20, required: true, autocomplete: 'off', spellcheck: 'false', value: VISITOR_COLUMN_DEFAULTS.new }));
  const visitorHotField = element('div', { className: 'config-field' });
  visitorHotField.append(element('label', { for: 'config-visitor-column-hot' }, '栏目二名称'), element('input', { id: 'config-visitor-column-hot', maxlength: 20, required: true, autocomplete: 'off', spellcheck: 'false', value: VISITOR_COLUMN_DEFAULTS.hot }));
  visitorColumnGrid.append(visitorNewField, visitorHotField);
  visitorColumns.append(visitorColumnGrid);
  sections[2].append(visitorColumns);
  let session, loadSequence = 0;
  const byId = id => document.getElementById(id);
  function validateVisitorColumns() {
    const newInput = byId('config-visitor-column-new'), hotInput = byId('config-visitor-column-hot');
    if (!newInput || !hotInput) return false;
    const newName = newInput.value.trim(), hotName = hotInput.value.trim();
    const newError = visitorColumnError(newName, 'new'), hotError = visitorColumnError(hotName, 'hot');
    const duplicate = !newError && !hotError && visitorColumnAsciiLower(newName) === visitorColumnAsciiLower(hotName);
    const newMessage = newError || (duplicate ? VISITOR_COLUMN_DUPLICATE : '');
    const hotMessage = hotError || (duplicate ? VISITOR_COLUMN_DUPLICATE : '');
    for (const [input, message] of [[newInput, newMessage], [hotInput, hotMessage]]) {
      input.setCustomValidity(message);
      input.setAttribute('aria-invalid', String(Boolean(message)));
    }
    return !newMessage && !hotMessage;
  }
  function applyVisitorColumns(columns) {
    const next = { new: columns?.new ?? VISITOR_COLUMN_DEFAULTS.new, hot: columns?.hot ?? VISITOR_COLUMN_DEFAULTS.hot };
    byId('config-visitor-column-new').value = next.new;
    byId('config-visitor-column-hot').value = next.hot;
    validateVisitorColumns();
    return next;
  }
  for (const id of ['config-visitor-column-new', 'config-visitor-column-hot']) byId(id).addEventListener('input', validateVisitorColumns);
  return {
    async load(id, request) {
      const sequence = ++loadSequence; const current = new AdminContentSession(id, request); session = current;
      const [data, showcase] = await Promise.all([
        current.loadSettings(),
        request(`/api/admin/merchants/${encodeURIComponent(id)}/visitor-showcase`),
      ]);
      if (sequence !== loadSequence || session !== current || !document.getElementById('config-dialog').open) return false;
      const config = data.uiConfig.config;
      byId('config-nav-brand-title').value = config.navBrandTitle || '';
      homeIds.forEach(id => { byId(`config-home-${id}-title`).value = config.homeModules[id].titleZh; byId(`config-home-${id}-english`).value = config.homeModules[id].subtitleEn; byId(`config-home-${id}-visible`).checked = id === 'hero' || config.homeModules[id].defaultVisible; });
      this.groups = clone(config.catalogPublicGroups || []);
      for (let i = 0; i < 3; i++) { byId(`config-group-${i}-name`).value = this.groups[i]?.name || ''; byId(`config-group-${i}-enabled`).checked = this.groups[i]?.enabled ?? false; }
      byId('config-media-limit').value = Math.ceil(data.mediaUsage.limitBytes / 1048576); byId('config-internal-note').value = data.internalNote || '';
      this.visitorColumns = applyVisitorColumns(visitorColumnsFromResponse(showcase));
      select(0); return true;
    },
    validate() {
      if (!session) throw new Error('请重新读取配置。');
      const columnsValid = validateVisitorColumns();
      for (let i = 0; i < 3; i++) if (byId(`config-group-${i}-enabled`).checked && !byId(`config-group-${i}-name`).value.trim()) throw new Error('请填写已显示的分组名称。');
      return columnsValid;
    },
    reset() {
      byId('config-nav-brand-title').value = '';
      const english = ['BRAND','BUSINESS','CATEGORIES','FEATURED','FACTORY','COOPERATION'];
      homeIds.forEach((id, index) => { byId(`config-home-${id}-title`).value = homeLabels[index]; byId(`config-home-${id}-english`).value = english[index]; byId(`config-home-${id}-visible`).checked = !['factory','cooperation'].includes(id); });
      for (let i = 0; i < 3; i++) { byId(`config-group-${i}-name`).value = ''; byId(`config-group-${i}-enabled`).checked = false; }
      applyVisitorColumns(VISITOR_COLUMN_DEFAULTS);
    },
    async save(legacyConfig) {
      if (!this.validate()) throw new Error('请检查访客端展示栏目名称。');
      if (session.pending) await session.write(session.pending.resource, session.pending.payload);
      await session.loadSettings();
      const config = { navBrandTitle: byId('config-nav-brand-title').value.trim(), homeModules: {}, catalogPublicGroups: [] };
      homeIds.forEach(id => { config.homeModules[id] = { titleZh: byId(`config-home-${id}-title`).value.trim(), subtitleEn: byId(`config-home-${id}-english`).value.trim(), defaultVisible: id === 'hero' || byId(`config-home-${id}-visible`).checked }; });
      for (let i = 0; i < 3; i++) { const name = byId(`config-group-${i}-name`).value.trim(); if (name) { this.groups[i] ||= { id: 'group_' + newKey() }; config.catalogPublicGroups.push({ id: this.groups[i].id, name, enabled: byId(`config-group-${i}-enabled`).checked, order: config.catalogPublicGroups.length }); } }
      const stable = config => JSON.stringify([config.navBrandTitle || '', homeIds.map(id => { const row = config.homeModules[id]; return [row.titleZh, row.subtitleEn, row.defaultVisible]; }), config.catalogPublicGroups.map(row => [row.id,row.name,row.enabled,row.order])]);
      if (stable(config) !== stable(session.data.uiConfig.config)) await session.write('uiConfig', config);
      const limitBytes = Number(byId('config-media-limit').value) * 1048576;
      if (limitBytes !== session.data.mediaUsage.limitBytes) await session.write('mediaLimit', { limitBytes });
      const note = byId('config-internal-note').value;
      if (note !== session.data.internalNote) await session.write('internalNote', { text: note });
      const columns = {
        new: byId('config-visitor-column-new').value.trim(),
        hot: byId('config-visitor-column-hot').value.trim(),
      };
      const loaded = this.visitorColumns || VISITOR_COLUMN_DEFAULTS;
      if (columns.new !== loaded.new || columns.hot !== loaded.hot) {
        const saved = await session.request(`/api/admin/merchants/${encodeURIComponent(session.id)}/visitor-showcase`, {
          method: 'PUT',
          body: { columns: [{ id: 'new', name: columns.new }, { id: 'hot', name: columns.hot }] },
        });
        this.visitorColumns = applyVisitorColumns(visitorColumnsFromResponse(saved));
      }
    },
    revealInvalid() { const invalid = fields.querySelector(':invalid'); if (invalid) select(sections.findIndex(section => section.contains(invalid))); },
    clear() {
      loadSequence++; session = null; byId('config-internal-note').value = ''; byId('config-nav-brand-title').value = '';
      this.visitorColumns = null;
      for (const id of ['config-visitor-column-new', 'config-visitor-column-hot']) {
        const input = byId(id);
        input.setCustomValidity('');
        input.setAttribute('aria-invalid', 'false');
      }
    }
  };
}
