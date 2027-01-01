import assert from 'node:assert/strict';
import test from 'node:test';
import { localPostgres } from './local-postgres.mjs';
import {
  WeightedLaneScheduler,
  defineWakeupHandler,
} from '../packages/platform/worker-lane-scheduler.mjs';
import {
  enqueueJob,
  getWorkerQueueMetrics,
} from '../packages/platform/worker-pg-queue.mjs';

const silentLogger = { log() {} };

test('J21 & J22 PG19: bounded lanes, blocked media alongside critical, transient degradation/recovery, NULL vs 0 depth, 10-job alert, and STOPPED_TIMEOUT', async (t) => {
  const db = await localPostgres(t, { auth: true });
  t.after(() => db.pool.end());
  const { workerPool } = db;

  // Verify migration 0072 is applied and nullable queue_depth + STOPPED_TIMEOUT constraint
  db.stop();
  assert.match(
    db.sql("SELECT max(version) >= 72 AND EXISTS (SELECT 1 FROM mf_meta.schema_version WHERE version = 72) AS ok FROM mf_meta.schema_version;"),
    /ok = "t"/,
  );
  assert.match(
    db.sql("SELECT is_nullable = 'YES' AS ok FROM information_schema.columns WHERE table_schema='mf_platform' AND table_name='worker_heartbeat' AND column_name='queue_depth';"),
    /ok = "t"/,
  );
  db.start();

  // 1. Enqueue 10 real jobs in PG19 (7 critical + 3 media) and assert metrics & backlog alert
  for (let i = 0; i < 7; i += 1) {
    await enqueueJob(workerPool, {
      lane: 'critical',
      jobType: 'critical-work',
      payload: { idx: i },
      maxAttempts: 2,
    });
  }
  for (let i = 0; i < 3; i += 1) {
    await enqueueJob(workerPool, {
      lane: 'media',
      jobType: 'media-work',
      payload: { idx: i },
      maxAttempts: 2,
    });
  }

  const initialMetrics = await getWorkerQueueMetrics(workerPool);
  assert.equal(initialMetrics.total, 10);
  assert.equal(initialMetrics.byLane.critical, 7);
  assert.equal(initialMetrics.byLane.media, 3);
  assert.ok(initialMetrics.oldestPendingAgeSecondsByLane.critical >= 0);

  // 2. Blocked media lane alongside critical jobs: critical drains cleanly while media waits
  let releaseMedia;
  const mediaGate = new Promise((resolve) => { releaseMedia = resolve; });
  let mediaBlocked = false;
  let criticalCompleted = 0;
  let failOnce = true;

  const scheduler = new WeightedLaneScheduler({
    workerId: 'j21-j22-pg19-worker',
    lanes: {
      critical: { name: 'critical', weight: 8, poolMax: 2, concurrency: 2, maxQueued: 2, timeoutMs: 10_000, innerLimits: {} },
      media: { name: 'media', weight: 3, poolMax: 1, concurrency: 1, maxQueued: 1, timeoutMs: 10_000, innerLimits: {} },
    },
    lanePools: { critical: workerPool, media: workerPool },
    enablePgQueue: true,
    pollMs: 30,
    heartbeatMs: 5000,
    backlogWarnDepth: 10,
    logger: silentLogger,
    queueDepthProvider: () => getWorkerQueueMetrics(workerPool),
    jobHandlers: {
      'critical-work': defineWakeupHandler(
        async (payload) => {
          if (failOnce && payload.idx === 0) {
            failOnce = false;
            throw Object.assign(new Error('TRANSIENT_PG_JOB_BOOM'), { transient: true });
          }
          criticalCompleted += 1;
          return { processed: true, status: 'SUCCEEDED' };
        },
        { sourceTable: 'mf_platform.worker_job', description: 'J21/J22 critical PG job' },
      ),
      'media-work': defineWakeupHandler(
        async () => {
          mediaBlocked = true;
          await mediaGate;
          return { processed: true, status: 'CLEARED' };
        },
        { sourceTable: 'mf_platform.worker_job', description: 'J21/J22 blocked media PG job' },
      ),
    },
  });

  // Record initial heartbeat with 10 queued jobs -> triggers BACKLOG_DEPTH_WARNING
  const hb10 = await scheduler.recordHeartbeat();
  assert.equal(hb10.queue_depth, 10);
  assert.equal(hb10.metadata.queueDepthKnown, true);
  assert.ok(hb10.metadata.backlogAlerts.some((a) => a.code === 'BACKLOG_DEPTH_WARNING'));

  // Run first tick so transient failure happens and triggers DEGRADED
  await scheduler.runQueueJob('critical');
  const hbDegraded = await scheduler.recordHeartbeat();
  assert.equal(hbDegraded.status, 'DEGRADED');
  assert.equal(hbDegraded.last_error, 'TRANSIENT_PG_JOB_BOOM');
  assert.equal(hbDegraded.metadata.currentError, 'TRANSIENT_PG_JOB_BOOM');

  // Start scheduler: critical drains while media stays blocked on mediaGate
  scheduler.start();
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && criticalCompleted < 6) {
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  assert.equal(mediaBlocked, true, 'Media lane must be running & blocked');
  assert.equal(criticalCompleted, 6, `Critical jobs must progress despite blocked media lane (got ${criticalCompleted})`);

  // Recovery heartbeat: currentError cleared, status READY, historical last_error preserved!
  const hbRecovered = await scheduler.recordHeartbeat();
  assert.equal(hbRecovered.status, 'READY');
  assert.equal(hbRecovered.metadata.currentError, null);
  assert.equal(hbRecovered.last_error, 'TRANSIENT_PG_JOB_BOOM');

  // Verify drain timeout persists STOPPED_TIMEOUT (NOT STOPPED) in real PG19
  const stTimeout = await scheduler.stop({ timeoutMs: 80 });
  assert.equal(stTimeout.stopped, false);
  assert.equal(stTimeout.stopTimedOut, true);
  assert.equal(stTimeout.status, 'STOPPED_TIMEOUT');
  assert.ok(stTimeout.timedOutWorkCount >= 1);

  // Release media gate so active job finishes cleanly before inspecting DB via single-user SQL
  releaseMedia();
  await new Promise((resolve) => setTimeout(resolve, 150));

  // Verify genuine empty queue = 0 vs unknown queue depth = NULL in PG19
  const pgMod = await import('pg');
  const wp2 = new pgMod.default.Pool({ ...workerPool.options, max: 2 });

  const emptyScheduler = new WeightedLaneScheduler({
    workerId: 'j22-unknown-depth-worker',
    lanes: { default: { name: 'default', weight: 1, poolMax: 1, concurrency: 1, maxQueued: 1, timeoutMs: 5000, innerLimits: {} } },
    lanePools: { default: wp2 },
    enablePgQueue: false,
    logger: silentLogger,
    queueDepthProvider: async () => { throw new Error('DB_METRICS_TIMEOUT'); },
  });
  const hbUnknown = await emptyScheduler.recordHeartbeat();
  assert.equal(hbUnknown.queue_depth, null, 'Unknown queue depth must persist as SQL NULL, never 0');
  assert.equal(hbUnknown.metadata.queueDepthKnown, false);

  // Also check genuinely empty queue persists 0 (distinct from NULL)
  await wp2.end();
  db.stop();
  db.sql("UPDATE mf_platform.worker_job SET status = 'COMPLETED' WHERE status IN ('QUEUED', 'PROCESSING');");
  db.start();
  const wp3 = new pgMod.default.Pool({ ...workerPool.options, max: 2 });
  const zeroMetrics = await getWorkerQueueMetrics(wp3);
  assert.equal(zeroMetrics.total, 0);
  const zeroScheduler = new WeightedLaneScheduler({
    workerId: 'j22-zero-depth-worker',
    lanes: { default: { name: 'default', weight: 1, poolMax: 1, concurrency: 1, maxQueued: 1, timeoutMs: 5000, innerLimits: {} } },
    lanePools: { default: wp3 },
    enablePgQueue: false,
    logger: silentLogger,
    queueDepthProvider: () => getWorkerQueueMetrics(wp3),
  });
  const hbZero = await zeroScheduler.recordHeartbeat();
  assert.equal(hbZero.queue_depth, 0);
  assert.equal(hbZero.metadata.queueDepthKnown, true);

  // Clean drain reports STOPPED
  const cleanStop = await zeroScheduler.stop({ timeoutMs: 1000 });
  assert.equal(cleanStop.stopped, true);
  assert.equal(cleanStop.status, 'STOPPED');

  await wp3.end();
  db.stop();
  const verifyOut = db.sql(`
    SELECT worker_id || ':' || status || ':' || COALESCE(queue_depth::text, 'NULL') || ':' || COALESCE(metadata->>'stopTimedOut', 'false') AS row
    FROM mf_platform.worker_heartbeat
    WHERE worker_id IN ('j21-j22-pg19-worker', 'j22-unknown-depth-worker', 'j22-zero-depth-worker')
    ORDER BY worker_id;
  `);
  db.start();
  assert.match(verifyOut, /j21-j22-pg19-worker:STOPPED_TIMEOUT:10:true|j21-j22-pg19-worker:STOPPED_TIMEOUT:\d+:true/);
  assert.match(verifyOut, /j22-unknown-depth-worker:READY:NULL:false/);
  assert.match(verifyOut, /j22-zero-depth-worker:STOPPED:0:false/);
});
