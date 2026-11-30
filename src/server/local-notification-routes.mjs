export async function dispatchLocalNotifications(request, response, url, { store, getMerchant, readJson, sendJson }) {
  const route = /^\/api\/merchants\/([\w-]+)\/company\/notifications(\/test)?$/.exec(url.pathname);
  if (!route) return false;
  const [, merchantId, test] = route;
  if (test && request.method === 'POST') {
    await getMerchant(merchantId);
    let revision;
    if (Number(request.headers['content-length']) > 0 || request.headers['transfer-encoding']) {
      ({ revision } = await readJson(request));
      await getMerchant(merchantId);
    } else {
      request.resume();
    }
    sendJson(response, 200, await store.testNotification(merchantId, revision));
    return true;
  }
  if (!test && request.method === 'GET') {
    await getMerchant(merchantId);
    sendJson(response, 200, await store.getNotificationSettings(merchantId));
    return true;
  }
  if (!test && request.method === 'PUT') {
    await getMerchant(merchantId);
    const input = await readJson(request);
    await getMerchant(merchantId);
    sendJson(response, 200, await store.saveNotificationSettings(merchantId, input));
    return true;
  }
  return false;
}
