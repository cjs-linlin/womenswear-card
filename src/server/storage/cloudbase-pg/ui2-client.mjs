import { StorageConfigurationError } from '../errors.mjs';

export const UI2_READ_RPC = 'card_ui2_v1_read';
export const UI2_COMMAND_RPC = 'card_ui2_v1_command';

async function invoke(bus, effect, operation, merchantId, input) {
  const result = await bus[effect](effect === 'read' ? UI2_READ_RPC : UI2_COMMAND_RPC,
    { operation, merchantId, input });
  if (result?.schemaVersion !== 2 || result.operation !== operation) throw new StorageConfigurationError();
  return result.value;
}

export const ui2Read = (bus, operation, merchantId, input = {}) => invoke(bus, 'read', operation, merchantId, input);
export const ui2Command = (bus, operation, merchantId, input = {}) => invoke(bus, 'write', operation, merchantId, input);
