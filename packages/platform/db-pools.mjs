import { isNonLocalRuntimeMode } from './http-middleware.mjs';
import { buildPgPoolConfig } from './pg-pool.mjs';
import { containsSyntheticDatabase, isReleaseProfile } from './runtime-config.mjs';
import { isLoopbackHostname } from './service-discovery.mjs';

export const DENIED_READ_REPLICA_PREFIXES = Object.freeze([
  '/api/v1/engagements',
  '/api/v1/hiring',
  '/api/v1/prodops',
  '/api/v1/auth',
  '/api/v1/governance',
  '/api/v1/moderation',
  '/api/v1/media',
  '/api/v1/opportunities/assessments',
  '/api/v1/sandbox',
  '/api/v1/realtime',
  '/api/v1/superset',
  '/api/v1/pilot',
  '/metrics',
]);

export const SAFE_READ_REPLICA_PREFIXES = Object.freeze([
  '/api/v1/profile/public',
  '/api/v1/profile/taxonomy',
  '/api/v1/profile/crafts/',
  '/api/v1/opportunities/search',
  '/api/v1/opportunities/list',
  '/api/v1/opportunities/detail',
  '/api/v1/discovery/',
  '/api/v1/articles/',
  '/api/v1/events/',
  '/api/v1/marketplace/search',
  '/api/v1/credits/public',
  '/api/v1/credits/orgs/showcases',
  '/api/v1/community/feed/timeline',
]);

const MUTATING_GET_SEGMENT_RE =
  /\/(?:create|update|delete|remove|publish|unpublish|revoke|verify|confirm|callback|logout|register|rsvp|claim|replay|discard|enroll|submit|mutate)(?:\/|$)/i;

function firstNonEmpty(env, keys) {
  if (!env || typeof env !== 'object') return undefined;
  for (const key of keys) {
    const val = env[key];
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim();
    }
  }
  return undefined;
}

function parseOptionalPort(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`INVALID_PG_PORT: ${String(raw)}`);
  }
  return n;
}

function parseConnectionString(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('INVALID_PG_CONNECTION_URL');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('INVALID_PG_CONNECTION_SCHEME');
  }
  const database = parsed.pathname.replace(/^\/+/, '');
  return {
    connectionString: rawUrl,
    host: parsed.hostname ? parsed.hostname.replace(/^\[|\]$/g, '') : undefined,
    port: parsed.port ? parseOptionalPort(parsed.port) : undefined,
    database: database ? decodeURIComponent(database) : undefined,
    user: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    sslmode: parsed.searchParams.get('sslmode')?.trim().toLowerCase() || undefined,
  };
}

function resolveSslConfig({ explicitSsl, sslmode, host, nonLocal }) {
  if (explicitSsl !== undefined) {
    if (nonLocal && explicitSsl === false) {
      throw new Error('PG_TLS_REQUIRED_NON_LOCAL');
    }
    return explicitSsl;
  }
  if (sslmode === 'disable') {
    if (nonLocal) {
      throw new Error('PG_TLS_REQUIRED_NON_LOCAL');
    }
    return false;
  }
  if (sslmode === 'no-verify') {
    if (nonLocal) {
      return { rejectUnauthorized: true };
    }
    return { rejectUnauthorized: false };
  }
  if (sslmode === 'require' || sslmode === 'verify-ca' || sslmode === 'verify-full' || sslmode === 'prefer') {
    return { rejectUnauthorized: true };
  }
  if (nonLocal) {
    return { rejectUnauthorized: true };
  }
  return isLoopbackHostname(host) ? false : { rejectUnauthorized: true };
}

/**
 * Resolves PostgreSQL connection + pool config from environment variables and overrides.
 * Returns `null` when `kind === 'read'` and no read-replica settings are configured.
 */
export function resolvePgConnectionConfig({
  role = 'api',
  kind = 'primary',
  env = process.env,
  overrides = {},
} = {}) {
  if (kind !== 'primary' && kind !== 'read') {
    throw new Error(`INVALID_PG_POOL_KIND: ${String(kind)}`);
  }
  const safeRole = role === 'worker' ? 'worker' : 'api';
  const sourceEnv = env && typeof env === 'object' ? env : {};
  const baseOverrides = overrides && typeof overrides === 'object' ? overrides : {};
  const nonLocal = isNonLocalRuntimeMode(sourceEnv);

  const readUrl = firstNonEmpty(sourceEnv, ['DATABASE_READ_URL', 'PG_READ_URL']);
  const hasReadDiscrete = Boolean(
    firstNonEmpty(sourceEnv, ['PG_READ_HOST', 'PG_READ_PORT', 'PG_READ_DATABASE', 'PG_READ_USER']) ||
    baseOverrides.connectionString ||
    baseOverrides.host,
  );
  if (kind === 'read' && !readUrl && !hasReadDiscrete) {
    return null;
  }

  const primaryUrl = safeRole === 'worker'
    ? firstNonEmpty(sourceEnv, ['WORKER_DATABASE_URL', 'DATABASE_URL'])
    : firstNonEmpty(sourceEnv, ['DATABASE_URL']);

  const selectedUrl = typeof baseOverrides.connectionString === 'string' && baseOverrides.connectionString.trim()
    ? baseOverrides.connectionString.trim()
    : (kind === 'read' ? readUrl : primaryUrl);

  const parsedUrl = selectedUrl ? parseConnectionString(selectedUrl) : null;

  const hostVarList = kind === 'read'
    ? ['PG_READ_HOST', ...(safeRole === 'worker' ? ['WORKER_PG_HOST', 'PGHOST'] : ['API_PG_HOST', 'PGHOST'])]
    : (safeRole === 'worker' ? ['WORKER_PG_HOST', 'PGHOST'] : ['API_PG_HOST', 'PGHOST']);
  const portVarList = kind === 'read'
    ? ['PG_READ_PORT', ...(safeRole === 'worker' ? ['WORKER_PG_PORT', 'PGPORT'] : ['API_PG_PORT', 'PGPORT'])]
    : (safeRole === 'worker' ? ['WORKER_PG_PORT', 'PGPORT'] : ['API_PG_PORT', 'PGPORT']);
  const dbVarList = kind === 'read'
    ? ['PG_READ_DATABASE', ...(safeRole === 'worker' ? ['WORKER_PG_DATABASE', 'PGDATABASE'] : ['API_PG_DATABASE', 'PGDATABASE'])]
    : (safeRole === 'worker' ? ['WORKER_PG_DATABASE', 'PGDATABASE'] : ['API_PG_DATABASE', 'PGDATABASE']);
  const userVarList = kind === 'read'
    ? ['PG_READ_USER', ...(safeRole === 'worker' ? ['WORKER_PG_USER', 'PGUSER'] : ['API_PG_USER', 'PGUSER'])]
    : (safeRole === 'worker' ? ['WORKER_PG_USER', 'PGUSER'] : ['API_PG_USER', 'PGUSER']);
  const passVarList = kind === 'read'
    ? ['PG_READ_PASSWORD', ...(safeRole === 'worker' ? ['WORKER_PG_PASSWORD', 'PGPASSWORD'] : ['API_PG_PASSWORD', 'PGPASSWORD'])]
    : (safeRole === 'worker' ? ['WORKER_PG_PASSWORD', 'PGPASSWORD'] : ['API_PG_PASSWORD', 'PGPASSWORD']);
  const sslVarList = kind === 'read'
    ? ['PG_READ_SSLMODE', ...(safeRole === 'worker' ? ['WORKER_PG_SSLMODE', 'PGSSLMODE'] : ['API_PG_SSLMODE', 'PGSSLMODE'])]
    : (safeRole === 'worker' ? ['WORKER_PG_SSLMODE', 'PGSSLMODE'] : ['API_PG_SSLMODE', 'PGSSLMODE']);

  const explicitHost = firstNonEmpty(sourceEnv, hostVarList);
  const explicitPort = parseOptionalPort(firstNonEmpty(sourceEnv, portVarList));
  const explicitDb = firstNonEmpty(sourceEnv, dbVarList);
  const explicitUser = firstNonEmpty(sourceEnv, userVarList);
  const explicitPassword = firstNonEmpty(sourceEnv, passVarList);
  const explicitSslMode = firstNonEmpty(sourceEnv, sslVarList)?.toLowerCase();

  if (nonLocal && !parsedUrl && !explicitHost && !baseOverrides.host) {
    throw new Error('PG_CONFIG_REQUIRED_NON_LOCAL');
  }

  const host = String(baseOverrides.host || parsedUrl?.host || explicitHost || '127.0.0.1');
  const port = baseOverrides.port ?? parsedUrl?.port ?? explicitPort ?? 5432;
  const rawDb = baseOverrides.database || parsedUrl?.database || explicitDb;
  if (nonLocal && !rawDb) {
    throw new Error('PG_DATABASE_REQUIRED_NON_LOCAL');
  }
  const database = String(rawDb || 'manfund_synthetic');
  if (isReleaseProfile(sourceEnv)) {
    const candidates = [
      baseOverrides.connectionString,
      selectedUrl,
      parsedUrl?.database,
      explicitDb,
      baseOverrides.database,
      database,
    ];
    if (candidates.some(value => containsSyntheticDatabase(typeof value === 'string' ? value : ''))) {
      throw new Error('SYNTHETIC_DATABASE_FORBIDDEN_IN_RELEASE');
    }
  }
  const user = String(
    baseOverrides.user ||
    parsedUrl?.user ||
    explicitUser ||
    (safeRole === 'worker' ? 'mf_processor' : 'mf_auth'),
  );
  const password = baseOverrides.password ?? parsedUrl?.password ?? explicitPassword;
  const ssl = resolveSslConfig({
    explicitSsl: baseOverrides.ssl,
    sslmode: explicitSslMode ?? parsedUrl?.sslmode,
    host,
    nonLocal,
  });

  const poolBase = buildPgPoolConfig({
    role: safeRole,
    env: sourceEnv,
    overrides: baseOverrides,
  });

  const result = {
    ...poolBase,
    host,
    port,
    database,
    user,
    ssl,
  };
  if (password !== undefined) {
    result.password = password;
  }
  if (parsedUrl?.connectionString) {
    result.connectionString = parsedUrl.connectionString;
  }
  return result;
}

function matchesPrefix(pathname, prefix) {
  if (prefix.endsWith('/')) {
    return pathname.startsWith(prefix);
  }
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Returns `true` ONLY for `GET`/`HEAD` requests targeting explicit safe non-Vault read routes.
 */
export function isSafeReadReplicaRoute(method, rawPathname) {
  const upperMethod = String(method || '').trim().toUpperCase();
  if (upperMethod !== 'GET' && upperMethod !== 'HEAD') {
    return false;
  }
  if (typeof rawPathname !== 'string' || !rawPathname.trim()) {
    return false;
  }

  const trimmed = rawPathname.trim();
  if (trimmed.startsWith('//') || trimmed.includes('\0')) {
    return false;
  }

  const rawPathPart = trimmed.split(/[?#]/, 1)[0];
  if (
    rawPathPart.includes('..') ||
    rawPathPart.includes('\\') ||
    rawPathPart.includes('\0') ||
    /(?:%2e|%252e|%5c|%255c|%00|%2500)/i.test(rawPathPart)
  ) {
    return false;
  }

  // Decode iteratively on the raw pathname portion BEFORE new URL() normalizes segments.
  let candidate = rawPathPart;
  for (let pass = 0; pass < 5; pass += 1) {
    if (
      candidate.includes('..') ||
      candidate.includes('\\') ||
      candidate.includes('\0') ||
      /(?:^|\/)\.\.?(?:\/|$)/.test(candidate)
    ) {
      return false;
    }
    let next;
    try {
      next = decodeURIComponent(candidate);
    } catch {
      return false;
    }
    if (next === candidate) {
      break;
    }
    candidate = next;
    if (pass === 4) {
      if (
        candidate.includes('..') ||
        candidate.includes('\\') ||
        candidate.includes('\0') ||
        /(?:^|\/)\.\.?(?:\/|$)/.test(candidate) ||
        /(?:%2e|%5c|%00)/i.test(candidate)
      ) {
        return false;
      }
    }
  }

  let parsed;
  try {
    parsed = new URL(trimmed, 'http://127.0.0.1');
  } catch {
    return false;
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    return false;
  }

  if (decodedPath.includes('..') || decodedPath.includes('\\') || decodedPath.includes('\0')) {
    return false;
  }

  const normalizedPath = decodedPath.replace(/\/{2,}/g, '/');

  for (const denied of DENIED_READ_REPLICA_PREFIXES) {
    if (matchesPrefix(normalizedPath, denied)) {
      return false;
    }
  }

  if (MUTATING_GET_SEGMENT_RE.test(normalizedPath)) {
    return false;
  }

  if (parsed.searchParams.has('mutate') || parsed.searchParams.has('token')) {
    return false;
  }

  for (const allowed of SAFE_READ_REPLICA_PREFIXES) {
    if (matchesPrefix(normalizedPath, allowed)) {
      return true;
    }
  }
  return false;
}

function isReplicaFallbackError(err) {
  if (!err || typeof err !== 'object') return false;
  if (err.code === 'CIRCUIT_OPEN' || err.code === 'CIRCUIT_TIMEOUT') return true;
  if (err.code === '25006') return true; // read_only_sql_transaction
  return [
    'ECONNRESET',
    'ECONNREFUSED',
    'ETIMEDOUT',
    'EPIPE',
    '57P01',
    '53300',
    '08006',
    '08003',
    '08001',
  ].includes(err.code);
}

/**
 * Routes safe read-only queries to `readPool` when available and healthy,
 * falling back transparently to `primaryPool`.
 */
export function createDbPoolRouter({
  primaryPool,
  readPool = null,
  breaker = null,
  onFallback = null,
} = {}) {
  if (!primaryPool || typeof primaryPool.query !== 'function') {
    throw new Error('PRIMARY_POOL_REQUIRED');
  }

  let closed = false;

  function selectPool({ method = 'GET', path = '/', requirePrimary = false } = {}) {
    if (requirePrimary) {
      return { pool: primaryPool, role: 'primary', reason: 'require_primary' };
    }
    if (!readPool || readPool === primaryPool) {
      return { pool: primaryPool, role: 'primary', reason: 'no_read_pool' };
    }
    if (!isSafeReadReplicaRoute(method, path)) {
      return { pool: primaryPool, role: 'primary', reason: 'unsafe_route' };
    }
    if (breaker && breaker.state === 'OPEN') {
      return { pool: primaryPool, role: 'primary', reason: 'breaker_open' };
    }
    return { pool: readPool, role: 'read', reason: 'safe_read_route' };
  }

  async function queryRead(sql, params = [], opts = {}) {
    const selection = selectPool(opts);
    if (selection.role === 'primary') {
      return await primaryPool.query(sql, params);
    }
    try {
      if (breaker && typeof breaker.execute === 'function') {
        return await breaker.execute(() => readPool.query(sql, params));
      }
      return await readPool.query(sql, params);
    } catch (err) {
      if (!isReplicaFallbackError(err)) {
        throw err;
      }
      if (typeof onFallback === 'function') {
        try {
          onFallback({ err, method: opts?.method, path: opts?.path });
        } catch {
          // Ignore callback failures.
        }
      }
      return await primaryPool.query(sql, params);
    }
  }

  async function queryPrimary(sql, params = []) {
    return await primaryPool.query(sql, params);
  }

  async function close() {
    if (closed) return;
    closed = true;
    const tasks = [];
    if (typeof primaryPool.end === 'function') {
      tasks.push(primaryPool.end());
    }
    if (readPool && readPool !== primaryPool && typeof readPool.end === 'function') {
      tasks.push(readPool.end());
    }
    await Promise.allSettled(tasks);
  }

  return {
    primaryPool,
    readPool: readPool ?? null,
    selectPool,
    queryRead,
    queryPrimary,
    close,
  };
}
