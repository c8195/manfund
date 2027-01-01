import type { CircuitBreaker, CircuitBreakerOptions, CircuitBreakerStats, CircuitState } from '../platform/circuit-breaker.mjs';
import type { RetryOptions } from '../platform/retry.mjs';

export interface ClamdScanOptions {
  host?: string;
  port?: number;
  timeoutMs?: number;
  chunkSize?: number;
}

export interface ClamdScanResult {
  verdict: 'CLEAN' | 'INFECTED' | 'PENDING_SCAN';
  signature?: string;
  reply?: string;
  reason?: string;
  circuitState?: CircuitState;
}

export interface ClamdScannerFactoryOptions extends ClamdScanOptions {
  env?: Record<string, string | undefined> | null;
  retry?: RetryOptions | false;
  circuitBreaker?: CircuitBreaker | CircuitBreakerOptions | false;
  scanFn?: (bytes: Buffer, opts?: ClamdScanOptions) => Promise<ClamdScanResult>;
}

export interface ClamdScanner {
  readonly breaker: CircuitBreaker | null;
  scan(bytes: Buffer, overrideOpts?: ClamdScanOptions): Promise<ClamdScanResult>;
  scanVerdict(bytes: Buffer, overrideOpts?: ClamdScanOptions): Promise<'CLEAN' | 'INFECTED' | 'UNAVAILABLE'>;
  getStats(): CircuitBreakerStats | null;
}

export interface ConfiguredClamdOptions {
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  allowDefaultLoopback?: boolean;
}

export function hasClamdEnvConfig(env?: Record<string, string | undefined>): boolean;
export function resolveClamdTimeoutMs(env?: Record<string, string | undefined>, fallback?: number): number;
export function scanBufferWithClamd(bytes: Buffer, options?: ClamdScanOptions): Promise<ClamdScanResult>;
export function scanWithConfiguredClamd(bytes: Buffer, options?: ConfiguredClamdOptions): Promise<ClamdScanResult>;
export function createClamdScanner(options?: ClamdScannerFactoryOptions): ClamdScanner;
