// Bundled public example. No merchant identity, personal contact or server writes.
function showroomDemo() {
  const garments = [
    ['shirt', '棉质衬衫', '衬衫', 'DEMO-001'],
    ['jacket', '简约外套', '外套', 'DEMO-002'],
    ['dress', '日常连衣裙', '连衣裙', 'DEMO-003'],
    ['trousers', '直筒长裤', '长裤', 'DEMO-004'],
  ];
  const assets = garments.map(([id]) => ({ id: 'demo-' + id, kind: 'image', src: '/assets/showroom/' + id + '.svg' }));
  assets.push({ id: 'demo-hero', kind: 'image', src: '/assets/showroom/hero.svg' });
  const products = garments.map(([id, name, category, sku]) => ({ id: 'sample-' + id, name, sku,
    description: '官方示例款式，用于体验展厅浏览与收藏。', mediaIds: ['demo-' + id], tagNames: [category] }));
  const categories = garments.map(([id, , title]) => ({ id: 'category-' + id, title, description: '示例品类', mediaIds: ['demo-' + id] }));
  return {
    schemaVersion: 2, revision: 'official-example-v1', sceneType: 'merchant',
    company: { name: '官方示例展厅', englishName: 'SHOWROOM', slogan: '让好款式被看见', home: {
      schemaVersion: 2, moduleOrder: ['hero', 'business', 'categories', 'featured', 'cooperation'], modules: {
        hero: { enabled: true, name: '官方示例展厅', englishName: 'SHOWROOM', slogan: '让好款式被看见',
          description: '这里是名片工具的官方示例展厅。浏览品牌介绍、款式画册与详情，体验收藏和转发。', mediaIds: ['demo-hero'] },
        business: { enabled: true, items: [
          { id: 'sample-design', title: '款式展示', icon: 'shirt' },
          { id: 'sample-collection', title: '画册浏览', icon: 'image' },
          { id: 'sample-share', title: '名片转发', icon: 'send' },
        ] },
        categories: { enabled: true, items: categories },
        featured: { enabled: true, items: products.slice(0, 3).map(row => ({ id: row.id, title: row.name, description: '官方示例款式', mediaIds: row.mediaIds })) },
        cooperation: { enabled: true, items: [{ id: 'example', title: '示例说明', description: '本展厅仅演示展示功能，不提供交易或私人联系方式。' }] },
      },
    } },
    contact: { locked: true }, products, assets, productCount: products.length, publicGroups: [], showTabs: false,
    uiConfig: { navBrandTitle: '示例展厅', contact: { questionnaireMode: 'off' } },
  };
}
module.exports = { showroomDemo };
