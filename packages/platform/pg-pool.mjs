const DEFAULT_API_MAX = 4;
const PROD_API_MAX = 10;
const DEFAULT_WORKER_MAX = 4;
const DEFAULT_IDLE_TIMEOUT_MS = 30_000;
const DEFAULT_CONNECTION_TIMEOUT_MS = 2_000;

function clampInt(raw, min, max, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback;
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const truncated = Math.trunc(n);
  return Math.min(max, Math.max(min, truncated));
}

/**
 * Builds env-tunable `pg.Pool` configuration for API and worker processes.
 *
 * - `role === 'api'`: `PG_API_POOL_MAX ?? PG_POOL_MAX`, clamped `[1, 100]`,
 *   default `10` in production/live mode, else `overrides.max ?? 4`.
 * - `role === 'worker'`: `PG_WORKER_POOL_MAX ?? PG_POOL_MAX`, clamped `[1, 50]`,
 *   default `overrides.max ?? 4`.
 * - `idleTimeoutMillis`: `PG_IDLE_TIMEOUT_MS`, clamped `[1000, 300000]`, default `30000`.
 * - `connectionTimeoutMillis`: `PG_CONNECTION_TIMEOUT_MS`, clamped `[250, 30000]`, default `2000`.
 */
export function buildPgPoolConfig({
  role = 'api',
  env = process.env,
  overrides = {},
} = {}) {
  const safeRole = role === 'worker' ? 'worker' : 'api';
  if (role !== 'api' && role !== 'worker') {
    throw new Error(`INVALID_PG_POOL_ROLE: ${String(role)}`);
  }

  const sourceEnv = env && typeof env === 'object' ? env : {};
  const baseOverrides = overrides && typeof overrides === 'object' ? overrides : {};

  let max;
  if (safeRole === 'api') {
    const isProdOrLive = sourceEnv.NODE_ENV === 'production' || sourceEnv.MANFUND_ENV === 'live';
    const fallbackMax = isProdOrLive
      ? PROD_API_MAX
      : clampInt(baseOverrides.max, 1, 100, DEFAULT_API_MAX);
    const rawMax = sourceEnv.PG_API_POOL_MAX ?? sourceEnv.PG_POOL_MAX;
    max = clampInt(rawMax, 1, 100, fallbackMax);
  } else {
    const fallbackMax = clampInt(baseOverrides.max, 1, 50, DEFAULT_WORKER_MAX);
    const rawMax = sourceEnv.PG_WORKER_POOL_MAX ?? sourceEnv.PG_POOL_MAX;
    max = clampInt(rawMax, 1, 50, fallbackMax);
  }

  const fallbackIdle = clampInt(
    baseOverrides.idleTimeoutMillis,
    1_000,
    300_000,
    DEFAULT_IDLE_TIMEOUT_MS,
  );
  const idleTimeoutMillis = clampInt(
    sourceEnv.PG_IDLE_TIMEOUT_MS,
    1_000,
    300_000,
    fallbackIdle,
  );

  const fallbackConn = clampInt(
    baseOverrides.connectionTimeoutMillis,
    250,
    30_000,
    DEFAULT_CONNECTION_TIMEOUT_MS,
  );
  const connectionTimeoutMillis = clampInt(
    sourceEnv.PG_CONNECTION_TIMEOUT_MS,
    250,
    30_000,
    fallbackConn,
  );

  return {
    ...baseOverrides,
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis,
  };
}
