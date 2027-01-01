import type { KeyObject } from 'node:crypto';
import type { CircuitBreaker, CircuitBreakerOptions, CircuitState } from '../platform/circuit-breaker.mjs';
import type { RetryOptions } from '../platform/retry.mjs';
import type { WorkerClient, WorkerPool } from '../uploads/media-worker.mjs';

export interface WebPushWorkerOptions {
  vapidKeys?: {
    publicKey: KeyObject;
    privateKey: KeyObject;
    publicKeyBase64Url: string;
  };
  subject?: string;
  dnsLookup?: (...args: unknown[]) => Promise<Array<{ address: string; family?: number }>>;
  testLoopbackTransport?: unknown;
  timeoutMs?: number;
  maxAttempts?: number;
  retry?: RetryOptions | false;
  circuitBreaker?: CircuitBreaker | CircuitBreakerOptions | null;
}

export interface WebPushDeliveryOutcome {
  ok: boolean;
  transient: boolean;
  blockedSsrf: boolean;
  statusCode: number;
  body?: string;
  reason: string | null;
  circuitState?: CircuitState | null;
  vapidJwt?: string;
  vapidPublicKey?: string;
}

export interface WebPushWorkerResult {
  processed: boolean;
  status: 'IDLE' | 'SENT' | 'PENDING' | 'FAILED' | 'DISCARDED';
  deliveryId?: string;
  subscriptionId?: string | null;
  statusCode?: number | null;
  reason?: string | null;
  attempts?: number;
  sourceTable?: string;
  transient?: boolean;
  blockedSsrf?: boolean;
  circuitState?: CircuitState | null;
}

export function deliverWebPushMessage(
  target: {
    deliveryId?: string | null;
    endpoint: string;
    title?: string;
    body?: string;
    targetPath?: string;
  },
  opts?: WebPushWorkerOptions,
): Promise<WebPushDeliveryOutcome>;

export function processNextWebPushDelivery(
  poolOrClient: WorkerPool | WorkerClient,
  opts?: WebPushWorkerOptions,
): Promise<WebPushWorkerResult>;
