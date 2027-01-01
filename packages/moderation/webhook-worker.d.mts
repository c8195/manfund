import type { CircuitBreaker, CircuitBreakerOptions, CircuitState } from '../platform/circuit-breaker.mjs';
import type { KeyRing } from '../platform/crypto-envelope.mjs';
import type { RetryOptions } from '../platform/retry.mjs';
import type { WorkerClient, WorkerPool } from '../uploads/media-worker.mjs';

export interface WebhookWorkerOptions {
  keyRing?: KeyRing;
  dnsLookup?: (...args: unknown[]) => Promise<Array<{ address: string; family?: number }>>;
  testLoopbackTransport?: unknown;
  timeoutMs?: number;
  maxAttempts?: number;
  nowSec?: number;
  retry?: RetryOptions | false;
  circuitBreaker?: CircuitBreaker | CircuitBreakerOptions | null;
}

export interface WebhookDeliveryOutcome {
  ok: boolean;
  transient: boolean;
  blockedSsrf: boolean;
  statusCode: number;
  body?: string;
  reason: string | null;
  circuitState?: CircuitState | null;
  signatureHeader?: string;
  timestampSec?: number;
}

export interface WebhookWorkerResult {
  processed: boolean;
  status: 'IDLE' | 'SENT' | 'PENDING' | 'FAILED' | 'BLOCKED_SSRF';
  deliveryId?: string;
  webhookId?: string | null;
  httpStatus?: number | null;
  reason?: string | null;
  attempts?: number;
  sourceTable?: string;
  transient?: boolean;
  blockedSsrf?: boolean;
  circuitState?: CircuitState | null;
}

export function deliverSignedWebhook(
  target: {
    deliveryId?: string | null;
    webhookId: string;
    ownerId: string;
    targetUrl: string;
    eventType: string;
    payloadJson: unknown;
    secretEnvelope?: Record<string, unknown> | null;
    secret?: string | null;
  },
  opts?: WebhookWorkerOptions,
): Promise<WebhookDeliveryOutcome>;

export function processNextWebhookDelivery(
  poolOrClient: WorkerPool | WorkerClient,
  opts?: WebhookWorkerOptions,
): Promise<WebhookWorkerResult>;
