import type { WorkerLaneName, WorkerPgPoolLike } from './worker-pg-queue.mjs';

export interface StructuredLogger {
  readonly traceId: string;
  child(childService: string): StructuredLogger;
  log(level: string, event: string, data?: Record<string, unknown>): Record<string, unknown>;
}

export function createLogger(options: {
  service: string;
  traceId?: string;
  knownSecrets?: string[];
  sink?: (line: string) => void;
}): StructuredLogger;

export class SemaphoreQueueFullError extends Error {
  readonly code: 'SEMAPHORE_QUEUE_FULL';
  constructor(message?: string);
}

export class SemaphoreTimeoutError extends Error {
  readonly code: 'SEMAPHORE_TIMEOUT';
  constructor(message?: string);
}

export class WorkerTaskTimeoutError extends Error {
  readonly code: 'WORKER_TASK_TIMEOUT';
  readonly timeoutMs: number;
  constructor(name: string, timeoutMs: number);
}

export interface JobHandlerDescriptor {
  readonly mode: 'wakeup' | 'job-specific';
  readonly sourceTable: string | null;
  readonly description: string;
  readonly run: (
    payload: Record<string, unknown>,
    ctx: { pool: WorkerPgPoolLike; job: Record<string, unknown>; lane: WorkerLaneName; workerId: string; handlerMode?: string; signal?: AbortSignal },
  ) => Promise<unknown>;
}

export function defineWakeupHandler(
  run: JobHandlerDescriptor['run'],
  opts?: { sourceTable?: string | null; description?: string },
): JobHandlerDescriptor;

export function defineJobSpecificHandler(
  run: JobHandlerDescriptor['run'],
  opts?: { description?: string },
): JobHandlerDescriptor;

export class Semaphore {
  constructor(maxConcurrency?: number, opts?: { maxQueued?: number; timeoutMs?: number });
  readonly maxConcurrency: number;
  readonly maxQueued: number;
  readonly inFlight: number;
  readonly queued: number;
  readonly rejected: number;
  readonly timedOut: number;
  readonly available: number;
  acquire(opts?: { timeoutMs?: number; signal?: AbortSignal | null }): Promise<() => void>;
  run<T>(fn: () => Promise<T> | T, opts?: { timeoutMs?: number; signal?: AbortSignal | null }): Promise<T>;
}

export interface WorkerLaneConfig {
  name: WorkerLaneName;
  weight: number;
  poolMax: number;
  concurrency: number;
  maxQueued?: number;
  timeoutMs?: number;
  innerLimits: Record<string, number>;
}

export interface WorkerConnectionBudget {
  processCount: number;
  maxTotalConnections: number | null;
  perProcessBudget: number;
  perProcessAllocated: number;
  totalAllocated: number;
  capped: boolean;
  lanePoolMax: Record<string, number>;
}

export function computeConnectionBudget(
  laneConfigs: Record<string, WorkerLaneConfig>,
  opts?: { processCount?: number | string; maxTotalConnections?: number | string | null },
): WorkerConnectionBudget;

export const WORKER_LANES: Readonly<Record<WorkerLaneName, WorkerLaneConfig>>;

export const LEGACY_TASK_METADATA: Readonly<
  Record<
    string,
    Readonly<{
      lane: WorkerLaneName;
      semaphoreKey: string | null;
      sourceTable: string;
    }>
  >
>;

export interface WorkerTaskDefinition {
  name: string;
  lane?: WorkerLaneName;
  semaphoreKey?: string | null;
  sourceTable?: string;
  maxAttempts?: number;
  timeoutMs?: number;
  run: (pool: WorkerPgPoolLike, ctx?: { signal?: AbortSignal }) => Promise<unknown>;
}

export interface TerminalWorkerClassification {
  terminal: boolean;
  status?: string;
  sourceId?: string | null;
  errorCode?: string;
  errorMessage?: string;
  attempts?: number;
}

export function isTerminalFailureStatus(rawStatus: unknown): boolean;
export function classifyTerminalWorkerResult(result: unknown): TerminalWorkerClassification;
export function resolveLaneConfigs(env?: Record<string, string | undefined>): Record<WorkerLaneName, WorkerLaneConfig>;

export interface WeightedLaneSchedulerOptions {
  workerId?: string;
  host?: string;
  pid?: number;
  env?: Record<string, string | undefined>;
  lanes?: Record<WorkerLaneName, WorkerLaneConfig> | null;
  lanePools?: Partial<Record<WorkerLaneName, WorkerPgPoolLike>>;
  defaultPool?: WorkerPgPoolLike | null;
  tasks?: WorkerTaskDefinition[];
  jobHandlers?: Record<
    string,
    | ((payload: Record<string, unknown>, ctx: { pool: WorkerPgPoolLike; job: Record<string, unknown>; lane: WorkerLaneName; workerId: string; handlerMode?: string; signal?: AbortSignal }) => Promise<unknown>)
    | JobHandlerDescriptor
    | { mode?: 'wakeup' | 'job-specific'; sourceTable?: string | null; description?: string; run: JobHandlerDescriptor['run'] }
  >;
  enablePgQueue?: boolean;
  pollMs?: number;
  heartbeatMs?: number;
  leaseSeconds?: number;
  taskTimeoutMs?: number;
  maxQueuedPerLane?: number | null;
  maxTotalConnections?: number | null;
  processCount?: number;
  backlogWarnDepth?: number;
  backlogCriticalDepth?: number;
  backlogWarnAgeSeconds?: number;
  backlogCriticalAgeSeconds?: number;
  queueDepthProvider?: (() => Promise<{
    total: number | null;
    byLane?: Record<string, number>;
    oldestPendingAgeSecondsByLane?: Record<string, number>;
  }>) | null;
  logger?: {
    log(level: string, event: string, data?: Record<string, unknown>): unknown;
  } | null;
  recordDlqFn?: (pool: WorkerPgPoolLike, opts: Record<string, unknown>) => Promise<unknown>;
  upsertHeartbeatFn?: (pool: WorkerPgPoolLike, opts: Record<string, unknown>) => Promise<unknown>;
  claimJobFn?: (pool: WorkerPgPoolLike, opts: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  completeJobFn?: (pool: WorkerPgPoolLike, opts: Record<string, unknown>) => Promise<boolean>;
  failJobFn?: (pool: WorkerPgPoolLike, opts: Record<string, unknown>) => Promise<Record<string, unknown>>;
  onError?: ((ctx: Record<string, unknown>) => void) | null;
  onBacklogAlert?: ((ctx: Record<string, unknown>) => void) | null;
}

export class WeightedLaneScheduler {
  constructor(options?: WeightedLaneSchedulerOptions);
  readonly workerId: string;
  readonly draining: boolean;
  readonly stopped: boolean;
  readonly stopTimedOut: boolean;
  readonly inFlight: number;
  readonly connectionBudget: WorkerConnectionBudget;
  registerTask(task: WorkerTaskDefinition): void;
  getLanePool(laneName: WorkerLaneName | string): WorkerPgPoolLike | null;
  getLaneSemaphore(laneName: WorkerLaneName | string): Semaphore | null;
  getInnerSemaphore(laneName: WorkerLaneName | string, key: string): Semaphore | null;
  computeHealthStatus(): string;
  getStatus(): Record<string, unknown>;
  selectNextLane(candidates?: string[] | null): WorkerLaneName | null;
  selectWeightedSlots(candidates?: string[] | null, totalSlots?: number | null): WorkerLaneName[];
  refreshQueueDepth(): Promise<{
    known: boolean;
    total: number | null;
    byLane: Record<string, number>;
    oldestPendingAgeSecondsByLane: Record<string, number>;
    error?: string;
  }>;
  runTask(task: WorkerTaskDefinition): Promise<unknown>;
  runQueueJob(laneName: WorkerLaneName | string): Promise<Record<string, unknown> | null>;
  runTick(): Promise<{ executedLanes?: string[]; results?: unknown[]; skipped?: boolean; reason?: string }>;
  recordHeartbeat(statusOverride?: string | null): Promise<unknown>;
  start(): void;
  stop(options?: { timeoutMs?: number }): Promise<Record<string, unknown>>;
}
