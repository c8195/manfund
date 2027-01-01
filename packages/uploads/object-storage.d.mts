import type { CircuitBreaker, CircuitBreakerOptions } from '../platform/circuit-breaker.mjs';
import type { RetryOptions } from '../platform/retry.mjs';

export type StorageBucketKind = 'quarantine' | 'derivatives';

export interface R2S3Config {
  enabled: boolean;
  mode?: 'pg-fallback' | 's3' | 'r2';
  region?: string;
  endpoint?: string;
  forcePathStyle?: boolean;
  accessKeyId?: string;
  secretAccessKey?: string;
  quarantineBucket?: string;
  derivativesBucket?: string;
  uploadTtlSeconds?: number;
  downloadTtlSeconds?: number;
}

export interface ObjectStorageAdapter {
  enabled: boolean;
  mode: string;
  config?: R2S3Config;
  breaker?: CircuitBreaker | null;
  putObject(input: {
    bucketKind: StorageBucketKind;
    key: string;
    body: Buffer | Uint8Array | string;
    contentType?: string;
    sha256?: string;
  }): Promise<{ stored: boolean; mode?: string; bucket?: string; bucketKind?: StorageBucketKind; key: string; sha256: string }>;
  getObject(input: {
    bucketKind: StorageBucketKind;
    key: string;
  }): Promise<Buffer | null>;
  deleteObject(input: {
    bucketKind: StorageBucketKind;
    key: string;
  }): Promise<{ deleted: boolean; mode?: string; bucket?: string; bucketKind?: StorageBucketKind; key: string }>;
  createPresignedGetUrl(input: {
    bucketKind: StorageBucketKind;
    key: string;
    expiresInSeconds?: number;
  }): string;
  checkPrivateBoundary?(input: {
    bucketKind: StorageBucketKind;
    key: string;
  }): Promise<boolean | { ok: boolean }>;
}

export const VAULT_HEALTH_PROBE_KEY: string;
export const VAULT_HEALTH_PROBE_CONTENT: string;

export interface VaultStorageProbeResult {
  reachable: boolean;
  ready: boolean;
  contentMatched: boolean;
  privateBoundaryVerified: boolean;
  reason: string;
  bucketKind: StorageBucketKind;
  key: string;
}

export function probeVaultStorage(
  objectStorage: ObjectStorageAdapter | null | undefined,
  options?: {
    key?: string;
    expectedContent?: Buffer | string;
    timeoutMs?: number;
    fetchImpl?: typeof globalThis.fetch;
  },
): Promise<VaultStorageProbeResult>;

export function createObjectStorageAdapter(options?: {
  config?: R2S3Config;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof globalThis.fetch;
  fallbackStore?: Map<string, { bytes: Buffer; contentType: string; sha256: string }> | null;
  clock?: () => Date;
  retry?: RetryOptions | false;
  circuitBreaker?: CircuitBreaker | CircuitBreakerOptions | false;
}): ObjectStorageAdapter;
