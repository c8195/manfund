import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import test from 'node:test';

import { processNextPodcastIngest } from '../../../packages/events/podcast-ingest-worker.mjs';
import { processNextEmailOutbox } from '../../../packages/hiring/email-outbox-worker.mjs';
import { createEmailTransport } from '../../../packages/identity/smtp-transport.mjs';
import { deliverWebPushMessage } from '../../../packages/moderation/web-push-worker.mjs';
import { deliverSignedWebhook } from '../../../packages/moderation/webhook-worker.mjs';
import { CircuitBreaker } from '../../../packages/platform/circuit-breaker.mjs';
import { resolvePgConnectionConfig } from '../../../packages/platform/db-pools.mjs';
import { createLogger } from '../../../packages/platform/logger.mjs';
import { createWorkerHealthServer } from '../../../packages/platform/worker-health-server.mjs';
import {
  Semaphore,
  WeightedLaneScheduler,
  classifyTerminalWorkerResult,
  resolveLaneConfigs,
} from '../../../packages/platform/worker-lane-scheduler.mjs';
import {
  claimNextJob,
  completeJob,
  enqueueJob,
  failJob,
  recordDlq,
  upsertHeartbeat,
} from '../../../packages/platform/worker-pg-queue.mjs';
import { createClamdScanner } from '../../../packages/uploads/clamd-client.mjs';
import { createObjectStorageAdapter } from '../../../packages/uploads/object-storage.mjs';

function makeMockPool(handler) {
  const queries = [];
  const client = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      return await handler(sql, params);
    },
    release() {},
  };
  return {
    queries,
    async connect() {
      return client;
    },
    async query(sql, params = []) {
      queries.push({ sql, params });
      return await handler(sql, params);
    },
  };
}

test('Semaphore enforces maxConcurrency, FIFO queue order, and release on throw', async () => {
  assert.throws(() => new Semaphore(0), RangeError);
  assert.throws(() => new Semaphore(-2), RangeError);

  const sem = new Semaphore(2);
  let active = 0;
  let maxObserved = 0;
  const order = [];

  const task = (id, shouldThrow = false) =>
    sem.run(async () => {
      order.push(`start:${id}`);
      active += 1;
      maxObserved = Math.max(maxObserved, active);
      await new Promise((r) => setTimeout(r, 20));
      active -= 1;
      if (shouldThrow) {
        throw new Error(`boom:${id}`);
      }
      order.push(`end:${id}`);
      return id;
    });

  const results = await Promise.allSettled([
    task(1, true),
    task(2, false),
    task(3, false),
    task(4, false),
  ]);

  assert.equal(maxObserved, 2);
  assert.equal(sem.inFlight, 0);
  assert.equal(sem.queued, 0);
  assert.equal(results[0].status, 'rejected');
  assert.equal(results[1].value, 2);
  assert.equal(results[2].value, 3);
  assert.equal(results[3].value, 4);
  assert.deepEqual(order.slice(0, 2), ['start:1', 'start:2']);
});

test('WeightedLaneScheduler selects all 5 lanes proportionally without starvation and isolates lane pools', async () => {
  const scheduler = new WeightedLaneScheduler({
    lanePools: {
      critical: makeMockPool(async () => ({ rows: [] })),
      default: makeMockPool(async () => ({ rows: [] })),
      media: makeMockPool(async () => ({ rows: [] })),
      export: makeMockPool(async () => ({ rows: [] })),
      maintenance: makeMockPool(async () => ({ rows: [] })),
    },
    enablePgQueue: false,
  });

  const counts = { critical: 0, default: 0, media: 0, export: 0, maintenance: 0 };
  for (let i = 0; i < 19; i += 1) {
    const lane = scheduler.selectNextLane();
    counts[lane] += 1;
  }
  assert.deepEqual(counts, { critical: 8, default: 5, media: 3, export: 2, maintenance: 1 });

  const mediaCfg = resolveLaneConfigs({ WORKER_MEDIA_CONCURRENCY: '1' });
  assert.equal(mediaCfg.media.innerLimits.media, 1);
  assert.equal(mediaCfg.media.innerLimits.clamav, 1);
  assert.equal(mediaCfg.critical.innerLimits.email, 4);
  assert.equal(mediaCfg.export.innerLimits.export, 1);

  const poolsSeen = {};
  const critPool = makeMockPool(async () => ({ rows: [] }));
  const mediaPool = makeMockPool(async () => ({ rows: [] }));
  const isolated = new WeightedLaneScheduler({
    lanePools: { critical: critPool, media: mediaPool },
    tasks: [
      {
        name: 'email',
        lane: 'critical',
        run: async (pool) => {
          poolsSeen.email = pool;
          return { processed: false, status: 'IDLE' };
        },
      },
      {
        name: 'upload',
        lane: 'media',
        run: async (pool) => {
          poolsSeen.upload = pool;
          return { status: 'IDLE' };
        },
      },
    ],
    enablePgQueue: false,
  });

  await isolated.runTick();
  assert.equal(poolsSeen.email, critPool);
  assert.equal(poolsSeen.upload, mediaPool);
});

test('WeightedLaneScheduler escalates thrown errors and terminal statuses to record_worker_dlq, ignoring IDLE/PENDING_SCAN', async () => {
  assert.equal(classifyTerminalWorkerResult({ status: 'IDLE' }).terminal, false);
  assert.equal(classifyTerminalWorkerResult({ processed: false, status: 'FAILED', mediaId: 'm1' }).terminal, false);
  assert.equal(classifyTerminalWorkerResult({ status: 'PENDING_SCAN', reason: 'UNAVAILABLE' }).terminal, false);
  assert.equal(classifyTerminalWorkerResult({ processed: true, status: 'POISON', eventId: 'e1' }).terminal, true);
  assert.equal(classifyTerminalWorkerResult({ status: 'REJECTED_TYPE_MISMATCH', objectId: 'o1' }).terminal, true);

  const dlqCalls = [];
  const logLines = [];
  const logger = createLogger({ service: 'worker-test', sink: (l) => logLines.push(l) });
  const sharedPool = makeMockPool(async (sql, params) => {
    if (sql.includes('record_worker_dlq')) {
      dlqCalls.push({
        lane: params[0],
        jobType: params[1],
        sourceTable: params[2],
        sourceId: params[3],
        errorCode: params[5],
      });
      return { rows: [{ dlq: { id: `dlq-${dlqCalls.length}` } }] };
    }
    return { rows: [] };
  });

  const scheduler = new WeightedLaneScheduler({
    defaultPool: sharedPool,
    enablePgQueue: false,
    logger,
    tasks: [
      {
        name: 'email',
        lane: 'critical',
        run: async () => ({ processed: true, status: 'POISON', eventId: 'evt-1', errorCode: 'SMTP_550' }),
      },
      {
        name: 'webhook',
        lane: 'critical',
        run: async () => ({ processed: true, status: 'BLOCKED_SSRF', deliveryId: 'wh-1', reason: 'SSRF_NON_PUBLIC_IP' }),
      },
      {
        name: 'upload',
        lane: 'media',
        run: async () => ({ status: 'QUARANTINED_MALWARE', objectId: 'obj-1' }),
      },
      {
        name: 'rich-media',
        lane: 'media',
        run: async () => ({ processed: true, status: 'REJECTED_DECODE', mediaId: 'med-1', error: 'CORRUPT' }),
      },
      {
        name: 'scheduled-post',
        lane: 'default',
        run: async () => ({ processed: true, status: 'failed', scheduledPostId: 'sp-1', reason: 'CHANNEL_ARCHIVED' }),
      },
      {
        name: 'compliance',
        lane: 'export',
        run: async () => {
          throw Object.assign(new Error('EXPORT_DISK_FULL'), { code: 'ENOSPC', sourceId: 'exp-1' });
        },
      },
      {
        name: 'rel-me',
        lane: 'default',
        run: async () => ({ processed: false, status: 'IDLE' }),
      },
      {
        name: 'push',
        lane: 'critical',
        run: async () => ({ processed: true, status: 'PENDING', deliveryId: 'push-1' }),
      },
    ],
  });

  await scheduler.runTick();

  assert.equal(dlqCalls.length, 6);
  assert.equal(dlqCalls.some((c) => c.jobType === 'email' && c.sourceId === 'evt-1' && c.errorCode === 'SMTP_550'), true);
  assert.equal(dlqCalls.some((c) => c.jobType === 'webhook' && c.sourceId === 'wh-1' && c.errorCode === 'SSRF_NON_PUBLIC_IP'), true);
  assert.equal(dlqCalls.some((c) => c.jobType === 'upload' && c.sourceId === 'obj-1'), true);
  assert.equal(dlqCalls.some((c) => c.jobType === 'rich-media' && c.sourceId === 'med-1'), true);
  assert.equal(dlqCalls.some((c) => c.jobType === 'scheduled-post' && c.sourceId === 'sp-1'), true);
  assert.equal(dlqCalls.some((c) => c.jobType === 'compliance' && c.sourceId === 'exp-1' && c.errorCode === 'ENOSPC'), true);
  assert.equal(logLines.some((l) => l.includes('worker.task.threw') && l.includes('ENOSPC')), true);
});

test('WeightedLaneScheduler processes mf_platform.worker_job queue and drains cleanly on stop()', async () => {
  const heartbeats = [];
  let completedJobId = null;
  let failedJobCall = null;
  let jobIndex = 0;
  const mockJobs = [
    { id: '11111111-1111-4111-8111-111111111111', lane: 'default', job_type: 'demo.ok', payload: { v: 1 }, attempts: 1, max_attempts: 3 },
    { id: '22222222-2222-4222-8222-222222222222', lane: 'default', job_type: 'demo.fail', payload: { v: 2 }, attempts: 3, max_attempts: 3 },
  ];

  const pool = makeMockPool(async (sql, params) => {
    if (sql.includes('claim_next_worker_job')) {
      const next = mockJobs[jobIndex] ?? null;
      jobIndex += 1;
      return { rows: [{ job: next }] };
    }
    if (sql.includes('complete_worker_job')) {
      completedJobId = params[0];
      return { rows: [{ completed: true }] };
    }
    if (sql.includes('fail_worker_job')) {
      failedJobCall = params;
      return { rows: [{ result: { ok: true, status: 'DEAD', dlqId: 'dlq-job-2' } }] };
    }
    if (sql.includes('upsert_worker_heartbeat')) {
      heartbeats.push(params[4]);
      return { rows: [{ heartbeat: { status: params[4] } }] };
    }
    return { rows: [] };
  });

  let resolveSlow;
  const slowStarted = new Promise((r) => { resolveSlow = r; });
  let releaseSlow;
  const slowDone = new Promise((r) => { releaseSlow = r; });

  const scheduler = new WeightedLaneScheduler({
    defaultPool: pool,
    lanePools: { default: pool },
    jobHandlers: {
      'demo.ok': async (payload) => {
        assert.equal(payload.v, 1);
        return { ok: true };
      },
      'demo.fail': async () => {
        throw Object.assign(new Error('HARD_FAILURE'), { code: 'HARD_FAILURE', permanent: true });
      },
    },
    tasks: [
      {
        name: 'rel-me',
        lane: 'default',
        run: async () => {
          resolveSlow();
          await slowDone;
          return { processed: false, status: 'IDLE' };
        },
      },
    ],
    enablePgQueue: true,
  });

  // 1st job succeeds, 2nd job fails permanently
  const firstRes = await scheduler.runQueueJob('default');
  assert.equal(firstRes?.status, 'COMPLETED');
  assert.equal(completedJobId, '11111111-1111-4111-8111-111111111111');

  const secondRes = await scheduler.runQueueJob('default');
  assert.equal(secondRes?.status, 'DEAD');
  assert.equal(failedJobCall?.[0], '22222222-2222-4222-8222-222222222222');
  assert.equal(failedJobCall?.[2], 'HARD_FAILURE');

  // Graceful stop waits for in-flight task
  const tickPromise = scheduler.runTick();
  await slowStarted;
  let stopFinished = false;
  const stopPromise = scheduler.stop({ timeoutMs: 2000 }).then((s) => {
    stopFinished = true;
    return s;
  });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(scheduler.draining, true);
  assert.equal(stopFinished, false);
  releaseSlow();
  await tickPromise;
  const stopStatus = await stopPromise;
  assert.equal(stopStatus.stopped, true);
  assert.deepEqual(heartbeats, ['DRAINING', 'STOPPED']);
});

test('worker-pg-queue wraps enqueue/claim/complete/fail/dlq/heartbeat SQL RPCs cleanly', async () => {
  const pool = makeMockPool(async (sql) => {
    if (sql.includes('enqueue_worker_job')) return { rows: [{ job: { id: 'j1', status: 'QUEUED' } }] };
    if (sql.includes('claim_next_worker_job')) return { rows: [{ job: { id: 'j1', status: 'PROCESSING' } }] };
    if (sql.includes('complete_worker_job')) return { rows: [{ completed: true }] };
    if (sql.includes('fail_worker_job')) return { rows: [{ result: { ok: true, status: 'DEAD', dlqId: 'd1' } }] };
    if (sql.includes('record_worker_dlq')) return { rows: [{ dlq: { id: 'd1', status: 'DEAD' } }] };
    if (sql.includes('upsert_worker_heartbeat')) return { rows: [{ heartbeat: { worker_id: 'w1', status: 'READY' } }] };
    return { rows: [] };
  });

  const enq = await enqueueJob(pool, { lane: 'critical', jobType: 'email', payload: { id: '1' } });
  assert.equal(enq?.id, 'j1');
  const claimed = await claimNextJob(pool, { lane: 'critical', workerId: 'w1' });
  assert.equal(claimed?.status, 'PROCESSING');
  assert.equal(await completeJob(pool, { jobId: '11111111-1111-4111-8111-111111111111', workerId: 'w1' }), true);
  const failed = await failJob(pool, { jobId: '11111111-1111-4111-8111-111111111111', workerId: 'w1', errorCode: 'ERR', errorMessage: 'bad' });
  assert.equal(failed.dlqId, 'd1');
  const dlq = await recordDlq(pool, { lane: 'default', jobType: 'rel-me', sourceTable: 'mf_profile.verified_link', sourceId: 'l1' });
  assert.equal(dlq?.id, 'd1');
  const hb = await upsertHeartbeat(pool, { workerId: 'w1', lane: 'all', status: 'READY', inFlight: 1 });
  assert.equal(hb?.status, 'READY');
});

test('worker-health-server serves /healthz and /readyz with 200 when ready and 503 when draining/stopped', async (t) => {
  const state = { workerId: 'w-health-1', draining: false, stopped: false, inFlight: 2, lastError: null };
  const srv = createWorkerHealthServer({
    port: 0,
    getStatus: () => state,
  });
  const { url } = await srv.start();
  t.after(() => srv.close());

  const h1 = await fetch(`${url}/healthz`);
  assert.equal(h1.status, 200);
  const h1Json = await h1.json();
  assert.equal(h1Json.ok, true);
  assert.equal(h1Json.workerId, 'w-health-1');

  const r1 = await fetch(`${url}/readyz`);
  assert.equal(r1.status, 200);

  state.draining = true;
  const h2 = await fetch(`${url}/healthz`);
  assert.equal(h2.status, 200);
  const r2 = await fetch(`${url}/readyz`);
  assert.equal(r2.status, 503);

  state.stopped = true;
  const h3 = await fetch(`${url}/healthz`);
  assert.equal(h3.status, 503);

  const methodErr = await fetch(`${url}/readyz`, { method: 'POST' });
  assert.equal(methodErr.status, 405);
  const notFound = await fetch(`${url}/nope`);
  assert.equal(notFound.status, 404);
});

test('createClamdScanner retries transient failures, trips circuit breaker, and always fails closed to PENDING_SCAN', async () => {
  let calls = 0;
  const scanner = createClamdScanner({
    retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 5 },
    circuitBreaker: { failureThreshold: 2, volumeThreshold: 2, resetTimeoutMs: 5000 },
    scanFn: async () => {
      calls += 1;
      if (calls === 1) return { verdict: 'PENDING_SCAN', reason: 'TIMEOUT' };
      if (calls === 2) return { verdict: 'CLEAN', reply: 'stream: OK' };
      return { verdict: 'PENDING_SCAN', reason: 'UNREACHABLE' };
    },
  });

  const ok = await scanner.scan(Buffer.from('safe-bytes'));
  assert.equal(ok.verdict, 'CLEAN');
  assert.equal(calls, 2);

  // Two more failing calls trip the breaker to OPEN
  const fail1 = await scanner.scan(Buffer.from('safe-bytes'));
  assert.equal(fail1.verdict, 'PENDING_SCAN');
  const fail2 = await scanner.scan(Buffer.from('safe-bytes'));
  assert.equal(fail2.verdict, 'PENDING_SCAN');
  assert.equal(scanner.breaker.state, 'OPEN');

  const shortCircuited = await scanner.scanVerdict(Buffer.from('safe-bytes'));
  assert.equal(shortCircuited, 'UNAVAILABLE');
});

test('object-storage adapter retries transient 503/network faults, opens breaker, and preserves 403 error code without retry', async (t) => {
  let mode = '503-once';
  let hits = 0;
  const srv = createServer(async (req, res) => {
    for await (const _chunk of req) {
      // drain
    }
    hits += 1;
    if (mode === '503-once' && hits === 1) {
      res.writeHead(503);
      res.end('unavailable');
      return;
    }
    if (mode === 'always-503') {
      res.writeHead(503);
      res.end('unavailable');
      return;
    }
    if (mode === '403') {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    res.writeHead(200);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => srv.close(r)));
  const { port } = srv.address();

  const adapter = createObjectStorageAdapter({
    env: {
      S3_ENDPOINT: `http://127.0.0.1:${port}`,
      S3_ACCESS_KEY_ID: 'ak',
      S3_SECRET_ACCESS_KEY: 'sk',
      S3_QUARANTINE_BUCKET: 'q-bkt',
      S3_DERIVATIVES_BUCKET: 'd-bkt',
    },
    retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 5 },
    circuitBreaker: { failureThreshold: 2, volumeThreshold: 3, resetTimeoutMs: 5000 },
  });

  const putOk = await adapter.putObject({ bucketKind: 'derivatives', key: 'k1.png', body: Buffer.from('abc') });
  assert.equal(putOk.stored, true);
  assert.equal(hits, 2);

  // 403 must NOT retry and must preserve error code
  mode = '403';
  const before403 = hits;
  await assert.rejects(
    () => adapter.putObject({ bucketKind: 'derivatives', key: 'k2.png', body: Buffer.from('abc') }),
    /OBJECT_STORAGE_PUT_FAILED_403/,
  );
  assert.equal(hits - before403, 1);

  // Repeated 503 trips breaker
  mode = 'always-503';
  await assert.rejects(() => adapter.putObject({ bucketKind: 'derivatives', key: 'k3.png', body: Buffer.from('abc') }), /OBJECT_STORAGE_PUT_FAILED_503/);
  await assert.rejects(() => adapter.putObject({ bucketKind: 'derivatives', key: 'k4.png', body: Buffer.from('abc') }), /OBJECT_STORAGE_PUT_FAILED_503/);
  assert.equal(adapter.breaker.state, 'OPEN');
  await assert.rejects(() => adapter.putObject({ bucketKind: 'derivatives', key: 'k5.png', body: Buffer.from('abc') }), { code: 'CIRCUIT_OPEN' });
});

test('smtp-transport and email-outbox-worker wrap sendMail with retry + circuitBreaker and invoke onDlq on POISON', async () => {
  let mailAttempts = 0;
  const transport = createEmailTransport(
    { MAIL_MODE: 'SANDBOX', SMTP_FROM: 'no-reply@example.invalid' },
    {
      transporter: {
        async sendMail() {
          mailAttempts += 1;
          if (mailAttempts === 1) {
            throw Object.assign(new Error('temp'), { code: 'ECONNRESET' });
          }
          return { messageId: 'msg-1', accepted: ['a@example.invalid'] };
        },
        close() {},
      },
      retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 5 },
      circuitBreaker: { failureThreshold: 3, volumeThreshold: 3 },
    },
  );
  const sent = await transport.sendVerificationEmail({ to: 'demo@example.invalid', token: 'tok' });
  assert.equal(sent.messageId, 'msg-1');
  assert.equal(mailAttempts, 2);

  // Email outbox worker invokes onDlq when maxAttempts reached -> POISON
  const dlqRecorded = [];
  const pool = makeMockPool(async (sql) => {
    if (sql.includes('UPDATE mf_platform.outbox_event e')) {
      return {
        rows: [{
          event_id: '33333333-3333-4333-8333-333333333333',
          event_type: 'SECURITY_ALERT',
          payload: { subject: 'Alert' },
          attempts: 3,
          claim_generation: '1',
        }],
      };
    }
    if (sql.includes('FROM mf_platform.event_delivery')) return { rowCount: 0, rows: [] };
    if (sql.includes('resolve_outbox_recipient_email')) return { rows: [{ email: 'u@example.invalid' }] };
    if (sql.includes('UPDATE mf_platform.outbox_event')) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });

  const outboxRes = await processNextEmailOutbox(
    pool,
    {
      async sendMail() {
        throw Object.assign(new Error('SMTP 550 permanent'), { responseCode: 550 });
      },
    },
    {
      maxAttempts: 3,
      retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 5 },
      onDlq: (entry) => dlqRecorded.push(entry),
    },
  );
  assert.equal(outboxRes.status, 'POISON');
  assert.equal(dlqRecorded.length, 1);
  assert.equal(dlqRecorded[0].sourceTable, 'mf_platform.outbox_event');
});

test('web-push, webhook, and podcast-ingest workers honor optional CircuitBreaker without tripping on SSRF', async () => {
  const pushBreaker = new CircuitBreaker({ name: 'test-push', failureThreshold: 2, volumeThreshold: 2, resetTimeoutMs: 5000 });
  const pushBlocked = await deliverWebPushMessage(
    { endpoint: 'http://127.0.0.1:9999/push', title: 'hi' },
    { circuitBreaker: pushBreaker },
  );
  assert.equal(pushBlocked.blockedSsrf, true);
  assert.equal(pushBreaker.state, 'CLOSED');

  const hookBreaker = new CircuitBreaker({ name: 'test-hook', failureThreshold: 2, volumeThreshold: 2, resetTimeoutMs: 5000 });
  const hookErr1 = await deliverSignedWebhook(
    {
      webhookId: 'w1',
      ownerId: 'o1',
      targetUrl: 'http://127.0.0.1:9999/hook',
      eventType: 'flag.created',
      payloadJson: {},
      secret: 'test-secret-1234',
    },
    {
      circuitBreaker: hookBreaker,
      dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }],
      testLoopbackTransport: {
        allowLoopback: true,
        allowHttp: true,
        async fetch() {
          return { statusCode: 503, headers: {}, body: 'down' };
        },
      },
    },
  );
  assert.equal(hookErr1.transient, true);
  await deliverSignedWebhook(
    {
      webhookId: 'w1',
      ownerId: 'o1',
      targetUrl: 'http://127.0.0.1:9999/hook',
      eventType: 'flag.created',
      payloadJson: {},
      secret: 'test-secret-1234',
    },
    {
      circuitBreaker: hookBreaker,
      dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }],
      testLoopbackTransport: {
        allowLoopback: true,
        allowHttp: true,
        async fetch() {
          return { statusCode: 503, headers: {}, body: 'down' };
        },
      },
    },
  );
  assert.equal(hookBreaker.state, 'OPEN');

  const podBreaker = new CircuitBreaker({ name: 'test-podcast', failureThreshold: 2, volumeThreshold: 2, resetTimeoutMs: 5000 });
  podBreaker.open();
  const podPool = makeMockPool(async (sql) => {
    if (sql.includes("current_database() = 'manfund_synthetic'")) return { rows: [{ ok: true }] };
    if (sql.includes('claim_next_podcast_ingest')) {
      return { rows: [{ claimed: { id: '44444444-4444-4444-8444-444444444444', slug: 'demo-pod', feedUrl: 'https://example.invalid/feed.xml' } }] };
    }
    if (sql.includes('complete_podcast_ingest')) {
      return { rows: [{ result: { insertedCount: 0, deduplicatedCount: 0 } }] };
    }
    return { rows: [] };
  });
  const podRes = await processNextPodcastIngest(podPool, { circuitBreaker: podBreaker });
  assert.equal(podRes.status, 'FAILED');
  assert.equal(podRes.circuitState, 'OPEN');
  assert.equal(podRes.error, 'CIRCUIT_OPEN');
});

test('apps/worker removes hardcoded port 5432 lock and passes startup check cleanly', () => {
  const workerSrc = readFileSync(resolve('apps/worker/src/main.ts'), 'utf8');
  assert.equal(workerSrc.includes('pgPort === 5432'), false);
  assert.equal(workerSrc.includes('.catch(() => undefined)'), false);
  assert.equal(workerSrc.includes('resolvePgConnectionConfig'), true);
  assert.equal(workerSrc.includes('WeightedLaneScheduler'), true);
  assert.equal(workerSrc.includes('Worker polling quarantine queue'), true);

  const pg5432 = resolvePgConnectionConfig({
    role: 'worker',
    env: { WORKER_PG_PORT: '5432' },
  });
  assert.equal(pg5432.port, 5432);
  assert.equal(pg5432.user, 'mf_processor');

  const distPath = resolve('apps/worker/dist/main.js');
  if (existsSync(distPath)) {
    const stdout = execFileSync(process.execPath, [distPath], { encoding: 'utf8' });
    assert.match(stdout, /Worker startup check passed/);
  }
});
