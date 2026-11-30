import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { openLocalMerchantStore } from '../../../../src/server/local-merchant-store.mjs';

const store = openLocalMerchantStore(':memory:');
const checks = [];
try {
  const merchant = store.createMerchant('合成版本校验');
  store.saveContact(merchant.id, { name: '合成联系人', phone: '00000000000', address: '合成地址' });
  const template = store.saveTemplate(merchant.id, null, { name: '合成版本模板' });
  const published = store.publishCard(merchant.id, template.id);
  let previousRevision = published.revision;
  for (const mode of ['optional', 'off', 'required']) {
    store.updateMerchantConfig(merchant.id, { uiConfig: { tabs: { company: '版本-' + mode }, contact: { questionnaireMode: mode } } });
    const current = store.syncCards(merchant.id, template.id);
    assert.notEqual(current.revision, previousRevision);
    for (const token of [undefined, 'invalid-synthetic-token']) {
      assert.throws(() => store.getCardContact(published.card, token, previousRevision), { code: 'card_revision_changed', status: 409 });
      assert.throws(() => store.readCardContactQr(published.card, token, previousRevision), { code: 'card_revision_changed', status: 409 });
      assert.throws(() => store.submitCardContact(published.card, token, { revision: previousRevision }), { code: 'card_revision_changed', status: 409 });
    }
    const response = store.getCardContact(published.card, undefined, current.revision);
    assert.deepEqual(Object.keys(response).sort(), ['contact', 'questions', 'revision']);
    assert.equal(response.contact.locked, mode === 'required');
    if (mode === 'off') {
      assert.deepEqual(response.questions, []);
      assert.throws(() => store.submitCardContact(published.card, undefined, { revision: current.revision }), { code: 'card_questionnaire_disabled' });
    }
    checks.push({ mode, passed: true, staleRevisionRejectedBeforeTokenOrMode: true, currentVersionConsistent: true });
    previousRevision = current.revision;
  }
  await writeFile(new URL('./contact-version-results.json', import.meta.url), JSON.stringify({ checks }, null, 2) + '\n');
  console.log(JSON.stringify({ checks }, null, 2));
} finally { store.close(); }
