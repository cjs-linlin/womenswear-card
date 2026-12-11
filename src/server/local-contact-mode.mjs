import { contactModeInput } from './storage/domain/contact-mode.mjs';
import { MerchantStoreError } from './storage/errors.mjs';

export function localContactMode(database, { transaction, getCompany, getUiConfigV2 }) {
  return { saveContactMode(merchantId, body) {
    const input = contactModeInput(body);
    return transaction(() => {
      getCompany(merchantId);
      const row = database.prepare('SELECT ui_config,data_version FROM merchants WHERE id=?').get(merchantId);
      if (row.data_version !== input.expectedDataVersion) throw new MerchantStoreError('business_source_changed', 409, '资料已更新，请重新读取。');
      const current = row.ui_config ? JSON.parse(row.ui_config) : {};
      const config = { ...current, contact: { ...current?.contact, questionnaireMode: input.questionnaireMode } };
      database.prepare('UPDATE merchants SET ui_config=?,data_version=data_version+1 WHERE id=?').run(JSON.stringify(config), merchantId);
      return getUiConfigV2(merchantId);
    });
  } };
}
