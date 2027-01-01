import type { Pool, PoolClient } from 'pg';
import type { CircuitBreakerOptions, CircuitState } from './circuit-breaker.mjs';

export interface L1CacheEntry<T = unknown> {
  value: T;
  stale: boolean;
  freshUntil: number;
  staleUntil: number;
}

export class StripedLruCache<T = unknown> {
  constructor(options?: {
    shards?: number;
    maxEntries?: number;
    now?: () => number;
  });
  readonly size: number;
  getEntry(key: string, options?: { allowStale?: boolean }): L1CacheEntry<T> | null;
  get(key: string): T | undefined;
  set(
    key: string,
    value: T,
    options?: { ttlMs?: number; staleTtlMs?: number; tags?: string[] },
  ): void;
  delete(key: string): boolean;
  invalidateTag(tag: string): number;
  clear(): void;
}

export class RespProtocolError extends Error {
  code: string;
  constructor(message: string, code?: string);
}

export function encodeRespCommand(args: Array<string | number | Buffer | Uint8Array>): Buffer;

export class RespParser {
  feed(chunk: Buffer | Uint8Array): Array<
    | { kind: 'reply'; value: unknown }
    | { kind: 'push'; value: unknown[] }
    | { kind: 'error'; error: RespProtocolError }
  >;
  reset(): void;
}

export interface ParsedValkeyUrl {
  host: string;
  port: number;
  tls: boolean;
  username: string;
  password: string;
  db: number;
}

export function parseValkeyUrl(
  rawUrl: string,
  options?: { env?: Record<string, string | undefined> },
): ParsedValkeyUrl;

export interface RespClient {
  readonly connected: boolean;
  connect(): Promise<void>;
  sendCommand(args: Array<string | number | Buffer | Uint8Array>, timeoutMs?: number): Promise<unknown>;
  ping(): Promise<unknown>;
  evalScript(
    script: string,
    keys?: string[],
    args?: Array<string | number>,
  ): Promise<unknown>;
  close(): Promise<void>;
}

export interface RespClientOptions {
  url?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  db?: number;
  tls?: boolean | { rejectUnauthorized?: boolean };
  connectTimeoutMs?: number;
  commandTimeoutMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  autoReconnect?: boolean;
  env?: Record<string, string | undefined>;
  onPush?: ((frame: unknown) => void) | null;
  onReconnect?: (() => void | Promise<void>) | null;
  onError?: ((err: unknown) => void) | null;
  subscribeMode?: boolean;
}

export function createRespClient(options: RespClientOptions): RespClient;

export interface DistributedLease {
  acquired: boolean;
  backend: 'valkey' | 'pg' | 'memory';
  token: string | null;
  renew(nextTtlMs?: number): Promise<boolean>;
  release(): Promise<boolean>;
}

export interface TenantQuotaResult {
  allowed: boolean;
  current: number;
  limit: number;
  remaining: number;
  resetSeconds: number;
  backend: 'valkey' | 'pg' | 'memory';
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  backend: 'valkey' | 'pg' | 'memory';
}

export interface PubSubAdapter {
  readonly backend: 'valkey' | 'memory';
  readonly connected: boolean;
  getSubscribedChannels(): string[];
  publish(
    channel: string,
    message: unknown,
  ): Promise<{ delivered: number; backend: 'valkey' | 'memory' }>;
  subscribe(
    channel: string,
    handler: (message: string, channel: string) => void,
  ): Promise<() => Promise<void>>;
  unsubscribe(
    channel: string,
    handler?: (message: string, channel: string) => void,
  ): Promise<void>;
  close(): Promise<void>;
}

export type PgLeasePoolLike =
  | Pick<Pool, 'connect' | 'query'>
  | {
      connect?: () => Promise<Pick<PoolClient, 'query' | 'release'>>;
      query?: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
    };

export interface ValkeyCacheClient {
  readonly hasValkey: boolean;
  readonly circuitState: CircuitState | 'DISABLED';
  l1: StripedLruCache;
  get<T = unknown>(key: string): Promise<T | undefined>;
  set<T = unknown>(
    key: string,
    value: T,
    options?: { ttlMs?: number; raceConditionTtlMs?: number; jitterRatio?: number; tags?: string[] },
  ): Promise<void>;
  del(key: string): Promise<void>;
  invalidateTag(tag: string): Promise<void>;
  getOrSet<T = unknown>(
    key: string,
    loader: () => Promise<T> | T,
    options?: { ttlMs?: number; raceConditionTtlMs?: number; jitterRatio?: number; tags?: string[] },
  ): Promise<T>;
  acquireLease(
    name: string,
    options?: { ttlMs?: number; pgPool?: PgLeasePoolLike | null },
  ): Promise<DistributedLease>;
  withDistributedLease<T>(
    name: string,
    fn: (lease: DistributedLease) => Promise<T> | T,
    options?: { ttlMs?: number; pgPool?: PgLeasePoolLike | null },
  ): Promise<T>;
  checkTenantQuota(options: {
    tenantId: string;
    resource: string;
    increment?: number;
    limit: number;
    windowSeconds?: number;
    pgPool?: PgLeasePoolLike | null;
  }): Promise<TenantQuotaResult>;
  checkSlidingWindowRateLimit(options: {
    bucket: string;
    subjectKey: string;
    limit: number;
    windowSeconds?: number;
    pgPool?: PgLeasePoolLike | null;
  }): Promise<RateLimitResult>;
  createPubSubAdapter(): PubSubAdapter;
  close(): Promise<void>;
}

export function createValkeyCacheClient(options?: {
  url?: string;
  env?: Record<string, string | undefined>;
  l1MaxEntries?: number;
  l1Shards?: number;
  commandTimeoutMs?: number;
  connectTimeoutMs?: number;
  breakerOptions?: CircuitBreakerOptions;
  keyPrefix?: string;
  pgPool?: PgLeasePoolLike | null;
  logger?: { log?: (level: string, event: string, data?: Record<string, unknown>) => void } | null;
  now?: () => number;
  random?: () => number;
  respClientFactory?: typeof createRespClient;
}): ValkeyCacheClient;
