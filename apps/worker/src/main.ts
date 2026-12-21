import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

/**
 * Isolated background worker entrypoint.
 * Default mode performs a one-shot NestJS context startup check.
 * When invoked with --poll and WORKER_PG_PORT, processes queued quarantine uploads
 * via packages/uploads/postgres-worker.mjs using the restricted mf_processor role.
 */
async function bootstrap() {
  const context = await NestFactory.createApplicationContext(AppModule, { logger: false });
  const pollMode = process.argv.includes('--poll') || process.env.MANFUND_WORKER_MODE === 'poll';
  if (!pollMode) {
    await context.close();
    console.log('Worker startup check passed');
    return;
  }
  const pgPort = Number(process.env.WORKER_PG_PORT ?? '0');
  if (!Number.isInteger(pgPort) || pgPort < 1 || pgPort > 65535 || pgPort === 5432) {
    await context.close();
    throw new Error('Invalid WORKER_PG_PORT for local synthetic worker');
  }
  const { Pool } = await import('pg');
  const { processNextUpload } = await import('../../../packages/uploads/postgres-worker.mjs');
  const smtpPort = process.env.WORKER_SMTP_PORT ? Number(process.env.WORKER_SMTP_PORT) : 0;
  const emailOutbox = smtpPort > 0
    ? await import('../../../packages/hiring/email-outbox-worker.mjs')
    : null;
  const transport = emailOutbox ? emailOutbox.createLoopbackSmtpTransport({ host: '127.0.0.1', port: smtpPort }) : null;
  const workerPool = new Pool({
    host: '127.0.0.1',
    port: pgPort,
    database: 'manfund_synthetic',
    user: 'mf_processor',
    ssl: false,
    max: 2,
    connectionTimeoutMillis: 1000,
  });
  workerPool.on('error', () => { /* Idle disconnects are retried on the next poll tick. */ });
  let scanning = false;
  let pendingScan = Promise.resolve();
  const timer = setInterval(() => {
    if (scanning) return;
    scanning = true;
    pendingScan = processNextUpload(workerPool)
      .then(() => (emailOutbox && transport ? emailOutbox.processNextEmailOutbox(workerPool, transport) : undefined))
      .then(() => undefined, () => undefined)
      .finally(() => { scanning = false; });
  }, 5000);
  const shutdown = async () => {
    clearInterval(timer);
    await pendingScan;
    transport?.close();
    await workerPool.end();
    await context.close();
  };
  process.once('SIGINT', () => { void shutdown(); });
  process.once('SIGTERM', () => { void shutdown(); });
  console.log('Worker polling quarantine queue');
}
void bootstrap();
