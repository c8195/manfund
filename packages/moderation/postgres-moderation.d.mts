import type { PostgresPool } from '../../tools/postgres-readiness.mjs';

export const M8_MODERATION_ROUTES: Set<string>;

export function collectPrometheusMetricsText(
  pool?: PostgresPool | null,
): Promise<string>;

export function postgresModeration(
  pool: PostgresPool | null | undefined,
  options?: {
    route: string;
    method: string;
    body?: Record<string, unknown>;
    token?: string;
    params?: URLSearchParams | Record<string, unknown>;
  },
): Promise<[number, Record<string, unknown> | string, Record<string, string>?]>;
