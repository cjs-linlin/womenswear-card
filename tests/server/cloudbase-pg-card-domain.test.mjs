import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { canonicalJson, publicationIdentity, publicationFingerprint, createCardRules, MAX_PRODUCT_SELECTION } from '../../src/server/storage/domain/cards.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';
import { createCardExtension } from '../../src/server/storage/cloudbase-pg/card-adapter.mjs';
import { CARD_RPC_DESCRIPTORS, isCardSnapshot, isCardBlobRef } from '../../src/server/storage/cloudbase-pg/card-registry.mjs';
import { resolveUiConfig } from '../../src/server/local-ui-config.mjs';

test('Card v2 canonical identity covers every full tuple element, preserves array order and uses UTF8 SHA256 bytes', () => {
  const snapshot = { company: { name: '中文😀', intro: { title: '' } }, sceneType: 'merchant', uiConfig: { contact: { questionnaireMode: 'required' } }, products: [{ id: 'one' }, { id: 'two' }] };
  const contact = { name: '甲', phone: '13812345678', address: '', qrMediaId: 'private' };
  const questions = [{ id: 'q1', title: '题', options: ['一', '二'] }];
  const identity = publicationIdentity(snapshot, contact, questions, '名称');
  assert.equal(publicationFingerprint(identity), 'v2:' + createHash('sha256').update(Buffer.from(identity, 'utf8')).digest('hex'));
  assert.equal(identity, publicationIdentity({ products: snapshot.products, uiConfig: snapshot.uiConfig, sceneType: snapshot.sceneType, company: snapshot.company },
    { qrMediaId: 'private', address: '', phone: '13812345678', name: '甲' }, questions, '名称'));
  const changes = [
    [{ ...snapshot, sceneType: 'personal' }, contact, questions, '名称'],
    [{ ...snapshot, company: { ...snapshot.company, intro: {} } }, contact, questions, '名称'],
    [{ ...snapshot, uiConfig: { contact: { questionnaireMode: 'off' } } }, contact, questions, '名称'],
    [{ ...snapshot, products: [...snapshot.products].reverse() }, contact, questions, '名称'],
    [snapshot, { ...contact, phone: '13912345678' }, questions, '名称'],
    [snapshot, contact, [{ ...questions[0], options: ['二', '一'] }], '名称'],
    [snapshot, contact, questions, '另一名称'],
  ];
  for (const tuple of changes) assert.notEqual(publicationFingerprint(publicationIdentity(...tuple)), publicationFingerprint(identity));
  assert.equal(canonicalJson({ '😀': 1, '\ue000': 2 }), '{"😀":1,"":2}');
});

test('Card selections retain old validation messages, positive safeInteger limits and the full 20000-selection capacity', () => {
  const rules = createCardRules(MerchantStoreError);
  const body = { name: '模板', categories: [{ categoryId: '', productIds: Array.from({ length: MAX_PRODUCT_SELECTION }, (_, i) => 'p' + i), limit: Number.MAX_SAFE_INTEGER }] };
  const value = rules.normalizeTemplate(body);
  assert.equal(value.categories[0].productIds.length, 20000);
  assert.equal(value.categories[0].limit, Number.MAX_SAFE_INTEGER);
  assert.ok(Buffer.byteLength(canonicalJson(value), 'utf8') > 128 * 1024);
  assert.throws(() => rules.normalizeTemplate({ name: '' }), e => e.code === 'invalid_card_selection' && e.message === '模板名称必填，且不能超过 100 个字符。');
  assert.throws(() => rules.normalizeTemplate({ name: '模板', sections: { series: { limit: 0 } } }), e => e.message === '展示上限必须为正整数。');
  assert.throws(() => rules.normalizeTemplate({ name: '模板', categories: [...body.categories, { categoryId: 'another', productIds: ['extra'] }] }), e => e.message === '每张本地测试名片最多勾选 20000 项内容。');
});

test('Card extension preserves all original 15 method names and never accepts metadata as bytes', async () => {
  const envelope = { token: 'T'.repeat(43) };
  const cards = createCardExtension({ read: async () => ({ ref: { bucket: 'fixture', objectKey: 'object' } }), readBlob: async () => ({ bytes: 7, contentType: 'image/png' }),
    newEnvelope: () => envelope, id: () => 'id' }).methods;
  assert.deepEqual(Object.keys(cards).sort(), ['listTemplates', 'getTemplate', 'saveTemplate', 'refreshTemplate', 'previewCard', 'publishCard', 'syncCards',
    'listPickerCategories', 'listPickerProducts', 'listPickerProductIds', 'readPublishedCard', 'findPublishedProduct', 'findPublishedSectionItem', 'readPublishedMedia', 'getPublishedLeadContext'].sort());
  await assert.rejects(() => cards.readPublishedMedia('card', 'image'), e => e.code === 'business_rpc_invalid');
});

test('Card RPC descriptors are finite, none-retry and reject arbitrary JSON result substitutes', () => {
  assert.equal(CARD_RPC_DESCRIPTORS.length, 8);
  for (const d of CARD_RPC_DESCRIPTORS) {
    assert.equal(d.retry, 'none');
    assert.equal(d.allowNull, false);
    assert.equal(d.validateResult(null), false);
    assert.equal(d.validateResult({ arbitrary: true }), false);
  }
});

test('Card snapshot accepts all 181520 referenced assets and exact per-section capacities while rejecting each over-limit shape', () => {
  const assetIds = Array.from({ length: 181520 }, (_, i) => 'asset' + i);
  let offset = 20;
  const company = { name: '名'.repeat(100), englishName: 'N'.repeat(100), slogan: '介'.repeat(160), description: '述'.repeat(1000),
    intro: { enabled: true, title: '😀'.repeat(20), mediaIds: assetIds.slice(0, 20) } };
  for (const [section, cap] of [['services', 9], ['series', 20], ['cases', 20], ['qualifications', 1]]) {
    company[section] = { enabled: true, title: '😀'.repeat(20), items: Array.from({ length: 30 }, (_, i) => {
      const mediaIds = assetIds.slice(offset, offset + cap); offset += cap;
      return { id: section + i, title: '题'.repeat(100), description: '述'.repeat(1000), mediaIds };
    }) };
  }
  assert.equal(offset, 1520);
  const products = Array.from({ length: 20000 }, (_, i) => {
    const mediaIds = assetIds.slice(offset, offset + 9); offset += 9;
    return { id: 'product' + i, name: '名'.repeat(100), sku: 'S'.repeat(80), description: '述'.repeat(1000),
      categoryId: 'cat', categoryName: '类'.repeat(40), mediaIds, tagNames: Array.from({ length: 30 }, (_, tag) => String(tag).padEnd(40, '签')) };
  });
  assert.equal(offset, 181520);
  const snapshot = { company, products, assets: assetIds.map(id => ({ id, kind: 'image', contentType: 'image/png', bytes: 1, hasPoster: false })),
    contact: { maskedPhone: '', locked: true }, productCount: 20000, moduleCount: 7, sceneType: 'merchant', uiConfig: resolveUiConfig('merchant', null) };
  assert.equal(isCardSnapshot(snapshot), true);
  assert.equal(isCardSnapshot({ ...snapshot, assets: [...snapshot.assets, { id: 'extra', kind: 'image', contentType: 'image/png', bytes: 1, hasPoster: false }] }), false);
  assert.equal(isCardSnapshot({ ...snapshot, company: { ...company, slogan: company.slogan + '超' } }), false);
  assert.equal(isCardSnapshot({ ...snapshot, company: { ...company, intro: { ...company.intro, mediaIds: [...company.intro.mediaIds, 'extra'] } } }), false);
  for (const section of ['services', 'series', 'cases', 'qualifications']) {
    const group = company[section];
    const items = [{ ...group.items[0], mediaIds: [...group.items[0].mediaIds, 'extra'] }, ...group.items.slice(1)];
    assert.equal(isCardSnapshot({ ...snapshot, company: { ...company, [section]: { ...group, items } } }), false, section);
    assert.equal(isCardSnapshot({ ...snapshot, company: { ...company, [section]: { ...group, items: [...group.items, group.items[0]] } } }), false, section + ' item count');
  }
  const sectionResult = CARD_RPC_DESCRIPTORS.find(d => d.name === 'card_cards_v1_public_view');
  assert.equal(sectionResult.validateResult({ kind: 'section', value: company.series.items[0] }), true);
  assert.equal(sectionResult.validateResult({ kind: 'section', value: company.cases.items[0] }), true);
});

test('Card BlobRef accepts the same 2048-character object key as the Media and Engagement contracts', () => {
  const ref = { bucket: 'b'.repeat(256), objectKey: 'k'.repeat(2048), contentType: 'image/png', bytes: 1, sha256: 'a'.repeat(64) };
  assert.equal(isCardBlobRef(ref), true);
  assert.equal(CARD_RPC_DESCRIPTORS.find(d => d.name === 'card_cards_v1_media_ref').validateResult({ ref }), true);
  assert.equal(isCardBlobRef({ ...ref, objectKey: ref.objectKey + 'x' }), false);
});
