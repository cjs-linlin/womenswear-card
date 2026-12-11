import { validateUi2ContentResult, UI2_CONTENT_READ_OPERATIONS, UI2_CONTENT_COMMAND_OPERATIONS } from './ui2-content-adapter.mjs';
import { validateUi2CardsResult, UI2_CARDS_READ_OPERATIONS, UI2_CARDS_COMMAND_OPERATIONS } from './ui2-cards-adapter.mjs';
import { validateUi2MediaResult, UI2_MEDIA_READ_OPERATIONS, UI2_MEDIA_COMMAND_OPERATIONS } from './ui2-media-adapter.mjs';
import { validateUi2AdminResult, UI2_ADMIN_READ_OPERATIONS, UI2_ADMIN_COMMAND_OPERATIONS } from './ui2-admin-adapter.mjs';
import { PUBLIC_READ_MIGRATION_CONTRACT } from './public-read-schema-contract.mjs';
import { PUBLIC_READ_RESPONSE_BYTES } from './public-read-registry.mjs';

export const UI2_MIGRATION_FILES = Object.freeze(['20261211100000_card_ui2_content.sql', '20261211101000_card_ui2_cards.sql',
  '20261211102000_card_ui2_media.sql', '20261211103000_card_ui2_admin.sql', '20261211104000_card_ui2_runtime.sql']);
export const UI2_MIGRATION_VERSIONS = Object.freeze([...PUBLIC_READ_MIGRATION_CONTRACT.map(v => v.version), ...UI2_MIGRATION_FILES.map(v => v.slice(0, 14))]);
const reads = new Set(['readiness', ...UI2_CONTENT_READ_OPERATIONS, ...UI2_CARDS_READ_OPERATIONS, ...UI2_MEDIA_READ_OPERATIONS, ...UI2_ADMIN_READ_OPERATIONS]);
const writes = new Set([...UI2_CONTENT_COMMAND_OPERATIONS, ...UI2_CARDS_COMMAND_OPERATIONS, ...UI2_MEDIA_COMMAND_OPERATIONS, ...UI2_ADMIN_COMMAND_OPERATIONS]);
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const ready = v => object(v) && Object.keys(v).sort().join(',') === 'migrations,ready,rpcCount,tableCount'
  && v.ready === true && v.rpcCount === 81 && v.tableCount === 24 && JSON.stringify(v.migrations) === JSON.stringify(UI2_MIGRATION_VERSIONS);
const validators = [validateUi2ContentResult, validateUi2CardsResult, validateUi2MediaResult, validateUi2AdminResult];
function validate(result, operations) {
  if (!object(result) || Object.keys(result).sort().join(',') !== 'operation,schemaVersion,value'
    || result.schemaVersion !== 2 || !operations.has(result.operation)) return false;
  if (result.operation === 'readiness') return ready(result.value);
  for (const validator of validators) {
    const accepted = validator(result.operation, result.value);
    if (accepted !== undefined) return accepted === true;
  }
  return false;
}
export const UI2_RPC_DESCRIPTORS = Object.freeze([
  { name: 'card_ui2_v1_read', effect: 'read', retry: 'safe-read', maxResponseBytes: PUBLIC_READ_RESPONSE_BYTES, validateResult: v => validate(v, reads) },
  { name: 'card_ui2_v1_command', effect: 'write', retry: 'none', maxResponseBytes: 64 * 1024, validateResult: v => validate(v, writes) },
].map(v => Object.freeze({ ...v, allow204: false, allowNull: false, allowArray: false, allowScalar: false })));
