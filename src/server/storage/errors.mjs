// Keep this constructor compatible with the original synchronous store export.
export class MerchantStoreError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = 'MerchantStoreError';
    this.code = code;
    this.status = status;
  }
}

const CONFIGURATION_MESSAGES = Object.freeze({
  storage_configuration_error: '存储配置无效，请检查服务端设置。',
  storage_backend_unavailable: '所选存储后端暂不可用。',
});

// Only controlled codes/messages leave this boundary; never include supplied
// backend names, paths, environment values or credentials in an error.
export class StorageConfigurationError extends MerchantStoreError {
  constructor(code = 'storage_configuration_error') {
    const safeCode = Object.hasOwn(CONFIGURATION_MESSAGES, code) ? code : 'storage_configuration_error';
    super(safeCode, 503, CONFIGURATION_MESSAGES[safeCode]);
    this.name = 'StorageConfigurationError';
  }
}
