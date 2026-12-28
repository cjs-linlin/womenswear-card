import { randomBytes as nativeRandomBytes, randomUUID as nativeRandomUUID } from 'node:crypto';
import { detectMedia } from '../../local-merchant-content.mjs';
import { createContentRules } from '../domain/content.mjs';
import { hashPasswordVerifier, verifyPassword } from '../domain/admin-auth.mjs';
import {
  MOBILE_TOKEN_PATTERN, dummyMobileVerifier, mobileDigest, mobileLoginInput, mobileShape,
  invalidMobileInput, mobileSessionRequired, mobileLoginFailed, deriveMobileKdf,
} from '../domain/mobile-auth.mjs';
import { MerchantStoreError } from '../errors.mjs';
import {
  normalizeVisitorCardInput, normalizeVisitorQuestionnaire,
} from '../domain/visitor-h5.mjs';
import { createBackendUnavailableError } from './error-protocol.mjs';
import { BUSINESS_MEDIA_BUCKET, BUSINESS_MEDIA_PREFIX, validateBusinessMediaRef } from './blob-store.mjs';
import { MEDIA_RUNTIME_OPERATIONS, mediaRuntimeDigest } from './media-runtime-registry.mjs';
import { validateUi2MediaUpload, UI2_IMAGE_BYTES } from './ui2-media-policy.mjs';
import { createUi2ContentRules } from './ui2-content-rules.mjs';

const AUTH_RPC = 'card_mobile_v1_auth';
const READ_RPC = 'card_mobile_v1_read';
const COMMAND_RPC = 'card_mobile_v1_command';
const AI_RPC = 'card_mobile_v1_ai';
const PIPELINE_RPC = 'card_mobile_v1_pipeline';
const AUTH_READ_OPERATIONS = new Set(['credentials.summary', 'login.prepare', 'session.get']);
const AUTH_WRITE_OPERATIONS = new Set(['credentials.set', 'login.commit', 'session.logout']);
const ACTOR_DIGEST = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RESOURCE_ID = /^[\w-]{1,128}$/;
const BUS_METHODS = ['read', 'write', 'callRuntime', 'newEnvelope', 'id', 'digest', 'now', 'readBlob', 'currentActor', 'memo'];
const unavailable = () => createBackendUnavailableError('protocol');
const conflict = () => new MerchantStoreError('idempotency_conflict', 409, '当前操作标识已用于其他请求，请重新发起操作。');
const productNotFound = () => new MerchantStoreError('product_not_found', 404, '内容不存在。');
const mediaNotFound = () => new MerchantStoreError('media_not_found', 404, '媒体文件不存在。');
const termNotFound = () => new MerchantStoreError('term_not_found', 404, '分类不存在。');

const contentRules = createContentRules();
const ui2Rules = createUi2ContentRules();

const validId = value => typeof value === 'string' && RESOURCE_ID.test(value);
const isMobileActor = actor => actor !== null && typeof actor === 'object' && !Array.isArray(actor)
  && actor.kind === 'mobile' && typeof actor.tokenDigest === 'string' && ACTOR_DIGEST.test(actor.tokenDigest);

export function createMobileExtension(bus, { blobStore, runRequest, engagement, randomUUID = nativeRandomUUID, randomBytes = nativeRandomBytes, client } = {}) {
  if (!bus || BUS_METHODS.some(name => typeof bus[name] !== 'function')
    || !blobStore || blobStore.kind !== 'cloudbase-pg-private'
    || blobStore.bucket !== BUSINESS_MEDIA_BUCKET || blobStore.prefix !== BUSINESS_MEDIA_PREFIX
    || typeof blobStore.put !== 'function' || typeof blobStore.get !== 'function'
    || typeof runRequest !== 'function' || typeof randomUUID !== 'function' || typeof randomBytes !== 'function'
    || client !== undefined && (client === null || typeof client !== 'object' || typeof client.rpc !== 'function')) {
    throw unavailable();
  }

  function requireMobileActor() {
    const actor = bus.currentActor();
    if (!isMobileActor(actor)) throw mobileSessionRequired();
    return actor;
  }

  function requireServiceActor() {
    const actor = bus.currentActor();
    if (actor === null || typeof actor !== 'object' || Array.isArray(actor)
      || Object.keys(actor).join(',') !== 'kind' || actor.kind !== 'service') throw unavailable();
    return actor;
  }

  function runMobile(token, fn) {
    if (typeof token !== 'string' || !MOBILE_TOKEN_PATTERN.test(token)) {
      return Promise.reject(mobileSessionRequired());
    }
    const tokenDigest = mobileDigest(token);
    const actor = bus.currentActor();
    if (isMobileActor(actor)) {
      if (actor.tokenDigest !== tokenDigest) return Promise.reject(mobileSessionRequired());
      return Promise.resolve().then(() => {
        const active = requireMobileActor();
        if (active.tokenDigest !== tokenDigest) throw mobileSessionRequired();
        return fn();
      });
    }
    if (actor?.kind === 'public') {
      return runRequest({ kind: 'mobile', tokenDigest }, async () => {
        const active = requireMobileActor();
        if (active.tokenDigest !== tokenDigest) throw mobileSessionRequired();
        return fn();
      });
    }
    return Promise.reject(mobileSessionRequired());
  }

  function unwrap(operation, result) {
    if (!result || result.schemaVersion !== 1 || result.operation !== operation) throw unavailable();
    return result.value;
  }

  async function authInvoke(operation, input) {
    const read = AUTH_READ_OPERATIONS.has(operation);
    if (!read && !AUTH_WRITE_OPERATIONS.has(operation)) throw unavailable();
    const args = { operation, input };
    const result = await (read ? bus.read(AUTH_RPC, args) : bus.write(AUTH_RPC, args));
    return unwrap(operation, result);
  }

  async function readInvoke(operation, input) {
    return unwrap(operation, await bus.read(READ_RPC, { operation, input }));
  }

  async function commandInvoke(operation, input) {
    return unwrap(operation, await bus.write(COMMAND_RPC, { operation, input }));
  }

  async function aiInvoke(operation, input) {
    return unwrap(operation, await bus.write(AI_RPC, { operation, input }));
  }

  async function pipelineInvoke(operation, input) {
    return unwrap(operation, await bus.write(PIPELINE_RPC, { operation, input }));
  }

  const handle = value => ({ operationId: value.operationId, issuedAtMs: value.issuedAtMs, stageHash: value.stageHash });
  const runtime = (operation, args) => bus.callRuntime(MEDIA_RUNTIME_OPERATIONS[operation].name, args);
  const blobOptions = () => ({ signal: bus.currentSignal?.() });

  const methods = {
    async getMobileCredentialSummary(merchantId) {
      return await authInvoke('credentials.summary', { merchantId });
    },

    async setMobileCredentials(merchantId, input) {
      const { phone, password } = mobileLoginInput(input);
      const verifier = await deriveMobileKdf(() => hashPasswordVerifier(password, { minLength: 6 }));
      const epoch = randomUUID();
      if (typeof epoch !== 'string' || !UUID.test(epoch)) throw unavailable();
      return await authInvoke('credentials.set', { merchantId, phone, verifier, epoch });
    },

    async mobileLogin(input, previousToken = '') {
      const { phone, password } = mobileLoginInput(input);
      const prepared = await authInvoke('login.prepare', { phone });
      if (prepared === null) {
        await deriveMobileKdf(() => verifyPassword(password, dummyMobileVerifier));
        throw mobileLoginFailed();
      }
      const matches = await deriveMobileKdf(() => verifyPassword(password, prepared.verifier));
      if (matches !== true) throw mobileLoginFailed();
      const raw = randomBytes(32);
      if (!Buffer.isBuffer(raw) || raw.length !== 32) throw unavailable();
      const token = raw.toString('base64url');
      if (!MOBILE_TOKEN_PATTERN.test(token)) throw unavailable();
      const tokenDigest = mobileDigest(token);
      const previousTokenDigest = typeof previousToken === 'string' && MOBILE_TOKEN_PATTERN.test(previousToken)
        ? mobileDigest(previousToken) : null;
      const value = await authInvoke('login.commit', { phone, expectedEpoch: prepared.epoch,
        expectedVerifierDigest: mobileDigest(prepared.verifier), tokenDigest, previousTokenDigest });
      return { token, merchant: value.merchant, expiresAt: value.expiresAt };
    },

    mobileGetSession(token) {
      return runMobile(token, async () => {
        const value = await authInvoke('session.get', {});
        if (value === null) throw mobileSessionRequired();
        return value;
      });
    },

    async mobileLogout(token) {
      if (typeof token !== 'string' || !MOBILE_TOKEN_PATTERN.test(token)) return undefined;
      await runMobile(token, async () => { await authInvoke('session.logout', {}); });
      return undefined;
    },

    mobileListProducts(token, query = {}) {
      mobileShape(query, [], ['q', 'categoryId', 'archived', 'page', 'limit']);
      if (query.archived !== undefined && !['0', '1'].includes(query.archived)) throw invalidMobileInput();
      return runMobile(token, async () => {
        const page = contentRules.queryNumber(query.page, 1, 1000000, '页码');
        const limit = contentRules.queryNumber(query.limit, 20, 100, '每页数量');
        const keyword = contentRules.text(query.q, 100, '关键词');
        const categoryId = contentRules.id(query.categoryId, '分类', false);
        return await readInvoke('products.list', { q: keyword, categoryId, archived: query.archived === '1', page, limit });
      });
    },

    mobileGetProduct(token, productId) {
      return runMobile(token, async () => {
        if (!validId(productId)) throw productNotFound();
        return await readInvoke('products.get', { productId });
      });
    },

    mobileSaveProduct(token, productId, body) {
      mobileShape(body, ['name', 'description', 'categoryId', 'mediaIds'], ['featured', 'sku', 'tagIds']);
      if (body.featured !== undefined && typeof body.featured !== 'boolean') throw invalidMobileInput();
      return runMobile(token, async () => {
        const existing = Boolean(productId);
        if (existing && !validId(productId)) throw productNotFound();
        const { featured, ...fields } = body;
        const product = contentRules.product({ ...fields, sku: fields.sku ?? '', tagIds: fields.tagIds ?? [] });
        const id = existing ? productId : randomUUID();
        if (!validId(id)) throw unavailable();
        const productInput = { name: product.name, description: product.description,
          categoryId: product.categoryId, mediaIds: product.mediaIds,
          ...(fields.sku == null ? {} : { sku: product.sku }),
          ...(fields.tagIds == null ? {} : { tagIds: product.tagIds }) };
        return await commandInvoke('products.save', {
          productId: existing ? productId : null, id,
          product: productInput,
          ...(featured === undefined ? {} : { featured }),
        });
      });
    },

    mobileSetProductArchived(token, productId, archived) {
      return runMobile(token, async () => {
        if (typeof archived !== 'boolean') throw new MerchantStoreError('invalid_input', 400, '内容状态不正确。');
        if (!validId(productId)) throw productNotFound();
        return await commandInvoke('products.archive', { productId, archived });
      });
    },

    mobileDeleteProduct(token, productId) {
      return runMobile(token, async () => {
        if (!validId(productId)) throw productNotFound();
        return await commandInvoke('products.delete', { productId });
      });
    },

    mobileListCategories(token) {
      return runMobile(token, () => readInvoke('categories.list', {}));
    },

    mobileSaveCategory(token, categoryId, name) {
      return runMobile(token, async () => {
        const normalizedName = contentRules.termName('categories', name);
        const existing = Boolean(categoryId);
        if (existing && !validId(categoryId)) throw termNotFound();
        const id = existing ? categoryId : randomUUID();
        if (!validId(id)) throw unavailable();
        return await commandInvoke('categories.save', { categoryId: existing ? categoryId : null, id, name: normalizedName });
      });
    },

    mobileDeleteCategory(token, categoryId) {
      return runMobile(token, async () => {
        if (!validId(categoryId)) throw termNotFound();
        return await commandInvoke('categories.delete', { categoryId });
      });
    },

    mobileGetHome(token) {
      return runMobile(token, () => readInvoke('home.get', {}));
    },

    mobileSaveHomeModule(token, moduleId, body) {
      return runMobile(token, async () => {
        const input = ui2Rules.moduleSave(body);
        const module = ui2Rules.module(moduleId, input.module);
        return await commandInvoke('home.module.save', {
          moduleId, expectedDataVersion: input.expectedDataVersion, module,
        });
      });
    },

    mobileSaveHomeLayout(token, body) {
      return runMobile(token, async () => {
        const input = ui2Rules.layout(body);
        return await commandInvoke('home.layout.save', input);
      });
    },

    mobileGetContact(token) {
      return runMobile(token, () => readInvoke('contact.get', {}));
    },

    mobileSaveContact(token, body) {
      mobileShape(body, ['schemaVersion', 'name', 'phone', 'address', 'qrMediaId', 'wechatId']);
      if (body.schemaVersion !== 2) throw invalidMobileInput();
      return runMobile(token, async () => {
        const contact = contentRules.contact(body);
        return await commandInvoke('contact.save', {
          schemaVersion: 2, name: contact.name, phone: contact.phone, address: contact.address,
          qrMediaId: contact.qrMediaId, wechatId: contact.wechatId,
        });
      });
    },

    mobileUploadMedia(token, body) {
      if (!['image', 'video'].includes(body?.kind)) throw invalidMobileInput();
      if (body.kind === 'video' && body.sourceMediaId !== undefined) throw invalidMobileInput();
      return runMobile(token, async () => {
        const session = await authInvoke('session.get', {});
        if (session === null) throw mobileSessionRequired();
        validateUi2MediaUpload({ ...body, schemaVersion: 2 });
        const bytes = Buffer.isBuffer(body.bytes) ? Buffer.from(body.bytes) : Buffer.from(body.data, 'base64');
        const kind = body.kind;
        const maximum = kind === 'video' ? 18 * 1024 * 1024 : UI2_IMAGE_BYTES;
        if (!bytes.length || bytes.length > maximum) {
          throw new MerchantStoreError('media_too_large', 413, kind === 'video' ? '视频不能超过 18 MB。' : '图片不能超过 300 KiB。');
        }
        const contentType = detectMedia(bytes);
        if (!contentType || (kind === 'image' ? !contentType.startsWith('image/') : !['video/mp4', 'video/quicktime'].includes(contentType))) {
          throw new MerchantStoreError('unsupported_media', 415, '文件实际格式与声明不一致。');
        }
        const posterBytes = body.posterBytes instanceof Uint8Array
          ? Buffer.from(body.posterBytes)
          : body.posterData !== undefined ? Buffer.from(body.posterData, 'base64') : null;
        const posterType = posterBytes ? detectMedia(posterBytes) : null;
        if (posterBytes && !posterType?.startsWith('image/')) {
          throw new MerchantStoreError('unsupported_media', 415, '视频封面无效，请重新选择。');
        }
        const sourceMediaId = body.sourceMediaId === undefined ? null : contentRules.id(body.sourceMediaId, '原始图片');
        const merchantId = session.merchant.id;
        const actor = requireMobileActor();
        if (actor.tokenDigest !== mobileDigest(token)) throw mobileSessionRequired();
        const envelope = bus.newEnvelope();
        const mediaId = bus.id(envelope, 'merchant-media');
        const makeRef = (part, material, type) => ({
          bucket: BUSINESS_MEDIA_BUCKET,
          objectKey: `${BUSINESS_MEDIA_PREFIX}merchant/${merchantId}/${mediaId}/${part}`,
          contentType: type, bytes: material.length, sha256: bus.digest(material),
        });
        const objects = { main: makeRef('main', bytes, contentType), ...(posterBytes ? { poster: makeRef('poster', posterBytes, posterType) } : {}) };
        const args = {
          operationId: envelope.requestId, issuedAtMs: envelope.issuedAtMs, kind: 'owner',
          merchantId, mediaId, mediaKind: kind, contentType, bytes: bytes.length,
          sourceMediaId: kind === 'video' ? null : sourceMediaId, objects,
        };
        const fingerprint = mediaRuntimeDigest(args);
        if (bus.memo(envelope, 'mobile-media-runtime-input', () => fingerprint) !== fingerprint) throw conflict();
        let staged;
        try { staged = await runtime('stage', args); }
        catch { staged = await runtime('stage', args); }
        if (staged.state === 'committed') return staged.result;
        if (staged.state !== 'uploading' || staged.leaseUntilMs < bus.now()) throw unavailable();
        try {
          await blobStore.put(objects.main, bytes, blobOptions());
          if (objects.poster) await blobStore.put(objects.poster, posterBytes, blobOptions());
          // The production provider already verifies the full object SHA after PUT;
          // injected providers still keep the complete-read contract here.
          if (blobStore.putVerified !== true) for (const ref of Object.values(objects)) await bus.readBlob(ref);
        } catch (error) {
          try { await runtime('reconcile', handle(staged)); } catch {}
          throw error instanceof MerchantStoreError ? error : unavailable();
        }
        try { return await runtime('commit', handle(staged)); }
        catch (error) {
          try {
            const result = await runtime('reconcile', handle(staged));
            if (result.state === 'committed') return result.result;
          } catch {}
          throw error;
        }
      });
    },

    mobileGetMedia(token, mediaId) {
      return runMobile(token, async () => {
        if (!validId(mediaId)) throw mediaNotFound();
        const value = await readInvoke('media.ref', { mediaId });
        const ref = validateBusinessMediaRef(value.ref);
        const content = await bus.readBlob(ref);
        const session = await authInvoke('session.get', {});
        if (session === null) throw mobileSessionRequired();
        return { contentType: ref.contentType, bytes: ref.bytes, content: content.bytes };
      });
    },

    mobileGetMediaPoster(token, mediaId) {
      return runMobile(token, async () => {
        if (!validId(mediaId)) throw mediaNotFound();
        const value = await readInvoke('media.ref', { mediaId, poster: true });
        const ref = validateBusinessMediaRef(value.ref);
        const content = await bus.readBlob(ref);
        const session = await authInvoke('session.get', {});
        if (session === null) throw mobileSessionRequired();
        return { contentType: ref.contentType, bytes: ref.bytes, content: content.bytes };
      });
    },

    mobileGetMediaUsage(token) {
      return runMobile(token, () => readInvoke('media.usage', {}));
    },

    mobileGetVisitorCard(token) {
      return runMobile(token, () => commandInvoke('visitor.settings.get', {}));
    },

    mobileSaveVisitorCard(token, input) {
      const normalized = normalizeVisitorCardInput(input);
      return runMobile(token, () => commandInvoke('visitor.settings.save', normalized));
    },

    mobileSaveVisitorQuestionnaire(token, input) {
      const normalized = normalizeVisitorQuestionnaire(input);
      return runMobile(token, () => commandInvoke('visitor.questionnaire.save', normalized));
    },

    mobileListTags(token) {
      return runMobile(token, () => readInvoke('tags.list', {}));
    },

    mobileSaveTag(token, tagId, name) {
      return runMobile(token, () => {
        throw new MerchantStoreError('tag_write_disabled', 403, '展示标签已停用，不能再新建、修改或删除。');
      });
    },

    mobileGetNotificationSettings(token) {
      return runMobile(token, async () => {
        const notifications = notificationMethods();
        const session = await authInvoke('session.get', {});
        if (session === null) throw mobileSessionRequired();
        return await notifications.getNotificationSettings(session.merchant.id);
      });
    },

    mobileSaveNotificationSettings(token, input) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || input.mode !== 'wecom') {
        throw new MerchantStoreError('invalid_notification_settings', 400, '保存接收群后，请先测试再开启通知。');
      }
      return runMobile(token, async () => {
        const notifications = notificationMethods();
        const session = await authInvoke('session.get', {});
        if (session === null) throw mobileSessionRequired();
        return await notifications.saveNotificationSettings(session.merchant.id, input);
      });
    },

    mobileTestNotification(token, revision) {
      return runMobile(token, async () => {
        const notifications = notificationMethods();
        const session = await authInvoke('session.get', {});
        if (session === null) throw mobileSessionRequired();
        return await notifications.testNotification(session.merchant.id, revision);
      });
    },

    mobileGetAiQuota(token) {
      return runMobile(token, () => aiInvoke('quota.get', {}));
    },

    mobileReserveAiFlatJob(token) {
      return runMobile(token, () => aiInvoke('job.reserve', {}));
    },

    mobileAttachAiFlatJob(token, reservationId, jobId) {
      const safeReservation = typeof reservationId === 'string' ? reservationId : '';
      const safeJob = typeof jobId === 'string' ? jobId : '';
      return runMobile(token, () => aiInvoke('job.attach', { reservationId: safeReservation, jobId: safeJob }));
    },

    mobileReleaseAiFlatJob(token, reservationId) {
      const safeReservation = typeof reservationId === 'string' ? reservationId : '';
      return runMobile(token, () => aiInvoke('job.release', { reservationId: safeReservation }));
    },

    mobileGetAiFlatJob(token, jobId) {
      const safeJob = typeof jobId === 'string' ? jobId : '';
      return runMobile(token, () => aiInvoke('job.get', { jobId: safeJob }));
    },

    mobileRefundAiFlatJob(token, jobId) {
      const safeJob = typeof jobId === 'string' ? jobId : '';
      return runMobile(token, () => aiInvoke('job.refund', { jobId: safeJob }));
    },

    mobileCreateAiPipeline(token, input) {
      const safe = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : {};
      return runMobile(token, () => pipelineInvoke('pipeline.create', safe));
    },

    mobileListAiPipelines(token) {
      return runMobile(token, () => pipelineInvoke('pipeline.list', {}));
    },

    mobileGetAiPipeline(token, pipelineId) {
      const safe = typeof pipelineId === 'string' ? pipelineId : '';
      return runMobile(token, () => pipelineInvoke('pipeline.get', { pipelineId: safe }));
    },

    mobileRedrawAiPipeline(token, pipelineId, input) {
      const safe = input !== null && typeof input === 'object' && !Array.isArray(input)
        ? { ...input, pipelineId: typeof pipelineId === 'string' ? pipelineId : '' }
        : { pipelineId: typeof pipelineId === 'string' ? pipelineId : '', op: '' };
      return runMobile(token, () => pipelineInvoke('pipeline.redraw', safe));
    },

    mobileRetryAiPipeline(token, pipelineId) {
      const safe = typeof pipelineId === 'string' ? pipelineId : '';
      return runMobile(token, () => pipelineInvoke('pipeline.retry', { pipelineId: safe }));
    },

    aiPipelineCategories(merchantId) {
      requireServiceActor();
      return pipelineInvoke('internal.categories', { merchantId });
    },

    aiPipelineClaimNext(workerId, leaseMs) {
      requireServiceActor();
      return pipelineInvoke('internal.claim', {
        workerId: typeof workerId === 'string' ? workerId : null,
        leaseMs: typeof leaseMs === 'number' ? leaseMs : null,
      });
    },

    aiPipelineHeartbeat(pipelineId, workerId, leaseMs) {
      requireServiceActor();
      return pipelineInvoke('internal.heartbeat', {
        pipelineId: typeof pipelineId === 'string' ? pipelineId : null,
        workerId: typeof workerId === 'string' ? workerId : null,
        leaseMs: typeof leaseMs === 'number' ? leaseMs : null,
      });
    },

    aiPipelineUpdate(pipelineId, workerId, patch) {
      requireServiceActor();
      return pipelineInvoke('internal.update', {
        pipelineId: typeof pipelineId === 'string' ? pipelineId : null,
        workerId: typeof workerId === 'string' ? workerId : null,
        patch: patch !== null && typeof patch === 'object' && !Array.isArray(patch) ? patch : null,
      });
    },

    aiPipelineReleaseLease(pipelineId, workerId) {
      requireServiceActor();
      return pipelineInvoke('internal.release', {
        pipelineId: typeof pipelineId === 'string' ? pipelineId : null,
        workerId: typeof workerId === 'string' ? workerId : null,
      });
    },

    aiPipelineAttachJob(pipelineId, workerId, step, jobId) {
      requireServiceActor();
      return pipelineInvoke('internal.attachJob', {
        pipelineId: typeof pipelineId === 'string' ? pipelineId : null,
        workerId: typeof workerId === 'string' ? workerId : null,
        step: typeof step === 'string' ? step : null,
        jobId: typeof jobId === 'string' ? jobId : null,
      });
    },

    aiPipelineRefundReservation(pipelineId, workerId, step, reason) {
      requireServiceActor();
      return pipelineInvoke('internal.refundReservation', {
        pipelineId: typeof pipelineId === 'string' ? pipelineId : null,
        workerId: typeof workerId === 'string' ? workerId : null,
        step: typeof step === 'string' ? step : null,
        ...(typeof reason === 'string' ? { reason } : {}),
      });
    },

    aiPipelineCreateDraftProduct(pipelineId, workerId, options) {
      requireServiceActor();
      return pipelineInvoke('internal.createDraftProduct', {
        pipelineId: typeof pipelineId === 'string' ? pipelineId : null,
        workerId: typeof workerId === 'string' ? workerId : null,
        ...(options !== null && typeof options === 'object' && !Array.isArray(options) ? options : {}),
      });
    },

    aiPipelineUpdateDraftProduct(pipelineId, workerId, patch) {
      requireServiceActor();
      const safe = patch !== null && typeof patch === 'object' && !Array.isArray(patch) ? patch : { __invalid: true };
      return pipelineInvoke('internal.updateDraftProduct', {
        pipelineId: typeof pipelineId === 'string' ? pipelineId : null,
        workerId: typeof workerId === 'string' ? workerId : null,
        ...safe,
      });
    },

    async aiPipelineGetMedia(merchantId, mediaId) {
      requireServiceActor();
      if (!validId(merchantId) || !validId(mediaId)) throw mediaNotFound();
      const value = await pipelineInvoke('internal.mediaRef', { merchantId, mediaId });
      const ref = validateBusinessMediaRef(value.ref);
      const content = await bus.readBlob(ref);
      return { contentType: ref.contentType, bytes: ref.bytes, content: content.bytes };
    },

    async aiPipelineImportImage(merchantId, input = {}) {
      requireServiceActor();
      if (!validId(merchantId)
        || input === null || typeof input !== 'object' || Array.isArray(input)
        || !Buffer.isBuffer(input.bytes)) throw invalidMobileInput();
      const bytes = Buffer.from(input.bytes);
      const contentType = detectMedia(bytes);
      if (!contentType || !contentType.startsWith('image/')
        || (input.contentType !== undefined && input.contentType !== contentType)) {
        throw new MerchantStoreError('unsupported_media', 415, '文件实际格式与声明不一致。');
      }
      validateUi2MediaUpload({ schemaVersion: 2, kind: 'image', bytes, contentType });
      const envelope = bus.newEnvelope();
      const mediaId = bus.id(envelope, 'merchant-media');
      const makeRef = (part, material, type) => ({
        bucket: BUSINESS_MEDIA_BUCKET,
        objectKey: `${BUSINESS_MEDIA_PREFIX}merchant/${merchantId}/${mediaId}/${part}`,
        contentType: type, bytes: material.length, sha256: bus.digest(material),
      });
      const objects = { main: makeRef('main', bytes, contentType) };
      const args = {
        operationId: envelope.requestId, issuedAtMs: envelope.issuedAtMs, kind: 'owner',
        merchantId, mediaId, mediaKind: 'image', contentType, bytes: bytes.length, sourceMediaId: null, objects,
      };
      const fingerprint = mediaRuntimeDigest(args);
      if (bus.memo(envelope, 'mobile-media-runtime-input', () => fingerprint) !== fingerprint) throw conflict();
      let staged;
      try { staged = await runtime('stage', args); }
      catch { staged = await runtime('stage', args); }
      if (staged.state === 'committed') return staged.result;
      if (staged.state !== 'uploading' || staged.leaseUntilMs < bus.now()) throw unavailable();
      try {
        await blobStore.put(objects.main, bytes, blobOptions());
        if (blobStore.putVerified !== true) await bus.readBlob(objects.main);
      } catch (error) {
        try { await runtime('reconcile', handle(staged)); } catch {}
        throw error instanceof MerchantStoreError ? error : unavailable();
      }
      try { return await runtime('commit', handle(staged)); }
      catch (error) {
        try {
          const result = await runtime('reconcile', handle(staged));
          if (result.state === 'committed') return result.result;
        } catch {}
        throw error;
      }
    },
  };

  function notificationMethods() {
    const methods = engagement?.methods;
    if (!methods || typeof methods.getNotificationSettings !== 'function'
      || typeof methods.saveNotificationSettings !== 'function' || typeof methods.testNotification !== 'function') {
      throw unavailable();
    }
    return methods;
  }

  return Object.freeze({ methods: Object.freeze(methods) });
}
