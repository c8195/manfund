import type { CircuitBreaker, CircuitBreakerOptions, CircuitState } from '../platform/circuit-breaker.mjs';
import type { RetryOptions } from '../platform/retry.mjs';

export const EMAIL_OUTBOX_EVENT_TYPES: readonly string[];

export function computeStableDeliveryRef(eventId: string): string;

export function createLoopbackSmtpTransport(opts?: { host?: string; port?: number }): {
  sendMail(mail: Record<string, unknown>): Promise<unknown>;
  close(): void;
};

export function createSmtpTransportFromEnv(
  env?: Record<string, string | undefined>,
  opts?: { host?: string; port?: number; allowNonLoopback?: boolean },
): {
  sendMail(mail: Record<string, unknown>): Promise<unknown>;
  close(): void;
};

export function getEmailOutboxHealth(workerPool: unknown): Promise<{
  pendingCount: number;
  processingCount: number;
  poisonCount: number;
  oldestPendingAgeSeconds: number;
}>;

export function getEmailOutboxDetailedHealth(workerPool: unknown): Promise<{
  pendingCount: number;
  processingCount: number;
  unknownCount: number;
  sentCount: number;
  suppressedCount: number;
  poisonCount: number;
  oldestPendingAgeSeconds: number;
}>;

export interface EmailOutboxDlqEntry {
  lane: 'critical';
  jobType: string;
  sourceTable: string;
  sourceId: string;
  payload: Record<string, unknown>;
  errorCode: string;
  errorMessage: string;
  attempts: number;
}

export interface EmailOutboxReconcileLookup {
  eventId: string;
  eventType?: string;
  deliveryRef: string;
  messageId: string;
}

export interface EmailOutboxReconcileResult {
  delivered?: boolean;
  status?: 'DELIVERED' | 'NOT_FOUND' | 'UNKNOWN';
  messageId?: string | null;
}

export interface EmailOutboxWorkerOptions {
  workerId?: string;
  maxAttempts?: number;
  leaseSeconds?: number;
  backoffBaseSeconds?: number;
  backoffMaxSeconds?: number;
  from?: string;
  unsubscribeBaseUrl?: string | null;
  retry?: RetryOptions | false;
  circuitBreaker?: CircuitBreaker | CircuitBreakerOptions | null;
  reconcileFn?: ((ctx: EmailOutboxReconcileLookup) => Promise<EmailOutboxReconcileResult>) | null;
  onDlq?: ((entry: EmailOutboxDlqEntry) => Promise<unknown> | unknown) | null;
  logger?: {
    log(level: string, event: string, data?: Record<string, unknown>): unknown;
  } | null;
}

export function processNextEmailOutbox(
  workerPool: unknown,
  transport: {
    sendMail(mail: Record<string, unknown>): Promise<unknown>;
    lookupDelivery?: (ctx: EmailOutboxReconcileLookup) => Promise<EmailOutboxReconcileResult>;
  },
  opts?: EmailOutboxWorkerOptions,
): Promise<{
  processed: boolean;
  eventId?: string;
  status?: 'SENT' | 'PENDING' | 'POISON' | 'UNKNOWN' | 'SUPPRESSED' | 'STALE_CLAIM';
  deduplicated?: boolean;
  reconciledFromSink?: boolean;
  fenced?: boolean;
  uncertainOutcome?: boolean;
  statusWriteFailed?: boolean;
  reason?: string;
  deliveryRef?: string;
  smtpMessageId?: string | null;
  claimGeneration?: string;
  retryAfterSeconds?: number;
  errorCode?: string;
  errorMessage?: string;
  attempts?: number;
  sourceTable?: string;
  circuitState?: CircuitState | null;
}>;

export function reconcileUnknownEmailOutbox(
  workerPool: unknown,
  opts: {
    reconcileFn: (ctx: EmailOutboxReconcileLookup) => Promise<EmailOutboxReconcileResult>;
    limit?: number;
    logger?: {
      log(level: string, event: string, data?: Record<string, unknown>): unknown;
    } | null;
  },
): Promise<{
  checked: number;
  markedSent: number;
  requeued: number;
  suppressed: number;
  stillUnknown: number;
}>;

export function replayPoisonEmailOutbox(
  workerPool: unknown,
  eventId: string,
  opts?: { reason?: string },
): Promise<Record<string, unknown>>;
