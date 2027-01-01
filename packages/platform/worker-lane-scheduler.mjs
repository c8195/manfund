import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { createLogger } from './logger.mjs';
import { createTraceContext, sharedTracer } from './telemetry.mjs';

export { createLogger };
import {
  claimNextJob,
  completeJob,
  failJob,
  getWorkerQueueMetrics,
  recordDlq,
  upsertHeartbeat,
} from './worker-pg-queue.mjs';

export class SemaphoreQueueFullError extends Error {
  constructor(message = 'Semaphore queue capacity reached') {
    super(message);
    this.name = 'SemaphoreQueueFullError';
    this.code = 'SEMAPHORE_QUEUE_FULL';
  }
}

export class SemaphoreTimeoutError extends Error {
  constructor(message = 'Semaphore acquire timed out') {
    super(message);
    this.name = 'SemaphoreTimeoutError';
    this.code = 'SEMAPHORE_TIMEOUT';
  }
}

export class WorkerTaskTimeoutError extends Error {
  constructor(name, timeoutMs) {
    super(`Worker task "${name}" exceeded timeout of ${timeoutMs}ms`);
    this.name = 'WorkerTaskTimeoutError';
    this.code = 'WORKER_TASK_TIMEOUT';
    this.timeoutMs = timeoutMs;
  }
}

export function defineWakeupHandler(run, { sourceTable = null, description = '' } = {}) {
  if (typeof run !== 'function') {
    throw new TypeError('defineWakeupHandler requires a function');
  }
  return Object.freeze({
    mode: 'wakeup',
    sourceTable: sourceTable ? String(sourceTable) : null,
    description: String(description || ''),
    run,
  });
}

export function defineJobSpecificHandler(run, { description = '' } = {}) {
  if (typeof run !== 'function') {
    throw new TypeError('defineJobSpecificHandler requires a function');
  }
  return Object.freeze({
    mode: 'job-specific',
    sourceTable: null,
    description: String(description || ''),
    run,
  });
}

export class Semaphore {
  #maxConcurrency;
  #maxQueued;
  #defaultTimeoutMs;
  #inFlight = 0;
  #waiters = [];
  #head = 0;
  #liveQueued = 0;
  #rejected = 0;
  #timedOut = 0;

  constructor(maxConcurrency = 1, { maxQueued = Infinity, timeoutMs = 0 } = {}) {
    const num = Number(maxConcurrency);
    if (!Number.isInteger(num) || num < 1) {
      throw new RangeError(`Semaphore maxConcurrency must be a positive integer, got ${String(maxConcurrency)}`);
    }
    if (maxQueued !== Infinity) {
      const q = Number(maxQueued);
      if (!Number.isInteger(q) || q < 0) {
        throw new RangeError(`Semaphore maxQueued must be a non-negative integer or Infinity, got ${String(maxQueued)}`);
      }
      this.#maxQueued = q;
    } else {
      this.#maxQueued = Infinity;
    }
    const t = Number(timeoutMs);
    this.#defaultTimeoutMs = Number.isFinite(t) && t > 0 ? Math.trunc(t) : 0;
    this.#maxConcurrency = num;
  }

  get maxConcurrency() {
    return this.#maxConcurrency;
  }

  get maxQueued() {
    return this.#maxQueued;
  }

  get inFlight() {
    return this.#inFlight;
  }

  get queued() {
    return this.#liveQueued;
  }

  get rejected() {
    return this.#rejected;
  }

  get timedOut() {
    return this.#timedOut;
  }

  get available() {
    return Math.max(0, this.#maxConcurrency - this.#inFlight);
  }

  #compact() {
    if (this.#head === 0 && this.#liveQueued === this.#waiters.length) return;
    if (this.#waiters.length > 64 && this.#liveQueued * 2 <= this.#waiters.length) {
      const next = [];
      for (let i = this.#head; i < this.#waiters.length; i += 1) {
        const entry = this.#waiters[i];
        if (entry && !entry.cancelled) next.push(entry);
      }
      this.#waiters = next;
      this.#head = 0;
    } else if (this.#head > 64 && this.#head * 2 >= this.#waiters.length) {
      this.#waiters = this.#waiters.slice(this.#head);
      this.#head = 0;
    }
  }

  acquire({ timeoutMs = this.#defaultTimeoutMs, signal = null } = {}) {
    if (signal?.aborted) {
      return Promise.reject(signal.reason ?? new Error('ABORTED'));
    }
    if (this.#inFlight < this.#maxConcurrency) {
      this.#inFlight += 1;
      return Promise.resolve(this.#makeRelease());
    }
    if (this.#liveQueued >= this.#maxQueued) {
      this.#rejected += 1;
      return Promise.reject(
        new SemaphoreQueueFullError(`Semaphore queue full (limit=${this.#maxQueued}, inFlight=${this.#inFlight})`),
      );
    }
    return new Promise((resolve, reject) => {
      const entry = {
        cancelled: false,
        timer: null,
        onAbort: null,
        grant: () => {
          if (entry.timer) {
            clearTimeout(entry.timer);
            entry.timer = null;
          }
          if (entry.onAbort && signal) {
            signal.removeEventListener('abort', entry.onAbort);
            entry.onAbort = null;
          }
          this.#inFlight += 1;
          resolve(this.#makeRelease());
        },
      };

      const cancel = (err, isTimeout = false) => {
        if (entry.cancelled) return;
        entry.cancelled = true;
        this.#liveQueued = Math.max(0, this.#liveQueued - 1);
        if (isTimeout) this.#timedOut += 1;
        if (entry.timer) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        if (entry.onAbort && signal) {
          signal.removeEventListener('abort', entry.onAbort);
          entry.onAbort = null;
        }
        this.#compact();
        reject(err);
      };

      const waitMs = Number(timeoutMs);
      if (Number.isFinite(waitMs) && waitMs > 0) {
        entry.timer = setTimeout(() => {
          cancel(new SemaphoreTimeoutError(`Semaphore acquire timed out after ${waitMs}ms`), true);
        }, waitMs);
        entry.timer.unref?.();
      }
      if (signal && typeof signal.addEventListener === 'function') {
        entry.onAbort = () => cancel(signal.reason ?? new Error('ABORTED'), false);
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }

      this.#waiters.push(entry);
      this.#liveQueued += 1;
    });
  }

  #makeRelease() {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#inFlight = Math.max(0, this.#inFlight - 1);
      while (this.#head < this.#waiters.length) {
        const entry = this.#waiters[this.#head];
        this.#waiters[this.#head] = undefined;
        this.#head += 1;
        if (!entry || entry.cancelled) continue;
        this.#liveQueued = Math.max(0, this.#liveQueued - 1);
        this.#compact();
        entry.grant();
        return;
      }
      if (this.#head >= this.#waiters.length) {
        this.#waiters = [];
        this.#head = 0;
        this.#liveQueued = 0;
      }
    };
  }

  async run(fn, opts = undefined) {
    if (typeof fn !== 'function') {
      throw new TypeError('Semaphore.run requires a function');
    }
    const release = await this.acquire(opts);
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

export const WORKER_LANES = Object.freeze({
  critical: Object.freeze({
    name: 'critical',
    weight: 8,
    poolMax: 4,
    concurrency: 4,
    maxQueued: 4,
    timeoutMs: 30_000,
    innerLimits: Object.freeze({ email: 4, push: 4, webhook: 4 }),
  }),
  default: Object.freeze({
    name: 'default',
    weight: 5,
    poolMax: 4,
    concurrency: 4,
    maxQueued: 4,
    timeoutMs: 30_000,
    innerLimits: Object.freeze({}),
  }),
  media: Object.freeze({
    name: 'media',
    weight: 3,
    poolMax: 2,
    concurrency: 2,
    maxQueued: 2,
    timeoutMs: 60_000,
    innerLimits: Object.freeze({ media: 2, clamav: 1 }),
  }),
  export: Object.freeze({
    name: 'export',
    weight: 2,
    poolMax: 2,
    concurrency: 1,
    maxQueued: 1,
    timeoutMs: 60_000,
    innerLimits: Object.freeze({ export: 1 }),
  }),
  maintenance: Object.freeze({
    name: 'maintenance',
    weight: 1,
    poolMax: 2,
    concurrency: 1,
    maxQueued: 1,
    timeoutMs: 60_000,
    innerLimits: Object.freeze({}),
  }),
});

export const LEGACY_TASK_METADATA = Object.freeze({
  email: Object.freeze({ lane: 'critical', semaphoreKey: 'email', sourceTable: 'mf_platform.outbox_event' }),
  push: Object.freeze({ lane: 'critical', semaphoreKey: 'push', sourceTable: 'mf_hiring.web_push_delivery' }),
  webhook: Object.freeze({ lane: 'critical', semaphoreKey: 'webhook', sourceTable: 'mf_platform.outbound_webhook_delivery' }),
  'rel-me': Object.freeze({ lane: 'default', semaphoreKey: null, sourceTable: 'mf_profile.verified_link' }),
  'scheduled-post': Object.freeze({ lane: 'default', semaphoreKey: null, sourceTable: 'mf_community.scheduled_post' }),
  'podcast-ingest': Object.freeze({ lane: 'default', semaphoreKey: null, sourceTable: 'mf_events.podcast_show' }),
  upload: Object.freeze({ lane: 'media', semaphoreKey: 'clamav', sourceTable: 'mf_uploads.media_object' }),
  'rich-media': Object.freeze({ lane: 'media', semaphoreKey: 'media', sourceTable: 'mf_uploads.media_metadata' }),
  compliance: Object.freeze({ lane: 'export', semaphoreKey: 'export', sourceTable: 'mf_governance.compliance_export_job' }),
  'burn-posts': Object.freeze({ lane: 'maintenance', semaphoreKey: null, sourceTable: 'mf_community.post' }),
  polls: Object.freeze({ lane: 'maintenance', semaphoreKey: null, sourceTable: 'mf_community.poll' }),
  safelink: Object.freeze({ lane: 'maintenance', semaphoreKey: null, sourceTable: 'mf_platform.safelink_cursor' }),
  'catalog-ingest': Object.freeze({ lane: 'maintenance', semaphoreKey: null, sourceTable: 'mf_events.catalog_ingest' }),
});

const NON_TERMINAL_STATUSES = new Set([
  'IDLE',
  'EMPTY',
  'PENDING_SCAN',
  'PENDING',
  'RETRIED',
  'SKIPPED',
  'SENT',
  'SUPPRESSED',
  'CLEARED',
  'VERIFIED',
  'READY',
  'SUCCEEDED',
  'DISCARDED',
  'SKIPPED_LICENSE_DISABLED',
  'THROTTLED_HOURLY',
  'STALE_CLAIM',
]);

function extractSourceIdFromResult(result) {
  const candidates = [
    result.objectId,
    result.mediaId,
    result.eventId,
    result.deliveryId,
    result.linkId,
    result.scheduledPostId,
    result.jobId,
    result.showId,
    result.id,
  ];
  for (const val of candidates) {
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return null;
}

export function isTerminalFailureStatus(rawStatus) {
  const status = String(rawStatus ?? '').trim();
  if (!status) return false;
  const upper = status.toUpperCase();
  if (NON_TERMINAL_STATUSES.has(upper)) return false;
  if (
    upper === 'POISON' ||
    upper === 'FAILED' ||
    upper === 'BLOCKED_SSRF' ||
    upper === 'INTEGRITY_MISMATCH' ||
    upper === 'QUARANTINED_MALWARE' ||
    upper.startsWith('REJECTED_')
  ) {
    return true;
  }
  return false;
}

export function classifyTerminalWorkerResult(result) {
  if (!result || typeof result !== 'object') {
    return { terminal: false };
  }
  if (result.processed === false) {
    return { terminal: false };
  }
  const rawStatus = typeof result.status === 'string' ? result.status.trim() : '';
  if (!isTerminalFailureStatus(rawStatus)) {
    return { terminal: false };
  }
  const sourceId = extractSourceIdFromResult(result);
  const wasClaimed = result.processed === true || sourceId !== null;
  if (!wasClaimed) {
    return { terminal: false };
  }
  const errorCode = String(result.errorCode || result.reason || result.error || rawStatus)
    .trim()
    .slice(0, 120) || rawStatus;
  const errorMessage = String(result.error || result.reason || result.errorCode || rawStatus).slice(0, 1000);
  return {
    terminal: true,
    status: rawStatus,
    sourceId,
    errorCode,
    errorMessage,
    attempts: Number.isFinite(Number(result.attempts)) ? Math.max(1, Math.trunc(Number(result.attempts))) : 1,
  };
}

const BUDGET_CAPPED_SYM = Symbol.for('manfund.connectionBudgetCapped');
const BUDGET_MAX_TOTAL_SYM = Symbol.for('manfund.connectionBudgetMaxTotal');

/**
 * Caps total PostgreSQL pool connections across lanes and worker processes.
 * Preserves at least 1 connection per lane; throws if budget cannot fit all lanes.
 */
export function computeConnectionBudget(
  laneConfigs,
  { processCount = 1, maxTotalConnections = null } = {},
) {
  const safeProc = Number.isFinite(Number(processCount)) && Number(processCount) >= 1
    ? Math.trunc(Number(processCount))
    : 1;
  const names = Object.keys(laneConfigs ?? {});
  const perProcessRequested = names.reduce((sum, k) => sum + Math.max(1, Math.trunc(Number(laneConfigs[k]?.poolMax ?? 1))), 0);
  const capIsUnset =
    maxTotalConnections === null ||
    maxTotalConnections === undefined ||
    String(maxTotalConnections).trim() === '';
  const capRaw = capIsUnset ? null : Number(maxTotalConnections);
  if (capRaw !== null && (!Number.isFinite(capRaw) || capRaw <= 0)) {
    throw new RangeError(`INVALID_WORKER_MAX_TOTAL_CONNECTIONS: expected positive integer, got ${String(maxTotalConnections)}`);
  }
  if (capRaw === null) {
    return {
      processCount: safeProc,
      maxTotalConnections: null,
      perProcessBudget: perProcessRequested,
      perProcessAllocated: perProcessRequested,
      totalAllocated: perProcessRequested * safeProc,
      capped: false,
      lanePoolMax: Object.fromEntries(names.map((k) => [k, Math.max(1, Math.trunc(Number(laneConfigs[k]?.poolMax ?? 1)))])),
    };
  }
  const totalCap = Math.trunc(capRaw);
  const perProcessBudget = Math.floor(totalCap / safeProc);
  if (perProcessBudget < names.length) {
    throw new RangeError(
      `WORKER_CONNECTION_CAP_TOO_LOW: maxTotalConnections=${totalCap} across ${safeProc} process(es) cannot allocate 1 connection to each of ${names.length} lanes`,
    );
  }
  const allocated = Object.fromEntries(
    names.map((k) => [k, Math.max(1, Math.trunc(Number(laneConfigs[k]?.poolMax ?? 1)))]),
  );
  let sum = Object.values(allocated).reduce((a, b) => a + b, 0);
  let capped = false;
  if (sum > perProcessBudget) {
    capped = true;
    // Shrink lowest-weight lanes first while preserving weight ordering and >= 1 per lane.
    const sortedAsc = [...names].sort((a, b) => Number(laneConfigs[a]?.weight ?? 1) - Number(laneConfigs[b]?.weight ?? 1));
    while (sum > perProcessBudget) {
      let reduced = false;
      for (const name of sortedAsc) {
        if (sum <= perProcessBudget) break;
        if (allocated[name] > 1) {
          allocated[name] -= 1;
          sum -= 1;
          reduced = true;
        }
      }
      if (!reduced) break;
    }
  }
  return {
    processCount: safeProc,
    maxTotalConnections: totalCap,
    perProcessBudget,
    perProcessAllocated: sum,
    totalAllocated: sum * safeProc,
    capped,
    lanePoolMax: allocated,
  };
}

export function resolveLaneConfigs(env = process.env) {
  const rawMediaConc = Number(env?.WORKER_MEDIA_CONCURRENCY ?? 2);
  const mediaConc = Number.isFinite(rawMediaConc)
    ? Math.min(2, Math.max(1, Math.trunc(rawMediaConc)))
    : 2;
  const rawTaskTimeout = Number(env?.WORKER_TASK_TIMEOUT_MS ?? 0);
  const timeoutOverride = Number.isFinite(rawTaskTimeout) && rawTaskTimeout > 0 ? Math.trunc(rawTaskTimeout) : null;
  const rawMaxQueued = Number(env?.WORKER_MAX_QUEUED_PER_LANE ?? -1);
  const maxQueuedOverride = Number.isFinite(rawMaxQueued) && rawMaxQueued >= 0 ? Math.trunc(rawMaxQueued) : null;

  const base = {
    critical: {
      ...WORKER_LANES.critical,
      maxQueued: maxQueuedOverride ?? WORKER_LANES.critical.maxQueued,
      timeoutMs: timeoutOverride ?? WORKER_LANES.critical.timeoutMs,
      innerLimits: { ...WORKER_LANES.critical.innerLimits },
    },
    default: {
      ...WORKER_LANES.default,
      maxQueued: maxQueuedOverride ?? WORKER_LANES.default.maxQueued,
      timeoutMs: timeoutOverride ?? WORKER_LANES.default.timeoutMs,
      innerLimits: { ...WORKER_LANES.default.innerLimits },
    },
    media: {
      ...WORKER_LANES.media,
      concurrency: mediaConc,
      maxQueued: maxQueuedOverride ?? mediaConc,
      timeoutMs: timeoutOverride ?? WORKER_LANES.media.timeoutMs,
      innerLimits: { media: mediaConc, clamav: 1 },
    },
    export: {
      ...WORKER_LANES.export,
      maxQueued: maxQueuedOverride ?? WORKER_LANES.export.maxQueued,
      timeoutMs: timeoutOverride ?? WORKER_LANES.export.timeoutMs,
      innerLimits: { ...WORKER_LANES.export.innerLimits },
    },
    maintenance: {
      ...WORKER_LANES.maintenance,
      maxQueued: maxQueuedOverride ?? WORKER_LANES.maintenance.maxQueued,
      timeoutMs: timeoutOverride ?? WORKER_LANES.maintenance.timeoutMs,
      innerLimits: { ...WORKER_LANES.maintenance.innerLimits },
    },
  };

  const budget = computeConnectionBudget(base, {
    processCount: env?.WORKER_PROCESS_COUNT ?? 1,
    maxTotalConnections: env?.WORKER_MAX_TOTAL_CONNECTIONS ?? null,
  });
  for (const [laneName, poolMax] of Object.entries(budget.lanePoolMax)) {
    base[laneName].poolMax = poolMax;
  }
  Object.defineProperty(base, BUDGET_CAPPED_SYM, { value: budget.capped, enumerable: false });
  Object.defineProperty(base, BUDGET_MAX_TOTAL_SYM, { value: budget.maxTotalConnections, enumerable: false });
  return base;
}

function makeLaneMetrics() {
  return {
    executed: 0,
    completed: 0,
    failed: 0,
    rejected: 0,
    coalesced: 0,
    timedOut: 0,
    lastCompletedAt: null,
    queueDepth: null,
    oldestPendingAgeSeconds: null,
  };
}

function isPoolCapable(pool) {
  return Boolean(pool && (typeof pool.connect === 'function' || typeof pool.query === 'function'));
}

export class WeightedLaneScheduler {
  #workerId;
  #host;
  #pid;
  #laneConfigs;
  #connectionBudget;
  #lanePools;
  #laneSemaphores = new Map();
  #innerSemaphores = new Map();
  #tasksByLane = new Map();
  #laneMetrics = new Map();
  #wrrWeights = new Map();
  #jobHandlers;
  #jobHandlerMeta = {};
  #enablePgQueue;
  #pollMs;
  #heartbeatMs;
  #leaseSeconds;
  #taskTimeoutMs;
  #logger;
  #recordDlqFn;
  #upsertHeartbeatFn;
  #claimJobFn;
  #completeJobFn;
  #failJobFn;
  #queueDepthProvider;
  #onError;
  #onBacklogAlert;
  #tracer;
  #backlogWarnDepth;
  #backlogCriticalDepth;
  #backlogWarnAgeSeconds;
  #backlogCriticalAgeSeconds;

  #started = false;
  #draining = false;
  #stopped = false;
  #stopTimedOut = false;
  #pollTimer = null;
  #heartbeatTimer = null;
  #activeEntries = new Map();
  #lingeringEntries = new Map();
  #trackedPromises = new WeakSet();
  #inFlightTasks = new Set();
  #inFlightQueueLanes = new Map();
  #inFlight = 0;

  // J22: separate live current health (per-source active errors) from historical error record
  #activeErrors = new Map();
  #currentError = null;
  #lastError = null;
  #lastErrorAt = null;
  #lastErrorCode = null;
  #consecutiveFailures = 0;

  // J22: distinguish unknown queueDepth (null) from genuinely empty (0)
  #queueDepth = null;
  #queueDepthKnown = false;
  #queueDepthUpdatedAt = null;
  #queueDepthError = null;
  #queueDepthByLane = {};
  #oldestPendingAgeSecondsByLane = {};
  #backlogAlerts = [];
  #lastAlertSignature = '';
  #timedOutWork = [];

  #stats = {
    ticks: 0,
    tasksExecuted: 0,
    tasksCompleted: 0,
    tasksFailed: 0,
    tasksCoalesced: 0,
    tasksRejected: 0,
    tasksTimedOut: 0,
    dlqEscalations: 0,
    queueJobsClaimed: 0,
    queueJobsCompleted: 0,
    queueJobsFailed: 0,
    queuePollsCoalesced: 0,
  };

  constructor({
    workerId = `worker-${os.hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`,
    host = os.hostname(),
    pid = process.pid,
    env = process.env,
    lanes = null,
    lanePools = {},
    defaultPool = null,
    tasks = [],
    jobHandlers = {},
    enablePgQueue = true,
    pollMs = 5000,
    heartbeatMs = 15_000,
    leaseSeconds = 60,
    taskTimeoutMs = 30_000,
    maxQueuedPerLane = null,
    maxTotalConnections = null,
    processCount = 1,
    backlogWarnDepth = 10,
    backlogCriticalDepth = 100,
    backlogWarnAgeSeconds = 60,
    backlogCriticalAgeSeconds = 300,
    queueDepthProvider = null,
    logger = null,
    recordDlqFn = recordDlq,
    upsertHeartbeatFn = upsertHeartbeat,
    claimJobFn = claimNextJob,
    completeJobFn = completeJob,
    failJobFn = failJob,
    onError = null,
    onBacklogAlert = null,
    tracer = sharedTracer,
  } = {}) {
    this.#workerId = String(workerId);
    this.#host = String(host || os.hostname());
    this.#pid = Number.isFinite(Number(pid)) ? Math.trunc(Number(pid)) : process.pid;
    this.#laneConfigs = lanes ?? resolveLaneConfigs(env);
    const computedBudget = computeConnectionBudget(this.#laneConfigs, {
      processCount: maxTotalConnections !== null ? processCount : (env?.WORKER_PROCESS_COUNT ?? processCount),
      maxTotalConnections: maxTotalConnections ?? env?.WORKER_MAX_TOTAL_CONNECTIONS ?? null,
    });
    if (this.#laneConfigs?.[BUDGET_CAPPED_SYM] && computedBudget.maxTotalConnections === this.#laneConfigs[BUDGET_MAX_TOTAL_SYM]) {
      computedBudget.capped = true;
    }
    this.#connectionBudget = computedBudget;
    this.#jobHandlers = {};
    this.#jobHandlerMeta = {};
    if (jobHandlers && typeof jobHandlers === 'object') {
      for (const [jobType, entry] of Object.entries(jobHandlers)) {
        this.#jobHandlers[jobType] = entry;
        if (entry && typeof entry === 'object' && typeof entry.run === 'function') {
          this.#jobHandlerMeta[jobType] = {
            mode: entry.mode === 'wakeup' ? 'wakeup' : 'job-specific',
            sourceTable: entry.sourceTable ?? null,
            description: entry.description ?? '',
          };
        } else if (typeof entry === 'function') {
          this.#jobHandlerMeta[jobType] = {
            mode: 'job-specific',
            sourceTable: null,
            description: '',
          };
        }
      }
    }

    this.#enablePgQueue = Boolean(enablePgQueue);
    this.#pollMs = Number.isFinite(Number(pollMs)) ? Math.min(60_000, Math.max(25, Math.trunc(Number(pollMs)))) : 5000;
    this.#heartbeatMs = Number.isFinite(Number(heartbeatMs)) ? Math.max(50, Math.trunc(Number(heartbeatMs))) : 15_000;
    this.#leaseSeconds = Number.isFinite(Number(leaseSeconds)) ? Math.max(5, Math.trunc(Number(leaseSeconds))) : 60;
    this.#taskTimeoutMs = Number.isFinite(Number(taskTimeoutMs)) && Number(taskTimeoutMs) > 0
      ? Math.trunc(Number(taskTimeoutMs))
      : 30_000;
    this.#backlogWarnDepth = Number.isFinite(Number(backlogWarnDepth)) ? Math.max(1, Math.trunc(Number(backlogWarnDepth))) : 10;
    this.#backlogCriticalDepth = Number.isFinite(Number(backlogCriticalDepth))
      ? Math.max(this.#backlogWarnDepth, Math.trunc(Number(backlogCriticalDepth)))
      : 100;
    this.#backlogWarnAgeSeconds = Number.isFinite(Number(backlogWarnAgeSeconds)) ? Math.max(1, Number(backlogWarnAgeSeconds)) : 60;
    this.#backlogCriticalAgeSeconds = Number.isFinite(Number(backlogCriticalAgeSeconds))
      ? Math.max(this.#backlogWarnAgeSeconds, Number(backlogCriticalAgeSeconds))
      : 300;
    this.#queueDepthProvider = typeof queueDepthProvider === 'function' ? queueDepthProvider : null;
    this.#logger = logger ?? createLogger({
      service: 'worker-scheduler',
      sink: (line) => process.stderr.write(`${line}\n`),
    });
    this.#recordDlqFn = recordDlqFn;
    this.#upsertHeartbeatFn = upsertHeartbeatFn;
    this.#claimJobFn = claimJobFn;
    this.#completeJobFn = completeJobFn;
    this.#failJobFn = failJobFn;
    this.#onError = typeof onError === 'function' ? onError : null;
    this.#onBacklogAlert = typeof onBacklogAlert === 'function' ? onBacklogAlert : null;
    this.#tracer = tracer ?? sharedTracer;

    this.#lanePools = new Map();
    for (const [laneName, cfg] of Object.entries(this.#laneConfigs)) {
      const pool = lanePools?.[laneName] ?? defaultPool ?? null;
      if (pool) {
        this.#lanePools.set(laneName, pool);
      }
      const laneConc = Math.max(1, Math.trunc(Number(cfg.concurrency ?? 1)));
      const laneMaxQueued = maxQueuedPerLane !== null && maxQueuedPerLane !== undefined
        ? Math.max(0, Math.trunc(Number(maxQueuedPerLane)))
        : (Number.isInteger(cfg.maxQueued) && cfg.maxQueued >= 0 ? cfg.maxQueued : laneConc);
      const laneTimeoutMs = Number.isFinite(Number(cfg.timeoutMs)) && Number(cfg.timeoutMs) > 0
        ? Math.trunc(Number(cfg.timeoutMs))
        : this.#taskTimeoutMs;
      this.#laneSemaphores.set(laneName, new Semaphore(laneConc, { maxQueued: laneMaxQueued, timeoutMs: laneTimeoutMs }));
      this.#tasksByLane.set(laneName, []);
      this.#laneMetrics.set(laneName, makeLaneMetrics());
      this.#wrrWeights.set(laneName, 0);
      this.#inFlightQueueLanes.set(laneName, 0);
      const innerMap = new Map();
      for (const [semKey, maxConc] of Object.entries(cfg.innerLimits ?? {})) {
        const innerConc = Math.max(1, Math.trunc(Number(maxConc)));
        innerMap.set(semKey, new Semaphore(innerConc, { maxQueued: laneMaxQueued, timeoutMs: laneTimeoutMs }));
      }
      this.#innerSemaphores.set(laneName, innerMap);
    }

    for (const task of tasks) {
      this.registerTask(task);
    }
  }

  get workerId() {
    return this.#workerId;
  }

  get draining() {
    return this.#draining;
  }

  get stopped() {
    return this.#stopped;
  }

  get stopTimedOut() {
    return this.#stopTimedOut;
  }

  get inFlight() {
    return this.#inFlight;
  }

  get connectionBudget() {
    return this.#connectionBudget;
  }

  registerTask(task) {
    if (!task || typeof task !== 'object' || typeof task.run !== 'function') {
      throw new TypeError('Task must be an object with a run(pool) function');
    }
    const name = String(task.name ?? '').trim();
    if (!name) {
      throw new TypeError('Task must have a non-empty name');
    }
    const meta = LEGACY_TASK_METADATA[name];
    const lane = String(task.lane ?? meta?.lane ?? 'default').trim().toLowerCase();
    if (!this.#laneConfigs[lane]) {
      throw new Error(`INVALID_WORKER_LANE: ${lane}`);
    }
    const semaphoreKey = task.semaphoreKey !== undefined ? task.semaphoreKey : (meta?.semaphoreKey ?? null);
    const sourceTable = String(task.sourceTable ?? meta?.sourceTable ?? `worker_task.${name}`);
    const maxAttempts = Number.isFinite(Number(task.maxAttempts)) ? Math.max(1, Math.trunc(Number(task.maxAttempts))) : 1;
    const timeoutMs = Number.isFinite(Number(task.timeoutMs)) && Number(task.timeoutMs) > 0
      ? Math.trunc(Number(task.timeoutMs))
      : null;

    if (semaphoreKey) {
      const innerMap = this.#innerSemaphores.get(lane);
      if (innerMap && !innerMap.has(semaphoreKey)) {
        const limit = this.#laneConfigs[lane]?.innerLimits?.[semaphoreKey] ?? this.#laneConfigs[lane]?.concurrency ?? 1;
        const laneSem = this.#laneSemaphores.get(lane);
        innerMap.set(semaphoreKey, new Semaphore(limit, { maxQueued: laneSem?.maxQueued ?? limit }));
      }
    }

    this.#tasksByLane.get(lane).push({
      name,
      lane,
      semaphoreKey,
      sourceTable,
      maxAttempts,
      timeoutMs,
      traceContext: task.traceContext ?? null,
      run: task.run,
    });
  }

  getLanePool(laneName) {
    return this.#lanePools.get(laneName) ?? null;
  }

  getLaneSemaphore(laneName) {
    return this.#laneSemaphores.get(laneName) ?? null;
  }

  getInnerSemaphore(laneName, key) {
    return this.#innerSemaphores.get(laneName)?.get(key) ?? null;
  }

  computeHealthStatus() {
    if (this.#stopTimedOut) return 'STOPPED_TIMEOUT';
    if (this.#stopped) return 'STOPPED';
    if (this.#draining) return 'DRAINING';
    if (this.#currentError) return 'DEGRADED';
    return 'READY';
  }

  getStatus() {
    const lanes = {};
    for (const [laneName, sem] of this.#laneSemaphores.entries()) {
      const inner = {};
      for (const [k, s] of (this.#innerSemaphores.get(laneName)?.entries() ?? [])) {
        inner[k] = {
          maxConcurrency: s.maxConcurrency,
          maxQueued: s.maxQueued,
          inFlight: s.inFlight,
          queued: s.queued,
          rejected: s.rejected,
          timedOut: s.timedOut,
        };
      }
      const metrics = this.#laneMetrics.get(laneName) ?? makeLaneMetrics();
      lanes[laneName] = {
        weight: this.#laneConfigs[laneName].weight,
        poolMax: this.#connectionBudget.lanePoolMax[laneName] ?? this.#laneConfigs[laneName].poolMax,
        concurrency: sem.maxConcurrency,
        maxQueued: sem.maxQueued,
        inFlight: sem.inFlight,
        queued: sem.queued,
        rejected: sem.rejected,
        timedOut: sem.timedOut,
        taskCount: (this.#tasksByLane.get(laneName) ?? []).length,
        metrics: { ...metrics },
        innerSemaphores: inner,
      };
    }
    return {
      workerId: this.#workerId,
      host: this.#host,
      pid: this.#pid,
      status: this.computeHealthStatus(),
      started: this.#started,
      draining: this.#draining,
      stopped: this.#stopped,
      stopTimedOut: this.#stopTimedOut,
      timedOutWorkCount: this.#timedOutWork.length,
      timedOutWork: [...this.#timedOutWork],
      inFlight: this.#inFlight,
      currentError: this.#currentError,
      activeErrorCount: this.#activeErrors.size,
      activeErrors: Object.fromEntries(this.#activeErrors.entries()),
      lastError: this.#lastError,
      lastErrorAt: this.#lastErrorAt,
      lastErrorCode: this.#lastErrorCode,
      consecutiveFailures: this.#consecutiveFailures,
      queueDepth: this.#queueDepth,
      queueDepthKnown: this.#queueDepthKnown,
      queueDepthUpdatedAt: this.#queueDepthUpdatedAt,
      queueDepthError: this.#queueDepthError,
      queueDepthByLane: { ...this.#queueDepthByLane },
      oldestPendingAgeSecondsByLane: { ...this.#oldestPendingAgeSecondsByLane },
      backlogAlerts: [...this.#backlogAlerts],
      connectionBudget: { ...this.#connectionBudget, lanePoolMax: { ...this.#connectionBudget.lanePoolMax } },
      jobHandlers: { ...this.#jobHandlerMeta },
      stats: { ...this.#stats },
      lanes,
    };
  }

  /**
   * Smooth weighted round-robin lane selector without starvation.
   */
  selectNextLane(candidates = null) {
    const allowed = Array.isArray(candidates) && candidates.length > 0
      ? candidates.filter((l) => Boolean(this.#laneConfigs[l]))
      : Object.keys(this.#laneConfigs);
    if (allowed.length === 0) return null;

    let totalWeight = 0;
    let bestLane = null;
    let bestScore = -Infinity;

    for (const laneName of allowed) {
      const weight = Math.max(1, Number(this.#laneConfigs[laneName]?.weight ?? 1));
      totalWeight += weight;
      const nextScore = (this.#wrrWeights.get(laneName) ?? 0) + weight;
      this.#wrrWeights.set(laneName, nextScore);
      if (nextScore > bestScore) {
        bestScore = nextScore;
        bestLane = laneName;
      }
    }

    if (bestLane) {
      this.#wrrWeights.set(bestLane, bestScore - totalWeight);
    }
    return bestLane;
  }

  /**
   * Selects a weighted multiset of lane slots for a dispatch cycle so higher-weight
   * lanes receive proportionally more throughput when backlog exists.
   */
  selectWeightedSlots(candidates = null, totalSlots = null) {
    const allowed = Array.isArray(candidates) && candidates.length > 0
      ? candidates.filter((l) => Boolean(this.#laneConfigs[l]))
      : Object.keys(this.#laneConfigs);
    if (allowed.length === 0) return [];
    const count = Number.isInteger(totalSlots) && totalSlots > 0
      ? totalSlots
      : allowed.reduce((sum, l) => sum + Math.max(1, Number(this.#laneConfigs[l]?.weight ?? 1)), 0);
    const slots = [];
    for (let i = 0; i < count; i += 1) {
      const picked = this.selectNextLane(allowed);
      if (picked) slots.push(picked);
    }
    return slots;
  }

  #recordSuccess(laneName, sourceKey = null) {
    if (sourceKey) {
      this.#activeErrors.delete(sourceKey);
    } else if (laneName) {
      for (const [k, v] of this.#activeErrors.entries()) {
        if (v.lane === laneName) this.#activeErrors.delete(k);
      }
    }
    if (this.#activeErrors.size === 0) {
      this.#currentError = null;
      this.#consecutiveFailures = 0;
    } else {
      const latest = [...this.#activeErrors.values()].at(-1);
      this.#currentError = latest?.message ?? null;
    }
    const metrics = this.#laneMetrics.get(laneName);
    if (metrics) {
      metrics.completed += 1;
      metrics.lastCompletedAt = new Date().toISOString();
    }
    this.#stats.tasksCompleted += 1;
  }

  #logError(event, data, err = null, { setCurrent = true, sourceKey = null } = {}) {
    const msg = err ? String(err?.message || err?.code || event) : String(data?.errorMessage || data?.errorCode || event);
    const truncated = msg.slice(0, 500);
    const code = String(data?.errorCode || err?.code || err?.name || event).slice(0, 120);
    const at = new Date().toISOString();
    this.#lastError = truncated;
    this.#lastErrorAt = at;
    this.#lastErrorCode = code;
    if (setCurrent) {
      const key = sourceKey || (data?.lane && data?.jobType ? `task:${data.lane}:${data.jobType}` : (data?.lane ? `lane:${data.lane}` : event));
      this.#activeErrors.delete(key);
      this.#activeErrors.set(key, { message: truncated, code, at, lane: data?.lane ?? null });
      this.#currentError = truncated;
      this.#consecutiveFailures += 1;
    }
    this.#logger.log('error', event, {
      workerId: this.#workerId,
      ...data,
      ...(err ? { error: err } : {}),
    });
    if (this.#onError) {
      try {
        this.#onError({ event, ...data, err });
      } catch (cbErr) {
        this.#logger.log('error', 'worker.onError_callback_failed', { error: cbErr });
      }
    }
  }

  #evaluateBacklogAlerts() {
    const alerts = [];
    if (!this.#queueDepthKnown) {
      if (this.#queueDepthError || this.#enablePgQueue) {
        alerts.push({
          code: 'QUEUE_DEPTH_UNKNOWN',
          severity: 'warning',
          lane: 'all',
          value: null,
          message: this.#queueDepthError || 'Queue depth has not been measured yet',
        });
      }
    } else {
      if (this.#queueDepth >= this.#backlogCriticalDepth) {
        alerts.push({
          code: 'BACKLOG_DEPTH_CRITICAL',
          severity: 'critical',
          lane: 'all',
          value: this.#queueDepth,
          threshold: this.#backlogCriticalDepth,
          message: `Queue depth ${this.#queueDepth} >= critical threshold ${this.#backlogCriticalDepth}`,
        });
      } else if (this.#queueDepth >= this.#backlogWarnDepth) {
        alerts.push({
          code: 'BACKLOG_DEPTH_WARNING',
          severity: 'warning',
          lane: 'all',
          value: this.#queueDepth,
          threshold: this.#backlogWarnDepth,
          message: `Queue depth ${this.#queueDepth} >= warning threshold ${this.#backlogWarnDepth}`,
        });
      }
      for (const [laneName, age] of Object.entries(this.#oldestPendingAgeSecondsByLane)) {
        const numericAge = Number(age ?? 0);
        if (numericAge >= this.#backlogCriticalAgeSeconds) {
          alerts.push({
            code: 'BACKLOG_AGE_CRITICAL',
            severity: 'critical',
            lane: laneName,
            value: numericAge,
            threshold: this.#backlogCriticalAgeSeconds,
            message: `Lane ${laneName} oldest job age ${numericAge}s >= critical threshold ${this.#backlogCriticalAgeSeconds}s`,
          });
        } else if (numericAge >= this.#backlogWarnAgeSeconds) {
          alerts.push({
            code: 'BACKLOG_AGE_WARNING',
            severity: 'warning',
            lane: laneName,
            value: numericAge,
            threshold: this.#backlogWarnAgeSeconds,
            message: `Lane ${laneName} oldest job age ${numericAge}s >= warning threshold ${this.#backlogWarnAgeSeconds}s`,
          });
        }
      }
    }

    this.#backlogAlerts = alerts;
    const signature = alerts.map((a) => `${a.code}:${a.lane}:${a.severity}`).sort().join('|');
    if (signature !== this.#lastAlertSignature) {
      const hadAlerts = Boolean(this.#lastAlertSignature);
      this.#lastAlertSignature = signature;
      if (alerts.length > 0) {
        this.#logger.log('warn', 'worker.backlog.alert', {
          workerId: this.#workerId,
          queueDepth: this.#queueDepth,
          alerts,
        });
        this.#onBacklogAlert?.({ workerId: this.#workerId, status: 'ALERT', queueDepth: this.#queueDepth, alerts });
      } else if (hadAlerts) {
        this.#logger.log('info', 'worker.backlog.cleared', {
          workerId: this.#workerId,
          queueDepth: this.#queueDepth,
        });
        this.#onBacklogAlert?.({ workerId: this.#workerId, status: 'CLEARED', queueDepth: this.#queueDepth, alerts: [] });
      }
    }
    return alerts;
  }

  async refreshQueueDepth() {
    let provider = this.#queueDepthProvider;
    if (!provider && this.#enablePgQueue) {
      const pool = this.getLanePool('default') ?? this.getLanePool('critical') ?? [...this.#lanePools.values()][0] ?? null;
      if (isPoolCapable(pool)) {
        provider = () => getWorkerQueueMetrics(pool);
      }
    }
    if (!provider) {
      this.#queueDepth = null;
      this.#queueDepthKnown = false;
      this.#queueDepthError = null;
      this.#evaluateBacklogAlerts();
      return { known: false, total: null, byLane: {}, oldestPendingAgeSecondsByLane: {} };
    }
    try {
      const snapshot = await provider();
      if (!snapshot || typeof snapshot !== 'object' || snapshot.total === null || snapshot.total === undefined || !Number.isFinite(Number(snapshot.total))) {
        throw new Error('QUEUE_DEPTH_VALUE_INVALID');
      }
      const total = Math.max(0, Math.trunc(Number(snapshot.total)));
      const byLane = snapshot.byLane && typeof snapshot.byLane === 'object' ? { ...snapshot.byLane } : {};
      const oldest = snapshot.oldestPendingAgeSecondsByLane && typeof snapshot.oldestPendingAgeSecondsByLane === 'object'
        ? { ...snapshot.oldestPendingAgeSecondsByLane }
        : {};
      this.#queueDepth = total;
      this.#queueDepthKnown = true;
      this.#queueDepthUpdatedAt = new Date().toISOString();
      this.#queueDepthError = null;
      this.#queueDepthByLane = byLane;
      this.#oldestPendingAgeSecondsByLane = oldest;
      for (const [laneName, metrics] of this.#laneMetrics.entries()) {
        metrics.queueDepth = byLane[laneName] !== undefined ? Number(byLane[laneName]) : null;
        metrics.oldestPendingAgeSeconds = oldest[laneName] !== undefined ? Number(oldest[laneName]) : null;
      }
      this.#evaluateBacklogAlerts();
      return { known: true, total, byLane, oldestPendingAgeSecondsByLane: oldest };
    } catch (err) {
      this.#queueDepth = null;
      this.#queueDepthKnown = false;
      this.#queueDepthError = String(err?.message || err?.code || 'QUEUE_DEPTH_QUERY_FAILED').slice(0, 200);
      this.#logger.log('warn', 'worker.queue_depth.unknown', {
        workerId: this.#workerId,
        error: err,
      });
      this.#evaluateBacklogAlerts();
      return { known: false, total: null, byLane: {}, oldestPendingAgeSecondsByLane: {}, error: this.#queueDepthError };
    }
  }

  async #escalateToDlq({ pool, lane, jobType, sourceTable, sourceId, payload, errorCode, errorMessage, attempts }) {
    if (!pool || typeof this.#recordDlqFn !== 'function') return null;
    if (this.#recordDlqFn === recordDlq && !isPoolCapable(pool)) return null;
    try {
      const dlqRow = await this.#recordDlqFn(pool, {
        lane,
        jobType,
        sourceTable,
        sourceId,
        payload: payload ?? {},
        errorCode,
        errorMessage,
        attempts,
      });
      this.#stats.dlqEscalations += 1;
      this.#logger.log('warn', 'worker.dlq.recorded', {
        workerId: this.#workerId,
        lane,
        jobType,
        sourceTable,
        sourceId,
        errorCode,
      });
      return dlqRow;
    } catch (dlqErr) {
      this.#logError('worker.dlq.record_failed', {
        lane,
        jobType,
        sourceTable,
        sourceId,
      }, dlqErr, { setCurrent: false });
      return null;
    }
  }

  async #runWithTimeout(label, timeoutMs, fn, { onLingering = null } = {}) {
    const ms = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Math.trunc(Number(timeoutMs)) : 0;
    const ac = new AbortController();
    if (ms <= 0) {
      return await fn(ac.signal);
    }
    let timer;
    let settled = false;
    const workPromise = Promise.resolve().then(() => fn(ac.signal));
    // Attach rejection handler on derived promise so late rejections never emit unhandledRejection.
    workPromise.then(() => { settled = true; }, () => { settled = true; });
    try {
      return await Promise.race([
        workPromise,
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            if (!settled) {
              const lingerId = randomUUID();
              this.#lingeringEntries.set(lingerId, {
                id: lingerId,
                label: `lingering:${label}`,
                startedAt: new Date().toISOString(),
                promise: workPromise,
              });
              const cleanupLinger = () => {
                this.#lingeringEntries.delete(lingerId);
              };
              workPromise.then(cleanupLinger, cleanupLinger);
              if (typeof onLingering === 'function') {
                onLingering(workPromise);
              }
            }
            const err = new WorkerTaskTimeoutError(label, ms);
            ac.abort(err);
            reject(err);
          }, ms);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async #executeWithSemaphores(laneName, semaphoreKey, fn) {
    const laneSem = this.#laneSemaphores.get(laneName);
    const innerSem = semaphoreKey ? this.#innerSemaphores.get(laneName)?.get(semaphoreKey) : null;
    const laneMetrics = this.#laneMetrics.get(laneName);
    const runTracked = async () => {
      this.#inFlight += 1;
      try {
        return await fn();
      } finally {
        this.#inFlight = Math.max(0, this.#inFlight - 1);
      }
    };
    try {
      if (laneSem && innerSem) {
        return await laneSem.run(() => innerSem.run(runTracked));
      }
      if (laneSem) {
        return await laneSem.run(runTracked);
      }
      if (innerSem) {
        return await innerSem.run(runTracked);
      }
      return await runTracked();
    } catch (err) {
      if (err?.code === 'SEMAPHORE_QUEUE_FULL') {
        this.#stats.tasksRejected += 1;
        if (laneMetrics) laneMetrics.rejected += 1;
        this.#logger.log('warn', 'worker.backpressure.rejected', {
          workerId: this.#workerId,
          lane: laneName,
          semaphoreKey,
        });
      }
      throw err;
    }
  }

  async runTask(task) {
    if (this.#draining || this.#stopped) {
      return { executed: false, skipped: true, reason: 'DRAINING' };
    }
    const pool = this.getLanePool(task.lane);
    if (!pool) {
      this.#logError('worker.task.missing_pool', { lane: task.lane, jobType: task.name });
      return { executed: false, reason: 'MISSING_LANE_POOL' };
    }
    const taskKey = `${task.lane}:${task.name}`;
    if (this.#inFlightTasks.has(taskKey)) {
      this.#stats.tasksCoalesced += 1;
      const metrics = this.#laneMetrics.get(task.lane);
      if (metrics) metrics.coalesced += 1;
      return { executed: false, coalesced: true, reason: 'TASK_ALREADY_IN_FLIGHT' };
    }
    this.#inFlightTasks.add(taskKey);
    const timeoutMs = task.timeoutMs ?? this.#laneConfigs[task.lane]?.timeoutMs ?? this.#taskTimeoutMs;
    const laneMetrics = this.#laneMetrics.get(task.lane);
    const sourceKey = `task:${taskKey}`;
    let lingeringPromise = null;

    const executePromise = (async () => {
      const taskTraceCtx = task.traceContext ?? createTraceContext({});
      const span = this.#tracer?.startSpan?.('worker.task.run', {
        traceContext: taskTraceCtx,
        kind: 5,
        attributes: {
          'worker.id': this.#workerId,
          'worker.lane': task.lane,
          'worker.task': task.name,
        },
      });
      let spanClosed = false;
      const closeSpan = (code, message = '') => {
        if (!spanClosed && span?.end) {
          spanClosed = true;
          span.end({ code, message });
        }
      };
      try {
        return await this.#executeWithSemaphores(task.lane, task.semaphoreKey, async () => {
          this.#stats.tasksExecuted += 1;
          if (laneMetrics) laneMetrics.executed += 1;
          try {
            const result = await this.#runWithTimeout(
              taskKey,
              timeoutMs,
              (signal) => task.run(pool, { signal, traceContext: taskTraceCtx }),
              { onLingering: (p) => { lingeringPromise = p; } },
            );
            const terminal = classifyTerminalWorkerResult(result);
            if (terminal.terminal) {
              closeSpan(2, terminal.errorCode || terminal.status || 'TERMINAL_STATUS');
              this.#stats.tasksFailed += 1;
              if (laneMetrics) laneMetrics.failed += 1;
              this.#logger.log('warn', 'worker.task.terminal_status', {
                workerId: this.#workerId,
                lane: task.lane,
                jobType: task.name,
                status: terminal.status,
                sourceId: terminal.sourceId,
                errorCode: terminal.errorCode,
              });
              await this.#escalateToDlq({
                pool,
                lane: task.lane,
                jobType: task.name,
                sourceTable: task.sourceTable,
                sourceId: terminal.sourceId ?? `${task.name}:${randomUUID()}`,
                payload: result,
                errorCode: terminal.errorCode,
                errorMessage: terminal.errorMessage,
                attempts: terminal.attempts,
              });
            } else {
              closeSpan(1);
              this.#recordSuccess(task.lane, sourceKey);
            }
            return result;
          } catch (err) {
            closeSpan(2, String(err?.code || err?.name || 'WORKER_TASK_ERROR'));
            this.#stats.tasksFailed += 1;
            if (laneMetrics) laneMetrics.failed += 1;
            const isTimeout = err?.code === 'WORKER_TASK_TIMEOUT';
            if (isTimeout) {
              this.#stats.tasksTimedOut += 1;
              if (laneMetrics) laneMetrics.timedOut += 1;
            }
            const errorCode = String(err?.code || err?.name || 'WORKER_TASK_ERROR').slice(0, 120);
            const errorMessage = String(err?.message || errorCode).slice(0, 1000);
            this.#logError(isTimeout ? 'worker.task.timeout' : 'worker.task.threw', {
              lane: task.lane,
              jobType: task.name,
              errorCode,
              timeoutMs: isTimeout ? timeoutMs : undefined,
            }, err, { sourceKey });
            const sourceId =
              err?.sourceId ??
              err?.jobId ??
              err?.deliveryId ??
              err?.mediaId ??
              err?.objectId ??
              `${task.name}:err:${randomUUID()}`;
            await this.#escalateToDlq({
              pool,
              lane: task.lane,
              jobType: task.name,
              sourceTable: task.sourceTable,
              sourceId: String(sourceId),
              payload: { taskName: task.name, lane: task.lane },
              errorCode,
              errorMessage,
              attempts: task.maxAttempts,
            });
            return { processed: false, status: isTimeout ? 'TIMED_OUT' : 'FAILED', errorCode, errorMessage };
          }
        });
      } catch (err) {
        closeSpan(2, String(err?.code || err?.name || 'WORKER_SEMAPHORE_ERROR'));
        if (err?.code === 'SEMAPHORE_QUEUE_FULL' || err?.code === 'SEMAPHORE_TIMEOUT') {
          return { executed: false, rejected: true, reason: err.code };
        }
        throw err;
      } finally {
        closeSpan(1);
        if (lingeringPromise) {
          // Keep taskKey coalesced until the uncooperative underlying promise actually settles.
          const releaseKey = () => {
            this.#inFlightTasks.delete(taskKey);
          };
          lingeringPromise.then(releaseKey, releaseKey);
        } else {
          this.#inFlightTasks.delete(taskKey);
        }
      }
    })();

    return await this.#trackPromise(sourceKey, executePromise);
  }

  async runQueueJob(laneName) {
    if (this.#draining || this.#stopped) {
      return null;
    }
    if (!this.#enablePgQueue || typeof this.#claimJobFn !== 'function') {
      return null;
    }
    const pool = this.getLanePool(laneName);
    if (!pool) return null;

    const maxActiveForLane = Math.max(1, Math.trunc(Number(this.#laneConfigs[laneName]?.concurrency ?? 1)));
    const activeLanePolls = this.#inFlightQueueLanes.get(laneName) ?? 0;
    if (activeLanePolls >= maxActiveForLane) {
      this.#stats.queuePollsCoalesced += 1;
      const metrics = this.#laneMetrics.get(laneName);
      if (metrics) metrics.coalesced += 1;
      return null;
    }
    this.#inFlightQueueLanes.set(laneName, activeLanePolls + 1);
    const laneMetrics = this.#laneMetrics.get(laneName);
    const timeoutMs = this.#laneConfigs[laneName]?.timeoutMs ?? this.#taskTimeoutMs;
    const queueSourceKey = `queue:${laneName}`;

    const executePromise = (async () => {
      try {
        return await this.#executeWithSemaphores(laneName, null, async () => {
          let job = null;
          try {
            job = await this.#claimJobFn(pool, {
              lane: laneName,
              workerId: this.#workerId,
              leaseSeconds: this.#leaseSeconds,
            });
          } catch (err) {
            this.#logError('worker.pg_queue.claim_failed', { lane: laneName }, err, { sourceKey: `${queueSourceKey}:claim` });
            return null;
          }
          if (!job || !job.id) return null;

          this.#stats.queueJobsClaimed += 1;
          if (laneMetrics) laneMetrics.executed += 1;
          const jobSourceKey = `${queueSourceKey}:${job.job_type}`;
          const handlerEntry = this.#jobHandlers[job.job_type];
          const handlerFn = typeof handlerEntry === 'function' ? handlerEntry : handlerEntry?.run;
          const handlerMode = this.#jobHandlerMeta[job.job_type]?.mode ?? 'job-specific';
          if (typeof handlerFn !== 'function') {
            this.#stats.queueJobsFailed += 1;
            if (laneMetrics) laneMetrics.failed += 1;
            this.#logError('worker.pg_queue.unknown_job_type', {
              lane: laneName,
              jobId: job.id,
              jobType: job.job_type,
            }, null, { sourceKey: jobSourceKey });
            try {
              await this.#failJobFn(pool, {
                jobId: job.id,
                workerId: this.#workerId,
                errorCode: 'UNKNOWN_JOB_TYPE',
                errorMessage: `No handler registered for job_type=${String(job.job_type)}`,
                retryAfterSeconds: null,
              });
              this.#stats.dlqEscalations += 1;
            } catch (failErr) {
              this.#logError('worker.pg_queue.fail_rpc_error', { lane: laneName, jobId: job.id }, failErr, { setCurrent: false });
            }
            return { jobId: job.id, status: 'DEAD', errorCode: 'UNKNOWN_JOB_TYPE' };
          }

          try {
            const result = await this.#runWithTimeout(
              `queue:${laneName}:${job.job_type}:${job.id}`,
              timeoutMs,
              (signal) => handlerFn(job.payload ?? {}, { pool, job, lane: laneName, workerId: this.#workerId, handlerMode, signal }),
            );
            const terminal = classifyTerminalWorkerResult(result);
            if (terminal.terminal) {
              this.#stats.queueJobsFailed += 1;
              if (laneMetrics) laneMetrics.failed += 1;
              const failRes = await this.#failJobFn(pool, {
                jobId: job.id,
                workerId: this.#workerId,
                errorCode: terminal.errorCode,
                errorMessage: terminal.errorMessage,
                retryAfterSeconds: null,
              });
              if (failRes?.dlqId) {
                this.#stats.dlqEscalations += 1;
              }
              return { jobId: job.id, status: failRes?.status ?? 'DEAD', result };
            }
            await this.#completeJobFn(pool, { jobId: job.id, workerId: this.#workerId });
            this.#stats.queueJobsCompleted += 1;
            this.#recordSuccess(laneName, jobSourceKey);
            this.#activeErrors.delete(`${queueSourceKey}:claim`);
            if (this.#activeErrors.size === 0) {
              this.#currentError = null;
              this.#consecutiveFailures = 0;
            }
            return { jobId: job.id, status: 'COMPLETED', handlerMode, result };
          } catch (err) {
            this.#stats.queueJobsFailed += 1;
            if (laneMetrics) laneMetrics.failed += 1;
            const isTimeout = err?.code === 'WORKER_TASK_TIMEOUT';
            if (isTimeout) {
              this.#stats.tasksTimedOut += 1;
              if (laneMetrics) laneMetrics.timedOut += 1;
            }
            const errorCode = String(err?.code || err?.name || 'JOB_HANDLER_ERROR').slice(0, 120);
            const errorMessage = String(err?.message || errorCode).slice(0, 1000);
            const retryable = err?.transient === true || (Number(job.attempts ?? 1) < Number(job.max_attempts ?? 5) && err?.permanent !== true);
            const retryAfterSeconds = retryable
              ? Math.min(3600, 15 * (2 ** Math.max(0, Number(job.attempts ?? 1) - 1)))
              : null;
            this.#logError(isTimeout ? 'worker.pg_queue.job_timeout' : 'worker.pg_queue.job_failed', {
              lane: laneName,
              jobId: job.id,
              jobType: job.job_type,
              errorCode,
            }, err, { sourceKey: jobSourceKey });
            try {
              const failRes = await this.#failJobFn(pool, {
                jobId: job.id,
                workerId: this.#workerId,
                errorCode,
                errorMessage,
                retryAfterSeconds,
              });
              if (failRes?.dlqId) {
                this.#stats.dlqEscalations += 1;
              }
              return { jobId: job.id, status: failRes?.status ?? 'FAILED', errorCode };
            } catch (failErr) {
              this.#logError('worker.pg_queue.fail_rpc_error', { lane: laneName, jobId: job.id }, failErr, { setCurrent: false });
              return { jobId: job.id, status: 'ERROR', errorCode };
            }
          }
        });
      } catch (err) {
        if (err?.code === 'SEMAPHORE_QUEUE_FULL' || err?.code === 'SEMAPHORE_TIMEOUT') {
          return { lane: laneName, rejected: true, reason: err.code };
        }
        throw err;
      } finally {
        this.#inFlightQueueLanes.set(laneName, Math.max(0, (this.#inFlightQueueLanes.get(laneName) ?? 1) - 1));
      }
    })();

    return await this.#trackPromise(queueSourceKey, executePromise);
  }

  #trackPromise(label, promise) {
    if (this.#trackedPromises.has(promise)) return promise;
    this.#trackedPromises.add(promise);
    const id = randomUUID();
    const entry = { id, label, startedAt: new Date().toISOString(), promise };
    this.#activeEntries.set(id, entry);
    const cleanup = () => {
      this.#activeEntries.delete(id);
    };
    promise.then(cleanup, cleanup);
    return promise;
  }

  #dispatchEligibleWork() {
    if (this.#draining || this.#stopped) {
      return { skipped: true, reason: 'DRAINING', work: [], orderedLanes: [] };
    }
    this.#stats.ticks += 1;

    const activeLanes = Object.keys(this.#laneConfigs).filter((laneName) => {
      const hasPool = Boolean(this.getLanePool(laneName));
      const hasTasks = (this.#tasksByLane.get(laneName) ?? []).length > 0;
      const hasQueueHandlers = this.#enablePgQueue && Object.keys(this.#jobHandlers).length > 0;
      return hasPool && (hasTasks || hasQueueHandlers);
    });

    if (activeLanes.length === 0) {
      return { executedLanes: [], work: [] };
    }

    // Smooth WRR orders unique lanes for task wakeup, while weighted slots drive queue throughput.
    const orderedLanes = [];
    const seen = new Set();
    const maxSelections = Math.max(activeLanes.length * 4, 20);
    for (let i = 0; i < maxSelections && seen.size < activeLanes.length; i += 1) {
      const picked = this.selectNextLane(activeLanes);
      if (picked && !seen.has(picked)) {
        seen.add(picked);
        orderedLanes.push(picked);
      }
    }

    const work = [];
    for (const laneName of orderedLanes) {
      if (this.#draining) break;
      const tasks = this.#tasksByLane.get(laneName) ?? [];
      for (const task of tasks) {
        if (this.#draining) break;
        const taskKey = `${task.lane}:${task.name}`;
        if (this.#inFlightTasks.has(taskKey)) {
          this.#stats.tasksCoalesced += 1;
          const metrics = this.#laneMetrics.get(laneName);
          if (metrics) metrics.coalesced += 1;
          continue;
        }
        work.push(this.runTask(task));
      }
    }

    if (this.#enablePgQueue && Object.keys(this.#jobHandlers).length > 0) {
      const queueSlots = this.selectWeightedSlots(activeLanes);
      const laneDispatched = new Map();
      for (const laneName of queueSlots) {
        if (this.#draining) break;
        const sem = this.#laneSemaphores.get(laneName);
        const alreadyActive = (this.#inFlightQueueLanes.get(laneName) ?? 0) + (laneDispatched.get(laneName) ?? 0);
        if (alreadyActive >= (sem?.maxConcurrency ?? 1)) continue;
        laneDispatched.set(laneName, (laneDispatched.get(laneName) ?? 0) + 1);
        work.push(this.runQueueJob(laneName));
      }
    }

    return { executedLanes: orderedLanes, work };
  }

  async runTick() {
    const dispatched = this.#dispatchEligibleWork();
    if (dispatched.skipped) {
      return { skipped: true, reason: dispatched.reason };
    }
    const results = await Promise.all(dispatched.work);
    return { executedLanes: dispatched.executedLanes, results };
  }

  #scheduleNextPoll() {
    if (this.#draining || this.#stopped) return;
    this.#pollTimer = setTimeout(() => {
      this.#pollTimer = null;
      if (this.#draining || this.#stopped) return;
      try {
        // Dispatch without awaiting slow/blocked lanes so critical lanes keep polling.
        this.#dispatchEligibleWork();
      } catch (err) {
        this.#logError('worker.tick.unhandled_error', {}, err);
      } finally {
        this.#scheduleNextPoll();
      }
    }, this.#pollMs);
    this.#pollTimer.unref?.();
  }

  #scheduleNextHeartbeat() {
    if (this.#draining || this.#stopped) return;
    this.#heartbeatTimer = setTimeout(() => {
      this.#heartbeatTimer = null;
      if (this.#draining || this.#stopped) return;
      void this.recordHeartbeat()
        .catch((err) => {
          this.#logError('worker.heartbeat.failed', {}, err, { setCurrent: false });
        })
        .finally(() => {
          this.#scheduleNextHeartbeat();
        });
    }, this.#heartbeatMs);
    this.#heartbeatTimer.unref?.();
  }

  async recordHeartbeat(statusOverride = null) {
    if (typeof this.#upsertHeartbeatFn !== 'function') return null;
    const pool = this.getLanePool('default') ?? this.getLanePool('critical') ?? [...this.#lanePools.values()][0] ?? null;
    if (!pool) return null;
    if (this.#upsertHeartbeatFn === upsertHeartbeat && !isPoolCapable(pool)) return null;

    if (!this.#stopped && !this.#stopTimedOut) {
      await this.refreshQueueDepth();
    } else {
      this.#evaluateBacklogAlerts();
    }

    const status = statusOverride ?? this.computeHealthStatus();
    const metadata = {
      stats: { ...this.#stats },
      lanes: Object.keys(this.#laneConfigs),
      queueDepthKnown: this.#queueDepthKnown,
      queueDepthUpdatedAt: this.#queueDepthUpdatedAt,
      queueDepthError: this.#queueDepthError,
      queueDepthByLane: { ...this.#queueDepthByLane },
      oldestPendingAgeSecondsByLane: { ...this.#oldestPendingAgeSecondsByLane },
      backlogAlerts: [...this.#backlogAlerts],
      currentError: this.#currentError,
      lastErrorAt: this.#lastErrorAt,
      lastErrorCode: this.#lastErrorCode,
      consecutiveFailures: this.#consecutiveFailures,
      stopTimedOut: this.#stopTimedOut,
      timedOutWorkCount: this.#timedOutWork.length,
      timedOutWork: [...this.#timedOutWork],
      connectionBudget: { ...this.#connectionBudget, lanePoolMax: { ...this.#connectionBudget.lanePoolMax } },
    };

    try {
      return await this.#upsertHeartbeatFn(pool, {
        workerId: this.#workerId,
        lane: 'all',
        host: this.#host,
        pid: this.#pid,
        status,
        inFlight: this.#inFlight,
        queueDepth: this.#queueDepthKnown ? this.#queueDepth : null,
        lastError: this.#lastError,
        metadata,
      });
    } catch (err) {
      this.#logError('worker.heartbeat.failed', { status }, err, { setCurrent: false });
      return null;
    }
  }

  start() {
    if (this.#started) return;
    this.#started = true;
    this.#draining = false;
    this.#stopped = false;
    this.#stopTimedOut = false;
    this.#timedOutWork = [];

    void this.recordHeartbeat('STARTING');
    this.#scheduleNextPoll();
    this.#scheduleNextHeartbeat();

    void this.runTick()
      .then(() => this.recordHeartbeat())
      .catch((err) => {
        this.#logError('worker.initial_tick.failed', {}, err);
      });
  }

  async stop({ timeoutMs = 10_000 } = {}) {
    if (this.#stopped) return this.getStatus();
    this.#draining = true;
    if (this.#pollTimer) {
      clearTimeout(this.#pollTimer);
      this.#pollTimer = null;
    }
    if (this.#heartbeatTimer) {
      clearTimeout(this.#heartbeatTimer);
      this.#heartbeatTimer = null;
    }

    await this.recordHeartbeat('DRAINING');

    const allPending = () => [...this.#activeEntries.values(), ...this.#lingeringEntries.values()];
    if (allPending().length > 0) {
      const pending = Promise.allSettled(allPending().map((e) => e.promise));
      if (Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0) {
        let timer;
        await Promise.race([
          pending,
          new Promise((resolve) => {
            timer = setTimeout(resolve, Number(timeoutMs));
          }),
        ]);
        if (timer) clearTimeout(timer);
      } else {
        await pending;
      }
    }

    const remaining = allPending();
    if (remaining.length > 0) {
      // Do NOT signal STOPPED when work is still in flight; clearly report timed-out work.
      this.#stopTimedOut = true;
      this.#stopped = false;
      this.#timedOutWork = remaining.map((e) => ({
        id: e.id,
        label: e.label,
        startedAt: e.startedAt,
      }));
      this.#logger.log('error', 'worker.stop.drain_timeout', {
        workerId: this.#workerId,
        timeoutMs,
        timedOutWorkCount: this.#timedOutWork.length,
        timedOutWork: this.#timedOutWork,
      });
      await this.recordHeartbeat('STOPPED_TIMEOUT');
      return this.getStatus();
    }

    this.#stopTimedOut = false;
    this.#timedOutWork = [];
    this.#stopped = true;
    await this.recordHeartbeat('STOPPED');
    return this.getStatus();
  }
}
