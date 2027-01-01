import type { PostgresPool } from '../../tools/postgres-readiness.mjs';

export function postgresSpacesBots(
  pool: PostgresPool | null | undefined,
  request?: {
    route?: string;
    method?: string;
    body?: Record<string, unknown>;
    token?: string | null;
    botToken?: string | null;
    params?: URLSearchParams | Record<string, unknown>;
    dnsLookup?: (...args: unknown[]) => Promise<unknown>;
    testLoopbackTransport?: unknown;
    executeSlashRequest?: (opts?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  },
): Promise<[number, unknown]>;
