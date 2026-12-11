import { contactModeInput } from '../domain/contact-mode.mjs';
import { ui2Read, ui2Command } from './ui2-client.mjs';
import { UI2_RPC_DESCRIPTORS, UI2_MIGRATION_VERSIONS } from './ui2-registry.mjs';

export const UI3_BRIDGE_FILE = '20261211110000_card_ui3_owner_bridge.sql';
export const UI3_MEDIA_FORMAT_FILE = '20261211112000_card_ui3_media_formats.sql';
export const UI3_MIGRATION_FILES = Object.freeze([UI3_BRIDGE_FILE, UI3_MEDIA_FORMAT_FILE]);
export const UI3_MIGRATION_VERSIONS = Object.freeze([...UI2_MIGRATION_VERSIONS, ...UI3_MIGRATION_FILES.map(name => name.slice(0, 14))]);
const sameVersions = (a, b) => Array.isArray(a) && a.length === b.length && a.every((value, index) => value === b[index]);
const modeReceipt = value => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join(',') === 'dataVersion,saved' && value.saved === true && Number.isSafeInteger(value.dataVersion) && value.dataVersion >= 0;
export const UI3_RPC_DESCRIPTORS = Object.freeze(UI2_RPC_DESCRIPTORS.map(descriptor => Object.freeze({ ...descriptor,
  validateResult(value) {
    if (descriptor.effect === 'read' && value?.operation === 'readiness') {
      if (!sameVersions(value?.value?.migrations, UI3_MIGRATION_VERSIONS)) return false;
      return descriptor.validateResult({ ...value, value: { ...value.value, migrations: [...UI2_MIGRATION_VERSIONS] } });
    }
    if (descriptor.effect === 'write' && value?.operation === 'contact.mode.save') return value?.schemaVersion === 2
      && Object.keys(value).sort().join(',') === 'operation,schemaVersion,value' && modeReceipt(value.value);
    return descriptor.validateResult(value);
  },
})));
export function createUi3OwnerExtension(bus) {
  return { methods: { async saveContactMode(merchantId, body) {
    await ui2Command(bus, 'contact.mode.save', merchantId, contactModeInput(body));
    return ui2Read(bus, 'config.get', merchantId);
  } } };
}
