export interface BackoffDelayOptions {
  attempt?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  random?: () => number;
}

export interface RetryContext {
  err: unknown;
  attempt: number;
  nextAttempt: number;
  delayMs: number;
}

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  shouldRetry?: (err: unknown, attempt: number) => boolean;
  onRetry?: ((ctx: RetryContext) => void | Promise<void>) | null;
  signal?: AbortSignal;
  random?: () => number;
  sleep?: (ms: number, opts?: { signal?: AbortSignal }) => Promise<void>;
}

export function computeBackoffDelayMs(options?: BackoffDelayOptions): number;
export function isTransientError(err: unknown): boolean;
export function retryWithBackoff<T>(
  fn: (attempt: number) => Promise<T> | T,
  options?: RetryOptions,
): Promise<T>;
