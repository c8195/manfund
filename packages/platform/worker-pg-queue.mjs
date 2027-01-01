export const VALID_WORKER_LANES = Object.freeze([
  'critical',
  'default',
  'media',
  'export',
  'maintenance',
]);

const LANE_SET = new Set(VALID_WORKER_LANES);
const HEARTBEAT_LANE_SET = new Set([...VALID_WORKER_LANES, 'all']);
const HEARTBEAT_STATUS_SET = new Set([
  'STARTING',
  'READY',
  'DRAINING',
  'STOPPED',
  'STOPPED_TIMEOUT',
  'DEGRADED',
]);

function assertPoolOrClient(poolOrClient) {
  if (!poolOrClient || (typeof poolOrClient.connect !== 'function' && typeof poolOrClient.query !== 'function')) {
    throw new Error('WORKER_POOL_REQUIRED');
  }
}

async function withWorkerClient(poolOrClient, fn) {
  assertPoolOrClient(poolOrClient);
  const isPool = typeof poolOrClient.connect === 'function';
  if (!isPool) {
    return await fn(poolOrClient);
  }
  const client = await poolOrClient.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw err;
  } finally {
    client.release(discard);
  }
}

function normalizeLane(lane, allowAll = false) {
  const normalized = String(lane ?? 'default').trim().toLowerCase();
  const valid = allowAll ? HEARTBEAT_LANE_SET.has(normalized) : LANE_SET.has(normalized);
  if (!valid) {
    throw new Error(`INVALID_WORKER_LANE: ${String(lane)}`);
  }
  return normalized;
}

export async function enqueueJob(
  poolOrClient,
  {
    lane = 'default',
    jobType,
    payload = {},
    priority = 0,
    maxAttempts = 5,
    runAfter = null,
    dedupKey = null,
  } = {},
) {
  const safeLane = normalizeLane(lane);
  const safeJobType = String(jobType ?? '').trim();
  if (!safeJobType || safeJobType.length > 120) {
    throw new Error('INVALID_JOB_TYPE');
  }
  const safePriority = Number.isFinite(Number(priority)) ? Math.trunc(Number(priority)) : 0;
  const safeMaxAttempts = Number.isFinite(Number(maxAttempts))
    ? Math.min(100, Math.max(1, Math.trunc(Number(maxAttempts))))
    : 5;
  const safeRunAfter = runAfter instanceof Date ? runAfter.toISOString() : (runAfter ? String(runAfter) : null);
  const safeDedupKey = dedupKey ? String(dedupKey).trim() : null;

  return await withWorkerClient(poolOrClient, async (client) => {
    const { rows } = await client.query(
      'SELECT mf_platform.enqueue_worker_job($1::text, $2::text, $3::jsonb, $4::integer, $5::integer, $6::timestamptz, $7::text) AS job',
      [
        safeLane,
        safeJobType,
        JSON.stringify(payload ?? {}),
        safePriority,
        safeMaxAttempts,
        safeRunAfter,
        safeDedupKey,
      ],
    );
    return rows[0]?.job ?? null;
  });
}

export async function claimNextJob(
  poolOrClient,
  { lane = 'default', workerId, leaseSeconds = 60 } = {},
) {
  const safeLane = normalizeLane(lane);
  const safeWorkerId = String(workerId ?? '').trim();
  if (!safeWorkerId || safeWorkerId.length > 160) {
    throw new Error('INVALID_WORKER_ID');
  }
  const safeLease = Number.isFinite(Number(leaseSeconds))
    ? Math.min(3600, Math.max(5, Math.trunc(Number(leaseSeconds))))
    : 60;

  return await withWorkerClient(poolOrClient, async (client) => {
    const { rows } = await client.query(
      'SELECT mf_platform.claim_next_worker_job($1::text, $2::text, $3::integer) AS job',
      [safeLane, safeWorkerId, safeLease],
    );
    return rows[0]?.job ?? null;
  });
}

export async function completeJob(
  poolOrClient,
  { jobId, workerId = null } = {},
) {
  if (!jobId) return false;
  const safeWorkerId = workerId ? String(workerId).trim() : null;
  return await withWorkerClient(poolOrClient, async (client) => {
    const { rows } = await client.query(
      'SELECT mf_platform.complete_worker_job($1::uuid, $2::text) AS completed',
      [String(jobId), safeWorkerId],
    );
    return Boolean(rows[0]?.completed);
  });
}

export async function failJob(
  poolOrClient,
  {
    jobId,
    workerId,
    errorCode = 'WORKER_ERROR',
    errorMessage = '',
    retryAfterSeconds = null,
  } = {},
) {
  if (!jobId) {
    return { ok: false, status: 'MISSING' };
  }
  const safeWorkerId = String(workerId ?? 'worker').trim().slice(0, 160) || 'worker';
  const safeCode = String(errorCode || 'WORKER_ERROR').trim().slice(0, 120) || 'WORKER_ERROR';
  const safeMsg = String(errorMessage ?? '').slice(0, 1000);
  const safeRetry =
    retryAfterSeconds !== null && retryAfterSeconds !== undefined && Number.isFinite(Number(retryAfterSeconds))
      ? Math.max(1, Math.min(86_400, Math.trunc(Number(retryAfterSeconds))))
      : null;

  return await withWorkerClient(poolOrClient, async (client) => {
    const { rows } = await client.query(
      'SELECT mf_platform.fail_worker_job($1::uuid, $2::text, $3::text, $4::text, $5::integer) AS result',
      [String(jobId), safeWorkerId, safeCode, safeMsg, safeRetry],
    );
    return rows[0]?.result ?? { ok: false, status: 'MISSING' };
  });
}

export async function recordDlq(
  poolOrClient,
  {
    lane = 'default',
    jobType,
    sourceTable,
    sourceId,
    payload = {},
    errorCode = 'WORKER_ERROR',
    errorMessage = '',
    attempts = 1,
  } = {},
) {
  const safeLane = normalizeLane(lane);
  const safeJobType = String(jobType ?? '').trim().slice(0, 120);
  const safeSourceTable = String(sourceTable ?? '').trim().slice(0, 120);
  const safeSourceId = String(sourceId ?? '').trim().slice(0, 160);
  if (!safeJobType || !safeSourceTable || !safeSourceId) {
    throw new Error('INVALID_DLQ_SOURCE');
  }
  const safeErrorCode = String(errorCode || 'WORKER_ERROR').trim().slice(0, 120) || 'WORKER_ERROR';
  const safeErrorMessage = String(errorMessage ?? '').slice(0, 1000);
  const safeAttempts = Number.isFinite(Number(attempts)) ? Math.max(0, Math.trunc(Number(attempts))) : 1;

  return await withWorkerClient(poolOrClient, async (client) => {
    const { rows } = await client.query(
      'SELECT mf_platform.record_worker_dlq($1::text, $2::text, $3::text, $4::text, $5::jsonb, $6::text, $7::text, $8::integer) AS dlq',
      [
        safeLane,
        safeJobType,
        safeSourceTable,
        safeSourceId,
        JSON.stringify(payload ?? {}),
        safeErrorCode,
        safeErrorMessage,
        safeAttempts,
      ],
    );
    return rows[0]?.dlq ?? null;
  });
}

export async function upsertHeartbeat(
  poolOrClient,
  {
    workerId,
    lane = 'all',
    host = '',
    pid = process.pid,
    status = 'READY',
    inFlight = 0,
    queueDepth = null,
    lastError = null,
    metadata = {},
  } = {},
) {
  const safeWorkerId = String(workerId ?? '').trim();
  if (!safeWorkerId || safeWorkerId.length > 160) {
    throw new Error('INVALID_WORKER_ID');
  }
  const safeLane = normalizeLane(lane, true);
  const safeStatus = String(status ?? 'READY').trim().toUpperCase();
  if (!HEARTBEAT_STATUS_SET.has(safeStatus)) {
    throw new Error(`INVALID_WORKER_STATUS: ${String(status)}`);
  }
  const safeHost = String(host ?? '').slice(0, 255);
  const safePid = Number.isFinite(Number(pid)) ? Math.max(0, Math.trunc(Number(pid))) : 0;
  const safeInFlight = Number.isFinite(Number(inFlight)) ? Math.max(0, Math.trunc(Number(inFlight))) : 0;
  const safeQueueDepth = queueDepth === null || queueDepth === undefined
    ? null
    : (Number.isFinite(Number(queueDepth)) ? Math.max(0, Math.trunc(Number(queueDepth))) : null);
  const safeLastError = lastError !== null && lastError !== undefined ? String(lastError).slice(0, 500) : null;

  return await withWorkerClient(poolOrClient, async (client) => {
    const { rows } = await client.query(
      'SELECT mf_platform.upsert_worker_heartbeat($1::text, $2::text, $3::text, $4::integer, $5::text, $6::integer, $7::integer, $8::text, $9::jsonb) AS heartbeat',
      [
        safeWorkerId,
        safeLane,
        safeHost,
        safePid,
        safeStatus,
        safeInFlight,
        safeQueueDepth,
        safeLastError,
        JSON.stringify(metadata ?? {}),
      ],
    );
    return rows[0]?.heartbeat ?? null;
  });
}

export async function getWorkerQueueMetrics(poolOrClient) {
  assertPoolOrClient(poolOrClient);
  return await withWorkerClient(poolOrClient, async (client) => {
    const { rows } = await client.query('SELECT mf_platform.get_worker_queue_metrics() AS metrics');
    const m = rows[0]?.metrics;
    if (!m || typeof m !== 'object') {
      throw new Error('WORKER_QUEUE_METRICS_UNAVAILABLE');
    }
    const rawTotal = m.total;
    const total = rawTotal === null || rawTotal === undefined || !Number.isFinite(Number(rawTotal))
      ? null
      : Math.max(0, Math.trunc(Number(rawTotal)));
    return {
      collectedAt: m.collectedAt ?? new Date().toISOString(),
      total,
      byLane: m.byLane && typeof m.byLane === 'object' ? { ...m.byLane } : {},
      oldestPendingAgeSecondsByLane:
        m.oldestPendingAgeSecondsByLane && typeof m.oldestPendingAgeSecondsByLane === 'object'
          ? { ...m.oldestPendingAgeSecondsByLane }
          : {},
      outboxPending: Number.isFinite(Number(m.outboxPending)) ? Math.max(0, Math.trunc(Number(m.outboxPending))) : 0,
      outboxProcessing: Number.isFinite(Number(m.outboxProcessing)) ? Math.max(0, Math.trunc(Number(m.outboxProcessing))) : 0,
      outboxUnknown: Number.isFinite(Number(m.outboxUnknown)) ? Math.max(0, Math.trunc(Number(m.outboxUnknown))) : 0,
      outboxOldestAgeSeconds: Number.isFinite(Number(m.outboxOldestAgeSeconds)) ? Math.max(0, Number(m.outboxOldestAgeSeconds)) : 0,
    };
  });
}

export function createPgWorkerQueue(poolOrClient) {
  assertPoolOrClient(poolOrClient);
  return {
    enqueueJob: (opts) => enqueueJob(poolOrClient, opts),
    claimNextJob: (opts) => claimNextJob(poolOrClient, opts),
    completeJob: (opts) => completeJob(poolOrClient, opts),
    failJob: (opts) => failJob(poolOrClient, opts),
    recordDlq: (opts) => recordDlq(poolOrClient, opts),
    upsertHeartbeat: (opts) => upsertHeartbeat(poolOrClient, opts),
    getWorkerQueueMetrics: () => getWorkerQueueMetrics(poolOrClient),
  };
}
