import { createRpcRegistry } from './rpc-registry.mjs';
import { IDENTITY_RPC_DESCRIPTORS } from './identity-registry.mjs';
import { CONTENT_RPC_DESCRIPTORS } from './content-registry.mjs';
import { CARD_RPC_DESCRIPTORS } from './card-registry.mjs';
import { ENGAGEMENT_RPC_DESCRIPTORS } from './engagement-registry.mjs';
import { MEDIA_RPC_DESCRIPTORS } from './media-registry.mjs';
import { MOBILE_RPC_DESCRIPTORS } from './mobile-registry.mjs';

// Explicit fixture registry. The production registry remains empty until 8C.
export const BUSINESS_RPC_DESCRIPTORS = Object.freeze([
  ...IDENTITY_RPC_DESCRIPTORS, ...CONTENT_RPC_DESCRIPTORS, ...CARD_RPC_DESCRIPTORS,
  ...ENGAGEMENT_RPC_DESCRIPTORS, ...MEDIA_RPC_DESCRIPTORS, ...MOBILE_RPC_DESCRIPTORS,
]);
export const createBusinessRpcRegistry = () => createRpcRegistry(BUSINESS_RPC_DESCRIPTORS);
