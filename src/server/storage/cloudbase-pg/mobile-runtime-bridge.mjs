import { UI4_RPC_DESCRIPTORS, UI4_MIGRATION_VERSIONS } from './ui4-admin-bridge.mjs';

export const MOBILE_MIGRATION_FILES = Object.freeze([
  '20261214010000_card_mobile_identity.sql',
  '20261214011000_card_mobile_content_media.sql',
  '20261214012000_card_mobile_runtime.sql',
  '20261215010000_card_visitor_h5.sql',
  '20261216010000_card_visitor_showcase.sql',
  '20261217010000_card_visitor_merchant_columns.sql',
  '20261217020000_card_mobile_video.sql',
  '20261218010000_card_media_limit_and_featured_map.sql',
  '20261225010000_card_mobile_ai_quota.sql',
  '20261228010000_card_merchant_rename.sql',
  '20261229010000_card_mobile_ai_pipeline.sql',
  '20261229020000_card_mobile_ai_pipeline_concurrency.sql',
  '20261229030000_card_mobile_ai_pipeline_image_source.sql',
  '20261229040000_card_mobile_ai_pipeline_pose.sql',
]);
export const MOBILE_MIGRATION_VERSIONS = Object.freeze([
  ...UI4_MIGRATION_VERSIONS,
  ...MOBILE_MIGRATION_FILES.map(name => name.slice(0, 14)),
]);
export const MOBILE_READINESS_RPC_COUNT = 90;
export const MOBILE_READINESS_TABLE_COUNT = 33;

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const exactKeys = (value, keys) => object(value)
  && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
function validReadiness(value) {
  if (!exactKeys(value, ['operation', 'schemaVersion', 'value'])
    || value.operation !== 'readiness' || value.schemaVersion !== 2) return false;
  const result = value.value;
  if (!exactKeys(result, ['migrations', 'ready', 'rpcCount', 'tableCount'])
    || result.ready !== true
    || result.rpcCount !== MOBILE_READINESS_RPC_COUNT
    || result.tableCount !== MOBILE_READINESS_TABLE_COUNT
    || !Array.isArray(result.migrations)
    || result.migrations.length !== MOBILE_MIGRATION_VERSIONS.length
    || Object.keys(result.migrations).length !== MOBILE_MIGRATION_VERSIONS.length) return false;
  return MOBILE_MIGRATION_VERSIONS.every((version, index) => result.migrations[index] === version);
}

export const MOBILE_BRIDGE_RPC_DESCRIPTORS = Object.freeze(UI4_RPC_DESCRIPTORS.map(descriptor => Object.freeze({
  ...descriptor,
  validateResult(value) {
    try {
      if (descriptor.effect === 'read' && value?.operation === 'readiness') return validReadiness(value);
      return descriptor.validateResult(value);
    } catch { return false; }
  },
})));
