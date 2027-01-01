import { NestFactory } from '@nestjs/core';
import os from 'node:os';
import { AppModule } from './app.module';

interface WorkerPoolClient {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
  release(destroy?: boolean): void;
}

interface LanePgPool {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
  connect(): Promise<WorkerPoolClient>;
  on(event: 'error', listener: (err: Error) => void): unknown;
  end(): Promise<void>;
}

/**
 * Isolated background worker entrypoint.
 * Default mode performs a one-shot NestJS context startup check.
 * When invoked with --poll or MANFUND_WORKER_MODE=poll, initializes per-lane pg.Pools,
 * WeightedLaneScheduler across all 13 legacy poll handlers + mf_platform.worker_job,
 * unified DLQ escalation, heartbeats, and optional loopback health/readiness probe.
 */
async function bootstrap() {
  const context = await NestFactory.createApplicationContext(AppModule, { logger: false });
  const pollMode = process.argv.includes('--poll') || process.env.MANFUND_WORKER_MODE === 'poll';
  if (!pollMode) {
    await context.close();
    console.log('Worker startup check passed');
    return;
  }

  const {
    WeightedLaneScheduler,
    createLogger,
    defineJobSpecificHandler,
    defineWakeupHandler,
    resolveLaneConfigs,
  } = await import('../../../packages/platform/worker-lane-scheduler.mjs');
  const { getWorkerQueueMetrics } = await import('../../../packages/platform/worker-pg-queue.mjs');
  const { createWorkerHealthServer } = await import('../../../packages/platform/worker-health-server.mjs');
  const { resolvePgConnectionConfig } = await import('../../../packages/platform/db-pools.mjs');
  const { resolveServiceHostPort } = await import('../../../packages/platform/service-discovery.mjs');
  const { CircuitBreaker } = await import('../../../packages/platform/circuit-breaker.mjs');

  const logger = createLogger({
    service: 'worker',
    sink: (line: string) => {
      process.stderr.write(`${line}\n`);
    },
  });

  try {
    // Validate base worker PG connection configuration via env-driven discovery (no hardcoded port/db/ssl locks).
    resolvePgConnectionConfig({ role: 'worker', env: process.env });
  } catch (err) {
    logger.log('error', 'worker.pg_config.invalid', { error: err });
    await context.close();
    throw err;
  }

  const pgSpec = 'pg';
  const { Pool } = (await import(pgSpec)) as {
    Pool: new (config: Record<string, unknown>) => LanePgPool;
  };

  const {
    createClamdScanner,
    hasClamdEnvConfig,
    resolveClamdTimeoutMs,
  } = await import('../../../packages/uploads/clamd-client.mjs');
  const { createObjectStorageAdapter } = await import('../../../packages/uploads/object-storage.mjs');
  const { processNextUpload } = await import('../../../packages/uploads/postgres-worker.mjs');
  const { processNextRichMedia } = await import('../../../packages/uploads/media-worker.mjs');
  const { processNextRelMeLink } = await import('../../../packages/profile/rel-me-worker.mjs');
  const {
    processNextScheduledPost,
    sweepExpiredBurnPosts,
    sweepExpiredPolls,
  } = await import('../../../packages/community/scheduled-post-worker.mjs');
  const { syncSafeLinkCursor } = await import('../../../packages/platform/safelink-worker.mjs');
  const { processNextWebPushDelivery } = await import('../../../packages/moderation/web-push-worker.mjs');
  const { processNextComplianceJob } = await import('../../../packages/moderation/compliance-worker.mjs');
  const { processNextWebhookDelivery } = await import('../../../packages/moderation/webhook-worker.mjs');
  const {
    processNextPodcastIngest,
    runScheduledCatalogIngest,
  } = await import('../../../packages/events/podcast-ingest-worker.mjs');
  const { createWebhookKeyRing } = await import('../../../packages/moderation/moderation.mjs');

  const makeBreaker = (name: string, timeoutMs: number) =>
    new CircuitBreaker({
      name,
      timeoutMs,
      failureThreshold: 5,
      volumeThreshold: 5,
      resetTimeoutMs: 15_000,
      onStateChange: (ev) => {
        logger.log('warn', 'worker.circuit_breaker.state_change', { ...ev });
      },
    });

  const clamdTimeoutMs = resolveClamdTimeoutMs(process.env);
  const clamdBreaker = makeBreaker('worker-clamd', Math.max(clamdTimeoutMs * 2 + 1_000, 7_000));
  const storageBreaker = makeBreaker('worker-object-storage', 11_000);
  const emailBreaker = makeBreaker('worker-smtp', 10_000);
  const pushBreaker = makeBreaker('worker-web-push', 7_000);
  const webhookBreaker = makeBreaker('worker-webhook', 7_000);
  const podcastBreaker = makeBreaker('worker-podcast-rss', 9_000);

  const webhookKeyRing = createWebhookKeyRing();
  const rawUnsubBase = (process.env.WORKER_UNSUBSCRIBE_BASE_URL || process.env.PUBLIC_APP_ORIGIN || '').trim();
  const unsubscribeBaseUrl = /^https:\/\//.test(rawUnsubBase) ? rawUnsubBase : null;

  const rawMailMode = process.env.MAIL_MODE;
  const mailMode = String(rawMailMode ?? 'DISABLED').trim().toUpperCase();
  const smtpUrlConfigured = Boolean((process.env.WORKER_SMTP_URL || process.env.SMTP_URL || '').trim());
  const smtpHostOrPortConfigured = Boolean(
    (
      process.env.WORKER_SMTP_HOST ||
      process.env.SMTP_HOST ||
      process.env.WORKER_SMTP_PORT ||
      process.env.SMTP_PORT ||
      ''
    ).trim(),
  );
  // Explicit MAIL_MODE=DISABLED always disables delivery, even if SMTP_PORT has a template value.
  const hasSmtpConfig =
    mailMode !== 'DISABLED'
      ? (smtpUrlConfigured || smtpHostOrPortConfigured)
      : (
          rawMailMode === undefined &&
          Boolean(
            (
              process.env.WORKER_SMTP_URL ||
              process.env.SMTP_URL ||
              process.env.WORKER_SMTP_HOST ||
              process.env.WORKER_SMTP_PORT ||
              ''
            ).trim(),
          )
        );
  const emailOutbox = hasSmtpConfig
    ? await import('../../../packages/hiring/email-outbox-worker.mjs')
    : null;
  const smtpEndpoint = hasSmtpConfig
    ? resolveServiceHostPort('smtp', { env: process.env })
    : null;
  const allowNonLoopbackSmtp =
    String(process.env.ALLOW_NON_LOOPBACK_SMTP ?? '').trim() === '1' ||
    mailMode === 'STAGING_SINK' ||
    mailMode === 'LIVE';
  const transport = emailOutbox && smtpEndpoint
    ? emailOutbox.createSmtpTransportFromEnv(process.env, {
      host: smtpEndpoint.host,
      port: smtpEndpoint.port,
      allowNonLoopback: allowNonLoopbackSmtp,
    })
    : null;
  const smtpFrom = (process.env.SMTP_FROM || '').trim() || undefined;
  const emailDeliveryStatus = transport ? 'CONFIGURED' : 'DISABLED';

  const hasClamdConfig = hasClamdEnvConfig(process.env);
  const clamdEndpoint = hasClamdConfig
    ? resolveServiceHostPort('clamd', { env: process.env })
    : null;
  const clamdScanner = clamdEndpoint
    ? createClamdScanner({
      host: clamdEndpoint.host,
      port: clamdEndpoint.port,
      timeoutMs: clamdTimeoutMs,
      circuitBreaker: clamdBreaker,
    })
    : null;
  if (!clamdScanner) {
    logger.log('warn', 'worker.scanner.not_configured', {
      status: 'UNAVAILABLE',
      failClosed: true,
    });
  }
  const unavailableUploadScanner = async () => ({
    verdict: 'PENDING_SCAN' as const,
    reason: 'SCANNER_NOT_CONFIGURED',
  });
  const uploadScanner = clamdScanner ? clamdScanner.scan : unavailableUploadScanner;
  const richMediaScanner = clamdScanner
    ? clamdScanner.scanVerdict
    : async () => 'UNAVAILABLE' as const;

  const objectStorage = createObjectStorageAdapter({
    env: process.env,
    circuitBreaker: storageBreaker,
  });

  const rawPollMs = Number(process.env.WORKER_POLL_MS ?? '5000');
  const pollMs = Number.isFinite(rawPollMs)
    ? Math.min(60_000, Math.max(250, Math.trunc(rawPollMs)))
    : 5000;

  const rawHeartbeatMs = Number(process.env.WORKER_HEARTBEAT_MS ?? '15000');
  const heartbeatMs = Number.isFinite(rawHeartbeatMs)
    ? Math.min(120_000, Math.max(1000, Math.trunc(rawHeartbeatMs)))
    : 15_000;

  const laneConfigs = resolveLaneConfigs(process.env);
  const lanePools: Record<string, LanePgPool> = {};
  for (const [laneName, laneCfg] of Object.entries(laneConfigs)) {
    const pgConfig = resolvePgConnectionConfig({
      role: 'worker',
      env: process.env,
      overrides: { max: laneCfg.poolMax },
    });
    const pool = new Pool(pgConfig);
    pool.on('error', (err) => {
      logger.log('error', 'worker.pg_pool.error', { lane: laneName, error: err });
    });
    lanePools[laneName] = pool;
  }

  const workerId = (process.env.WORKER_ID || `worker-${os.hostname()}-${process.pid}`).trim();
  const emailOpts = {
    workerId,
    backoffBaseSeconds: 15,
    backoffMaxSeconds: 900,
    ...(smtpFrom ? { from: smtpFrom } : {}),
    ...(unsubscribeBaseUrl ? { unsubscribeBaseUrl } : {}),
    circuitBreaker: emailBreaker,
    logger,
  };
  const richMediaOpts = {
    objectStorage,
    scanner: richMediaScanner,
    allowInProcess: false,
    ...(clamdEndpoint
      ? {
        clamdHost: clamdEndpoint.host,
        clamdPort: clamdEndpoint.port,
        clamdTimeoutMs,
      }
      : {}),
  };

  const runEmail = (pool: LanePgPool) =>
    emailOutbox && transport
      ? emailOutbox.processNextEmailOutbox(pool, transport, emailOpts)
      : Promise.resolve({ processed: false, status: 'DISABLED', reason: 'SMTP_NOT_CONFIGURED' });

  const tasks = [
    { name: 'email', lane: 'critical' as const, run: (pool: LanePgPool) => runEmail(pool) },
    {
      name: 'push',
      lane: 'critical' as const,
      run: (pool: LanePgPool) => processNextWebPushDelivery(pool, { circuitBreaker: pushBreaker }),
    },
    {
      name: 'webhook',
      lane: 'critical' as const,
      run: (pool: LanePgPool) => processNextWebhookDelivery(pool, { keyRing: webhookKeyRing, circuitBreaker: webhookBreaker }),
    },
    { name: 'rel-me', lane: 'default' as const, run: (pool: LanePgPool) => processNextRelMeLink(pool) },
    { name: 'scheduled-post', lane: 'default' as const, run: (pool: LanePgPool) => processNextScheduledPost(pool) },
    {
      name: 'podcast-ingest',
      lane: 'default' as const,
      run: (pool: LanePgPool) => processNextPodcastIngest(pool as never, { circuitBreaker: podcastBreaker }),
    },
    { name: 'upload', lane: 'media' as const, run: (pool: LanePgPool) => processNextUpload(pool, uploadScanner) },
    { name: 'rich-media', lane: 'media' as const, run: (pool: LanePgPool) => processNextRichMedia(pool, richMediaOpts) },
    { name: 'compliance', lane: 'export' as const, run: (pool: LanePgPool) => processNextComplianceJob(pool) },
    { name: 'burn-posts', lane: 'maintenance' as const, run: (pool: LanePgPool) => sweepExpiredBurnPosts(pool) },
    { name: 'polls', lane: 'maintenance' as const, run: (pool: LanePgPool) => sweepExpiredPolls(pool) },
    { name: 'safelink', lane: 'maintenance' as const, run: (pool: LanePgPool) => syncSafeLinkCursor(pool) },
    { name: 'catalog-ingest', lane: 'maintenance' as const, run: (pool: LanePgPool) => runScheduledCatalogIngest(pool as never) },
  ];

  // Explicit wake-up contract (J21): legacy queue handlers ignore payload and drain
  // the next committed record from their owning domain table.
  const jobHandlers = {
    noop: defineJobSpecificHandler(
      async () => ({ processed: true, status: 'SUCCEEDED' }),
      { description: 'No-op synthetic queue probe' },
    ),
    email: defineWakeupHandler(
      async (_payload, ctx) => runEmail(ctx.pool as LanePgPool),
      { sourceTable: 'mf_platform.outbox_event', description: 'Wake-up signal to drain next pending email outbox row' },
    ),
    push: defineWakeupHandler(
      async (_payload, ctx) => processNextWebPushDelivery(ctx.pool as LanePgPool, { circuitBreaker: pushBreaker }),
      { sourceTable: 'mf_hiring.web_push_delivery', description: 'Wake-up signal to drain next pending web push delivery' },
    ),
    webhook: defineWakeupHandler(
      async (_payload, ctx) =>
        processNextWebhookDelivery(ctx.pool as LanePgPool, { keyRing: webhookKeyRing, circuitBreaker: webhookBreaker }),
      { sourceTable: 'mf_platform.outbound_webhook_delivery', description: 'Wake-up signal to drain next outbound webhook delivery' },
    ),
    'rel-me': defineWakeupHandler(
      async (_payload, ctx) => processNextRelMeLink(ctx.pool as LanePgPool),
      { sourceTable: 'mf_profile.verified_link', description: 'Wake-up signal to verify next rel=me link' },
    ),
    'scheduled-post': defineWakeupHandler(
      async (_payload, ctx) => processNextScheduledPost(ctx.pool as LanePgPool),
      { sourceTable: 'mf_community.scheduled_post', description: 'Wake-up signal to publish next due scheduled post' },
    ),
    'podcast-ingest': defineWakeupHandler(
      async (_payload, ctx) =>
        processNextPodcastIngest(ctx.pool as never, { circuitBreaker: podcastBreaker }),
      { sourceTable: 'mf_events.podcast_show', description: 'Wake-up signal to ingest next podcast show' },
    ),
    upload: defineWakeupHandler(
      async (_payload, ctx) => processNextUpload(ctx.pool as LanePgPool, uploadScanner),
      { sourceTable: 'mf_uploads.media_object', description: 'Wake-up signal to scan next pending upload' },
    ),
    'rich-media': defineWakeupHandler(
      async (_payload, ctx) => processNextRichMedia(ctx.pool as LanePgPool, richMediaOpts),
      { sourceTable: 'mf_uploads.media_metadata', description: 'Wake-up signal to process next rich media derivative' },
    ),
    compliance: defineWakeupHandler(
      async (_payload, ctx) => processNextComplianceJob(ctx.pool as LanePgPool),
      { sourceTable: 'mf_governance.compliance_export_job', description: 'Wake-up signal to run next compliance export job' },
    ),
    'burn-posts': defineWakeupHandler(
      async (_payload, ctx) => sweepExpiredBurnPosts(ctx.pool as LanePgPool),
      { sourceTable: 'mf_community.post', description: 'Wake-up signal to sweep expired burn posts' },
    ),
    polls: defineWakeupHandler(
      async (_payload, ctx) => sweepExpiredPolls(ctx.pool as LanePgPool),
      { sourceTable: 'mf_community.poll', description: 'Wake-up signal to close expired polls' },
    ),
    safelink: defineWakeupHandler(
      async (_payload, ctx) => syncSafeLinkCursor(ctx.pool as LanePgPool),
      { sourceTable: 'mf_platform.safelink_cursor', description: 'Wake-up signal to sync SafeLink cursor' },
    ),
    'catalog-ingest': defineWakeupHandler(
      async (_payload, ctx) => runScheduledCatalogIngest(ctx.pool as never),
      { sourceTable: 'mf_events.catalog_ingest', description: 'Wake-up signal to run scheduled catalog ingest' },
    ),
  };

  const scheduler = new WeightedLaneScheduler({
    workerId,
    host: os.hostname(),
    pid: process.pid,
    env: process.env,
    lanes: laneConfigs,
    lanePools,
    tasks: tasks as never,
    jobHandlers: jobHandlers as never,
    enablePgQueue: true,
    pollMs,
    heartbeatMs,
    queueDepthProvider: () => getWorkerQueueMetrics(lanePools.default ?? lanePools.critical),
    logger,
  });

  const emailOutboxMod = emailOutbox ?? await import('../../../packages/hiring/email-outbox-worker.mjs');
  let cachedOutboxHealth: {
    known: boolean;
    pendingCount: number | null;
    processingCount: number | null;
    poisonCount: number | null;
    oldestPendingAgeSeconds: number | null;
  } = {
    known: false,
    pendingCount: null,
    processingCount: null,
    poisonCount: null,
    oldestPendingAgeSeconds: null,
  };
  const refreshOutboxHealth = async () => {
    try {
      const snap = await emailOutboxMod.getEmailOutboxHealth(lanePools.critical);
      cachedOutboxHealth = { known: true, ...snap };
    } catch {
      // Mark unknown rather than reporting stale/fabricated zero counts (J22).
      cachedOutboxHealth = {
        known: false,
        pendingCount: null,
        processingCount: null,
        poisonCount: null,
        oldestPendingAgeSeconds: null,
      };
    }
  };
  const outboxHealthTimer = setInterval(() => {
    void refreshOutboxHealth();
  }, Math.max(5_000, pollMs));
  outboxHealthTimer.unref?.();
  void refreshOutboxHealth();

  let healthServer: Awaited<ReturnType<typeof createWorkerHealthServer>> | null = null;
  const rawHealthPort = (process.env.WORKER_HEALTH_PORT || '').trim();
  if (rawHealthPort) {
    const healthPort = Number(rawHealthPort);
    if (!Number.isInteger(healthPort) || healthPort < 1 || healthPort > 65535) {
      clearInterval(outboxHealthTimer);
      await Promise.allSettled(Object.values(lanePools).map((p) => p.end()));
      await context.close();
      throw new Error(`INVALID_WORKER_HEALTH_PORT: ${rawHealthPort}`);
    }
    const healthHost = (process.env.WORKER_HEALTH_HOST || '127.0.0.1').trim();
    healthServer = createWorkerHealthServer({
      host: healthHost,
      port: healthPort,
      getStatus: () => ({
        ...scheduler.getStatus(),
        emailDelivery: {
          status: emailDeliveryStatus,
          mailMode,
          configured: Boolean(transport),
          ...cachedOutboxHealth,
        },
        storageConfigured: Boolean(objectStorage?.enabled),
        scannerConfigured: Boolean(clamdScanner),
      }),
      logger,
    });
    const bound = await healthServer.start();
    logger.log('info', 'worker.health_server.started', { url: bound.url });
  }

  scheduler.start();

  let shutdownPromise: Promise<void> | null = null;
  const shutdown = () => {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      clearInterval(outboxHealthTimer);
      try {
        const stopStatus = await scheduler.stop({ timeoutMs: 10_000 });
        if (stopStatus.stopTimedOut) {
          logger.log('error', 'worker.scheduler.stop_timed_out', {
            timedOutWorkCount: stopStatus.timedOutWorkCount,
            timedOutWork: stopStatus.timedOutWork,
          });
        }
      } catch (err) {
        logger.log('error', 'worker.scheduler.stop_failed', { error: err });
      }
      if (healthServer) {
        try {
          await healthServer.close();
        } catch (err) {
          logger.log('error', 'worker.health_server.close_failed', { error: err });
        }
      }
      try {
        transport?.close();
      } catch (err) {
        logger.log('error', 'worker.smtp_transport.close_failed', { error: err });
      }
      await Promise.allSettled(Object.values(lanePools).map((p) => p.end()));
      await context.close();
    })();
    return shutdownPromise;
  };

  process.once('SIGINT', () => { void shutdown(); });
  process.once('SIGTERM', () => { void shutdown(); });
  console.log('Worker polling quarantine queue');
}

void bootstrap();
