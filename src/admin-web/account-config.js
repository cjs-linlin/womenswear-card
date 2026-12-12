import { AdminContentSession, homeIds, homeLabels, element, clone, newKey } from './admin-api.js';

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
  extras.innerHTML = '<div class="config-field"><label for="config-media-limit">单账号媒体上限（MB）</label><input id="config-media-limit" type="number" min="1" step="1" required></div><div class="config-field"><label for="config-internal-note">内部运营备注</label><textarea id="config-internal-note" maxlength="2000" rows="3"></textarea><span class="muted small">仅后台可见</span></div>';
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
  let session, loadSequence = 0;
  const byId = id => document.getElementById(id);
  return {
    async load(id, request) {
      const sequence = ++loadSequence; const current = new AdminContentSession(id, request); session = current; const data = await current.loadSettings();
      if (sequence !== loadSequence || session !== current || !document.getElementById('config-dialog').open) return false;
      const config = data.uiConfig.config;
      byId('config-nav-brand-title').value = config.navBrandTitle || '';
      homeIds.forEach(id => { byId(`config-home-${id}-title`).value = config.homeModules[id].titleZh; byId(`config-home-${id}-english`).value = config.homeModules[id].subtitleEn; byId(`config-home-${id}-visible`).checked = id === 'hero' || config.homeModules[id].defaultVisible; });
      this.groups = clone(config.catalogPublicGroups || []);
      for (let i = 0; i < 3; i++) { byId(`config-group-${i}-name`).value = this.groups[i]?.name || ''; byId(`config-group-${i}-enabled`).checked = this.groups[i]?.enabled ?? false; }
      byId('config-media-limit').value = Math.ceil(data.mediaUsage.limitBytes / 1048576); byId('config-internal-note').value = data.internalNote || ''; select(0); return true;
    },
    validate() {
      if (!session) throw new Error('请重新读取配置。');
      for (let i = 0; i < 3; i++) if (byId(`config-group-${i}-enabled`).checked && !byId(`config-group-${i}-name`).value.trim()) throw new Error('请填写已显示的分组名称。');
    },
    reset() {
      byId('config-nav-brand-title').value = '';
      const english = ['BRAND','BUSINESS','CATEGORIES','FEATURED','FACTORY','COOPERATION'];
      homeIds.forEach((id, index) => { byId(`config-home-${id}-title`).value = homeLabels[index]; byId(`config-home-${id}-english`).value = english[index]; byId(`config-home-${id}-visible`).checked = !['factory','cooperation'].includes(id); });
      for (let i = 0; i < 3; i++) { byId(`config-group-${i}-name`).value = ''; byId(`config-group-${i}-enabled`).checked = false; }
    },
    async save(legacyConfig) {
      this.validate();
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
    },
    revealInvalid() { const invalid = fields.querySelector(':invalid'); if (invalid) select(sections.findIndex(section => section.contains(invalid))); },
    clear() { loadSequence++; session = null; byId('config-internal-note').value = ''; byId('config-nav-brand-title').value = ''; }
  };
}
