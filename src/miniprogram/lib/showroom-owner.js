const { request } = require('./api');
const { configForV2 } = require('./ui-config');
const list = value => Array.isArray(value) ? value : [];
const ids = value => list(value).filter(id => typeof id === 'string' && id);
const text = value => typeof value === 'string' ? value : '';
function displayAsset(asset) {
  return { id: asset.id, kind: asset.kind, hasPoster: asset.hasPoster === true };
}

// The caller supplies a session already verified by /auth/session or WeChat login.
// This projection stays private and is never used to create a share path.
async function loadOwnerShowroom(context, isCurrent = () => true) {
  const { merchantId, sessionToken, sceneType } = context;
  if (typeof merchantId !== 'string' || !/^[\w-]{1,128}$/.test(merchantId) || !sessionToken) throw new Error('请先登录。');
  const read = suffix => request('/api/merchants/' + encodeURIComponent(merchantId) + '/' + suffix, { token: sessionToken });
  for (let attempt = 0; attempt < 2; attempt++) {
    const [record, configuration, privateContact] = await Promise.all([
      read('company/home'), read('company/ui-config'), read('company/contact?schemaVersion=2'),
    ]);
    if (!isCurrent()) return null;
    if (!Number.isSafeInteger(record.dataVersion) || record.dataVersion < 0) throw new Error('展厅暂时无法读取，请重试。');
    const products = [], productIds = new Set(), assetMap = new Map();
    for (const asset of [...list(record.assets), ...list(privateContact.assets)]) if (asset?.id) assetMap.set(asset.id, displayAsset(asset));
    for (let page = 1; ; page++) {
      const result = await read('catalog/products?page=' + page + '&limit=100');
      if (!isCurrent()) return null;
      if (!Array.isArray(result.items) || !Number.isSafeInteger(result.total) || result.total < 0) throw new Error('款式暂时无法读取，请重试。');
      for (const row of result.items) {
        if (!row || typeof row.id !== 'string' || row.archived || productIds.has(row.id)) continue;
        productIds.add(row.id);
        for (const asset of list(row.assets)) if (asset?.id) assetMap.set(asset.id, displayAsset(asset));
        products.push({ id: row.id, name: text(row.name), sku: text(row.sku), description: text(row.description),
          mediaIds: ids(row.mediaIds), categoryId: text(row.categoryId), tagNames: list(row.tagNames).filter(value => typeof value === 'string') });
      }
      if (page * 100 >= result.total) break;
      if (!result.items.length) throw new Error('款式已更新，请重试。');
    }
    const latest = await read('company/home');
    if (!isCurrent()) return null;
    if (record.dataVersion !== configuration.dataVersion || record.dataVersion !== latest.dataVersion) {
      if (attempt === 0) continue;
      throw new Error('展厅内容正在更新，请稍后重试。');
    }
    const home = record.home || {}, hero = home.modules?.hero || {};
    const uiConfig = configForV2({ sceneType, uiConfig: configuration.config });
    return { schemaVersion: 2, revision: 'owner-' + record.dataVersion, sceneType: sceneType || 'merchant',
      company: { name: text(hero.name), englishName: text(hero.englishName), slogan: text(hero.slogan), home },
      uiConfig, products, productCount: products.length, assets: [...assetMap.values()], publicGroups: [], showTabs: false,
      contact: { locked: false, name: text(privateContact.name), phone: text(privateContact.phone), address: text(privateContact.address),
        wechatId: text(privateContact.wechatId), qrMediaId: text(privateContact.qrMediaId) },
    };
  }
  return null;
}
module.exports = { loadOwnerShowroom };
