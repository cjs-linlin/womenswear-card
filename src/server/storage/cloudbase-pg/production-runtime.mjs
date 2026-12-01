import { StorageConfigurationError } from '../errors.mjs';
import { readAdminConfiguration, validateAdminConfiguration, storeUnavailable } from '../domain/admin-auth.mjs';
import { createWeComCredentials, createWeComWebhookSender } from '../../wecom-webhook.mjs';
import { createCloudbasePgClient } from './client.mjs';
import { createCloudbasePgRuntimeCore } from './business-runtime.mjs';
import { createBusinessBus } from './business-bus.mjs';
import { BUSINESS_RPC_DESCRIPTORS } from './business-registry.mjs';
import { RUNTIME_RPC_DESCRIPTORS } from './runtime-registry.mjs';
import { LINEAR_RUNTIME_RPC_DESCRIPTORS } from './linear-runtime-registry.mjs';
import { MEDIA_RUNTIME_RPC_DESCRIPTORS } from './media-runtime-registry.mjs';
import { decodeRuntimeError } from './runtime-errors.mjs';
import { createLinearRuntimeQuery } from './linear-runtime-query.mjs';
import { PUBLIC_READ_MIGRATION_CONTRACT } from './public-read-schema-contract.mjs';
import { PUBLIC_READ_RPC_DESCRIPTORS } from './public-read-registry.mjs';
import { createPublicReadQuery } from './public-read-query.mjs';
import { createProductionCardExtension } from './production-card-adapter.mjs';
import { createProductionContentExtension } from './production-content-adapter.mjs';
import { createProductionMediaExtension } from './production-media-adapter.mjs';
import { createCloudbasePgBlobStore } from './blob-store.mjs';
import { ENGAGEMENT_OPERATIONS } from './engagement-registry.mjs';

const REPLACED = new Set([
  'card_cards_v1_owner_inputs', 'card_cards_v1_template_save', 'card_cards_v1_template_refresh',
  'card_cards_v1_publish', 'card_cards_v1_sync', 'card_cards_v1_public_view',
  'card_content_v1_terms_list', 'card_content_v1_product_ids',
  'card_content_v1_selected_products', 'card_content_v1_category_counts',
  'card_media_v1_finalize', 'card_media_v1_platform_finalize',
]);
const PUBLIC_READ_NAMES = new Set(PUBLIC_READ_RPC_DESCRIPTORS.map(item => item.name));
const withPublicRead = descriptors => Object.freeze([
  ...descriptors.filter(item => !PUBLIC_READ_NAMES.has(item.name)), ...PUBLIC_READ_RPC_DESCRIPTORS,
]);
export const PRODUCTION_RPC_DESCRIPTORS = withPublicRead([
  ...BUSINESS_RPC_DESCRIPTORS.filter(item => !REPLACED.has(item.name)),
  ...RUNTIME_RPC_DESCRIPTORS, ...MEDIA_RUNTIME_RPC_DESCRIPTORS, ...LINEAR_RUNTIME_RPC_DESCRIPTORS,
]);
const BUS_DESCRIPTORS = withPublicRead([...BUSINESS_RPC_DESCRIPTORS, ...RUNTIME_RPC_DESCRIPTORS, ...MEDIA_RUNTIME_RPC_DESCRIPTORS, ...LINEAR_RUNTIME_RPC_DESCRIPTORS]);

export function createCloudbasePgProductionClient(options = {}) {
  return createCloudbasePgClient({ ...options, rpcDescriptors: PRODUCTION_RPC_DESCRIPTORS,
    businessErrorDecoder: decodeRuntimeError, maxRequestBytes: 8 * 1024 * 1024,
    poolAcquisitionRetries: options.poolAcquisitionRetries === undefined ? 2 : options.poolAcquisitionRetries,
    timeoutMs: options.timeoutMs ?? 55_000 });
}

// Environment-only production construction; it never reads .private or opens
// SQLite. Explicit fetch injection is for isolated transport acceptance tests.
export async function createCloudbasePgProductionRuntime({ environment = process.env, adminConfiguration, options = {} } = {}) {
  if (environment.CARD_CLOUDBASE_PG_ENABLED !== '1'
    || environment.CARD_CLOUDBASE_STORAGE_BUCKET !== 'card-business-private'
    || options.authMode !== undefined && options.authMode !== 'wechat') throw new StorageConfigurationError('storage_backend_unavailable');
  const administrator = adminConfiguration ?? readAdminConfiguration(environment);
  validateAdminConfiguration(administrator, { production: true });
  const credentials = createWeComCredentials(options.wecomEncryptionKey ?? environment.CARD_WECOM_ENCRYPTION_KEY);
  if (!credentials) throw new StorageConfigurationError();
  const enabled = options.notificationSendingEnabled ?? environment.CARD_NOTIFICATION_SEND_ENABLED === '1';
  const workerEnabled = options.workerEnabled ?? environment.CARD_NOTIFICATION_WORKER_ENABLED === '1';
  if (typeof enabled !== 'boolean' || typeof workerEnabled !== 'boolean' || workerEnabled && !enabled) throw new StorageConfigurationError();
  const client = createCloudbasePgProductionClient({ environment, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.rpcTimeoutMs ? { timeoutMs: options.rpcTimeoutMs } : {}) });
  const blobStore = createCloudbasePgBlobStore({ environment, ...(options.blobFetchImpl || options.fetchImpl
    ? { fetchImpl: options.blobFetchImpl ?? options.fetchImpl } : {}) });
  const preflight = createBusinessBus({ client, descriptors: BUS_DESCRIPTORS, blobStore });
  let runtime, bus, claimsStopped = false;
  const guardedClient = Object.freeze({
    rpc(name, parameters, requestOptions) {
      if (claimsStopped && name === ENGAGEMENT_OPERATIONS.notification_claim.name) return Promise.resolve({ job: null });
      return client.rpc(name, parameters, requestOptions);
    },
    close: () => client.close?.(),
  });
  try {
    await blobStore.verifyPrivateBucket();
    const readiness = await preflight.runWithContext({ actor: { kind: 'service' } }, () => createLinearRuntimeQuery({ bus: preflight.bus }).checkReadiness());
    const requiredVersions = PUBLIC_READ_MIGRATION_CONTRACT.map(item => item.version);
    if (readiness.ready !== true || readiness.rpcCount !== 79 || readiness.migrations.length !== requiredVersions.length
      || readiness.migrations.some((version, index) => version !== requiredVersions[index])) {
      throw new StorageConfigurationError('storage_backend_unavailable');
    }
    await preflight.close();
    const sender = enabled ? options.sendNotification ?? createWeComWebhookSender({
      fetchImpl: options.wecomFetch ?? globalThis.fetch,
      async getWebhook(bindingId, merchantId) {
        const { record } = await bus.read(ENGAGEMENT_OPERATIONS.notification_get.name, { merchantId });
        if (record?.mode !== 'wecom' || record.bindingId !== bindingId) return null;
        return credentials.open(Buffer.from(record.secretHex ?? '', 'hex'), merchantId, bindingId);
      },
    }) : undefined;
    runtime = await createCloudbasePgRuntimeCore({ client: guardedClient, blobStore, adminConfiguration: administrator,
      now: options.now ?? Date.now, platformContactDefaults: options.platformContactDefaults ?? {}, credentials,
      ...(sender ? { sendNotification: sender } : {}),
      ...(options.randomBytes ? { randomBytes: options.randomBytes } : {}),
      ...(options.randomUUID ? { randomUUID: options.randomUUID } : {}),
    }, { production: true, descriptors: BUS_DESCRIPTORS, notificationSendingEnabled: enabled,
      extend(value, { runService }) {
        bus = value;
        const linearQuery = createLinearRuntimeQuery({ bus, compactPreview: true });
        const publicQuery = createPublicReadQuery({ bus, linearQuery });
        const query = Object.freeze({ ...linearQuery, publicView: publicQuery.publicView });
        const card = createProductionCardExtension(bus, { query, client });
        const content = createProductionContentExtension(bus, { query });
        const media = createProductionMediaExtension(bus, { blobStore, client, runMaintenance: runService });
        return { extensions: [content, card, media], publicationControls: card.controls, mediaControls: media.controls };
      },
    });
    let closing;
    const stopNotificationClaims = () => { claimsStopped = true; };
    const close = () => {
      stopNotificationClaims();
      return closing ??= (async () => { try { await runtime.close(); } finally { await blobStore.close(); } })();
    };
    const store = Object.freeze({ ...runtime.store, close });
    let adminClosing;
    const adminAuth = Object.freeze({ ...runtime.adminAuth,
      close: () => adminClosing ??= close().catch(() => { throw storeUnavailable(); }) });
    return Object.freeze({ ...runtime, store, adminAuth, ready: true, close, stopNotificationClaims });
  } catch (error) {
    await Promise.allSettled([preflight.close(), runtime?.close(), blobStore.close(), client.close?.()]);
    throw error;
  }
}
