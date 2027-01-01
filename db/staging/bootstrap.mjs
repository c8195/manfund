import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { containsSyntheticDatabase, isReleaseProfile } from '../../packages/platform/runtime-config.mjs';

const stagingDir = dirname(fileURLToPath(import.meta.url));
export const STAGING_BASELINE_VERSION = 66;
export const DEFAULT_BASELINE_PATH = join(stagingDir, 'baseline-v66.sql');
export const DEFAULT_GUARDS_PATH = join(stagingDir, 'non-synthetic-runtime-guards.sql');
export const DEFAULT_ROLES_PATH = join(stagingDir, 'roles-and-grants.sql');
export const STAGING_ADVISORY_LOCK_KEY = 2026123020;

export const ALLOWED_STAGING_ENVIRONMENTS = Object.freeze(['staging', 'pilot', 'production']);

const INTENTIONAL_KEEP_FUNCTIONS = new Set([
  'mf_identity.apply_local_reviewer(bearer bytea)',
  'mf_identity.apply_local_reviewer(bytea)',
  'mf_sandbox.revoke_release_access()',
]);

/**
 * Trigger functions that had default PostgreSQL NULL proacl (implicit PUBLIC EXECUTE)
 * in the historical 0001..0066 migrations, intentionally locked down by
 * `db/staging/roles-and-grants.sql` (`REVOKE ALL ON FUNCTION ... FROM PUBLIC`).
 */
export const INTENTIONALLY_REVOKED_PUBLIC_TRIGGER_FUNCTIONS = new Set([
  'mf_assessments.guard_attempt_immutable()',
  'mf_opportunities.enforce_episode_series_only()',
  'mf_platform.prevent_feature_flag_audit_mutation()',
  'mf_platform.reject_audit_anchor_mutation()',
  'mf_platform.reject_audit_mutation()',
  'mf_profile.bind_catalogue_revision()',
]);

export function sha256Hex(content) {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * Fails closed if a caller attempts to run the non-synthetic staging path against
 * `manfund_synthetic`, a saved `local-db` directory, or a non-release runtime profile.
 */
export function assertNonSyntheticTarget({ database, connectionString, environment, storageRoot } = {}) {
  const envName = String(environment ?? '').trim().toLowerCase();
  if (!ALLOWED_STAGING_ENVIRONMENTS.includes(envName)) {
    throw new Error(`INVALID_STAGING_ENVIRONMENT:${envName || 'empty'}`);
  }
  const dbName = String(database ?? '').trim();
  if (!dbName || containsSyntheticDatabase(dbName)) {
    throw new Error(`SYNTHETIC_DATABASE_FORBIDDEN_IN_STAGING:${dbName || 'empty'}`);
  }
  if (connectionString && containsSyntheticDatabase(String(connectionString))) {
    throw new Error('SYNTHETIC_DATABASE_FORBIDDEN_IN_STAGING_URL');
  }
  if (storageRoot && /MAN-FUND[\\/]local-db/i.test(resolve(String(storageRoot)))) {
    throw new Error('SAVED_LOCAL_DB_FORBIDDEN_IN_STAGING');
  }
  if (!isReleaseProfile({ MANFUND_ENV: envName })) {
    throw new Error(`NON_RELEASE_PROFILE_FORBIDDEN:${envName}`);
  }
  return { database: dbName, environment: envName };
}

/**
 * Reads the connected database name from PostgreSQL and rejects `manfund_synthetic`.
 */
async function verifyConnectedDatabaseIsNonSynthetic(client) {
  const res = await client.query('SELECT pg_catalog.current_database() AS db');
  const db = String(res?.rows?.[0]?.db ?? '');
  if (!db || containsSyntheticDatabase(db)) {
    throw new Error(`SYNTHETIC_DATABASE_FORBIDDEN_IN_STAGING:${db || 'empty'}`);
  }
  return db;
}

/**
 * Bootstraps an EMPTY non-synthetic database (e.g., `manfund_staging`) to schema v66
 * using the reviewed clean baseline, non-synthetic runtime guard layer, least-privilege
 * roles/grants, and `mf_sandbox.revoke_release_access()`.
 * Runs atomically inside a transaction under an exclusive PostgreSQL advisory lock.
 */
export async function bootstrapStagingDatabase({
  client,
  environment = 'staging',
  revokeSandbox = true,
  baselinePath = DEFAULT_BASELINE_PATH,
  guardsPath = DEFAULT_GUARDS_PATH,
  rolesPath = DEFAULT_ROLES_PATH,
  lockKey = STAGING_ADVISORY_LOCK_KEY,
} = {}) {
  if (!client || typeof client.query !== 'function') {
    throw new Error('PG_CLIENT_REQUIRED');
  }
  const db = await verifyConnectedDatabaseIsNonSynthetic(client);
  assertNonSyntheticTarget({ database: db, environment });

  const baselineSql = readFileSync(baselinePath, 'utf8');
  const guardsSql = readFileSync(guardsPath, 'utf8');
  const rolesSql = readFileSync(rolesPath, 'utf8');
  const baselineSha = sha256Hex(baselineSql);
  const guardsSha = sha256Hex(guardsSql);
  const rolesSha = sha256Hex(rolesSql);

  await client.query('SELECT pg_catalog.pg_advisory_lock($1)', [lockKey]);
  try {
    await client.query('BEGIN');
    const existingRes = await client.query(`
      SELECT count(*)::int AS cnt
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname LIKE 'mf_%' AND c.relkind IN ('r','p','m')
    `);
    if (Number(existingRes.rows[0]?.cnt ?? 0) > 0) {
      throw new Error('STAGING_BASELINE_REQUIRES_EMPTY_DATABASE');
    }

    await client.query(baselineSql);
    await client.query('RESET search_path');
    await client.query(guardsSql);
    await client.query(
      `INSERT INTO mf_meta.runtime_profile (id, environment)
       VALUES (1, $1)
       ON CONFLICT (id) DO UPDATE SET environment = EXCLUDED.environment`,
      [String(environment).trim().toLowerCase()],
    );
    await client.query(rolesSql);

    let sandboxRevoked = false;
    if (revokeSandbox) {
      const rev = await client.query('SELECT mf_sandbox.revoke_release_access() AS res');
      sandboxRevoked = rev.rows[0]?.res?.revoked === true;
    }

    await client.query(
      `INSERT INTO mf_meta.staging_migration_history (version, name, sha256)
       VALUES ($1, $2, $3)
       ON CONFLICT (version) DO NOTHING`,
      [STAGING_BASELINE_VERSION, 'baseline-v66+non-synthetic-guards+roles', sha256Hex(`${baselineSha}:${guardsSha}:${rolesSha}`)],
    );

    const verRes = await client.query('SELECT mf_meta.current_schema_version() AS version');
    const version = Number(verRes.rows[0]?.version ?? 0);
    if (version !== STAGING_BASELINE_VERSION) {
      throw new Error(`UNEXPECTED_BOOTSTRAPPED_VERSION:${version}`);
    }

    await client.query('COMMIT');
    return {
      ok: true,
      database: db,
      environment: String(environment).trim().toLowerCase(),
      version,
      sandboxRevoked,
      checksums: {
        baselineSha256: baselineSha,
        guardsSha256: guardsSha,
        rolesSha256: rolesSha,
      },
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.query('SELECT pg_catalog.pg_advisory_unlock($1)', [lockKey]).catch(() => {});
  }
}

/**
 * Applies versioned incremental non-synthetic migrations cleanly inside per-version
 * transactions under an exclusive advisory lock.
 * - Refuses `manfund_synthetic`.
 * - Refuses downgrades (DB version > max supplied migration version when `allowAhead === false`).
 * - Refuses checksum drift on already-applied versions recorded in `staging_migration_history`.
 * - Rolls back atomically on any interrupted/failed migration with zero partial DDL.
 */
export async function applyStagingUpgrade({
  client,
  environment = 'staging',
  migrations = [],
  reapplyGuards = false,
  reapplyRoles = false,
  revokeSandbox = false,
  guardsPath = DEFAULT_GUARDS_PATH,
  rolesPath = DEFAULT_ROLES_PATH,
  lockKey = STAGING_ADVISORY_LOCK_KEY,
  allowAhead = false,
} = {}) {
  if (!client || typeof client.query !== 'function') {
    throw new Error('PG_CLIENT_REQUIRED');
  }
  const db = await verifyConnectedDatabaseIsNonSynthetic(client);
  assertNonSyntheticTarget({ database: db, environment });

  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  const seenVersions = new Set();
  for (const m of sorted) {
    if (!Number.isInteger(m.version) || m.version <= 0) {
      throw new Error(`INVALID_MIGRATION_VERSION:${String(m.version)}`);
    }
    if (seenVersions.has(m.version)) {
      throw new Error(`DUPLICATE_MIGRATION_VERSION:${m.version}`);
    }
    seenVersions.add(m.version);
    if (typeof m.sql !== 'string' || !m.sql.trim()) {
      throw new Error(`EMPTY_MIGRATION_SQL:${m.version}`);
    }
  }

  await client.query('SELECT pg_catalog.pg_advisory_lock($1)', [lockKey]);
  try {
    const verRes = await client.query('SELECT COALESCE(max(version), 0)::int AS version FROM mf_meta.schema_version');
    const startVersion = Number(verRes.rows[0]?.version ?? 0);

    // Ensure history table exists on legacy pre-J20 staging DBs being upgraded.
    const histExists = await client.query(
      `SELECT to_regclass('mf_meta.staging_migration_history') IS NOT NULL AS ok`,
    );
    const appliedHistory = new Map();
    if (histExists.rows[0]?.ok) {
      const hRows = await client.query('SELECT version, name, sha256 FROM mf_meta.staging_migration_history ORDER BY version');
      for (const r of hRows.rows) {
        appliedHistory.set(Number(r.version), r);
      }
    }

    if (!allowAhead && sorted.length > 0) {
      const maxSupplied = sorted[sorted.length - 1].version;
      if (startVersion > maxSupplied) {
        throw new Error(`DOWNGRADE_REFUSED:db=${startVersion},target=${maxSupplied}`);
      }
    }

    // Verify checksum integrity for any already-applied version present in `migrations`.
    for (const m of sorted) {
      const prev = appliedHistory.get(m.version);
      if (prev) {
        const expectedSha = m.sha256 ?? sha256Hex(m.sql);
        if (prev.sha256 !== expectedSha) {
          throw new Error(`MIGRATION_CHECKSUM_MISMATCH:v${m.version}`);
        }
      }
    }

    const applied = [];
    let currentVersion = startVersion;

    for (const m of sorted) {
      if (m.version <= startVersion) continue;
      const migSha = m.sha256 ?? sha256Hex(m.sql);
      await client.query('BEGIN');
      try {
        await client.query(m.sql);
        await client.query('RESET search_path');
        const nextCheck = await client.query('SELECT COALESCE(max(version), 0)::int AS version FROM mf_meta.schema_version');
        const postVersion = Number(nextCheck.rows[0]?.version ?? 0);
        if (postVersion < m.version) {
          await client.query(
            'INSERT INTO mf_meta.schema_version (version) VALUES ($1) ON CONFLICT (version) DO NOTHING',
            [m.version],
          );
        }
        const postHistExists = await client.query(
          `SELECT to_regclass('mf_meta.staging_migration_history') IS NOT NULL AS ok`,
        );
        if (postHistExists.rows[0]?.ok) {
          await client.query(
            `INSERT INTO mf_meta.staging_migration_history (version, name, sha256)
             VALUES ($1, $2, $3)`,
            [m.version, String(m.name || `migration-${m.version}`), migSha],
          );
        }
        await client.query('COMMIT');
        applied.push({ version: m.version, name: String(m.name || `migration-${m.version}`), sha256: migSha });
        currentVersion = Math.max(currentVersion, m.version);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        err.failedMigrationVersion = m.version;
        err.lastCommittedVersion = currentVersion;
        throw err;
      }
    }

    const shouldRevokeSandbox = Boolean(revokeSandbox || reapplyRoles);
    if (reapplyGuards || reapplyRoles || shouldRevokeSandbox) {
      await client.query('BEGIN');
      try {
        if (reapplyGuards) {
          await client.query(readFileSync(guardsPath, 'utf8'));
          await client.query(
            `INSERT INTO mf_meta.runtime_profile (id, environment)
             VALUES (1, $1)
             ON CONFLICT (id) DO UPDATE SET environment = EXCLUDED.environment`,
            [String(environment).trim().toLowerCase()],
          );
        }
        if (reapplyRoles) {
          await client.query(readFileSync(rolesPath, 'utf8'));
        }
        if (shouldRevokeSandbox) {
          await client.query('SELECT mf_sandbox.revoke_release_access()');
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      }
    }

    return {
      ok: true,
      database: db,
      startVersion,
      endVersion: currentVersion,
      applied,
    };
  } finally {
    await client.query('SELECT pg_catalog.pg_advisory_unlock($1)', [lockKey]).catch(() => {});
  }
}

/**
 * Normalizes a function body for catalog diffing: ignores whitespace differences and
 * recognizes the exact intentional guard substitution from local synthetic to release DB.
 */
function normalizeRoutineBody(src) {
  return String(src ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/(?:pg_catalog\.)?current_database\s*\(\s*\)\s*<>\s*'manfund_synthetic'/gi, '<ENV_GUARD>')
    .replace(/NOT\s+mf_meta\.is_release_database\s*\(\s*\)/gi, '<ENV_GUARD>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Reads a full security/schema catalog snapshot from a connected PostgreSQL database.
 */
export async function readDatabaseCatalog(client) {
  const extensions = (await client.query(
    `SELECT extname, extversion FROM pg_catalog.pg_extension ORDER BY extname`,
  )).rows.map(r => `${r.extname}@${r.extversion}`);

  const roles = (await client.query(`
    SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls
    FROM pg_catalog.pg_roles
    WHERE rolname IN ('mf_probe', 'mf_auth', 'mf_processor')
    ORDER BY rolname
  `)).rows;

  const schemas = (await client.query(
    `SELECT nspname FROM pg_catalog.pg_namespace WHERE nspname LIKE 'mf_%' ORDER BY nspname`,
  )).rows.map(r => r.nspname);

  const tables = (await client.query(`
    SELECT n.nspname || '.' || c.relname AS name, c.relkind, c.relrowsecurity, c.relforcerowsecurity
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname LIKE 'mf_%' AND c.relkind IN ('r','p','v','m')
    ORDER BY 1
  `)).rows;

  const sequences = (await client.query(`
    SELECT n.nspname || '.' || c.relname AS name
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname LIKE 'mf_%' AND c.relkind = 'S'
    ORDER BY 1
  `)).rows.map(r => r.name);

  const policies = (await client.query(`
    SELECT schemaname || '.' || tablename || ':' || policyname AS id,
           cmd, permissive, roles, qual, with_check
    FROM pg_catalog.pg_policies
    WHERE schemaname LIKE 'mf_%'
    ORDER BY 1
  `)).rows;

  const constraints = (await client.query(`
    SELECT n.nspname || '.' || c.relname || ':' || con.conname AS id,
           con.contype, pg_catalog.pg_get_constraintdef(con.oid) AS def
    FROM pg_catalog.pg_constraint con
    JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname LIKE 'mf_%'
    ORDER BY 1
  `)).rows;

  const indexes = (await client.query(`
    SELECT schemaname || '.' || tablename || ':' || indexname AS id, indexdef
    FROM pg_catalog.pg_indexes
    WHERE schemaname LIKE 'mf_%'
    ORDER BY 1
  `)).rows;

  const triggers = (await client.query(`
    SELECT n.nspname || '.' || c.relname || ':' || t.tgname AS id,
           pg_catalog.pg_get_triggerdef(t.oid) AS def
    FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname LIKE 'mf_%' AND NOT t.tgisinternal
    ORDER BY 1
  `)).rows;

  const routines = (await client.query(`
    SELECT n.nspname || '.' || p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' AS sig,
           pg_catalog.pg_get_function_result(p.oid) AS return_type,
           p.prosecdef,
           p.proconfig,
           p.prosrc
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname LIKE 'mf_%'
    ORDER BY 1
  `)).rows;

  const privileges = (await client.query(`
    SELECT 'schema' AS kind, n.nspname AS obj, r.rolname AS grantee,
           concat_ws(',',
             CASE WHEN has_schema_privilege(r.rolname, n.oid, 'USAGE') THEN 'USAGE' END,
             CASE WHEN has_schema_privilege(r.rolname, n.oid, 'CREATE') THEN 'CREATE' END
           ) AS privs
    FROM pg_catalog.pg_namespace n
    CROSS JOIN pg_catalog.pg_roles r
    WHERE n.nspname LIKE 'mf_%' AND r.rolname IN ('mf_probe', 'mf_auth', 'mf_processor')
    UNION ALL
    SELECT 'table', n.nspname || '.' || c.relname, r.rolname,
           concat_ws(',',
             CASE WHEN has_table_privilege(r.rolname, c.oid, 'SELECT') THEN 'SELECT' END,
             CASE WHEN has_table_privilege(r.rolname, c.oid, 'INSERT') THEN 'INSERT' END,
             CASE WHEN has_table_privilege(r.rolname, c.oid, 'UPDATE') THEN 'UPDATE' END,
             CASE WHEN has_table_privilege(r.rolname, c.oid, 'DELETE') THEN 'DELETE' END
           )
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN pg_catalog.pg_roles r
    WHERE n.nspname LIKE 'mf_%' AND c.relkind IN ('r','p','v','m')
      AND r.rolname IN ('mf_probe', 'mf_auth', 'mf_processor')
    UNION ALL
    SELECT 'func', n.nspname || '.' || p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')', r.rolname,
           CASE WHEN has_function_privilege(r.rolname, p.oid, 'EXECUTE') THEN 'EXECUTE' ELSE '' END
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    CROSS JOIN pg_catalog.pg_roles r
    WHERE n.nspname LIKE 'mf_%' AND r.rolname IN ('mf_probe', 'mf_auth', 'mf_processor')
    ORDER BY 1, 2, 3
  `)).rows.filter(r => r.privs && r.privs.length > 0);

  return { extensions, roles, schemas, tables, sequences, policies, constraints, indexes, triggers, routines, privileges };
}

function diffByKey(expected, actual, keyFn, eqFn, ignoreKeyFn = () => false) {
  const eMap = new Map(expected.filter(x => !ignoreKeyFn(keyFn(x))).map(x => [keyFn(x), x]));
  const aMap = new Map(actual.filter(x => !ignoreKeyFn(keyFn(x))).map(x => [keyFn(x), x]));
  const missing = [];
  const extra = [];
  const changed = [];
  for (const [k, ev] of eMap.entries()) {
    if (!aMap.has(k)) missing.push(k);
    else if (!eqFn(ev, aMap.get(k))) changed.push(k);
  }
  for (const k of aMap.keys()) {
    if (!eMap.has(k)) extra.push(k);
  }
  return { missing, extra, changed };
}

/**
 * Diffs intended v66 catalog against bootstrapped staging catalog across roles, privileges,
 * policies, routines, constraints, extensions, indexes, schemas, tables, sequences, and triggers.
 * Accounts explicitly for the documented J20 staging-hardening differences.
 */
export async function diffDatabaseCatalog(intendedClient, stagingClient, { sandboxRevoked = true } = {}) {
  const intended = await readDatabaseCatalog(intendedClient);
  const staging = await readDatabaseCatalog(stagingClient);

  const isStagingOnlyObj = (name) =>
    name === 'mf_meta.runtime_profile' ||
    name === 'mf_meta.staging_migration_history' ||
    name.startsWith('mf_meta.runtime_profile:') ||
    name.startsWith('mf_meta.staging_migration_history:') ||
    name === 'mf_meta.is_release_database()';

  const isIntentionalPrivDiff = (key) => {
    // staging-only marker function & tables
    if (key.includes('mf_meta.is_release_database()')) return true;
    // local-only reviewer bypass revoked from mf_auth on staging
    if (/^func\|mf_identity\.apply_local_reviewer\((?:bearer )?bytea\)\|mf_auth$/.test(key)) return true;
    // trigger functions hardened from default PUBLIC EXECUTE to revoked on staging
    if (key.startsWith('func|')) {
      const fnSig = key.split('|')[1];
      if (INTENTIONALLY_REVOKED_PUBLIC_TRIGGER_FUNCTIONS.has(fnSig)) return true;
    }
    // mf_sandbox revoked from mf_auth on staging/pilot/production
    if (sandboxRevoked && key.startsWith('schema|mf_sandbox|mf_auth')) return true;
    if (sandboxRevoked && key.startsWith('table|mf_sandbox.') && key.endsWith('|mf_auth')) return true;
    if (sandboxRevoked && key.startsWith('func|mf_sandbox.') && key.endsWith('|mf_auth')) return true;
    return false;
  };

  const diff = {
    extensions: diffByKey(intended.extensions, staging.extensions, x => x, (a, b) => a === b),
    roles: diffByKey(intended.roles, staging.roles, x => x.rolname, (a, b) => JSON.stringify(a) === JSON.stringify(b)),
    schemas: diffByKey(intended.schemas, staging.schemas, x => x, (a, b) => a === b, n => n === 'mf_fixture'),
    tables: diffByKey(intended.tables, staging.tables, x => x.name, (a, b) => JSON.stringify(a) === JSON.stringify(b), isStagingOnlyObj),
    sequences: diffByKey(intended.sequences, staging.sequences, x => x, (a, b) => a === b),
    policies: diffByKey(intended.policies, staging.policies, x => x.id, (a, b) => JSON.stringify(a) === JSON.stringify(b), isStagingOnlyObj),
    constraints: diffByKey(intended.constraints, staging.constraints, x => x.id, (a, b) => JSON.stringify(a) === JSON.stringify(b), isStagingOnlyObj),
    indexes: diffByKey(intended.indexes, staging.indexes, x => x.id, (a, b) => a.indexdef === b.indexdef, isStagingOnlyObj),
    triggers: diffByKey(intended.triggers, staging.triggers, x => x.id, (a, b) => a.def === b.def, isStagingOnlyObj),
    routines: diffByKey(
      intended.routines,
      staging.routines,
      x => x.sig,
      (a, b) =>
        a.return_type === b.return_type &&
        a.prosecdef === b.prosecdef &&
        JSON.stringify(a.proconfig) === JSON.stringify(b.proconfig) &&
        normalizeRoutineBody(a.prosrc) === normalizeRoutineBody(b.prosrc),
      isStagingOnlyObj,
    ),
    privileges: diffByKey(
      intended.privileges,
      staging.privileges,
      x => `${x.kind}|${x.obj}|${x.grantee}`,
      (a, b) => a.privs === b.privs,
      isIntentionalPrivDiff,
    ),
  };

  // Explicit check: staging must NOT have any residual synthetic guard outside the 2 intentional keep functions.
  const residualSynthetic = staging.routines
    .filter(r => /manfund_synthetic/i.test(r.prosrc))
    .map(r => r.sig)
    .filter(sig => !INTENTIONAL_KEEP_FUNCTIONS.has(sig) && sig !== 'mf_meta.is_release_database()');

  const unexpectedCount = Object.values(diff).reduce(
    (sum, d) => sum + d.missing.length + d.extra.length + d.changed.length,
    0,
  ) + residualSynthetic.length;

  return {
    ok: unexpectedCount === 0,
    unexpectedCount,
    residualSyntheticRoutines: residualSynthetic,
    intentionalKeepRoutines: [...INTENTIONAL_KEEP_FUNCTIONS],
    diff,
    counts: {
      extensions: staging.extensions.length,
      roles: staging.roles.length,
      schemas: staging.schemas.length,
      tables: staging.tables.length,
      sequences: staging.sequences.length,
      policies: staging.policies.length,
      constraints: staging.constraints.length,
      indexes: staging.indexes.length,
      triggers: staging.triggers.length,
      routines: staging.routines.length,
      privileges: staging.privileges.length,
    },
  };
}
