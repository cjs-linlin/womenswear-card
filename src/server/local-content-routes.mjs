import { MEDIA_REQUEST_BYTES } from './local-merchant-content.mjs';
import { readMultipartMedia } from './local-media-upload.mjs';

const COMPANY_RESOURCES = {
  profile: ['getProfile', 'saveProfile'],
  contact: ['getContact', 'saveContact'],
  questionnaire: ['getQuestionnaire', 'saveQuestionnaire'],
};

export async function dispatchLocalContent(request, response, url, { store, getMerchant, readJson, sendJson }) {
  const { method } = request;
  const { pathname, searchParams } = url;
  const route = /^\/api\/merchants\/([\w-]+)\/(.+)$/.exec(pathname);
  if (!route) return false;
  const [, merchantId, resource] = route;

  function respond(status, body) {
    sendJson(response, status, body);
    return true;
  }

  async function authorizedBody(limit) {
    getMerchant(merchantId);
    const body = await readJson(request, limit);
    getMerchant(merchantId);
    return body;
  }

  const companyRoute = /^company\/(profile|contact|questionnaire)$/.exec(resource);
  if (companyRoute) {
    const [read, save] = COMPANY_RESOURCES[companyRoute[1]];
    if (method === 'GET') {
      getMerchant(merchantId);
      return respond(200, store[read](merchantId));
    }
    if (method === 'PUT') return respond(200, store[save](merchantId, await authorizedBody(2 * 1024 * 1024)));
  }

  if (resource === 'media/upload' && method === 'POST') {
    getMerchant(merchantId);
    const body = await readMultipartMedia(request);
    getMerchant(merchantId);
    return respond(201, store.uploadMedia(merchantId, body));
  }
  if (resource === 'media' && method === 'POST') {
    return respond(201, store.uploadMedia(merchantId, await authorizedBody(MEDIA_REQUEST_BYTES)));
  }
  const mediaRoute = /^media\/([\w-]+)(\/poster)?$/.exec(resource);
  if (mediaRoute && method === 'GET') {
    getMerchant(merchantId);
    const media = mediaRoute[2] ? store.getMediaPoster(merchantId, mediaRoute[1]) : store.getMedia(merchantId, mediaRoute[1]);
    response.writeHead(200, {
      'Content-Type': media.contentType,
      'Content-Length': media.bytes,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(media.content);
    return true;
  }

  const termRoute = /^catalog\/(categories|tags)(?:\/([\w-]+))?$/.exec(resource);
  if (termRoute) {
    const [, type, termId] = termRoute;
    if (!termId && method === 'GET') {
      getMerchant(merchantId);
      return respond(200, store.listTerms(merchantId, type));
    }
    if (!termId && method === 'POST') {
      const { name } = await authorizedBody();
      return respond(201, store.saveTerm(merchantId, type, null, name));
    }
    if (termId && method === 'PUT') {
      const { name } = await authorizedBody();
      return respond(200, store.saveTerm(merchantId, type, termId, name));
    }
    if (termId && method === 'DELETE') {
      getMerchant(merchantId);
      return respond(200, store.deleteTerm(merchantId, type, termId));
    }
  }

  if (resource === 'catalog/products' && method === 'GET') {
    getMerchant(merchantId);
    return respond(200, store.listProducts(merchantId, Object.fromEntries(searchParams)));
  }
  if (resource === 'catalog/products' && method === 'POST') {
    return respond(201, store.saveProduct(merchantId, null, await authorizedBody()));
  }
  const productRoute = /^catalog\/products\/([\w-]+)$/.exec(resource);
  if (productRoute && method === 'GET') {
    getMerchant(merchantId);
    return respond(200, store.getProduct(merchantId, productRoute[1]));
  }
  if (productRoute && method === 'PUT') {
    return respond(200, store.saveProduct(merchantId, productRoute[1], await authorizedBody()));
  }
  const statusRoute = /^catalog\/products\/([\w-]+)\/status$/.exec(resource);
  if (statusRoute && method === 'PATCH') {
    const { archived } = await authorizedBody();
    return respond(200, store.setProductArchived(merchantId, statusRoute[1], archived));
  }
  return false;
}
