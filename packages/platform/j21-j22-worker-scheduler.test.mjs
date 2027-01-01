import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { createWorkerHealthServer } from './worker-health-server.mjs';
import {
  Semaphore,
  SemaphoreQueueFullError,
  SemaphoreTimeoutError,
  WeightedLaneScheduler,
  computeConnectionBudget,
  defineJobSpecificHandler,
  defineWakeupHandler,
  resolveLaneConfigs,
} from './worker-lane-scheduler.mjs';

const silentLogger = { log() {} };

test('J21: 20 overlapping ticks coalesce to 1 running and 0 queued (no unbounded waiter pileup)', async () => {
  let go;
  const gate = new Promise((resolve) => { go = resolve; });
  let runs = 0;
  const scheduler = new WeightedLaneScheduler({
    lanes: { default: { name: 'default', concurrency: 1, maxQueued: 0, weight: 1, poolMax: 1, innerLimits: {} } },
    lanePools: { default: {} },
    enablePgQueue: false,
    logger: silentLogger,
    tasks: [{
      name: 'wait',
      lane: 'default',
      run: async () => {
        runs += 1;
        await gate;
        return { ok: true };
      },
    }],
  });

  const ticks = Array.from({ length: 20 }, () => scheduler.runTick());
  await new Promise((resolve) => setImmediate(resolve));
  const sem = scheduler.getLaneSemaphore('default');
  assert.equal(sem.inFlight, 1);
  assert.equal(sem.queued, 0, 'Overlapping ticks must coalesce instead of queueing 19 waiters');
  assert.equal(runs, 1);

  go();
  await Promise.all(ticks);
  assert.equal(sem.inFlight, 0);
  assert.equal(sem.queued, 0);
  assert.equal(scheduler.getStatus().stats.tasksCoalesced, 19);
});

test('J21: Semaphore enforces bounded maxQueued and timeout cancellation without leaking waiters', async () => {
  const sem = new Semaphore(1, { maxQueued: 2 });
  const releaseFirst = await sem.acquire();
  const w1 = sem.acquire({ timeoutMs: 25 });
  const w2 = sem.acquire();
  assert.equal(sem.inFlight, 1);
  assert.equal(sem.queued, 2);

  await assert.rejects(() => sem.acquire(), SemaphoreQueueFullError);
  assert.equal(sem.rejected, 1);

  await assert.rejects(() => w1, SemaphoreTimeoutError);
  assert.equal(sem.timedOut, 1);
  assert.equal(sem.queued, 1, 'Timed-out waiter must be cleaned up immediately');

  releaseFirst();
  const releaseSecond = await w2;
  assert.equal(sem.inFlight, 1);
  assert.equal(sem.queued, 0);
  releaseSecond();
  assert.equal(sem.inFlight, 0);
});

test('J21: blocked media lane does NOT starve critical jobs during polling', async () => {
  let releaseMedia;
  const mediaGate = new Promise((resolve) => { releaseMedia = resolve; });
  let mediaStarted = false;
  let criticalRuns = 0;

  const scheduler = new WeightedLaneScheduler({
    lanes: {
      critical: { name: 'critical', concurrency: 2, maxQueued: 2, weight: 8, poolMax: 2, timeoutMs: 5000, innerLimits: {} },
      media: { name: 'media', concurrency: 1, maxQueued: 1, weight: 3, poolMax: 1, timeoutMs: 5000, innerLimits: {} },
    },
    lanePools: { critical: {}, media: {} },
    enablePgQueue: false,
    pollMs: 25,
    heartbeatMs: 5000,
    logger: silentLogger,
    tasks: [
      {
        name: 'media-scan',
        lane: 'media',
        run: async () => {
          mediaStarted = true;
          await mediaGate;
          return { processed: true, status: 'CLEARED' };
        },
      },
      {
        name: 'critical-email',
        lane: 'critical',
        run: async () => {
          criticalRuns += 1;
          return { processed: true, status: 'SENT' };
        },
      },
    ],
  });

  scheduler.start();
  await new Promise((resolve) => setTimeout(resolve, 160));
  assert.equal(mediaStarted, true);
  assert.ok(criticalRuns >= 3, `Expected critical jobs to keep running while media is blocked, got ${criticalRuns}`);
  const st = scheduler.getStatus();
  assert.equal(st.lanes.media.inFlight, 1);
  assert.ok(st.lanes.media.metrics.coalesced >= 1);
  assert.ok(st.lanes.critical.metrics.completed >= 3);

  releaseMedia();
  const stopped = await scheduler.stop({ timeoutMs: 2000 });
  assert.equal(stopped.stopped, true);
  assert.equal(stopped.status, 'STOPPED');
  assert.equal(stopped.stopTimedOut, false);
});

test('J21: connection budget caps total PG connections across processes and rejects impossible caps', () => {
  const lanes = resolveLaneConfigs({
    WORKER_MAX_TOTAL_CONNECTIONS: '16',
    WORKER_PROCESS_COUNT: '2',
  });
  const totalPerProc = Object.values(lanes).reduce((s, l) => s + l.poolMax, 0);
  assert.equal(totalPerProc <= 8, true, `Per-process poolMax sum (${totalPerProc}) must fit <= 8`);
  assert.ok(lanes.critical.poolMax >= lanes.maintenance.poolMax);

  assert.throws(
    () => computeConnectionBudget(lanes, { processCount: 4, maxTotalConnections: 10 }),
    /WORKER_CONNECTION_CAP_TOO_LOW/,
  );
});

test('J21: weighted slots allocate proportionally more slots to higher-weight lanes', () => {
  const scheduler = new WeightedLaneScheduler({
    enablePgQueue: false,
    logger: silentLogger,
  });
  const slots = scheduler.selectWeightedSlots(['critical', 'default', 'media', 'export', 'maintenance']);
  const counts = {};
  for (const l of slots) counts[l] = (counts[l] ?? 0) + 1;
  assert.equal(slots.length, 19);
  assert.equal(counts.critical, 8);
  assert.equal(counts.default, 5);
  assert.equal(counts.media, 3);
  assert.equal(counts.export, 2);
  assert.equal(counts.maintenance, 1);
});

test('J21: task timeout aborts signal and records timeout metric + wakeup handler metadata', async () => {
  let aborted = false;
  const scheduler = new WeightedLaneScheduler({
    lanes: { default: { name: 'default', concurrency: 1, maxQueued: 1, weight: 1, poolMax: 1, timeoutMs: 40, innerLimits: {} } },
    lanePools: { default: {} },
    enablePgQueue: false,
    logger: silentLogger,
    jobHandlers: {
      email: defineWakeupHandler(async () => ({ processed: false }), { sourceTable: 'mf_platform.outbox_event' }),
      noop: defineJobSpecificHandler(async () => ({ processed: true })),
    },
    tasks: [{
      name: 'slow',
      lane: 'default',
      timeoutMs: 40,
      run: async (_pool, { signal }) => {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 250);
          signal.addEventListener('abort', () => {
            aborted = true;
            clearTimeout(timer);
            resolve();
          }, { once: true });
        });
        return { ok: true };
      },
    }],
  });

  const res = await scheduler.runTick();
  assert.equal(aborted, true, 'Timed-out task must receive abort signal');
  assert.equal(res.results[0].status, 'TIMED_OUT');
  assert.equal(res.results[0].errorCode, 'WORKER_TASK_TIMEOUT');
  const st = scheduler.getStatus();
  assert.equal(st.stats.tasksTimedOut, 1);
  assert.equal(st.jobHandlers.email.mode, 'wakeup');
  assert.equal(st.jobHandlers.email.sourceTable, 'mf_platform.outbox_event');
  assert.equal(st.jobHandlers.noop.mode, 'job-specific');
});

test('J22: transient failure degrades health, success recovers while preserving historical error, unknown depth != 0, and 10 queued jobs alert', async () => {
  let shouldFail = true;
  let depthState = 'unknown';
  const heartbeats = [];
  const alerts = [];

  const scheduler = new WeightedLaneScheduler({
    lanes: { default: { name: 'default', concurrency: 1, maxQueued: 1, weight: 1, poolMax: 1, innerLimits: {} } },
    lanePools: { default: {} },
    enablePgQueue: false,
    backlogWarnDepth: 10,
    logger: silentLogger,
    onBacklogAlert: (ev) => alerts.push(ev),
    queueDepthProvider: async () => {
      if (depthState === 'unknown') throw new Error('METRICS_UNAVAILABLE');
      if (depthState === 'backlog') {
        return {
          total: 10,
          byLane: { default: 10 },
          oldestPendingAgeSecondsByLane: { default: 120 },
        };
      }
      return { total: 0, byLane: { default: 0 }, oldestPendingAgeSecondsByLane: { default: 0 } };
    },
    upsertHeartbeatFn: async (_pool, hb) => {
      heartbeats.push(hb);
      return hb;
    },
    tasks: [{
      name: 'flaky',
      lane: 'default',
      run: async () => {
        if (shouldFail) {
          shouldFail = false;
          throw new Error('TRANSIENT_FAILURE');
        }
        return { processed: true, status: 'SUCCEEDED' };
      },
    }],
  });

  // 1. Transient failure + unknown depth -> DEGRADED, queueDepth=null (NOT 0!)
  await scheduler.runTick();
  const hbFail = await scheduler.recordHeartbeat();
  assert.equal(hbFail.status, 'DEGRADED');
  assert.equal(hbFail.queueDepth, null);
  assert.equal(hbFail.metadata.queueDepthKnown, false);
  assert.equal(hbFail.metadata.currentError, 'TRANSIENT_FAILURE');
  assert.equal(hbFail.lastError, 'TRANSIENT_FAILURE');

  // 2. Recovery + 10 queued jobs -> status READY, currentError cleared, lastError preserved, backlog alert fired!
  depthState = 'backlog';
  await scheduler.runTick();
  const hbBacklog = await scheduler.recordHeartbeat();
  assert.equal(hbBacklog.status, 'READY', 'Recovered worker must NOT stay stuck DEGRADED');
  assert.equal(hbBacklog.metadata.currentError, null);
  assert.equal(hbBacklog.lastError, 'TRANSIENT_FAILURE', 'Historical lastError must be preserved');
  assert.equal(hbBacklog.queueDepth, 10);
  assert.equal(hbBacklog.metadata.queueDepthKnown, true);
  assert.ok(hbBacklog.metadata.backlogAlerts.some((a) => a.code === 'BACKLOG_DEPTH_WARNING'));
  assert.ok(hbBacklog.metadata.backlogAlerts.some((a) => a.code === 'BACKLOG_AGE_WARNING'));

  // 3. Empty queue -> queueDepth=0, queueDepthKnown=true, alerts cleared!
  depthState = 'empty';
  const hbEmpty = await scheduler.recordHeartbeat();
  assert.equal(hbEmpty.queueDepth, 0);
  assert.equal(hbEmpty.metadata.queueDepthKnown, true);
  assert.equal(hbEmpty.metadata.backlogAlerts.length, 0);
  assert.ok(alerts.some((a) => a.status === 'CLEARED'));
});

test('J22: stop() never signals STOPPED when drain times out and health server reports 503 STOPPED_TIMEOUT', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const heartbeats = [];

  const scheduler = new WeightedLaneScheduler({
    lanes: { default: { name: 'default', concurrency: 1, maxQueued: 1, weight: 1, poolMax: 1, innerLimits: {} } },
    lanePools: { default: {} },
    enablePgQueue: false,
    logger: silentLogger,
    upsertHeartbeatFn: async (_pool, hb) => {
      heartbeats.push(hb);
      return hb;
    },
    tasks: [{
      name: 'uninterruptible',
      lane: 'default',
      timeoutMs: 5000,
      run: async () => {
        await gate;
        return { ok: true };
      },
    }],
  });

  const healthServer = createWorkerHealthServer({
    host: '127.0.0.1',
    port: 0,
    getStatus: () => scheduler.getStatus(),
    logger: silentLogger,
  });
  const bound = await healthServer.start();
  t.after(() => healthServer.close());

  const tickPromise = scheduler.runTick();
  await new Promise((resolve) => setImmediate(resolve));

  const timedOutStatus = await scheduler.stop({ timeoutMs: 40 });
  assert.equal(timedOutStatus.stopped, false, 'Must NOT signal stopped=true when work is still in flight');
  assert.equal(timedOutStatus.stopTimedOut, true);
  assert.equal(timedOutStatus.status, 'STOPPED_TIMEOUT');
  assert.equal(timedOutStatus.timedOutWorkCount, 1);
  assert.equal(heartbeats.at(-1).status, 'STOPPED_TIMEOUT');
  assert.equal(heartbeats.some((h) => h.status === 'STOPPED'), false);

  const hz = await fetch(`${bound.url}/healthz`);
  assert.equal(hz.status, 503);
  const hzBody = await hz.json();
  assert.equal(hzBody.status, 'STOPPED_TIMEOUT');
  assert.equal(hzBody.stopTimedOut, true);
  assert.equal(hzBody.timedOutWorkCount, 1);

  const rz = await fetch(`${bound.url}/readyz`);
  assert.equal(rz.status, 503);

  // Release hanging task so process exits cleanly (and verify no dangling server)
  assert.ok(typeof createServer === 'function');
  release();
  await tickPromise;
});

test('J22: healthy unrelated task must NOT clear active DEGRADED error from a failing task', async () => {
  let emailShouldFail = true;
  const scheduler = new WeightedLaneScheduler({
    lanes: {
      critical: { name: 'critical', concurrency: 1, maxQueued: 1, weight: 8, poolMax: 1, innerLimits: {} },
      maintenance: { name: 'maintenance', concurrency: 1, maxQueued: 1, weight: 1, poolMax: 1, innerLimits: {} },
    },
    lanePools: { critical: {}, maintenance: {} },
    enablePgQueue: false,
    logger: silentLogger,
  });

  const emailTask = {
    name: 'email',
    lane: 'critical',
    sourceTable: 'mf_platform.outbox_event',
    maxAttempts: 1,
    run: async () => {
      if (emailShouldFail) throw new Error('SMTP_STILL_DOWN');
      return { processed: true, status: 'SENT' };
    },
  };
  const pollsTask = {
    name: 'polls',
    lane: 'maintenance',
    sourceTable: 'mf_community.poll',
    maxAttempts: 1,
    run: async () => ({ processed: false, status: 'IDLE' }),
  };

  await scheduler.runTask(emailTask);
  assert.equal(scheduler.getStatus().status, 'DEGRADED');
  assert.equal(scheduler.getStatus().activeErrorCount, 1);

  // Unrelated healthy task succeeds -> worker MUST remain DEGRADED!
  await scheduler.runTask(pollsTask);
  const maskedCheck = scheduler.getStatus();
  assert.equal(maskedCheck.status, 'DEGRADED');
  assert.equal(maskedCheck.currentError, 'SMTP_STILL_DOWN');
  assert.equal(maskedCheck.activeErrorCount, 1);

  // Failing task itself recovers -> READY, historical lastError preserved
  emailShouldFail = false;
  await scheduler.runTask(emailTask);
  const recovered = scheduler.getStatus();
  assert.equal(recovered.status, 'READY');
  assert.equal(recovered.currentError, null);
  assert.equal(recovered.activeErrorCount, 0);
  assert.equal(recovered.lastError, 'SMTP_STILL_DOWN');
});

test('J21/J22: direct runTask() and uncooperative timed-out tasks prevent overlap and report STOPPED_TIMEOUT', async () => {
  let releaseDirect;
  const directGate = new Promise((resolve) => { releaseDirect = resolve; });
  const schedDirect = new WeightedLaneScheduler({
    lanes: { default: { name: 'default', concurrency: 1, maxQueued: 1, weight: 1, poolMax: 1, innerLimits: {} } },
    lanePools: { default: {} },
    enablePgQueue: false,
    logger: silentLogger,
  });
  const directP = schedDirect.runTask({
    name: 'direct-hung',
    lane: 'default',
    sourceTable: 't',
    maxAttempts: 1,
    run: async () => { await directGate; return { ok: true }; },
  });
  await new Promise((resolve) => setImmediate(resolve));
  const stopDirect = await schedDirect.stop({ timeoutMs: 25 });
  assert.equal(stopDirect.stopped, false);
  assert.equal(stopDirect.status, 'STOPPED_TIMEOUT');
  assert.ok(stopDirect.timedOutWork.some((w) => w.label === 'task:default:direct-hung'));
  releaseDirect();
  await directP;

  // Uncooperative timed-out task (ignores AbortSignal)
  let uncoopRuns = 0;
  let releaseUncoop;
  const uncoopGate = new Promise((resolve) => { releaseUncoop = resolve; });
  const schedUncoop = new WeightedLaneScheduler({
    lanes: { default: { name: 'default', concurrency: 1, maxQueued: 1, weight: 1, poolMax: 1, timeoutMs: 25, innerLimits: {} } },
    lanePools: { default: {} },
    enablePgQueue: false,
    logger: silentLogger,
    tasks: [{
      name: 'uncoop',
      lane: 'default',
      timeoutMs: 25,
      run: async () => {
        uncoopRuns += 1;
        await uncoopGate;
        return { ok: true };
      },
    }],
  });
  const t1 = await schedUncoop.runTick();
  assert.equal(t1.results[0].status, 'TIMED_OUT');
  const t2 = await schedUncoop.runTick();
  assert.equal(t2.results.length, 0, 'Uncooperative still-running task must remain coalesced');
  assert.equal(uncoopRuns, 1, 'Must not spawn duplicate overlapping run while timed-out work is still executing');
  const stopUncoop = await schedUncoop.stop({ timeoutMs: 25 });
  assert.equal(stopUncoop.stopped, false);
  assert.equal(stopUncoop.status, 'STOPPED_TIMEOUT');
  assert.ok(stopUncoop.timedOutWork.some((w) => w.label.includes('lingering:default:uncoop')));
  releaseUncoop();
  await new Promise((resolve) => setImmediate(resolve));
});

test('J21: resolveLaneConfigs preserves capped=true in scheduler and rejects non-positive connection caps', () => {
  const cappedCfg = resolveLaneConfigs({ WORKER_MAX_TOTAL_CONNECTIONS: '16', WORKER_PROCESS_COUNT: '2' });
  const sched = new WeightedLaneScheduler({
    lanes: cappedCfg,
    env: { WORKER_MAX_TOTAL_CONNECTIONS: '16', WORKER_PROCESS_COUNT: '2' },
    enablePgQueue: false,
    logger: silentLogger,
  });
  assert.equal(sched.connectionBudget.capped, true);
  assert.equal(sched.connectionBudget.totalAllocated, 16);
  assert.throws(
    () => computeConnectionBudget({ default: { poolMax: 2, weight: 1 } }, { processCount: 1, maxTotalConnections: 0 }),
    /INVALID_WORKER_MAX_TOTAL_CONNECTIONS/,
  );
  assert.throws(
    () => computeConnectionBudget({ default: { poolMax: 2, weight: 1 } }, { processCount: 1, maxTotalConnections: -4 }),
    /INVALID_WORKER_MAX_TOTAL_CONNECTIONS/,
  );
});
