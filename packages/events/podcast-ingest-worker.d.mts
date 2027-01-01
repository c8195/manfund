import type { CircuitBreaker, CircuitBreakerOptions, CircuitState } from '../platform/circuit-breaker.mjs';
import type { RetryOptions } from '../platform/retry.mjs';
import type { PostgresPool } from '../../tools/postgres-readiness.mjs';
import type { PodcastRssOptions } from './podcasts-rss.mjs';

export interface PodcastIngestWorkerOptions extends PodcastRssOptions {
  retry?: RetryOptions | false;
  circuitBreaker?: CircuitBreaker | CircuitBreakerOptions | null;
}

export interface PodcastIngestResult {
  processed: boolean;
  showId?: string;
  slug?: string;
  status: 'IDLE' | 'SUCCEEDED' | 'FAILED' | 'BLOCKED_SSRF';
  error?: string | null;
  insertedCount?: number;
  deduplicatedCount?: number;
  sourceTable?: string;
  transient?: boolean;
  blockedSsrf?: boolean;
  circuitState?: CircuitState | null;
}

export interface CatalogIngestRunResult {
  status: 'SKIPPED_LICENSE_DISABLED' | 'THROTTLED_HOURLY';
  sourcesChecked: number;
}

export function processNextPodcastIngest(
  workerPool: PostgresPool,
  opts?: PodcastIngestWorkerOptions,
): Promise<PodcastIngestResult>;

export function runScheduledCatalogIngest(
  workerPool: PostgresPool,
  opts?: { force?: boolean },
): Promise<CatalogIngestRunResult>;
