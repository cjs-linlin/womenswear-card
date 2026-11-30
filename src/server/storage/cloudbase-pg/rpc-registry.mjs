import { StorageConfigurationError } from '../errors.mjs';

// Production remains empty until each actual SQL RPC and its read/write
// semantics have been independently verified. Test injection is factory-only.
export const RPC_DESCRIPTORS = Object.freeze([]);

export function isRpcName(value) {
  return typeof value === 'string' && /^[a-z_][a-z0-9_]{0,62}$/.test(value);
}

export function createRpcRegistry(descriptors = RPC_DESCRIPTORS) {
  try {
    if (!Array.isArray(descriptors)) throw new Error();
    const registry = Object.create(null);
    for (const descriptor of descriptors) {
      if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)) throw new Error();
      const { name, effect, retry, maxResponseBytes, validateResult, allow204, allowNull, allowArray, allowScalar } = descriptor;
      if (!isRpcName(name) || Object.hasOwn(registry, name) || !['read', 'write'].includes(effect)
        || !['none', 'safe-read'].includes(retry) || (retry === 'safe-read' && effect !== 'read')
        || !Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1 || typeof validateResult !== 'function'
        || [allow204, allowNull, allowArray, allowScalar].some(value => typeof value !== 'boolean')) throw new Error();
      registry[name] = Object.freeze({ name, effect, retry, maxResponseBytes, validateResult, allow204, allowNull, allowArray, allowScalar });
    }
    return Object.freeze(registry);
  } catch {
    throw new StorageConfigurationError();
  }
}
