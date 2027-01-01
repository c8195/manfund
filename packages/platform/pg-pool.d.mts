import type { PoolConfig } from 'pg';

export function buildPgPoolConfig(options?: {
  role?: 'api' | 'worker';
  env?: Record<string, string | undefined>;
  overrides?: PoolConfig;
}): PoolConfig & {
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
}
