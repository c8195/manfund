import { NestFactory } from '@nestjs/core';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PgQueryablePool } from '../../../packages/platform/db-pools.mjs';
import type { PostgresPool } from '../../../tools/postgres-readiness.mjs';
import { AppModule } from './app.module';

type ManagedPool = PostgresPool & {
  end?: () => Promise<void>;
  on?: (event: string, listener: () => void) => unknown;
  removeListener?: (event: string, listener: () => void) => unknown;
};

export interface AuthPoolProxyOptions {
  primaryPool: PostgresPool;
  readPool?: (PostgresPool | PgQueryablePool) | null;
  breaker?: {
    state?: string;
    execute<T>(fn: () => Promise<T>): Promise<T>;
  } | null;
  onFallback?: ((ctx: { err: unknown; method?: string; path?: string }) => void) | null;
}

/** The API owns the health pool. The fixture owns the separate auth pool across restarts. */
export async function createApiPool(overrides: Record<string, unknown> = {}) {
  const pgSpec = 'pg';
  const { Pool } = (await import(pgSpec)) as {
    Pool: new (config: Record<string, unknown>) => PostgresPool & { end(): Promise<void> };
  };
  const { resolvePgConnectionConfig } = await import('../../../packages/platform/db-pools.mjs');
  return new Pool(resolvePgConnectionConfig({ role: 'api', kind: 'primary', env: process.env, overrides }));
}

export async function createApiReadPool(overrides: Record<string, unknown> = {}) {
  const { resolvePgConnectionConfig } = await import('../../../packages/platform/db-pools.mjs');
  const readConfig = resolvePgConnectionConfig({ role: 'api', kind: 'read', env: process.env, overrides });
  if (!readConfig) {
    return null;
  }
  const pgSpec = 'pg';
  const { Pool } = (await import(pgSpec)) as {
    Pool: new (config: Record<string, unknown>) => PostgresPool & { end(): Promise<void> };
  };
  return new Pool(readConfig);
}

/**
 * Wraps `primaryPool` and an optional `readPool` in a `pg.Pool`-compatible proxy.
 * Uses `AsyncLocalStorage` (`getCurrentHttpRequest()`) + `createDbPoolRouter` so safe
 * non-Vault GET queries route to `readPool`, while `connect()`, mutations, denied
 * prefixes, and any `25006 read_only_sql_transaction` / transient replica error
 * transparently fall back to `primaryPool`.
 */
export async function createAuthPoolProxy({
  primaryPool,
  readPool = null,
  breaker = null,
  onFallback = null,
}: AuthPoolProxyOptions): Promise<PostgresPool> {
  if (!readPool || readPool === primaryPool) {
    return primaryPool;
  }
  const { createDbPoolRouter } = await import('../../../packages/platform/db-pools.mjs');
  const { getCurrentHttpRequest } = await import('../../../packages/platform/http-middleware.mjs');
  const router = createDbPoolRouter({
    primaryPool: primaryPool as unknown as PgQueryablePool,
    readPool: (readPool ?? null) as unknown as PgQueryablePool | null,
    breaker: breaker as never,
    onFallback,
  });

  const primaryAny = primaryPool as unknown as Record<string, unknown> & {
    connect?: (...args: unknown[]) => Promise<unknown>;
    end?: () => Promise<void>;
    on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
    once?: (event: string, listener: (...args: unknown[]) => void) => unknown;
    off?: (event: string, listener: (...args: unknown[]) => void) => unknown;
    removeListener?: (event: string, listener: (...args: unknown[]) => void) => unknown;
    addListener?: (event: string, listener: (...args: unknown[]) => void) => unknown;
    emit?: (event: string, ...args: unknown[]) => boolean;
  };

  const proxy: Record<string, unknown> = {
    router,
    query(
      sqlOrConfig: unknown,
      paramsOrCallback?: unknown[] | ((err: unknown, result?: unknown) => void),
      maybeCallback?: (err: unknown, result?: unknown) => void,
    ) {
      const callback = typeof paramsOrCallback === 'function' ? paramsOrCallback : maybeCallback;
      const hasExplicitParams = Array.isArray(paramsOrCallback);
      const isQueryConfig = typeof sqlOrConfig === 'object' && sqlOrConfig !== null && 'text' in sqlOrConfig;
      const sqlArg = isQueryConfig && !hasExplicitParams
        ? String((sqlOrConfig as { text: unknown }).text)
        : (sqlOrConfig as string);
      const valuesArg = isQueryConfig && !hasExplicitParams
        ? ((sqlOrConfig as { values?: unknown[] }).values ?? [])
        : (hasExplicitParams ? paramsOrCallback : []);

      const req = getCurrentHttpRequest();
      const reqPath = typeof req?.url === 'string' && req.url.trim() ? req.url : '/';
      const reqMethod = req?.method || 'GET';

      const promise = router.queryRead(sqlArg, valuesArg, { method: reqMethod, path: reqPath });
      if (typeof callback === 'function') {
        promise.then(
          res => callback(null, res),
          err => callback(err),
        );
        return undefined;
      }
      return promise;
    },
    connect(...args: unknown[]) {
      if (typeof primaryAny.connect !== 'function') {
        return Promise.reject(new Error('PRIMARY_POOL_CONNECT_UNAVAILABLE'));
      }
      return primaryAny.connect(...args);
    },
    end() {
      return router.close();
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      return primaryAny.on?.(event, listener) ?? proxy;
    },
    once(event: string, listener: (...args: unknown[]) => void) {
      return primaryAny.once?.(event, listener) ?? proxy;
    },
    off(event: string, listener: (...args: unknown[]) => void) {
      return primaryAny.off?.(event, listener) ?? primaryAny.removeListener?.(event, listener) ?? proxy;
    },
    removeListener(event: string, listener: (...args: unknown[]) => void) {
      return primaryAny.removeListener?.(event, listener) ?? proxy;
    },
    addListener(event: string, listener: (...args: unknown[]) => void) {
      return primaryAny.addListener?.(event, listener) ?? primaryAny.on?.(event, listener) ?? proxy;
    },
    emit(event: string, ...args: unknown[]) {
      return primaryAny.emit?.(event, ...args) ?? false;
    },
  };

  for (const prop of ['totalCount', 'idleCount', 'waitingCount'] as const) {
    Object.defineProperty(proxy, prop, {
      enumerable: true,
      get() {
        return primaryAny[prop];
      },
    });
  }

  return proxy as unknown as PostgresPool;
}

export async function startApi({
  port,
  pool,
  authPool,
  readPool,
}: {
  port?: number;
  pool?: PostgresPool;
  authPool?: PostgresPool;
  readPool?: PostgresPool;
} = {}) {
  const { resolveApiListenPort, resolveServiceUrl } = await import('../../../packages/platform/service-discovery.mjs');
  const resolvedPort = resolveApiListenPort(process.env, port);
  const listenPort = resolvedPort.port;
  if (resolvedPort.conflict) {
    console.warn(`[api] API_PORT (${process.env.API_PORT}) conflicts with PORT (${process.env.PORT}); using ${resolvedPort.source}=${listenPort}`);
  }
  if (!Number.isInteger(listenPort) || listenPort < 0 || listenPort > 65535) {
    throw new Error('Invalid API port');
  }
  const listenHost = process.env.API_HOST?.trim() || '127.0.0.1';
  // Validate the server bind address separately from any client API_INTERNAL_URL so
  // container listen host 0.0.0.0 and local ephemeral port 0 work without masking
  // a bad client URL with allowLoopback/allowBindHost.
  resolveServiceUrl('api', {
    env: {
      MANFUND_MODE: process.env.MANFUND_MODE,
      MANFUND_ENV: process.env.MANFUND_ENV,
      API_HOST: listenHost,
      API_PORT: String(listenPort || 3001),
    },
    defaultHost: listenHost,
    defaultPort: listenPort || 3001,
    allowLoopback: true,
    allowBindHost: true,
  });

  const { healthHandler } = await import('../../../tools/health.mjs');
  const { createSchemaCompatibleReadiness, isSandboxEnabled, validateRuntimeConfig } = await import('../../../packages/platform/runtime-config.mjs');
  const runtimeCfg = validateRuntimeConfig(process.env);
  if (!runtimeCfg.ok) {
    throw new Error(`INVALID_RUNTIME_CONFIG:${runtimeCfg.errors.join(',')}`);
  }
  if (runtimeCfg.warnings.length > 0) {
    console.warn(`[api] runtime dependency warnings: ${runtimeCfg.warnings.join(', ')}`);
  }
  const { CircuitBreaker } = await import('../../../packages/platform/circuit-breaker.mjs');
  const {
    authorizeMetricsRequest,
    createRequestLogger,
    resolveTraceId,
    runWithHttpContext,
    sendProblem,
  } = await import('../../../packages/platform/http-middleware.mjs');
  const { createTraceContext, normalizeMetricRoute, sharedHttpMetrics, sharedTracer } = await import('../../../packages/platform/telemetry.mjs');
  const { sharedErrorTracker } = await import('../../../packages/platform/error-tracking.mjs');
  const { createObjectStorageAdapter } = await import('../../../packages/uploads/object-storage.mjs');
  const { createAuthHttpHandler } = await import('../../../packages/identity/auth-http.mjs');
  const { createProfileHttpHandler } = await import('../../../packages/profile/profile-http.mjs');
  const { createOpportunitiesHttpHandler } = await import('../../../packages/opportunities/opportunities-http.mjs');
  const { createHiringHttpHandler } = await import('../../../packages/hiring/hiring-http.mjs');
  const { createEngagementsHttpHandler } = await import('../../../packages/engagements/engagements-http.mjs');
  const { createGovernanceHttpHandler } = await import('../../../packages/governance/governance-http.mjs');
  const { createPilotHttpHandler } = await import('../../../packages/pilot/pilot-http.mjs');
  const { createCreditsHttpHandler } = await import('../../../packages/credits/credits-http.mjs');
  const { createMarketplaceHttpHandler } = await import('../../../packages/marketplace/marketplace-http.mjs');
  const { createProdopsHttpHandler } = await import('../../../packages/prodops/prodops-http.mjs');
  const { createCommunityHttpHandler } = await import('../../../packages/community/community-http.mjs');
  const { createChannelsHttpHandler, M3_CHANNEL_ROUTES } = await import('../../../packages/community/channels-http.mjs');
  const { createFeedHttpHandler, M4_FEED_ROUTES } = await import('../../../packages/community/feed-http.mjs');
  const { createArticlesHttpHandler } = await import('../../../packages/community/articles-http.mjs');
  const { createDiscoveryHttpHandler } = await import('../../../packages/community/discovery-http.mjs');
  const { createSpacesBotsHttpHandler, M9_SPACES_BOTS_ROUTES } = await import('../../../packages/community/spaces-bots-http.mjs');
  const { createMediaHttpHandler } = await import('../../../packages/uploads/media-http.mjs');
  const { createEventsHttpHandler } = await import('../../../packages/events/events-http.mjs');
  const { createSupersetHttpHandler } = await import('../../../packages/superset/superset-http.mjs');
  const { createModerationHttpHandler } = await import('../../../packages/moderation/moderation-http.mjs');
  const sandboxEnabled = isSandboxEnabled(process.env);
  const sandboxMod = sandboxEnabled
    ? await import('../../../packages/sandbox/sandbox-http.mjs')
    : null;
  let ownedAuthPool: ManagedPool | null = null;
  const hasPrimaryPgEnv = Boolean(
    process.env.API_PG_PORT ||
    process.env.DATABASE_URL ||
    process.env.API_PG_HOST ||
    process.env.PGHOST ||
    process.env.PGPORT,
  );
  if (!authPool && hasPrimaryPgEnv) {
    ownedAuthPool = (await createApiPool()) as unknown as ManagedPool;
  }
  const primaryAuthPool = authPool ?? ownedAuthPool ?? null;
  let ownedReadPool: ManagedPool | null = null;
  if (!readPool && primaryAuthPool) {
    ownedReadPool = (await createApiReadPool()) as unknown as ManagedPool | null;
  }
  const resolvedReadPool = readPool ?? ownedReadPool ?? null;
  const readReplicaBreaker = primaryAuthPool && resolvedReadPool
    ? new CircuitBreaker({
        name: 'api-read-replica',
        timeoutMs: 3_000,
        resetTimeoutMs: 15_000,
        failureThreshold: 3,
        volumeThreshold: 5,
        errorThresholdPercentage: 50,
      })
    : null;
  const effectiveAuthPool = primaryAuthPool && resolvedReadPool
    ? await createAuthPoolProxy({
        primaryPool: primaryAuthPool,
        readPool: resolvedReadPool,
        breaker: readReplicaBreaker,
      })
    : primaryAuthPool;
  const objectStorage = createObjectStorageAdapter({ env: process.env });
  // P0-02: Bind standalone readiness to pool ?? primaryAuthPool and enforce schema compatibility.
  const readinessPool = pool ?? primaryAuthPool;
  const health = healthHandler(readinessPool ? createSchemaCompatibleReadiness(readinessPool) : undefined);
  const authHandler = createAuthHttpHandler({ authPool: effectiveAuthPool });
  const profileHandler = createProfileHttpHandler({ authPool: effectiveAuthPool });
  const opportunitiesHandler = createOpportunitiesHttpHandler({ authPool: effectiveAuthPool });
  const hiringHandler = createHiringHttpHandler({ authPool: effectiveAuthPool, objectStorage });
  const engagementsHandler = createEngagementsHttpHandler({ authPool: effectiveAuthPool });
  const governanceHandler = createGovernanceHttpHandler({ authPool: effectiveAuthPool });
  const pilotHandler = createPilotHttpHandler({ authPool: effectiveAuthPool });
  const creditsHandler = createCreditsHttpHandler({ authPool: effectiveAuthPool });
  const marketplaceHandler = createMarketplaceHttpHandler({ authPool: effectiveAuthPool });
  const prodopsHandler = createProdopsHttpHandler({ authPool: effectiveAuthPool });
  const communityHandler = createCommunityHttpHandler({ authPool: effectiveAuthPool });
  const channelsHandler = createChannelsHttpHandler({ authPool: effectiveAuthPool });
  const feedHandler = createFeedHttpHandler({ authPool: effectiveAuthPool });
  const articlesHandler = createArticlesHttpHandler({ authPool: effectiveAuthPool });
  const discoveryHandler = createDiscoveryHttpHandler({ authPool: effectiveAuthPool });
  const spacesBotsHandler = createSpacesBotsHttpHandler({ authPool: effectiveAuthPool });
  const mediaHandler = createMediaHttpHandler({ authPool: effectiveAuthPool, objectStorage });
  const eventsHandler = createEventsHttpHandler({ authPool: effectiveAuthPool });
  const supersetHandler = createSupersetHttpHandler({ authPool: effectiveAuthPool });
  const moderationHandler = createModerationHttpHandler({ authPool: effectiveAuthPool });
  const sandboxHandler = sandboxMod ? sandboxMod.createSandboxHttpHandler({ authPool: effectiveAuthPool }) : null;
  let closed = false;
  const idleError = () => { /* Readiness handles the next connection attempt. */ };
  pool?.on?.('error', idleError);
  ownedAuthPool?.on?.('error', idleError);
  ownedReadPool?.on?.('error', idleError);
  const app = await NestFactory.create({
    module: AppModule,
    providers: [{
      provide: 'DATABASE_SHUTDOWN',
      useValue: {
        async onApplicationShutdown() {
          if (!closed) {
            closed = true;
            await pool?.end();
            await ownedReadPool?.end?.();
            await ownedAuthPool?.end?.();
            pool?.removeListener?.('error', idleError);
            ownedReadPool?.removeListener?.('error', idleError);
            ownedAuthPool?.removeListener?.('error', idleError);
          }
        },
      },
    }],
  }, { logger: false });
  app.enableShutdownHooks();
  app.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const startedAtMs = performance.now();
    const traceCtx = createTraceContext(req.headers);
    const traceId = resolveTraceId(req);
    const reqLogger = createRequestLogger({ service: 'manfund-api', traceId });
    const reqSpan = sharedTracer.startSpan('api.http.request', {
      traceContext: traceCtx,
      kind: 2,
      attributes: {
        'http.method': req.method || 'GET',
        'http.route': normalizeMetricRoute(req.url || '/'),
        'correlation.id': traceId,
      },
    });
    res.setHeader('x-correlation-id', traceId);
    res.setHeader('traceparent', traceCtx.traceparent);
    let spanEnded = false;
    const endReqSpan = (code: number, message = '') => {
      if (spanEnded) return;
      spanEnded = true;
      reqSpan.end({ code, message });
    };
    res.once('finish', () => {
      sharedHttpMetrics.observe({
        method: req.method || 'GET',
        route: req.url || '/',
        status: res.statusCode,
        durationMs: performance.now() - startedAtMs,
      });
      endReqSpan(
        res.statusCode >= 500 ? 2 : 1,
        res.statusCode >= 500 ? `HTTP_${res.statusCode}` : '',
      );
    });
    res.once('close', () => {
      if (!res.writableEnded) {
        endReqSpan(2, 'CLIENT_ABORTED');
      }
    });
    const runSafe = (fn: () => Promise<void>) => {
      void runWithHttpContext(req, () => fn()).catch((err: unknown) => {
        reqLogger.log('error', 'http.unhandled', { error: err instanceof Error ? err.message : 'UNKNOWN' });
        void sharedErrorTracker.captureException(err, {
          service: 'manfund-api',
          traceId,
          route: req.url || '/',
          level: 'error',
        });
        if (res.headersSent) {
          res.end();
          return;
        }
        sendProblem(res, { status: 500, code: 'INTERNAL_ERROR', title: 'Internal server error', traceId });
      });
    };
    if (req.url === '/metrics' || req.url?.startsWith('/metrics?')) {
      runSafe(async () => {
        const metricsAuth = authorizeMetricsRequest(req, process.env);
        if (!metricsAuth.allowed) {
          sendProblem(res, {
            status: metricsAuth.status,
            code: metricsAuth.code,
            title: metricsAuth.status === 401 ? 'Metrics authentication required' : 'Forbidden',
            traceId,
          });
          return;
        }
        await moderationHandler(req, res);
      });
      return;
    }
    if (req.url?.startsWith('/api/v1/health/')) return runWithHttpContext(req, () => health(req, res));
    if (req.url?.startsWith('/api/v1/auth/') || req.url === '/api/v1/docs') {
      runSafe(() => authHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/profile/')) {
      runSafe(() => profileHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/opportunities/')) {
      runSafe(() => opportunitiesHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/hiring/')) {
      runSafe(() => hiringHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/engagements/')) {
      runSafe(() => engagementsHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/governance/')) {
      runSafe(() => governanceHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/pilot/')) {
      runSafe(() => pilotHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/credits/')) {
      runSafe(() => creditsHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/marketplace/')) {
      runSafe(() => marketplaceHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/prodops/')) {
      runSafe(() => prodopsHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/community/')) {
      runSafe(async () => {
        let pathname: string;
        try {
          pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
        } catch {
          sendProblem(res, { status: 400, code: 'INVALID_URL', title: 'Malformed request URL', traceId });
          return;
        }
        const subPath = pathname.slice('/api/v1/community/'.length);
        if (M9_SPACES_BOTS_ROUTES.has(subPath)) {
          await spacesBotsHandler(req, res);
          return;
        }
        if (M4_FEED_ROUTES.has(subPath)) {
          await feedHandler(req, res);
          return;
        }
        if (M3_CHANNEL_ROUTES.has(subPath)) {
          await channelsHandler(req, res);
          return;
        }
        await communityHandler(req, res);
      });
      return;
    }
    if (req.url?.startsWith('/api/v1/articles/')) {
      runSafe(() => articlesHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/discovery/')) {
      runSafe(() => discoveryHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/media/')) {
      runSafe(() => mediaHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/events/')) {
      runSafe(() => eventsHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/superset/')) {
      runSafe(() => supersetHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/moderation/')) {
      runSafe(() => moderationHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/sandbox/')) {
      if (!sandboxHandler) {
        sendProblem(res, { status: 404, code: 'ROUTE_NOT_FOUND', title: 'Not found', traceId });
        return;
      }
      runSafe(() => sandboxHandler(req, res));
      return;
    }
    next();
  });
  try {
    await app.listen(listenPort, listenHost);
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
