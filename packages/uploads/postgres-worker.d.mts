import type { ClamdScanResult, ConfiguredClamdOptions } from './clamd-client.mjs';

export type UploadScannerVerdict = 'CLEAN' | 'INFECTED' | 'MALWARE' | 'UNAVAILABLE' | 'PENDING_SCAN';
export type UploadScannerFn = (
  bytes: Buffer,
) => Promise<UploadScannerVerdict | ClamdScanResult> | UploadScannerVerdict | ClamdScanResult;

export interface UploadWorkerResult {
  status: string;
  objectId?: string;
  retryable?: boolean;
  reason?: string;
}

export function scanWithClamdService(bytes: Buffer, options?: ConfiguredClamdOptions): Promise<ClamdScanResult>;
export function scanWithLocalClamAV(bytes: Buffer): Promise<'CLEAN' | 'INFECTED' | 'UNAVAILABLE'>;
export function classifyClamAVResult(result: { status: number | null; stdout: Buffer }): 'CLEAN' | 'INFECTED' | 'UNAVAILABLE';
export function processNextUpload(
  pool: {
    connect: () => Promise<{
      query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
      release: (destroy?: boolean) => void;
    }>;
  },
  scanner?: UploadScannerFn,
): Promise<UploadWorkerResult>;
