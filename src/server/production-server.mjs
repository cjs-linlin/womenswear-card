import { createServer } from 'node:http';
import { createMerchantHttpHandler, requestPath } from './local-server.mjs';
import { createWechatCodeExchange } from './wechat-login.mjs';
import { parseProductionConfig, ProductionConfigurationError } from './production-config.mjs';
import { markStartupFailure, describeStartupFailure } from './startup-diagnostics.mjs';
import { isStudioPath, STUDIO_UPSTREAM_TIMEOUT_MS } from './studio-proxy.mjs';
import { isMobileAiPath } from './mobile-ai-routes.mjs';
import { createMobileAiPipelineWorker } from './mobile-ai-pipeline-worker.mjs';

const NOTIFICATION_RECHECK_MS = 3000;
const HTTP_REQUEST_TIMEOUT_MS = 55_000;
const LIVE_PATHS = new Set(['/healthz', '/livez']);
const READY_PATHS = new Set(['/readyz']);

export class ProductionShutdownError extends Error {
  constructor() {
    super('生产服务未能在关闭期限内完成清理。');
    this.name = 'ProductionShutdownError';
    this.code = 'production_shutdown_timeout';
  }
}

function json(response, status, body, method) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(method === 'HEAD' ? undefined : JSON.stringify(body));
}

function hostGuard(publicHost) {
  return request => {
    const count = request.rawHeaders?.filter((_, i) => i % 2 === 0 && request.rawHeaders[i].toLowerCase() === 'host').length;
    // Forwarded headers are never used to select a host, origin or identity.
    if (request.headers.host !== publicHost || count !== undefined && count !== 1) {
      const error = new Error('请求地址无效。');
      error.code = 'production_host_required';
      error.status = 400;
      throw error;
    }
  };
}

function checkServices(services) {
  if (!services || typeof services !== 'object' || !services.store || !services.adminAuth
    || ['runRequest', 'runWorker', 'httpActor', 'close'].some(name => typeof services[name] !== 'function')
    || services.adminAuth.enabled !== true) throw new ProductionConfigurationError();
}

export async function startProductionMerchantServer({
  environment = process.env, now = Date.now, storageServices, storageServicesFactory,
  wechatFetch, port, requestTimeoutMs = HTTP_REQUEST_TIMEOUT_MS,
} = {}) {
  let configuration, wechat;
  try {
    configuration = parseProductionConfig(environment, { now });
    if (port !== undefined && (!Number.isInteger(port) || port < 0 || port > 65535)) throw new ProductionConfigurationError();
    if (!Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs < 1 || requestTimeoutMs > HTTP_REQUEST_TIMEOUT_MS) throw new ProductionConfigurationError();
    if (storageServices !== undefined && storageServicesFactory !== undefined) throw new ProductionConfigurationError();
  } catch (error) { throw markStartupFailure(error, 'configuration'); }
  try {
    wechat = {
      appId: configuration.wechatConfiguration.appId,
      exchange: createWechatCodeExchange({ ...configuration.wechatConfiguration, fetchImpl: wechatFetch ?? globalThis.fetch }),
    };
  } catch (error) { throw markStartupFailure(error, 'wechat-client'); }
  let startupStage = 'storage-factory';
  let services, server, notificationWork, notificationTimer, pipelineWorker, closePromise, servicesClosePromise;
  let stopping = false;
  const requests = new Set(), sockets = new Set(), requestAborts = new Set();
  const closeServices = () => servicesClosePromise ??= Promise.resolve().then(() => services?.close());
  const validateHost = hostGuard(configuration.publicHost);
  const isReady = () => !stopping && services?.ready === true;
  function wakeNotifications() {
    if (!isReady() || !configuration.workerEnabled || !configuration.notificationSendingEnabled || notificationWork) return;
    notificationWork = Promise.resolve().then(() => {
      if (stopping) return;
      return services.runWorker(() => services.store.drainNotifications());
    }).catch(() => {
      console.warn('通知队列暂时无法处理，将重新检查。');
    }).finally(() => { notificationWork = undefined; });
  }
  function close() {
    return closePromise ??= (async () => {
      stopping = true;
      clearInterval(notificationTimer);
      services?.stopNotificationClaims?.();
      const pipelineClosed = pipelineWorker ? pipelineWorker.close() : Promise.resolve();
      let timer;
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
          for (const abort of requestAborts) abort.abort();
          for (const socket of sockets) socket.destroy();
          server?.closeAllConnections();
          // Seal the runtime even if an accepted operation is still unresolved.
          // Its own close tracking lets accepted nested work finish safely.
          closeServices().catch(() => {});
          reject(new ProductionShutdownError());
        }, configuration.shutdownTimeoutMs);
      });
      const drain = (async () => {
        if (server?.listening) {
          const stopped = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
          server.closeIdleConnections();
          await stopped;
        }
        while (requests.size) await Promise.allSettled([...requests]);
        await notificationWork;
        await pipelineClosed;
        await closeServices();
      })();
      try { await Promise.race([drain, deadline]); }
      finally { clearTimeout(timer); }
    })();
  }
  try {
    const factory = storageServicesFactory ?? (storageServices === undefined
      ? (await import('./storage/create-store.mjs')).createStorageServices : undefined);
    if (storageServices === undefined && typeof factory !== 'function') throw new ProductionConfigurationError();
    services = storageServices ?? await factory({
      backend: 'cloudbase-pg', environment, adminConfiguration: configuration.adminConfiguration,
      options: { now, authMode: 'wechat', wecomEncryptionKey: configuration.wecomEncryptionKey,
        notificationSendingEnabled: configuration.notificationSendingEnabled, workerEnabled: configuration.workerEnabled },
    });
    startupStage = 'runtime-contract';
    checkServices(services);
    startupStage = 'http-handler';
    pipelineWorker = createMobileAiPipelineWorker({
      store: services.store, storageContext: services, now, studioConfiguration: configuration.studioConfiguration,
      globalConcurrency: configuration.pipelineWorkerConcurrency,
    });
    const application = createMerchantHttpHandler({
      store: services.store, adminAuth: services.adminAuth, now, wakeNotifications, wechat,
      storageContext: services, validateHost,
      mediaControls: services.mediaControls, publicationControls: services.publicationControls,
      mobileEnabled: configuration.mobileEnabled, publicOrigin: configuration.publicOrigin,
      trustProxy: configuration.trustProxy,
      studioConfiguration: configuration.studioConfiguration,
      wakePipeline: () => pipelineWorker?.wake(),
    });
    server = createServer((request, response) => {
      try {
        validateHost(request);
        const pathname = requestPath(request.url);
        if (LIVE_PATHS.has(pathname) || READY_PATHS.has(pathname)) {
          if (!['GET', 'HEAD'].includes(request.method)) {
            request.resume();
            return json(response, 405, { status: 'method_not_allowed' }, request.method);
          }
          const ready = LIVE_PATHS.has(pathname) || isReady();
          return json(response, ready ? 200 : 503, { status: ready ? 'ok' : 'not_ready' }, request.method);
        }
        if (stopping || !isReady()) {
          request.resume();
          response.setHeader('Connection', 'close');
          return json(response, 503, { error: { code: stopping ? 'service_draining' : 'service_not_ready',
            message: '服务暂不可用，请稍后重试。' } }, request.method);
        }
        response.setHeader('X-Card-Publication-Protocol', 'v2');
        const abort = new AbortController();
        requestAborts.add(abort);
        let responseDone = false, workDone = false;
        const deadlineMs = isStudioPath(pathname) || isMobileAiPath(pathname)
          ? Math.max(requestTimeoutMs, STUDIO_UPSTREAM_TIMEOUT_MS) : requestTimeoutMs;
        const deadline = setTimeout(() => {
          abort.abort();
          request.destroy();
          response.destroy();
        }, deadlineMs);
        deadline.unref();
        const disconnect = () => { if (!response.writableFinished) abort.abort(); };
        const finishResponse = () => {
          responseDone = true;
          disconnect();
          clearTimeout(deadline);
          request.off('aborted', disconnect);
          response.off('finish', finishResponse);
          response.off('close', finishResponse);
          if (workDone) requestAborts.delete(abort);
        };
        request.once('aborted', disconnect);
        response.once('finish', finishResponse);
        response.once('close', finishResponse);
        const pending = application(request, response, { signal: abort.signal });
        requests.add(pending);
        const settled = () => {
          workDone = true;
          requests.delete(pending);
          if (responseDone) requestAborts.delete(abort);
        };
        pending.then(settled, settled);
      } catch (error) {
        request.resume();
        if (response.destroyed || response.writableEnded) return;
        const safe = ['invalid_path', 'production_host_required'].includes(error?.code);
        json(response, safe ? 400 : 500, { error: {
          code: safe ? error.code : 'internal_error', message: safe ? error.message : '服务暂不可用，请稍后重试。',
        } }, request.method);
      }
    });
    server.on('connection', socket => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
    // Studio image generation can run 60-120 seconds and uploads can be large;
    // normal routes still enforce the shorter per-request deadline above.
    server.requestTimeout = Math.max(HTTP_REQUEST_TIMEOUT_MS, STUDIO_UPSTREAM_TIMEOUT_MS);
    server.headersTimeout = 15_000;
    server.keepAliveTimeout = 5000;
    startupStage = 'listen';
    await new Promise((resolve, reject) => {
      const fail = error => { server.off('listening', listen); reject(error); };
      const listen = () => { server.off('error', fail); resolve(); };
      server.once('error', fail);
      server.once('listening', listen);
      server.listen(port ?? configuration.port, configuration.host);
    });
    startupStage = 'notification-worker';
    if (configuration.workerEnabled && configuration.notificationSendingEnabled) {
      notificationTimer = setInterval(wakeNotifications, NOTIFICATION_RECHECK_MS);
      notificationTimer.unref();
      wakeNotifications();
    }
    if (configuration.workerEnabled && configuration.mobileEnabled) pipelineWorker?.start();
    return Object.freeze({
      url: configuration.publicOrigin, port: server.address().port, host: configuration.host,
      isReady, close,
    });
  } catch (error) {
    markStartupFailure(error, startupStage);
    if (services) {
      try { await close(); } catch { /* Preserve startup failure without printing provider details. */ }
    }
    throw error;
  }
}

export async function runProductionCli({ startServer = startProductionMerchantServer, processImpl = process, logger = console } = {}) {
  try {
    const service = await startServer();
    let shutdown;
    const onSignal = () => {
      shutdown ??= service.close().then(() => { processImpl.exitCode = 0; }, () => {
        logger.error('生产服务关闭失败，未完成的操作需按恢复协议核查。');
        processImpl.exit(1);
      });
    };
    processImpl.once('SIGTERM', onSignal);
    processImpl.once('SIGINT', onSignal);
    logger.log('生产服务已启动。');
    return service;
  } catch (error) {
    logger.error('生产服务启动失败，请检查部署配置与存储状态。');
    // Console has warn; existing embedders that expose only log/error retain
    // their original single-line failure contract. No provider text is logged.
    logger.warn?.(`生产启动诊断 v2 ${JSON.stringify(describeStartupFailure(error))}`);
    processImpl.exitCode = 1;
  }
}

// Importing the library installs no process listeners and opens no resources.
if (import.meta.main) await runProductionCli();
