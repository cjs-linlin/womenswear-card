import { mountPage } from '../../../miniprogram/scene-harness.mjs';
import { resolveUiConfig } from '../../../../src/server/local-ui-config.mjs';
import { writeFile } from 'node:fs/promises';

globalThis.wx = { showShareMenu() {}, hideShareMenu() {}, showToast() {} };
const page = mountPage('pages/card/index.js');
page.live = true;
page.cardToken = 'q'.repeat(43);
page.data.mode = 'guest';
page.setData({ selectedTab: 'contact' });
const company = { name: '隔离合成资料', intro: { enabled: false, mediaIds: [] },
  services: { enabled: false, items: [] }, series: { enabled: false, items: [] },
  cases: { enabled: false, items: [] }, qualifications: { enabled: false, items: [] } };
const projection = revision => ({ card: page.cardToken, revision, company, products: [], assets: [],
  contact: { locked: false }, uiConfig: resolveUiConfig('merchant', { contact: { questionnaireMode: 'optional' } }) });
const observed = [];
let currentRevision = 'r0';
let qrRequests = 0;
page.getProjection = async () => {
  observed.push({ type: 'projection', revision: currentRevision });
  return projection(currentRevision);
};
page.readContact = async scope => {
  observed.push({ type: 'contact', requested: scope.revision, currentRevision });
  if (scope.revision !== currentRevision) {
    const error = new Error('名片已更新'); error.status = 409; throw error;
  }
  return { revision: currentRevision, questions: [], contact: { locked: false, phone: '0000000', qrMediaId: 'synthetic-qr' } };
};
page.downloadGuestMedia = async path => {
  qrRequests += 1;
  observed.push({ type: 'qr', path, attempt: qrRequests });
  // Model a new sync after each contact reply and before that revision's QR.
  currentRevision = 'r' + qrRequests;
  if (qrRequests >= 6) page.live = false; // Test-only stop; the product has no corresponding budget.
  const error = new Error('名片已更新'); error.status = 409; throw error;
};
page.applyProjection(projection(currentRevision), { refreshContact: false });
await page.refreshContact();
await new Promise(resolve => setTimeout(resolve, 30));
const result = { qrRequests, projections: observed.filter(x => x.type === 'projection').length,
  contacts: observed.filter(x => x.type === 'contact').length, finalRevision: page.data.card.revision,
  live: page.live, contactLoading: page.data.contactLoading, contactError: page.data.contactError, observed,
  conclusion: qrRequests >= 6 ? 'QR 409 initiates repeated automatic refresh cycles until the probe stops the page.' : 'Automatic QR recovery stopped before the test-only six-request cap.' };
const outputName = process.argv[2] || 'qr-retry-results.json';
if (!/^[a-z0-9-]+\.json$/.test(outputName)) throw new Error('Expected a simple JSON evidence filename');
await writeFile(new URL('./' + outputName, import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
