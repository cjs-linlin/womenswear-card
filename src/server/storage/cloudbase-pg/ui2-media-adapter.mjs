import { ui2Read } from './ui2-client.mjs';

export const UI2_MEDIA_READ_OPERATIONS = Object.freeze(['media_usage']);
export const UI2_MEDIA_COMMAND_OPERATIONS = Object.freeze([]);
export function validateUi2MediaResult(operation, value) {
  if (!UI2_MEDIA_READ_OPERATIONS.includes(operation)) return undefined;
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === 'availableBytes,limitBytes,reliable,reservedBytes,usedBytes'
    && ['usedBytes', 'reservedBytes', 'limitBytes', 'availableBytes'].every(key => Number.isSafeInteger(value[key]) && value[key] >= 0)
    && typeof value.reliable === 'boolean' && value.availableBytes === Math.max(0, value.limitBytes - value.usedBytes - value.reservedBytes);
}
export function createUi2MediaExtension(bus) {
  return Object.freeze({ methods: Object.freeze({ getMediaUsage: merchantId => ui2Read(bus, 'media_usage', merchantId, {}) }) });
}
