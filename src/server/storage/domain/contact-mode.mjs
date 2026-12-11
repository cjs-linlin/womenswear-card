import { MerchantStoreError } from '../errors.mjs';

export function contactModeInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'expectedDataVersion,questionnaireMode'
    || !Number.isSafeInteger(value.expectedDataVersion) || value.expectedDataVersion < 0
    || !['required', 'off'].includes(value.questionnaireMode)) {
    throw new MerchantStoreError('invalid_input', 400, '请选择有效的联系方式解锁方式。');
  }
  return { expectedDataVersion: value.expectedDataVersion, questionnaireMode: value.questionnaireMode };
}
