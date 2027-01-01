import type { PoolConfig } from 'pg';
import type { CircuitBreaker } from './circuit-breaker.mjs';

export interface PgQueryablePool {
  query(sql: string, params?: unknown[]): Promise<{ rowCount?: number | null; rows: Array<Record<string, unknown>> }>;
  end?: () => Promise<void>;
}

export const DENIED_READ_REPLICA_PREFIXES: readonly string[];
export const SAFE_READ_REPLICA_PREFIXES: readonly string[];

export interface ResolvePgConnectionConfigOptions {
  role?: 'api' | 'worker';
  kind?: 'primary' | 'read';
  env?: Record<string, string | undefined>;
  overrides?: PoolConfig & { connectionString?: string };
}

export type ResolvedPgConnectionConfig = PoolConfig & {
  host: string;
  port: number;
  database: string;
  user: string;
  ssl: PoolConfig['ssl'];
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
  connectionString?: string;
};

export function resolvePgConnectionConfig(
  options: ResolvePgConnectionConfigOptions & { kind: 'read' },
): ResolvedPgConnectionConfig | null;
export function resolvePgConnectionConfig(
  options?: ResolvePgConnectionConfigOptions,
): ResolvedPgConnectionConfig;

export function isSafeReadReplicaRoute(method: string | undefined, pathname: string | undefined): boolean;

export interface DbPoolSelection<TPool extends PgQueryablePool = PgQueryablePool> {
  pool: TPool;
  role: 'primary' | 'read';
  reason: string;
}

export interface DbPoolRouter<TPool extends PgQueryablePool = PgQueryablePool> {
  primaryPool: TPool;
  readPool: TPool | null;
  selectPool(options?: { method?: string; path?: string; requirePrimary?: boolean }): DbPoolSelection<TPool>;
  queryRead(
    sql: string,
    params?: unknown[],
    options?: { method?: string; path?: string; requirePrimary?: boolean },
  ): Promise<{ rowCount?: number | null; rows: Array<Record<string, unknown>> }>;
  queryPrimary(
    sql: string,
    params?: unknown[],
  ): Promise<{ rowCount?: number | null; rows: Array<Record<string, unknown>> }>;
  close(): Promise<void>;
}

export function createDbPoolRouter<TPool extends PgQueryablePool = PgQueryablePool>(options: {
  primaryPool: TPool;
  readPool?: TPool | null;
  breaker?: CircuitBreaker | null;
  onFallback?: ((ctx: { err: unknown; method?: string; path?: string }) => void) | null;
}): DbPoolRouter<TPool>;
