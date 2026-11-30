const MAX_CARD_JSON_BYTES = 4 * 1024 * 1024;

export async function dispatchLocalCards(request, response, url, { store, getMerchant, readJson, sendJson }) {
  const { method } = request;
  const { pathname, searchParams } = url;

  function respond(status, body) {
    sendJson(response, status, body);
    return true;
  }

  const published = /^\/api\/cards\/([\w-]{43})(?:\/(media|products|modules)\/([\w-]+)(?:\/([\w-]+))?)?$/.exec(pathname);
  if (published && method === 'GET') {
    const [, card, resource, id, itemId] = published;
    const version = searchParams.get('v');
    if (!resource) return respond(200, await store.readPublishedCard(card, version));
    if (resource === 'products' && !itemId) return respond(200, await store.findPublishedProduct(card, id, version));
    if (resource === 'modules' && itemId && ['services', 'series', 'cases', 'qualifications'].includes(id)) {
      return respond(200, await store.findPublishedSectionItem(card, id, itemId, version));
    }
    if (resource === 'media' && (!itemId || itemId === 'poster')) {
      const media = await store.readPublishedMedia(card, id, version, itemId === 'poster');
      response.writeHead(200, {
        'Content-Type': media.contentType,
        'Content-Length': media.bytes,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(media.content);
      return true;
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
    return respond(200, await store.previewCard(merchantId, await authorizedBody()));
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

  const template = /^templates\/([\w-]+)(?:\/(publish|sync|refresh))?$/.exec(resource);
  if (!template) return false;
  const [, id, action] = template;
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
    if (action === 'publish') return respond(200, await store.publishCard(merchantId, id));
    if (action === 'refresh') return respond(200, await store.refreshTemplate(merchantId, id));
    return respond(200, await store.syncCards(merchantId, id));
  }
  return false;
}
