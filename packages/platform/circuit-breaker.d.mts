export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export const CIRCUIT_STATES: Readonly<{
  CLOSED: 'CLOSED';
  OPEN: 'OPEN';
  HALF_OPEN: 'HALF_OPEN';
}>;

export class CircuitBreakerOpenError extends Error {
  code: 'CIRCUIT_OPEN';
  breakerName: string;
  retryAfterMs: number;
  constructor(breakerName?: string, retryAfterMs?: number);
}

export class CircuitBreakerTimeoutError extends Error {
  code: 'CIRCUIT_TIMEOUT';
  breakerName: string;
  timeoutMs: number;
  transient: boolean;
  constructor(breakerName?: string, timeoutMs?: number);
}

export interface CircuitStateChangeEvent {
  name: string;
  from: CircuitState;
  to: CircuitState;
  reason: string;
  at: number;
}

export interface CircuitBreakerOptions<TArgs extends unknown[] = unknown[], TResult = unknown> {
  name?: string;
  timeoutMs?: number;
  resetTimeoutMs?: number;
  errorThresholdPercentage?: number;
  volumeThreshold?: number;
  failureThreshold?: number;
  halfOpenMaxCalls?: number;
  halfOpenSuccessThreshold?: number;
  rollingWindowMs?: number;
  isFailure?: (err: unknown) => boolean;
  fallback?: ((err: unknown, ...args: TArgs) => Promise<TResult> | TResult) | null;
  now?: () => number;
  onStateChange?: ((event: CircuitStateChangeEvent) => void) | null;
}

export interface CircuitBreakerStats {
  name: string;
  state: CircuitState;
  consecutiveFailures: number;
  halfOpenInFlight: number;
  halfOpenSuccesses: number;
  windowCount: number;
  totalCalls: number;
  successes: number;
  failures: number;
  timeouts: number;
  shortCircuits: number;
  fallbacks: number;
}

export class CircuitBreaker<TArgs extends unknown[] = unknown[], TResult = unknown> {
  constructor(
    actionOrOptions?:
      | ((...args: TArgs) => Promise<TResult> | TResult)
      | CircuitBreakerOptions<TArgs, TResult>,
    maybeOptions?: CircuitBreakerOptions<TArgs, TResult>,
  );
  readonly name: string;
  readonly state: CircuitState;
  getState(): CircuitState;
  getStats(): CircuitBreakerStats;
  reset(): void;
  open(): void;
  close(): void;
  execute<T = TResult, TCallArgs extends unknown[] = TArgs>(
    fn: (...args: TCallArgs) => Promise<T> | T,
    ...args: TCallArgs
  ): Promise<T>;
  exec<T = TResult, TCallArgs extends unknown[] = TArgs>(
    fn: (...args: TCallArgs) => Promise<T> | T,
    ...args: TCallArgs
  ): Promise<T>;
  fire(...args: TArgs): Promise<TResult>;
}

export function createCircuitBreaker<TArgs extends unknown[] = unknown[], TResult = unknown>(
  actionOrOptions?:
    | ((...args: TArgs) => Promise<TResult> | TResult)
    | CircuitBreakerOptions<TArgs, TResult>,
  maybeOptions?: CircuitBreakerOptions<TArgs, TResult>,
): CircuitBreaker<TArgs, TResult>;
