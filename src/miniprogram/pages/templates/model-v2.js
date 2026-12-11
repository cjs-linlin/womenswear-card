const MODULE_IDS = ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'];
function blankDraftV2(home) {
  return { schemaVersion: 2, name: '', sections: Object.fromEntries(MODULE_IDS.map(id => [id, { selected: id === 'hero' || home?.modules?.[id]?.enabled !== false }])), publicGroupSelections: [], displayLimit: null };
}
function cleanDraftV2(value) {
  return { schemaVersion: 2, name: value.name || '', sections: Object.fromEntries(MODULE_IDS.filter(id => value.sections?.[id]).map(id => [id, { selected: value.sections[id].selected }])),
    publicGroupSelections: (value.publicGroupSelections || []).map(group => ({ groupId: group.groupId, productIds: [...group.productIds] })),
    displayLimit: setDisplayLimit({}, value.displayLimit).displayLimit };
}
function groupSelection(draft, groupId) { return draft.publicGroupSelections.find(group => group.groupId === groupId)?.productIds || []; }
function changeGroupSelection(draft, groupId, currentIds, selected) {
  const valid = [...new Set(currentIds.filter(id => typeof id === 'string' && id))], current = groupSelection(draft, groupId);
  const remove = new Set(valid), next = selected ? [...current, ...valid.filter(id => !current.includes(id))] : current.filter(id => !remove.has(id));
  const groups = draft.publicGroupSelections.map(group => group.groupId === groupId ? { ...group, productIds: next } : group);
  if (!groups.some(group => group.groupId === groupId)) groups.push({ groupId, productIds: next });
  return { ...draft, publicGroupSelections: groups };
}
function setDisplayLimit(draft, value) {
  const text = value == null ? '' : String(value).trim();
  if (!text) return { ...draft, displayLimit: null };
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)) || Number(text) < 1) throw new Error('请输入有效的正整数，留空表示不限。');
  return { ...draft, displayLimit: Number(text) };
}
function enabledGroups(config) {
  const groups = (config?.catalogPublicGroups || []).filter(group => group.enabled).map(group => ({ ...group })).sort((a, b) => a.order - b.order);
  return groups.length ? groups : [{ id: '', name: '未分组', enabled: true, order: 0 }];
}
function uniqueSelection(draft) { return [...new Set(draft.publicGroupSelections.flatMap(group => group.productIds))]; }
module.exports = { blankDraftV2, cleanDraftV2, groupSelection, changeGroupSelection, setDisplayLimit, enabledGroups, uniqueSelection };
