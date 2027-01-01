import { postgresReadiness } from '../../tools/postgres-readiness.mjs';
import { loadR2Config } from '../uploads/r2-config.mjs';

/**
 * Authoritative runtime environment profile & schema compatibility contract (P0-02, P0-03, P1-07).
 * Keeps synthetic local defaults cleanly isolated from staging/pilot/production deployments.
 */

export const RUNTIME_PROFILES = Object.freeze([
  'local-synthetic',
  'test-disposable',
  'staging',
  'pilot',
  'production',
]);

export const SCHEMA_COMPATIBILITY = Object.freeze({
  min: 73,
  expected: 73,
  max: 73,
});

function mapRuntimeProfileValue(raw) {
  const v = String(raw ?? '').trim().toLowerCase();
  if (!v) return '';
  if (v === 'live' || v === 'prod') return 'production';
  if (v === 'test' || v === 'ci') return 'test-disposable';
  if (v === 'local' || v === 'development' || v === 'dev') return 'local-synthetic';
  return v;
}

function isReleaseProfileName(profile) {
  return profile === 'staging' || profile === 'pilot' || profile === 'production';
}

export function containsSyntheticDatabase(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (/manfund_synthetic/i.test(trimmed)) return true;
  try {
    if (/manfund_synthetic/i.test(decodeURIComponent(trimmed))) return true;
  } catch {
    // Ignore malformed URI escapes outside pathname; URL parsing below handles pathname separately.
  }
  try {
    const parsed = new URL(trimmed);
    const dbPath = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
    if (/manfund_synthetic/i.test(dbPath)) return true;
    const dbnameParam = parsed.searchParams.get('dbname');
    if (dbnameParam && /manfund_synthetic/i.test(dbnameParam)) return true;
  } catch {
    // Not a URL (e.g., plain PGDATABASE identifier).
  }
  return false;
}

export function normalizeRuntimeProfile(env = process.env) {
  const envProfile = mapRuntimeProfileValue(env?.MANFUND_ENV);
  const modeProfile = mapRuntimeProfileValue(env?.MANFUND_MODE);
  if (envProfile && modeProfile && isReleaseProfileName(envProfile) !== isReleaseProfileName(modeProfile)) {
    // Fail closed: never allow a non-release selector to downgrade a release selector.
    return isReleaseProfileName(envProfile) ? envProfile : modeProfile;
  }
  return envProfile || modeProfile || 'local-synthetic';
}

export function isReleaseProfile(env = process.env) {
  return isReleaseProfileName(normalizeRuntimeProfile(env));
}

/**
 * Returns the PostgreSQL predicate that enforces database-environment isolation.
 * - local-synthetic / test-disposable: strictly requires `current_database()='manfund_synthetic'`.
 * - staging / pilot / production: strictly forbids `manfund_synthetic` and requires
 *   the non-synthetic runtime marker `mf_meta.is_release_database()`.
 */
export function databaseIdentityGuardSql(env = process.env, { spaced = false } = {}) {
  if (isReleaseProfile(env)) {
    return "current_database() <> 'manfund_synthetic' AND mf_meta.is_release_database()";
  }
  return spaced
    ? "current_database() = 'manfund_synthetic'"
    : "current_database()='manfund_synthetic'";
}

/**
 * P1-07: Sandbox escrow/payments/tickets/investments/biometrics/video/federation/catalog
 * routes are strictly disabled in staging, pilot, and production builds.
 */
export function isSandboxEnabled(env = process.env) {
  if (isReleaseProfile(env)) return false;
  const explicit = String(env?.MANFUND_ENABLE_SANDBOX ?? env?.NEXT_PUBLIC_ENABLE_SANDBOX ?? '').trim().toLowerCase();
  if (explicit === '0' || explicit === 'false' || explicit === 'off') return false;
  if (explicit === '1' || explicit === 'true' || explicit === 'on') return true;
  // Default enabled only in local-synthetic / test-disposable dev modes.
  return true;
}

export function validateRuntimeConfig(env = process.env) {
  const profile = normalizeRuntimeProfile(env);
  const errors = [];
  if (!RUNTIME_PROFILES.includes(profile)) {
    errors.push(`INVALID_RUNTIME_PROFILE:${profile}`);
  }
  const envProfile = mapRuntimeProfileValue(env?.MANFUND_ENV);
  const modeProfile = mapRuntimeProfileValue(env?.MANFUND_MODE);
  if (envProfile && modeProfile && isReleaseProfileName(envProfile) !== isReleaseProfileName(modeProfile)) {
    errors.push('CONFLICTING_RUNTIME_PROFILE');
  }
  const release = isReleaseProfileName(profile);
  const dbUrl = String(env?.DATABASE_URL || '').trim();
  if (release) {
    const dbTargets = [
      env?.DATABASE_URL,
      env?.WORKER_DATABASE_URL,
      env?.DATABASE_READ_URL,
      env?.PG_READ_URL,
      env?.PGDATABASE,
      env?.API_PG_DATABASE,
      env?.WORKER_PG_DATABASE,
      env?.PG_READ_DATABASE,
    ];
    if (!dbUrl) {
      errors.push('DATABASE_URL_REQUIRED_IN_RELEASE');
    }
    if (dbTargets.some(value => containsSyntheticDatabase(String(value ?? '')))) {
      errors.push('SYNTHETIC_DATABASE_FORBIDDEN_IN_RELEASE');
    }
    if (!String(env?.OIDC_COOKIE_SECRET || '').trim()) {
      errors.push('OIDC_COOKIE_SECRET_REQUIRED_IN_RELEASE');
    }
    if (!String(env?.MANFUND_PUBLIC_ORIGIN || '').trim()) {
      errors.push('MANFUND_PUBLIC_ORIGIN_REQUIRED_IN_RELEASE');
    }
    if (String(env?.ALLOW_SYNTHETIC_EMAIL || '').trim() === '1') {
      errors.push('SYNTHETIC_EMAIL_FORBIDDEN_IN_RELEASE');
    }
    if (String(env?.MANFUND_ENABLE_SANDBOX || '').trim() === '1') {
      errors.push('SANDBOX_FORBIDDEN_IN_RELEASE');
    }
  }
  const warnings = [];
  let hasStorage = false;
  let storageConfigError = null;
  try {
    hasStorage = loadR2Config(env).enabled === true;
  } catch (err) {
    storageConfigError = err instanceof Error ? err.message : 'INVALID_STORAGE_CONFIG';
  }
  const mailMode = String(env?.MAIL_MODE ?? 'DISABLED').trim().toUpperCase();
  const hasEmail = mailMode !== 'DISABLED' && Boolean(
    String(env?.WORKER_SMTP_URL ?? env?.SMTP_URL ?? env?.SMTP_HOST ?? env?.WORKER_SMTP_HOST ?? '').trim(),
  );
  if (release && storageConfigError) {
    warnings.push(`VAULT_STORAGE_CONFIG_INVALID:${storageConfigError}`);
  } else if (release && !hasStorage) {
    warnings.push('VAULT_STORAGE_NOT_CONFIGURED');
  }
  if (release && !hasEmail) {
    warnings.push('EMAIL_DELIVERY_DISABLED');
  }
  return {
    ok: errors.length === 0,
    profile,
    isRelease: release,
    sandboxEnabled: !release && isSandboxEnabled(env),
    syntheticEmailAllowed: !release && String(env?.ALLOW_SYNTHETIC_EMAIL ?? '1').trim() !== '0',
    schemaCompatibility: SCHEMA_COMPATIBILITY,
    dependencies: {
      storageConfigured: hasStorage,
      emailConfigured: hasEmail,
      mailMode,
    },
    warnings,
    errors,
  };
}

/**
 * Wraps `postgresReadiness(pool)` with schema version bounds checking without changing
 * the strict `openapi/health.json` `{ status: 'live' | 'ready' | 'unavailable' }` shape.
 */
export function createSchemaCompatibleReadiness(pool, compat = SCHEMA_COMPATIBILITY) {
  const baseCheck = postgresReadiness(pool);
  return async function readinessWithSchema(signal) {
    let alive = false;
    try {
      alive = await baseCheck(signal);
    } catch {
      return false;
    }
    if (!alive || signal?.aborted) return false;
    let client;
    let discard = false;
    try {
      client = await pool.connect();
      const res = await client.query('SELECT mf_meta.current_schema_version() AS max_version');
      const v = Number(res?.rows?.[0]?.max_version ?? 0);
      if (!Number.isInteger(v) || v < compat.min || v > compat.max) {
        return false;
      }
      return true;
    } catch {
      discard = true;
      return false;
    } finally {
      client?.release?.(discard);
    }
  };
}
