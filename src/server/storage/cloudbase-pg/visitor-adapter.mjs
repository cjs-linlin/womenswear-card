import { createBackendUnavailableError } from './error-protocol.mjs';
import { MerchantStoreError } from '../errors.mjs';
import { BUSINESS_MEDIA_BUCKET, BUSINESS_MEDIA_PREFIX, validateBusinessMediaRef } from './blob-store.mjs';
import {
  VISITOR_READ_RPC, VISITOR_COMMAND_RPC, VISITOR_ADMIN_GET_RPC, VISITOR_ADMIN_SAVE_RPC,
} from './visitor-registry.mjs';
import {
  VISITOR_RESOURCE_ID_PATTERN, isValidVisitorSlug, isValidVisitorToken, visitorDigest,
  visitorCardNotFound, visitorMediaNotFound, invalidVisitorInput, visitorQuestionnaireInvalid,
  normalizeVisitorProductQuery, normalizeVisitorAnswers, normalizeVisitorShowcaseColumns,
  normalizeVisitorFavoriteProductIds,
} from '../domain/visitor-h5.mjs';

const BUS_METHODS = ['read', 'write', 'newEnvelope', 'id', 'digest', 'readBlob'];
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const unavailable = () => createBackendUnavailableError('protocol');

export function createVisitorExtension(bus, { blobStore } = {}) {
  if (!bus || BUS_METHODS.some(name => typeof bus[name] !== 'function')
    || !blobStore || blobStore.kind !== 'cloudbase-pg-private'
    || blobStore.bucket !== BUSINESS_MEDIA_BUCKET || blobStore.prefix !== BUSINESS_MEDIA_PREFIX
    || typeof blobStore.get !== 'function') {
    throw unavailable();
  }

  function unwrap(operation, result) {
    if (!result || result.schemaVersion !== 1 || result.operation !== operation) throw unavailable();
    return result.value;
  }

  async function readVisit(operation, input) {
    return unwrap(operation, await bus.read(VISITOR_READ_RPC, { operation, input }));
  }

  function requireSlug(slug) {
    if (!isValidVisitorSlug(slug)) throw visitorCardNotFound();
  }

  function requireMerchant(merchantId) {
    if (typeof merchantId !== 'string' || !VISITOR_RESOURCE_ID_PATTERN.test(merchantId)) {
      throw new MerchantStoreError('merchant_not_found', 404, '账号不存在。');
    }
    return merchantId;
  }

  function digestOf(token) {
    return isValidVisitorToken(token) ? visitorDigest(token) : null;
  }

  async function visitorMedia(slug, mediaId, unlockToken, poster) {
    requireSlug(slug);
    if (typeof mediaId !== 'string' || !VISITOR_RESOURCE_ID_PATTERN.test(mediaId)) throw visitorMediaNotFound();
    const value = await readVisit('media.ref', {
      slug, mediaId, unlockDigest: digestOf(unlockToken), ...(poster ? { poster: true } : {}),
    });
    const ref = validateBusinessMediaRef(value.ref);
    const blob = await bus.readBlob(ref);
    return { contentType: ref.contentType, bytes: blob.bytes.length, content: blob.bytes };
  }

  const methods = {
    getVisitorOverview(slug) {
      requireSlug(slug);
      return readVisit('overview', { slug });
    },

    listVisitorProducts(slug, query = {}) {
      const normalized = normalizeVisitorProductQuery(query);
      requireSlug(slug);
      return readVisit('products', {
        slug, tagId: normalized.tagId, page: normalized.page, limit: normalized.limit,
      });
    },

    getVisitorContact(slug, unlockToken) {
      requireSlug(slug);
      return readVisit('contact', { slug, unlockDigest: digestOf(unlockToken) });
    },

    async submitVisitorQuestionnaire(slug, input) {
      if (!plain(input) || Object.keys(input).some(key => key !== 'answers' && key !== 'favoriteProductIds')) throw invalidVisitorInput();
      const favoriteProductIds = normalizeVisitorFavoriteProductIds(input.favoriteProductIds);
      requireSlug(slug);
      const contact = await readVisit('contact', { slug, unlockDigest: null });
      if (contact.locked === false) {
        return { unlocked: true, token: null, expiresAt: null, contact: contact.contact };
      }
      if (!contact.questionnaire || contact.questionnaire.enabled !== true) throw visitorQuestionnaireInvalid();
      const answers = normalizeVisitorAnswers(contact.questionnaire, input.answers);
      const envelope = bus.newEnvelope();
      const token = envelope.token;
      const unlockDigest = bus.digest(token);
      const leadId = bus.id(envelope, 'visitor-lead');
      const value = unwrap('lead.submit', await bus.write(VISITOR_COMMAND_RPC, {
        operation: 'lead.submit',
        input: { slug, leadId, unlockDigest, answers, favoriteProductIds },
      }, { envelope }));
      return { unlocked: true, token, expiresAt: value.expiresAt, contact: value.contact };
    },

    async getVisitorMedia(slug, mediaId, unlockToken) {
      return visitorMedia(slug, mediaId, unlockToken, false);
    },

    async getVisitorMediaPoster(slug, mediaId, unlockToken) {
      return visitorMedia(slug, mediaId, unlockToken, true);
    },

    async getVisitorShowcase(merchantId) {
      const id = requireMerchant(merchantId);
      return unwrap('showcase.get', await bus.read(VISITOR_ADMIN_GET_RPC, { merchantId: id }));
    },

    async saveVisitorShowcase(merchantId, input) {
      const id = requireMerchant(merchantId);
      const normalized = normalizeVisitorShowcaseColumns(input);
      const envelope = bus.newEnvelope();
      return unwrap('showcase.save', await bus.write(VISITOR_ADMIN_SAVE_RPC, {
        merchantId: id, columns: normalized.columns,
      }, { envelope }));
    },
  };

  return Object.freeze({ methods: Object.freeze(methods) });
}
