import type { MediaProcessingStatus, MediaScanStatus, MediaScannerFn } from './media-processor.mjs';
import type { ObjectStorageAdapter } from './object-storage.mjs';

export interface WorkerClient {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
  release: (destroy?: boolean) => void;
}

export interface WorkerPool {
  connect: () => Promise<WorkerClient>;
}

export interface RichMediaWorkerOptions {
  scanner?: MediaScannerFn;
  clamdHost?: string;
  clamdPort?: number | string;
  clamdTimeoutMs?: number;
  allowInProcess?: boolean;
  objectStorage?: ObjectStorageAdapter | null;
}

export interface RichMediaWorkerResult {
  processed: boolean;
  status: MediaScanStatus | 'IDLE' | 'PENDING_SCAN';
  retryable?: boolean;
  processingStatus?: MediaProcessingStatus;
  mediaId?: string | null;
  blurhash?: string | null;
  dominantColor?: string | null;
  error?: string | null;
  reason?: string;
}

export function processNextRichMedia(
  poolOrClient: WorkerPool | WorkerClient,
  options?: RichMediaWorkerOptions,
): Promise<RichMediaWorkerResult>;

export function requeueStaleRichMedia(
  poolOrClient: WorkerPool | WorkerClient,
): Promise<{ requeuedCount: number }>;
