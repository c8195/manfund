export type WorkerLaneName = 'critical' | 'default' | 'media' | 'export' | 'maintenance';
export type WorkerHeartbeatStatus = 'STARTING' | 'READY' | 'DRAINING' | 'STOPPED' | 'STOPPED_TIMEOUT' | 'DEGRADED';

export interface WorkerPgQueryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export interface WorkerPgPoolLike extends WorkerPgQueryable {
  connect?: () => Promise<WorkerPgQueryable & { release: (discard?: boolean) => void }>;
}

export interface EnqueueWorkerJobOptions {
  lane?: WorkerLaneName;
  jobType: string;
  payload?: Record<string, unknown>;
  priority?: number;
  maxAttempts?: number;
  runAfter?: Date | string | null;
  dedupKey?: string | null;
}

export interface WorkerJobRecord {
  id: string;
  lane: WorkerLaneName;
  priority: number;
  job_type: string;
  payload: Record<string, unknown>;
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'DEAD';
  attempts: number;
  max_attempts: number;
  run_after: string;
  lease_until: string | null;
  locked_by: string | null;
  dedup_key: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  deduplicated?: boolean;
}

export interface RecordDlqOptions {
  lane?: WorkerLaneName;
  jobType: string;
  sourceTable: string;
  sourceId: string;
  payload?: Record<string, unknown>;
  errorCode?: string;
  errorMessage?: string;
  attempts?: number;
}

export interface UpsertHeartbeatOptions {
  workerId: string;
  lane?: WorkerLaneName | 'all';
  host?: string;
  pid?: number;
  status?: WorkerHeartbeatStatus;
  inFlight?: number;
  queueDepth?: number | null;
  lastError?: string | null;
  metadata?: Record<string, unknown>;
}

export const VALID_WORKER_LANES: readonly WorkerLaneName[];

export function enqueueJob(
  poolOrClient: WorkerPgPoolLike,
  options: EnqueueWorkerJobOptions,
): Promise<WorkerJobRecord | null>;

export function claimNextJob(
  poolOrClient: WorkerPgPoolLike,
  options: { lane?: WorkerLaneName; workerId: string; leaseSeconds?: number },
): Promise<WorkerJobRecord | null>;

export function completeJob(
  poolOrClient: WorkerPgPoolLike,
  options: { jobId: string; workerId?: string | null },
): Promise<boolean>;

export function failJob(
  poolOrClient: WorkerPgPoolLike,
  options: {
    jobId: string;
    workerId: string;
    errorCode?: string;
    errorMessage?: string;
    retryAfterSeconds?: number | null;
  },
): Promise<{ ok: boolean; id?: string; status: string; attempts?: number; dlqId?: string | null }>;

export function recordDlq(
  poolOrClient: WorkerPgPoolLike,
  options: RecordDlqOptions,
): Promise<Record<string, unknown> | null>;

export function upsertHeartbeat(
  poolOrClient: WorkerPgPoolLike,
  options: UpsertHeartbeatOptions,
): Promise<Record<string, unknown> | null>;

export interface WorkerQueueMetrics {
  collectedAt: string;
  total: number | null;
  byLane: Record<string, number>;
  oldestPendingAgeSecondsByLane: Record<string, number>;
  outboxPending: number;
  outboxProcessing: number;
  outboxUnknown: number;
  outboxOldestAgeSeconds: number;
}

export function getWorkerQueueMetrics(poolOrClient: WorkerPgPoolLike): Promise<WorkerQueueMetrics>;

export function createPgWorkerQueue(poolOrClient: WorkerPgPoolLike): {
  enqueueJob: (options: EnqueueWorkerJobOptions) => Promise<WorkerJobRecord | null>;
  claimNextJob: (options: { lane?: WorkerLaneName; workerId: string; leaseSeconds?: number }) => Promise<WorkerJobRecord | null>;
  completeJob: (options: { jobId: string; workerId?: string | null }) => Promise<boolean>;
  failJob: (options: {
    jobId: string;
    workerId: string;
    errorCode?: string;
    errorMessage?: string;
    retryAfterSeconds?: number | null;
  }) => Promise<{ ok: boolean; id?: string; status: string; attempts?: number; dlqId?: string | null }>;
  recordDlq: (options: RecordDlqOptions) => Promise<Record<string, unknown> | null>;
  upsertHeartbeat: (options: UpsertHeartbeatOptions) => Promise<Record<string, unknown> | null>;
  getWorkerQueueMetrics: () => Promise<WorkerQueueMetrics>;
};
