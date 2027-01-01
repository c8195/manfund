import type { WorkerClient, WorkerPool } from '../uploads/media-worker.mjs';

export interface ComplianceWorkerResult {
  processed: boolean;
  status: 'IDLE' | 'READY' | 'FAILED';
  jobId?: string;
  format?: 'csv' | 'json';
  rowCount?: number;
  retentionDaysApplied?: number;
  artifactSha256?: string;
  error?: string;
}

export function formatComplianceExportArtifact(
  collected?: {
    rows?: Array<Record<string, unknown>>;
    retentionDaysApplied?: number;
    retentionDays?: number;
    retention_days?: number;
    scope?: string;
  },
  format?: string,
): {
  format: 'csv' | 'json';
  rowCount: number;
  retentionDays: number;
  artifactText: string;
  artifactSha256: string;
};

export function processNextComplianceJob(
  poolOrClient: WorkerPool | WorkerClient,
): Promise<ComplianceWorkerResult>;
