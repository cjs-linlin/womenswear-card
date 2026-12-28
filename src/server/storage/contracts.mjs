import { MerchantStoreError } from './errors.mjs';

// Explicit business capabilities, shared by local and future remote providers.
// Arguments/results remain those of the existing business commands. This is
// intentionally not a SQL, transaction callback or database-object interface.
export const STORAGE_CAPABILITIES = Object.freeze({
  Merchant: Object.freeze([
    'getMerchant', 'getMerchantDetails', 'listMerchants', 'createMerchant', 'updateMerchantConfig',
    'setMerchantEnabled', 'issueInvite', 'redeemInvite', 'findMerchantForIdentity',
    'createWechatSession', 'getWechatSession', 'redeemWechatInvite', 'revokeWechatSession',
    'revokeMerchantWechatSessions', 'listWechatMerchants',
  ]),
  Content: Object.freeze([
    'getCompany', 'saveCompany', 'getProfile', 'saveProfile', 'getContact', 'saveContact',
    'getQuestionnaire', 'saveQuestionnaire', 'listTerms', 'saveTerm', 'deleteTerm',
    'listProducts', 'getProduct', 'saveProduct', 'setProductArchived', 'listProductIds',
    'listSelectedProducts', 'listCategoryCounts', 'countUncategorizedProducts',
  ]),
  Media: Object.freeze(['uploadMedia', 'getMedia', 'getMediaPoster']),
  Card: Object.freeze([
    'listTemplates', 'getTemplate', 'saveTemplate', 'refreshTemplate', 'previewCard', 'publishCard', 'syncCards',
    'listPickerCategories', 'listPickerProducts', 'listPickerProductIds', 'readPublishedCard',
    'findPublishedProduct', 'findPublishedSectionItem', 'readPublishedMedia', 'getPublishedLeadContext',
  ]),
  Lead: Object.freeze(['createCardVisitor', 'getCardContact', 'submitCardContact', 'readCardContactQr']),
  Notification: Object.freeze([
    'getNotificationSettings', 'saveNotificationSettings', 'enqueueLeadNotification',
    'testNotification', 'drainNotifications',
  ]),
  Platform: Object.freeze([
    'getPlatformContact', 'savePlatformContact', 'uploadPlatformContactQr', 'getPlatformContactQr',
  ]),
  Operations: Object.freeze(['getAdminOperations']),
});

export const MERCHANT_STORE_METHODS = Object.freeze(Object.values(STORAGE_CAPABILITIES).flat());
// UI2 is an explicit capability version. Historical fixture providers remain v1;
// current SQLite and production providers must expose the complete new surface.
export const UI2_STORE_METHODS = Object.freeze([
  'getHome', 'saveHomeModule', 'saveHomeLayout', 'getContactV2', 'getUiConfigV2', 'saveUiConfigV2',
  'deleteProduct', 'deleteTemplate', 'getMediaUsage', 'adminGetContent', 'adminSaveContent',
  'adminBatchContent', 'adminBatchStatus', 'adminUnbindMerchant', 'listAdminAudit', 'adminCatalog',
  'createContentPreview', 'revokeContentPreview', 'readContentPreview', 'readContentPreviewMedia',
]);
export const UI3_STORE_METHODS = Object.freeze(['saveContactMode']);
// Optional, complete local capability. Remote providers must explicitly implement
// every method; HTTP never upgrades a phone identity to administrator/service.
export const MOBILE_STORE_METHODS = Object.freeze([
  'getMobileCredentialSummary', 'setMobileCredentials', 'mobileLogin', 'mobileGetSession', 'mobileLogout',
  'mobileListProducts', 'mobileGetProduct', 'mobileSaveProduct', 'mobileSetProductArchived', 'mobileDeleteProduct',
  'mobileListCategories', 'mobileSaveCategory', 'mobileDeleteCategory',
  'mobileGetHome', 'mobileSaveHomeModule', 'mobileSaveHomeLayout', 'mobileGetContact', 'mobileSaveContact',
  'mobileUploadMedia', 'mobileGetMedia', 'mobileGetMediaPoster', 'mobileGetMediaUsage',
  'mobileGetAiQuota', 'mobileReserveAiFlatJob', 'mobileAttachAiFlatJob', 'mobileReleaseAiFlatJob',
  'mobileGetAiFlatJob', 'mobileRefundAiFlatJob',
  'mobileCreateAiPipeline', 'mobileListAiPipelines', 'mobileGetAiPipeline', 'mobileRedrawAiPipeline', 'mobileRetryAiPipeline',
  'aiPipelineClaimNext', 'aiPipelineHeartbeat', 'aiPipelineUpdate', 'aiPipelineReleaseLease', 'aiPipelineAttachJob',
  'aiPipelineRefundReservation', 'aiPipelineCreateDraftProduct', 'aiPipelineUpdateDraftProduct',
  'aiPipelineGetMedia', 'aiPipelineImportImage', 'aiPipelineCategories',
]);
// Optional, complete visitor H5 capability (public read + mobile settings/notifications).
export const VISITOR_STORE_METHODS = Object.freeze([
  'getVisitorOverview', 'listVisitorProducts', 'getVisitorContact', 'submitVisitorQuestionnaire', 'getVisitorMedia', 'getVisitorMediaPoster',
  'mobileGetVisitorCard', 'mobileSaveVisitorCard', 'mobileSaveVisitorQuestionnaire', 'mobileListTags', 'mobileSaveTag',
  'mobileGetNotificationSettings', 'mobileSaveNotificationSettings', 'mobileTestNotification',
  'getVisitorShowcase', 'saveVisitorShowcase',
]);
export const ADMIN_AUTH_ASYNC_METHODS = Object.freeze(['login', 'requireSession', 'revoke']);
export const ADMIN_AUTH_SYNC_METHODS = Object.freeze([
  'readToken', 'checkOrigin', 'checkLoginAttempt', 'setCookie', 'clearCookie',
]);

function asynchronousFacade(provider, names) {
  for (const name of [...names, 'close']) {
    if (typeof provider?.[name] !== 'function') throw new TypeError('存储适配器缺少必需的业务方法。');
  }

  const active = new Set();
  let closing = false;
  let closePromise;
  const facade = {};
  for (const name of names) {
    facade[name] = function (...args) {
      if (closing) return Promise.reject(new MerchantStoreError('storage_closed', 503, '存储已关闭。'));
      // Register before invoking the provider, including synchronous throws and
      // genuinely delayed providers. Preserve the provider receiver and error.
      const pending = Promise.resolve().then(() => Reflect.apply(provider[name], provider, args));
      active.add(pending);
      pending.then(() => active.delete(pending), () => active.delete(pending));
      return pending;
    };
  }
  facade.close = function () {
    if (!closePromise) {
      closing = true;
      closePromise = (async () => {
        // Do not start a notification drain on shutdown. Only work already
        // accepted by this facade (including drain/test) must settle first.
        await Promise.allSettled([...active]);
        return await Reflect.apply(provider.close, provider, []);
      })();
    }
    return closePromise;
  };
  return facade;
}

export function createAsyncMerchantStore(provider) {
  const methods = UI2_STORE_METHODS.some(name => typeof provider?.[name] === 'function')
    ? [...MERCHANT_STORE_METHODS, ...UI2_STORE_METHODS] : MERCHANT_STORE_METHODS;
  const currentMethods = UI3_STORE_METHODS.some(name => typeof provider?.[name] === 'function') ? [...methods, ...UI3_STORE_METHODS] : methods;
  const mobileMethods = MOBILE_STORE_METHODS.some(name => typeof provider?.[name] === 'function')
    ? [...currentMethods, ...MOBILE_STORE_METHODS] : currentMethods;
  const allMethods = VISITOR_STORE_METHODS.some(name => typeof provider?.[name] === 'function')
    ? [...mobileMethods, ...VISITOR_STORE_METHODS] : mobileMethods;
  return Object.freeze(asynchronousFacade(provider, allMethods));
}

// Durable session access is asynchronous. Cookie parsing, Origin/rate checks
// and Cookie formatting remain synchronous HTTP/process operations. Disabled
// auth deliberately has no setCookie method and retains its own 503/401 errors.
export function createAsyncAdminAuth(provider) {
  const facade = asynchronousFacade(provider, ADMIN_AUTH_ASYNC_METHODS);
  facade.enabled = provider.enabled;
  for (const name of ADMIN_AUTH_SYNC_METHODS) {
    if (name === 'setCookie' && provider[name] === undefined && provider.enabled === false) continue;
    if (typeof provider[name] !== 'function') throw new TypeError('管理员适配器缺少必需的 HTTP 方法。');
    facade[name] = function (...args) { return Reflect.apply(provider[name], provider, args); };
  }
  return Object.freeze(facade);
}
