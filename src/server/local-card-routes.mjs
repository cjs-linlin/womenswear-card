import { sendHttpMedia } from './http-media.mjs';
import { MerchantStoreError } from './storage/errors.mjs';
import { publicProjection } from './storage/domain/cards.mjs';

const MAX_CARD_JSON_BYTES = 4 * 1024 * 1024;

export async function dispatchLocalCards(request, response, url, { store, getMerchant, readJson, sendJson, mediaControls, publicationControls }) {
  const { method } = request;
  const { pathname, searchParams } = url;

  function respond(status, body) {
    sendJson(response, status, body);
    return true;
  }

  const published = /^\/api\/cards\/([\w-]{43})(?:\/(media|products|modules)\/([\w-]+)(?:\/([\w-]+))?)?$/.exec(pathname);
  if (published && (method === 'GET' || method === 'HEAD' && published[2] === 'media')) {
    const [, card, resource, id, itemId] = published;
    const version = searchParams.get('v');
    if (!resource) return respond(200, await store.readPublishedCard(card, version));
    if (resource === 'products' && !itemId) return respond(200, await store.findPublishedProduct(card, id, version));
    if (resource === 'modules' && itemId && ['services', 'series', 'cases', 'qualifications','business','categories','featured','cooperation'].includes(id)) {
      return respond(200, await store.findPublishedSectionItem(card, id, itemId, version));
    }
    if (resource === 'media' && (!itemId || itemId === 'poster')) {
      return sendHttpMedia(request, response, { store, mediaControls, method: 'readPublishedMedia', args: [card, id, version, itemId === 'poster'] });
    }
    return false;
  }

  const merchantRoute = /^\/api\/merchants\/([\w-]+)\/cards\/(.+)$/.exec(pathname);
  if (!merchantRoute) return false;
  const [, merchantId, resource] = merchantRoute;

  async function authorizedBody() {
    await getMerchant(merchantId);
    const body = await readJson(request, MAX_CARD_JSON_BYTES);
    await getMerchant(merchantId);
    return body;
  }

  if (resource === 'preview' && method === 'POST') {
    const snapshot = await store.previewCard(merchantId, await authorizedBody());
    // Internal publication snapshots stay locked. The authorized owner preview
    // uses the same public contact policy as a published card.
    if (!['off', 'direct', 'optional'].includes(snapshot.uiConfig?.contact?.questionnaireMode)) return respond(200, snapshot);
    const source = await store.getContactV2(merchantId);
    const contact = Object.fromEntries(['name','phone','address','qrMediaId','wechatId'].map(key => [key, source[key] || '']));
    return respond(200, publicProjection(snapshot, contact));
  }
  if (resource === 'options/categories' && method === 'GET') {
    await getMerchant(merchantId);
    return respond(200, await store.listPickerCategories(merchantId));
  }
  if (resource === 'options/products' && (method === 'GET' || method === 'POST')) {
    const query = Object.fromEntries(searchParams);
    if (method === 'POST') return respond(200, await store.listPickerProducts(merchantId, query, await authorizedBody()));
    await getMerchant(merchantId);
    return respond(200, await store.listPickerProducts(merchantId, query));
  }
  if (resource === 'options/product-ids' && method === 'GET') {
    await getMerchant(merchantId);
    return respond(200, await store.listPickerProductIds(merchantId, Object.fromEntries(searchParams)));
  }

  if (resource === 'templates' && method === 'GET') {
    await getMerchant(merchantId);
    return respond(200, await store.listTemplates(merchantId));
  }
  if (resource === 'templates' && method === 'POST') {
    return respond(201, await store.saveTemplate(merchantId, null, await authorizedBody()));
  }

  const operationRoute = /^templates\/([\w-]+)\/operations(?:\/([0-9a-f-]{36}))?$/.exec(resource);
  if (operationRoute) {
    const [, templateId, operationId] = operationRoute;
    if (!operationId && method === 'POST') {
      const body = await authorizedBody();
      if (!body || Object.keys(body).join(',') !== 'operation' || !['publish', 'sync'].includes(body.operation)) {
        throw new MerchantStoreError('business_rpc_invalid', 400, '业务存储请求格式不正确。');
      }
      return respond(200, publicationControls ? await publicationControls.prepare(merchantId, templateId, body.operation) : { mode: 'direct' });
    }
    if (operationId && (method === 'GET' || method === 'DELETE')) {
      await getMerchant(merchantId);
      const operation = searchParams.get('action') ?? searchParams.get('operation'), issuedAt = searchParams.get('issuedAtMs'), intentHash = searchParams.get('intentHash');
      if (!['publish', 'sync'].includes(operation) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(operationId)
        || !/^[0-9]+$/.test(issuedAt ?? '') || !Number.isSafeInteger(Number(issuedAt)) || Number(issuedAt) > 8_640_000_000_000_000 || !/^[0-9a-f]{64}$/.test(intentHash ?? '')
        || [...searchParams.keys()].some(key => !['action', 'operation', 'issuedAtMs', 'intentHash'].includes(key)) || [...searchParams.keys()].length !== 3
        || searchParams.has('action') && searchParams.has('operation')) {
        throw new MerchantStoreError('business_rpc_invalid', 400, '业务存储请求格式不正确。');
      }
      const handle = { operationId, issuedAtMs: Number(issuedAt), intentHash };
      if (!publicationControls) return respond(200, { mode: 'direct' });
      return respond(200, await publicationControls[method === 'GET' ? 'recover' : 'abort'](merchantId, templateId, operation, handle));
    }
    return false;
  }

  const template = /^templates\/([\w-]+)(?:\/(publish|sync|refresh))?$/.exec(resource);
  if (!template) return false;
  const [, id, action] = template;
  if (!action && method === 'DELETE') {
    await getMerchant(merchantId); request.resume(); return respond(200,await store.deleteTemplate(merchantId,id));
  }
  if (!action && method === 'GET') {
    await getMerchant(merchantId);
    return respond(200, await store.getTemplate(merchantId, id));
  }
  if (!action && method === 'PUT') {
    return respond(200, await store.saveTemplate(merchantId, id, await authorizedBody()));
  }
  if (action && method === 'POST') {
    await getMerchant(merchantId);
    request.resume();
    if (action === 'refresh') return respond(200, await store.refreshTemplate(merchantId, id));
    const work = () => action === 'publish' ? store.publishCard(merchantId, id) : store.syncCards(merchantId, id);
    if (!publicationControls) return respond(200, await work());
    const operationId = request.headers['idempotency-key'], issuedAt = request.headers['x-card-operation-issued-at'], intentHash = request.headers['x-card-operation-hash'];
    if (typeof operationId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(operationId)
      || typeof issuedAt !== 'string' || !/^[0-9]+$/.test(issuedAt) || !Number.isSafeInteger(Number(issuedAt)) || Number(issuedAt) > 8_640_000_000_000_000
      || typeof intentHash !== 'string' || !/^[0-9a-f]{64}$/.test(intentHash)) {
      return respond(428, { error: { code: 'publication_prepare_required', message: '请先准备当前发布操作。' } });
    }
    return respond(200, await publicationControls.runWithPublicationOperation({ operationId, issuedAtMs: Number(issuedAt), intentHash }, work));
  }
  return false;
}
