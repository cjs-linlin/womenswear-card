import { MEDIA_REQUEST_BYTES } from './local-merchant-content.mjs';
import { readMultipartMedia } from './local-media-upload.mjs';
import { sendHttpMedia } from './http-media.mjs';

const COMPANY_RESOURCES = {
  profile: ['getProfile', 'saveProfile'],
  contact: ['getContact', 'saveContact'],
  questionnaire: ['getQuestionnaire', 'saveQuestionnaire'],
};

export async function dispatchLocalContent(request, response, url, { store, getMerchant, readJson, sendJson, mediaControls }) {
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
    await getMerchant(merchantId);
    const body = await readJson(request, limit);
    await getMerchant(merchantId);
    return body;
  }

  if(resource === 'company/home' && method === 'GET') {await getMerchant(merchantId);return respond(200,await store.getHome(merchantId));}
  if(resource === 'company/ui-config' && method === 'GET') { await getMerchant(merchantId); return respond(200,await store.getUiConfigV2(merchantId)); }
  if(resource === 'company/contact/mode' && method === 'PUT') return respond(200,await store.saveContactMode(merchantId,await authorizedBody(2048)));
  if(resource === 'company/home/layout' && method === 'PUT')return respond(200,await store.saveHomeLayout(merchantId,await authorizedBody()));
  const homeModule = /^company\/home\/(hero|business|categories|featured|factory|cooperation)$/.exec(resource);
  if(homeModule && method === 'PUT')return respond(200,await store.saveHomeModule(merchantId,homeModule[1],await authorizedBody()));
  if(resource === 'company/contact' && method === 'GET' && searchParams.get('schemaVersion') === '2') {await getMerchant(merchantId);return respond(200,await store.getContactV2(merchantId));}
  const companyRoute = /^company\/(profile|contact|questionnaire)$/.exec(resource);
  if (companyRoute) {
    const [read, save] = COMPANY_RESOURCES[companyRoute[1]];
    if (method === 'GET') {
      await getMerchant(merchantId);
      return respond(200, await store[read](merchantId));
    }
    if (method === 'PUT') return respond(200, await store[save](merchantId, await authorizedBody(2 * 1024 * 1024)));
  }

  if(resource === 'media/usage' && method === 'GET') {await getMerchant(merchantId);return respond(200,await store.getMediaUsage(merchantId));}
  if (resource === 'media/upload' && method === 'POST') {
    await getMerchant(merchantId);
    const body = await readMultipartMedia(request);
    await getMerchant(merchantId);
    return respond(201, await store.uploadMedia(merchantId, { ...body, schemaVersion: 2 }));
  }
  if (resource === 'media' && method === 'POST') {
    return respond(201, await store.uploadMedia(merchantId, { ...await authorizedBody(MEDIA_REQUEST_BYTES), schemaVersion: 2 }));
  }
  const mediaRoute = /^media\/([\w-]+)(\/poster)?$/.exec(resource);
  if (mediaRoute && (method === 'GET' || method === 'HEAD')) {
    await getMerchant(merchantId);
    return sendHttpMedia(request, response, { store, mediaControls, method: mediaRoute[2] ? 'getMediaPoster' : 'getMedia', args: [merchantId, mediaRoute[1]] });
  }

  const termRoute = /^catalog\/(categories|tags)(?:\/([\w-]+))?$/.exec(resource);
  if (termRoute) {
    const [, type, termId] = termRoute;
    if (!termId && method === 'GET') {
      await getMerchant(merchantId);
      return respond(200, await store.listTerms(merchantId, type));
    }
    if (!termId && method === 'POST') {
      const { name } = await authorizedBody();
      return respond(201, await store.saveTerm(merchantId, type, null, name));
    }
    if (termId && method === 'PUT') {
      const { name } = await authorizedBody();
      return respond(200, await store.saveTerm(merchantId, type, termId, name));
    }
    if (termId && method === 'DELETE') {
      await getMerchant(merchantId);
      return respond(200, await store.deleteTerm(merchantId, type, termId));
    }
  }

  if (resource === 'catalog/products' && method === 'GET') {
    await getMerchant(merchantId);
    return respond(200, await store.listProducts(merchantId, Object.fromEntries(searchParams)));
  }
  if (resource === 'catalog/products' && method === 'POST') {
    return respond(201, await store.saveProduct(merchantId, null, await authorizedBody()));
  }
  const productRoute = /^catalog\/products\/([\w-]+)$/.exec(resource);
  if (productRoute && method === 'GET') {
    await getMerchant(merchantId);
    return respond(200, await store.getProduct(merchantId, productRoute[1]));
  }
  if(productRoute && method === 'DELETE') {await getMerchant(merchantId);return respond(200,await store.deleteProduct(merchantId,productRoute[1]));}
  if (productRoute && method === 'PUT') {
    return respond(200, await store.saveProduct(merchantId, productRoute[1], await authorizedBody()));
  }
  const statusRoute = /^catalog\/products\/([\w-]+)\/status$/.exec(resource);
  if (statusRoute && method === 'PATCH') {
    const { archived } = await authorizedBody();
    return respond(200, await store.setProductArchived(merchantId, statusRoute[1], archived));
  }
  return false;
}
