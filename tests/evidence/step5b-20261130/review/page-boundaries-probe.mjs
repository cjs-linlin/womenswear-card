import { mountPage, deferred, event, installWx } from '../../../miniprogram/scene-harness.mjs';
import { resolveUiConfig } from '../../../../src/server/local-ui-config.mjs';
import { writeFile } from 'node:fs/promises';

const cleanup = [];
let response;
installWx({ after: fn => cleanup.push(fn) }, () => response.promise);
const checks = [];
const company = { name: '合成资料', intro: { enabled: false, mediaIds: [] },
  services: { enabled: false, items: [] }, series: { enabled: false, items: [] },
  cases: { enabled: false, items: [] }, qualifications: { enabled: false, items: [] } };
const projection = (revision, extra = {}) => ({ card: 'x'.repeat(43), revision, company, products: [], assets: [],
  contact: { locked: true }, uiConfig: resolveUiConfig('merchant'), ...extra });
function page() {
  const p = mountPage('pages/card/index.js');
  p.live = true; p.cardToken = 'x'.repeat(43); p.data.mode = 'guest';
  p.loadCompanyCovers = async () => {};
  p.applyProjection(projection('r0'), { refreshContact: false });
  return p;
}
try {
  {
    const p = page(), delayed = deferred();
    p.readContact = () => delayed.promise;
    const work = p.refreshContact();
    p.applyUpdatedPublication(projection('r1'), { refreshContact: false });
    delayed.resolve({ revision: 'r0', questions: [], contact: { locked: false, phone: 'old-contact' } });
    await work;
    checks.push({ name: 'Late contact GET cannot restore an old unlocked contact or loading state',
      passed: p.data.card.revision === 'r1' && p.data.contact === null && p.data.contactLoading === false });
  }
  {
    const p = page(), delayed = deferred();
    p.setData({ contact: { locked: false, qrMediaId: 'old-qr' }, contactRevision: 'r0' });
    p.downloadGuestMedia = () => delayed.promise;
    const work = p.loadContactQr();
    p.applyUpdatedPublication(projection('r1'), { refreshContact: false });
    delayed.resolve('/isolated/old-qr.png');
    await work;
    checks.push({ name: 'Late QR success cannot restore an old QR image', passed: p.data.contactQrSrc === '' && p.data.contact === null });
  }
  {
    const p = page(); response = deferred();
    p.setData({ card: { ...p.data.card, products: [{ id: 'p0', name: '列表名称', mediaIds: [] }] } });
    const work = p.openProduct(event({ id: 'p0' }));
    p.applyUpdatedPublication(projection('r1'), { refreshContact: false });
    response.resolve({ body: { id: 'p0', name: '迟到详情名称', mediaIds: [] } });
    await work;
    checks.push({ name: 'Late detail response cannot reopen or populate old content after publication replacement',
      passed: p.data.detail === null && p.data.detailKind === '' && p.data.detailLoading === false });
  }
  {
    const p = page(), delayed = deferred();
    p.setData({ companyView: { services: [{ media: [{ id: 'old-image', kind: 'image' }] }] } });
    p.ensureMedia = () => delayed.promise;
    const work = p.changeCompanyItemMedia({ currentTarget: { dataset: { section: 'services', index: 0 } }, detail: { current: 0 } });
    p.applyUpdatedPublication(projection('r1'), { refreshContact: false });
    delayed.reject(new Error('old media failure'));
    await work;
    checks.push({ name: 'Late gallery image failure cannot display an error in the replacement publication',
      passed: p.data.mediaError === '', observedMediaError: p.data.mediaError });
  }
  {
    const p = mountPage('pages/catalog/product.js');
    p.setData({ id: 'synthetic-content', draft: { ...p.data.draft, name: '  合成内容名称  ' } });
    p.switchMode('view'); const viewTitle = p.data.pageTitle;
    p.preview(); const draftTitle = p.data.pageTitle;
    p.edit(); const editTitle = p.data.pageTitle;
    checks.push({ name: 'Single-content view and draft preview prefer trimmed content names, and edit remains distinct',
      passed: viewTitle === '合成内容名称' && draftTitle === '合成内容名称' && editTitle === '编辑内容' });
  }
  const result = { checks };
  const outputName = process.argv[2] || 'page-boundaries-results.json';
  if (!/^[a-z0-9-]+\.json$/.test(outputName)) throw new Error('Expected a simple JSON evidence filename');
  await writeFile(new URL('./' + outputName, import.meta.url), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
} finally { for (const restore of cleanup.reverse()) restore(); }
