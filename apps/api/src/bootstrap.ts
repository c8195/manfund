import { NestFactory } from '@nestjs/core';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PostgresPool } from '../../../tools/postgres-readiness.mjs';
import { AppModule } from './app.module';

/** The API owns the health pool. The fixture owns the separate auth pool across restarts. */
export async function startApi({ port = 3001, pool, authPool }: { port?: number; pool?: PostgresPool; authPool?: PostgresPool } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid API port');
  const { healthHandler } = await import('../../../tools/health.mjs');
  const { postgresReadiness } = await import('../../../tools/postgres-readiness.mjs');
  const { createAuthHttpHandler } = await import('../../../packages/identity/auth-http.mjs');
  const { createProfileHttpHandler } = await import('../../../packages/profile/profile-http.mjs');
  const { createOpportunitiesHttpHandler } = await import('../../../packages/opportunities/opportunities-http.mjs');
  const health = healthHandler(pool ? postgresReadiness(pool) : undefined);
  const authHandler = createAuthHttpHandler({ authPool: authPool ?? null });
  const profileHandler = createProfileHttpHandler({ authPool: authPool ?? null });
  const opportunitiesHandler = createOpportunitiesHttpHandler({ authPool: authPool ?? null });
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
    if (req.url?.startsWith('/api/v1/health/')) return health(req, res);
    if (req.url?.startsWith('/api/v1/auth/') || req.url === '/api/v1/docs') {
      void authHandler(req, res);
      return;
    }
    if (req.url?.startsWith('/api/v1/profile/')) {
      void profileHandler(req, res);
      return;
    }
    if (req.url?.startsWith('/api/v1/opportunities/')) {
      void opportunitiesHandler(req, res);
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
