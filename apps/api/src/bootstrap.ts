import { NestFactory } from '@nestjs/core';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PostgresPool } from '../../../tools/postgres-readiness.mjs';
import { AppModule } from './app.module';

/** The API owns the supplied pool and closes it during shutdown. */
export async function startApi({ port = 3001, pool }: { port?: number; pool?: PostgresPool } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid API port');
  const { healthHandler } = await import('../../../tools/health.mjs');
  const { postgresReadiness } = await import('../../../tools/postgres-readiness.mjs');
  const health = healthHandler(pool ? postgresReadiness(pool) : undefined);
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
