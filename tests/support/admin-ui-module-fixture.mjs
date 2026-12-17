// Dependency boundary for VM unit fixtures. Real imports are exercised by
// v2-foundation.test.mjs and the existing isolated browser integration tests.
export function withUiDependencies(source) {
  return source.replace(/^import .*?;\r?\n/gm, '') + '\n';
}
export const fixtureDialogs = {
  mountAccountConfig: () => ({ load: async () => {}, save: async () => {}, validate: () => {}, revealInvalid: () => {}, clear: () => {}, reset: () => {} }),
  mountMerchantLogin: () => ({ clear: () => {}, open: async () => {} }),
  createContentBuilder: () => ({ open: async () => {}, close: () => {} }),
  confirmDialog: async () => false,
  openDialog: dialog => dialog.showModal(),
  closeDialog: dialog => dialog.close(),
  makeUploadForm: async () => { throw new Error('Upload is outside this lifecycle fixture'); },
};
