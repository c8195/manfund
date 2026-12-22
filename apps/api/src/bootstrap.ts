import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PostgresPool } from '../../../tools/postgres-readiness.mjs';
import { AppModule } from './app.module';

function resolveCorrelationId(req: IncomingMessage): string {
  const inbound = req.headers['x-correlation-id'];
  if (typeof inbound === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(inbound.trim())) {
    return inbound.trim();
  }
  return randomUUID();
}

function writeProblem(res: ServerResponse, status: number, code: string, correlationId: string) {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(status, {
    'content-type': 'application/problem+json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-correlation-id': correlationId,
  });
  res.end(JSON.stringify({
    type: 'about:blank',
    title: 'Request failed',
    status,
    code,
    correlationId,
  }));
}

/** The API owns the health pool. The fixture owns the separate auth pool across restarts. */
export async function startApi({ port = 3001, pool, authPool }: { port?: number; pool?: PostgresPool; authPool?: PostgresPool } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid API port');
  const { healthHandler } = await import('../../../tools/health.mjs');
  const { postgresReadiness } = await import('../../../tools/postgres-readiness.mjs');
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
  const { createEventsHttpHandler } = await import('../../../packages/events/events-http.mjs');
  const health = healthHandler(pool ? postgresReadiness(pool) : undefined);
  const authHandler = createAuthHttpHandler({ authPool: authPool ?? null });
  const profileHandler = createProfileHttpHandler({ authPool: authPool ?? null });
  const opportunitiesHandler = createOpportunitiesHttpHandler({ authPool: authPool ?? null });
  const hiringHandler = createHiringHttpHandler({ authPool: authPool ?? null });
  const engagementsHandler = createEngagementsHttpHandler({ authPool: authPool ?? null });
  const governanceHandler = createGovernanceHttpHandler({ authPool: authPool ?? null });
  const pilotHandler = createPilotHttpHandler({ authPool: authPool ?? null });
  const creditsHandler = createCreditsHttpHandler({ authPool: authPool ?? null });
  const marketplaceHandler = createMarketplaceHttpHandler({ authPool: authPool ?? null });
  const prodopsHandler = createProdopsHttpHandler({ authPool: authPool ?? null });
  const communityHandler = createCommunityHttpHandler({ authPool: authPool ?? null });
  const eventsHandler = createEventsHttpHandler({ authPool: authPool ?? null });
  let closed = false;
  const idleError = () => { /* Readiness handles the next connection attempt. */ };
  pool?.on?.('error', idleError);
  const app = await NestFactory.create({
    module: AppModule,
    providers: [{
      provide: 'DATABASE_SHUTDOWN',
      useValue: {
        async onApplicationShutdown() {
          if (!closed) {
            closed = true;
            await pool?.end();
            pool?.removeListener?.('error', idleError);
          }
        },
      },
    }],
  }, { logger: false });
  app.enableShutdownHooks();
  app.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const correlationId = resolveCorrelationId(req);
    res.setHeader('x-correlation-id', correlationId);
    const runSafe = (fn: () => Promise<void>) => {
      void fn().catch(() => writeProblem(res, 500, 'INTERNAL_ERROR', correlationId));
    };
    if (req.url?.startsWith('/api/v1/health/')) return health(req, res);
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
      runSafe(() => communityHandler(req, res));
      return;
    }
    if (req.url?.startsWith('/api/v1/events/')) {
      runSafe(() => eventsHandler(req, res));
      return;
    }
    next();
  });
  try {
    await app.listen(port, '127.0.0.1');
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
