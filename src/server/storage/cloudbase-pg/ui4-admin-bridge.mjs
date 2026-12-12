import { UI3_RPC_DESCRIPTORS, UI3_MIGRATION_VERSIONS } from './ui3-owner-bridge.mjs';
export const UI4_MIGRATION_FILE = '20261212010000_card_ui4_admin_catalog.sql';
export const UI4_MIGRATION_FILES = Object.freeze([UI4_MIGRATION_FILE, '20261212020000_card_ui4_brand_header.sql']);
export const UI4_MIGRATION_VERSIONS = Object.freeze([...UI3_MIGRATION_VERSIONS, ...UI4_MIGRATION_FILES.map(name => name.slice(0, 14))]);
export const UI4_RPC_DESCRIPTORS = Object.freeze(UI3_RPC_DESCRIPTORS.map(descriptor => Object.freeze({ ...descriptor,
  validateResult(value) {
    if (descriptor.effect === 'read' && value?.operation === 'readiness') {
      if (JSON.stringify(value?.value?.migrations) !== JSON.stringify(UI4_MIGRATION_VERSIONS)) return false;
      return descriptor.validateResult({ ...value, value: { ...value.value, migrations: [...UI3_MIGRATION_VERSIONS] } });
    }
    return descriptor.validateResult(value);
  },
})));
